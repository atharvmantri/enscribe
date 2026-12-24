// Every command reads a file named by a web address (#944; delivery-modes.md, "Every command reads a file named by a
// web address"; design-build-fetch-1.md, accepted in reply 27 to session 41). A library's `src` and a citation style's
// file can be web addresses; `render`, `build`, `export` and `export-jats` each fetch them, once each, and say so.
//
// Reply 27's conditions: each command's fetch is held with a server of the test's own, on this machine, and its
// failure with an address nothing listens on. No test reaches the network.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { hasPandoc } from '../src/pandoc-import.js';
import { pathToFileURL } from 'node:url';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const BIB = '@article{ash2001, author={Ash, Ann}, title={Leaves of the Ash}, journal={Journal of Trees}, year={2001}}\n' +
  '@article{birch2002, author={Birch, Bo}, title={Bark of the Birch}, journal={Journal of Trees}, year={2002}}\n';
// A numbered style of this test's own: a citation reads [1].
const CSL = '<?xml version="1.0" encoding="utf-8"?>\n<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0">' +
  '<info><title>Square</title><id>http://example.org/styles/square</id><category citation-format="numeric"/><updated>2026-12-23T00:00:00+00:00</updated></info>' +
  '<citation><layout prefix="[" suffix="]" delimiter=","><text variable="citation-number"/></layout></citation>' +
  '<bibliography><layout><text variable="citation-number" prefix="[" suffix="] "/><text variable="title"/></layout></bibliography></style>';

/** A server of the test's own, on this machine: it serves the two files and counts each request by path. */
async function startServer() {
  const hits = new Map();
  const server = createServer((q, s) => {
    hits.set(q.url, (hits.get(q.url) ?? 0) + 1);
    const body = q.url === '/refs.bib' ? BIB : q.url === '/square.csl' ? CSL : null;
    if (body == null) { s.writeHead(404); s.end('not here'); return; }
    s.writeHead(200, { 'content-type': 'text/plain' });
    s.end(body);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { base: `http://127.0.0.1:${server.address().port}`, hits, close: () => new Promise((done) => server.close(done)) };
}

/** An address nothing listens on: a port a server held and let go. */
async function deadAddress() {
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  await new Promise((done) => server.close(done));
  return `http://127.0.0.1:${port}`;
}

function sink() {
  let text = '';
  return { write(s) { text += s; }, get text() { return text; } };
}

/** Run one command, as the program does: wait for it when it returns a Promise. */
async function cli(argv) {
  const out = sink(); const err = sink();
  const result = run(argv, { stdout: out, stderr: err, env: {} });
  const promised = typeof result?.then === 'function';
  const code = promised ? await result : result;
  return { code, out: out.text, err: err.text, promised };
}

const ARTICLE = (base) => `<meta type=article>\n<title | Trees>\n</meta>\n\n<config citation-style=${base}/square.csl />\n\n` +
  `First <cite @birch2002>, then <cite @ash2001>.\n\n<bibliography />\n\n<data>\n<library src="${base}/refs.bib" />\n</data>\n`;
const fetchedNotes = (err) => err.split('\n').filter((l) => /fetched from the web/.test(l));
const citesOf = (html) => [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);
let server;

test('render fetches the library and the style it names, once each, and says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  server.hits.clear();
  const r = await cli(['render', join(dir, 'doc.emd'), '-o', join(dir, 'doc.html')]);
  assert.equal(r.code, 0, r.err);
  const html = readFileSync(join(dir, 'doc.html'), 'utf8');
  assert.deepEqual(citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'))), ['[1]', '[2]'], 'the style file and the library, fetched');
  assert.deepEqual(fetchedNotes(r.err).length, 2, `one note for each address:\n${r.err}`);
  assert.match(r.err, new RegExp(`fetched from the web: ${server.base}/refs\\.bib`));
  assert.deepEqual([server.hits.get('/refs.bib'), server.hits.get('/square.csl')], [1, 1], 'each address fetched once');
});

test('build of an article fetches them too, and writes the page with them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  server.hits.clear();
  const r = await cli(['build', join(dir, 'doc.emd'), '-o', join(dir, 'doc.html')]);
  assert.equal(r.code, 0, r.err);
  const html = readFileSync(join(dir, 'doc.html'), 'utf8');
  assert.deepEqual(citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'))), ['[1]', '[2]'], r.err);
  assert.match(html, /Bark of the Birch/);
  assert.equal(fetchedNotes(r.err).length, 2, r.err);
  assert.deepEqual([server.hits.get('/refs.bib'), server.hits.get('/square.csl')], [1, 1]);
});

test('build of a book fetches the master\'s library, on one page and cut into pages', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'one.emd'), '<meta type=book-part title="One" />\n\nCites <cite @ash2001>.\n');
  writeFileSync(join(dir, 'two.emd'), '<meta type=book-part title="Two" />\n\nCites <cite @birch2002>.\n');
  writeFileSync(join(dir, 'book.emd'), `<meta type=book title=Trees />\n\n<chapter src=one.emd />\n<chapter src=two.emd />\n\n<data>\n<library src="${server.base}/refs.bib" />\n</data>\n`);
  const single = await cli(['build', join(dir, 'book.emd'), '--single-page', '-o', join(dir, 'book.html')]);
  assert.equal(single.code, 0, single.err);
  const html = readFileSync(join(dir, 'book.html'), 'utf8');
  assert.match(html, /Leaves of the Ash/, 'the list holds the fetched works');
  assert.doesNotMatch(html, /\?\?cite/, 'no citation is missing');
  assert.equal(fetchedNotes(single.err).length, 1, single.err);
  const pages = await cli(['build', join(dir, 'book.emd'), '-o', join(dir, 'pages')]);
  assert.equal(pages.code, 0, pages.err);
  const written = readdirSync(join(dir, 'pages'), { recursive: true }).filter((f) => String(f).endsWith('.html'));
  const all = written.map((f) => readFileSync(join(dir, 'pages', String(f)), 'utf8')).join('\n');
  assert.doesNotMatch(all, /\?\?cite/, 'no chapter page shows a citation as missing');
  // A book cut into pages shows its list on no page yet (#764): the citations' words show that the works were read.
  assert.match(all, /Ash, 2001/);
  assert.match(all, /Birch, 2002/);
});

