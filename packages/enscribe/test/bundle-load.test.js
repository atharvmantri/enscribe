// Bundle-load smoke test — proves the built IIFE browser bundle actually LOADS
// in a browser-like context and renders, not merely that it builds.
//
// Why this exists (Phase 14 Slice 1.5): the Slice 1 bundle built and passed its
// byte-level checks but shipped a top-level `__require("fs")` that threw the
// instant the IIFE evaluated — before it could assign `window.enscribe`. So it
// "built" but never ran in a browser, and nothing caught it until a real page
// (the Slice 2 demo) tried to use the global. This test reproduces that exact
// failure mode at test time: it builds the bundle fresh, loads it via a <script>
// in a jsdom document, and asserts the global is usable. A regression — a stray
// un-aliased `node:`/bare built-in, a tsup-config change that re-externalizes a
// builtin — fails here instead of at a user's browser.
//
// It builds the bundle itself (rather than assuming `dist/` is fresh) so it is
// correct whether run via `npm test`, `npm run verify`, or `node test/run.js`
// (engine-bundle.mjs: every test that loads the bundle builds it from its tree).

import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync, existsSync } from 'node:fs';
import { buildEngineFromTree, ENGINE_BUNDLE } from './engine-bundle.mjs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const pkgRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const bundlePath = ENGINE_BUNDLE;
const editorPath = join(pkgRoot, 'dist', 'editor-codemirror.js');

export async function run() {
  // Build fresh so the test reflects current src/ + tsup.config.js.
  buildEngineFromTree('bundle-load');
  assert.ok(existsSync(bundlePath), `bundle-load: expected ${bundlePath} after build`);
  const code = readFileSync(bundlePath, 'utf8');

  // Load it the way a browser does: a <script> in a fresh document. jsdom runs
  // the script synchronously on append; a load-time throw is reported to the
  // virtual console as a jsdomError (and leaves window.enscribe undefined).
  const jsdomErrors = [];
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', (e) => jsdomErrors.push(e));
  const dom = new JSDOM('<!DOCTYPE html><html><head></head><body></body></html>', {
    runScripts: 'dangerously',
    virtualConsole,
  });
  const scriptEl = dom.window.document.createElement('script');
  scriptEl.textContent = code;
  dom.window.document.head.appendChild(scriptEl);

  const enscribe = dom.window.enscribe;
  const errDetail = jsdomErrors
    .map((e) => e.detail?.message || e.detail || e.message || String(e))
    .join('; ');
  assert.ok(
    enscribe && typeof enscribe.render === 'function',
    'bundle-load: window.enscribe.render missing after load — the IIFE threw at ' +
      `evaluation (the Slice 1 failure class)${errDetail ? `: ${errDetail}` : ''}`,
  );
  // The full browser API surface should be present.
  for (const name of ['render', 'renderInto', 'executeAssets']) {
    assert.equal(
      typeof enscribe[name],
      'function',
      `bundle-load: window.enscribe.${name} should be a function`,
    );
  }

  // End-to-end: the pipeline runs inside the bundle. A plain paragraph is the
  // canonical pipeline example (pipeline.md §10.1) and is render-stable.
  const html = enscribe.render('hello world');
  assert.ok(
    html.includes('<p>hello world</p>'),
    `bundle-load: render('hello world') did not produce <p>hello world</p>; got: ${html.slice(0, 160)}`,
  );

  // #430 (C4): a live `<config theme=…>` render must not fs-read in the bundle. getThemeCss used to be
  // an inline fs-reader in index.js; the browser bundle aliased fs to a throwing stub, so ANY non-default
  // theme crashed the client render (`readFileSync is not available in the enscribe browser bundle`).
  // The theme-css.js / .browser.js pair (build-inlined via tsup `define`) fixes it. Prove the theme CSS is
  // injected here — tufte's Palatino serif is a distinctive tell that its bytes rode into the bundle.
  const themedHtml = enscribe.render('<config theme=tufte />\n\n# T\n\nBody.');
  assert.ok(
    themedHtml.includes('Palatino'),
    'bundle-load(theme): render(<config theme=tufte>) did not inject the theme CSS — C4 regression ' +
      `(getThemeCss fs-read reached the bundle again?); got: ${themedHtml.slice(0, 200)}`,
  );

  // #690: the hover previews' library can be inside a page in a browser too. 'inline' read the library
  // from node_modules, so it threw in the bundle, and a page built to work offline linked it from the web.
  // One path, one result: the bundle gives, byte for byte, what Node gives for `enscribe render`.
  const withXref = '<section #sec:a | A>\n\nSee <xref @sec:a>.';
  const inlineHover = { embedResources: false, hoverPreviewMode: 'inline', dslMode: 'live-link' };
  const inBrowser = enscribe.render(withXref, inlineHover);
  assert.equal(inBrowser, String(buildEnscribePipeline(inlineHover).processSync(withXref)),
    "bundle-load(hover): hoverPreviewMode 'inline' differs between the browser bundle and Node (#690)");
  assert.ok(inBrowser.includes('tippy') && !inBrowser.includes('unpkg.com'),
    'bundle-load(hover): the library is inside the page and nothing of it is linked from the web (#690)');

  console.log('PASS: bundle-load (IIFE loads in a browser-like context; render/renderInto/executeAssets present; render works; #430 themed render injects build-inlined theme CSS, no fs-read crash)');

  // ── #214: the shipped EDITOR asset bundles CodeMirror (no runtime CDN) ───────────────
  // The same build above also emits dist/editor-codemirror.js. Prove it is self-contained: CodeMirror
  // is INLINED (no esm.sh URL, no unbundled bare `import("codemirror")` a browser can't resolve), the
  // built module imports in Node with NO network, and it exposes the async codeMirrorEditorFactory.
  // (Importing the module does NOT evaluate CodeMirror — the factory's lazy `import('codemirror')` is
  // the boundary — so this runs without a DOM. A live EditorView mount is the browser check, which CC
  // cannot run; see the slice report's "needs a browser mount check on a ?edit page".)
  assert.ok(existsSync(editorPath), `bundle-load(editor): expected ${editorPath} after build`);
  const editorCode = readFileSync(editorPath, 'utf8');
  assert.ok(!/esm\.sh/.test(editorCode),
    'bundle-load(editor): no esm.sh URL in the shipped editor asset (CodeMirror is bundled, not CDN-loaded)');
  assert.ok(!/\bimport\(\s*["']codemirror["']\s*\)/.test(editorCode),
    'bundle-load(editor): no unbundled bare import("codemirror") remains (CodeMirror is inlined, not external)');
  assert.ok(/EditorView/.test(editorCode) && /basicSetup/.test(editorCode),
    'bundle-load(editor): the bundled asset contains CodeMirror (EditorView + basicSetup inlined)');
  assert.ok(editorCode.length > 100_000,
    `bundle-load(editor): the editor asset is substantial (CodeMirror inlined), got ${editorCode.length} bytes`);
  const editorMod = await import(pathToFileURL(editorPath).href);
  assert.equal(typeof editorMod.codeMirrorEditorFactory, 'function',
    'bundle-load(editor): the built module imports with NO network and exposes codeMirrorEditorFactory');
  console.log('PASS: bundle-load (editor asset bundles CodeMirror — no esm.sh, EditorView/basicSetup inlined, imports with no network, exposes codeMirrorEditorFactory)');
}
