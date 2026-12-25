// The one read of a data table (#860, #861, #862, #517, #871; table.md, "Reading a data table";
// interpreter.md §3.5.5).
//
// Every data table's rows are read here, once, before anything is built, and carried on the table as its cells
// (`node._parsedCells = { headers, rows, flags?, unread? }`), the shape a Markdown table carries from the gate. The
// page (handlers/table.js), the JATS export and the Pandoc export draw from those cells; nothing else reads a
// table's data.
//
// A data table is one whose format is a data format (csv, tsv, json, yaml): its own word, else the word of the
// dataset it uses, else the ending of the file it loads (`formatOfFile`, from the table host's format map). The data
// is the table's own words; or the file its `src=` names, read through the engine's one reader of named files
// (`readNamedFile`: the run's given files, else the disk), which also records it for a live page (#626); or the
// dataset its `src="@id"` names, from the store, with the dataset's words or the file it is kept in. A use of the
// store that is not a dataset (no such name, a picture, Markdown rows) becomes the store's asset warning
// (data-store.md, Piece 2) and is not read.
//
// Every problem the read meets is said twice, in the same words, by `reportTableProblem`: a flag the page draws as
// a row across the table, and a message in the run at the table's tag. The table keeps its caption, its label and
// its number. A row whose length differs from the first row's is the rule a Markdown table has (`rowLengthFlags`,
// lib/table-rows.js).
//
// Cells are literal (`{ text }`) unless the author opts in (`{ inline }`, parsed as Enscribe inline markup):
//   +parse-text                 parse all cells
//   -parse-text                 force all literal (overrides a global default)
//   parse-columns="a, b"        parse only the named columns
// or a doc-wide <config parse-data-tables=true /> default (per-table wins); the precedence falls out of
// readBoolKwarg's (booleans > kwargs > config > default). A header cell is parsed as markup when every cell is
// (parse-text or the config default): it is a cell, as in a Markdown table (#516). Under parse-columns alone it stays
// literal: the author names each column there by the words of its heading.
//
// WHY here, at step 5.5 (not in the render handler): an opted-in cell may contain a <note>, <xref>, or <cite>, which
// only resolve if they are tree-resident when the resolution passes (notes / numbering / xref-resolution /
// cite-resolution) run; the shared walkers (discover / walkReplace) descend the carried cells. And the exports need
// the rows the page has, so the read is done once, before any of them.
//
// The data stays literal: the read is a READ of the table's words, its file or its dataset; nothing is written back.

import { discover } from '../../core/walkers/discover.js';
import { readBoolKwarg } from '../lib/bool-kwarg.js';
import { readTableText, formatOfFile, DATA_TABLE_FORMATS, isMarkdownTableFormat, MARKDOWN_TABLE_SRC } from '../handlers/table.js';
import { parseInlineCellToMdast } from '../lib/parse-inline.js';
import { rowLengthFlags } from '../lib/table-rows.js';
import { stampHtmlTable } from './html-table-cells.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_ASSETS } from '../../core/file-data-keys.js';
import { resolveAssetReference, assetError } from './asset-load.js';
import { readNamedFile } from '../lib/named-files.js';
import { placeAt } from '../../core/content-places.js';

const DATA_FORMAT_SET = new Set(DATA_TABLE_FORMATS);

/** Doc-wide default for whether data-format tables parse their cells. */
const GLOBAL_CONFIG_KEY = 'parse-data-tables';

/**
 * Unified mdast-transform plugin: the one read of every data table, and the grid of every table written in HTML
 * (html-table-cells.js), in one walk.
 *
 * @param {object} [options]
 * @param {string|null} [options.assetsDir] the folder a `src=` path is read from (Node only)
 * @returns {(tree: object, file: object) => void}
 */
export function enscribeTableCellParse(options = {}) {
  const { assetsDir = null } = options;
  return function tableCellParse(tree, file) {
    const run = {
      config: file?.data?.[ENSCRIBE_CONFIG] ?? null,
      assets: file?.data?.[ENSCRIBE_ASSETS] ?? null,
      assetsDir,
      file,
    };
    // Wave-1 walk merge: the #108 raw-HTML-grid stamp (stampHtmlTable) rides this same `table` walk as a second
    // branch. The two are mutually exclusive: a data table carries `_parsedCells` once read, and the grid reader
    // takes only a table with no format word and no `src=`. discover descends a just-written stamp, so a data table
    // nested inside a grid cell is read too.
    discover(tree, new Map([['table', (node) => {
      readDataTable(node, run);
      stampHtmlTable(node, file);
    }]]));
  };
}

