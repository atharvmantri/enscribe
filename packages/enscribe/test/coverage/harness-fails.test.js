// The predicate harness's test fails when one of its checks fails (#909; render-quality.md §16).
//
// A check that cannot fail protects nothing. Here a check is broken on purpose, and the harness's own test
// (`runForTest`) must fail and name it, unless the predicate is listed with the issue that records the gap
// (`FILED_BUGS`). A listed predicate whose check passes fails the test too, and so do stored results
// (`results.json`) that are not what the harness gives now.

import assert from 'node:assert/strict';
import { runHarness, runForTest } from './predicate-harness.mjs';

// A check broken on purpose: it fails whatever the stylesheet holds.
const BROKEN = { 'RQ-DOC-S1': () => false };
const LISTED = { 'RQ-DOC-S1': '#909' };

export function run() {
  // 1. A check fails, and its predicate is not listed: the test fails and names it.
  assert.throws(() => runForTest({ checks: BROKEN }), /RQ-DOC-S1/,
    'a check that fails, with no issue listed for its predicate, fails the harness\'s test');

  // 2. The same check, its predicate listed with its issue, and stored results that are what the harness gives:
  //    the gap is known and recorded, and the test passes.
  const listedResults = runHarness({ checks: BROKEN, filed: LISTED });
  assert.deepEqual(listedResults['RQ-DOC-S1'], { kind: 'S', pass: false, bug: '#909' }, 'the results record the listed issue');
  assert.doesNotThrow(() => runForTest({ checks: BROKEN, filed: LISTED, stored: listedResults }),
    'a check that fails, listed with its issue, does not fail the harness\'s test');

  // 3. A listed predicate whose check passes: the listing is out of date, and the test fails and names it.
  assert.throws(() => runForTest({ filed: LISTED, stored: runHarness({ filed: LISTED }) }), /RQ-DOC-S1/,
    'a listed predicate whose check passes fails the harness\'s test');

  // 4. Stored results that are not what the harness gives: the test fails, names the predicate, and says how to
  //    write them again.
  const stale = { ...runHarness(), 'RQ-DOC-S2': { kind: 'S', pass: false, bug: '?' } };
  assert.throws(() => runForTest({ stored: stale }), /RQ-DOC-S2[\s\S]*node test\/coverage\/predicate-harness\.mjs/,
    'stored results that are not what the harness gives fail the harness\'s test');

  console.log('PASS: the harness\'s test fails on a check that fails unlisted, on a listed check that passes, and on stale stored results; a listed gap passes');
}
