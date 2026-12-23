// A link to a place, on a website and in a book (notes/specs/spec-internal-links.md, "A link to a place"; website.md,
// "Places"; master-document.md; reply 16 to session 41). The same link lands wherever its place is, and a link to a
// place that is not there is said, the link still going to its page. The engine says it, on the page's own messages.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages } from '@enscribejs/enscribe';
import { buildStaticWebsite } from '../src/static-website.js';

const master = (nav) => `<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n${nav}\n</nav>\n`;
const art = (slug, title, body) => `<meta type=article slug=${slug}>\n<title|${title}>\n</meta>\n\n${body}\n`;
const placeMissing = (messages) => messages.filter((m) => m.ruleId === 'place-missing').map((m) => m.reason);

function site(a, b) {
  const d = mkdtempSync(join(tmpdir(), 'enscribe-places-'));
  writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Page A>\n<item src="b" | Page B>'));
  writeFileSync(join(d, 'a.emd'), art('a', 'Page A', a));
  writeFileSync(join(d, 'b.emd'), art('b', 'Page B', b));
  const messages = [];
  const built = buildStaticWebsite({
    masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '',
    diagnostics: { report: (file) => messages.push(...file.messages) },
  });
  const pageA = String(built.pages.get('index.html') ?? '');
  const body = pageA.slice(pageA.indexOf('<article-body'), pageA.indexOf('</article-body>'));
  return { body, said: placeMissing(messages), built };
}

const B = '<# #sec:install | Installing #>\n\nWords.\n\n| What | Today |\n|---|---|\n| <a #row-pdf />PDF | Works. |\n\n<# Here #>\n\nAlso here.';

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('<a page#place> goes to the page and lands on the place; nothing is said', () => {
  const r = site('<# #sec:start | Start #>\n\nSee <a b#sec:install | installing> and <a b#row-pdf | the PDF row>.', B);
  assert.match(r.body, /<a href="b\/#sec:install">installing<\/a>/, r.body);
  assert.match(r.body, /<a href="b\/#row-pdf">the PDF row<\/a>/, r.body);
  assert.deepEqual(r.said, []);
});

test('<a page#place> to a place the page does not hold: the link goes to the page, and one warning says so', () => {
  const r = site('See <a b#sec:nowhere | nowhere>.', B);
  assert.match(r.body, /<a href="b\/#sec:nowhere">nowhere<\/a>/, r.body);
  assert.equal(r.said.length, 1, JSON.stringify(r.said));
  assert.match(r.said[0], /the link to `#sec:nowhere` \(on the page `b`\) finds no such place/);
});

test('<a href=#place> to a place another page holds goes to that page, a table row\'s anchor too', () => {
  const r = site('See <a href=#row-pdf | the PDF row> and <a href=#sec:install | installing>.', B);
  assert.match(r.body, /href="b\/#row-pdf"/, r.body);
  assert.match(r.body, /href="b\/#sec:install"/, r.body);
  assert.deepEqual(r.said, []);
});

test('<a href=#place> to a place this page holds stays here, though another page has a place of that name', () => {
  const r = site('<# Here #>\n\nSee <a href=#sec:here | here>.', B);
  assert.match(r.body, /<a href="#sec:here">here<\/a>/, r.body);
  assert.deepEqual(r.said, []);
});

test('an id another page\'s author wrote outranks an address this page made from a heading\'s words', () => {
  const r = site('<# Install #>\n\nSee <a href=#sec:install | installing>.', B);
  assert.match(r.body, /<a href="b\/#sec:install">installing<\/a>/, r.body);
});

test('an id this page\'s author wrote keeps its links and references here, though a later page\'s author wrote it too', () => {
  const r = site('<# #sec:install | Installing here #>\n\nSee <a href=#sec:install | installing> and <xref @sec:install>.', B);
  assert.match(r.body, /<a href="#sec:install">installing<\/a>/, r.body);
  assert.match(r.body, /<a [^>]*href="#sec:install"[^>]*class="xref"|<a class="xref" href="#sec:install"/, r.body);
});

test('<a href=#place> to a place no page holds: one warning, in the same words as for a place another page lacks', () => {
  const r = site('See <a href=#sec:nowhere | nowhere>.', B);
  assert.match(r.body, /href="#sec:nowhere"/, r.body);
  assert.equal(r.said.length, 1, JSON.stringify(r.said));
  assert.match(r.said[0], /the link to `#sec:nowhere` finds no such place/);
});

test('the site\'s references, which a built page\'s editor reads, hold each page\'s places', () => {
  const r = site('Words.', B);
  const places = r.built.site.references.places;
  assert.deepEqual([places?.b?.['row-pdf'], places?.b?.['sec:here']], [{ owner: 'b', kind: 'id' }, { owner: 'b', kind: 'address' }], JSON.stringify(places));
});

