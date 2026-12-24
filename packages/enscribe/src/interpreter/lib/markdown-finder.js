// The one finder of Markdown forms in the author's words (#817; notes/specs/idioms.md, "What the run says where a
// form is not read"; strict-mode.md, "The patterns are the one finder's").
//
// It says what Markdown form stands where in a line of text. Two things ask it: the strict lint, which marks on the
// page every form a strict document does not read (strict-mode.js), and the tips, which the run says in every mode
// for the four forms no register reads: a link, a picture, a footnote, and a link named on its own line. The
// patterns are the lint's, moved here so that there is one set of them, and widened so that a link's words may hold
// one bracketed pair (a picture in a link) and its address one pair of parentheses.
//
// The tips read the gate's tree (sayMarkdownTips, called by the gate after its rules), where the author's words stand
// as the reading read them: before the page adds its typography and its copies of the words (a contents list, a
// margin note). In the default mode an address inside `[my site](https://example.com)` has already been made a link,
// and an emphasis inside the brackets is a tag: the finder reads a run of a block's words as one text, an address made
// a link as the address typed and an inline tag by its words. Nothing in code, mathematics, raw HTML or literal text
// is read. A message names the node it is about, and stands at the form's own place where the text node holds its
// characters as typed (its escapes counted from the parse's record); no step reads the file's text by position.

import { VOCABULARY } from '@enscribejs/ehtml';
import { tipText, sayTipOnce } from '../../core/markdown-forms.js';

// A link's words, which may hold one bracketed pair; its address, which may hold one pair of parentheses; its title.
const WORDS = '(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])+';
const ADDRESS = '(?:[^()\\s]|\\([^()\\s]*\\))+';
const TITLE = '(?:\\s+(?:"[^"\\n]*"|\'[^\'\\n]*\'|\\([^()\\n]*\\)))?';
const LINK_SRC = `!?\\[${WORDS}\\]\\(\\s*${ADDRESS}${TITLE}\\s*\\)`;
// Inline forms: emphasis, a code, a link or a picture, a footnote's reference. A link needs a bracket followed at once
// by `(…)`, and a footnote `[^…]`, so `[1]`, `[sic]` and `[see p. 3]` are no form. The `!` is taken only before a
// `[…](…)`, so a bare `!` in prose is no form.
const INLINE_SRC = `(?<emphasis>\\*[^*\\n]+\\*)|(?<code>\`[^\`\\n]+\`)|(?<link>${LINK_SRC})|(?<footnote>\\[\\^[^\\]\\n]+\\])`;
// The signs, found only in a canonical document, where the sign register is off too. `<li>` is canonical and never
// matched here.
const SIGIL_SRC = '(?<sigil><#+[^\\n]*?#+>|<\\$+[^\\n]*?\\$+>|<`+[^\\n]*?`+>|<->|<\\*>|<\\^[^\\n]*?>)';
// A mark at the start of a line: a heading's, a quotation's, a list's, or the start of a definition line, `[^1]: …`
// or `[label]: …`.
const LEADING = /^(\s*(?:#{1,6}|>|[-+*]|\d+\.|\[[^\]\n]+\]:)\s)/;
const DEFINITION = /^\s*\[([^\]\n]+)\]:\s/;

/**
 * The Markdown forms in one line of text, in order: `{ kind, from, to, text }`, offsets in the line. A kind is
 * `emphasis`, `code`, `link`, `picture`, `footnote` (a reference), `definition` (a line that begins `[label]:`),
 * `mark` (a heading's, quotation's or list's mark at the line's start) or `sign`.
 *
 * @param {string} line - one line (no line end)
 * @param {{ atLineStart?: boolean, signs?: boolean }} [o] - whether the text begins a line (a leading mark counts
 *   only there), and whether signs are forms (a canonical document)
 * @returns {Array<{ kind: string, from: number, to: number, text: string }>}
 */
export function markdownFormsIn(line, { atLineStart = true, signs = false } = {}) {
  const forms = [];
  let rest = 0;
  const lead = atLineStart ? line.match(LEADING) : null;
  if (lead) {
    forms.push({ kind: DEFINITION.test(lead[1]) ? 'definition' : 'mark', from: 0, to: lead[1].length, text: lead[1] });
    rest = lead[1].length;
  }
  const inline = new RegExp(signs ? `${INLINE_SRC}|${SIGIL_SRC}` : INLINE_SRC, 'g');
  inline.lastIndex = rest;
  for (let m; (m = inline.exec(line)); ) {
    const g = m.groups;
    const kind = g.emphasis ? 'emphasis' : g.code ? 'code' : g.link ? (g.link.startsWith('!') ? 'picture' : 'link') : g.footnote ? 'footnote' : 'sign';
    forms.push({ kind, from: m.index, to: m.index + m[0].length, text: m[0] });
  }
  return forms;
}

/** A link's or a picture's words and address, from what was typed: `[words](address "title")`. */
const LINK_PARTS = new RegExp(`^!?\\[(${WORDS})\\]\\(\\s*(${ADDRESS})${TITLE}\\s*\\)$`);
function linkParts(typed) {
  const m = LINK_PARTS.exec(typed);
  return m ? { words: m[1], address: m[2] } : null;
}

/** The address a definition line names, if it goes on with one: `[site]: https://example.com`. */
function definitionAddress(line) {
  const m = /^\s*\[[^\]\n]+\]:\s+(\S+)/.exec(line);
  return m && /^(?:https?:\/\/|www\.|mailto:)/i.test(m[1]) ? m[1] : null;
}

