// Table handler — renders <table format | data> tags.
//
// Dispatch order:
//   1. node.positional[0] is the format word: a data format (csv, tsv, json, yaml),
//      which this handler parses, or `md`, Markdown pipe rows, which the gate has
//      already read (the handler renders the `_parsedCells` it finds on the node).
//   2. For a data format, node.content is the raw data string (the parser leaves a
//      table's content opaque: `LANGUAGES` maps 'table' to 'table', not 'default').
//   3. For a data format, node.kwargs.src is an optional path to an external file;
//      when present, the file is read and its text used instead of content. (A
//      Markdown table takes no src=: the gate flags one that names it.)
//   4. Parsed data — or the cells a table carries — is rendered to a hast <table>.
//
// Numbering: node.computedNumber and node.registryType are set by the
// numbering plugin (runs before this handler). When computedNumber is not null,
// the caption receives a "Table N." label span.
//
// When no format word is given, content is treated as raw HTML (escape-hatch).
//
// See notes/tables-investigation.md for Phase 0 findings.
//
// This module also exports `parseCsv` / `parseTsv` (the format parsers) and
// `buildTableBodyHast`. The standalone `<csv>` / `<tsv>` handlers were retired in
// #22 slice 3 (`<csv>` → `<table csv>` gate shorthands), and the dead helpers
// they left behind (`renderParsedTable` / `renderDelimitedTable`) were removed in
// the #82 dead-code sweep.

// Node built-ins for the server/build path. In the browser bundle these are dead
// code (browser defaults never call them); tsup aliases both the node: and bare
// forms to a throwing stub. See packages/enscribe/src/interpreter/tsup.config.js.
import yaml from 'js-yaml';
import { readNamedFile } from '../lib/named-files.js';
import { readBoolKwarg } from '../lib/bool-kwarg.js';
import { extractFrameableChildren, renderFrameable } from '../lib/frameable.js';
import { convertChildren } from '../lib/ast-helpers.js';

// ─── Format parsers ───────────────────────────────────────────────────────────

/**
 * Parse CSV text into {headers, rows}.
 * Handles quoted fields per RFC 4180. Strips leading/trailing whitespace from
 * unquoted fields. Leading blank lines (from pipe-content formatting) are
 * skipped.
 *
 * @param {string} text
 * @param {object} opts
 * @param {boolean} opts.hasHeaders - whether the first row is the header
 * @returns {{ headers: string[]|null, rows: string[][] }}
 */
export function parseCsv(text, { hasHeaders }) {
  const allRows = parseDelimited(text, ',');
  return splitHeadersRows(allRows, hasHeaders);
}

/**
 * Parse TSV text into {headers, rows}.
 * RFC-4180-aware, sharing the same parser as CSV with the delimiter set to a
 * tab: a quoted field may contain tabs and doubled-up quotes (""). Unquoted
 * cells are trimmed (matching CSV).
 *
 * @param {string} text
 * @param {object} opts
 * @returns {{ headers: string[]|null, rows: string[][] }}
 */
export function parseTsv(text, { hasHeaders }) {
  const allRows = parseDelimited(text, '\t');
  return splitHeadersRows(allRows, hasHeaders);
}

/**
 * Parse JSON into {headers, rows}.
 * Supports:
 *   (a) Array of objects — headers from object keys (union, insertion order)
 *   (b) Array of arrays — first array is headers (unless -headers)
 *
 * @param {string} text
 * @param {object} opts
 * @returns {{ headers: string[]|null, rows: any[][] }}
 * @throws {Error} if JSON is invalid or doesn't match the expected shapes
 */
function parseJson(text, { hasHeaders }) {
  let data;
  try {
    data = JSON.parse(text.trim());
  } catch (err) {
    throw new Error(`JSON parse error: ${err.message}`);
  }
  if (!Array.isArray(data)) {
    throw new Error('JSON table data must be an array');
  }
  if (data.length === 0) {
    return { headers: null, rows: [] };
  }
  if (typeof data[0] === 'object' && !Array.isArray(data[0])) {
    // Array of objects
    const keySet = new Set();
    for (const row of data) {
      for (const key of Object.keys(row)) keySet.add(key);
    }
    const headers = hasHeaders ? [...keySet] : null;
    const keys = [...keySet];
    const rows = data.map(obj =>
      keys.map(k => (obj[k] !== undefined ? String(obj[k]) : '')),
    );
    return { headers: headers ? headers.map(String) : null, rows };
  }
  if (Array.isArray(data[0])) {
    // Array of arrays
    const allRows = data.map(row => row.map(cell => String(cell)));
    return splitHeadersRows(allRows, hasHeaders);
  }
  throw new Error('JSON table data must be an array of objects or array of arrays');
}

