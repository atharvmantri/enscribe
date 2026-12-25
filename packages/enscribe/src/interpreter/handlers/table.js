// Table handler — renders <table> tags. It draws; it reads no data (interpreter.md §7.3).
//
// What it draws from:
//   1. A table written in HTML carries its grid (`_htmlTable`, html-table-cells.js).
//   2. A Markdown table carries the cells the gate read (`_parsedCells`, §3.1.5); a data table carries the cells
//      its one read took (`_parsedCells`, table-cell-parse.js, table.md "Reading a data table"), with a flag for
//      each problem the read met. The handler draws the rows as they were read, then one flag row each.
//   3. A table with no format word and no cells is the raw HTML escape hatch.
//   4. A word the table host does not take is an error table (the host's warning says it too).
//
// Numbering: node.computedNumber and node.registryType are set by the
// numbering plugin (runs before this handler). When computedNumber is not null,
// the caption receives a "Table N." label span.
//
// A table with no format word, no file that names one and no grid is raw HTML (the escape hatch).
//
// See notes/tables-investigation.md for Phase 0 findings.
//
// This module also holds the table host's format map (TABLE_LANGUAGES: each format word, the kind of rows it
// names, its reader, its file endings) and the readers the one read asks (`readTableText`, `formatOfFile`), and
// exports `parseCsv` / `parseTsv`, which read with csv-parse as the one read does.

import yaml from 'js-yaml';
// csv-parse's browser entry brings its own Buffer, so it runs in Node and in a browser alike (its Node entry
// needs Node's Buffer, which a browser has not).
import { parse as readCsvRecords } from 'csv-parse/browser/esm/sync';
import { extractFrameableChildren, renderFrameable } from '../lib/frameable.js';
import { convertChildren } from '../lib/ast-helpers.js';
import { opensWithTag } from '../../core/tag.js';
import { markWithLink } from '../../core/emd-from.js';

// ─── Format parsers ───────────────────────────────────────────────────────────

/**
 * Read CSV text into {headers, rows}, with csv-parse, as the one read of a data table reads it (table.md, "Reading
 * a data table"): a quoted value may hold a comma, a line break or a doubled quote; a quote after a space quotes; a
 * blank line is not a row. The problems the read says are not returned here. An engine export (`@enscribejs/enscribe`).
 *
 * @param {string} text
 * @param {object} opts
 * @param {boolean} opts.hasHeaders - whether the first row is the header
 * @returns {{ headers: string[]|null, rows: string[][] }}
 */
export function parseCsv(text, { hasHeaders }) {
  const { headers, rows } = readTableText('csv', text, { hasHeaders });
  return { headers, rows };
}

/**
 * One CSV field, written so that the reader above (parseCsv) reads it back as it was: quoted when it holds a comma, a
 * quote, a line break of either kind (the reader ends a row at each), or a space at its start or end (which the reader
 * trims), its quotes doubled (RFC 4180). The one writer of a CSV field beside its reader: the comparison page's
 * generator asks it (scripts/gen-comparison.mjs). (No quote stands inside a regular expression here: the shipped-import
 * check reads quotes, not regular expressions, when it takes out the comments.)
 * @param {unknown} value
 * @returns {string}
 */
export function csvField(value) {
  const s = String(value ?? '');
  const quoted = /[,\n\r]/.test(s) || s.includes('"') || s.trim() !== s;
  return quoted ? '"' + s.split('"').join('""') + '"' : s;
}

/**
 * Read TSV text into {headers, rows}: as parseCsv, with a tab between values.
 *
 * @param {string} text
 * @param {object} opts
 * @returns {{ headers: string[]|null, rows: string[][] }}
 */
export function parseTsv(text, { hasHeaders }) {
  const { headers, rows } = readTableText('tsv', text, { hasHeaders });
  return { headers, rows };
}

// ─── hast builders ────────────────────────────────────────────────────────────

