// A table's header row is a row of cells (#478).
//
// The cells a table carries (`_parsedCells`) have one shape: `{ text }` for a literal cell,
// `{ inline }` for a cell that holds markup. The header row is a row of those cells too, so the
// one descent the walkers share reaches a header cell as it reaches a body cell, and the HTML
// handler and the JATS emitter build a `<th>` the way they build a `<td>`.
//
// Two producers stamp the carrier:
//   - the gate, for a Markdown table (bare, or `<table md>…</table>`). It reads a header cell
//     with the function that reads a body cell, so a header cell holds whatever a body cell
//     can: emphasis, code, math, a tag, a link, a cross-reference, a footnote;
//   - table-cell-parse, for a data-format table that opted its cells into markup. Its header
//     cells are always `{ text }` (the column names): a data table's header cells read no
//     markup, which is issue #516.

import assert from 'node:assert/strict';
import { liftToCanonicalMdast, buildEnscribePipeline } from '../src/interpreter/index.js';
import { discover } from '../src/core/walkers/discover.js';
import { descendCellArrays } from '../src/core/walkers/cell-descent.js';
import { enscribeTableCellParse } from '../src/interpreter/plugins/table-cell-parse.js';

const tables = (tree) => {
  const found = [];
  discover(tree, new Map([['table', (node) => found.push(node)]]));
  return found;
};
const gateTable = (source) => tables(liftToCanonicalMdast(source))[0];
// The rendered page with the whitespace between its tags removed (the output is indented).
const process = (source) => buildEnscribePipeline({}).processSync(source);
const R = (source) => String(process(source)).replace(/>\s+</g, '><');
const inner = (html, tag) => (html.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) ?? [])[1];

const ROWS = '| A | B |\n|---|---|\n| 1 | 2 |';
const SPELLINGS = {
  'bare': (rows) => `${rows}\n`,
  '<table md>': (rows) => `<table md>\n${rows}\n</table>\n`,
};

