// Self-saving single-file document — pure unit test (#351).
//
// SAVE serializes the edited source back into the single-file vessel by reusing its EXACT structure:
// swap ONLY the `<template id="enscribe-source">` content, touch nothing else. The load-bearing property
// is proved byte-exactly here: since emitSingleFileShell embeds the source ONLY in that template, saving
// vessel-A with source B must produce EXACTLY emitSingleFileShell(source: B) — i.e. the asset-delivery
// mode (inlined vs CDN), the chrome, and the bootstrap are all preserved untouched. (The in-browser
// snapshot + write path — File System Access / download + reopen self-render — is Tier-2 in
// packages/cli/test/delivery-browser.mjs, exercised in a real headless browser.)
//
// The status beside Save, and the question before an unsaved change is lost (#708), are tested on a
// mounted page in jsdom, with a stand-in editor and stand-ins for the browser's file picker: whether the
// page holds the browser's leave event is the whole rule. That a real browser then asks is the browser's.

import assert from 'node:assert';
import { JSDOM, VirtualConsole } from 'jsdom';
import { emitSingleFileShell } from '../src/interpreter/index.js';
import { escapeHtml } from '../src/core/escape-html.js';
import { serializeSavedFile, suggestedFileName } from '../src/master-document/save-single-file.js';
import { renderLiveArticleEditView } from '../src/master-document/live-edit-view.js';
import { mountLiveDocument } from '../src/interpreter/browser.js';

const SRC_A = '<meta type=article title="A" />\n\n<section | Intro>\nHello, with math $E=mc^2$.\n';
const SRC_B = '<meta type=article title="A" />\n\n<section | Intro>\nEdited body with a figure and $x^2$.\n';
// A source that stresses the carrier: entities, a literal </template>, a </script>, and markup.
const SRC_TRICKY = '<meta type=article />\nA & B < C > D; </template> </script> <fig #f png>iVBOR</fig>\n';

// Dummy inlined bytes (the shape emitSingleFileShell expects for inlined delivery). Content is opaque to
// the swap — the point is that whatever chrome the vessel carries is preserved verbatim across a save.
// CRUCIAL regression guard: the engine bytes here CONTAIN the literal `<template id="enscribe-source">`,
// exactly as the REAL bundle does (it carries emitSingleFileShell's own source). The inlined engine sits
// in a <script> AFTER the real template, so a naive first/last-index search would target the wrong copy
// and corrupt the file. The byte-exact assertions below fail loudly if the swap ever hits the engine copy.
const INLINE = {
  engine: 'window.enscribe = {}; /* the bundle carries emitSingleFileShell: <template id="enscribe-source"> */',
  defaultCss: 'body{color:#111}',
  shellCss: '.enscribe-edit-save{}',
  displayHead: '<style>/* fonts + katex */</style>',
  editor: 'export const codeMirrorEditorFactory = () => ({});',
};

const wait = (ms = 5) => new Promise((r) => setTimeout(r, ms));

/**
 * A page in its edit view, as a reader has it: `oneFile` carries its source (so it has Save), else it does
 * not. `type(text)` edits; `save(picker)` presses Save with that stand-in for the browser's file picker
 * (undefined: a browser with none, which downloads); `held()` says whether the page asks before it is left.
 */
async function openEditView({ oneFile }) {
  const virtualConsole = new VirtualConsole();   // jsdom does not follow a download link, and says so
  const carried = oneFile ? `<template id="enscribe-source">${escapeHtml(SRC_A)}</template>` : '';
  const dom = new JSDOM(`<!DOCTYPE html><html><body><div id="root"></div>${carried}</body></html>`,
    { url: 'https://example.com/cups.html?edit', virtualConsole });
  const { window } = dom;
  const before = { window: global.window, document: global.document, location: Object.getOwnPropertyDescriptor(global, 'location') };
  global.window = window;
  global.document = window.document;
  Object.defineProperty(global, 'location', { value: window.location, configurable: true });
  let editor = null;
  const root = await mountLiveDocument('#root', SRC_A, {
    edit: true, editDebounceMs: 0, editorFactory: () => ({ mount(el, given) { editor = given; return {}; } }),
  });
  const bar = () => root.querySelector('.enscribe-edit-status');
  return {
    type: (text) => editor.onChange(text),
    save: async (picker) => {
      window.showSaveFilePicker = picker;
      root.querySelector('[data-edit-save]').click();
      await wait();
    },
    status: () => bar().textContent,
    hover: () => bar().title,
    held: () => {
      const leaving = new window.Event('beforeunload', { cancelable: true });
      window.dispatchEvent(leaving);
      return leaving.defaultPrevented;
    },
    close: async () => {
      await wait();   // let the preview's last render finish on this page
      global.window = before.window;
      global.document = before.document;
      if (before.location) Object.defineProperty(global, 'location', before.location); else delete global.location;
    },
  };
}
/** The browser's file picker, where the reader picks `name`; `during` runs while the file is written. */
const pickerChoosing = (name, during = () => {}) => async () => ({
  name, createWritable: async () => ({ write: async () => { during(); }, close: async () => {} }),
});
const pickerCancelled = async () => { throw Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }); };