test('export to LaTeX fetches the library, and writes its works beside the file', async () => {
  if (!hasPandoc()) throw new Error('Pandoc is needed for export: run the suite under Pandoc 3.10');
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  server.hits.clear();
  const r = await cli(['export', join(dir, 'doc.emd'), '--to', 'latex', '-o', join(dir, 'doc.tex')]);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, 'doc.bib')), 'the library is written beside the file');
  assert.match(readFileSync(join(dir, 'doc.bib'), 'utf8'), /ash2001/);
  assert.match(readFileSync(join(dir, 'doc.tex'), 'utf8'), /style=vancouver/, 'the numbered style file, fetched, is exported as its form');
  assert.equal(fetchedNotes(r.err).length, 2, r.err);
});

test('export to JATS fetches the library, and writes its works as references (#611)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  const r = await cli(['export-jats', join(dir, 'doc.emd'), '-o', join(dir, 'doc.xml')]);
  assert.equal(r.code, 0, r.err);
  const xml = readFileSync(join(dir, 'doc.xml'), 'utf8');
  assert.match(xml, /Leaves of the Ash|Ash/, xml.slice(0, 400));
  assert.match(xml, /<ref\b/, 'the works are references');
  assert.equal(fetchedNotes(r.err).length, 2, r.err);
});

test('an address nothing listens on: the file is said once, the page is written, and the command ends with 0', async () => {
  const dead = await deadAddress();
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(dead));
  const r = await cli(['build', join(dir, 'doc.emd'), '-o', join(dir, 'doc.html')]);
  assert.equal(r.code, 0, r.err);
  assert.ok(existsSync(join(dir, 'doc.html')), 'the page is written');
  assert.equal(fetchedNotes(r.err).length, 0, 'nothing was fetched');
  assert.match(r.err, new RegExp(`could not load library source "${dead}/refs\\.bib": fetch failed`), r.err);
  assert.match(r.err, new RegExp(`citation-style="${dead}/square\\.csl": the file could not be read: fetch failed; the default, apa, applies`), r.err);
});

test('a document that names no web address is read once, as before, and nothing is fetched', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), '<meta type=article>\n<title | Plain>\n</meta>\n\nNo web here.\n');
  server.hits.clear();
  const r = await cli(['build', join(dir, 'doc.emd'), '-o', join(dir, 'doc.html')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.promised, false, 'the command ends without waiting for any fetch');
  assert.equal(server.hits.size, 0);
});

