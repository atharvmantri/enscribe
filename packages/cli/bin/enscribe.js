#!/usr/bin/env node
// Thin executable wrapper. All logic lives in src/cli.js (run()), which is
// stream-injectable so it can be unit-tested without spawning a process.
//
// Uses process.exitCode (not process.exit()) so Node flushes stdout/stderr
// before exiting — important when output is piped.
import { run } from '../src/cli.js';

// When whoever reads the output stops reading (`enscribe render paper.emd | head -1`), a write fails with
// EPIPE. The command then stops writing and says nothing: what was read is what was asked for, and the exit
// code stays the one its work gave (principles.md, "No CLI path leaks a stack"; #579). Any other failure of
// the two streams is not this case and is thrown as before.
for (const stream of [process.stdout, process.stderr]) {
  stream.on('error', (e) => { if (e?.code !== 'EPIPE') throw e; });
}

// #133: run() returns a Promise only for `render` with URL <library src> sources
// (which need an async fetch); otherwise it is a synchronous exit code.
const result = run(process.argv.slice(2));
if (result && typeof result.then === 'function') {
  result
    .then((code) => { process.exitCode = code; })
    .catch((e) => { process.stderr.write(`enscribe: ${e?.message ?? e}\n`); process.exitCode = 1; });
} else {
  process.exitCode = result;
}
