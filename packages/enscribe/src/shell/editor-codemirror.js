// The default host-side editor adapter (#214 — the editor seam from #213), with a small set of
// AUTHORING HELPERS (#212) wired as standard CodeMirror 6 extensions on the factory's `extensions`
// array — the intended #211 extension point. A demonstrative subset (not a full IDE): enough to show
// the editor is a real authoring surface.
//
// The live shell's editor, shipped as a shell-LAYER module rather than hand-copied inline into
// every shell. Per #213, CodeMirror stays HOST-side and OUT of the core engine bundle — so this
// is shipped *alongside* the engine, not folded into it. A shell imports `codeMirrorEditorFactory`
// and passes it to `mountLiveShell` as `editorFactory`; the engine calls it ONLY when editing
// is on, so read mode never loads CodeMirror. A host may pass its own factory instead.
//
// CodeMirror is BUNDLED into the shipped editor asset (not fetched from a CDN): the tsup `editor`
// build inlines the `codemirror` dependency into `dist/editor-codemirror.js`, and the package's
// `./shell/editor-codemirror.js` export ships that bundled file. Every CodeMirror import is a DYNAMIC
// import INSIDE the factory so merely importing this module loads no CodeMirror — tsup inlines the
// dynamically-imported modules (code-splitting off) into the same asset and evaluates them lazily,
// only when the factory is called (i.e. when editing is on). So read mode never pays for CodeMirror. The one reading of
// the source (#815) does import the parser's generated grammar at load, to ask it where a sign's arguments end; the
// asset is itself loaded only for editing.
// The authoring-helper imports (@codemirror/view, @codemirror/state) are the SAME deduped instances
// `codemirror` bundles, so they compose with `basicSetup` without a second CodeMirror in the graph.
//
// The helpers (#212 + #376 — "just show that they can happen", not the full suite):
//   1. Enscribe's marks in one grey (#212, #815) — every mark, in every form (a tag's opening and closer, a
//      sign, a list item's marker, a shortcut's braces), LIGHTER than the prose so the writing stays in front
//      (and, after an import, shows where the Enscribe tags are). Literal text has none of them, and the page's
//      background for code behind it (#776). Both from one reading of the source, `sourcePlaces`.
//   2. `<cite @…` autocomplete (#212) — a completion source offering the document's bibliography keys,
//      scraped from an inline `<library bibtex | @type{key,…}>` block and from citations already in the doc.
//   3. Tag-name completion (#212) — typing `<fi…` suggests common canonical Enscribe tags.
//   4. `<ref @…` cross-reference autocomplete (#376) — offering the document's labeled targets (`#id`s),
//      filtered by the prefix the author typed (`<ref @fig:` → figures, `<ref @sec:` → sections). Mirrors
//      the `<cite @` source — one id-scraping pattern, not two.
//   5. Auto-close wrapping tag pairs (#376) — typing `<b>` / `<i>` inserts the matching
//      close and puts the cursor between, not in literal text, via an input handler.
// The completion sources compose through the one `autocompletion({override:[…]})` array; each returns null
// out of context. The `mount(el,{value,onChange}) → {destroy()}` adapter seam (#211) is unchanged.

import { VERBATIM_KINDS } from '../core/dsl-registry.js';
import { SIGIL_TO_TAGNAME, FOOTNOTE_SIGN, ITEM_SIGNS, SHORTCUT_SIGNS, SHORTCUT_BRACES } from '../core/tagname-sigil-map.js';
import { VOID_ELEMENTS, SELF_NESTABLE_CONTAINERS } from '../core/tag-forms.js';
import { parse as readTag } from '../parser/generated/parser.js';

// ── The tag names offered by helper 3 (a curated common set — a demonstration, not the full vocab) ──
const COMMON_TAGS = [
  'section', 'title', 'author', 'meta', 'abstract',
  'cite', 'ref', 'library', 'bibliography', 'note', 'marginnote',
  'fig', 'figure', 'table', 'code', 'code-block', 'diagram', 'math',
  'data', 'dataset', 'item', 'nav', 'nav-group', 'book-part', 'chapter', 'appendix',
  'theorem', 'lemma', 'corollary', 'proof', 'remark', 'definition',
  'b', 'i', 'term', 'abbr', 'link', 'a',
];

