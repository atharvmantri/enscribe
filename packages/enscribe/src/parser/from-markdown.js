/**
 * mdast-util-from-markdown extension for enscribe tags.
 *
 * Thin delegator: the micromark finder emits `enscribeTagRaw` containing the
 * full raw source of each construct. This extension serializes that token and
 * passes it to the Peggy parser, which handles all grammar semantics.
 *
 * For single-line constructs the finder emits one `enscribeTagRaw` chunk; for
 * multi-line flow constructs it emits multiple `enscribeTagRaw` chunks (one per
 * line segment) with `lineEnding` sibling tokens between them. `exitEnscribeTag`
 * serializes the *whole* `enscribeTag` token span at once (`sliceSerialize` on
 * the outer span) and passes that source to the Peggy grammar. (An earlier
 * per-chunk `_rawChunks` accumulation was removed — it returned "" for lines
 * after the first on text-position multi-line tags; see the note at
 * `exitEnscribeTag` below.)
 *
 * For long-form tags the finder emits four token types instead of one raw span:
 *   enscribeLongFormTag        (outer container)
 *   enscribeLongFormOpen       (the opening `<tagname attrs>`, may span lines)
 *   enscribeLongFormContent    (verbatim content; may appear multiple times,
 *                                concatenated — see syntax.js for why)
 *   enscribeLongFormClose      (the `</tagname>` closer; absent on EOF)
 *
 * Missing close detection: if no `enscribeLongFormClose` exit fires before
 * `enscribeLongFormTag` exits, the node is converted to `enscribeTagError`.
 */

import { parse as peggyParse } from './generated/parser.js'
import { getContentHandler } from '../core/dsl-registry.js'
import { defaultEnscribeTagAttrs } from '../interpreter/lib/default-tag-attrs.js'

/**
 * The tag the `<^ …>` footnote sigil means (#416): the one statement of that mapping. The desugar
 * below reads it, and so does the footnote sigil's whole-line construct (syntax.js), which declines
 * the sigil wherever this tag sits in a line of text (#483). A literal of the parser's own sugar,
 * like the `^{}` / `_{}` shortcuts' `sup` / `sub`; notes/specs/principles.md lists the names the
 * parser knows.
 */
export const FOOTNOTE_SIGIL_TAGNAME = 'note'

// Node types that the built-in onexitlineending treats as containers for
// end-of-line characters. This list mirrors mdast-util-from-markdown's
// canContainEols default: ['emphasis', 'fragment', 'heading', 'paragraph',
// 'strong']. The 'fragment' type is what matters most: mdast-util-from-markdown
// pushes a `fragment` node via buffer() when entering fenced code block content,
// and newlines between codeFlowValue tokens must land in that fragment.
const MDAST_CAN_CONTAIN_EOLS = new Set([
  'emphasis',
  'fragment',
  'heading',
  'paragraph',
  'strong',
])

/**
 * @returns {import('mdast-util-from-markdown').Extension}
 */
export function enscribeFromMarkdown() {
  return {
    enter: {
      enscribeItem: enterEnscribeItem,
      enscribeTag: enterEnscribeTag,
      enscribeLongFormTag: enterEnscribeLongFormTag,
      tableHead: enterPipeTableHead,
    },
    exit: {
      enscribeItemPrefix: exitEnscribeItemPrefix,
      enscribeItem: exitEnscribeItem,
      enscribeTag: exitEnscribeTag,
      enscribeLongFormOpen: exitEnscribeLongFormOpen,
      enscribeLongFormContent: exitEnscribeLongFormContent,
      enscribeLongFormClose: exitEnscribeLongFormClose,
      enscribeLongFormTag: exitEnscribeLongFormTag,
      // Capture line endings inside long-form tags. The syntax.js tokenizer emits
      // explicit lineEnding void-tokens (required by micromark's subtokenize
      // algorithm for multi-line flow constructs). We recapture them here so that
      // node.content includes the newlines, not just the line text.
      lineEnding: exitLineEnding,
    },
  }
}

// ─── A pipe table keeps its source rows (#478) ─────────────────────────────

