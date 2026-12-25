// src/browser.js — browser entry façade.
//
// The library's browser-facing API: turn enscribe source into HTML with one
// call, using browser-safe defaults so nothing tries to read the filesystem.
// This is the tsup entry point (see tsup.config.js); the package.json "browser"
// field swaps hover-preview assets to their build-inlined variant transparently
// inside index.js, so this file stays a thin wrapper over buildEnscribePipeline.
//
// Defaults rationale (Phase 14 Slice 1, "external-by-default" per the ratified
// embedResources design):
//   embedResources: false  → fonts + KaTeX CSS link to CDNs rather than inlining
//                            base64 (avoids fs reads; smaller HTML).
//   hoverPreviewMode: 'link' → third-party Tippy/Popper load from CDN; enscribe's
//                            own hover CSS/JS come from the build-inlined bundle.
//   dslMode: 'live-link'   → mermaid/abc render client-side from CDN scripts
//                            instead of being statically rendered via jsdom.
// A caller can override any of these (e.g. render(src, { embedResources: true })
// for self-contained output), and the finer-grained per-resource options
// (katexCss / documentFontsCss / per-DSL *Mode) still take precedence.

import {
  buildEnscribePipeline,
  assembleMasterDocument,
  assembleRecordingReads,
  spliceBookInterstitial,
  isIncludeEntry,
  hasMasterSrcEntries,
  buildLiveBook,
  renderLiveChapterView,
  renderLiveCoverView,
  coverHref,
  buildEditFrame,
  SAVE_STATUS,
  createIncrementalRebuilder,
  resolveRoute,
  composeSiteRegistry,
  seedOf,
  resolveAssemblyStrict,
  rewriteCrossPageHrefs,
  routesToAddresses,
  resolvePageSlug,
  allocatePageSlug,
  renderNotFoundView,
  pageErrorViewHtml,
  notFoundViewHtml,
  flattenNavPages,
  extractDocumentTitle,
  WEBSITE_SHELL_CSS,
  buildReadingPipeline,
  readSourceConstructs,
  detectStrictMode,
} from './index.js';
import { preloadSources } from './lib/preload-library-sources.js';
import { readFailureReason } from '../core/read-failure.js';
import { routeMessagesToConsole } from './lib/diagnostics-format.js';
import { serializeSavedFile, writeSavedFile, suggestedFileName } from '../master-document/save-single-file.js';
import { COVER_STEM, diagramScripts } from '../master-document/live-book.js';
import { fileOfChapter } from '../master-document/book-scaffold.js';
import { TWO_COLUMNS } from '../master-document/live-edit-view.js';
import { missedReads } from './lib/named-files.js';
import { VFile } from 'vfile';
// The library of HTML documents (ehtml-spelling.md, "Where Enscribe's added parts go"): `enscribe.defineElements()`.
export { defineElements } from '../elements/library.js';
import { ENSCRIBE_LOADED_SOURCES, ENSCRIBE_NAV_MODEL, ENSCRIBE_CONFIG, ENSCRIBE_PAGE_LINK_RESOLVER, ENSCRIBE_SITE_PLACES, ENSCRIBE_LISTED_ADDRESSES } from '../core/file-data-keys.js';
import { sitePlacesOf, siteOwnerOf, ownerOfPlace, pageOfOwner } from '../master-document/cross-page-links.js';
import { readConfigBool } from './lib/config-helpers.js';
import { classifyDocType } from './lib/classify-doc-type.js';
import { injectBookNavStyles, bindBackToTop } from './assets/book-nav-asset.js';
import {
  injectWebsiteNavStyles, buildWebsiteTopBar, buildWebsiteSidebar, composeWebsiteShell,
  setActivePage, bindWebsiteDropdowns, bindBarHeight, buildShellActions, SHELL_ACTIONS_CSS,
} from './assets/website-nav-asset.js';
import { bindSettingsPanel, buildDocumentTier, gearControlSpecs, readerVariant } from './assets/settings-panel.js';
import { readersState, readersChange, sayStatus } from './assets/page-editor-asset.js';
import { KNOWN_THEMES, getThemeCss } from './assets/theme-css.js';
import { editConfigKwarg } from './lib/config-source-edit.js';
import { isEnscribeTag } from '../core/tag.js';

// ── The one control: View, Edit, Side by side (#718; delivery-modes.md §"One control: …") ─────────────────
// The control offers Side by side only where two columns fit (TWO_COLUMNS), and the stylesheet draws whatever mode
// the frame carries.
// The state is the reader's, and one for the whole site: assets/page-editor-asset.js `readersState` keeps it (#765).
// A view of the work, never written into the document.

/**
 * The control of one mount. Each page it shows has an editor or has none (`show`); the control decides the mode,
 * fetches the editor at the first press that needs it, and draws: the buttons, the frame, the address.
 * Nothing is ever loaded again, so no press can lose a change.
 *
 * @param {object} o
 * @param {Element|null} o.corner - the chrome corner that holds the buttons, Save and the status
 * @param {() => (object|Promise<object>)} o.editorFactory - builds the editor adapter; called once, on demand
 * @param {string} [o.up] - the way from the page up to the site's folder, whose state this is (readersState)
 * @param {'view'|'edit'|'side'} o.mode - the state the page opens in
 * @param {object|null} [o.editor] - an adapter already built
 */
function createModeControl({ corner, editorFactory, up, mode, editor = null }) {
  const readers = readersState(up);
  const group = corner?.querySelector('.enscribe-modes') ?? null;
  const wide = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(TWO_COLUMNS) : null;
  let page = {};
  let open = null;      // the shown page's editor, once it stands in its frame (editInPlace)
  let loading = null;   // the editor on its way: one load, however many presses wait for it
  let place = null;     // where the reader last saw the page

  // Side by side where the screen allows it, else Edit.
  const inForce = () => (mode === 'side' && !wide?.matches ? 'edit' : mode);
  const shown = () => (open ? inForce() : 'view');
  // Where the reader's change is, and what else there is to say.
  const say = (more) => sayStatus(corner, page.changes?.words() ?? SAVE_STATUS.nothing, more);

  // Make a `change`, and draw the mode that is then in force. The page stays where the reader sees it.
  const draw = (change = () => {}) => {
    const was = shown();
    if (was !== 'edit') { open?.settle(); place = placeIn(page.region); }
    change();
    const now = shown();
    open?.frame.setAttribute('data-enscribe-mode', now);
    if (group) {
      const focused = document.activeElement;
      group.hidden = !page.begin;
      for (const b of group.querySelectorAll('[data-enscribe-mode]')) {
        const is = b.getAttribute('data-enscribe-mode');
        b.hidden = is === 'side' && !wide?.matches;
        b.setAttribute('aria-pressed', String(is === inForce()));
      }
      if (focused?.hidden && group.contains(focused)) group.querySelector('[data-enscribe-mode="edit"]').focus();
    }
    if (now !== 'edit') {
      open?.settle();
      if (now !== was) returnTo(place);
    }
    // An editor laid out while hidden, or in another width, measures itself again on a resize.
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new window.Event('resize'));
  };

  const sayInAddress = () => {
    try {
      const u = new URL(location.href);
      if (mode === 'view') u.searchParams.delete('edit'); else u.searchParams.set('edit', '');
      if (u.href !== location.href) history.replaceState(history.state, '', u.href);
    } catch { /* a browser that does not let this page change its address: the buttons work without it */ }
  };

  // Put the editor into the page shown now, if its mode needs one and none stands there yet.
  const begin = async () => {
    const asked = page;
    const wanted = () => page === asked && (mode !== 'view' || page.undrawn) && !open && !!page.begin;
    if (!wanted()) return;
    if (!editor) {
      loading ??= (async () => editorFactory())();
      say(SAVE_STATUS.opening);
      try {
        editor = await loading;
      } catch (err) {
        loading = null;   // the next press tries again
        if (!wanted()) return;
        // eslint-disable-next-line no-console
        console.error('enscribe: the editor could not be loaded:', err);
        mode = 'view';
        sayInAddress();
        say(SAVE_STATUS.notLoaded);
        draw();
        return;
      }
      if (!wanted()) {   // the reader went on while it loaded, or another press has put it there
        if (page === asked && !open) say();
        return;
      }
    }
    draw(() => { open = page.begin(editor); });
  };

  const choose = (next) => {
    draw(() => { mode = next; });
    sayInAddress();
    return begin();
  };

  corner?.addEventListener('click', (e) => {
    const b = e.target?.closest?.('button[data-enscribe-mode]');
    if (!b) return;
    readers.pick(b.getAttribute('data-enscribe-mode'));
    choose(b.getAttribute('data-enscribe-mode'));
  });
  wide?.addEventListener?.('change', () => draw());
  // Back and forward bring an address from before, which may say another state than the page is in; or a page the browser
  // has kept as it stood, when the reader has gone into another state meanwhile.
  if (typeof window !== 'undefined') {
    window.addEventListener?.('popstate', sayInAddress);
    window.addEventListener?.('pageshow', (e) => { const now = readers.kept(); if (e.persisted && now && now !== mode) choose(now); });
  }
  // Paper shows the page in every state (enscribe-shell.css), so it must be drawn by then.
  if (typeof window !== 'undefined') window.addEventListener?.('beforeprint', () => open?.settle());

  return {
    corner, say,
    /** Bring the element with this id into sight, or with no id the page's top: now, or when the page comes into
     *  sight. */
    goTo(id) {
      if (shown() !== 'edit') { goToId(id); return; }
      place = id ? { id } : { height: 0 };
      if (!id) goToId();   // the source of another page or chapter scrolls with the window: it starts at its top too
    },
    /**
     * The page shown from now on, in the place of the last one: what that one put into the chrome is taken back.
     * `region`: the element that holds the page. `begin(editor)` puts the editor into it (editInPlace). A page that
     * cannot be edited has neither, and no buttons. `changes`: the reader's, as `pageChanges` has them; a page that
     * shows one says so from here on. `undrawn`: it has one it does not show yet, so it needs its editor in every mode.
     * Resolves once the page is in its mode.
     */
    show(next) {
      open?.teardown();
      open = null;
      page = next;
      mode = readers.kept() ?? mode;   // also after a page whose editor could not be had
      sayInAddress();
      say();
      draw();
      return begin();
    },
  };
}

/** The `#…` of the page's address, as the ids of the page are written: a browser hands over `#sec:μέθοδοι` escaped. */
function placeInAddress() {
  const hash = (typeof location !== 'undefined' && location.hash) || '';
  try { return decodeURIComponent(hash); } catch { return hash; /* a stray % stays as written */ }
}

/**
 * Bring the element with this id into sight; with no id, the top of the page. Where a live router stands the reader
 * when it shows another page or chapter (notes/specs/website.md, "The routing invariant", point 4; #774).
 */
function goToId(id) {
  if (!id) {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
    return;
  }
  const el = typeof document !== 'undefined' ? document.getElementById(id) : null;
  if (typeof el?.scrollIntoView === 'function') el.scrollIntoView();
}

/**
 * Bring the place the address names into sight, or the page's top where it names nothing on the page: what a live page
 * does once it stands, since the browser looked for the place before it did (website.md, "The routing invariant", point
 * 4; delivery-modes.md, "A live page opens at the place its address names"; #734). With the control of a page that can
 * be edited, the control's way: it keeps the place until the page comes into sight.
 *
 * @param {{ goTo: (id: string|null) => void }|null} [control]
 */
function goToAddress(control = null) {
  const anchor = placeInAddress().replace(/^#/, '');
  const there = anchor && typeof document !== 'undefined' && document.getElementById(anchor);
  (control?.goTo ?? goToId)(there ? anchor : null);   // the place the address names, or the page's top
}

/**
 * Where the reader is in the page `region` holds: the block at the top of the window, and how far down the window
 * it begins. After a change of layout the same block stands at another height of the page; after a change of the
 * text it may be gone, and the height is all there is.
 */
function placeIn(region) {
  const scroller = typeof document !== 'undefined' ? document.scrollingElement : null;
  if (!scroller || !region) return null;
  const block = [...region.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, pre, table, img')].find((el) => {
    const box = el.getBoundingClientRect();
    return box.height > 0 && box.bottom > 0 && !el.closest('nav, [data-edit-pane="source"]');
  });
  return { height: scroller.scrollTop, block, top: block?.getBoundingClientRect().top };
}

function returnTo(place) {
  if (place?.id) { goToId(place.id); return; }
  const scroller = typeof document !== 'undefined' ? document.scrollingElement : null;
  if (!scroller || !place) return;
  if (place.height > 0 && place.block?.isConnected) scroller.scrollTop += place.block.getBoundingClientRect().top - place.top;
  else scroller.scrollTop = place.height;
}

/** The control of a standalone article or book, in the floating corner; null for a page with no editor. */
function standaloneControl({ editor = null, editorFactory, edit = !!editor }) {
  if (!editor && typeof editorFactory !== 'function') return null;
  injectFloatingShellActions({ modes: true });
  return createModeControl({ corner: document.getElementById('enscribe-shell-actions-floating'), editorFactory, mode: readersState().atLoad(edit), editor });
}

// #430: read the master's own <config> for the live variant stamp below. config-discovery populates
// file.data[ENSCRIBE_CONFIG] during the transform (it needs the NORMALIZED tree — a raw parse has not yet
// turned `<config …>` into a node with kwargs), so this runs the pipeline transform on a throwaway file.
// One extra transform at mount (not per-render) — tolerant: any failure yields null (OS stays in charge).
function readMasterConfig(proc, source) {
  try {
    const file = { data: {} };
    proc.runSync(proc.parse(source), file);
    return file.data[ENSCRIBE_CONFIG] || null;
  } catch { return null; }
}

// Stamp (or clear) the root `data-theme-variant` — the ROOT attribute the baked dark CSS keys on
// (`:root[data-theme-variant]`, default.css). 'light'/'dark' pin the variant; anything else (auto/absent)
// removes the attribute so `prefers-color-scheme` governs. Set-OR-remove (not set-only) so it can also
// RESET the root to a new default — used when a website edit session leaves one page's pin for the next.
function stampRootVariant(v) {
  if (typeof document === 'undefined') return;
  if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-theme-variant', v);
  else document.documentElement.removeAttribute('data-theme-variant');
}

// The same while a page is edited, once the panel has applied the reader's own choice: that choice stays on top.
const showVariant = (documentDefault) => stampRootVariant(readerVariant() ?? documentDefault);

// Honor the document-tier `<config theme-variant>` default on the LIVE path (the variant-drop fix, #430):
// stamp it on documentElement at mount BEFORE the corner's bindSettingsPanel reads it as the document
// default. The static document shell stamps this server-side; the live shell renders a fragment into the
// mount root, which cannot set the ROOT attribute the baked dark CSS keys on. 'light'/'dark' pin the
// variant; 'auto'/absent leave prefers-color-scheme in charge (and preserve any prior reader override).
// #443: the LIVE website now ALSO stamps the MASTER's config variant at mount (mountLiveWebsite) — the
// site-wide read-mode default, matching the STATIC website (static-website.js) so live≡static per
// render-parity.md. (This closes the residual gap #431 left and #443 tracked.) The reader-tier switch is
// the visitor's local override on top, either way.
function applyDocumentThemeVariant(configMap) {
  if (typeof document === 'undefined' || !configMap) return;
  stampRootVariant(configMap.get?.('theme-variant'));
}

// #452: inject the document's `<config theme>` tokens into the head as an id'd <style> at mount. The
// per-chapter book render (renderChapter → extractBookPart) discards the compiler's root-prepended theme
// <style>, so a LIVE standalone book would render themeless; this re-injects it, mirroring the static
// pageShell. Idempotent (one #enscribe-doc-theme node, replaced on re-apply); an unknown/absent theme
// removes it. Book-only in practice — the live article keeps its theme from its own render (no extract).
function applyDocumentTheme(configMap) {
  if (typeof document === 'undefined') return;
  const name = configMap?.get?.('theme');
  const existing = document.getElementById('enscribe-doc-theme');
  if (!KNOWN_THEMES.has(name)) { if (existing) existing.remove(); return; }
  const style = existing ?? document.createElement('style');
  style.id = 'enscribe-doc-theme';
  style.textContent = getThemeCss(name);
  if (!existing) document.head.appendChild(style);
}

// The floating corner for STANDALONE live shells (article/book — no top bar): fixed top-right, the
// same corner the website has in its bar. Injected OUTSIDE the mount root (the routers innerHTML-swap the
// root's content), CSS style-injected idempotently (standalone shells never load the website chrome CSS).
// No repository mark: a standalone shell's document is the page (repo linkage is the website chrome's
// `<config repo>` concern). `modes`: the page can be edited (#718).
function injectFloatingShellActions({ modes = false } = {}) {
  // No document → nothing to inject; no location → no address for the control to speak in (a jsdom
  // harness without a URL, or a non-browser host) — the corner is chrome for a real navigable page.
  if (typeof document === 'undefined' || typeof location === 'undefined') return;
  if (document.getElementById('enscribe-shell-actions-floating')) return;
  if (!document.getElementById('enscribe-shell-actions-style')) {
    const s = document.createElement('style');
    s.id = 'enscribe-shell-actions-style';
    s.textContent = SHELL_ACTIONS_CSS;
    document.head.appendChild(s);
  }
  const holder = document.createElement('div');
  holder.id = 'enscribe-shell-actions-floating';
  holder.className = 'enscribe-shell-actions-holder';
  holder.innerHTML = buildShellActions({ modes, floating: true, settings: true });
  document.body.appendChild(holder);
  bindSettingsPanel();   // reader tier + the panel's Escape/outside-click dismissal
}

