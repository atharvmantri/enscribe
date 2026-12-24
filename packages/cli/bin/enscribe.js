#!/usr/bin/env node
// Thin executable wrapper. All logic lives in src/cli.js (run()), which is
// stream-injectable so it can be unit-tested without spawning a process.
//
// Uses process.exitCode (not process.exit()) so Node flushes stdout/stderr
// before exiting — important when output is piped.
import { run } from '../src/cli.js';
import { readFailureReason } from '@enscribejs/enscribe/core/read-failure';

// When whoever reads the output stops reading (`enscribe render paper.emd | head -1`), a write fails with
// EPIPE. The command says nothing of it: what it writes after that is dropped, what was read is what was asked
// for, and the exit code stays the one its work gave (principles.md, "No CLI path leaks a stack"; #579). Any
// other failure to write the output is said in one line on standard error, and the command exits 1; a failure
// of standard error itself leaves nowhere to say it, so only the exit code tells.
process.stdout.on('error', (e) => {
  if (e?.code === 'EPIPE') return;
  process.exitCode = 1;
  process.stderr.write(`enscribe: could not write the output: ${readFailureReason(e)}\n`);
});
process.stderr.on('error', (e) => { if (e?.code !== 'EPIPE') process.exitCode = 1; });

// #133, #944: run() returns a Promise when a command reads a document that names a file on the web, which it fetches
// first (render, build, export, export-jats); otherwise it is a synchronous exit code. On either path run() says an
// error that stops the command itself, a refusal or a fault, and gives 1 (#918).
const result = run(process.argv.slice(2));
if (result && typeof result.then === 'function') result.then((code) => { process.exitCode = code; });
else process.exitCode = result;