/**
 * Keep a Markdown pipe table's source text on its mdast `table` node, as `source`.
 *
 * remark-gfm reads the table's rows into cells but does not keep the rows themselves. The
 * canonical node of a pipe table holds them: they are the content of `<table md>`, and what
 * `enscribe lift` writes back (the gate copies `source` there — normalize-to-canonical.js).
 * It is the same thing remark-math does for math, whose node keeps its TeX as `value`.
 *
 * The text cannot be recovered later. The document source is not in reach of the gate on
 * every path, and a table inside a tag's content is positioned in that content, not in the
 * document. Here it is one `sliceSerialize` of the table's own token, which also leaves out
 * the block quote or list prefix of each line.
 *
 * `tableHead` is a token type of remark-gfm's table construct that its own from-markdown
 * extension does not handle, so this handler is never replaced, whichever of the two
 * extensions is registered first. It fires once per table, right after remark-gfm has opened
 * the table: the open token and the open node are both that table.
 */
function enterPipeTableHead() {
  const [tableToken] = this.tokenStack[this.tokenStack.length - 1] ?? []
  const table = this.stack[this.stack.length - 1]
  if (tableToken?.type === 'table' && table?.type === 'table') {
    table.source = this.sliceSerialize(tableToken)
  }
}

// ─── A tag inside a table cell: the table's escaped pipes (#478) ───────────

/**
 * The source of an Enscribe tag, with the escapes that belong to the TABLE removed when the
 * tag sits in a Markdown table cell.
 *
 * In a table row every `|` is a column boundary unless it is written `\|`. So a tag that
 * carries its own pipe is written `<b \| x>` in a cell. That backslash is the table's syntax,
 * not the tag's: once the row has been cut into cells it has done its job, and the tag is
 * `<b | x>`. Left in, the grammar reads it as an argument of the tag (`<a URL \| text>`
 * rendered `href="\"`), and the tag in a cell is not the node it is anywhere else.
 *
 * The precedent is the Markdown library's own treatment of a code span in a cell:
 * mdast-util-gfm-table's `exitCodeText` runs `value.replace(/\\([\\|])/g, …)` when
 * `this.data.inTable`, turning `\|` into `|` and leaving `\\` alone. This is the same
 * expression under the same flag, applied to a tag's source before the grammar reads it.
 * (The flag is set by that library for the span of a table; it is unset outside one, so a
 * tag in prose is untouched.)
 */
function tableCellSource(context, source) {
  if (!context.data.inTable) return source
  return source.replace(/\\([\\|])/g, (escaped, char) => (char === '|' ? char : escaped))
}

// ─── Short-form (sigil + named + shortcut) ─────────────────────────────────

function enterEnscribeTag(token) {
  // Push a minimal stub; exitEnscribeTag fills in the real fields.
  this.enter({ type: 'enscribeTag' }, token)
}

