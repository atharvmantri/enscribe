// #108: re-resolve Enscribe inline inside a no-format raw-HTML `<table>`.
//
// The JATS importer serializes a complex (HTML-layout) table to `.emd` as the
// no-format `<table>` escape hatch whose content is an HTML grid carrying
// Enscribe inline *source* in its cells (#106's `htmlGridToSource`, which
// HTML-escapes the source: `<cite @k>` → `&lt;cite @k&gt;`). On a fresh render of
// that `.emd`, the table node arrives with that content as an opaque string and
// NO `_htmlTable` stamp (the importer's in-memory stamp doesn't survive
// serialization), so the handler's raw branch emits `{type:'raw'}` and the cells
// never resolve — the `import-jats --emd` → `render` round-trip shows literal
// source.
//
// This plugin closes that round-trip. In the mdast phase (BEFORE the notes /
// numbering / ref / cite resolution passes, like #21's cell-parse), it parses the
// escape-hatch content as an HTML grid, recovers each cell's Enscribe inline
// source, parses it to canonical inline mdast (the same `parseInlineCellToMdast`
// as #21/#105), and stamps the SAME `node._htmlTable` shape #106 defined — so the
// shared walkers descend it, and the HTML handler and JATS emitter render it,
// with zero changes to any of them. It also makes a hand-authored raw-HTML
// `<table>` whose cells carry Enscribe inline first-class (`<td>see <cite @k></td>`
// resolves), not just importer output.
//
// Scope guard: only no-format `<table>` nodes whose content actually looks like a
// grid (`<tr>`); a no-format `<table>` of other raw HTML is left as raw
// passthrough, and a data table is left to its one read (table-cell-parse.js). A table
// already carrying `_htmlTable` / `_parsedCells` (importer direct path, or the one read) is
// untouched. So documents without a raw-HTML grid table are byte-identical.

import { fromHtml } from 'hast-util-from-html';
import { discover } from '../../core/walkers/discover.js';
import { parseInlineCellToMdast } from '../lib/parse-inline.js';
import { isEnscribeTag } from '../lib/ast-helpers.js';

/**
 * mdast-transform plugin. Stamps `node._htmlTable` on a no-format raw-HTML
 * `<table>` escape hatch whose content is an HTML grid, with each cell's inner
 * Enscribe inline source parsed to tree-resident mdast.
 *
 * NOT registered in the main pipeline since the wave-1 walk merge: the stamp
 * rides table-cell-parse's `table` walk as its second branch (one traversal,
 * two mutually-exclusive stamps — see table-cell-parse.js). This standalone
 * wrapper remains for direct use; `stampHtmlTable` is the exported visitor.
 *
 * @returns {(tree: object) => void}
 */
export function enscribeHtmlTableCells() {
  return function htmlTableCells(tree) {
    discover(tree, new Map([['table', stampHtmlTable]]));
  };
}

/**
 * A table written in HTML: no format word (a data-format table is #21's job), and a body that holds rows (`<tr>`; a
 * no-format table of other raw HTML is raw passthrough).
 *
 * @param {object} node
 * @returns {boolean}
 */
export function isHtmlGridTable(node) {
  return node?.tagname === 'table' && !node.positional?.[0] && typeof node.content === 'string' && /<tr[\s/>]/i.test(node.content);
}

/**
 * The child a tag's body may open with, read as the tag's content attribute of that name: a table written in HTML
 * opens with its `<caption>`, where HTML puts it (recursive-content-spec.md, "A table written in HTML"; #515). Handed
 * to the reading (parser/recursive-content.js, which names no tag) and asked by the writer, which writes such a
 * caption back there when an attribute cannot hold it. Null for any other tag.
 *
 * @param {object} node
 * @returns {string|null}
 */
export function leadingChildOf(node) {
  return isHtmlGridTable(node) ? 'caption' : null;
}

/**
 * The #108 visitor: guards itself (a table written in HTML, unstamped) and stamps. What the grid reader skips that
 * holds words, it says twice (table.md, "Reading a data table"; interpreter.md §3.5.6): a flag the handler draws as
 * a row across the grid, and a message at the table's tag.
 *
 * LIFESPAN (#865, #869; ruled 2026-12-21 as (B)): these messages go when such a table is read by Enscribe's own
 * reader (#865's design), which shows what this reader skips.
 *
 * @param {object} node
 * @param {object} [file] - the run's file, whose messages the problems are written to
 */
export function stampHtmlTable(node, file = null) {
  if (!isHtmlGridTable(node)) return;
  if (node._htmlTable || node._parsedCells) return; // already structured

  // A <caption> inside a table that took one (from caption=, or the leading-child step) is the gate's to flag.
  const captionTaken = Boolean(node._captionFlag) || (node.parts ?? []).some((part) => isEnscribeTag(part, 'caption'));
  const grid = parseHtmlGrid(node.content, { captionTaken });
  if (!grid.rows.length) return;
  node._htmlTable = grid.flags.length ? grid : { rows: grid.rows };
  for (const words of grid.flags) file?.message?.(words, node, 'table:html');
}

