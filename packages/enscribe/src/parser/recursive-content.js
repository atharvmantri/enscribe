/**
 * remarkRecursiveContent — remark transform plugin.
 *
 * Walks the mdast tree and re-parses string content for any `enscribeTag`
 * node whose `contentHandler` is `"default"`. After this transform, those
 * nodes' `content` field is `Node[]` (structured mdast children) rather than
 * a raw string. Nodes with DSL or opaque handlers are left untouched.
 *
 * Usage:
 *   import remarkRecursiveContent from './recursive-content.js'
 *   const inner = unified().use(remarkParse).use(enscribeParser())
 *   unified()
 *     .use(remarkParse)
 *     .use(enscribeParser())
 *     .use(remarkRecursiveContent, { processor: inner })
 *     .process(source)
 *
 * The `processor` option is the inner unified pipeline used for re-parsing
 * content strings. It should include the same parser plugins as the outer
 * pipeline but NOT include remarkRecursiveContent itself (recursion is handled
 * by this plugin's own tree walk, not by nesting plugin instances).
 *
 * Content-as-array handling: when escape rules have produced a
 * `(string | enscribeParseError)[]` value, each string segment is parsed
 * independently and the error nodes are preserved in-place. Prose between
 * errors renders correctly; errors don't cascade.
 *
 * Maximum recursion depth: 10. Beyond that, the node is converted to
 * `enscribeParseError` with subtype `max-recursion-depth`. In practice,
 * documents never approach this limit; it guards against malformed input.
 *
 * Option `inlineTags`: the tags that sit in a line of text, the one set the parser is handed
 * (`enscribeParser({ inlineTags })`). In a content array that is already built and holds no bare
 * words, a tag stands where the parser puts a tag that fills its line: one of these in a paragraph,
 * any other as a block (#666). No tag is named here.
 *
 * Where a node stands (#524; recursive-content-spec.md, "Where a node stands"): what is read from a
 * tag's words is moved into the frame of the tag's record of where they stand (`contentPlaces`), right
 * after it is read and before the tags in it are read in turn, so each level maps into its parent and
 * a node at any depth stands in the file. The record goes with the words it describes. A tag with no
 * record (one an importer built, or one whose words were read already) is read as before.
 *
 * Option `recover`: a function `(tree, processor)` run on each tree the inner pipeline parses,
 * before its nodes are placed. The render pipeline passes the always-render recovery
 * (interpreter/plugins/recover-unclosed-tags.js `recoverUnclosed`), so an unclosed tag inside a
 * tag's content flags at its opener and the rest of that content renders after it, as at the top
 * level (#562). Without it (the lift path), an unclosed tag keeps its whole source, as it is written
 * back.
 *
 * Option `contentAttributesOf`: `(tagname) => [attribute, child][]`, the attributes that are content (a caption, a title,
 * a name), which the vocabulary names (notes/specs/recursive-content-spec.md, "Attributes that are content"). This is
 * the one place one becomes content: on every tag, whatever its body, before its body is parsed or skipped, the value is
 * parsed as a tag's content is, into the child of that name, which stands first in a content body or is carried beside a
 * body kept as written (`parts`). What is read from an attribute stands where the file has it: the parse records where
 * each setting's value stands (`valuePlaces`), and the value is read by that record, as a tag's words are by theirs.
 * Without the option, attributes are left as they are.
 *
 * Option `leadingChildOf`: `(node) => child | null`, the child a tag's body may open with, read as the tag's content
 * attribute of that name (every exhibit whose body is kept as written opens with its `<caption>`; #515, #676): taken
 * out of the body, whatever follows it on its line, and read the same
 * way, into `parts`. It is read from the tag's words, so it stands where the file has it (#524). An element has one
 * child of each name: where its attribute already gave one, the child is taken out all the same, so the body holds
 * only what the body is, and set aside (`setAside`), for the gate to flag and the writer to write back. The caller
 * says which tag and which child, as it says which attributes: no tag is named here.
 *
 * @param {{ processor: import('unified').Processor, inlineTags?: ReadonlySet<string>, recover?: (tree: object, processor: import('unified').Processor) => void }} options
 * @returns {(tree: import('mdast').Root) => void}
 */

