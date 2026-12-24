// The citations of a document are formatted together, in the document's order (#763; interpreter.md,
// enscribeCiteResolution, "The citations are formatted together"; reply 16 to session 41: "format the citations
// together, in citing order, using citation-js's own way; build no counter beside it"). In a numbered style each work's
// number is the place where the document first cites it, as the list of references orders it. A box's citations count
// where the box stands (minipage.md, "Citations"). A book whose chapters keep lists of their own numbers each apart.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, assembleMasterDocument } from '../src/interpreter/index.js';

const LIBRARY = '<data>\n<library bibtex>\n' +
  '@article{a2001, author={Ash, Ann}, title={Ash}, journal={J}, year={2001}}\n' +
  '@article{never1, author={Birch, Bo}, title={Birch}, journal={J}, year={2002}}\n' +
  '@article{c2003, author={Cedar, Cy}, title={Cedar}, journal={J}, year={2003}}\n' +
  '</library>\n</data>\n';

const words = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const citesOf = (html) => [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => words(m[1]));
// The authors in a list, in its order: "Ash A." (vancouver) or "Ash, A." (apa); a title is the same word, followed by another.
const listOf = (html) => [...html.matchAll(/<bibliography[\s\S]*?<\/bibliography>/g)].map((m) => [...words(m[0]).matchAll(/\b(Ash|Birch|Cedar),? [ABC]\b/g)].map((w) => w[1]));

function render(body, style = 'vancouver') {
  const src = `<meta type=article>\n<title | Numbers>\n</meta>\n\n<config citation-style=${style} />\n\n${body}\n\n${LIBRARY}`;
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(src));
  return { cites: citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'))), lists: listOf(html) };
}

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('in a numbered style, each citation shows its work\'s number: the place where the document first cites it', () => {
  const r = render('First <cite @c2003>, then <cite @a2001>, then both <cite @a2001; @c2003>.');
  assert.deepEqual(r.cites, ['(1)', '(2)', '(1,2)']);
  assert.deepEqual(r.lists, [['Cedar', 'Ash']], 'the list holds the works in the same order');
});

test('a citation in a box counts where the box stands, in the numbers and in the list', () => {
  const r = render('First <cite @c2003>.\n\n<minipage #mp:box>\nIn the box <cite @never1>.\n</minipage>\n\nThen <cite @a2001>, and the box\'s again <cite @never1>.');
  assert.deepEqual(r.cites, ['(1)', '(2)', '(3)', '(2)']);
  assert.deepEqual(r.lists, [['Cedar', 'Birch', 'Ash']]);
});

test('an author-date style is as before: no number, the list by name', () => {
  const r = render('First <cite @c2003>, then <cite @a2001>.', 'apa');
  assert.deepEqual(r.cites, ['(Cedar, 2003)', '(Ash, 2001)']);
  assert.deepEqual(r.lists, [['Ash', 'Cedar']]);
});

/** A book from its chapter files, rendered; the master's words stand before its chapters. */
function renderBook(children, { before = '', config = '' } = {}) {
  const chapters = Object.keys(children).map((name) => `<chapter src=${name} />`).join('\n');
  const master = `<meta type=book title=B />\n\n<config citation-style=vancouver ${config}/>\n\n${before}${chapters}\n\n${LIBRARY}`;
  const proc = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ path: 'master.emd' });
  const tree = assembleMasterDocument({ source: master, readFile: (p) => children[p], resolve: (r) => r, parse: (src) => proc.parse(src) });
  const html = String(proc.stringify(proc.runSync(tree, file), file));
  const back = html.indexOf('<book-back');
  const parts = (back === -1 ? html : html.slice(0, back)).split(/<book-part[ >]/).slice(1);
  return { parts, back: back === -1 ? '' : html.slice(back) };
}

test('a book whose chapters keep lists of their own numbers each chapter\'s works apart', () => {
  const children = {
    'c1.emd': '<meta type=book-part title="One" />\n\nCites <cite @a2001> and <cite @c2003>.\n\n<bibliography />\n',
    'c2.emd': '<meta type=book-part title="Two" />\n\nCites <cite @c2003> and <cite @never1>.\n\n<bibliography />\n',
  };
  const master = `<meta type=book title=B />\n\n<config citation-style=vancouver />\n\n<chapter src=c1.emd />\n<chapter src=c2.emd />\n\n${LIBRARY}`;
  const proc = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ path: 'master.emd' });
  const tree = assembleMasterDocument({ source: master, readFile: (p) => children[p], resolve: (r) => r, parse: (s) => proc.parse(s) });
  const html = String(proc.stringify(proc.runSync(tree, file), file));
  const parts = html.split(/<book-part[ >]/).slice(1);
  assert.equal(parts.length, 2, html.slice(0, 400));
  assert.deepEqual(citesOf(parts[0]), ['(1)', '(2)'], 'chapter one');
  assert.deepEqual(citesOf(parts[1]), ['(1)', '(2)'], 'chapter two starts again with its own list');
  assert.deepEqual(listOf(parts[1]), [['Cedar', 'Birch']]);
});

