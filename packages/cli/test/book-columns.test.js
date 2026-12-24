// The columns of a book (notes/specs/book-navigation.md, "The columns"; #952). How many lists a book shows, where they
// stand and how wide its text is are separate settings, and none changes another. In a real browser, for every
// combination of the lists (each on or off, on either side, the combined list), and with margin notes, on the cover, on a
// chapter with sections and on one without, on the book's own pages, on one page, on a website and in the live folder:
//
// - in a window with room for the three columns (1600 px), the text is as wide as an article's, on every page;
// - in narrower windows (1100 px, and 950 px, where the arrows stand at the chapter's foot), the text narrows alike on
//   every page;
// - at each width the text stands in one place, and a book with margin notes in another one of its own (its notes
//   widen the right margin);
// - in a window below the breakpoint (800 px) the page is one column, and the text is as wide as an article's again;
// - no list stands on the text, no chapter arrow stands on the text or on a list, and a chapter between two others
//   shows both arrows beside its text where the window is wide enough for them (984 px), and none there below.
//
// Skipped, by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');

// Each combination: its <config> words, and whether its notes stand in the margin.
const CONFIGS = {
  'default': '',
  'chapter list off': 'chapter-nav=false',
  'on-this-page off': 'on-this-page=false',
  'both lists off': 'chapter-nav=false on-this-page=false',
  'chapter list right': 'chapter-nav-side=right',
  'on-this-page left': 'on-this-page-side=left',
  'both lists left': 'on-this-page-side=left chapter-nav-side=left',
  'combined list': 'combined-nav',
  'margin notes': 'note-position=margin',
  'margin notes, chapter list off': 'note-position=margin chapter-nav=false',
};
const inMargin = (config) => config.includes('note-position=margin');

// The book's three chapters, each a file of its own (the live folder reads them): the first and the third with
// sections, the second, between them, with none. Each chapter marks a note.
const CHAPTERS = [['first', true], ['second', false], ['third', true]];
const words = (n, k) => `Words of the ${n} chapter, enough to fill a line of text. `.repeat(k);
const chapter = (n, sections) => `${words(n, 12)}A note.<note | A note of the ${n} chapter.>\n\n`
  + (sections ? `<# A section #>\n\n${words(n, 30)}\n\n<# Another section #>\n\n${words(n, 30)}\n` : `${words(n, 30)}\n`);
const master = (config) => '<meta type=book>\n<title | A book>\n</meta>\n\n' + (config ? `<config ${config} />\n\n` : '')
  + CHAPTERS.map(([n]) => `<chapter src="${n}.emd" | The ${n} chapter>`).join('\n') + '\n';
const ARTICLE = `<meta type=article>\n<title | An article>\n</meta>\n\n${'Words of the article, enough to fill a line. '.repeat(30)}\n`;

// The pages to look at: the cover, the first chapter (sections) and the second (none, and an arrow each side).
const PAGES = { 'cover': null, 'chapter with sections': 'the-first-chapter', 'chapter without sections': 'the-second-chapter' };
const WIDTHS = [1600, 1100, 950, 800];
const ARROWS_BESIDE = 984;   // CHAPTER_ARROWS_CSS: from this width the arrows stand beside the text

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.emd': 'text/plain', '.svg': 'image/svg+xml' };
const serve = async (root) => {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '');
    let p = join(root, rel);
    if (p.startsWith(root) && existsSync(p) && statSync(p).isDirectory()) p = join(p, 'index.html');
    if (!p.startsWith(root) || !existsSync(p) || !statSync(p).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[extname(p)] ?? 'application/octet-stream' });
    res.end(readFileSync(p));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return server;
};

const build = (cwd, args) => {
  const r = spawnSync(process.execPath, [CLI, 'build', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, `build ${args.join(' ')} in ${cwd}: ${r.stderr}`);
};

/** The text's box (the reading column, or an article's first paragraph), each list's box, and each chapter arrow drawn
 *  beside the text (fixed in place). */
const measure = () => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
  const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const body = document.querySelector('.enscribe-body');
  const text = body ?? [...document.querySelectorAll('p')].find((p) => shown(p) && p.textContent.length > 200);
  const lists = [...document.querySelectorAll('.enscribe-chapter-rail, .enscribe-onthispage')].filter(shown).map(box);
  const arrows = [...document.querySelectorAll('.enscribe-chapter-arrow')]
    .filter((a) => shown(a) && getComputedStyle(a).position === 'fixed').map(box);
  return { text: text ? box(text) : null, lists, arrows };
};

const overlaps = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;