import { visit, SKIP } from 'unist-util-visit'
import { phrasing } from 'mdast-util-phrasing'
import { ENSCRIBE_STRICT_MODE } from '../core/file-data-keys.js'
import { makeTag, opensWithTag } from '../core/tag.js'
import { placeIn, placesFrom, withoutPlaces } from '../core/content-places.js'

const MAX_DEPTH = 10

export default function remarkRecursiveContent(options = {}) {
  const { processor, processorSigil, processorCanonical, flowTagnames, tightLooseTagnames, inlineTags, recover, contentAttributesOf, leadingChildOf } = options
  if (!processor) {
    throw new Error(
      'remarkRecursiveContent requires a { processor } option — ' +
      'pass the inner unified pipeline to use for re-parsing content strings.',
    )
  }

  return (tree, file) => {
    // #36 strict mode: in sigil/canonical the sub-parses must run with the same
    // register(s) off, so the markdown (and, in canonical, the sigil) register is
    // off inside tag pipe bodies too. Select the matching inner processor for the
    // mode resolveStrictMode flagged on file.data.
    const mode = file?.data?.[ENSCRIBE_STRICT_MODE]
    const proc =
      mode === 'canonical' && processorCanonical ? processorCanonical :
      mode === 'sigil' && processorSigil ? processorSigil :
      processor
    const parser = recover
      ? { parse: (source) => { const parsed = proc.parse(source); recover(parsed, proc); return parsed } }
      : proc
    processNodes(tree, parser, 0, flowTagnames, inlineTags, { attributesOf: contentAttributesOf, leadingChildOf, tightLooseTagnames })
  }
}

/**
 * Walk `subtree` and recursively parse string content on default-handler nodes.
 *
 * @param {object} subtree - any unist node with `.children`
 * @param {import('unified').Processor} processor
 * @param {number} depth - current recursion depth (0 = outermost)
 * @param {Set<string>} [flowTagnames] - tagnames whose content model is flow
 *   (a <p> is valid inside): their single-paragraph pipe body KEEPS its <p>
 *   wrapper (#326). Absent/non-member tagnames unwrap, the prior behavior.
 */
