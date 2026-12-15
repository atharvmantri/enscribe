// The one control of a page that can be edited: View, Edit, Side by side (#718; notes/specs/delivery-modes.md
// §"One control: View, Edit, Side by side"). jsdom, with a stand-in editor. What it looks like, and that
// the two columns stand beside each other, is a real browser's to say (packages/cli/test/arrows-clearance.test.js).

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM } from 'jsdom';
import { mountLiveShell, mountLiveDocument } from '../src/interpreter/browser.js';
import { MODES, SAVE_STATUS } from '../src/master-document/live-edit-view.js';

const BOOK_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'master-book');
const ARTICLE = '<meta type=article>\n<title | Modes>\n</meta>\n\n<section #sec:m | Model>\n\nThe first words.\n\nA second paragraph.\n';
const SERVED = {
  'article.emd': ARTICLE,
  ...Object.fromEntries(['master-book.emd', 'preface.emd', 'chapter-1.emd', 'chapter-2.emd', 'appendix.emd'].map((n) => [n, readFileSync(join(BOOK_DIR, n), 'utf8')])),
  // A website: an article that points at another page and includes a file, the page it points at, and a page
  // written inside the main file.
  'site.emd': '<meta type=website>\n<title | Site>\n</meta>\n\n<nav>\n<item src="one" +homepage | One>\n<item src="two" | Two>\n<item | Notes>\n\nWritten in the main file.\n\n</nav>\n',
  'one/index.emd': '<meta type=article slug=one>\n<title | One>\n</meta>\n\nSee <ref @sec:far> and <a two | the other page>.\n\n<include src="part.emd" />\n\nChange me.\n',
  'one/part.emd': 'Words of an included file.\n',
  'two/index.emd': '<meta type=article slug=two>\n<title | Two>\n</meta>\n\n<section #sec:far numbered | Far away>\n\nText.\n',
};

const sharedStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const noStorage = () => { const off = () => { throw new Error('storage is off'); }; return { getItem: off, setItem: off, removeItem: off }; };