function makeTextNode(value) {
  return { type: 'text', value: String(value) };
}

// Caption construction lives in renderFrameable (lib/frameable.js): tableHandler builds the table BODY and lets
// renderFrameable produce the wrapped <table> with title/caption placement.

/**
 * An error table: a word the table host does not take, or a data table that arrived with no cells.
 *
 * @param {string} errorMsg
 * @param {string|null} id
 * @returns {import('hast').Element}
 */
function makeErrorTable(errorMsg, id) {
  const props = { className: ['table-parse-error'] };
  if (id) props.id = id;
  return {
    type: 'element',
    tagName: 'table',
    properties: props,
    children: [
      {
        type: 'element',
        tagName: 'tbody',
        properties: {},
        children: [
          {
            type: 'element',
            tagName: 'tr',
            properties: {},
            children: [
              {
                type: 'element',
                tagName: 'td',
                properties: { className: ['table-error-message'] },
                children: [makeTextNode(`??table-error: ${errorMsg}??`)],
              },
            ],
          },
        ],
      },
    ],
  };
}

// ─── The format map = the host's accept-set ────────────────────────────────────
//
// The `table` host's accepted formats (the format words the leading positional
// may name) are exactly the keys of this map — the table handler is the single
// source of truth for its accept-set (DESIGN.md §"The two axes: host and
// language"; format-words.md §"The accept-set lives in the host"). The
// host-accept-set lookup (interpreter/lib/host-accept-sets.js) consults
// `TABLE_FORMATS`.
//
// Each entry says which KIND of rows its format word names (table.md: cell
// reading is "keyed to the table's kind"):
//   data      The content is data, which the one read reads (plugins/table-cell-parse.js) into
//             string cells, literal unless the author opts in.
//   markdown  The content is Markdown pipe rows. They have one reader, the
//             Markdown library: the gate hands them to it and carries the cells
//             on the node (plugins/normalize-to-canonical.js). So this handler
//             has no parser for them; it renders the cells it is handed.

/** The format word of Markdown pipe rows: what a bare pipe table is, and what `<table md>` names. */
export const MARKDOWN_TABLE_FORMAT = 'md';

//   read      The reader of the one read (plugins/table-cell-parse.js): text → { headers, rows, problems }.
//   endings   The file endings that name the format (format-words.md, "A file's ending names a format"):
//             a table that loads a file and names no format takes the one its ending names (#860).
const TABLE_LANGUAGES = {
  csv: { rows: 'data', read: readCsvText, endings: ['.csv'] },
  tsv: { rows: 'data', read: readTsvText, endings: ['.tsv'] },
  json: { rows: 'data', read: readJsonText, endings: ['.json'] },
  yaml: { rows: 'data', read: readYamlText, endings: ['.yaml', '.yml'] },
  [MARKDOWN_TABLE_FORMAT]: { rows: 'markdown' },
};

/** The `table` host's accept-set: the format words its content may declare. */
export const TABLE_FORMATS = Object.freeze(Object.keys(TABLE_LANGUAGES));

/** The data formats: the ones the one read reads, and the cell-parse opt-in applies to. */
export const DATA_TABLE_FORMATS = Object.freeze(
  TABLE_FORMATS.filter((format) => TABLE_LANGUAGES[format].rows === 'data'),
);

/**
 * A table written in HTML: no format word (a data-format table is the one read's), and a body that holds rows (`<tr>`;
 * a no-format table of other raw HTML is raw passthrough).
 *
 * @param {object} node
 * @returns {boolean}
 */
export function isHtmlGridTable(node) {
  return node?.tagname === 'table' && !node.positional?.[0] && typeof node.content === 'string' && /<tr[\s/>]/i.test(node.content);
}

/** Does this format word name Markdown pipe rows? (An absent or unknown word does not.) */
export function isMarkdownTableFormat(format) {
  return TABLE_LANGUAGES[format]?.rows === 'markdown';
}

