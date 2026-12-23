// A wide table stays inside the reading column (#703; notes/specs/render-quality.md RQ-DOC-S6,
// RQ-FRM-S3).
//
// A table wider than the reading column used to be drawn past it: under a contents rail (whose words
// then lay on the table's), into the page margin, past the window. The rule belongs to the stylesheet,
// not to one page, so this builds four documents of its own — an article, an article with its contents
// on the right, a book's chapter page and a website page — each holding a table of words and code, a
// table of numbers (nothing in it can break) and a short table. In a real browser, at three window
// widths, light and dark, every table must:
//   - end inside the reading column, and let the page itself not slide sideways;
//   - when its rows are wider than its box, scroll so that its last column can be reached;
//   - keep its caption inside the column.
// Once per page, at 1366px:
//   - each table is still a table to assistive technology: the browser's accessibility tree gives it the
//     role table, with as many rows, column headers and cells as it has;
//   - a keyboard reader reaches a table that scrolls and moves it with the arrow keys: from the link
//     just before it, Tab lands on the table (or on a link inside it), and ArrowRight scrolls it.
//
// Tier 2 (the delivery-browser.mjs pattern): SKIP, loudly, when no browser driver is importable.

import assert from 'node:assert';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'bin', 'enscribe.js');

// The tables every document holds. The first is wide because of code that cannot break; the second
// because of fifteen columns of numbers; the third is short. A link before each wide table is where
// the keyboard check starts; the first table holds a link of its own (a reference) in a cell.
const BODY = `<section #sec:words | A table of words and code>

A paragraph before the table, long enough to show where the reading column ends on the right side of the page. The next table can be skipped: go to <a href="#sec:numbers" | the table of numbers>.

| Source form | Case | Enscribe | Disposition | What is lost | Reported |
|---|---|---|---|---|---|
| \`MacroAlreadyDefined[command=\\examplecommand]\` | a command defined twice in one preamble | \`proposition[numbered=false]\` | degrades | The second definition is kept; see <xref @sec:narrow>. | yes |
| \`RawInline[format=tex]\` | raw text in a paragraph | \`inline-code[format=tex]\` | maps | Nothing. | no |
| \`Span.smallcaps[lang=fr]\` | a span with a language | \`span[lang=fr].smallcaps\` | maps with a choice | The class and the language are kept. | no |
| \`Div.callout-note[collapse=true]\` | a folded callout | \`aside[type=note]\` | degrades | It is no longer folded. | yes |

<section #sec:numbers | A table of numbers>

Nothing in the next table can break, so it cannot be made narrower. Skip it: go to <a href="#sec:narrow" | the short table>.

<table #tab:readings csv caption="Readings from fourteen sensors over four days, one column per sensor.">
Day,S01,S02,S03,S04,S05,S06,S07,S08,S09,S10,S11,S12,S13,S14
Monday,1203.55,1198.20,1210.75,1188.04,1201.66,1195.31,1207.92,1199.18,1204.47,1191.83,1206.29,1197.65,1202.14,1209.38
Tuesday,1201.12,1199.85,1208.43,1190.57,1203.09,1196.74,1205.26,1200.91,1202.38,1193.16,1204.82,1198.03,1201.57,1207.64
Wednesday,1204.71,1197.36,1211.02,1189.68,1200.25,1194.87,1208.53,1198.44,1205.19,1192.40,1207.11,1196.92,1203.38,1210.06
Thursday,1202.93,1200.48,1209.67,1187.79,1202.84,1197.13,1206.35,1201.27,1203.66,1190.95,1205.74,1199.21,1200.83,1208.49
</table>

<section #sec:narrow | A short table>

| Word | Meaning |
|---|---|
| maps | One construct here, one there. |
| degrades | It comes through weaker. |

A closing paragraph after the tables.
`;