/**
 * The document tier of the gear, for the article in the editor (#430, #434, #445): its settings, as the source's
 * `<config>` has them, and a change of one rewrites the `<config>` in the source (editConfigKwarg: span-bounded,
 * idempotent) and pushes it to the editor, so the SOURCE PANE shows the edit and the page follows through the same
 * onChange a keystroke uses. Only an article has it: a book's editor holds its chapters' files, not the main file
 * where its `<config>` is.
 *
 * The tier is built when the gear is opened, so it shows what the source says then, and a page whose gear nobody
 * opens is not read for it.
 *
 * @param {object} o
 * @param {() => string} o.getSource
 * @param {(source: string) => void} o.setSource
 * @param {string|null} [o.siteVariant] - on a website, the site's own `theme-variant`: what the choice `auto` falls back
 *   to (#443). With none, `auto` leaves it to the reader's computer.
 * @param {boolean} [o.showOwnVariant] - show the article in the `theme-variant` its source has, from now on (#443)
 * @returns {() => void} takes the tier out again
 */
function wireDocumentTier({ proc, getSource, setSource, siteVariant = null, showOwnVariant = false }) {
  const gear = typeof document !== 'undefined' ? document.querySelector('details.enscribe-shell-settings') : null;
  const panel = gear?.querySelector('.enscribe-settings-panel');
  if (!panel) return () => {};
  const takeOut = () => panel.querySelector('.enscribe-settings-tier--doc')?.remove();
  const onToggle = () => {
    if (!gear.open) return;
    takeOut();
    panel.insertAdjacentHTML('beforeend', buildDocumentTier());
    fillDocumentTier(panel, { proc, getSource, setSource, siteVariant });
  };
  gear.addEventListener('toggle', onToggle);
  onToggle();
  // A source that does not hold the word sets nothing, and is not read for it.
  if (showOwnVariant && getSource().includes('theme-variant')) {
    const pin = readMasterConfig(proc, getSource())?.get?.('theme-variant');
    showVariant(pin === 'light' || pin === 'dark' ? pin : siteVariant);
  }
  return () => { gear.removeEventListener('toggle', onToggle); takeOut(); };
}

function fillDocumentTier(panel, { proc, getSource, setSource, siteVariant }) {
  const cfg = readMasterConfig(proc, getSource());
  // #445: one generic wire per gear control, from the SAME spec list the markup generated from. Read-back
  // reflects the source truthfully: a bare/boolean form coerces exactly as readConfigBool does (`!== 'false'`),
  // a retired word (#836: a numbering key's `labeled`) is no setting and shows as Default, since config
  // discovery leaves it out of the map, and a pinned value OUTSIDE the offered set (e.g. toc-depth=9) gets a one-off option rather than the
  // select silently showing "Default" over a real pin — see-what-you-set holds in both directions. Writes:
  // the '' Default sentinel removes the kwarg; any other pick writes the value (editConfigKwarg,
  // last-carrier semantics). theme-variant keeps its #443 extra: the root re-stamp the preview needs.
  for (const spec of gearControlSpecs()) {
    const sel = panel.querySelector(`select[data-doc="${spec.key}"]`);
    if (!sel) continue;
    const has = !!cfg?.has?.(spec.key);
    const raw = has ? String(cfg.get(spec.key)) : null;
    let value;
    if (!has) value = spec.gear.noUnset ? (sel.options[0]?.value ?? '') : '';
    else if (spec.type === 'boolean') value = raw !== 'false' ? 'true' : 'false';
    else value = raw;
    if (value !== '' && !Array.prototype.some.call(sel.options, (o) => o.value === value)) {
      const extra = document.createElement('option');
      extra.value = value;
      extra.textContent = value;
      sel.appendChild(extra);
    }
    sel.value = value;
    if (spec.key === 'theme-variant') {
      sel.addEventListener('change', () => {
        const v = sel.value;
        setSource(editConfigKwarg(proc, getSource(), 'theme-variant', v));
        // Reflect the new document default immediately (the reader switch still overrides). On a website,
        // 'auto' falls back to the site-wide default rather than the OS, so the preview stays leak-free.
        showVariant(v === 'light' || v === 'dark' ? v : siteVariant);
      });
    } else {
      sel.addEventListener('change', () => {
        setSource(editConfigKwarg(proc, getSource(), spec.key, sel.value === '' ? null : sel.value));
      });
    }
  }
}

const BROWSER_DEFAULTS = {
  embedResources: false,
  hoverPreviewMode: 'link',
  dslMode: 'live-link',
};

// #48: memoize the built pipeline. The pipeline build depends only on the
// resolved options (the plugin set is fixed; options configure the interpreter),
// NOT on the source — which arrives later, per call, via processSync. So one
// processor can be reused across every render() that shares options. The
// playground re-renders on each debounced keystroke with stable options, so this
// turns N pipeline builds into 1. A unified processor is reusable across
// processSync calls — per-render state lives on the VFile, never the processor —
// and this was verified output-identical to a fresh build per call. The cache is
// keyed on the resolved options, so changing any option uses (and caches) a
// distinct pipeline; a stale pipeline is never served. Unbounded by design: the
// key space is the set of distinct option combinations a session uses, which is
// tiny (the playground uses one).
const _pipelineCache = new Map();

/**
 * Stable string key for a resolved-options object: entries sorted by name, then
 * JSON-encoded. The documented option values are primitives (booleans / strings
 * / null), so this is a faithful, collision-free key.
 */
function pipelineKey(resolvedOptions) {
  const entries = Object.entries(resolvedOptions).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return JSON.stringify(entries);
}

/**
 * The memoized render pipeline for these options, built (and cached) on first
 * use and reused thereafter. render() and renderInto() go through it. Exported
 * for tests (a reuse / instance-identity check); not part of the documented
 * public surface.
 *
 * @param {object} [options] - pipeline options; override BROWSER_DEFAULTS as needed.
 * @returns {import('unified').Processor}
 */
export function getPipeline(options = {}) {
  const resolved = { ...BROWSER_DEFAULTS, ...options };
  const key = pipelineKey(resolved);
  let processor = _pipelineCache.get(key);
  if (!processor) {
    processor = buildEnscribePipeline(resolved);
    _pipelineCache.set(key, processor);
  }
  return processor;
}

/**
 * Render enscribe source to an HTML string.
 *
 * @param {string} source - enscribe/markdown source text.
 * @param {object} [options] - pipeline options; override BROWSER_DEFAULTS as needed.
 * @returns {string} Serialized HTML.
 */
export function render(source, options = {}) {
  // #402: a live render's diagnostics channel is the console — route the run's
  // messages when it completes (the browser half of the CLI's reporting seam).
  return String(routeMessagesToConsole(getPipeline(options).processSync(source)));
}

/**
 * Fetch a file a document names, resolving a relative name against the document base URL. Throws
 * (→ a visible error) on a non-OK response or a network/CORS failure — a runtime fact for
 * cross-origin URLs, surfaced, not gated. Every read asks the server whether the file changed
 * (`cache: 'no-cache'`: the browser keeps its copy, and an unchanged file costs a 304 with no body),
 * so an ordinary reload shows a file edited since the page was loaded (delivery-modes.md §Mode: Live).
 */