// ── What the review of the branch found (review 1) ──────────────────────────────────────────────

// ── The second part (#761, the second part of #944) ──────────────────────────────────────────────

/** A website of two pages, each citing from the library at `base`; its main file names no library. */
function website(dir, base, { editable = false } = {}) {
  writeFileSync(join(dir, 'index.emd'), `<meta type=website>\n<title|Trees online>\n</meta>\n\n${editable ? '<config editable />\n\n' : ''}`
    + '<nav>\n<item src="ash" +homepage | Ash>\n<item src="birch" | Birch>\n</nav>\n');
  for (const [name, key] of [['ash', 'ash2001'], ['birch', 'birch2002']]) {
    writeFileSync(join(dir, `${name}.emd`), `<meta type=article slug=${name}>\n<title|${name}>\n</meta>\n\nAs <cite @${key}> shows.\n\n`
      + `<data>\n<library src="${base}/refs.bib" />\n</data>\n`);
  }
}
const pageCites = (html) => citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>')));
/** The files a one-file page carries, by name, as text. */
const carriedOf = (html) => {
  const block = /<script type="application\/json" id="enscribe-files">([\s\S]*?)<\/script>/.exec(html);
  return block ? Object.fromEntries(Object.entries(JSON.parse(block[1])).map(([name, f]) => [name, Buffer.from(f.b64, 'base64').toString('utf8')])) : {};
};

test('a website\'s build fetches for every page, each address once for the whole site, and says so once (#761)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base);
  server.hits.clear();
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.promised, true, 'the build waits for its fetch');
  assert.deepEqual(pageCites(readFileSync(join(dir, 'out', 'index.html'), 'utf8')), ['(Ash, 2001)'], `the home page's citation, from the fetched library\n${r.err}`);
  assert.deepEqual(pageCites(readFileSync(join(dir, 'out', 'birch', 'index.html'), 'utf8')), ['(Birch, 2002)'], 'the second page\'s too');
  assert.equal(server.hits.get('/refs.bib'), 1, 'one fetch for the two pages');
  assert.equal(fetchedNotes(r.err).length, 1, `one note for the address, for the whole site:\n${r.err}`);
  assert.doesNotMatch(r.err, /async render|could not load/, 'no page says the library could not be loaded');
});

test('a website whose main file names the library: its run is given the text too, and says only that it was fetched (review)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base);
  writeFileSync(join(dir, 'index.emd'), `${readFileSync(join(dir, 'index.emd'), 'utf8')}\n<data>\n<library src="${server.base}/refs.bib" />\n</data>\n`);
  server.hits.clear();
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(server.hits.get('/refs.bib'), 1, 'one fetch for the main file and the pages');
  assert.equal(fetchedNotes(r.err).length, 1, `one note:\n${r.err}`);
  assert.doesNotMatch(r.err, /could not load|does not fetch/, `no run says it could not load the file:\n${r.err}`);
});

test('a website page\'s own list shows the note, on the page that first read the address (review)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base);
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  const listOf = (path) => (readFileSync(path, 'utf8').match(/<script data-enscribe-diagnostics>[\s\S]*?<\/script>/) ?? [''])[0];
  assert.match(listOf(join(dir, 'out', 'index.html')), /"kind":"read:fetched","info":true/, 'the home page, which read it first, lists the note');
  assert.doesNotMatch(listOf(join(dir, 'out', 'birch', 'index.html')), /read:fetched/, 'the second page does not: the note is said once for the site');
});

test('a website whose first page keeps quiet: the note is said on the next page that read the address (review)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base);
  writeFileSync(join(dir, 'ash.emd'), readFileSync(join(dir, 'ash.emd'), 'utf8').replace('</meta>\n', '</meta>\n\n<config quiet />\n'));
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(fetchedNotes(r.err).length, 1, `the note, once, from the page that does not keep quiet:\n${r.err}`);
  assert.match(r.err, /birch\.emd/, r.err);
});

test('a website\'s build with no web address reads once, and nothing waits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="page" +homepage | Page>\n</nav>\n');
  writeFileSync(join(dir, 'page.emd'), '<meta type=article>\n<title|Page>\n</meta>\n\nWords.\n');
  server.hits.clear();
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  assert.equal(r.promised, false, 'nothing waits');
  assert.equal(server.hits.size, 0, 'nothing is fetched');
});