function processNodes(subtree, processor, depth, flowTagnames, inlineTags, given = {}) {
  visit(subtree, 'enscribeTag', (node) => {
    // The attributes that are content are read first, on every tag, whatever its body ("Attributes that are content").
    const read = depth < MAX_DEPTH ? readContentAttributes(node, processor, depth, flowTagnames, inlineTags, given) : []
    if (node.contentHandler !== 'default') {
      // A body kept as written: what was read is carried beside it, and a body that may open with a child of a content
      // attribute's name (`leadingChildOf`) gives it up, read the same way. An element has one of each: with one read
      // from its attribute, the one taken from its body is set aside, not carried (recursive-content-spec.md, "One of
      // each"): no walker finds what it holds, the page does not show it, the gate flags it, and `lower` writes it back.
      const child = depth < MAX_DEPTH ? given.leadingChildOf?.(node) ?? null : null
      const before = typeof node.content === 'string' ? node.content : ''
      const leading = child ? takeLeadingChild(node, child, processor, depth, flowTagnames, inlineTags, given) : null
      const second = leading !== null && read.some((tag) => tag.tagname === child)
      if (second) {
        // Its words as the author wrote them, which `lower` writes back: the gate does not read a child no page shows.
        leading.writtenAs = before.slice(0, before.length - node.content.length).trim()
        node.setAside = [...(node.setAside ?? []), leading]
      }
      const carried = [...read, ...(leading && !second ? [leading] : [])]
      if (carried.length) node.parts = [...(node.parts ?? []), ...carried]
      return SKIP
    }
    if (node.content === null) {
      if (read.length) node.content = read
      return SKIP
    }

    if (depth >= MAX_DEPTH) {
      // Reduce the offending tag to the canonical sparse `enscribeParseError`
      // shape — { type, subtype, source, position? } — matching the grammar-
      // emitted nodes and the from-markdown shortcut sites. The node arrives
      // here fully populated as an `enscribeTag`, so clear every field first;
      // clearing all keys (rather than a hand-maintained delete-list) keeps the
      // node sparse even if `enscribeTag` later gains a field. Preserve only
      // `position`, which the sibling in-place error sites also carry.
      const source = `<${node.tagname}>`
      const { position } = node
      for (const key of Object.keys(node)) delete node[key]
      node.type = 'enscribeParseError'
      node.subtype = 'max-recursion-depth'
      node.source = source
      if (position) node.position = position
      return SKIP
    }

    // #326 content-model gate: a flow element's single-paragraph pipe body
    // KEEPS its <p> (wrap); phrasing (and everything else) unwraps to inline
    // children. This parse-time central unwrap is the single seam — the
    // per-handler unwrap calls downstream do not re-decide it.
    const keepParagraph = contentModelOf(node.tagname, flowTagnames, given)
    const { content, paragraphUnwrapped } = parseContent(node.content, processor, keepParagraph, inlineTags, node.contentPlaces)
    node.content = content
    // The record said where the words stand; what was read from them stands in the file now. A tree read again (a
    // website's page body, run through the pipeline once more) has no words here to place a second time (#524).
    delete node.contentPlaces
    node.isOpaqueContent = false
    // The one place the parser records what happened to a tag's content (#506): it was one
    // paragraph of running text, which the decision above unwrapped to its inline children.
    // Set on every tag alike; absent when nothing was unwrapped. The title rule of a
    // glossary's long form reads it (interpreter.md §3.4; recursive-content-spec.md).
    if (paragraphUnwrapped) node.paragraphUnwrapped = true

    // Recurse into the newly-revealed content nodes to handle any nested
    // enscribeTag nodes that themselves have string content.
    processNodes(
      { type: 'root', children: toChildren(node.content) },
      processor,
      depth + 1,
      flowTagnames,
      inlineTags,
      given,
    )
    // What was read from an attribute stands first, as the child of its name would, written there.
    if (read.length) node.content = [...read, ...node.content]

    return SKIP
  })
}

/**
/**
 * Read a tag's attributes that are content (`given.attributesOf`) as the children of their names: each value is parsed as a
 * tag's content is (the same pipeline, the child's own content model), the tags in it parsed in turn; the attribute
 * leaves the tag.
 *
 * @returns {object[]} the children read, in the order the attributes were written
 */
function readContentAttributes(node, processor, depth, flowTagnames, inlineTags, given) {
  const pairs = given.attributesOf ? given.attributesOf(node.tagname) : []
  if (!pairs.length || !node.kwargs) return []
  const childOf = new Map(pairs)
  const read = []
  // In the order they were written, as children written in that order are read: a note in each is numbered so.
  for (const attribute of Object.keys(node.kwargs)) {
    const child = childOf.get(attribute)
    const value = node.kwargs[attribute]
    if (child === undefined || typeof value !== 'string') continue
    delete node.kwargs[attribute]
    read.push(readAsChild(child, value, processor, depth, flowTagnames, inlineTags, given, node.valuePlaces?.[attribute]))
    // The record goes with the value it describes.
    if (node.valuePlaces) {
      delete node.valuePlaces[attribute]
      if (Object.keys(node.valuePlaces).length === 0) delete node.valuePlaces
    }
  }
  return read
}

/**
 * The child `child` holding `source`, parsed as its content and placed by `places`, the value's record
 * (recursive-content-spec.md, "valuePlaces"): what is read from it stands where the file has it. The child itself is
 * the setting's, not written as a tag, and has no place of its own. A setting with no record was not read from a file
 * (an importer set it: pandoc-import.js copies a block's attributes into its tag's settings), and what is read from it
 * has no place ("What is not placed").
 */
