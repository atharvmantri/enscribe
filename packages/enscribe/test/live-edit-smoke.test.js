// Edit loop — browser-entry smoke (the #203 payoff, DOM half).
//
// Drives the REAL mountLiveBook edit mode in a jsdom document, through a FAKE editor
// adapter (CodeMirror 6 needs real browser layout and does NOT run in jsdom — the engine
// owns the loop, the adapter only creates the editing surface, so the loop is testable here
// while real CodeMirror is a browser-only your-eyes check). Proves the DOM loop: mount →
// open a chapter (editor mounts with that chapter's source) → "type" (call onChange) → after
// the debounce the preview pane re-renders the edited chapter, and a structural edit's new
// number shows in a DIFFERENT chapter when navigated to. The byte-level incremental-rebuild
// correctness is pinned separately by live-edit-loop.test.js (Node).

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { mountLiveBook } from '../src/interpreter/browser.js';
import { buildEditFrame } from '../src/master-document/live-edit-view.js';

const BOOK_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'master-book');
const readBook = (name) => readFileSync(join(BOOK_DIR, name), 'utf8');
const BOOK_MASTER = readBook('master-book.emd');
const CHILDREN = {
  'preface.emd': readBook('preface.emd'),
  'chapter-1.emd': readBook('chapter-1.emd'),
  'chapter-2.emd': readBook('chapter-2.emd'),
  'appendix.emd': readBook('appendix.emd'),
};