/**
 * Say a problem of a table's read twice, in the same words (table.md, "Reading a data table"): a flag, which the page
 * draws as a row across the table, and a message in the run at the table's tag. Each different problem once.
 *
 * @param {object} node   - the table
 * @param {object} file   - the run's file
 * @param {string[]} flags - the table's flags so far
 * @param {string} words  - what is said
 * @param {string} kind   - the message's kind, `table:<rule>`
 * @param {object} [place] - where in the document the message stands, when not at the table's tag (a line in its words)
 */
function reportTableProblem(node, file, flags, words, kind, place = null) {
  if (flags.includes(words)) return;
  flags.push(words);
  file?.message?.(words, place ?? node, kind);
}

/** Read one data table and carry its cells; anything else is left as it is. */
function readDataTable(node, { config, assets, assetsDir, file }) {
  if (node._parsedCells || node._htmlTable) return;   // a Markdown table's cells (the gate's); an importer's grid
  const word = node.positional?.[0] ?? null;
  // Markdown rows are read at the gate; a word the host does not take is its own warning (host-accept-sets).
  if (word && !DATA_FORMAT_SET.has(word)) return;
  const src = typeof node.kwargs?.src === 'string' && node.kwargs.src !== '' ? node.kwargs.src : null;
  if (!word && !src) return;                           // a table written in HTML: its grid reader's

  const flags = [];
  const say = (words, kind, place) => reportTableProblem(node, file, flags, words, kind, place);
  const unread = () => { node._parsedCells = { headers: null, rows: [], flags, unread: true }; };

  const data = dataOf(node, word, src, { assets, assetsDir, file });
  if (data === null) return;                           // the store's asset warning took the table's place
  // Words of its own beside a src= (rows written in HTML, or data): src= gives the rows, and the read says the
  // words are not shown. A <caption> that opened them was taken out by the reading (its caption, or set aside).
  if (src && typeof node.content === 'string' && node.content.trim() !== '') {
    say('Table: the table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give the table a caption, write `<caption | …>` first in its words, or `caption="…"`.', 'table:src-and-words');
  }
  if (data.problem) { say(data.problem, data.kind); unread(); return; }

  const text = data.text.startsWith('\ufeff') ? data.text.slice(1) : data.text;
  if (text.trim() === '') { say(`Table: ${data.from} holds no rows.`, 'table:empty'); unread(); return; }

  const hasHeaders = readBoolKwarg(node, 'headers', null, null, true);
  const read = readTableText(data.format, text, { hasHeaders });
  for (const words of read.problems) say(words, 'table:read');
  // Nothing at all: no header and no rows, or only empty ones (JSON's `[[]]` and `[{}]`).
  if ((read.headers?.length ?? 0) === 0 && read.rows.every((row) => row.length === 0)) {
    if (flags.length === 0) say(`Table: ${data.from} holds no rows.`, 'table:empty');
    unread();
    return;
  }

  // A row that opens with a <caption> is a row of data, said as that, and not counted for its length (table.md,
  // "Captions"; dataset.md, "A dataset holds no caption"). A file holds data only: no tag is read in it.
  const captionRows = data.whose === 'file' ? [] : (read.captionRows ?? []);
  for (const { index, at } of captionRows) {
    if (data.whose === 'dataset') {
      say(`Table: ${data.from} holds a \`<caption>\` in row ${index + 1}, which is a row of data. Write the caption on the table.`, 'table:caption-row');
      continue;
    }
    // The words name its row, as the read's other words do, so the page does not change with the source's layout; the
    // message in the run stands at its line, from where the table's words stand (`at` is after a byte-order mark).
    const place = node.contentPlaces?.length ? placeAt(node.contentPlaces, at + (data.text.startsWith('\ufeff') ? 1 : 0)) : null;
    say(`Table: the \`<caption>\` in row ${index + 1} is a row of data. A caption comes first.`, 'table:caption-row', place && { start: place, end: place });
  }
  const notCounted = new Set(captionRows.map(({ index }) => index));
  const lengths = [...(read.headers ? [read.headers] : []), ...read.rows].map((row, index) => (notCounted.has(index) ? null : row.length));
  for (const { words } of rowLengthFlags(lengths, { hasHeaders: Boolean(read.headers) })) say(`Table: ${words}.`, 'table:row-length');

  // The opt-in: parse-text (per-table > config > literal) and parse-columns (named columns, on top).
  const parseAll = readBoolKwarg(node, 'parse-text', config, GLOBAL_CONFIG_KEY, false);
  const parseColsRaw = node.kwargs?.['parse-columns'];
  const parseCols = typeof parseColsRaw === 'string'
    ? parseColsRaw.split(',').map((s) => s.trim()).filter(Boolean)
    : [];
  const columnParses = (c) => parseAll || (read.headers != null && parseCols.includes(read.headers[c]));
  const literal = (cell) => ({ text: String(cell) });
  const cellOf = (cell, parses) => (parses ? { inline: parseInlineCellToMdast(String(cell)) } : literal(cell));
  const headers = read.headers ? read.headers.map((cell) => cellOf(cell, parseAll)) : null;
  const rows = read.rows.map((row) =>
    row.map((cell, c) => cellOf(cell, columnParses(c))));

  node._parsedCells = flags.length > 0 ? { headers, rows, flags } : { headers, rows };
}

