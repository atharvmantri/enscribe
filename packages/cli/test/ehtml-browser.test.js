// The eHTML library in Chrome (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go"; first eHTML slice,
// test 1; reply 5, conditions c and d).
//
// tea.html, with the engine's bundle and the library loaded, is set beside the page `enscribe build tea.emd` makes,
// in a real browser:
//
//   1. the words shown are the same: each page's words as the browser shows them, through every compartment and
//      slot, hidden parts left out, compared word by word;
//   2. each link of the library's page reaches an element of the page, and the two pages hold the same links. A
//      note's link back to its marker is the one exception, said below with its reason;
//   c. the page's own tags are the file's: the root, as the library leaves it, with the children Enscribe marked
//      `data-emd-added` taken out, is the root the browser reads from the file;
//   d. a message names the tag as the author wrote it and hands the element itself to the console: tea-typo.html's
//      reference to `fig:cpu` gives one warning, whose second argument is that `<emd-xref>`.
//
// The root's name, and every other, comes from the vocabulary. The test asks the one rule (browserToUse, #874) and
// skips with one line on a computer with no browser.

import assert from 'node:assert/strict';
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOCABULARY } from '@enscribejs/ehtml';
import { browserToUse, openBrowser } from './delivery-browser.mjs';
import { buildEngineFromTree, ENGINE_BUNDLE } from '../../enscribe/test/engine-bundle.mjs';
import { run as cli } from '../src/cli.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const EHTML = join(HERE, '..', '..', 'enscribe', 'test', 'ehtml-examples');
const DEFAULT_CSS = join(HERE, '..', '..', 'enscribe', 'src', 'interpreter', 'assets', 'default.css');
const KATEX_DIST = dirname(createRequire(join(HERE, '..', '..', 'enscribe', 'package.json')).resolve('katex/dist/katex.min.css'));

