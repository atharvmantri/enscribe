// The reason a file could not be read, in plain words (core/read-failure.js; principles.md, "A file that cannot
// be read is said in plain words"; #713). Each case is a real error Node throws, made here in a folder of the
// test's own, and the reason must hold no error code and no path.

import assert from 'node:assert/strict';
import { readFileSync, copyFileSync, mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFailureReason } from '../src/core/read-failure.js';

const thrown = (fn) => { try { fn(); } catch (e) { return e; } throw new Error('expected a throw'); };

export function run() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-read-failure-'));
  try {
    mkdirSync(join(dir, 'shelf'));
    const cases = [
      ['a file that is not there (open)', thrown(() => readFileSync(join(dir, 'teas.bib'), 'utf8')), 'file not found'],
      ['a folder where a file was named (read; Node names no path)', thrown(() => readFileSync(join(dir, 'shelf'), 'utf8')), 'illegal operation on a directory'],
      ['a copy from a file that is not there (two paths)', thrown(() => copyFileSync(join(dir, 'cup.png'), join(dir, 'out.png'))), 'file not found'],
      // #919: a fetch answered "not found" is a file that is not there, as on the disk; its status says so.
      ['a fetch answered "not found"', Object.assign(new Error('HTTP 404 Not Found'), { status: 404 }), 'file not found'],
      ['a fetch by the command line answered "not found"', Object.assign(new Error('could not fetch https://example.com/teas.bib: HTTP 404 Not Found'), { status: 404 }), 'file not found'],
      ['a one-file page that does not carry the file', Object.assign(new Error('"cups.csv" is not in this page'), { status: 404 }), 'file not found'],
      ['a fetch answered another way', Object.assign(new Error('HTTP 500 Internal Server Error'), { status: 500 }), 'HTTP 500 Internal Server Error'],
      ['a reason already said as words', 'not loaded: this render was given no copy of the file', 'not loaded: this render was given no copy of the file'],
    ];
    // Permission is refused only where the run is not the system's own administrator.
    writeFileSync(join(dir, 'locked.bib'), '@misc{a, title={A}}\n');
    chmodSync(join(dir, 'locked.bib'), 0o000);
    try { readFileSync(join(dir, 'locked.bib'), 'utf8'); } catch (e) { cases.push(['a file the run may not read', e, 'permission denied']); }
    for (const [what, err, reason] of cases) {
      const said = readFailureReason(err);
      assert.equal(said, reason, `${what}: ${JSON.stringify(said)}`);
      assert.ok(!said.includes(dir) && !/^[A-Z][A-Z0-9_]+:/.test(said), `${what}: no path and no code`);
    }
    console.log(`PASS: read-failure — ${cases.length} real reasons, each in plain words with no code and no path (#713)`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
