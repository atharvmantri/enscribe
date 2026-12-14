// #626 — what travels with a document (delivery-modes.md §"What travels with a document"), through
// the command line a reader types: `enscribe build … --live` and `enscribe build … --single-file`.
//
// Covers:
//   - a live folder holds every file the paper reads, shows and links to, and the served page is whole
//   - a one-file page carries the source exactly as written, and beside it the files the paper reads
//     and shows; not a file it only links to; the page is whole from what it carries
//   - the run's words: the files carried or copied, each file not there once, each linked file not
//     carried once; never "self-contained", never "load from the web"
//   - a paper kept in several files is carried whole and opens read-only, and the run says so
//   - a book's chapter, with its own library and table beside it, travels in the live folder
//
// The live pages are mounted with the real browser entry in jsdom; files are served by their full
// path, so a file the folder lacks is a 404.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { JSDOM, VirtualConsole } from 'jsdom';
import { mountLiveShell, mountLiveDocument } from '../../enscribe/src/interpreter/browser.js';

const CLI = join(import.meta.dirname, '..', 'bin', 'enscribe.js');
const BASE = 'https://example.com/live/';
const BIB = '@book{k1, author={Doe, Jo}, title={A Title}, publisher={P}, year={2020}}\n';
const CSV = 'minute,temperature\n0,82\n5,71\n';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const PAPER = [
  '<meta type=article>', '<title | T>', '</meta>', '',
  'Cites <cite @k1>. See <a href=supp.pdf | the supplement>.', '',
  '<fig #fig:p src=pic.png | A picture.>', '',
  '<fig #fig:gone src=missing.png | A picture that is not there.>', '',
  '<table #tab:t csv src=data.csv caption="Readings." />', '',
  '<data>', '<library src=refs.bib />', '</data>', '',
].join('\n');

const MULTI = [
  '<meta type=article>', '<title | M>', '</meta>', '',
  'Main words.', '',
  '<include src=parts/app.emd />', '',
].join('\n');

function writeTree(dir, files) {
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), bytes);
  }
}

function paperDir() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-travel-'));
  writeTree(dir, {
    'paper.emd': PAPER, 'refs.bib': BIB, 'data.csv': CSV, 'pic.png': PNG, 'supp.pdf': '%PDF-1.4 a supplement\n',
    'multi.emd': MULTI, 'parts/app.emd': 'Appendix words.\n\n<fig #fig:plot src=plot.png | A plot.>\n', 'parts/plot.png': PNG,
  });
  return dir;
}

/** Run the command line in `cwd`; return its exit code and everything it printed. */
function enscribe(cwd, args) {
  const r = spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, said: `${r.stdout}${r.stderr}` };
}

const count = (hay, needle) => hay.split(needle).length - 1;

