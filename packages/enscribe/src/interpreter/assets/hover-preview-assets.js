// Hover-preview assets — Node (server/build) variant: every byte the hover previews need.
//
// enscribe's own hover-preview CSS/JS are LOCAL assets (no CDN counterpart),
// unlike Tippy/Popper (third-party, CDN-served). So even hoverPreviewMode:'link'
// must inline these two files: 'link' only moves the third-party libraries to a
// CDN; there is nowhere to link enscribe's own hover styles/script from.
// hoverPreviewMode:'inline' puts Tippy and Popper in the page as well.
//
// Both modes must work in a browser too: 'link' is the browser façade's default, and
// a page built to need no network (`enscribe build --assets inlined`) asks for
// 'inline' (#690). To keep the bundle browser-safe, package.json's "browser" field
// swaps this module for ./hover-preview-assets.browser.js, whose getters return
// strings put in at build time (tsup `define`; see tsup.config.js, which reads them
// through THIS module, so the two variants cannot hold different bytes).
// Same getter API on both sides, so index.js imports one name and stays agnostic.
//
// This is core.md's sanctioned "bundled-asset alternative" for a
// server-only path (Phase 14 Slice 1). The .css/.js live in this same directory
// (src/assets/), so they are read as siblings here and imported as siblings in
// the browser variant.

// Node built-ins for the server/build path. This module is swapped out of the
// browser bundle entirely (package.json "browser" field → the .browser.js
// variant), so these never reach the bundle; tsup also aliases both the node: and
// bare forms to a throwing stub for any module that does. See tsup.config.js.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createLazyAsset } from '../lib/lazy-asset.js';
import { EXHIBIT_LABELS } from '../lib/frameable.js';

// Deferred into an accessor (not computed at module load) so this file's mere
// import is side-effect-free; the fs read happens only when a document actually
// contains notes/cross-references/citations and hover assets are requested.
const assetsDir = createLazyAsset(() => dirname(fileURLToPath(import.meta.url)));

export const getHoverPreviewCss = createLazyAsset(() => readFileSync(join(assetsDir(), 'hover-preview.css'), 'utf8'));

// The script runs in the reader's browser, which cannot import: the exhibits' label elements (frameable.js
// EXHIBIT_LABELS) are filled in here, where it is read, so the page and the browser bundle (tsup.config.js reads it
// through this getter) hold the same names. A script with no place for them is an error, not a script with none.
const LABELS_PLACE = '/* EXHIBIT_LABELS */ []';
export const getHoverPreviewJs = createLazyAsset(() => {
  const js = readFileSync(join(assetsDir(), 'hover-preview.js'), 'utf8');
  if (js.split(LABELS_PLACE).length !== 2) throw new Error(`hover-preview.js: no single "${LABELS_PLACE}" to fill with the exhibits' label elements`);
  return js.replace(LABELS_PLACE, JSON.stringify(EXHIBIT_LABELS));
});

// Third-party, from their installed packages. Source-map comments are taken out: a page that carries the
// script has no map beside it, and the browser would report a missing file.
const tippyDist = createLazyAsset(() => dirname(fileURLToPath(import.meta.resolve('tippy.js'))));
const popperDist = createLazyAsset(() => join(dirname(fileURLToPath(import.meta.resolve('@popperjs/core'))), '..', 'umd'));
const withoutSourceMap = (js) => js.replace(/\/\/# sourceMappingURL=.*$/m, '');

export const getTippyCss = createLazyAsset(() => readFileSync(join(tippyDist(), 'tippy.css'), 'utf8'));

export const getTippyLightBorderCss = createLazyAsset(() => readFileSync(join(tippyDist(), '..', 'themes', 'light-border.css'), 'utf8'));

export const getPopperJs = createLazyAsset(() => withoutSourceMap(readFileSync(join(popperDist(), 'popper.min.js'), 'utf8')));

export const getTippyJs = createLazyAsset(() => withoutSourceMap(readFileSync(join(tippyDist(), 'tippy.umd.min.js'), 'utf8')));
