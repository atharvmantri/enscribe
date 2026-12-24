// Every contents sidebar names its columns (notes/specs/toc-and-numbering.md, "Placement", "The columns"): above the
// breakpoint each part of the page takes its column by what it is, never by where it stands in the page's HTML. In a
// real browser, for each layout with a contents sidebar, in a wide window (1600 px) and a narrower one (1000 px): the
// grid has a column for each name, the parts stand side by side in the order the spec gives, and the text is the
// widest; then the test reverses the parts in the page, and each must keep its column. The layouts with margin notes
// have their own test (contents-beside-notes). Skipped, by the one rule for a test with no browser (#874;
// delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');

const article = (side) => `<meta type=article>
<title | Two parts>
</meta>

<config toc toc-location=${side} />

<# The first part #>

${'These words fill the first part of the page. '.repeat(8)}

<# The second part #>

${'These words fill the second part. '.repeat(10)}
`;

const book = (config) => `<meta type=book>
<title | A small book>
</meta>
${config}
<chapter | The first chapter>

${'Words of the first chapter. '.repeat(8)}

<# A section #>

${'Words of its section. '.repeat(8)}

<chapter | The second chapter>

Words of the second chapter.
`;

// A website whose book has its chapter rail off (#735): a book's page is laid out in the book's three columns, its
// left margin empty at its width (#951, #952; book-navigation.md, "The columns").
const WEBSITE = {
  'site.emd': '<meta type=website>\n<title | A site>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n'
    + '<item src="book" | The book>\n</nav>\n',
  'home.emd': '<meta title="home" />\n\nThe home page.\n',
  'book.emd': book('\n<config chapter-nav=false />\n'),
};

// Each source, and the pages of it to look at, with their parts from left to right. A book's parts are the boxes of
// its two margins and its text; `empty` counts the margins with no box, which keep their column.
const SOURCES = {
  'left.emd': article('left'),
  'right.emd': article('right'),
  'book.emd': book(''),
  'book-noleft.emd': book('\n<config chapter-nav=false />\n'),
};
const PAGES = [
  { page: 'left.html', what: 'toc-location=left', order: ['contents', 'text'] },
  { page: 'right.html', what: 'toc-location=right', order: ['text', 'contents'] },
  { page: 'book.html/index.html', what: "a book's cover", order: ['left-margin', 'text'], empty: 1 },
  { page: 'book.html/the-first-chapter.html', what: "a book's chapter", order: ['left-margin', 'text', 'right-margin'] },
  // With its chapter list off, a chapter keeps its left margin, empty, at its width (#951, #952).
  { page: 'book-noleft.html/the-first-chapter.html', what: "a book's chapter with chapter-nav=false",
    order: ['text', 'right-margin'], empty: 1 },
  { page: 'site/out/a-small-book/the-first-chapter.html', what: "a website's book chapter with chapter-nav=false",
    order: ['text', 'right-margin'], empty: 1 },
];
const WIDTHS = [1600, 1000];

