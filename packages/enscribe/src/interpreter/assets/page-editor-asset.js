// What a page of a BUILT website carries when it can be edited (#719; notes/specs/delivery-modes.md, "An editor on a
// built page"): a short script that fetches the page's editor once the page stands, and opens it at the first press,
// or at once for a reader who is editing already. And where the reader's state is kept, for every surface (#765).
//
// Until the engine is there, the script can only show the buttons and say that the editor is on its way. From then on
// the one control has them (browser.js `editBuiltPage`).
//
// Functions, run as an inline script by their own text, as the settings panel's and the menu's are.

import { SAVE_STATUS, TWO_COLUMNS } from '../../master-document/live-edit-view.js';

/* eslint-disable no-var, prefer-arrow-callback */
/**
 * The reader's state: View, Edit or Side by side, one for the whole site (#765). The tab keeps it, under the folder the
 * site stands in. Every page asks here: the script of a built page, before the engine has come, and the one control.
 *
 * `kept()`: the state the tab holds, or null: a reader who only reads has picked none. `pick(mode)`: the reader has
 * pressed its button; of Edit and Side by side the browser remembers the last one picked (in the words 0.5.0 stored).
 * `atLoad(editing)`: the state a page opens in. An address with `edit` in it takes a reader out of View who follows it,
 * not on the way back or when the page is loaded again. `editing`: the page's author opens it in the editor, for a
 * reader who has picked nothing. Where the browser stores nothing, each page has a state of its own.
 *
 * It is written into every page that can be edited, so its words are up here.
 * @param {string} [up] - the way from the page up to the site's folder; none for a page that stands in it
 */
export function readersState(up) {
  function tab(mode) {
    try {
      var key = 'enscribe:mode:' + new URL(up || './', window.location.href).pathname;
      return mode ? sessionStorage.setItem(key, mode) : sessionStorage.getItem(key);
    } catch (err) { return null; }
  }
  function lastPick(mode) {
    var key = 'enscribe:edit-layout';
    try {
      if (mode) localStorage.setItem(key, mode === 'side' ? 'split' : 'stacked');
      return localStorage.getItem(key) === 'stacked' ? 'edit' : 'side';
    } catch (err) { return 'side'; }
  }
  return {
    kept: function () { return tab(); },
    pick: function (mode) { tab(mode); if (mode !== 'view') lastPick(mode); },
    atLoad: function (editing) {
      var came = performance.getEntriesByType('navigation')[0];
      var asks = new URLSearchParams(window.location.search).has('edit');
      var mode = tab();
      if (mode === 'view' && asks && (!came || came.type === 'navigate')) mode = null;
      if (!mode && (asks || editing)) tab(mode = lastPick());
      return mode || 'view';
    },
  };
}

function bindPageEditor(page, readers) {
  var group = document.querySelector('.enscribe-modes');
  var status = document.querySelector('[data-edit-status]');
  if (!group || !status) return;
  var side = group.querySelector('[data-enscribe-mode="side"]');
  var wide = window.matchMedia(page.wide);
  function fit() { side.hidden = !wide.matches; mark(last); }
  function say(words) { status.textContent = words.text; status.title = words.title; }
  function mark(mode) {
    if (mode === 'side' && !wide.matches) mode = 'edit';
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

  var last = 'view';      // the state the page is in, or goes into when the files are there
  var what = null;        // what the engine opens the editor with, once the files have been run
  var onItsWay = false;
  function choose(mode) {
    last = mode;
    mark(mode);
    if (mode === 'view') { forget(); say({ text: '', title: '' }); return; }
    say(page.words.opening);
    if (!onItsWay) open();   // else the last state counts when the files are there
  }
  function open() {
    onItsWay = true;
    (what ? Promise.resolve(what) : fetchAll().then(run)).then(function (got) {
      what = got;
      onItsWay = false;
      if (last === 'view') return undefined;   // the reader went on reading; the next press opens it
      group.removeEventListener('click', press);
      wide.removeEventListener('change', fit);
      window.removeEventListener('pageshow', comeBack);
      what.mode = last;
      return window.enscribe.editBuiltPage(what);
    }).catch(function (err) {
      console.error('enscribe: the editor could not be loaded:', err);
      onItsWay = false;
      last = 'view';
      mark('view');
      forget();
      var fromDisk = location.protocol === 'file:';
      if (fromDisk) readers.pick('view');   // there no page can be edited; else the next page tries again
      say(fromDisk ? page.words.fromDisk : page.words.notLoaded);
    });
  }
  function press(e) {
    var b = e.target.closest('button[data-enscribe-mode]');
    if (!b) return;
    readers.pick(b.getAttribute('data-enscribe-mode'));
    choose(b.getAttribute('data-enscribe-mode'));
  }
  // Back at a page the browser has kept as it stood.
  function comeBack(e) {
    var now = readers.kept();
    if (e.persisted && now && now !== last) choose(now);
  }

  fit();
  group.hidden = false;
  group.addEventListener('click', press);
  wide.addEventListener('change', fit);
  window.addEventListener('pageshow', comeBack);
  var mode = readers.atLoad(false);
  if (mode !== 'view') choose(mode);
  else {
    forget();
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
  return `<script data-enscribe-page-editor>(${bindPageEditor.toString()})(${told},(${readersState.toString()})(${JSON.stringify(page.up)}));</script>`;
}
