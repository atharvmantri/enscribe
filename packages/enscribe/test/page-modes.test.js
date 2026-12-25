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
  'site.emd': '<meta type=website>\n<title | Site>\n</meta>\n\n<nav>\n<item src="one" +homepage | One>\n<item src="two" | Two>\n<item | Notes>\n\nWritten in the main file.\n\n<item src="bk" | Book>\n\n</nav>\n',
  'one/index.emd': '<meta type=article slug=one>\n<title | One>\n</meta>\n\nSee <xref @sec:far> and <a two | the other page>.\n\n<include src="part.emd" />\n\nChange me.\n',
  'one/part.emd': 'Words of an included file.\n',
  'two/index.emd': '<meta type=article slug=two>\n<title | Two>\n</meta>\n\n<section #sec:far numbered | Far away>\n\nText.\n',
  // A book, alone and as a page of the site: its first chapter points at the second, at another page, and has a
  // section of its own. One chapter's file is missing.
  'bk/index.emd': '<meta type=book slug=bk>\n<title | The Book>\n</meta>\n\n<config back-to-top />\n\n<chapter src=c1.emd />\n\n<chapter src=c2.emd />\n',
  'bk/c1.emd': '<meta title="First" />\n\nSee <xref @sec:second>, <xref @sec:far> and <a one | page one>.\n\n<section #sec:first | Alpha>\n\nChange me.\n',
  'bk/c2.emd': '<meta title="Second" />\n\n<section #sec:second | Beta>\n\nText.\n',
  // A book with no lists beside the text but the one of a chapter's sections, which its first chapter lacks.
  'bare.emd': '<meta type=book>\n<title | Bare>\n</meta>\n\n<config chapter-nav=false />\n\n<chapter src=b1.emd />\n\n<chapter src=b2.emd />\n',
  'b1.emd': '<meta title="Plain" />\n\nWords.\n',
  'b2.emd': '<meta title="Other" />\n\nMore words.\n\n<section #sec:o | Part>\n\nText.\n',
  'strict-site.emd': '<meta type=website>\n<title | S>\n</meta>\n\n<nav>\n<item src="strict" | Strict>\n<item src="strict-book" | Strict Book>\n</nav>\n',
  'strict/index.emd': '<meta type=article slug=strict>\n<title | Strict>\n</meta>\n\n<config strict-mode=sigil />\n\nWords.\n\n<include src="part.emd" />\n',
  'strict/part.emd': 'Included, *not emphasis*.\n',
  'strict-book/index.emd': '<meta type=book slug=strict-book>\n<title | Strict Book>\n</meta>\n\n<config strict-mode=sigil />\n\n<chapter src=only.emd />\n',
  'strict-book/only.emd': '<meta title="Only" />\n\nWords, *not emphasis*.\n',
  'gap.emd': '<meta type=book>\n<title | Gap>\n</meta>\n\n<chapter src=bk/c2.emd />\n\n<chapter src=gone.emd | Gone>\n',
};

const sharedStorage = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };
const noStorage = () => { const off = () => { throw new Error('storage is off'); }; return { getItem: off, setItem: off, removeItem: off }; };

/**
 * A page at `search`, `wide` or not, with the reader's `storage` and what this browser `tab` keeps; run `body` in it.
 * `at` is the folder it stands in, and `came` how the reader came to it ('reload', 'back_forward').
 */
