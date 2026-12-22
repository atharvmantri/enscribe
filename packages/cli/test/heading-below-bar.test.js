// #782 — a heading opened by its address stands below a website's top bar, in a wide window; below 900 px the bar
// scrolls away with the page.
//
// The website says once how tall its top bar is (master-document.md, the site chrome): the page measures the bar and
// writes its height in `--enscribe-site-nav-height` on the page's root, which, from 900 px up, keeps that much clear
// at the top of the page, the element that scrolls, so a heading it scrolls to stands below the bar. The bar keeps
// its own layout. Below 900 px the bar does not stay in place: it scrolls away with the page (ruled 2026-12-18), so a
// heading opened by its address stands at the top of the window, and nothing reads the height.
//
// Tier 1 (always): the styles a website page loads state the height once (a one-row bar's, for before the measuring),
//   in a rule for the page's root in the wide window, which also keeps the page's top clear; no other rule types a
//   number for it; and the page carries the script that measures the bar.
// Tier 2 (opportunistic, a real browser): on a website of the test's own, with a menu long enough to wrap, a heading
//   opened by its address on a page without a contents rail and on one with it, and a heading opened from the rail,
//   stands below the bar from 1600 to 900 px; the bar is the height the page states; with a long site name or a long
//   menu, a heading opened by its address stands below the bar too, the page does not scroll sideways, the corner's
//   controls stay in the window and the menu is no column (the review of the branch found these broken by a bar of
//   one fixed height); below 900 px the bar is not in place and a heading opened by its address is at the top of the
//   window, with the bar scrolled out of it.

import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../bin/enscribe.js');
const WIDE = [1600, 1300, 1100, 1000, 950, 900];
const NARROW = [700, 390];

// The test's website: a master with a menu that takes two rows at 900 px, as the docs site's does, and one at 1600,
// and two long pages, the second with a contents rail.
function writeSite(dir, name = 'Bar Test Site', more = ['Getting Started', 'Long Documents', 'Figures and Tables', 'Citations']) {
  writeFileSync(join(dir, 'index.emd'), [
    '<meta type=website>', `<title | ${name}>`, '</meta>', '',
    '<config repo="https://example.org/repo" editable />', '',
    '<nav>', '<item src="home" +homepage | Home>', '<item src="plain" | A Page Without a Rail>', '<item src="rail" | A Page With a Rail>',
    ...more.map((t, i) => `<item src="more${i}" | ${t}>`), '</nav>', '',
  ].join('\n'));
  const words = 'Words of the section, enough to take a few lines of the page so that it scrolls well past the window. '.repeat(3);
  const sections = Array.from({ length: 12 }, (_, i) => [`<# Section number ${i + 1} #>`, ...Array(4).fill(words)].join('\n\n')).join('\n\n');
  const page = (title, extra = '') => `<meta type=article>\n<title | ${title}>\n</meta>\n\n${extra}${sections}\n`;
  writeFileSync(join(dir, 'home.emd'), '<meta type=article>\n<title | Home>\n</meta>\n\nThe home page.\n');
  writeFileSync(join(dir, 'plain.emd'), page('A Page Without a Rail'));
  writeFileSync(join(dir, 'rail.emd'), page('A Page With a Rail', '<config toc toc-location=right />\n\n'));
  more.forEach((t, i) => writeFileSync(join(dir, `more${i}.emd`), `<meta type=article>\n<title | ${t}>\n</meta>\n\nA page.\n`));
}

