// A link to a place (notes/specs/spec-internal-links.md, "A link to a place"; design-link-to-place-1.md, accepted in
// reply 16 to session 41). `<a page#place>` is a place on another page of a website; `<a href=#place>` a place on this
// page, or on the page that holds it. One rule for both: a link to a place that is not there is said, once a link.
//
// This file holds the engine's part: the marker the link handler writes, the places the address pass learns, and the
// warning of a lone document, which has only its own places. The website's and the book's parts are in the cli tests.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, buildLiveBook, renderLiveChapterView, resolveRoute } from '../src/interpreter/index.js';
import * as keys from '../src/core/file-data-keys.js';
import { siteOwnerOf, sitePlacesOf } from '../src/master-document/cross-page-links.js';

// Loaded in run(), so that what is not there yet fails its own cases, not the whole suite.
let pagePlaceOf = () => { throw new Error('handlers/a.js has no pagePlaceOf'); };

const HEAD = '<meta type=article>\n<title | Places>\n</meta>\n\n';

function render(body, head = HEAD) {
  const proc = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ path: '/x/places.emd', value: head + body });
  const tree = proc.runSync(proc.parse(file), file);
  const html = String(proc.stringify(tree, file));
  const main = html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'));
  return { file, main, said: file.messages.filter((m) => m.ruleId === 'place-missing').map((m) => m.reason) };
}

/** The run's places: each chapter's, by its address. */
const placesOf = (file) => {
  const places = file.data[keys.ENSCRIBE_PLACES];
  assert.ok(keys.ENSCRIBE_PLACES && places instanceof Map, `the run's places are a Map of each chapter's places: ${places}`);
  return places;
};
const allPlaces = (file) => new Map([...placesOf(file).values()].flatMap((held) => [...held]));

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('a page and a place, written together, are read as the page and the place', () => {
  assert.deepEqual(pagePlaceOf('install#sec:windows'), { slug: 'install', place: 'sec:windows' });
  assert.deepEqual(pagePlaceOf('install'), { slug: 'install', place: null });
  assert.deepEqual(pagePlaceOf('install#'), { slug: 'install', place: null }, '`#` alone is the page\'s top: the page');
  for (const href of ['#sec:windows', 'https://x.org/a#b', 'a.html#b', '#']) assert.equal(pagePlaceOf(href), null, href);
});

test('the link handler writes the page and the place as its marker, for the website\'s builder', () => {
  const { main } = render('See <a install#sec:windows | the Windows steps>.\n');
  assert.match(main, /<a data-page-slug="install" data-page-place="sec:windows">the Windows steps<\/a>/, main);
});

test('the places of a page are its ids, a table row\'s anchor too, and its headings\' addresses', () => {
  const { file } = render('<# #sec:methods | Methods #>\n\nWords.\n\n<# The results #>\n\n| a | b |\n|---|---|\n| <a #row-one />One | 1 |\n\n<figure #fig:map src=x.png | A map.>\n');
  const places = allPlaces(file);
  for (const p of ['sec:methods', 'row-one', 'sec:the-results', 'fig:map']) assert.ok(places.has(p), `${p}: ${JSON.stringify([...places])}`);
  assert.deepEqual([places.get('sec:methods'), places.get('row-one'), places.get('sec:the-results')], ['id', 'id', 'address'],
    'each place says whether its author wrote it or Enscribe made it from a heading\'s words');
  assert.deepEqual([...placesOf(file).keys()], [null], 'an article has no chapters: its places stand under null');
});

test('a book\'s places stand under the address of the chapter that holds them', () => {
  const { file } = render('<chapter | One>\n\nWords.\n\n<chapter | Two>\n\n<# #sec:deep | Deep #>\n\nWords.\n', '<meta type=book title=B />\n\n');
  const byChapter = placesOf(file);
  const two = [...byChapter].find(([, set]) => set.has('sec:deep'));
  assert.ok(two, JSON.stringify([...byChapter].map(([k, s]) => [k, [...s.keys()]])));
  assert.ok(two[0] && two[1].has(two[0]), `the chapter's own address is its place, and its key: ${two[0]}`);
});

test('a lone document: a link to a place it holds says nothing; each link to a place it does not hold, one warning', () => {
  const held = render('<# #sec:start | Start #>\n\nGo to <a href=#sec:start | the start>, <a href=# | the top> and <a href=#top | the top>.\n');
  assert.deepEqual(held.said, [], '# and #top are the page\'s top in every browser');
  const missing = render('<# #sec:start | Start #>\n\nGo to <a href=#sec:nowhere | nowhere>, twice: <a href=#sec:nowhere | again>.\n');
  assert.equal(missing.said.length, 2, `one a link, as a cross-reference to a missing target: ${JSON.stringify(missing.said)}`);
  assert.match(missing.said[0], /the link to `#sec:nowhere` finds no such place/);
  assert.match(missing.main, /href="#sec:nowhere"/, 'the link stays as written');
});

test('a live book: a link to a place in another chapter goes to that chapter\'s route, and an address with the place opens it', () => {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ path: '/x/book.emd', value: '<meta type=book title=B />\n\n<chapter | One>\n\nSee <a href=#row-two | the second row>.\n\n<chapter | Two>\n\n| What | Today |\n|---|---|\n| <a #row-two />Two | Works. |\n' });
  const model = buildLiveBook({ numbered: proc.runSync(proc.parse(file), file), file });
  const two = model.parts.findIndex((p) => p.clean === 'Two');
  assert.match(renderLiveChapterView(model, 0, { proc, file }), new RegExp(`href="\\?chapter=${model.parts[two].stem}#row-two"`));
  assert.deepEqual(resolveRoute('', '#row-two', model), { cover: false, index: two, anchor: 'row-two' });
});