async function fetchSourceText(src, baseUrl) {
  const url = baseUrl ? new URL(src, baseUrl).href : src;
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`), { status: res.status });
  return res.text();
}

/** The default reader of a live page: fetch, relative to the document's base URL. */
function fetchReader() {
  const baseUrl = (typeof document !== 'undefined' && document.baseURI) || undefined;
  return (src) => fetchSourceText(src, baseUrl);
}

/**
 * Render enscribe source to HTML, reading the files its data names — a library, a table's data
 * (#133, #195, #626; delivery-modes.md §"What travels with a document"). The async counterpart of
 * render(): it runs the global pass, fetches each file the run's record says it asked for and did not
 * have (relative names against `document.baseURI`; cross-origin URLs are CORS-limited and surface a
 * visible error), and runs again until nothing is missing; then it compiles. A file that fails to load
 * renders a visible error block; the document still renders (always-renders). A document that names no
 * file runs once, as render() does.
 *
 * @param {string} source - enscribe/markdown source text.
 * @param {object} [options] - pipeline options (see render()); `loadSource` reads a named file
 *   (default: fetch) — the source-provider seam a one-file page fills with its carried files.
 * @returns {Promise<string>} Serialized HTML.
 */
export async function renderAsync(source, options = {}) {
  return (await readDocument(source, options)).html;
}

/** renderAsync, and the files it read and how it read them: what an editor opened on the page renders from. */
async function readDocument(source, options) {
  const { loadSource, data = {}, ...pipelineOptions } = options;
  const proc = getPipeline(pipelineOptions);
  const load = loadSource ?? fetchReader();
  const loaded = {};
  let parsed = null;   // parsed once; each pass runs on a copy (the global pass changes its tree in place)
  return readFetching({
    loaded, load,
    read: (reader) => {
      const file = new VFile({ value: source, data: { ...data, [ENSCRIBE_LOADED_SOURCES]: loaded } });
      if (!parsed) parsed = proc.parse(file);
      const numbered = proc.runSync(structuredClone(parsed), file);
      reader.ran(file);
      return { file, numbered };
    },
    done: ({ file, numbered }) => {
      file.value = String(proc.stringify(numbered, file));
      return { html: String(routeMessagesToConsole(file)), loaded, load };
    },
  });
}

/**
 * renderAsync + write into a DOM element (the async counterpart of renderInto).
 * Like renderInto, the result is assigned via innerHTML, so call executeAssets
 * after this to activate any injected interactive scripts.
 *
 * @param {string|Element} target - a CSS selector or an Element to fill.
 * @param {string} source - enscribe/markdown source text.
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Promise<Element>} The element that was written into.
 */
export async function renderIntoAsync(target, source, options = {}) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    throw new Error(`renderIntoAsync: target not found: ${String(target)}`);
  }
  el.innerHTML = await renderAsync(source, options);
  return el;
}

// #194/#426: the master-src gate (hasMasterSrcEntries, shared with the assembler) —
// true only if the PARSED tree carries a `<section src>` / `<chapter src>` / … / `<include src>`
// entry, so renderMasterAsync can short-circuit a non-master source to the ordinary
// (library-aware) async render. The gate is STRUCTURAL: a src-form inside a code fence is
// a text node, never an entry, so a page documenting the syntax never trips assembly.

/**
 * Throw on a child source the async pre-load could not supply, so the assembler's
 * own try/catch turns it into a visible inline "(could not load … source …)" note
 * (always-renders). A successful entry returns the fetched child text.
 */
function readPreloadedChild(loaded, src) {
  const entry = loaded[src];
  if (!entry) throw new Error(`child source not preloaded: ${src}`);
  if (entry.error != null) throw new Error(entry.error);
  if (typeof entry.content !== 'string') throw new Error(`child source "${src}" loaded empty`);
  return entry.content;
}

/**
 * The browser's reader (master-document.md, "The files assembly reads"): what a page reads, read with the files fetched
 * so far. `read(reader)` reads from `loaded`. Its reader records each file asked for and not fetched yet: in assembly
 * (`readFile`), and in the run (`ran(file)`: a library, a table's data); `lacks()` says whether it has recorded one, so
 * that a read can stop before the run while assembly still lacks a file. Those files are fetched with `load`, the page's
 * reader, and `read` runs again, until nothing is missing; then `done` gets what it read. A read that lacks nothing is
 * done at once, synchronously. Each file is fetched once, however many reads ask for it at a time (fetchInto): one that
 * cannot be read keeps its reason, which the next read shows, as the published page would. A page with no reader (a
 * built page: its files are the ones published with it) reads from the files in hand, and a file it lacks is an error.
 *
 * An editor's page is drawn the same way after a pause (#629), with two more things. `current()` says whether the draw
 * is still the page's latest, on a page still in place: one that is not reads (so that what it names is fetched) but
 * shows nothing. `arrived()` is told when files the read asked for have come, shown or not, so that the page reads them
 * in its next draw.
 *
 * @param {object} o
 * @param {object} o.loaded - the files fetched so far, by name; the files fetched are added to it
 * @param {((src: string) => Promise<string>)|null} [o.load] - the page's reader
 * @param {(reader: { readFile: Function, ran: Function, lacks: Function }) => *} o.read
 * @param {(got: *) => *} o.done
 * @param {() => boolean} [o.current]
 * @param {() => void} [o.arrived]
 * @returns {*} what `done` returns, or a promise of it where a file was fetched first
 */
function readFetching({ loaded, load = null, read, done, current = () => true, arrived = () => {} }) {
  const missing = new Set();
  const reader = {
    readFile: (src) => {
      if (load && !(src in loaded)) { missing.add(src); throw new Error(`not fetched yet: ${src}`); }
      return readPreloadedChild(loaded, src);
    },
    ran: (file) => { if (load) for (const src of missedReads(file)) if (!(src in loaded)) missing.add(src); },
    lacks: () => missing.size > 0,
  };
  const got = read(reader);
  if (missing.size === 0) return current() ? done(got) : undefined;
  return fetchInto(loaded, load, [...missing]).then(() => {
    arrived();
    return current() ? readFetching({ loaded, load, read, done, current, arrived }) : undefined;
  });
}

// A page's files (its `loaded` map) → the fetch of each file on its way into them.
const ON_THE_WAY = new WeakMap();

/** Fetch these files into `loaded` with `load`. A file already on its way is waited for, not fetched again. */
function fetchInto(loaded, load, names) {
  if (!ON_THE_WAY.has(loaded)) ON_THE_WAY.set(loaded, new Map());
  const going = ON_THE_WAY.get(loaded);
  const fresh = names.filter((name) => !(name in loaded) && !going.has(name));
  if (fresh.length > 0) {
    const fetching = preloadSources(fresh, load).then((got) => {
      Object.assign(loaded, got);
      for (const name of fresh) going.delete(name);
    });
    for (const name of fresh) going.set(name, fetching);
  }
  return Promise.all(names.map((name) => going.get(name)).filter(Boolean));
}

/**
 * Fetch every file a master's assembly reads, and assemble it (#633; master-document.md §"The files
 * assembly reads"). The loader is the discovery: assemble with the files fetched so far; a file
 * assembly asks for that is not there yet is recorded as missing; fetch the missing files and
 * assemble again, until nothing is missing — one pass per level of depth. Only the last pass's
 * warnings are said. Nothing parses a file only to find the files it names, and nothing reads a
 * library or a table's data as a document. Then the files the document's data names — a library, a
 * table's data, in any of its files (#626; delivery-modes.md §"What travels with a document"): the
 * global pass runs, the files its record says it missed are fetched, and it runs again, until nothing
 * is missing. The browser counterpart of the CLI's read-then-assemble — `fetch` vs the disk is just
 * the injected reader (#194/#201).
 *
 * Shared by renderMasterAsync (whole-book stringify), mountLiveBook (per-chapter live render), the
 * article editor and each website page: all need the assembled tree + the loaded-sources carrier.
 *
 * @param {object} proc - the pipeline.
 * @param {string} source - the master's source.
 * @param {(src: string) => Promise<string>} [loadSource] - how a named file is read (default: fetch
 *   relative to `document.baseURI`) — the source-provider seam (single-file / #288).
 * @param {string} [selfSrc] - the master's own name (heads the include chain, #630).
 * @param {object} [masterTree] - the master already parsed by the caller (its gate); used once.
 * @returns {Promise<{ numbered: object, file: { data: object }, loaded: object, assemble: () => object, load: Function }>}
 *   the assembled tree after the global pass and the run file it ran on (its file.data carries every file
 *   read, for the compile); the map of every file read; `assemble()`, a fresh, not-yet-run tree over
 *   those files, for a caller that runs its own pass; and `load`, the reader that fetched them, which an
 *   editor on the page reads a file named while typing with (#629).
 */
async function loadAndAssembleMaster(proc, source, loadSource, selfSrc = '', masterTree = null) {
  const baseUrl = (typeof document !== 'undefined' && document.baseURI) || undefined;
  const load = loadSource ?? ((src) => fetchSourceText(src, baseUrl));
  const loaded = {};
  // Each file is parsed once, however many passes run: a pass takes a copy of the kept parse (the global
  // pass changes its tree in place), as the book editor's rebuilder does. The master the caller parsed
  // for its gate is the master's kept parse, unless the document is strict (#460).
  const plain = masterTree ?? proc.parse(source);
  const strict = {};
  const { mode, parse: read } = resolveAssemblyStrict(proc, plain, undefined, strict);
  const parses = new Map(mode === 'off' ? [[source, plain]] : []);
  const parse = (s) => {
    if (!parses.has(s)) parses.set(s, read(s));
    return structuredClone(parses.get(s));
  };
  const assemble = (readFile = (src) => readPreloadedChild(loaded, src), warn = () => {}) => assembleRecordingReads({
    source, selfSrc, parse, readFile, warn,
  }).tree;
  // Assembly, then the global pass on a fresh tree each time (runSync works in place), by the browser's reader: what
  // either asks for and does not have yet is fetched, and both run again (readFetching). The global pass waits until
  // assembly lacks nothing: it would number a document that is not whole. Only the last assembly's warnings are said.
  return readFetching({
    loaded, load,
    read: (reader) => {
      const warnings = [];
      const tree = assemble(reader.readFile, (m) => warnings.push(m));
      if (reader.lacks()) return null;
      // #626: the files the document's data names — a library, a table's data, in any of its files.
      const file = { data: { ...strict, [ENSCRIBE_LOADED_SOURCES]: loaded } };
      const numbered = proc.runSync(tree, file);
      reader.ran(file);
      return { numbered, file, warnings };
    },
    done: ({ numbered, file, warnings }) => {
      if (typeof console !== 'undefined' && console.warn) for (const m of warnings) console.warn(m);
      return { numbered, file, loaded, assemble: () => assemble(), load };
    },
  });
}

/**
 * Render a multi-file MASTER document live (#194). The browser counterpart of the
 * CLI `enscribe build`: fetch every file the master's assembly reads (loadAndAssembleMaster —
 * relative paths resolve against `document.baseURI`, exactly as <library src> does: the
 * source-agnostic principle, fetch vs fs is just the injected reader), stitched by the SAME pure
 * `assembleMasterDocument` the CLI uses into one flat tree, and render it through the standard
 * synchronous pipeline (which structures it as an article or book per `<meta type>`).
 *
 * always-renders: a child that fails to fetch (404 / network / CORS) renders a
 * visible "(could not load … source …)" note in place; the document still renders.
 * A source with no `src` structure entry is not a master — it falls back to
 * renderAsync (which itself falls back to render() when there is nothing to fetch).
 *
 * @param {string} source - the master document's enscribe source.
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Promise<string>} Serialized HTML of the assembled document.
 */
export async function renderMasterAsync(source, options = {}) {
  return (await readMaster(source, options)).html;
}

/** renderMasterAsync, and the files it read (as readDocument). */
async function readMaster(source, options) {
  // #630: `masterName` — the master's own file name — heads the include chain exactly as the command
  // line's `basename(path)` does, so a cycle through the master is caught at the same step live and
  // built. It is not a pipeline option.
  const { masterName = '', loadSource, data = {}, ...pipelineOptions } = options;
  const proc = getPipeline(pipelineOptions);
  // #426: structural gate — parse once, then ask the parsed tree. A fenced/inline src-form
  // is literal text, never an entry, so a page that TEACHES `<include src>` renders as the
  // plain article it is. The parsed master is the first pass's master (no second parse).
  const masterTree = proc.parse(source);
  if (!hasMasterSrcEntries(masterTree)) return readDocument(source, { ...pipelineOptions, loadSource, data });
  const { numbered, file, loaded, load } = await loadAndAssembleMaster(proc, source, loadSource, masterName, masterTree);
  Object.assign(file.data, data);
  // The run file carries the files read through BOTH the global pass (library-load resolves the
  // bibliographies; numbering and cross-reference/cite resolution) AND stringify (the table handler reads the data
  // via the compiler, which has the file — handlers do not), so config set during the pass is
  // consistent at stringify too. Mirrors the CLI build path, fetched instead of read from disk.
  const html = String(proc.stringify(numbered, file));
  routeMessagesToConsole(file); // #402: the assembled master's diagnostics → console
  return { html, loaded, load };
}

/**
 * renderMasterAsync + write into a DOM element (the master-document counterpart of
 * renderIntoAsync). As with renderInto, the HTML is assigned via innerHTML, so call
 * executeAssets afterward to activate any injected interactive scripts.
 *
 * @param {string|Element} target - a CSS selector or an Element to fill.
 * @param {string} source - the master document's enscribe source.
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Promise<Element>} The element that was written into.
 */
export async function renderMasterIntoAsync(target, source, options = {}) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    throw new Error(`renderMasterIntoAsync: target not found: ${String(target)}`);
  }
  el.innerHTML = await renderMasterAsync(source, options);
  return el;
}

// ─── Chapter-as-page routing helpers (shared by the three live book routers) ─────────────────────────
// A chapter is addressed by the `?chapter=<stem>` QUERY (not the hash); the hash is purely a section
// anchor. These read the current route and intercept query-nav clicks so a chapter link is an SPA nav
// (a history entry → Back walks chapters) rather than a full reload.

/** The current route: the `?chapter=` stem (‹empty› = cover) + the `#` section hash. */
function currentRoute() {
  const search = (typeof location !== 'undefined' && location.search) || '';
  const hash = placeInAddress();
  return { chapter: new URLSearchParams(search).get('chapter') || '', hash };
}

/** Bind the shared query-nav click interceptor on `root`: a `<a href="?…">` (a chapter route, the cover
 *  link, or a cross-chapter / cross-page cross-reference) → pushState the MERGED URL — preserve the current query
 *  (notably `&edit`, and in a website `&page`), overlay the link's `page`/`chapter` (a link without
 *  `chapter` CLEARS it → the cover), carry the link's hash — then `route()`. Without this a `?chapter=`
 *  href would reload the page. `onNav` runs after the pushState (the website closes an open nav dropdown
 *  — the rider). One interceptor, both contexts: a standalone book's links carry no `page` (untouched);
 *  a website's links carry `page` (overlaid). */
function bindRouteNav(root, route, onNav) {
  if (typeof window === 'undefined' || !root || typeof root.addEventListener !== 'function') return;
  root.addEventListener('click', (ev) => {
    const a = ev.target && ev.target.closest && ev.target.closest('a[href^="?"]');
    if (!a) return;
    ev.preventDefault();
    const here = (typeof location !== 'undefined' && location.href) || 'http://localhost/';
    const link = new URL(a.getAttribute('href'), here);
    const next = new URLSearchParams((typeof location !== 'undefined' && location.search) || '');
    const pg = link.searchParams.get('page');
    if (pg != null) next.set('page', pg);                       // website: overlay the target page
    const ch = link.searchParams.get('chapter');
    if (ch) next.set('chapter', ch); else next.delete('chapter'); // a link without chapter → the cover
    if (typeof history !== 'undefined' && typeof history.pushState === 'function') {
      history.pushState(null, '', `?${next}${link.hash}`);
    }
    if (typeof onNav === 'function') onNav();
    route();
  });
}

/**
 * Mount a multi-file BOOK master as a LIVE, hash-routed reading app (live track, L2 —
 * #208). The live counterpart of `enscribe build`'s separate-pages output (P1, #205):
 * where P1 pre-bakes one standalone `.html` per chapter, this fetches the master + its
 * chapter `.emd` children, runs the cheap GLOBAL pass ONCE (numbering + cross-reference
 * resolution — L1, #204; no DOM), then renders + mounts the current VIEW via the SAME
 * renderChapter projection P1 publishes, wrapped in C's reading chrome (#202). The URL
 * hash routes between the cover and the chapters; each view is rendered LAZILY on first
 * view and cached.
 *
 * The chapter render IS renderChapter — so its content matches what P1 publishes for the
 * same chapter (the parity gate). Routing (#209): an empty/root hash lands on the COVER
 * (book-title hero + lede, the live counterpart of P1's `index.html`); a `#stem` hash is a
 * chapter route; a `#anchor` hash routes to the chapter that owns the anchor and scrolls to
 * it. A cross-chapter `<xref>` carries its owning chapter's address. Every view carries a
 * return-to-cover masthead (the book title) → the cover route, so a chapter round-trips to
 * the cover exactly as a P1 chapter page round-trips to `index.html`.
 *
 * EDITING (#203): pass an `editorFactory` (or an `editor`) and a chapter has the one control (#718). Editing a
 * chapter's source re-parses ONLY that chapter, re-runs the cheap global pass (so cross-chapter cross-references stay
 * consistent), and renders ONLY the chapter shown — never the whole book (liveBook). Edits live in memory and
 * are lost on reload (no save). Without one, the view is
 * read-only and byte-identical to #209. Served over HTTP (the shell fetches; `file://` won't):
 * children resolve against `document.baseURI`, like `<library src>`.
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} source - the BOOK master's enscribe source (a `<meta type=book>` with
 *   `<chapter src>` / `<preface src>` / `<appendix src>` children).
 * @param {object} [options] - pipeline options (see render()), plus the live-book options:
 * @param {() => (object|Promise<object>)} [options.editorFactory] - builds the editor ADAPTER, on demand:
 *   `editor.mount(paneEl, { value, onChange }) → { destroy?() }`. The engine owns the loop
 *   (source map, debounce, rebuild, preview re-render, the control); the adapter only creates the
 *   editing surface (e.g. a CodeMirror 6 instance) and calls `onChange(newSource)` on edits.
 * @param {boolean} [options.edit] - open the page editing.
 * @param {object} [options.editor] - an adapter already built: the same as a factory for it, with `edit`.
 * @param {number} [options.editDebounceMs=250] - debounce (ms) before a rebuild on edit.
 * @returns {Promise<Element>} the mounted element (after the initial view renders).
 */
export async function mountLiveBook(target, source, options = {}) {
  const { editor, editorFactory, edit, editDebounceMs, masterName = '', loadSource, files = null, site = null, ...pipelineOptions } = options;
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) {
    throw new Error(`mountLiveBook: target not found: ${String(target)}`);
  }
  const proc = getPipeline(pipelineOptions);
  const masterTree = proc.parse(source);   // #426: parse once — the gate, and the first pass's master
  if (!hasMasterSrcEntries(masterTree)) {
    throw new Error('mountLiveBook: source is not a multi-file master (no `<… src>` chapter children)');
  }
  // #633: the editor's chapter files are the files the master names itself, as assembly read them.
  const { numbered, file: loadedFile, load } = await loadAndAssembleMaster(proc, source, loadSource, masterName, masterTree);
  const links = linksOfCopy(site);
  Object.assign(loadedFile.data, links.data);
  // (loadAndAssembleMaster ran the global pass once, over the whole book, reading every file it names before any
  // chapter compiles: it numbers every target and resolves every cross-reference without rendering.)
  const book = liveBook({
    region: root, proc, source, masterName, numbered, file: loadedFile,
    loaded: loadedFile.data[ENSCRIBE_LOADED_SOURCES] || {}, load,
    control: standaloneControl({ editor, editorFactory, edit }),
    debounceMs: editDebounceMs, assets: { files, site }, fileData: () => links.data, finish: links.finish,
  });
  // #221: inject the active book-nav CSS once (no-op at defaults — a default book adds none).
  injectBookNavStyles(book.bookNav);
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', book.route);   // back/forward over the ?chapter= route (pushState is silent)
    window.addEventListener('hashchange', book.route); // a #section anchor change → scroll within the chapter
    bindRouteNav(root, book.route);                    // ?chapter= links are query nav → intercept (no reload)
  }
  await book.route();                                  // initial render from the current ?chapter= + #section
  return root;
}

/** A trailing-edge debounce: coalesce a burst of calls (keystrokes) into one, `ms` after
 *  the last. `.cancel()` drops a pending call (used when navigating away mid-edit). */
function debounce(fn, ms) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer != null) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; fn(...args); }, ms);
  };
  wrapped.cancel = () => { if (timer != null) { clearTimeout(timer); timer = null; } };
  return wrapped;
}

/** The text of each file in `loaded`, as it was read; null for one that could not be. */
const textsIn = (loaded) => (file) => { try { return readPreloadedChild(loaded, file); } catch { return null; } };

/**
 * The reader's changes of one page (#469): the text of each file they have changed, an article's one or the files of a
 * book's chapters. The editor writes them here, whatever draws the page reads them here, and the status says where they
 * are. They outlast the editor: a live website has one of these for each page, as long as it is loaded, and a built
 * page, loaded anew each time, has the tab `keep` its change.
 *
 * @param {(file: string) => string|null} published - the text a file was read with
 * @param {object} [o]
 * @param {object|null} [o.tab] - where a built page's change is kept (readersChange)
 * @param {boolean} [o.gone] - the page was published anew, and the change the tab had kept is gone
 */
function pageChanges(published, { tab = null, gone = false } = {}) {
  const texts = new Map();
  let atRest = gone ? SAVE_STATUS.gone : SAVE_STATUS.nothing;
  let where = SAVE_STATUS.here;
  const any = () => [...texts].some(([file, text]) => text !== published(file));
  return {
    texts, any,
    textOf: (file) => texts.get(file) ?? published(file),
    set(file, text) {
      texts.set(file, text);
      atRest = SAVE_STATUS.nothing;
      if (!tab) return;
      if (!any()) tab.drop();
      else where = tab.keep(text) ? SAVE_STATUS.here : SAVE_STATUS.untilYouLeave;
    },
    /**
     * The page shows `file` as it is now, drawn as `html`. The tab keeps that as the browser reads it, every tag closed:
     * what a half-written drawing leaves open would take in the rest of the page it is put back into.
     */
    drawn(file, html) {
      if (!tab || !any()) return;
      const read = document.createElement('template');
      read.innerHTML = html;
      tab.keep(texts.get(file), read.innerHTML);
    },
    words: () => (any() ? where : atRest),
  };
}

/**
 * Save, and the status of a page that has it (#351, #708, #718): a one-file page. `pristineHtml` is its file as it was
 * before anything was drawn into it. On click: serialize the pristine vessel with the CURRENT edited source (reusing the
 * exact structure — asset-delivery mode preserved) and write it out via the File System Access API (in place,
 * overwriting a persisted handle after the first save) or a download fallback.
 *
 * The status compares the editor's text with the text last written, after each edit (the function returned, called from
 * the editor's onChange) and each save: they differ, `unsaved`; else where that text is (SAVE_STATUS). So a cancelled
 * save picker stays unsaved, and so does an edit made while the file was being written.
 *
 * While it says `unsaved`, the page asks before it is left — the browser's own question, so a reload, closing
 * the tab and a link are one rule, held here and not at any of them. Only a page with Save asks: where nothing
 * can be saved there is no better answer than leaving.
 *
 * @param {Element} corner - the chrome corner (holds `[data-edit-save]` / `[data-edit-status]`)
 * @param {{getSource:() => string, pristineHtml:string}} ctx - the current text, and the vessel snapshot
 * @returns {() => void} says where the text stands now
 */
function wireSave(corner, { getSource, pristineHtml }) {
  const btn = corner.querySelector('[data-edit-save]');
  // `returnValue` is the form Chrome and Edge before 119 need; the rest read `preventDefault`.
  const askBeforeLeaving = (e) => { e.preventDefault(); e.returnValue = true; };
  const ownText = getSource();           // what this page's own file holds, unless a save replaced it
  let written = ownText;                 // the text last written: at first, the page's own
  let whereWritten = SAVE_STATUS.unchanged;
  const setStatus = () => {
    const differs = getSource() !== written;
    sayStatus(corner, differs ? SAVE_STATUS.unsaved : whereWritten);
    if (differs) window.addEventListener('beforeunload', askBeforeLeaving);
    else window.removeEventListener('beforeunload', askBeforeLeaving);
  };
  setStatus();

  btn.hidden = false;
  let fileHandle = null;   // persisted after the first File System Access save → in-place overwrite next time
  const docTitle = (typeof document !== 'undefined' && document.title) || '';
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const source = getSource();
      const html = serializeSavedFile(pristineHtml, source);
      const res = await writeSavedFile(html, { fileHandle, suggestedName: suggestedFileName(docTitle, typeof location !== 'undefined' ? location.href : '') });
      if (res.method === 'fsa' && res.handle) fileHandle = res.handle;
      written = source;
      if (res.method !== 'download') whereWritten = SAVE_STATUS.chosen(res.handle?.name);
      else whereWritten = source === ownText ? SAVE_STATUS.unchanged : SAVE_STATUS.downloaded;
      setStatus();
    } catch (err) {
      // The user dismissing the save picker (AbortError) is not a failure — stay unsaved, silently.
      if (!(err && err.name === 'AbortError')) {
        // eslint-disable-next-line no-console
        console.error('enscribe: save failed:', err);
      }
    } finally {
      btn.disabled = false;
    }
  });
  return setStatus;
}

const paneOf = (region, name) => region.querySelector(`[data-edit-pane="${name}"]`);
const editError = (err) => `<p class="enscribe-edit-error">live edit error: ${String((err && err.message) || err).replace(/</g, '&lt;')}</p>`;
/** always-renders: what a changed source is drawn as, or the error that keeps it from being drawn; the next edit draws again. */
const htmlOf = (render, source) => { try { return render(source); } catch (err) { return editError(err); } };

