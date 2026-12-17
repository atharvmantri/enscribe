// An editor on every page of a built website (#719; notes/specs/delivery-modes.md, "An editor on a built page").
//
// The site built here holds every kind of page a website can: articles with references and links to other pages, an
// included file, a library, a table from a file, content its main file adds to a page, a page in a group; a book
// with a cover, with a chapter written in its main file and one written inside another chapter's file; a page
// written inside the main file, and one that is not there.
//
// And pages that are read in a way of their own: in strict mode (one file, several files, a book), one that sets its own
// light or dark, one with a file missing, a book written wholly in its main file.
//
//   (1) `<config editable />` decides: with it, each page that has a source of its own has the control, and the
//       source beside it; without it, nothing of an editor is in the site (#726).
//   (2) THE LAW: on every page that can be edited, a change is shown, and the change undone gives back the page as
//       it was built, its links and the lists beside it included. (jsdom, with a stand-in editor.)
//   (3) In a real browser: what the page does before its editor has come, and where it cannot come.

import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { JSDOM } from 'jsdom';
import { buildStaticWebsite } from '../src/static-website.js';
import { SAVE_STATUS } from '@enscribejs/enscribe';
import { editBuiltPage } from '../../enscribe/src/interpreter/browser.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';
import { forward, forwardingPage } from '../../../scripts/forward-live.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const SOURCE = 'enscribe-source.json';
const REFERENCES = 'enscribe-references.json';
const ENGINE = ['editor-codemirror.js', 'enscribe-shell.css', 'enscribe.browser.global.js'];

const FILES = {
  'index.emd': (config) => `<meta type=website>\n<title | Site>\n</meta>\n\n<config repo="https://example.org/r" ${config} />\n\n<nav>\n<item src="home" +homepage | Home>\n\nAdded by the main file, with <a about | a link> and <ref @sec:deep>.\n\n<fig #fig:added | src=pic.png caption="An added figure.">\n\n<section #sec:added | Added section>\n\nIts words. <note | An added note.>\n\n<nav-group title="Group">\n<item src="about" | About>\n<item src="guide" | Guide>\n\nAdded to the book.\n\n</nav-group>\n<item | Imprint>\n\nWritten in the main file.\n\n<item src="ghost" | Ghost>\n<item src="strict" | Strict>\n<item src="strict-parts" | Strict Parts>\n<item src="strict-book" | Strict Book>\n<item src="own" | Own>\n<item src="lacks" | Lacks>\n<item src="inbook" | In Book>\n</nav>\n`,
  'home/index.emd': '<meta type=article slug=home>\n<title | Home>\n</meta>\n\n<config toc toc-location=right />\n\n<!-- a private remark -->\n\nSee <ref @sec:about-part>, <ref @sec:second-part>, <a guide> and <ref @fig:one>. Work: <cite @doe>.\n\n<include src="parts/more.emd" />\n\n<table csv src="data.csv" #tab:d caption="Data" />\n\n<section #sec:home-part numbered | A part>\n\nChange me.\n\n<bibliography>\n</bibliography>\n\n<data>\n<library src="refs.bib" />\n</data>\n',
  'home/parts/more.emd': 'Words of an included file. <a home | Home itself>.\n',
  'home/data.csv': 'a,b\n1,2\n',
  'home/refs.bib': '@book{doe, title={A Work}, author={Doe, Jane}, year={2001}, publisher={P}}\n',
  'about.emd': '<meta type=article slug=about>\n<title | About>\n</meta>\n\n<section #sec:about-part numbered | About part>\n\nChange me. Back to <a home>, and <ref @sec:home-part>. By route: <a href="?page=guide&chapter=first" | the first chapter>. <note | A note.>\n',
  'strict.emd': '<meta type=article slug=strict>\n<title | Strict>\n</meta>\n\n<config strict-mode=sigil />\n\nChange me. *not emphasis*\n\n- not a list\n',
  'strict-parts/index.emd': '<meta type=article slug=strict-parts>\n<title | Strict Parts>\n</meta>\n\n<config strict-mode=sigil />\n\nChange me. *not emphasis*\n\n<include src="part.emd" />\n',
  'strict-parts/part.emd': 'Included, *not emphasis* either.\n',
  'strict-book/index.emd': '<meta type=book slug=strict-book>\n<title | Strict Book>\n</meta>\n\n<config strict-mode=sigil />\n\n<chapter src=only.emd />\n',
  'strict-book/only.emd': '<meta title="Only" />\n\nChange me. *not emphasis*\n\n- not a list\n',
  'own.emd': '<meta type=article slug=own>\n<title | Own>\n</meta>\n\n<config theme-variant=dark theme=tufte />\n\nChange me.\n',
  'lacks.emd': '<meta type=article slug=lacks>\n<title | Lacks>\n</meta>\n\nChange me.\n\n<include src="gone.emd" />\n\n<data>\n<library src="gone.bib" />\n</data>\n\n<bibliography>\n</bibliography>\n',
  'inbook/index.emd': '<meta type=book slug=inbook>\n<title | In Book>\n</meta>\n\n<!-- kept private -->\n\n<chapter | All here>\n\nWords.\n',
  'guide/index.emd': '<meta type=book slug=guide>\n<title | The Guide>\n</meta>\n\n<config back-to-top />\n\n<chapter src=first.emd />\n\n<chapter src=second.emd />\n\n<chapter | Inline>\n\nWritten in the book\'s main file.\n',
  'guide/first.emd': '<meta title="First" />\n\nSee <ref @sec:second-part>, <ref @sec:about-part> and <a about | about us>.\n\n<section #sec:first-part | Alpha>\n\nChange me.\n\n<fig #fig:one | src=pic.png caption="One.">\n\n<chapter #ch:extra | Extra>\n\nChange me. Written in the first chapter\'s file.\n',
  'guide/second.emd': '<meta title="Second" />\n\n<section #sec:second-part | Beta>\n\nChange me. <ref @fig:one>.\n\n<section #sec:deep | Deep>\n\nText.\n',
};
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function writeSite(dir, config) {
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), typeof text === 'function' ? text(config) : text, 'utf8');
  }
  for (const d of ['home', 'guide']) writeFileSync(join(dir, d, 'pic.png'), PNG);
  return dir;
}
const build = (dir) => buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '' });