/**
 * Parse YAML into {headers, rows}.
 * Supports:
 *   (a) Sequence of mappings — headers from keys
 *   (b) Sequence of sequences — first sequence is headers (unless -headers)
 *
 * @param {string} text
 * @param {object} opts
 * @returns {{ headers: string[]|null, rows: any[][] }}
 * @throws {Error} if YAML is invalid or doesn't match expected shapes
 */
function parseYaml(text, { hasHeaders }) {
  let data;
  try {
    data = yaml.load(text.trim());
  } catch (err) {
    throw new Error(`YAML parse error: ${err.message}`);
  }
  if (!Array.isArray(data)) {
    throw new Error('YAML table data must be a sequence');
  }
  if (data.length === 0) {
    return { headers: null, rows: [] };
  }
  if (typeof data[0] === 'object' && !Array.isArray(data[0]) && data[0] !== null) {
    // Sequence of mappings
    const keySet = new Set();
    for (const row of data) {
      for (const key of Object.keys(row)) keySet.add(key);
    }
    const keys = [...keySet];
    const headers = hasHeaders ? keys.map(String) : null;
    const rows = data.map(obj =>
      keys.map(k => (obj[k] !== undefined ? String(obj[k]) : '')),
    );
    return { headers, rows };
  }
  if (Array.isArray(data[0])) {
    // Sequence of sequences
    const allRows = data.map(row => row.map(cell => String(cell)));
    return splitHeadersRows(allRows, hasHeaders);
  }
  throw new Error('YAML table data must be a sequence of mappings or sequence of sequences');
}

// ─── CSV helpers ─────────────────────────────────────────────────────────────

/**
 * Parse a delimiter-separated text into rows of cells.
 * Handles RFC 4180 quoting, parameterized by delimiter — `,` for CSV and a tab
 * for TSV both route through here.
 *
 * @param {string} text
 * @param {string} delimiter
 * @returns {string[][]}
 */
function parseDelimited(text, delimiter) {
  const rows = [];
  const lines = text.split('\n');
  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    if (line.trim() === '') continue;
    rows.push(parseCsvLine(line, delimiter));
  }
  return rows;
}

/**
 * Parse a single CSV line into an array of cell values.
 * Handles double-quote escaping (RFC 4180): quoted fields may contain
 * the delimiter, newlines, and doubled-up quotes ("").
 *
 * One field is read per iteration. A trailing empty field is produced ONLY when
 * the line ends on an unconsumed delimiter (`a,b,` → `['a','b','']`); a line that
 * ends on a closed quoted field gets NO trailing empty (`a,"b,c"` → `['a','b,c']`,
 * not `['a','b,c','']`). The earlier loop emitted a phantom trailing empty after
 * any field that reached end-of-line, which mis-split rows whose last column was a
 * quoted (e.g. comma-bearing) value into one extra empty column.
 *
 * @param {string} line
 * @param {string} delimiter
 * @returns {string[]}
 */
function parseCsvLine(line, delimiter) {
  const cells = [];
  let pos = 0;
  for (;;) {
    // #271: a space after the comma delimiter must not defeat a quoted field —
    // `, "x, y"` should parse the quote the same as `,"x, y"`. Skip optional
    // leading whitespace before the opening-quote test. CSV (`,`) ONLY: a TSV
    // cell may legitimately begin with spaces (the tab is the delimiter), so
    // TSV behavior is left intact. For unquoted CSV cells this is a no-op —
    // they are trimmed below anyway — so only the quoted case changes.
    if (delimiter === ',') {
      while (line[pos] === ' ' || line[pos] === '\t') pos++;
    }
    if (line[pos] === '"') {
      // Quoted field: may contain the delimiter, newlines, and doubled quotes.
      pos++; // skip opening quote
      let cell = '';
      while (pos < line.length) {
        if (line[pos] === '"') {
          if (line[pos + 1] === '"') {
            cell += '"'; // escaped quote
            pos += 2;
          } else {
            pos++; // closing quote
            break;
          }
        } else {
          cell += line[pos++];
        }
      }
      cells.push(cell);
      // A delimiter continues to the next field; end-of-line ends the row here —
      // no phantom trailing empty.
      if (line[pos] === delimiter) { pos++; continue; }
      break;
    }
    // Unquoted field: read until the next delimiter. A trailing delimiter leaves
    // pos at end-of-line, so this branch reads an empty final field (the real
    // trailing empty); end-of-input with no delimiter ends the row.
    const end = line.indexOf(delimiter, pos);
    if (end === -1) {
      cells.push(line.slice(pos).trim());
      break;
    }
    cells.push(line.slice(pos, end).trim());
    pos = end + 1;
  }
  return cells;
}

