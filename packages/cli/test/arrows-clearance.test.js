// Gutter-chevron clearance — the width-sweep-vs-ALL-neighbors geometry guard (#420 follow-up).
//
// #420 gave the chapter-arrow chevrons CSS on website-embedded book pages, but its verification only
// checked chevron-vs-reading-column at ONE width (1280px). It missed chevron-vs-RAILS, and it missed
// that the chevron's fixed-position calc omitted the grid's own horizontal padding — so the right
// chevron sat ON the on-this-page rail at every desktop width. This guard closes the gap for good:
// across a viewport sweep, BOTH chevrons must rect-intersect NONE of {reading column, left chapter
// rail, right on-this-page rail, back-to-top} — on a book page with both rails, and on a page of a
// book with its chapter list off, whose left margin stays empty (#951, #952); and, below, in a book
// with margin notes or a moved list, clear of those too (#957).
//
// Tier 2 (opportunistic, the delivery-browser.mjs pattern): a real headless browser measures
// getBoundingClientRect. SKIP (loud, with a human-check note) when no driver is importable.

import assert from 'node:assert';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildShellActions, WEBSITE_NAV_CSS, buildEditFrame } from '@enscribejs/enscribe';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '../../..');
const CLI = join(ROOT, 'packages/cli/bin/enscribe.js');
const FIX = join(__dirname, 'fixtures');
const PKG_ENSCRIBE = join(ROOT, 'packages/enscribe');

// #718: the website's bar with the one control in it, and an article page Side by side below it, under the ACTUAL
// shipped CSS. The mode is the control's to set (browser.js offers Side by side from 60rem up), so the page is
// told it; a stand-in editor and tall content give both panes a real size. What the control does on a real page is
// checked on a real one-file page, below.
function buildWebsiteEditHarness(mode) {
  const css = ['src/interpreter/assets/default.css', 'src/shell/enscribe-shell.css'].map((f) => readFileSync(join(PKG_ENSCRIBE, f), 'utf8')).join('\n');
  const corner = buildShellActions({ modes: true, repoUrl: 'https://github.com/enscribejs/enscribe', settings: true, document: true })
    .replace('aria-label="What to show" hidden>', 'aria-label="What to show">').replace('data-edit-status role="status">', 'data-edit-status role="status">Changed here only');
  const frame = buildEditFrame()
    .replace('data-edit-pane="preview">', `$&<h1>Preview heading</h1>${'<p>Body paragraph.</p>'.repeat(30)}`)
    .replace('data-enscribe-mode="view"', `data-enscribe-mode="${mode}"`)
    .replace(/(data-edit-pane="source"[^>]*>)/, '$1<div class="cm-editor">editor stand-in</div>');
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
    `<style>${css}\n${WEBSITE_NAV_CSS}</style></head><body><div class="enscribe-site"><header class="enscribe-site-header">${corner}</header><div class="content">${frame}</div></div></body></html>`;
}

const WIDTHS = [984, 1000, 1040, 1100, 1160, 1200, 1240, 1288, 1300, 1360, 1440, 1560, 1700];
const NEIGHBORS = {
  column: '.enscribe-body',
  leftRail: '.enscribe-chapter-rail',
  rightRail: '.enscribe-onthispage',
  backToTop: '.enscribe-back-to-top',
  // #392/#430: the chrome corner (the shell-actions home — GitHub mark + the #430 settings gear).
  // On a website book page it sits in the sticky top bar's right edge; the chevrons are fixed at
  // 50vh — the sweep proves they never share a band at any width. The corner is now ALWAYS present (the
  // gear is unconditional), so this selector always matches; the OPEN-panel sweep below adds the gear's
  // expanded footprint.
  shellActions: '.enscribe-shell-actions',
};
const CHEVRONS = { prev: '.enscribe-chapter-arrow--prev', next: '.enscribe-chapter-arrow--next' };

function build(master, out) {
  const r = spawnSync(process.execPath, [CLI, 'build', master, '-o', out], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`build failed for ${master}: ${r.stderr || r.stdout}`);
}

