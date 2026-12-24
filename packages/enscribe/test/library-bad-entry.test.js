// #539 — a <library> whose BibTeX holds an entry the reader cannot read.
//
// The reader is citation-js; it has no per-entry recovery (#552 tracks the stopgap).
// What must hold (library.md §"An entry the reader cannot read"):
//   - the entries that parse are kept, and their citations resolve;
//   - each entry that cannot be read is named on BOTH channels: the stream (file.messages,
//     with its source and line) and the page (one block per library, top of the body);
//   - a library with no bad entry renders identically to the byte (it never reaches the
//     localizer);
//   - a source that yields nothing is named on both channels;
//   - nothing is lost silently.
//
// Inputs are written here (or under fixtures/library-bad-entry); none is taken from a real paper.

import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { buildEnscribePipeline, ENSCRIBE_LOADED_SOURCES } from '../src/interpreter/index.js';
import { assembleMasterDocument } from '../src/master-document/assemble.js';
import { makeTag, makeOpaqueTag } from '../src/core/tag.js';
import { renderAsync } from '../src/interpreter/browser.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIX = join(__dirname, 'fixtures', 'library-bad-entry');

// ─── inputs ──────────────────────────────────────────────────────────────────

// GOOD_A is lines 1-5; a blank line 6; the bad entry starts on LINE 7; then GOOD_B.
const GOOD_A = '@book{knuth1984,\n  author = {Knuth, Donald E.},\n  title = {The TeXbook},\n  year = {1984}\n}\n';
const GOOD_B = '@article{lamport1986,\n  author = {Lamport, Leslie},\n  title = {A Paper},\n  journal = {A Journal},\n  year = {1986}\n}\n';
const between = (bad) => `${GOOD_A}\n${bad}\n${GOOD_B}`;

// Each kind of entry an old .bib can hold that the reader rejects (#539 L3).
const BAD_KINDS = {
  'an entry with no key':             '@Manual{,\n  title = {A manual},\n  year = {2016},\n}\n',
  'a field line ending in a backslash': '@misc{broken,\n  title = {A title with a break\\\ning word},\n}\n',
  'LaTeX in a field never closed':    '@misc{badmacro,\n  title = {A \\begin{itemize} never ended},\n}\n',
  'an extra open brace':              '@misc{unbal,\n  title = {An {unbalanced title},\n  year = {2001},\n}\n',
  'an extra close brace':             '@misc{unbal,\n  title = {An unbalanced} title},\n  year = {2001},\n}\n',
  'an entry never closed':            '@misc{noclose,\n  title = {No closing brace},\n  year = {2001},\n',
  'a missing comma between fields':   '@misc{nocomma,\n  title = {No comma}\n  year = {2001},\n}\n',
  'a missing comma after the key':    '@misc{nokeycomma\n  title = {No comma after the key},\n  year = {2001},\n}\n',
};

// The document of test 1; its <article>, as main (07a26fff) rendered it, is clean-expected-article.html.
const CLEAN_DOC = "<meta type=article>\n  <title | A library with no bad entry>\n</meta>\n\nKnuth wrote <cite @knuth1984>. A workshop paper <cite @child2001, p. 12>, an old\nresult <cite @goedel1931>, an entry in parentheses <cite @paren2010>, and one\ninline entry <cite @inline1999> and one CSL-JSON entry <cite @csl2005>.\n\n<bibliography />\n\n<data>\n<library src=clean.bib />\n<library bibtex |\n@article{inline1999,\n  author = {Inline, Ina},\n  title = {An Inline Entry},\n  journal = {A Journal},\n  year = {1999}\n}\n>\n<library csl-json |\n[{\"id\": \"csl2005\", \"type\": \"book\", \"title\": \"A CSL-JSON Book\", \"author\": [{\"family\": \"Json\", \"given\": \"Cee\"}], \"issued\": {\"date-parts\": [[2005]]}}]\n>\n</data>\n";

const CITES = 'A <cite @knuth1984> and <cite @lamport1986>.';
const docWith = (libraryTag) => `${CITES}\n\n<data>\n${libraryTag}\n</data>\n`;

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Render through the real assembly; return the page text (entities and smart quotes
 *  normalized so assertions can be written plainly) and the stream (message reasons). */