// ─── HTML grid → `_htmlTable` ────────────────────────────────────────────────
// `{ rows, flags? }`: the rows and cells the grid reader keeps, and what it skips that holds words, in the words the
// spec lists (table.md, "Reading a data table"; LIFESPAN: until #865's design reads these tables itself).

function parseHtmlGrid(content, { captionTaken = false } = {}) {
  // Wrap in <table> so parse5 keeps thead/tbody/tr/td structure (a bare <thead>
  // fragment would be reparented). Offsets below index into this wrapped string.
  const W = `<table>${content}</table>`;
  const root = fromHtml(W, { fragment: true });
  const table = findFirst(root, 'table');
  const rows = [];
  const flags = [];
  const say = (words) => { if (!flags.includes(words)) flags.push(words); };
  // Words outside a cell: an HTML parser moves them out in front of the table (foster parenting), so they are
  // beside it, not in it.
  for (const child of root.children ?? []) {
    if (child === table) continue;
    const words = textOf(child).replace(/\s+/g, ' ').trim();
    if (words) say(`Table: words outside a cell are not shown: ${words}`);
  }
  if (table) {
    for (const child of table.children) {
      if (child.type !== 'element') continue;
      if (child.tagName === 'thead') addRows(child, 'head', W, rows, say);
      else if (child.tagName === 'tbody' || child.tagName === 'tfoot') addRows(child, 'body', W, rows, say);
      else if (child.tagName === 'tr') pushRow(child, 'body', W, rows, say);
      // A <caption> the leading-child step did not take (its words start on its line and hold a blank line,
      // #869): the grid has no place for it.
      else if (child.tagName === 'caption' && !captionTaken && textOf(child).trim()) say('Table: the words of its `<caption>` are not shown.');
    }
  }
  return { rows, flags };
}

function addRows(section, kind, W, rows, say) {
  for (const tr of section.children) {
    if (tr.type === 'element' && tr.tagName === 'tr') pushRow(tr, kind, W, rows, say);
  }
}

/**
 * A cell written in Enscribe's own form (`<td | North>`): an HTML parser reads `|` and the words as attributes, so
 * the cell has no words (#865). Its start tag as written, and how to write it, or null.
 */
function enscribeFormCell(el, W) {
  if (!el.properties || !Object.prototype.hasOwnProperty.call(el.properties, '|')) return null;
  const start = el.position?.start?.offset;
  if (start == null) return null;
  const written = W.slice(start, W.indexOf('>', start) + 1);
  const m = written.match(/^<(t[dh])\b([^|>]*)\|([^>]*)>$/i);
  if (!m) return null;
  return `Table: Enscribe does not read a cell written as \`${written}\`. Write \`<${m[1]}${m[2].trimEnd()}>${m[3].trim()}</${m[1]}>\`.`;
}

function pushRow(tr, section, W, rows, say) {
  const cells = [];
  let allDivider = true;
  for (const el of tr.children) {
    if (el.type !== 'element' || (el.tagName !== 'td' && el.tagName !== 'th')) continue;
    const own = enscribeFormCell(el, W);
    if (own) say(own);
    const divider = isDividerCell(el);
    if (!divider) allDivider = false;
    const src = divider ? '' : decodeEntities(innerSource(el, W));
    const cell = { header: el.tagName === 'th', inline: parseInlineCellToMdast(src) };
    const cs = parseInt(el.properties?.colSpan ?? el.properties?.colspan, 10);
    const rs = parseInt(el.properties?.rowSpan ?? el.properties?.rowspan, 10);
    if (Number.isFinite(cs) && cs > 1) cell.colspan = cs;
    if (Number.isFinite(rs) && rs > 1) cell.rowspan = rs;
    const align = el.properties?.align;
    if (align) cell.align = String(align);
    cells.push(cell);
  }
  if (!cells.length) return;            // no cells
  if (allDivider) return;               // decorative <hr>-only row → drop (matches #106)
  rows.push({ section, cells });
}

/** Raw inner source of a cell, sliced from the wrapped string by child offsets. */
function innerSource(cell, W) {
  const kids = cell.children ?? [];
  if (!kids.length) return '';
  const s = kids[0].position?.start?.offset;
  const e = kids[kids.length - 1].position?.end?.offset;
  return (s == null || e == null) ? textOf(cell) : W.slice(s, e);
}

function isDividerCell(cell) {
  return hasTag(cell, 'hr') && textOf(cell).trim() === '';
}

/** Decode the XML/HTML entities that escaping (or hand-authoring) may introduce. */
function decodeEntities(s) {
  return String(s)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&'); // last, so `&amp;lt;` → `&lt;` not `<`
}
function safeCodePoint(n) {
  try { return String.fromCodePoint(n); } catch { return ''; }
}

// ─── tiny hast helpers ───────────────────────────────────────────────────────

function findFirst(node, tagName) {
  if (node.tagName === tagName) return node;
  for (const c of node.children ?? []) {
    if (c.type === 'element' || c.type === 'root') {
      const found = findFirst(c, tagName);
      if (found) return found;
    }
  }
  return null;
}
function hasTag(node, tagName) {
  if (node.tagName === tagName) return true;
  return (node.children ?? []).some((c) => c.type === 'element' && hasTag(c, tagName));
}
function textOf(node) {
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(textOf).join('');
}
