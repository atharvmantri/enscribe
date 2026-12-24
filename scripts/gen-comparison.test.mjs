// Tests of the comparison page's generator and check (notes/specs/documentation.md, "The comparison page"; reply 14 to
// session 41). The data file holds the cells; the script writes the page's generated part from it, and checks it.
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import {
  readComparison, problemsOf, whatWorksAddresses, whatWorksRows, regionOf, readDates, staleCells, withRegion, firstDifference, BEGIN, END,
} from './gen-comparison.mjs';
import * as generator from './gen-comparison.mjs';

const WHAT_WORKS = `<meta type=article slug=what-works>
<title | What Works Today>
</meta>

<table md -numbered>
| What | Today |
|---|---|
| <a #ww-source-file />A source file and one command | Works. |
| <a #ww-pdf />PDF | Enscribe does not make a PDF itself. |
| <a #ww-code />Running code | Planned (<a https://github.com/enscribejs/enscribe/issues/39 \\| #39>). |
</table>
`;

const GOOD = `marks: { yes: "Yes", partly: "Partly", no: "No" }
needs:
  - id: plain-text
    row: Plain text
    heading: Write in plain text
  - id: pdf
    row: PDF
    heading: A PDF as output
tools:
  - name: Enscribe
    cells:
      plain-text: { grade: yes, reason: "You write a text file.", works: ww-source-file }
      pdf: { grade: partly, reason: "You export to LaTeX, and LaTeX makes the PDF.", works: ww-pdf, not-planned: "making a PDF without LaTeX" }
  - name: Alpha
    version: alpha 1.0
    cells:
      plain-text: { grade: yes, reason: "You write .alpha files.", source: "https://alpha.example/docs/text", read: "2026-12-18" }
      pdf: { grade: no, reason: "Its docs show no way.", source: "https://alpha.example/docs/out", read: "2026-12-22" }
  - name: Beta
    version: beta 2.3
    cells:
      plain-text: { grade: partly, reason: "Its text format is marked beta.", source: "https://beta.example/text", read: "2026-12-22" }
      pdf: { grade: yes, reason: "It runs LaTeX itself.", source: "https://beta.example/pdf", read: "2026-12-20" }
`;

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);
const ADDRESSES = whatWorksAddresses(WHAT_WORKS);

test('the addresses of "What Works Today" are read from the empty links that start its rows, with each row\'s words', () => {
  assert.deepEqual([...ADDRESSES].sort(), [['ww-code', 'Running code'], ['ww-pdf', 'PDF'], ['ww-source-file', 'A source file and one command']]);
});

test('a complete file has no problems', () => {
  assert.deepEqual(problemsOf(readComparison(GOOD), ADDRESSES), []);
});

test('each problem is named: a missing cell, a grade that is none of the three, a cell with no reason, source or date', () => {
  const bad = GOOD
    .replace('      pdf: { grade: no, reason: "Its docs show no way.", source: "https://alpha.example/docs/out", read: "2026-12-22" }\n', '')
    .replace('grade: partly, reason: "Its text format is marked beta."', 'grade: maybe, reason: "Its text format is marked beta."')
    .replace('grade: yes, reason: "It runs LaTeX itself.", source: "https://beta.example/pdf", read: "2026-12-20"', 'grade: yes, source: "beta.example/pdf"');
  const problems = problemsOf(readComparison(bad), ADDRESSES);
  for (const words of [
    'Alpha has no cell for "pdf"',
    'Beta, "plain-text": the grade "maybe" is not yes, partly or no',
    'Beta, "pdf": the cell has no reason',
    'Beta, "pdf": the source "beta.example/pdf" is not a web address',
    'Beta, "pdf": the cell has no date it was read',
  ]) assert.ok(problems.includes(words), `named: ${words}\n  problems: ${JSON.stringify(problems)}`);
});