/** The inside of each `@media` block of `css` whose condition matches `condition`. */
function mediaBlocks(css, condition) {
  const blocks = [];
  for (const m of css.matchAll(/@media\s*([^{]*)\{/g)) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < css.length && depth > 0) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') depth--;
      i++;
    }
    if (condition.test(m[1])) blocks.push(css.slice(m.index + m[0].length, i - 1));
  }
  return blocks;
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-heading-below-bar-'));
  try {
    writeSite(dir);
    const out = join(dir, 'out');
    const r = spawnSync(process.execPath, [CLI, 'build', join(dir, 'index.emd'), '-o', out], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr || r.stdout);
    const pages = { plain: join(out, 'a-page-without-a-rail', 'index.html'), rail: join(out, 'a-page-with-a-rail', 'index.html') };
    // Two sites with long names: a name that leaves the menu little room, and one that leaves it less than its widest
    // entry (the review's sizes: 65 and 104 characters).
    const named = {};
    const longMenu = ['Getting Started Quickly', 'Writing Long Documents', 'Figures and Tables', 'Citations and Notes', 'Publishing a Website',
      'Theorems and Proofs', 'Exporting to LaTeX', 'Importing from Word', 'Working with Data', 'Questions and Answers'];
    for (const [key, name, more] of [
      ['menu12', 'Bar Test Site', longMenu],
      ['n65', 'Proceedings of a Society for Industrial and Applied Mathematical Work', ['Getting Started', 'Long Documents', 'Figures and Tables', 'Citations']],
      ['n104', 'The Collected Lecture Notes of a Long Running Graduate Seminar on Statistical Field Theory and Its Uses', ['Getting Started', 'Figures', 'Citations']],
    ]) {
      const sub = join(dir, key);
      mkdirSync(sub);
      writeSite(sub, name, more);
      const built = spawnSync(process.execPath, [CLI, 'build', join(sub, 'index.emd'), '-o', join(sub, 'out')], { encoding: 'utf8' });
      assert.equal(built.status, 0, built.stderr || built.stdout);
      named[key] = join(sub, 'out', 'a-page-without-a-rail', 'index.html');
    }

    // ── Tier 1: the height, said once ─────────────────────────────────────────────────────────────────
    {
      const html = readFileSync(pages.rail, 'utf8');
      const css = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
      assert.equal((css.match(/--enscribe-site-nav-height\s*:/g) ?? []).length, 1, 'the bar\'s height is declared once');
      const typed = css.match(/var\(--enscribe-site-nav-height\s*,(?!\s*0px\s*\))[^)]*\)/g) ?? [];
      assert.deepEqual(typed, [], 'no rule types a number for the bar\'s height (a `0px` fallback, "no bar", is not one)');
      const root = mediaBlocks(css, /min-width:\s*900px/)
        .flatMap((block) => [...block.matchAll(/:root:has\(\.enscribe-site\)\s*\{([^}]*)\}/g)].map((m) => m[1]))
        .filter((body) => /--enscribe-site-nav-height\s*:/.test(body));
      assert.equal(root.length, 1, 'the height is declared on the page\'s root, in the wide window');
      assert.match(root[0], /scroll-padding-top\s*:[^;]*var\(--enscribe-site-nav-height\)/, 'the page keeps that much clear at its top');
      assert.equal((css.match(/scroll-padding-top\s*:/g) ?? []).length, 1, 'and nothing else keeps a top clear');
      assert.match(html, /<script>\(function bindBarHeight\(/, 'the page carries the script that measures the bar');
      console.log('PASS: heading-below-bar — the bar\'s height is said once, on the page\'s root in the wide window, which keeps that much clear');
    }

    // ── Tier 2: in a browser ──────────────────────────────────────────────────────────────────────────
    const driver = await detectDriver();
    const chromium = findChromium();
    if (!driver || (/-core$/.test(driver.name) && !chromium)) {
      console.log('SKIP: heading-below-bar Tier 2 — no headless browser driver importable (a heading opened by its address is unchecked in a browser)');
      return;
    }
    const browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
    try {
      const pg = await browser.page(true);
      const settle = () => pg.eval(() => new Promise((done) => setTimeout(done, 250)));
      // Where the bar and a section's heading stand, and how tall the page says the bar is.
      const measure = (id) => pg.eval((sectionId) => {
        const bar = document.querySelector('.enscribe-site-header').getBoundingClientRect();
        const section = document.getElementById(sectionId);
        const heading = (section.querySelector(':scope > section-title, :scope > header, h2, h3') ?? section).getBoundingClientRect();
        const probe = document.createElement('div');
        probe.style.height = 'var(--enscribe-site-nav-height)';
        document.body.append(probe);
        const stated = probe.getBoundingClientRect().height;
        probe.remove();
        return { barBottom: bar.bottom, barHeight: bar.height, top: heading.top, stated };
      }, id);
      const below = (m, label) => {
        assert.ok(m.top >= m.barBottom - 0.5, `${label}: the heading (top ${m.top}) stands below the bar (bottom ${m.barBottom})`);
        assert.ok(m.top <= m.barBottom + 48, `${label}: the page went to the heading (top ${m.top}, the bar's bottom ${m.barBottom})`);
        assert.ok(m.stated > 0 && Math.abs(m.barHeight - m.stated) <= 1, `${label}: the bar (${m.barHeight} px) is the height the page states (${m.stated} px)`);
      };
      for (const [name, file] of Object.entries(pages)) {
        for (const width of WIDE) {
          await pg.setViewport({ width, height: 800 });
          await pg.goto(`${pathToFileURL(file).href}?w=${width}#sec:section-number-7`);
          await settle();
          below(await measure('sec:section-number-7'), `the page ${name === 'rail' ? 'with' : 'without'} a rail, opened at a heading's address, ${width} px`);
          if (name === 'rail') {
            await pg.eval(() => window.scrollTo(0, 0));
            await pg.click('.enscribe-toc a[href="#sec:section-number-9"]');
            await settle();
            below(await measure('sec:section-number-9'), `a heading opened from the contents rail, ${width} px`);
          }
        }
      }
      console.log(`PASS: heading-below-bar Tier 2 — a heading opened by its address, on a page with a contents rail and on one without, and one opened from the rail, stands below the bar (${WIDE.join(', ')} px)`);
      for (const [key, file] of Object.entries(named)) {
        for (const width of [900, 1024, 1280]) {
          await pg.setViewport({ width, height: 800 });
          await pg.goto(`${pathToFileURL(file).href}?w=${width}`);
          await settle();
          const m = await pg.eval(() => {
            const corner = document.querySelector('.enscribe-site-header .enscribe-shell-actions').getBoundingClientRect();
            const rows = [...document.querySelectorAll('.enscribe-site-nav > *')].map((e) => Math.round(e.getBoundingClientRect().top));
            return { sideways: document.documentElement.scrollWidth - innerWidth, cornerRight: corner.right, width: innerWidth, items: rows.length, rows: new Set(rows).size };
          });
          const label = key === 'menu12' ? `a site with a menu of 12 entries, ${width} px` : `a site named in ${key.slice(1)} characters, ${width} px`;
          assert.ok(m.sideways <= 0, `${label}: the page does not scroll sideways (by ${m.sideways} px)`);
          assert.ok(m.cornerRight <= m.width, `${label}: the corner's controls stay in the window (right edge ${m.cornerRight} of ${m.width})`);
          assert.ok(m.rows < m.items, `${label}: the menu is no column (${m.items} entries in ${m.rows} rows)`);
          await pg.goto(`${pathToFileURL(file).href}?w=${width}#sec:section-number-7`);
          await settle();
          below(await measure('sec:section-number-7'), `${label}, a heading opened by its address`);
        }
      }
      console.log('PASS: heading-below-bar Tier 2 — with a long site name or a long menu, a heading opened by its address stands below the bar, the page does not scroll sideways, the corner stays in the window, and the menu is no column (900, 1024, 1280 px)');
      for (const width of NARROW) {
        await pg.setViewport({ width, height: 800 });
        await pg.goto(`${pathToFileURL(pages.plain).href}?w=${width}#sec:section-number-7`);
        await settle();
        const m = await pg.eval(() => {
          const bar = document.querySelector('.enscribe-site-header');
          const heading = document.getElementById('sec:section-number-7').getBoundingClientRect();
          return { position: getComputedStyle(bar).position, barBottom: bar.getBoundingClientRect().bottom, top: heading.top };
        });
        assert.notEqual(m.position, 'sticky', `${width} px: the bar is not in place (${m.position})`);
        assert.ok(Math.abs(m.top) <= 1, `${width} px: the heading opened by its address is at the top of the window (top ${m.top})`);
        assert.ok(m.barBottom <= 0, `${width} px: the bar has scrolled out of the window (its bottom at ${m.barBottom})`);
      }
      console.log(`PASS: heading-below-bar Tier 2 — below 900 px the bar scrolls away, and a heading opened by its address is at the top of the window (${NARROW.join(', ')} px)`);
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