export async function run() {
  // ── #708 — the page asks before an unsaved change is lost, and only then ─────────────────────
  {
    const page = await openEditView({ oneFile: true });
    try {
      assert.strictEqual(page.held(), false, '#708: nothing is unsaved yet, so leaving the page is not questioned');
      page.type(SRC_B);
      assert.strictEqual(page.status(), 'unsaved', '#708: an edit is unsaved');
      assert.strictEqual(page.held(), true, '#708: an unsaved change must not be lost without a question: the page no longer asks before it is left (Read, reload, close, a link)');
      page.type(SRC_A);
      assert.deepStrictEqual([page.status(), page.held()], ['saved', false], '#708: the edit taken back leaves nothing to lose');
      page.type(SRC_B);
      await page.save(pickerCancelled);
      assert.deepStrictEqual([page.status(), page.held()], ['unsaved', true], '#708: a cancelled save saved nothing, so the page still asks');
      await page.save(pickerChoosing('tea.html'));
      assert.deepStrictEqual([page.status(), page.held()], ['saved', false], '#708: a saved change is not asked about');
      assert.ok(page.hover().includes('tea.html'), `#708: the hover text names the file the reader chose; got: ${page.hover()}`);
      page.type(SRC_A);
      assert.deepStrictEqual([page.status(), page.held()], ['unsaved', true], '#708: the next edit is unsaved again, even back to the text the page opened with');
      console.log('PASS: #708 — an unsaved change is asked about before the page is left; a saved, undone or absent one is not');
    } finally { await page.close(); }
  }

  // ── #708 — an edit made while the file is being written is not in it ─────────────────────────
  {
    const page = await openEditView({ oneFile: true });
    try {
      page.type(SRC_B);
      await page.save(pickerChoosing('cups.html', () => page.type(`${SRC_B}One more sentence.\n`)));
      assert.deepStrictEqual([page.status(), page.held()], ['unsaved', true],
        '#708: what was typed while the file was written is not in the file, so it is unsaved and asked about');
      console.log('PASS: #708 — an edit made during a save stays unsaved');
    } finally { await page.close(); }
  }

  // ── #708 — a save that downloads says where the change went, and that this page is still old ──
  {
    const page = await openEditView({ oneFile: true });
    try {
      page.type(SRC_B);
      await page.save(undefined);   // Firefox and Safari have no file picker
      assert.strictEqual(page.status(), 'saved in the downloaded file', '#708: the status says where a downloaded change is');
      assert.ok(/this page still holds the old text/i.test(page.hover()), `#708: the hover text says this page still holds the old text; got: ${page.hover()}`);
      assert.strictEqual(page.held(), false, '#708: the change is in the downloaded file, so nothing is about to be lost');
      page.type(SRC_A);
      assert.deepStrictEqual([page.status(), page.held()], ['unsaved', true], '#708: an edit after the download is unsaved');
      console.log('PASS: #708 — a download says the change is in the downloaded file and this page holds the old text');
    } finally { await page.close(); }
  }

  // ── #708 — a download of a page with no edits holds the same text: nothing is old ────────────
  {
    const page = await openEditView({ oneFile: true });
    try {
      await page.save(undefined);
      assert.deepStrictEqual([page.status(), page.hover()], ['saved', 'Nothing is unsaved.'],
        '#708: with nothing edited, the downloaded file and this page hold the same text, so the words do not call this page old');
    } finally { await page.close(); }
  }

  // ── #708 — a save that fails saved nothing ───────────────────────────────────────────────────
  {
    const page = await openEditView({ oneFile: true });
    const { error } = console;
    console.error = () => {};   // the failure is reported there
    try {
      page.type(SRC_B);
      await page.save(pickerChoosing('cups.html', () => { throw new Error('the disk is full'); }));
      assert.deepStrictEqual([page.status(), page.held()], ['unsaved', true], '#708: a save that failed saved nothing, so the page still asks');
    } finally { console.error = error; await page.close(); }
  }

  // ── #708 — a page with no Save never asks: there is nothing better to answer ─────────────────
  {
    const page = await openEditView({ oneFile: false });
    try {
      page.type(SRC_B);
      assert.strictEqual(page.held(), false, '#708: a page that cannot save (the playground, a served document) does not ask');
      console.log('PASS: #708 — a page with no Save leaves without a question');
    } finally { await page.close(); }
  }

  // ── serializeSavedFile is a byte-exact swap for the CDN vessel (editable) ────────────────────
  {
    const vesselA = emitSingleFileShell({ source: SRC_A, title: 'Doc', editable: true });
    const vesselB = emitSingleFileShell({ source: SRC_B, title: 'Doc', editable: true });
    const saved = serializeSavedFile(vesselA, SRC_B);
    assert.strictEqual(saved, vesselB,
      'saving vessel-A with source B == emitSingleFileShell(source B): only the embedded source changed');
    assert.ok(saved.includes(`<template id="enscribe-source">${escapeHtml(SRC_B)}</template>`),
      'the saved template carries the HTML-escaped edited source (the round-trip carrier)');
    assert.ok(!saved.includes(escapeHtml(SRC_A)), 'the old source is gone from the saved file');
    console.log('PASS: #351 — serializeSavedFile is a byte-exact source swap (CDN vessel, editable)');
  }

  // ── byte-exact for the INLINED (offline) vessel: the inlined chrome is preserved untouched ───
  {
    const vesselA = emitSingleFileShell({ source: SRC_A, title: 'Doc', editable: true, inline: INLINE });
    const vesselB = emitSingleFileShell({ source: SRC_B, title: 'Doc', editable: true, inline: INLINE });
    const saved = serializeSavedFile(vesselA, SRC_B);
    assert.strictEqual(saved, vesselB, 'inlined vessel: the save preserves the inlined chrome, swaps only the source');
    assert.ok(saved.includes(INLINE.engine) && saved.includes(INLINE.displayHead),
      'the inlined engine + display head survive the save (asset-delivery mode preserved: inlined stays inlined)');
    console.log('PASS: #351 — serializeSavedFile preserves the INLINED delivery mode (offline chrome intact)');
  }

  // ── the carrier is robust: entities / </template> / </script> / markup round-trip via escaping ─
  {
    const vesselA = emitSingleFileShell({ source: SRC_A, title: 'Doc', editable: true });
    const saved = serializeSavedFile(vesselA, SRC_TRICKY);
    assert.strictEqual(saved, emitSingleFileShell({ source: SRC_TRICKY, title: 'Doc', editable: true }),
      'a source with </template>, entities, and markup swaps in exactly as emitSingleFileShell would embed it');
    // The literal </template> in the source must be escaped so it cannot terminate the carrier early.
    assert.ok(!saved.includes('</template> </script>'), 'the raw </template> from the source is neutralized (escaped)');
    assert.ok(saved.includes(escapeHtml(SRC_TRICKY)), 'the tricky source is present, HTML-escaped, in the template');
    console.log('PASS: #351 — the embedded-source carrier is robust to </template>, </script>, and entities');
  }

  // ── a non-editable (render-only) single-file is still swappable structurally (guarded elsewhere) ─
  {
    const vesselA = emitSingleFileShell({ source: SRC_A, title: 'Doc', editable: false });
    assert.strictEqual(serializeSavedFile(vesselA, SRC_B),
      emitSingleFileShell({ source: SRC_B, title: 'Doc', editable: false }),
      'the swap is structural — it does not depend on editability');
    console.log('PASS: #351 — serializeSavedFile swaps the source independent of the editability gate');
  }

  // ── a document with no embedded-source template is not a single-file vessel → a clear error ──
  {
    assert.throws(() => serializeSavedFile('<!DOCTYPE html><html><body>no template</body></html>', SRC_B),
      /enscribe-source/, 'serializing a non-single-file document throws a clear error');
    console.log('PASS: #351 — serializeSavedFile rejects a document with no <template id="enscribe-source">');
  }

  // ── suggestedFileName: a filesystem-safe .html name from the title (or a default) ────────────
  {
    assert.strictEqual(suggestedFileName('My Great Paper'), 'My-Great-Paper.html', 'spaces → dashes, case preserved, .html');
    assert.strictEqual(suggestedFileName('a/b:c*?"'), 'a-b-c.html', 'unsafe characters are collapsed to dashes and trimmed');
    assert.strictEqual(suggestedFileName(''), 'enscribe-document.html', 'empty title → a sensible default');
    assert.strictEqual(suggestedFileName('already.html'), 'already.html', 'an existing .html extension is not doubled');
    console.log('PASS: #351 — suggestedFileName yields a filesystem-safe .html name');
  }

  // ── the edit-view chrome: `saveable` gates the Save button + the dirty-tracked status ────────
  {
    const withSave = renderLiveArticleEditView('<article>x</article>', undefined, true);
    assert.ok(withSave.includes('data-edit-save') && withSave.includes('>Save</button>'),
      'saveable → the Save button is rendered');
    assert.ok(withSave.includes('data-edit-status') && withSave.includes('>saved</span>'),
      'saveable → the status starts "saved" (matches the embedded source) and is dirty-trackable');
    assert.ok(!/written into this self-contained HTML file/.test(withSave),
      '#708: no words say a change is in this page\'s own file, which the page cannot know');

    const noSave = renderLiveArticleEditView('<article>x</article>', undefined, false);
    assert.ok(!noSave.includes('data-edit-save'), 'not saveable (served/live) → no Save button');
    assert.ok(noSave.includes('preview — unsaved') && !noSave.includes('no save this slice'),
      'not saveable → the preview-only marker, with the stale "no save this slice" wording removed');
    console.log('PASS: #351 — the edit-view Save chrome is gated on `saveable` (single-file only)');
  }
}