/**
 * Where a data table's data comes from, and its format.
 *
 * @returns {{ text: string, format: string, from: string } | { problem: string, kind: string } | null}
 *   `from` names the data in a message ("the file data/yields.csv", "the dataset harvest", "the table"); null when
 *   the table has become the store's asset warning.
 */
function dataOf(node, word, src, { assets, assetsDir, file }) {
  if (!src) return { text: typeof node.content === 'string' ? node.content : '', format: word, from: 'the table', whose: 'words' };

  // The form it suggests quotes the value, so that it works for any name (a space in it; an @id, #849).
  const noFormat = (of) => ({
    problem: `Table: Enscribe cannot tell the format of ${of}. Write it on the table: \`<table csv src="${src}" />\`.`,
    kind: 'table:format',
  });

  if (!src.startsWith('@')) {
    const format = word ?? formatOfFile(src);
    if (!format) return noFormat(src);
    return fromFile(src, format, { file, assetsDir });
  }

  // A dataset the store holds (data-store.md, Piece 2: the table is its own consumer).
  const { id, ref, found, entry } = resolveAssetReference(src, assets);
  if (!found) {
    assetError(node, ref, `no data declared with id "${id}"`, { file });
    return null;
  }
  if (entry.content == null && entry.file == null && entry.src == null) {
    assetError(node, ref, `"${id}" is an embedded image asset (not tabular data) — reference it from a <fig src="@${id}">, not a <table>`, { file });
    return null;
  }
  // An external asset (`<fig #id src=…>`) is read as the table's file when its ending names a data format (as
  // before: `<fig #rows src=rows.csv />`), or the table names one; any other is a picture.
  if (entry.src != null && !word && !formatOfFile(entry.src)) {
    assetError(node, ref, `"${id}" is an external asset (a picture, not tabular data) — keep a table's file in a <dataset #${id} src=…>, or reference "${id}" from a <fig src="@${id}">`, { file });
    return null;
  }
  if (!word && isMarkdownTableFormat(entry.format)) {
    // Markdown rows are document content, not data (#478): not loaded into a table.
    assetError(node, ref, `<dataset> "${id}" holds Markdown rows — ${MARKDOWN_TABLE_SRC}`, { file, kind: 'table:markdown-src' });
    return null;
  }
  const path = entry.file ?? entry.src ?? null;   // a dataset kept in a file; an external asset that is a data file
  const named = word ?? (DATA_FORMAT_SET.has(entry.format) ? entry.format : null) ?? formatOfFile(path);
  if (!named) return noFormat(path ?? `the dataset ${id}`);
  if (path != null) return fromFile(path, named, { file, assetsDir });
  return { text: entry.content, format: named, from: `the dataset ${id}`, whose: 'dataset' };
}

/** A data file's text, through the one reader of named files; or the problem that says why there is none. */
function fromFile(name, format, { file, assetsDir }) {
  const got = readNamedFile(name, { file, assetsDir });
  if (typeof got.content === 'string') return { text: got.content, format, from: `the file ${name}`, whose: 'file' };
  if (got.missing && got.url) {
    return { problem: `Table: Enscribe did not fetch ${name}: this run does not fetch a web address (every enscribe command but import and import-jats fetches it, and so do a live page and the engine's renderAsync).`, kind: 'table:file' };
  }
  if (got.missing) {
    return { problem: `Table: Enscribe was given no copy of the file ${name}, and has no folder to read it from.`, kind: 'table:file' };
  }
  // The library's shape, with the one reader's reason: `file not found` for a file that is not there (#919).
  return { problem: `Table: could not load ${name}: ${String(got.error).replace(/\.$/, '')}.`, kind: 'table:file' };   // one full stop
}