export async function run() {
  // ── the gate: a Markdown table's header row is a row of cells, in both spellings ──────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const { headers, rows } = gateTable(write(ROWS))._parsedCells;
    assert.deepEqual(headers, [{ text: 'A' }, { text: 'B' }], `${spelling}: the header row is a row of cells`);
    assert.deepEqual(rows, [[{ text: '1' }, { text: '2' }]], `${spelling}: and the body rows are rows of the same cells`);
  }
  console.log('PASS: header cells — a Markdown table carries its header row as cells, in both spellings');

  // ── table-cell-parse: a data table that opted in carries its header row as { text } cells ──
  {
    const table = {
      type: 'enscribeTag', tagname: 'table', id: null, classes: [],
      positional: ['csv'], kwargs: {}, booleans: { 'parse-text': true },
      content: 'name,note\nfoo,*bar*\n', isOpaqueContent: true,
    };
    enscribeTableCellParse()({ type: 'root', children: [table] }, { data: {} });
    assert.deepEqual(table._parsedCells.headers, [{ text: 'name' }, { text: 'note' }],
      'a data table\'s header cells are literal cells (the column names)');
    assert.deepEqual(table._parsedCells.rows[0][0].inline?.[0]?.value, 'foo', 'its body cells are read as before');
    // A column is still named by its header text.
    const named = { ...table, _parsedCells: undefined, booleans: {}, kwargs: { 'parse-columns': 'note' } };
    enscribeTableCellParse()({ type: 'root', children: [named] }, { data: {} });
    assert.deepEqual(named._parsedCells.rows[0][0], { text: 'foo' }, 'parse-columns: an unnamed column stays literal');
    assert.ok(Array.isArray(named._parsedCells.rows[0][1].inline), 'parse-columns: the column named by its header text is read');
    // No header row: no header cells.
    const headless = { ...table, _parsedCells: undefined, booleans: { 'parse-text': true, headers: false } };
    enscribeTableCellParse()({ type: 'root', children: [headless] }, { data: {} });
    assert.equal(headless._parsedCells.headers, null, '-headers: no header row');
    assert.equal(headless._parsedCells.rows.length, 2, '-headers: the first row is a body row');
  }
  console.log('PASS: header cells — a data table that opted in carries its header row as literal cells');

  // ── the one descent: header cells first, then the body, in document order ─────────────────
  {
    const head = [{ type: 'text', value: 'in the header' }];
    const body = [{ type: 'text', value: 'in the body' }];
    const node = {
      _parsedCells: {
        headers: [{ text: 'plain' }, { inline: head }],
        rows: [[{ inline: body }, { text: 'plain' }]],
      },
    };
    const seen = [];
    descendCellArrays(node, (inline) => seen.push(inline));
    assert.equal(seen.length, 2, 'both cells that hold markup are descended; literal cells are not');
    assert.equal(seen[0], head, 'the header cell is descended first');
    assert.equal(seen[1], body, 'then the body cell');
    const headless = { _parsedCells: { headers: null, rows: [[{ inline: body }]] } };
    const seenHeadless = [];
    descendCellArrays(headless, (inline) => seenHeadless.push(inline));
    assert.deepEqual(seenHeadless, [body], 'a table with no header row descends its body rows');
  }
  console.log('PASS: header cells — the shared descent reaches a header cell like a body cell, header row first');

  // ── rendering is unchanged for a literal header cell (the data formats are byte-identical) ──
  {
    assert.match(R('<table csv +parse-text | name,note\nfoo,*bar*>\n'),
      /<thead><tr><th>name<\/th><th>note<\/th><\/tr><\/thead><tbody><tr><td>foo<\/td><td><i>bar<\/i><\/td><\/tr><\/tbody>/,
      'csv +parse-text: the header row renders as before');
    for (const [spelling, write] of Object.entries(SPELLINGS)) {
      assert.match(R(write(ROWS)), /<thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody>/,
        `${spelling}: a plain header row renders as before`);
    }
  }
  console.log('PASS: header cells — a literal header cell renders as it did (csv +parse-text, and a Markdown table in both spellings)');

  // ── a Markdown table's header cell is an ordinary cell: it reads what a body cell reads ────
  //
  // Each construct is written once in the header row and once in a body row of the same
  // table. The `<th>` must hold exactly what the `<td>` holds.
  const CONSTRUCTS = {
    'emphasis':                 '*stressed*',
    'strong':                   '**strong**',
    'inline code':              '`f(x)`',
    'inline math':              '$Z_{I,1}$',
    'a link':                   '<a https://example.org/ \\| text>',
    'a tag, long form':         '<b>bold</b>',
    'a tag, escaped pipe':      '<b \\| bold>',
    'a cross-reference':        'see <xref @sec:here>',
    'markup beside plain text': 'plain *and* stressed',
  };
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    for (const [name, construct] of Object.entries(CONSTRUCTS)) {
      const file = process(`<section #sec:here | Here>\n\n${write(`| ${construct} |\n|---|\n| ${construct} |`)}`);
      const html = String(file).replace(/>\s+</g, '><');
      const th = inner(html, 'th');
      assert.ok(th && /<[a-z]/.test(th), `${spelling}, ${name}: the header cell holds markup, not flattened text (got ${JSON.stringify(th)})`);
      assert.equal(th, inner(html, 'td'), `${spelling}, ${name}: the header cell renders what the same source renders in a body cell`);
      assert.deepEqual(file.messages.map((m) => String(m.reason)), [], `${spelling}, ${name}: no warning`);
    }
  }
  console.log(`PASS: header cells — a Markdown header cell renders what a body cell renders (${Object.keys(CONSTRUCTS).length} constructs × 2 spellings), with no warning`);

  // A form that is not read shows its characters in a header cell as it does in a body cell
  // (`[text](url)` is not an Enscribe link, and an address in it is a link like any other:
  // shorthand-syntax.md, "Markdown links and images are not read"). The flatten used to cut it to `text`.
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const link = '[text](https://example.org/)';
    const html = R(write(`| ${link} |\n|---|\n| ${link} |`));
    assert.equal(inner(html, 'th'), '[text](<a href="https://example.org/">https://example.org/</a>)',
      `${spelling}: a Markdown link in a header cell shows its characters, the address a link`);
    assert.equal(inner(html, 'th'), inner(html, 'td'), `${spelling}: as it does in a body cell`);
  }
  console.log('PASS: header cells — a Markdown link (not read) reads the same in a header cell as in a body cell');

  // ── the carrier: a header cell that holds markup is { inline }; a plain one stays { text } ──
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const { headers } = gateTable(write('| *a* | b |\n|---|---|\n| 1 | 2 |'))._parsedCells;
    assert.ok(Array.isArray(headers[0].inline) && headers[0].inline.length > 0, `${spelling}: a header cell with markup carries its inline nodes`);
    assert.deepEqual(headers[1], { text: 'b' }, `${spelling}: a plain header cell is a { text } cell`);
  }
  console.log('PASS: header cells — the gate carries a marked-up header cell as { inline }, a plain one as { text }');

  // ── a header cell that is only a tag is not empty (it rendered an empty <th>) ──────────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const html = R(write('| <b>H</b> | <i \\| J> |\n|---|---|\n| 1 | 2 |'));
    assert.match(html, /<thead><tr><th><b>H<\/b><\/th><th><i>J<\/i><\/th><\/tr><\/thead>/, `${spelling}: a header cell that is a tag renders the tag`);
  }
  console.log('PASS: header cells — a header cell that is a tag renders it, in both spellings');

  // ── a footnote in a header cell is collected, and numbered before one in the body ──────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const html = R(write('| H<note>in the header</note> |\n|---|\n| b<note>in the body</note> |'));
    const marker = (cell) => (cell.match(/<sup id="noteref-(\d+)" data-note-id="note-\1"><a href="#note-\1">\1<\/a><\/sup>/) ?? [])[1];
    const numberOf = (text) => (html.match(new RegExp(`<li id="note-(\\d+)"><p><sup>\\1</sup> ${text} <a`)) ?? [])[1];   // the number in the note's paragraph (#816)
    assert.equal(marker(inner(html, 'th') ?? ''), '1', `${spelling}: the header cell holds footnote marker 1`);
    assert.equal(marker(inner(html, 'td') ?? ''), '2', `${spelling}: the body cell holds footnote marker 2`);
    assert.equal(numberOf('in the header'), '1', `${spelling}: the header's footnote is collected as note 1`);
    assert.equal(numberOf('in the body'), '2', `${spelling}: the body's footnote is collected as note 2`);
  }
  console.log('PASS: header cells — a footnote in a header cell is collected and numbered in document order');

  // ── -headers: there is no header row, so the first row's cells are body cells ──────────────
  {
    const html = R('<table md -headers>\n| *a* | b |\n|---|---|\n| 1 | 2 |\n</table>\n');
    assert.ok(!html.includes('<thead>'), '-headers: no <thead>');
    assert.match(html, /<tbody><tr><td><i>a<\/i><\/td><td>b<\/td><\/tr><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody>/, '-headers: the first row is a body row');
  }
  console.log('PASS: header cells — -headers on a <table md> still makes the first row a body row');
}
