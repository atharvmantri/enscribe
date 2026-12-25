// The cover is the first page of a book's reading order (#960; book-navigation.md, `page-navigation`; ruled 2026-12-24).
//
// Where `page-navigation` is on, the cover carries the same "next" link and arrow as every chapter page, to the book's
// first part, and the first part's "previous" leads back to the cover, whether or not the chapter list is shown; with the
// cover off, there is no cover in the order. The cover's line "Select a chapter to begin reading." stands only when the
// cover shows a list of chapters (the chapter list, or the cover's contents). Held on the separate pages and in the live
// book; a website's book page uses the same two.
//
// Every input below was written for this test.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages, buildLiveBook, renderLiveCoverView, renderLiveChapterView } from '../src/interpreter/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSS = readFileSync(join(__dirname, '..', 'src', 'interpreter', 'assets', 'default.css'), 'utf8');
const LEDE = 'Select a chapter to begin reading.';

const BOOK = (config) => `<meta type=book title="Tea Notes" />\n\n${config ? `<config ${config} />\n\n` : ''}`
  + '<chapter | Leaves>\n\nAbout leaves.\n\n<chapter | Water>\n\nAbout water.\n';

function run1(config) {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ value: BOOK(config), path: 'tea.emd' });
  return { proc, file, numbered: proc.runSync(proc.parse(file), file) };
}

const pagesOf = (config) => {
  const s = run1(config);
  return publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS });
};
const liveOf = (config) => {
  const s = run1(config);
  const model = buildLiveBook({ numbered: s.numbered, file: s.file });
  return { cover: renderLiveCoverView(model, { proc: s.proc, file: s.file }), first: renderLiveChapterView(model, 0, { proc: s.proc, file: s.file }) };
};
// The page's "next" or "previous" foot link and arrow, and where each leads.
const hrefOf = (html, dir) => {
  const link = new RegExp(`<a class="enscribe-chapter-${dir}" href="([^"]*)" rel="${dir}"`).exec(html)?.[1] ?? null;
  const arrow = new RegExp(`<a class="enscribe-chapter-arrow enscribe-chapter-arrow--${dir}" href="([^"]*)"`).exec(html)?.[1] ?? null;
  return { link, arrow };
};

export async function run() {
  let failed = 0;
  const check = (name, fn) => {
    try { fn(); console.log(`PASS: cover-reading-order — ${name}`); } catch (err) { failed++; console.log(`FAIL: cover-reading-order — ${name}\n  ${err.message.split('\n').slice(0, 6).join('\n  ')}`); }
  };

  for (const [config, shown] of [['chapter-nav=false', 'with the chapter list off'], [null, 'with the chapter list on']]) {
    check(`the cover leads to the first chapter, and the first chapter back to it, ${shown}`, () => {
      const pages = pagesOf(config);
      assert.deepEqual(hrefOf(pages.get('index.html'), 'next'), { link: 'leaves.html', arrow: 'leaves.html' }, 'the cover: next');
      assert.deepEqual(hrefOf(pages.get('index.html'), 'prev'), { link: null, arrow: null }, 'the cover: no previous');
      assert.deepEqual(hrefOf(pages.get('leaves.html'), 'prev'), { link: 'index.html', arrow: 'index.html' }, 'the first chapter: previous is the cover');
      assert.deepEqual(hrefOf(pages.get('leaves.html'), 'next'), { link: 'water.html', arrow: 'water.html' }, 'the first chapter: next is the second');
      assert.deepEqual(hrefOf(pages.get('water.html'), 'prev'), { link: 'leaves.html', arrow: 'leaves.html' }, 'the second chapter: previous is the first');
    });
  }

  check('the arrow to the cover names the cover, not a chapter', () => {
    const first = pagesOf('chapter-nav=false').get('leaves.html');
    assert.ok(/aria-label="Previous page: Tea Notes"/.test(first), 'the arrow back names the book\'s cover');
    assert.ok(/aria-label="Next chapter: [^"]*Water"/.test(first), 'the arrow on names the chapter');
  });

  check('the pages are the cover and the two chapters', () => {
    assert.deepEqual([...pagesOf('chapter-nav=false').keys()].sort(), ['index.html', 'leaves.html', 'water.html']);
  });

  check('with the cover off, there is no cover in the order', () => {
    const pages = pagesOf('cover=false');
    assert.ok(pages.get('leaves.html'), 'the first chapter has a page');
    assert.deepEqual(hrefOf(pages.get('leaves.html'), 'prev'), { link: null, arrow: null }, 'the first chapter has no previous');
  });

  check('with page-navigation off, the cover carries no next', () => {
    assert.deepEqual(hrefOf(pagesOf('chapter-nav=false page-navigation=false').get('index.html'), 'next'), { link: null, arrow: null });
  });

  check('"Select a chapter" stands only when the cover shows a list of chapters', () => {
    assert.ok(pagesOf(null).get('index.html').includes(LEDE), 'the chapter list shown: the line stands');
    assert.ok(!pagesOf('chapter-nav=false').get('index.html').includes(LEDE), 'no list: no line');
    assert.ok(pagesOf('chapter-nav=false toc').get('index.html').includes(LEDE), 'the cover\'s contents shown: the line stands');
  });

  check('the live book: the cover leads to the first chapter, and the first chapter back to the cover', () => {
    for (const config of ['chapter-nav=false', null]) {
      const { cover, first } = liveOf(config);
      const next = hrefOf(cover, 'next');
      assert.ok(next.link && next.link === next.arrow && /leaves/.test(next.link), `${config}: the live cover leads to the first chapter (${next.link})`);
      const prev = hrefOf(first, 'prev');
      assert.ok(prev.link && prev.link === prev.arrow && !/leaves|water/.test(prev.link), `${config}: the live first chapter leads back to the cover (${prev.link})`);
    }
    assert.ok(!liveOf('chapter-nav=false').cover.includes(LEDE), 'the live cover with no list has no "Select a chapter"');
  });

  if (failed) throw new Error(`cover-reading-order: ${failed} check(s) failed`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => { console.error(err); process.exit(1); });
}
