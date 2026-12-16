// What a page of a BUILT website carries when it can be edited (#719; notes/specs/delivery-modes.md, "An editor on a
// built page"): a short script that fetches the page's editor once the page stands, and opens it at the first press.
//
// It holds no rule of the control's own: until the engine is there it can only show the buttons, say that the editor
// is on its way, and keep the last press. From then on the one control has them (browser.js `editBuiltPage`).
//
// A function, run as an inline script by its own text, as the settings panel's and the menu's are.

import { SAVE_STATUS, TWO_COLUMNS } from '../../master-document/live-edit-view.js';

/* eslint-disable no-var, prefer-arrow-callback */
function bindPageEditor(page) {
  var group = document.querySelector('.enscribe-modes');
  var status = document.querySelector('[data-edit-status]');
  if (!group || !status) return;
  var side = group.querySelector('[data-enscribe-mode="side"]');
  var wide = window.matchMedia(page.wide);
  function fit() { side.hidden = !wide.matches || page.chapter != null; }
  function say(words) { status.textContent = words.text; status.title = words.title; }
  function mark(mode) {
    group.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-enscribe-mode') === mode)); });
  }

  // In View the address does not ask for the editor.
  function forget() {
    var here = new URL(location.href);
    if (!here.searchParams.has('edit')) return;
    here.searchParams.delete('edit');
    try { history.replaceState(history.state, '', here.href); } catch (err) { /* a browser that does not let this page change its address */ }
  }

  // The files, kept as they come, so that the editor opens also when the network has gone since.
  var fetched = null;
  function fetchAll() {
    if (!fetched) {
      fetched = Promise.all(['engine', 'editor', 'styles', 'source', 'references'].map(function (name) {
        return fetch(page.files[name], { priority: 'low' }).then(function (res) {
          if (!res.ok) throw new Error(page.files[name] + ': HTTP ' + res.status);
          return res.blob();
        });
      }));
      fetched.catch(function () { fetched = null; });   // the next press tries again
    }
    return fetched;
  }

  function run(blobs) {
    var urls = blobs.map(function (blob) { return URL.createObjectURL(blob.slice(0, blob.size, 'text/javascript')); });
    var engine = new Promise(function (done, fail) {
      var script = document.createElement('script');
      script.src = urls[0];
      script.onload = done;
      script.onerror = function () { fail(new Error('the engine did not start')); };
      document.head.appendChild(script);
    });
    return Promise.all([blobs[2].text(), blobs[3].text(), blobs[4].text(), engine]).then(function (got) {
      var style = document.createElement('style');
      style.textContent = got[0];
      document.head.appendChild(style);
      var what = { page: page, source: JSON.parse(got[1]), references: JSON.parse(got[2]) };
      what.editorFactory = function () { return import(urls[1]).then(function (m) { return m.codeMirrorEditorFactory(); }); };
      return what;
    });
  }

  var last = 'view';      // the last press; null for an address with `edit` in it
  var what = null;        // what the engine opens the editor with, once the files have been run
  var onItsWay = false;
  function choose(mode) {
    last = mode;
    if (mode) mark(mode);
    if (mode === 'view') { forget(); say({ text: '', title: '' }); return; }
    say(page.words.opening);
    if (!onItsWay) open();   // else the last press counts when the files are there
  }
  function open() {
    onItsWay = true;
    (what ? Promise.resolve(what) : fetchAll().then(run)).then(function (got) {
      what = got;
      onItsWay = false;
      if (last === 'view') return undefined;   // the reader went on reading; the next press opens it
      group.removeEventListener('click', press);
      wide.removeEventListener('change', fit);
      what.mode = last;
      return window.enscribe.editBuiltPage(what);
    }).catch(function (err) {
      console.error('enscribe: the editor could not be loaded:', err);
      onItsWay = false;
      last = 'view';
      mark('view');
      forget();
      say(location.protocol === 'file:' ? page.words.fromDisk : page.words.notLoaded);
    });
  }
  function press(e) {
    var b = e.target.closest('button[data-enscribe-mode]');
    if (b) choose(b.getAttribute('data-enscribe-mode'));
  }

  fit();
  group.hidden = false;
  group.addEventListener('click', press);
  wide.addEventListener('change', fit);
  if (new URLSearchParams(location.search).has('edit')) choose(null);
  else {
    window.addEventListener('load', function () {
      var connection = navigator.connection;
      if (location.protocol !== 'file:' && !(connection && connection.saveData)) fetchAll();
    });
  }
}
/* eslint-enable no-var, prefer-arrow-callback */

/**
 * The script element for one page.
 * @param {object} page - {slug, chapter, up, variant, files}: which page it is (browser.js editBuiltPage), and where its files are
 */
export function pageEditorScript(page) {
  const { opening, notLoaded, fromDisk } = SAVE_STATUS;
  const told = JSON.stringify({ ...page, wide: TWO_COLUMNS, words: { opening, notLoaded, fromDisk } }).replace(/</g, '\\u003c');
  return `<script data-enscribe-page-editor>(${bindPageEditor.toString()})(${told});</script>`;
}
