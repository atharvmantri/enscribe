// #782 — a heading opened by its address stands below a website's top bar, in a wide window.
//
// The website says once how tall its top bar is (master-document.md, the site chrome): `--enscribe-site-nav-height`
// on the page's root, from 900 px up. The bar is at least that tall, and the page, the element that scrolls, keeps
// that much clear at its top, so a heading it scrolls to stands below the bar. Below 900 px the bar is as it was;
// whether it stays in place there waits for Ariel (#782).
//
// Tier 1 (always): the styles a website page loads state the height once, in a rule for the page's root in the wide
//   window, which also keeps the page's top clear; no other rule types a number for it.
// Tier 2 (opportunistic, a real browser): on a website of the test's own, with a menu long enough to wrap, a heading
//   opened by its address on a page without a contents rail and on one with it, and a heading opened from the rail,
//   stands below the bar from 1600 to 900 px; the bar is the height the page states; below 900 px the bar stays in
//   place, as it was.

import assert from 'node:assert/strict';
import { join, dirname } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '../bin/enscribe.js');
const WIDE = [1600, 1300, 1100, 1000, 950, 900];
const NARROW = [700, 390];

// The test's website: a master with a menu that takes two rows of the bar at 900 px (as the docs site's does) and
// one at 1600, and two long pages, the second with a contents rail. A menu that needs a third row makes the bar
// taller than it says: the limit master-document.md states.
function writeSite(dir) {
  const more = ['Getting Started', 'Long Documents', 'Figures and Tables', 'Citations'];
  writeFileSync(join(dir, 'index.emd'), [
    '<meta type=website>', '<title | Bar Test Site>', '</meta>', '',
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
      for (const width of NARROW) {
        await pg.setViewport({ width, height: 800 });
        await pg.goto(`${pathToFileURL(pages.plain).href}?w=${width}#sec:section-number-7`);
        await settle();
        const position = await pg.eval(() => getComputedStyle(document.querySelector('.enscribe-site-header')).position);
        assert.equal(position, 'sticky', `${width} px: the bar stays in place, as it was (the phone waits for Ariel, #782)`);
      }
      console.log(`PASS: heading-below-bar Tier 2 — below 900 px the bar is as it was (${NARROW.join(', ')} px)`);
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