const DOCUMENTS = {
  'article.emd': `<meta type=article>\n<title | Wide tables in an article>\n</meta>\n\n${BODY}`,
  'article-rail.emd': `<meta type=article>\n<title | Wide tables beside a contents rail>\n</meta>\n\n<config toc toc-location=right />\n\n${BODY}`,
  'book.emd': `<meta type=book>\n<book-title | Wide tables in a book>\n</meta>\n\n<chapter | First chapter>\n\n${BODY}\n<chapter | Second chapter>\n\n<section | Only section>\n\nThe second chapter.\n`,
  'site/index.emd': `<meta type=website>\n<title>Tables</title>\n</meta>\n\n<nav>\n<item src="wide" +homepage | Wide tables>\n</nav>\n`,
  'site/wide/index.emd': `<meta type=article slug=wide>\n<title | Wide tables on a website page>\n</meta>\n\n<config toc toc-location=right />\n\n${BODY}`,
};

// [what a failure calls the page, the source to build, the output (a file, or a folder), the page to open]
const PAGES = [
  ['an article (article.html)', 'article.emd', 'article.html', 'article.html'],
  ['an article with its contents on the right (article-rail.html)', 'article-rail.emd', 'article-rail.html', 'article-rail.html'],
  ["a book's chapter page (book/first-chapter.html)", 'book.emd', 'book', 'book/first-chapter.html'],
  ['a website page (site/index.html)', 'site/index.emd', 'site', 'site/index.html'],
];
const WIDTHS = [1920, 1366, 390];

// In the page: every table, measured against the reading column and the rails beside it.
function measure() {
  const col = (document.querySelector('main.enscribe-body') || document.querySelector('article')).getBoundingClientRect();
  const rails = [...document.querySelectorAll('nav.enscribe-toc, nav.enscribe-onthispage')]
    .filter((n) => { const s = getComputedStyle(n); const r = n.getBoundingClientRect(); return r.width > 0 && s.display !== 'none' && /sticky|fixed/.test(s.position); })
    .map((n) => n.getBoundingClientRect());
  const tables = [...document.querySelectorAll('table')].map((t) => {
    const b = t.getBoundingClientRect();
    const label = (t.querySelector('table-label')?.textContent || '').trim() || 'a table';
    const head = [...(t.rows[0]?.cells || [])].slice(0, 3).map((c) => c.textContent.trim()).join(' | ');
    const caption = t.caption ? t.caption.getBoundingClientRect() : null;
    // Its last column, once the box is scrolled all the way.
    const before = t.scrollLeft;
    t.scrollLeft = t.scrollWidth;
    const cells = t.rows[0] ? [...t.rows[0].cells] : [];
    const lastRight = cells.length ? cells[cells.length - 1].getBoundingClientRect().right : b.right;
    t.scrollLeft = before;
    return {
      name: `${label.replace(/\.$/, '')} (${head} …)`,
      past: Math.round(b.right - col.right),
      underRail: rails.some((r) => r.left >= col.right - 1 && r.left < b.right && r.right > b.left),
      lastPastBox: Math.round(lastRight - b.right),
      captionPast: caption ? Math.round(caption.right - col.right) : 0,
    };
  });
  return { tables, sideways: document.documentElement.scrollWidth > window.innerWidth + 1 };
}

