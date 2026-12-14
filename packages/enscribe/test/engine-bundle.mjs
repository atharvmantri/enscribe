// The built engine bundle (dist/) a test loads, prepared in one place for every test that loads it:
// the bundle-load smoke test, the live-folder and one-file builds that copy or inline it, and the
// real-browser tier that runs it.
//
// The rule: a test loads the engine built from the tree it sits in, so it builds the bundle from this
// tree's sources every time, before it loads it. A bundle left in dist/ by an earlier build would
// otherwise be tested in place of the code beside it (a correct change once failed a gate that way).
// Building takes seconds; telling a stale bundle by file times would not be reliable, since a checkout
// or a merge gives new times to files whose contents did not change.

import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ENSCRIBE_PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ENGINE_BUNDLE = join(ENSCRIBE_PKG, 'dist', 'enscribe.browser.global.js');

/**
 * Build the engine bundle from this tree, as a test does before it loads it. A build failure (e.g. a
 * new un-aliased `node:` builtin) is a clear test failure, not a silent gap.
 * @param {string} who - the test, named in a build failure.
 */
export function buildEngineFromTree(who) {
  try {
    execSync('npm run build:lib', { cwd: ENSCRIBE_PKG, stdio: 'pipe' });
  } catch (err) {
    const out = `${err.stdout || ''}${err.stderr || ''}`.toString();
    throw new Error(`${who}: \`npm run build:lib\` failed:\n${out.slice(-1500)}`);
  }
}