/**
 * Split row array into headers + body rows based on the hasHeaders flag.
 *
 * @param {string[][]} allRows
 * @param {boolean} hasHeaders
 * @returns {{ headers: string[]|null, rows: string[][] }}
 */
function splitHeadersRows(allRows, hasHeaders) {
  if (allRows.length === 0) return { headers: null, rows: [] };
  if (hasHeaders) {
    const [first, ...rest] = allRows;
    return { headers: first, rows: rest };
  }
  return { headers: null, rows: allRows };
}

// ─── hast builders ────────────────────────────────────────────────────────────

function makeTextNode(value) {
  return { type: 'text', value: String(value) };
}

function makeTd(cell, isHeader) {
  return {
    type: 'element',
    tagName: isHeader ? 'th' : 'td',
    properties: {},
    children: [makeTextNode(cell)],
  };
}

function makeTr(cells, isHeader) {
  return {
    type: 'element',
    tagName: 'tr',
    properties: {},
    children: cells.map(c => makeTd(c, isHeader)),
  };
}

function makeThead(headers) {
  return {
    type: 'element',
    tagName: 'thead',
    properties: {},
    children: [makeTr(headers, true)],
  };
}

function makeTbody(rows) {
  return {
    type: 'element',
    tagName: 'tbody',
    properties: {},
    children: rows.map(row => makeTr(row, false)),
  };
}

// Phase 3 slice 3c: caption construction moved into renderFrameable
// (lib/frameable.js). tableHandler builds the table BODY (thead + tbody)
// via buildTableBodyHast and lets renderFrameable produce the wrapped
// <table> with title/caption placement.

/**
 * Build an error placeholder table when parsing fails.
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
//   data      The content is data. `parse` turns it into string cells, which are
//             literal unless the author opts in (plugins/table-cell-parse.js).
//   markdown  The content is Markdown pipe rows. They have one reader, the
//             Markdown library: the gate hands them to it and carries the cells
//             on the node (plugins/normalize-to-canonical.js). So this handler
//             has no parser for them; it renders the cells it is handed.

/** The format word of Markdown pipe rows: what a bare pipe table is, and what `<table md>` names. */
export const MARKDOWN_TABLE_FORMAT = 'md';

const TABLE_LANGUAGES = {
  csv: { rows: 'data', parse: parseCsv },
  tsv: { rows: 'data', parse: parseTsv },
  json: { rows: 'data', parse: parseJson },
  yaml: { rows: 'data', parse: parseYaml },
  [MARKDOWN_TABLE_FORMAT]: { rows: 'markdown' },
};

/** The `table` host's accept-set: the format words its content may declare. */
export const TABLE_FORMATS = Object.freeze(Object.keys(TABLE_LANGUAGES));

/** The data formats: the ones this handler parses, and the cell-parse opt-in applies to. */
export const DATA_TABLE_FORMATS = Object.freeze(
  TABLE_FORMATS.filter((format) => TABLE_LANGUAGES[format].rows === 'data'),
);

/** Does this format word name Markdown pipe rows? (An absent or unknown word does not.) */
export function isMarkdownTableFormat(format) {
  return TABLE_LANGUAGES[format]?.rows === 'markdown';
}

/**
 * Parse data-table text in a given format into {headers, rows} of string cells.
 * The single dispatch over the format → parser map, shared so the table-cell-parse
 * plugin (#21) parses identically to this handler. Throws on an unknown format.
 *
 * @param {string} format - a DATA_TABLE_FORMATS member
 * @param {string} rawData
 * @param {{hasHeaders: boolean}} opts
 * @returns {{ headers: string[]|null, rows: any[][] }}
 */
export function parseTableData(format, rawData, { hasHeaders }) {
  const parserFn = TABLE_LANGUAGES[format]?.parse;
  if (!parserFn) throw new Error(`unknown format "${format}"`);
  return parserFn(rawData, { hasHeaders });
}

// ─── #21: parsed-cell rendering ────────────────────────────────────────────
//
// A table that carries its cells (`node._parsedCells = { headers, rows }`): a Markdown
// table, whose rows the gate read (#478), or a data table whose cells the
// table-cell-parse plugin opted into Enscribe inline markup (#21). Every cell, in the
// header row as in a body row, is either a literal `{ text }` or a parsed
// `{ inline: <canonical inline mdast> }` (already resolved — refs/cites resolved by the
// resolution plugins, which the shared walkers route through the carried cell arrays).
// This builder renders that structure, a `<th>` the way a `<td>`; the literal path
// (buildTableBodyHast) is untouched, so non-opted tables are byte-identical.

