// #931 — a book with no chapters yet is built too (principles.md, "Structure never fails the build"). As separate
// pages it is its cover alone, index.html, and the build warns once, at the book's line, that it has no chapters. The
// cover is made even when the book's cover setting is off: there is no first chapter to open on. A website's page
// that is such a book is built the same way, not shipped as a failed page.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { run } from '../src/cli.js';

const SHELF = (config) => `<meta type=book title="Tea Shelf" />\n\n${config ? `<config ${config} />\n\n` : ''}The shelf holds no chapters yet.\n`;
const NO_CHAPTERS = 'the book has no chapters yet: its pages are its cover alone';

function sink() { const c = []; return { write: (s) => c.push(s), get text() { return c.join(''); } }; }
function enscribe(argv) {
  const out = sink(), err = sink();
  const code = run(argv, { stdout: out, stderr: err, env: {} });
  return { code, said: `${out.text}${err.text}` };
}
const count = (hay, needle) => hay.split(needle).length - 1;

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-empty-book-'));
  try {
    // ── As separate pages: the cover alone, and one warning at the book's line ──
    for (const [label, config] of [['the cover on', ''], ['the cover off', 'cover=false']]) {
      const src = join(dir, `shelf-${config ? 'off' : 'on'}.emd`);
      const out = join(dir, `pages-${config ? 'off' : 'on'}`);
      writeFileSync(src, SHELF(config));
      const r = enscribe(['build', src, '--separate-pages', '-o', out]);
      assert.equal(r.code, 0, `${label}: the build goes on (got ${r.code}: ${r.said})`);
      assert.deepEqual(readdirSync(out).filter((f) => f.endsWith('.html')), ['index.html'], `${label}: the cover alone`);
      const cover = readFileSync(join(out, 'index.html'), 'utf8');
      assert.ok(cover.includes('Tea Shelf'), `${label}: the cover shows the book's title`);
      assert.ok(!/http-equiv="refresh"/i.test(cover), `${label}: the cover is a page, not a redirect`);
      assert.equal(count(r.said, NO_CHAPTERS), 1, `${label}: the build says it once (got: ${r.said})`);
      assert.match(r.said, new RegExp(`\\b1:1[-:\\d]*\\s+warning\\s+${NO_CHAPTERS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        `${label}: at the book's line (got: ${r.said})`);
    }
    console.log('PASS: #931 — a book with no chapters, as separate pages, is its cover alone, with one warning at its line (cover on and off)');

    // ── A website's page that is such a book is built, not shipped as a failed page ──
    {
      const site = join(dir, 'site');
      mkdirSync(site);
      writeFileSync(join(site, 'index.emd'), '<meta type=website>\n<title | Tea Room>\n</meta>\n\n<nav>\n<item src="home.emd" | Home>\n<item src="shelf.emd" | Shelf>\n</nav>\n');
      writeFileSync(join(site, 'home.emd'), '<meta title="Home" />\n\nWelcome to the tea room.\n');
      writeFileSync(join(site, 'shelf.emd'), SHELF(''));
      const r = enscribe(['build', join(site, 'index.emd'), '-o', join(dir, 'built')]);
      assert.equal(r.code, 0, `the site builds (got ${r.code}: ${r.said})`);
      assert.ok(!/failed/.test(r.said), `no page fails (got: ${r.said})`);
      // The page's address is made from its title: "Tea Shelf" is at tea-shelf/.
      assert.ok(existsSync(join(dir, 'built', 'tea-shelf', 'index.html')), 'the book page is at its address');
      assert.ok(readFileSync(join(dir, 'built', 'tea-shelf', 'index.html'), 'utf8').includes('Tea Shelf'), 'and shows the book\'s title');
      console.log('PASS: #931 — a website\'s page that is a book with no chapters is built, not shipped as a failed page');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run_tests();