// The pages with a source of their own: each page → the file its editor holds.
const EDITABLE = {
  'index.html': 'home/index.emd',
  'group/about/index.html': 'about.emd',
  'group/guide/first.html': 'guide/first.emd',
  'group/guide/extra.html': 'guide/first.emd',
  'group/guide/second.html': 'guide/second.emd',
  'strict/index.html': 'strict.emd',
  'strict-parts/index.html': 'strict-parts/index.emd',
  'strict-book/only.html': 'strict-book/only.emd',
  'own/index.html': 'own.emd',
  'lacks/index.html': 'lacks.emd',
};
const NOT_EDITABLE = ['group/guide/index.html', 'group/guide/inline.html', 'imprint/index.html', 'ghost/index.html', 'inbook/index.html', 'inbook/all-here.html'];
// What the page says of a file that was not there names a folder of the author's computer (#574), and only there.
const READING_ERROR = /could not load library source “gone\.bib”: [^<]*/g;

/** The page in jsdom, at its address in the site. */
async function inPage(html, path, body) {
  const dom = new JSDOM(html, { url: `https://example.org/site/${path}` });
  const { window } = dom;
  const storing = () => { const stored = new Map(); return { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, String(v)), removeItem: (k) => stored.delete(k) }; };
  const storage = storing();
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  window.matchMedia = () => ({ matches: true, addEventListener() {} });
  window.scrollTo = () => {};
  const names = { window, document: window.document, location: window.location, history: window.history, localStorage: storage, sessionStorage: storing() };
  const keep = Object.fromEntries(Object.keys(names).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, value] of Object.entries(names)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  try { return await body(window.document); } finally {
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

/** The page as a reader has it: its content without the editor's frame, scripts and styles, each link where it leads. */
function asRead(document) {
  const copy = document.querySelector('.enscribe-site .content').cloneNode(true);
  const frame = copy.querySelector('.enscribe-edit-main');
  frame?.replaceWith(...frame.querySelector('[data-edit-pane="preview"]').childNodes);
  const own = copy.querySelector('div[class="enscribe-layout"]');   // what a chapter stands in, in the frame (#722)
  own?.replaceWith(...own.childNodes);
  for (const el of copy.querySelectorAll('script, style, link')) el.remove();
  for (const a of copy.querySelectorAll('[href]')) a.setAttribute('href', new URL(a.getAttribute('href'), document.location.href).href.replace(/index\.html(?=$|#)/, ''));
  for (const b of copy.querySelectorAll('[data-enscribe-bound]')) { b.removeAttribute('data-enscribe-bound'); b.setAttribute('hidden', ''); }
  return copy.innerHTML.replace(READING_ERROR, 'GONE').replace(/\s+/g, ' ').replace(/> </g, '><').trim();
}

/** What the page's own script is told, as it stands in the page. */
const told = (html) => { const m = /<script data-enscribe-page-editor>[\s\S]*?\)\((\{[\s\S]*?\}),\(function readersState[\s\S]*?<\/script>/.exec(html); return m && JSON.parse(m[1]); };

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-editable-'));
  try {
    const site = writeSite(join(dir, 'src'), 'editable');
    const built = build(site);

    // ── (1) which pages have the control, and what is published for them ───────────────────────────────
    {
      for (const path of Object.keys(EDITABLE)) {
        const html = built.pages.get(path);
        assert.ok(html, `the site has ${path}: ${[...built.pages.keys()].join(', ')}`);
        assert.ok(html.includes('class="enscribe-modes"') && told(html), `${path} has a source of its own, so it has the control`);
      }
      for (const path of NOT_EDITABLE) {
        const html = built.pages.get(path);
        assert.ok(html, `the site has ${path}`);
        assert.ok(!html.includes('class="enscribe-modes"') && !told(html), `${path} has no source of its own, so no control`);
      }
      const files = [...built.files.keys()].sort();
      const folders = new Set(Object.keys(EDITABLE).map((path) => dirname(path)));
      assert.deepEqual(files, [REFERENCES, ...[...folders].map((d) => join(d, SOURCE))].sort(), 'one file with the site\'s references, one with the source of each page or book that can be edited, and no other: a book written in its main file keeps it to itself');
      const home = JSON.parse(built.files.get(SOURCE));
      assert.deepEqual([home.main, Object.keys(home.files).sort()], ['index.emd', ['data.csv', 'index.emd', 'parts/more.emd', 'refs.bib']], 'a page\'s source travels with every file the page reads, and no other');
      assert.equal(home.files['index.emd'], FILES['home/index.emd'], 'as it was written');
      const book = JSON.parse(built.files.get(`group/guide/${SOURCE}`));
      assert.deepEqual(Object.keys(book.files).sort(), ['first.emd', 'index.emd', 'second.emd'], 'a book has one, with all its chapters');
      for (const [name, text] of built.files) assert.ok(!text.includes(dir), `${name} holds no path of the author's computer`);
      console.log('PASS: editable website — each page with a source of its own has the control, with its source beside it; the others have neither');
    }

    // ── (2) the law, on every page that can be edited ──────────────────────────────────────────────────
    const references = JSON.parse(built.files.get(REFERENCES));
    for (const [path, file] of Object.entries(EDITABLE)) {
      await inPage(built.pages.get(path), path, async (document) => {
        const html = built.pages.get(path);
        const page = told(html);
        const source = JSON.parse(built.files.get(join(dirname(path), SOURCE)));
        const asBuilt = asRead(document);
        let type; let shownText; let mounts = 0;
        const editorFactory = async () => ({ mount(el, { value, onChange }) { mounts += 1; shownText = value; type = onChange; return { destroy() {}, setValue: onChange }; } });
        const press = async (mode) => { document.querySelector(`button[data-enscribe-mode="${mode}"]`).click(); await new Promise((r) => setTimeout(r, 0)); };
        await editBuiltPage({ page, source, references, mode: 'edit', editorFactory });
        assert.equal(shownText, FILES[file], `${path}: the editor holds the file the page is written in`);
        assert.equal(document.querySelector('.enscribe-edit-main').getAttribute('data-enscribe-mode'), 'edit', `${path}: the pressed button is in force`);
        assert.ok(document.location.search.includes('edit'), `${path}: the address says the page is being edited`);
        await press('view');
        assert.equal(asRead(document), asBuilt, `${path}: opening the editor changes nothing of the page`);
        assert.equal(document.documentElement.getAttribute('data-theme-variant'), null, `${path}: nor its light or dark, also where the page sets its own: reading shows the site's`);
        await press('edit');
        type(FILES[file].replaceAll('Change me.', 'It is changed.')); await press('view');
        assert.equal(asRead(document), asBuilt.replaceAll('Change me.', 'It is changed.'), `${path}: a change shows, and nothing else of the page changes`);
        assert.equal(document.querySelector('[data-edit-status]').textContent, SAVE_STATUS.here.text, `${path}: the status says where the change is`);
        const keptAs = () => { const entry = JSON.parse(sessionStorage.getItem(`enscribe:change:/site/${path}`)); if (!entry) return null; const again = new JSDOM(html, { url: document.location.href }).window.document; again.querySelector('.content').innerHTML = entry.html; return asRead(again); };
        assert.equal(keptAs(), asRead(document), `${path}: what the tab keeps is the page as it shows (#469)`);
        await press('edit');
        const at = path.endsWith('extra.html') ? FILES[file].lastIndexOf('Change me.') : FILES[file].indexOf('Change me.');   // that chapter's own
        type(`${FILES[file].slice(0, at)}<section #sec:new | New>\n\n${FILES[file].slice(at)}`); await press('view');
        assert.ok(document.querySelector('#sec\\:new'), `${path}: a new section shows`);
        await press('edit');
        type(FILES[file]); await press('view');
        assert.equal(asRead(document), asBuilt, `${path}: the change undone gives back the page as it was built`);
        assert.equal(keptAs(), null, `${path}: and nothing of it is kept`);
        assert.equal(mounts, 1, `${path}: one editor, opened once`);
        assert.equal(document.querySelectorAll('[class*="ref-error"]').length, 0, `${path}: no reference is missing`);
      });
    }
    console.log(`PASS: editable website — THE LAW: on each of ${Object.keys(EDITABLE).length} kinds of page, a change undone gives back the page as it was built`);

    // ── The words of a file that could not be read, without the author's folders (#574) ─────────────────
    assert.deepEqual(JSON.parse(built.files.get(`lacks/${SOURCE}`)).files['gone.bib'], { error: 'no such file or directory' });

    // ── The author picks light or dark in the gear, and sees it ────────────────────────────────────────
    await inPage(built.pages.get('own/index.html'), 'own/', async (document) => {
      let text;
      await editBuiltPage({ page: told(built.pages.get('own/index.html')), source: JSON.parse(built.files.get(`own/${SOURCE}`)), references, mode: 'edit',
        editorFactory: async () => ({ mount(el, { value, onChange }) { text = value; return { setValue(next) { text = next; onChange(next); } }; } }) });
      const gear = document.querySelector('details.enscribe-shell-settings');
      gear.open = true; await new Promise((r) => setTimeout(r, 5));
      const pick = gear.querySelector('select[data-doc="theme-variant"]');
      assert.equal(pick.value, 'dark', 'the gear shows what the source says');
      pick.value = 'light'; pick.dispatchEvent(new document.defaultView.Event('change'));
      assert.ok(text.includes('theme-variant=light'));
      assert.equal(document.documentElement.getAttribute('data-theme-variant'), 'light', 'a choice is shown at once');
    });

    // ── A book's chapter keeps its address when its title changes ──────────────────────────────────────
    await inPage(built.pages.get('group/guide/second.html'), 'group/guide/second.html', async (document) => {
      let type;
      const html = built.pages.get('group/guide/second.html');
      await editBuiltPage({ page: told(html), source: JSON.parse(built.files.get(`group/guide/${SOURCE}`)), references, mode: 'edit', editorFactory: async () => ({ mount(el, { onChange }) { type = onChange; return {}; } }) });
      type(FILES['guide/second.emd'].replace('"Second"', '"Renamed"'));
      document.querySelector('button[data-enscribe-mode="view"]').click();
      const rail = [...document.querySelectorAll('nav.enscribe-chapter-rail a')].find((a) => a.textContent.includes('Renamed'));
      assert.equal(rail && new URL(rail.getAttribute('href'), document.location.href).pathname, '/site/group/guide/second.html', 'a chapter with a new title is still at the address it was built at');
    });

    // ── (1) again, by the command: what is in the site's folder, and what it says ──────────────────────
    {
      const run = (config, ...more) => {
        const from = writeSite(mkdtempSync(join(dir, 'src-')), config);
        const to = mkdtempSync(join(dir, 'out-'));
        const r = spawnSync(process.execPath, [CLI, 'build', join(from, 'index.emd'), '-o', to, ...more], { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr);
        return { to, said: r.stdout + r.stderr };
      };
      const PUBLISHED = 'The pages can be edited in the browser. For that, the source of each page is published beside it, with the files it reads. Everyone can read them, comments included.';
      const REPLACED = '`playground=` is not used any more. Write `<config editable />` and every page has its own editor.';
      const count = (text, part) => text.split(part).length - 1;

      const yes = run('editable');
      assert.deepEqual(readdirSync(yes.to).filter((n) => ENGINE.includes(n) || n === 'default.css'), ENGINE, 'the engine, the editor and its styles stand once, at the root, and nothing the pages do not use');
      assert.ok(existsSync(join(yes.to, REFERENCES)) && existsSync(join(yes.to, 'group/guide', SOURCE)));
      assert.equal(count(yes.said, PUBLISHED), 1, `the build says once that the source is published, comments included: ${yes.said}`);
      assert.ok(readFileSync(join(yes.to, SOURCE), 'utf8').includes('a private remark') && !readFileSync(join(yes.to, 'index.html'), 'utf8').includes('a private remark'), 'a comment is in the published source, and the page does not show it');

      for (const config of ['', 'editable=false']) {
        const no = run(config);
        const all = readdirSync(no.to, { recursive: true }).map(String);
        assert.deepEqual(all.filter((n) => /enscribe|editor|default\.css|\.emd$|\.json$/.test(n)), [], `#726: a site whose author did not ask ("${config}") holds nothing of an editor, and no file no page uses`);
        assert.ok(!no.said.includes('edited'), no.said);
        for (const n of all.filter((x) => x.endsWith('.html'))) assert.ok(!/enscribe-modes"|data-enscribe-page-editor|Open in playground/.test(readFileSync(join(no.to, n), 'utf8')), `${n} has nothing of an editor`);
      }

      const old = run('playground=about');
      assert.equal(count(old.said, REPLACED), 1, `an author who set the old word is told once what to write instead: ${old.said}`);
      for (const n of readdirSync(old.to, { recursive: true }).map(String).filter((x) => x.endsWith('.html'))) assert.ok(!readFileSync(join(old.to, n), 'utf8').includes('Open in playground'), `${n} has no link to a live copy`);
      const both = run('editable playground=about');
      assert.deepEqual([count(both.said, REPLACED), count(both.said, PUBLISHED)], [1, 1], 'with both words, both are said');
      assert.equal(run('editable', '--quiet').said, '', 'a quiet build says nothing');
      console.log('PASS: editable website — the author decides: with `editable` the site holds one engine and the sources, without it nothing of an editor (#726); the old word is said once');
    }

    // ── The docs site's old addresses, /live/…, lead to the pages themselves (scripts/forward-live.mjs) ─────
    {
      const addresses = Object.fromEntries(Object.entries(references.pages).map(([slug, p]) => [slug, p.address]));
      for (const [old, now] of Object.entries({
        '': '../', '?page=home': '../', '?page=about': '../group/about/', '?page=about&edit': '../group/about/?edit',
        '?page=about&edit=#sec:about-part': '../group/about/?edit#sec:about-part', '?page=guide': '../group/guide/',
        '?page=guide&chapter=first#sec:first-part': '../group/guide/first.html#sec:first-part',
        '?page=nosuch': '../', '?page=constructor': '../', '?page=guide&chapter=../x': '../group/guide/..%2Fx.html',
      })) {
        const u = new URL(old, 'https://example.org/live/');
        assert.equal(forward(addresses, u.search, u.hash), now, `/live/${old} leads to ${now}`);
      }
      assert.ok(forwardingPage(addresses).includes(forward.toString()), 'the page runs that function');
      console.log('PASS: editable website — the docs site\'s old addresses lead to the pages themselves');
    }

    await inBrowser(dir, site);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── (3) a real browser: before the editor has come ────────────────────────────────────────────────────────
async function inBrowser(dir, from) {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: editable website in a real browser — no playwright/puppeteer driver importable.');
    console.log('      Human check: build a site with `<config editable />`, serve it, press Edit on a page at once and after a moment.');
    return;
  }
  const out = join(dir, 'served');
  const r = spawnSync(process.execPath, [CLI, 'build', join(from, 'index.emd'), '-o', out], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
  const asked = []; let hold = 0; let refuse = false;
  const server = createServer((q, s) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    asked.push(p);
    const ours = /enscribe|editor/.test(p);
    const answer = () => {
      const f = join(out, p);
      if ((ours && refuse) || !existsSync(f)) { s.writeHead(404); s.end(); return; }
      s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain' }); s.end(readFileSync(f));
    };
    if (ours && hold) setTimeout(answer, hold); else answer();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const until = async (p, fn, what, arg) => { for (let i = 0; i < 100; i++) { if (await p.eval(fn, arg).catch(() => false)) return; await wait(50); } assert.fail(`${what}: it did not come about in 5 s`); };
  const state = (p) => p.eval(() => ({
    pressed: [...document.querySelectorAll('button[data-enscribe-mode][aria-pressed="true"]')].map((b) => b.textContent).join(),
    buttons: [...document.querySelectorAll('button[data-enscribe-mode]')].filter((b) => b.getClientRects().length).map((b) => b.textContent).join(),
    mode: document.querySelector('.enscribe-edit-main')?.getAttribute('data-enscribe-mode') ?? null,
    frames: document.querySelectorAll('.enscribe-edit-main').length, editors: document.querySelectorAll('.cm-content').length,
    status: document.querySelector('[data-edit-status]')?.textContent, why: document.querySelector('[data-edit-why]')?.textContent,
    edit: new URLSearchParams(location.search).has('edit'), engine: typeof window.enscribe !== 'undefined',
  }));
  const press = (p, mode) => p.click(`button[data-enscribe-mode="${mode}"]`);
  const editor = () => !!document.querySelector('.cm-content');
  try {
    const open = async (path, width = 1300) => { const p = await browser.page(false); await p.setViewport({ width, height: 900 }); await p.goto(base + path); return p; };

    // The page stands; its files are fetched quietly, and nothing of them runs until a press.
    let p = await open('/group/about/');
    assert.deepEqual([(await state(p)).buttons, (await state(p)).pressed], ['View,Edit,Side by side', 'View'], 'an article opens in View, with the three buttons');
    for (let i = 0; i < 100 && asked.filter((a) => /enscribe|editor/.test(a)).length < 5; i++) await wait(50);
    assert.deepEqual(asked.filter((a) => /enscribe|editor/.test(a)).sort(), [`/${REFERENCES}`, ...ENGINE.map((n) => `/${n}`), `/group/about/${SOURCE}`].sort(), 'in the background it fetches the engine, the editor, its styles, the page\'s source and the site\'s references');
    await wait(200);
    assert.equal((await state(p)).engine, false, 'and runs none of them');
    const before = asked.length; refuse = true;   // from here on, the files are to be had no more
    await press(p, 'side'); await until(p, editor, 'the editor opens');
    const side = await state(p);
    assert.deepEqual([side.mode, side.pressed, side.status, side.edit], ['side', 'Side by side', '', true], 'what was pressed is in force');
    assert.deepEqual(asked.slice(before).filter((a) => /enscribe|editor/.test(a)), [], 'the editor opens from what has come, also with no network by then');
    await p.type('.cm-content', 'Typed. '); await until(p, () => document.querySelector('[data-edit-pane="preview"]').textContent.includes('Typed.'), 'the page beside the source follows it');
    assert.equal((await state(p)).status, SAVE_STATUS.here.text);
    refuse = false;

    // Pressed before they have come: the page says so, and the last press counts, once.
    hold = 700;
    p = await open('/group/about/');
    await press(p, 'edit');
    const early = await state(p);
    assert.deepEqual([early.status, early.pressed, early.editors], [SAVE_STATUS.opening.text, 'Edit', 0], 'pressed at once, it says that the editor is on its way');
    await press(p, 'view'); assert.deepEqual([(await state(p)).status, (await state(p)).pressed], ['', 'View'], 'a reader who goes back to View meanwhile reads on');
    const asking = await open('/group/about/?edit'); await press(asking, 'view');
    assert.equal((await state(asking)).edit, false, 'and the address asks for the editor no more');
    await asking.emulatePrint(true);
    assert.equal(await asking.eval(() => document.querySelector('.enscribe-modes').getClientRects().length), 0, 'the buttons are not printed, also before the editor has come');
    await asking.emulatePrint(false);
    await press(p, 'side'); await press(p, 'edit'); await until(p, editor, 'the editor opens');
    await wait(300);
    const late = await state(p);
    assert.deepEqual([late.frames, late.editors, late.mode, late.pressed, late.status], [1, 1, 'edit', 'Edit', ''], 'the last press counts, and there is one editor');
    hold = 0;

    // An address that asks for the editor; a narrow screen; a chapter.
    p = await open('/imprint/'); await p.eval(() => localStorage.clear());   // a reader who has picked nothing yet
    p = await open('/group/about/?edit'); await until(p, editor, '`?edit` opens the editor');
    assert.equal((await state(p)).mode, 'side', '`?edit` opens Side by side where it fits');
    p = await open('/group/about/?edit', 600); await until(p, editor, '`?edit` on a narrow screen opens the editor');
    assert.deepEqual([(await state(p)).mode, (await state(p)).buttons], ['edit', 'View,Edit'], 'and Edit on a narrow one');
    p = await open('/group/guide/first.html');
    assert.equal((await state(p)).buttons, 'View,Edit,Side by side', 'a chapter has the buttons an article has (#722)');
    await press(p, 'edit'); await until(p, editor, 'a chapter\'s editor opens');
    await p.type('.cm-content', 'Typed. '); await press(p, 'view');
    await until(p, () => document.querySelector('main.enscribe-body').textContent.includes('Typed.'), 'a chapter shows its change');
    const lists = await p.eval(() => [document.querySelector('nav.enscribe-onthispage')?.getBoundingClientRect().height > 0, document.querySelector('nav.enscribe-chapter-rail a[aria-current], nav.enscribe-chapter-rail a.enscribe-toc-active') != null]);
    assert.deepEqual(lists, [true, true], 'with the lists beside it, and the chapter marked in them');

    // ── #765: the state is the reader's, one for the whole site in this tab ──────────────────────────────
    const link = async (tab, href) => { await tab.eval((h) => { const a = document.createElement('a'); a.href = h; document.body.append(a); a.click(); }, href); await until(tab, (h) => location.pathname === new URL(h, location.origin).pathname && document.readyState === 'complete', `the link to ${href} is followed`, href); };
    const back = async (tab, to) => { await tab.eval(() => { setTimeout(() => history.back(), 0); }); await until(tab, (h) => location.pathname === h && document.readyState === 'complete', `back at ${to}`, to); };
    const inState = async (tab, mode, what) => { await until(tab, (m) => (document.querySelector('.enscribe-edit-main')?.getAttribute('data-enscribe-mode') ?? 'view') === m && document.querySelector('[data-edit-status]').textContent === '', what, mode); const s = await state(tab); assert.deepEqual([s.pressed, s.edit], [{ view: 'View', edit: 'Edit', side: 'Side by side' }[mode], mode !== 'view'], `${what}: the button and the address`); return s; };
    p = await open('/group/about/');
    await press(p, 'side'); await inState(p, 'side', 'Side by side on one page');
    await link(p, '/group/guide/first.html'); await inState(p, 'side', 'a chapter, reached by a link');
    await link(p, '/group/guide/'); assert.equal((await state(p)).buttons, '', 'the cover has no editor');
    await link(p, '/group/guide/second.html'); await inState(p, 'side', 'the chapter after it');
    await press(p, 'edit'); await p.reload(); await inState(p, 'edit', 'loaded again');
    await link(p, '/strict/'); await inState(p, 'edit', 'the next page'); await press(p, 'view');
    await link(p, '/own/'); await wait(200);
    assert.deepEqual([(await inState(p, 'view', 'a reader back in View')).engine], [false], 'reads on, and nothing of the editor runs');
    await back(p, '/strict/'); await inState(p, 'view', 'back at a page left in View');
    await back(p, '/group/guide/second.html'); await inState(p, 'view', 'back at a page left in Edit');
    await link(p, '/own/?edit'); await inState(p, 'edit', 'a link that asks for the editor');
    await link(p, '/lacks/'); await inState(p, 'edit', 'puts the reader in the state');
    // Pressed, and gone before the editor has come; the words of the next page are there before it.
    hold = 700;
    await p.eval(() => localStorage.clear()); p = await open('/own/?edit', 600);
    assert.equal((await state(p)).pressed, 'Edit', 'on its way on a narrow screen');
    await p.setViewport({ width: 1300, height: 900 }); await wait(50);
    assert.deepEqual([(await state(p)).pressed, (await state(p)).status], ['Side by side', SAVE_STATUS.opening.text], 'and made wide meanwhile');
    p = await open('/group/about/'); await press(p, 'side'); await link(p, '/strict/');
    const first = await state(p);
    assert.deepEqual([first.pressed, first.status, first.mode, await p.eval(() => document.querySelector('article').getBoundingClientRect().height > 0)], ['Side by side', SAVE_STATUS.opening.text, null, true], 'the page is shown first, as any page is, and says what is to come');
    await inState(p, 'side', 'then it goes into the state'); hold = 0;
    await p.setViewport({ width: 600, height: 900 }); await link(p, '/group/about/'); assert.equal((await state(p)).pressed, 'Edit', 'on a narrow screen, as Edit'); await inState(p, 'edit', 'on a narrow screen');

    await besideItsSource(browser, base, out);

    // Another site at the same host, in the same tab.
    p = await open('/group/about/'); await press(p, 'edit'); await inState(p, 'edit', 'Edit on one site');
    await link(p, '/beside/built/lists/two.html'); await inState(p, 'view', 'another site at the same host has its own state');

    // Files that cannot be had.
    refuse = true;
    p = await open('/group/about/?edit');
    await until(p, () => document.querySelector('[data-edit-status]').textContent.startsWith('The editor'), 'a failed load is said');
    const failed = await state(p);
    assert.deepEqual([failed.status, failed.why, failed.pressed, failed.edit], [SAVE_STATUS.notLoaded.text, SAVE_STATUS.notLoaded.title, 'View', false], 'the page stays as it is, in View');
    refuse = false;
    await press(p, 'edit'); await until(p, editor, 'a second press tries again');
    assert.equal((await state(p)).status, '');

    // From a folder on the disk.
    p = await browser.page(false); await p.goto(pathToFileURL(join(out, 'group/about/index.html')).href);
    await press(p, 'edit');
    await until(p, () => document.querySelector('[data-edit-status]').textContent !== '' && document.querySelector('[data-edit-status]').textContent !== 'Opening…', 'from the disk, it is said');
    assert.deepEqual([(await state(p)).status, (await state(p)).why], [SAVE_STATUS.fromDisk.text, SAVE_STATUS.fromDisk.title], 'a page opened from the disk says why it cannot be edited');
    await p.goto(pathToFileURL(join(out, 'strict/index.html')).href); await wait(300);
    assert.deepEqual([(await state(p)).status, (await state(p)).pressed], ['', 'View'], 'and the next one says nothing: there no page can be edited');

    // Back at a page the browser has kept as it stood, before its editor was ever asked for, and after.
    const keeps = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined, { keepsPages: true });
    try {
      p = await keeps.page(false); await p.setViewport({ width: 1300, height: 900 }); await p.goto(`${base}/group/about/`);
      for (const [mode, left] of [['edit', 'View'], ['view', 'Edit']]) {
        await p.eval(() => addEventListener('pageshow', (e) => { window.kept = e.persisted; }));
        await link(p, '/strict/'); await wait(200); await press(p, mode); if (mode === 'edit') await until(p, editor, 'the editor opens');
        await back(p, '/group/about/');
        assert.equal(await p.eval(() => window.kept), true, 'the browser had kept the page');
        await inState(p, mode, `back at a page left in ${left}, with the reader in ${mode} since`);
      }
    } finally { await keeps.close(); }
    console.log('PASS: editable website — in a real browser: the page first, its editor fetched quietly and run at the first press; early presses, `?edit`, a narrow screen, a chapter, no network and the disk (Tier 2)');
  } finally {
    await browser.close();
    server.close();
  }
}

// ── (4) #722: a book's chapter beside its source ──────────────────────────────────────────────────────────
// However the book's lists are arranged, a chapter Side by side stands as any page does in the same window: the same
// edges, the same longest line. Its lists step aside, and stand where they were in View; the links to the previous and
// the next chapter are there on every screen. Printed, it is the page of View. On a built site, and in a live folder
// opened with `?edit`.
async function besideItsSource(browser, base, out) {
  const BOOKS = {
    lists: '', 'no-chapters': 'chapter-nav=false', 'no-lists': 'chapter-nav=false on-this-page=false', notes: 'note-position=margin',
    float: 'chapter-nav-side=right on-this-page-side=left', combined: 'combined-nav', 'notes-float': 'note-position=margin on-this-page-side=left',
  };
  const WIDTHS = [960, 1000, 1200, 1440, 1920];
  const text = (name) => Array.from({ length: 24 }, (_, i) => `${i % 8 ? '' : `<section #sec:${name}-${i} | Part ${i / 8}>\n\n`}Paragraph ${i}. ${'Some words that fill a line or more of the page. '.repeat(6)}${i === 1 ? '<note | A note.>' : ''}`).join('\n\n');
  const src = join(out, '..', 'beside-src');
  const write = (name, source) => { mkdirSync(dirname(join(src, name)), { recursive: true }); writeFileSync(join(src, name), source, 'utf8'); };
  write('index.emd', `<meta type=website>\n<title | Beside>\n</meta>\n\n<config editable />\n\n<nav>\n<item src="page" +homepage | Page>\n${Object.keys(BOOKS).map((b) => `<item src="${b}" | ${b}>`).join('\n')}\n</nav>\n`);
  write('page/index.emd', `<meta type=article slug=page>\n<title | Page>\n</meta>\n\n<config toc toc-location=left />\n\n${text('page')}\n`);
  for (const [book, config] of Object.entries(BOOKS)) {
    write(`${book}/index.emd`, `<meta type=book slug=${book}>\n<title | Book>\n</meta>\n\n<config ${config} />\n\n<chapter src=one.emd />\n\n<chapter src=two.emd />\n\n<chapter src=three.emd />\n`);
    for (const c of ['one', 'two', 'three']) write(`${book}/${c}.emd`, `<meta title="${c}" />\n\n${text(`${book}-${c}`)}\n`);
  }
  for (const args of [['index.emd', '-o', 'built'], ['page/index.emd', '--live', '-o', 'live-page'], ['lists/index.emd', '--live', '-o', 'live-lists'], ['no-lists/index.emd', '--live', '-o', 'live-no-lists']]) {
    const r = spawnSync(process.execPath, [CLI, 'build', join(src, args[0]), ...args.slice(1, -1), join(out, 'beside', args.at(-1))], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }

  const look = () => {
    const shows = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
    const across = (el) => { if (!el || !shows(el)) return null; const { left, width } = el.getBoundingClientRect(); return [Math.round(left), Math.round(width)]; };
    return {
      text: across([...document.querySelectorAll('main p')].find((el) => el.textContent.startsWith('Paragraph') && shows(el))), source: across(document.querySelector('.cm-editor')),
      lists: [...document.querySelectorAll('nav.enscribe-chapter-rail, nav.enscribe-onthispage')].filter(shows).map((el) => [el.className, ...across(el)].join(' ')),
      on: ['one', 'three'].filter((c) => [...document.querySelectorAll('main a:not(.enscribe-chapter-arrow)')].some((a) => shows(a) && new RegExp(`(^|=)${c}(\\.html)?$`).test(a.getAttribute('href')))),
      notes: [...document.querySelectorAll('main sidenote')].filter(shows).length, arrows: [...document.querySelectorAll('.enscribe-chapter-arrow')].filter(shows).length,
      wider: document.documentElement.scrollWidth - window.innerWidth,
    };
  };
  const failures = [];
  const measure = async (path, edit = '') => {
    const p = await browser.page(false);
    await p.setViewport({ width: WIDTHS.at(-1), height: 900 });
    await p.goto(`${base}/beside/${path}${edit}`);
    await p.waitFor('main p, .cm-content', 8000);
    const press = async (mode) => { await p.click(`button[data-enscribe-mode="${mode}"]`); await p.waitFor('.cm-content', 8000); await p.eval(() => new Promise((r) => setTimeout(r, 150))); };
    const each = async () => { const seen = {}; for (const w of WIDTHS) { await p.setViewport({ width: w, height: 900 }); await p.eval(() => new Promise((r) => setTimeout(r, 60))); seen[w] = await p.eval(look); } return seen; };
    if (edit) { await p.waitFor('.cm-content', 8000); await press('view'); }
    const read = await each();
    const printed = async () => { await p.emulatePrint(true); const seen = JSON.stringify(await each()); await p.emulatePrint(false); return seen; };
    const paper = await printed();
    const top = () => p.eval(() => { const el = [...document.querySelectorAll('main p')].find((x) => x.getBoundingClientRect().height && x.getBoundingClientRect().bottom > 0); return [el.textContent.slice(0, 13), Math.round(el.getBoundingClientRect().top)]; });
    await p.eval(() => { const el = [...document.querySelectorAll('main p')].find((x) => x.textContent.startsWith('Paragraph 12.')); window.scrollBy(0, el.getBoundingClientRect().top + 5); });
    const was = await top();
    await press('side');
    const is = await top();
    if (was[0] !== is[0] || Math.abs(was[1] - is[1]) > 2) failures.push(`${path}: in View ${was} was at the top; Side by side, ${is}`);
    const side = await each();
    if (await printed() !== paper) failures.push(`${path}: printed from Side by side, the page is laid out otherwise than from View`);
    await press('view'); const back = await each();
    await press('edit'); const alone = await each();
    for (const w of WIDTHS) {
      if (JSON.stringify(back[w]) !== JSON.stringify(read[w])) failures.push(`${path}, ${w}px: View after Side by side ${JSON.stringify(back[w])}; it was ${JSON.stringify(read[w])}`);
      if (alone[w].text) failures.push(`${path}, ${w}px: Edit must show the source alone`);
      if (JSON.stringify(alone[w].lists) !== JSON.stringify(read[w].lists)) failures.push(`${path}, ${w}px: in Edit the lists are ${JSON.stringify(alone[w].lists)}; in View ${JSON.stringify(read[w].lists)}`);
    }
    return { read, side };
  };
  const compare = (path, ordinary, chapter) => {
    for (const w of WIDTHS) {
      const [a, c] = [ordinary.side[w], chapter.side[w]];
      if (JSON.stringify([a.source, a.text]) !== JSON.stringify([c.source, c.text])) failures.push(`${path}, ${w}px, Side by side: the source and the text stand at ${JSON.stringify([c.source, c.text])}; those of an ordinary page at ${JSON.stringify([a.source, a.text])}`);
      if (c.lists.length) failures.push(`${path}, ${w}px: Side by side the lists are still there: ${c.lists.join('; ')}`);
      if (c.on.join() !== 'one,three') failures.push(`${path}, ${w}px: Side by side there are links to ${c.on.join() || 'no chapter'}`);
      if (c.arrows) failures.push(`${path}, ${w}px: Side by side the arrows stand over the page`);
      if (c.notes) failures.push(`${path}, ${w}px: Side by side the notes must stand at the end`);
      if (c.wider > 1) failures.push(`${path}, ${w}px: Side by side is ${c.wider}px wider than the screen`);
    }
  };
  const ordinary = await measure('built/');
  for (const book of Object.keys(BOOKS)) compare(book, ordinary, await measure(`built/${book}/two.html`));
  const live = await measure('live-page/', '?edit');
  for (const book of ['lists', 'no-lists']) compare(`live ${book}`, live, await measure(`live-${book}/`, '?chapter=two&edit'));
  assert.deepEqual(failures, [], `#722: a chapter beside its source, 960–1920px — got:\n  ${failures.join('\n  ')}`);
  console.log(`PASS: editable website — #722: a book's chapter beside its source stands as any page does, 960–1920px, with the book's lists in ${Object.keys(BOOKS).length} arrangements, built and live; the lists are back in View and Edit (Tier 2)`);
}