function readAsChild(child, source, processor, depth, flowTagnames, inlineTags, given, places) {
  const keepParagraph = contentModelOf(child, flowTagnames, given)
  const { content, paragraphUnwrapped } = parseContent(source, processor, keepParagraph, inlineTags, places)
  const tag = makeTag(child, content)
  if (paragraphUnwrapped) tag.paragraphUnwrapped = true
  processNodes({ type: 'root', children: tag.content }, processor, depth + 1, flowTagnames, inlineTags, given)
  return places ? tag : withoutPlaces([tag])[0]
}

/**
 * A body that opens with `child` gives it up (#515, #676: an exhibit kept as written, its `<caption>`): it is read as
 * that child written as a child is, and leaves the body. The child is the first thing in the body, a whole tag; what
 * follows it on its line stays in the body (reply 12 to session 41: `<svg | <caption | A dot><circle r="4" />>`). It
 * is read from the tag's words, so it stands where the file has it (#524): moved into the frame of the tag's record,
 * which then holds the rest of its words (placesFrom).
 *
 * @returns {object|null} the child read, or null
 */
function takeLeadingChild(node, child, processor, depth, flowTagnames, inlineTags, given) {
  if (!opensWithTag(node.content, child)) return null
  const first = processor.parse(node.content).children?.[0]
  // A tag on lines of its own is a block; one with more after it on its line opens a paragraph.
  const tag = first?.type === 'paragraph' ? first.children?.[0] : first
  // Where the child ends in the tag's words (the parse counts its places in them).
  const end = tag?.position?.end?.offset
  if (tag?.type !== 'enscribeTag' || tag.tagname !== child || typeof end !== 'number') return null
  if (node.contentPlaces) {
    placeIn([tag], node.contentPlaces)
    node.contentPlaces = placesFrom(node.contentPlaces, end)
  }
  node.content = node.content.slice(end)
  processNodes({ type: 'root', children: [tag] }, processor, depth + 1, flowTagnames, inlineTags, given)
  return tag
}

/**
 * Parse a content value (string or mixed array) through the inner pipeline, and place what it reads.
 *
 * @param {string | Array} content
 * @param {import('unified').Processor} processor
 * @param {boolean} keepParagraph - when true (flow content model), a single
 *   paragraph is kept wrapped; when false, it is unwrapped to inline children.
 * @param {ReadonlySet<string>} [inlineTags]
 * @param {Array<object>} [places] - the tag's record of where its words stand (`contentPlaces`)
 * @returns {{ content: Array, paragraphUnwrapped: boolean }} the flat array of mdast
 *   nodes (and preserved error nodes), and whether a lone paragraph was unwrapped
 */
function parseContent(content, processor, keepParagraph, inlineTags, places) {
  if (typeof content === 'string') {
    const root = processor.parse(content)
    if (places) placeIn(root.children, places)
    return extractFromRoot(root, keepParagraph)
  }
  // content is a (string | node)[] mix: the OUTER parse already tokenized inline
  // constructs inside the pipe body (sigil `^{}`/`_{}` → <sup>/<sub>, and
  // escape-error markers), fragmenting the raw string AROUND already-resolved
  // INLINE nodes. Those nodes are terminal — they must NOT be re-tokenized, and
  // the fragments around them form ONE inline run per paragraph. Parsing each
  // string segment INDEPENDENTLY and (for flow) wrapping each in its own <p>
  // would split one inline run across paragraphs — the #326 bug where
  // `<aside | A^{st}B>` rendered `<aside><p>A</p><sup>st</sup><p>B</p></aside>`.
  // Assemble the fragments + resolved nodes into coherent paragraph(s), merging
  // inline content across the boundaries, then apply the content-model decision
  // ONCE to the whole — so the run stays a single <p> (flow) or bare inline
  // (phrasing), exactly as the all-string case does.
  return applyContentModel(assembleMixedContent(content, processor, inlineTags, places), keepParagraph)
}