test('an Enscribe cell must name a row of "What Works Today" that exists', () => {
  const missing = GOOD.replace('works: ww-pdf', 'works: ww-print');
  assert.deepEqual(problemsOf(readComparison(missing), ADDRESSES), ['Enscribe, "pdf": "What Works Today" has no row with the address ww-print']);
  const none = GOOD.replace(', works: ww-pdf', '');
  assert.deepEqual(problemsOf(readComparison(none), ADDRESSES), ['Enscribe, "pdf": the cell names no row of "What Works Today"']);
});

test('a need with no row words or no heading is named', () => {
  const bad = GOOD.replace('    row: PDF\n', '').replace('    heading: Write in plain text\n', '');
  const problems = problemsOf(readComparison(bad), ADDRESSES);
  assert.ok(problems.includes('the need "pdf" has no words for its row'), JSON.stringify(problems));
  assert.ok(problems.includes('the need "plain-text" has no heading'), JSON.stringify(problems));
});

test('the main table is CSV in a minipage: a mark in each cell, linked to its need\'s reasons, Enscribe first, the cells graded yes counted', () => {
  const region = regionOf(readComparison(GOOD));
  const box = region.slice(region.indexOf('<minipage'), region.indexOf('</minipage>') + '</minipage>'.length);
  assert.match(box, /^<minipage #mp:comparison -numbered -border>\n<table csv \+parse-text>\nWhat you need,Enscribe,Alpha,Beta\n/, box);
  // Each mark carries its title (review E5): whose mark it is; the word says the grade. A cell that holds a quote or a comma is
  // quoted, its quotes doubled, as in any CSV file.
  assert.match(box, /\n<a href=#cmp-plain-text \| Plain text>,"<a href=#cmp-plain-text title=""Enscribe"" \| Yes>","<a href=#cmp-plain-text title=""Alpha"" \| Yes>","<a href=#cmp-plain-text title=""Beta"" \| Partly>"\n/, box);
  assert.match(box, /\nNumber of Yes,1,1,1\n<\/table>\n<\/minipage>$/, 'counted, not typed');
  assert.doesNotMatch(region, /^\| What you need/m, 'no Markdown table');
});

test('each Enscribe cell graded partly or no carries a note, Planned with its issues and Not planned with its words, and its reason says the same', () => {
  // Reply 19: "Not planned." alone, beside the mark for import, read as "import is not planned"; the note says what.
  const none = regionOf(readComparison(GOOD), ADDRESSES);
  assert.match(none, /title=""Enscribe"" \| Partly><note \| Not planned: making a PDF without LaTeX\.>"/, 'what is not planned');
  assert.match(none, /\nEnscribe,Partly,"You export to LaTeX, and LaTeX makes the PDF\. Not planned: making a PDF without LaTeX\. See <a what-works#ww-pdf /);
  assert.equal((none.match(/<note\b/g) ?? []).length, 1, 'no other cell carries a note: a yes cell, or another tool\'s');
  const ISSUE = (n) => `<a https:\\/\\/github\\.com\\/enscribejs\\/enscribe\\/issues\\/${n} \\| #${n}>`;
  const planned = regionOf(readComparison(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'planned: [764, 39]')), ADDRESSES);
  assert.match(planned, new RegExp(`Partly><note \\| Planned: ${ISSUE(764)}, ${ISSUE(39)}\\.>"`), 'planned, with each issue');
  assert.match(planned, new RegExp(`makes the PDF\\. Planned: ${ISSUE(764)}, ${ISSUE(39)}\\. See <a what-works#ww-pdf `), 'the reason, from the same field');
  // Part planned, part not: the note says both, the issues first.
  const both = regionOf(readComparison(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'planned: [764], not-planned: "making a PDF without LaTeX"')), ADDRESSES);
  assert.match(both, new RegExp(`Partly><note \\| Planned: ${ISSUE(764)}\\. Not planned: making a PDF without LaTeX\\.>"`), 'both, in the note');
  assert.match(both, new RegExp(`makes the PDF\\. Planned: ${ISSUE(764)}\\. Not planned: making a PDF without LaTeX\\. See <a what-works`), 'both, in the reason');
});

test('the tables of reasons take each grade\'s word from the marks, so each grade has one word on the page (reply 20)', () => {
  const region = regionOf(readComparison(GOOD.replace('marks: { yes: "Yes", partly: "Partly", no: "No" }', 'marks: { yes: "Ja", partly: "Teils", no: "Nein" }')), ADDRESSES);
  assert.match(region, /\nAlpha,Ja,/, 'a grade yes, in the table of reasons');
  assert.match(region, /\nBeta,Teils,/, 'a grade partly');
  assert.match(region, /\nAlpha,Nein,/, 'a grade no');
  assert.match(region, /\nNumber of Ja,/, 'the last row of the main table');
});

test('the marks come from the data file', () => {
  const region = regionOf(readComparison(GOOD.replace('partly: "Partly"', 'partly: "~"')));
  assert.match(region, /title=""Beta"" \| ~>/);
});

test('the dates the documentation was read: the earliest and the latest of the cells', () => {
  assert.deepEqual(readDates(readComparison(GOOD)), { earliest: '2026-12-18', latest: '2026-12-22' });
  assert.match(regionOf(readComparison(GOOD)), /We read each tool's own documentation between 18 December and 22 December 2026\./);
  const one = GOOD.replace('"2026-12-18"', '"2026-12-22"').replace('"2026-12-20"', '"2026-12-22"');
  assert.match(regionOf(readComparison(one)), /We read each tool's own documentation on 22 December 2026\./);
});

test('under the table, each need has a heading with its address and a table of the tools, grades and reasons', () => {
  // An Enscribe reason names its row of "What Works Today" in that page's words, which only the page holds.
  const region = regionOf(readComparison(GOOD), ADDRESSES);
  assert.match(region, /<## #cmp-plain-text \| Write in plain text ##>/);
  // In CSV, as the main table is (reply 19: one generator writes one form); a field with a comma or a quote is quoted.
  assert.match(region, /##>\n\n<table csv \+parse-text>\nTool,Grade,"Why, and where we read it"\nEnscribe,Yes,/);
  assert.match(region, /\nAlpha,Yes,"You write \.alpha files\. <a https:\/\/alpha\.example\/docs\/text \| Its documentation>, read 18 December 2026\."\n/);
  assert.match(region, /\nBeta,Partly,"Its text format is marked beta\./);
  assert.match(region, /\nEnscribe,Partly,"You export to LaTeX, and LaTeX makes the PDF\. Not planned: making a PDF without LaTeX\. See <a what-works#ww-pdf \| What Works Today>, row “PDF”\."\n/);
  assert.doesNotMatch(region, /<table md>|^\| Tool \|/m, 'no Markdown table under the main table either');
});

test('the region goes between the marked lines, and the page outside them is kept as written', () => {
  const page = `Words before.\n\n${BEGIN}\n\nold\n\n${END}\n\nWords after.\n`;
  const next = withRegion(page, 'NEW');
  assert.equal(next, `Words before.\n\n${BEGIN}\n\nNEW\n${END}\n\nWords after.\n`);
  assert.throws(() => withRegion('no marks here', 'NEW'), /marked lines/);
});

test('at release: the cells read more than 90 days ago are listed; a younger cell is not', () => {
  const data = readComparison(GOOD);
  assert.deepEqual(staleCells(data, '2027-03-20', 90).map((c) => `${c.tool} ${c.need}`), ['Alpha plain-text']);
  assert.deepEqual(staleCells(data, '2027-01-15', 90), []);
});

// ── What the review of the branch found (review 1) ─────────────────────────────────────────────────

const named = (text, ...words) => {
  const problems = problemsOf(readComparison(text), ADDRESSES);
  for (const w of words) assert.ok(problems.includes(w), `named: ${w}\n  problems: ${JSON.stringify(problems)}`);
};

test('an Enscribe cell graded partly or no must say what is planned, what is not, or both; a yes cell says nothing of it; the marks are three', () => {
  const MISSING = 'Enscribe, "pdf": a cell graded partly says what is planned (`planned:`, the issues by number), what is not (`not-planned:`, in words), or both';
  named(GOOD.replace(', not-planned: "making a PDF without LaTeX"', ''), MISSING);
  named(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'planned: [soon]'), 'Enscribe, "pdf": `planned` is one or more issue numbers: soon');
  // Reply 19: what is not planned is said in words, so `none` says nothing.
  named(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'planned: none'), 'Enscribe, "pdf": `planned` is one or more issue numbers: none');
  named(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'not-planned: "  "'), 'Enscribe, "pdf": `not-planned` says in words what is not planned');
  named(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'not-planned: [3]'), 'Enscribe, "pdf": `not-planned` says in words what is not planned');
  named(GOOD.replace('not-planned: "making a PDF without LaTeX"', 'not-planned: "making a PDF."'), 'Enscribe, "pdf": `not-planned` ends with a full stop, which the note writes: making a PDF.');
  named(GOOD.replace('works: ww-source-file }', 'works: ww-source-file, planned: [39] }'), 'Enscribe, "plain-text": a cell graded yes says nothing of what is planned');
  named(GOOD.replace('works: ww-source-file }', 'works: ww-source-file, not-planned: "a PDF" }'), 'Enscribe, "plain-text": a cell graded yes says nothing of what is planned');
  named(GOOD.replace('marks: { yes: "Yes", partly: "Partly", no: "No" }\n', ''), 'the file gives no mark for yes, partly or no (`marks:`)');
  named(GOOD.replace('no: "No"', 'no: "x>y"'), 'the mark for no holds a character that would end or change its tag: x>y');
});

// The review of comparison-planned: what is planned is held to "What Works Today"; the marks and the legend are held.
const issuesOf = (source) => (typeof generator.whatWorksIssues === 'function' ? generator.whatWorksIssues(source) : new Map());
const checked = (text, page = LEGEND) => problemsOf(readComparison(text), ADDRESSES, { issues: issuesOf(WHAT_WORKS), legend: page });
const LEGEND = '<list>\n<li> Yes: the tool does it.\n<li> Partly: it needs more.\n<li> No: no way.\n</list>\n';
const withCode = GOOD.replace('pdf: { grade: partly, reason: "You export to LaTeX, and LaTeX makes the PDF.", works: ww-pdf, not-planned: "making a PDF without LaTeX" }',
  'pdf: { grade: no, reason: "Not built yet.", works: ww-code, planned: [39] }');

test('each planned issue is linked from the row of "What Works Today" that the cell names (review 2)', () => {
  assert.equal(typeof generator.whatWorksIssues, 'function', 'the issues each row links are read from the page');
  assert.deepEqual([...issuesOf(WHAT_WORKS).get('ww-code')], [39]);
  assert.deepEqual(checked(withCode), []);
  assert.ok(checked(withCode.replace('planned: [39]', 'planned: [39, 40]')).includes('Enscribe, "pdf": "What Works Today", row ww-code, links no issue #40'));
  assert.ok(checked(withCode.replace('planned: [39]', 'planned: [39, 39]')).includes('Enscribe, "pdf": the issue #39 is named twice'));
});

test('planned on another tool\'s cell is named (review 6)', () => {
  const p = checked(GOOD.replace('pdf: { grade: no, reason: "Its docs show no way.",', 'pdf: { grade: no, planned: [5], reason: "Its docs show no way.",'));
  assert.ok(p.includes('Alpha, "pdf": only an Enscribe cell says what is planned'), JSON.stringify(p));
  const q = checked(GOOD.replace('pdf: { grade: no, reason: "Its docs show no way.",', 'pdf: { grade: no, not-planned: "a PDF", reason: "Its docs show no way.",'));
  assert.ok(q.includes('Alpha, "pdf": only an Enscribe cell says what is planned'), JSON.stringify(q));
});

test('the marks: three, no two alike, none that ends or changes a tag, none ? (review 4); a long word is no problem (reply 21)', () => {
  const marks = (m) => checked(GOOD.replace('marks: { yes: "Yes", partly: "Partly", no: "No" }', `marks: ${m}`), m.includes('Teilweise') ? LEGEND.replace('Partly:', 'Teilweise:') : LEGEND);
  assert.ok(marks('{ yes: "Yes", partly: "Yes", no: "No" }').includes('the marks for yes and partly are alike: Yes'));
  assert.ok(marks('{ yes: "Yes", partly: "  ", no: "No" }').includes('the mark for partly is blank'));
  // The limit of three characters protected a column that stays narrow; the pictures hold that now, not a count.
  assert.deepEqual(marks('{ yes: "Yes", partly: "Teilweise", no: "No" }'), [], 'a word of any length is no problem');
  assert.ok(marks('{ yes: "Yes", partly: "Partly\\\\", no: "No" }').some((w) => w.startsWith('the mark for partly holds a character that would end or change its tag')));
  assert.ok(marks('{ yes: "Yes", partly: "`", no: "No" }').some((w) => w.startsWith('the mark for partly holds a character that would end or change its tag')));
  assert.ok(marks('{ yes: "Yes", partly: "?", no: "No" }').includes('the mark for partly is ?, the sign for a grade the table does not know'));
  assert.ok(marks('{ yes: "Yes", partly: "a,b", no: "No" }').every((w) => !w.startsWith('the mark for partly')), 'a comma is quoted as CSV quotes it: no problem');
});

test('the page\'s legend begins each grade\'s line with that grade\'s mark (review 1)', () => {
  assert.deepEqual(checked(GOOD), []);
  assert.ok(checked(GOOD, LEGEND.replace('<li> Partly:', '<li> Half:')).includes('the legend has no line that begins with the mark for partly and a colon: Partly:'));
  assert.ok(checked(GOOD, LEGEND.replace('<li> Partly:', '<li> partly:')).includes('the legend has no line that begins with the mark for partly and a colon: Partly:'), 'one capital');
});

test('the region, rendered by the engine: its CSV reads back row by row, its notes stand in the box, and each link lands (review 5)', () => {
  const page = `<meta type=article>\n<title | C>\n</meta>\n\n${regionOf(readComparison(GOOD), ADDRESSES)}`;
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: '/x/compare.emd', value: page })));
  const box = html.slice(html.indexOf('<figure id="mp:comparison"'), html.indexOf('</figure>', html.indexOf('<figure id="mp:comparison"')));
  const rows = [...box.matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((m) => (m[1].match(/<t[hd][ >]/g) ?? []).length);
  assert.deepEqual([...new Set(rows)], [4], `every row has its four cells: ${rows}`);
  assert.equal((box.match(/<note-list\b/g) ?? []).length, 1, 'one list of notes, in the box');
  // The tables of reasons, in CSV too (reply 19): each row reads back as its three cells, one row for each tool.
  const reasons = html.slice(html.indexOf('</figure>', html.indexOf('<figure id="mp:comparison"')), html.indexOf('</article-body>'));
  const tables = [...reasons.matchAll(/<table>([\s\S]*?)<\/table>/g)].map((m) => [...m[1].matchAll(/<tr>([\s\S]*?)<\/tr>/g)].map((r) => (r[1].match(/<t[hd][ >]/g) ?? []).length));
  assert.deepEqual(tables, [[3, 3, 3, 3], [3, 3, 3, 3]], 'two needs, each with a heading row and three tools');
  assert.match(reasons, /<td>You export to LaTeX, and LaTeX makes the PDF\. Not planned: making a PDF without LaTeX\. See <a /);
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]));
  const body = html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'));   // not the page's own scripts
  for (const [, target] of body.matchAll(/ href="#([^"]+)"/g)) assert.ok(ids.has(target), `#${target} lands`);
});