function installDom() {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', {
    url: 'https://example.com/book/',
  });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  global.fetch = async (url) => {
    const name = String(url).split('/').pop();
    if (Object.prototype.hasOwnProperty.call(CHILDREN, name)) {
      return { ok: true, status: 200, statusText: 'OK', text: async () => CHILDREN[name] };
    }
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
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

// Navigate to a chapter via the `?chapter=` route (pushState + popstate — the standalone edit router's path).
function gotoChapter(dom, stem) {
  dom.window.history.pushState(null, '', `?chapter=${stem}`);
  dom.window.dispatchEvent(new dom.window.Event('popstate'));
}
// A chapter's text is drawn when it comes into sight.
const press = (mode) => document.querySelector(`button[data-enscribe-mode="${mode}"]`).click();

// A fake editor adapter: records the latest mount (so the test can read the value the engine
// handed it and call onChange to "type"), and counts destroys (to prove re-mount on navigate).
function makeFakeEditor() {
  const state = { mounts: 0, destroys: 0, value: null, onChange: null, mountEl: null };
  const editor = {
    mount(mountEl, { value, onChange }) {
      state.mounts += 1;
      state.value = value;
      state.onChange = onChange;
      state.mountEl = mountEl;
      mountEl.setAttribute('data-editor-mounted', '1');
      return { destroy() { state.destroys += 1; mountEl.removeAttribute('data-editor-mounted'); } };
    },
  };
  return { editor, state };
}

export async function run() {
  const { dom, orig } = installDom();
  const { editor, state } = makeFakeEditor();
  try {
    // ── mount in edit mode: the empty hash still lands on the cover (no editor there) ─────
    const root = await mountLiveBook('#root', BOOK_MASTER, { editor, editDebounceMs: 0 });
    assert.ok(root.innerHTML.includes('Select a chapter to begin reading.') && state.mounts === 0,
      'edit mode still opens on the cover; the cover has no editor');

    // ── open chapter 1: the editor mounts with chapter 1's source; the preview shows fig 1.1
    gotoChapter(dom, 'counting-elephants');
    assert.strictEqual(state.mounts, 1, 'opening a chapter mounts the editor once');
    assert.ok(root.querySelector('[data-edit-pane="source"][data-editor-mounted="1"]'),
      'the editor is mounted into the source pane');
    assert.ok(state.value.includes('Aerial Transects'),
      'the editor is handed THIS chapter\'s source (chapter 1)');
    const preview = () => root.querySelector('[data-edit-pane="preview"]').innerHTML;
    assert.ok(preview().includes('id="fig:transect"') && preview().includes('Figure 1.1.'),
      'the preview pane renders chapter 1 live (fig:transect as Figure 1.1)');
    console.log('PASS: edit-loop DOM — opening a chapter mounts the editor + renders the live preview');

    // ── the editor's frame stands in the chapter's own layout: the chapter rail (left), the on-this-page rail
    //    (right), and the frame in the content column (#718: the reading view itself, not a second one).
    assert.ok(root.querySelector('nav.enscribe-chapter-rail'),
      'edit view: the left chapter rail is present');
    assert.ok(root.querySelector('nav.enscribe-onthispage'),
      'edit view: the on-this-page rail is present ');
    assert.ok(root.querySelector('.enscribe-layout--book > .enscribe-book-dock--left > nav.enscribe-chapter-rail')
      && root.querySelector('.enscribe-layout--book > .enscribe-book-dock--right > nav.enscribe-onthispage'),
      'edit view: the book\'s one layout (#952) — the chapter rail in the left box, on-this-page in the right one');
    assert.ok(root.querySelector('main.enscribe-body .enscribe-edit-main [data-edit-pane="preview"]'),
      'edit view: the editor\'s frame sits inside the content column (no nested <main>)');
    console.log('PASS: book chapter edit view — the chapter\'s own layout, with the editor in the content column');

    // ── "type" a structural edit: insert a figure before fig:transect → it renumbers to 1.2
    const editedCh1 = CHILDREN['chapter-1.emd'].replace(
      '<fig #fig:transect',
      '<fig #fig:newcount src=newcount.png | A newly added preliminary count.>\n\n<fig #fig:transect',
    );
    state.onChange(editedCh1);
    press('view');
    assert.ok(preview().includes('id="fig:newcount"'),
      'View shows the chapter with the inserted figure');
    assert.ok(preview().includes('Figure 1.2.'),
      'the edit renumbered fig:transect to Figure 1.2 in the live preview');
    assert.strictEqual(state.mounts, 1,
      'the preview update did NOT remount the editor (cursor/focus preserved)');
    console.log('PASS: edit-loop DOM — after typing, View shows the current chapter\'s new text; the editor stays');
    press('edit');

    // ── the structural edit is consistent across chapters: chapter 2\'s cross-reference follows ──
    gotoChapter(dom, 'estimating-browse-pressure');
    assert.strictEqual(state.destroys, 1, 'navigating away destroyed the chapter-1 editor');
    assert.strictEqual(state.mounts, 2, 'and mounted a fresh editor for chapter 2');
    assert.ok(state.value.includes('Browse Scoring'), 'chapter 2\'s source is handed to the editor');
    assert.ok(preview().includes('<a href="?chapter=counting-elephants#fig:transect" class="xref">figure 1.2</a>'),
      'chapter 2\'s CROSS-chapter cross-reference shows the new number (figure 1.2) and leads to the other chapter, as reading\'s does (#718)');
    console.log('PASS: edit-loop DOM — a structural edit\'s renumber shows in a referencing chapter on navigate');
  } finally {
    restoreDom(orig);
  }

  // ── page-owns-convergence: the edit view does NOT impose a competing layout ───────────
  // The preview pane holds the page's OWN render framed like read mode: it carries the `content` class
  // (read-mode framing), and there is NO `enscribe-layout--edit` wrapper (which signalled a competing
  // layout). So a config-toc article's rail / a book's rails lay out in preview exactly as in read mode.
  {
    const view = buildEditFrame();
    assert.ok(!view.includes('enscribe-layout--edit'),
      'the edit view has NO competing enscribe-layout--edit wrapper (the page owns its layout)');
    assert.ok(view.includes('content" data-edit-pane="preview"'),
      'the preview pane carries the `content` class — framing the page exactly as read mode does');
    console.log('PASS: page-owns — the edit preview holds the page layout (content-framed; no competing --edit wrapper)');
  }

  // ── #875: a book's chapter is coloured as part of the book ───────────────────────────────────────
  // A chapter's file has no <meta type> of its own; the page reads it as part of the book, so the editor's colours do
  // too: <chapter> in it is a book's part, and its name has no warning (source-constructs.md, "The vocabulary decides
  // three things"). The editor is given its parts through the adapter's setPlaces.
  {
    const FILES = {
      'book.emd': '<meta type=book title="B" />\n\n<chapter src=ch/one.emd />\n',
      'ch/one.emd': '<meta title="One" />\n\nWords.\n\n<chapter | A chapter inside>\n\nMore words.\n',
    };
    const { dom, orig: o4 } = installDom();
    global.fetch = async (url) => {
      const u = new URL(String(url), dom.window.location.href);
      const key = u.href.startsWith('https://example.com/book/') ? u.href.slice('https://example.com/book/'.length).replace(/[?#].*$/, '') : null;
      return key != null && Object.prototype.hasOwnProperty.call(FILES, key)
        ? { ok: true, status: 200, statusText: 'OK', text: async () => FILES[key] }
        : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
    };
    const given = { text: null, places: null };
    const editor = {
      mount(el, { value }) {
        given.text = value;
        return { text: () => given.text, setPlaces: (places) => { given.places = places; }, destroy() {} };
      },
    };
    try {
      await mountLiveBook('#root', FILES['book.emd'], { editor, editDebounceMs: 0 });
      gotoChapter(dom, 'one');
      assert.ok(given.text?.includes('<chapter | A chapter inside>'), `the editor holds the chapter's file: ${given.text}`);
      assert.ok(Array.isArray(given.places) && given.places.length > 0, 'the editor is given its parts');
      const name = given.text.indexOf('chapter | A chapter');
      assert.ok(given.places.some((p) => p.kind === 'tag-name' && p.from === name), 'the name is a tag\'s name');
      assert.deepEqual(given.places.filter((p) => p.kind === 'warning'), [], 'and no warning: in a book <chapter> is a book\'s part');
    } finally {
      restoreDom(o4);
    }
    console.log('PASS: #875 — a book\'s chapter is coloured as part of the book: <chapter> in it has no warning');
  }

  // ── #620: the book editor holds every file the book names, at any depth ──────────────────────────
  // A chapter whose section is in a file of its own (and which includes another file) previews with
  // that text, on opening and after typing — as read mode shows it. Before, the editor's in-memory map
  // held only the master's own children, so the preview showed a flagged "no in-memory source" box.
  // Files are served by their full URL path (never by the last segment).
  {
    const FILES = {
      'book.emd': '<meta type=book title="B" />\n\n<chapter src=ch/one.emd />\n',
      'ch/one.emd': '<meta title="One" />\n\nChapter words.\n\n<section src=sub.emd | Sub>\n\nAfter the section file.\n\n<include src=parts/more.emd />\n',
      'ch/sub.emd': 'Section words.\n',
      'ch/parts/more.emd': 'Included words.\n',
    };
    const { dom, orig: o2 } = installDom();
    global.fetch = async (url) => {
      const u = new URL(String(url), dom.window.location.href);
      const key = u.href.startsWith('https://example.com/book/') ? u.href.slice('https://example.com/book/'.length).replace(/[?#].*$/, '') : null;
      return key != null && Object.prototype.hasOwnProperty.call(FILES, key)
        ? { ok: true, status: 200, statusText: 'OK', text: async () => FILES[key] }
        : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
    };
    const { editor, state } = makeFakeEditor();
    try {
      const root = await mountLiveBook('#root', FILES['book.emd'], { editor, editDebounceMs: 0 });
      gotoChapter(dom, 'one');
      const preview = () => root.querySelector('[data-edit-pane="preview"]').innerHTML;
      for (const when of ['on opening', 'after typing']) {
        if (when === 'after typing') { state.onChange(`${state.value}\nTyped words.\n`); press('view'); }
        assert.match(preview(), /<h3>Sub<\/h3>[\s\S]*?Section words\.[\s\S]*?After the section file\.[\s\S]*?Included words\./,
          `the preview shows the section file's and the included file's text ${when}`);
        assert.ok(!/no in-memory source|enscribe-master-src-error|enscribe-include-error/.test(preview()), `no flagged box ${when}`);
      }
      assert.ok(preview().includes('Typed words.'), 'the typed text is in the preview');
      assert.ok(state.value.includes('<section src=sub.emd | Sub>'), 'the editor holds the chapter file itself');
    } finally {
      restoreDom(o2);
    }
    console.log('PASS: #620 — the book editor previews a chapter\'s section file and included file, on opening and after typing');
  }

  // ── #629: a file named while typing is fetched, and its text shown ───────────────────────────────
  // The author names files the book has not read yet: an included file and a section's file. After the pause the
  // page fetches them, as it fetched the book's files when it was loaded, and shows their text; no flagged box is
  // ever shown on the way (master-document.md, "The files assembly reads"). A pause that names no new file fetches
  // nothing. A file that cannot be read shows the reason, as the published page would. A change left before its pause
  // (the author goes to another chapter at once) is read as the editor closes: back in its chapter, the file's text is
  // there.
  {
    const FILES = {
      'tides.emd': '<meta type=book title="A Book of Tides" />\n\n<chapter src=ch/spring.emd />\n\n<chapter src=ch/neap-chapter.emd />\n',
      'ch/spring.emd': '<meta title="Spring Tides" />\n\nWords about the spring tides.\n',
      'ch/neap-chapter.emd': '<meta title="Neap Tides" />\n\nWords about the neap tides.\n',
      'ch/neap.emd': 'Words about neap tides, from a file of their own.\n',
      'ch/slack.emd': 'Words about slack water, from a section file.\n',
      'ch/gauges.emd': 'Words about tide gauges, from a file named just before leaving.\n',
    };
    const { dom, orig: o3 } = installDom();
    const fetched = [];
    global.fetch = async (url) => {
      const u = new URL(String(url), dom.window.location.href);
      const key = u.href.startsWith('https://example.com/book/') ? u.href.slice('https://example.com/book/'.length).replace(/[?#].*$/, '') : null;
      fetched.push(key);
      return key != null && Object.prototype.hasOwnProperty.call(FILES, key)
        ? { ok: true, status: 200, statusText: 'OK', text: async () => FILES[key] }
        : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
    };
    const { editor, state } = makeFakeEditor();
    const preview = () => document.querySelector('[data-edit-pane="preview"]')?.innerHTML ?? '';
    // The page is drawn after the pause, and after any file it fetched then.
    const until = async (seen, what) => {
      for (let i = 0; i < 500 && !seen(); i++) await new Promise((r) => setTimeout(r, 10));
      assert.ok(seen(), `${what}: ${preview()}`);
    };
    const FLAGGED = /not preloaded|not fetched yet|no in-memory source|enscribe-master-src-error|enscribe-include-error/;
    // Every state the page is drawn in, from the first change on.
    const shown = [];
    const watch = new dom.window.MutationObserver(() => { const pane = document.querySelector('[data-edit-pane="preview"]'); if (pane) shown.push(pane.innerHTML); });
    try {
      await mountLiveBook('#root', FILES['tides.emd'], { editor, editDebounceMs: 0 });
      gotoChapter(dom, 'spring-tides');
      const spring = state.value;
      const typed = `${spring}\n<include src=neap.emd />\n\n<section src=slack.emd | Slack Water>\n`;
      watch.observe(document.body, { childList: true, subtree: true, characterData: true });
      state.onChange(typed);
      press('view');   // the page is drawn; from here each pause draws it
      await until(() => preview().includes('slack water, from a section file'), 'the page shows the section file');
      watch.disconnect();
      assert.match(preview(), /neap tides, from a file of their own\.[\s\S]*?<h3>Slack Water<\/h3>[\s\S]*?slack water, from a section file\./,
        'the page shows the text of the files named while typing');
      assert.deepEqual(shown.filter((html) => FLAGGED.test(html)), [], 'no flagged box is shown on the way');
      assert.ok(fetched.includes('ch/neap.emd') && fetched.includes('ch/slack.emd'), `the page fetched both files: ${fetched.join(', ')}`);
      const before = fetched.length;
      state.onChange(`${typed}\nMore words, naming no file.\n`);
      await until(() => preview().includes('More words, naming no file.'), 'the next pause draws the page');
      assert.equal(fetched.length, before, `a pause that names no new file fetches nothing: ${fetched.slice(before).join(', ')}`);
      state.onChange(`${typed}\n<include src=absent.emd />\n`);
      await until(() => /could not load &lt;include src=absent\.emd&gt;/.test(preview()), 'a file that cannot be read is named');
      assert.ok(!/not preloaded|not fetched yet|no in-memory source/.test(preview()), `with the reason the published page gives: ${preview()}`);
      // A change left before its pause: the author names a file and goes to the next chapter at once.
      state.onChange(`${spring}\n<include src=gauges.emd />\n`);
      gotoChapter(dom, 'neap-tides');
      await until(() => fetched.includes('ch/gauges.emd'), 'the file named before leaving is fetched');
      await new Promise((r) => setTimeout(r, 20));
      gotoChapter(dom, 'spring-tides');
      // In View the chapter stands in the book's region, with no editor's frame around it.
      const page = () => document.querySelector('#root').innerHTML;
      await until(() => page().includes('tide gauges, from a file named just before leaving'), 'back in its chapter, the file named before leaving is shown');
      assert.ok(!FLAGGED.test(page()), `no flagged box back in the chapter: ${page()}`);
    } finally {
      watch.disconnect();
      restoreDom(o3);
    }
    console.log('PASS: #629 — a file named while typing in the book editor is fetched, and its text shown with no flagged box on the way; a pause that names no new file fetches nothing; a change left before its pause is read as the editor closes');
  }

  console.log('All live book edit-loop (#203) browser-entry smoke checks passed.');
}
