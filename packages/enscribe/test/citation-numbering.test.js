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

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`citation-numbering: ${failed.length} of ${CASES.length} cases failed`);
}