test('an id that is not small letters, digits and hyphens is named (review A1)', () => {
  named(GOOD.replace('id: pdf', 'id: "a b>c"'), 'the need "a b>c": an id is small letters, digits and hyphens');
});

test('row words or a heading that hold a bar, < or > are named; a source that holds one, or a space, is no web address (review A2)', () => {
  named(GOOD.replace('row: PDF', 'row: "A > B"'), 'the need "pdf": its row words hold |, < or >');
  named(GOOD.replace('heading: A PDF as output', 'heading: "A | PDF"'), 'the need "pdf": its heading holds |, < or >');
  named(GOOD.replace('https://beta.example/pdf', 'https://beta.example/a>b?q=1'), 'Beta, "pdf": the source "https://beta.example/a>b?q=1" is not a web address');
});

test('two needs with one id, and two tools with one name, are named (review A4, A5)', () => {
  named(GOOD.replace('  - id: pdf\n', '  - id: plain-text\n'), 'the need "plain-text" is listed twice');
  named(GOOD.replace('  - name: Beta\n', '  - name: Alpha\n'), 'the tool "Alpha" is listed twice');
});

test('a date that is no day of the calendar is named (review A6)', () => {
  named(GOOD.replace('"2026-12-20"', '"2026-02-30"'), 'Beta, "pdf": the date "2026-02-30" is not a date such as 2026-12-22');
  named(GOOD.replace('"2026-12-20"', '"2026-13-45"'), 'Beta, "pdf": the date "2026-13-45" is not a date such as 2026-12-22');
});