function exitEnscribeTag(token) {
  const node = this.stack[this.stack.length - 1]
  // Serialize the entire span of the enscribeTag outer token. This span runs
  // from `<` to just after `>` and includes embedded newlines regardless of
  // whether the tag was parsed in flow or text position. Per-line chunk
  // serialization (the former _rawChunks approach) does not work for text-
  // position multi-line tags because sliceSerialize on cross-line text chunks
  // returns "" for lines after the first. The outer token span is always
  // correct: micromark tracks start/end offsets as absolute positions in the
  // input buffer, and sliceSerialize reads directly from that buffer.
  const raw = this.sliceSerialize(token)
  // What the tag's grammar reads. In a table cell that is `raw` without the table's escapes.
  const source = tableCellSource(this, raw)

  // Inline TeX shortcut: ^{...} → sup, _{...} → sub.
  // Source starts with ^ or _ (not <). Handled directly without Peggy — no
  // grammar step needed. buildShortcutNode matches the node shape emitted by
  // G1a's SuperscriptShortcut / SubscriptShortcut grammar rules field-for-field.
  if (source[0] === '^' || source[0] === '_') {
    buildShortcutNode(node, source)
    this.exit(token)
    return
  }

  // List item marker `<li>` / `<->` / `<*>` read by a text-position tokenizer: a marker in the
  // middle of a line (one at a line's start is the item container, below). Built as the
  // container's marker is, without Peggy; it has no list to belong to (lists.md, "Recognition").
  if (source.startsWith('<li>') || source.startsWith('<->') || source.startsWith('<*>')) {
    buildItemMarkerNode(node, source)
    this.exit(token)
    return
  }

  // `<^ …>` footnote sigil (#416): sugar for `<note | …>`. A thin parse-time
  // DESUGAR — rewrite the source prefix `<^` to `<note |` and parse the NOTE
  // longhand, so the footnote reuses the note machinery entirely (grammar,
  // content handler, recursive-content, numbering, JATS) and is byte-identical
  // to `<note | …>` by construction. The caret tokenizer (syntax.js) already
  // claimed the span with the same `>`-close / depth-aware content model the note
  // uses, so the rewritten source parses cleanly. v1 is content-only: everything
  // after `<^ ` becomes the note's pipe content (an `#id` / `| ` in the body is
  // literal text, not an attribute). NB source[0] is `<` here, so the `^{…}` sup
  // shortcut (handled above by the source[0] === '^' branch) is unaffected.
  const parseSource = source.startsWith('<^') ? `<${FOOTNOTE_SIGIL_TAGNAME} |` + source.slice(2) : source;

  // A tag the finder ran to the end of its input without its closer (#562). The error is made
  // here, without the grammar: the grammar would read all of it to fail on it, or, for a sigil
  // whose shorter closer ends the span (`a <$$ x $>`), read it as the shorter sigil, which a
  // sigil's mirrored closer does not allow (main did so only where that closer ended the
  // paragraph; elsewhere it failed). It keeps the whole span as
  // `source` (an error writes back as typed) and, as `content`, what followed the opener, with the
  // point where that began: the always-render recovery reads it again as document flow
  // (plugins/recover-unclosed-tags.js).
  if (token._enscribeUnclosed && token._enscribeContentStart) {
    const at = token._enscribeContentStart
    const opener = raw.slice(0, at.offset - token.start.offset)
    const sigil = /^<([#$`]+)/.exec(opener)
    node.type = 'enscribeTagError'
    node.source = raw
    node.form = 'short'
    node.content = raw.slice(opener.length)
    node.contentStart = { line: at.line, column: at.column, offset: at.offset }
    node.error = sigil ? `sigil has no closing \`${sigil[1]}>\`` : 'tag has no closing `>`'
    this.exit(token)
    return
  }

  try {
    const { typedContent, ...parsed } = peggyParse(parseSource)
    Object.assign(node, parsed)
    // Set contentHandler for all short-form tags (named and sigil). The grammar
    // doesn't call getContentHandler; we do it here, mirroring the long-form path.
    if (node.tagname) {
      node.contentHandler = getContentHandler(node.tagname)
      // isOpaqueContent: false for default-handler tags (prose, will be recursively
      // parsed). True for DSL/math/code tags (intentionally opaque). This is set
      // at parse time — the flag reflects the node's relationship to its content,
      // not the processing stage.
      if (node.contentHandler === 'default' && node.content !== null) {
        node.isOpaqueContent = false
      }
      // Pipe content that is never read as prose is kept as typed (#482, Q6): no escape, shortcut or span
      // in it means anything, so the grammar's reading of them is put aside.
      if (node.contentHandler !== 'default' && typedContent !== undefined) node.content = typedContent
      if (node.contentHandler === 'code-block' && typeof node.content === 'string') node.content = codeBlockText(node.content)
    }
  } catch (err) {
    // Malformed construct: the micromark finder accepted the boundaries but
    // the grammar rejected the interior. Preserve source for diagnostics — as the
    // author typed it (`raw`), so the error shows, and writes back, their characters.
    node.type = 'enscribeTagError'
    node.source = raw
    node.error = err.message
  }
  this.exit(token)
}

/**
 * Build a shortcut enscribeTag node in-place from the serialized token source.
 *
 * Matches the node shape emitted by G1a's SuperscriptShortcut / SubscriptShortcut
 * grammar rules exactly — field for field — so top-level prose shortcuts and
 * in-tag shortcuts produce identical nodes downstream.
 *
 * @param {object} node  - The enscribeTag stub to modify in-place.
 * @param {string} source - Serialized token text, e.g. "^{st}" or "_{2}".
 */
function buildShortcutNode(node, source) {
  const tagname = source[0] === '^' ? 'sup' : 'sub'

  if (source[source.length - 1] !== '}') {
    // No closing } — tokenizer exited on EOF or line ending. Unterminated shortcut.
    Object.assign(node, { type: 'enscribeParseError', subtype: 'unterminated-shortcut', source })
    return
  }

  const content = source.slice(2, -1) // strip trigger+{ and closing }

  if (content === '') {
    // ^{} or _{} — empty braces.
    Object.assign(node, { type: 'enscribeParseError', subtype: 'empty-shortcut', source })
    return
  }

  Object.assign(node, {
    type: 'enscribeTag',
    form: 'shortcut',
    tagname,
    contentHandler: 'default',
    content,
    isOpaqueContent: false,
    ...defaultEnscribeTagAttrs(),
  })
}

/**
 * Build an open list item-marker enscribeTag node in-place from the serialized
 * source.
 *
 * The marker is one of `<li>` (named), `<->`, or `<*>` (sigils). The marker is only
 * the marker (#484): the node's `content` is the empty string, and the item's
 * content is the blocks that follow it, which enscribeListStructuring attaches to
 * it per the open-marker / peer-close model and lowers to a markdown `listItem`.
 * (`content` stays a string, not null: the write-back of a marker outside a list
 * reads it.) The transient `tagname` (`list-item`) never reaches a renderer inside
 * a list; it is consumed by that lowering pass.
 *
 * @param {object} node   - The enscribeTag stub to modify in-place.
 * @param {string} source - Serialized token text: the marker, e.g. "<li>".
 */
function buildItemMarkerNode(node, source) {
  // The marker's kind.
  let marker
  if (source.startsWith('<li>')) marker = 'li'
  else if (source.startsWith('<->')) marker = '-'
  else if (source.startsWith('<*>')) marker = '*'
  else {
    // Defensive: the marker tokenizer only emits `<li>` / `<->` / `<*>` spans, so
    // this should be unreachable. Treat a malformed span as a parse error rather
    // than silently dropping it.
    Object.assign(node, { type: 'enscribeParseError', subtype: 'unrecognized-item-marker', source })
    return
  }

  Object.assign(node, {
    type: 'enscribeTag',
    form: 'item-marker',
    tagname: 'list-item',
    marker,
    content: '',
    isOpaqueContent: false,
    contentHandler: 'default',
    ...defaultEnscribeTagAttrs(),
  })
}

// ─── List item container (#484) ────────────────────────────────────────────
//
// syntax.js reads an item marker as a container that holds the item's lines. The tree keeps the
// shape the list stage reads (plugins/list-structuring.js): the marker as an empty `list-item`
// node, then the item's blocks as its siblings. The container node lives only between its enter
// and its exit.

function enterEnscribeItem(token) {
  this.enter({ type: 'enscribeItem', children: [] }, token)
}

function exitEnscribeItemPrefix(token) {
  const item = this.stack[this.stack.length - 1]
  const marker = { type: 'enscribeTag' }
  buildItemMarkerNode(marker, this.sliceSerialize(token).trimEnd())
  marker.position = { start: { ...token.start }, end: { ...token.end } }
  item.children.push(marker)
}

function exitEnscribeItem(token) {
  const item = this.stack[this.stack.length - 1]
  this.exit(token)
  const parent = this.stack[this.stack.length - 1]
  parent.children.splice(parent.children.lastIndexOf(item), 1, ...item.children)
}

// ─── Long-form ─────────────────────────────────────────────────────────────

function enterEnscribeLongFormTag(token) {
  this.enter(
    {
      type: 'enscribeTag',
      form: 'long',
      tagname: null,
      ...defaultEnscribeTagAttrs(),
      content: '',
      isOpaqueContent: true,
      contentHandler: 'default',
      _hasClose: false,
      _inOpener: true,
    },
    token,
  )
}

function exitEnscribeLongFormOpen(token) {
  const node = this.stack[this.stack.length - 1]
  node._inOpener = false
  // Where the content begins: kept on the node if the tag turns out to be unclosed (#562).
  node._contentStart = { line: token.end.line, column: token.end.column, offset: token.end.offset }
  const rawOpen = this.sliceSerialize(token)
  const openSource = tableCellSource(this, rawOpen)
  try {
    // The opening tag `<tagname attrs>` is a valid short-form named tag.
    // Parse it with Peggy to extract tagname and all attribute fields.
    const parsed = peggyParse(openSource)
    node.tagname = parsed.tagname
    node.positional = parsed.positional
    node.booleans = parsed.booleans
    node.kwargs = parsed.kwargs
    // #171: carry @ref attributes from the opener — long-form `<ref @id>…</ref>`
    // must not silently drop the reference. Defaults to [] (canonical shape).
    node.atRefs = parsed.atRefs ?? []
    // The arguments as written, as a short-form node keeps them (a <cite> reads its interior from them):
    // an unclosed long form read as the tag with no content keeps them (#596, recover-unclosed-tags.js).
    node.rawArgs = parsed.rawArgs ?? ''
    node.id = parsed.id
    node.classes = parsed.classes
    node.contentHandler = getContentHandler(parsed.tagname)
    // isOpaqueContent: false for default-handler long-form tags (aside,
    // blockquote, note, table — prose content, will be recursively parsed).
    // True for DSL tags (csv, math, etc. — intentionally opaque source).
    node.isOpaqueContent = node.contentHandler !== 'default'
  } catch (err) {
    node.type = 'enscribeTagError'
    node.source = rawOpen
    node.error = err.message
  }
}

function exitEnscribeLongFormContent(token) {
  const node = this.stack[this.stack.length - 1]
  // Guard against zero-length tokens at EOF (start === end offset). These are
  // produced when content(null) exits an enscribeLongFormContent that was
  // entered by notClose() just before EOF — sliceSerialize would crash on the
  // null chunk at that position.
  if (node.type === 'enscribeTag' && token.start.offset < token.end.offset) {
    node.content += tableCellSource(this, this.sliceSerialize(token))
  }
}

function exitLineEnding(token) {
  // Fires for every lineEnding exit event in the document because the enscribe
  // from-markdown extension registers this handler via Object.assign, which
  // REPLACES (not extends) the built-in onexitlineending in mdast-util-from-
  // markdown. We must therefore replicate the built-in behaviour here in
  // addition to our own enscribe-specific handling.
  const node = this.stack[this.stack.length - 1]

  // Case 1: inside a long-form enscribe tag — append \n to node.content.
  if (node?.type === 'enscribeTag' && node.form === 'long' && !node._hasClose && !node._inOpener) {
    node.content += this.sliceSerialize(token)
    return
  }

  // Case 2: replicate built-in onexitlineending for all other node types.
  //
  // The built-in handler: if canContainEols includes the context type (and we're
  // not slurping a setext heading), call onenterdata + onexitdata to append the
  // newline to the current text accumulation. The 'fragment' case is critical:
  // mdast-util-from-markdown pushes a fragment via buffer() before fenced code
  // block content, so lineEnding tokens between codeFlowValue tokens must land
  // in that fragment — otherwise code.value loses its \n characters.
  if (this.data.setextHeadingSlurpLineEnding) return
  if (!node?.children || !MDAST_CAN_CONTAIN_EOLS.has(node.type)) return

  const eol = this.sliceSerialize(token)
  const siblings = node.children
  const tail = siblings[siblings.length - 1]
  if (tail?.type === 'text') {
    tail.value += eol
    tail.position.end = token.end
  } else {
    siblings.push({
      type: 'text',
      value: eol,
      position: { start: token.start, end: token.end },
    })
  }
}

function exitEnscribeLongFormClose(token) {
  const node = this.stack[this.stack.length - 1]
  node._hasClose = true
}

/**
 * Where a code block's text begins: on the line after its opener (shorthand-syntax.md, "Sigil-tag and DSL-tag
 * verbatim content"; #480). Where the opener ends its line (`<``` python |`, `<code-block python>`), the line
 * break after it is the opener's, not the text's, so it is not kept; every other character is, a blank first
 * line the author wrote and the spaces around a sign written on one line among them. The one rule, asked by
 * the sign and by the long form, so they hold the text a Markdown fence holds (the lines between its fences).
 * The trailing line break, before the closer, is the text's: the fence keeps it too.
 * @param {string} content - the text as it stands between the opener and the closer
 * @returns {string}
 */
function codeBlockText(content) {
  return content.replace(/^\n/, '')
}

function exitEnscribeLongFormTag(token) {
  const node = this.stack[this.stack.length - 1]
  if (!node._hasClose && node.type !== 'enscribeTagError') {
    // EOF reached before `</tagname>` — the finder emitted no close token.
    node.type = 'enscribeTagError'
    node.error = 'long-form tag has no closing tag'
    // The point where `content` begins, for the recovery's positions (#562).
    node.contentStart = node._contentStart
  } else if (node.contentHandler === 'code-block' && typeof node.content === 'string') {
    node.content = codeBlockText(node.content)
  }
  delete node._hasClose
  delete node._inOpener
  delete node._contentStart
  this.exit(token)
}
