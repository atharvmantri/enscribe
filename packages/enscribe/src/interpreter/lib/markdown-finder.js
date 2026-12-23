// The one finder of Markdown forms in the page's words (#817; notes/specs/idioms.md, "What the run says where a form
// is not read"; strict-mode.md, "The patterns are the one finder's").
//
// It says what Markdown form stands where in a line of text. Two things ask it: the strict lint, which marks every
// form a strict document does not read (strict-mode.js), and the tips, which the run says in every mode for the four
// forms no register reads: a link, a picture, a footnote, and a link named on its own line. The patterns are the
// lint's, moved here so that there is one set of them. The finder reads the page after it was read and changes
// nothing in it. Code, mathematics and literal text are not read (the walk below skips them, as the lint does).
//
// In the default mode an address inside `[my site](https://example.com)` has already been made a link, so the page
// holds the line in three pieces. The tips read a run of an element's pieces as one text, taking an address that was
// made a link as the address typed; they then find the form in the source, from where the run begins, so a tip
// quotes what the author typed.

import { tipText, sayTip } from '../../core/markdown-forms.js';

// Inline forms: emphasis, a code, a link or a picture, a footnote's reference. A link needs a bracket followed at once
// by `(…)`, and a footnote `[^…]`, so `[1]`, `[sic]` and `[see p. 3]` are no form. The `!` is taken only before a
// `[…](…)`, so a bare `!` in prose is no form.
const INLINE_SRC = '(?<emphasis>\\*[^*\\n]+\\*)|(?<code>`[^`\\n]+`)|(?<link>!?\\[[^\\]\\n]+\\]\\([^)\\n]+\\))|(?<footnote>\\[\\^[^\\]\\n]+\\])';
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

/**
 * A link's or a picture's words and address, from what was typed: `[words](address "title")`. The page's words have
 * its typography, so a title's quotes may be curled.
 */
function linkParts(typed) {
  const m = /^!?\[([^\]\n]+)\]\(\s*(\S+?)(?:\s+(?:"[^"]*"|“[^”]*”|'[^']*'|‘[^’]*’|\([^)]*\)))?\s*\)$/.exec(typed);
  return m ? { words: m[1], address: m[2] } : null;
}

/** The address a definition line names, if it goes on with one: `[site]: https://example.com`. */
function definitionAddress(line) {
  const m = /^\s*\[[^\]\n]+\]:\s+(<?)(\S+?)\1(?:\s|$)/.exec(line);
  return m && /^(?:https?:\/\/|www\.|mailto:)/i.test(m[2]) ? m[2] : null;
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
    const parts = linkParts(form.text);
    return parts ? tipText(form.kind, { typed: form.text, ...parts }) : null;
  }
  if (form.kind === 'footnote') return tipText('footnote-alone', { typed: form.text });
  if (form.kind === 'definition') {
    const label = DEFINITION.exec(form.text)[1];
    if (label.startsWith('^')) return tipText('footnote-alone', { typed: `[${label}]` });
    const address = definitionAddress(line);
    return address ? tipText('named-link', { typed: line.trim(), address }) : null;
  }
  return null;
}

// What the walk does not read: code, mathematics, scripts, styles, and what the lint already marked.
const NOT_WORDS = new Set(['code', 'pre', 'script', 'style', 'inline-math', 'display-math', 'md-flag']);

/** Whether an element is an address the reading made a link: its words are its address, as typed. */
function isAddressLink(el) {
  if (el.tagName !== 'a' || el.children?.length !== 1 || el.children[0].type !== 'text') return false;
  const words = el.children[0].value;
  const href = String(el.properties?.href ?? '');
  return href === words || href === `http://${words}` || href === `mailto:${words}`;
}

// The elements whose words begin a line: a leading form (a definition line) counts only at the start of one.
const BLOCKS = new Set(['p', 'li', 'td', 'th', 'dt', 'dd', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'figcaption', 'caption']);