// A website that holds a book: the book is one page of the website, its chapters together (spec-internal-links.md,
// "Where it lands"; the review's finding 3).
function siteWithBook() {
  const d = mkdtempSync(join(tmpdir(), 'enscribe-places-book-'));
  writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Page A>\n<item src="guide" | Guide>\n<item src="setup" | Setup>'));
  writeFileSync(join(d, 'a.emd'), art('a', 'Page A', 'See <a guide#sec:deep | the deep part>, <a href=#front-word | the word before the chapters> and <a guide#front-word | it again>.'));
  writeFileSync(join(d, 'guide.emd'), '<meta type=book slug=guide>\n<title | Guide>\n</meta>\n\nBefore the chapters: <a #front-word />a word.\n\n<chapter | One>\n\nSee <a href=#sec:install | installing>.\n\n<chapter | Two>\n\n<# Install #>\n\nSee <a href=#sec:install | installing here>.\n\n<# #sec:deep | Deep #>\n\nWords.\n');
  writeFileSync(join(d, 'setup.emd'), art('setup', 'Setup', '<# #sec:install | Installing #>\n\nOn the setup page.'));
  const messages = [];
  const built = buildStaticWebsite({
    masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '',
    diagnostics: { report: (file) => messages.push(...file.messages) },
  });
  const linkOf = (page, words) => String(built.pages.get(page) ?? '').match(new RegExp(`<a href="([^"]*)">${words}</a>`))?.[1];
  return { built, linkOf, said: placeMissing(messages) };
}

test('a website\'s book: <a page#place> and <a href=#place> reach the chapter page, or the cover, that holds the place', () => {
  const { built, linkOf, said } = siteWithBook();
  assert.ok(built.pages.has('guide/two.html') && built.pages.has('guide/index.html'), [...built.pages.keys()].join(' '));
  assert.equal(linkOf('index.html', 'the deep part'), 'guide/two.html#sec:deep');
  assert.equal(linkOf('index.html', 'the word before the chapters'), 'guide/index.html#front-word');
  assert.equal(linkOf('index.html', 'it again'), 'guide/index.html#front-word');
  assert.deepEqual(said, []);
});

test('a website\'s book is one page of it: an address the book made gives way to an id another page\'s author wrote, from every chapter alike', () => {
  const { linkOf } = siteWithBook();
  assert.equal(linkOf('guide/one.html', 'installing'), '../setup/#sec:install', 'from chapter one');
  assert.equal(linkOf('guide/two.html', 'installing here'), '../setup/#sec:install', 'from chapter two, which holds the address');
});

// A book: the same link lands on the same place built as one page and cut into pages (reply 16, condition 4).
const BOOK = '<meta type=book title=B />\n\n<chapter | One>\n\nSee <a href=#fig:map | the map>, <a href=#row-two | the second row> and <a href=#nowhere | nowhere>.\n\nA note.<note | One\'s note.>\n\n' +
  '<chapter | Two>\n\n<figure #fig:map src=x.png | A map.>\n\n| What | Today |\n|---|---|\n| <a #row-two />Two | Works. |\n\nA note.<note | Two\'s note.>\n';

test('a book built as one page: every link to a place in another chapter stays on the page, where the place is', () => {
  const proc = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ path: '/x/book.emd', value: BOOK });
  const html = String(proc.stringify(proc.runSync(proc.parse(file), file), file));
  for (const p of ['fig:map', 'row-two']) {
    assert.match(html, new RegExp(`href="#${p}"`), p);
    assert.match(html, new RegExp(` id="${p}"`), p);
  }
  assert.equal(placeMissing(file.messages).length, 1, JSON.stringify(placeMissing(file.messages)));
});

test('a book cut into pages: the same links go to the chapter page that holds each place; a note stays in its chapter', () => {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ path: '/x/book.emd', value: BOOK });
  const numbered = proc.runSync(proc.parse(file), file);
  const pages = publishBookPages({ numbered, file, proc, defaultCss: '' });
  const [twoName] = [...pages].find(([, html]) => html.includes(' id="fig:map"')) ?? [];
  const [, one] = [...pages].find(([, html]) => html.includes('the second row')) ?? [];
  assert.ok(twoName && one, [...pages.keys()].join(' '));
  assert.match(one, new RegExp(`href="${twoName}#fig:map"`), 'a figure in another chapter');
  assert.match(one, new RegExp(`href="${twoName}#row-two"`), 'a table row\'s anchor in another chapter');
  assert.match(one, /href="#nowhere"/, 'a place no chapter holds: the link stays as written');
  for (const [name, html] of pages) {
    assert.doesNotMatch(html, /href="[^"#]+#note(?:ref)?-/, `${name}: a note's link, and its way back, stay in its chapter`);
  }
  for (const [name, html] of pages) {
    for (const [, id] of html.matchAll(/href="#(note(?:ref)?-\d+)"/g)) assert.match(html, new RegExp(` id="${id}"`), `${name}: #${id} is on its own page`);
  }
  assert.equal([...pages.values()].filter((html) => /href="#note-\d+"/.test(html)).length, 2, 'each chapter links its own note');
  assert.equal(placeMissing(file.messages).length, 1, JSON.stringify(placeMissing(file.messages)));
});

export async function run_tests() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { await fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`place-links (cli): ${failed.length} of ${CASES.length} cases failed`);
}
