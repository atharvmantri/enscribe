// The eHTML library in Chrome (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go"; first eHTML slice,
// test 1; reply 5, conditions c and d).
//
// tea.html, with the engine's bundle and the library loaded, is set beside the page `enscribe build tea.emd` makes,
// in a real browser:
//
//   1. the words shown are the same: each page's words as the browser shows them, through every compartment and
//      slot, hidden parts left out, compared word by word;
//   2. each link of the library's page reaches an element of the page, and the two pages hold the same links. A
//      note's link back to its marker reaches it too, because the marker stands in the page (ehtml-spelling.md, "In
//      the page, what a link leads to");
//   c. the page's own tags are the file's: the root, as the library leaves it, with the children Enscribe marked
//      `data-emd-added` taken out, is the root the browser reads from the file;
//   d. a message names the tag as the author wrote it and hands the element itself to the console: tea-typo.html's
//      reference to `fig:cpu` gives one warning, whose second argument is that `<emd-xref>`; and tea.html with its
//      table given the figure's id gives one warning about the id, whose second argument is the table.
//
// The built file (ehtml-spelling.md, "A built file" and "When the library runs on a built file"; built-file design
// note 1, sections 4 and 5; reply 7):
//
//   e. `enscribe build tea.html` writes the built file: the author's root, with its compartments written in. With
//      JavaScript off, it shows the words the page built from tea.emd shows, and each of its links reaches an element
//      with a box, a note's link back to its marker included;
//   f. the library on the built file takes it over: after the page has loaded, the library runs, and nothing in the
//      page or in any compartment is written again, and no element moves;
//   g. before the library runs, a file written by hand, with Enscribe's stylesheet in its head, draws none of the
//      words of a tag whose words a reader never sees as written (each tag whose file declares `html_words`), and
//      draws the others;
//   k. a page of plain HTML with one Enscribe tag and no root tag is a loose article whose root is its <body> (#934):
//      with the library, the tag gets its compartment, and the page's own HTML stays as written;
//   h. after the library has taken a page over, a change of the author's tags shows: a paragraph added to the section,
//      and a note's new words in the list of notes, on the built file and on the page the library made;
//   i. two lines load the library (ehtml-spelling.md, "Loading the library"): tea.html with Enscribe's stylesheet in its
//      head and the small file at the end of its body, in a folder that holds only a copy of the built dist/, opened
//      from the server and from disk, shows the words the page of tea.emd shows, numbers included; its head links the
//      stylesheet once, the engine comes from that dist/, and no hidden tag is drawn before it has its compartment;
//   j. a tag written with its whole name looks as the element does (packages/ehtml/SPEC.md, `html_name_whole`): an
//      <emd-p> has the box of a <p> in the same place, in a section and in a quote, last or not, before the library
//      runs, after it, and in the built file with JavaScript off.
//
// The root's name, and every other, comes from the vocabulary. The test asks the one rule (browserToUse, #874) and
// skips with one line on a computer with no browser.

import assert from 'node:assert/strict';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VOCABULARY } from '@enscribejs/ehtml';
import { browserToUse, openBrowser } from './delivery-browser.mjs';
import { buildEngineFromTree, ENGINE_BUNDLE } from '../../enscribe/test/engine-bundle.mjs';
import { run as cli } from '../src/cli.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const EHTML = join(HERE, '..', '..', 'enscribe', 'test', 'ehtml-examples');
const DEFAULT_CSS = join(HERE, '..', '..', 'enscribe', 'src', 'interpreter', 'assets', 'default.css');
const KATEX_DIST = dirname(createRequire(join(HERE, '..', '..', 'enscribe', 'package.json')).resolve('katex/dist/katex.min.css'));


/** tea.html, or another example (or a page's own text), with the engine and the library loaded after its document. */
function withLibrary(name, page = readFileSync(join(EHTML, name), 'utf8')) {
  const load = [
    '<script>window.warned = []; const warn = console.warn; console.warn = (...args) => { window.warned.push(args); warn(...args); };</script>',
    '<script src="enscribe.browser.global.js"></script>',
    '<script>window.emd = enscribe.defineElements({ stylesheet: "default.css", katexCss: "katex/katex.min.css" });</script>',
  ].join('\n');
  return page.replace('</body>', `${load}\n</body>`);
}