export async function run_tests() {
  const use = await browserToUse();
  if (!use) {
    console.log('SKIP: book-columns in a real browser — no browser to run in (#874).');
    console.log('      Human check: build a book with chapter-nav=false, open a chapter with sections and one without, '
      + 'and the cover, at 1600 px: the text has the same width and place on each, and the arrows stand beside it.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-book-columns-'));
  let browser = null;
  let server = null;
  try {
    writeFileSync(join(dir, 'article.emd'), ARTICLE, 'utf8');
    build(dir, ['article.emd', '-o', 'article.html']);
    const books = {};
    for (const [name, config] of Object.entries(CONFIGS)) {
      const book = join(dir, name.replace(/[^a-z]+/g, '-'));
      const site = join(book, 'site');
      mkdirSync(site, { recursive: true });
      for (const folder of [book, site]) {
        for (const [n, s] of CHAPTERS) writeFileSync(join(folder, `${n}.emd`), chapter(n, s), 'utf8');
        writeFileSync(join(folder, 'book.emd'), master(config), 'utf8');
      }
      build(book, ['book.emd', '-o', 'own']);
      build(book, ['book.emd', '--single-page', '--toc', '-o', 'one.html']);
      build(book, ['book.emd', '--live', '-o', 'live']);
      writeFileSync(join(site, 'home.emd'), '<meta title="home" />\n\nThe home page.\n', 'utf8');
      writeFileSync(join(site, 'site.emd'), '<meta type=website>\n<title | A site>\n</meta>\n\n<nav>\n'
        + '<item src="home" +homepage | Home>\n<item src="book" | The book>\n</nav>\n', 'utf8');
      build(site, ['site.emd', '-o', 'out']);
      books[name] = book;
    }
    server = await serve(dir);
    const port = server.address().port;

    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(false);
    const faults = [];
    const rows = [];
    for (const width of WIDTHS) {
      await p.setViewport({ width, height: 900 });
      await p.goto(pathToFileURL(join(dir, 'article.html')).href);
      const article = (await p.eval(measure)).text;
      assert.ok(article, 'the article shows its text');
      for (const [name, config] of Object.entries(CONFIGS)) {
        const book = books[name];
        const rel = book.slice(dir.length + 1);
        for (const [page, stem] of Object.entries(PAGES)) {
          const urls = {
            'own pages': pathToFileURL(join(book, 'own', `${stem ?? 'index'}.html`)).href,
            'website': pathToFileURL(join(book, 'site', 'out', 'a-book', `${stem ?? 'index'}.html`)).href,
            'live folder': `http://127.0.0.1:${port}/${rel}/live/${stem ? `?chapter=${stem}` : ''}`,
          };
          // One page holds the whole book: its column is looked at once, with the chapter with sections.
          if (stem === 'the-first-chapter') urls['one page'] = pathToFileURL(join(book, 'one.html')).href;
          for (const [surface, url] of Object.entries(urls)) {
            await p.goto(url);
            if (surface === 'live folder') {
              await p.waitFor('.enscribe-body', 8000);
              await p.eval(async (want) => {
                for (let i = 0; i < 200; i++) {
                  const body = document.querySelector('.enscribe-body');
                  if (body && (!want || body.textContent.includes(want))) return;
                  await new Promise((r) => setTimeout(r, 20));
                }
              }, stem ? `Words of the ${stem.split('-')[1]} chapter` : '');
            }
            const seen = await p.eval(measure);
            const where = `${name}, ${page}, ${surface}, ${width} px`;
            if (!seen.text) { faults.push(`${where}: no text`); continue; }
            rows.push({ where, width, notes: inMargin(config), left: seen.text.left, wide: seen.text.right - seen.text.left });
            for (const l of seen.lists) {
              if (overlaps(l, seen.text)) faults.push(`${where}: a list (${Math.round(l.left)}–${Math.round(l.right)}) stands on the text (${Math.round(seen.text.left)}–${Math.round(seen.text.right)})`);
            }
            for (const a of seen.arrows) {
              if (overlaps(a, seen.text)) faults.push(`${where}: a chapter arrow (${Math.round(a.left)}–${Math.round(a.right)}) stands on the text (${Math.round(seen.text.left)}–${Math.round(seen.text.right)})`);
              for (const l of seen.lists) {
                if (overlaps(a, l)) faults.push(`${where}: a chapter arrow (${Math.round(a.left)}–${Math.round(a.right)}) stands on a list (${Math.round(l.left)}–${Math.round(l.right)})`);
              }
            }
            const want = width >= ARROWS_BESIDE ? 2 : 0;
            if (stem === 'the-second-chapter' && surface !== 'one page' && seen.arrows.length !== want) {
              faults.push(`${where}: ${seen.arrows.length} chapter arrows beside the text, not ${want}`);
            }
          }
        }
      }
      // In a window with room, and in one column, the text is as wide as an article's.
      if (width === 1600 || width === 800) {
        for (const r of rows.filter((x) => x.width === width && Math.abs(x.wide - (article.right - article.left)) > 1)) {
          faults.push(`${r.where}: the text is ${Math.round(r.wide)} px wide, not ${Math.round(article.right - article.left)} px as an article's`);
        }
      }
      // One width and one place on every page, and with margin notes one place of their own.
      for (const notes of [false, true]) {
        const group = rows.filter((x) => x.width === width && x.notes === notes);
        const [first] = group;
        for (const r of group) {
          if (Math.abs(r.wide - first.wide) > 1 || Math.abs(r.left - first.left) > 1) {
            faults.push(`${r.where}: the text is at ${Math.round(r.left)}, ${Math.round(r.wide)} px wide; at ${first.where} it is at ${Math.round(first.left)}, ${Math.round(first.wide)} px wide`);
          }
        }
      }
    }
    assert.deepEqual(faults, [], `a book's text and its arrows, in every combination of its lists:\n  ${faults.join('\n  ')}`);
    console.log(`PASS: book-columns — in ${Object.keys(CONFIGS).length} combinations of a book's lists and notes, on its `
      + `cover and two chapters, on its own pages, one page, a website and the live folder (${rows.length} pages looked at), `
      + `the text has one width and one place at each of ${WIDTHS.join(', ')} px, as wide as an article's at 1600 and 800 px, `
      + 'no list stands on the text, and no chapter arrow on the text or a list (Tier 2)');
  } finally {
    if (browser) await browser.close();
    if (server) server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await run_tests();