// A note's link back to its marker: the marker is in the note's compartment, and a link reaches no element inside a
// compartment (ehtml-spelling.md, "In two list tags"), so on the library's page the link reaches nothing.
const UNREACHED = [[/^#noteref-/, 'a note\'s link back to its marker, which stands in the note\'s compartment']];

/** tea.html, or another example, with the engine and the library loaded after its document. */
function withLibrary(name) {
  const page = readFileSync(join(EHTML, name), 'utf8');
  const load = [
    '<script>window.warned = []; const warn = console.warn; console.warn = (...args) => { window.warned.push(args); warn(...args); };</script>',
    '<script src="enscribe.browser.global.js"></script>',
    '<script>window.emd = enscribe.defineElements({ stylesheet: "default.css", katexCss: "katex/katex.min.css" });</script>',
  ].join('\n');
  return page.replace('</body>', `${load}\n</body>`);
}

/** In the page: a root's words as the browser shows them, through compartments and slots. */
function wordsShown(selector) {
  const shown = (node) => {
    if (node.nodeType === Node.TEXT_NODE) return node.data;
    if (node.nodeType === Node.ELEMENT_NODE) {
      if (['style', 'script', 'link', 'template'].includes(node.localName)) return '';
      if (getComputedStyle(node).display === 'none') return '';
      if (node.localName === 'slot') return ` ${node.assignedNodes({ flatten: true }).map(shown).join('')} `;
      const kids = node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes;
      return ` ${[...kids].map(shown).join('')} `;
    }
    return '';
  };
  return shown(document.querySelector(selector)).replace(/\s+/g, ' ').trim();
}

/** In the page: every link to a place in the page, through compartments, and whether it reaches an element. */
function linksShown(selector) {
  const links = [];
  const walk = (node) => {
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (node.localName === 'a' && node.getAttribute('href')?.startsWith('#')) {
      const href = node.getAttribute('href');
      links.push({ href, reaches: Boolean(document.getElementById(decodeURIComponent(href.slice(1)))) });
    }
    if (node.localName === 'slot') { node.assignedNodes({ flatten: true }).forEach(walk); return; }
    [...(node.shadowRoot ? node.shadowRoot.childNodes : node.childNodes)].forEach(walk);
  };
  walk(document.querySelector(selector));
  return links;
}

function serve(dir) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2' };
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    let bytes;
    try {
      bytes = readFileSync(join(dir, path));
    } catch {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(bytes);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

export async function run_tests() {
  // Skipped by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).
  const use = await browserToUse();
  if (!use) {
    console.log('SKIP: the eHTML library on tea.html in a browser, against the page built from tea.emd — no headless browser driver importable, or no browser for it.');
    return;
  }
  buildEngineFromTree('ehtml-browser');
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-ehtml-browser-'));
  let browser;
  let server;
  try {
    copyFileSync(join(EHTML, 'cup.png'), join(dir, 'cup.png'));
    copyFileSync(ENGINE_BUNDLE, join(dir, 'enscribe.browser.global.js'));
    copyFileSync(DEFAULT_CSS, join(dir, 'default.css'));
    cpSync(KATEX_DIST, join(dir, 'katex'), { recursive: true });
    writeFileSync(join(dir, 'library.html'), withLibrary('tea.html'));
    writeFileSync(join(dir, 'typo.html'), withLibrary('tea-typo.html'));
    const built = cli(['build', join(EHTML, 'tea.emd'), '-o', join(dir, 'built.html'), '--quiet'], { stdout: { write() {} }, stderr: { write() {} } });
    assert.equal(built, 0, 'enscribe build tea.emd');

    server = await serve(dir);
    const base = `http://127.0.0.1:${server.address().port}`;
    browser = await openBrowser(use.driver, use.executable);
    console.log(`  (browser: ${await browser.version()})`);
    const root = VOCABULARY.article.html_name;
    const article = VOCABULARY.article.html_output.element;

    const library = await browser.page(false);
    await library.goto(`${base}/library.html`);
    await library.eval(() => window.emd.whenRead());
    const builtPage = await browser.page(false);
    await builtPage.goto(`${base}/built.html`);

    // 1. The words shown.
    const wordsA = await library.eval(wordsShown, root);
    const wordsB = await builtPage.eval(wordsShown, article);
    if (wordsA !== wordsB) {
      const a = wordsA.split(' ');
      const b = wordsB.split(' ');
      const at = a.findIndex((w, i) => w !== b[i]);
      assert.fail(`the library's page shows other words than the built page, from word ${at}:\n  library: …${a.slice(Math.max(0, at - 8), at + 12).join(' ')}\n  built:   …${b.slice(Math.max(0, at - 8), at + 12).join(' ')}`);
    }
    console.log(`PASS: tea.html with the library shows the words the page built from tea.emd shows (${wordsA.split(' ').length} words)`);

    // 2. The links.
    const linksA = await library.eval(linksShown, root);
    const linksB = await builtPage.eval(linksShown, article);
    assert.deepEqual(linksA.map((l) => l.href).sort(), linksB.map((l) => l.href).sort(), 'the two pages hold the same links');
    const listed = (href) => UNREACHED.find(([pattern]) => pattern.test(href));
    const unreached = linksA.filter((l) => !l.reaches && !listed(l.href)).map((l) => l.href);
    assert.deepEqual(unreached, [], `links of the library's page that reach no element: ${unreached.join(', ')}`);
    const excused = linksA.filter((l) => !l.reaches).map((l) => `${l.href} (${listed(l.href)[1]})`);
    console.log(`PASS: each of the ${linksA.length} links of the library's page reaches an element, but ${excused.length}: ${excused.join('; ') || 'none'}`);
    // Following a link scrolls to its target: the target's box comes to the top of the window, or the page scrolls as
    // far as it goes. A tag with no box of its own is scrolled to by no browser.
    await library.setViewport({ width: 760, height: 300 });
    const followed = await library.eval(async (hrefs) => {
      const out = [];
      for (const href of hrefs) {
        location.hash = '';
        window.scrollTo(0, 0);
        location.hash = href.slice(1);
        await new Promise((resolve) => setTimeout(resolve, 100));
        const top = document.getElementById(decodeURIComponent(href.slice(1))).getBoundingClientRect().top;
        const atEnd = window.scrollY + window.innerHeight >= document.scrollingElement.scrollHeight - 1;
        out.push({ href, scrolled: window.scrollY > 0 && (Math.abs(top) < 2 || atEnd) });
      }
      return out;
    }, linksA.filter((l) => l.reaches).map((l) => l.href));
    const unscrolled = followed.filter((f) => !f.scrolled).map((f) => f.href);
    assert.deepEqual(unscrolled, [], `following these links scrolls to nothing: ${unscrolled.join(', ')}`);
    console.log(`PASS: following each of the ${followed.length} links that reach an element scrolls to it`);

    // c. The page's own tags are the file's.
    const file = readFileSync(join(EHTML, 'tea.html'), 'utf8');
    const own = await library.eval((name, text) => {
      const live = document.querySelector(name).cloneNode(true);
      live.querySelectorAll('[data-emd-added]').forEach((el) => el.remove());
      const read = new DOMParser().parseFromString(text, 'text/html').querySelector(name);
      return { live: live.outerHTML, read: read.outerHTML };
    }, root, file);
    assert.equal(own.live, own.read, 'the library changed the page\'s own tags');
    const added = await library.eval((name) => document.querySelectorAll(`${name} [data-emd-added]`).length, root);
    console.log(`PASS: after the library, the page's own tags are the file's, with ${added} children marked data-emd-added taken out`);
    const warnedOnTea = await library.eval(() => window.warned.length);
    assert.equal(warnedOnTea, 0, 'tea.html gives no message');

    // d. A message names the tag and hands the element to the console.
    const typo = await browser.page(false);
    await typo.goto(`${base}/typo.html`);
    await typo.eval(() => window.emd.whenRead());
    const said = await typo.eval(() => window.warned.map(([text, el]) => ({ text: String(text), element: el instanceof Element ? el.outerHTML.slice(0, el.outerHTML.indexOf('>') + 1) : null })));
    const xref = VOCABULARY.xref.html_name;
    const aboutTypo = said.filter((m) => m.text.includes('fig:cpu'));
    assert.equal(aboutTypo.length, 1, `one warning about fig:cpu (${JSON.stringify(said)})`);
    assert.ok(aboutTypo[0].text.startsWith(`<${xref} `), `the warning names the tag as written: ${aboutTypo[0].text}`);
    assert.ok(aboutTypo[0].element?.startsWith(`<${xref} `), `the warning hands the element to the console: ${aboutTypo[0].element}`);
    console.log(`PASS: in a browser, a broken reference's message names the tag as written and hands the element to the console: "${aboutTypo[0].text}"`);
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