/** A page at `search`, `wide` or not, with the reader's `storage`; run `body` in it. */
async function page({ search = '', wide = true, storage = sharedStorage() }, body) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: `https://example.com/doc/${search}` });
  const keep = Object.fromEntries(['window', 'document', 'location', 'history', 'localStorage', 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const { window } = dom;
  const media = { matches: wide, listeners: [], addEventListener(_, f) { this.listeners.push(f); } };
  window.matchMedia = () => media;
  window.scrollTo = () => {};
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  for (const k of ['document', 'location', 'history']) set(k, window[k]);
  set('window', window); set('localStorage', storage);
  set('fetch', async (url) => {
    const name = new URL(String(url), 'https://example.com/doc/').pathname.replace('/doc/', '');
    return name in SERVED ? { ok: true, status: 200, statusText: 'OK', text: async () => SERVED[name] } : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  });
  try {
    await body({ window, document: window.document, narrow: () => { media.matches = false; media.listeners.forEach((f) => f(media)); } });
  } finally {
    for (const [k, d] of Object.entries(keep)) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

/** A stand-in for CodeMirror: it counts its mounts and lets the test type. */
function standIn() {
  const s = { loads: 0, mounts: 0, destroys: 0, text: null, type: null };
  s.factory = async () => {
    s.loads += 1;
    return { mount(el, { value, onChange }) {
      s.mounts += 1; s.text = value; el.setAttribute('data-editor-mounted', '1');
      s.type = (next) => { s.text = next; onChange(next); };
      return { destroy() { s.destroys += 1; }, setValue: (next) => s.type(next) };
    } };
  };
  return s;
}
const settle = () => new Promise((done) => { setTimeout(done, 15); });

const group = () => document.querySelector('.enscribe-modes');
const button = (mode) => document.querySelector(`[data-enscribe-mode="${mode}"][aria-pressed]`);
const offered = () => (!group() || group().hidden ? [] : [...group().querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.textContent));
const pressed = () => [...group().querySelectorAll('[aria-pressed="true"]')].map((b) => b.textContent).join();
const frame = () => document.querySelector('.enscribe-edit-main');
const inForce = () => frame()?.getAttribute('data-enscribe-mode') ?? null;
const press = async (mode) => { button(mode).click(); await settle(); };
const status = () => document.querySelector('[data-edit-status]');
const editing = () => new URLSearchParams(location.search).has('edit');

export async function run() {
  const { view: VIEW, edit: EDIT, side: SIDE } = MODES;
  assert.deepEqual([VIEW, EDIT, SIDE], ['View', 'Edit', 'Side by side'], 'the words on the buttons, in one table');

  // ── A page opens for reading: the control stands there, and nothing of the editor is fetched ────────
  await page({}, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'article.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    assert.deepEqual(offered(), [VIEW, EDIT, SIDE], 'an article offers all three');
    assert.equal(pressed(), VIEW, 'a page opens in View');
    assert.equal(s.loads, 0, 'a reader who never presses Edit fetches no editor');
    assert.equal(frame(), null, 'and the page is the page alone, as it is without an editor');
    assert.ok(!document.querySelector('[data-enscribe-edit-toggle], [data-edit-tab], [data-enscribe-layout-toggle]'), 'the old buttons and tabs are gone');
    assert.equal(document.querySelector('.enscribe-settings-tier--doc').hidden, true, 'the gear holds the reading settings alone');

    // ── The first press: the page's own nodes move beside the source; nothing is drawn or loaded again ──
    const words = [...root.querySelectorAll('p')].find((p) => p.textContent === 'The first words.');
    await press('side');
    assert.equal(inForce(), 'side', 'Side by side is in force');
    assert.equal(pressed(), SIDE, 'and its button says so');
    assert.ok(document.querySelector('[data-edit-pane="preview"]').contains(words), '#718: the page\'s own content, the very same nodes, stands beside the source');
    assert.equal(s.text, ARTICLE, 'the source pane holds the source');
    assert.ok(editing(), 'the address says the page is being edited');
    assert.equal(status().textContent, '', 'nothing is changed, so nothing is said');
    assert.equal(document.querySelector('[data-edit-save]').hidden, true, 'a page that cannot be saved has no Save');
    assert.equal(document.querySelector('.enscribe-settings-tier--doc').hidden, false, 'the gear now holds the document\'s settings too');

    // ── A change survives every switch ────────────────────────────────────────────────────────────────
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
    const shown = () => document.querySelector('[data-edit-pane="preview"]').textContent;
    assert.ok(shown().includes('The CHANGED words.'), 'the page beside the source follows it');
    assert.equal(status().textContent, 'Changed here only', 'the change is in this tab, and the bar says so');
    assert.equal(status().title, 'The change is in this browser tab only. Load the page again to bring the published page back.', 'the hover text says what that means');
    await press('view');
    assert.equal(inForce(), 'view', 'View is the page alone');
    assert.ok(shown().includes('The CHANGED words.'), '#718: View shows the changed page');
    assert.equal(status().textContent, 'Changed here only', 'and still says so');
    assert.ok(!editing(), 'the address is the page\'s own again');
    await press('edit');
    assert.equal(inForce(), 'edit', 'Edit is the source alone');
    assert.ok(s.text.includes('CHANGED') && s.mounts === 1 && s.loads === 1 && s.destroys === 0, '#718: the same editor, with the change in it: no press loads the page again');
    s.type(ARTICLE); await settle();
    assert.equal(status().textContent, '', 'a change undone by hand is no change');
  });
  console.log('PASS: page-modes — a page opens in View; switching loads nothing again and loses nothing');

  // ── Where "open in the editor" lands, and what the browser remembers ─────────────────────────────────
  const opens = async (with_) => {
    let seen;
    await page({ search: '?edit', ...with_ }, async ({ narrow }) => {
      await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, edit: true, editDebounceMs: 0 });
      seen = [inForce(), offered().includes(SIDE), pressed()];
      narrow();
      seen.push(inForce(), pressed(), offered().length);
    });
    return seen;
  };
  assert.deepEqual(await opens({}), ['side', true, SIDE, 'edit', EDIT, 2], 'on a wide screen it opens Side by side; made narrow, the reader sees Edit, and two buttons');
  assert.deepEqual((await opens({ wide: false })).slice(0, 3), ['edit', false, EDIT], 'on a phone it opens in Edit, and there is no Side by side');
  const storage = sharedStorage();
  await page({ storage }, async () => { await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, editDebounceMs: 0 }); await press('edit'); });
  assert.deepEqual((await opens({ storage })).slice(0, 1), ['edit'], 'a reader who picked Edit gets Edit the next time');
  await page({ storage }, async () => { await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, editDebounceMs: 0 }); await press('side'); await press('view'); });
  assert.deepEqual((await opens({ storage })).slice(0, 1), ['side'], 'one who then picked Side by side gets that; View is not a choice between the two');
  await page({ storage: noStorage() }, async () => {
    await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, editDebounceMs: 0 });
    for (const mode of ['side', 'edit', 'view', 'side']) { await press(mode); assert.equal(inForce(), mode, `with the browser's storage off, ${MODES[mode]} still works`); }
  });
  console.log('PASS: page-modes — an "open in the editor" link lands Side by side where it fits, until the reader picks');

  // ── The editor cannot be fetched ─────────────────────────────────────────────────────────────────────
  await page({}, async () => {
    let tries = 0;
    const s = standIn();
    const said = console.error; console.error = () => {};
    try {
      const root = await mountLiveShell('#root', 'article.emd', { editDebounceMs: 0, editorFactory: async () => { tries += 1; if (tries === 1) throw new Error('no network'); return s.factory(); } });
      await press('edit');
      assert.ok(root.textContent.includes('The first words.') && frame() === null, 'the page stays as it is');
      assert.deepEqual([pressed(), status().textContent, editing()], [VIEW, SAVE_STATUS.notLoaded.text, false], 'in View, and says the editor did not load');
      await press('edit');
      assert.deepEqual([inForce(), status().textContent], ['edit', ''], 'a second press tries again');
    } finally { console.error = said; }
  });

  // ── A book: a chapter has View and Edit, the cover has no control; an edit stays with its chapter ────
  await page({}, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'master-book.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    assert.deepEqual(offered(), [], 'the cover has no source to show, so no control');
    const go = async (href) => { const a = document.createElement('a'); a.href = href; root.append(a); a.click(); await settle(); };
    const [, one, two] = [...new Set([...root.querySelectorAll('a[href^="?chapter="]')].map((a) => a.getAttribute('href')))];   // the preface, then the chapters
    await go(one);
    assert.deepEqual(offered(), [VIEW, EDIT], 'a chapter has View and Edit (#722)');
    await press('edit');
    assert.equal(inForce(), 'edit');
    assert.equal(s.text, SERVED['chapter-1.emd'], 'the source is the chapter\'s own file');
    s.type(`${SERVED['chapter-1.emd']}\n\nAn added sentence.\n`); await settle();
    assert.equal(status().textContent, 'Changed here only');
    await go(two);
    assert.deepEqual([inForce(), s.text === SERVED['chapter-2.emd']], ['edit', true], 'the next chapter opens in the same state');
    await go('?');
    assert.deepEqual(offered(), [], 'the cover again');
    await go(one);
    await press('view');
    assert.ok(root.querySelector('[data-edit-pane="preview"]').textContent.includes('An added sentence.'), 'View shows the changed chapter, also after a visit elsewhere');
  });
  console.log('PASS: page-modes — a book\'s chapter has View and Edit, its cover no control');

  // ── A live website: each page says what it can do; View after a change is the reading render ─────────
  await page({ search: '?page=one' }, async ({ document: doc }) => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'site.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    const region = () => root.querySelector('[data-enscribe-content]');
    assert.deepEqual(offered(), [VIEW, EDIT, SIDE]);
    const links = () => [...region().querySelectorAll('[data-edit-pane="preview"] a, article a')].map((a) => `${a.textContent} → ${a.getAttribute('href')}`);
    const before = links();
    assert.ok(before.some((l) => l.includes('?page=two#sec:far')), `the page points at another page: ${before}`);
    await press('side');
    s.type(s.text.replace('Change me.', 'It is changed.')); await settle();
    const preview = doc.querySelector('[data-edit-pane="preview"]');
    assert.ok(preview.textContent.includes('It is changed.'));
    assert.deepEqual(links().sort(), before.sort(), '#718: after a change, references and links to other pages are what reading shows');
    assert.ok(preview.textContent.includes('Words of an included file.'), 'and so is an included file (#694)');
    assert.ok(!preview.querySelector('[class*="ref-error"]'), 'with nothing flagged as missing');
    const go = async (slug) => { root.querySelector(`a[href^="?page=${slug}"]`).click(); await settle(); };
    await go('two');
    assert.deepEqual([inForce(), s.text === SERVED['two/index.emd'], status().textContent, s.destroys], ['side', true, '', 1], 'another page opens in the same state, with its own source and no word of the last page\'s change');
    await go('notes');
    assert.deepEqual([offered(), frame()], [[], null], 'a page written inside the main file has no source of its own, so no control');
    await go('two');
    assert.equal(inForce(), 'side', 'the state waits for the next page that has one');
    await go('one');
    await press('view');
    history.back(); await settle();
    assert.deepEqual([new URLSearchParams(location.search).get('page'), pressed(), editing()], ['two', VIEW, false], 'going back to a page that was open for editing keeps the state the reader chose last, and the address says it');
  });
  console.log('PASS: page-modes — on a live website, a changed page keeps its references, links and included files');

  // ── A one-file page: Save stands beside the buttons once the editor is open, in every state ──────────
  await page({}, async ({ document: doc }) => {
    doc.body.insertAdjacentHTML('beforeend', '<template id="enscribe-source"></template>');
    const s = standIn();
    await mountLiveDocument('#root', ARTICLE, { editorFactory: s.factory, editDebounceMs: 0 });
    const save = () => doc.querySelector('[data-edit-save]');
    assert.deepEqual([save().hidden, status().textContent], [true, ''], 'a page just opened offers no Save');
    await press('edit');
    assert.deepEqual([save().hidden, status().textContent], [false, SAVE_STATUS.unchanged.text]);
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
    await press('view');
    assert.deepEqual([save().hidden, status().textContent], [false, SAVE_STATUS.unsaved.text], 'View shows the changed page, with Save beside it');
  });

  // ── A page that cannot be edited has no control ──────────────────────────────────────────────────────
  await page({}, async () => {
    await mountLiveDocument('#root', ARTICLE, {});
    assert.deepEqual([offered(), !!document.querySelector('.enscribe-settings-panel')], [[], true], 'no editor is offered, so there is the gear alone');
  });
  console.log('PASS: page-modes — Save stands beside the buttons once the editor is open; a page with no editor has no control');
}
