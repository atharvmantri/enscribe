// A page of a website, as one file (#824; notes/specs/delivery-modes.md §Mode: Single-file, "A page of a website, as
// one file"). The site's build makes the copy from the same source as the page, beside it; the copy carries where the
// site is published, so its links to the site's pages and files lead there. In a real browser (Tier 2): the copy opens
// from the disk with no network, is edited and saved, and the saved file still leads to the site.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const SITE = 'https://example.org/site/';
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const PAPER = '<meta type=article slug=paper>\n<title | Paper>\n</meta>\n\nTake <a paper.html +download | this page as one file>.\n\nSee <a about | the about page>, <a about> and <a notes.txt | the notes>, or <a href="#fig:p" | the picture>.\n\n<fig #fig:p src=pic.png | A picture.>\n';
const FILES = {
  'index.emd': '<meta type=website>\n<title | Site>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n<item src="paper" | Paper>\n<item src="about" | About>\n</nav>\n',
  'home/index.emd': '<meta type=article slug=home>\n<title | Home>\n</meta>\n\nWords.\n',
  'paper/index.emd': PAPER,
  'paper/notes.txt': 'notes\n',
  'about/index.emd': '<meta type=article slug=about>\n<title | About us>\n</meta>\n\nAbout.\n',
};
const build = (src, out, ...more) => spawnSync(process.execPath, [CLI, 'build', join(src, 'index.emd'), '-o', out, ...more], { encoding: 'utf8' });

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-onefile-'));
  try {
    const src = join(dir, 'src');
    for (const [name, text] of Object.entries(FILES)) { mkdirSync(dirname(join(src, name)), { recursive: true }); writeFileSync(join(src, name), text); }
    writeFileSync(join(src, 'paper/pic.png'), Buffer.from(PNG, 'base64'));

    // ── (1) the site's build makes the copy, beside the page, from the same source ────────────────────
    const out = join(dir, 'out');
    const r = build(src, out, '--site-url', SITE, '--one-file', 'paper');
    assert.equal(r.status, 0, r.stderr);
    const copy = join(out, 'paper', 'paper.html');
    assert.ok(existsSync(copy), `the copy stands beside the page: ${r.stdout}`);
    const html = readFileSync(copy, 'utf8');
    const carried = /<template id="enscribe-source">([^]*?)<\/template>/.exec(html)?.[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    assert.equal(carried, PAPER, 'it carries the page\'s source as written');
    const inside = JSON.parse(/<script type="application\/json" id="enscribe-files">([^<]*)<\/script>/.exec(html)?.[1] ?? '{}');
    assert.deepEqual(Object.keys(inside), ['pic.png'], 'and the picture it shows (that it needs no network is a browser\'s to show, below)');
    assert.ok(!/notes\.txt/.test(r.stdout + r.stderr), `a file the page links to is on the site, so the run names none: ${r.stdout}`);
    const again = join(dir, 'again');
    assert.equal(build(src, again, '--site-url', SITE, '--one-file', 'paper').status, 0);
    assert.equal(readFileSync(join(again, 'paper', 'paper.html'), 'utf8'), html, 'built again, the same file: it cannot drift from the page');

    // ── (2) the published page: its download link, and its link previews at the site's address ───────────
    const page = readFileSync(join(out, 'paper', 'index.html'), 'utf8');
    assert.ok(/<a href="paper\.html" download>this page as one file<\/a>/.test(page), 'the page links to the copy, and asks the browser to save it');
    assert.ok(page.includes(`content="${SITE}assets/icon-512.png"`), 'its link preview names the address the build was told');
    assert.ok(!existsSync(join(out, 'home', 'home.html')) && !existsSync(join(out, 'about', 'about.html')), 'only the page asked for has a copy');

    // ── (3) what the build refuses, in plain words ─────────────────────────────────────────────────────
    const noUrl = build(src, join(dir, 'x'), '--one-file', 'paper');
    assert.ok(noUrl.status !== 0 && /--site-url/.test(noUrl.stderr), `a copy needs the site's address: ${noUrl.stderr}`);
    const noPage = build(src, join(dir, 'y'), '--site-url', SITE, '--one-file', 'nosuch');
    assert.ok(noPage.status !== 0 && /nosuch/.test(noPage.stderr), `a page the site does not have: ${noPage.stderr}`);
    const plain = build(src, join(dir, 'z'));
    assert.equal(plain.status, 0, plain.stderr);
    assert.ok(readFileSync(join(dir, 'z', 'paper', 'index.html'), 'utf8').includes('content="https://enscribe.org/assets/icon-512.png"'), 'a build not told the address keeps the previews\' address of today');

    // ── (4) the flag is about the page: an export leaves it out ─────────────────────────────────────────
    const jats = spawnSync(process.execPath, [CLI, 'export-jats', join(src, 'paper', 'index.emd')], { encoding: 'utf8' });
    assert.ok(jats.status === 0 && !/download/.test(jats.stdout), `the JATS export leaves the download flag out: ${jats.stderr}`);
    console.log('PASS: one-file site page — the site\'s build makes the copy beside the page, from its source; the page links to it to be saved; the previews take the site\'s address');

    await inBrowser(dir, copy);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inBrowser(dir, copy) {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: a page of a website as one file, in a real browser — no playwright/puppeteer driver importable.');
    console.log('      Human check: build a site with --site-url and --one-file, open the copy from the disk, follow its links, edit and save it.');
    return;
  }
  const browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
  try {
    const links = (p) => p.eval(() => Object.fromEntries([...document.querySelectorAll('article a')].map((a) => [a.textContent, `${a.getAttribute('href')}${a.hasAttribute('download') ? ' (saved)' : ''}`])));
    const LEADS = {
      'this page as one file': `${SITE}paper/paper.html (saved)`, 'the about page': `${SITE}about/`, 'About us': `${SITE}about/`,
      'the notes': `${SITE}paper/notes.txt`, 'the picture': '#fig:p',
    };
    const p = await browser.page(/* offline */ true);
    await p.goto(pathToFileURL(copy).href);
    await p.waitFor('article', 8000);
    assert.ok(await p.eval(() => !!document.querySelector('img[src^="data:"]')), 'opened from the disk with no network, the page stands, picture and all');
    assert.deepEqual(await links(p), LEADS, 'its links lead to the published site: a page by its name, a file beside the page, the copy itself; one within the page stays in it');

    // Edited and saved (the download path, as the tests of a one-file page take it), the saved file still leads there.
    await p.click('button[data-enscribe-mode="edit"]');
    await p.waitFor('.cm-content', 8000);
    await p.eval(() => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; v.dispatch({ changes: { from: v.state.doc.length, insert: '\nSAVED_824 here.\n' } }); });
    await p.eval(() => {
      Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
      window.__saved = null;
      const made = URL.createObjectURL.bind(URL);
      URL.createObjectURL = (blob) => { window.__saved = blob; return made(blob); };
    });
    await p.click('[data-edit-save]');
    const saved = await p.eval(async () => { for (let i = 0; i < 100 && !window.__saved; i++) await new Promise((r) => setTimeout(r, 20)); return window.__saved ? window.__saved.text() : null; });
    assert.ok(saved?.includes('SAVED_824'), 'Save wrote the edited source');
    const reopened = join(dir, 'saved.html');
    writeFileSync(reopened, saved);
    const q = await browser.page(true);
    await q.goto(pathToFileURL(reopened).href);
    await q.waitFor('article', 8000);
    assert.ok(await q.eval(() => document.querySelector('article').textContent.includes('SAVED_824')), 'the saved file, opened again with no network, has the edit');
    assert.deepEqual(await links(q), LEADS, 'and its links still lead to the published site');
    console.log('PASS: one-file site page — opened from the disk with no network, its links lead to the published site; edited and saved, so does the saved file (Tier 2)');
  } finally {
    await browser.close();
  }
}