// ── Helper 2's source: the document's bibliography keys ─────────────────────────────────────────────
// Scrapes the CURRENT editor content — the editor adapter only ever has the source text (the citation
// registry the engine computes is not plumbed to it), so the demonstrable, self-contained source is the
// document itself: BibTeX entry keys from an inline `<library bibtex | @type{key, …}>` block, plus keys
// already cited. (An EXTERNAL `<library src="refs.bib">` is not in the editor's text, so its keys are not
// offered — a documented limit of the demo, not a design choice.)
function collectBibKeys(doc) {
  const keys = new Set();
  // BibTeX entry keys: `@article{Smith2020,` → `Smith2020`.
  for (const m of doc.matchAll(/@\w+\s*\{\s*([^,\s{}]+)/g)) keys.add(m[1]);
  // Keys already cited: `<cite @Smith2020>` / `<cite @Smith2020 | …>`.
  for (const m of doc.matchAll(/<cite\s+@([\w:.-]+)/g)) keys.add(m[1]);
  return [...keys];
}

// A CodeMirror completion source: after `<cite @`, offer the document's bibliography keys. Returns null
// when the cursor is not in a `<cite @…` context, so it composes with the tag-name source below.
function citeCompletionSource(context) {
  const before = context.matchBefore(/<cite\s+@[\w:.-]*/);
  if (!before) return null;
  const from = before.from + before.text.lastIndexOf('@') + 1;   // insert after the `@`
  const keys = collectBibKeys(context.state.doc.toString());
  if (keys.length === 0) return null;
  return {
    from,
    options: keys.map((k) => ({ label: k, type: 'variable', detail: 'citation' })),
    validFor: /^[\w:.-]*$/,
  };
}

// ── Helper 4's source (#376): the document's LABELED TARGETS (`#id`s) ───────────────────────────────
// The mirror of collectBibKeys for cross-references: a labeled target is a `#id` sigil on a `<fig>` /
// `<figure>` / `<section>` / `<# … #>` / exhibit / `<table>` / equation, etc. — e.g. `<figure #fig:elephant …>`,
// referenced as `<ref @fig:elephant>`. Scrape every `#id` in the current editor text (same self-contained
// approach as the bib-key source; a target defined outside the editor text is not offered). One pattern for
// both `<cite @` and `<ref @`, not two.
const REF_KIND = {
  fig: 'figure', sec: 'section', eqn: 'equation', eq: 'equation', tab: 'table', tbl: 'table', lst: 'listing',
  thm: 'theorem', lem: 'lemma', cor: 'corollary', def: 'definition', rem: 'remark', note: 'note',
  mp: 'minipage', term: 'term', music: 'music',
};
function collectLabelIds(doc) {
  const ids = new Set();
  // `#id` sigils — `#fig:elephant`, `#sec:intro`, `#eqn:newton`, … (a leading letter, then id chars).
  for (const m of doc.matchAll(/#([A-Za-z][\w:.-]*)/g)) ids.add(m[1]);
  return [...ids];
}

// A CodeMirror completion source: after `<ref @`, offer the document's labeled targets. CodeMirror filters
// the list by what the author types after `@`, so `<ref @fig:` narrows to the figure ids, `<ref @sec:` to the
// sections, etc. Returns null outside the `<ref @…` context, so it composes with the sources around it.
function refCompletionSource(context) {
  const before = context.matchBefore(/<ref\s+@[\w:.-]*/);
  if (!before) return null;
  const from = before.from + before.text.lastIndexOf('@') + 1;   // insert after the `@`
  const ids = collectLabelIds(context.state.doc.toString());
  if (ids.length === 0) return null;
  return {
    from,
    options: ids.map((id) => ({ label: id, type: 'variable', detail: REF_KIND[id.split(':')[0]] || 'label' })),
    validFor: /^[\w:.-]*$/,
  };
}

// A CodeMirror completion source: after `<` (a tag opener) offer common canonical tag names. Fires on
// `<x…` (or an explicit request on a bare `<`); it does NOT fire in the `<cite @…` / `<ref @…` key contexts
// above (that text has no `<tagname` ending at the cursor), so the sources never collide.
function tagCompletionSource(context) {
  const before = context.matchBefore(/<\/?[\w-]*/);
  if (!before) return null;
  if (before.text === '<' && !context.explicit) return null;    // don't pop the whole list on a bare `<`
  const from = before.from + (before.text.startsWith('</') ? 2 : 1);
  return {
    from,
    options: COMMON_TAGS.map((t) => ({ label: t, type: 'type' })),
    validFor: /^[\w-]*$/,
  };
}

// ── One reading of the source (#776, #815) ──────────────────────────────────────────────────────────
// Where the marks of Enscribe are, where the text is literal, and where it is math. One reading, asked by the colours,
// the background and the closing of tags. It reads the text once, as the parser does: by the parser's own tables (its
// signs, core/tagname-sigil-map.js, which its tag finder reads too; what holds code or math, LANGUAGES), by the finder's
// rule for where a tag's words end, and by the grammar itself for a sign's arguments (notes/specs/delivery-modes.md, "In
// the source …"). test/editor-marks.test.js and test/editor-literal.test.js compare it with the parser on every stored
// document.

/** The elements and the signs whose content the parser reads as it stands: its own table names them, code and math. */
export const LITERAL_ELEMENTS = [...VERBATIM_KINDS.keys()].filter((name) => /^[a-z]/.test(name));
/** The signs of tags, longest first, as the grammar tries them: of a section, of math, of code. */
const SIGNS = Object.keys(SIGIL_TO_TAGNAME).sort((a, b) => b.length - a.length);
const SIGN_CHARS = new Set(SIGNS.map((sign) => sign[0]));
const SHORTCUT_CHARS = new Set(Object.keys(SHORTCUT_SIGNS));
const { open: OPEN_BRACE, close: CLOSE_BRACE } = SHORTCUT_BRACES;
const escape = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&');

const PARAGRAPH_ENDS = String.raw`\n[ \t]*(?:\n|[-*+][ \t]|\d+[.)][ \t])`;
// What begins a list item, in either spelling: Markdown's markers, the signs of the table, the named `<li>`.
const ITEM_BEGINS = String.raw`[ \t>]*(?:[-*+][ \t]|\d+[.)][ \t]|<(?:${ITEM_SIGNS.map(escape).join('|')})>|<li\b[^>]*>)`;
const BEGINS_ITEM = new RegExp(`^${ITEM_BEGINS}`);
// What begins a place, or is read whole so that nothing begins inside it.
const OPENS = new RegExp([
  String.raw`\\[^]`,                                                                  // an escaped character
  String.raw`<!--[^]*?-->`,                                                           // a comment
  String.raw`^[ \t]{0,3}(?<comment><!--)(?![^]*?-->)`,                                // one not closed yet, at a line's start: the rest is HTML
  String.raw`^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(?<fence>${'`{3,}'}|~{3,})[^${'`'}\n]*$`,   // a fence, in a list or a quotation too
  `<(?<sign>${SIGNS.map(escape).join('|')})`,                                         // a sign of a tag
  `<(?<footnote>${escape(FOOTNOTE_SIGN)})`,                                           // the footnote's sign
  String.raw`^(?<item>(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*)<(?:${ITEM_SIGNS.map(escape).join('|')})>`,   // a list item's, at the start of a block
  `(?<shortcut>[${[...SHORTCUT_CHARS].map(escape).join('')}])${escape(OPEN_BRACE)}`,  // a shortcut
  String.raw`^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(?<mathfence>\$\$+)[ \t]*$`,         // Markdown's display math, on lines of its own
  '(?<ticks>`+)',
  String.raw`(?<dollars>\$+)`,                                                        // Markdown's math
  '<(?<name>[A-Za-z][\\w-]*)',                                                       // a tag's name; openingEnd reads the rest
].join('|'), 'gm');

/**
 * Where a named tag's opening ends, read from just after its name as the finder reads it (syntax.js `scanOpenAttrs`): a
 * quoted value on its line, its own quote mark and a backslash escaped in it; `\|` and `\\` one with their backslash;
 * any other word, a backtick among them; over a line break but not an empty line, past the quotation marks that begin
 * the line where the tag stands in a quotation; to the first `|` or `>`. In a table's cell `\|` is the bar, as the
 * table gives it (#283). Null: it is not an opening.
 */
function openingEnd(text, i, end, quote, cell) {
  while (i < end) {
    const c = text[i];
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < end && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' && (text[j + 1] === c || text[j + 1] === '\\') ? 2 : 1;
      if (text[j] !== c) return null;
      i = j + 1;
    } else if (c === '\\') {
      if (cell && text[i + 1] === '|') return { at: i + 1, edge: '|' };
      i += text[i + 1] === '|' || text[i + 1] === '\\' ? 2 : 1;
    } else if (c === '|' || c === '>') return { at: i, edge: c };
    else if (c === '<') return null;
    else if (c === '\n') {
      const next = text.indexOf('\n', i + 1);
      if (!text.slice(i + 1, next === -1 ? end : next).trim()) return null;
      i = afterQuotation(text, i + 1, quote);
    } else i += 1;
  }
  return null;
}

/** Past the quotation marks that begin the line at `i`, as many as the tag's own line has (`quote`): they are Markdown's. */
function afterQuotation(text, i, quote) {
  for (let k = 0; k < quote; k++) {
    const mark = /^[ \t]*>[ \t]?/.exec(text.slice(i, i + 8));
    if (!mark) break;
    i += mark[0].length;
  }
  return i;
}

/** How deep in quotations the line holding `at` stands: the `>` marks that begin it. */
const quotationDepth = (text, at) => (/^[ \t]*(?:>[ \t]?)*/.exec(text.slice(text.lastIndexOf('\n', at - 1) + 1, at))[0].match(/>/g) ?? []).length;

/**
 * The rows of Markdown's tables between `start` and `end` (a header, its line of dashes, the rows to an empty line),
 * each with its cells: what stands between the bars that are not escaped. A table reads its cells one by one.
 */
function tableRows(text, start, end) {
  const rows = [];
  const lines = []; for (let at = start; at < end;) { const nl = text.indexOf('\n', at); const to = nl === -1 || nl > end ? end : nl; lines.push([at, to]); at = to + 1; }
  const isDashes = (s) => /^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(s) && s.includes('-') && (s.includes('|'));
  for (let k = 1; k < lines.length; k++) {
    const [hf, ht] = lines[k - 1]; const [df, dt] = lines[k];
    // A line that begins with a tag is the tag's: a table there is its words, read again with them.
    if (!text.slice(hf, ht).includes('|') || /^[ \t]*<[A-Za-z#$`^]/.test(text.slice(hf, ht)) || !isDashes(text.slice(df, dt))) continue;
    const dashes = k;
    for (let r = dashes - 1; r < lines.length && (r <= dashes || text.slice(lines[r][0], lines[r][1]).trim()); r++) {
      const [from, to] = lines[r];
      const cells = [];
      if (r !== dashes) {
        let cellStart = from;
        for (let i = from; i <= to; i++) {
          if (i === to || (text[i] === '|' && text[i - 1] !== '\\')) { if (text.slice(cellStart, i).trim()) cells.push([cellStart, i]); cellStart = i + 1; }
        }
      }
      rows.push({ from, to, cells });
      k = r + 1;
    }
  }
  return rows;
}

/** Where a span of `count` delimiters ends, read whole and never across a `>`: the finder's opaque span. */
function spanEnd(text, i, end, marker, count) {
  for (let k = 0; k < count; k++) if (text[i + k] !== marker) return -1;
  for (let j = i + count; j < end; j++) {
    if (text[j] === '>') return -1;
    if (text[j] === marker && text.slice(j, j + count) === marker.repeat(count)) return j + count;
  }
  return -1;
}

/** Where a sign of math or code of `count` markers, nested in a tag's words at `i` (its `<`), ends: at its mirrored closer. */
function nestedSignEnd(text, i, end, marker, count) {
  if (text.slice(i + 1, i + 1 + count) !== marker.repeat(count)) return -1;
  for (let j = i + 1 + count; j < end; j++) if (text.slice(j, j + count + 1) === `${marker.repeat(count)}>`) return j + count + 1;
  return -1;
}

/**
 * Where a tag's words that begin at `i` end: the place of the `>` that closes it, or -1 if it is not written yet. The
 * finder's rule (syntax.js `tagContent`; shorthand-syntax.md, "Closing rules"): a backslash makes the next character one
 * with it; a span of code or math is read whole; a nested sign of math or code is read to its mirrored closer; any
 * other `<` that begins a construct opens one, which a `>` closes; a shortcut's braces at the top hold no span. In a
 * quotation, the `>` marks that begin a line are the quotation's. `closer`: a heading sign's own closer (`#>`), which
 * ends its title at the top in the place of the `>`, a `>` there being a word (#796, `tagContent`'s `closer`).
 */
function wordsEnd(text, i, end, quote = 0, closer = null) {
  let depth = 0;
  let braces = 0;
  while (i < end) {
    const c = text[i];
    if (c === '\n') { i = afterQuotation(text, i + 1, quote); continue; }   // a quotation's own marks are Markdown's
    if (c === '\\') { i += text[i + 1] === '\n' || i + 1 >= end ? 1 : 2; continue; }
    if ((c === '$' || c === '`') && !(depth === 0 && braces > 0)) {
      const two = spanEnd(text, i, end, c, 2);
      const one = two === -1 ? spanEnd(text, i, end, c, 1) : two;
      i = one === -1 ? i + 1 : one;
      continue;
    }
    if (SHORTCUT_CHARS.has(c) && depth === 0) { i += 1; if (text[i] === OPEN_BRACE) { braces++; i += 1; } continue; }
    if (c === CLOSE_BRACE && depth === 0 && braces > 0) { braces--; i += 1; continue; }
    if (closer && depth === 0 && text.startsWith(closer, i)) return i;
    if (c === '>') { if (depth === 0 && !closer) return i; if (depth > 0) depth--; i += 1; continue; }
    if (c === '<') {
      const next = text[i + 1];
      if (next === '$' || next === '`') {
        const long = nestedSignEnd(text, i, end, next, next === '$' ? 2 : 3);
        const read = long === -1 ? nestedSignEnd(text, i, end, next, 1) : long;
        if (read !== -1) { i = read; continue; }
      }
      if (next !== undefined && (/[A-Za-z/]/.test(next) || SIGN_CHARS.has(next) || next === FOOTNOTE_SIGN)) { depth++; i += 2; continue; }
    }
    i += 1;
  }
  return -1;
}

/** Where a shortcut's words that begin at `i` end: at the brace that closes its own, on its line; or -1. */
function bracesEnd(text, i, end) {
  for (let depth = 0; i < end && text[i] !== '\n'; i++) {
    if (text[i] === '\\') { i += 1; continue; }
    if (text[i] === OPEN_BRACE) depth++;
    else if (text[i] === CLOSE_BRACE) { if (depth === 0) return i; depth--; }
  }
  return -1;
}

/**
 * Where a long form's words end, by the finder's rule (syntax.js `makeLongFormTokenizer`), for every long form, the
 * literal elements among them. An opening alone on its line holds the lines after it: at the start of a line, to a
 * closer that begins a line; within a line of text it is a tag of its own (#596). An opening with words after it on its
 * line: at the start of a line, to its first closer; within a line, to a closer in its paragraph. A list and a group of
 * the menu count the same name nested in them (#292). Null: it has no words, it is a tag of its own.
 */
function longFormEnd(text, name, after, beginsLine, lineEnd, end) {
  const alone = !text.slice(after, lineEnd).trim();
  if (alone && !beginsLine) return null;
  const nestable = SELF_NESTABLE_CONTAINERS.has(name.toLowerCase());
  let limit = end;
  if (!beginsLine) {
    const paragraph = new RegExp(PARAGRAPH_ENDS, 'g');
    paragraph.lastIndex = after;
    limit = Math.min(end, paragraph.exec(text)?.index ?? end);
  }
  const tags = new RegExp(String.raw`<(?<closing>/)?${escape(name)}(?=[\s>/])[^>]*>`, 'g');
  tags.lastIndex = after;
  let depth = 0;
  for (let m; (m = tags.exec(text)) && m.index < limit;) {
    if (!m.groups.closing) { if (nestable && !m[0].endsWith('/>')) depth++; continue; }
    if (alone && !/^[ \t>]*$/.test(text.slice(text.lastIndexOf('\n', m.index - 1) + 1, m.index))) continue;
    if (depth > 0) { depth--; continue; }
    return { index: m.index, length: m[0].length };
  }
  return null;
}

/** Where a sign's opening ends: after its arguments and their bar, when the grammar reads arguments there. */
function signOpeningEnd(text, from, after, sign, close) {
  const closer = `${sign}>`;
  // A sign not closed yet is read as far as its line, with its closer added, as it will stand.
  const lineEnd = text.indexOf('\n', after) === -1 ? text.length : text.indexOf('\n', after);
  const tag = close === -1 ? `${text.slice(from, lineEnd)}${closer}` : text.slice(from, close + closer.length);
  let args;
  try { args = [readTag(tag)].flat()[0]?.rawArgs; } catch { args = undefined; }   // a sign the grammar cannot read has no arguments
  return args == null ? after : after + args.length + 1;
}

/**
 * The places of `text`, in order and apart: `mark` (Enscribe's marks), `code` (literal text: backticks, a fence, a sign
 * of code, what a long element of LITERAL_ELEMENTS holds) and `math` (nothing begins in it, and it has no background).
 * What has no end yet: a block goes on to the end of the text, anything else to the end of its line; a tag whose
 * closer is not written yet has its opening, and its words go on as words.
 * @param {string} text
 * @returns {{from: number, to: number, kind: 'mark'|'code'|'math'}[]}
 */
export function sourcePlaces(text) {
  const places = [];
  readPlaces(text, 0, text.length, places);
  return places;
}

/**
 * Read `text` from `start` to `end` into `places`; a tag's words are read again, as the parser reads them again. `cell`:
 * this is a table's cell, where `\|` is a tag's bar.
 */
function readPlaces(text, start, end, places, cell = false) {
  const add = (from, to, kind) => { if (to > from) places.push({ from, to, kind }); };
  const words = (from, to) => { if (to > from) readPlaces(text, from, to, places, cell); };
  const source = text.slice(0, end);
  const rows = cell ? [] : tableRows(source, start, end);
  let row = 0;
  const opens = new RegExp(OPENS.source, OPENS.flags);
  opens.lastIndex = start;
  for (let at; (at = opens.exec(source));) {
    while (rows[row] && rows[row].to <= at.index) row++;
    if (rows[row] && rows[row].from <= at.index) {             // a table's row: its cells, one by one
      for (const [from, to] of rows[row].cells) readPlaces(text, from, to, places, true);
      opens.lastIndex = rows[row].to;
      continue;
    }
    const { comment, fence, sign, footnote, item, shortcut, mathfence, ticks, dollars, name } = at.groups;
    let after = opens.lastIndex;
    const find = (what) => { const closes = new RegExp(what, 'gm'); closes.lastIndex = after; return closes.exec(source); };
    const lineEnd = source.indexOf('\n', after) === -1 ? end : source.indexOf('\n', after);
    const beginsLine = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*$/.test(source.slice(source.lastIndexOf('\n', at.index - 1) + 1, at.index));
    const quote = quotationDepth(source, at.index);
    let next = after;
    if (comment) {
      next = end;                                  // HTML to the end of the text, as Markdown reads it
    } else if (fence || mathfence) {
      const marks = fence ?? mathfence;
      const close = find(`^[ \\t>]*${marks[0] === '$' ? '\\$' : marks[0]}{${marks.length},}[ \\t]*(?:\\n|(?![^]))`);
      next = close ? close.index + close[0].length : end;
      add(at.index, next, fence ? 'code' : 'math');
    } else if (sign) {
      const kind = VERBATIM_KINDS.get(sign);
      const cellLine = sign.length > 1 && beginsLine;
      if (kind === 'code') {                       // a sign of code is code, its signs with it
        const close = source.indexOf(`${sign}>`, after);
        next = close === -1 ? (cellLine ? end : lineEnd) : close + sign.length + 1 + (cellLine && source[close + sign.length + 1] === '\n' ? 1 : 0);
        add(at.index, next, 'code');
      } else {
        // A math sign's words end at its mirrored closer; a heading sign's title by the rule of a tag's words, to the
        // sign's own closer (#796), after the settings the grammar reads.
        let close = source.indexOf(`${sign}>`, after);
        let opening = signOpeningEnd(source, at.index, after, sign, close);
        if (kind !== 'math') {
          close = wordsEnd(source, after, end, quote, `${sign}>`);
          opening = signOpeningEnd(source, at.index, after, sign, close);
          if (opening > after) close = wordsEnd(source, opening, end, quote, `${sign}>`);
        }
        const to = close === -1 ? (kind === 'math' && !cellLine ? lineEnd : end) : close;
        add(at.index, opening, 'mark');
        if (kind === 'math') add(opening, to, 'math'); else words(opening, to);
        if (close !== -1) add(close, close + sign.length + 1, 'mark');
        next = close === -1 ? to : close + sign.length + 1;
      }
    } else if (footnote !== undefined || name) {
      let edge = '|';
      if (name) {
        const opened = openingEnd(source, after, end, quote, cell);
        if (!opened) { opens.lastIndex = after; continue; }   // not an opening: a word
        edge = opened.edge;
        after = opened.at + 1;
      }
      const opening = after;
      if (edge === '>') {
        add(at.index, opening, 'mark');
        const selfClosing = /\/\s*>$/.test(source.slice(at.index, opening));
        if (!selfClosing && !VOID_ELEMENTS.has(name.toLowerCase())) {
          const ownLineEnd = source.indexOf('\n', opening) === -1 ? end : source.indexOf('\n', opening);
          const close = longFormEnd(source, name, opening, beginsLine, ownLineEnd, end);
          if (LITERAL_ELEMENTS.includes(name)) {
            // What a literal element holds is code or math: on the lines after its opening when the opening stands alone,
            // and not on its closer's own line.
            const kind = VERBATIM_KINDS.get(name) === 'math' ? 'math' : 'code';
            const alone = !source.slice(opening, ownLineEnd).trim();
            const from = alone ? Math.min(ownLineEnd + 1, end) : opening;
            if (close) {
              const line = source.lastIndexOf('\n', close.index) + 1;
              add(from, source.slice(line, close.index).trim() ? close.index : Math.max(line, from), kind);
            } else add(from, beginsLine && alone ? end : ownLineEnd, kind);
            if (!close) next = Math.max(beginsLine && alone ? end : ownLineEnd, opening);
          } else if (close) words(opening, close.index);   // the long form of any other tag: its words are read again
          if (close) { add(close.index, close.index + close.length, 'mark'); next = close.index + close.length; }
        }
      } else {
        // A tag with a bar, and the footnote's sign: its words, to the `>` that closes it. In a list item they stop at the
        // next item, where a tag left open is unclosed (#484).
        const lineStart = source.lastIndexOf('\n', at.index - 1) + 1;
        const nextItem = BEGINS_ITEM.test(source.slice(lineStart, at.index)) ? new RegExp(`\\n(?=${ITEM_BEGINS})`, 'g') : null;
        if (nextItem) nextItem.lastIndex = opening;
        const limit = nextItem?.exec(source)?.index ?? end;
        const close = wordsEnd(source, opening, limit, quote);
        const verbatim = name && VERBATIM_KINDS.get(name);
        const ownLineEnd = source.indexOf('\n', opening) === -1 ? end : source.indexOf('\n', opening);
        add(at.index, opening, 'mark');
        if (verbatim === 'math') add(opening, close === -1 ? ownLineEnd : close, 'math');
        else if (!verbatim) words(opening, close === -1 ? limit : close);
        if (close !== -1) add(close, close + 1, 'mark');
        next = close === -1 ? (verbatim === 'math' ? ownLineEnd : limit) : close + 1;
      }
    } else if (item !== undefined) {
      add(at.index + item.length, after, 'mark');
    } else if (shortcut) {
      const close = bracesEnd(source, after, end);
      add(at.index, after, 'mark');
      if (close !== -1) { words(after, close); add(close, close + 1, 'mark'); next = close + 1; }
    } else if (ticks) {
      const close = find(`(?<!\`)${ticks}(?!\`)|${PARAGRAPH_ENDS}`);
      next = close?.[0] === ticks ? close.index + ticks.length : lineEnd;
      add(at.index, next, 'code');
    } else if (dollars) {
      const close = find(`(?<!\\$)${escape(dollars)}(?!\\$)|${PARAGRAPH_ENDS}`);
      if (close?.[0] === dollars) { next = close.index + dollars.length; add(at.index, next, 'math'); }
    }
    opens.lastIndex = Math.max(next, after);
  }
}

/** The places of the text in the editor, found again when it changes; and the background behind the literal ones. */
function makeLiteral({ EditorView, layer, RectangleMarker, StateField }) {
  const places = StateField.define({
    create: (state) => sourcePlaces(state.doc.toString()),
    update: (found, tr) => (tr.docChanged ? sourcePlaces(tr.newDoc.toString()) : found),
  });
  // The highlighter marks the code (`cm-esc-literal`). The background is a layer under it, not a style of its: the
  // editor draws the selection behind the text too, and it must be seen over the background.
  const background = layer({
    above: false,
    class: 'cm-esc-literal-layer',
    update: (u) => u.docChanged || u.viewportChanged,
    markers(view) {
      const box = view.scrollDOM.getBoundingClientRect();
      const left = box.left - view.scrollDOM.scrollLeft;
      const top = box.top - view.scrollDOM.scrollTop;
      return [...view.contentDOM.querySelectorAll('.cm-esc-literal')].flatMap((el) =>
        [...el.getClientRects()].map((r) => new RectangleMarker('cm-esc-literal-back', r.left - left, r.top - top, r.width, Math.ceil(r.height) + 1)));   // over the next line's edge: no seam
    },
  });
  return { places, extension: [places, background, EditorView.baseTheme({ '.cm-esc-literal-back': { background: 'var(--enscribe-bg-code)' } })] };
}

/**
 * The colours (helper 1, #212; #815): every mark of Enscribe one grey, the code literal, from the one reading. The
 * author's words keep the colour of the text.
 */
function makeTagHighlighter({ Decoration, ViewPlugin, RangeSetBuilder, EditorView, literal }) {
  const marks = {
    mark: Decoration.mark({ class: 'cm-esc-mark' }),
    literal: Decoration.mark({ class: 'cm-esc-literal' }),
    literalLine: Decoration.line({ class: 'cm-esc-literal' }),
  };

  function buildDecorations(view) {
    const b = new RangeSetBuilder();
    const text = view.state.doc.toString();
    for (const { from, to, kind } of view.state.field(literal.places)) {
      if (kind === 'mark') b.add(from, to, marks.mark);
      else if (kind === 'code') {
        for (let at = from; at < to;) {                 // a whole line of it, or the piece that stands in this line
          const end = text.indexOf('\n', at);
          const whole = (at === 0 || text[at - 1] === '\n') && end !== -1 && end < to;
          if (whole) b.add(at, at, marks.literalLine);
          else b.add(at, end === -1 ? to : Math.min(end, to), marks.literal);
          at = end === -1 ? to : end + 1;
        }
      }
    }
    return b.finish();
  }

  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) { this.decorations = buildDecorations(view); }
      update(u) { if (u.docChanged) this.decorations = buildDecorations(u.view); }
    },
    { decorations: (v) => v.decorations },
  );

  // One grey for every mark, lighter than the prose so that the writing stays in front, on a light and on a dark editor.
  const theme = EditorView.baseTheme({
    '.cm-esc-mark': { color: '#8a8f98' },
    '&dark .cm-esc-mark': { color: '#7d828b' },
  });

  return [plugin, theme];
}

// ── Helper 5 (#376): auto-close a few wrapping tags, cursor between ──────────────────────────────────
// The wrap tags that auto-close: `<b>`, `<i>` → `<b>|</b>`, `<i>|</i>` (`|` = cursor). Everything else is left to the author.
const AUTO_WRAP = ['b', 'i'];

/**
 * Build the auto-close input handler (helper 5): when the author types the `>` that completes one of the
 * wrapping tags (`<b>` / `<i>`), insert the matching close and put the cursor between.
 * Unobtrusive — it fires only when the two chars before the `>` are exactly `<X`, only at a natural
 * boundary (end-of-line / whitespace / another tag, so it never splits mid-text), never in literal text,
 * and never when a close already follows (so it can't double one).
 */
function makeAutoClose({ EditorView, literal }) {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== '>') return false;
    const two = view.state.sliceDoc(Math.max(0, from - 2), from);
    if (two.length !== 2 || two[0] !== '<' || !AUTO_WRAP.includes(two[1])) return false;
    const tag = two[1];
    if (view.state.field(literal.places).some((p) => p.kind !== 'mark' && from - 2 >= p.from && from - 2 < p.to)) return false;   // its `<` is literal
    const after = view.state.sliceDoc(from);
    if (after.replace(/^\s*/, '').startsWith(`</${tag}>`)) return false; // a close already follows — don't double
    if (after && !/^[\s<]/.test(after)) return false;           // only at a boundary — don't split mid-text
    view.dispatch({ changes: { from, to, insert: `></${tag}>` }, selection: { anchor: from + 1 } });
    return true;
  });
}