function makeParsedCell(state, node, cell, tagName) {
  const children = Array.isArray(cell?.inline)
    ? convertChildren(state, node, cell.inline)
    : [makeTextNode(cell?.text ?? '')];
  return { type: 'element', tagName, properties: {}, children };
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
      children: [makeTextNode(`⚠ ${message}`)],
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
// (the shared walkers descended the stamp so refs/cites/notes resolved in the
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
 * @param {object} [options] - interpreter options; options.assetsDir is the
 *                             base directory for resolving src= paths
 * @returns {import('hast').Element} hast element
 */
export function tableHandler(state, node, _vocab, options) {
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
    return renderFrameable({
      kind: 'table',
      bodyHast: buildHtmlTableBodyHast(state, node, node._htmlTable),
      wrapperEl: 'table',
      wrapperProps: tableProps,
      captionHast,
      titleHast,
      computedNumber: node.computedNumber ?? null,
      scope: node._scope ?? null,
    });
  }

  // No format word → raw HTML pass-through (escape-hatch form).
  // Caption/title not rendered in this escape-hatch path (author wrote
  // raw HTML and controls the entire output). Preserves slice 2a's
  // behavior.
  if (!format) {
    return { type: 'raw', value: rawTableHtml(node) };
  }

  // Carried cells. Either the gate read a Markdown table's rows (#280, #478), or the
  // table-cell-parse plugin parsed a data table's opted-in cells (#21) — in both
  // cases before the resolution passes, so refs/cites in cells could resolve in the
  // mdast phase. Render straight from the carried structure. A Markdown table ALWAYS
  // arrives this way (one the gate could not read carries no rows and a flag that says
  // why), so nothing below this branch concerns Markdown rows. Literal-cell data tables
  // are never stamped, so they fall through to the parse path below unchanged.
  if (node._parsedCells) {
    return renderFrameable({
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

  const parsed = readTableData(node, options);
  if (parsed.error !== undefined) return makeErrorTable(parsed.error, id);

  const bodyHast = buildTableBodyHast(parsed);

  return renderFrameable({
    kind: 'table',
    bodyHast,
    wrapperEl: 'table',
    wrapperProps: tableProps,
    captionHast,
    titleHast,
    computedNumber: node.computedNumber ?? null,
    scope: node._scope ?? null,
  });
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

/**
 * The rows of a data table, as this handler reads them: its content, or the file its `src=` names,
 * parsed by its format word. Shared with the Pandoc export (#536), so that a table is read in one
 * place. A table that cannot be read gives the reason the page shows, as `{ error }`.
 *
 * @param {object} node      - enscribeTag with tagname 'table' and a data format word
 * @param {object} [options] - options.assetsDir / options.loadedSources, as for the handler
 * @returns {{ headers: string[]|null, rows: any[][] } | { error: string }}
 */
export function readTableData(node, options) {
  const format = node.positional?.[0] ?? null;
  const hasHeaders = readBoolKwarg(node, 'headers', null, null, true);
  // Load content: src= takes precedence over inline pipe content.
  let rawData;
  const srcPath = node.kwargs?.src ?? null;
  if (srcPath) {
    // #195/#626: the one reader (lib/named-files.js): the run's given files, else the disk under Node.
    // The global pass has usually read it already (table-cell-parse), so this is answered from the
    // run's record.
    const got = readNamedFile(srcPath, { file: options?.file ?? null, loaded: options?.loadedSources ?? null, assetsDir: options?.assetsDir ?? null });
    if (got.missing) {
      return {
        error: `src="${srcPath}" was not pre-loaded and no assetsDir is set — a path-style src needs an async render (renderAsync / the CLI render command)`,
      };
    }
    if (got.error != null) {
      return { error: got.from === 'disk' ? `cannot read file "${srcPath}": ${got.error}` : `cannot load "${srcPath}": ${got.error}` };
    }
    rawData = got.content;
  } else {
    rawData = typeof node.content === 'string' ? node.content : '';
  }

  // Parse data according to format (TABLE_LANGUAGES is the module-scope format
  // map; its keys are the host's accept-set, exported as TABLE_FORMATS).
  const parserFn = TABLE_LANGUAGES[format]?.parse;
  if (!parserFn) {
    return { error: `unknown format "${format}"` };
  }

  try {
    return parserFn(rawData, { hasHeaders });
  } catch (err) {
    return { error: err.message };
  }
}

/**
 * Build the body hast children for a table from parsed {headers, rows}
 * data — the [thead?, tbody?] sequence that goes inside <table>
 * alongside <caption>.
 *
 * Used by `tableHandler` to build the table body inside the `<table>` wrapper.
 *
 * @param {{ headers: string[]|null, rows: any[][] }} parsed
 * @returns {import('hast').Element[]}
 */
export function buildTableBodyHast(parsed) {
  const children = [];
  if (parsed.headers) children.push(makeThead(parsed.headers));
  if (parsed.rows.length > 0) children.push(makeTbody(parsed.rows));
  return children;
}
