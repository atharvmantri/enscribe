// #738: no command prints a line that is not Enscribe's (principles.md, "A command prints only Enscribe's lines").
// Node 22 before 22.14 prints two warning lines whenever a module loads Node's own `punycode`; the cure is that no
// package Enscribe loads asks for it. This test holds the cause on any Node: a hook notes every such load, and a
// command that renders a document with citations must cause none. It also holds that the command prints nothing
// of its own then, as a quiet render should.

import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const BIN = join(here, '..', 'bin', 'enscribe.js');
const HOOK = join(here, 'quiet', 'note-punycode.cjs');

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-quiet-'));
  try {
    writeFileSync(join(dir, 'teas.bib'), '@article{ito2019, author = {Ito, Aya}, title = {Green tea}, journal = {Leaves}, year = {2019}}\n');
    writeFileSync(join(dir, 'tea.emd'), '<meta title="Tea" />\n\n<data>\n<library src=teas.bib />\n</data>\n\n# Steeping\n\n'
      + 'Green tea steeps for two minutes <cite @ito2019>.\n\n<bibliography />\n');
    // Music drawn at build time loads jsdom, the other package that once brought an old copy of what asked for punycode.
    writeFileSync(join(dir, 'tune.emd'), '<meta title="Tune" />\n\n# A tune\n\n<abc #music:tune>\nX:1\nT:Scale\nM:4/4\nL:1/4\nK:C\nC D E F | G A B c |\n</abc>\n');
    const runs = [['--version'], ['render', join(dir, 'tea.emd'), '-o', join(dir, 'tea.html'), '--quiet'],
      ['render', join(dir, 'tune.emd'), '-o', join(dir, 'tune.html'), '--quiet', '--dsl-mode', 'static']];
    for (const argv of runs) {
      const r = spawnSync(process.execPath, ['--require', HOOK, BIN, ...argv], { encoding: 'utf8', timeout: 120000 });
      assert.equal(r.status, 0, `enscribe ${argv[0]}: exits 0 (got ${r.status}; ${r.stderr.slice(0, 300)})`);
      assert.ok(!r.stderr.includes('PUNYCODE'), `enscribe ${argv[0]}: no package asks for Node's own punycode:\n${r.stderr}`);
      assert.equal(r.stderr, '', `enscribe ${argv[0]}: nothing on standard error (got ${JSON.stringify(r.stderr.slice(0, 300))})`);
    }
    assert.ok(readFileSync(join(dir, 'tune.html'), 'utf8').includes('<svg'), 'the music was drawn at build time, so jsdom was loaded');
    console.log('PASS: #738 quiet — a render with citations, one that draws music (jsdom), and --version load no built-in punycode and print nothing on standard error');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run_tests();
