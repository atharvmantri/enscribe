// The one read of a data table (table.md, "Reading a data table"; interpreter.md §3.5.5; #860, #861, #862,
// #517). A data table's rows are read once, before anything is built, from its own words, the file its
// src= names, or the dataset it uses; the page draws the rows it carries. Every problem the read meets is
// said twice, in the same words: a flag row in the table, and a message in the run at the table's tag.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import * as tableModule from '../src/interpreter/handlers/table.js';
import { ENSCRIBE_LOADED_SOURCES } from '../src/core/file-data-keys.js';

const HEAD = '<meta type=article>\n<title | Tables>\n</meta>\n\n';
const TABLE_LINE = 5;   // the first line after HEAD

const plain = (s) => s
  .replace(/&#x3C;/g, '<').replace(/&#x26;/g, '&').replace(/&quot;/g, '"')
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

/** An empty folder: a file read from it is not found. */
const EMPTY = mkdtempSync(join(tmpdir(), 'enscribe-data-table-read-'));

/** Render a body; `files` are the run's given files (name → text), read through the one reader; `assetsDir` its folder. */
function render(body, { files = null, assetsDir = null } = {}) {
  const data = files
    ? { [ENSCRIBE_LOADED_SOURCES]: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { content: v }])) }
    : {};
  const file = buildEnscribePipeline(assetsDir ? { assetsDir } : {}).processSync(new VFile({ value: HEAD + body, data }));
  const html = String(file);
  return { html, tables: tablesOf(html), messages: file.messages.map((m) => ({ reason: m.reason, line: m.line })) };
}