/**
 * A built file, with a script that waits for the page to load, notes where every element stands (through
 * compartments) and watches the page and every compartment, then runs the library and says what it changed.
 */
function withTakeover(page) {
  const script = `<script>
const everyElement = () => { const out = []; const walk = (root) => { for (const el of root.querySelectorAll('*')) { if (el.localName === 'script') continue; out.push(el); if (el.shadowRoot) walk(el.shadowRoot); } }; walk(document); return out; };
const where = () => everyElement().map((el) => { const r = el.getBoundingClientRect(); return [el.localName, r.x, r.y, r.width, r.height].join(' '); });
window.addEventListener('load', () => {
  const before = where();
  const s = document.createElement('script');
  s.src = 'enscribe.browser.global.js';
  document.body.append(s);
  // Watched from here on: the library's script is in the page already.
  const changed = [];
  const watch = (root) => new MutationObserver((records) => changed.push(...records.map((r) => r.type + ' ' + (r.target.localName ?? '#text')))).observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  watch(document.documentElement);
  for (const el of everyElement()) if (el.shadowRoot) watch(el.shadowRoot);
  const compartments = everyElement().filter((el) => el.shadowRoot).length;
  s.onload = () => {
    // The addresses the build linked: Enscribe's stylesheet beside the file, KaTeX's and the fonts' by default.
    const emd = enscribe.defineElements({ stylesheet: 'default.css' });
    window.emd = emd;
    emd.whenRead().then(() => setTimeout(() => {
      const after = where();
      window.taken = { compartments, elements: after.length, moved: after.filter((x, i) => x !== before[i]).length + Math.abs(after.length - before.length), changes: changed.length, changed: changed.slice(0, 8) };
    }, 50));
  };
});
</script>`;
  return page.replace('</body>', `${script}\n</body>`);
}

/**
 * A script for the head of a page: at each frame, until the test stops it, whether the library has read the page (its
 * root has a compartment), and which of the tags the stylesheet hides are drawn with no compartment of their own.
 */
