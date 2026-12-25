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
//     cells read markup when every cell does (`+parse-text`, `<config parse-data-tables>`): a
//     header cell is a cell, as in a Markdown table (#516). Under `parse-columns` alone they are
//     `{ text }`: their words are the names that pick the columns.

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
  assert.match(R('<table yaml |\n- {d: 2024-01-01}\n>\n'), /<td>2024-01-01<\/td>/, 'a YAML date stays a calendar date (#980)');
  // ── the gate: a Markdown table's header row is a row of cells, in both spellings ──────────
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    const { headers, rows } = gateTable(write(ROWS))._parsedCells;
    assert.deepEqual(headers, [{ text: 'A' }, { text: 'B' }], `${spelling}: the header row is a row of cells`);
    assert.deepEqual(rows, [[{ text: '1' }, { text: '2' }]], `${spelling}: and the body rows are rows of the same cells`);
  }
  console.log('PASS: header cells — a Markdown table carries its header row as cells, in both spellings');

  // ── table-cell-parse: +parse-text reads the header row too; parse-columns leaves it as typed ──
  {
    const table = {
      type: 'enscribeTag', tagname: 'table', id: null, classes: [],
      positional: ['csv'], kwargs: {}, booleans: { 'parse-text': true },
      content: 'name,*note*\nfoo,*bar*\n', isOpaqueContent: true,
    };
    enscribeTableCellParse()({ type: 'root', children: [table] }, { data: {} });
    assert.equal(table._parsedCells.headers[0].inline?.[0]?.value, 'name', '+parse-text: a header cell is read as a cell');
    const head = table._parsedCells.headers[1].inline?.[0];
    const body = table._parsedCells.rows[0][1].inline?.[0];
    assert.ok(head && body && head.type === body.type && head.tagname === body.tagname && head.tagname,
      '+parse-text: a header cell reads markup as a body cell does (#516): `*note*` and `*bar*` are one kind of node');
    assert.deepEqual(table._parsedCells.rows[0][0].inline?.[0]?.value, 'foo', 'its body cells are read as before');
    // A column is still named by its header text, as typed, and its header cell stays as typed.
    const named = { ...table, _parsedCells: undefined, booleans: {}, kwargs: { 'parse-columns': '*note*' } };
    enscribeTableCellParse()({ type: 'root', children: [named] }, { data: {} });
    assert.deepEqual(named._parsedCells.headers, [{ text: 'name' }, { text: '*note*' }], 'parse-columns: the header row stays as typed');
    assert.deepEqual(named._parsedCells.rows[0][0], { text: 'foo' }, 'parse-columns: an unnamed column stays literal');
    assert.ok(Array.isArray(named._parsedCells.rows[0][1].inline), 'parse-columns: the column named by its header text is read');
    // No header row: no header cells.
    const headless = { ...table, _parsedCells: undefined, booleans: { 'parse-text': true, headers: false } };
    enscribeTableCellParse()({ type: 'root', children: [headless] }, { data: {} });
    assert.equal(headless._parsedCells.headers, null, '-headers: no header row');
    assert.equal(headless._parsedCells.rows.length, 2, '-headers: the first row is a body row');
  }
  // ── on the page: the header row of a data table, as the author asked for it ──────────────
  {
    const heads = (src) => [...String(buildEnscribePipeline({ embedResources: false }).processSync(src)).matchAll(/<th>([\s\S]*?)<\/th>/g)].map((m) => m[1]);
    assert.deepEqual(heads('<table csv +parse-text |\n*Crop*,Yield\nbarley,12\n>\n'), ['<i>Crop</i>', 'Yield'], 'csv, +parse-text: the header row shows its markup');
    assert.deepEqual(heads('<table json +parse-text |\n[{"*Crop*": "oat", "Yield": "3"}]\n>\n'), ['<i>Crop</i>', 'Yield'], 'json, +parse-text: a key shows its markup');
    assert.deepEqual(heads('<config parse-data-tables />\n\n<table csv |\n*Crop*,Yield\nbarley,12\n>\n'), ['<i>Crop</i>', 'Yield'], 'parse-data-tables: the header row shows its markup');
    assert.deepEqual(heads('<table csv parse-columns="*Crop*" |\n*Crop*,Yield\n*barley*,12\n>\n'), ['*Crop*', 'Yield'], 'parse-columns: the header row shows what was typed');
    assert.deepEqual(heads('<table csv |\n*Crop*,Yield\nbarley,12\n>\n'), ['*Crop*', 'Yield'], 'no opt-in: the header row shows what was typed');
    assert.deepEqual(heads('<table yaml +parse-text |\n- "*Crop*": oat\n  Yield: 3\n>\n'), ['<i>Crop</i>', 'Yield'], 'yaml, +parse-text: a key shows its markup');
    // A header cell is read as the words of one line, as a body cell is (#990): a heading `# of plots` is words.
    assert.deepEqual(heads('<table csv +parse-text>\n# of plots,>65 years\n4,2\n</table>\n'), ['# of plots', '>65 years'], '+parse-text: a header that begins like a heading or a quotation shows as typed');
    assert.deepEqual(heads('<config parse-data-tables />\n\n<table csv -parse-text |\n*Crop*,Yield\n*barley*,12\n>\n'), ['*Crop*', 'Yield'], 'parse-data-tables with -parse-text on the table: the header row shows what was typed');
  }
  console.log('PASS: header cells — a data table reads its header row when every cell is read (+parse-text, parse-data-tables), and keeps it as typed under parse-columns');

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

  // ── a header row of plain words renders as before, read or not ─────────────────────────
  {
    assert.match(R('<table csv +parse-text | name,note\nfoo,*bar*>\n'),
      /<thead><tr><th>name<\/th><th>note<\/th><\/tr><\/thead><tbody><tr><td>foo<\/td><td><i>bar<\/i><\/td><\/tr><\/tbody>/,
      'csv +parse-text: a header row of plain words renders as before');
    for (const [spelling, write] of Object.entries(SPELLINGS)) {
      assert.match(R(write(ROWS)), /<thead><tr><th>A<\/th><th>B<\/th><\/tr><\/thead><tbody><tr><td>1<\/td><td>2<\/td><\/tr><\/tbody>/,
        `${spelling}: a plain header row renders as before`);
    }
  }
  console.log('PASS: header cells — a header row of plain words renders as it did (csv +parse-text, and a Markdown table in both spellings)');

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