// ─── The readers of the one read (table.md, "Reading a data table") ─────────────────────────────
//
// Each data format's reader turns a table's text into `{ headers, rows, problems }`: string cells, and what the
// reader met, in the words the spec lists. The one read (plugins/table-cell-parse.js) asks `readTableText`.

const BYTE_ORDER_MARK = '\ufeff';

/**
 * Delimited text (CSV, TSV), read by csv-parse (the delegation principle, notes/specs/idioms.md; reply 7 to session
 * 41), asked so that a value reads as the author means it (table.md, "Reading a data table"):
 *   ltrim, rtrim          a quote after a space quotes (#271); the spaces around a value are not part of it, and a
 *                         quoted value keeps the spaces inside its quotes
 *   relax_quotes          a quote inside a value that does not start with one is text (`5" pipe`)
 *   skip_empty_lines      a blank line, or one of spaces, is not a row; a row of empty values (`,,`, a TSV line of
 *                         tabs, `""` in one column) is
 *   relax_column_count    a row of another length is kept as written (the row rule says it, lib/table-rows.js)
 *   record_delimiter      every line end, so that a file whose lines end in a mix of CRLF, LF and CR is read row by
 *                         row (csv-parse otherwise takes one line end from the first line)
 *   skip_records_with_error, on_skip
 *                         at a quote it cannot read (never closed, or text after a closing quote) csv-parse stops: it
 *                         tells on_skip once, with the count of records before it, and reads nothing after. So a
 *                         shown row's number is its place, and the row it stopped at is the next number.
 *
 * The words "Enscribe shows the rows before it" and the row numbers rely on csv-parse 7.0.3 stopping at that row
 * (data-table-read.test.js pins it). So packages/enscribe/package.json names 7.0.3 exactly: a newer csv-parse is a
 * decision taken with its tests, not one an install takes.
 *
 * Each record's own text (`raw`) says whether it opens with a `<caption>`: such a row is a row of data, which the
 * one read says as that (table.md, "Captions"); its place is where the `<` stands in `text`. A value in quotes does not
 * open with one. The place comes from the line csv-parse says the record ends on (`info.lines`), less the line breaks
 * inside it: `raw` keeps only the `\r` of a CRLF, so its length is not the record's length in `text`.
 *
 * @param {string} text
 * @param {string} delimiter
 * @returns {{ rows: string[][], problems: string[], captionRows: { index: number, at: number }[] }}
 */
function readDelimited(text, delimiter) {
  const problems = [];
  const records = readCsvRecords(text, {
    delimiter,
    ltrim: true,
    rtrim: true,
    relax_quotes: true,
    skip_empty_lines: true,
    relax_column_count: true,
    record_delimiter: ['\r\n', '\n', '\r'],
    skip_records_with_error: true,
    on_skip: (error) => problems.push(stopProblem(error, (error.records ?? 0) + 1)),
    raw: true,
    info: true,
  });
  const lineStarts = [0];
  for (const ending of text.matchAll(/\r\n|\r|\n/g)) lineStarts.push(ending.index + ending[0].length);
  const rows = [];
  const captionRows = [];
  records.forEach(({ record, raw, info }, index) => {
    rows.push(record);
    if (!opensWithTag(raw, 'caption')) return;
    // The record's own words (past the blank lines before it), and the line they start on.
    const own = raw.trimStart();
    const inside = (own.match(/\r\n|\r|\n/g) ?? []).length - (/(\r\n|\r|\n)$/.test(own) ? 1 : 0);
    const start = lineStarts[info.lines - 1 - inside] ?? 0;
    captionRows.push({ index, at: start + /^[ \t]*/.exec(text.slice(start, start + 256))[0].length });
  });
  return { rows, problems, captionRows };
}

/**
 * What csv-parse says at the row it stopped at, in the spec's words: the rows before it are shown, and no other.
 * With these options only its two quote errors reach on_skip; another would be said in csv-parse's own words.
 */
