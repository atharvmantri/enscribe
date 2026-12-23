// The one rule for a browser test on a computer with no browser (#874; first eHTML slice, test 4).
//
// browserOrSkip (delivery-browser.mjs) is the rule, written once: with no driver, or a `-core` driver and no browser
// for it, a test skips with one line; with both, it gets them. Here the rule is asked with finders that say what a
// computer has, so it is checked on every computer, a browser or none.

import assert from 'node:assert/strict';
import { browserOrSkip } from './delivery-browser.mjs';

export async function run_tests() {
  const ask = async (driver, browser) => {
    const said = [];
    const got = await browserOrSkip('a check', { detect: async () => driver, find: () => browser, say: (line) => said.push(line) });
    return { got, said };
  };
  const none = await ask(null, null);
  assert.equal(none.got, null, 'no driver: the test skips');
  assert.equal(none.said.length, 1, 'no driver: one line says so');
  assert.match(none.said[0], /^SKIP: a check — no headless browser driver/);

  const core = await ask({ name: 'puppeteer-core' }, null);
  assert.equal(core.got, null, 'a -core driver with no browser: the test skips');
  assert.equal(core.said.length, 1, 'a -core driver with no browser: one line says so');
  assert.match(core.said[0], /^SKIP: a check — puppeteer-core is importable, but no browser/);

  const full = await ask({ name: 'puppeteer' }, null);
  assert.equal(full.got?.driver?.name, 'puppeteer', 'a driver that brings its own browser runs with none found');
  assert.deepEqual(full.said, [], 'and says nothing');

  const both = await ask({ name: 'puppeteer-core' }, '/a/chrome');
  assert.equal(both.got?.executablePath, '/a/chrome', 'a -core driver with a browser: the test gets both');
  console.log('PASS: browserOrSkip — the one rule for a browser test with no browser: one line, then skip (#874)');
}