test('an editable website publishes the fetched text with each page\'s other files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base, { editable: true });
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out')]);
  assert.equal(r.code, 0, r.err);
  const published = JSON.parse(readFileSync(join(dir, 'out', 'birch', 'enscribe-source.json'), 'utf8'));
  assert.equal(published.files[`${server.base}/refs.bib`], BIB, 'the page\'s published files hold the fetched text, by its address');
});

test('a one-file page carries the fetched text under its address, and the build says it fetched it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  server.hits.clear();
  const r = await cli(['build', join(dir, 'doc.emd'), '--single-file', '-o', join(dir, 'one.html')]);
  assert.equal(r.code, 0, r.err);
  const carried = carriedOf(readFileSync(join(dir, 'one.html'), 'utf8'));
  assert.equal(carried[`${server.base}/refs.bib`], BIB, 'the library, carried by its address');
  assert.equal(carried[`${server.base}/square.csl`], CSL, 'the style file, carried by its address');
  assert.deepEqual([server.hits.get('/refs.bib'), server.hits.get('/square.csl')], [1, 1], 'each fetched once');
  assert.equal(fetchedNotes(r.err).length, 2, `one note for each address:\n${r.err}`);
});

test('a one-file page that carries a fetched library shows its citations with the network blocked (Tier 2)', async () => {
  const driver = await detectDriver();
  const chromium = driver && /-core$/.test(driver.name) ? findChromium() : undefined;
  if (!driver || (/-core$/.test(driver.name) && !chromium)) {
    console.log('  SKIP (no browser): left for a human: open a one-file page built from a document whose library is on the web, with the network off, and check that its citations show');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  const r = await cli(['build', join(dir, 'doc.emd'), '--single-file', '--assets', 'inlined', '-o', join(dir, 'one.html')]);
  assert.equal(r.code, 0, r.err);
  const browser = await openBrowser(driver, chromium);
  try {
    const page = await browser.page(/* offline */ true);
    await page.goto(pathToFileURL(join(dir, 'one.html')).href);
    await page.waitFor('cite.cite, cite.cite-error', 10000);
    const shown = await page.eval(() => [...document.querySelectorAll('article-body cite')].map((c) => `${c.className}: ${c.textContent.trim()}`));
    assert.deepEqual(shown, ['cite: [1]', 'cite: [2]'], 'offline, the citations come from the carried style and library');
  } finally {
    await browser.close();
  }
});

test('a one-file page whose fetch fails says so once, and carries nothing for it (review)', async () => {
  const dead = await deadAddress();
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(dead));
  // A one-file build says its warnings with console.warn, as it says a file that is not there.
  const warned = [];
  const consoleWarn = console.warn;
  console.warn = (m) => warned.push(String(m));
  let r;
  try { r = await cli(['build', join(dir, 'doc.emd'), '--single-file', '-o', join(dir, 'one.html')]); } finally { console.warn = consoleWarn; }
  assert.equal(r.code, 0, r.err);
  for (const name of ['refs.bib', 'square.csl']) {
    const said = warned.filter((l) => l.includes(`${dead}/${name}`) && /fetch failed/.test(l));
    assert.equal(said.length, 1, `${name}: said once, with the reader's reason:\n${warned.join('\n')}`);
  }
  assert.deepEqual(Object.keys(carriedOf(readFileSync(join(dir, 'one.html'), 'utf8'))), [], 'nothing is carried for an address it could not fetch');
});

test('a website\'s one-file copy carries the fetched text too, fetched once for the site and the copy', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  website(dir, server.base);
  server.hits.clear();
  const r = await cli(['build', join(dir, 'index.emd'), '-o', join(dir, 'out'), '--site-url', 'https://trees.example', '--one-file', 'birch']);
  assert.equal(r.code, 0, r.err);
  const copy = readdirSync(join(dir, 'out'), { recursive: true }).find((p) => /birch.*\.html$/.test(p) && !/index\.html$/.test(p));
  assert.ok(copy, `the copy is written: ${readdirSync(join(dir, 'out'), { recursive: true }).join(', ')}`);
  assert.equal(carriedOf(readFileSync(join(dir, 'out', copy), 'utf8'))[`${server.base}/refs.bib`], BIB, 'the copy carries the library');
  assert.equal(server.hits.get('/refs.bib'), 1, 'one fetch for the site and its copy');
});

