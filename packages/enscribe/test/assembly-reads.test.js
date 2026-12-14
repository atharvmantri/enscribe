// #633 — the loader is the discovery: the files a master pulls in are exactly the files assembly
// reads for it (master-document.md §"The files assembly reads").
//
// Covers:
//   - assembleRecordingReads: every file assembly reads, each once, in the order asked; a file that
//     cannot be read is listed; a file that would close a cycle is not read and not listed; the
//     files the master names itself, structural entries first, then includes
//   - the live page (renderMasterAsync) fetches exactly those files, at every depth
//   - a one-level book's chapters are each parsed once, and its bibliography is never parsed as a
//     document (nothing parses a file only to find the files it names)
//   - the book editor opens each chapter on that chapter's own file
//
// Every live case runs the real browser entry in jsdom, with each file served by its full URL
// path (never by its last segment), so a wrongly composed folder 404s.

import assert from 'node:assert/strict';
import { JSDOM, VirtualConsole } from 'jsdom';
import { buildEnscribePipeline, assembleRecordingReads } from '../src/interpreter/index.js';
import { renderMasterAsync, mountLiveBook, getPipeline } from '../src/interpreter/browser.js';

const BASE = 'https://example.com/w/';

// A nested master: a chapter file that includes a file beside it and leads back to the master, an
// included file, and a chapter whose file is not there.
const NESTED = {
  'book.emd': '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src=ch/a.emd | A>\n\n<include src=parts/x.emd />\n\n<chapter src=gone.emd | Gone>\n',
  'ch/a.emd': 'Chapter A.\n\n<include src=sub.emd />\n\n<include src=../book.emd />\n',
  'ch/sub.emd': 'Sub words.\n',
  'parts/x.emd': 'X words.\n',
};

// A one-level book with a bibliography.
const FLAT = {
  'book.emd': '<meta type=book>\n<title | F</title>\n</meta>\n\n<chapter src=a.emd | A>\n<chapter src=b.emd | B>\n<chapter src=c.emd | C>\n\n<data>\n<library src=refs.bib />\n</data>\n',
  'a.emd': 'Chapter A cites <cite @k1>.\n',
  'b.emd': 'Chapter B.\n',
  'c.emd': 'Chapter C.\n',
  'refs.bib': '@book{k1, author={Doe, Jo}, title={T}, publisher={P}, year={2020}}\n',
};

// A jsdom page at `${BASE}${query}`; fetch serves `files` by the URL's full path under BASE.
function installDom(files, query = '') {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => { if (!/Not implemented/.test(err && err.message)) throw err; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: BASE + query, virtualConsole: vc });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch, warn: console.warn };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  const fetched = [];
  global.fetch = async (url) => {
    const u = new URL(String(url), dom.window.location.href);
    const key = u.href.startsWith(BASE) ? decodeURIComponent(u.href.slice(BASE.length).replace(/[?#].*$/, '')) : null;
    fetched.push(key ?? u.href);
    if (key != null && Object.prototype.hasOwnProperty.call(files, key)) {
      return { ok: true, status: 200, statusText: 'OK', text: async () => files[key] };
    }
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  console.warn = () => {};
  const restore = () => {
    global.window = orig.window;
    global.document = orig.document;
    Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
    Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
    global.fetch = orig.fetch;
    console.warn = orig.warn;
  };
  return { dom, fetched, restore };
}

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));

export async function run() {
  let passed = 0;

  // ── the reader's two lists ──────────────────────────────────────────────────────
  {
    const proc = buildEnscribePipeline({});
    const { read, named } = assembleRecordingReads({
      source: NESTED['book.emd'],
      selfSrc: 'book.emd',
      parse: (s) => proc.parse(s),
      readFile: (name) => { if (!(name in NESTED)) throw new Error(`no such file: ${name}`); return NESTED[name]; },
    });
    assert.deepEqual(read, ['ch/a.emd', 'ch/sub.emd', 'parts/x.emd', 'gone.emd'],
      'every file assembly reads, once, in the order asked; the missing file listed; the master (a cycle) not read');
    assert.deepEqual(named, ['ch/a.emd', 'gone.emd', 'parts/x.emd'],
      'the files the master names itself: its structural entries first, then its includes (the book editor matches them to chapters by position)');
    console.log('PASS: #633 — assembly\'s reader lists every file it reads, and the files the master names itself');
    passed++;
  }

  // ── the live page fetches exactly the files assembly reads ──────────────────────
  {
    const { fetched, restore } = installDom(NESTED);
    try {
      const html = await renderMasterAsync(NESTED['book.emd'], { masterName: 'book.emd' });
      assert.deepEqual([...new Set(fetched)].sort(), ['ch/a.emd', 'ch/sub.emd', 'gone.emd', 'parts/x.emd'],
        'the live page fetches exactly the files assembly reads, at every depth');
      assert.equal(fetched.length, new Set(fetched).size, 'each file is fetched once');
      assert.match(html, /Sub words\./, 'a file named two levels down is on the page');
      assert.match(html, /could not load &#x3C;chapter src=gone\.emd>|could not load &lt;chapter src=gone\.emd&gt;/, 'the missing chapter is flagged where it stands');
    } finally { restore(); }
    console.log('PASS: #633 — the live page fetches exactly the files assembly reads, each once');
    passed++;
  }

  // ── a one-level book: each chapter parsed once; its bibliography never parsed as a document ──
  {
    const { fetched, restore } = installDom(FLAT);
    const proc = getPipeline({});
    const origParse = proc.parse;
    const parsedTexts = [];
    proc.parse = function (s, ...rest) { parsedTexts.push(String(s)); return origParse.call(this, s, ...rest); };
    try {
      const html = await renderMasterAsync(FLAT['book.emd'], { masterName: 'book.emd' });
      for (const ch of ['a.emd', 'b.emd', 'c.emd']) {
        assert.equal(parsedTexts.filter((t) => t === FLAT[ch]).length, 1, `${ch} is parsed once`);
      }
      assert.equal(parsedTexts.filter((t) => t === FLAT['refs.bib']).length, 0, 'the bibliography is never parsed as a document');
      assert.ok(fetched.includes('refs.bib'), 'the bibliography is fetched with the first wave');
      assert.match(html, /Doe/, 'the citation resolves from the fetched bibliography');
    } finally { proc.parse = origParse; restore(); }
    console.log('PASS: #633 — a one-level book parses each chapter once; its bibliography is fetched, never parsed as a document');
    passed++;
  }

  // ── the book editor opens each chapter on that chapter's own file ───────────────
  {
    const { dom, restore } = installDom(FLAT);
    try {
      const root = document.getElementById('root');
      const opened = [];
      const editor = { mount(_el, { value }) { opened.push(value); return { destroy() {} }; } };
      await mountLiveBook(root, FLAT['book.emd'], { masterName: 'book.emd', editor, editDebounceMs: 0 });
      for (const stem of ['a', 'b', 'c']) {
        dom.window.history.pushState(null, '', `?chapter=${stem}`);
        dom.window.dispatchEvent(new dom.window.Event('popstate'));
        await tick();
      }
      assert.deepEqual(opened, [FLAT['a.emd'], FLAT['b.emd'], FLAT['c.emd']], 'each chapter opens its own file');
    } finally { restore(); }
    console.log('PASS: #633 — the book editor opens each chapter on its own file, from assembly\'s list');
    passed++;
  }

  console.log(`assembly-reads (#633): ${passed}/4 passed`);
}
