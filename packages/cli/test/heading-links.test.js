// A heading's address and the sign that shows it, where a command writes a document (#643; notes/specs/toc-and-
// numbering.md, "A heading's address"). The rule itself is held by packages/enscribe/test/heading-addresses.test.js.
//
// Here: the address and the sign are the page's alone. No export and no rewritten or imported source holds either. On a
// built website a heading's link stays on its page. And in a real browser (Tier 2, the delivery-browser.mjs pattern):
// who sees the sign, and when; what pressing it does; that it takes no room; that an address in Greek is found.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { exportPandocTree } from '../src/pandoc-export.js';
import { pageFileNames } from '../src/static-website.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const run = (...args) => {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, `enscribe ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

const BODY = `<# Methods and materials #>

Words. <xref @sec:own>.

<## Results ##>

Words.

<# Results #>

Words.

<# Μέθοδοι #>

Words.

<# #sec:own | Own #>

Words.
`;
const article = (config = '') => `<meta type=article>\n<title | T>\n</meta>\n\n${config}${BODY}`;
const OFF = '<config heading-links=false />\n\n';
// What only the page may hold.
const PAGES_OWN = /enscribe-heading-link|Link to this heading|sec[:-](?:results|methods|μέθοδοι)/;

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-heading-links-'));
  const file = (name, text) => { const p = join(dir, name); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return p; };
  let browser = null; let server = null;
  try {
    const on = file('on.emd', article()); const off = file('off.emd', article(OFF));
    assert.ok(PAGES_OWN.test(run('render', on, '--fragment')), 'the page holds both');

    // ── No export, no source ────────────────────────────────────────────────────────────────────────────────
    const jats = run('export-jats', on);
    assert.ok(/<sec id="sec:own">/.test(jats) && !PAGES_OWN.test(jats), 'JATS holds the author\'s id and nothing of the page\'s');
    assert.equal(jats, run('export-jats', off), 'and is the same with the signs off');
    for (const to of ['quarto', 'latex']) {
      const tree = (p) => JSON.stringify(exportPandocTree(readFileSync(p, 'utf8'), p, { table: to }).tree);
      const written = tree(on);
      assert.ok(/sec.own/.test(written) && !PAGES_OWN.test(written), `the export to ${to} holds the author's id and nothing of the page's`);
    }
    for (const how of [['lift'], ['lower'], ['lower', '--markdown']]) {
      const source = run(...how, on);
      assert.ok(/sec:own/.test(source) && !PAGES_OWN.test(source), `${how.join(' ')} writes the author's id and nothing of the page's`);
    }
    console.log('PASS: heading links — neither the address nor the sign is in an export (JATS, Quarto, LaTeX) or in a lifted or lowered source');

    // ── A built website ─────────────────────────────────────────────────────────────────────────────────────
    file('site/index.emd', '<meta type=website>\n<title | S>\n</meta>\n\n<nav>\n<item src="a" +homepage | A>\n<item src="b" | B>\n<item src="c" | C>\n</nav>\n');
    file('site/a/index.emd', `<meta type=article>\n<title | A>\n</meta>\n\n<config toc />\n\n<# Results #>\n\nOn A, see <xref @sec:results> and <a href="#sec:results" | those of B>.\n`);
    file('site/b/index.emd', '<meta type=article>\n<title | B>\n</meta>\n\n<# The `<p>` element #>\n\nReal words of B.\n\n<# #sec:results | Results #>\n\nOn B.\n');
    file('site/c/index.emd', '<meta type=book>\n<title | C>\n</meta>\n\n<chapter | One>\n\n<# Results #>\n\nIn C.\n');
    run('build', join(dir, 'site/index.emd'), '-o', join(dir, 'web'));
    const a = readFileSync(join(dir, 'web/index.html'), 'utf8');
    assert.ok(/<li><a href="#sec:results">Results<\/a>/.test(a), 'a page\'s contents list leads to the page\'s own heading, though another page\'s author gave a heading the same id');
    assert.ok(/class="enscribe-heading-link" href="#sec:results"/.test(a), 'and so does the sign');
    assert.ok(/<a href="b\/#sec:results" class="xref"/.test(a), 'and a reference goes to the heading its author named');
    assert.ok(/<a href="b\/#sec:results">those of B<\/a>/.test(a), 'and so does a link its author wrote');
    assert.ok(readFileSync(join(dir, 'web/b/index.html'), 'utf8').includes('<meta name="description" content="Real words of B.">'), 'a page\'s description is its first paragraph, also after a heading that names a tag');
    const c = readFileSync(join(dir, 'web/c/one.html'), 'utf8');
    assert.ok(!/href="[^"]+#sec:results"/.test(c.replace(/href="one\.html#/g, '')), 'a book\'s chapter on the website: "On this page" and the sign stay on it');
    console.log('PASS: heading links — on a built website, a contents list and a heading\'s sign lead to their own page');

    // ── Words in an attribute are no tag ──────────────────────────────────────────────────────────────────────
    assert.deepEqual(pageFileNames('<h2>A</h2><a aria-label="Link to this heading: The <pre> element"></a><img src="a.png"><pre>src="no.png"</pre><img alt="a <code> drawn" src="b.png"><code>src="no.png"</code>').shown, ['a.png', 'b.png'],
      'a page\'s pictures are found after a heading or a description that names a tag');
    console.log('PASS: heading links — a build finds a page\'s pictures after a heading that names a tag');

    // ── In a browser ────────────────────────────────────────────────────────────────────────────────────────
    const driver = await detectDriver();
    if (!driver) {
      console.log('SKIP: heading links in a browser — no playwright/puppeteer driver importable.');
      console.log('      Human check: point at a heading, then Tab to it, then open the page on a phone and print it: the # shows, shows, always shows, never shows.');
      return;
    }
    const LONG = 'A heading whose words run over the whole width of a narrow window and then on to a second line of it';
    const look = file('look.emd', article().replace('<# Methods and materials #>', `<# ${LONG} #>\n\nWords.\n\n<# Methods and materials #>`));
    const plain = file('plain.emd', readFileSync(look, 'utf8').replace('</meta>\n\n', `</meta>\n\n${OFF}`));
    run('render', look, '-o', join(dir, 'look.html')); run('render', plain, '-o', join(dir, 'plain.html'));
    browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
    const url = pathToFileURL(join(dir, 'look.html')).href;
    const SIGN = '[id="sec:methods-and-materials"] > section-title > .enscribe-heading-link'; const TITLE = '[id="sec:methods-and-materials"] > section-title';
    const seen = (page) => page.eval((sel) => { const s = getComputedStyle(document.querySelector(sel)); return { shown: s.display !== 'none' && s.visibility === 'visible' && Number(s.opacity) > 0, drawn: getComputedStyle(document.querySelector(sel), '::before').content }; }, SIGN);

    // A browser without a screen has no mouse, and says that nothing hovers. To stand for a screen with a mouse, the
    // page is told that the one rule for `(hover: none)` is not for it; the phone below reads the rule as it stands.
    const mouse = (p) => p.eval(() => {
      const rules = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } }).filter((r) => r.conditionText === '(hover: none)' && r.cssText.includes('enscribe-heading-link'));
      for (const rule of rules) rule.media.mediaText = 'not all';
      return rules.length;
    });
    // Showing it moves nothing, and the page does not slide. On paper the page stands as it does with the signs off.
    const lines = (p) => p.eval(() => ({ wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, titles: [...document.querySelectorAll('section-title, sub-section-title, article-title')].filter((t) => !t.closest('.tippy-box')).map((t) => Math.round(t.getBoundingClientRect().height)) }));
    const WIDTHS = Array.from({ length: 35 }, (_, i) => 320 + 20 * i); const printed = new Map();
    const bare = await browser.page(false); await bare.goto(pathToFileURL(join(dir, 'plain.html')).href);
    await bare.emulatePrint(true);
    for (const width of WIDTHS) { await bare.setViewport({ width, height: 900 }); printed.set(width, await lines(bare)); }

    const page = await browser.page(false);
    await page.setViewport({ width: 1000, height: 900 });
    await page.goto(url);
    assert.equal(await mouse(page), 1, 'one rule shows the sign where nothing hovers');
    assert.deepEqual(await seen(page), { shown: false, drawn: '"#"' }, 'a reader who only reads sees no sign');
    await page.hover(TITLE);
    assert.equal((await seen(page)).shown, true, 'the pointer on the heading: the sign shows');
    await page.hover(SIGN);
    assert.deepEqual(await page.eval((sel) => { const s = getComputedStyle(document.querySelector(sel)); const probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--enscribe-text-secondary)'; const secondary = getComputedStyle(probe).color; probe.remove(); return [s.color === secondary, s.textDecorationLine]; }, SIGN), [true, 'none'], 'the pointer on the sign: it keeps its colour, with no line under it');
    await page.hover('article-title');
    assert.equal((await seen(page)).shown, false, 'and goes with the pointer');
    // From the top of the page, Tab reaches each sign in turn.
    const reached = [];
    for (let i = 0; i < 8; i++) {
      await page.press('Tab');
      reached.push(await page.eval(() => { const e = document.activeElement; return e.matches('.enscribe-heading-link') ? [e.getAttribute('aria-label'), Number(getComputedStyle(e).opacity) > 0] : null; }));
    }
    assert.ok(reached.some((r) => r?.[0] === 'Link to this heading: Methods and materials' && r[1]), `the keyboard reaches the sign, which then shows: ${JSON.stringify(reached)}`);
    const roles = await page.axRoles(TITLE, 0);
    assert.ok(roles.includes('heading') && roles.includes('link'), `a heading, and a link beside it: ${roles}`);
    await page.click('[id="sec:μέθοδοι"] .enscribe-heading-link');
    assert.equal(decodeURIComponent(await page.eval(() => location.hash)), '#sec:μέθοδοι', 'pressing the sign puts the address into the address bar');
    await page.emulatePrint(true); await page.hover(TITLE);
    assert.equal((await seen(page)).shown, false, 'on paper there is none');
    await page.emulatePrint(false);

    // And each sign stands after its heading's last word, on that line, within the heading's own box.
    const astray = (p) => p.eval(() => [...document.querySelectorAll('.enscribe-heading-link')].filter((sign) => {
      const box = sign.parentElement.getBoundingClientRect(); const at = sign.getBoundingClientRect();
      const words = [...sign.previousElementSibling.getClientRects()]; const last = words[words.length - 1];
      return at.right > box.right + 1 || at.left < last.right - 1 || at.top > last.bottom || at.bottom < last.top;
    }).map((sign) => sign.getAttribute('href')));
    for (const width of WIDTHS) {
      await page.setViewport({ width, height: 900 });
      await page.hover('article-title'); const unseen = await lines(page);
      await page.hover(TITLE); const shown = await lines(page);
      assert.deepEqual(shown, unseen, `at ${width}px a sign that shows moves no heading`);
      assert.deepEqual(await astray(page), [], `at ${width}px each sign stands after its heading's last word, in the heading's box`);
      assert.equal(shown.wide, 0, `at ${width}px the page does not slide sideways`);
      await page.emulatePrint(true);
      assert.deepEqual(await lines(page), printed.get(width), `at ${width}px, printed, the headings stand as they do with the signs off`);
      await page.emulatePrint(false);
    }

    const phone = await browser.page(false, { phone: true });
    await phone.goto(url);
    assert.equal(await phone.eval(() => matchMedia('(hover: none)').matches), true, 'the browser stands for a screen where nothing hovers');
    assert.equal((await seen(phone)).shown, true, 'on a phone the sign always shows');
    const touch = await phone.eval((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return [b.width, b.height]; }, SIGN);
    assert.ok(touch[0] >= 24 && touch[1] >= 24, `and is large enough for a finger: ${touch}`);

    console.log(`PASS: heading links — in a real browser: on hover, by keyboard, always on a phone, never on paper; pressing one gives the address; it moves nothing and stays in the column from 320 to 1000px (Tier 2, ${driver.name})`);

    // ── An address in Greek, opened as a link from outside ──────────────────────────────────────────────────
    const TALL = `${'Words of the page.\n\n'.repeat(120)}`;
    file('greek.emd', `<meta type=article>\n<title | T>\n</meta>\n\n${TALL}<# Μέθοδοι #>\n\nHere.\n\n${TALL}`);
    file('greekbook.emd', '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src=one.emd | One>\n');
    file('one.emd', `${TALL}<# Μέθοδοι #>\n\nHere.\n\n${TALL}`);
    mkdirSync(join(dir, 'out'));
    run('render', join(dir, 'greek.emd'), '-o', join(dir, 'out/greek.html'));
    run('build', join(dir, 'greekbook.emd'), '-o', join(dir, 'out/book'));
    run('build', join(dir, 'greekbook.emd'), '--live', '-o', join(dir, 'out/live'));
    file('greeksite/index.emd', '<meta type=website>\n<title | S>\n</meta>\n\n<nav>\n<item src="first" +homepage | First>\n<item src="page" | Page>\n</nav>\n');
    file('greeksite/first/index.emd', '<meta type=article>\n<title | First>\n</meta>\n\nWords.\n');
    file('greeksite/page/index.emd', readFileSync(join(dir, 'greek.emd'), 'utf8'));
    run('build', join(dir, 'greeksite/index.emd'), '--live', '-o', join(dir, 'out/site'));
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.emd': 'text/plain; charset=utf-8' };
    server = createServer((q, res) => { const p = decodeURIComponent(new URL(q.url, 'http://x').pathname); try { const bytes = readFileSync(join(dir, 'out', p)); res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(bytes); } catch { res.writeHead(404).end(); } });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const at = `http://127.0.0.1:${server.address().port}`;
    for (const [what, address] of [['a built page', '/greek.html'], ['a chapter\'s page', '/book/one.html'], ['a live book', '/live/index.html?chapter=one'], ['a live website', '/site/index.html?page=t']]) {
      const p = await browser.page(false); await p.setViewport({ width: 1000, height: 700 });
      await p.goto(`${at}${address}#${encodeURIComponent('sec:μέθοδοι')}`);
      await p.waitFor('[id="sec:μέθοδοι"]', 15000);
      let top = null;
      for (let i = 0; i < 60; i++) { top = await p.eval(() => document.getElementById('sec:μέθοδοι').getBoundingClientRect().top); if (Math.abs(top) < 200) break; await new Promise((r) => setTimeout(r, 100)); }
      assert.ok(Math.abs(top) < 200, `${what}: the address opens at its heading (it stands at ${Math.round(top)}px)`);
    }
    console.log('PASS: heading links — an address in Greek opens at its heading: a built page, a chapter\'s page, a live book, a live website (Tier 2)');
  } finally {
    await browser?.close();
    server?.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