function frameRecorder(names) {
  return `<script>
window.frames_ = [];
const hiddenNames = ${JSON.stringify(names)};
const isDrawn = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].some((x) => x.width > 0 && x.height > 0); };
const frame = () => {
  const tags = document.body ? [...document.querySelectorAll(hiddenNames.join(','))] : [];
  window.frames_.push({ read: Boolean(document.querySelector(${JSON.stringify(VOCABULARY.article.html_name)})?.shadowRoot), drawn: tags.filter((el) => !el.shadowRoot && isDrawn(el)).map((el) => el.localName) });
  if (!window.stopFrames) requestAnimationFrame(frame);
};
requestAnimationFrame(frame);
</script>`;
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

/**
 * In the page: every link to a place in the page, through compartments, whether it reaches an element, and whether that
 * element has a box.
 */
function linksShown(selector) {
  const links = [];
  const walk = (node) => {
    if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (node.localName === 'a' && node.getAttribute('href')?.startsWith('#')) {
      const href = node.getAttribute('href');
      const target = document.getElementById(decodeURIComponent(href.slice(1)));
      links.push({ href, reaches: Boolean(target), boxed: Boolean(target?.getClientRects().length) });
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
    const builtFile = cli(['build', join(EHTML, 'tea.html'), '-o', join(dir, 'tea.built.html'), '--quiet'], { stdout: { write() {} }, stderr: { write() {} } });
    assert.equal(builtFile, 0, 'enscribe build tea.html');
    writeFileSync(join(dir, 'takeover.html'), withTakeover(readFileSync(join(dir, 'tea.built.html'), 'utf8')));
    writeFileSync(join(dir, 'unread.html'), readFileSync(join(EHTML, 'tea.html'), 'utf8').replace('</head>', '<link rel="stylesheet" href="default.css">\n</head>'));
    // The two lines, in a folder of their own beside a copy of dist/ as a build leaves it (so no file at the folder's
    // top can stand in for one in dist/); before them, the test's own recorder of frames.
    mkdirSync(join(dir, 'two'));
    cpSync(dirname(ENGINE_BUNDLE), join(dir, 'two', 'dist'), { recursive: true });
    copyFileSync(join(EHTML, 'cup.png'), join(dir, 'two', 'cup.png'));
    const hiddenNames = [...new Set(Object.values(VOCABULARY).filter((entry) => entry.html_words && entry.html_name).map((entry) => entry.html_name))];
    writeFileSync(join(dir, 'two', 'two-lines.html'), readFileSync(join(EHTML, 'tea.html'), 'utf8')
      .replace('<head>', `<head>\n${frameRecorder(hiddenNames)}`)
      .replace('</head>', '<link rel="stylesheet" href="dist/default.css">\n</head>')
      .replace('</body>', '<script src="dist/enscribe-elements.js"></script>\n</body>'));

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
    // The marker stands in the page, so a theme's ordinary rule reaches it, as on a page made from the shorthand.
    const back = linksA.find((l) => /^#noteref-/.test(l.href))?.href;
    assert.ok(back, 'the library\'s page holds a note\'s link back to its marker');
    const themed = await library.eval((href) => {
      const rule = document.createElement('style');
      rule.textContent = 'sup[data-note-id] { color: rgb(1, 2, 3); }';
      document.head.append(rule);
      const marker = document.getElementById(decodeURIComponent(href.slice(1)));
      const color = marker ? getComputedStyle(marker).color : 'no element in the page';
      rule.remove();
      return color;
    }, back);
    assert.equal(themed, 'rgb(1, 2, 3)', 'a rule in the page\'s own stylesheet reaches a note\'s marker');
    console.log('PASS: a rule in the page\'s own stylesheet, sup[data-note-id], reaches a note\'s marker');
    const unreached = linksA.filter((l) => !l.reaches).map((l) => l.href);
    assert.deepEqual(unreached, [], `links of the library's page that reach no element: ${unreached.join(', ')}`);
    const backLinks = linksA.filter((l) => /^#noteref-/.test(l.href)).length;
    assert.ok(backLinks > 0, 'the library\'s page holds a note\'s link back to its marker');
    console.log(`PASS: each of the ${linksA.length} links of the library's page reaches an element, a note's link back to its marker included (${backLinks})`);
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
    // Two tags with one id: the message names the second, which the id now stands for, and hands it to the console.
    const fig = VOCABULARY.fig.html_name;
    const table = VOCABULARY.table.html_name;
    const twice = withLibrary('tea.html').replace(new RegExp(`(<${table}) id="[^"]*"`), '$1 id="fig:cup"');
    assert.ok(twice.includes(`<${fig} id="fig:cup"`) && twice.includes(`<${table} id="fig:cup"`), 'the figure and the table share an id');
    writeFileSync(join(dir, 'twice.html'), twice);
    const twicePage = await browser.page(false);
    await twicePage.goto(`${base}/twice.html`);
    await twicePage.eval(() => window.emd.whenRead());
    const saidTwice = await twicePage.eval(() => window.warned.map(([text, el]) => ({ text: String(text), element: el instanceof Element ? el.outerHTML.slice(0, el.outerHTML.indexOf('>') + 1) : null })));
    const aboutId = saidTwice.filter((m) => m.text.includes('duplicate id "#fig:cup"'));
    assert.equal(aboutId.length, 1, `one warning about the id fig:cup (${JSON.stringify(saidTwice)})`);
    assert.ok(aboutId[0].text.startsWith(`<${table} `), `the warning names the second tag as written: ${aboutId[0].text}`);
    assert.ok(aboutId[0].element?.startsWith(`<${table} `), `the warning hands the second tag to the console: ${aboutId[0].element}`);
    console.log(`PASS: in a browser, the message about two tags with one id names the second tag and hands it to the console: "${aboutId[0].text}"`);

    // e. The built file, with JavaScript off, shows the words the page built from tea.emd shows.
    const off = await browser.page(false, { script: false });
    await off.goto(`${base}/tea.built.html`);
    const written = await off.eval((name) => ({
      root: Boolean(document.querySelector(name)),
      compartments: [...document.querySelectorAll('*')].filter((el) => el.shadowRoot).length,
      scripts: document.querySelectorAll('script').length,
    }), root);
    assert.ok(written.root && written.compartments > 0, `enscribe build tea.html writes the author's root with its compartments written in: ${JSON.stringify(written)}`);
    assert.equal(written.scripts, 0, 'a built file holds no script');
    const wordsOff = await off.eval(wordsShown, root);
    if (wordsOff !== wordsB) {
      const a = wordsOff.split(' ');
      const b = wordsB.split(' ');
      const at = a.findIndex((w, i) => w !== b[i]);
      assert.fail(`the built file with JavaScript off shows other words than the built page, from word ${at}:\n  built file: …${a.slice(Math.max(0, at - 8), at + 12).join(' ')}\n  built page: …${b.slice(Math.max(0, at - 8), at + 12).join(' ')}`);
    }
    console.log(`PASS: the built file of tea.html, with JavaScript off, shows the words the page built from tea.emd shows (${wordsOff.split(' ').length} words, ${written.compartments} compartments)`);
    // Its links, with JavaScript off: each reaches an element of the page that has a box, so a browser scrolls to it.
    const linksOff = await off.eval(linksShown, root);
    const unboxed = linksOff.filter((l) => !l.boxed).map((l) => l.href);
    assert.deepEqual(unboxed, [], `links of the built file, with JavaScript off, that reach no element with a box: ${unboxed.join(', ')}`);
    assert.ok(linksOff.some((l) => /^#noteref-/.test(l.href)), 'the built file holds a note\'s link back to its marker');
    console.log(`PASS: with JavaScript off, each of the ${linksOff.length} links of the built file reaches an element with a box, a note's link back to its marker included`);

    // f. The library takes the built file over: nothing written again, nothing moved.
    const takeover = await browser.page(false);
    await takeover.goto(`${base}/takeover.html`);
    const took = await takeover.eval(() => new Promise((resolve) => { const wait = () => (window.taken ? resolve(window.taken) : setTimeout(wait, 50)); wait(); }));
    assert.equal(took.changes, 0, `the library wrote nothing again on the built file: ${JSON.stringify(took.changed)}`);
    assert.equal(took.moved, 0, `no element moved when the library took the built file over (${took.moved} of ${took.elements})`);
    console.log(`PASS: the library takes the built file over: of ${took.compartments} compartments none is written again, and none of ${took.elements} elements moves`);

    // g. Before the library runs, the tags of html_words are not drawn; the other words are.
    const hidden = Object.values(VOCABULARY).filter((entry) => entry.html_words && entry.html_name).map((entry) => entry.html_name);
    const unread = await browser.page(false);
    await unread.goto(`${base}/unread.html`);
    const drawn = await unread.eval((names, name) => {
      const isDrawn = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()].some((x) => x.width > 0 && x.height > 0); };
      const tags = [...document.querySelectorAll(names.join(','))];
      return { tags: tags.length, drawn: tags.filter(isDrawn).map((el) => el.localName), rootDrawn: isDrawn(document.querySelector(name)) };
    }, [...new Set(hidden)], root);
    assert.ok(drawn.tags > 0, 'tea.html holds tags whose words a reader never sees as written');
    assert.deepEqual(drawn.drawn, [], `before the library runs, these tags are drawn: ${drawn.drawn.join(', ')}`);
    assert.ok(drawn.rootDrawn, 'the other words are drawn');
    console.log(`PASS: before the library runs, none of the ${drawn.tags} tags of tea.html whose words a reader never sees as written is drawn, and the other words are`);

    // k. A page of plain HTML with one Enscribe tag and no root tag.
    const codeName = VOCABULARY['code-block'].html_name;
    writeFileSync(join(dir, 'kettle.html'), withLibrary(null, ['<!doctype html>', '<html><head><meta charset="utf-8"><title>Kettle</title><link rel="stylesheet" href="default.css"></head><body>',
      '<h1>Kettle</h1>', `<p>Set the timer.<${VOCABULARY.note.html_name}>Three minutes for green tea.</${VOCABULARY.note.html_name}></p>`, `<${codeName} language="js">const minutes = 3;</${codeName}>`, '</body></html>', ''].join('\n')));
    const kettle = await browser.page(false);
    await kettle.goto(`${base}/kettle.html`);
    await kettle.eval(() => window.emd.whenRead());
    const plainShown = await kettle.eval((name, endnotes) => {
      const el = document.querySelector(name);
      return { code: el?.shadowRoot?.querySelector('code')?.className ?? null, heading: document.querySelector('body > h1')?.textContent,
        notesAtEnd: document.body.lastElementChild?.localName === endnotes,
        backReaches: Boolean(document.getElementById('noteref-1')), warned: window.warned.length };
    }, codeName, VOCABULARY.endnotes.html_name);
    assert.deepEqual(plainShown, { code: 'language-js', heading: 'Kettle', notesAtEnd: true, backReaches: true, warned: 0 }, `a plain page's Enscribe tags get their compartments and its list of notes, its own HTML stays, nothing is said: ${JSON.stringify(plainShown)}`);
    console.log('PASS: on a page of plain HTML with no root tag, the library gives its Enscribe tags their compartments and its list of notes, and keeps the page\'s own HTML');

    // h. A change after the takeover shows.
    const section = VOCABULARY.section.html_name;
    const note = VOCABULARY.note.html_name;
    for (const [what, page] of [['the built file', takeover], ["the library's page", library]]) {
      await page.eval((sectionName, noteName) => {
        const p = document.createElement('p');
        p.textContent = 'Added later.';
        document.querySelector(sectionName).append(p);
        document.querySelector(noteName).textContent = 'Measured twice.';
      }, section, note);
      await page.eval(() => new Promise((resolve) => setTimeout(resolve, 50)));
      await page.eval(() => window.emd.whenRead());
      const shown = await page.eval(wordsShown, root);
      assert.ok(shown.includes('Added later.'), `${what}: the paragraph added after the takeover is shown`);
      assert.ok(shown.includes('Measured twice.') && !shown.includes('Measured with a probe'), `${what}: the note's new words are shown in the list of notes, and the old ones are gone`);
      // Setting the note's words took its marker out with them; the library adds it again, and the link back reaches it.
      const after = await page.eval(linksShown, root);
      const dead = after.filter((l) => !l.reaches || !l.boxed).map((l) => l.href);
      assert.deepEqual(dead, [], `${what}: after the change, links that reach no element with a box`);
      assert.ok(after.some((l) => /^#noteref-/.test(l.href)), `${what}: after the change, the note's link back to its marker is there`);
    }
    console.log('PASS: after the takeover, a paragraph added to the section and a note\'s new words show, on the built file and on the library\'s page, and the note\'s link back still reaches its marker');

    // i. Two lines load the library, from the server and from disk.
    for (const [how, url] of [['from the server', `${base}/two/two-lines.html`], ['from disk', pathToFileURL(join(dir, 'two', 'two-lines.html')).href]]) {
      const two = await browser.page(false);
      await two.goto(url);
      let wordsTwo = '';
      for (let tries = 0; tries < 160 && wordsTwo !== wordsB; tries++) {
        wordsTwo = await two.eval(wordsShown, root);
        if (wordsTwo !== wordsB) await two.eval(() => new Promise((resolve) => setTimeout(resolve, 50)));
      }
      assert.equal(wordsTwo, wordsB, `${how}: a file that loads the library with the two lines shows the words the page of tea.emd shows`);
      const loaded = await two.eval(() => ({
        sheets: [...document.head.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.href).filter((h) => h.endsWith('/default.css')),
        engine: [...document.querySelectorAll('script[src]')].map((sc) => sc.src).filter((src) => src.endsWith('/enscribe.browser.global.js')),
      }));
      assert.equal(loaded.sheets.length, 1, `${how}: the head links Enscribe's stylesheet once: ${loaded.sheets.join(', ')}`);
      assert.ok(loaded.sheets[0].endsWith('/two/dist/default.css'), `${how}: the stylesheet is the one in the page's dist/: ${loaded.sheets[0]}`);
      assert.deepEqual(loaded.engine.map((src) => src.endsWith('/two/dist/enscribe.browser.global.js')), [true], `${how}: the engine comes from the page's dist/: ${loaded.engine.join(', ')}`);
      const frames = await two.eval(() => { window.stopFrames = true; return window.frames_; });
      const before = frames.filter((f) => !f.read);
      assert.ok(before.length > 0, `${how}: the recorder saw frames before the library had read the page`);
      const early = frames.filter((f) => f.drawn.length);
      assert.deepEqual(early.map((f) => f.drawn.join(' ')), [], `${how}: no hidden tag is drawn before it has its compartment`);
      console.log(`PASS: two lines load the library ${how}, from the page's own dist/: tea.html shows the ${wordsTwo.split(' ').length} words of the page of tea.emd, the head links the stylesheet once, and of ${before.length} frames before the library read the page, none draws a hidden tag`);
    }
    // j. A tag written with its whole name looks as the element does: the same box in the same place.
    const [articleName, sectionName, titleName, noteName] = ['article', 'section', 'title', 'note'].map((key) => VOCABULARY[key].html_name);
    const pairs = Object.entries(VOCABULARY).filter(([key, e]) => e._sourceFile === `${key}.md` && e.html_name_whole);
    assert.ok(pairs.length > 0, 'the vocabulary has an element with a name that keeps its content whole');
    for (const [key, entry] of pairs) {
      const [own, whole] = [entry.html_name, entry.html_name_whole];
      // The element's note holds one paragraph, as the element can hold it; the whole name's holds two, which it is for.
      const words = (name) => `<${name} class="probe">We waited.<${noteName}>${name === whole ? '<p>Ten minutes is enough.</p><p>Less for green tea.</p>' : 'Ten minutes is enough.'}</${noteName}> Then we poured.</${name}>`;
      // Each place twice: once with the element, once with its whole name; only the probe's name differs.
      const places = (name) => [
        `<${sectionName} id="sec:a-${name}"><${titleName}>Between</${titleName}><p>Before.</p>${words(name)}<p>After.</p></${sectionName}>`,
        `<${sectionName} id="sec:b-${name}"><${titleName}>Last</${titleName}><p>Before.</p>${words(name)}</${sectionName}>`,
        `<blockquote><p>Before.</p>${words(name)}<p>After.</p></blockquote>`,
        `<blockquote><p>Before.</p>${words(name)}</blockquote>`,
      ];
      const page = `<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Boxes</title><link rel="stylesheet" href="default.css"></head>\n<body>\n<${articleName}>\n${[...places(own), ...places(whole)].join('\n')}\n</${articleName}>\n</body>\n</html>\n`;
      writeFileSync(join(dir, 'boxes.html'), page);
      writeFileSync(join(dir, 'boxes-library.html'), withLibrary(null, page));
      const builtBoxes = cli(['build', join(dir, 'boxes.html'), '-o', join(dir, 'boxes.built.html'), '--quiet'], { stdout: { write() {} }, stderr: { write() {} } });
      assert.equal(builtBoxes, 0, `enscribe build of the page of boxes (${key})`);
      const boxes = () => [...document.querySelectorAll('.probe')].map((el) => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return { display: s.display, marginTop: s.marginTop, marginBottom: s.marginBottom, fontSize: s.fontSize, lineHeight: s.lineHeight, x: Math.round(r.x), width: Math.round(r.width) };
      });
      for (const [state, url, script] of [['before the library runs', 'boxes.html', true], ['after the library', 'boxes-library.html', true], ['in the built file, with JavaScript off', 'boxes.built.html', false]]) {
        const shown = await browser.page(false, { script });
        await shown.goto(`${base}/${url}`);
        if (url === 'boxes-library.html') await shown.eval(() => window.emd.whenRead());
        const all = await shown.eval(boxes);
        assert.equal(all.length, 8, `${state}: the page holds the eight probes`);
        const [asElement, asWhole] = [all.slice(0, 4), all.slice(4)];
        ['in a section, between paragraphs', 'in a section, last', 'in a quote, between paragraphs', 'in a quote, last'].forEach((where, i) => {
          assert.deepEqual(asWhole[i], asElement[i], `${state}, ${where}: <${whole}> has the box of a <${own}>`);
        });
      }
      console.log(`PASS: <${whole}> has the box of a <${own}> in the same place, in a section and in a quote, last or not, before the library runs, after it, and in the built file with JavaScript off`);
    }
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
