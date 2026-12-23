// The predicate harness's test fails when one of its checks fails (#909; render-quality.md §16).
//
// A check that cannot fail protects nothing. Here a check is broken on purpose, and the harness's own test
// (`runForTest`) must fail and name it, unless the predicate is listed with the issue that records the gap
// (`FILED_BUGS`). A listed predicate whose check passes fails the test too, and so do stored results
// (`results.json`) that are not what the harness gives now. The last three are asked of `judge`, the part of the
// test that finds them. And a markup check holds only on the pages of its area (#909): its `each` part must hold on
// every one of them, its `some` part on one at least, and with no page of its area it is untested.

import assert from 'node:assert/strict';
import { runHarness, runForTest, judge, pagesByArea } from './predicate-harness.mjs';
import { PREDICATES } from './spec-data.mjs';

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

  // 5. A markup check's `each` part fails on one page of its area: the verdict names that page, and only it.
  const pages = pagesByArea();
  const docPages = pages.get('RQ-DOC').map((p) => p.rel);
  const one = docPages[0];
  const eachBroken = runHarness({ checks: { 'RQ-DOC-M1': { each: (h, path) => !path.endsWith(one), some: () => true } } });
  assert.deepEqual(eachBroken['RQ-DOC-M1'], { kind: 'M', pass: false, bug: '?', on: [one] }, 'a check whose each part fails on one page names that page');
  // 6. A markup check's `some` part that no page of its area shows: the verdict says so.
  const unseen = runHarness({ checks: { 'RQ-DOC-M1': { some: () => false } } });
  assert.deepEqual(unseen['RQ-DOC-M1'], { kind: 'M', pass: false, bug: '?', unseen: true }, 'a check whose some part no page shows fails');
  // 7. A markup check whose area has no marked page: untested, whatever it says.
  const lonely = PREDICATES.find((p) => p.kind === 'M' && !pages.has(p.area));
  const untested = runHarness({ checks: { [lonely.id]: () => true } });
  assert.deepEqual(untested[lonely.id], { kind: 'M', pass: null, status: 'untested' }, `${lonely.id}, whose area has no marked page, is untested`);

  console.log(`PASS: the harness's test fails on a check that fails unlisted; judge names a listed check that passes and stale stored results; a listed gap is no problem; a markup check holds on every page of its area (${docPages.length} for RQ-DOC), is seen on one, and is untested with none (${lonely.id})`);
}