test('in a minipage, a link to a place of the box is renamed with it and lands; one to the page is checked as any link', () => {
  const r = render('<# #sec:start | Start #>\n\n<minipage #mp:t>\n<a href=#section-2 | jump to Section 2>, <a href=#sec:start | the start> and <a href=#sec:gone | gone>.\n\n<section #section-2 | Section 2>\n</minipage>\n');
  assert.match(r.main, /<a href="#mp-t-section-2">jump to Section 2<\/a>/, r.main);
  assert.match(r.main, / id="mp-t-section-2"/, 'the box renamed its id, and the link with it');
  assert.match(r.main, /<a href="#sec:start">the start<\/a>/, 'a link to a place of the page stays as written');
  assert.deepEqual(r.said.map((w) => w.match(/`#([^`]+)`/)[1]), ['sec:gone'], JSON.stringify(r.said));
});

test('the id a placed asset gives its figure is a place, and a link to it lands with no warning', () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const r = render(`<data>\n   <fig #fig:scatter png>${png}</fig>\n</data>\n\n<fig src="@fig:scatter" | A placed asset.>\n\nSee <a href=#fig:scatter | the plot>.\n`);
  assert.match(r.main, / id="fig:scatter"/, r.main);
  assert.equal(allPlaces(r.file).get('fig:scatter'), 'id', JSON.stringify([...allPlaces(r.file)]));
  assert.deepEqual(r.said, []);
});

test('a place written with its letters escaped is the same place, as a browser reads it', () => {
  const r = render('<# Café #>\n\nSee <a href=#sec:caf%C3%A9 | the café>.\n');
  assert.deepEqual(r.said, [], 'sec:café, escaped');
});

test('on a website, a page\'s own places are its own run\'s, which an editor keeps fresh; the website\'s are the other pages\'', () => {
  // Phase 1 learned that page a had no heading "Setup"; an edit has since added it, and the run of a holds it.
  const pages = new Map([['a', new Map()], ['b', new Map([['sec:setup', { owner: 'b', kind: 'address' }]])]]);
  const own = new Map([[null, new Map([['sec:setup', 'address']])]]);
  assert.equal(siteOwnerOf({ idToOwner: new Map(), site: sitePlacesOf(pages, 'a') }, own)('sec:setup'), null, 'the link stays on the page that now holds the place');
  // Phase 1 learned that page a held "Old"; an edit has since taken it away.
  const stale = new Map([['a', new Map([['sec:old', { owner: 'a', kind: 'address' }]])], ['b', new Map([['sec:old', { owner: 'b', kind: 'address' }]])]]);
  assert.equal(siteOwnerOf({ idToOwner: new Map(), site: sitePlacesOf(stale, 'a') }, new Map([[null, new Map()]]))('sec:old'), 'b', 'a place this page no longer holds goes to the page that holds it');
});

// ── A link to a page off a website (#917; reply 18 to session 41: it warns, and leaves its words) ──────────────

const offWebsite = (r) => r.file.messages.filter((m) => m.ruleId === 'page-off-website').map((m) => m.reason);

test('off a website, each link to a page by its name says once that it goes nowhere, and keeps its words (#917)', () => {
  const r = render('See <a install | the install page> and <a install#sec:windows | the Windows steps>.\n');
  const said = offWebsite(r);
  assert.equal(said.length, 2, JSON.stringify(r.file.messages.map((m) => m.reason)));
  assert.match(said[0], /the link to the page `install` goes nowhere: a page has a name only on a website/);
  assert.deepEqual(r.said, [], 'not as a missing place: there is no page to look in');
  assert.match(r.main, />the install page<\/a>/, 'its words stay');
  assert.match(r.main, />the Windows steps<\/a>/);
});

test('off a website, a page link with no words shows its address as written (#917)', () => {
  const r = render('See <a install> and <a install#sec:windows>.\n');
  assert.match(r.main, />install<\/a>/, r.main);
  assert.match(r.main, />install#sec:windows<\/a>/, r.main);
});

test('a website\'s page, whose builder gives the run its page resolver, says nothing of its page links (#917)', () => {
  const proc = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ path: '/x/places.emd', value: HEAD + 'See <a install | the install page> and <a install>.\n',
    data: { [keys.ENSCRIBE_PAGE_LINK_RESOLVER]: (slug, { empty }) => ({ href: `../${slug}/`, label: empty ? 'Install' : undefined }) } });
  const html = String(proc.stringify(proc.runSync(proc.parse(file), file), file));
  assert.deepEqual(file.messages.filter((m) => m.ruleId === 'page-off-website'), []);
  assert.match(html, /<a href="\.\.\/install\/">the install page<\/a>/);
  assert.match(html, /<a href="\.\.\/install\/">Install<\/a>/, 'a link with no words takes its page\'s title, as before');
});

test('a cross-reference keeps its own warning and is not counted here', () => {
  const r = render('See <xref @fig:none>.\n');
  assert.deepEqual(r.said, []);
});

export async function run() {
  const a = await import('../src/interpreter/handlers/a.js');
  if (a.pagePlaceOf) pagePlaceOf = a.pagePlaceOf;
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`place-links: ${failed.length} of ${CASES.length} cases failed`);
}
