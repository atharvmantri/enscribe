// What a page of a BUILT website carries when it can be edited (#719; notes/specs/delivery-modes.md, "An editor on a
// built page"): a short script that fetches the page's editor once the page stands, and opens it at the first press,
// or at once for a reader who is editing already; and one that puts the reader's change back (#469). And what every
// surface shares with them: where the reader's state is kept (#765), and how the status is said.
//
// Until the engine is there, the script can only show the buttons and say that the editor is on its way. From then on
// the one control has them (browser.js `editBuiltPage`).
//
// Functions, run as inline scripts by their own text, as the settings panel's and the menu's are.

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

/**
 * The reader's change of a built page, kept in the tab under the page's address (#469). The entry is {mark, text, html}:
 * the `mark` of the page it was made on (the build gives each page one), its source, and the page as the engine last
 * drew it, when it has drawn this source.
 *
 * `kept()`: the entry, or null; `gone` in it says that the page was published anew since. `keep(text, html)` is called with every change, and with `html` when it has been drawn.
 * False: the browser refuses. A refused drawing leaves the entry of the change itself; a refused change leaves none.
 *
 * For the way back a browser keeps a page as it stood. An earlier visit to this page, kept so, does not have what is
 * written now, and would show and save its older text. So every visit listens, and whoever writes sends a word: a page
 * that gets one while it is kept is given up, and the way back loads it anew.
 */
export function readersChange(mark) {
  var key = 'enscribe:change:' + window.location.pathname;
  var visits = window.BroadcastChannel && new window.BroadcastChannel(key);
  if (visits) visits.onmessage = function () {};
  function tell() { if (visits) visits.postMessage(0); }
  function drop() { tell(); try { sessionStorage.removeItem(key); } catch (err) { /* nothing is stored, so nothing is left */ } }
  return {
    kept: function () {
      var was = null;
      try { was = JSON.parse(sessionStorage.getItem(key)); } catch (err) { /* nothing is stored */ }
      if (was) was.gone = was.mark !== mark;
      return was;
    },
    keep: function (text, html) {
      tell();
      try { sessionStorage.setItem(key, JSON.stringify({ mark: mark, text: text, html: html })); return true; }
      catch (err) { if (html === undefined) drop(); return false; }
    },
    drop: drop,
  };
}

/**
 * Say `words` beside the control, and the sentence that explains them in the note behind it: where the reader's change
 * is. `more` is what else there is to say, after it: the editor is on its way, or could not be had.
 */
export function sayStatus(corner, words, more) {
  var status = corner && corner.querySelector('[data-edit-status]');
  if (!status) return;
  var why = corner.querySelector('[data-edit-why]');
  var text = [words.text, more && more.text].filter(Boolean).join(' · ');
  var title = [words.title, more && more.title].filter(Boolean).join(' ');
  if (status.textContent === text && why.textContent === title) return;   // so an open note stays open
  status.textContent = text;
  why.textContent = title;
  why.parentNode.open = false;
  why.parentNode.hidden = !title;
}

// Runs where the page's content begins. A change the reader comes back to takes its place: the parser reads the page the
// engine drew as it reads a published one, then the published content into a `<template>`, where nothing is shown or run.
function putBack(words, change, say) {
  document.currentScript.remove();
  var was = change.kept();
  if (!was) return;
  var came = performance.getEntriesByType('navigation')[0];
  if (came && came.type === 'reload') { change.drop(); return; }   // the reader asks for the published page
  say(document.querySelector('.enscribe-shell-actions'), was.gone ? words.gone : words.here);
  if (!was.gone && was.html !== undefined) document.write(was.html + '<template data-enscribe-published>');
}

function bindPageEditor(page, readers, change, sayStatus) {
  var corner = document.querySelector('.enscribe-shell-actions');
  var group = document.querySelector('.enscribe-modes');
  if (!corner || !group) return;
  var published = document.querySelector('[data-enscribe-published]');
  if (published) published.remove();
  // What `putBack` found. A change that was not drawn is the engine's to draw, also for a reader in View.
  var was = change.kept();
  var gone = !!was && was.gone;
  if (gone) { change.drop(); was = null; }
  var undrawn = !!was && was.html === undefined;
  var atRest = gone ? page.words.gone : was ? page.words.here : page.words.nothing;
  var side = group.querySelector('[data-enscribe-mode="side"]');
  var wide = window.matchMedia(page.wide);
  function fit() { side.hidden = !wide.matches; mark(last); }
  function say(more) { sayStatus(corner, atRest, more); }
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
    if (mode === 'view') forget();
    if (mode === 'view' && !undrawn) { say(); return; }
    say(page.words.opening);
    if (!onItsWay) open();   // else the last state counts when the files are there
  }
  function open() {
    onItsWay = true;
    (what ? Promise.resolve(what) : fetchAll().then(run)).then(function (got) {
      what = got;
      onItsWay = false;
      if (last === 'view' && !undrawn) return undefined;   // the reader went on reading; the next press opens it
      group.removeEventListener('click', press);
      wide.removeEventListener('change', fit);
      window.removeEventListener('pageshow', comeBack);
      what.mode = last;
      what.kept = was;
      what.gone = gone;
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
  if (mode !== 'view' || undrawn) choose(mode);
  else {
    forget();
    window.addEventListener('load', function () {
      var connection = navigator.connection;
      if (location.protocol !== 'file:' && !(connection && connection.saveData)) fetchAll();
    });
  }
}
/* eslint-enable no-var, prefer-arrow-callback */

const inline = (f, ...given) => `(${f.toString()})(${given.join()});`;
const asJson = (value) => JSON.stringify(value).replace(/</g, '\\u003c');

/**
 * The scripts of one page: `content` puts the first one before the page's content, and `open` ends the page. The
 * `</template>` behind the content closes what `putBack` opens; where it opened nothing, a browser passes over it.
 * @param {object} page - {slug, chapter, mark, up, variant, files}: which page it is (browser.js editBuiltPage), the mark
 *   of what it shows, and where its files are
 */
export function pageEditorScripts({ mark, ...page }) {
  const { nothing, opening, notLoaded, fromDisk, here, gone } = SAVE_STATUS;
  const change = `(${readersChange.toString()})(${JSON.stringify(mark)})`;
  const told = asJson({ ...page, mark, wide: TWO_COLUMNS, words: { nothing, opening, notLoaded, fromDisk, here, gone } });
  return {
    content: (html) => `<script>${inline(putBack, asJson({ here, gone }), change, sayStatus)}</script>${html}</template>`,
    open: `<script data-enscribe-page-editor>${inline(bindPageEditor, told, `(${readersState.toString()})(${JSON.stringify(page.up)})`, change, sayStatus)}</script>`,
  };
}