/**
 * Assemble a `(string | node)[]` pipe-content array into block nodes, merging
 * inline content across fragment / resolved-node boundaries. String fragments
 * are parsed through the inner pipeline; already-resolved nodes (sigil-produced
 * `<sup>`/`<sub>`, inline tags, escape-error markers) are spliced into the open
 * inline run AS-IS — terminal, never re-tokenized — so an inline node between
 * two text fragments stays inside one paragraph. A resolved node that is a block
 * (an importer's built paragraph, list, …: isBuiltBlock) closes the run and stands
 * as a block (#609). A blank-line break inside a
 * fragment (a non-final parsed paragraph) closes the current paragraph and
 * starts the next, so a genuinely multi-paragraph body still yields multiple
 * paragraphs (each correctly carrying its inline nodes).
 *
 * Where each part stands (#524): a string of words begins where the part before it ends, and a piece the
 * grammar built stands where its place, counted in the words, says. With the tag's record (`places`),
 * both are moved into its frame.
 *
 * @param {Array} content - the `(string | node)[]` mixed content
 * @param {import('unified').Processor} processor
 * @param {ReadonlySet<string>} [inlineTags] - the tags that sit in a line of text (the parser's set)
 * @param {Array<object>} [places] - the tag's record of where its words stand (`contentPlaces`)
 * @returns {import('mdast').Content[]} block nodes (paragraphs + any block passthrough)
 */
function assembleMixedContent(content, processor, inlineTags, places) {
  const blocks = []
  // A content array all built, with no bare words, is the container's list of blocks (an importer's, or
  // what a parse left): there a tag stands where the parser puts a tag that fills its line, by the set
  // the parser is handed (#666; recursive-content-spec.md, "A tag that is already built stands where the
  // parser would put it"). Where built words stand, it is a run, and every tag joins it.
  const blockList = !!inlineTags && content.every((item) => typeof item !== 'string' && !isBuiltWords(item))
  const standsAsBlock = (item) => isBuiltBlock(item) || (blockList && item.type === 'enscribeTag' && !inlineTags.has(item.tagname))
  let run = null
  const closeRun = () => {
    if (run) {
      blocks.push({ type: 'paragraph', children: run })
      run = null
    }
  }
  // Place one collapsed seam space onto the open run, merging into a trailing text node
  // when present (else a lone space node) so no adjacent-text-node split is introduced.
  const appendSeamSpace = (r) => {
    const last = r[r.length - 1]
    if (last && last.type === 'text') last.value += ' '
    else r.push({ type: 'text', value: ' ' })
  }
  // Where the next string of words begins in the tag's words.
  let cursor = 0
  for (let idx = 0; idx < content.length; idx += 1) {
    const item = content[idx]
    if (typeof item !== 'string') {
      if (places) {
        cursor = item.position.end.offset
        placeIn([item], places)
      }
      // A block that is already built ends the run of words before it, and stands as a block.
      if (standsAsBlock(item)) {
        closeRun()
        blocks.push(item)
        continue
      }
      // an already-resolved inline node — append to the open inline run (terminal)
      if (!run) run = []
      run.push(item)
      continue
    }
    // SEAM WHITESPACE — ROOT FIX (#348, retiring the #330 reconstruction). A string
    // fragment abuts resolved inline nodes at a SEAM, and its MEANINGFUL edge whitespace
    // (the space in `x ^{2}` / `1^{st} law`) sits right at that seam. `processor.parse`
    // parses each fragment as a paragraph and correctly trims paragraph-edge whitespace —
    // which is right for a paragraph but would swallow the seam space. So we EXTRACT the
    // fragment's edge whitespace HERE, before the parse, and place it explicitly across the
    // seam: the parser only ever sees the fragment CORE, never a meaningful space to lose,
    // so there is nothing to reconstruct afterwards (no transform-then-reverse). Rules, by
    // construction:
    //   - a BLANK-LINE edge is a paragraph break, not a seam space — it closes the run;
    //   - a lone space / soft break is a SEAM space only when a resolved node abuts that
    //     edge (leading: content already precedes in the run; trailing: a node follows) —
    //     otherwise it is a paragraph / body edge and stays trimmed;
    //   - the core (fragment minus its edge whitespace) is what the parser receives.
    // Keyed on the seam, not the sigil, so any mixed-array node is covered.
    const nextIsNode = idx + 1 < content.length && typeof content[idx + 1] !== 'string'
    const from = cursor
    cursor += item.length
    const leadWs = /^\s+/.exec(item)?.[0] ?? ''
    const rest = item.slice(leadWs.length)
    const trailWs = /\s+$/.exec(rest)?.[0] ?? ''
    const core = rest.slice(0, rest.length - trailWs.length)
    const leadBreak = /\r?\n[ \t]*\r?\n/.test(leadWs)
    const trailBreak = /\r?\n[ \t]*\r?\n/.test(trailWs)
    // A leading paragraph break ends the preceding node's paragraph.
    if (leadBreak) closeRun()
    // A seam space survives only when a resolved node abuts that edge.
    const leadSeam = !leadBreak && leadWs !== '' && run != null && run.length > 0
    const trailSeam = !trailBreak && trailWs !== '' && nextIsNode

    if (core === '') {
      // A whitespace-only fragment has no content to parse — it is purely the seam between
      // two nodes. A blank line closes the run; otherwise one collapsed seam space rides
      // across to the following node (a body-edge space, with no open run, is dropped).
      if (trailBreak) closeRun()
      else if (nextIsNode && run && run.length && !leadBreak) appendSeamSpace(run)
      continue
    }

    const parsed = processor.parse(core).children
    if (places) placeIn(parsed, places, from + leadWs.length)
    for (let i = 0; i < parsed.length; i += 1) {
      const block = parsed[i]
      if (block.type === 'paragraph') {
        // continue (or open) the inline run with this paragraph's inline children
        if (!run) run = []
        // place the leading seam space on the FIRST paragraph only (a later paragraph
        // begins after an internal blank line — a real edge). Merge into the first text
        // child so no adjacent-text-node split is introduced.
        if (i === 0 && leadSeam) {
          const first = block.children[0]
          if (first && first.type === 'text') first.value = ` ${first.value}`
          else block.children.unshift({ type: 'text', value: ' ' })
        }
        run.push(...block.children)
        // a paragraph that is not the last parsed block ends at an internal blank line
        if (i < parsed.length - 1) closeRun()
      } else {
        // a non-paragraph block (rare in inline pipe context) — flush + emit as-is
        closeRun()
        blocks.push(block)
      }
    }

    // Place the trailing seam space onto the still-open run (a resolved node follows).
    if (trailBreak) closeRun()
    else if (trailSeam && run && run.length) appendSeamSpace(run)
  }
  closeRun()
  return blocks
}