/** The author's words as Enscribe reads them inside a short form: a `\` and a `>` escaped (escape-rules-spec.md). */
const inForm = (words) => String(words).replace(/[\\>]/g, (c) => `\\${c}`);

/** The fields a link's or a picture's tip is filled with, from what was typed. */
function linkFields(typed) {
  const parts = linkParts(typed);
  return parts && { typed, words: inForm(parts.words), address: inForm(parts.address) };
}

/**
 * The hover text of a strict mark: the tip of its form, for the four forms no register reads; null for any other,
 * whose mark keeps the words it has today (strict-mode.md).
 *
 * @param {{ kind: string, text: string }} form - what the finder found
 * @param {string} line - the line it stands in
 * @returns {string|null}
 */
export function tipOfMark(form, line) {
  if (form.kind === 'link' || form.kind === 'picture') {
    const fields = linkFields(form.text);
    return fields ? tipText(form.kind, fields) : null;
  }
  if (form.kind === 'footnote') return tipText('footnote-alone', { typed: form.text });
  if (form.kind === 'definition') {
    const label = DEFINITION.exec(form.text)[1];
    if (label.startsWith('^')) return tipText('footnote-alone', { typed: `[${label}]` });
    const address = definitionAddress(line);
    return address ? tipText('named-link', { typed: line.trim(), address: inForm(address) }) : null;
  }
  return null;
}

// ── The tips, from the gate's tree ─────────────────────────────────────────────────────────────────────

const isTag = (node) => node?.type === 'enscribeTag';

/** Whether a tag is an address the reading made a link: an `<a>` whose words are its address, as typed. */
function isAddressLink(node) {
  if (!isTag(node) || node.tagname !== 'a' || !Array.isArray(node.content) || node.content.length !== 1) return false;
  const words = node.content[0].type === 'text' ? node.content[0].value : null;
  const href = String(node.kwargs?.href ?? '');
  return words !== null && (href === words || href === `http://${words}` || href === `mailto:${words}`);
}

/** Whether a tag's words are read with the words around it: an inline formatting tag (the vocabulary's category). */
const isFormatting = (node) => isTag(node) && Array.isArray(node.content) && VOCABULARY[node.tagname]?.category === 'inline-formatting';

/**
 * A text node as a piece of a run: its words, and a way to find where a character of them stands in the file. The
 * place is exact where the node holds its characters as typed, its escapes counted from the parse's record (each
 * `\x` is two characters in the file and one in the words); otherwise every character stands at the node's start.
 * A character's point is made from the node's start and keeps the rest of it, its file too (#619; recursive-content-spec.md,
 * "A point made from another keeps everything the first says about where it is").
 */
function pieceOf(node) {
  const text = node.value ?? '';
  const start = node.position?.start;
  const escapes = (node.constructs ?? []).filter((part) => part.kind === 'escape' && part.start?.offset != null)
    .map((part) => part.start.offset).sort((a, b) => a - b);
  // The index in the words of each escaped character.
  const escaped = escapes.map((offset, i) => offset - start.offset - i);
  const exact = start?.offset != null && node.position.end?.offset != null
    && node.position.end.offset - start.offset === text.length + escapes.length;
  const pointAt = (i) => {
    if (!start) return null;
    if (!exact) return { ...start };
    const offset = start.offset + i + escaped.filter((at) => at < i).length;
    const before = text.slice(0, i);
    const nl = before.lastIndexOf('\n');
    if (nl === -1) return { ...start, column: start.column + (offset - start.offset), offset };
    const lineStart = start.offset + nl + 1 + escaped.filter((at) => at <= nl).length;
    return { ...start, line: start.line + before.split('\n').length - 1, column: offset - lineStart + 1, offset };
  };
  return { node, text, isEscaped: (i) => escaped.includes(i), pointAt };
}

