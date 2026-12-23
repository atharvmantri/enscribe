// CDN version drift guard. The live-link CDN URLs (KATEX_CDN_URL,
// MERMAID_CDN_URL, ABCJS_CDN_URL) pin a version as a hardcoded literal so the
// source modules load in a browser bundle without an fs/require read at module
// load. These literals must stay in sync with the installed package versions:
// the live-link URL must point at the same version that live-inline mode
// bundles. This test reads each installed package.json version and asserts the
// exported CDN URL pins it, so a dependency bump fails loudly until the literal
// is updated.
//
// The engine's own address is held the same way, to the engine's own version: a
// one-file page built without its engine inside loads the engine from npm's CDN, so
// a version that forgot to move that line would build pages that run an older engine.
// No other test repeats the version (#711).
//
// When this fails: open the named source file and update the version literal to
// the installed version printed in the failure message. The engine's own version is
// the one exception: it moves with `npm version <x.y.z>` at the repository's root,
// never by hand (CONTRIBUTING.md, "Versions").
//   katex   → src/interpreter/assets/font-loader.js (_katexVersion)
//   mermaid → src/core/dsl-registrations.js (_mermaidVersion)
//   abcjs   → src/core/dsl-registrations.js (_abcjsVersion)
//   engine  → src/shell/emit-shell.js (SINGLE_FILE_CDN_ROOT), through npm version

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { KATEX_CDN_URL } from '../src/interpreter/index.js';
import { MERMAID_CDN_URL, ABCJS_CDN_URL } from '../src/interpreter/dsl/registry.js';
import { SINGLE_FILE_CDN_ROOT } from '../src/shell/emit-shell.js';

const require = createRequire(import.meta.url);
const PACKAGE = fileURLToPath(new URL('..', import.meta.url));

export function run() {
  const cases = [
    ['katex', KATEX_CDN_URL, 'src/interpreter/assets/font-loader.js (_katexVersion)'],
    ['mermaid', MERMAID_CDN_URL, 'src/core/dsl-registrations.js (_mermaidVersion)'],
    ['abcjs', ABCJS_CDN_URL, 'src/core/dsl-registrations.js (_abcjsVersion)'],
    ['@enscribejs/enscribe', SINGLE_FILE_CDN_ROOT, 'src/shell/emit-shell.js (SINGLE_FILE_CDN_ROOT)'],
  ];
  for (const [pkg, url, where] of cases) {
    // The place a failure names is where the literal is: a file that exists, and holds it (#396: it named a folder
    // that had gone).
    const [, file, literal] = /^(\S+) \((\w+)\)$/.exec(where);
    const sets = new RegExp(`^\\s*(export\\s+)?(const|let|var)\\s+${literal}\\s*=`, 'm');
    assert.ok(existsSync(PACKAGE + file) && sets.test(readFileSync(PACKAGE + file, 'utf8')),
      `${pkg}: the message names ${file} for ${literal}, and ${literal} is not set there`);
    const installed = require(`${pkg}/package.json`).version;
    assert.ok(
      url.includes(`${pkg}@${installed}/`),
      `${pkg} CDN URL must pin installed version ${installed}; got "${url}". ` +
        (pkg === '@enscribejs/enscribe'
          ? `Set the version with \`npm version <x.y.z>\` at the repository's root, which moves ${where} (CONTRIBUTING.md, "Versions").`
          : `Update the version literal in ${where}.`),
    );
    console.log(`PASS: cdn-versions: ${pkg} CDN URL pins installed ${installed}`);
  }
}
