// A column's alignment is each of its cells' (#514; notes/specs/interpreter.md, "A column's alignment is each of
// its cells'").
//
// The alignment row of a Markdown table (`:---` left, `:---:` center, `---:` right, `---` none) is read by the
// Markdown library, which gives it as `align` on the table node. The gate gives each cell of an aligned column, the
// header cell too, the field `align`: the field a cell of a table written in HTML carries. The page writes it as the
// cell's `align` attribute, as the Markdown library's own writer of HTML does.
//
// Every table below was written for this test.

import assert from 'node:assert/strict';
import { liftToCanonicalMdast, buildEnscribePipeline } from '../src/interpreter/index.js';
import { discover } from '../src/core/walkers/discover.js';

const tables = (tree) => {
  const found = [];
  discover(tree, new Map([['table', (node) => found.push(node)]]));
  return found;
};
const gateTable = (source) => tables(liftToCanonicalMdast(source))[0];
// The rendered page with the whitespace between its tags removed (the output is indented).
const R = (source) => String(buildEnscribePipeline({}).processSync(source)).replace(/>\s+</g, '><');

// Four columns: left, center, right, and one with no colon. A cell holding markup (`*fig*`) is carried as
// `{ inline }`, and takes its column's alignment as a plain cell does.
const ROWS = [
  '| Item | Origin | Price | Note |',
  '|:-----|:------:|------:|------|',
  '| pear | Oregon | 2.50 | ripe |',
  '| *fig* | Smyrna | 11.00 | dried |',
].join('\n');
const SPELLINGS = {
  'bare': (rows) => `${rows}\n`,
  '<table md>': (rows) => `<table md>\n${rows}\n</table>\n`,
};
const ALIGNS = ['left', 'center', 'right', undefined];

export async function run() {
  // ── the gate: each cell of an aligned column carries `align`, in both spellings ─────────────────────────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const { headers, rows } = gateTable(write(ROWS))._parsedCells;
    assert.deepEqual(headers.map((c) => c.align), ALIGNS, `${spelling}: each header cell carries its column's alignment`);
    for (const [r, row] of rows.entries()) {
      assert.deepEqual(row.map((c) => c.align), ALIGNS, `${spelling}: each cell of body row ${r + 1} carries its column's alignment`);
    }
    assert.equal('align' in headers[3], false, `${spelling}: a column with no colon gives its cells no field at all`);
    assert.ok(Array.isArray(rows[1][0].inline), `${spelling}: a cell that holds markup is still carried as { inline }`);
    assert.deepEqual(headers[0], { text: 'Item', align: 'left' }, `${spelling}: a plain cell is { text, align }`);
  }
  console.log('PASS: table alignment — the gate gives each cell of an aligned column its alignment, in both spellings');

  // ── a row with a cell beyond the header row's columns: that cell has no column, so no alignment ─────────────
  {
    const { rows } = gateTable('| a | b |\n|--:|:-:|\n| 1 | 2 | 3 |\n')._parsedCells;
    assert.deepEqual(rows[0].map((c) => c.align), ['right', 'center', undefined], 'a cell past the last column has no alignment');
  }
  // ── `-headers`: the first row is a body row, and its cells are aligned as the others ───────────────────────
  {
    const { headers, rows } = gateTable('<table md -headers>\n| a | b |\n|--:|---|\n| 1 | 2 |\n</table>\n')._parsedCells;
    assert.equal(headers, null, 'a table with -headers has no header row');
    assert.deepEqual(rows.map((row) => row.map((c) => c.align)), [['right', undefined], ['right', undefined]],
      'with -headers, every row is aligned by the alignment row');
  }
  // ── a table with no colon carries no alignment: it is unchanged ─────────────────────────────────────────────
  {
    const { headers, rows } = gateTable('| a | b |\n|---|---|\n| 1 | 2 |\n')._parsedCells;
    assert.deepEqual(headers, [{ text: 'a' }, { text: 'b' }], 'a table with no colon: its header cells have no alignment');
    assert.deepEqual(rows, [[{ text: '1' }, { text: '2' }]], 'a table with no colon: its body cells have no alignment');
  }
  // ── a row with fewer cells than the header row: each cell it has is aligned by its column (review) ──────────
  {
    const { rows } = gateTable('| a | b |\n|--:|:-:|\n| 1 |\n')._parsedCells;
    assert.deepEqual(rows[0], [{ text: '1', align: 'right' }], 'a row with fewer cells: its one cell is aligned by its column');
  }
  // ── a header cell that holds markup carries its column's alignment as a plain one does (review) ─────────────
  {
    const { headers } = gateTable('| *a* | b |\n|:-:|---|\n| 1 | 2 |\n')._parsedCells;
    assert.ok(Array.isArray(headers[0].inline), 'the header cell holds markup');
    assert.equal(headers[0].align, 'center', 'a header cell that holds markup carries its column\'s alignment');
  }
  console.log('PASS: table alignment — a cell past the last column, a row with fewer cells, -headers, a header cell with markup, and a table with no colon');

  // ── a table written in HTML: a cell's align in lowercase, as HTML reads it in any case (review) ──────────────
  {
    const html = R('<table>\n<tr><td align="Right">7</td><td align="CENTER">8</td></tr>\n</table>\n');
    assert.ok(html.includes('<td align="right">7</td>') && html.includes('<td align="center">8</td>'),
      `a cell written in HTML with align="Right" carries right, in lowercase\n${html}`);
  }
  console.log('PASS: table alignment — a cell written in HTML gives its align in lowercase');

  // ── the page: the cell's `align` attribute, on <th> and <td>; none on a column with no colon ────────────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const html = R(write(ROWS));
    for (const cell of [
      '<th align="left">Item</th>', '<th align="center">Origin</th>', '<th align="right">Price</th>', '<th>Note</th>',
      '<td align="left">pear</td>', '<td align="center">Oregon</td>', '<td align="right">2.50</td>', '<td>ripe</td>',
      '<td align="left"><i>fig</i></td>', '<td align="right">11.00</td>', '<td>dried</td>',
    ]) {
      assert.ok(html.includes(cell), `${spelling}: the page holds ${cell}\n${html}`);
    }
  }
  console.log('PASS: table alignment — the page writes each aligned cell\'s align attribute, header cells too');
}