export async function run_tests() {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: #703 wide tables — no playwright/puppeteer driver is importable. Left for a human: in a browser, '
      + 'a table wider than the page scrolls sideways inside its own box and nothing of it lies under the contents rail.');
    return;
  }
  const chromium = /-core$/.test(driver.name) ? findChromium() : undefined;
  if (/-core$/.test(driver.name) && !chromium) {
    console.log(`SKIP: #703 wide tables — ${driver.name} is importable but no Chromium binary was found; left for a human.`);
    return;
  }

  const dir = mkdtempSync(join(tmpdir(), 'enscribe-wide-tables-'));
  let browser;
  try {
    for (const [name, src] of Object.entries(DOCUMENTS)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), src);
    }
    mkdirSync(join(dir, 'out'));
    for (const [, src, out] of PAGES) {
      const r = spawnSync(process.execPath, [CLI, 'build', join(dir, src), '-o', join(dir, 'out', out)], { encoding: 'utf8' });
      assert.strictEqual(r.status, 0, `wide-tables: building ${src} failed:\n${r.stderr}`);
    }
    browser = await openBrowser(driver, chromium);
    const failures = [];

    for (const [label, , , open] of PAGES) {
      const url = pathToFileURL(join(dir, 'out', open)).href;
      for (const scheme of ['light', 'dark']) {
        for (const width of WIDTHS) {
          const page = await browser.page(false);
          await page.emulateColorScheme(scheme);
          await page.setViewport({ width, height: 900 });
          await page.goto(url);
          const m = await page.eval(measure);
          const at = `${label} at ${width}px (${scheme})`;
          for (const t of m.tables) {
            if (t.past > 1) failures.push(`${at}: ${t.name} ends ${t.past}px past the reading column${t.underRail ? ', under the contents rail' : ''}`);
            if (t.lastPastBox > 1) failures.push(`${at}: ${t.name}'s last column cannot be reached: it stays ${t.lastPastBox}px past the table's box when the box is scrolled to its end`);
            if (t.captionPast > 1) failures.push(`${at}: ${t.name}'s caption ends ${t.captionPast}px past the reading column`);
          }
          if (m.sideways) failures.push(`${at}: the page slides sideways`);
        }
      }

      // Once per page: assistive technology still meets tables, and the keyboard reaches a table that scrolls.
      const page = await browser.page(false);
      await page.setViewport({ width: 1366, height: 900 });
      await page.goto(url);
      const shape = await page.eval(() => [...document.querySelectorAll('table')].map((t) => ({
        rows: t.rows.length, headers: t.querySelectorAll('th').length, cells: t.querySelectorAll('td').length,
        label: (t.querySelector('table-label')?.textContent || 'a table').trim().replace(/\.$/, ''),
      })));
      for (const [i, s] of shape.entries()) {
        const roles = await page.axRoles('table', i);
        const count = (re) => roles.filter((r) => re.test(r)).length;
        const got = { role: roles[0], rows: count(/^row$/), headers: count(/^columnheader$/), cells: count(/^(cell|gridcell)$/) };
        if (got.role !== 'table' || got.rows !== s.rows || got.headers !== s.headers || got.cells !== s.cells) {
          failures.push(`${label}: ${s.label} is not exposed as a table with its rows, column headers and cells (accessibility tree: ${JSON.stringify(got)}, the table has ${JSON.stringify({ rows: s.rows, headers: s.headers, cells: s.cells })})`);
        }
      }
      for (const [start, which] of [['[id="sec:words"] > p a', 0], ['[id="sec:numbers"] > p a', 1]]) {
        await page.focus(start);
        await page.press('Tab');
        const reached = await page.eval((i) => { const t = document.querySelectorAll('table')[i]; const a = document.activeElement; return { on: a === t, inside: t.contains(a), scrolls: t.scrollWidth > t.clientWidth + 1, label: (t.querySelector('table-label')?.textContent || 'a table').trim().replace(/\.$/, '') }; }, which);
        if (!reached.inside) { failures.push(`${label}: Tab from the link before ${reached.label} does not reach it (the table ${reached.scrolls ? 'scrolls but does not take focus' : 'does not scroll'})`); continue; }
        for (let k = 0; k < 5; k++) await page.press('ArrowRight');
        await new Promise((r) => setTimeout(r, 800));   // keyboard scrolling is animated
        const moved = await page.eval((i) => document.querySelectorAll('table')[i].scrollLeft, which);
        if (!(moved > 0)) failures.push(`${label}: ${reached.label} has keyboard focus ${reached.on ? 'itself' : 'on a link inside it'}, but ArrowRight does not scroll it`);
      }
    }

    if (failures.length) {
      assert.fail(`wide-tables: ${failures.length} failure(s):\n  ` + failures.slice(0, 40).join('\n  ') + (failures.length > 40 ? `\n  … and ${failures.length - 40} more` : ''));
    }
    console.log(`PASS: #703 wide tables — in an article, beside a contents rail, in a book and on a website page, at ${WIDTHS.join(', ')}px, light and dark: every table keeps to the reading column and scrolls to its last column, its caption reads inside the column, no page slides sideways; each table is still a table to assistive technology, and the keyboard reaches and scrolls a wide one (${driver.name})`);
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
