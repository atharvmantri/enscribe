// The browser tests run the engine built from the tree they sit in.
//
// A bundle left in dist/ by an earlier build must not be tested in place of the code beside it: the
// tests that load the engine prepare it from this tree's sources first. Here a stand-in for such a
// leftover bundle is put in dist/, the preparation those tests use is run, and the bundle must then be
// the engine built from this tree. The build also puts beside it what a document written in HTML loads
// (ehtml-spelling.md, "Loading the library"): Enscribe's stylesheet and the small file that loads the
// engine, each the same bytes as its one source.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { buildEngineFromTree, ENGINE_BUNDLE } from '../../enscribe/test/engine-bundle.mjs';

export function run_tests() {
  writeFileSync(ENGINE_BUNDLE, '/* an engine built from older sources */\n');
  buildEngineFromTree('fresh-engine');
  const engine = readFileSync(ENGINE_BUNDLE, 'utf8');
  if (!engine.includes('mountLiveDocument')) {
    // Leave the tree as the suite found it, then fail.
    execSync('npm run build:lib', { cwd: dirname(dirname(ENGINE_BUNDLE)), stdio: 'pipe' });
    assert.fail('the browser tests run the engine left in dist/ by an earlier build, not the engine built from this tree');
  }
  console.log('PASS: the browser tests run the engine built from the tree they sit in');

  const pkg = dirname(dirname(ENGINE_BUNDLE));
  for (const [inDist, source] of [['default.css', 'src/interpreter/assets/default.css'], ['enscribe-elements.js', 'src/elements/enscribe-elements.js']]) {
    const built = join(pkg, 'dist', inDist);
    assert.ok(existsSync(built), `the build puts ${inDist} in dist/, beside the engine`);
    assert.equal(readFileSync(built, 'utf8'), readFileSync(join(pkg, source), 'utf8'), `dist/${inDist} is ${source}, as it stands`);
  }
  console.log('PASS: the build puts default.css and enscribe-elements.js in dist/, beside the engine, each the same as its one source');
}
