// The built engine bundle (dist/) a test loads, prepared in one place for every test that loads it:
// the live-folder and one-file builds that copy or inline it, and the real-browser tier that runs it.

import { existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ENSCRIBE_PKG = join(dirname(fileURLToPath(import.meta.url)), '..');
export const ENGINE_BUNDLE = join(ENSCRIBE_PKG, 'dist', 'enscribe.browser.global.js');

/**
 * Make the engine bundle a test loads. Builds it when it is missing (a fresh worktree has none).
 * @param {string} who - the test, named in a build failure.
 */
export function buildEngineFromTree(who) {
  if (existsSync(ENGINE_BUNDLE)) return;
  try {
    execSync('npm run build:lib', { cwd: ENSCRIBE_PKG, stdio: 'pipe' });
  } catch (err) {
    const out = `${err.stdout || ''}${err.stderr || ''}`.toString();
    throw new Error(`${who}: \`npm run build:lib\` failed:\n${out.slice(-1500)}`);
  }
}