test('the note follows the document\'s <config quiet>, in every command (review 3)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base).replace('<config citation-style=', '<config quiet />\n\n<config citation-style='));
  for (const argv of [['render', join(dir, 'doc.emd'), '-o', join(dir, 'r.html')], ['build', join(dir, 'doc.emd'), '-o', join(dir, 'b.html')],
    ['export-jats', join(dir, 'doc.emd'), '-o', join(dir, 'j.xml')]]) {
    const r = await cli(argv);
    assert.equal(r.code, 0, `${argv[0]}: ${r.err}`);
    assert.equal(r.err, '', `${argv[0]}: a quiet document says nothing, the note included (got ${JSON.stringify(r.err)})`);
  }
});

test('the page\'s own list shows the note as a note, with console.info (review 3)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  const r = await cli(['render', join(dir, 'doc.emd'), '-o', join(dir, 'doc.html')]);
  assert.equal(r.code, 0, r.err);
  const script = (readFileSync(join(dir, 'doc.html'), 'utf8').match(/<script data-enscribe-diagnostics>[\s\S]*?<\/script>/) ?? [''])[0];
  assert.match(script, /"message":"fetched from the web: [^"]+"(,"file":"[^"]*")?,"kind":"read:fetched","info":true/, script.slice(0, 600));
  assert.match(script, /console\.info/, 'the page\'s script has a channel for a note');
});

test('every command that reads a document with no web address reads it once, and nothing waits (review 7)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), '<meta type=article>\n<title | Plain>\n</meta>\n\nNo web here.\n');
  const commands = [['render', join(dir, 'doc.emd'), '-o', join(dir, 'r.html')], ['export-jats', join(dir, 'doc.emd'), '-o', join(dir, 'j.xml')],
    ['export-jats', join(dir, 'doc.emd'), '--package', '-o', join(dir, 'pkg')]];
  if (hasPandoc()) commands.push(['export', join(dir, 'doc.emd'), '--to', 'quarto', '-o', join(dir, 'q.qmd')]);
  for (const argv of commands) {
    const r = await cli(argv);
    assert.equal(r.code, 0, `${argv.join(' ')}: ${r.err}`);
    assert.equal(r.promised, false, `${argv[0]}: nothing waits`);
  }
});

test('export to Quarto and the JATS package fetch too, and --quiet says nothing on the waiting path (review 7)', async () => {
  if (!hasPandoc()) throw new Error('Pandoc is needed for export: run the suite under Pandoc 3.10');
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fetch-'));
  writeFileSync(join(dir, 'doc.emd'), ARTICLE(server.base));
  const quarto = await cli(['export', join(dir, 'doc.emd'), '--to', 'quarto', '-o', join(dir, 'doc.qmd')]);
  assert.equal(quarto.code, 0, quarto.err);
  assert.match(readFileSync(join(dir, 'doc.bib'), 'utf8'), /birch2002/, 'the fetched works, beside the Quarto file');
  const pkg = await cli(['export-jats', join(dir, 'doc.emd'), '--package', '-o', join(dir, 'pkg')]);
  assert.equal(pkg.code, 0, pkg.err);
  assert.match(readFileSync(join(dir, 'pkg', 'doc.xml'), 'utf8'), /<ref\b/);
  assert.equal(fetchedNotes(pkg.err).length, 2, pkg.err);
  const quiet = await cli(['build', join(dir, 'doc.emd'), '--quiet', '-o', join(dir, 'q.html')]);
  assert.equal(quiet.code, 0);
  assert.equal(quiet.err, '', `--quiet: ${JSON.stringify(quiet.err)}`);
  assert.match(readFileSync(join(dir, 'q.html'), 'utf8'), /Bark of the Birch/);
});

export async function run_tests() {
  server = await startServer();
  const failed = [];
  try {
    for (const [name, fn] of CASES) {
      try { await fn(); console.log(`PASS: ${name}`); }
      catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
    }
  } finally {
    await server.close();
  }
  if (failed.length) throw new Error(`build-fetch: ${failed.length} of ${CASES.length} cases failed`);
}