/**
 * Build the default editor adapter: lazily load the BUNDLED CodeMirror 6 (+ the authoring helpers, #212)
 * and turn a mount element into an editor. Matches the #211 adapter seam —
 * `mount(el, {value, onChange}) → {destroy(), setValue(next)}` — reporting every document change through
 * `onChange`; `setValue` (#430) is an optional engine→editor push the document-tier settings use.
 *
 * @returns {Promise<{ mount: (el: Element, opts: { value: string, onChange: (source: string) => void }) => { destroy(): void } }>}
 */
export async function codeMirrorEditorFactory() {
  // All CodeMirror imports are dynamic + inside the factory (read mode loads nothing). @codemirror/view
  // and @codemirror/state resolve to the SAME modules `codemirror` bundles (deduped in node_modules), so
  // the helper extensions compose with basicSetup without a second CodeMirror instance.
  const { EditorView, basicSetup } = await import('codemirror');
  const { Decoration, ViewPlugin, RectangleMarker, layer, keymap } = await import('@codemirror/view');
  const { RangeSetBuilder, StateField } = await import('@codemirror/state');
  const { autocompletion } = await import('@codemirror/autocomplete');
  const { indentWithTab } = await import('@codemirror/commands');

  const literal = makeLiteral({ EditorView, layer, RectangleMarker, StateField });
  const tagHighlighting = makeTagHighlighter({ Decoration, ViewPlugin, RangeSetBuilder, EditorView, literal });
  const autoClose = makeAutoClose({ EditorView, literal });      // helper 5 (#376)
  // Provide the helper completion sources via `override` — the explicit source list autocompletion honours.
  // basicSetup already adds `autocompletion()`; the completion StateField is a shared singleton, so this
  // second config does not duplicate the machinery — it just supplies the sources. Each source returns null
  // outside its context, so they compose (cite keys after `<cite @`, target ids after `<ref @`, tag names
  // after `<tag…`).
  const completion = autocompletion({ override: [citeCompletionSource, refCompletionSource, tagCompletionSource] });

  return {
    mount(el, { value, onChange }) {
      const view = new EditorView({
        doc: value,
        parent: el,
        extensions: [
          basicSetup,
          // Tab INDENTS / Shift-Tab DEDENTS (insert one indent unit at the cursor, or shift the
          // selected lines). Without this, `basicSetup` leaves Tab to the browser default — which
          // MOVES FOCUS OUT of the editor, so an author cannot indent code inside a <code-block> or
          // a continuation/sub-point inside a <list> at all (the "code-block doesn't work" / "indent
          // in a list breaks" reports — the render was always correct; the editor gave no way to type
          // the indentation). The accepted tradeoff is that Tab no longer tabs out of the editor for
          // keyboard navigation; the escape hatch is Esc-then-Tab (CodeMirror's default). The render
          // path is untouched, so live≡static holds: the editor now lets you AUTHOR the indentation
          // the renderer already preserves.
          keymap.of([indentWithTab]),
          literal.extension,           // where the text is literal (#776), and the background behind it
          ...tagHighlighting,          // helper 1 (highlighting + theme)
          completion,                  // helpers 2 + 3 + 4 (cite / ref / tag-name completion)
          autoClose,                   // helper 5 (auto-close wrapping tag pairs)
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => { if (u.docChanged) onChange(u.state.doc.toString()); }),
        ],
      });
      return {
        destroy() { view.destroy(); },
        // #430: replace the WHOLE document — the settings panel's document tier rewrites the <config>
        // block and pushes the new source here so the source pane reflects it. A full-doc transaction
        // fires the updateListener → onChange, so the engine's currentSource stays in sync and the
        // preview re-renders through the SAME path a keystroke uses (no divergent state). A no-op guard
        // skips an identical replace so it never churns undo history.
        setValue(next) {
          const cur = view.state.doc.toString();
          if (next === cur) return;
          view.dispatch({ changes: { from: 0, to: cur.length, insert: next } });
        },
      };
    },
  };
}