/** Each part's left and right edge, in the page: the layout's own children, by their classes. */
const measure = () => {
  const layout = document.querySelector('.enscribe-layout');
  const part = (cls) => [...(layout?.children ?? [])].find((el) => el.classList.contains(cls));
  const edges = (el) => {
    if (!el || el.getClientRects().length === 0) return null;
    const b = el.getBoundingClientRect();
    return { left: b.left, right: b.right, top: b.top };
  };
  const tracks = layout ? getComputedStyle(layout).gridTemplateColumns.split(' ') : [];
  return {
    tracks: tracks.length,
    book: !!layout?.classList.contains('enscribe-layout--book'),
    margins: [tracks[0], tracks[tracks.length - 1]],
    contents: edges(part('enscribe-toc')),
    text: edges(part('enscribe-body')),
    'left-margin': edges(part('enscribe-book-dock--left')),
    'right-margin': edges(part('enscribe-book-dock--right')),
  };
};

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-contents-columns-'));
  let browser = null;
  try {
    for (const [file, source] of Object.entries(SOURCES)) {
      writeFileSync(join(dir, file), source, 'utf8');
      const out = file.replace(/\.emd$/, '.html');
      const r = spawnSync(process.execPath, [CLI, 'build', file, '-o', out], { encoding: 'utf8', cwd: dir });
      assert.equal(r.status, 0, r.stderr);
    }
    mkdirSync(join(dir, 'site'));
    for (const [file, source] of Object.entries(WEBSITE)) writeFileSync(join(dir, 'site', file), source, 'utf8');
    const site = spawnSync(process.execPath, [CLI, 'build', 'site.emd', '-o', 'out'],
      { encoding: 'utf8', cwd: join(dir, 'site') });
    assert.equal(site.status, 0, site.stderr);
    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: contents-columns in a real browser — no browser to run in (#874).');
      console.log('      Human check: an article with toc-location=right shows its text, then its contents; '
        + 'a book shows its chapter rail, its text and its on-this-page rail, in that order.');
      return;
    }
    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(false);
    const faults = [];
    const bookMargins = [];
    const span = (c) => (c ? `${Math.round(c.left)}–${Math.round(c.right)}` : 'nowhere');
    for (const { page, what, order, empty = 0 } of PAGES) {
      for (const width of WIDTHS) {
        await p.goto(pathToFileURL(join(dir, page)).href);
        await p.setViewport({ width, height: 900 });
        const where = `${what}, ${width} px`;
        const before = await p.eval(measure);
        const missing = order.filter((name) => !before[name]);
        if (missing.length) { faults.push(`${where}: no ${missing.join(', ')} shown`); continue; }
        for (let i = 1; i < order.length; i++) {
          const [a, b] = [before[order[i - 1]], before[order[i]]];
          if (a.right > b.left + 1) {
            const [left, right] = [order[i - 1], order[i]];
            faults.push(`${where}: the ${left} (${span(a)}) does not stand left of the ${right} (${span(b)})`);
          }
        }
        // As many columns as names: a part whose name the layout leaves out goes to a column the browser adds.
        if (before.tracks !== order.length + empty) {
          faults.push(`${where}: the grid has ${before.tracks} columns, not ${order.length + empty}`);
        }
        // A book's margin keeps its width with a box in it or none (#952): compared across the book pages below.
        if (before.book) bookMargins.push({ where, width, margins: before.margins });
        // Side by side: in one row of the grid, each part starts where the text starts.
        for (const name of order) {
          const [top, textTop] = [Math.round(before[name].top), Math.round(before.text.top)];
          if (Math.abs(top - textTop) > 2) {
            faults.push(`${where}: the ${name} starts at ${top} px, not beside the text (${textTop} px)`);
          }
        }
        const wide = (c) => c.right - c.left;
        const others = order.filter((name) => name !== 'text');
        if (others.some((name) => wide(before[name]) >= wide(before.text))) {
          const theirs = others.map((name) => `${name} ${Math.round(wide(before[name]))} px`).join(', ');
          faults.push(`${where}: the text (${Math.round(wide(before.text))} px) is not the widest column (${theirs})`);
        }
        // The parts in the reverse order in the page: each keeps its column.
        await p.eval(() => {
          const layout = document.querySelector('.enscribe-layout');
          layout.append(...[...layout.children].reverse());
        });
        const after = await p.eval(measure);
        for (const name of order) {
          const [a, b] = [before[name], after[name]];
          if (!b || Math.abs(a.left - b.left) > 1 || Math.abs(a.right - b.right) > 1) {
            faults.push(`${where}: with the parts reversed, the ${name} moves from ${span(a)} to ${span(b)}`);
          }
        }
      }
    }
    // None of these books puts its notes in the margin (which widen the right one; book-columns.test.js), so each
    // margin has one width on every book page at a window width, whether a list stands in it or not.
    for (const width of WIDTHS) {
      const here = bookMargins.filter((m) => m.width === width);
      for (const side of [0, 1]) {
        const odd = here.filter((m) => m.margins[side] !== here[0].margins[side]);
        for (const m of odd) faults.push(`${m.where}: the ${side ? 'right' : 'left'} margin is ${m.margins[side]}, on ${here[0].where} ${here[0].margins[side]}`);
      }
    }
    assert.deepEqual(faults, [], `the columns of each layout with a contents sidebar:\n  ${faults.join('\n  ')}`);
    console.log(`PASS: contents-columns — in ${PAGES.length} layouts with a contents sidebar, `
      + `at ${WIDTHS.join(' and ')} px, the parts stand side by side in the spec's order, the text is the widest, `
      + 'and each part keeps its column when the parts are reversed in the page (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
