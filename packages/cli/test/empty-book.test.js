// #931 — a book with no chapters yet is built too (principles.md, "Structure never fails the build"). As separate
// pages it is its cover alone, index.html, and the build warns once, at the book's line, that it has no chapters. The
// cover is made even when the book's cover setting is off: there is no first chapter to open on. A website's page
// that is such a book is built the same way, not shipped as a failed page.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
      assert.ok(cover.includes('This book has no chapters yet.'), `${label}: the cover says the book has no chapters yet`);
      assert.ok(cover.includes('The shelf holds no chapters yet.'), `${label}: the book's own words show on the cover`);
      assert.ok(r.said.includes(`Wrote 1 page to ${out}/ (index.html, the cover)`), `${label}: the build's line (got: ${r.said})`);
      assert.equal(count(r.said, NO_CHAPTERS), 1, `${label}: the build says it once (got: ${r.said})`);
      assert.match(r.said, new RegExp(`\\b1:1[-:\\d]*\\s+warning\\s+${NO_CHAPTERS.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`),
        `${label}: at the book's line (got: ${r.said})`);
    }
    console.log('PASS: #931 — a book with no chapters, as separate pages, is its cover alone, with one warning at its line (cover on and off)');

    // ── A website's page that is such a book is built, not shipped as a failed page ──
    {
      const site = join(dir, 'site');
      mkdirSync(site);
      writeFileSync(join(site, 'index.emd'), '<meta type=website>\n<title | Tea Room>\n</meta>\n\n<nav>\n<item src="home.emd" | Home>\n'
        + '<item src="shelf.emd" | Shelf>\n<item src="cellar.emd" | Cellar>\n</nav>\n');
      writeFileSync(join(site, 'home.emd'), '<meta title="Home" />\n\nWelcome to the tea room.\n');
      writeFileSync(join(site, 'shelf.emd'), SHELF(''));
      writeFileSync(join(site, 'cellar.emd'), SHELF('cover=false').replace('Tea Shelf', 'Tea Cellar'));
      const r = enscribe(['build', join(site, 'index.emd'), '-o', join(dir, 'built')]);
      assert.equal(r.code, 0, `the site builds (got ${r.code}: ${r.said})`);
      assert.equal(count(r.said, NO_CHAPTERS), 2, `each book page says it once (got: ${r.said})`);
      // A page's address is made from its title: "Tea Shelf" is at tea-shelf/, "Tea Cellar" at tea-cellar/.
      for (const [title, at] of [['Tea Shelf', 'tea-shelf'], ['Tea Cellar', 'tea-cellar']]) {
        const page = join(dir, 'built', at, 'index.html');
        assert.ok(existsSync(page), `${title}: the book page is at its address`);
        const html = readFileSync(page, 'utf8');
        assert.ok(html.includes(title) && html.includes('This book has no chapters yet.'), `${title}: the page is the book's cover`);
        assert.ok(!html.includes('enscribe-website-pageerror'), `${title}: not the page that says it failed`);
      }
      console.log('PASS: #931 — a website\'s page that is a book with no chapters is built, not shipped as a failed page');
    }

    // ── #946: a cover-off book with a preface but no chapter. The words before the preface lead it, as separate
    // pages, and show once on one page ──
    {
      const src = join(dir, 'notes.emd');
      writeFileSync(src, '<meta type=book title="Tea Notes" />\n\n<config cover=false />\n\nThese notes come before any part.\n\n'
        + '<preface | Preface>\n\nWhy tea.\n');
      const pages = join(dir, 'notes-pages');
      const r = enscribe(['build', src, '--separate-pages', '-o', pages]);
      assert.equal(r.code, 0, `the book builds (got ${r.code}: ${r.said})`);
      assert.ok(readFileSync(join(pages, 'index.html'), 'utf8').includes('url=preface.html'), 'index.html opens the preface');
      assert.ok(readFileSync(join(pages, 'preface.html'), 'utf8').includes('These notes come before any part.'),
        'the words before the preface show on the preface\'s page');
      assert.equal(count(r.said, NO_CHAPTERS), 0, `no warning that the book has no chapters (got: ${r.said})`);
      const one = join(dir, 'notes.html');
      const s = enscribe(['build', src, '--single-page', '-o', one]);
      assert.equal(s.code, 0, `the book builds as one page (got ${s.code}: ${s.said})`);
      assert.equal(count(readFileSync(one, 'utf8'), 'These notes come before any part.'), 1, 'on one page, the words show once');
      console.log('PASS: #946 — a cover-off book with a preface but no chapter: the words before it show on the preface, as separate pages and on one page');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run_tests();