function stopProblem(error, number) {
  const rest = 'Enscribe shows the rows before it.';
  if (error.code === 'CSV_QUOTE_NOT_CLOSED') return `Table: a quote opened in row ${number} is never closed. ${rest}`;
  if (error.code === 'CSV_NON_TRIMABLE_CHAR_AFTER_CLOSING_QUOTE') {
    return `Table: in row ${number}, a quoted value has more text after its closing quote. ${rest}`;
  }
  return `Table: Enscribe cannot read row ${number}: ${error.message}. ${rest}`;
}

/** The header row and the body rows, as the table's `headers` boolean says. */
function headerAndRows(allRows, hasHeaders) {
  if (allRows.length === 0) return { headers: null, rows: [] };
  return hasHeaders ? { headers: allRows[0], rows: allRows.slice(1) } : { headers: null, rows: allRows };
}

function readCsvText(text, { hasHeaders }) {
  const { rows, problems, captionRows } = readDelimited(text, ',');
  return { ...headerAndRows(rows, hasHeaders), problems, captionRows };
}

function readTsvText(text, { hasHeaders }) {
  const { rows, problems, captionRows } = readDelimited(text, '\t');
  return { ...headerAndRows(rows, hasHeaders), problems, captionRows };
}

/**
 * Records read by JSON's or YAML's reader: a list with one record (its keys are the columns, in the order first
 * met) or one list for each row.
 *
 * @param {*} data   - what the reader gave
 * @param {string} what - 'JSON' or 'YAML', for the message
 */
function recordsToRows(data, what, hasHeaders) {
  const notRows = { headers: null, rows: [], problems: [`Table: the ${what} is not a list of rows.`] };
  if (!Array.isArray(data)) return notRows;
  if (data.length === 0) return { headers: null, rows: [], problems: [] };
  const cell = (value) => (value === undefined ? '' : String(value));   // as before: a missing key is empty, a null is 'null'
  if (data.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    const keys = [...new Set(data.flatMap((row) => Object.keys(row)))];
    return { headers: hasHeaders ? keys : null, rows: data.map((row) => keys.map((k) => cell(row[k]))), problems: [] };
  }
  if (data.every(Array.isArray)) return { ...headerAndRows(data.map((row) => row.map(cell)), hasHeaders), problems: [] };
  return notRows;
}

function readJsonText(text, { hasHeaders }) {
  let data;
  try {
    data = JSON.parse(text.trim());   // the text around the data, as before (a pipe form's leading space)
  } catch (err) {
    // The reader's reason on one line: it may quote the data, line breaks and all.
    return { headers: null, rows: [], problems: [`Table: Enscribe cannot read the JSON: ${err.message.replace(/\s+/g, ' ')}`] };
  }
  return recordsToRows(data, 'JSON', hasHeaders);
}

function readYamlText(text, { hasHeaders }) {
  let data;
  try {
    data = yaml.load(text.trim(), { schema: yaml.CORE_SCHEMA });   // as before: a pipe form's first line starts with a space
  } catch (err) {
    // js-yaml's message holds a picture of the lines over several lines; its reason and line are the words.
    const where = err.mark ? `, at line ${err.mark.line + 1}` : '';
    return { headers: null, rows: [], problems: [`Table: Enscribe cannot read the YAML: ${err.reason ?? err.message}${where}`] };
  }
  return recordsToRows(data, 'YAML', hasHeaders);
}

/**
 * Read a data table's text in its format: the reader the format map names. A byte-order mark at the start is
 * removed first.
 *
 * @param {string} format - a data format (DATA_TABLE_FORMATS)
 * @param {string} text
 * @param {{ hasHeaders: boolean }} opts
 * @returns {{ headers: string[]|null, rows: string[][], problems: string[], captionRows?: { index: number, at: number }[] }}
 *   `captionRows` (CSV and TSV): the rows, counted header first from 0, that open with a `<caption>`, and where the `<`
 *   stands in `text` after the byte-order mark
 */