/**
 * Put the editor beside the page that `region` holds (#718): an article, or a chapter's text. The page's own nodes
 * move into the editor's frame as they stand, so nothing is drawn again; then the editor is mounted beside them.
 * Each edit is `drawn` again, after a pause in typing, while the page is in sight; else when it comes into sight
 * (`settle`, which the control calls).
 *
 * @param {object} o
 * @param {Element} o.region - the element whose content is the page
 * @param {string} o.source - the page's source
 * @param {boolean} [o.undrawn] - the page that stands is not drawn from that source
 * @param {object} o.editor - the editor adapter
 * @param {(source: string) => void} o.onChange - keeps the edited source
 * @param {(pane: Element, current: () => boolean) => (void|Promise<void>)} o.draw - draws the page into its pane, from
 *   the source kept. A draw may wait for a file the source names (readFetching, #629): `current()` says whether it is
 *   still the latest draw of an editor still open, and only then may it show what it drew
 * @param {number} o.debounceMs
 * @param {string} [o.strictMode] - the strict mode the page reads this file in, where the page decides it (its
 *   `strictMode` option, or a book's main file); otherwise the file's own
 * @param {string} [o.documentType] - the kind of document the page reads this file in, where it is not the file's own:
 *   `book` for a book's chapter (#875)
 * @returns {{ frame: Element, handle: object|undefined, settle: () => void, teardown: () => void }}
 */
function editInPlace({ region, source, undrawn = false, editor, onChange, draw, debounceMs, strictMode, documentType }) {
  const page = [...region.childNodes];
  region.insertAdjacentHTML('beforeend', buildEditFrame());
  const frame = region.lastElementChild;
  const pane = paneOf(frame, 'preview');
  pane.append(...page);
  let drawn = !undrawn;
  let latest = 0;                 // the latest draw; a draw that waited is shown only if it is still the latest
  let open = true;
  const drawNow = (show = true) => {
    const mine = ++latest;
    Promise.resolve(draw(pane, () => show && open && mine === latest))
      // eslint-disable-next-line no-console
      .catch((err) => console.error('enscribe: the page could not be drawn again:', err));
  };
  const settle = () => {
    if (drawn) return;
    drawn = true;
    later.cancel();
    drawNow();
  };
  // The colours of the source (#815; delivery-modes.md, "One control"): the parts the reading stage finds in the text of
  // the file being edited, alone, in the strict mode the page reads it in, when the editor opens and after each pause,
  // in every state. They have their pause of their own, which a draw does not cancel (settle cancels the draw's). The
  // parts are places in the text the editor holds, so the editor gives that text (its line endings are its own). An
  // editor that cannot show them (no setPlaces, no text) is given none.
  const reading = buildReadingPipeline({ strictMode });
  const colour = () => {
    if (typeof handle?.setPlaces === 'function' && typeof handle.text === 'function') handle.setPlaces(readSourceConstructs(handle.text(), { documentType }, reading));
  };
  const colourLater = debounce(colour, debounceMs);
  const later = debounce(() => { if (frame.getAttribute('data-enscribe-mode') !== 'edit') settle(); }, debounceMs);
  const handle = editor.mount(paneOf(frame, 'source'), {
    value: source,
    onChange: (next) => { onChange(next); drawn = false; later(); colourLater(); },
  });
  colour();
  return {
    frame, handle, settle,
    teardown() {
      later.cancel();
      colourLater.cancel();
      // A change not drawn yet is read as the editor closes, so that the files it names are fetched (#629): the page
      // shows them when it is next drawn. Nothing is drawn now; nor is any draw still waiting.
      open = false;
      if (!drawn) drawNow(false);
      if (handle && typeof handle.destroy === 'function') { try { handle.destroy(); } catch { /* adapter destroy is best-effort */ } }
    },
  };
}

/**
 * Edit an ARTICLE that stands in `region` (#216, #718) — a standalone article, or a page of a live website: one
 * editable source, one rendered unit. Each edit renders the whole article again by `render`, the render reading uses.
 *
 * @param {object} o
 * @param {Element} o.region - the element whose content is the page
 * @param {string} o.file - the article's main file, and
 * @param {object} o.changes - the reader's of it (pageChanges)
 * @param {boolean} [o.undrawn] - they have one that the page does not show yet
 * @param {(source: string, reader?: object) => string} o.render - the reading render of a source; with readFetching's
 *   reader where the page can fetch a file named while typing
 * @param {{ loaded: object, load: Function }|null} [o.reading] - the files the page read and its reader (#629), so
 *   that a file named since the last pause is fetched before the page is drawn; none on a built page
 * @param {object} o.assets - how the page's files are shown (swapLiveContent)
 * @param {object} o.editor - the editor adapter
 * @param {number} o.debounceMs
 * @param {object} o.control - the one control
 * @param {string|null} [o.pristineHtml] - a one-file page's own file, which gives it Save
 * @param {object} o.documentTier - what wireDocumentTier needs besides the source
 * @returns {object} editInPlace's
 */
function editArticle({ region, file, changes, undrawn, render, reading = null, assets, editor, debounceMs, control, pristineHtml = null, documentTier, strictMode }) {
  const getSource = () => changes.textOf(file);
  const say = pristineHtml == null ? control.say : wireSave(control.corner, { getSource, pristineHtml });
  say();
  const open = editInPlace({
    region, source: getSource(), undrawn, editor, debounceMs, strictMode,
    onChange: (next) => { changes.set(file, next); say(); },
    draw: (pane, current) => {
      const show = (html) => { swapLiveContent(pane, html, assets); changes.drawn(file, html); };
      if (!reading) return current() ? show(htmlOf(render, getSource())) : undefined;
      return readFetching({ ...reading, current, read: (reader) => htmlOf((source) => render(source, reader), getSource()), done: show });
    },
  });
  // #430: the document tier (theme picker + variant) rewrites the <config> and pushes it into the source pane
  // via setValue — which fires the same onChange above, so there is one source of truth. Guarded: setValue is
  // an optional adapter capability, so a host-supplied editor without it has the reader tier only.
  if (!open.handle || typeof open.handle.setValue !== 'function') return open;
  const unwire = wireDocumentTier({ ...documentTier, getSource, setSource: (next) => open.handle.setValue(next) });
  return { ...open, teardown() { open.teardown(); unwire(); } };
}

/**
 * A live BOOK in `region` (#208, #203, #718): one router and one model, for reading and for editing, alone or as a
 * page of a website. `?chapter=` and the `#section` in the address say what is shown; each view is rendered when
 * it is first asked for, and kept.
 *
 * The model is a function of the book's sources. An edit changes one of them, and the next view drawn is drawn from
 * a model built again: only the edited chapter is parsed, the global pass numbers the whole book, and only the view
 * shown is rendered (createIncrementalRebuilder). So what View shows is the reading render, in every chapter. The
 * sources live in memory; nothing is written back.
 *
 * The engine owns everything except the editing surface itself: the `editor` adapter only turns an element into an
 * editor (`mount(el, {value, onChange}) → {destroy?()}`), which keeps CodeMirror, a browser-only dependency, out of
 * the engine and out of jsdom.
 *
 * @param {object} o
 * @param {Element} o.region - the element that holds the book
 * @param {object} o.proc - the pipeline
 * @param {string} o.source - the book's main file
 * @param {string} o.masterName - its own name, which heads the include chain (#630)
 * @param {object} [o.numbered] - the numbered tree, and
 * @param {object} [o.file] - the run file it was numbered with. Without them the book is put together when it is
 *   first needed: after a change of the page that stands (`standing`)
 * @param {object} o.loaded - every file the book reads, as fetched
 * @param {(src: string) => Promise<string>} [o.load] - the page's reader, which fetches a file named while typing
 *   (#629); none on a built page
 * @param {object} [o.changes] - the reader's of those files (pageChanges), where they outlast this book
 * @param {object|null} o.control - the one control, where the book can be edited
 * @param {number} [o.debounceMs]
 * @param {object} o.assets - how a view's files are shown (swapLiveContent)
 * @param {string|null} [o.pageSlug] - the book's page, in a website; so are the next three
 * @param {() => object} [o.fileData] - what each run file carries besides (the site's numbers and links)
 * @param {object[]} [o.trailing] - content the site's main file adds to the last chapter (#433)
 * @param {(html: string) => string} [o.finish] - resolves references to other pages
 * @param {Map<string, string>} [o.addresses] - the chapters' addresses, where they are given already (assignSlugStems)
 * @param {string|null} [o.standing] - the chapter `region` shows already, on a built page
 * @param {boolean} [o.undrawn] - it has a change that `region` does not show yet
 * @returns {{ route: () => (Promise<void>|undefined), edit: () => Promise<void>, bookNav: object|undefined }} `route`:
 *   show what the address says; `edit`: show the standing chapter to the control
 */
function liveBook({
  region, proc, source, masterName, numbered = null, file = null, loaded, load = null, changes = pageChanges(textsIn(loaded)), control, debounceMs = 250,
  assets, pageSlug = null, fileData = () => ({}), trailing, finish = (html) => html, addresses = new Map(), standing = null, undrawn = false,
}) {
  // `addresses`, the chapters' addresses, stay while the book is edited.
  let model = numbered ? buildLiveBook({ numbered, file, pageSlug, addresses }) : null;
  let ctx = { proc, file };
  const views = new Map();        // COVER_STEM | a chapter's stem → its reading view, until a source changes
  const viewOf = (stem) => {
    if (!views.has(stem)) views.set(stem, finish(stem === COVER_STEM ? renderLiveCoverView(model, ctx) : renderLiveChapterView(model, model.stemToIndex.get(stem), ctx)));
    return views.get(stem);
  };

  // ── The sources. A chapter knows the file it is written in. One written in the main file has no source to show,
  //    and neither has one whose file could not be read.
  const textIn = (src) => (src == null ? null : changes.textOf(src));
  let rebuilder = null;
  let stale = !model || changes.any();   // a source changed since the model was built
  let failed = null;              // why the last build failed; the model before it stays
  // The files the book is put together from, as reading reads them (#620): through the reader of the read that builds
  // it, which records a file named since the last pause and not fetched yet (readFetching, #629).
  const inHand = { readFile: (src) => readPreloadedChild(loaded, src), ran: () => {} };
  let reader = inHand;
  /** The book built again from its sources, by this reader; kept only by `keep`. */
  const build = (by) => {
    rebuilder ??= createIncrementalRebuilder({
      masterSource: source, sources: changes.texts, proc, loadedSources: loaded, pageSlug, masterName, fileData, trailing, addresses,
      readFallback: (src) => reader.readFile(src),
    });
    reader = by;
    try {
      const next = rebuilder.rebuild();
      by.ran(next.file);
      return { next };
    } catch (err) { return { err }; } finally { reader = inHand; }
  };
  const keep = ({ next, err }) => {
    stale = false;
    failed = err ?? null;
    if (err) return;
    model = next.model;
    ctx = { proc, file: next.file };
    views.clear();
  };
  const refresh = () => { if (stale) keep(build(inHand)); };

  let current = standing;         // COVER_STEM | a chapter's stem | 'not found'
  const parsed = (html) => { const t = document.createElement('template'); t.innerHTML = html; return t.content; };
  const textOf = (root) => root.querySelector('main.enscribe-body');
  // What stands beside a chapter's text: the list of chapters, the list of its sections.
  const besideOf = (text) => [...text.parentNode.children].filter((el) => el !== text && el.tagName !== 'SCRIPT');
  const asHtml = (els) => els.map((el) => el.outerHTML).join('');

  const begin = (editor) => {
    const src = fileOfChapter(addresses, current);
    control.say();
    let beside = model && asHtml(besideOf(textOf(parsed(viewOf(current)))));
    const text = textOf(region);   // in the book's layout, whatever lists it shows (#952)
    // In the frame the chapter stands in a layout of its own, as an article does. Side by side it is laid out by it,
    // and the book's own layout, around the frame, steps aside (enscribe-shell.css). Otherwise it changes nothing.
    const own = document.createElement('div');
    own.className = 'enscribe-layout';
    own.append(...text.childNodes);
    text.append(own);
    return editInPlace({
      region: text, source: textIn(src), undrawn, editor, debounceMs,
      // A chapter is read in the strict mode of the book's main file, as assembly reads it (resolveAssemblyStrict), and
      // as part of a book (#875).
      strictMode: detectStrictMode(proc.parse(source)),
      documentType: 'book',
      onChange: (next) => { changes.set(src, next); stale = true; control.say(); },
      // The chapter's reading view again, around the editor: its text into the page's pane, and the lists beside
      // it in their places when they changed (a list keeps its place and what the reader opened in it). A file the
      // change names that the page has not fetched yet is fetched first, where the page has a reader (#629): the book
      // is built again after it, and kept when it is shown. Files that arrive make the book stale, shown or not, so
      // that the next view drawn reads them.
      draw: (pane, current) => readFetching({
        loaded, load, current, arrived: () => { stale = true; }, read: build, done: (built) => { keep(built); show(); },
      }),
    });
    // What the draw shows, from the book as it was last built.
    function show() {
      if (!failed && !model.stemToIndex.has(current)) failed = new Error('the book has no such chapter any more');
      if (failed) { own.innerHTML = editError(failed); return; }
      const view = parsed(viewOf(current));
      const fresh = textOf(view);
      const lists = besideOf(fresh);
      if (asHtml(lists) !== beside) {
        beside = asHtml(lists);
        for (const el of besideOf(text)) el.remove();
        const after = lists.filter((el) => fresh.compareDocumentPosition(el) & 4 /* Node.DOCUMENT_POSITION_FOLLOWING */);
        text.parentNode.className = fresh.parentNode.className;   // the book's layout, as the view writes it
        text.before(...lists.filter((el) => !after.includes(el)));
        text.after(...after);
      }
      own.replaceChildren(...fresh.childNodes);
      showFiles(own, assets);
      // The lists' scripts are the view's own: they come with it, and run for all of it.
      const scripts = (el) => [...el.children].filter((child) => child.tagName === 'SCRIPT');
      for (const script of scripts(region)) script.remove();
      region.append(...scripts(view));
      executeAssets(region).catch(() => {});
      if (model.bookNav.backToTop) bindBackToTop();
      changes.drawn(src, viewOf(current));
    }
  };

  const route = () => {
    const { chapter, hash } = currentRoute();
    refresh();
    const dest = resolveRoute(chapter, hash, model);
    let shown;
    if (dest == null) {
      // #404 routing invariant point 3: an unknown ?chapter= stem shows the graceful not-found view (the shared
      // body the website router uses) — never a silent stale view, never the cover. Home = the no-chapter route.
      region.innerHTML = notFoundViewHtml(`chapter "${String(chapter)}"`, coverHref(pageSlug));
      current = 'not found';
      shown = control?.show({});
      goToAddress(control);   // another view: it starts at its top (website.md, "The routing invariant", 4)
      return shown;
    }
    const stem = dest.cover ? COVER_STEM : model.parts[dest.index].stem;
    const another = stem !== current;
    if (another) {
      current = stem;
      swapLiveContent(region, viewOf(stem), assets);   // #462: swap AND run the view's scripts
      if (model.bookNav.backToTop) bindBackToTop();
      const can = textIn(fileOfChapter(addresses, stem)) != null;
      shown = control?.show({ changes, ...(can && { region, begin }) });   // the book is changed when any of its files is
    }
    // A section anchor: scroll to it once its owning page — a chapter OR the cover (#404: front-region anchors
    // live there) — is mounted. Another chapter with none, or with an anchor it does not hold, starts at its top, as
    // its own page does (website.md, "The routing invariant", point 4; #774). Back and Forward then put the reader
    // back: the browser restores the place after this handler, so everything up to here must stay synchronous (an
    // await before the swap would let the browser restore first, and Back would land at the top).
    const there = dest.anchor && typeof document !== 'undefined' && document.getElementById(dest.anchor);
    if (there || another) goToAddress(control);
    return shown;
  };
  return { route, edit: () => control.show({ changes, undrawn, region, begin }), bookNav: model?.bookNav };
}

