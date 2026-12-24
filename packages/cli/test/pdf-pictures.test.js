// A picture in PDF is shown from the SVG a build makes of it (#907; notes/specs/delivery-modes.md, "A picture in PDF").
// Written for the slice pdf-pictures (design-real-paper-faults-3, accepted in reply 29-70 with three conditions):
//   - the page names `<name>.pdf.svg`, and the PDF's name beside it; a URL is left as it is;
//   - each surface that builds a page makes the SVG where it places the files the page shows, of the first page: a page
//     built into another folder or into the document's own, a live folder, a website's page, a one-file page;
//   - a build writes into its own output only: the document's folder holds what it held;
//   - a PDF of several pages is said once, naming the file; no pdftocairo is said once, naming each picture.
// The PDFs are written here, as PDF's own text, so every input is one this file wrote.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { extname, join } from 'node:path';
import { run } from '../src/cli.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const failures = [];
const skipped = [];
const hasPdftocairo = spawnSync('pdftocairo', ['-v'], { encoding: 'utf8' }).error === undefined;
const check = (name, fn, needsPoppler = true) => {
  if (needsPoppler && !hasPdftocairo) { skipped.push(name); return; }
  try { fn(); console.log(`  ${name}`); } catch (err) { failures.push(name); console.log(`  FAILED: ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); }
};

/** A PDF of `pages` pages, each a blue box, written as PDF's own text, its offsets counted. */
function pdfOf(pages = 1) {
  const objs = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Kids [${Array.from({ length: pages }, (_, i) => `${3 + 2 * i} 0 R`).join(' ')}] /Count ${pages} >>`];
  for (let i = 0; i < pages; i++) {
    const stream = '0 0 1 rg 10 10 80 30 re f';
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 50] /Contents ${4 + 2 * i} 0 R >>`, `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const at = objs.map((o, i) => { const here = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return here; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

const sink = () => { const s = { text: '', write(chunk) { s.text += chunk; return true; } }; return s; };
/** The command, run here, with what it writes, and what it warns (the build's lines go to the console's warnings). */
function invoke(argv) {
  const out = sink(), err = sink();
  const warned = [];
  const was = console.warn;
  console.warn = (...a) => { warned.push(a.join(' ')); };
  try {
    const code = run(argv, { stdout: out, stderr: err });
    return { code, out: out.text, err: err.text, warned };
  } finally { console.warn = was; }
}
/** A folder of files, made from a map of paths to texts. */
function folderOf(files) {
  const root = mkdtempSync(join(tmpdir(), 'enscribe-pdf-pictures-'));
  for (const [path, text] of Object.entries(files)) { mkdirSync(join(root, path, '..'), { recursive: true }); writeFileSync(join(root, path), text); }
  return root;
}
/** Every file under a folder, its path from the folder, sorted. */
const listing = (dir, at = '') => readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listing(dir, join(at, e.name)) : [join(at, e.name)])).sort();
const isSvgOfTheBox = (text) => /^<\?xml[^>]*\?>\s*<svg\b/.test(text) && /fill="rgb\(0%, 0%, 100%\)"/.test(text);
const PAPER = '<fig #fig:contour src=contour.pdf | The contour.>\n\nSee <xref @fig:contour>.\n';

export async function run_tests() {
  check('the page names the SVG made of a picture in PDF, and the PDF beside it; a URL is left as it is', () => {
    const root = folderOf({ 'paper.emd': `${PAPER}\n<fig src=https://example.org/far.pdf | Far away.>\n`, 'contour.pdf': pdfOf() });
    try {
      const r = invoke(['render', join(root, 'paper.emd'), '--fragment']);
      assert.equal(r.code, 0, r.err);
      assert.match(r.out, /<img src="contour\.pdf\.svg"[^>]*data-enscribe-pdf="contour\.pdf"/, 'the SVG, and the PDF\'s name');
      assert.match(r.out, /<img src="https:\/\/example\.org\/far\.pdf"/, 'a URL is left as it is');
    } finally { rmSync(root, { recursive: true, force: true }); }
  }, false);

  check('a page built into another folder: the SVG of the first page beside it, not the PDF; the document\'s folder as it was', () => {
    const root = folderOf({ 'in/paper.emd': PAPER, 'in/contour.pdf': pdfOf() });
    try {
      const before = listing(join(root, 'in'));
      mkdirSync(join(root, 'out'));
      const r = invoke(['render', join(root, 'in/paper.emd'), '-o', join(root, 'out/paper.html')]);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(listing(join(root, 'out')), ['contour.pdf.svg', 'paper.html'], 'the SVG beside the page, and no PDF');
      assert.ok(isSvgOfTheBox(readFileSync(join(root, 'out/contour.pdf.svg'), 'utf8')), 'an SVG of the PDF\'s page');
      assert.deepEqual(listing(join(root, 'in')), before, 'the document\'s folder holds what it held');
      assert.match(r.out, /contour\.pdf\.svg/, `the run names the file it made: ${JSON.stringify(r.out)}`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  check('a page built into the document\'s own folder has its SVG made beside it, its own output', () => {
    const root = folderOf({ 'paper.emd': PAPER, 'contour.pdf': pdfOf() });
    try {
      const r = invoke(['render', join(root, 'paper.emd'), '-o', join(root, 'paper.html')]);
      assert.equal(r.code, 0, r.err);
      assert.ok(existsSync(join(root, 'contour.pdf.svg')) && isSvgOfTheBox(readFileSync(join(root, 'contour.pdf.svg'), 'utf8')), 'the SVG beside the page');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  check('a PDF of several pages: its first page, said once, naming the file', () => {
    const root = folderOf({ 'in/paper.emd': `${PAPER}\nAgain <fig src=contour.pdf | Again.>\n`, 'in/contour.pdf': pdfOf(3) });
    try {
      mkdirSync(join(root, 'out'));
      const r = invoke(['render', join(root, 'in/paper.emd'), '-o', join(root, 'out/paper.html')]);
      assert.equal(r.code, 0, r.err);
      const said = r.warned.filter((m) => /contour\.pdf/.test(m) && /3 pages/.test(m));
      assert.equal(said.length, 1, `said once: ${JSON.stringify(r.warned)}`);
      assert.ok(isSvgOfTheBox(readFileSync(join(root, 'out/contour.pdf.svg'), 'utf8')), 'the first page');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  check('no pdftocairo: no SVG, and the run says once, naming each picture', () => {
    const root = folderOf({ 'in/paper.emd': `${PAPER}\n<fig src=other.pdf | Other.>\n`, 'in/contour.pdf': pdfOf(), 'in/other.pdf': pdfOf(), 'empty/.keep': '' });
    const path = process.env.PATH;
    try {
      mkdirSync(join(root, 'out'));
      process.env.PATH = join(root, 'empty');
      const r = invoke(['render', join(root, 'in/paper.emd'), '-o', join(root, 'out/paper.html')]);
      process.env.PATH = path;
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(listing(join(root, 'out')), ['paper.html'], 'no SVG');
      const said = r.warned.filter((m) => /pdftocairo/.test(m));
      assert.equal(said.length, 1, `said once: ${JSON.stringify(r.warned)}`);
      assert.ok(/contour\.pdf/.test(said[0]) && /other\.pdf/.test(said[0]), `each picture named: ${said[0]}`);
    } finally { process.env.PATH = path; rmSync(root, { recursive: true, force: true }); }
  }, false);

  check('a live folder holds the SVG', () => {
    const root = folderOf({ 'in/paper.emd': PAPER, 'in/contour.pdf': pdfOf() });
    try {
      const r = invoke(['build', join(root, 'in/paper.emd'), '--live', '-o', join(root, 'live')]);
      assert.equal(r.code, 0, r.err);
      assert.ok(isSvgOfTheBox(readFileSync(join(root, 'live/contour.pdf.svg'), 'utf8')), `the SVG in the live folder: ${listing(join(root, 'live')).join(', ')}`);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  check('a website\'s page has the SVG in its folder', () => {
    const root = folderOf({
      'site/site.emd': '<meta type=website>\n<title | Tiny Site>\n</meta>\n\n<nav>\n<item src="pages/a.emd" | A>\n</nav>\n',
      'site/pages/a.emd': `<section | Page A>\n\n${PAPER}`, 'site/pages/contour.pdf': pdfOf(),
    });
    try {
      const r = invoke(['build', join(root, 'site/site.emd'), '-o', join(root, 'out')]);
      assert.equal(r.code, 0, r.err);
      const svgs = listing(join(root, 'out')).filter((f) => f.endsWith('contour.pdf.svg'));
      assert.equal(svgs.length, 1, `one SVG: ${listing(join(root, 'out')).join(', ')}`);
      assert.ok(isSvgOfTheBox(readFileSync(join(root, 'out', svgs[0]), 'utf8')), 'an SVG of the PDF\'s page');
      // A website's page takes its own folder whole (pageDirAssets), so the PDF beside it travels as any of its files does.
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  check('a one-file page carries the SVG', () => {
    const root = folderOf({ 'in/paper.emd': PAPER, 'in/contour.pdf': pdfOf() });
    try {
      const r = invoke(['build', join(root, 'in/paper.emd'), '--single-file', '-o', join(root, 'one.html')]);
      assert.equal(r.code, 0, r.err);
      // The page carries its files in one script of JSON, each its bytes in base64 (`enscribe-files`).
      const carried = JSON.parse(/<script type="application\/json" id="enscribe-files">([^<]*)<\/script>/.exec(readFileSync(join(root, 'one.html'), 'utf8'))?.[1] ?? '{}');
      assert.deepEqual(Object.keys(carried), ['contour.pdf.svg'], 'the SVG, and no PDF');
      assert.equal(carried['contour.pdf.svg'].mime, 'image/svg+xml');
      assert.ok(isSvgOfTheBox(Buffer.from(carried['contour.pdf.svg'].b64, 'base64').toString('utf8')), 'an SVG of the PDF\'s page');
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  // Tier 2, in a real browser: a live page whose SVG no build has made (an author added the picture in the editor since)
  // shows the mark of a picture that is not shown; a live folder's own SVG loads.
  const driver = await detectDriver();
  const chromium = findChromium();
  if (!hasPdftocairo || !driver || (/-core$/.test(driver.name) && !chromium)) {
    console.log('  SKIPPED (no pdftocairo, or no headless browser): a live page shows the SVG a build made, and the mark where none did');
  } else {
    const root = folderOf({ 'in/paper.emd': `${PAPER}\n<fig src=added.pdf alt="Added since" | Added since the build.>\n`, 'in/contour.pdf': pdfOf(), 'in/added.pdf': pdfOf() });
    const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.emd': 'text/plain' };
    const live = join(root, 'live');
    const server = createServer((q, s) => {
      const f = join(live, decodeURIComponent(new URL(q.url, 'http://x').pathname.replace(/\/$/, '/index.html')));
      if (!f.startsWith(live) || !existsSync(f)) { s.writeHead(404); s.end(); return; }
      s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' });
      s.end(readFileSync(f));
    });
    try {
      const r = invoke(['build', join(root, 'in/paper.emd'), '--live', '-o', live]);
      assert.equal(r.code, 0, r.err);
      rmSync(join(live, 'added.pdf.svg'));   // made by the build; gone, as for a picture added after it
      await new Promise((done) => server.listen(0, '127.0.0.1', done));
      const browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
      try {
        const pg = await browser.page(false);
        await pg.goto(`http://127.0.0.1:${server.address().port}/`);
        let seen = null;
        for (let i = 0; i < 200 && !seen?.done; i++) {
          seen = await pg.eval(() => {
            const img = document.querySelector('img[data-enscribe-pdf="contour.pdf"]');
            const mark = document.querySelector('.picture-not-shown');
            return { done: Boolean(img && img.complete && mark), loaded: img ? img.naturalWidth > 0 : null, mark: mark ? mark.textContent : null, label: mark?.getAttribute('aria-label') ?? null };
          }).catch(() => null);
          if (!seen?.done) await new Promise((w) => setTimeout(w, 100));
        }
        assert.ok(seen?.done, `the page was drawn, with its two pictures: ${JSON.stringify(seen)}`);
        assert.equal(seen.loaded, true, 'the SVG the build made is shown');
        assert.equal(seen.mark, 'Added since — A picture in PDF: build the page to show it.', 'the mark: the picture\'s words, and what to do');
        assert.equal(seen.label, 'Added since', 'and its words for a screen reader');
        console.log('  a live page shows the SVG a build made, and the mark where none did (Tier 2)');
      } finally { await browser.close(); }
    } catch (err) { failures.push('Tier 2: the live page'); console.log(`  FAILED: Tier 2: the live page\n    ${String(err.message).split('\n').join('\n    ')}`); }
    finally { server.close(); rmSync(root, { recursive: true, force: true }); }
  }

  for (const name of skipped) console.log(`  SKIPPED (no pdftocairo): ${name}`);
  if (failures.length) throw new assert.AssertionError({ message: `pdf-pictures: ${failures.length} case(s) failed` });
  console.log('PASS: pdf-pictures — a picture in PDF is shown from the SVG a build makes of it, on every surface that builds a page');
}
