// A table's caption written as the first thing in its body (ruled 2026-12-22, #676; packages/ehtml/elements/table.md,
// "Captions"; dataset.md, "A dataset holds no caption"; recursive-content-spec.md, "A body kept as written" and "One
// of each"; frameable.md, "What a frameable holds beside its caption"). The caption is a whole <caption> tag, whatever
// follows it on its line (reply 12 to session 41); the drawing's, the diagram's and the minipage's are tested in
// exhibit-caption-first.test.js.
//
// Every table takes its caption from caption= or from a <caption> that opens its body: a table of data (CSV, TSV,
// JSON, YAML), a Markdown table, and a table written in HTML. A table has one caption. A caption anywhere else is not
// the caption, and what it is depends on the format. A dataset holds rows only.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { ENSCRIBE_LOADED_SOURCES } from '../src/core/file-data-keys.js';

const HEAD = '<meta type=article>\n<title | Captions>\n</meta>\n\n';
const TABLE_LINE = 5;   // the first line after HEAD

const plain = (s) => s
  .replace(/&#x3C;/g, '<').replace(/&#x26;/g, '&').replace(/&quot;/g, '"')
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

/** Render a body; `files` are the run's given files (name → text), read through the one reader of named files. */
function render(body, { files = null } = {}) {
  const data = files
    ? { [ENSCRIBE_LOADED_SOURCES]: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { content: v }])) }
    : {};
  const file = buildEnscribePipeline({}).processSync(new VFile({ value: HEAD + body, data }));
  const html = String(file);
  return { html, tables: tablesOf(html), messages: file.messages.map((m) => ({ reason: m.reason, line: m.line })) };
}

