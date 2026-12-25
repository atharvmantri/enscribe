// With the heading signs off, a link from another page of a website keeps the heading's address (#915, its second part;
// notes/specs/toc-and-numbering.md, "The sign that shows it"; website.md, Phase 1). The page the link lands on keeps
// the address, on the static website and on the live one, which share the site's first pass.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildStaticWebsite } from '../src/static-website.js';
import { mountLiveWebsite } from '../../enscribe/src/interpreter/browser.js';

const FILES = {
  'index.emd': '<meta type=website>\n<title | Kettle Site>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n<item src="methods" | Methods>\n<item src="guide" | Guide>\n</nav>\n',
  'home.emd': '<meta type=article slug=home>\n<title | Home>\n</meta>\n\nSee <a methods#sec:results | the results>, '
    + '<a href=#sec:water | the water> and <a guide#sec:steam | the steam>.\n',
  'methods.emd': '<meta type=article slug=methods>\n<title | Methods>\n</meta>\n\n<config heading-links=false />\n\n'
    + '<# How we boiled #>\n\nWe boiled water.\n\n<# Results #>\n\nThe water boiled.\n\n<# Water #>\n\nTap water.\n',
  // The book's "on this page" list is off: it would name every section of the chapter, and keep their addresses.
  'guide.emd': '<meta type=book slug=guide>\n<title | Guide>\n</meta>\n\n<config heading-links=false on-this-page=false />\n\n'
    + '<chapter | Boiling>\n\nWords.\n\n<# Steam #>\n\nSteam rose.\n\n<# Bubbles #>\n\nBubbles rose.\n',
};

/** The address of each heading of a page, by its words: `{ Results: 'sec:results', 'How we boiled': null }`. The page
 *  puts a heading's address on the section or chapter it heads, not on the `h2`. */
function headingIds(html) {
  const dom = new JSDOM(html);
  return Object.fromEntries([...dom.window.document.querySelectorAll('h2, h3')].map((h) => [h.textContent.trim(), h.closest('section, book-part')?.getAttribute('id') ?? null]));
}

function installDom(url) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => { if (!/Not implemented/.test(err && err.message)) throw err; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url, virtualConsole: vc });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  global.fetch = async (u) => {
    const segs = String(u).split('?')[0].split('/').filter(Boolean);
    let name = segs[segs.length - 1];
    if (name === 'index.emd' && segs.length >= 2) name = `${segs[segs.length - 2]}.emd`;
    if (!name.endsWith('.emd')) name = `${name}.emd`;
    return Object.hasOwn(FILES, name)
      ? { ok: true, status: 200, statusText: 'OK', text: async () => FILES[name] }
      : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  return { dom, orig };
}
function restoreDom(orig) {
  global.window = orig.window;
  global.document = orig.document;
  Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
  global.fetch = orig.fetch;
}
const pop = (dom, search) => { dom.window.history.pushState(null, '', search); dom.window.dispatchEvent(new dom.window.Event('popstate')); };

const failures = [];
function check(name, fn) {
  return Promise.resolve().then(fn).then(() => console.log(`  ${name}`), (e) => { failures.push(name); console.log(`  FAILED: ${name}\n    ${e.message.split('\n')[0]}`); });
}

export async function run_tests() {
  // The static website.
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-heading-address-website-'));
  for (const [name, body] of Object.entries(FILES)) writeFileSync(join(dir, name), body);
  const { pages } = buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '' });
  const methodsPath = [...pages.keys()].find((p) => /(^|\/)methods\/index\.html$/.test(p));
  const chapterPath = [...pages.keys()].find((p) => /guide\/.+\.html$/.test(p) && /Steam/.test(String(pages.get(p))));
  assert.ok(methodsPath && chapterPath, `the site has the methods page and the guide's chapter: ${[...pages.keys()].join(', ')}`);

  await check('static: a link from another page to a heading keeps its address there, and an unlinked heading has none', () => {
    const ids = headingIds(String(pages.get(methodsPath)));
    assert.equal(ids.Results, 'sec:results', `the heading the home page's link names keeps its address: ${JSON.stringify(ids)}`);
    assert.equal(ids['How we boiled'], null, `a heading no link names has no address: ${JSON.stringify(ids)}`);
  });
  await check('static: a link `#place` written on another page, which lands on this page, keeps the address too', () => {
    const ids = headingIds(String(pages.get(methodsPath)));
    assert.equal(ids.Water, 'sec:water', `the heading the home page's \`#sec:water\` lands on keeps its address: ${JSON.stringify(ids)}`);
  });
  await check('static: a link from another page to a section of a book keeps its address on the chapter\'s page', () => {
    const ids = headingIds(String(pages.get(chapterPath)));
    assert.equal(ids.Steam, 'sec:steam', `the section the home page's link names keeps its address: ${JSON.stringify(ids)}`);
    assert.equal(ids.Bubbles, null, `a section no link names has no address: ${JSON.stringify(ids)}`);
  });

  // The live website: the same pass, the same addresses.
  const { dom, orig } = installDom('https://example.com/site/');
  let methods; let chapter;
  try {
    const root = await mountLiveWebsite('#root', FILES['index.emd']);
    const content = () => root.querySelector('[data-enscribe-content]').innerHTML;
    pop(dom, '?page=methods'); methods = content();
    pop(dom, '?page=guide&chapter=boiling'); chapter = content();
  } finally {
    restoreDom(orig);
  }
  await check('live: a link from another page keeps the heading\'s address, on an article page and on a book\'s chapter', () => {
    const m = headingIds(methods);
    const c = headingIds(chapter);
    assert.equal(m.Results, 'sec:results', `the methods page: ${JSON.stringify(m)}`);
    assert.equal(m.Water, 'sec:water', `the methods page: ${JSON.stringify(m)}`);
    assert.equal(m['How we boiled'], null, `the methods page: ${JSON.stringify(m)}`);
    assert.equal(c.Steam, 'sec:steam', `the guide's chapter: ${JSON.stringify(c)}`);
  });
  assert.equal(failures.length, 0, `heading-address-website: ${failures.length} case(s) failed`);
  console.log('PASS: heading-address-website — with the signs off, a link from another page of a website keeps the heading\'s address, static and live (#915)');
}