/**
 * Mount a single-document (ARTICLE) master as a LIVE view (#216) — the simple case the book live
 * mount (mountLiveBook) is the complex counterpart of. An article is ONE unit: there is no cover,
 * no chapter rail, no hash routing, no per-chapter lazy cache — a single render resolves every
 * cross-reference (the standard pipeline's global pass), so the document just renders into the mount.
 *
 * The article is assembled and mounted as renderMasterIntoAsync does (fetch every file its assembly reads,
 * assemble, render). With an `editorFactory` (or an `editor`) the page has the one control (#718), and the first
 * press of Edit or Side by side opens the editor on it: one editable unit, the master source. Editing it
 * (debounced) re-assembles + re-renders the WHOLE article; references within it stay correct because the single
 * global pass renumbers + re-resolves on every edit.
 *
 * Served over HTTP (the shell fetches; `file://` won't): any `<section src>` children resolve
 * against `document.baseURI`, like `<library src>`. A single-file article (no `src` children) needs
 * no fetch beyond the master itself.
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} source - the ARTICLE master's enscribe source (a `<meta type=article>` — or an
 *   absent/other type, which the pipeline structures as an article — optionally with `<section src>`).
 * @param {object} [options] - pipeline options (see render()), plus the live edit options:
 * @param {() => (object|Promise<object>)} [options.editorFactory] - builds the editor adapter (see mountLiveBook).
 * @param {boolean} [options.edit] - open the page editing.
 * @param {object} [options.editor] - an adapter already built: the same as a factory for it, with `edit`.
 * @param {string|null} [options.pristineHtml] - a one-file page's own file, as it was before anything was drawn
 *   into it: what Save writes the edited source into (#351).
 * @param {number} [options.editDebounceMs=250] - debounce (ms) before a re-render on edit.
 * @returns {Promise<Element>} the mounted element (after the article renders).
 */
export async function mountLiveArticle(target, source, options = {}) {
  const { editor, editorFactory, edit, editDebounceMs, pristineHtml = null, masterName = '', loadSource, files = null, site = null, ...pipelineOptions } = options;
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) {
    throw new Error(`mountLiveArticle: target not found: ${String(target)}`);
  }
  const links = linksOfCopy(site);
  const { html, loaded, load } = await readMaster(source, { ...pipelineOptions, masterName, loadSource, data: links.data });
  // #462: swap AND activate — read mode formerly assigned innerHTML and returned, leaving
  // every injected script (hover previews, mermaid) dead.
  swapLiveContent(root, links.finish(html), { files, site });

  const control = standaloneControl({ editor, editorFactory, edit });
  // The article stands: the place its address names is there now (#734).
  if (!control) { goToAddress(); return root; }
  const proc = getPipeline(pipelineOptions);
  const render = (edited, reader) => links.finish(renderLoaded({ proc, source: edited, masterName, loaded, data: links.data, reader }));
  const changes = pageChanges(() => source);
  const shown = control.show({
    region: root, changes,
    begin: (adapter) => editArticle({
      region: root, file: masterName, changes, render, reading: { loaded, load }, editor: adapter, debounceMs: editDebounceMs ?? 250, assets: { files, site },
      control, pristineHtml, documentTier: { proc }, strictMode: pipelineOptions.strictMode,
    }),
  });
  // At once, as the routers do, not when the editor has come: the reader may be reading by then.
  goToAddress(control);
  await shown;
  return root;
}

/**
 * mountLiveBook starting from a master URL: fetch the master source, then mount. The
 * one-call bootstrap an app-shell `index.html` uses
 * (`enscribe.mountLiveBookFromUrl('#root', 'master-book.emd')`). The master URL resolves
 * against the page; its children resolve against `document.baseURI` inside mountLiveBook.
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} url - the master document's URL (relative to the page).
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Promise<Element>} the mounted element.
 */
export async function mountLiveBookFromUrl(target, url, options = {}) {
  const source = await fetchMasterSource(url, 'mountLiveBookFromUrl');
  return mountLiveBook(target, source, options);
}

/**
 * Fetch a master document's source text by URL (page-relative, like an `index.html` bootstrap uses).
 * Throws a `who`-labeled error on a non-OK response. Shared by mountLiveBookFromUrl and the unified
 * mountLiveShell so the one-call bootstraps fetch the master the same way.
 */