/** Each table in the body: its caption, header cells, body rows and flag rows; a cell's text as a reader sees it (spaces closed up). */
function tablesOf(html) {
  const body = html.slice(html.indexOf('<article-body>'));
  return [...body.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((t) => {
    const inner = t[1];
    const caption = (inner.match(/<caption>([\s\S]*?)<\/caption>/) || [null, null])[1];
    const cells = (row, tag) => [...row.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((c) => plain(c[1].replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim());
    const head = (inner.match(/<thead>([\s\S]*?)<\/thead>/) || [null, ''])[1];
    const tbody = (inner.match(/<tbody>([\s\S]*?)<\/tbody>/) || [null, ''])[1];
    const trs = [...tbody.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => r[1]);
    const flags = trs.filter((r) => /enscribe-table-error/.test(r))
      .map((r) => plain(r.replace(/^[\s\S]*?<td[^>]*>/, '').replace(/<\/td>[\s\S]*$/, '')).replace(/\s+/g, ' ').trim().replace(/^⚠ /, ''));
    const rows = trs.filter((r) => !/enscribe-table-error/.test(r)).map((r) => cells(r, 'td'));
    return { caption: caption && plain(caption.replace(/<[^>]+>/g, '')).trim(), headers: head ? cells(head, 'th') : null, rows, flags, inner };
  });
}

/** The problem is said twice: the flag row, and one message in the same words at the table's line. */
function saidTwice(result, words, { table = 0, line = TABLE_LINE } = {}) {
  assert.ok(result.tables[table].flags.includes(words), `the table is flagged: ${words}\n  flags: ${JSON.stringify(result.tables[table].flags)}`);
  const same = result.messages.filter((m) => m.reason === words);
  assert.equal(same.length, 1, `the run says it once: ${words}\n  run: ${JSON.stringify(result.messages.map((m) => m.reason))}`);
  assert.equal(same[0].line, line, `the message is at the table's line: ${words}`);
}

const noTableMessages = (result) => assert.deepEqual(result.messages.filter((m) => /^(Markdown )?[Tt]able/.test(m.reason)), [], 'the run says nothing about the table');

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

// ── #861: CSV and TSV are read by csv-parse (reply 7) ───────────────────────────────────────────────
test('#861 — a quoted CSV value keeps its line break, and the row stays one row', () => {
  const r = render('<table csv>\ncrop,note\nWheat,"first line\nsecond line"\nRice,plain\n</table>\n');
  assert.deepEqual(r.tables[0].headers, ['crop', 'note']);
  assert.deepEqual(r.tables[0].rows, [['Wheat', 'first line second line'], ['Rice', 'plain']]);
  assert.deepEqual(r.tables[0].flags, []);
  noTableMessages(r);
});
test('#861 — a quoted TSV value keeps its line break', () => {
  const r = render('<table tsv>\na\tb\n"x\ny"\tz\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['x y', 'z']]);
});
test('#861 — a short row and a long row keep their values and are said twice', () => {
  const r = render('<table csv>\na,b,c\n1,2\n3,4,5,6\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['1', '2'], ['3', '4', '5', '6']], 'each row keeps its values: none added, none cut');
  saidTwice(r, 'Table: row 2 has 2 cells; the header (row 1) has 3.');
  saidTwice(r, 'Table: row 3 has 4 cells; the header (row 1) has 3.');
});
test('#861 — under -headers the first row is row 1', () => {
  const r = render('<table csv -headers>\n1,2,3\n4,5\n</table>\n');
  assert.equal(r.tables[0].headers, null);
  saidTwice(r, 'Table: row 2 has 2 cells; row 1 has 3.');
});
test('#861 — a quote that is never closed is said, with its row; the rows before it are shown, and it says so', () => {
  const r = render('<table csv>\ncrop,note\nOats,dry\nWheat,"never closed\nRice,plain\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['Oats', 'dry']], 'the rows before the quote');
  saidTwice(r, 'Table: a quote opened in row 3 is never closed. Enscribe shows the rows before it.');
});
test('text after a closing quote: the reader stops there; the rows before it are shown, and the message says so', () => {
  // csv-parse 7.0.3 reads no row after it (a later version that does would make this red, and the words change).
  const r = render('<table csv>\na,b\n1,2\n"x" y,2\n3,4\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['1', '2']], 'the rows before it; 3,4 is not shown');
  saidTwice(r, 'Table: in row 3, a quoted value has more text after its closing quote. Enscribe shows the rows before it.');
});
test('one fault, one message: a row the reader cannot read is not also counted for its cells', () => {
  const r = render('<table csv>\na,b\n"x,y\n</table>\n');
  assert.deepEqual(r.messages.filter((m) => /^Table:/.test(m.reason)).map((m) => m.reason), ['Table: a quote opened in row 2 is never closed. Enscribe shows the rows before it.']);
});
test('rows are counted from 1, header first; a blank line is not counted and a value with a line break is one row', () => {
  const r = render('<table csv>\na,b\n\n"l1\nl2",x\n1,2,3\n</table>\n');
  saidTwice(r, 'Table: row 3 has 3 cells; the header (row 1) has 2.');
});
test("a blank line and a line of spaces are not counted in an error's row; a row of empty values is", () => {
  const r = render('<table csv>\na,b\n"x,y\n</table>\n');
  saidTwice(r, 'Table: a quote opened in row 2 is never closed. Enscribe shows the rows before it.');
  const r2 = render('<table csv>\na,b\n\n   \n,\n"x,y\n</table>\n');
  saidTwice(r2, 'Table: a quote opened in row 3 is never closed. Enscribe shows the rows before it.');   // `,` is row 2: a row of empty values
});
test('the spaces around a value are dropped, so parse-columns finds its column', () => {
  const r = render('<table csv parse-columns="note">\nname, note\nAda, <b | bold>\n</table>\n');
  assert.deepEqual(r.tables[0].headers, ['name', 'note'], 'the spaces around a value are dropped');
  assert.ok(/<td><b>bold<\/b><\/td>/.test(r.tables[0].inner), 'parse-columns names the column without its spaces');
});
test('#271 — a quote after a space quotes, as the author means (reply 7)', () => {
  const r = render('<table csv>\nname,place\nSmith, "Portland, OR"\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['Smith', 'Portland, OR']]);
  noTableMessages(r);
  const r2 = render('<table csv>\nfamily,given\n"Smith", "John"\n</table>\n');
  assert.deepEqual(r2.tables[0].rows, [['Smith', 'John']]);
  const indented = render('<table csv>\n  name,place\n  "Ada, L",London\n</table>\n');
  assert.deepEqual(indented.tables[0].rows, [['Ada, L', 'London']], 'an indented line that starts with a quoted value');
  const inch = render('<table csv>\nsize,part\n5" pipe,2\n</table>\n');
  assert.deepEqual(inch.tables[0].rows, [['5" pipe', '2']], 'a quote inside a value that does not start with one is text');
  noTableMessages(inch);
});
test('a blank line and a line of spaces are not rows; a row of empty values is, in one column too', () => {
  const r = render('<table csv>\na,b\n,\n   \n1,2\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['', ''], ['1', '2']], 'a line of spaces is not a row; a line of empty values is');
  noTableMessages(r);
  const one = render('<table csv>\nSite\nnorth\n""\nsouth\n</table>\n');
  assert.deepEqual(one.tables[0].rows, [['north'], [''], ['south']], 'in one column, `""` is a row with an empty cell');
});

// ── The reader's edges (condition 4), each from a file ─────────────────────────────────────
const fromFile = (name, text, tag = `<table src=${name} />`) => render(`${tag}\n`, { files: { [name]: text } });
test('a byte-order mark is removed before the data is read (CSV and JSON)', () => {
  const r = fromFile('bom.csv', '\ufeffa,b\n1,2\n');
  assert.deepEqual(r.tables[0].headers, ['a', 'b'], 'a byte-order mark is not part of the first column\'s name');
  const j = fromFile('bom.json', '\ufeff[["a","b"],[1,2]]');
  assert.deepEqual([j.tables[0].headers, j.tables[0].rows], [['a', 'b'], [['1', '2']]], 'JSON after a byte-order mark is read');
  noTableMessages(j);
});
test('review r7-1 — a file whose lines end in a mix of CRLF, LF and CR is read row by row', () => {
  assert.deepEqual(render('<table src=one.csv />\n', { files: { 'one.csv': 'site\r\nNorth\nSouth\nEast\n' } }).tables[0].rows, [['North'], ['South'], ['East']]);
  const two = render('<table src=two.csv />\n', { files: { 'two.csv': 'site,plots\r\nNorth,4\nSouth,3\r\nEast,5\r' } });
  assert.deepEqual(two.tables[0].rows, [['North', '4'], ['South', '3'], ['East', '5']]);
  noTableMessages(two);
});
test('lone CR line ends, CRLF line ends and no final line ending are read alike', () => {
  assert.deepEqual(fromFile('cr.csv', 'a,b\r1,2\r3,4').tables[0].rows, [['1', '2'], ['3', '4']]);
  assert.deepEqual(fromFile('crlf.csv', 'a,b\r\n1,2\r\n').tables[0].rows, [['1', '2']]);
  assert.deepEqual(fromFile('end.csv', 'a,b\n1,2').tables[0].rows, [['1', '2']]);
});
test('an empty file is said; a header with no rows shows its header and says nothing', () => {
  const r = fromFile('empty.csv', '', '<table #tab:e src=empty.csv caption="Empty" />');
  saidTwice(r, 'Table: the file empty.csv holds no rows.');
  assert.equal(r.tables[0].caption, 'Table 1. Empty', 'the table keeps its caption and number');
  const h = fromFile('head.csv', 'a,b\n');
  assert.deepEqual([h.tables[0].headers, h.tables[0].rows, h.tables[0].flags], [['a', 'b'], [], []]);
  noTableMessages(h);
  const t = render('<table csv>\n</table>\n');
  saidTwice(t, 'Table: the table holds no rows.');
});

// ── #860: a file's ending names its format ─────────────────────────────────────────────────
test('#860 — a table with no format word reads its file by the ending (.csv .tsv .json .yaml .yml, any case)', () => {
  const files = {
    'y.csv': 'crop,yield\nRice,4.5\n',
    'y.tsv': 'crop\tyield\nRice\t4.5\n',
    'y.json': '[{"crop":"Rice","yield":4.5}]',
    'y.yaml': '- crop: Rice\n  yield: 4.5\n',
    'y.yml': '- [crop, yield]\n- [Rice, 4.5]\n',
    'Y.CSV': 'crop,yield\nRice,4.5\n',
  };
  for (const name of Object.keys(files)) {
    const r = render(`<table src=${name} caption="Yields" />\n`, { files });
    assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['crop', 'yield'], [['Rice', '4.5']]], `${name}: read by its ending`);
    assert.equal(r.tables[0].caption, 'Yields');
    noTableMessages(r);
  }
});
test('#860 — an ending the map does not hold is said; a format word comes before the ending', () => {
  const r = render('<table src=yields.dat />\n', { files: { 'yields.dat': 'a,b\n1,2\n' } });
  saidTwice(r, 'Table: Enscribe cannot tell the format of yields.dat. Write it on the table: `<table csv src="yields.dat" />`.');
  const w = render('<table tsv src=y.csv />\n', { files: { 'y.csv': 'a\tb\n1\t2\n' } });
  assert.deepEqual(w.tables[0].rows, [['1', '2']], 'the table\'s word comes before the ending');
});
test('#860 — formatOfFile reads an ending from the format map, and only from it', () => {
  assert.equal(tableModule.formatOfFile('data/x.csv'), 'csv');
  assert.equal(tableModule.formatOfFile('x.TSV'), 'tsv');
  assert.equal(tableModule.formatOfFile('https://example.org/d/x.yml?v=2#top'), 'yaml');
  assert.equal(tableModule.formatOfFile('x.json'), 'json');
  for (const none of ['x', 'x.', 'x.dat', 'x.md', 'x.csv/', null, undefined, '@harvest']) {
    assert.equal(tableModule.formatOfFile(none), null, `no format: ${String(none)}`);
  }
});
test('#862 — a file that cannot be found is said twice', () => {
  const r = render('<table src=nothere.csv />\n', { assetsDir: EMPTY });
  saidTwice(r, 'Table: could not load nothere.csv: file not found.');
});
test('a table that cannot be read keeps its caption, its number and its references', () => {
  const r = render('<table #tab:g src=gone.csv caption="Gone" />\n\nSee <xref @tab:g>.\n');
  assert.equal(r.tables[0].caption, 'Table 1. Gone', 'the table keeps its caption and number');
  assert.ok(/<a [^>]*href="#tab:g"[^>]*>table 1<\/a>/.test(r.html), 'a reference to it resolves');
});
test('JSON of another shape, and JSON the reader cannot read, are said twice', () => {
  const r = render('<table json>\n{"crop": "Rice"}\n</table>\n');
  saidTwice(r, 'Table: the JSON is not a list of rows.');
  const bad = render('<table json>\n[{"crop": }]\n</table>\n');
  const flag = bad.tables[0].flags.find((f) => f.startsWith('Table: Enscribe cannot read the JSON: '));
  assert.ok(flag, `the JSON reader's reason is said: ${JSON.stringify(bad.tables[0].flags)}`);
  saidTwice(bad, flag);
});

// ── Datasets: in the document, or kept in a file (#860) ────────────────────────────────────
test('#860 — a dataset kept in a file is read by the table that uses it', () => {
  const r = render('<table src="@h" />\n\n<data>\n<dataset #h src=h.csv />\n</data>\n', { files: { 'h.csv': 'a,b\n1,2\n' } });
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['a', 'b'], [['1', '2']]]);
  assert.ok(!/enscribe-asset-error/.test(r.html));
  const t = render('<table src="@h" />\n\n<data>\n<dataset #h tsv src=h.txt />\n</data>\n', { files: { 'h.txt': 'a\tb\n1\t2\n' } });
  assert.deepEqual(t.tables[0].rows, [['1', '2']], 'the dataset\'s word comes before the ending');
});
test("#860 — a dataset's missing file, its missing format and its empty data are said twice", () => {
  const r = render('<table src="@h" />\n\n<data>\n<dataset #h src=gone.csv />\n</data>\n', { assetsDir: EMPTY });
  saidTwice(r, 'Table: could not load gone.csv: file not found.');
  const n = render('<table src="@h" />\n\n<data>\n<dataset #h>\na,b\n</dataset>\n</data>\n');
  saidTwice(n, 'Table: Enscribe cannot tell the format of the dataset h. Write it on the table: `<table csv src="@h" />`.');
  const d = render('<table src="@h" />\n\n<data>\n<dataset #h src=h.dat />\n</data>\n', { files: { 'h.dat': 'a\n' } });
  saidTwice(d, 'Table: Enscribe cannot tell the format of h.dat. Write it on the table: `<table csv src="@h" />`.');
  const e = render('<table src="@h" />\n\n<data>\n<dataset #h csv>\n</dataset>\n</data>\n');
  saidTwice(e, 'Table: the dataset h holds no rows.');
});
test('#860 — a dataset with both a file and words keeps the file and is said', () => {
  const r = render('<table src="@h" />\n\n<data>\n<dataset #h src=h.csv>\nx,y\n</dataset>\n</data>\n', { files: { 'h.csv': 'a,b\n1,2\n' } });
  assert.deepEqual(r.tables[0].headers, ['a', 'b'], 'the file is read');
  const both = r.messages.filter((m) => /both a src= and words/.test(m.reason));
  assert.equal(both.length, 1, `a dataset with both a file and words is said once: ${JSON.stringify(r.messages.map((m) => m.reason))}`);
});
test('a diagram given a dataset kept in a file says so', () => {
  const r = render('<diagram mermaid src="@d" />\n\n<data>\n<dataset #d src=d.mmd />\n</data>\n', { files: { 'd.mmd': 'graph TD; A-->B' } });
  assert.ok(/class="enscribe-asset-error"[^>]*>[^\n]*is a &#x3C;dataset> kept in a file/.test(r.html), 'a diagram says it reads a dataset\'s own words only');
});
test('#517 — a table from a dataset or a file takes +parse-text and parse-columns', () => {
  const r = render('<table src="@h" +parse-text />\n\n<data>\n<dataset #h csv>\nname,note\nAda,<b | bold>\n</dataset>\n</data>\n');
  assert.ok(/<td><b>bold<\/b><\/td>/.test(r.tables[0].inner), '+parse-text parses a dataset table\'s cells');
  const f = render('<table src=n.csv parse-columns="note" />\n', { files: { 'n.csv': 'name,note\nAda,<b | bold>\n' } });
  assert.ok(/<td><b>bold<\/b><\/td>/.test(f.tables[0].inner), 'parse-columns parses a file table\'s column');
});

// ── What the independent review found (commit 8) ──────────────────────────────────────────
test('review 1 — the space after a pipe form\'s | is not data: a quoted first value stays one value', () => {
  const r = render('<table csv | "Smith, J",2\n"Doe, A",3>\n');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['Smith, J', '2'], [['Doe, A', '3']]]);
  noTableMessages(r);
});
test('review 2 — a file the run was not given, and a web address it does not fetch, are said as such', () => {
  saidTwice(render('<table src=nope.csv />\n'), 'Table: Enscribe was given no copy of the file nope.csv, and has no folder to read it from.');
  saidTwice(render('<table src="https://example.org/x.csv" />\n'), 'Table: Enscribe did not fetch https://example.org/x.csv: this run does not fetch a web address (every enscribe command but import and import-jats fetches it, and so do a live page and the engine\'s renderAsync).');
});
test('review 3 — a TSV line of tabs is a row of empty values', () => {
  const r = render('<table tsv>\na\tb\tc\n\t\t\n1\t2\t3\n</table>\n');
  assert.deepEqual(r.tables[0].rows, [['', '', ''], ['1', '2', '3']]);
  noTableMessages(r);
});
test('review 5 — an external picture is the asset warning; an external data file is read', () => {
  const pic = render('<table src="@pic" />\n\n<data>\n<fig #pic src="p.png" />\n</data>\n');
  assert.ok(/class="enscribe-asset-error"[^>]*>⚠ could not resolve asset reference @pic: "pic" is an external asset \(a picture, not tabular data\)/.test(pic.html), 'the asset warning');
  assert.equal(pic.messages.filter((m) => /"pic" is an external asset/.test(m.reason)).length, 1, 'said once');
  const rows = render('<table src="@rows" />\n\n<data>\n<fig #rows src=rows.csv />\n</data>\n', { files: { 'rows.csv': 'a,b\n1,2\n' } });
  assert.deepEqual(rows.tables[0].rows, [['1', '2']], 'a data file declared with <fig> is read, as before');
});
test('review 6 — a flag shows the run\'s words on the page: smart typography leaves them', () => {
  const r = render('<table src="it\'s--data.dat" />\n');
  const words = 'Table: Enscribe cannot tell the format of it\'s--data.dat. Write it on the table: `<table csv src="it\'s--data.dat" />`.';
  assert.ok(String(r.html).includes(`⚠ ${words.replace(/</g, '&#x3C;')}`), `the page holds the words as typed: ${r.html.match(/enscribe-table-error[^\n]*/)?.[0]}`);
  assert.equal(r.messages.filter((m) => m.reason === words).length, 1);
});
test('review 10 — a table with a src= and words of its own says the words are not shown', () => {
  const r = render('<table src="h.csv">\n<tr><td>North</td></tr>\n</table>\n', { files: { 'h.csv': 'a,b\n1,2\n' } });
  assert.deepEqual(r.tables[0].rows, [['1', '2']], 'the rows src= names');
  saidTwice(r, 'Table: the table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give the table a caption, write `<caption | …>` first in its words, or `caption="…"`.');
  const bar = render('<table #tab:a src=yields.csv | Yields from a file.>\n', { files: { 'yields.csv': 'a,b\n1,2\n' } });
  saidTwice(bar, 'Table: the table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give the table a caption, write `<caption | …>` first in its words, or `caption="…"`.');
});
test('review 11 — JSON that holds only empty rows holds no rows', () => {
  saidTwice(render('<table json>\n[[]]\n</table>\n'), 'Table: the table holds no rows.');
  saidTwice(render('<table json>\n[{}]\n</table>\n'), 'Table: the table holds no rows.');
});

// ── One rule for row lengths, shared with the Markdown table (condition 3) ─────────────────
test('a Markdown table counts its rows as a data table does (one function)', () => {
  const r = render('| a | b |\n|---|---|\n| 1 | 2 | 3 |\n');
  assert.deepEqual(r.tables[0].flags, ['row 2 has 3 cells; the header (row 1) has 2 — an unescaped | in a cell is a column boundary']);
  const said = r.messages.filter((m) => m.reason.startsWith('Markdown table: row 2 has 3 cells; the header (row 1) has 2.'));
  assert.equal(said.length, 1, `the Markdown table's message counts its rows as a data table does: ${JSON.stringify(r.messages.map((m) => m.reason))}`);
});

/** Run every case, say each one's result, and fail at the end if any failed. */
export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`data-table-read: ${failed.length} of ${CASES.length} cases failed`);
}
