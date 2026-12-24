/**
 * mdast-util-from-markdown extension for enscribe tags.
 *
 * Thin delegator: the micromark finder emits `enscribeTagRaw` containing the
 * full raw source of each construct. This extension serializes that token and
 * passes it to the Peggy parser, which handles all grammar semantics.
 *
 * For single-line constructs the finder emits one `enscribeTagRaw` chunk; for
 * multi-line constructs it emits one `enscribeTagRaw` chunk per line, each entered
 * at its line's first character, with `lineEnding` sibling tokens between them.
 * `exitEnscribeTag` serializes the *whole* `enscribeTag` token span at once
 * (`sliceSerialize` on the outer span) and passes that source to the Peggy grammar.
 * The chunks and line endings say where each line of it stands in the file: the
 * tag's record of where its words stand (`contentPlaces`, #524) is made from them.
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

import { SHORTCUT_SIGNS, SHORTCUT_BRACES } from '../core/tagname-sigil-map.js'
import { parse as peggyParse } from './generated/parser.js'
import { getContentHandler } from '../core/dsl-registry.js'
import { defaultEnscribeTagAttrs } from '../interpreter/lib/default-tag-attrs.js'
import { textAfterOpener } from '../core/code-block-text.js'
import { placeAt, endAt, placesFrom } from '../core/content-places.js'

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
      // Markdown's marks (#815; source-constructs.md): recorded when each token opens, as the tree builder handles the
      // closing of some of them itself (a heading's `#` sets its depth).
      ...Object.fromEntries(MARKDOWN_MARK_TOKENS.map((type) => [type, enterMarkdownMark])),
      escapeMarker: enterEscapeMarker,
      // Where each line of a fence's code stands (#17), then the tree builder's own reading of the line.
      codeFlowValue: enterCodeFlowValue,
    },
    exit: {
      enscribeItemPrefix: exitEnscribeItemPrefix,
      enscribeItem: exitEnscribeItem,
      enscribeTag: exitEnscribeTag,
      enscribeTagRaw: exitEnscribeTagRaw,
      enscribeLongFormOpen: exitEnscribeLongFormOpen,
      enscribeLongFormContent: exitEnscribeLongFormContent,
      enscribeLongFormClose: exitEnscribeLongFormClose,
      enscribeLongFormTag: exitEnscribeLongFormTag,
      // Capture line endings inside tags. The syntax.js tokenizer emits explicit
      // lineEnding void-tokens (required by micromark's subtokenize algorithm for
      // multi-line flow constructs). We recapture them here so that a long form's
      // node.content includes the newlines, not just the line text, and so that a
      // tag's record says where each of its lines stands.
      lineEnding: exitLineEnding,
      // An ordered list's number, a mark with the `.` or `)` after it (#815). The tree builder reads it on its opening.
      listItemValue: exitListItemValue,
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
 * The text cannot be recovered later: the document source is not in reach of the gate on
 * every path. Here it is one `sliceSerialize` of the table's own token, which also leaves out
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
  // Push a minimal stub; exitEnscribeTag fills in the real fields. `_pieces` gathers the tag's lines and line
  // endings as the finder cut them, for its record of where its words stand (#524).
  this.enter({ type: 'enscribeTag', _pieces: [] }, token)
}

/**
 * One line's chunk of a short tag (#524). A line with nothing on it before its line ending has none. Whether a chunk
 * is empty is told by where it starts and ends in the parser's stream, not by offsets: what is left of a tab that a
 * list item or quotation took is in the stream and in the words, and moves no offset. `_index` and `_bufferIndex` are
 * micromark's own fields, not part of its public API: if a version of micromark changes them, the case "a line that
 * holds only part of a tab keeps its place in the record" in test/content-places.test.js fails.
 */
function exitEnscribeTagRaw(token) {
  const node = this.stack[this.stack.length - 1]
  if (token.start._index === token.end._index && token.start._bufferIndex === token.end._bufferIndex) return
  node._pieces.push({ text: this.sliceSerialize(token), start: token.start, end: token.end })
}