async function fetchMasterSource(url, who) {
  const res = await fetch(url, { cache: 'no-cache' });   // every read asks the server (fetchSourceText)
  if (!res.ok) {
    // The reason in plain words: a main file the server answers "not found" is `file not found` (#919).
    const answer = Object.assign(new Error(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`), { status: res.status });
    throw new Error(`${who}: could not fetch master "${url}": ${readFailureReason(answer)}`);
  }
  return res.text();
}

/** Read the `data-enscribe-edit` host switch off a mount element: present = on, UNLESS the
 *  value is an explicit off (`false` / `off` / `0`). Absent (or no element) = off. */
function editAttrOn(el) {
  const v = el && el.dataset ? el.dataset.enscribeEdit : undefined;
  if (v == null) return false;
  const s = String(v).toLowerCase();
  return s !== 'false' && s !== 'off' && s !== '0';
}

/**
 * Read a master's document class from its `<meta type>` — the cheap pre-structuring read the shell
 * dispatch needs. Delegates the rule to the shared classifier (1-C from #316); the book/website/
 * article DISPATCH (mountLiveShell, below) stays local — that is a routing concern, not classification.
 * Absent/unknown falls to `article` (the classifier's validated fallback) and a `book-part` master
 * routes via the dispatch's `else` (the article path), both as before — only an explicit `type=book`
 * / `type=website` routes to the book / website mount. Parses the source only (no pipeline run).
 *
 * @param {import('unified').Processor} proc - a configured pipeline (its `.parse`)
 * @param {string} source - the master document's enscribe source
 * @returns {string} the document class: 'article' | 'book' | 'book-part' | 'website'
 */
function masterType(proc, source) {
  return classifyDocType(proc.parse(source)).type;
}

// ── A page of a website: one set of rules for a live site and for an editor on a built page (#719) ──────────────
// What differs between the two is where the facts come from (fetched and numbered here; or written out by the build)
// and how an address looks (`?page=…`; or the built site's, routesToAddresses).

/**
 * What a page takes from the rest of its site: the numbers and titles of other pages' targets, the links to other
 * pages, and where both lead, as `?page=` routes.
 *
 * @param {object} o
 * @param {() => object} o.seedRegistry - compose-site.js `seedOf`
 * @param {Map<string, string>} o.idToOwner - a target → the page that owns it: `slug`, or in a book `slug::<stem>.html`
 *   (its cover `slug::index.html`)
 * @param {Map<string, Map<string, {owner: string, kind: string}>>} o.places - every page's places, as Phase 1 learned
 *   them (spec-internal-links.md, "A link to a place"; cross-page-links.js sitePlacesOf)
 * @param {Map<string, Set<string>>} [o.linkedPlaces] - the places the site's links name on each page (compose-site.js
 *   linkedOn; #915), which a page with its heading signs off keeps
 * @param {(slug: string) => ({title: string, isDerived: boolean}|undefined)} o.pageOf
 * @returns {{ data: (slug: string) => object, finish: (html: string, slug: string) => string }} `data`: what a run file
 *   of the page `slug` starts with; `finish`: its rendered HTML with the references to other pages resolved
 */
function siteLinks({ seedRegistry, idToOwner, places, linkedPlaces, pageOf }) {
  // A `<xref>` (or an `<a href=#place>`) whose owner is ANOTHER page becomes `?page=slug[&chapter=stem]#anchor`; an
  // intra-page or same-book-chapter one stays a bare `#anchor` (live-book's own cross-chapter rewrite handles same-book
  // chapter switches). Reuses rewriteCrossPageHrefs, the browser-safe string rewriter the static build uses, and
  // siteOwnerOf, its one answer to where a link lands.
  const chapterQueryOfOwner = (owner) => {
    const fname = String(owner).split('::')[1];
    return !fname || fname === 'index.html' ? '' : `&chapter=${fname.replace(/\.html$/, '')}`;
  };
  // The authored `<a {slug}>` LINK (#318): the engine resolves the `<a data-page-slug>` markers IN-TREE at render time
  // (resolvePageSlugLinksInTree), the SAME mechanism the static build uses. A missing slug DEGRADES (the engine
  // drops the href + flags `xref-error`, the label stays) with a console warning; a derived (un-pinned) slug warns.
  const warn = (m) => { if (typeof console !== 'undefined' && console.warn) console.warn(`enscribe website: ${m}`); };
  const linkFrom = (currentSlug) => (slug, { empty, place = null }) => {
    const page = pageOf(slug);
    if (!page) {
      warn(`"${currentSlug}": <a ${slug}> → no page has slug "${slug}" — link rendered inert (always-renders)`);
      return { broken: true, label: empty ? slug : undefined };
    }
    if (page.isDerived) warn(`"${currentSlug}": <a ${slug}> resolves to a DERIVED slug — pin <meta slug="${slug}"> so a title rename does not silently break the link`);
    // `<a page#place>`: the page's route, a book's chapter that holds the place, and the place (the engine says one the
    // page does not hold).
    const owner = place != null ? ownerOfPlace(sitePlacesOf(places), place, slug) : undefined;
    return { href: `?page=${slug}${owner != null ? chapterQueryOfOwner(owner) : ''}${place != null ? `#${place}` : ''}`, label: empty ? page.title : undefined };
  };
  return {
    // The places the site's links name on the page (compose-site.js; #915): kept there with the heading signs off.
    data: (slug) => ({ ...seedRegistry(), [ENSCRIBE_PAGE_LINK_RESOLVER]: linkFrom(slug), [ENSCRIBE_SITE_PLACES]: sitePlacesOf(places, slug),
      [ENSCRIBE_LISTED_ADDRESSES]: new Set(linkedPlaces?.get(slug)) }),
    // The rendered page's own places are what Phase 1 learned of it here: these paths keep only its HTML (#920).
    finish: (html, slug) => rewriteCrossPageHrefs(html, null, {
      ownerOf: siteOwnerOf({ idToOwner, site: sitePlacesOf(places, slug) }),
      hrefFor: (owner, anchor) => `?page=${pageOfOwner(owner)}${chapterQueryOfOwner(owner)}#${anchor}`,
    }),
  };
}

/**
 * A document in several files, put together from files in hand. A file that could not be had was said when it was
 * fetched.
 * @returns {{ tree: object, data: object }} the tree, and what its run file must hold: the strict mode it was read in
 */
function assembleLoaded(proc, source, loaded, masterName, masterTree = proc.parse(source), reader = null) {
  const data = {};
  const { mode, parse } = resolveAssemblyStrict(proc, masterTree, undefined, data);
  let own = mode === 'off' ? masterTree : null;   // the parse in hand serves as the master's, once
  const tree = assembleMasterDocument({
    source,
    parse: (text) => { if (own && text === source) { const given = own; own = null; return given; } return parse(text); },
    resolve: (rel) => rel,
    readFile: reader ? reader.readFile : (src) => readPreloadedChild(loaded, src),   // #629: an editor's draw records what it lacks
    warn: () => {},
    selfSrc: masterName,   // #630
  });
  return { tree, data };
}

/**
 * The reading render of an article, from its source and the files in hand: a standalone one, or a page of a website.
 * One that names files of its own (a `<section src>`, an `<include>`) is put together first; a single file is rendered
 * as it is, NOT through the assembler, so deferred placement markers (`<toc>` / `<endnotes>` / `<bibliography>`)
 * survive. #426: an example of such a name in a code listing is literal text, and makes no document multi-file.
 *
 * @param {object} o
 * @param {object[]} [o.trailing] - content a website's main file ends the page with
 * @param {object} [o.data] - what the run file starts with: on a website, the site's numbers and links
 */
function renderLoaded({ proc, source, masterName, loaded, trailing, data = {}, reader = null, reportMessages = false }) {
  const parsed = proc.parse(source);
  const several = hasMasterSrcEntries(parsed);
  const { tree, data: strict } = several ? assembleLoaded(proc, source, loaded, masterName, parsed, reader) : { tree: parsed, data: {} };
  if (trailing) tree.children.push(...structuredClone(trailing));
  // A single file's strict mode reads it again, from the run file's own text (#36): only where that is all of the page.
  // A fresh run file each render: the numbering registry must not carry over.
  const value = several || trailing ? '' : source;
  return renderTree(proc, tree, { ...data, ...strict, [ENSCRIBE_LOADED_SOURCES]: loaded }, value, reader, reportMessages);
}

/** A tree's render, in a fresh run file; `reader` (readFetching's) is told what the run asked for and did not have. */
function renderTree(proc, tree, data, value = '', reader = null, reportMessages = false) {
  const file = new VFile({ value, data });
  const numbered = proc.runSync(tree, file);
  reader?.ran(file);
  const html = String(proc.stringify(numbered, file));
  if (reportMessages) routeMessagesToConsole(file);
  return html;
}

/**
 * Show an article page of a website to the control. `render` is its reading render (#718). `siteVariant` is the site's
 * light or dark, which the page goes back to when the reader leaves it.
 */
function showSiteArticle({ control, region, proc, file, changes, undrawn, render, reading = null, siteVariant, showOwnVariant, debounceMs, assets, strictMode }) {
  return control.show({
    region, changes, undrawn,
    begin: (editor) => {
      const open = editArticle({
        region, file, changes, undrawn, render, reading, editor, debounceMs, assets, control, documentTier: { proc, siteVariant, showOwnVariant }, strictMode,
      });
      return { ...open, teardown() { open.teardown(); showVariant(siteVariant); } };
    },
  });
}

/**
 * Open the editor on a page of a BUILT website (#719; delivery-modes.md §"An editor on a built page"). The page stands
 * already. Its own script (assets/page-editor-asset.js) has fetched this engine, the editor, the page's source and the
 * site's references, and calls this at the first press, or at once for a reader who is editing. The build (the command's static-website.js) writes all three.
 *
 * @param {object} o
 * @param {{slug: string, chapter: string|null, mark: string, up: string, variant: string|null}} o.page - which page this
 *   is: its slug; in a book the chapter's stem; the mark of what it shows; the way up to the site's root; the site's own `theme-variant`
 * @param {{main: string, files: Record<string, string>, trailing?: object[], chapters?: Array}} o.source - the page's
 *   main file's name and every file it reads, by its one name; what the site's main file adds to the page; a book's
 *   chapters' addresses (assignSlugStems)
 * @param {{pages: Record<string, {title, address, isDerived}>, targets: Record<string, {owner, number, title, type}>}} o.references
 * @param {'view'|'edit'|'side'} o.mode - the reader's state; in View, to draw a change that was not drawn
 * @param {{text: string, html?: string}|null} [o.kept] - the change the page was opened with (readersChange), drawn or not
 * @param {boolean} [o.gone] - it had one, and was published anew
 * @param {() => (object|Promise<object>)} o.editorFactory - builds the editor adapter
 * @returns {Promise<void>} once the page is in its mode
 */
export async function editBuiltPage({ page, source, references, mode, kept = null, gone = false, editorFactory }) {
  const proc = getPipeline({ documentFontsCss: 'skip', katexCss: 'skip', dslMode: 'skip' });   // the page's head has the first two
  const links = builtSiteLinks(references, (slug, stem) => {
    if (slug === page.slug && page.chapter != null) return `${stem ?? 'index'}.html`;   // within this book
    const to = references.pages[slug];
    return to ? `${page.up}${to.address}${stem ? `${stem}.html` : ''}` || './' : null;
  });
  const loaded = Object.fromEntries(Object.entries(source.files).map(([name, file]) => [name, typeof file === 'string' ? { content: file } : file]));
  const region = document.querySelector('.enscribe-site .content');
  const control = createModeControl({ corner: document.querySelector('.enscribe-shell-actions'), editorFactory, up: page.up, mode });
  const book = { proc, masterName: source.main, loaded, trailing: source.trailing };
  const addresses = new Map(source.chapters);
  const file = page.chapter == null ? source.main : fileOfChapter(addresses, page.chapter);   // the one whose source it shows
  const changes = pageChanges(textsIn(loaded), { tab: readersChange(page.mark), gone });
  if (kept) changes.texts.set(file, kept.text);
  const shown = { control, region, changes, undrawn: !!kept && kept.html === undefined, debounceMs: 250, assets: {} };   // the files a page shows stand beside it
  const finish = (html) => links.finish(html, page.slug);
  if (page.chapter == null) {
    // Opening the editor changes nothing of the page, so its own light or dark is not shown until the reader picks one.
    await showSiteArticle({
      ...shown, file, proc, siteVariant: page.variant, showOwnVariant: false,
      // What draws the diagrams comes after the words (#717), as a chapter's view has it.
      render: (edited) => { const html = finish(renderLoaded({ ...book, source: edited, data: links.data(page.slug) })); return html + diagramScripts(html); },
    });
  } else {
    await liveBook({
      ...shown, ...book, source: source.files[source.main], pageSlug: page.slug, fileData: () => links.data(page.slug), finish, addresses, standing: page.chapter,
    }).edit();
  }
}

// #352: a website page's figure assets live in the page's OWN source dir (`<src>/elephant.jpg`), and the
// live shell is a SINGLE document at the site root — so a rendered `<img src="elephant.jpg">` (emitted
// page-relative, byte-identical to the static build) resolves against the shell root and 404s. Resolve the
// injected page CONTENT's relative asset URLs against the page's source dir, so the per-folder-deployed
// asset loads (build-live.js copies each page's assets under `<src>/`, mirroring the static tree + the
// source). SCOPED to the content region only — nav / chrome / engine / CSS stay untouched (a document
// `<base>` was rejected: it re-targets the `?page=` nav hrefs and breaks middle-click / open-in-new-tab).
// Parity holds on the terms render-parity.md states — display number + scheme-normalized owner, never the
// raw href — so resolving an asset src (a resource addressed via each surface's scheme) is within contract.
function resolveWebsitePageAssets(container, pageSrcDir) {
  if (!pageSrcDir || !container || typeof container.querySelectorAll !== 'function') return;
  const base = `${String(pageSrcDir).replace(/\/+$/, '')}/`;
  // A PAGE-RELATIVE reference gets the page-dir prefix; a scheme (data:/http:), a root or protocol-relative
  // path, an in-page `#anchor`, a `?page=` route/cross-reference query, or an unresolved `@id` is left exactly as
  // authored. Covers EVERY page-relative content reference the copy side (pageDirAssets) moves per-folder —
  // a figure `<img src>`, a `<source src>`, a local `<a href>` download, an inline-SVG `<image>/<use href>`
  // — so the live content matches the static per-page-dir layout (#352). `?`/`#` are skipped so a content
  // cross-page `<xref>` (`?page=owner#x`) and an in-page anchor stay base-agnostic (never a document `<base>`).
  const NON_RELATIVE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|[#?]|@)/i;
  for (const el of container.querySelectorAll('[src], [href]')) {
    for (const attr of ['src', 'href']) {
      const raw = el.getAttribute(attr);
      if (raw == null || NON_RELATIVE.test(raw)) continue;
      el.setAttribute(attr, base + raw);
    }
  }
}

/**
 * Swap rendered document HTML into a live region and ACTIVATE its injected scripts.
 *
 * `innerHTML` never runs a `<script>` (HTML spec), so `executeAssets` re-creates each
 * injected script so it executes — the rails (scroll-spy, on-this-page), hover previews,
 * mermaid/abc, and paging. This is the ONE place a content-bearing region is swapped in
 * the live shells: every read/revisit swap that can carry scripts goes through here, so a
 * future mount path cannot reintroduce the "scripts dead after the swap" hole that left
 * book read, article read, and website revisits inert (#462; pass-map §3.1 items 4–6).
 * The `no-raw-content-swap` lint (browser-live-swap.test.js) enforces that no read-view
 * producer is assigned to `.innerHTML` directly.
 *
 * On a revisit the swap re-creates fresh DOM and this re-runs the region's inits. Those are
 * idempotent (mermaid re-renders, the rails re-observe), which is the point — the previous
 * visit's nodes are gone. It does not itself accumulate listeners: the rail scripts' own
 * lack of teardown is a separate, pre-existing concern (pass-map fragile list) that this
 * change brings book/article read to exact parity with the already-correct website-book
 * path — it does not make it worse.
 *
 * `resolveWebsitePageAssets` (page-relative figure/href rebase, #352) runs first when a
 * page source dir is given; a null dir (a standalone book/article at the site root) is a
 * no-op. `executeAssets` is fire-and-forget with a swallowed rejection, matching the
 * edit-preview call sites — a failed external script load must not break the mount.
 *
 * @param {Element} region  the DOM region to swap
 * @param {string}  html    rendered document HTML (may carry `<script>` nodes)
 * @param {{ pageSrcDir?: string|null, files?: object|null }} [assets]  see showFiles
 */
function swapLiveContent(region, html, assets = {}) {
  region.innerHTML = html;
  showFiles(region, assets);
  executeAssets(region).catch(() => {});
}

/**
 * The files a drawn page shows: beside its own source on a website (#352), or carried in a one-file page (#626). In
 * a one-file copy of a website's page, what is not carried is beside the page where it is published (#824).
 */
function showFiles(region, { pageSrcDir = null, files = null, site = null } = {}) {
  if (pageSrcDir != null) resolveWebsitePageAssets(region, pageSrcDir);
  if (files) showCarriedFiles(region, files);
  if (site) resolveWebsitePageAssets(region, publishedAt(site, site.slug));
  markUnbuiltPdfPictures(region);
}

/**
 * A picture in PDF whose SVG no build has made (#907; delivery-modes.md, "A picture in PDF"): the engine in a browser
 * cannot make one, so where the page cannot load it, the mark of a picture that is not shown takes its place: the
 * picture's words, then what makes it shown, in a box the stylesheet draws. A one-file page carries the SVGs its build
 * made, and a live folder holds them: there each loads. The same words serve where a build ran without pdftocairo.
 */
function markUnbuiltPdfPictures(region) {
  for (const img of region.querySelectorAll('img[data-enscribe-pdf]')) {
    const mark = () => {
      const box = document.createElement('span');
      box.className = 'picture-not-shown';
      box.setAttribute('role', 'img');
      const words = img.getAttribute('alt') || img.getAttribute('data-enscribe-pdf');
      box.setAttribute('aria-label', words);
      box.textContent = `${words} — A picture in PDF: the page shows it once a build has made its SVG, with Poppler's pdftocairo.`;
      img.replaceWith(box);
    };
    if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) mark();
    else img.addEventListener('error', mark, { once: true });
  }
}

/** Where a page of a site is published, for a one-file copy of one of its pages (#824): its folder, or a book's chapter. */
const publishedAt = (site, slug, stem = null) => {
  const page = site.references.pages[slug];
  return page ? new URL(`${page.address}${stem ? `${stem}.html` : ''}`, site.base).href : null;
};

/**
 * What a page of a built site refers to in the others, from the site's references (`enscribe-references.json`: each
 * page's place and each target's): the run file's start (`data`), and `finish`, which writes each reference to another
 * page as the address `addressOf` gives (routesToAddresses). The editor on a built page (#719) and a one-file copy of a
 * page (#824) both read the site so.
 */
function builtSiteLinks(references, addressOf) {
  const targets = new Map(Object.entries(references.targets));
  // Each page's places; a site built before they were written has none, and its links to places stay as they were.
  const places = new Map(Object.entries(references.places ?? {}).map(([slug, held]) => [slug, new Map(Object.entries(held))]));
  // The places the site's links name on each page (#915); a site built before they were written has none.
  const linkedPlaces = new Map(Object.entries(references.linked ?? {}).map(([slug, spellings]) => [slug, new Set(spellings)]));
  const site = siteLinks({
    seedRegistry: seedOf(targets), idToOwner: new Map([...targets].map(([id, t]) => [id, t.owner])), places, linkedPlaces, pageOf: (slug) => references.pages[slug],
  });
  return { data: site.data, finish: (html, slug) => routesToAddresses(site.finish(html, slug), addressOf) };
}

/**
 * A one-file copy of a website's page (#824; delivery-modes.md §Mode: Single-file) carries where the site is published:
 * its references to the site's pages lead there, as they lead on the site itself. Its own routes stay its own.
 * @returns {{data: object, finish: (html: string) => string}}
 */
function linksOfCopy(site) {
  if (!site) return { data: {}, finish: (html) => html };
  const links = builtSiteLinks(site.references, (slug, stem) => (slug === site.slug ? null : publishedAt(site, slug, stem)));
  return { data: links.data(site.slug), finish: (html) => links.finish(html, site.slug) };
}


// #626: a one-file page's display pass — the website's page-asset pass (resolveWebsitePageAssets, #352)
// with the files the page carries as its base instead of a page folder: a content `src` that names a
// carried file shows that file's bytes (delivery-modes.md §Mode: Single-file). A link is not carried.
function showCarriedFiles(container, files) {
  if (!files || !container || typeof container.querySelectorAll !== 'function') return;
  for (const el of container.querySelectorAll('[src]')) {
    const carried = files[String(el.getAttribute('src')).replace(/[?#].*$/, '')];   // a `?…`/`#…` tail is not the name
    if (carried) el.setAttribute('src', `data:${carried.mime};base64,${carried.b64}`);
  }
}

// #626: the reader of a one-file page — a carried file by its one name, as text; a URL from the web;
// any other name is not in the page (its read fails visibly, as a missing file's does).
function carriedFilesReader(files) {
  const fromWeb = fetchReader();
  return async (src) => {
    const carried = files[src];
    if (!carried) {
      if (/^[a-z][a-z0-9+.-]*:\/\//i.test(src)) return fromWeb(src);
      throw Object.assign(new Error(`"${src}" is not in this page`), { status: 404 });   // not found, as on the command line
    }
    const bin = atob(carried.b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  };
}

/**
 * The ONE configurable live-shell entry (#213/#216): read↔edit from a HOST-side switch, dispatching
 * book ↔ article by the master's own `<meta type>`. Editability is a property of the DEPLOYMENT, not
 * the document — the same `.emd` is read-only when published and editable while authored, the
 * difference being WHERE it is served. And mechanically only the host can turn editing on: CodeMirror
 * loads host-side by design (#211, kept out of the engine bundle), so a document `<config>` flag
 * could not load it. So the switch lives here, where the editor is loaded — never in the document.
 *
 * With an `editorFactory` a page has the one control (#718): it opens in the reader's state (#765), and the factory is
 * called when that first needs the editor, so a reader who never edits never loads it. Without one it is read-only.
 *
 * The switch opens the page editing instead (one knob, two equivalent forms):
 *   - `options.edit` (explicit boolean) wins when provided — the testable core; else
 *   - the `data-enscribe-edit` attribute on the mount element (presence = on; `="false"`/`"off"`/
 *     `"0"` = off) — a declarative, per-mount, build.js-friendly knob with no global mutable state.
 *
 * DISPATCH (#216 / #246 S2c): the shell fetches the master ONCE, reads `<meta type>` (masterType), and
 * routes 3-way — a book → mountLiveBook (unchanged), a website → mountLiveWebsite (#246), else an
 * article → mountLiveArticle. All three receive the same `editorFactory`/`edit`/`editDebounceMs`. The detection is at
 * RUNTIME here, so the emitter that writes the shell stays pure and type-agnostic (no emit-time master
 * read): one emitted shell drives any kind of master, and a document that changes type never needs a re-emit.
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} url - the master's URL (relative to the page) — a book, website, or article master.
 * @param {object} [options] - mountLiveBook / mountLiveArticle options (see render()), plus the switch:
 * @param {boolean} [options.edit] - explicit edit flag; overrides the `data-enscribe-edit` attribute.
 * @param {() => (object|Promise<object>)} [options.editorFactory] - builds the editor adapter
 *   (#211: `mount(el,{value,onChange}) → {destroy?()}`), once, when the editor is first needed, so the host
 *   can lazy-load CodeMirror and a page that is only read never pulls it in.
 * @returns {Promise<Element>} the mounted element.
 */
// A live website deploys each page in its own folder, its page master at `<src>/index.emd` (#331,
// build-live.js). What heads the page's include chain (#630) is the name the static build gives the
// page master (static-website.js, `basename(resolvePageSource(…).sourcePath)`), the name its own
// files use for it: its file name for a page given as a file (`<item src=home.emd>` → `home.emd`),
// `index.emd` for a page given as a folder (`<item src=bk>`).
const PAGE_MASTER_FILE = 'index.emd';
function pageMasterName(pageSrc) {
  const name = String(pageSrc).split('/').pop();
  return name.endsWith('.emd') ? name : PAGE_MASTER_FILE;
}

/**
 * Mount a multi-file WEBSITE master as a LIVE, `?page=`-routed site (#246 S2a). A website is
 * "the book with pages instead of chapters": persistent chrome (top bar / dropdowns / sidebar) over a
 * swapped content region, with a `?page=slug` History router (back/forward) in place of the book's hash
 * router. This slice handles EXTERNAL `<item src>` pages (inline `<item | Title>` body pages are a
 * documented follow-on).
 *
 * Composition is the SHARED browser-pure core composeSiteRegistry (#300/#320 — the SAME core the static
 * build calls): Pass 1 harvests the S1 nav model (the page list), then each external page is fetched FRESH
 * (base-relative) and numbered in its OWN native scope, merged into ONE site cross-reference registry — a book
 * page keeps BOOK numbering ("figure 2.1"), an article its own — so a cross-page `<xref>` resolves to the
 * target's native number, its href rewritten to `?page=owner#anchor`. (The page-scope flatten that once
 * assembled every page under a synthetic `<book>` was DELETED by #320; there is no flatten.)
 *
 * Each page is rendered natively (article → article, book → a book sub-view with its own `#hash` chapter
 * routing). With an `editorFactory` (or an `editor`) the bar holds the one control (#718), and a page whose source is
 * in hand can be edited: an article as ONE unit, a book PER-CHAPTER (the same machinery the standalone book
 * mount uses). Persistent chrome + a swapped content region: `route()` swaps
 * ONLY the content region, never `root`.
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} source - the website master's enscribe source (`<meta type=website>` + `<nav>`).
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Promise<Element>} the mounted element (after the initial view renders).
 */
export async function mountLiveWebsite(target, source, options = {}) {
  // #246 S2c, #718: an `editorFactory` (or an `editor`) gives each page the one control — the CURRENT page
  // edits inside the persistent chrome (only [data-enscribe-content] holds the editor's frame). Without one,
  // the site is read-only.
  // `masterName` (the site master's own name, from the shell) heads no include chain here: each page
  // is assembled from its own page master, named by pageMasterName (#630).
  const { editor = null, editorFactory, edit = !!editor, editDebounceMs, masterName: _siteMasterName, ...pipelineOptions } = options;
  const editable = !!editor || typeof editorFactory === 'function';
  const debounceMs = editDebounceMs ?? 250;
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) throw new Error(`mountLiveWebsite: target not found: ${String(target)}`);
  const proc = getPipeline(pipelineOptions);

  // Pass 1 (cheap — the master is just `<meta>` + `<nav>`): harvest the S1 nav model (page list).
  // Read the brand (<meta> title + icon) and the site-wide <footer src> off the master BEFORE
  // runSync mutates it.
  const masterTree = proc.parse(source);
  const masterChildren = masterTree.children ?? [];
  const metaNode = masterChildren.find((n) => isEnscribeTag(n, 'meta'));
  const footerNode = masterChildren.find((n) => isEnscribeTag(n, 'footer') && n.kwargs?.src);
  const brandIcon = metaNode?.kwargs?.icon ?? null;
  const brandClasses = metaNode?.classes ?? [];   // #829: the <meta>'s classes go on the brand (`.logo`)
  const navFile = { data: {} };
  proc.runSync(masterTree, navFile);
  const navModel = navFile.data[ENSCRIBE_NAV_MODEL] ?? { entries: [] };
  // #246 S1.5: the left sidebar is a master opt-in (<config sidebar>), default OFF. The top bar is the
  // website's primary nav; the sidebar is a second surface a larger site asks for. Read off the master's
  // config (config-discovery populated it during the pass-1 runSync above), like the book's nav config.
  const showSidebar = readConfigBool(navFile.data[ENSCRIBE_CONFIG], 'sidebar', false);
  // #443: the master's `<config theme-variant>` is the site-wide READ-MODE default — stamp it on the root
  // at mount, exactly as the STATIC website does server-side (static-website.js), so live≡static. Captured
  // for reuse: leaving an edited page restores this default (leak-free), so its own pin never shows on the
  // next. Reading never changes it per page — the master governs (the reader-tier
  // switch is the visitor's local override on top).
  const masterConfigMap = navFile.data[ENSCRIBE_CONFIG];
  applyDocumentThemeVariant(masterConfigMap);
  const allPages = flattenNavPages(navModel.entries);
  // #419: an inline `<item | Title>` page is the zero-length-splice case (master-document.md §"Scope note:
  // websites") — a legal page whose BODY is its content, in-hand, with no `src` to fetch. It renders through
  // the SAME source-less tree seam the static build uses (renderArticleTree-shaped: the `pd.tree` render
  // branch below), numbered by composeSiteRegistry's own `tree ?? parse(source)` branch — no live-only path.
  // So it is no longer filtered out and skipped; it flows through the pipeline like any other page (its
  // `fetched` entry short-circuits the fetch, and its `pageData` entry carries the body tree).

  // EAGER PRE-FETCH (the live #300, step 2 — #324). The composition core is SYNCHRONOUS but browser I/O is
  // async, so all fetching happens HERE, up front: every external page source, and for a BOOK page its
  // `<chapter src>` children too (loadAndAssembleMaster — the new fetch level, the #314 substance). For a
  // large site this is the eager-fetch cost: a later progressive/lazy-fill follow-up (noted, not solved here).
  const baseUrl = (typeof document !== 'undefined' && document.baseURI) || undefined;
  // A page's reader: a file its main file names is read next to it (#331, below), when the page is loaded and when a
  // file is named in its editor (#629).
  const pageReader = (pageSrc) => {
    const masterUrl = baseUrl ? new URL(`${pageSrc}/${PAGE_MASTER_FILE}`, baseUrl) : undefined;
    return (childSrc) => fetchSourceText(childSrc, masterUrl);
  };
  // #405 (always-renders at website scale): each page settles INDEPENDENTLY — one bad page
  // must never take down the whole mount. A failed fetch/parse records {p, error}; the model
  // marks the slug as an error page, the router renders the shared failed-page view for it,
  // and every other page mounts normally.
  const fetched = await Promise.all(allPages.map((p) => (async () => {
    if (p.src == null) return { p, inline: true };   // #419: an inline page's body is in-hand — nothing to fetch
    // #331: each website page is deployed in its OWN directory — master at `<src>/index.emd`, its book
    // children BESIDE it (build-live.js). Fetch the master at `<src>/index.emd`, and resolve a book page's
    // chapter children MASTER-RELATIVE (`new URL(childSrc, masterUrl)` → `<src>/<childSrc>`) via the
    // loadAndAssembleMaster `loadSource` seam — NOT against `document.baseURI` (the flat `/live/` root, where
    // two books' same-named `frameables.emd` collided and served the wrong book). Same `new URL(rel, base)`
    // rule everywhere; no fork in fetchSourceText. (Figure ASSETS are now deployed PER-FOLDER under each
    // page's `<src>/` (build-live.js), and `resolveWebsitePageAssets` resolves a page's `<img src>` against
    // that dir at inject time — so the two books' distinct same-named assets stay distinct, #352.)
    const masterPath = `${p.src}/${PAGE_MASTER_FILE}`;
    const src = await fetchSourceText(masterPath, baseUrl);
    const isBook = classifyDocType(proc.parse(src)).type === 'book';
    // A book page's chapter children are fetched up front; we cache the LOADED child sources (not an
    // assembled tree) and re-assemble a FRESH tree per use — runSync mutates the tree in place, and the
    // book is numbered TWICE (Phase 1 native, then Phase 2 over the seed), so a shared tree would bake
    // Phase 1's results (incl. unresolved cross-page cross-references) into Phase 2. Same as the static build, which
    // re-reads + re-assembles per phase. The children load MASTER-RELATIVE (the loadSource seam).
    // #424: fetch-assemble for ANY src-bearing page (a book's chapter children, or an
    // article page carrying <include>/src entries — every file its assembly reads is
    // fetched by loadAndAssembleMaster, #633). A book keeps only the loaded map (it re-assembles a fresh
    // tree per phase); an ARTICLE page keeps the assembled tree itself and rides the
    // same tree seam the interstitial/inline pages use (static parity, #404 marker 7).
    let loaded = null;
    let assembled = null;
    const srcTree = proc.parse(src);   // #426: one parse — the structural gate, and the first pass's master
    if (hasMasterSrcEntries(srcTree)) {
      // #630: the page master's own name in its own folder heads the include chain (its children
      // are named relative to that folder), as the static build's `basename(sourcePath)` does.
      const r = await loadAndAssembleMaster(proc, src, pageReader(p.src), pageMasterName(p.src), srcTree);
      loaded = r.loaded;
      if (!isBook) assembled = r.assemble();   // a fresh tree: the site's own pass runs it
    }
    return { p, src, isBook, loaded, assembled };
  })().catch((err) => {
    // #405: a page that cannot be loaded is said; the rest of the site mounts.
    console.warn(`[enscribe] website page "${p.slug ?? p.src}" failed to load: ${readFailureReason(err)} — the rest of the site mounts; this page shows the failed-page view`);
    return { p, error: `could not load "${p.src}": ${readFailureReason(err)}` };   // the built site's words (static-website.js)
  })));
  // Assemble a book master to a FRESH pre-runSync tree from its cached (pre-fetched) children — re-parse
  // only, no re-fetch. resolve is identity (the loaded map is keyed by the raw child src).
  // SLUG IDENTITY (#318): the live path now holds each page's source, so resolvePageSlug reads its
  // `<meta slug>` / `<meta title>` (tiers 1-2), not just the nav title (tier 3) the nav-model pass saw.
  // Remap the nav model's page.slug to the resolved identity (so the chrome links AND the router key on the
  // same slug), exactly as the static build does; collisions always-render (allocatePageSlug).
  const dirOfSrc = (s) => { const i = String(s).lastIndexOf('/'); return i < 0 ? '' : String(s).slice(0, i); };
  const loadedBySrc = new Map();               // a page's src → the files it read, and those its editor fetched since (#629)
  const usedSlugs = new Set();
  const pageData = fetched.map(({ p, src, isBook, loaded, assembled, error, inline }) => {
    // #405: a page that failed to fetch/parse becomes an ERROR PAGE in the model — its nav
    // entry stays (the universal shell keeps routing), the router renders the shared
    // failed-page view for its slug, and it is excluded from Phase-1 composition.
    if (error != null) {
      const slug = allocatePageSlug(p.slug || 'page', false, usedSlugs,
        (kind, s) => console.warn(`enscribe website: page slug collision (${kind}: "${s}")`));
      p.slug = slug;
      return { slug, isError: true, errorReason: error, title: p.title || slug };
    }
    // #419: an inline `<item | Title>` page — the zero-length-splice case. Its authored body IS its
    // content (no source file). Parity with the static build's #417 handling (static-website.js): the
    // tree is the body, the slug comes from the nav title (tier 3 — an inline body carries no <meta>),
    // isBook is false. composeSiteRegistry numbers `pd.tree`; the render stringifies `pd.tree` — the
    // SAME source-less seam an external page's marker-7 interstitial tree already uses. No live-only path.
    if (inline) {
      const { slug: baseSlug, pinned, title } = resolvePageSlug({ source: '', navTitle: p.title || p.slug, src: null });
      const slug = allocatePageSlug(baseSlug, pinned, usedSlugs,
        (kind, s) => console.warn(`enscribe website: page slug collision (${kind}: "${s}"${kind === 'pinned' ? ' — pinned slugs are not renamed; the pages collide on ?page=' : ''})`));
      p.slug = slug;
      return {
        resolved: { sourcePath: `${slug}.emd`, pageDir: '' }, source: '',
        tree: { type: 'root', children: p.body ?? [] }, slug, isBook: false, inline: true,
        title: title || p.title || slug, isDerived: !pinned,
      };
    }
    const { slug: baseSlug, pinned, title } = resolvePageSlug({ source: src, navTitle: p.title || p.slug, src: p.src });
    // #403 (deferred row): the live surface now passes the allocator's collision callback —
    // a pinned <meta slug> duplicate warns instead of silently colliding (static parity).
    const slug = allocatePageSlug(baseSlug, pinned, usedSlugs,
      (kind, s) => console.warn(`enscribe website: page slug collision (${kind}: "${s}"${kind === 'pinned' ? ' — pinned slugs are not renamed; the pages collide on ?page=' : ''})`));
    p.slug = slug;                             // remap the nav model entry → the chrome's ?page= links use it
    if (loaded) loadedBySrc.set(p.src, loaded);
    // #404 marker 7 (live surface, mirroring the static build): interstitial master content
    // captured by the website structurer as the entry's `body` JOINS this page — spliced as
    // trailing content of the page's tree, so it numbers within the page (Phase 1 consumes
    // this tree) and renders on it (renderArticleInto consumes it too, the same tree seam
    // the inline-page path uses). No interstitial → tree unset → source path, byte-identical.
    let tree = assembled;   // #424: an article page's include-spliced tree, when present
    if (!isBook && p.body && p.body.length > 0) {
      if (!tree) tree = proc.parse(src);
      tree.children.push(...structuredClone(p.body));   // a copy: the pass changes its tree in place, and an edited page needs the body again
    }
    // #433: a BOOK page's trailing interstitial (p.body) rides `bookTrailing` into the book assembly on
    // BOTH phases (composeSiteRegistry harvest + renderPageInto render), splicing into the last chapter —
    // the live mirror of the static path. No longer dropped/warned.
    const bookTrailing = isBook && p.body && p.body.length > 0 ? p.body : undefined;
    // title + isDerived back the authored `<a {slug}>` auto-label + derived-slug warning (#318), computed the
    // SAME way the static build does (resolvePageSlug's title, else the nav title; un-pinned ⇒ derived).
    // `trailing`: the interstitial an ARTICLE page ends with, for a render of its edited source (#718).
    const trailing = !isBook && p.body && p.body.length > 0 ? p.body : undefined;
    return { resolved: { sourcePath: p.src, pageDir: dirOfSrc(p.src) }, source: src, tree, slug, isBook, bookTrailing, trailing, title: title || p.title || slug, isDerived: !pinned };
  });

  // PHASE 1 — number each page NATIVELY (article as an article; a book as a book, chapters intact), harvest,
  // and MERGE one site cross-reference registry + the read-through seed: the SAME browser-pure composition core the
  // static build calls (master-document/compose-site.js, #324 step 1). The book branch's assembleAndNumber
  // re-assembles a fresh tree from the cached children (the fetch-based reader where the static caller fs-reads).
  const { idToOwner, places, linkedPlaces, seedRegistry } = composeSiteRegistry({
    pages: pageData.filter((pd) => !pd.isError),
    destPrefixOf: () => '',                    // the live owner→URL is the owner KEY (?page=slug), not a path prefix
    buildPipeline: (opts) => getPipeline({ ...pipelineOptions, ...opts }),
    assembleAndNumber: ({ source, sourcePath, pipeOpts, trailingBody }) => {
      const loaded = loadedBySrc.get(sourcePath);
      const { tree: bt, data } = assembleLoaded(proc, source, loaded, pageMasterName(sourcePath));
      const f = { data: { ...data, [ENSCRIBE_LOADED_SOURCES]: loaded } };       // carry the book's loaded library/table sources
      bt.children = spliceBookInterstitial(bt.children, trailingBody);  // #433: interstitial → last chapter (Phase 1 id-harvest)
      return { numbered: getPipeline({ ...pipelineOptions, ...pipeOpts }).runSync(bt, f), file: f };
    },
    warn: (m) => { if (typeof console !== 'undefined' && console.warn) console.warn(`enscribe website: ${m}`); },
  });
  const firstSlug = pageData[0]?.slug ?? null;
  const pageBySlug = new Map(pageData.map((pd) => [pd.slug, pd]));

  const links = siteLinks({ seedRegistry, idToOwner, places, linkedPlaces, pageOf: (slug) => pageBySlug.get(slug) });
  // Resolve `?page=` → a page (empty → the first page; unknown → not-found).
  const resolvePage = (search) => {
    const requested = new URLSearchParams(search || '').get('page');
    if (!requested) return { slug: firstSlug, notFound: false };
    return pageBySlug.has(requested) ? { slug: requested, notFound: false } : { slug: requested, notFound: true };
  };

  // The site-wide <footer src>: fetched ONCE (base-relative), rendered OUTSIDE the content region
  // so it survives a page swap. Rendered minimally (its inner article-shell is a later cosmetic
  // refinement); a fetch failure degrades to no footer.
  let footerHtml = '';
  if (footerNode) {
    try {
      const fsrc = await fetchSourceText(footerNode.kwargs.src, baseUrl);
      footerHtml = `<footer class="enscribe-site-footer">${String(proc.stringify(proc.runSync(proc.parse(fsrc), { data: {} })))}</footer>`;
    } catch (err) {
      // #405: a failed footer degrades VISIBLY in its slot, with a console account — never a
      // silent absence.
      console.warn(`enscribe website: <footer src> failed to load: ${readFailureReason(err)}`);
      footerHtml = `<div class="enscribe-footer-error" role="alert">⚠ footer failed to load</div>`;
    }
  }

  // Persistent shell built ONCE from the nav TREE (with groups): the top bar (brand + nav, a
  // <nav-group> → a dropdown), the sidebar (the full tree via buildList), and the footer.
  // route() swaps ONLY `[data-enscribe-content]`, so the chrome survives every page swap.
  injectWebsiteNavStyles();
  // Converge the live shell onto the STATIC website shell: inject the static `.content` region CSS
  // (WEBSITE_SHELL_CSS) so a live page's content lays out identically — a bare article constrained to
  // the reading column, a book/config-toc page carrying its OWN layout untouched. The shell is now
  // nav + content (the page owns its layout); no shell rail, no content-column grid. Idempotent (id).
  if (typeof document !== 'undefined' && !document.getElementById('enscribe-website-shell-style')) {
    const s = document.createElement('style');
    s.id = 'enscribe-website-shell-style';
    s.textContent = WEBSITE_SHELL_CSS;
    document.head.appendChild(s);
  }
  const brand = { title: extractDocumentTitle(source) || '', icon: brandIcon, firstSlug, classes: brandClasses };
  // #392 chrome corner (the live SPA): the one control (#718) when the site can be edited, the GitHub mark
  // when the master carries `<config repo=…>`, and the gear. The controls stand in the persistent chrome; each
  // page it shows has an editor or has none (control.show, below).
  const repoUrl = navFile.data[ENSCRIBE_CONFIG]?.get?.('repo') ?? null;
  root.innerHTML = composeWebsiteShell({
    topBar: buildWebsiteTopBar(brand, navModel.entries, buildShellActions({ modes: editable, repoUrl, settings: true })),
    sidebar: showSidebar ? buildWebsiteSidebar(navModel.entries) : '',
    footer: footerHtml,
  });
  const corner = root.querySelector('.enscribe-shell-actions');
  const control = editable ? createModeControl({ corner, editorFactory, mode: readersState().atLoad(edit), editor }) : null;
  if (root.classList && typeof root.classList.add === 'function') root.classList.add('enscribe-site');
  // The top-bar dropdown opens natively (<details>/<summary>); wire its script — the hover, and the closing on
  // outside-click + Escape — once for the persistent chrome. Document-level + idempotent, so it stays live
  // across every content swap and never double-binds (the static shell gets the same via WEBSITE_DROPDOWN_JS).
  bindWebsiteDropdowns();
  bindSettingsPanel();   // #430: the reader-tier gear (settings live on documentElement → survive page swaps)
  bindBarHeight();   // #782: the persistent bar's height, measured, for the scroll padding and the rails (the static shell runs BAR_HEIGHT_JS)
  const contentRegion = root.querySelector('[data-enscribe-content]');

  // Per-page render (website.md Phase 2, lazy). An ARTICLE page renders its source over a FRESH read-through
  // seed (its own numbering shadows; a cross-page anchor reads the merged registry's NATIVE number), cached
  // (hash-independent). A BOOK page renders as a native book SUB-VIEW (#314): re-number the pre-assembled
  // book over the seed → buildLiveBook → render the chapter/cover the `?chapter=` selects (resolveRoute),
  // each chapter cached. Every content swap re-activates its scripts via swapLiveContent (innerHTML
  // does not run <script>); the HTML string is cached, never the live (script-activated) DOM (#462).
  const articleCache = new Map();              // slug → an article's source, and what it was last rendered as (hash-independent)
  const changesOf = new Map();                 // slug → the reader's changes of that page (#469)
  let currentBook = null;                      // the active page's liveBook, when it is a book

  const changesFor = (slug, published) => {
    if (!changesOf.has(slug)) changesOf.set(slug, pageChanges(published));
    return changesOf.get(slug);
  };

  const renderArticleInto = (pd) => {
    const src = pd.resolved.sourcePath;
    // The page's files: kept, so that a file its editor fetches stays read (#629).
    if (!pd.inline && !loadedBySrc.has(src)) loadedBySrc.set(src, {});
    const loaded = loadedBySrc.get(src) ?? {};
    // A page written inside the main file is its tree; it has no source.
    const draw = (source, reader, reportMessages = false) => links.finish(pd.inline
      ? renderTree(proc, pd.tree, links.data(pd.slug), '', null, reportMessages)
      : renderLoaded({
        proc, source, masterName: pageMasterName(src), loaded, trailing: pd.trailing, data: links.data(pd.slug), reader, reportMessages,   // #404 marker 7: `trailing`
    }), pd.slug);
    // Read and edited alike, so the page a reader comes back to is the page they left. A render is of its source and
    // of the files in hand: one fetched since (#629) makes it again, and one that lacked a file is not kept.
    const render = (source, reader, reportMessages = false) => {
      const files = Object.keys(loaded).length;
      const kept = articleCache.get(pd.slug);
      if (kept && kept.source === source && kept.files === files) return kept.html;
      const html = draw(source, reader, reportMessages);
      if (!reader?.lacks()) articleCache.set(pd.slug, { source, files, html });
      return html;
    };
    const file = pageMasterName(src);
    const changes = changesFor(pd.slug, () => pd.source);
    // #462: swap AND activate on EVERY visit. Formerly a per-slug `executed` Set ran
    // executeAssets only on the FIRST visit — but innerHTML re-creates fresh (inert) script
    // nodes on every revisit, so the second visit showed dead scripts (raw mermaid, no hover
    // previews). Re-activating is correct: the prior visit's DOM is gone. #352 asset rebase
    // rides inside the helper.
    const firstSource = changes.any() ? changes.textOf(file) : pd.source;
    const firstHtml = changes.any() ? htmlOf((text) => render(text, null, true), firstSource) : render(firstSource, null, true);
    swapLiveContent(contentRegion, firstHtml, { pageSrcDir: pd.resolved.sourcePath });
    // No shell on-this-page rail (maintainer decision): the article owns its layout. A `<config toc>`
    // article renders its OWN contents rail inside the content (exactly as the static site does); a
    // no-config-toc article has no ToC. The shell renders only the nav bar + this content slot.
    if (!control) return undefined;
    // A page written inside the main file has no source of its own to show (#718).
    if (pd.inline) return control.show({});
    const siteVariant = masterConfigMap?.get?.('theme-variant');
    return showSiteArticle({
      control, region: contentRegion, proc, file, changes, render, reading: { loaded, load: pageReader(src) }, siteVariant, showOwnVariant: siteVariant !== undefined,
      debounceMs, assets: { pageSrcDir: src },   // #352: figures resolve page-relative here too
      strictMode: pipelineOptions.strictMode,
    });
  };

  const renderPageInto = (pd) => {
    currentBook = null;
    if (!pd.isBook) return renderArticleInto(pd);
    // A book page is the same live book that stands alone, with what a site adds: the numbers of its other pages
    // (the read-through SEED, so an OUTBOUND cross-page `<xref>` resolves to the target's native number), its authored
    // `<a {slug}>` links (#318), and the interstitial (#433) that joins the last chapter. It is assembled and
    // numbered here on a FRESH tree, not Phase 1's. Its links are fully qualified, `?page=<slug>&chapter=…`.
    const src = pd.resolved.sourcePath;
    const loaded = loadedBySrc.get(src) || {};
    const fileData = () => links.data(pd.slug);
    const { tree, data } = assembleLoaded(proc, pd.source, loaded, pageMasterName(src));
    const file = { data: { ...data, [ENSCRIBE_LOADED_SOURCES]: loaded, ...fileData() } };
    tree.children = spliceBookInterstitial(tree.children, pd.bookTrailing);   // the same splice Phase 1 harvested
    currentBook = liveBook({
      region: contentRegion, proc, source: pd.source, masterName: pageMasterName(src),
      numbered: proc.runSync(tree, file), file, loaded, load: pageReader(src), changes: changesFor(pd.slug, textsIn(loaded)),
      control, debounceMs, assets: { pageSrcDir: src },
      pageSlug: pd.slug, fileData, trailing: pd.bookTrailing, finish: (html) => links.finish(html, pd.slug),
    });
    // #420: the conditional book-nav CSS, as the standalone mount injects it. Idempotent-update: navigating between
    // books with different nav configs refreshes the one style element.
    injectBookNavStyles(currentBook.bookNav);
    return currentBook.route();
  };

  let currentSlug = null;
  const route = () => {
    const dest = resolvePage((typeof location !== 'undefined' && location.search) || '');
    const { slug } = dest;
    let shown;                                                     // resolves once the page is in its mode (#718)
    if (slug !== currentSlug) {
      currentBook = null;                                          // leaving any prior page (book or article)
      const pd = pageBySlug.get(slug);
      if (dest.notFound || slug == null || pd?.isError) {
        // Nothing of the reader's to show, so nothing to edit: the not-found view; an empty site; #405: the page
        // exists but failed to load — the graceful failed-page view, this page only.
        contentRegion.innerHTML = dest.notFound ? renderNotFoundView(slug, { firstSlug })
          : slug == null ? ''
            : pageErrorViewHtml(slug, pd.errorReason, firstSlug ? `?page=${firstSlug}` : '');
        shown = control?.show({});
      } else {
        // Render the page NATIVELY — an article as an article, a book as a book sub-view (#314). The
        // render helpers own executeAssets + the page's own layout (a book carries its own rail), and give
        // the control the page's editor, which it opens when the reader is editing.
        shown = renderPageInto(pd);
      }
      currentSlug = slug;
      // move aria-current to the active page in the (persistent) chrome — no rebuild.
      setActivePage(root, dest.notFound ? null : slug);
    } else if (currentBook) {
      // SAME book page: the `?chapter=` and/or `#section` changed → the book's own router reads both from the URL.
      shown = currentBook.route();
    }
    // An ARTICLE `?page=…#anchor` deep-link scrolls here (after mount); a BOOK page scrolls to its section
    // anchor inside its own router once the chapter mounts.
    if (!currentBook) goToAddress(control);
    return shown;
  };

  // The rider: a dropdown item is a `?page=` link INSIDE the open `<details>` panel, so the outside-click /
  // Escape dismissal (bindWebsiteDropdowns) correctly does NOT fire on it — close any open nav dropdown
  // after a route nav so picking an item navigates AND closes the panel. (Static is moot: a full reload
  // resets the dropdown.) Single dismissal action, shared by every query-nav click via bindRouteNav.
  const closeOpenDropdowns = () => {
    if (typeof document === 'undefined') return;
    // A list the hover opened carries data-hover-open (bindWebsiteDropdowns): it goes with the open state.
    document.querySelectorAll('details.enscribe-site-dropdown[open]').forEach((d) => { d.removeAttribute('open'); d.removeAttribute('data-hover-open'); });
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', route);   // back/forward — pushState does NOT fire popstate
    // hashchange drives the book sub-view's in-page section scroll (a `#anchor` inside a book page) AND an
    // article's `#anchor` deep-link scroll; route() is a no-op when neither applies.
    window.addEventListener('hashchange', route);
    // Delegated internal nav: any `?…` route link (a `?page=` page link, a `?page=…&chapter=…` chapter route,
    // a cross-page/cross-chapter cross-reference) → pushState (preserving &edit) + route. The shared bindRouteNav owns the
    // merge; the rider closes an open dropdown after the nav.
    bindRouteNav(root, route, closeOpenDropdowns);
  }

  // Initial deep-link: normalize the URL with replaceState (no duplicate history entry), then render.
  if (typeof history !== 'undefined' && typeof history.replaceState === 'function') {
    const init = resolvePage((typeof location !== 'undefined' && location.search) || '');
    const params = new URLSearchParams((typeof location !== 'undefined' && location.search) || '');
    if (init.slug != null) {
      params.set('page', init.slug);
      history.replaceState(null, '', `?${params}${(typeof location !== 'undefined' && location.hash) || ''}`);
    }
  }
  await route();                                    // initial render from the current ?page=
  return root;
}

export async function mountLiveShell(target, url, options = {}) {
  // The SERVED Live entry: fetch the master ONCE, then mount it via the shared dispatch below. The
  // single-file mode (embedded content) skips the fetch — it reads its carried source and calls
  // `mountLiveDocument` directly. One dispatch, two source providers (fetch here; embedded there).
  const source = await fetchMasterSource(url, 'mountLiveShell');
  // #630: the master's own name (the path it was fetched by, relative to the page — the base its
  // children resolve against) heads the include chain, as the command line's `basename(path)` does.
  return mountLiveDocument(target, source, { masterName: url, ...options });
}

/**
 * Mount a master document from SOURCE ALREADY IN HAND — the read-from-provided-source entry that does
 * NOT fetch the master. The shared core `mountLiveShell` delegates to after its fetch, and the entry
 * the single-file shell calls with the `.emd` it carries embedded (a `<template>` it reads at mount).
 * The 3-way `<meta type>` dispatch and the #213 edit switch are identical to the served path — only
 * WHERE the master source comes from differs (the source-provider seam: fetch vs embedded).
 *
 * @param {string|Element} target - a CSS selector or the Element to mount into.
 * @param {string} source - the master document's enscribe source (already read; not a URL).
 * @param {object} [options] - mountLiveShell options (edit switch, editorFactory, pipeline options).
 * @returns {Promise<Element>} the mounted element.
 */
export async function mountLiveDocument(target, source, options = {}) {
  const { edit: asked, editorFactory, editDebounceMs, masterName, files = null, site = null, ...pipelineOptions } = options;
  const el = typeof target === 'string'
    ? (typeof document !== 'undefined' ? document.querySelector(target) : null)
    : target;
  const edit = asked !== undefined ? !!asked : editAttrOn(el);
  const editable = typeof editorFactory === 'function';
  if (edit && !editable) {
    throw new Error('mountLiveDocument: editing is on but no `editorFactory` was provided to build/load the editor');
  }
  // #351 — the SAVE context of a single-file vessel. The embedded-source `<template id="enscribe-source">`
  // is present ONLY in emitSingleFileShell's output (a served shell fetches its master instead), so it is
  // the definitive "this is a self-contained, saveable single-file document" signal. Snapshot the vessel
  // HTML NOW — before the render fills `#enscribe-book-root` — so SAVE reuses the exact pristine structure
  // (its asset-delivery mode preserved) and swaps ONLY the embedded source, whenever the reader starts to
  // edit. Only an article single-file is editable (editable ⟺ self-contained ⟺ no `<… src>` children; a
  // book's edit loop is a per-`<chapter src>` source map, which a self-contained file has none of), so only
  // the article branch receives it.
  const pristineHtml = (editable && typeof document !== 'undefined' && document.getElementById('enscribe-source'))
    ? '<!DOCTYPE html>\n' + document.documentElement.outerHTML
    : null;
  const proc = getPipeline(pipelineOptions);
  const type = masterType(proc, source);
  const mountOptions = { ...pipelineOptions, editorFactory, edit, editDebounceMs, masterName };
  // #626: a one-file page passes the files it carries; its reader reads them, and its display pass shows
  // its pictures from them (delivery-modes.md §Mode: Single-file). A website's pages are not carried.
  const carried = { ...(files && { files, loadSource: carriedFilesReader(files) }), ...(site && { site }) };
  // #392: standalone shells (article/book — no top bar) get the FLOATING chrome corner (the website type
  // renders the corner inside its own top bar instead). #430: first honor the document's <config
  // theme-variant> default on the root (the live variant-drop fix) so the corner's bindSettingsPanel captures
  // it as the document default the reader tier falls back to.
  if (type !== 'website') {
    // #824: a one-file copy of a website's page looks as the page does on the site: the site's theme and light or dark.
    const look = site ? new Map([['theme', site.theme], ['theme-variant', site.variant]]) : null;
    applyDocumentThemeVariant(look ?? readMasterConfig(proc, source));
    // #452: a live standalone BOOK loses its `<config theme>` at the renderChapter/extractBookPart seam, so
    // inject the token theme into the head here (the static separate-pages book does the same in pageShell).
    // Article-only surfaces keep their theme from their own render, so this is scoped to the book.
    if (look) applyDocumentTheme(look);
    else if (type === 'book') applyDocumentTheme(readMasterConfig(proc, source));
    // An article that can be edited gets its corner from its own mount, with the control (standaloneControl), and
    // so does a book; a page that cannot has the gear alone. The gear's document tier is an article's: a BOOK is
    // deliberately excluded on BOTH surfaces, and this narrowing is kept on purpose: a book's live loop edits its
    // <chapter src> files, while the theme lives in the MASTER <config> — which is not in any editor buffer, so a
    // theme rewrite would either target a chapter file (wrong) or the unseen master, breaking the tier's whole
    // point (the author watching `<config theme=…>` appear in the source pane). Editing a book's theme is a
    // master-<config> affordance the per-chapter loop doesn't offer — a follow-on (#468), not this wiring.
    if (!editable) injectFloatingShellActions();
  }
  return type === 'book' ? mountLiveBook(target, source, { ...mountOptions, ...carried })
    : type === 'website' ? mountLiveWebsite(target, source, mountOptions)
    : mountLiveArticle(target, source, { ...mountOptions, ...carried, pristineHtml });
}

/**
 * Render enscribe source and write it into a DOM element.
 *
 * @param {string|Element} target - a CSS selector or an Element to fill.
 * @param {string} source - enscribe/markdown source text.
 * @param {object} [options] - pipeline options (see render()).
 * @returns {Element} The element that was written into.
 *
 * LIMITATION (Phase 14 Slice 1): the rendered HTML is assigned via innerHTML,
 * which the HTML spec deliberately prevents from executing any injected
 * <script> elements. So the hover-preview init script and any DSL (mermaid/abc)
 * activation scripts emitted into the fragment will NOT run automatically here.
 * To make an interactive document live, call executeAssets(el) AFTER renderInto
 * (the two-step pattern, Phase 14 Slice 2); or render() a full HTML page the
 * browser parses normally, where the scripts run during parse.
 */
export function renderInto(target, source, options = {}) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    throw new Error(`renderInto: target not found: ${String(target)}`);
  }
  el.innerHTML = render(source, options);
  return el;
}

/**
 * Activate the enscribe-injected <script> assets inside an element whose HTML
 * was set via innerHTML (renderInto, or a manual `el.innerHTML = render(...)`).
 *
 * Why this exists (Phase 14 Slice 2): innerHTML leaves injected <script>s inert
 * (see renderInto's LIMITATION). The interactive layer enscribe emits — Tippy/
 * Popper hover-previews and the live-link DSL bundles (mermaid/abc) — is a set
 * of <script> elements that therefore never run. executeAssets walks the subtree
 * and re-creates each so the browser executes it, completing the two-step
 * `render → executeAssets` pattern.
 *
 * Scope: this only handles scripts ENSCRIBE itself injects. It is not a general
 * "run every script in this HTML" facility — executing arbitrary markup-derived
 * JS is a consumer's decision, not ours.
 *
 * Three properties make it correct rather than a naive re-inject loop:
 *
 *   1. Order + readiness. The injected scripts have load-order dependencies:
 *      `mermaid.initialize(...)` needs the mermaid lib; the hover-preview init
 *      needs Tippy, which needs Popper. External (src) scripts load
 *      asynchronously, so we process the list in document order and AWAIT each
 *      external script's load before moving on — exactly the blocking, in-order
 *      semantics the browser gives parsed (non-async) scripts. A parallel
 *      Promise.all would run `mermaid.initialize` before `mermaid` exists.
 *      A script that does not load costs what needs it and nothing after it, as
 *      on a parsed page: with no network, a diagram stays undrawn and the hover
 *      previews still work (#690).
 *
 *   2. Dedup. In a live editor this runs on every edit. Re-fetching and
 *      re-evaluating the multi-megabyte mermaid/Tippy/Popper bundles each
 *      keystroke is wasteful and can re-clobber globals, so an external src
 *      already loaded into <head> is skipped (its global is already there). The
 *      check is <head>-scoped, not whole-document, so the inert original still in
 *      the target subtree is not mistaken for a completed load (see
 *      externalAlreadyLoaded). A library inside the page (hoverPreviewMode
 *      'inline') is an inline script and does run again: 1.4 ms an edit.
 *
 *   3. DSL re-render kick. mermaid's init is `mermaid.initialize({ startOnLoad:
 *      true })`, which only renders on the initial DOMContentLoaded — correct for
 *      a parsed full-page file, but a no-op when markup is injected after load.
 *      So after the scripts run we call `mermaid.run()` to scan for unrendered
 *      diagrams. (abc's init self-renders via its readyState-`else` branch when
 *      re-executed, so it needs no kick.)
 *
 * @param {string|Element} target - a CSS selector or the Element written into.
 * @returns {Promise<Element>} resolves with the element once assets have run.
 */
export async function executeAssets(target) {
  const el = typeof target === 'string' ? document.querySelector(target) : target;
  if (!el) {
    throw new Error(`executeAssets: target not found: ${String(target)}`);
  }

  for (const original of [...el.querySelectorAll('script')]) {
    const src = original.getAttribute('src');
    if (src) {
      if (!externalAlreadyLoaded(src)) {
        await loadExternalScript(original);
      }
    } else {
      runInlineScript(original);
    }
  }

  // DSL re-render kick (property 3). Guarded: a mid-edit invalid diagram makes
  // mermaid.run() reject, which must not break the editor loop.
  if (window.mermaid && typeof window.mermaid.run === 'function') {
    try {
      await window.mermaid.run();
    } catch {
      /* invalid/in-progress diagram source — ignore until the next render */
    }
  }

  return el;
}

/**
 * True if this external src has already been loaded by a prior pass.
 *
 * Scoped to <head> ON PURPOSE: loadExternalScript appends loaded externals to
 * <head>, whereas the inert injected originals sit in the TARGET subtree (in
 * <body>). A whole-document query would match the original `<script src>` against
 * itself and wrongly report "already loaded", so the external library would never
 * actually run (the silent failure that left mermaid/Tippy dead in the editor).
 */
function externalAlreadyLoaded(src) {
  return [...document.head.querySelectorAll('script[src]')].some(
    (s) => s.getAttribute('src') === src || s.src === src,
  );
}

/**
 * Re-create an external <script src>, append to <head>, resolve when it has loaded or failed. Listeners,
 * not `onload`/`onerror`: a diagram's script carries an `onerror` of its own, which says in the page that the
 * library did not load. One that failed is taken out again, so it does not read as loaded at the next render.
 */
function loadExternalScript(original) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    for (const { name, value } of [...original.attributes]) {
      s.setAttribute(name, value);
    }
    s.addEventListener('load', () => resolve());
    s.addEventListener('error', () => { s.remove(); resolve(); });
    document.head.appendChild(s);
  });
}

/**
 * Re-create an inline <script> so it executes, replacing the inert original in
 * place (keeping it inside the target subtree, which the next render wipes).
 */
function runInlineScript(original) {
  const s = document.createElement('script');
  s.textContent = original.textContent;
  original.replaceWith(s);
}