// The globals the browser entry needs, on a jsdom page at BASE; fetch serves `serve(rel)`.
async function withPage(serve, fn) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => { if (!/Not implemented/.test(err && err.message)) throw err; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="enscribe-book-root"></div></body></html>', { url: BASE, virtualConsole: vc });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch, warn: console.warn };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  const missed = [];
  global.fetch = async (url) => {
    const u = new URL(String(url), dom.window.location.href);
    const rel = u.href.startsWith(BASE) ? decodeURIComponent(u.href.slice(BASE.length).replace(/[?#].*$/, '')) : u.href;
    const body = serve(rel);
    if (body != null) return { ok: true, status: 200, statusText: 'OK', text: async () => body };
    missed.push(rel);
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  console.warn = () => {};
  try {
    await fn(document.getElementById('enscribe-book-root'));
    await new Promise((r) => setTimeout(r, 30));
    return { missed, root: document.getElementById('enscribe-book-root') };
  } finally {
    global.window = orig.window;
    global.document = orig.document;
    Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
    Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
    global.fetch = orig.fetch;
    console.warn = orig.warn;
  }
}

const serveFolder = (out) => (rel) => {
  const p = join(out, rel);
  return p.startsWith(out) && existsSync(p) && statSync(p).isFile() ? readFileSync(p, 'utf8') : null;
};

/** The source and the carried files of a one-file page, as its shell reads them. */
function readOneFilePage(html) {
  const doc = new JSDOM(html).window.document;
  const source = doc.getElementById('enscribe-source')?.content?.textContent ?? null;
  const block = doc.getElementById('enscribe-files');
  return { source, files: block ? JSON.parse(block.textContent) : null, html };
}

const page = (root) => root.textContent.replace(/\s+/g, ' ');

export async function run_tests() {
  let passed = 0;
  const failures = [];
  const cases = [];
  const kase = (name, fn) => cases.push([name, fn]);

  kase('a live folder holds every file the paper reads, shows and links to', async () => {
    const dir = paperDir();
    const { code, said } = enscribe(dir, ['build', 'paper.emd', '--live', '--assets', 'cdn', '-o', 'live']);
    assert.equal(code, 0, said);
    for (const f of ['refs.bib', 'data.csv', 'pic.png', 'supp.pdf']) assert.ok(existsSync(join(dir, 'live', f)), `the folder holds ${f}`);
    const { missed, root } = await withPage(serveFolder(join(dir, 'live')), () => mountLiveShell('#enscribe-book-root', 'paper.emd', {}));
    assert.deepEqual(missed, [], 'the page reads nothing the folder lacks');
    assert.match(page(root), /Doe/, 'the citation resolves');
    assert.match(root.innerHTML, /<td>82<\/td>/, 'the table shows its rows');
    for (const f of ['refs.bib', 'data.csv', 'pic.png', 'supp.pdf']) assert.ok(said.includes(f), `the run names ${f}:\n${said}`);
    assert.equal(count(said, 'missing.png'), 1, `the run names the file that is not there, once:\n${said}`);
    assert.doesNotMatch(said, /self-contained/, 'the run does not call the folder self-contained');
  });

  kase('a one-file page carries the source as written and the files it reads and shows', async () => {
    const dir = paperDir();
    const { code, said } = enscribe(dir, ['build', 'paper.emd', '--single-file', '--assets', 'cdn', '-o', 'paper.html']);
    assert.equal(code, 0, said);
    const { source, files } = readOneFilePage(readFileSync(join(dir, 'paper.html'), 'utf8'));
    assert.equal(source, PAPER, 'the source is the paper, byte for byte');
    assert.ok(files, 'the page carries a block of files');
    assert.deepEqual(Object.keys(files).sort(), ['data.csv', 'pic.png', 'refs.bib'], 'it carries what the paper reads and shows, not what it only links to');
    const { missed, root } = await withPage(() => null, (el) => mountLiveDocument(el, source, { masterName: 'paper.emd', files }));
    assert.deepEqual(missed, [], 'the page fetches nothing');
    assert.match(page(root), /Doe/, 'the citation resolves from the carried library');
    assert.match(root.innerHTML, /<td>82<\/td>/, 'the table shows the carried rows');
    assert.ok([...root.querySelectorAll('img')].some((i) => i.getAttribute('src').startsWith('data:image/png;base64,')), 'the carried picture is shown');
    for (const f of ['refs.bib', 'data.csv', 'pic.png']) assert.ok(said.includes(f), `the run names ${f}:\n${said}`);
    assert.equal(count(said, 'supp.pdf'), 1, `the run names the linked file it did not carry, once:\n${said}`);
    assert.equal(count(said, 'missing.png'), 1, `the run names the file that is not there, once:\n${said}`);
    assert.doesNotMatch(said, /self-contained|load from the web/, `the run says neither "self-contained" nor "load from the web":\n${said}`);
  });

  kase('a paper kept in several files is carried whole and opens read-only', async () => {
    const dir = paperDir();
    const { code, said } = enscribe(dir, ['build', 'multi.emd', '--single-file', '--assets', 'cdn', '-o', 'multi.html']);
    assert.equal(code, 0, said);
    const { source, files, html } = readOneFilePage(readFileSync(join(dir, 'multi.html'), 'utf8'));
    assert.equal(source, MULTI, 'the source is the paper, byte for byte');
    assert.deepEqual(Object.keys(files ?? {}).sort(), ['parts/app.emd', 'parts/plot.png'], 'the included file and its picture are carried');
    assert.doesNotMatch(html, /editorFactory/, 'no editor is wired: the page opens read-only');
    assert.match(said, /read-only/, `the run says the page opens read-only:\n${said}`);
    assert.doesNotMatch(said, /self-contained|load from the web/, `the run says neither "self-contained" nor "load from the web":\n${said}`);
    const { missed, root } = await withPage(() => null, (el) => mountLiveDocument(el, source, { masterName: 'multi.emd', files }));
    assert.deepEqual(missed, [], 'the page fetches nothing');
    assert.match(page(root), /Appendix words\./, 'the included text is on the page');
    assert.ok([...root.querySelectorAll('img')].some((i) => i.getAttribute('src').startsWith('data:image/png;base64,')), 'the included file\'s picture is shown');
  });

  kase('a book\'s chapter, with its own library and table, travels in the live folder', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-travel-'));
    writeTree(dir, {
      'book.emd': '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src=ch/one.emd | One>\n',
      'ch/one.emd': 'Chapter one cites <cite @k1>.\n\n<table csv src=data.csv />\n\n<data>\n<library src=refs.bib />\n</data>\n',
      'ch/refs.bib': BIB, 'ch/data.csv': CSV,
    });
    const { code, said } = enscribe(dir, ['build', 'book.emd', '--live', '--assets', 'cdn', '-o', 'live']);
    assert.equal(code, 0, said);
    for (const f of ['ch/one.emd', 'ch/refs.bib', 'ch/data.csv']) assert.ok(existsSync(join(dir, 'live', f)), `the folder holds ${f}`);
  });

  kase('a file outside the document\'s folder is read where it is: carried in a one-file page, said and not copied by a live folder', async () => {
    const root = mkdtempSync(join(tmpdir(), 'enscribe-travel-'));
    writeTree(root, {
      'shared/zotero.bib': BIB, 'shared/up.png': PNG,
      'doc/paper.emd': `<meta type=article>\n<title | O>\n</meta>\n\nCites <cite @k1>.\n\n<fig #fig:u src=../shared/up.png | Above.>\n\nSee <a href=nowhere.pdf | a file>.\n\n<data>\n<library src=${join(root, 'shared', 'zotero.bib')} />\n</data>\n`,
    });
    const doc = join(root, 'doc');
    const live = enscribe(doc, ['build', 'paper.emd', '--live', '--assets', 'cdn', '-o', 'live']);
    assert.equal(live.code, 0, live.said);
    assert.ok(!existsSync(join(doc, 'shared')), 'nothing is written outside the live folder');
    assert.match(live.said, /names \.\.\/shared\/up\.png, which is outside its folder/, `the live folder says what it does not hold:\n${live.said}`);
    assert.match(live.said, /links to nowhere\.pdf, which is not there/, `a link that is not there is said as a link:\n${live.said}`);
    const one = enscribe(doc, ['build', 'paper.emd', '--single-file', '--assets', 'cdn', '-o', 'paper.html']);
    assert.equal(one.code, 0, one.said);
    const { source, files } = readOneFilePage(readFileSync(join(doc, 'paper.html'), 'utf8'));
    assert.ok(files && files['../shared/up.png'] && files[join(root, 'shared', 'zotero.bib')], 'the one-file page carries both, by their names');
    const { missed, root: el } = await withPage(() => null, (mount) => mountLiveDocument(mount, source, { masterName: 'paper.emd', files }));
    assert.deepEqual(missed, [], 'the page fetches nothing');
    assert.match(page(el), /Doe/, 'the citation resolves from the carried library');
  });

  for (const [name, fn] of cases) {
    try { await fn(); passed++; console.log(`PASS: #626 — ${name}`); } catch (err) { failures.push(`${name}: ${(err && err.message ? err.message : String(err)).split('\n')[0]}`); }
  }
  console.log(`files-travel (#626): ${passed}/${cases.length} passed`);
  if (failures.length) throw new Error(`files-travel (#626): ${failures.length} failed:\n  ${failures.join('\n  ')}`);
}
