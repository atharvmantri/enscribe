// #773: no note is hidden (notes/specs/sidenotes.md). Every note a page marks is on that page, and in sight once: in the
// margin or in a list, on a wide screen, on a narrow one, on paper, and Side by side in the editor. For an article
// and a book, with one note in the margin or all of them, collected per chapter, per section or for the whole book,
// in one page or a page for each chapter and the cover, alone, in a website and live.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
// Each note says what it is. In the margin there is no place for one in a table's cell, nor for one that holds a list.
const MIXED = `One <note position=margin | MARGIN note.> and <note #note:own | END note.> and <note position=foot | FOOT note.> words, as <xref @note:own> says.

<note position=margin>
BLOCK note.

- with a list
</note>

| A | B |
|---|---|
| ${'some words '.repeat(12)} | a cell <note position=margin \\| TABLE note.> |
`;
const KINDS = ['MARGIN', 'END', 'FOOT', 'BLOCK', 'TABLE'];
/** Where a note of this kind is in sight, where there is room for the margin. `all`: the document sets them all there. */
const wide = (kind, all) => (kind === 'MARGIN' || (all && (kind === 'END' || kind === 'FOOT')) ? 'margin' : 'list');
const ARTICLES = { single: '', all: '<config note-position=margin />', toc: '<config toc toc-location=left />' };
const BOOKS = { chapter: '', box: '', all: 'note-position=margin', document: 'note-scope=document', section: 'note-scope=section', 'document-all': 'note-scope=document note-position=margin' };

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-notes-'));
  mkdirSync(join(dir, 'out'));
  const write = (name, text) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text, 'utf8'); };
  const build = (...args) => { const r = spawnSync(process.execPath, [CLI, 'build', ...args], { encoding: 'utf8', cwd: dir }); assert.equal(r.status, 0, r.stderr); };
  let browser = null;
  try {
    for (const [name, config] of Object.entries(ARTICLES)) {
      write(`src/${name}.emd`, `<meta type=article>\n<title | Article>\n</meta>\n\n${config}\n\n<section #sec:a | Part>\n\n${MIXED}`);
      build(`src/${name}.emd`, '-o', `out/article-${name}.html`);
    }
    for (const [name, config] of Object.entries(BOOKS)) {
      write(`src/${name}/index.emd`, `<meta type=book slug=${name}>\n<title | Book>\n</meta>\n\n<config ${config} />\n\n${name === 'box' ? '' : 'Before <note position=margin | MARGIN note.> the <note | END note.> chapters.\n\n'}<chapter src=one.emd />\n\n<chapter src=two.emd />\n`);
      write(`src/${name}/one.emd`, `<meta title="One" />\n\n<section #sec:${name} | Part>\n\n${name === 'box' ? '<minipage>\nIn a box <note position=margin | MARGIN note.>.\n</minipage>\n' : MIXED.replaceAll('note:own', `note:${name}`)}`);
      write(`src/${name}/two.emd`, '<meta title="Two" />\n\nPlain <note | END note.> words.\n');
      build(`src/${name}/index.emd`, '-o', `out/${name}`);
      build(`src/${name}/index.emd`, '--single-page', '-o', `out/${name}-single.html`);
    }
    write('src/site.emd', `<meta type=website>\n<title | Site>\n</meta>\n\n<nav>\n<item src="single" +homepage | Article>\n${Object.keys(BOOKS).map((b) => `<item src="${b}" | ${b}>`).join('\n')}\n</nav>\n`);
    write('src/single/index.emd', readFileSync(join(dir, 'src/single.emd'), 'utf8'));
    build('src/site.emd', '-o', 'out/site');
    const pages = readdirSync(join(dir, 'out'), { recursive: true }).map(String).filter((n) => n.endsWith('.html')).sort();
    const marks = (html) => [...html.matchAll(/<sup[^>]*data-note-id="([\w:-]+)"/g)].map((m) => m[1]);
    const marked = pages.filter((n) => marks(readFileSync(join(dir, 'out', n), 'utf8')).length);

    // On each page, each note it marks has its entry in a list.
    const missing = marked.flatMap((n) => { const html = readFileSync(join(dir, 'out', n), 'utf8'); return marks(html).filter((id) => html.split(`<li id="${id}"`).length !== 2).map((id) => `${n}: ${id}`); });
    assert.ok(marked.length >= 24, `there are pages to look at: ${marked.join(', ')}`);
    assert.deepEqual(missing, [], 'each note a page marks is listed on that page, once');
    const led = marked.filter((n) => /one\.html$/.test(n) && !n.includes('box')).filter((n) => !/<a href="#note:[a-z-]+"[^>]*class="xref"/.test(readFileSync(join(dir, 'out', n), 'utf8')));
    assert.deepEqual(led, [], 'a reference to a note leads to it on the same page, wherever the book lists it');
    console.log(`PASS: notes-in-sight — on ${marked.length} pages, each note that is marked is listed on the same page (#773)`);

    const driver = await detectDriver();
    if (!driver) {
      console.log('SKIP: notes-in-sight in a real browser — no playwright/puppeteer driver importable.');
      console.log('      Human check: a page with one note in the margin and one at the end shows both, at any width.');
      return;
    }
    browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
    // In order, what each marked note is and where it is in sight; and whether a list stands there with nothing in it.
    const look = () => {
      const shows = (el) => el != null && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const whole = (el) => { const b = el.getBoundingClientRect(); for (let box = el.parentElement; box; box = box.parentElement) { if (getComputedStyle(box).overflowX === 'visible' || box === document.documentElement || box === document.body) continue; const c = box.getBoundingClientRect(); if (b.left < c.left - 1 || b.right > c.right + 1) return false; } return b.left >= 0 && b.right <= innerWidth + 1; };
      const seen = [...document.querySelectorAll('sup[data-note-id]')].map((sup) => {
        const copy = sup.nextElementSibling?.localName === 'sidenote' ? sup.nextElementSibling : null;
        const entry = document.getElementById(sup.dataset.noteId);
        return [/[A-Z]{3,}/.exec(entry?.textContent ?? copy?.textContent ?? '')?.[0], [shows(copy) && whole(copy) && 'margin', shows(entry) && 'list'].filter(Boolean).join('+') || 'NOWHERE'];
      });
      const empty = [...document.querySelectorAll('note-list')].some((list) => shows(list) && ![...list.querySelectorAll('li')].some(shows));
      return empty ? [...seen, ['an empty list']] : seen;
    };
    const failures = [];
    const compare = (where, seen, want) => {
      if (seen.length === 0) failures.push(`${where}: no note at all`);
      for (const [kind, is] of seen) if (!KINDS.includes(kind)) failures.push(`${where}: ${kind}`); else if (is !== want(kind)) failures.push(`${where}: the ${kind} note is in sight ${is}, not ${want(kind)}`);
    };
    const p = await browser.page(false);
    const met = new Set();
    for (const name of marked) {
      await p.goto(pathToFileURL(join(dir, 'out', name)).href);
      for (const [where, width, paper, want] of [['wide', 1500, false, (kind) => wide(kind, name.includes('all'))], ['narrow', 400, false, () => 'list'], ['on paper', 700, true, () => 'list']]) {
        await p.setViewport({ width, height: 900 }); await p.emulatePrint(paper);
        const seen = await p.eval(look); seen.forEach(([kind]) => met.add(kind));
        compare(`${name}, ${where}`, seen, want);
      }
      if (name.startsWith('site/')) {
        await p.setViewport({ width: 800, height: 900 }); await p.emulatePrint(false);
        const bounds = await p.eval(() => {
          const el = document.querySelector('.enscribe-site .enscribe-layout--margin');
          if (!el) return null;
          const rect = el.getBoundingClientRect();
          return { left: rect.left, right: rect.right };
        });
        if (!bounds) failures.push(`${name}, website at 800 px: no margin layout`);
        else if (bounds.left < 1 || bounds.right > 799) failures.push(`${name}, website at 800 px: margin layout runs to ${Math.round(bounds.left)}–${Math.round(bounds.right)} px`);
      }
      await p.emulatePrint(false);
    }
    assert.deepEqual([...met].sort(), [...KINDS].sort(), 'each kind of note was there to be seen');
    // Live. Side by side an article is laid out as on a narrow screen, however wide the window.
    const live = async (master, search = '') => {
      const file = join(dir, 'live.html');
      writeFileSync(file, buildSingleFile({ master: join(dir, master), delivery: 'inlined', warn: () => {} }).html, 'utf8');
      const q = await browser.page(true); await q.setViewport({ width: 1500, height: 900 });
      await q.goto(pathToFileURL(file).href + search); await q.waitFor('sup[data-note-id]', 8000); return q;
    };
    for (const name of Object.keys(ARTICLES)) {
      const q = await live(`src/${name}.emd`);
      compare(`${name}, live`, await q.eval(look), (kind) => wide(kind, name === 'all'));
      await q.click('button[data-enscribe-mode="side"]'); await q.waitFor('.cm-content', 8000); await q.eval(() => new Promise((r) => setTimeout(r, 150)));
      compare(`${name}, Side by side`, await q.eval(look), () => 'list');
    }
    for (const name of Object.keys(BOOKS)) for (const search of name === 'box' ? ['?chapter=one'] : ['', '?chapter=one']) {
      const q = await live(`src/${name}/index.emd`, search);
      compare(`${name}${search}, live`, await q.eval(look), (kind) => wide(kind, name.includes('all')));
      await q.setViewport({ width: 400, height: 900 });
      compare(`${name}${search}, live, narrow`, await q.eval(look), () => 'list');
    }
    assert.deepEqual(failures, [], `#773: every note is in sight once:\n  ${failures.join('\n  ')}`);
    console.log(`PASS: notes-in-sight — #773: in a real browser, on ${marked.length} pages, wide, narrow, on paper and Side by side, every note is in sight once (Tier 2)`);
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
