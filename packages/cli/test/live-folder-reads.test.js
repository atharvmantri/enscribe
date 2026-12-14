// #633 — a live folder holds every file its live page reads (master-document.md §"The files assembly
// reads"): the folder's copy list and the live page's reads both come from assembly, so the page asks
// the folder for nothing it lacks — apart from a file the document names that is not there.
//
// Each case builds a live folder with the command line's builder, then mounts it with the real browser
// entry in jsdom, each file served by its full path under the folder (never by its last segment), and
// lists what the page asked for and did not get.
//
// Covers:
//   - a book whose chapter file includes a file beside it and names a section file; a chapter whose
//     file is not there (the one miss, flagged on the page)
//   - a website whose page is given by a bare name and includes a file that leads back to the page
//     (the live page names the page's own file by a rule of its own, so the folder's list must not be
//     shorter than its reads)

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildLiveFolder } from '../src/build-live.js';
import { mountLiveShell } from '../../enscribe/src/interpreter/browser.js';

const BASE = 'https://example.com/live/';

function writeTree(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

// Mount the live folder `out` at BASE; return every path under BASE the page asked for and did not get.
async function mountFolder(out, masterName) {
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
    const rel = u.href.startsWith(BASE) ? decodeURIComponent(u.href.slice(BASE.length).replace(/[?#].*$/, '')) : null;
    const p = rel != null ? join(out, rel) : null;
    if (p && p.startsWith(out) && existsSync(p) && statSync(p).isFile()) {
      return { ok: true, status: 200, statusText: 'OK', text: async () => readFileSync(p, 'utf8') };
    }
    missed.push(rel ?? u.href);
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  console.warn = () => {};
  try {
    await mountLiveShell('#enscribe-book-root', masterName, {});
    await new Promise((r) => setTimeout(r, 30));
    return { missed, html: document.getElementById('enscribe-book-root').innerHTML };
  } finally {
    global.window = orig.window;
    global.document = orig.document;
    Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
    Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
    global.fetch = orig.fetch;
    console.warn = orig.warn;
  }
}

export async function run_tests() {
  let passed = 0;
  const quiet = console.warn;

  // ── a book with nested files and a chapter whose file is not there ──────────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-live-reads-'));
    writeTree(dir, {
      'book.emd': '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src=ch/a.emd | A>\n<chapter src=gone.emd | Gone>\n<chapter src=b.emd | B>\n',
      'ch/a.emd': 'Chapter A.\n\n<include src=parts/x.emd />\n\n<section src=s.emd | S>\n',
      'ch/parts/x.emd': 'X words.\n',
      'ch/s.emd': 'Section words.\n',
      'b.emd': 'Chapter B.\n',
    });
    const out = join(dir, 'live');
    console.warn = () => {};
    try { buildLiveFolder({ master: join(dir, 'book.emd'), outDir: out, delivery: 'cdn' }); } finally { console.warn = quiet; }
    const { missed } = await mountFolder(out, 'book.emd');
    assert.deepEqual(missed, ['gone.emd'], 'the live page asks the folder for nothing it lacks, apart from the missing chapter');
    console.log('PASS: #633 — a book\'s live folder holds every file its live page reads, at every depth');
    passed++;
  }

  // ── a website page given by a bare name, whose included file leads back to the page ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-live-reads-'));
    writeTree(dir, {
      'site.emd': '<meta type=website title="S" />\n\n<nav>\n<item src=about | About>\n</nav>\n',
      'about.emd': '<meta title="About" />\n\nAbout words.\n\n<include src=part.emd />\n',
      'part.emd': 'Part words.\n\n<include src=about.emd />\n',
    });
    const out = join(dir, 'live');
    console.warn = () => {};
    try { buildLiveFolder({ master: join(dir, 'site.emd'), outDir: out, delivery: 'cdn' }); } finally { console.warn = quiet; }
    const { missed } = await mountFolder(out, 'site.emd');
    assert.deepEqual(missed.filter((m) => !/favicon/.test(m)), [], 'the live page asks the folder for nothing it lacks');
    console.log('PASS: #633 — a website\'s live folder holds every file its live page reads, a loop back to a bare-name page included');
    passed++;
  }

  console.log(`live-folder-reads (#633): ${passed}/2 passed`);
}