test('a cell for a need the file does not list is named, and does not move the dates (review A7)', () => {
  const extra = GOOD.replace('      pdf: { grade: no,', '      gone: { grade: yes, reason: "Old.", source: "https://alpha.example/old", read: "2019-01-01" }\n      pdf: { grade: no,');
  named(extra, 'Alpha has a cell for "gone", which is no need of the file');
  assert.deepEqual(readDates(readComparison(extra)), { earliest: '2026-12-18', latest: '2026-12-22' });
});

test('a word that every object has, such as constructor, is not a grade (review A8)', () => {
  named(GOOD.replace('grade: no, reason: "Its docs show no way."', 'grade: constructor, reason: "Its docs show no way."'), 'Alpha, "pdf": the grade "constructor" is not yes, partly or no');
});

test('a file with no needs, or no tool beside Enscribe, and a tool with no name or no version, are named (review A9, A10)', () => {
  named(GOOD.replace('needs:', 'need:'), 'the file lists no needs');
  named(GOOD.slice(0, GOOD.indexOf('  - name: Alpha')), 'the file has no tool beside Enscribe');
  named(GOOD.replace('    version: beta 2.3\n', ''), 'the tool "Beta" has no version');
  named(GOOD.replace('  - name: Beta\n', '  - nme: Beta\n'), 'a tool has no name');
});