function exitEnscribeTag(token) {
  const node = this.stack[this.stack.length - 1]
  // Serialize the entire span of the enscribeTag outer token: what the grammar
  // reads. This span runs from `<` to just after `>` and includes embedded
  // newlines, whether the tag was parsed in flow or text position. The tag's
  // lines are read one by one as well (exitEnscribeTagRaw), for its record of
  // where its words stand: each line's chunk is entered at that line's first
  // character (syntax.js, lineEndingInRaw), and serializes as that line's text.
  const raw = this.sliceSerialize(token)
  // What the tag's grammar reads. In a table cell that is `raw` without the table's escapes.
  const source = tableCellSource(this, raw)
  // The tag's lines, for its record of where its words stand (#524). A `^{…}` / `_{…}` is cut into none: it is
  // one line, the token itself.
  const pieces = node._pieces.length ? node._pieces : [{ text: raw, start: token.start, end: token.end }]
  delete node._pieces

  // Inline TeX shortcut: ^{...} → sup, _{...} → sub.
  // Source starts with ^ or _ (not <). Handled directly without Peggy — no
  // grammar step needed. This is the one place a shortcut becomes a node: in a
  // tag's pipe content or a sign's title the grammar keeps it as typed, and the
  // prose reading of that content comes here (#799).
  if (source[0] === '^' || source[0] === '_') {
    buildShortcutNode(node, source)
    // With no closing brace, its opening is the error, as a tag's with no closer is (#815).
    if (node.subtype === 'unterminated-shortcut') {
      const record = recordOf(pieces, this.data.inTable)
      node.constructs = [{ kind: 'error', start: placeAt(record, 0), end: endAt(record, 2) }]
    }
    // Its words begin after the mark and the brace; its signs are the mark with the brace, and the closing brace.
    if (node.type === 'enscribeTag') {
      const record = recordOf(pieces, this.data.inTable)
      node.contentPlaces = placesFrom(record, 2)
      node.constructs = [
        { kind: 'sign', start: placeAt(record, 0), end: endAt(record, 2) },
        { kind: 'words', start: placeAt(record, 2), end: endAt(record, source.length - 1) },
        { kind: 'sign', start: placeAt(record, source.length - 1), end: endAt(record, source.length) },
      ]
    }
    this.exit(token)
    return
  }

  // List item marker `<li>` / `<->` / `<*>` read by a text-position tokenizer: a marker in the
  // middle of a line (one at a line's start is the item container, below). Built as the
  // container's marker is, without Peggy; it has no list to belong to (lists.md, "Recognition").
  if (source.startsWith('<li>') || source.startsWith('<->') || source.startsWith('<*>')) {
    buildItemMarkerNode(node, source)
    node.constructs = [{ kind: 'sign', start: point(token.start), end: point(token.end) }]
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
    // As typed: the table's escapes are kept, as they are in `source`.
    const record = recordOf(pieces, false)
    const opener = raw.slice(0, indexAt(record, token._enscribeContentStart))
    const sigil = /^<([#$`]+)/.exec(opener)
    node.type = 'enscribeTagError'
    node.source = raw
    node.form = 'short'
    node.content = raw.slice(opener.length)
    node.contentPlaces = placesFrom(record, opener.length)
    node.error = sigil ? `sigil has no closing \`${sigil[1]}>\`` : 'tag has no closing `>`'
    this.exit(token)
    return
  }

  try {
    // `contentAt`: where the grammar began reading the tag's words, in `parseSource` (#524).
    const { typedContent, contentAt, ...parsed } = peggyParse(parseSource)
    // Markdown's marks recorded on the tag while it was open (a quotation's `>` on its later lines) are its too.
    const marks = node.constructs ?? []
    Object.assign(node, parsed)
    const record = recordOf(pieces, this.data.inTable)
    // The footnote sign's words stand where they stand in `source`, behind `<^` where the grammar read `<note |`.
    const shift = parseSource.length - source.length
    if (contentAt && node.content != null) node.contentPlaces = placesFrom(record, contentAt.offset - shift)
    // The tag's parts, as the grammar read them, placed in the file (#815). The footnote sign's opening is its `<^`.
    node.constructs = [...marks, ...partsInFile(parsed.constructs ?? [], record, shift, this.data.inTable)]
    // Where each setting's value stands (recursive-content-spec.md, "valuePlaces"): read as content, it is placed so.
    const values = valuePlacesOf(parsed.constructs ?? [], record, shift)
    if (values) node.valuePlaces = values
    if (shift) node.constructs.unshift({ kind: 'sign', start: placeAt(record, 0), end: endAt(record, 2) })
    // Set contentHandler for all short-form tags (named and sigil). The grammar does not set it on the
    // nodes it makes (it asks the registry only whether a nested long form is read whole, #812); we do it
    // here, mirroring the long-form path.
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
      if (node.contentHandler === 'code-block' && typeof node.content === 'string') keepTextAfterOpener(node)
    }
    // Its words, from where they begin to where its closer begins.
    if (node.contentPlaces && node.content != null) {
      const closer = node.constructs[node.constructs.length - 1]
      node.constructs.push({ kind: 'words', start: placeAt(node.contentPlaces, 0), end: closer.start })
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

// ─── Markdown's marks (#815; source-constructs.md) ─────────────────────────
// micromark has a token for each of Markdown's marks; the tree keeps none. Each is recorded, when its token opens, on
// the node that is open then (the emphasis node for its `*`, the heading for its `#`, the list item for its marker, the
// paragraph around a quotation's `>` on a later line), and the one mover moves it with that node.

const MARKDOWN_MARK_TOKENS = [
  'emphasisSequence', 'strongSequence', 'strikethroughSequence', 'atxHeadingSequence', 'setextHeadingLineSequence',
  'listItemMarker', 'blockQuoteMarker', 'tableCellDivider', 'tableDelimiterMarker', 'tableDelimiterFiller',
  'codeFencedFenceSequence', 'codeTextSequence', 'mathTextSequence', 'mathFlowFenceSequence', 'thematicBreakSequence',
  'gfmFootnoteCallLabelMarker', 'gfmFootnoteCallMarker', 'gfmFootnoteDefinitionLabelMarker',
  'gfmFootnoteDefinitionMarker', 'definitionMarker', 'taskListCheckMarker',
]

function enterMarkdownMark(token) {
  const node = openNode(this)
  ;(node.constructs ??= []).push({ kind: 'md-mark', start: point(token.start), end: point(token.end) })
}

function exitListItemValue(token) {
  const node = openNode(this)
  ;(node.constructs ??= []).push({ kind: 'md-mark', start: point(token.start), end: point(token.end) })
}

/** An escape: its `\` and the one character it escapes. */
function enterEscapeMarker(token) {
  const node = openNode(this)
  const end = point(token.end)
  ;(node.constructs ??= []).push({ kind: 'escape', start: point(token.start), end: { ...end, column: end.column + 1, offset: end.offset + 1 } })
}

// ─── Where a fence's code stands (#17) ─────────────────────────────────────
// recursive-content-spec.md, "Where a node stands": a fence's code carries `contentPlaces`, as a tag's words do, so the
// editor can read an example of Enscribe in it where it stands. The tree builder reads the code into a buffer it opens
// after the opening fence, a line's text and a line ending at a time; each is recorded on the fence as it is read, at
// the index the buffer has reached. The first is the line ending after the opening fence, which the tree builder takes
// out of the code: it has no entry, and the index is counted after it.

/** A line of a fence's code: where it stands, then the tree builder's own reading of it (its `data` handler). */
function enterCodeFlowValue(token) {
  if (this.data.flowCodeInside) placeFencePiece(this, { text: this.sliceSerialize(token), start: token.start, end: token.end })
  this.config.enter.data.call(this, token)
}

/** Record where a piece of a fence's code stands, on the fence, before the tree builder reads it into its buffer. */
function placeFencePiece(context, piece) {
  const buffer = context.stack[context.stack.length - 1].children
  const read = buffer.reduce((length, child) => length + (child.value ?? '').length, 0)
  if (!read) return
  // The tree builder takes out the line ending after the opening fence, if there is one; the code is counted after it.
  const at = read - (/^(\r?\n|\r)/.exec(buffer[0].value ?? '')?.[0].length ?? 0)
  const fence = openNode(context)
  ;(fence.contentPlaces ??= []).push(...recordOf([piece], false).map((entry) => ({ ...entry, at: entry.at + at })))
}

/**
 * The node open now: the last on the stack that is not the tree builder's `fragment`, which it opens to gather a code
 * span's or math's text and throws away.
 */
function openNode(context) {
  for (let i = context.stack.length - 1; i > 0; i--) if (context.stack[i].type !== 'fragment') return context.stack[i]
  return context.stack[0]
}

// ─── Where a tag's words stand (#524) ───────────────────────────────────────
// recursive-content-spec.md, "Where a node stands". A tag that holds words carries `contentPlaces`, made here
// from the pieces the finder cut the tag into; the reading of its words moves what it reads with it
// (core/content-places.js).

/**
 * The record of where a tag's text stands, from the pieces the finder cut it into, in order: each line's
 * chunk, which starts at that line's first character (syntax.js, lineEndingInRaw), and each line ending.
 * Two kinds of character have an entry of their own:
 *   - a space the parser keeps for part of a tab whose rest a list item or quotation took: it is in the
 *     chunk's text but not in the file (a chunk's offsets count only the file's characters), and stands where
 *     that tab stands, just before the chunk;
 *   - in a table cell, where the text is read without the table's escapes (`inTable`; tableCellSource), the
 *     character after a backslash taken off.
 *
 * @param {Array<{text: string, start: object, end?: object, lineEnding?: boolean}>} pieces
 * @param {boolean} inTable
 * @returns {Array<{at: number, line: number, column: number, offset: number}>}
 */
function recordOf(pieces, inTable) {
  const places = []
  let at = 0
  for (const { text, start, end, lineEnding } of pieces) {
    if (lineEnding) {
      places.push({ at, ...point(start) })
      at += text.length
      continue
    }
    const spaces = text.length - (end.offset - start.offset)
    for (let k = 0; k < spaces; k++) places.push({ at: at + k, ...point(start), column: start.column - 1, offset: start.offset - 1 })
    at += spaces
    places.push({ at, ...point(start) })
    const own = text.slice(spaces)
    let taken = 0
    if (inTable) {
      for (const match of own.matchAll(/\\([\\|])/g)) {
        if (match[1] !== '|') continue
        taken += 1
        const kept = match.index + 1
        places.push({ at: at + kept - taken, ...point(start), column: start.column + kept, offset: start.offset + kept })
      }
    }
    at += own.length - taken
  }
  return places
}

/**
 * A tag's parts as the grammar read them, placed in the file (#815; source-constructs.md): each span of the source the
 * grammar read, through the tag's record. `shift` characters of that source stand for none of the file's (the
 * footnote sign's `<^`, read as `<note |`): parts there are not the author's. In a table's cell the bar is written `\|`,
 * and its backslash, the table's, is part of the bar.
 */
function partsInFile(parts, record, shift, inTable) {
  const placed = []
  for (const { chars, ...part } of parts) {
    if (shift && part.start.offset < shift + 2) continue
    let start = placeAt(record, part.start.offset - shift)
    const end = endAt(record, part.end.offset - shift)
    if (inTable && part.kind === 'bar') start = { ...start, column: start.column - 1, offset: start.offset - 1 }
    placed.push({ ...part, start, end })
  }
  return placed
}

/**
 * Where each setting's value stands (recursive-content-spec.md, "valuePlaces"), by its name: the record of the
 * characters the grammar read the value from (a setting's part's `chars`), placed by the tag's record. Characters next
 * to each other in the file share an entry; the one after a backslash the grammar took off, or after the table's `\|`
 * in a cell, starts one of its own.
 *
 * @returns {Object<string, Array<{at: number, line: number, column: number, offset: number}>>|null}
 */
function valuePlacesOf(parts, record, shift) {
  let values = null
  for (const part of parts) {
    if (part.kind !== 'setting-value' || !Array.isArray(part.chars)) continue
    const places = []
    part.chars.forEach((offset, at) => {
      const here = placeAt(record, offset - shift)
      const last = places[places.length - 1]
      if (!last || here.line !== last.line || here.offset !== last.offset + (at - last.at)) places.push({ at, ...here })
    })
    ;(values ??= {})[part.name] = places
  }
  return values
}

/**
 * The pieces of a long form's opening, for its record: its lines, and the line endings between them. A line ending's
 * token ends at the start of the next line, before a quotation's `>` or a list item's indent; where that line's own
 * text begins, the finder notes on it (`next`; syntax.js, scanOpenAttrs), as a short tag's lines begin at their chunks.
 */
function openerPieces(raw, token, ends) {
  const lines = raw.split(/\r\n|\r|\n/)
  const pieces = []
  lines.forEach((text, i) => {
    const start = i === 0 ? token.start : (ends[i - 1].next ?? ends[i - 1].end)
    const end = i < ends.length ? ends[i].start : token.end
    pieces.push({ text, start, end })
    if (i < ends.length) pieces.push({ text: ends[i].text, start: ends[i].start, lineEnding: true })
  })
  return pieces
}

/** The index of the text whose record is `places` at which the file's `filePoint` stands. */
function indexAt(places, filePoint) {
  let entry = places[0]
  for (const e of places) if (e.offset <= filePoint.offset) entry = e
  return entry.at + (filePoint.offset - entry.offset)
}

/** A token's point, as a node's place has it: its line, column and offset, without the tokenizer's own fields. A point
 *  made from one keeps the rest of it (#619; recursive-content-spec.md, "A point made from another keeps everything
 *  the first says about where it is"). */
function point(p) {
  return { line: p.line, column: p.column, offset: p.offset }
}

/** A code block keeps its text after the line break that ends its opener's line, and the record of where that stands. */
function keepTextAfterOpener(node) {
  const text = textAfterOpener(node.content)
  if (node.contentPlaces) node.contentPlaces = placesFrom(node.contentPlaces, node.content.length - text.length)
  node.content = text
}

/**
 * Build a shortcut enscribeTag node in-place from the serialized token source.
 *
 * The one place a shortcut becomes a node, in prose and, when a tag's pipe content
 * or a sign's title is read as prose, there too: the grammar keeps a shortcut as
 * typed (#799).
 *
 * @param {object} node  - The enscribeTag stub to modify in-place.
 * @param {string} source - Serialized token text, e.g. "^{st}" or "_{2}".
 */
function buildShortcutNode(node, source) {
  const tagname = SHORTCUT_SIGNS[source[0]]

  if (source[source.length - 1] !== SHORTCUT_BRACES.close) {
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
 * content is the blocks that follow it, which the gate (normalize-to-canonical.js)
 * groups into an `<li>` per the open-marker / peer-close model (lists.md, "One
 * shape"). The node is an `<li>` whose form, `item-marker`, says that the parser
 * read it as a marker; `marker` keeps its sign. Outside a list it stays so, and the
 * page shows it as its sign (handlers/li.js).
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
    tagname: 'li',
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
// shape the gate groups (normalize-to-canonical.js, "Lists in one shape"): the marker as an empty `li`
// node, then the item's blocks as its siblings. The container node lives only between its enter
// and its exit.

function enterEnscribeItem(token) {
  this.enter({ type: 'enscribeItem', children: [] }, token)
}

function exitEnscribeItemPrefix(token) {
  const item = this.stack[this.stack.length - 1]
  const marker = { type: 'enscribeTag' }
  const written = this.sliceSerialize(token).trimEnd()
  buildItemMarkerNode(marker, written)
  marker.position = { start: { ...token.start }, end: { ...token.end } }
  marker.constructs = [{ kind: 'sign', start: point(token.start), end: { ...point(token.start), column: token.start.column + written.length, offset: token.start.offset + written.length } }]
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
      // Where the content stands (#524): an entry for each of its lines, and one at each line ending.
      contentPlaces: [],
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
  // Where the content begins: where it stands if it turns out to have nothing in it.
  node._contentStart = point(token.end)
  const rawOpen = this.sliceSerialize(token)
  const openSource = tableCellSource(this, rawOpen)
  const openEnds = node._openEnds ?? []
  delete node._openEnds
  try {
    // The opening tag `<tagname attrs>` is a valid short-form named tag.
    // Parse it with Peggy to extract tagname and all attribute fields.
    const parsed = peggyParse(openSource)
    // Its parts, placed in the file by the opening's own record: its lines, and the line endings between them (#815).
    // Markdown's marks recorded on it while it was open (a quotation's `>` on its later lines) are its too.
    const openRecord = recordOf(openerPieces(rawOpen, token, openEnds), this.data.inTable)
    node.constructs = [...(node.constructs ?? []), ...partsInFile(parsed.constructs ?? [], openRecord, 0, this.data.inTable)]
    const values = valuePlacesOf(parsed.constructs ?? [], openRecord, 0)
    if (values) node.valuePlaces = values
    node.tagname = parsed.tagname
    node.positional = parsed.positional
    node.booleans = parsed.booleans
    node.kwargs = parsed.kwargs
    // #171: carry @ref attributes from the opener — long-form `<xref @id>…</xref>`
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
    const text = this.sliceSerialize(token)
    for (const entry of recordOf([{ text, start: token.start, end: token.end }], this.data.inTable)) {
      node.contentPlaces.push({ ...entry, at: entry.at + node.content.length })
    }
    node.content += tableCellSource(this, text)
  }
}

function exitLineEnding(token) {
  // Fires for every lineEnding exit event in the document because the enscribe
  // from-markdown extension registers this handler via Object.assign, which
  // REPLACES (not extends) the built-in onexitlineending in mdast-util-from-
  // markdown. We must therefore replicate the built-in behaviour here in
  // addition to our own enscribe-specific handling.
  const node = this.stack[this.stack.length - 1]

  // Case 1: inside a long-form enscribe tag — append \n to node.content, and say where it stands.
  if (node?.type === 'enscribeTag' && node.form === 'long' && !node._hasClose && !node._inOpener) {
    node.contentPlaces.push({ at: node.content.length, ...point(token.start) })
    node.content += this.sliceSerialize(token)
    return
  }

  // Case 1a: inside a long form's opening — where its lines end and begin, for its parts' places (#815).
  if (node?.type === 'enscribeTag' && node.form === 'long' && node._inOpener) {
    ;(node._openEnds ??= []).push({ text: this.sliceSerialize(token), start: token.start, end: token.end, next: token._enscribeNextLine })
    return
  }

  // Case 1b: inside a short tag — one of its pieces (#524).
  if (Array.isArray(node?._pieces)) {
    node._pieces.push({ text: this.sliceSerialize(token), start: token.start, lineEnding: true })
    return
  }

  // Case 1c: inside a fence's code — where the line ending stands (#17); it is read into the code below.
  if (node?.type === 'fragment' && this.data.flowCodeInside) placeFencePiece(this, { text: this.sliceSerialize(token), start: token.start, lineEnding: true })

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
  // Its parts: `</`, the name, `>` (#815), and the tag's words end where it begins.
  const text = this.sliceSerialize(token)
  const open = text.indexOf('</')
  const close = text.indexOf('>', open)
  if (node.constructs && open !== -1 && close !== -1) {
    const at = (i) => ({ ...point(token.start), column: token.start.column + i, offset: token.start.offset + i })
    if (node.contentPlaces?.length && node.content) node.constructs.push({ kind: 'words', start: placeAt(node.contentPlaces, 0), end: at(open) })
    node.constructs.push(
      { kind: 'bracket', start: at(open), end: at(open + 2) },
      { kind: 'tag-name', start: at(open + 2), end: at(close) },
      { kind: 'bracket', start: at(close), end: at(close + 1) },
    )
  }
}

function exitEnscribeLongFormTag(token) {
  const node = this.stack[this.stack.length - 1]
  // Content with nothing in it stands where it would begin.
  if (node.contentPlaces && !node.contentPlaces.length) node.contentPlaces.push({ at: 0, ...node._contentStart })
  if (!node._hasClose && node.type !== 'enscribeTagError') {
    // EOF reached before `</tagname>` — the finder emitted no close token. `contentPlaces` says where the
    // content stands, for the recovery's positions (#562, #524).
    node.type = 'enscribeTagError'
    node.error = 'long-form tag has no closing tag'
  } else if (node.contentHandler === 'code-block' && typeof node.content === 'string') {
    keepTextAfterOpener(node)
  }
  delete node._hasClose
  delete node._inOpener
  delete node._contentStart
  this.exit(token)
}