/**
 * Whether an already-built node is a block (recursive-content-spec.md, "A block that is already
 * built ends the run"; #609): Markdown's own answer for Markdown's own nodes (mdast-util-phrasing:
 * phrasing content is words, anything else — a paragraph, a list, a code block, a quotation — a
 * block), as the content-model check reads them. A tag, an error mark and raw HTML get no answer
 * from Markdown, and the parser does not know what kind a tag is: they join the run of words, as a
 * tag the outer parse resolved inside a pipe body always has.
 *
 * @param {object} node
 * @returns {boolean}
 */
function isBuiltBlock(node) {
  switch (node?.type) {
    case 'enscribeTag':
    case 'enscribeParseError':
    case 'enscribeTagError':
    case 'html':
      return false
    default:
      return !phrasing(node)
  }
}

/**
 * Whether an already-built node is words: phrasing content by Markdown's own answer (text that is not
 * only whitespace, emphasis, inline code, …). A tag, an error mark and raw HTML are not (#666).
 *
 * @param {object} node
 * @returns {boolean}
 */
function isBuiltWords(node) {
  switch (node?.type) {
    case 'enscribeTag':
    case 'enscribeParseError':
    case 'enscribeTagError':
    case 'html':
      return false
    case 'text':
      return node.value.trim() !== ''
    default:
      return phrasing(node)
  }
}

