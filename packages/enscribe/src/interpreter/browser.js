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
  renderLiveChapterEditView,
  renderLiveChapterPreviewBody,
  buildEditFrame,
  SAVE_STATUS,
  createIncrementalRebuilder,
  resolveRoute,
  composeSiteRegistry,
  rewriteCrossPageHrefs,
  resolvePageSlug,
  allocatePageSlug,
  renderNotFoundView,
  pageErrorViewHtml,
  notFoundViewHtml,
  flattenNavPages,
  extractDocumentTitle,
  WEBSITE_SHELL_CSS,
} from './index.js';
import { preloadSources } from './lib/preload-library-sources.js';
import { routeMessagesToConsole } from './lib/diagnostics-format.js';
import { serializeSavedFile, writeSavedFile, suggestedFileName } from '../master-document/save-single-file.js';
import { missedReads } from './lib/named-files.js';
import { VFile } from 'vfile';
import { ENSCRIBE_LOADED_SOURCES, ENSCRIBE_NAV_MODEL, ENSCRIBE_CONFIG, ENSCRIBE_PAGE_LINK_RESOLVER } from '../core/file-data-keys.js';
import { readConfigBool } from './lib/config-helpers.js';
import { classifyDocType } from './lib/classify-doc-type.js';
import { injectBookNavStyles, bindBackToTop } from './assets/book-nav-asset.js';
import {
  injectWebsiteNavStyles, buildWebsiteTopBar, buildWebsiteSidebar, composeWebsiteShell,
  setActivePage, bindWebsiteNavDismiss, buildShellActions, SHELL_ACTIONS_CSS,
} from './assets/website-nav-asset.js';
import { bindSettingsPanel, gearControlSpecs, booleanRowValue } from './assets/settings-panel.js';
import { KNOWN_THEMES, getThemeCss } from './assets/theme-css.js';
import { editConfigKwarg } from './lib/config-source-edit.js';
import { isEnscribeTag } from '../core/tag.js';

// ── The one control: View, Edit, Side by side (#718; delivery-modes.md §"One control: …") ─────────────────
// Two columns need this much width. The control is the one place that asks: it offers Side by side only
// there, and the stylesheet draws whatever mode the frame carries.
const TWO_COLUMNS = '(min-width: 60rem)';
// What the reader last picked of Edit and Side by side, per origin (the words are those 0.5.0 stored). A view of
// the work, never written into the document.
const MODE_KEY = 'enscribe:edit-layout';
const recallMode = () => { try { return localStorage.getItem(MODE_KEY) === 'stacked' ? 'edit' : 'side'; } catch { return 'side'; } };
const rememberMode = (mode) => { try { localStorage.setItem(MODE_KEY, mode === 'side' ? 'split' : 'stacked'); } catch { /* storage off: the choice holds for this page */ } };

/**
 * The control of one mount. Each page it shows says what it can do (`show`); the control decides the mode,
 * fetches the editor at the first press that needs it, and draws: the buttons, the frame, the address.
 * Nothing is ever loaded again, so no press can lose a change.
 *
 * @param {object} o
 * @param {Element|null} o.corner - the chrome corner that holds the buttons, Save and the status
 * @param {() => (object|Promise<object>)} o.editorFactory - builds the editor adapter; called once, on demand
 * @param {boolean} o.edit - open the page editing (`?edit`): in the mode last picked, at first Side by side
 * @param {object|null} [o.editor] - an adapter already built
 */