export async function run_tests() {
  const driver = await detectDriver();
  const chromium = findChromium();
  if (!driver) {
    console.log('SKIP: chapter-arrow gutter clearance — no playwright/puppeteer driver importable.');
    console.log('      Human check: open a 3-col book page (the docs authoring guide), and a chapter of a book with');
    console.log('      chapter-nav=false, and resize 984→1700px; the ‹/› gutter chevrons must never touch the text');
    console.log('      or a rail.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-arrows-'));
  let browser = null;
  try {
    // The two rendered surfaces that carry CHAPTER_ARROWS_CSS on a book page with both rails, each
    // also with a book whose chapter list is off (#951, below):
    //  - a static WEBSITE book page (website-mini's `guide` book — the reported defect surface), and
    //  - a STANDALONE separate-pages book (master-book — the prompt's "confirm standalone unaffected").
    // The live-website SPA carries byte-identical CSS (the #420 co-travel guard) over the same grid, so
    // its chevron geometry equals the static page's; the live test harness is jsdom, which has no layout
    // engine to measure — so the static surfaces are the meaningful geometry coverage.
    build(join(FIX, 'website-mini/index.emd'), join(dir, 'web'));
    build(join(ROOT, 'packages/enscribe/test/fixtures/master-book/master-book.emd'), join(dir, 'book'));
    // #951: a book with its chapter list off leaves its left margin empty, and the chevron stands in the gap
    // left of the text (book-navigation.md, "The columns"; #952), on its own and as a website's page.
    const noRail = join(dir, 'norail');
    mkdirSync(noRail);
    const chapter = (n) => `<chapter | The ${n} chapter>\n\n${`Words of the ${n} chapter. `.repeat(60)}`
      + `\n\n<# A section #>\n\n${'Words of its section. '.repeat(60)}\n`;
    const noRailBook = '<meta type=book>\n<title | A book>\n</meta>\n\n<config chapter-nav=false />\n\n'
      + ['first', 'second', 'third'].map(chapter).join('\n');
    writeFileSync(join(noRail, 'book.emd'), noRailBook);
    writeFileSync(join(noRail, 'index.emd'), '<meta type=website>\n<title | No rail>\n</meta>\n\n'
      + '<config repo="https://github.com/enscribejs/enscribe" />\n\n'
      + '<nav>\n<item src="home" +homepage | Home>\n<item src="book" | The book>\n</nav>\n');
    writeFileSync(join(noRail, 'home.emd'), '<meta title="home" />\n\nThe home page.\n');
    build(join(noRail, 'book.emd'), join(dir, 'norail-book'));
    build(join(noRail, 'index.emd'), join(dir, 'norail-site'));
    const PAGES = [
      ['static website book page', join(dir, 'web/guide/first-chapter.html')],
      ['standalone book page', join(dir, 'book/counting-elephants.html')],
      ['standalone book page with chapter-nav=false', join(dir, 'norail-book/the-second-chapter.html')],
      ['static website book page with chapter-nav=false', join(dir, 'norail-site/a-book/the-second-chapter.html')],
    ];

    browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
    const page = await browser.page(false);
    for (const [label, htmlPath] of PAGES) {
      await page.goto(pathToFileURL(htmlPath).href);
      // #392 non-vacuity: the WEBSITE page must actually render the chrome corner (website-mini's
      // master carries `<config repo>`), else the shellActions clause below silently checks nothing.
      if (label.includes('website')) {
        const present = await page.eval(() => !!document.querySelector('.enscribe-shell-actions'));
        assert.ok(present, `${label}: the chrome corner (.enscribe-shell-actions) must render — the fixture carries <config repo>`);
      }
      // #951 non-vacuity: a chapter-nav=false page must be the book's one layout with no box in its left margin
      // (#952), and carry both chevrons, else the intersect checks below find nothing to check.
      if (label.includes('chapter-nav=false')) {
        const shape = await page.eval(() => ({
          layout: !!document.querySelector('.enscribe-layout--book'),
          leftBox: !!document.querySelector('.enscribe-book-dock--left'),
          prev: !!document.querySelector('.enscribe-chapter-arrow--prev'),
          next: !!document.querySelector('.enscribe-chapter-arrow--next'),
        }));
        assert.deepEqual(shape, { layout: true, leftBox: false, prev: true, next: true },
          `${label}: the book's layout, its left margin empty, with both chevrons`);
      }
      const failures = [];
      let minClearance = Infinity;
      for (const w of WIDTHS) {
        await page.setViewport({ width: w, height: 900 });
        const rects = await page.eval((sels) => {
          // Scroll to mid-document so the tall rails provably span the fixed chevron's vertical centre,
          // making the rect-intersect meaningful (not a false miss from the chevron being above/below).
          window.scrollTo(0, Math.max(0, document.body.scrollHeight / 2 - 450));
          const out = {};
          for (const [k, sel] of Object.entries(sels)) {
            const el = document.querySelector(sel);
            out[k] = el ? (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(el.getBoundingClientRect()) : null;
          }
          return out;
        }, { ...CHEVRONS, ...NEIGHBORS });

        const intersect = (a, b) => a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        for (const ck of Object.keys(CHEVRONS)) {
          for (const nk of Object.keys(NEIGHBORS)) {
            if (intersect(rects[ck], rects[nk])) failures.push(`${w}px: ${ck} ∩ ${nk}`);
          }
        }
        // Horizontal gutter clearance (the scroll-independent invariant): the chevron sits between the
        // content edge and the rail edge with room on each side.
        if (rects.next && rects.rightRail && rects.column) {
          minClearance = Math.min(minClearance, rects.rightRail.left - rects.next.right, rects.next.left - rects.column.right);
        }
        if (rects.prev && rects.leftRail && rects.column) {
          minClearance = Math.min(minClearance, rects.prev.left - rects.leftRail.right, rects.column.left - rects.prev.right);
        } else if (rects.prev && rects.column) {
          // No rail on the left: the chevron stands in the gap left of the text, its margin empty (#951, #952).
          minClearance = Math.min(minClearance, rects.column.left - rects.prev.right);
        }
      }
      assert.equal(failures.length, 0,
        `${label}: gutter chevrons must not intersect any neighbor across 984–1700px — got: ${failures.join('; ')}`);
      assert.ok(minClearance >= 4,
        `${label}: chevrons must keep a comfortable gutter clearance (>=4px each side); worst was ${minClearance}px`);
      console.log(`PASS: chapter-arrow clearance — ${label}: zero intersections 984–1700px; min gutter clearance ${minClearance}px (Tier 2)`);

      // #430: the OPEN settings panel is a bigger footprint than the closed corner, so it introduces two
      // real geometry risks the sweep must guard: (1) OFF-SCREEN spill at a narrow viewport (the panel
      // drops from the top-right, right-aligned, and must stay within the viewport), and (2) reaching down
      // onto the mid-viewport (50vh) CHEVRON band at a short viewport (a panel covering a gutter nav arrow
      // you might click). Both are checked across 984–1700px × {900,600}h. NOT checked: overlap with the
      // on-this-page / chapter RAILS — the panel is a TRANSIENT, opaque, z-130 dropdown anchored to the
      // top-right gear, which sits directly above the on-this-page rail, so it intentionally opens OVER the
      // rail (standard dropdown behaviour — it is on top and dismisses on Escape/outside-click), unlike the
      // #420 PERMANENT chevron-on-rail layout bug this file was born to catch. Only surfaces that render the
      // gear are checked (the website page carries it in the top bar; the standalone separate-pages book is
      // static HTML with no live corner, so it has no panel).
      const hasGear = await page.eval(() => !!document.querySelector('details.enscribe-shell-settings'));
      if (hasGear) {
        const panelFailures = [];
        for (const w of WIDTHS) {
          for (const h of [900, 600]) {
            await page.setViewport({ width: w, height: h });
            const r = await page.eval((sels, vh) => {
              window.scrollTo(0, Math.max(0, document.body.scrollHeight / 2 - vh / 2));
              const d = document.querySelector('details.enscribe-shell-settings');
              if (d) d.open = true;                              // reveal the panel (native [open])
              const out = { innerWidth: window.innerWidth };
              for (const [k, sel] of Object.entries(sels)) {
                const el = document.querySelector(sel);
                out[k] = el ? (({ left, right, top, bottom }) => ({ left, right, top, bottom }))(el.getBoundingClientRect()) : null;
              }
              return out;
            }, { panel: '.enscribe-settings-panel', prev: CHEVRONS.prev, next: CHEVRONS.next }, h);
            const p = r.panel;
            if (!p) { panelFailures.push(`${w}x${h}: panel did not render when opened`); continue; }
            if (p.left < -0.5 || p.right > r.innerWidth + 0.5) panelFailures.push(`${w}x${h}: panel off-screen (l ${p.left.toFixed(0)} r ${p.right.toFixed(0)} vw ${r.innerWidth})`);
            const hit = (b) => b && p.left < b.right && p.right > b.left && p.top < b.bottom && p.bottom > b.top;
            for (const nk of ['prev', 'next']) if (hit(r[nk])) panelFailures.push(`${w}x${h}: panel ∩ ${nk} (gutter chevron)`);
          }
        }
        assert.equal(panelFailures.length, 0,
          `${label}: the OPEN settings panel must stay on-screen and clear the gutter chevrons (984–1700px × {900,600}h) — got: ${panelFailures.join('; ')}`);
        console.log(`PASS: #430 settings-panel clearance — ${label}: open panel stays on-screen + clears the gutter chevrons across 984–1700px × {900,600}h`);
      }
    }

    // #957, #952: a book with margin notes, or with a list on another side, is laid out in the same columns as any
    // book (book-navigation.md, "The columns"): from 984 px up both chevrons stand in the gaps beside the text, clear
    // of the text, of the lists and of the margin notes, and the foot links stay. Checked side to side, so it holds
    // wherever the page is scrolled.
    const moved = join(dir, 'moved');
    mkdirSync(moved);
    const movedBook = (config) => '<meta type=book>\n<title | A book>\n</meta>\n\n' + `<config ${config} />\n\n`
      + ['first', 'second', 'third'].map((n) => `<chapter | The ${n} chapter>\n\n`
        + `${`Words of the ${n} chapter. `.repeat(40)}A note.<note | A note of the ${n} chapter.>\n\n`
        + `<# A section #>\n\n${'Words of its section. '.repeat(60)}\n`).join('\n');
    const MOVED = {
      'margin notes': 'note-position=margin',
      'margin notes, chapter-nav=false': 'chapter-nav=false note-position=margin',
      'the chapter list on the right': 'chapter-nav-side=right',
    };
    const movedFaults = [];
    for (const [what, config] of Object.entries(MOVED)) {
      const name = what.replace(/[^a-z]+/g, '-');
      writeFileSync(join(moved, `${name}.emd`), movedBook(config));
      build(join(moved, `${name}.emd`), join(dir, `moved-${name}`));
      await page.goto(pathToFileURL(join(dir, `moved-${name}`, 'the-second-chapter.html')).href);
      for (const w of [1000, 1300, 1600]) {
        await page.setViewport({ width: w, height: 900 });
        const seen = await page.eval(() => {
          const span = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right }; };
          const shown = (el) => el.getClientRects().length > 0;
          return {
            chevrons: [...document.querySelectorAll('.enscribe-chapter-arrow')].filter(shown).map(span),
            text: span(document.querySelector('.enscribe-body')),
            others: [...document.querySelectorAll('.enscribe-chapter-rail, .enscribe-onthispage, sidenote')].filter(shown)
              .map((el) => ({ what: el.localName === 'sidenote' ? 'a margin note' : 'a list', ...span(el) })),
            notes: [...document.querySelectorAll('sidenote')].filter(shown).length,
            foot: [...document.querySelectorAll('.enscribe-chapter-nav a')].filter(shown).length,
          };
        });
        const where = `${what}, ${w}px`;
        const across = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5;
        // Not vacuous: both chevrons are drawn, and a book with margin notes shows them in the margin.
        if (seen.chevrons.length !== 2) movedFaults.push(`${where}: ${seen.chevrons.length} chevron(s) drawn, not 2`);
        if (config.includes('note-position=margin') && !seen.notes) movedFaults.push(`${where}: no margin note shown`);
        for (const c of seen.chevrons) {
          if (across(c, seen.text)) movedFaults.push(`${where}: a chevron (${Math.round(c.left)}–${Math.round(c.right)}) stands across the text`);
          for (const o of seen.others) {
            if (across(c, o)) movedFaults.push(`${where}: a chevron (${Math.round(c.left)}–${Math.round(c.right)}) stands across ${o.what} (${Math.round(o.left)}–${Math.round(o.right)})`);
          }
        }
        if (!seen.foot) movedFaults.push(`${where}: no foot link to another chapter`);
      }
    }
    assert.deepEqual(movedFaults, [], `a book with margin notes or a moved list:\n  ${movedFaults.join('\n  ')}`);
    console.log(`PASS: chapter-arrow clearance — a book with ${Object.keys(MOVED).join('; ')} draws both chevrons from `
      + '984 px up, beside the text and clear of its lists and margin notes, and keeps its foot links (Tier 2)');

    // ── #718: the one control on a REAL one-file page, opened from disk, across phone to desktop ─────────
    //   (1) the row never covers the page's title, in any state (Ariel, 2026-12-15); it stays on-screen;
    //   (2) Side by side is offered from 60rem up, and shows the source entirely left of the page; below it there
    //       are two buttons, and Edit shows the source alone;
    //   (3) View after editing is laid out as it was before: the frame draws nothing of its own;
    //   (4) nothing overflows sideways.
    {
      const file = join(dir, 'one-control.html');
      const { html } = buildSingleFile({ master: join(FIX, 'delivery-doc.emd'), delivery: 'inlined', warn: () => {} });
      writeFileSync(file, html, 'utf8');
      const failures = [];
      for (const w of [360, 390, 600, 768, 959, 960, 1024, 1200, 1440, 1700]) {
        const p = await browser.page(true);
        await p.setViewport({ width: w, height: 900 });
        await p.goto(pathToFileURL(file).href);
        await p.waitFor('article', 8000);
        // The title is the page's <article-title>. The title block that holds it (<title-block>, #878) draws no box of its own.
        const look = () => p.eval(() => {
          // What is shown: laid out and in sight. In Edit the page is laid out but out of sight (#777), so it is not shown.
          const rect = (el) => { if (!el || !el.getClientRects().length || getComputedStyle(el).visibility === 'hidden') return null; const { left, right, top, bottom } = el.getBoundingClientRect(); return { left, right, top: top + window.scrollY, bottom: bottom + window.scrollY }; };
          const article = document.querySelector('article');
          return {
            title: rect(document.querySelector('article h1, article article-title')), article: rect(article),
            laidOut: article && article.getClientRects().length ? article.getBoundingClientRect().width : 0,
            source: rect(document.querySelector('.cm-editor')), row: rect(document.querySelector('.enscribe-shell-actions')),
            buttons: [...document.querySelectorAll('button[data-enscribe-mode]')].filter((b) => b.getClientRects().length).map((b) => b.textContent),
            wider: document.documentElement.scrollWidth - window.innerWidth,
          };
        });
        const check = (state, m) => {
          if (m.wider > 1) failures.push(`${w}px, ${state}: ${m.wider}px wider than the screen`);
          if (m.row.left < -0.5 || m.row.right > w + 0.5) failures.push(`${w}px, ${state}: the row of buttons leaves the screen`);
          const under = m.title ?? m.source;
          if (under && m.row.bottom > under.top) failures.push(`${w}px, ${state}: the row covers the ${m.title ? 'title' : 'source'} (row ends at ${Math.round(m.row.bottom)}, it begins at ${Math.round(under.top)})`);
        };
        const press = async (mode) => { await p.click(`button[data-enscribe-mode="${mode}"]`); await p.waitFor('.cm-content', 8000).catch(() => {}); await p.eval(() => new Promise((r) => setTimeout(r, 120))); return look(); };
        const before = await look();
        check('View', before);
        const wide = w >= 960;
        if (before.buttons.join() !== (wide ? 'View,Edit,Side by side' : 'View,Edit')) failures.push(`${w}px: the buttons are ${before.buttons.join()}`);
        const edit = await press('edit');
        check('Edit', edit);
        if (edit.article || !edit.source) failures.push(`${w}px: Edit must show the source alone`);
        // Out of sight, the page is laid out as in View, so what is drawn there (a diagram) measures itself (#777).
        if (Math.abs(edit.laidOut - (before.article.right - before.article.left)) > 0.5) failures.push(`${w}px: in Edit the page is ${Math.round(edit.laidOut)}px wide, and ${Math.round(before.article.right - before.article.left)}px in View: it must be laid out as in View`);
        if (wide) {
          const side = await press('side');
          check('Side by side', side);
          if (!side.source || !side.article || side.source.right > side.article.left + 0.5) failures.push(`${w}px: Side by side must show the source left of the page`);
        }
        const after = await press('view');
        check('View after editing', after);
        for (const part of ['title', 'article']) for (const edge of ['left', 'right', 'top']) {
          if (Math.abs(after[part][edge] - before[part][edge]) > 0.5) failures.push(`${w}px: after editing, the ${part}'s ${edge} edge is at ${after[part][edge]}, and was at ${before[part][edge]}`);
        }
      }
      assert.equal(failures.length, 0, `#718: the one control on a one-file page, 360–1700px — got: ${failures.join('; ')}`);
      console.log('PASS: #718 one control — on a real one-file page, 360–1700px: the row never covers the title; Side by side from 960px; in Edit the page is out of sight yet laid out as in View (#777); View after editing is laid out as before (Tier 2)');
    }

    // ── #718: the page in a narrow column, in print, and under the reader's eyes ─────────────────────────
    //   For an article with a contents list at a side, with margin notes, and with both:
    //   (1) Side by side lays the page out as on a narrow screen: the text has the column, the notes are at the end;
    //   (2) printing prints the page and nothing of the control, in every state;
    //   (3) the paragraph at the top of the window stays there, from View to Side by side and back.
    //   And the status is there for a screen reader before it has words, so that its first words are announced.
    {
      const failures = [];
      for (const [name, config] of Object.entries({ 'contents left': 'toc toc-location=left', 'contents right': 'toc toc-location=right', 'margin notes': 'note-position=margin', 'contents and margin notes': 'toc toc-location=left note-position=margin' })) {
        const source = join(dir, 'layout.emd');
        const paragraphs = Array.from({ length: 40 }, (_, i) => `${i % 8 ? '' : `<section #sec:s${i} | Part ${i / 8}>\n\n`}Paragraph ${i}. ${'Some words that fill a line or more of the page. '.repeat(6)}${i % 8 === 1 ? `<note | A note to paragraph ${i}.>` : ''}`);
        writeFileSync(source, `<meta type=article>\n<title | Layout>\n</meta>\n\n<config ${config} />\n\n${paragraphs.join('\n\n')}\n`, 'utf8');
        const file = join(dir, 'layout.html');
        writeFileSync(file, buildSingleFile({ master: source, delivery: 'inlined', warn: () => {} }).html, 'utf8');
        for (const w of [1000, 1400]) {
          const at = `${name}, ${w}px`;
          const p = await browser.page(true);
          await p.setViewport({ width: w, height: 900 });
          await p.goto(pathToFileURL(file).href);
          await p.waitFor('article', 8000);
          if (!(await p.axRoles('[data-edit-status]', 0)).includes('status')) failures.push(`${at}: the empty status is not in the accessibility tree`);
          const press = async (mode) => { await p.click(`button[data-enscribe-mode="${mode}"]`); await p.waitFor('.cm-content', 8000).catch(() => {}); await p.eval(() => new Promise((r) => setTimeout(r, 120))); };
          const visible = (sel) => p.eval((q) => [...document.querySelectorAll(q)].filter((el) => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden').length, sel);
          // The paragraph at the top of the window, and how far it is from the top.
          const top = () => p.eval(() => { const el = [...document.querySelectorAll('article p')].find((x) => x.getBoundingClientRect().height && x.getBoundingClientRect().bottom > 0); return [el.textContent.slice(0, 13), Math.round(el.getBoundingClientRect().top)]; });
          const scrollTo = (n) => p.eval((i) => { const el = [...document.querySelectorAll('article p')].find((x) => x.textContent.startsWith(`Paragraph ${i}.`)); window.scrollBy(0, el.getBoundingClientRect().top + 5); }, n);
          const same = (a, b) => a[0] === b[0] && Math.abs(a[1] - b[1]) <= 2;

          await scrollTo(17);
          const read = await top();
          await press('side');
          const beside = await top();
          if (!same(read, beside)) failures.push(`${at}: in View ${read} was at the top; in Side by side, ${beside}`);
          const m = await p.eval(() => {
            const width = (el) => Math.round(el.getBoundingClientRect().width);
            return { text: width(document.querySelector('article p')), column: width(document.querySelector('[data-edit-pane="preview"]')), wider: document.documentElement.scrollWidth - window.innerWidth };
          });
          if (m.text < m.column * 0.75) failures.push(`${at}: Side by side leaves the text ${m.text}px of its ${m.column}px column`);
          if (m.wider > 1) failures.push(`${at}: Side by side is ${m.wider}px wider than the screen`);
          if (config.includes('margin') && (await visible('sidenote') || !(await visible('note-list')))) failures.push(`${at}: in Side by side the notes must stand at the end`);
          await scrollTo(25);
          const left = await top();
          await press('view');
          const back = await top();
          if (!same(left, back)) failures.push(`${at}: in Side by side ${left} was at the top; in View, ${back}`);

          for (const mode of ['view', 'edit', 'side']) {
            await press(mode);
            await p.emulatePrint(true);
            const paper = [await visible('article p') > 0, await visible('.cm-editor'), await visible('.enscribe-shell-actions')];
            if (paper.join() !== 'true,0,0') failures.push(`${at}: printed from ${mode}: the page ${paper[0] ? 'is' : 'is not'} there, ${paper[1]} editors, ${paper[2]} rows of buttons`);
            await p.emulatePrint(false);
          }
        }
      }
      assert.equal(failures.length, 0, `#718: the page in a narrow column, in print and in its place — got:\n  ${failures.join('\n  ')}`);
      console.log('PASS: #718 one control — with a contents list, margin notes or both: Side by side keeps the text readable, printing prints the page, and the reader\'s paragraph stays at the top (Tier 2)');
    }

    // ── #718: the same on a website: nothing overflows, the bar holds the row, and the standalone page's widening
    //    (84rem) does not cap the site's chrome ────────────────────────────────────────────────────────────
    {
      const failures = [];
      const page2 = await browser.page(false);
      for (const w of [390, 600, 768, 959, 960, 1024, 1200, 1440, 1700]) {
        const wide = w >= 960;
        const file = join(dir, `website-edit-${wide ? 'side' : 'edit'}.html`);
        writeFileSync(file, buildWebsiteEditHarness(wide ? 'side' : 'edit'), 'utf8');
        await page2.goto(pathToFileURL(file).href);
        await page2.setViewport({ width: w, height: 900 });
        const m = await page2.eval(() => {
          // What is shown: laid out and in sight (in Edit the page is laid out, out of sight, #777).
          const rect = (sel) => { const el = document.querySelector(sel); return el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden' ? (({ left, right }) => ({ left, right }))(el.getBoundingClientRect()) : null; };
          return { wider: document.documentElement.scrollWidth - window.innerWidth, source: rect('.enscribe-edit-pane--source'), preview: rect('.enscribe-edit-pane--preview'), row: rect('.enscribe-shell-actions'), site: rect('.enscribe-site') };
        });
        if (m.wider > 1) failures.push(`${w}px: ${m.wider}px wider than the screen`);
        if (m.row.left < -0.5 || m.row.right > w + 0.5) failures.push(`${w}px: the row of buttons leaves the screen`);
        if (wide && m.source.right > m.preview.left + 0.5) failures.push(`${w}px: the source is not left of the page`);
        if (!wide && m.preview) failures.push(`${w}px: Edit must show the source alone`);
        if (w > 1344 && m.site.right < w - 24) failures.push(`${w}px: the site's chrome is capped at ${Math.round(m.site.right)}px`);
      }
      assert.equal(failures.length, 0, `#718: the one control on a website, 390–1700px — got: ${failures.join('; ')}`);
      console.log('PASS: #718 one control — on a website, 390–1700px: no overflow, the row on-screen, the site full-bleed (Tier 2)');
    }
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run_tests();