test('the addresses are those of the rows the page shows: none from a row in a comment, one from a row with no space after its bar, and an address held twice is named (review B2–B4)', () => {
  const page = WHAT_WORKS.replace('</table>', '|<a #ww-licence />Licence | MIT. |\n| <a #ww-pdf />PDF again | Twice. |\n</table>\n\n<!--\n| <a #ww-ghost />Ghost | Not a row. |\n-->\n');
  const rows = whatWorksRows(page);
  assert.deepEqual(rows.map(([id]) => id), ['ww-source-file', 'ww-pdf', 'ww-code', 'ww-licence', 'ww-pdf']);
  assert.equal(whatWorksAddresses(page).has('ww-ghost'), false, 'a row inside a comment is no row');
});

test('each mark says whose mark it is, for a reader who hears the page, and its word alone says the grade (review E5; review of comparison-words)', () => {
  assert.match(regionOf(readComparison(GOOD)), /"<a href=#cmp-pdf title=""Beta"" \| Yes>"/);
});

test('a stale page is told with its first difference (review A11)', () => {
  assert.equal(firstDifference('a\nb\nc\n', 'a\nB\nc\n'), 'line 2: the script writes "b", and the page holds "B"');
  assert.equal(firstDifference('a\n', 'a\n'), null);
});

let failed = 0;
for (const [name, fn] of CASES) {
  try { fn(); console.log(`PASS: ${name}`); }
  catch (err) { failed++; console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
}
if (failed) { console.log(`gen-comparison: ${failed} of ${CASES.length} cases failed`); process.exit(1); }
console.log(`gen-comparison: all ${CASES.length} cases hold`);