/**
 * Extract usable content nodes from a parsed mdast root, gated by the
 * element's content model (#326).
 *
 * Single-paragraph root, PHRASING content (`keepParagraph` false) → return the
 * paragraph's inline children directly (unwrap). A <p> is invalid inside a
 * phrasing element (e.g. `<em><p>x</p></em>`), so this is a correctness
 * requirement. Matches constructs like `<em | text>` → `<em>text</em>`.
 *
 * Single-paragraph root, FLOW content (`keepParagraph` true) → return the
 * root's children (the single `paragraph`), keeping the <p> wrapper so a
 * single-paragraph `<abstract | text>` renders `<abstract><p>text</p></abstract>`,
 * consistent with the multi-paragraph case.
 *
 * Multi-child root → return the root's children (block-level structure).
 * This handles multi-paragraph content like `<aside | para1\n\npara2>`.
 *
 * @param {import('mdast').Root} root
 * @param {boolean} keepParagraph - flow content model keeps the single <p>.
 * @returns {{ content: import('mdast').Content[], paragraphUnwrapped: boolean }}
 */
function extractFromRoot(root, keepParagraph) {
  return applyContentModel(root.children, keepParagraph)
}

/**
 * Apply the #326 content-model decision to a list of block nodes. PHRASING
 * (`keepParagraph` false) unwraps a lone paragraph to its inline children — a
 * `<p>` is invalid inside a phrasing element, so this is a correctness
 * requirement. FLOW (`keepParagraph` true) keeps the `<p>` wrapper so a
 * single paragraph matches the multi-paragraph case. Multi-block content is
 * returned unchanged. TIGHT/LOOSE (`keepParagraph` is `TIGHT_LOOSE`, a list's
 * item) counts paragraphs: exactly one is unwrapped where it stands, beside any
 * other block; more are kept (#484). The gate asks the same function for an item
 * it assembles. The all-string and mixed-array paths share this single
 * decision, so an inline run wraps (or unwraps) identically however the outer
 * parse fragmented it. It also reports whether it unwrapped, which the caller
 * records on the tag (`paragraphUnwrapped`, #506).
 *
 * @param {import('mdast').Content[]} blocks
 * @param {boolean|'tight-loose'} keepParagraph - flow keeps the single `<p>`; tight/loose counts paragraphs.
 * @returns {{ content: import('mdast').Content[], paragraphUnwrapped: boolean }}
 */
export function applyContentModel(blocks, keepParagraph) {
  if (keepParagraph === TIGHT_LOOSE) {
    const paragraphs = blocks.filter((block) => block.type === 'paragraph')
    if (paragraphs.length !== 1) return { content: blocks, paragraphUnwrapped: false }
    return { content: blocks.flatMap((block) => (block === paragraphs[0] ? block.children : [block])), paragraphUnwrapped: true }
  }
  if (!keepParagraph && blocks.length === 1 && blocks[0].type === 'paragraph') {
    return { content: blocks[0].children, paragraphUnwrapped: true }
  }
  return { content: blocks, paragraphUnwrapped: false }
}

/**
 * The third content-model state, tight/loose (notes/specs/shape-tokens.md, "The tight/loose state, for a list's
 * item"; #484): a tag that holds exactly one paragraph shows it bare, beside any other block it holds; one that holds
 * more keeps each paragraph. Passed where `keepParagraph` goes, in place of a boolean.
 */
export const TIGHT_LOOSE = 'tight-loose'

/** A tag's content model, for `applyContentModel`: flow keeps its paragraph, tight/loose counts them, phrasing
 *  unwraps one. */
function contentModelOf(tagname, flowTagnames, given = {}) {
  if (flowTagnames?.has(tagname)) return true
  if (given.tightLooseTagnames?.has(tagname)) return TIGHT_LOOSE
  return false
}

/**
 * Return the content array as a children-compatible array for `visit`.
 * Handles both inline arrays (from single-paragraph unwrap) and block arrays.
 *
 * @param {Array|null} content
 * @returns {Array}
 */
function toChildren(content) {
  return Array.isArray(content) ? content : []
}
