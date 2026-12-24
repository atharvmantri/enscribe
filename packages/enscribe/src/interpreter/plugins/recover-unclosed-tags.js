// Always-render recovery for an unclosed tag.
//
// THE CASE (always-render invariant): a tag whose closer never comes — a long-form `<tag>` with no
// `</tag>`, a short-form `<tag | …` or `<$$ …` with no closing `>` — makes the finder take everything
// after its opener, to the end of its input, as the tag's content, and from-markdown flags the whole
// span as one `enscribeTagError`. Its handler (handlers/parser-errors.js `tagErrorHandler`) renders
// only the inline `<tag-error>` marker, so without this pass every block after the opener vanishes.
// The always-render invariant (notes/specs/principles.md) requires the opposite: malformed input flags
// inline AND the rest of the document still renders. Since a paragraph holds its lines while a tag in
// it is open (#562), a short-form tag opened in a paragraph runs to the end of the document too.
//
// THE RECOVERY: each unclosed error is split into
//     [ the flagged opener , ...reparse(swallowed content) ]
// The marker keeps the inline `<tag-error>` flag and shows the opener alone; its position ends where
// the opener ends. The swallowed content is read again as the document would read it had the tag's
// `<` been plain text, and spliced in after the marker, carrying its places in the document (the
// error records where its content stands, `contentPlaces`, and the one mover places what is read from
// it: core/content-places.js; #524):
//   - Where the content continues the opener's line (a short form opened in running text, or one
//     with words after it on its line), it is not the start of a line: `- item`, `# x` or three
//     backticks right after `<b |` are words of that line. So it is read behind the opener itself,
//     each of the opener's punctuation characters escaped (CommonMark's escapable characters), and
//     the opener's text is then taken off the first text node. Inside a paragraph, the paragraph that
//     first line falls in joins what stood before the tag and the marker.
//   - Where the content starts on the next line (a long form, whose opener ends its line), it is
//     read as it stands.
// Recurses, so an unclosed tag inside the recovered content is recovered too.
//
// The split is made only where blocks may stand: in the document, a block quote, a list item or a
// footnote definition. Elsewhere (a heading, a table cell) the tag could only run to the end of its
// line, and the flag stands alone with its whole source, as for any other parse error.
//
// Runs after strict-mode resolution and before recursive-content, so the recovered flow is processed
// by the rest of the pipeline exactly as top-level flow is. An unclosed tag inside another tag's
// content is found only when recursive content reads that content; it calls `recoverUnclosed` on
// each tree it parses (plugins/recursive-content.js, option `recover`).

import { visit } from 'unist-util-visit';
import { ENSCRIBE_STRICT_MODE } from '../../core/file-data-keys.js';
import { INLINE_TAGNAMES } from '../lib/content-model.js';
import { getContentHandler } from '../../core/dsl-registry.js';
import { defaultEnscribeTagAttrs } from '../lib/default-tag-attrs.js';
import { placeAt, placeIn } from '../../core/content-places.js';

/**
 * @param {object} opts
 * @param {import('unified').Processor} opts.processor - the default (mode `off`) parse-only processor,
 *   matching the top-level document parse (remarkParse + enscribeParser()), used to re-parse the
 *   swallowed content back into document flow.
 * @param {import('unified').Processor} [opts.processorSigil] - the `sigil`-mode processor.
 * @param {import('unified').Processor} [opts.processorCanonical] - the `canonical`-mode processor.
 *   In a strict mode the recovered flow must parse with the SAME register(s) off as the top-level
 *   document (resolveStrictMode uses these), so the recovery mirrors recursive-content's selection.
 */
export default function remarkRecoverUnclosedTags({ processor, processorSigil, processorCanonical } = {}) {
  if (!processor) {
    throw new Error('remarkRecoverUnclosedTags: a `processor` is required to re-parse recovered content.');
  }
  return function transform(tree, file) {
    const mode = file?.data?.[ENSCRIBE_STRICT_MODE];
    const active =
      mode === 'canonical' && processorCanonical ? processorCanonical :
      mode === 'sigil' && processorSigil ? processorSigil :
      processor;
    recoverUnclosed(tree, active);
  };
}

/** An unclosed tag: the error node that captured content it should not have. */
function isUnclosed(node) {
  return !!node
    && node.type === 'enscribeTagError'
    && (node.form === 'long' || node.form === 'short')
    && typeof node.content === 'string'
    && node.content.length > 0;
}

/** The nodes whose children are blocks: only there can recovered flow be spliced in. */
const FLOW_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

/** A blank line: what separates two paragraphs. */
const BLANK_LINE = /\r?\n[ \t]*\r?\n/;

