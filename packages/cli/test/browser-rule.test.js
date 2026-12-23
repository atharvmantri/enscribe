// The one rule for a browser test on a computer with no browser (#874; first eHTML slice, test 4).
//
// browserToUse (delivery-browser.mjs) is the rule, written once: with no driver, or a `-core` driver and no browser
// for it, there is nothing to run in, and a test skips; with both, the test gets the driver, and the browser a `-core`
// driver needs. Here the rule is asked with finders that say what a computer has, so it is checked on every computer,
// a browser or none.

import assert from 'node:assert/strict';
import { browserToUse } from './delivery-browser.mjs';

export async function run_tests() {
  const ask = (driver, browser) => browserToUse({ detect: async () => driver, find: () => browser });
  assert.equal(await ask(null, null), null, 'no driver: nothing to run in');
  assert.equal(await ask(null, '/a/chrome'), null, 'a browser and no driver: nothing to run in');
  assert.equal(await ask({ name: 'puppeteer-core' }, null), null, 'a -core driver and no browser: nothing to run in');
  assert.deepEqual(await ask({ name: 'puppeteer' }, null), { driver: { name: 'puppeteer' }, executable: undefined }, 'a driver that brings its own browser runs with none found');
  assert.deepEqual(await ask({ name: 'puppeteer-core' }, '/a/chrome'), { driver: { name: 'puppeteer-core' }, executable: '/a/chrome' }, 'a -core driver gets the browser found');
  console.log('PASS: browserToUse — the one rule for a browser test with no browser: nothing to run in, or the driver and its browser (#874)');
}
