// Tests of the comparison page's generator and check (notes/specs/documentation.md, "The comparison page"; reply 14 to
// session 41). The data file holds the cells; the script writes the page's generated part from it, and checks it.
// Every input here is written for this test.

import assert from 'node:assert/strict';
import {
  readComparison, problemsOf, whatWorksAddresses, regionOf, readDates, staleCells, withRegion, BEGIN, END,
} from './gen-comparison.mjs';

const WHAT_WORKS = `<meta type=article slug=what-works>
<title | What Works Today>
</meta>

<table md -numbered>
| What | Today |
|---|---|
| <a #ww-source-file />A source file and one command | Works. |
| <a #ww-pdf />PDF | Enscribe does not make a PDF itself. |
</table>
`;

const GOOD = `needs:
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
      pdf: { grade: partly, reason: "You export to LaTeX, and LaTeX makes the PDF.", works: ww-pdf }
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
  assert.deepEqual([...ADDRESSES].sort(), [['ww-pdf', 'PDF'], ['ww-source-file', 'A source file and one command']]);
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

test('the main table: a mark in each cell, linked to its need\'s reasons, Enscribe first, and the ✓ marks counted', () => {
  const region = regionOf(readComparison(GOOD));
  assert.match(region, /\| What you need \| Enscribe \| Alpha \| Beta \|/);
  assert.match(region, /\| <a href=#cmp-plain-text \\\| Plain text> \| <a href=#cmp-plain-text \\\| ✓> \| <a href=#cmp-plain-text \\\| ✓> \| <a href=#cmp-plain-text \\\| ◐> \|/);
  assert.match(region, /\| <a href=#cmp-pdf \\\| PDF> \| <a href=#cmp-pdf \\\| ◐> \| <a href=#cmp-pdf \\\| ✗> \| <a href=#cmp-pdf \\\| ✓> \|/);
  assert.match(region, /\| Number of ✓ \| 1 \| 1 \| 1 \|/, 'counted, not typed');
  assert.doesNotMatch(region, /<note\b/, 'no cell holds a note');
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
  assert.match(region, /\| Tool \| Grade \| Why, and where we read it \|/);
  assert.match(region, /\| Alpha \| Yes \| You write \.alpha files\. <a https:\/\/alpha\.example\/docs\/text \\\| Its documentation>, read 18 December 2026\. \|/);
  assert.match(region, /\| Beta \| Partly \| Its text format is marked beta\./);
  assert.match(region, /\| Enscribe \| Partly \| You export to LaTeX, and LaTeX makes the PDF\. See <a what-works \\\| What Works Today>, row “PDF”\. \|/);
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

let failed = 0;
for (const [name, fn] of CASES) {
  try { fn(); console.log(`PASS: ${name}`); }
  catch (err) { failed++; console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
}
if (failed) { console.log(`gen-comparison: ${failed} of ${CASES.length} cases failed`); process.exit(1); }
console.log(`gen-comparison: all ${CASES.length} cases hold`);