/** CommonMark's escapable characters: ASCII punctuation. */
const ASCII_PUNCTUATION = /[!-/:-@[-`{-~]/g;

/**
 * Split each unclosed error in `tree` into marker + recovered flow, in place, at every depth.
 * @param {object} tree - an mdast tree, or a node of one
 * @param {import('unified').Processor} processor - parses the swallowed content as document flow
 */
export function recoverUnclosed(tree, processor) {
  if (!tree || !Array.isArray(tree.children)) return;
  const flow = FLOW_PARENTS.has(tree.type);
  for (let i = 0; i < tree.children.length; i++) {
    const child = tree.children[i];
    if (flow && isUnclosed(child)) {
      // At block position: the flagged opener, then the recovered blocks.
      const { blocks } = reparse(child, processor, false);
      tree.children.splice(i, 1, marker(child), ...blocks);
      i += blocks.length; // skip the just-spliced (already-recovered) flow
    } else if (flow && child?.type === 'paragraph' && isUnclosed(child.children?.[child.children.length - 1])) {
      // Inside a paragraph: the tag ran to the end of the paragraph, so it is its last child.
      const error = child.children[child.children.length - 1];
      const { blocks, gap, joins } = reparse(error, processor, true);
      const flag = isTagWithNoContent(error) ? withNoContent(error) : marker(error);
      const head = { ...child, children: [...child.children.slice(0, -1), flag] };
      if (head.position && flag.position) head.position = { ...head.position, end: flag.position.end };
      if (joins) {
        // The paragraph the rest of the opener's line falls in: its text as written, its own
        // whitespace and line endings included.
        const rest = blocks.shift();
        head.children.push(...rest.children);
        if (head.position && rest.position) head.position = { ...head.position, end: rest.position.end };
      } else if (gap !== undefined) {
        const rest = blocks.shift();
        if (gap) head.children.push({ type: 'text', value: /\n/.test(gap) ? '\n' : ' ' });
        head.children.push(...rest.children);
        if (head.position && rest.position) head.position = { ...head.position, end: rest.position.end };
      }
      tree.children.splice(i, 1, head, ...blocks);
      i += blocks.length;
    } else {
      recoverUnclosed(child, processor); // descend: a list holds list items, a list item blocks
    }
  }
}

/**
 * The swallowed content, read again as document flow, recovered in turn, placed in the document.
 *   - `joins`: the content was read behind its opener, and its first block is the paragraph the
 *     rest of the opener's line falls in.
 *   - `gap`, where the content was read as it stands: the first block is a paragraph that continues
 *     the opener's own, and this is what stands between them (spaces, or one line ending).
 * @param {boolean} inParagraph - the tag was opened in running text
 */
function reparse(error, processor, inParagraph) {
  const opener = openerText(error, inParagraph);
  const lead = opener === undefined ? '' : opener.replace(ASCII_PUNCTUATION, '\\$&');
  const reparsed = processor.parse(lead + error.content);
  // The escapes in the opener read ahead of the content are the recovery's, not the author's: their parts go (#815).
  if (lead) visit(reparsed, (node) => { if (node.constructs) node.constructs = node.constructs.filter((part) => part.start.offset >= lead.length); });
  const joins = opener !== undefined && takeOffOpener(reparsed, opener, lead.length, inParagraph);
  recoverUnclosed(reparsed, processor);
  const blocks = Array.isArray(reparsed.children) ? reparsed.children : [];
  const first = blocks[0];
  let gap;
  if (opener === undefined && first?.type === 'paragraph' && typeof first.position?.start?.offset === 'number') {
    const before = error.content.slice(0, first.position.start.offset);
    if (!BLANK_LINE.test(before)) gap = before;
  }
  // What was read stands in the file: the escaped opener where the opener stands, the content where its record says.
  if (error.contentPlaces) {
    const read = opener === undefined ? [] : openerPlaces(opener, error.position.start);
    placeIn(blocks, [...read, ...error.contentPlaces.map((entry) => ({ ...entry, at: entry.at + lead.length }))]);
  }
  return { blocks, gap, joins };
}

/** CommonMark's escapable characters, one at a time. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/**
 * Where the escaped opener read ahead of the content stands (#524): each of its characters, and the backslash put
 * before one, where that character of the opener stands. The opener is one line, from the tag's start. Each point is
 * made from the start and keeps the rest of it, its file too (#619).
 * @param {string} opener - the opener as written
 * @param {{line: number, column: number, offset: number}} start - where it stands
 */
function openerPlaces(opener, start) {
  const places = [];
  let at = 0;
  for (let i = 0; i < opener.length; i++) {
    const place = { ...start, column: start.column + i, offset: start.offset + i };
    if (ESCAPABLE.test(opener[i])) places.push({ at: at++, ...place });
    places.push({ at: at++, ...place });
  }
  return places;
}

/**
 * The opener the content must be read behind, or undefined where the content starts a line of its
 * own. A short-form error's `source` is its opener followed by its content. A long form's content
 * starts on the line after its opener (a multi-line long form's opener ends its line), and at block
 * position a content whose first line is empty starts on the next line too. An opener over more
 * than one line is not read behind (its lines would be placed wrongly).
 */
function openerText(error, inParagraph) {
  if (error.form !== 'short' || typeof error.source !== 'string') return undefined;
  const opener = error.source.slice(0, error.source.length - error.content.length);
  if (opener === '' || /[\r\n]/.test(opener)) return undefined;
  const firstLine = error.content.split(/\r\n|\r|\n/, 1)[0];
  return inParagraph || /\S/.test(firstLine) ? opener : undefined;
}

/**
 * Take the opener's text off the first text node of a tree read behind it (the escaped opener is
 * `length` characters of source, and read as the opener's own text). Its place starts where the
 * content does. At block position the rest of the opener's line starts a paragraph of its own, so
 * its leading spaces go too, as at the start of any paragraph. A text left empty goes, and so does
 * a first paragraph left empty: the rest of the opener's line was blank. Is the first block now a
 * paragraph that the rest of that line falls in?
 */
function takeOffOpener(tree, opener, length, inParagraph) {
  let found;
  visit(tree, 'text', (node, index, parent) => {
    if (found) return false;
    found = { node, index, parent };
    return false;
  });
  if (!found || !found.node.value.startsWith(opener) || found.node.position?.start?.offset !== 0) return false;
  const { node, index, parent } = found;
  node.value = node.value.slice(opener.length);
  const spaces = inParagraph ? '' : /^[ \t]*/.exec(node.value)[0];
  node.value = node.value.slice(spaces.length);
  const contentStart = { line: 1, column: 1 + length + spaces.length, offset: length + spaces.length };
  if (node.position) node.position = { ...node.position, start: { ...contentStart } };
  if (node.value === '') parent.children.splice(index, 1);
  const first = tree.children[0];
  if (first?.type !== 'paragraph' || first.position?.start?.offset !== 0) return false;
  if (first.children.length === 0) {
    tree.children.shift();
    return false;
  }
  first.position = { ...first.position, start: { ...contentStart } };
  return true;
}

/**
 * The long form of a tag that sits in a line of text, opened alone on its line with no closer, and with
 * something written after its name (#596, reply 35-2): its arguments say what it means, so it is not a
 * mistake to flag but the tag with no content, as it is in a line of text, where `<cite @key>` and
 * `<a https://…>` are written with no closer on purpose (shorthand-syntax.md, "A long form whose closer
 * starts a later line"). Its arguments are kept as written. With nothing after its name (`<note>`,
 * `<b>`) it is unfinished, and flagged like any unclosed tag. So is a tag whose content is a language of its own (a
 * formula, code: its content handler is not the default one), whatever follows its name: its words are its content,
 * and no argument stands for them (#482).
 */
function isTagWithNoContent(error) {
  return error.form === 'long' && INLINE_TAGNAMES.has(error.tagname) && String(error.rawArgs ?? '').trim() !== ''
    && getContentHandler(error.tagname) === 'default';
}

/** The tag an unclosed error stood for, with no content: the node the opener gives in a line of text. */
function withNoContent(error) {
  const tag = { type: 'enscribeTag', form: 'short', tagname: error.tagname };
  for (const key of Object.keys(defaultEnscribeTagAttrs())) tag[key] = error[key] ?? defaultEnscribeTagAttrs()[key];
  Object.assign(tag, { content: null, isOpaqueContent: false, contentHandler: error.contentHandler });
  if (error.position && error.contentPlaces) tag.position = { start: error.position.start, end: placeAt(error.contentPlaces, 0) };
  // Its parts: those its opening was read with, and the marks recorded on it (#815; source-constructs.md); and where
  // its settings' values stand.
  if (error.constructs) tag.constructs = error.constructs;
  if (error.valuePlaces) tag.valuePlaces = error.valuePlaces;
  return tag;
}

/**
 * The flagged opener left where the unclosed tag stood. A short-form error's `source` is its whole
 * span, opener and swallowed content; the marker shows the opener alone, and its position ends where
 * the opener ends. The content is dropped from the marker: it no longer holds the rest of the
 * document.
 */
function marker(error) {
  const flagged = { ...error, content: '' };
  delete flagged.contentPlaces;
  if (error.form === 'short' && typeof error.source === 'string') {
    flagged.source = error.source.slice(0, error.source.length - error.content.length);
  }
  if (error.position && error.contentPlaces) {
    flagged.position = { start: error.position.start, end: placeAt(error.contentPlaces, 0) };
  }
  return flagged;
}