/**
 * The runs of an element's words: each `{ pieces, opensBlock }`, its pieces the text and the addresses made links, in
 * order, and `opensBlock` whether it is the first thing in a block, so its first line begins a line.
 */
function* runsOf(node) {
  let run = [];
  let opensBlock = BLOCKS.has(node.tagName);
  for (const child of node.children ?? []) {
    if (child.type === 'text' || (child.type === 'element' && isAddressLink(child))) { run.push(child); continue; }
    if (run.length) yield { pieces: run, opensBlock };
    run = [];
    opensBlock = false;
    if (child.type === 'element' && !NOT_WORDS.has(child.tagName)) yield* runsOf(child);
  }
  if (run.length) yield { pieces: run, opensBlock };
}

const pieceText = (piece) => (piece.type === 'text' ? piece.value : piece.children[0].value);
const startOf = (run) => run.find((piece) => piece.position?.start?.offset != null)?.position.start.offset;

/** A point in the source, from an offset: `{ line, column, offset }`. */
function pointAt(source, offset) {
  const before = source.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n'), offset };
}

/**
 * The tips for the four Markdown forms no register reads, said once for each kind in the file, at the place of the
 * first, through the run's one channel for warnings (`enscribe:markdown-as-typed`). With more of one kind: "(and 2
 * more in this file)".
 *
 * @param {import('hast').Root} hast - the page, read
 * @param {import('vfile').VFile} file - the run's file: its source, and its messages
 */
export function sayMarkdownTips(hast, file) {
  if (typeof file?.message !== 'function') return;
  const source = String(file.value ?? '');
  const first = new Map();   // kind → { typed, fields, offset }
  const count = new Map();
  const notes = new Map();   // a footnote's label → its line, and the note
  const found = [];
  for (const { pieces, opensBlock } of runsOf(hast)) {
    const text = pieces.map(pieceText).join('');
    const begins = startOf(pieces);
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      for (const form of markdownFormsIn(line, { atLineStart: i > 0 || opensBlock })) {
        if (form.kind === 'definition') {
          const label = DEFINITION.exec(form.text)[1];
          if (label.startsWith('^')) notes.set(label, { line: line.trim(), note: line.slice(form.to).trim() || '…' });
          else if (definitionAddress(line)) found.push({ kind: 'named-link', typed: line.trim(), fields: { address: definitionAddress(line) }, begins });
        } else if (form.kind === 'link' || form.kind === 'picture') {
          const parts = linkParts(form.text);
          if (parts) found.push({ kind: form.kind, typed: form.text, fields: parts, begins });
        } else if (form.kind === 'footnote') {
          found.push({ kind: 'footnote', typed: form.text, fields: {}, begins });
        }
      }
    });
  }
  for (const form of found) {
    count.set(form.kind, (count.get(form.kind) ?? 0) + 1);
    if (!first.has(form.kind)) first.set(form.kind, form);
  }
  for (const [kind, form] of first) {
    // The place, and the words as typed: the form found in the source, from where its run begins.
    let typed = form.typed;
    let at = form.begins == null ? -1 : source.indexOf(typed, form.begins);
    if (at === -1 && form.begins != null && (kind === 'link' || kind === 'picture')) {
      const again = new RegExp(INLINE_SRC, 'g');
      again.lastIndex = form.begins;
      for (let m; (m = again.exec(source)); ) if (m.groups.link) { at = m.index; typed = m[0]; break; }
    }
    const markdown = { plain: false };
    let words;
    if (kind === 'footnote') {
      const label = typed.slice(1, -1);
      const line = notes.get(label);
      words = line ? tipText('footnote', { typed, line: line.line, note: line.note }, markdown) : tipText('footnote-alone', { typed }, markdown);
    } else {
      words = tipText(kind, { typed, ...(linkParts(typed) ?? form.fields) }, markdown);
    }
    const more = count.get(kind) - 1;
    if (more > 0) words += ` (and ${more} more in this file)`;
    const place = at === -1 ? undefined : pointAt(source, at);
    sayTip(file, kind, words, place, 'enscribe:markdown-as-typed');
  }
}
