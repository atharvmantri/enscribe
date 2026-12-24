// A data table loads its file the same way everywhere, and every output draws from its one read
// (table.md, "Reading a data table"; #860, #862, #871; reply 6 to session 41, conditions 1, 5 and 6).
//
//   - the command line: the rows of a file named by its ending, and a missing file said once, at the
//     table's line
//   - a built page: a live folder, mounted with the browser entry, fetches the file and shows the rows
//   - the browser's editor: the preview shows the rows, after an edit too, and the console says a
//     missing file once
//   - the JATS export: rows for a table from a file, a JSON table, a YAML table and a dataset kept in a
//     file (#871), and a valid document for a table whose file is missing
//   - the Pandoc export: the same rows, and nothing said of its own for a table the render said it
//     could not read
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { run } from '../src/cli.js';
import { buildLiveFolder } from '../src/build-live.js';
import { exportPandocTree } from '../src/pandoc-export.js';
import { mountLiveShell } from '../../enscribe/src/interpreter/browser.js';
import { validateFile } from './xmllint.js';

const PAPER = `<meta type=article>
<title | Yields>
</meta>

<table #tab:y src=data/yields.csv caption="Yield by crop" />

<table #tab:j json caption="In JSON">
[{"crop": "Maize", "yield": 5.2}]
</table>

<table #tab:m yaml caption="In YAML">
- crop: Oats
  yield: 2.9
</table>

<table #tab:h src="@harvest" caption="From a dataset" />

<table #tab:g src=nothere.csv caption="Gone" />

<data>
<dataset #harvest src=data/harvest.csv />
</data>
`;
const GONE_LINE = 18;
const GONE = 'Table: could not load nothere.csv: file not found.';
const FILES = {
  'paper.emd': PAPER,
  'data/yields.csv': 'crop,yield\nWheat,3.1\nRice,4.5\n',
  'data/harvest.csv': 'crop,yield\nBarley,3.8\n',
};
const ROWS = ['Rice', 'Maize', 'Oats', 'Barley'];

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-data-tables-'));
  for (const [name, text] of Object.entries(FILES)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const sink = () => { let text = ''; return { write(s) { text += s; }, get text() { return text; } }; };
const count = (text, words) => text.split(words).length - 1;
const textOf = (inlines) => (inlines ?? []).map((i) => (i.t === 'Str' ? i.c : i.t === 'Space' ? ' ' : '')).join('');

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('the command line: a file named by its ending is read, and a missing file is said once at the table\'s line', () => {
  const dir = folder();
  const out = sink();
  const err = sink();
  const code = run(['render', join(dir, 'paper.emd')], { stdout: out, stderr: err });
  assert.equal(code, 0);
  for (const cell of ['crop', 'Wheat', ...ROWS]) assert.ok(out.text.includes(`>${cell}</t`), `the page shows ${cell}`);
  assert.equal(count(err.text, GONE), 1, `the terminal says it once:\n${err.text}`);
  assert.match(err.text, new RegExp(`\\b${GONE_LINE}:\\d+(-\\d+:\\d+)? warning ${GONE.replace(/\./g, '\\.')}`), 'at the table\'s line');
});

test('a dataset kept in a file, declared in an included file in another folder, reads its file from that folder', () => {
  const dir = folder();
  mkdirSync(join(dir, 'parts'), { recursive: true });
  writeFileSync(join(dir, 'parts/more.emd'), '<table #tab:x src="@extra" caption="Extra" />\n\n<data>\n<dataset #extra src=extra.csv />\n</data>\n');
  writeFileSync(join(dir, 'parts/extra.csv'), 'crop,yield\nSpelt,2.2\n');
  writeFileSync(join(dir, 'book.emd'), '<meta type=article>\n<title | Included>\n</meta>\n\n<include src=parts/more.emd />\n');
  const out = sink();
  const err = sink();
  assert.equal(run(['render', join(dir, 'book.emd')], { stdout: out, stderr: err }), 0, err.text);
  assert.ok(out.text.includes('>Spelt</td>'), `the rows of parts/extra.csv are shown:\n${err.text}`);
  assert.ok(!/Table:/.test(err.text), `nothing is said about the table:\n${err.text}`);
});

test('the JATS export writes the rows of a file, JSON, YAML and dataset table, and stays valid when a file is missing (#871)', () => {
  const dir = folder();
  const out = sink();
  const err = sink();
  const code = run(['export-jats', join(dir, 'paper.emd')], { stdout: out, stderr: err });
  assert.equal(code, 0, err.text);
  for (const cell of ROWS) assert.ok(out.text.includes(`<td>${cell}</td>`), `the export holds the row of ${cell}`);
  assert.ok(!/<!-- (table data|unsupported table format|table parse error)/.test(out.text), 'no placeholder in place of rows');
  assert.equal(count(err.text, GONE), 1, `the terminal says the missing file once:\n${err.text}`);
  const xml = join(dir, 'paper.xml');
  writeFileSync(xml, out.text);
  assert.equal(validateFile(xml), null, 'the export is a valid JATS document');
});

test('the Pandoc export draws the same rows, and says nothing of its own for a table the render could not read', () => {
  const dir = folder();
  const reports = [];
  const { tree, file } = exportPandocTree(PAPER, join(dir, 'paper.emd'), { onDropped: (m) => reports.push(m) });
  const tables = tree.blocks.filter((b) => b.t === 'Table');
  const cells = JSON.stringify(tables);
  for (const cell of ROWS) assert.ok(cells.includes(`"${cell}"`), `the tree holds the row of ${cell}`);
  assert.equal(tables.length, 4, 'four tables have rows; the missing file\'s table keeps its caption alone');
  const gone = tree.blocks.find((b) => b.t === 'Div' && b.c[0][0] === 'tab:g');
  assert.ok(gone && gone.c[1].some((b) => b.t === 'Para' && /Gone/.test(textOf(b.c))), 'its caption is kept, under its id');
  assert.equal(file.messages.filter((m) => m.reason === GONE).length, 1, 'the render says it once');
  assert.deepEqual(reports.filter((m) => /nothere|table/i.test(m)), [], 'the export says nothing of its own about it');
});

// ── The browser: a built page and the editor ──────────────────────────────────────────────────

const BASE = 'https://example.com/paper/';

/** Install a page at BASE whose fetch serves `dir`'s files by their full path; return what to undo. */
function installPage(dir) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (e) => { if (!/Not implemented/.test(e && e.message)) throw e; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: BASE, virtualConsole: vc });
  dom.window.matchMedia = () => ({ matches: true, addEventListener() {} });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch, warn: console.warn, error: console.error };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  const said = [];
  console.warn = (...a) => said.push(a.join(' '));
  console.error = (...a) => said.push(a.join(' '));
  const fetched = [];
  global.fetch = async (url) => {
    const u = new URL(String(url), BASE);
    const rel = u.href.startsWith(BASE) ? decodeURIComponent(u.href.slice(BASE.length).replace(/[?#].*$/, '')) : null;
    const p = rel != null ? join(dir, rel) : null;
    fetched.push(rel ?? u.href);
    if (p && existsSync(p) && statSync(p).isFile()) return { ok: true, status: 200, statusText: 'OK', text: async () => readFileSync(p, 'utf8') };
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  const undo = () => {
    global.window = orig.window;
    global.document = orig.document;
    Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
    Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
    global.fetch = orig.fetch;
    console.warn = orig.warn;
    console.error = orig.error;
  };
  return { said, fetched, undo };
}

test('a built page fetches the table\'s file and shows its rows; the console says the missing file once', async () => {
  const dir = folder();
  const live = join(dir, 'live');
  const quiet = console.warn;
  console.warn = () => {};
  try { buildLiveFolder({ master: join(dir, 'paper.emd'), outDir: live, delivery: 'cdn' }); } finally { console.warn = quiet; }
  assert.ok(existsSync(join(live, 'data/yields.csv')) && existsSync(join(live, 'data/harvest.csv')), 'the live folder holds the files the tables read');
  const page = installPage(live);
  try {
    await mountLiveShell('#root', 'paper.emd', {});
    await new Promise((r) => setTimeout(r, 30));
    const html = document.getElementById('root').innerHTML;
    for (const cell of ROWS) assert.ok(html.includes(`>${cell}</td>`), `the page shows ${cell}`);
    assert.equal(page.said.filter((s) => s.includes(GONE)).length, 1, `the console says it once:\n${page.said.join('\n')}`);
  } finally { page.undo(); }
});

test('the browser\'s editor shows the rows, keeps them after an edit, and the console says the missing file once', async () => {
  const dir = folder();
  const page = installPage(dir);
  const s = { onChange: null };
  const editorFactory = async () => ({ mount(el, { onChange }) { s.onChange = onChange; return { destroy() {} }; } });
  try {
    const root = await mountLiveShell('#root', 'paper.emd', { editorFactory, edit: true, editDebounceMs: 0 });
    const preview = () => root.querySelector('[data-edit-pane="preview"]')?.innerHTML ?? '';
    for (const cell of ROWS) assert.ok(preview().includes(`>${cell}</td>`), `the preview shows ${cell}`);
    assert.equal(page.said.filter((x) => x.includes(GONE)).length, 1, `the console says it once:\n${page.said.join('\n')}`);
    s.onChange(PAPER.replace('Yield by crop', 'Yield by crop, edited'));
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(preview().includes('Yield by crop, edited'), 'the edit is shown');
    for (const cell of ROWS) assert.ok(preview().includes(`>${cell}</td>`), `after the edit the preview still shows ${cell}`);
  } finally { page.undo(); }
});

export async function run_tests() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { await fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  console.log(`data-table-surfaces: ${CASES.length - failed.length}/${CASES.length} passed`);
  if (failed.length) throw new Error(`data-table-surfaces: ${failed.length} of ${CASES.length} cases failed`);
}
