// Packaged shell foundation — reference, don't copy (#214).
//
// The live shell's plumbing — the masthead + edit-mode chrome CSS, and the default editor adapter
// — moved from hand-copied <style>/inline-script blocks INTO the package, so a shell REFERENCES it.
// This gate proves the relocation is location-not-behavior:
//   - enscribe-shell.css carries the masthead CSS character-identical to publish-pages' BOOK_HOME_CSS
//     (so the static-page copy and the live-shell copy can never drift) + the edit-mode chrome;
//   - the minimal shell references those package assets and no longer inlines either;
//   - the default editorFactory ships as a host-side, lazy module (importing it loads no CodeMirror).
// Behavior (read↔edit via the #213 host switch) is unchanged — its functional gate is
// live-book-shell.test.js (the host switch is untouched); real CodeMirror is a your-eyes check.

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { BOOK_HOME_CSS } from '../src/master-document/publish-pages.js';

const PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(PKG, rel), 'utf8');

export async function run() {
  const shellCss = read('src/shell/enscribe-shell.css');
  const shellHtml = read('test/fixtures/master-book/index.html');
  const editorMod = read('src/shell/editor-codemirror.js');

  // ── enscribe-shell.css ships the masthead (verbatim, no drift) + the edit-mode chrome ───────
  {
    assert.ok(shellCss.includes(BOOK_HOME_CSS),
      'enscribe-shell.css carries the masthead CSS character-for-character (== publish-pages BOOK_HOME_CSS; the static + live copies cannot drift)');
    for (const sel of [
      '[data-enscribe-mode="view"].enscribe-edit-main', '[data-enscribe-mode="side"].enscribe-edit-main',
      '.enscribe-edit-pane--source .cm-editor', '.enscribe-edit-error',
    ]) {
      assert.ok(shellCss.includes(sel), `enscribe-shell.css carries the edit-mode chrome rule ${sel}`);
    }
    // The width-jump fix: the SOURCE pane is constrained to the reading column (max-width), the SAME
    // width the page has in View, so going from one to the other is seamless — no full-width ↔
    // reading-column lurch. (Article, chapter and website page stand in the same frame, buildEditFrame.)
    assert.ok(/\.enscribe-edit-pane--source\s*\{[^}]*max-width:\s*var\(--enscribe-content-width\)/.test(shellCss),
      'enscribe-shell.css width-matches the edit SOURCE pane to the preview reading column (no width jump between View and Edit)');
    console.log('PASS: #214 — enscribe-shell.css ships the masthead (verbatim) + edit-mode chrome CSS + the width-matched source pane');
  }

  // ── the minimal shell REFERENCES the package plumbing — nothing hand-copied left ────────────
  {
    assert.ok(shellHtml.includes('href="../../../src/shell/enscribe-shell.css"'),
      'the shell <link>s the packaged enscribe-shell.css');
    assert.ok(shellHtml.includes("import('../../../src/shell/editor-codemirror.js')"),
      'the shell LAZILY dynamic-imports the packaged default editorFactory module (read mode never fetches the bundled CodeMirror asset)');
    assert.ok(!shellHtml.includes('a.enscribe-book-home {'),
      'the shell no longer inlines the masthead CSS rule (referenced, not copied)');
    assert.ok(!shellHtml.includes('.enscribe-edit-pane--source {'),
      'the shell no longer inlines the edit-mode chrome CSS (referenced, not copied)');
    assert.ok(!shellHtml.includes('esm.sh/codemirror'),
      'the shell no longer inlines the CodeMirror editorFactory (it imports the packaged module)');
    console.log('PASS: #214 — the minimal shell references the package plumbing (no copied CSS / editorFactory)');
  }

  // ── the shipped editorFactory is host-side and lazy (importing it loads no CodeMirror) ──────
  {
    assert.ok(/export async function codeMirrorEditorFactory\b/.test(editorMod),
      'editor-codemirror.js exports codeMirrorEditorFactory');
    assert.ok(/await import\(\s*['"]codemirror['"]\s*\)/.test(editorMod),
      'codeMirrorEditorFactory LAZILY imports the BUNDLED CodeMirror (dynamic import of the `codemirror` dep, inlined by tsup — host-side, not in the core engine bundle, and no runtime CDN)');
    assert.ok(!/esm\.sh/.test(editorMod),
      'editor-codemirror.js no longer imports CodeMirror from esm.sh (it is bundled, not fetched from a CDN at load)');
    console.log('PASS: #214 — the default editorFactory ships as a host-side, lazy shell-layer module (CodeMirror bundled)');
  }

  // ── the #213 read↔edit host switch is intact in the minimal shell (behavior unchanged) ──────
  {
    assert.ok(shellHtml.includes("new URLSearchParams(location.search).has('edit')"),
      'the shell still reads the `?edit` host switch');
    assert.ok(/mountLiveShell\(\s*'#enscribe-book-root'\s*,\s*'master-book\.emd'/.test(shellHtml),
      'the shell still mounts via mountLiveShell with the author master filename');
    console.log('PASS: #214 — the #213 host switch (?edit / data-enscribe-edit) is intact');
  }

  console.log('All packaged-shell-foundation (#214) checks passed.');
}