async function page({ search = '', wide = true, storage = sharedStorage(), tab = sharedStorage(), at = '/doc/', came = 'navigate' }, body) {
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: `https://example.com${at}${search}` });
  const keep = Object.fromEntries(['window', 'document', 'location', 'history', 'localStorage', 'sessionStorage', 'performance', 'fetch'].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  const { window } = dom;
  const media = { matches: wide, listeners: [], addEventListener(_, f) { this.listeners.push(f); } };
  window.matchMedia = () => media;
  window.scrollTo = () => {};
  Object.defineProperty(window, 'localStorage', { value: storage, configurable: true });
  for (const k of ['document', 'location', 'history']) set(k, window[k]);
  set('window', window); set('localStorage', storage); set('sessionStorage', tab);
  set('performance', { now: () => Date.now(), getEntriesByType: (type) => (type === 'navigation' ? [{ type: came }] : []) });
  set('fetch', async (url) => {
    const name = new URL(String(url), `https://example.com${at}`).pathname.replace(at, '');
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
/** The note beside the status that explains it: null when there is nothing to explain. */
const note = () => { const n = document.querySelector('details.enscribe-edit-why'); return n.hidden ? null : n; };
const sentence = () => note()?.querySelector('[data-edit-why]').textContent ?? null;
/** Open the gear and give the document's settings in it, or null. */
const documentSettings = async () => {
  const gear = document.querySelector('details.enscribe-shell-settings');
  for (const open of [false, true]) { gear.open = open; await settle(); }
  return gear.querySelector('.enscribe-settings-tier--doc');
};
const editing = () => new URLSearchParams(location.search).has('edit');
const pane = () => document.querySelector('[data-edit-pane="preview"]');
/** What a reader sees in `region`: its HTML without the editor's frame. */
const seen = (region) => {
  const copy = region.cloneNode(true);
  const held = copy.querySelector('.enscribe-edit-main');
  held?.replaceWith(...held.querySelector('[data-edit-pane="preview"]').childNodes);
  const own = copy.querySelector('div[class="enscribe-layout"]');   // what a chapter stands in, in the frame (#722)
  own?.replaceWith(...own.childNodes);
  const around = copy.querySelector('main')?.parentNode;   // the editor's own place around a text with no list beside it
  if (around && around !== copy && !around.className) around.replaceWith(...around.childNodes);
  return copy.innerHTML;
};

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
    assert.equal(await documentSettings(), null, 'the gear holds the reading settings alone');

    // ── The first press: the page's own nodes move beside the source; nothing is drawn or loaded again ──
    const words = [...root.querySelectorAll('p')].find((p) => p.textContent === 'The first words.');
    await press('side');
    assert.equal(inForce(), 'side', 'Side by side is in force');
    assert.equal(pressed(), SIDE, 'and its button says so');
    assert.ok(document.querySelector('[data-edit-pane="preview"]').contains(words), '#718: the page\'s own content, the very same nodes, stands beside the source');
    assert.equal(s.text, ARTICLE, 'the source pane holds the source');
    assert.ok(editing(), 'the address says the page is being edited');
    assert.deepEqual([status().textContent, note()], ['', null], 'nothing is changed, so nothing is said');
    assert.equal(document.querySelector('[data-edit-save]').hidden, true, 'a page that cannot be saved has no Save');
    assert.ok(await documentSettings(), 'the gear now holds the document\'s settings too');
    s.type(ARTICLE.replace('</meta>\n', '</meta>\n\n<config theme=tufte />\n'));
    assert.equal((await documentSettings()).querySelector('select[data-doc="theme"]').value, 'tufte', 'the gear shows what the source says when it is opened');
    s.type(ARTICLE); await settle();

    // ── A change survives every switch ────────────────────────────────────────────────────────────────
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
    const shown = () => document.querySelector('[data-edit-pane="preview"]').textContent;
    assert.ok(shown().includes('The CHANGED words.'), 'the page beside the source follows it');
    assert.equal(status().textContent, 'Changed here only', 'the change is in this tab, and the bar says so');
    assert.equal(sentence(), 'The change is in this browser tab only. Load the page again to bring the published page back.', 'a note beside it says what that means');
    note().open = true;
    s.type(ARTICLE.replace('first', 'CHANGED AGAIN')); await settle();
    assert.equal(note().open, true, 'opened, it stays open while the reader types');
    document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    assert.equal(note().open, false, 'Escape closes it, as it closes the notes of the settings');
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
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

  // ── The state is the reader's, one for the whole site in this tab (#765) ─────────────────────────────
  {
    const tab = sharedStorage(); const browser = sharedStorage();
    /** Open a page in that tab, say the state it is in and whether the address says so, then press `then`. */
    const visit = async (where, then, { master = 'article.emd', ...options } = {}) => {
      let state;
      await page({ tab, storage: browser, ...where }, async () => {
        await mountLiveShell('#root', master, { editorFactory: standIn().factory, editDebounceMs: 0, ...options });
        state = [inForce() ?? 'view', pressed(), editing()];
        if (then) await press(then);
      });
      return state;
    };
    assert.deepEqual(await visit({}, 'side'), ['view', VIEW, false], 'a reader with no state yet reads');
    assert.deepEqual(await visit({}), ['side', SIDE, true], 'the next page opens as the reader left the last one, and its address says so');
    assert.deepEqual(await visit({ came: 'reload' }, 'edit'), ['side', SIDE, true], 'loading the page again keeps the state');
    assert.deepEqual(await visit({ wide: false }, 'view'), ['edit', EDIT, true], 'as Edit');
    assert.deepEqual(await visit({ search: '?edit', came: 'back_forward' }, null, { edit: true }), ['view', VIEW, false], 'back at a page that was left in Edit, a reader in View reads, and the address says so');
    assert.deepEqual(await visit({ came: 'reload' }, null, { edit: true }), ['view', VIEW, false], 'a page its author opens in the editor does not take a reader out of View');
    assert.deepEqual(await visit({ search: '?edit' }, null, { edit: true }), ['edit', EDIT, true], 'a link that asks for the editor does');
    assert.deepEqual(await visit({}), ['edit', EDIT, true], 'and that is the state from then on');
    assert.deepEqual(await visit({ at: '/other/' }), ['view', VIEW, false], 'another site at the same host has its own');
    const reading = sharedStorage();
    assert.deepEqual(await visit({ tab: reading }), ['view', VIEW, false], 'and so has another tab');
    assert.deepEqual(await visit({ tab: reading, came: 'reload' }, null, { edit: true }), ['edit', EDIT, true], 'who only reads has picked nothing: there the author\'s word holds');
    const beside = sharedStorage(); await visit({ tab: beside }, 'side'); await visit({}, 'edit');
    assert.deepEqual(await visit({ tab: beside, search: '?edit' }, null, { edit: true }), ['side', SIDE, true], 'a link that asks for the editor leaves a reader who is editing as they are, whatever another tab has picked');

    // A page with no editor, and one whose editor cannot be had, are shown as they are. The state waits.
    await page({ tab }, async () => {
      let fails = true; const s = standIn(); const said = console.error; console.error = () => {};
      try {
        const root = await mountLiveShell('#root', 'master-book.emd', { editDebounceMs: 0, editorFactory: async () => { if (fails) throw new Error('no network'); return s.factory(); } });
        assert.deepEqual([offered(), frame()], [[], null], 'the cover has no editor');
        const [, one, two] = [...new Set([...root.querySelectorAll('a[href^="?chapter="]')].map((a) => a.getAttribute('href')))];
        const go = async (href) => { const a = document.createElement('a'); a.href = href; root.append(a); a.click(); await settle(); };
        await go(one);
        assert.deepEqual([frame(), pressed(), status().textContent], [null, VIEW, SAVE_STATUS.notLoaded.text], 'a chapter whose editor cannot be had is shown, and says so');
        fails = false; await go(two);
        assert.deepEqual([inForce(), pressed(), editing()], ['edit', EDIT, true], 'the next chapter opens in the reader\'s state, and its address says so');
      } finally { console.error = said; }
    });

    // Back at a page the browser has kept as it stood: it takes the state the reader is in now.
    await page({ tab }, async ({ window }) => {
      await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, editDebounceMs: 0 });
      assert.equal(inForce(), 'edit');
      const elsewhere = new Map(); for (const mode of ['view', 'side']) { const t = sharedStorage(); await page({ tab: t }, async () => { await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory }); await press(mode); }); elsewhere.set(mode, t); }
      for (const mode of ['view', 'side']) {
        globalThis.sessionStorage = elsewhere.get(mode);
        const shown = new window.Event('pageshow'); shown.persisted = true; window.dispatchEvent(shown); await settle();
        assert.equal(inForce(), mode, `the reader has gone to ${MODES[mode]} on another page meanwhile`);
      }
    });
    await page({ tab: noStorage() }, async () => {
      await mountLiveShell('#root', 'article.emd', { editorFactory: standIn().factory, editDebounceMs: 0 });
      for (const mode of ['side', 'edit', 'view']) { await press(mode); assert.equal(inForce(), mode, `with the tab's storage off, ${MODES[mode]} still works`); }
    });
  }
  console.log('PASS: page-modes — the state is the reader\'s, one for the site in the tab: over links, loading again, Back, a page with no editor');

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

  // ── However many presses wait for the editor, it is fetched once and stands once ─────────────────────
  for (const presses of [['edit', 'edit'], ['edit', 'view', 'side'], ['side', 'edit']]) {
    await page({}, async () => {
      const s = standIn();
      await mountLiveShell('#root', 'article.emd', { editorFactory: async () => { await settle(); return s.factory(); } });
      for (const p of presses) button(p).click();
      await settle(); await settle(); await settle();
      assert.deepEqual([s.loads, s.mounts, document.querySelectorAll('.enscribe-edit-main').length, inForce()], [1, 1, 1, presses.at(-1)], `pressed while it loads (${presses}): one load, one editor, one frame`);
    });
  }

  // ── While the source stands alone nothing is rendered; View shows the change at once ────────────────
  await page({}, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'article.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    const read = seen(root);
    await press('edit'); await press('view');
    assert.equal(seen(root), read, 'with nothing changed, View is what reading shows');
    await press('edit');
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
    assert.ok(!pane().textContent.includes('CHANGED'), 'the page is out of sight, so it is not rendered');
    button('view').click();
    assert.ok(pane().textContent.includes('CHANGED'), 'View shows the change in its first picture');
    await press('edit'); s.type(ARTICLE); await press('view');
    assert.equal(seen(root), read, 'the change undone, View is what reading shows');

    // Back over a link within the page changes the address, not the state; the address then says the state.
    history.pushState(null, '', '#sec:m');
    await press('edit');
    history.back(); await settle();
    assert.deepEqual([inForce(), editing(), location.hash], ['edit', true, ''], 'after Back within the page, the address still says it is being edited');
  });
  console.log('PASS: page-modes — one load for many presses; View is the reading render, at once; Back keeps the state in the address');

  // ── A drawing that the page leaves before its diagrams are drawn does not count (#777) ─────────────
  // A diagram is measured as it is drawn, after the page is written, and a page out of sight measures nothing. A
  // stand-in diagram library draws a moment after it is asked, and notes whether the page was in sight then.
  await page({}, async ({ window }) => {
    const s = standIn();
    const inSight = [];
    window.mermaid = { run: async () => { await new Promise((done) => { setTimeout(done, 5); }); inSight.push(inForce() !== 'edit'); } };
    await mountLiveShell('#root', 'article.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    await press('edit');
    s.type(ARTICLE.replace('first', 'CHANGED')); await settle();
    inSight.length = 0;
    button('view').click(); button('edit').click(); await settle();
    assert.deepEqual(inSight, [false], 'View began the drawing; Edit, pressed at once, hid the page before its diagrams were drawn');
    await press('view');
    assert.deepEqual(inSight, [false, true], 'back in View, the page is drawn again, in sight');
    await press('edit'); await press('view');
    assert.deepEqual(inSight, [false, true], 'a drawing that ended in sight counts: nothing is drawn again');
  });
  console.log('PASS: page-modes — a drawing that the page leaves before its diagrams are drawn is drawn again in sight (#777)');

  // ── The focus stays on the control when Side by side goes ────────────────────────────────────────────
  await page({}, async ({ narrow }) => {
    const s = standIn();
    await mountLiveShell('#root', 'article.emd', { editorFactory: s.factory });
    await press('side'); button('side').focus();
    narrow();
    assert.equal(document.activeElement, button('edit'), 'a window made narrow moves the focus to Edit, the state it is in');
  });

  // ── A book: a chapter has the control, the cover has none; an edit stays with its chapter ────────────
  await page({}, async ({ narrow }) => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'master-book.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    assert.deepEqual(offered(), [], 'the cover has no source to show, so no control');
    const go = async (href) => { const a = document.createElement('a'); a.href = href; root.append(a); a.click(); await settle(); };
    const [, one, two] = [...new Set([...root.querySelectorAll('a[href^="?chapter="]')].map((a) => a.getAttribute('href')))];   // the preface, then the chapters
    await go(one);
    assert.deepEqual(offered(), [VIEW, EDIT, SIDE], 'a chapter has the buttons an article has (#722)');
    await press('edit');
    assert.equal(inForce(), 'edit');
    assert.equal(s.text, SERVED['chapter-1.emd'], 'the source is the chapter\'s own file');
    s.type(`${SERVED['chapter-1.emd']}\n\nAn added sentence.\n`); await settle();
    assert.equal(status().textContent, 'Changed here only');
    await go(two);
    assert.deepEqual([inForce(), s.text === SERVED['chapter-2.emd']], ['edit', true], 'the next chapter opens in the same state');
    await press('side');
    assert.deepEqual([inForce(), pressed()], ['side', SIDE], 'Side by side is in force');
    s.type(`${SERVED['chapter-2.emd']}\n\nA second sentence.\n`); await settle();
    assert.ok(pane().textContent.includes('A second sentence.'), 'and the chapter follows what is typed');
    await go('?');
    assert.deepEqual(offered(), [], 'the cover again');
    await go(one);
    await press('view');
    assert.ok(root.textContent.includes('An added sentence.'), 'View shows the changed chapter, also after a visit elsewhere');
    assert.equal(status().textContent, 'Changed here only', 'and the bar says so');
    await press('side');
    narrow();
    assert.deepEqual([inForce(), offered()], ['edit', [VIEW, EDIT]], 'on a screen too narrow for two columns, Edit, as for an article');
  });
  console.log('PASS: page-modes — a book\'s chapter has the control an article has, its cover none');

  // ── View of a book's chapter is the reading render, alone and as a page of a site ───────────────────
  for (const [master, search] of [['bk/index.emd', ''], ['site.emd', '?page=bk']]) {
    await page({ search }, async () => {
      const s = standIn();
      // Alone, the book's files are beside it.
      if (!search) { const served = fetch; globalThis.fetch = (url, o) => served(String(url).replace(/\/doc\/(c\d)/, '/doc/bk/$1'), o); }
      const root = await mountLiveShell('#root', master, { editorFactory: s.factory, editDebounceMs: 0 });
      const region = root.querySelector('[data-enscribe-content]') ?? root;
      const go = async (chapter) => { const a = document.createElement('a'); a.href = `?${search ? 'page=bk&' : ''}chapter=${chapter}`; root.append(a); a.click(); a.remove(); await settle(); };
      const where = search ? 'as a page of a site' : 'alone';
      await go('first');
      const read = seen(region);
      assert.ok(read.includes('chapter=second#sec:second') && read.includes('enscribe-chapter-arrow') && read.includes('data-enscribe-bound="1"'), `${where}: reading has a live reference, the arrows and the button to the top`);
      await press('edit'); await press('view');
      assert.equal(seen(region), read, `${where}: with nothing changed, View of a chapter is what reading shows`);
      await press('edit');
      s.type(s.text.replace('Alpha', 'Gamma')); await press('view');
      assert.equal(seen(region), read.replaceAll('Alpha', 'Gamma'), `${where}: a section renamed, its name changes in the text and in the list beside it, and nothing else does`);

      // Left before the pause in typing is over, the change is not lost from the page.
      await press('edit');
      s.type(s.text.replace('Change me.', 'It is changed.'));
      await go('second'); await go('first'); await press('view');
      assert.ok(region.textContent.includes('It is changed.'), `${where}: a chapter left at once after typing comes back with the change`);

      // A chapter keeps its address while the book is edited: after its title changed, also to another's title.
      await press('edit');
      s.type(s.text.replace('"First"', '"Second"')); await press('view');
      assert.ok(region.querySelector('nav a[href$="chapter=first"]').textContent.includes('Second'), `${where}: the list has the new title, and the address it had`);
      await go('second');
      assert.ok(region.textContent.includes('Beta'), `${where}: the chapter that had that title is still at its address`);
      await go('first');
      assert.ok(region.textContent.includes('It is changed.'), `${where}: and so is the renamed one`);

      // A chapter written inside another's file shows that file; the next chapter keeps its own.
      await press('edit');
      const both = `${s.text}\n<chapter | Extra>\n\nWords of its own.\n`;
      s.type(both);
      await go('extra');
      assert.deepEqual([inForce(), s.text], ['edit', both], `${where}: a chapter written inside another's file shows that file`);
      await press('side');
      s.type(both.replace('<chapter | Extra>', '')); await settle();
      assert.ok(pane().textContent.includes('the book has no such chapter any more'), `${where}: a chapter taken out of its file says so`);
      s.type(both); await settle();
      assert.ok(pane().textContent.includes('Words of its own.') && !pane().textContent.includes('no such chapter'), `${where}: put back, it is there again`);
      await press('edit');
      await go('second');
      assert.equal(s.text, SERVED['bk/c2.emd'], `${where}: and the next chapter its own`);

      // A section link followed while the source stands alone is where View opens.
      const went = []; globalThis.window.Element.prototype.scrollIntoView = function () { went.push(this.id); };
      document.querySelector('nav a[href$="#sec:second"]').click(); history.replaceState(null, '', '#sec:second'); window.dispatchEvent(new window.Event('hashchange')); await settle();
      went.length = 0;
      await press('view');
      assert.deepEqual(went, ['sec:second'], `${where}: View opens at the section whose link was followed`);
    });
  }
  console.log('PASS: page-modes — View of a book\'s chapter is the reading render, alone and as a page of a site');

  // ── A chapter's first section brings a list beside the text, its last one takes it away ─────────────
  await page({ search: '?chapter=plain' }, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'bare.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    const boxes = () => [...root.querySelector('.enscribe-layout--book > main').parentNode.children]
      .filter((el) => el.classList.contains('enscribe-book-dock')).map((el) => el.className).join(', ');
    const read = seen(root);
    assert.equal(boxes(), '', 'with its chapter list off, a chapter with no section has no list beside its text');
    await press('edit'); s.type(`${s.text}\n<section #sec:n | New>\n\nText.\n`); await press('view');
    assert.ok(boxes() === 'enscribe-book-dock enscribe-book-dock--right' && root.querySelector('main + .enscribe-book-dock--right > nav.enscribe-onthispage'),
      `the first section brings the list, into the right margin's box, in the same layout (#952): ${boxes()}`);
    await press('edit'); s.type(SERVED['b1.emd']); await press('view');
    assert.equal(seen(root), read, 'the section gone, the chapter is laid out as it was');
  });

  // ── Printing prints the change that was just typed ──────────────────────────────────────────────────
  await page({}, async ({ window }) => {
    const s = standIn();
    await mountLiveShell('#root', 'article.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    await press('edit'); s.type(ARTICLE.replace('first', 'CHANGED'));
    window.dispatchEvent(new window.Event('beforeprint'));
    assert.ok(pane().textContent.includes('CHANGED'), 'printed from Edit, the page has the change');
  });

  // ── A chapter whose file is missing cannot be edited; the others can (#692) ─────────────────────────
  await page({ search: '?chapter=second' }, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'gap.emd', { editorFactory: s.factory, edit: true, editDebounceMs: 0 });
    assert.deepEqual([inForce(), s.text], ['side', SERVED['bk/c2.emd']], '#692: a missing chapter does not keep the book from being edited');
    s.type(`${s.text}\nMore.\n`); await press('view');
    assert.ok(root.textContent.includes('More.'));
    const gone = [...root.querySelectorAll('nav a')].map((a) => a.getAttribute('href')).find((h) => /chapter=/.test(h) && !h.includes('second'));
    root.querySelector(`a[href="${gone}"]`).click(); await settle();
    assert.deepEqual([offered(), frame()], [[], null], 'the missing chapter itself has no source, so no control');
  });
  console.log('PASS: page-modes — a book with a missing chapter can be edited (#692)');

  // ── A live website: a page has an editor or none; View after a change is the reading render ─────────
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
    assert.ok(!preview.querySelector('[class*="xref-error"]'), 'with nothing flagged as missing');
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

  // ── A change stays when the reader goes to another page and comes back (#469) ────────────────────────
  await page({ search: '?page=one' }, async () => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'site.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    const region = root.querySelector('[data-enscribe-content]');
    const go = async (search) => { const a = document.createElement('a'); a.href = search; root.append(a); a.click(); a.remove(); await settle(); };
    const says = () => [status().textContent, frame() === null];
    const published = { one: seen(region) };
    await go('?page=bk&chapter=second'); published.second = seen(region); await go('?page=bk&chapter=first'); published.first = seen(region);

    await go('?page=one'); await press('side');
    const source = s.text; s.type(source.replace('Change me.', 'It is changed.')); await settle(); await press('view');
    const changed = seen(region); const mounts = s.mounts;
    assert.ok(changed.includes('It is changed.'));
    await go('?page=two'); assert.deepEqual(says(), ['', true], 'another page says nothing of it');
    await go('?page=one');
    assert.deepEqual(says(), [SAVE_STATUS.here.text, true], '#469: the changed page says so in View, before an editor is there');
    assert.equal(sentence(), SAVE_STATUS.here.title);
    assert.ok(seen(region) === changed && s.mounts === mounts, 'and it is the page the reader left');
    await press('edit'); assert.ok(s.text.includes('It is changed.'), 'the editor opens with the change in it');

    // Left in Edit at once after typing: the page the reader comes back to has it all the same.
    s.type(source.replace('Change me.', 'Changed twice.')); await go('?page=two'); await press('view'); await go('?page=one');
    assert.deepEqual([region.textContent.includes('Changed twice.'), ...says()], [true, SAVE_STATUS.here.text, true], 'a change that was never drawn is there');
    await press('side'); s.type(source); await settle(); assert.deepEqual(says(), ['', false], 'undone by hand, it is no change'); await press('view');
    await go('?page=two'); await go('?page=one'); assert.deepEqual([seen(region) === published.one, ...says()], [true, '', true], 'and the page is the published one');

    // A chapter's change is the book's: there when the reader comes back to the book, in every chapter that shows it.
    await go('?page=bk&chapter=second'); await press('side'); s.type(s.text.replace('Beta', 'Gamma')); await settle(); await press('view');
    await go('?page=two'); assert.deepEqual(says(), ['', true]);
    await go('?page=bk&chapter=first');
    assert.deepEqual([seen(region), ...says()], [published.first.replaceAll('Beta', 'Gamma'), SAVE_STATUS.here.text, true], 'a book the reader comes back to is changed as they left it, and says so');
    await go('?page=bk&chapter=second'); assert.equal(seen(region), published.second.replaceAll('Beta', 'Gamma'), 'in the chapter that was changed too');
    await go('?page=bk'); assert.deepEqual([status().textContent, offered()], [SAVE_STATUS.here.text, []], 'and on the cover, which has no editor and shows the book\'s words');
  });
  console.log('PASS: page-modes — on a live website a change stays over the pages of the site, and a changed page says so before an editor opens (#469)');

  // ── Strict mode is the main file's, for every file, read and edited alike (#460, #719) ──────────────
  for (const search of ['?page=strict', '?page=strict-book&chapter=only']) {
    await page({ search }, async () => {
      const s = standIn();
      const root = await mountLiveShell('#root', 'strict-site.emd', { editorFactory: s.factory, editDebounceMs: 0 });
      const region = root.querySelector('[data-enscribe-content]');
      const read = seen(region);
      assert.ok(read.includes('*not emphasis*') && !read.includes('<i>'), `${search}: reading keeps what strict mode reads as plain text`);
      await press('edit'); s.type(s.text.replace('Words', 'CHANGED')); await press('view');
      assert.equal(seen(region), read.replace('Words', 'CHANGED'), `${search}: and so does View after a change`);
    });
  }
  console.log('PASS: page-modes — strict mode holds in a live document of several files, read and edited');

  // ── A live website's bar stays while its pages change: nothing of one page is left for the next ──────
  await page({ search: '?page=one', storage: (() => { const s = sharedStorage(); s.setItem('enscribe:reader:variant', 'dark'); return s; })() }, async ({ document: doc }) => {
    const s = standIn();
    const root = await mountLiveShell('#root', 'site.emd', { editorFactory: s.factory, editDebounceMs: 0 });
    const variant = () => doc.documentElement.getAttribute('data-theme-variant');
    assert.equal(variant(), 'dark', 'the reader reads dark');
    await press('side');
    assert.equal(variant(), 'dark', 'and edits dark');
    root.querySelector('a[href^="?page=two"]').click(); await settle();
    assert.equal(variant(), 'dark', 'and the next page is dark too');
  });
  await page({ search: '?page=one' }, async () => {
    const said = console.error; console.error = () => {};
    try {
      const root = await mountLiveShell('#root', 'site.emd', { editorFactory: async () => { throw new Error('no network'); } });
      await press('edit');
      assert.equal(status().textContent, SAVE_STATUS.notLoaded.text);
      root.querySelector('a[href^="?page=notes"]').click(); await settle();
      assert.equal(status().textContent, '', 'the next page does not say that the last one\'s editor did not load');
    } finally { console.error = said; }
  });
  console.log('PASS: page-modes — the reader\'s light or dark choice holds, and a page\'s words go with it');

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
