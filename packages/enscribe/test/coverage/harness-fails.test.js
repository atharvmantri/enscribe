// The predicate harness's test fails when one of its checks fails (#909; render-quality.md §16).
//
// A check that cannot fail protects nothing. Here a check is broken on purpose, and the harness's own test
// (`runForTest`) must fail and name it, unless the predicate is listed with the issue that records the gap
// (`FILED_BUGS`). A listed predicate whose check passes fails the test too, and so do stored results
// (`results.json`) that are not what the harness gives now. The last three are asked of `judge`, the part of the
// test that finds them.

import assert from 'node:assert/strict';
import { runHarness, runForTest, judge } from './predicate-harness.mjs';

// A check broken on purpose: it fails whatever the stylesheet holds.
const BROKEN = { 'RQ-DOC-S1': () => false };
const LISTED = { 'RQ-DOC-S1': '#909' };

export function run() {
  // 1. A check fails, and its predicate is not listed: the harness's test fails and names it. The stored results
  //    differ too, and the test says so as well; the message asked for here is the first rule's own.
  assert.throws(() => runForTest({ checks: BROKEN }), /RQ-DOC-S1 fails, and FILED_BUGS lists no issue for it/,
    'a check that fails, with no issue listed for its predicate, fails the harness\'s test');

  // 2. The same check, its predicate listed with its issue, and stored results that are what the harness gives:
  //    the gap is known and recorded, and nothing is wrong.
  const listedResults = runHarness({ checks: BROKEN, filed: LISTED });
  assert.deepEqual(listedResults['RQ-DOC-S1'], { kind: 'S', pass: false, bug: '#909' }, 'the results record the listed issue');
  assert.deepEqual(judge(listedResults, { filed: LISTED, stored: listedResults }), [],
    'a check that fails, listed with its issue, is not a problem');

  // 3. A listed predicate whose check passes: the listing is out of date, and the test names it.
  const results = runHarness();
  assert.match(judge(results, { filed: LISTED, stored: results }).join('\n'), /RQ-DOC-S1 is listed in FILED_BUGS \(#909\), and its check does not fail/,
    'a listed predicate whose check passes is a problem');

  // 4. Stored results that are not what the harness gives: the test names the predicate, and says how to write them
  //    again. A stored entry the harness no longer gives counts too.
  const stale = { ...results, 'RQ-DOC-S2': { kind: 'S', pass: false, bug: '?' }, 'RQ-GONE-S1': { kind: 'S', pass: true } };
  assert.match(judge(results, { stored: stale }).join('\n'), /RQ-DOC-S2, RQ-GONE-S1[\s\S]*node test\/coverage\/predicate-harness\.mjs/,
    'stored results that are not what the harness gives are a problem');

  console.log('PASS: the harness\'s test fails on a check that fails unlisted; judge names a listed check that passes and stale stored results; a listed gap is no problem');
}