export function readTableText(format, text, { hasHeaders }) {
  const read = TABLE_LANGUAGES[format]?.read;
  if (!read) throw new Error(`unknown format "${format}"`);
  return read(text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text, { hasHeaders });
}

/**
 * The data format a file's ending names, from the format map (format-words.md, "A file's ending names a format"):
 * read without regard to case, from the name's path (a web address's `?` and `#` parts are not the name). Null for
 * a name whose ending the map does not hold, and for a store reference (`@id`).
 *
 * @param {*} name
 * @returns {string|null}
 */
export function formatOfFile(name) {
  if (typeof name !== 'string' || name.startsWith('@')) return null;
  const path = name.replace(/[?#].*$/, '');
  const last = path.slice(path.lastIndexOf('/') + 1);
  const dot = last.lastIndexOf('.');
  if (dot < 0) return null;
  const ending = last.slice(dot).toLowerCase();
  const found = Object.entries(TABLE_LANGUAGES).find(([, language]) => (language.endings ?? []).includes(ending));
  return found ? found[0] : null;
}

// ─── Drawing the carried cells ─────────────────────────────────────────────
//
// A table that carries its cells (`node._parsedCells = { headers, rows, flags? }`): a Markdown
// table, whose rows the gate read (#478), or a data table, whose rows its one read took
// (table-cell-parse.js). Every cell, in the header row as in a body row, is either a literal
// `{ text }` or a parsed `{ inline: <canonical inline mdast> }` (an opted-in cell, #21; already
// resolved — cross-references/cites resolved by the resolution plugins, which the shared walkers route through
// the carried cell arrays). This builder renders that structure, a `<th>` the way a `<td>`, then
// one flag row for each flag. A literal cell renders as the text node it always did. A cell's
// alignment (`align`, a Markdown table's column's, #514) is its `align` attribute, as a cell of the
// grid below writes it.

function makeParsedCell(state, node, cell, tagName) {
  const children = Array.isArray(cell?.inline)
    ? convertChildren(state, node, cell.inline)
    : [makeTextNode(cell?.text ?? '')];
  return { type: 'element', tagName, properties: cell?.align ? { align: cell.align } : {}, children };
}

function makeParsedRow(state, node, cells, tagName) {
  return {
    type: 'element',
    tagName: 'tr',
    properties: {},
    children: cells.map((cell) => makeParsedCell(state, node, cell, tagName)),
  };
}

function buildTableBodyFromParsedCells(state, node, parsedCells) {
  const children = [];
  if (parsedCells.headers) {
    children.push({
      type: 'element',
      tagName: 'thead',
      properties: {},
      children: [makeParsedRow(state, node, parsedCells.headers, 'th')],
    });
  }
  const flags = parsedCells.flags ?? [];
  if (parsedCells.rows.length > 0 || flags.length > 0) {
    const columns = Math.max(parsedCells.headers?.length ?? 0, ...parsedCells.rows.map((row) => row.length), 1);
    children.push({
      type: 'element',
      tagName: 'tbody',
      properties: {},
      children: [
        ...parsedCells.rows.map((row) => makeParsedRow(state, node, row, 'td')),
        ...flags.map((message) => makeFlagRow(message, columns)),
      ],
    });
  }
  return children;
}

// A flag row: the in-document half of a diagnostic on a table that still renders (the other
// half is the warning on the message stream, raised where the cells were read). The table's
// own rows are untouched; the flag is one more row, across the table, at its end. It wears
// the shared error-marker look (default.css: `[role="alert"][class*="enscribe-"][class*="-error"]`),
// so it adds no CSS rule.
function makeFlagRow(message, columns) {
  return {
    type: 'element',
    tagName: 'tr',
    properties: {},
    children: [{
      type: 'element',
      tagName: 'td',
      properties: { className: ['enscribe-table-error'], role: 'alert', ...(columns > 1 ? { colSpan: columns } : {}) },
      // Verbatim: the page shows the run's words (a file name, a reader's reason), which smart typography would change.
      children: [{ ...makeTextNode(`⚠ ${message}`), data: { verbatim: true } }],
    }],
  };
}

// ─── #106: complex (HTML-layout) table rendering ────────────────────────────
//
// The JATS importer can't express a colspan/rowspan/multi-row-header table in
// enscribe's flat table formats, so it preserves the grid LAYOUT but still runs
// each cell through the same inline conversion as body content, stamping
// `node._htmlTable = { rows: [{ section: 'head'|'body', cells: [{ header,
// colspan, rowspan, align, inline }] }] }` with already-resolved inline mdast
// (the shared walkers descended the stamp so cross-references/cites/notes resolved in the
// mdast phase). This builder renders that grid — spans and multi-row headers
// preserved — with each cell's inline converted via the normal child pipeline.

function makeGridCell(state, node, cell) {
  const props = {};
  if (cell.colspan) props.colSpan = cell.colspan;
  if (cell.rowspan) props.rowSpan = cell.rowspan;
  if (cell.align) props.align = cell.align;
  return {
    type: 'element',
    tagName: cell.header ? 'th' : 'td',
    properties: props,
    children: Array.isArray(cell.inline)
      ? convertChildren(state, node, cell.inline)
      : [makeTextNode(cell?.text ?? '')],
  };
}

function buildHtmlTableBodyHast(state, node, grid) {
  const children = [];
  let section = null;
  let rows = [];
  const flush = () => {
    if (!rows.length) return;
    children.push({
      type: 'element',
      tagName: section === 'head' ? 'thead' : 'tbody',
      properties: {},
      children: rows,
    });
    rows = [];
  };
  for (const row of grid.rows ?? []) {
    if (row.section !== section) { flush(); section = row.section; }
    rows.push({
      type: 'element',
      tagName: 'tr',
      properties: {},
      children: (row.cells ?? []).map((c) => makeGridCell(state, node, c)),
    });
  }
  // What the grid reader skipped that holds words (html-table-cells.js, (B); LIFESPAN: until #865's design): one
  // flag row each, across the widest row, at the end.
  const flags = grid.flags ?? [];
  if (flags.length) {
    if (section !== 'body') { flush(); section = 'body'; }
    const columns = Math.max(1, ...(grid.rows ?? []).map((r) => (r.cells ?? []).reduce((n, c) => n + (c.colspan ?? 1), 0)));
    rows.push(...flags.map((message) => makeFlagRow(message, columns)));
  }
  flush();
  return children;
}

// A Markdown table's rows are written in the document. They are document content, not data,
// so they are not loaded: `src=` (a file, or a stored <dataset>) takes a data format (#478).
// This is what the document and the message stream say when one names a `src=` anyway (the
// gate says it for `<table md src=…>`; asset resolution says it for a dataset of Markdown rows).
export const MARKDOWN_TABLE_SRC =
  `a Markdown table's rows are written in the document — src= takes a data format (${DATA_TABLE_FORMATS.join(', ')}); ` +
  'to keep Markdown rows in a file, use <include src=…>';

// ─── Main handler ─────────────────────────────────────────────────────────────

/**
 * Table handler. Called by the interpret-plugin dispatcher when
 * interpreter_strategy === 'handler' and handler_module === './handlers/table.js'.
 *
 * @param {object} state     - mdast-util-to-hast state. Used to convert the inline
 *                             nodes of a carried cell (`_parsedCells`, `_htmlTable`);
 *                             a literal data table builds its output without it
 * @param {object} node      - enscribeTag with tagname 'table'
 * @param {object} _vocab    - vocabulary entry (unused — handler builds the
 *                             full element directly)
 * @returns {import('hast').Element} hast element
 */
export function tableHandler(state, node, _vocab) {
  const format = node.positional?.[0] ?? null;
  const id = node.id ?? null;

  // Properties for the outer <table> element.
  const tableProps = {};
  if (id) tableProps.id = id;
  if (node.classes?.length) tableProps.className = node.classes;

  // Extract caption / title child tags. The gate lifts `caption=` /
  // `title=` kwargs to <caption> / <title> children before this handler
  // runs (Phase 3 slice 3c). For the `<table format | data>` shape the
  // content is the OPAQUE data string, so the caption / title can only
  // arrive via lifted kwargs (the data-string content has no children
  // to extract). For the no-format raw-HTML escape-hatch path the same
  // applies — the body is raw HTML.
  const { captionHast, titleHast } = extractFrameableChildren(state, node);

  // #106: complex (HTML-layout) imported table — render the stamped grid
  // (spans / multi-row headers preserved), each cell's resolved inline converted
  // via the normal child pipeline. Checked before the no-format raw branch below:
  // an imported complex table is also format-less, but it carries `_htmlTable`.
  if (node._htmlTable) {
    // Rows an author wrote in HTML: the table element is the author's own <table>, and carries its link
    // (data.emdBodyFrom; ehtml-spelling.md, "The link"). The tag adds no element of its own around it.
    return markWithLink(renderFrameable({
      node,
      kind: 'table',
      bodyHast: buildHtmlTableBodyHast(state, node, node._htmlTable),
      wrapperEl: 'table',
      wrapperProps: tableProps,
      captionHast,
      titleHast,
      computedNumber: node.computedNumber ?? null,
      scope: node._scope ?? null,
    }), node.data?.emdBodyFrom);
  }

  // Carried cells. Either the gate read a Markdown table's rows (#280, #478), or the
  // one read of a data table (table-cell-parse.js) read its rows (#860, #861), with any
  // cells opted into markup (#21) — in both cases before the resolution passes, so
  // cross-references/cites in cells could resolve in the mdast phase. Render straight from the
  // carried structure, with a flag row for each flag. A Markdown table ALWAYS arrives
  // this way (one the gate could not read carries no rows and a flag that says why),
  // and so does every data table the one read took.
  if (node._parsedCells) {
    return renderFrameable({
      node,
      kind: 'table',
      bodyHast: buildTableBodyFromParsedCells(state, node, node._parsedCells),
      wrapperEl: 'table',
      wrapperProps: tableProps,
      captionHast,
      titleHast,
      computedNumber: node.computedNumber ?? null,
      scope: node._scope ?? null,
    });
  }

  // No format word and no cells → raw HTML pass-through (escape-hatch form). Caption/title not rendered in this
  // escape-hatch path (author wrote raw HTML and controls the entire output). Asked after the carried cells: a table
  // that loads a file and names no format carries the cells its one read took, by the file's ending (#860).
  if (!format) {
    return { type: 'raw', value: rawTableHtml(node) };
  }

  // A data table always arrives carrying its cells, even one whose data could not be had (no rows, and its
  // flags). One that does not was never read (the table step did not run): said, not drawn empty.
  if (DATA_TABLE_FORMATS.includes(format)) return makeErrorTable('its rows were not read', id);
  return makeErrorTable(`unknown format "${format}"`, id);
}

/**
 * A table written in HTML (no format word): the escape-hatch form, as the page holds it. Shared with
 * the Pandoc export (#536), which writes it as raw HTML.
 *
 * @param {object} node - enscribeTag with tagname 'table' and no format word
 * @returns {string}
 */
export function rawTableHtml(node) {
  const id = node.id ?? null;
  const rawContent = typeof node.content === 'string' ? node.content.trim() : '';
  return `<table${id ? ` id="${id}"` : ''}>\n${rawContent}\n</table>`;
}