function render(doc, { assetsDir = null, loaded = null } = {}) {
  const file = buildEnscribePipeline({ assetsDir }).processSync(
    loaded ? { value: doc, data: { [ENSCRIBE_LOADED_SOURCES]: loaded } } : doc,
  );
  return { html: plain(String(file)), raw: String(file), stream: file.messages.map((m) => String(m.reason)), data: file.data };
}
const plain = (html) => html.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/&#x3C;/g, '<').replace(/&#38;/g, '&');

/** The visible library blocks on the page (text only). */
const blocks = (html) => [...html.matchAll(/<div class="enscribe-library-error"[^>]*>([\s\S]*?)<\/div>/g)].map((m) => m[1].trim());

function withDir(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-539-'));
  try {
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const resolves = (html, key, text) =>
  assert.ok(html.includes(`data-keys="${key}">${text}</cite>`), `"${key}" resolves to ${text}`);

export async function run() {
  // ── 1. A library with no bad entry: identical to the byte (ruling Q1, condition 1) ──
  // clean-expected-article.html is the <article> element — from `<article>` to `</article>`,
  // nothing else — of the page the code BEFORE #539 (main 07a26fff) rendered from CLEAN_DOC: cut
  // from that render, never re-rendered, but for one entry taken out of its list: `proc2001`, which
  // nothing cites, since a list holds the works cited (#155). Only the <article> is pinned: the page's other bytes
  // (the tooltip library, its stylesheet, the hover script) have nothing to do with a library.
  // The fixture covers what the localizer must never disturb: @string, @comment, @preamble,
  // crossref, non-ASCII, parenthesised entries, an inline BibTeX library and a CSL-JSON one.
  {
    const file = buildEnscribePipeline({ assetsDir: FIX }).processSync(CLEAN_DOC);
    const page = String(file);
    const article = page.slice(page.indexOf('<article>'), page.indexOf('</article>') + '</article>'.length);
    assert.equal(page.split('<article>').length, 2, 'the page holds one <article>');
    const expected = readFileSync(join(FIX, 'clean-expected-article.html'), 'utf8');
    assert.equal(article, expected, 'a library with no bad entry renders its <article> byte-identically to the pre-#539 output');
    assert.deepEqual(file.messages.map((m) => String(m.reason)), [], 'and says nothing on the stream');
    console.log('PASS: #539 — a library with no bad entry: its <article> is byte-identical to its pre-#539 render, with no message');
  }

  // ── 2. Each kind of bad entry, beside two good ones: the good ones are kept ──
  for (const [kind, bad] of Object.entries(BAD_KINDS)) {
    withDir({ 'refs.bib': between(bad) }, (dir) => {
      const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
      resolves(html, 'knuth1984', '(Knuth, 1984)');
      resolves(html, 'lamport1986', '(Lamport, 1986)');
      assert.ok(!html.includes('??cite'), `${kind}: no citation fails`);
      // stream: the entry, by file and line, with the reader's reason
      const named = stream.filter((m) => m.startsWith('library-load: "refs.bib" line 7: an entry could not be read and was skipped ('));
      assert.equal(named.length, 1, `${kind}: the stream names the entry at line 7 once — got ${JSON.stringify(stream)}`);
      // page: one block for the library, a true sentence about a partial load
      assert.deepEqual(blocks(html), ['⚠ library source "refs.bib": 1 entry could not be read and was skipped (line 7); 2 entries loaded'],
        `${kind}: one block, saying what loaded`);
      assert.ok(stream.includes('library-load: library source "refs.bib": 1 entry could not be read and was skipped (line 7); 2 entries loaded'),
        `${kind}: the block's sentence is on the stream too`);
      assert.ok(!stream.some((m) => /no <library> in scope/.test(m)), `${kind}: no false "no <library> in scope"`);
    });
  }
  console.log(`PASS: #539 — ${Object.keys(BAD_KINDS).length} kinds of bad entry: the good entries resolve, the bad one is named at its line on both channels`);

  // ── 3. Several bad entries: each named; the page lists the lines ──
  withDir({ 'refs.bib': between(BAD_KINDS['an entry with no key'] + '\n' + BAD_KINDS['a field line ending in a backslash']) }, (dir) => {
    const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
    resolves(html, 'knuth1984', '(Knuth, 1984)');
    resolves(html, 'lamport1986', '(Lamport, 1986)');
    assert.ok(stream.some((m) => m.startsWith('library-load: "refs.bib" line 7: ')), 'the first bad entry, line 7');
    assert.ok(stream.some((m) => m.startsWith('library-load: "refs.bib" line 12: ')), 'the second bad entry, line 12');
    assert.deepEqual(blocks(html), ['⚠ library source "refs.bib": 2 entries could not be read and were skipped (lines 7, 12); 2 entries loaded']);
    console.log('PASS: #539 — two bad entries: both named, by line, on both channels');
  });

  // ── 4. Context survives: a @string macro and a crossref parent beside a withheld entry ──
  withDir({ 'refs.bib': readFileSync(join(FIX, 'string-and-crossref-bad.bib'), 'utf8') }, (dir) => {
    const { html, stream } = render('<cite @knuth1984> <cite @child2001>\n\n<bibliography />\n\n<data>\n<library src=refs.bib />\n</data>\n', { assetsDir: dir });
    resolves(html, 'knuth1984', '(Knuth, 1984)');
    resolves(html, 'child2001', '(Child, 2001)');
    assert.ok(html.includes('Addison-Wesley'), 'the @string macro still expands');
    assert.ok(html.includes('(2001). A Paper. <i>The Proceedings</i>.'), 'the crossref child still inherits from its parent (which nothing cites, so it has no entry of its own in the list)');
    assert.ok(stream.some((m) => m.startsWith('library-load: "refs.bib" line 10: ')), 'the bad entry is named at line 10');
    console.log('PASS: #539 — @string and crossref still work beside a withheld entry');
  });

  // ── 5. The false split (ruling Q1, condition 4): a good entry with an "@" at the start of a
  //       line inside a field, in a file that already holds a bad entry. Both pieces are
  //       withheld and BOTH are named; the other good entry is kept. Nothing is lost silently.
  withDir({ 'refs.bib': readFileSync(join(FIX, 'false-split.bib'), 'utf8') }, (dir) => {
    const { html, stream } = render('<cite @knuth1984> <cite @lamport1986>\n\n<data>\n<library src=refs.bib />\n</data>\n', { assetsDir: dir });
    resolves(html, 'lamport1986', '(Lamport, 1986)');
    assert.ok(html.includes('??cite: knuth1984??'), 'the split entry does not resolve, and its citation says so');
    for (const line of [1, 5, 9]) {
      assert.ok(stream.some((m) => m.startsWith(`library-load: "refs.bib" line ${line}: an entry could not be read`)),
        `line ${line} is named on the stream — got ${JSON.stringify(stream)}`);
    }
    assert.deepEqual(blocks(html), ['⚠ library source "refs.bib": 3 entries could not be read and were skipped (lines 1, 5, 9); 1 entry loaded']);
    console.log('PASS: #539 — the false split withholds both pieces of the split entry and names both (lines 1, 5)');
  });

  // ── 5b. The other cost of that fact (library.md): a bad entry that begins on the line where a
  //        good entry ends (`}@Manual{,`) is not cut from it. The two are one piece: both are
  //        withheld, named ONCE at the line where the good one starts, and the count says one entry.
  //        Nothing is silent — the page, the stream, and the good entry's own citation all say so.
  withDir({ 'refs.bib': `${GOOD_A.trimEnd()}@Manual{,\n  title = {A manual},\n}\n\n${GOOD_B}` }, (dir) => {
    const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
    resolves(html, 'lamport1986', '(Lamport, 1986)');
    assert.ok(html.includes('??cite: knuth1984??'), 'the good entry on the shared line is withheld with the bad one');
    assert.deepEqual(stream.filter((m) => m.includes('an entry could not be read')),
      ['library-load: "refs.bib" line 1: an entry could not be read and was skipped (expected "label", got "comma")'],
      'the piece is named once, at the line where the good entry starts');
    assert.deepEqual(blocks(html), ['⚠ library source "refs.bib": 1 entry could not be read and was skipped (line 1); 1 entry loaded'],
      'the page counts one entry');
    assert.ok(stream.includes('cite-resolution: key not found in library: "knuth1984" (the library did not load completely — see the library-load warnings)'),
      'the withheld good entry\'s citation points to the library-load warning');
    console.log('PASS: #539 — `}@Manual{,`: a bad entry on a good entry\'s last line is one piece with it — both withheld, named once at line 1, counted as one');
  });

  // ── 5c. "An @ that starts a line" means the first non-blank character of the line, with a line
  //        ended by LF, CRLF or a lone CR (review of #539). An invisible blank before the "@" (a BOM
  //        left where two files were joined, a no-break space) must still start a piece, or a good
  //        entry is glued to the bad one before it and lost unnamed. A CR-only file names each
  //        entry at its own line, as the cut sees it.
  for (const [what, bib, line] of [
    ['a BOM before the "@"', between(BAD_KINDS['an entry with no key']).replace('@article{lamport1986', '﻿@article{lamport1986'), 7],
    ['a no-break space before the "@"', between(BAD_KINDS['an entry with no key']).replace('@article{lamport1986', ' @article{lamport1986'), 7],
    ['CR-only line endings', between(BAD_KINDS['an entry with no key']).replace(/\n/g, '\r'), 7],
  ]) {
    withDir({ 'refs.bib': bib }, (dir) => {
      const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
      resolves(html, 'knuth1984', '(Knuth, 1984)');
      resolves(html, 'lamport1986', '(Lamport, 1986)');
      assert.deepEqual(stream.filter((m) => m.includes('an entry could not be read')),
        [`library-load: "refs.bib" line ${line}: an entry could not be read and was skipped (expected "label", got "comma")`],
        `${what}: the bad entry, and only it, is named at line ${line} — got ${JSON.stringify(stream)}`);
      assert.deepEqual(blocks(html), [`⚠ library source "refs.bib": 1 entry could not be read and was skipped (line ${line}); 2 entries loaded`], what);
    });
  }
  console.log('PASS: #539 — a BOM or a no-break space before "@" still starts an entry; a CR-only file names the right line');

  // ── 5d. The piece is judged whole (library.md, the cost): a `%` comment line holding an email
  //        address after a good entry. BibTeX reads the address's "@" as an entry's start, so
  //        citation-js rejects the file; the piece (the entry and the comment) is withheld and
  //        named once, at its first line. On main the whole library was lost.
  withDir({ 'refs.bib': `${GOOD_A}% Corrections to reader@example.org\n\n${GOOD_B}` }, (dir) => {
    const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
    resolves(html, 'lamport1986', '(Lamport, 1986)');
    assert.ok(html.includes('??cite: knuth1984??'), 'the entry that shares its piece with the comment is withheld');
    assert.deepEqual(stream.filter((m) => m.includes('an entry could not be read')).map((m) => m.split(' (')[0]),
      ['library-load: "refs.bib" line 1: an entry could not be read and was skipped'], 'named once, at the piece\'s first line');
    assert.deepEqual(blocks(html), ['⚠ library source "refs.bib": 1 entry could not be read and was skipped (line 1); 1 entry loaded']);
    console.log('PASS: #539 — an "@" in a comment line withholds the piece it sits in, named at its first line');
  });

  // ── 6. The final read still throws (condition 5): the whole library fails, on both channels.
  //       A crossref cycle reads cleanly entry by entry, but not as a whole.
  withDir({ 'refs.bib': `${GOOD_A}\n@inproceedings{cyca,\n  title = {A},\n  crossref = {cycb}\n}\n\n@inproceedings{cycb,\n  title = {B},\n  crossref = {cyca}\n}\n` }, (dir) => {
    const { html, stream } = render(docWith('<library src=refs.bib />'), { assetsDir: dir });
    assert.ok(html.includes('??cite: knuth1984??'), 'nothing loaded');
    assert.deepEqual(blocks(html), ['⚠ could not load library source "refs.bib": parse failed: Maximum call stack size exceeded']);
    assert.ok(stream.includes('library-load: could not load library source "refs.bib": parse failed: Maximum call stack size exceeded'), 'and the stream says so');
    console.log('PASS: #539 — when the final read still throws, the library fails as a whole on both channels');
  });

  // ── 7. Not BibTeX: no localizer; a broken CSL-JSON library fails as a whole (condition 2) ──
  {
    const { html, stream } = render(docWith('<library csl-json |\n[{"id": "knuth1984", "type": "book", "title": "T"},\n {"id": broken}]\n>'));
    assert.equal(blocks(html).length, 1, 'one block');
    assert.match(blocks(html)[0], /^⚠ the inline <library>: parse failed: /, 'a whole-library failure');
    assert.ok(stream.some((m) => /^library-load: the inline <library>: parse failed: /.test(m)), 'on both channels');
    assert.ok(!stream.some((m) => /an entry could not be read/.test(m)), 'no per-entry localizing for a non-BibTeX format');
    console.log('PASS: #539 — a non-BibTeX library is never localized: it fails whole, on both channels');
  }

  // ── 8. Inline entries: kept, and the bad one named by the document's own line ──
  // The line is the one where the bad entry starts in the document (library.md, "An entry the reader cannot read").
  // Found in each document below, not counted by hand: blank lines inside the tag before the entries, and a document
  // whose lines end in CRLF, move it.
  for (const [what, lib, lineEnd] of [
    ['right after the tag', `<library bibtex |\n${between(BAD_KINDS['an entry with no key'])}>`, '\n'],
    ['after blank lines inside the tag', `<library bibtex |\n\n  \n${between(BAD_KINDS['an entry with no key'])}>`, '\n'],
    ['on the tag\'s own line', `<library bibtex | ${BAD_KINDS['an entry with no key']}\n${GOOD_A}\n${GOOD_B}>`, '\n'],
    ['in a document whose lines end in CRLF', `<library bibtex |\n${between(BAD_KINDS['an entry with no key'])}>`, '\r\n'],
    ['in a document whose lines end in a lone CR', `<library bibtex |\n${between(BAD_KINDS['an entry with no key'])}>`, '\r'],
  ]) {
    const doc = docWith(lib).replace(/\n/g, lineEnd);
    const line = doc.split(lineEnd).findIndex((text) => text.endsWith('@Manual{,')) + 1;
    const { html, stream } = render(doc);
    resolves(html, 'knuth1984', '(Knuth, 1984)');
    resolves(html, 'lamport1986', '(Lamport, 1986)');
    assert.ok(stream.some((m) => m.startsWith(`library-load: the inline <library>, line ${line}: an entry could not be read and was skipped (`)),
      `${what}: the inline entry is named by its line in the document, ${line} — got ${JSON.stringify(stream)}`);
    assert.deepEqual(blocks(html), [`⚠ the inline <library>: 1 entry could not be read and was skipped (line ${line}); 2 entries loaded`], what);
  }
  console.log('PASS: #539 — inline entries: the good ones kept, the bad one named on both channels by its line in the document');

  // ── 8c. A library tag built by code, not read from a file (as the JATS importer builds one), has no record of where
  // its words stand: its entry is named with no line, on both channels (library.md; interpreter.md). ──
  {
    const proc = buildEnscribePipeline({});
    const tree = proc.parse(`${CITES}\n`);
    const library = makeOpaqueTag('library', between(BAD_KINDS['an entry with no key']), { contentHandler: 'library', positional: ['bibtex'] });
    tree.children.push({ ...makeTag('data', [library]), form: 'long' });
    const file = { data: {}, messages: [], message(reason) { this.messages.push(String(reason)); } };
    const html = plain(String(proc.stringify(proc.runSync(tree, file), file)));
    assert.ok(file.messages.includes('library-load: the inline <library>: an entry could not be read and was skipped (expected "label", got "comma")'),
      `named with no line — got ${JSON.stringify(file.messages)}`);
    assert.deepEqual(blocks(html), ['⚠ the inline <library>: 1 entry could not be read and was skipped; 2 entries loaded'], 'the block names no line');
    console.log('PASS: #539 — a library tag with no record names its entry with no line');
  }

  // ── 8b. In a file a master includes, from a folder of its own: assembly rewrites the `src=` of a library before the
  // inline one so that it names the file from the master's folder, and the inline entry keeps its line in its own file.
  {
    const chapter = `${CITES}\n\n<data>\n<library src=extra.bib />\n<library bibtex |\n${between(BAD_KINDS['an entry with no key'])}>\n</data>\n`;
    const files = { 'master.emd': 'Before.\n\n<include src=parts/one/chapter.emd />\n', 'parts/one/chapter.emd': chapter };
    const proc = buildEnscribePipeline({});
    const tree = assembleMasterDocument({
      source: files['master.emd'], readFile: (p) => files[p], resolve: (rel) => rel,
      parse: (text) => proc.parse(text), warn: () => {}, selfSrc: 'master.emd',
    });
    const file = { data: {}, messages: [], message(reason) { this.messages.push(String(reason)); } };
    proc.runSync(tree, file);
    const line = chapter.split('\n').indexOf('@Manual{,') + 1;
    assert.ok(file.messages.some((m) => m.startsWith(`library-load: the inline <library>, line ${line}: an entry could not be read`)),
      `the entry is named by its line in its own file, ${line} — got ${JSON.stringify(file.messages)}`);
    console.log('PASS: #539 — in an included file whose <data> assembly rewrote, the entry keeps its line in that file');
  }

  // ── 9. The pre-loaded path (CLI URL sources, browser) and renderAsync with a stubbed fetch ──
  {
    const { html, stream } = render(docWith('<library src="https://example.com/refs.bib" />'),
      { loaded: { 'https://example.com/refs.bib': { content: between(BAD_KINDS['an entry with no key']) } } });
    resolves(html, 'knuth1984', '(Knuth, 1984)');
    assert.ok(stream.some((m) => m.startsWith('library-load: "https://example.com/refs.bib" line 7: ')), 'pre-loaded: named by line');
    const origFetch = global.fetch;
    const origDoc = global.document;
    global.document = { baseURI: 'https://example.com/article/' };
    global.fetch = async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => between(BAD_KINDS['a field line ending in a backslash']) });
    // the browser's stream channel is the console (routeMessagesToConsole): capture it
    const origWarn = console.warn;
    const consoleLines = [];
    console.warn = (...args) => consoleLines.push(args.join(' '));
    try {
      const out = plain(await renderAsync(docWith('<library src="refs.bib" />')));
      resolves(out, 'knuth1984', '(Knuth, 1984)');
      resolves(out, 'lamport1986', '(Lamport, 1986)');
      assert.deepEqual(blocks(out), ['⚠ library source "refs.bib": 1 entry could not be read and was skipped (line 7); 2 entries loaded']);
      assert.ok(consoleLines.some((l) => l.includes('library-load: "refs.bib" line 7: an entry could not be read and was skipped (invalid syntax)')),
        `renderAsync: the console names the entry — got ${JSON.stringify(consoleLines)}`);
      assert.ok(consoleLines.some((l) => l.includes('library-load: library source "refs.bib": 1 entry could not be read')), 'and carries the block\'s sentence');
    } finally {
      console.warn = origWarn;
      global.fetch = origFetch;
      global.document = origDoc;
    }
    console.log('PASS: #539 — the pre-loaded path and renderAsync keep the good entries and name the bad one');
  }

  // ── 10. Two libraries merging: a good one and one that loads nothing ──
  withDir({ 'good.bib': GOOD_A, 'bad.bib': BAD_KINDS['an entry with no key'] }, (dir) => {
    const { html, stream } = render(docWith('<library src=good.bib />\n<library src=bad.bib />'), { assetsDir: dir });
    resolves(html, 'knuth1984', '(Knuth, 1984)');
    assert.deepEqual(blocks(html), ['⚠ could not load library source "bad.bib": no entries could be read from it (line 1)']);
    assert.ok(stream.some((m) => m.startsWith('library-load: "bad.bib" line 1: an entry could not be read')), 'the entry is named');
    assert.ok(stream.includes('library-load: could not load library source "bad.bib": no entries could be read from it (line 1)'), 'the source is named');
    console.log('PASS: #539 — merging: the good library resolves, the one that loaded nothing is named on both channels');
  });

  // ── 11. A source that yields nothing is named on both channels (L6) ──
  withDir({ 'empty.bib': '', 'blank.bib': '  \n\n', 'prose.bib': 'This is not BibTeX.\nJust prose.\n' }, (dir) => {
    const cases = [
      ['<library src=nope.bib />', /^could not load library source "nope\.bib": file not found$/],   // #713: no code, no path
      ['<library src=empty.bib />', /^could not load library source "empty\.bib": loaded source was empty$/],
      ['<library src=blank.bib />', /^could not load library source "blank\.bib": loaded source was empty$/],
      ['<library src=prose.bib />', /^could not load library source "prose\.bib": parse failed: This format is not supported or recognized$/],
      ['<library bibtex src=prose.bib />', /^could not load library source "prose\.bib": no entries could be read from it$/],
      ['<library src="https://example.com/x.bib" />', /^could not load library source "https:\/\/example\.com\/x\.bib": a web address, which this run does not fetch \(every enscribe command but import and import-jats fetches it, and so do a live page and the engine's renderAsync\)$/],
      ['<library bibtex |\n>', /^the inline <library> has no src= and no content: nothing was loaded$/],
    ];
    for (const [tag, re] of cases) {
      const { html, stream } = render(docWith(tag), { assetsDir: dir });
      const b = blocks(html);
      assert.equal(b.length, 1, `${tag}: one block — got ${JSON.stringify(b)}`);
      assert.match(b[0].replace(/^⚠ /, ''), re, `${tag}: the page names the source`);
      assert.ok(stream.some((m) => re.test(m.replace(/^library-load: /, ''))), `${tag}: the stream names it too — got ${JSON.stringify(stream)}`);
    }
    // the pre-loaded path's empty and failed fetches
    for (const [entry, re] of [[{ content: '   ' }, /loaded source was empty$/], [{ error: 'HTTP 500 Internal Server Error' }, /: HTTP 500 Internal Server Error$/], [{ error: 'file not found' }, /: file not found$/]]) {
      const { html, stream } = render(docWith('<library src="https://example.com/x.bib" />'), { loaded: { 'https://example.com/x.bib': entry } });
      assert.match(blocks(html)[0], re);
      assert.ok(stream.some((m) => re.test(m)), 'pre-loaded failure on the stream');
    }
    console.log('PASS: #539 — every source that yields nothing is named on both channels (missing, empty, blank, prose, bibtex-forced prose, remote in a sync render, empty inline, failed fetch)');
  });

  // ── 12. What the reader reads fine stays quiet: CRLF, a BOM, non-ASCII, @string/@comment/@preamble ──
  withDir({
    'crlf.bib': between('').replace(/\n/g, '\r\n'),
    'bom.bib': '﻿' + between(''),
    'misc.bib': `@string{aw = "Addison-Wesley"}\n@comment{ a comment }\n@preamble{ "\\newcommand{\\noop}[1]{}" }\n% a percent comment\n${GOOD_A}\n@misc{goedel1931,\n  author = {Gödel, Kurt},\n  title = {Über Sätze},\n  year = {1931}\n}\n\n${GOOD_B}`,
  }, (dir) => {
    for (const name of ['crlf.bib', 'bom.bib', 'misc.bib']) {
      const { html, stream } = render(docWith(`<library src=${name} />`), { assetsDir: dir });
      resolves(html, 'knuth1984', '(Knuth, 1984)');
      resolves(html, 'lamport1986', '(Lamport, 1986)');
      assert.deepEqual(blocks(html), [], `${name}: no block`);
      assert.deepEqual(stream.filter((m) => m.startsWith('library-load')), [], `${name}: nothing on the stream`);
    }
    console.log('PASS: #539 — CRLF, a BOM, non-ASCII and @string/@comment/@preamble load silently, as before');
  });

  // ── 13. The signal to cite-resolution (ruling Q3): the index exists whenever a <library> is
  //        declared in a <data> block, with `incomplete` when something was not read. So
  //        "no <library> in scope" prints only when it is true, and a missing key in an
  //        incomplete library points to the library-load warnings.
  {
    const INCOMPLETE = ' (the library did not load completely — see the library-load warnings)';
    withDir({ 'refs.bib': between(BAD_KINDS['a field line ending in a backslash']), 'good.bib': GOOD_A + '\n' + GOOD_B, 'empty.bib': '', 'prose.bib': 'Just prose.\n', 'refs-only-bad.bib': BAD_KINDS['an entry with no key'] }, (dir) => {
      // a library that loaded in part: a key in the lost entry, and a key nowhere
      const partial = render('<cite @broken> <cite @knuth1984> <cite @nosuch>\n\n<data>\n<library src=refs.bib />\n</data>\n', { assetsDir: dir });
      assert.ok(partial.stream.includes(`cite-resolution: key not found in library: "broken"${INCOMPLETE}`), `the lost key points to the library — got ${JSON.stringify(partial.stream)}`);
      assert.ok(partial.stream.includes(`cite-resolution: key not found in library: "nosuch"${INCOMPLETE}`), 'so does any missing key');
      assert.ok(partial.html.includes('??cite: broken??') && partial.html.includes('data-keys="knuth1984">(Knuth, 1984)'), 'the page markers are unchanged');
      assert.equal(partial.data.enscribeCitations.incomplete, true, 'incomplete is set');
      // a complete library: a missing key is said as before
      const complete = render('A <cite @nosuch>.\n\n<data>\n<library src=good.bib />\n</data>\n', { assetsDir: dir });
      assert.ok(complete.stream.includes('cite-resolution: key not found in library: "nosuch"'), 'a complete library: the old message, no clause');
      assert.equal(complete.data.enscribeCitations.incomplete, false, 'a complete library is not incomplete');
      // a library that loaded nothing: the index exists, empty and incomplete
      for (const tag of ['<library src=empty.bib />', '<library src=nope.bib />', '<library src=prose.bib />', '<library bibtex src=prose.bib />',
        `<library src=refs-only-bad.bib />`, '<library src="https://example.com/x.bib" />', '<library bibtex |\n>', '<library endnote-xml |\nnot xml\n>']) {
        const none = render(docWith(tag), { assetsDir: dir });
        assert.ok(none.stream.includes(`cite-resolution: key not found in library: "knuth1984"${INCOMPLETE}`), `${tag}: points to the library — got ${JSON.stringify(none.stream)}`);
        assert.ok(!none.stream.some((m) => /no <library> in scope/.test(m)), `${tag}: never "no <library> in scope" while one is declared in <data>`);
        assert.equal(none.data.enscribeCitations.cite.data.length, 0, `${tag}: the index holds no entries`);
        assert.equal(none.data.enscribeCitations.incomplete, true, `${tag}: and is incomplete`);
        assert.ok(none.html.includes('??cite: knuth1984??'), `${tag}: the page marker is unchanged`);
      }
      // an authored <bibliography> over a library that loaded nothing keeps its empty placeholder
      const placeholder = render('A <cite @knuth1984>.\n\n<bibliography />\n\n<data>\n<library src=empty.bib />\n</data>\n', { assetsDir: dir });
      assert.ok(placeholder.html.includes('No citations resolved.'), 'the bibliography placeholder is unchanged');
    });
    // "no <library> in scope" still prints, when it is true: no library at all, or one that is not in a <data> block
    const nolib = render('A <cite @knuth1984>.\n');
    assert.ok(nolib.stream.includes('cite-resolution: no <library> in scope for "knuth1984"'), 'no library: the message prints');
    assert.equal(nolib.data.enscribeCitations, undefined, 'no library: the index is unset');
    const misplaced = render(`A <cite @knuth1984>.\n\n<library |\n${GOOD_A}>\n`);
    assert.ok(misplaced.stream.includes('cite-resolution: no <library> in scope for "knuth1984"'), 'a library outside <data>: not in scope, and the message says so');
    console.log('PASS: #539 — "no <library> in scope" prints only when no <library> is declared in <data>; a missing key in an incomplete library points to the library-load warnings');
  }

  // ── 14. Every library-load flag reaches both channels through the one helper (ruling Q4) ──
  {
    const both = (r, sentence) => {
      assert.ok(blocks(r.html).includes(`⚠ ${sentence}`), `page: ${sentence} — got ${JSON.stringify(blocks(r.html))}`);
      assert.equal(r.stream.filter((m) => m === `library-load: ${sentence}`).length, 1, `stream, once: ${sentence} — got ${JSON.stringify(r.stream)}`);
    };
    // misplaced: inside <config>, and bare at body level
    both(render(`A <cite @knuth1984>.\n\n<config>\n<library |\n${GOOD_A}>\n</config>\n`),
      '<library> is not allowed inside <config> or <meta> — place it inside a <data> block');
    both(render(`A <cite @knuth1984>.\n\n<library |\n${GOOD_A}>\n`),
      'a <library> loads only from inside a <data> block — this one was NOT loaded; 1 citation in this document cannot resolve against it. Move the <library> into a <data> block.');
    // a duplicate key inside ONE source says so; across sources says that
    withDir({ 'dup.bib': `${GOOD_A}\n@book{knuth1984,\n  author = {Else, Someone},\n  title = {Again},\n  year = {1999}\n}\n`, 'other.bib': GOOD_A }, (dir) => {
      const one = render(docWith('<library src=dup.bib />'), { assetsDir: dir });
      both(one, 'duplicate citation key "knuth1984" within "dup.bib" — last definition wins');
      const inline = render(docWith(`<library bibtex |\n${GOOD_A}\n${GOOD_A}>`));
      both(inline, 'duplicate citation key "knuth1984" within the inline <library> — last definition wins');
      const across = render(docWith('<library src=other.bib />\n<library src=dup.bib />'), { assetsDir: dir });
      both(across, 'duplicate citation key "knuth1984" across <library> sources — last definition wins');
      assert.ok(!across.stream.some((m) => /within/.test(m)), 'a key defined in two sources is said across sources');
    });
    // an accepted-but-unwired format: the same sentence on both channels, once
    both(render(docWith('<library endnote-xml |\nnot xml\n>')),
      '<library> format "endnote-xml" is accepted but not yet supported (no citation-js parser) — this library was not loaded; convert it to BibTeX or RIS');
    console.log('PASS: #539 — misplaced libraries, duplicate keys (in one source / across sources) and an unwired format: each flag on both channels, once');
  }
}