// ── What the review of the branch found (review 1): one order, recorded by the citation step, for the numbers and
// the lists alike; the citations are worded where the lists are made, after the notes move. ─────────────────────

test('a citation in a footnote counts where the note is marked, in its chapter\'s list too (review 1)', () => {
  const { parts } = renderBook({ 'c1.emd': '<meta type=book-part title="One" />\n\nText<note | see <cite @never1>> then <cite @a2001>.\n\n<bibliography />\n' });
  // The body's citation comes first in the page, the note's at the chapter's end.
  assert.deepEqual(citesOf(parts[0]), ['(2)', '(1)'], 'Birch, cited in the note, is the first work cited');
  assert.deepEqual(listOf(parts[0]), [['Birch', 'Ash']]);
});

test('a note the page collects at the book\'s end is cited there: its citation is the book\'s, not its chapter\'s (review 1)', () => {
  const { parts, back } = renderBook(
    { 'c1.emd': '<meta type=book-part title="One" />\n\nText<note | see <cite @never1>> then <cite @a2001>.\n\n<bibliography />\n' },
    { before: '<bibliography />\n\n', config: 'note-scope=document ' });
  assert.deepEqual(citesOf(parts[0]), ['(1)'], 'Ash is the first work of its chapter\'s list');
  assert.deepEqual(listOf(parts[0]), [['Ash']]);
  assert.deepEqual(citesOf(back).slice(0, 1), ['(1)'], 'Birch is the first work of the book\'s list');
  assert.deepEqual(listOf(back), [['Birch', 'Ash']]);
});

test('beside the chapters\' own lists, a citation in no chapter\'s list takes its number from the book\'s list (review 2)', () => {
  const { parts, back } = renderBook({
    'c1.emd': '<meta type=book-part title="One" />\n\nCites <cite @a2001> and <cite @never1>.\n\n<bibliography />\n',
    'c2.emd': '<meta type=book-part title="Two" />\n\nCites <cite @c2003> and <cite @a2001>.\n',
  }, { before: '<bibliography />\n\n' });
  assert.deepEqual(citesOf(parts[0]), ['(1)', '(2)'], 'chapter one, by its own list');
  assert.deepEqual(citesOf(parts[1]), ['(3)', '(1)'], 'chapter two, by the book\'s list');
  assert.deepEqual(listOf(back), [['Ash', 'Birch', 'Cedar']]);
});

test('a citation in a box\'s note counts where the note is marked (review 4)', () => {
  const r = render('First <cite @c2003>.\n\n<minipage #mp:box>\nIn the box<note | see <cite @a2001>> then <cite @never1>.\n</minipage>\n\nAfter <cite @a2001>.');
  // In the page: Cedar, the box's Birch, the box's note (Ash, at the box's foot), the last citation (Ash).
  assert.deepEqual(r.cites, ['(1)', '(3)', '(2)', '(2)']);
  assert.deepEqual(r.lists, [['Cedar', 'Ash', 'Birch']]);
});

const SMITHS = '<data>\n<library bibtex>\n' +
  '@article{sa, author={Smith, John}, title={First}, journal={J}, year={2020}}\n' +
  '@article{sb, author={Smith, John}, title={Second}, journal={J}, year={2020}}\n' +
  '@article{sc, author={Smith, Anne}, title={Third}, journal={J}, year={2019}}\n' +
  '</library>\n</data>\n';

test('an author-date style tells two works of one author and year apart in the citations, as the list does (review 5)', () => {
  const src = `<meta type=article>\n<title | Years>\n</meta>\n\nOne <cite @sa>, two <cite @sb>, three <cite @sc>.\n\n${SMITHS}`;
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(src));
  const cites = citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>')));
  assert.match(cites[0], /2020a/, cites.join(' | '));
  assert.match(cites[1], /2020b/, cites.join(' | '));
  const list = words(html.slice(html.indexOf('<bibliography'), html.indexOf('</bibliography>')));
  assert.match(list, /2020a\)?\.? First/, list);
  assert.match(list, /2020b\)?\.? Second/, list);
});

test('the citations are formatted over the data citation-js gives its other outputs, so a date reads as in the list (review 3)', () => {
  const lib = '<data>\n<library csl-json |\n[{"id": "flat", "type": "book", "title": "Flat", "author": [{"family": "Flat", "given": "Fe"}], "issued": {"date-parts": [2014, 3]}},\n' +
    ' {"id": "nul", "type": "book", "title": "Nul", "author": [{"family": "Nul", "given": "Ne"}], "issued": null},\n' +
    ' {"id": "oak", "type": "book", "title": "Oak", "author": [{"family": "Oak", "given": "Ob"}], "issued": {"date-parts": [[2010]]}}]\n>\n</data>\n';
  const src = `<meta type=article>\n<title | Dates>\n</meta>\n\nA <cite @oak>. B <cite @flat>. C <cite @nul>.\n\n${lib}`;
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(src));
  const cites = citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>')));
  assert.deepEqual(cites, ['(Oak, 2010)', '(Flat, 2014)', '(Nul, n.d.)']);
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`citation-numbering: ${failed.length} of ${CASES.length} cases failed`);
}