/**
 * The runs of a block's words, in order, with the blocks inside it: each run `{ pieces, block, opensBlock }`. A piece
 * is a text node; an address made a link and an inline formatting tag give the text nodes of their words. Code,
 * mathematics, raw HTML, an error, an author's own link, a note and any other tag end a run, and the tags that hold
 * words of their own are read as blocks of their own.
 */
function* runsOf(block) {
  const kids = isTag(block) ? (Array.isArray(block.content) ? block.content : []) : (block.children ?? []);
  let run = [];
  let first = true;
  const flush = function* () {
    if (run.length) yield { pieces: run, block, opensBlock: first };
    run = [];
    first = false;
  };
  const take = (node) => {
    if (node.type === 'text') run.push(pieceOf(node));
    else for (const child of (isTag(node) ? node.content : node.children) ?? []) take(child);
  };
  for (const child of kids) {
    if (child.type === 'text' || isAddressLink(child) || isFormatting(child)) { take(child); continue; }
    yield* flush();
    if (child.type === 'enscribeTagError' || child.type === 'html') continue;
    if (isTag(child) && !Array.isArray(child.content)) continue;    // code, mathematics, data: kept as written
    yield* runsOf(child);
  }
  yield* flush();
  // A Markdown table's cells, as the gate read them (its rows are kept as written).
  for (const row of block._parsedCells?.children ?? []) for (const cell of row.children ?? []) yield* runsOf(cell);
}

/** Where a character of a run stands: its piece, and its index in the piece. */
function locate(pieces, index) {
  let at = 0;
  for (const piece of pieces) {
    if (index < at + piece.text.length) return { piece, index: index - at };
    at += piece.text.length;
  }
  return { piece: pieces[pieces.length - 1], index: 0 };
}

/**
 * The tips for the four Markdown forms no register reads, said once for each kind in the file, at the place of the
 * first, with the count of the others, through the run's one channel for warnings (`enscribe:markdown-as-typed`).
 * Read from the gate's tree, after its rules.
 *
 * @param {import('mdast').Root} tree - the gate's tree
 * @param {import('vfile').VFile} file - the run's file
 */
export function sayMarkdownTips(tree, file) {
  if (typeof file?.message !== 'function') return;
  const found = [];
  const notes = new Map();   // a footnote's label → its line, and the note
  for (const { pieces, block, opensBlock } of runsOf(tree)) {
    const text = pieces.map((piece) => piece.text).join('');
    let lineAt = 0;
    for (const [i, line] of text.split('\n').entries()) {
      const forms = markdownFormsIn(line, { atLineStart: i > 0 || opensBlock });
      for (const form of forms) {
        const where = locate(pieces, lineAt + form.from);
        if (where.piece.isEscaped(where.index)) continue;   // an escaped bracket is the author's literal text
        const place = { block, piece: where.piece, index: where.index };
        if (form.kind === 'definition') {
          const label = DEFINITION.exec(form.text)[1];
          if (label.startsWith('^')) notes.set(label, { line: line.trim(), note: line.slice(form.to).trim() || '…' });
          else if (definitionAddress(line)) found.push({ kind: 'named-link', fields: { typed: line.trim(), address: inForm(definitionAddress(line)) }, place });
        } else if (form.kind === 'link' || form.kind === 'picture') {
          const fields = linkFields(form.text);
          if (fields) found.push({ kind: form.kind, fields, place });
          // A picture inside a link's words (a badge) is a form of its own.
          for (const inner of markdownFormsIn(linkParts(form.text)?.words ?? '', { atLineStart: false })) {
            const innerFields = inner.kind === 'picture' && linkFields(inner.text);
            if (innerFields) found.push({ kind: 'picture', fields: innerFields, place: { block, ...locate(pieces, lineAt + form.from + 1 + inner.from) } });
          }
        } else if (form.kind === 'footnote') {
          found.push({ kind: 'footnote', fields: { typed: form.text }, place });
        }
      }
      lineAt += line.length + 1;
    }
  }
  for (const { kind, fields, place } of found) {
    let words;
    if (kind === 'footnote') {
      const note = notes.get(fields.typed.slice(1, -1));
      words = note ? tipText('footnote', { typed: fields.typed, line: note.line, note: inForm(note.note) }, { plain: false })
        : tipText('footnote-alone', fields, { plain: false });
    } else {
      words = tipText(kind, fields, { plain: false });
    }
    const point = place.piece.pointAt(place.index);
    sayTipOnce(file, kind, words, {
      node: place.block, point: point ?? undefined, origin: 'enscribe:markdown-as-typed',
      // A form read twice (the gate run again over a tree it has read) is counted once.
      seen: [place.piece.node, `${kind}:${place.index}`],
    });
  }
}