function createModeControl({ corner, editorFactory, edit, editor = null }) {
  const group = corner?.querySelector('.enscribe-modes') ?? null;
  const wide = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(TWO_COLUMNS) : null;
  let mode = edit ? recallMode() : 'view';
  let page = { can: 'none' };
  let standing = false;   // the shown page's editor stands in its frame
  let place = 0;          // where the reader was in View

  // Side by side where the page and the screen allow it, else Edit.
  const inForce = () => (mode === 'side' && !(page.can === 'side' && wide?.matches) ? 'edit' : mode);

  const draw = () => {
    for (const frame of document.querySelectorAll('.enscribe-edit-main')) frame.setAttribute('data-enscribe-mode', standing ? inForce() : 'view');
    if (group) {
      group.hidden = page.can === 'none';
      for (const b of group.querySelectorAll('[data-enscribe-mode]')) {
        const is = b.getAttribute('data-enscribe-mode');
        b.hidden = is === 'side' && !(page.can === 'side' && wide?.matches);
        b.setAttribute('aria-pressed', String(is === inForce()));
      }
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

  // Put the editor into the page shown now, if its mode needs one and none stands there yet; then draw again.
  const begin = async () => {
    const asked = page;
    if (mode === 'view' || standing || !asked.begin) return;
    if (!editor) {
      try {
        editor = await editorFactory();
      } catch (err) {
        // eslint-disable-next-line no-console
        console.error('enscribe: the editor could not be loaded:', err);
        mode = 'view';
        sayInAddress();
        sayStatus(corner, SAVE_STATUS.notLoaded);
        draw();
        return;
      }
      if (page !== asked || mode === 'view') return;   // the reader went on while it loaded
    }
    const held = place;   // a book's loop shows its chapter anew; the reader's place in View is still this one
    asked.begin(editor);
    place = held;
    standing = true;
    draw();
  };

  const choose = async (next) => {
    const scroller = typeof document !== 'undefined' ? document.scrollingElement : null;
    if (mode === 'view' && scroller) place = scroller.scrollTop;
    mode = next;
    if (next !== 'view') rememberMode(next);
    sayInAddress();
    draw();
    await begin();
    if (mode === 'view' && scroller) scroller.scrollTop = place;
  };

  corner?.addEventListener('click', (e) => {
    const b = e.target?.closest?.('button[data-enscribe-mode]');
    if (b) choose(b.getAttribute('data-enscribe-mode'));
  });
  wide?.addEventListener?.('change', draw);

  return {
    corner,
    /**
     * The page shown from now on. `can`: 'none' (nothing to edit: no buttons), 'edit', or 'side' (Side by side
     * too). `begin(editor)` puts the editor into it; left out, the editor stands there already. Resolves once
     * the page is in its mode.
     */
    async show(next) {
      page = next;
      place = 0;
      standing = next.can !== 'none' && !next.begin;
      sayInAddress();   // an address from before (Back) may say another state than the page is in
      draw();
      await begin();
    },
  };
}

/** The control of a standalone article or book, in the floating corner; null for a page with no editor. */
function standaloneControl({ editor = null, editorFactory, edit = !!editor }, documentTier) {
  if (!editor && typeof editorFactory !== 'function') return null;
  injectFloatingShellActions({ modes: true, document: documentTier });
  return createModeControl({ corner: document.getElementById('enscribe-shell-actions-floating'), editorFactory, edit, editor });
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
// `<config repo>` concern). `modes`: the page can be edited (#718). `document`: the gear also holds the
// document tier, hidden until the editor stands and wires it.
function injectFloatingShellActions({ modes = false, document: docTier = false } = {}) {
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
  holder.innerHTML = buildShellActions({ modes, floating: true, settings: true, document: docTier });
  document.body.appendChild(holder);
  resetDocumentTier();
  bindSettingsPanel();   // reader tier + the panel's Escape/outside-click dismissal
}

// #430/#445: wire the document-tier controls once the edit loop has the source + editor handle.
// Reflects the current <config> into the selects, then on change rewrites the <config> in the source
// (editConfigKwarg — span-bounded) and pushes it to the editor via setValue, so the SOURCE PANE shows
// the edit and the preview re-renders through the same onChange path a keystroke uses. A variant change
// ALSO re-stamps documentElement (injectTheme re-applies the theme on re-render, but the baked dark CSS
// keys on the ROOT attribute, which a rendered fragment cannot set). Article/single-file only — a book
// master's <config> has no live-edit channel (its loop edits chapter files), and websites are not
// document-editable; those surfaces get the reader tier alone.
// Return the document-tier controls with any prior listeners dropped, or null if the panel renders no
// document tier. Clone-replacing a select is the one-line "unbind everything" the per-page re-wire needs: a
// prior page's change handler can never fire into the newly-active page's source. (The reader-tier controls
// — `[data-reader]` — are untouched; only the `[data-doc]` selects are swapped.) #445: the control set is
// no longer a fixed pair — every `select[data-doc]` is swapped and returned keyed by its config key, so
// this stays in lockstep with whatever gearControlSpecs() rendered.
function freshDocumentTierControls() {
  if (typeof document === 'undefined') return null;
  const panel = document.querySelector('.enscribe-settings-panel');
  if (!panel) return null;
  const docTierEl = panel.querySelector('.enscribe-settings-tier--doc');
  const drop = (sel) => { if (!sel || !sel.parentNode) return null; const f = sel.cloneNode(true); sel.parentNode.replaceChild(f, sel); return f; };
  const selects = new Map();
  for (const sel of panel.querySelectorAll('select[data-doc]')) {
    const fresh = drop(sel);
    if (fresh) selects.set(fresh.getAttribute('data-doc'), fresh);
  }
  if (selects.size === 0) return null;
  return { docTierEl, selects };
}

// #430 / #434: wire the document-tier controls (theme picker + default variant) to the CURRENTLY-editable
// document's source. Reflects the live <config> into the selects, then on change rewrites the <config> in the
// source (editConfigKwarg — span-bounded, idempotent) and pushes it to the editor via setSource, so the
// SOURCE PANE shows the edit and the preview re-renders through the same onChange path a keystroke uses. A
// variant change ALSO re-stamps documentElement (the baked dark CSS keys on the ROOT attribute a rendered
// fragment cannot set). SAFELY RE-CALLABLE: a multi-page website re-wires per active page, so each call first
// drops any prior page's listeners (freshDocumentTierControls) before reflecting + binding — never stacking —
// and reveals the tier. resetDocumentTier() is its counterpart for a page with no live-editable <config>.
// `stampRoot` — whether a variant change re-stamps documentElement's data-theme-variant. TRUE on a
// single-document surface (standalone article/single-file): its root IS the document, so reflecting the new
// default immediately is correct. FALSE on a website: the root is shared chrome, and read mode deliberately
// never stamps a config variant there (the reader switch owns the root variant) — so stamping per page would
// leak one page's variant onto the next. Either way the variant is written into the page's <config> (the
// document-tier's actual job); only the immediate visual reflection is surface-specific. (#434)
// `readModeDefault` (#443) — the site-wide default variant a WEBSITE edit session falls back to: when the
// edited page carries no `<config theme-variant>` pin, and when the picker is set to 'auto', the preview
// reflects THIS default rather than clearing to the OS. Passing it also turns on ON-WIRE reflection (so
// opening an already-pinned page shows its pin — see-what-you-set). Absent (a standalone single document)
// keeps the prior behavior: stamp on change only, clear to OS on 'auto', no on-wire stamp.
function wireDocumentTier({ proc, getSource, setSource, stampRoot = true, readModeDefault }) {
  const els = freshDocumentTierControls();
  if (!els) return;                       // reader-only surface — nothing to wire
  const { docTierEl, selects } = els;
  if (docTierEl) docTierEl.hidden = false;
  const cfg = readMasterConfig(proc, getSource());
  // #445: one generic wire per gear control, from the SAME spec list the markup generated from. Read-back
  // reflects the source truthfully: a bare/boolean form coerces exactly as readConfigBool does (`!== 'false'`),
  // except a word the key's declaration admits, which shows as itself (#499: `labeled` — booleanRowValue),
  // and a pinned value OUTSIDE the offered set (e.g. toc-depth=9) gets a one-off option rather than the
  // select silently showing "Default" over a real pin — see-what-you-set holds in both directions. Writes:
  // the '' Default sentinel removes the kwarg; any other pick writes the value (editConfigKwarg,
  // last-carrier semantics). theme-variant keeps its #443 extra: the root re-stamp the preview needs.
  for (const spec of gearControlSpecs()) {
    const sel = selects.get(spec.key);
    if (!sel) continue;
    const has = !!cfg?.has?.(spec.key);
    const raw = has ? String(cfg.get(spec.key)) : null;
    let value;
    if (!has) value = spec.gear.noUnset ? (sel.options[0]?.value ?? '') : '';
    else if (spec.type === 'boolean') value = booleanRowValue(spec.key, raw);
    else value = raw;
    if (value !== '' && !Array.prototype.some.call(sel.options, (o) => o.value === value)) {
      const extra = document.createElement('option');
      extra.value = value;
      extra.textContent = value;
      sel.appendChild(extra);
    }
    sel.value = value;
    if (spec.key === 'theme-variant') {
      const pin = has ? raw : null;
      // #443: on a website, reflect THIS page's variant pin (else the site default) in the preview at once,
      // so opening an already-pinned page shows its pin. A standalone document already stamped its own
      // variant at mount, so it needs no on-wire stamp (readModeDefault is undefined there).
      if (stampRoot && readModeDefault !== undefined) {
        stampRootVariant(pin === 'light' || pin === 'dark' ? pin : readModeDefault);
      }
      sel.addEventListener('change', () => {
        const v = sel.value;
        setSource(editConfigKwarg(proc, getSource(), 'theme-variant', v));
        if (stampRoot) {
          // Reflect the new document default immediately (the reader switch still overrides). On a website,
          // 'auto' falls back to the site-wide default rather than the OS, so the preview stays leak-free.
          stampRootVariant(v === 'light' || v === 'dark' ? v : (readModeDefault ?? null));
        }
      });
    } else {
      sel.addEventListener('change', () => {
        setSource(editConfigKwarg(proc, getSource(), spec.key, sel.value === '' ? null : sel.value));
      });
    }
  }
}

// Hide the document tier and drop any stale listeners — the active edit surface has no live-editable <config>
// to act on (a book page edits its chapter files, not the master where the theme lives; a not-found/error
// page has no source). The reader tier stays. The website loop calls this when the active page is not an
// editable article; a standalone article never needs it (its one document is always the editable surface).
function resetDocumentTier() {
  const els = freshDocumentTierControls();
  if (els && els.docTierEl) els.docTierEl.hidden = true;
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
  if (!res.ok) throw new Error(`HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`);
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

/** renderAsync, and the files it read: what an editor opened on the page renders from. */
async function readDocument(source, options) {
  const { loadSource, ...pipelineOptions } = options;
  const proc = getPipeline(pipelineOptions);
  const load = loadSource ?? fetchReader();
  const loaded = {};
  let parsed = null;   // parsed once; each pass runs on a copy (the global pass changes its tree in place)
  for (;;) {
    const file = new VFile({ value: source, data: { [ENSCRIBE_LOADED_SOURCES]: loaded } });
    if (!parsed) parsed = proc.parse(file);
    const numbered = proc.runSync(structuredClone(parsed), file);
    const missed = missedReads(file).filter((src) => !(src in loaded));
    if (missed.length === 0) {
      file.value = String(proc.stringify(numbered, file));
      return { html: String(routeMessagesToConsole(file)), loaded };
    }
    Object.assign(loaded, await preloadSources(missed, load));
  }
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
 * @returns {Promise<{ numbered: object, file: { data: object }, named: string[], loaded: object, assemble: () => object }>}
 *   the assembled tree after the global pass and the run file it ran on (its file.data carries every file
 *   read, for the compile); the files the master names itself (the book editor's files); the map of
 *   every file read; and `assemble()`, a fresh, not-yet-run tree over those files, for a caller that runs
 *   its own pass.
 */
async function loadAndAssembleMaster(proc, source, loadSource, selfSrc = '', masterTree = null) {
  const baseUrl = (typeof document !== 'undefined' && document.baseURI) || undefined;
  const load = loadSource ?? ((src) => fetchSourceText(src, baseUrl));
  const loaded = {};
  // Each file is parsed once, however many passes run: a pass takes a copy of the kept parse (the global
  // pass changes its tree in place), as the book editor's rebuilder does. The master the caller parsed
  // for its gate is the master's kept parse.
  const parses = new Map(masterTree ? [[source, masterTree]] : []);
  const parse = (s) => {
    if (!parses.has(s)) parses.set(s, proc.parse(s));
    return structuredClone(parses.get(s));
  };
  let tree;
  let named;
  for (;;) {
    const missing = new Set();
    const warnings = [];
    ({ tree, named } = assembleRecordingReads({
      source,
      selfSrc,
      parse,
      readFile: (src) => {
        if (!(src in loaded)) { missing.add(src); throw new Error(`not fetched yet: ${src}`); }
        return readPreloadedChild(loaded, src);
      },
      warn: (m) => warnings.push(m),
    }));
    if (missing.size === 0) {
      if (typeof console !== 'undefined' && console.warn) for (const m of warnings) console.warn(m);
      break;
    }
    Object.assign(loaded, await preloadSources([...missing], load));
  }
  // #626: the files the document's data names — a library, a table's data, in any of its files. Run
  // the global pass; fetch what the run's record says it asked for and did not have; run again on a
  // freshly assembled tree (runSync works in place), until nothing is missing. Assembly's warnings were
  // said above; a fresh assembly over the same files says nothing new.
  const assemble = () => assembleRecordingReads({
    source, selfSrc, parse, readFile: (src) => readPreloadedChild(loaded, src),
  }).tree;
  for (let next = tree; ; next = assemble()) {
    const file = { data: { [ENSCRIBE_LOADED_SOURCES]: loaded } };
    const numbered = proc.runSync(next, file);
    const missed = missedReads(file).filter((src) => !(src in loaded));
    if (missed.length === 0) return { numbered, file, named, loaded, assemble };
    Object.assign(loaded, await preloadSources(missed, load));
  }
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
  const { masterName = '', loadSource, ...pipelineOptions } = options;
  const proc = getPipeline(pipelineOptions);
  // #426: structural gate — parse once, then ask the parsed tree. A fenced/inline src-form
  // is literal text, never an entry, so a page that TEACHES `<include src>` renders as the
  // plain article it is. The parsed master is the first pass's master (no second parse).
  const masterTree = proc.parse(source);
  if (!hasMasterSrcEntries(masterTree)) return readDocument(source, { ...pipelineOptions, loadSource });
  const { numbered, file, loaded } = await loadAndAssembleMaster(proc, source, loadSource, masterName, masterTree);
  // The run file carries the files read through BOTH the global pass (library-load resolves the
  // bibliographies; numbering and ref/cite resolution) AND stringify (the table handler reads the data
  // via the compiler, which has the file — handlers do not), so config set during the pass is
  // consistent at stringify too. Mirrors the CLI build path, fetched instead of read from disk.
  const html = String(proc.stringify(numbered, file));
  routeMessagesToConsole(file); // #402: the assembled master's diagnostics → console
  return { html, loaded };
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
  const hash = (typeof location !== 'undefined' && location.hash) || '';
  return { chapter: new URLSearchParams(search).get('chapter') || '', hash };
}

/** Bind the shared query-nav click interceptor on `root`: a `<a href="?…">` (a chapter route, the cover
 *  link, or a cross-chapter / cross-page ref) → pushState the MERGED URL — preserve the current query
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
 * chapter `.emd` children, runs the cheap GLOBAL pass ONCE (numbering + cross-ref
 * resolution — L1, #204; no DOM), then renders + mounts the current VIEW via the SAME
 * renderChapter projection P1 publishes, wrapped in C's reading chrome (#202). The URL
 * hash routes between the cover and the chapters; each view is rendered LAZILY on first
 * view and cached.
 *
 * The chapter render IS renderChapter — so its content matches what P1 publishes for the
 * same chapter (the parity gate). Routing (#209): an empty/root hash lands on the COVER
 * (book-title hero + lede, the live counterpart of P1's `index.html`); a `#stem` hash is a
 * chapter route; a `#anchor` hash routes to the chapter that owns the anchor and scrolls to
 * it. Cross-chapter `<ref>`s keep a bare `#anchor` and the router resolves each to its
 * owning chapter (no cross-page rewrite needed under one mount). Every view carries a
 * return-to-cover masthead (the book title) → the cover route, so a chapter round-trips to
 * the cover exactly as a P1 chapter page round-trips to `index.html`.
 *
 * EDIT LOOP (#203, the epic payoff): pass an `editorFactory` (or an `editor`) and a chapter has the one
 * control (#718). At the first press of Edit the editor's loop takes over the mount: editing a
 * chapter's source (debounced) re-parses ONLY that chapter, re-runs the cheap global pass (so
 * cross-chapter refs stay consistent), and re-renders ONLY that chapter's preview — never the
 * whole book. Edits live in memory and are lost on reload (no save). Without one, the view is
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
  const { editor, editorFactory, edit, editDebounceMs, masterName = '', loadSource, files = null, ...pipelineOptions } = options;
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
  const { numbered, file: loadedFile, named: childSrcs } = await loadAndAssembleMaster(proc, source, loadSource, masterName, masterTree);

  // The cheap global pass, ONCE: numbers every target and resolves every cross-reference
  // over the whole book without rendering. One VFile carries the registry from this pass
  // into the harvest AND the loaded sources into each per-chapter stringify.
  // (loadAndAssembleMaster ran the pass, reading every file the book names before any chapter compiles.)
  const ctx = { proc, file: loadedFile };
  const model = buildLiveBook({ numbered, file: loadedFile });
  // #221: inject the active book-nav CSS once (no-op at defaults — a default book adds none).
  injectBookNavStyles(model.bookNav);

  // Lazy per-view render cache: the cover (#209) and each chapter's view (content + chrome)
  // are built on first view and reused after — the authoring payoff (render only what you
  // navigate to). The cover is keyed 'cover'; chapters by their index.
  const viewCache = new Map();
  const viewFor = (key) => {
    if (!viewCache.has(key)) {
      viewCache.set(key, key === 'cover' ? renderLiveCoverView(model, ctx) : renderLiveChapterView(model, key, ctx));
    }
    return viewCache.get(key);
  };

  // #718: once the reader has pressed Edit, the editor's loop renders the book, from the sources it keeps.
  // Until then the chapters below are the page. A book's gear holds the reader tier only: the loop edits the
  // chapter files, and the <config> is the master's.
  const control = standaloneControl({ editor, editorFactory, edit }, false);
  let loop = null;
  let shown = null;                               // the first page, in the mode it opens in
  const edits = {
    can: 'edit',
    begin: (adapter) => {
      loop = mountEditLoop({
        root, proc, masterSource: source, childSrcs, loadedFile, editor: adapter,
        debounceMs: editDebounceMs ?? 250, masterName, control,
      });
    },
  };

  let currentKey = null;                          // 'cover' | a chapter index | 'not-found' | null (unmounted)
  const route = () => {
    if (loop) { loop.route(); return; }
    const { chapter, hash } = currentRoute();
    const dest = resolveRoute(chapter, hash, model);
    if (dest == null) {
      // #404 routing invariant point 3: an unknown ?chapter= stem shows the graceful
      // not-found view (the shared body the website router uses) — never a silent
      // no-op/stale view, never a cover fallback. Home = the no-chapter route (the cover).
      root.innerHTML = notFoundViewHtml(`chapter "${String(chapter)}"`, '?');
      currentKey = 'not-found';
      control?.show({ can: 'none' });
      return;
    }
    const key = dest.cover ? 'cover' : dest.index;
    if (key !== currentKey) {
      // #462: swap AND activate the chapter/cover's injected scripts (rails, hover previews,
      // mermaid) — innerHTML alone leaves them inert. Book read mode formerly bound only
      // back-to-top here, so every other injected script was dead. bindBackToTop stays a
      // direct binding (it wires the back-to-top button, not an injected <script>).
      swapLiveContent(root, viewFor(key), { files });
      currentKey = key;
      if (model.bookNav.backToTop) bindBackToTop();
      shown = control?.show(key === 'cover' ? { can: 'none' } : edits);
    }
    // A section anchor: scroll to it once its owning page — a chapter OR the cover
    // (#404: front-region anchors live there) — is mounted.
    if (dest.anchor && typeof document !== 'undefined') {
      const anchorEl = document.getElementById(dest.anchor);
      if (anchorEl && typeof anchorEl.scrollIntoView === 'function') anchorEl.scrollIntoView();
    }
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', route);   // back/forward over the ?chapter= route (pushState is silent)
    window.addEventListener('hashchange', route); // a #section anchor change → scroll within the chapter
    bindRouteNav(root, route);                    // ?chapter= links are query nav → intercept (no reload)
  }
  route();                                        // initial render from the current ?chapter= + #section
  await shown;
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

/** Put words and their hover text into the status beside the control. */
function sayStatus(corner, { text, title }) {
  const status = corner?.querySelector('[data-edit-status]');
  if (!status) return;
  status.textContent = text;
  status.title = title;
}

/**
 * The status beside the control, and Save where the page has one (#351, #708, #718).
 *
 * Only a one-file page has Save (`pristineHtml` is its file as it was before anything was drawn into it). On
 * click: serialize the pristine vessel with the CURRENT edited source (reusing the exact structure —
 * asset-delivery mode preserved) and write it out via the File System Access API (in place, overwriting a
 * persisted handle after the first save) or a download fallback.
 *
 * The status compares the editor's text with the text last written, after each edit (`onEdit`, called from the
 * editor's onChange) and each save: they differ, `unsaved`; else where that text is (SAVE_STATUS). So a cancelled
 * save picker stays unsaved, and so does an edit made while the file was being written. A page with no Save has
 * written nothing: its text differs from its own, `Changed here only`, or there is nothing to say.
 *
 * While it says `unsaved`, the page asks before it is left — the browser's own question, so a reload, closing
 * the tab and a link are one rule, held here and not at any of them. Only a page with Save asks: where nothing
 * can be kept there is no better answer than leaving.
 *
 * @param {Element|null} corner - the chrome corner (holds `[data-edit-save]` / `[data-edit-status]`)
 * @param {{getSource:() => string, pristineHtml?:string|null}} ctx - the current text, and the vessel snapshot
 * @returns {{onEdit:() => void}} the hook for the edit loop's onChange
 */
function wireEditStatus(corner, { getSource, pristineHtml = null }) {
  const btn = pristineHtml == null ? null : corner?.querySelector('[data-edit-save]') ?? null;
  // `returnValue` is the form Chrome and Edge before 119 need; the rest read `preventDefault`.
  const askBeforeLeaving = (e) => { e.preventDefault(); e.returnValue = true; };
  const ownText = getSource();           // what this page's own file holds, unless a save replaced it
  let written = ownText;                 // the text last written: at first, the page's own
  let whereWritten = btn ? SAVE_STATUS.unchanged : SAVE_STATUS.nothing;
  const setStatus = () => {
    const differs = getSource() !== written;
    if (!differs) sayStatus(corner, whereWritten);
    else sayStatus(corner, btn ? SAVE_STATUS.unsaved : SAVE_STATUS.here);
    if (!btn) return;
    if (differs) window.addEventListener('beforeunload', askBeforeLeaving);
    else window.removeEventListener('beforeunload', askBeforeLeaving);
  };
  setStatus();
  if (!btn) return { onEdit: setStatus };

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
  return { onEdit: setStatus };
}

const paneOf = (region, name) => region.querySelector(`[data-edit-pane="${name}"]`);
const editError = (err) => `<p class="enscribe-edit-error">live edit error: ${String((err && err.message) || err).replace(/</g, '&lt;')}</p>`;

/**
 * Edit an ARTICLE that stands in `region` (#216, #718) — a standalone article, or a page of a live website:
 * one editable source, one rendered unit. The page's own nodes move into the editor's frame as they stand, so
 * nothing is drawn again and the reader's place holds; then the editor is mounted beside them. Each edit
 * (debounced) renders the whole article again by `render`, the render reading uses, into the page's pane.
 *
 * @param {object} o
 * @param {Element} o.region - the element whose content is the page
 * @param {string} o.source - the article's source
 * @param {(source: string) => string} o.render - the reading render of a source
 * @param {(pane: Element) => void} o.showAssets - show the pane's files as reading does (carried, or page-relative)
 * @param {object} o.editor - the editor adapter
 * @param {number} o.debounceMs
 * @param {Element|null} o.corner - where Save and the status stand
 * @param {string|null} [o.pristineHtml] - a one-file page's own file, which gives it Save
 * @param {object} o.documentTier - what wireDocumentTier needs besides the source
 * @returns {{ teardown: () => void }}
 */
function editArticle({ region, source, render, showAssets, editor, debounceMs, corner, pristineHtml = null, documentTier }) {
  let current = source;
  const page = [...region.childNodes];
  region.insertAdjacentHTML('beforeend', buildEditFrame());
  paneOf(region, 'preview').append(...page);
  const status = wireEditStatus(corner, { getSource: () => current, pristineHtml });
  // Render into the page's pane alone, and run the scripts the page carries (innerHTML does not), so its
  // rails spy exactly as when read. always-renders: a mid-edit error shows in the pane, never breaking the loop.
  const updatePreview = debounce(() => {
    const pane = paneOf(region, 'preview');
    if (!pane) return;
    try { pane.innerHTML = render(current); } catch (err) { pane.innerHTML = editError(err); return; }
    showAssets(pane);
    executeAssets(pane).catch(() => {});
  }, debounceMs);
  const handle = editor.mount(paneOf(region, 'source'), {
    value: current,
    onChange: (next) => { current = next; status.onEdit(); updatePreview(); },
  });
  // #430: the document tier (theme picker + variant) rewrites the <config> and pushes it into the source pane
  // via setValue — which fires the same onChange above, so there is one source of truth. Guarded: setValue is
  // an optional adapter capability, so a host-supplied editor without it has the reader tier only.
  if (handle && typeof handle.setValue === 'function') {
    wireDocumentTier({ ...documentTier, getSource: () => current, setSource: (next) => handle.setValue(next) });
  }
  return {
    // Cancel-first (else this page's pending render fires into the next page's pane), then destroy the adapter.
    teardown() {
      updatePreview.cancel();
      if (handle && typeof handle.destroy === 'function') { try { handle.destroy(); } catch { /* adapter destroy is best-effort */ } }
    },
  };
}

/**
 * The edit loop (#203). Given the fetched master + children, stand up the incremental
 * rebuilder over an in-memory source map and take over the rendering of the book: each
 * chapter view stands in the editor's frame; a debounced edit re-parses only that chapter
 * (rebuilder), re-runs the cheap global pass, and re-renders ONLY the current chapter's
 * preview pane. Other chapters re-render with fresh numbers when navigated to (each
 * navigation renders from the current model — no stale cache). The source map lives in
 * memory; nothing is written back. The router is the mount's (a standalone book's, or the website's):
 * it calls `route()` when the address changed, and `teardown()` when it leaves the book. The loop tells
 * the control what each view can do (#718).
 *
 * The engine owns everything except the editing surface itself: the `editor` adapter only
 * turns a mount element into an editor (`mount(el, {value, onChange}) → {destroy?()}`),
 * keeping CodeMirror (a browser-only dependency) out of the engine and out of jsdom — the
 * gate drives this loop through a fake adapter.
 */
function mountEditLoop({ root, proc, masterSource, childSrcs, loadedFile, editor, debounceMs, control, pageSlug = null, pageSrcDir = null, masterName = '' }) {
  const loaded = loadedFile.data[ENSCRIBE_LOADED_SOURCES] || {};
  // The editable in-memory source map (structure children), seeded from the fetched sources.
  const sources = new Map();
  for (const src of childSrcs) sources.set(src, readPreloadedChild(loaded, src));

  // #620: a file the book names below a chapter (a section file, an include, at any depth) is read as
  // read mode reads it — from the fetched sources — so the preview shows its text (or the same box).
  const rebuilder = createIncrementalRebuilder({
    masterSource, sources, proc, loadedSources: loaded, pageSlug, masterName,
    readFallback: (src) => readPreloadedChild(loaded, src),
  });
  let { model, file } = rebuilder.rebuild();   // the initial (full) build
  let ctx = { proc, file };

  // Chapter index → its source filename. Document-order correlation: the master's `src`
  // children, in order, line up 1:1 with the reading-order chapters (one chapter file per
  // book-part). If they don't (an unusual master), the editor degrades to a read-only notice.
  const mappable = childSrcs.length === model.parts.length;
  const srcForIndex = (idx) => (mappable ? childSrcs[idx] : null);

  let editorHandle = null;     // the live adapter handle for the mounted chapter
  let currentKey = null;       // 'cover' | chapter index
  let currentIndex = -1;       // chapter index when on a chapter view, else -1

  const destroyEditor = () => {
    if (editorHandle && typeof editorHandle.destroy === 'function') {
      try { editorHandle.destroy(); } catch { /* adapter teardown is best-effort */ }
    }
    editorHandle = null;
  };

  // Re-render ONLY the current chapter's preview pane (leave the editor intact). Run the
  // page-embedded interactivity (scrollspy / on-this-page) so the preview's rail spies like read mode.
  const runPreviewAssets = () => {
    const pane = root.querySelector('[data-edit-pane="preview"]');
    if (pane) { resolveWebsitePageAssets(pane, pageSrcDir); executeAssets(pane).catch(() => {}); }  // #352: page-relative figures in a website book-page edit preview (pageSrcDir is null for a standalone book → no-op)
  };
  const updatePreview = () => {
    if (currentKey === 'cover' || currentIndex < 0) return;
    const pane = root.querySelector('[data-edit-pane="preview"]');
    if (pane) { pane.innerHTML = renderLiveChapterPreviewBody(model, currentIndex, ctx); runPreviewAssets(); }
  };

  const rebuildAndPreview = () => {
    try {
      const next = rebuilder.rebuild();
      model = next.model;
      ctx = { proc, file: next.file };
    } catch (err) {
      // always-renders: keep the loop alive; surface the error in the preview pane.
      const pane = paneOf(root, 'preview');
      if (pane) pane.innerHTML = editError(err);
      return;
    }
    updatePreview();
  };
  const debouncedRebuild = debounce(rebuildAndPreview, debounceMs);

  // The adapter calls this on every edit; swap the source in synchronously (so a fast
  // navigation still sees the edit) and debounce the (re-parse + global pass + re-render).
  const onEditorChange = (newSource) => {
    const src = srcForIndex(currentIndex);
    if (src == null) return;
    sources.set(src, newSource);
    status.onEdit();
    debouncedRebuild();
  };
  // The book is changed when any of its files is.
  const status = wireEditStatus(control?.corner ?? null, { getSource: () => [...sources.values()].join('\0') });

  const renderChapterAt = (idx) => {
    debouncedRebuild.cancel();
    destroyEditor();
    currentIndex = idx;
    currentKey = idx;
    root.innerHTML = renderLiveChapterEditView(model, idx, ctx);
    runPreviewAssets();
    const mountEl = root.querySelector('[data-edit-pane="source"]');
    const src = srcForIndex(idx);
    if (mountEl && src != null) {
      editorHandle = editor.mount(mountEl, { value: sources.get(src) ?? '', onChange: onEditorChange });
    } else if (mountEl) {
      mountEl.textContent = 'No editable source is mapped to this chapter (the master’s src children and the chapters are not 1:1).';
    }
    control?.show({ can: 'edit' });
  };

  const renderCover = () => {
    debouncedRebuild.cancel();
    destroyEditor();
    currentIndex = -1;
    currentKey = 'cover';
    // #462: the cover is a read view even while editing (its front-loose figures / mermaid
    // must activate); swap-and-execute rather than a raw innerHTML that leaves them inert.
    swapLiveContent(root, renderLiveCoverView(model, ctx), { pageSrcDir });
    control?.show({ can: 'none' });
  };

  const route = () => {
    const { chapter, hash } = currentRoute();
    const dest = resolveRoute(chapter, hash, model);
    if (dest == null) {
      // #404 point 3: unknown ?chapter= → the graceful not-found view (see the read router).
      debouncedRebuild.cancel();
      destroyEditor();
      currentIndex = -1;
      currentKey = 'not-found';
      root.innerHTML = notFoundViewHtml(`chapter "${String(chapter)}"`, '?');
      control?.show({ can: 'none' });
      return;
    }
    if (dest.cover) {
      if (currentKey !== 'cover') renderCover();
    } else if (currentKey !== dest.index) {
      renderChapterAt(dest.index);
    }
    // #404: cover-owned anchors (front-region content) scroll too.
    if (dest.anchor && typeof document !== 'undefined') {
      const anchorEl = document.getElementById(dest.anchor);
      if (anchorEl && typeof anchorEl.scrollIntoView === 'function') anchorEl.scrollIntoView();
    }
  };

  const teardown = () => { debouncedRebuild.cancel(); destroyEditor(); };
  // The chapter is rendered again, into the editor's frame: keep the reader's place in it.
  const scroller = typeof document !== 'undefined' ? document.scrollingElement : null;
  const at = scroller?.scrollTop ?? 0;
  route();
  if (scroller) scroller.scrollTop = at;
  return { route, teardown };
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
  const { editor, editorFactory, edit, editDebounceMs, pristineHtml = null, masterName = '', loadSource, files = null, ...pipelineOptions } = options;
  const root = typeof target === 'string' ? document.querySelector(target) : target;
  if (!root) {
    throw new Error(`mountLiveArticle: target not found: ${String(target)}`);
  }
  const { html, loaded } = await readMaster(source, { ...pipelineOptions, masterName, loadSource });
  // #462: swap AND activate — read mode formerly assigned innerHTML and returned, leaving
  // every injected script (hover previews, mermaid) dead.
  swapLiveContent(root, html, { files });

  const control = standaloneControl({ editor, editorFactory, edit }, true);
  if (!control) return root;
  const proc = getPipeline(pipelineOptions);
  // The reading render of an edited source, from the files in hand: byte-identical to readMaster's. It mirrors
  // its top-level structural branch: a multi-file article (a `<section src>` entry) ASSEMBLES its in-memory
  // children first; a single-file article renders the source DIRECTLY — NOT through the assembler — so deferred
  // placement markers (`<toc>` / `<endnotes>` / `<bibliography>`) survive exactly as reading leaves them (the
  // assembler drops them). A fresh run file each render (the numbering registry must not carry over).
  // #426: a fenced src-form in the buffer is literal text and takes the direct branch, so typing a documentation
  // example never flips a single-file article onto the assembly path.
  const render = (src) => {
    const file = { data: { [ENSCRIBE_LOADED_SOURCES]: loaded } };
    const parsed = proc.parse(src);
    let masterServed = false;
    const tree = hasMasterSrcEntries(parsed)
      ? assembleMasterDocument({
          source: src,
          parse: (t) => { if (!masterServed && t === src) { masterServed = true; return parsed; } return proc.parse(t); },
          resolve: (rel) => rel,
          readFile: (name) => readPreloadedChild(loaded, name),
          warn: () => {},
          selfSrc: masterName,   // #630: the master's own name heads the include chain, as in readMaster
        })
      : parsed;
    return String(proc.stringify(proc.runSync(tree, file), file));
  };
  await control.show({
    can: 'side',
    begin: (adapter) => {
      editArticle({
        region: root, source, render, editor: adapter, debounceMs: editDebounceMs ?? 250,
        showAssets: (pane) => { if (files) showCarriedFiles(pane, files); },   // #626: a one-file page shows its carried pictures
        corner: control.corner, pristineHtml, documentTier: { proc },
      });
    },
  });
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
    throw new Error(`${who}: could not fetch master "${url}": HTTP ${res.status}${res.statusText ? ' ' + res.statusText : ''}`);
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
  // path, an in-page `#anchor`, a `?page=` route/ref query, or an unresolved `@id` is left exactly as
  // authored. Covers EVERY page-relative content reference the copy side (pageDirAssets) moves per-folder —
  // a figure `<img src>`, a `<source src>`, a local `<a href>` download, an inline-SVG `<image>/<use href>`
  // — so the live content matches the static per-page-dir layout (#352). `?`/`#` are skipped so a content
  // cross-page `<ref>` (`?page=owner#x`) and an in-page anchor stay base-agnostic (never a document `<base>`).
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
 * @param {{ pageSrcDir?: string|null }} [opts]
 */
function swapLiveContent(region, html, { pageSrcDir = null, files = null } = {}) {
  region.innerHTML = html;
  if (pageSrcDir != null) resolveWebsitePageAssets(region, pageSrcDir);
  if (files) showCarriedFiles(region, files);
  executeAssets(region).catch(() => {});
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
      throw new Error(`"${src}" is not in this page`);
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
 * With an `editorFactory` a page has the one control (#718): it opens in View, and the factory is called at the
 * first press that needs the editor, so a reader who never edits never loads it. Without one it is read-only.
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
 * (base-relative) and numbered in its OWN native scope, merged into ONE site cross-ref registry — a book
 * page keeps BOOK numbering ("figure 2.1"), an article its own — so a cross-page `<ref>` resolves to the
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
    const masterUrl = baseUrl ? new URL(masterPath, baseUrl) : undefined;
    const src = await fetchSourceText(masterPath, baseUrl);
    const isBook = classifyDocType(proc.parse(src)).type === 'book';
    // A book page's chapter children are fetched up front; we cache the LOADED child sources (not an
    // assembled tree) and re-assemble a FRESH tree per use — runSync mutates the tree in place, and the
    // book is numbered TWICE (Phase 1 native, then Phase 2 over the seed), so a shared tree would bake
    // Phase 1's results (incl. unresolved cross-page refs) into Phase 2. Same as the static build, which
    // re-reads + re-assembles per phase. The children load MASTER-RELATIVE (the loadSource seam).
    // #424: fetch-assemble for ANY src-bearing page (a book's chapter children, or an
    // article page carrying <include>/src entries — every file its assembly reads is
    // fetched by loadAndAssembleMaster, #633). A book keeps only the loaded map (it re-assembles a fresh
    // tree per phase); an ARTICLE page keeps the assembled tree itself and rides the
    // same tree seam the interstitial/inline pages use (static parity, #404 marker 7).
    let loaded = null;
    let assembled = null;
    let named = null;
    const srcTree = proc.parse(src);   // #426: one parse — the structural gate, and the first pass's master
    if (hasMasterSrcEntries(srcTree)) {
      // #630: the page master's own name in its own folder heads the include chain (its children
      // are named relative to that folder), as the static build's `basename(sourcePath)` does.
      const r = await loadAndAssembleMaster(proc, src,
        (childSrc) => fetchSourceText(childSrc, masterUrl), pageMasterName(p.src), srcTree);
      loaded = r.loaded;
      named = r.named;   // #633: the files the page master names itself (a book page's chapter files)
      if (!isBook) assembled = r.assemble();   // a fresh tree: the site's own pass runs it
    }
    return { p, src, isBook, loaded, assembled, named };
  })().catch((err) => {
    // #405: a page that cannot be loaded is said; the rest of the site mounts.
    console.warn(`[enscribe] website page "${p.slug ?? p.src}" failed to load: ${err.message} — the rest of the site mounts; this page shows the failed-page view`);
    return { p, error: err.message };
  })));
  // Assemble a book master to a FRESH pre-runSync tree from its cached (pre-fetched) children — re-parse
  // only, no re-fetch. resolve is identity (the loaded map is keyed by the raw child src).
  const assembleBookTree = (src, loaded, pageSrc) => assembleMasterDocument({
    source: src, parse: (s) => proc.parse(s), resolve: (rel) => rel,
    readFile: (s) => readPreloadedChild(loaded, s), warn: () => {},
    selfSrc: pageMasterName(pageSrc),   // #630
  });

  // SLUG IDENTITY (#318): the live path now holds each page's source, so resolvePageSlug reads its
  // `<meta slug>` / `<meta title>` (tiers 1-2), not just the nav title (tier 3) the nav-model pass saw.
  // Remap the nav model's page.slug to the resolved identity (so the chrome links AND the router key on the
  // same slug), exactly as the static build does; collisions always-render (allocatePageSlug).
  const dirOfSrc = (s) => { const i = String(s).lastIndexOf('/'); return i < 0 ? '' : String(s).slice(0, i); };
  const loadedBySrc = new Map();               // a book page's src → its cached (pre-fetched) child sources
  const namedBySrc = new Map();                // a book page's src → the files its master names itself (#633)
  const usedSlugs = new Set();
  const pageData = fetched.map(({ p, src, isBook, loaded, assembled, named, error, inline }) => {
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
    if (named) namedBySrc.set(p.src, named);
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
  // and MERGE one site cross-ref registry + the read-through seed: the SAME browser-pure composition core the
  // static build calls (master-document/compose-site.js, #324 step 1). The book branch's assembleAndNumber
  // re-assembles a fresh tree from the cached children (the fetch-based reader where the static caller fs-reads).
  const { idToOwner, seedRegistry } = composeSiteRegistry({
    pages: pageData.filter((pd) => !pd.isError),
    destPrefixOf: () => '',                    // the live owner→URL is the owner KEY (?page=slug), not a path prefix
    buildPipeline: (opts) => getPipeline({ ...pipelineOptions, ...opts }),
    assembleAndNumber: ({ source, sourcePath, pipeOpts, trailingBody }) => {
      const loaded = loadedBySrc.get(sourcePath);
      const f = { data: { [ENSCRIBE_LOADED_SOURCES]: loaded } };       // carry the book's loaded library/table sources
      const bt = assembleBookTree(source, loaded, sourcePath);
      bt.children = spliceBookInterstitial(bt.children, trailingBody);  // #433: interstitial → last chapter (Phase 1 id-harvest)
      return { numbered: getPipeline({ ...pipelineOptions, ...pipeOpts }).runSync(bt, f), file: f };
    },
    warn: (m) => { if (typeof console !== 'undefined' && console.warn) console.warn(`enscribe website: ${m}`); },
  });
  const firstSlug = pageData[0]?.slug ?? null;
  const pageBySlug = new Map(pageData.map((pd) => [pd.slug, pd]));

  // The live cross-page REF resolver (#318 refs; slug-LINKS are a follow-on slice). A `<ref>`'s owner key →
  // the target's PAGE route: a ref whose owner is ANOTHER page becomes `?page=slug[&chapter=stem]#anchor`;
  // an intra-page / same-book-chapter ref stays a bare `#anchor` (live-book's own cross-chapter rewrite
  // handles same-book chapter switches; the in-chapter ones scroll). The owner key for a book chapter is
  // `slug::<stem>.html` (compose-site.js) — so a cross-page ref to a BOOK section carries the owning
  // CHAPTER too (chapter-as-page: the target book's router reads `?chapter=`, the hash is purely the
  // section). An article owner is a bare `slug` (no `::`); a book COVER owner is `slug::index.html` (no
  // chapter). Reuses rewriteCrossPageHrefs (the SAME browser-safe string rewriter the static build uses).
  const pageSlugOfOwner = (owner) => String(owner).split('::')[0];
  // owner → the cross-page route TAIL after the slug: `&chapter=<stem>` for a book chapter, '' otherwise.
  const chapterQueryOfOwner = (owner) => {
    const fname = String(owner).split('::')[1];
    if (!fname || fname === 'index.html') return '';
    return `&chapter=${fname.replace(/\.html$/, '')}`;
  };
  const resolveRefs = (html, thisSlug) => rewriteCrossPageHrefs(html, null, {
    ownerOf: (anchor) => { const o = idToOwner.get(anchor); return o != null && pageSlugOfOwner(o) !== thisSlug ? o : null; },
    hrefFor: (owner, anchor) => `?page=${pageSlugOfOwner(owner)}${chapterQueryOfOwner(owner)}#${anchor}`,
  });
  // The authored `<a {slug}>` LINK resolver (#318) — injected on each page's file.data so the engine resolves
  // the `<a data-page-slug>` markers IN-TREE at render time (resolvePageSlugLinksInTree), the SAME mechanism
  // the static build uses. Only the URL scheme differs (the `?page=` route vs the static `.html` path,
  // website.md): a resolvable slug → `?page=slug` (+ the target's title when the authored label is empty); a
  // missing slug → DEGRADE (the engine drops the href + flags `ref-error`, the label stays) with a console
  // warning; a derived (un-pinned) slug → warn. NO parse5 — the same browser-safety the ref rewriter keeps.
  const warnLink = (m) => { if (typeof console !== 'undefined' && console.warn) console.warn(`enscribe website: ${m}`); };
  const makePageLinkResolver = (currentSlug) => (slug, { empty }) => {
    const pd = pageBySlug.get(slug);
    if (!pd) {
      warnLink(`"${currentSlug}": <a ${slug}> → no page has slug "${slug}" — link rendered inert (always-renders)`);
      return { broken: true, label: empty ? slug : undefined };
    }
    if (pd.isDerived) warnLink(`"${currentSlug}": <a ${slug}> resolves to a DERIVED slug — pin <meta slug="${slug}"> so a title rename does not silently break the link`);
    return { href: `?page=${slug}`, label: empty ? pd.title : undefined };
  };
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
      console.warn(`enscribe website: <footer src> failed to load: ${err.message}`);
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
  const brand = { title: extractDocumentTitle(source) || '', icon: brandIcon, firstSlug };
  // #392 chrome corner (the live SPA): the one control (#718) when the site can be edited, the GitHub mark
  // when the master carries `<config repo=…>`, and the gear. The controls stand in the persistent chrome; each
  // page says what it can do (control.show, below).
  const repoUrl = navFile.data[ENSCRIBE_CONFIG]?.get?.('repo') ?? null;
  root.innerHTML = composeWebsiteShell({
    // #434: the gear also holds the document tier (theme picker + default variant) when the site can be edited.
    // It is hidden until an article page's editor wires it to THAT page's source (wireDocumentTier), and again
    // when the reader leaves the page; a read-only website is reader-tier-only.
    topBar: buildWebsiteTopBar(brand, navModel.entries, buildShellActions({ modes: editable, repoUrl, settings: true, document: editable })),
    sidebar: showSidebar ? buildWebsiteSidebar(navModel.entries) : '',
    footer: footerHtml,
  });
  resetDocumentTier();
  const corner = root.querySelector('.enscribe-shell-actions');
  const control = editable ? createModeControl({ corner, editorFactory, edit, editor }) : null;
  if (root.classList && typeof root.classList.add === 'function') root.classList.add('enscribe-site');
  // The top-bar dropdown opens natively (<details>/<summary>); wire the missing dismissal — close on
  // outside-click + Escape — once for the persistent chrome. Document-level + idempotent, so it stays live
  // across every content swap and never double-binds (the static shell gets the same via WEBSITE_DROPDOWN_JS).
  bindWebsiteNavDismiss();
  bindSettingsPanel();   // #430: the reader-tier gear (settings live on documentElement → survive page swaps)
  const contentRegion = root.querySelector('[data-enscribe-content]');

  // Per-page render (website.md Phase 2, lazy). An ARTICLE page renders its source over a FRESH read-through
  // seed (its own numbering shadows; a cross-page anchor reads the merged registry's NATIVE number), cached
  // (hash-independent). A BOOK page renders as a native book SUB-VIEW (#314): re-number the pre-assembled
  // book over the seed → buildLiveBook → render the chapter/cover the `?chapter=` selects (resolveRoute),
  // each chapter cached. Every content swap re-activates its scripts via swapLiveContent (innerHTML
  // does not run <script>); the HTML string is cached, never the live (script-activated) DOM (#462).
  const articleCache = new Map();              // slug → rendered article HTML (hash-independent)
  let currentBook = null;                      // { pd, model, ctx, chapterCache, currentKey } when the active READ page is a book
  let editing = null;                          // the active page's editor: editArticle's handle, or a book's mountEditLoop

  // The reading render of an article page's tree: over a fresh seed, with the site's links and references.
  const renderPageTree = (pd, tree) => {
    const f = { data: { ...seedRegistry(), [ENSCRIBE_LOADED_SOURCES]: loadedBySrc.get(pd.resolved.sourcePath), [ENSCRIBE_PAGE_LINK_RESOLVER]: makePageLinkResolver(pd.slug) } };
    return resolveRefs(String(proc.stringify(proc.runSync(tree, f), f)), pd.slug);
  };
  // The same render of an EDITED source (#718): with the files the page's assembly read, and the interstitial
  // content its nav entry ends with, so View after a change is what reading would show.
  const renderEditedPage = (pd, source) => {
    const parsed = proc.parse(source);
    const tree = hasMasterSrcEntries(parsed) ? assembleBookTree(source, loadedBySrc.get(pd.resolved.sourcePath) ?? {}, pd.resolved.sourcePath) : parsed;
    if (pd.trailing) tree.children.push(...structuredClone(pd.trailing));
    return renderPageTree(pd, tree);
  };

  const renderArticleInto = (pd) => {
    if (!articleCache.has(pd.slug)) articleCache.set(pd.slug, renderPageTree(pd, pd.tree ?? proc.parse(pd.source))); // #404 marker 7: the interstitial-spliced tree, when present
    // #462: swap AND activate on EVERY visit. Formerly a per-slug `executed` Set ran
    // executeAssets only on the FIRST visit — but innerHTML re-creates fresh (inert) script
    // nodes on every revisit, so the second visit showed dead scripts (raw mermaid, no hover
    // previews). Re-activating is correct: the prior visit's DOM is gone. #352 asset rebase
    // rides inside the helper.
    swapLiveContent(contentRegion, articleCache.get(pd.slug), { pageSrcDir: pd.resolved.sourcePath });
    // No shell on-this-page rail (maintainer decision): the article owns its layout. A `<config toc>`
    // article renders its OWN contents rail inside the content (exactly as the static site does); a
    // no-config-toc article has no ToC. The shell renders only the nav bar + this content slot.
    if (!control) return undefined;
    // A page written inside the main file has no source of its own to show (#718).
    return control.show(pd.inline ? { can: 'none' } : {
      can: 'side',
      begin: (editor) => {
        editing = editArticle({
          region: contentRegion, source: pd.source, render: (source) => renderEditedPage(pd, source), editor, debounceMs, corner,
          showAssets: (pane) => resolveWebsitePageAssets(pane, pd.resolved.sourcePath),   // #352: figures resolve page-relative here too
          // #443: the preview reflects the page's own variant pin, else the site's default, on the root: leak-free,
          // because leaving the page resets it (leavePage). The picker writes this page's `<config theme-variant>`;
          // reading continues to honor the MASTER's variant site-wide.
          documentTier: { proc, stampRoot: true, readModeDefault: masterConfigMap?.get?.('theme-variant') },
        });
      },
    });
  };

  // Render the chapter/cover the CURRENT `?chapter=` selects for the active book page; the `#hash` is the
  // section anchor to scroll to. A new chapter swaps the content + executes its assets; the section anchor
  // scrolls once mounted. The book carries its OWN layout (chapter rail + reading column + on-this-page)
  // inside the content slot — the shell adds none.
  const renderBookChapter = () => {
    const b = currentBook;
    let shown;
    const { chapter, hash } = currentRoute();
    const dest = resolveRoute(chapter, hash, b.model);
    if (dest == null) {
      // #404 point 3: an unknown ?chapter= stem on a book page shows the graceful not-found
      // view — the OLD behavior silently fell back to the cover (the exact misrouting the
      // #404 investigation named). Home = this book page's own route.
      contentRegion.innerHTML = notFoundViewHtml(`chapter "${String(chapter)}"`, `?page=${b.pd.slug}`);
      b.currentKey = 'not-found';
      return control?.show({ can: 'none' });
    }
    const key = dest.cover ? 'cover' : dest.index;
    if (key !== b.currentKey) {
      if (!b.chapterCache.has(key)) {
        const view = key === 'cover' ? renderLiveCoverView(b.model, b.ctx) : renderLiveChapterView(b.model, key, b.ctx);
        b.chapterCache.set(key, resolveRefs(view, b.pd.slug));
      }
      // #462: this book-chapter path already swap-and-executed on every swap (the correct
      // shape); routed through the shared helper so the rule lives in one place.
      swapLiveContent(contentRegion, b.chapterCache.get(key), { pageSrcDir: b.pd.resolved.sourcePath });
      b.currentKey = key;
      shown = control?.show(key === 'cover' ? { can: 'none' } : { can: 'edit', begin: (editor) => { editing = editBook(b.pd, editor); } });
    }
    if (dest && dest.anchor && typeof document !== 'undefined') {
      const el = document.getElementById(dest.anchor);
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView();
    }
    return shown;
  };
  // A book page edits PER-CHAPTER, by the SAME machinery the standalone book mount uses: from its first press of
  // Edit the loop renders the book, and THIS website's router drives it (route(), below). The book's chapter
  // sources were pre-fetched into loadedBySrc. It is rendered STANDALONE (its own registry), so a cross-page ref
  // to ANOTHER page stays unresolved while editing (website.md).
  const editBook = (pd, editor) => mountEditLoop({
    root: contentRegion, proc, masterSource: pd.source,
    childSrcs: namedBySrc.get(pd.resolved.sourcePath) || [],   // #633: as its assembly read them
    loadedFile: { data: { [ENSCRIBE_LOADED_SOURCES]: loadedBySrc.get(pd.resolved.sourcePath) || {} } },
    editor, debounceMs, control, pageSlug: pd.slug, pageSrcDir: pd.resolved.sourcePath,
    masterName: pageMasterName(pd.resolved.sourcePath),   // #630
  });

  const renderPageInto = (pd) => {
    if (pd.isBook) {
      const loaded = loadedBySrc.get(pd.resolved.sourcePath);
      // Re-assemble + re-number the book over the read-through SEED (so its OUTBOUND cross-page `<ref>`s
      // resolve to the target's native number) on a FRESH tree (not Phase 1's). loaded sources + the seed +
      // the authored `<a {slug}>` resolver (#318), which the per-chapter stringify resolves in-tree.
      const f = { data: { [ENSCRIBE_LOADED_SOURCES]: loaded, ...seedRegistry(), [ENSCRIBE_PAGE_LINK_RESOLVER]: makePageLinkResolver(pd.slug) } };
      // pageSlug = pd.slug → the book sub-view's rail/route hrefs are fully-qualified `?page=<slug>&chapter=…`
      // (copyable section deep-links), and its cross-chapter refs route within the page.
      const btree = assembleBookTree(pd.source, loaded, pd.resolved.sourcePath);
      btree.children = spliceBookInterstitial(btree.children, pd.bookTrailing);  // #433: interstitial → last chapter (same splice Phase 1 harvested)
      currentBook = { pd, model: buildLiveBook({ numbered: proc.runSync(btree, f), file: f, pageSlug: pd.slug }), ctx: { proc, file: f }, chapterCache: new Map(), currentKey: null };
      // #420: the website book view composes the same body as a standalone book (arrows,
      // rail, back-to-top markup) but this mount never injected the conditional book-nav
      // CSS — the standalone mount's injectBookNavStyles call has a website counterpart
      // here. Idempotent-update: navigating between books with different nav configs
      // refreshes the one style element.
      injectBookNavStyles(currentBook.model.bookNav);
      return renderBookChapter();
    }
    currentBook = null;
    return renderArticleInto(pd);
  };

  // Leave the page shown: tear its editor down before another page (or a not-found) is shown, and take back what
  // it put into the persistent chrome — its settings, its variant pin (#443) and its status.
  const leavePage = () => {
    if (!editing) return;
    editing.teardown();
    editing = null;
    resetDocumentTier();
    stampRootVariant(masterConfigMap?.get?.('theme-variant'));
    sayStatus(corner, SAVE_STATUS.nothing);
  };

  const scrollToHash = () => {
    const anchor = ((typeof location !== 'undefined' && location.hash) || '').replace(/^#/, '');
    if (anchor && typeof document !== 'undefined') {
      const a = document.getElementById(anchor);
      if (a && typeof a.scrollIntoView === 'function') { a.scrollIntoView(); return; }
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') window.scrollTo(0, 0);
  };

  let currentSlug = null;
  const route = () => {
    const dest = resolvePage((typeof location !== 'undefined' && location.search) || '');
    const { slug } = dest;
    let shown;                                                     // resolves once the page is in its mode (#718)
    if (slug !== currentSlug) {
      leavePage();
      currentBook = null;                                          // leaving any prior page (book or article)
      const pd = pageBySlug.get(slug);
      if (dest.notFound || slug == null || pd?.isError) {
        // Nothing of the reader's to show, so nothing to edit: the not-found view; an empty site; #405: the page
        // exists but failed to load — the graceful failed-page view, this page only.
        contentRegion.innerHTML = dest.notFound ? renderNotFoundView(slug, { firstSlug })
          : slug == null ? ''
            : pageErrorViewHtml(slug, pd.errorReason, firstSlug ? `?page=${firstSlug}` : '');
        shown = control?.show({ can: 'none' });
      } else {
        // Render the page NATIVELY — an article as an article, a book as a book sub-view (#314). The
        // render helpers own executeAssets + the page's own layout (a book carries its own rail), and tell the
        // control what the page can do, which opens the editor on it when the reader is editing.
        shown = renderPageInto(pd);
      }
      currentSlug = slug;
      // move aria-current to the active page in the (persistent) chrome — no rebuild.
      setActivePage(root, dest.notFound ? null : slug);
    } else if (currentBook && editing) {
      // SAME book page, its editor open: the `?chapter=`/`#section` changed → the edit loop renders the chapter
      // from the sources it keeps; we just drive its router.
      editing.route();
    } else if (currentBook) {
      // SAME book page: the `?chapter=` and/or `#section` changed → switch chapter / scroll (the
      // book sub-view's own routing reads both from the URL).
      shown = renderBookChapter();
    }
    // An ARTICLE `?page=…#anchor` deep-link scrolls here (after mount); a BOOK page scrolls to its section
    // anchor inside its own router (renderBookChapter / the edit loop) once the chapter mounts.
    if (!currentBook) scrollToHash();
    return shown;
  };

  // The rider: a dropdown item is a `?page=` link INSIDE the open `<details>` panel, so the outside-click /
  // Escape dismissal (bindWebsiteNavDismiss) correctly does NOT fire on it — close any open nav dropdown
  // after a route nav so picking an item navigates AND closes the panel. (Static is moot: a full reload
  // resets the dropdown.) Single dismissal action, shared by every query-nav click via bindRouteNav.
  const closeOpenDropdowns = () => {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('details.enscribe-site-dropdown[open]').forEach((d) => d.removeAttribute('open'));
  };

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('popstate', route);   // back/forward — pushState does NOT fire popstate
    // hashchange drives the book sub-view's in-page section scroll (a `#anchor` inside a book page) AND an
    // article's `#anchor` deep-link scroll; route() is a no-op when neither applies.
    window.addEventListener('hashchange', route);
    // Delegated internal nav: any `?…` route link (a `?page=` page link, a `?page=…&chapter=…` chapter route,
    // a cross-page/cross-chapter ref) → pushState (preserving &edit) + route. The shared bindRouteNav owns the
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
  const { edit: asked, editorFactory, editDebounceMs, masterName, files = null, ...pipelineOptions } = options;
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
  const carried = files ? { files, loadSource: carriedFilesReader(files) } : {};
  // #392: standalone shells (article/book — no top bar) get the FLOATING chrome corner (the website type
  // renders the corner inside its own top bar instead). #430: first honor the document's <config
  // theme-variant> default on the root (the live variant-drop fix) so the corner's bindSettingsPanel captures
  // it as the document default the reader tier falls back to.
  if (type !== 'website') {
    applyDocumentThemeVariant(readMasterConfig(proc, source));
    // #452: a live standalone BOOK loses its `<config theme>` at the renderChapter/extractBookPart seam, so
    // inject the token theme into the head here (the static separate-pages book does the same in pageShell).
    // Article-only surfaces keep their theme from their own render, so this is scoped to the book.
    if (type === 'book') applyDocumentTheme(readMasterConfig(proc, source));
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