/** Each table in the body: its caption's HTML and words, header cells, body rows and flag rows. */
function tablesOf(html) {
  const body = html.slice(html.indexOf('<article-body>'));
  return [...body.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/g)].map((t) => {
    const inner = t[1];
    const captionHtml = (inner.match(/<caption>([\s\S]*?)<\/caption>/) || [null, null])[1];
    const words = (s) => plain(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();
    const cells = (row, tag) => [...row.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((c) => words(c[1]));
    const head = (inner.match(/<thead>([\s\S]*?)<\/thead>/) || [null, ''])[1];
    const tbody = (inner.match(/<tbody>([\s\S]*?)<\/tbody>/) || [null, ''])[1];
    const trs = [...tbody.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => r[1]);
    const flags = trs.filter((r) => /enscribe-table-error/.test(r))
      .map((r) => words(r.replace(/^[\s\S]*?<td[^>]*>/, '').replace(/<\/td>[\s\S]*$/, '')).replace(/^⚠ /, ''));
    const rows = trs.filter((r) => !/enscribe-table-error/.test(r)).map((r) => cells(r, 'td'));
    return { captionHtml, caption: captionHtml && words(captionHtml), headers: head ? cells(head, 'th') : null, rows, flags };
  });
}

/** What the run says of tables and captions (not, for example, a document-level note). */
const captionAndTableMessages = (result) => result.messages.filter((m) => /caption|^Table|^<table/.test(m.reason));

/** The problem is said twice: the flag row, and one message in the same words at `line`. */
function saidTwice(result, words, { table = 0, line = TABLE_LINE } = {}) {
  assert.ok(result.tables[table].flags.includes(words), `the table is flagged: ${words}\n  flags: ${JSON.stringify(result.tables[table].flags)}`);
  const same = result.messages.filter((m) => m.reason === words);
  assert.equal(same.length, 1, `the run says it once: ${words}\n  run: ${JSON.stringify(result.messages.map((m) => m.reason))}`);
  assert.equal(same[0].line, line, `the message is at line ${line}: ${words}`);
}

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

// ── The <caption> that opens the body is the caption, in every format ─────────────────────────────

const FORMATS = {
  csv: { rows: 'A,B\n1,2', headers: ['A', 'B'], body: [['1', '2']] },
  tsv: { rows: 'A\tB\n1\t2', headers: ['A', 'B'], body: [['1', '2']] },
  json: { rows: '[{"crop": "Maize", "yield": 5.2}]', headers: ['crop', 'yield'], body: [['Maize', '5.2']] },
  yaml: { rows: '- crop: Rice\n  yield: 4.5', headers: ['crop', 'yield'], body: [['Rice', '4.5']] },
  md: { rows: '| a | b |\n|---|---|\n| 1 | 2 |', headers: ['a', 'b'], body: [['1', '2']] },
};
for (const [word, f] of Object.entries(FORMATS)) {
  test(`${word}: the <caption> that opens the body is the caption, and the rows follow it`, () => {
    const r = render(`<table ${word} #tab:a>\n<caption | Yields from a file>\n${f.rows}\n</table>\n`);
    assert.equal(r.tables[0].caption, 'Table 1. Yields from a file');
    assert.deepEqual(r.tables[0].headers, f.headers);
    assert.deepEqual(r.tables[0].rows, f.body);
    assert.deepEqual(r.tables[0].flags, []);
    assert.deepEqual(captionAndTableMessages(r), []);
  });
}

test('blank lines before the caption and between it and the rows are passed over', () => {
  const r = render('<table csv #tab:a>\n\n<caption | Yields>\n\nA,B\n1,2\n</table>\n');
  assert.equal(r.tables[0].caption, 'Table 1. Yields');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['A', 'B'], [['1', '2']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

test('the <csv> shorthand takes the caption that opens its body', () => {
  const r = render('<csv #tab:a>\n<caption | Short form>\nA,B\n1,2\n</csv>\n');
  assert.equal(r.tables[0].caption, 'Table 1. Short form');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['A', 'B'], [['1', '2']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

test('the caption is content: mathematics, emphasis, and a note numbered in its place', () => {
  const r = render('Before.<note | First.>\n\n<table csv #tab:a>\n<caption | Cost in $\\alpha$ *units*.<note | From the survey.>>\nA,B\n1,2\n</table>\n');
  const cap = r.tables[0].captionHtml ?? '';
  assert.match(cap, /katex/, 'the mathematics is set');
  assert.match(cap, /<i>units<\/i>/, 'the emphasis is kept');
  assert.match(cap, /id="noteref-2"/, 'the note in the caption is the second note');
  assert.match(r.html, /From the survey\./, 'its words are in the notes');
});

test('a caption written in the long form over two paragraphs is the caption', () => {
  const r = render('<table csv #tab:a>\n<caption>\nFirst paragraph.\n\nSecond paragraph.\n</caption>\nA,B\n1,2\n</table>\n');
  assert.match(r.tables[0].caption ?? '', /First paragraph\..*Second paragraph\./);
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['A', 'B'], [['1', '2']]]);
});

test('caption= alone still gives the caption', () => {
  const r = render('<table csv #tab:a caption="From the attribute">\nA,B\n1,2\n</table>\n');
  assert.equal(r.tables[0].caption, 'Table 1. From the attribute');
  assert.deepEqual(captionAndTableMessages(r), []);
});

// ── One caption ──────────────────────────────────────────────────────────────────────────────────────

const TWO_CAPTIONS = '<table>: the <caption> in its body is not shown: caption= already gives its caption.';

test('with caption=, the <caption> in the body is not shown and is said, once; the rows stay rows', () => {
  const r = render('<table csv #tab:a caption="From the attribute">\n<caption | From the child.<note | Not numbered.>>\nA,B\n1,2\n</table>\n');
  const t = r.tables[0];
  assert.match(t.caption ?? '', /^Table 1\. From the attribute/, 'the attribute gives the caption');
  assert.doesNotMatch(r.html, /From the child|Not numbered/, 'the child is not shown, nor its note');
  assert.match(t.caption ?? '', /the <caption> in its body is not shown/, 'the mark stands after the caption');
  assert.deepEqual([t.headers, t.rows], [['A', 'B'], [['1', '2']]], 'the rows stay rows');
  const said = r.messages.filter((m) => m.reason === TWO_CAPTIONS);
  assert.equal(said.length, 1, `said once: ${JSON.stringify(r.messages.map((m) => m.reason))}`);
  assert.equal(said[0].line, TABLE_LINE);
  assert.deepEqual(captionAndTableMessages(r).filter((m) => m.reason !== TWO_CAPTIONS), [], 'nothing else is said');
});

test('one caption, in a Markdown table too', () => {
  const r = render('<table md #tab:a caption="From the attribute">\n<caption | From the child>\n| a | b |\n|---|---|\n| 1 | 2 |\n</table>\n');
  assert.doesNotMatch(r.html, /From the child/);
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['a', 'b'], [['1', '2']]]);
  assert.equal(r.messages.filter((m) => m.reason === TWO_CAPTIONS).length, 1);
  assert.deepEqual(r.messages.filter((m) => /content beside/.test(m.reason)), [], 'nothing beside the rows');
});

// ── A caption below the first thing ─────────────────────────────────────────────────────────────────

const lateCaption = (row) => `Table: the \`<caption>\` in row ${row} is a row of data. A caption comes first.`;

for (const [word, sep] of [['csv', ','], ['tsv', '\t']]) {
  test(`${word}: a <caption> below the rows is a row of data, said once by its row and at its line, and not counted for its length`, () => {
    const r = render(`<table ${word} #tab:a>\nA${sep}B\n<caption | Late>\n1${sep}2\n</table>\n`);
    const t = r.tables[0];
    assert.deepEqual(t.headers, ['A', 'B']);
    assert.deepEqual(t.rows, [['<caption | Late>'], ['1', '2']], 'the row is kept as written');
    assert.equal(t.caption, 'Table 1.', 'it is not the caption');
    saidTwice(r, lateCaption(2), { line: TABLE_LINE + 2 });
    assert.deepEqual(r.messages.filter((m) => /row \d+ has/.test(m.reason)), [], 'no row-length message for it');
  });
}

test('with CRLF line ends, the line said is the caption\'s line in the document (review 2)', () => {
  const source = `<table csv #tab:a>\nA,B\n\n<caption | Late>\n1,2\n</table>\n`;
  const file = buildEnscribePipeline({}).processSync(new VFile({ value: (HEAD + source).replace(/\n/g, '\r\n') }));
  const said = file.messages.filter((m) => /is a row of data/.test(m.reason));
  assert.deepEqual(said.map((m) => [m.reason, m.line, m.column]), [[lateCaption(2), TABLE_LINE + 3, 1]]);
});

test('a bare flag before the format word: the caption that opens the body is still the caption (review 3)', () => {
  const r = render('<table numbered csv #tab:a>\n<caption | Flag first>\nA,B\n1,2\n</table>\n');
  assert.equal(r.tables[0].caption, 'Table 1. Flag first');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['A', 'B'], [['1', '2']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
  const html = render('<table numbered #tab:h>\n<caption | HTML, flag first>\n<tr><td>1</td></tr>\n</table>\n');
  assert.equal(html.tables[0].caption, 'Table 1. HTML, flag first');
});

test('a format word the host does not take: the caption is taken as caption= is, and no table hears the old advice (review 8)', () => {
  // The table of an unknown format shows its error and no caption, from either form (as on main for caption=).
  const child = render('<table CSV #tab:a>\n<caption | Upper case>\nA,B\n</table>\n');
  const attribute = render('<table CSV #tab:a caption="Upper case">\nA,B\n</table>\n');
  assert.equal(child.html, attribute.html, 'the same page from either form');
  assert.deepEqual(child.messages.filter((m) => /caption attribute/.test(m.reason)), [], JSON.stringify(child.messages.map((m) => m.reason)));
});

test('src=, caption= and a <caption> in its words, with other words after it: both are said (review 4)', () => {
  const r = render('<table #tab:a src=yields.csv caption="From the attribute">\n<caption | From the child>\nC,D\n9,9\n</table>\n', { files: { 'yields.csv': 'crop,yield\nWheat,3.1\n' } });
  assert.equal(r.messages.filter((m) => m.reason === TWO_CAPTIONS).length, 1);
  saidTwice(r, 'Table: the table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give the table a caption, write `<caption | …>` first in its words, or `caption="…"`.');
});

// Reply 12 to session 41: the first thing in the body is the caption when it is a whole <caption> tag, whatever follows
// it on its line; what follows is the first row. (It was a row of data, said at its line.)
test('a caption with data after it on its line is the caption, and the rest of its line is the header row (reply 12)', () => {
  const r = render('<table csv #tab:a>\n<caption | Yields>crop,yield\nWheat,3.1\n</table>\n');
  const t = r.tables[0];
  assert.equal(t.caption, 'Table 1. Yields');
  assert.deepEqual([t.headers, t.rows, t.flags], [['crop', 'yield'], [['Wheat', '3.1']], []]);
  assert.deepEqual(captionAndTableMessages(r), []);
  assert.equal(r.html, render('<table csv #tab:a caption="Yields">\ncrop,yield\nWheat,3.1\n</table>\n').html, 'the page of caption=');
});

test('the sign form on one line: the caption, then the rows, in CSV and in a Markdown table (reply 12)', () => {
  const csv = render('<table csv #tab:a | <caption | Yields>crop,yield\nWheat,3.1>\n');
  assert.deepEqual([csv.tables[0].caption, csv.tables[0].headers, csv.tables[0].rows], ['Table 1. Yields', ['crop', 'yield'], [['Wheat', '3.1']]]);
  assert.deepEqual(captionAndTableMessages(csv), []);
  const md = render('<table md #tab:a | <caption | In Markdown>| a | b |\n|---|---|\n| 1 | 2 |>\n');
  assert.deepEqual([md.tables[0].caption, md.tables[0].headers, md.tables[0].rows], ['Table 1. In Markdown', ['a', 'b'], [['1', '2']]]);
  assert.deepEqual(md.messages.filter((m) => /content beside|caption/.test(m.reason)), [], JSON.stringify(md.messages.map((m) => m.reason)));
});

test('a caption that is not a whole tag, first in the body, is a row of data, said at its line (reply 12)', () => {
  const r = render('<table csv #tab:a>\n<caption is a word,2\nA,B\n</table>\n');
  const t = r.tables[0];
  assert.equal(t.caption, 'Table 1.');
  assert.deepEqual(t.headers, ['<caption is a word', '2'], 'the first row, kept as written');
  saidTwice(r, lateCaption(1), { line: TABLE_LINE + 1 });
});

test('a first row that begins with <caption, written in quotes, is a row, and nothing is said', () => {
  const r = render('<table csv #tab:a>\n"<caption is a word",2\nA,B\n</table>\n');
  const t = r.tables[0];
  assert.equal(t.caption, 'Table 1.');
  assert.deepEqual([t.headers, t.rows], [['<caption is a word', '2'], [['A', 'B']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

test('Markdown: a <caption> below the rows is content beside them, in words that say a caption comes first', () => {
  const r = render('<table md #tab:a>\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<caption | Late>\n</table>\n');
  const words = 'content beside the rows is not rendered — a <table md> holds one Markdown table (a caption comes first)';
  assert.ok(r.tables[0].flags.includes(words), JSON.stringify(r.tables[0].flags));
  assert.deepEqual(r.messages.filter((m) => /content beside/.test(m.reason)).map((m) => m.reason), [`<table md>: ${words}.`]);
});

test('JSON: a <caption> below the rows makes the data unreadable, and the reader\'s message is the one message', () => {
  const r = render('<table json #tab:a>\n[{"a": 1}]\n<caption | Late>\n</table>\n');
  const said = captionAndTableMessages(r);
  assert.equal(said.length, 1, JSON.stringify(said));
  assert.match(said[0].reason, /^Table: Enscribe cannot read the JSON/);
});

// ── A table that loads a file, and a dataset ─────────────────────────────────────────────────────────

test('a table that loads a file takes the caption that opens its words, and says nothing', () => {
  const r = render('<table #tab:a src=yields.csv>\n<caption | Yields from a file>\n</table>\n', { files: { 'yields.csv': 'crop,yield\nWheat,3.1\n' } });
  assert.equal(r.tables[0].caption, 'Table 1. Yields from a file');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['crop', 'yield'], [['Wheat', '3.1']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

test('a src= with other words says that they are not shown, and how to write a caption', () => {
  const r = render('<table #tab:a src=yields.csv>\nx,y\n</table>\n', { files: { 'yields.csv': 'crop,yield\nWheat,3.1\n' } });
  saidTwice(r, 'Table: the table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give the table a caption, write `<caption | …>` first in its words, or `caption="…"`.');
});

test('a line of a file that begins with <caption is data, and nothing is said of it', () => {
  const r = render('<table #tab:a src=rows.csv />\n', { files: { 'rows.csv': 'A\n<caption | In a file>\n1\n' } });
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['A'], [['<caption | In a file>'], ['1']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

const STORE = '\n<data>\n<dataset #harvest csv>\n<caption | In the store>\nyear,tonnes\n2024,135\n</dataset>\n</data>\n';

test('a <caption> in a dataset is a row of data, and the table that shows it says so, without counting it', () => {
  const r = render(`<table #tab:h src="@harvest" />\n${STORE}`);
  const t = r.tables[0];
  assert.deepEqual(t.headers, ['<caption | In the store>'], 'the first row, kept as written');
  assert.deepEqual(t.rows, [['year', 'tonnes'], ['2024', '135']]);
  saidTwice(r, 'Table: the dataset harvest holds a `<caption>` in row 1, which is a row of data. Write the caption on the table.');
  assert.deepEqual(r.messages.filter((m) => /row \d+ has/.test(m.reason)), [], 'no row-length message');
});

test('a table that shows a dataset takes its own caption, written first in its words', () => {
  const r = render('<table #tab:h src="@d">\n<caption | The harvest, by year>\n</table>\n\n<data>\n<dataset #d csv>\nyear,tonnes\n2024,135\n</dataset>\n</data>\n');
  assert.equal(r.tables[0].caption, 'Table 1. The harvest, by year');
  assert.deepEqual([r.tables[0].headers, r.tables[0].rows], [['year', 'tonnes'], [['2024', '135']]]);
  assert.deepEqual(captionAndTableMessages(r), []);
});

test('a <code> that shows the same dataset shows the line as it is, and says nothing', () => {
  const r = render(`<code src="@harvest" />\n${STORE}`);
  assert.match(plain(r.html), /<caption \| In the store>/);
  assert.deepEqual(captionAndTableMessages(r), []);
});

// ── A table written in HTML is as it was ─────────────────────────────────────────────────────────────

test('a table title and caption share one HTML caption', () => {
  const r = render('<csv #tab:t title="Table title" caption="Table caption" |\na,b\n1,2\n>\n');
  const table = r.html.match(/<table[^>]*>([\s\S]*?)<thead>/)?.[1] ?? '';
  assert.equal([...table.matchAll(/<caption\b/g)].length, 1, 'the table has exactly one caption');
  assert.match(table.replace(/\s+/g, ' ').trim(), /^<caption> <p class="title">Table title<\/p><table-label>Table 1\.<\/table-label> Table caption <\/caption>$/);
});

test('a table written in HTML: the caption that opens it is the caption; with caption= it is not shown and is said once', () => {
  const one = render('<table #tab:a>\n<caption | HTML rows>\n<tr><td>1</td></tr>\n</table>\n');
  assert.equal(one.tables[0].caption, 'Table 1. HTML rows');
  assert.deepEqual(captionAndTableMessages(one), []);
  const two = render('<table #tab:a caption="From the attribute">\n<caption | From the child>\n<tr><td>1</td></tr>\n</table>\n');
  assert.doesNotMatch(two.html, /From the child/);
  assert.equal(two.messages.filter((m) => m.reason === TWO_CAPTIONS).length, 1);
  assert.deepEqual(two.tables[0].rows, [['1']]);
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`data-table-caption: ${failed.length} of ${CASES.length} cases failed`);
}
