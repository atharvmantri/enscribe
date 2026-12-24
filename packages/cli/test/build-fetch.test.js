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
