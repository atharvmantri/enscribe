// A citation style the author gives as a CSL file (#923; interpreter.md §3.5, "The citation style, and a style given as
// a file"; reply 17 to session 41). One setting holds a name or a path: `<config citation-style=styles/square.csl />`.
// The file is read by the one reader of named files, as a library is, and its words are added to citation-js's
// register under a name made from them.
//
// Every input here is written for this test, the CSL styles too.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, ENSCRIBE_LOADED_SOURCES } from '../src/interpreter/index.js';
import { ENSCRIBE_FILES_READ, ENSCRIBE_CITATIONS } from '../src/core/file-data-keys.js';
import { citationStyles } from '../src/interpreter/lib/citation-styles.js';

const CSL = 'xmlns="http://purl.org/net/xbiblio/csl"';
const INFO = (title) => `<info><title>${title}</title><id>http://example.org/styles/${title}</id><updated>2026-12-23T00:00:00+00:00</updated></info>`;
// A numbered style of this test's own: a citation reads [1], a list entry "1. Ash, Ann. Ash".
const SQUARE = `<?xml version="1.0" encoding="utf-8"?>
<style ${CSL} class="in-text" version="1.0">
  ${INFO('square')}
  <citation><layout prefix="[" suffix="]" delimiter=","><text variable="citation-number"/></layout></citation>
  <bibliography><layout><text variable="citation-number" suffix=". "/><names variable="author"><name/></names><text variable="title" prefix=". "/></layout></bibliography>
</style>`;
// Another: a citation reads {Ash}.
const BRACES = `<?xml version="1.0" encoding="utf-8"?>
<style ${CSL} class="in-text" version="1.0">
  ${INFO('braces')}
  <citation><layout prefix="{" suffix="}" delimiter="; "><names variable="author"><name form="short"/></names></layout></citation>
  <bibliography><layout><names variable="author"><name/></names></layout></bibliography>
</style>`;
// A dependent style: it only names its parent.
const DEPENDENT = `<?xml version="1.0" encoding="utf-8"?>
<style ${CSL} class="in-text" version="1.0">
  <info><title>Child</title><id>http://example.org/styles/child</id><link href="http://example.org/styles/square" rel="independent-parent"/><updated>2026-12-23T00:00:00+00:00</updated></info>
</style>`;

const LIBRARY = '<data>\n<library bibtex>\n' +
  '@article{a2001, author={Ash, Ann}, title={Ash}, journal={J}, year={2001}}\n' +
  '@article{b2002, author={Birch, Bo}, title={Birch}, journal={J}, year={2002}}\n' +
  '</library>\n</data>\n';
const doc = (style) => `<meta type=article>\n<title | Styles>\n</meta>\n\n<config citation-style=${style} />\n\nFirst <cite @b2002>, then <cite @a2001>.\n\n${LIBRARY}`;
const words = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const citesOf = (html) => [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => words(m[1]));

/** Render a document; `given` are the files the run is given (a browser's, a one-file page's), `folder` its folder. */
function render(source, { given = null, folder = null } = {}) {
  const file = new VFile({ value: source, path: folder ? join(folder, 'paper.emd') : 'paper.emd', ...(given ? { data: { [ENSCRIBE_LOADED_SOURCES]: given } } : {}) });
  const out = buildEnscribePipeline({ embedResources: false, ...(folder ? { assetsDir: folder } : {}) }).processSync(file);
  const html = String(out);
  return { file: out, cites: citesOf(html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'))), list: words((html.match(/<bibliography[\s\S]*?<\/bibliography>/) ?? [''])[0]), messages: out.messages };
}
// A message's rule, as the run names it: `cite:style-file` is the source `cite` and the rule `style-file`.
const said = (r, rule) => r.messages.filter((m) => `${m.source}:${m.ruleId}` === rule).map((m) => m.reason);

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('a path that ends in .csl, from the document\'s folder, gives the citations and the list in that style', () => {
  const folder = mkdtempSync(join(tmpdir(), 'enscribe-style-'));
  mkdirSync(join(folder, 'styles'));
  writeFileSync(join(folder, 'styles', 'square.csl'), SQUARE);
  const r = render(doc('styles/square.csl'), { folder });
  assert.deepEqual(r.cites, ['[1]', '[2]'], r.cites.join(' | '));
  assert.match(r.list, /1\. Bo Birch\. Birch/, r.list);   // this test's style writes the given name first
  assert.deepEqual(said(r, 'cite:style-file').concat(said(r, 'cite:unknown-style')), [], 'nothing to say');
  assert.ok(r.file.data[ENSCRIBE_FILES_READ]?.has('styles/square.csl'), 'the run\'s record holds the file, so a page that moves takes it');
});

test('a file the run is given, as a browser\'s run and a one-file page\'s are, is read the same way', () => {
  const r = render(doc('styles/square.csl'), { given: { 'styles/square.csl': { content: SQUARE } } });
  assert.deepEqual(r.cites, ['[1]', '[2]']);
});

test('two files at one path, in one process, each give their own style: the register\'s name is made from the words', () => {
  const a = render(doc('styles/s.csl'), { given: { 'styles/s.csl': { content: SQUARE } } });
  const b = render(doc('styles/s.csl'), { given: { 'styles/s.csl': { content: BRACES } } });
  const again = render(doc('styles/s.csl'), { given: { 'styles/s.csl': { content: SQUARE } } });
  assert.deepEqual(a.cites, ['[1]', '[2]']);
  assert.deepEqual(b.cites, ['{Birch}', '{Ash}'], 'not the first file\'s engine');
  assert.deepEqual(again.cites, ['[1]', '[2]']);
  assert.notEqual(a.file.data[ENSCRIBE_CITATIONS].style, b.file.data[ENSCRIBE_CITATIONS].style);
});

test('a file that is not there is said once, by its path, and the default applies', () => {
  const folder = mkdtempSync(join(tmpdir(), 'enscribe-style-'));
  const r = render(doc('styles/none.csl'), { folder });
  const got = said(r, 'cite:style-file');
  assert.equal(got.length, 1, JSON.stringify(r.messages.map((m) => m.reason)));
  assert.match(got[0], /styles\/none\.csl/);
  assert.match(got[0], /apa/, 'it names the default');
  assert.deepEqual(r.cites, ['(Birch, 2002)', '(Ash, 2001)']);
});

test('a file that is not a CSL style, and a dependent style, are said, and the default applies', () => {
  const notStyle = render(doc('notes.csl'), { given: { 'notes.csl': { content: 'Just some words.' } } });
  assert.equal(said(notStyle, 'cite:style-file').length, 1, JSON.stringify(notStyle.messages.map((m) => m.reason)));
  assert.match(said(notStyle, 'cite:style-file')[0], /citeproc cannot use it/);
  assert.deepEqual(notStyle.cites, ['(Birch, 2002)', '(Ash, 2001)']);
  const child = render(doc('child.csl'), { given: { 'child.csl': { content: DEPENDENT } } });
  assert.equal(said(child, 'cite:style-file').length, 1);
  assert.match(said(child, 'cite:style-file')[0], /parent/, 'it asks for the parent\'s file');
  assert.deepEqual(child.cites, ['(Birch, 2002)', '(Ash, 2001)']);
});

test('a web address names a file too: a render that fetches nothing says so, and the default applies', () => {
  const r = render(doc('https://styles.example.org/square'));
  assert.equal(said(r, 'cite:style-file').length, 1, JSON.stringify(r.messages.map((m) => m.reason)));
  assert.deepEqual(r.cites, ['(Birch, 2002)', '(Ash, 2001)']);
  assert.ok(r.file.data[ENSCRIBE_FILES_READ]?.get('https://styles.example.org/square')?.missing, 'the record names it, so a live page or the command line fetches it');
  const fetched = render(doc('https://styles.example.org/square'), { given: { 'https://styles.example.org/square': { content: SQUARE } } });
  assert.deepEqual(fetched.cites, ['[1]', '[2]'], 'once fetched, it is the style');
});

test('the styles citation-js has are listed without the files a page added', () => {
  render(doc('styles/square.csl'), { given: { 'styles/square.csl': { content: SQUARE } } });
  assert.deepEqual(citationStyles(), ['apa', 'vancouver', 'harvard1']);
});

// ── What the review of the branch found (review 1) ──────────────────────────────────────────────

// A note style may have no list of references; Enscribe always shows a list.
const NO_LIST = `<?xml version="1.0" encoding="utf-8"?>
<style ${CSL} class="note" version="1.0">
  ${INFO('nolist')}
  <citation><layout><text variable="title"/></layout></citation>
</style>`;
// A citation whose layout prints nothing.
const PRINTS_NOTHING = `<?xml version="1.0" encoding="utf-8"?>
<style ${CSL} class="in-text" version="1.0">
  ${INFO('nothing')}
  <citation><layout></layout></citation>
  <bibliography><layout><text variable="title"/></layout></bibliography>
</style>`;

test('a style citeproc cannot use is refused, said once, and the default applies: the render never stops (review 1)', () => {
  for (const [name, words, why] of [['nolist.csl', NO_LIST, /list of references/], ['nothing.csl', PRINTS_NOTHING, /prints nothing/],
    ['page.csl', '<html><body><p>A web page.</p></body></html>', /citeproc cannot use it/]]) {
    const r = render(doc(name), { given: { [name]: { content: words } } });
    const got = said(r, 'cite:style-file');
    assert.equal(got.length, 1, `${name}: ${JSON.stringify(r.messages.map((m) => m.reason))}`);
    assert.match(got[0], why, got[0]);
    assert.deepEqual(r.cites, ['(Birch, 2002)', '(Ash, 2001)'], name);
    assert.match(r.list, /Ash, A\. \(2001\)/, `${name}: the list, in the default style`);
  }
});

test('a web address a render cannot fetch is said in the library\'s words, from their one home (review 7)', () => {
  const r = render(doc('https://styles.example.org/square.csl'));
  assert.match(said(r, 'cite:style-file')[0], /which this run does not fetch \(every enscribe command but import and import-jats fetches it, and so do a live page and the engine's renderAsync\)/,
    'it says what fetches it');
});

// Two style files whose words have one FNV-1a hash: each comment number was found by a search for such a pair.
const COMMENTED = (n, title, citation, list) => `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${n} -->\n<style ${CSL} class="in-text" version="1.0">${INFO(title)}<citation>${citation}</citation><bibliography>${list}</bibliography></style>`;
const MEET_A = COMMENTED(115657, 'square', '<layout prefix="[" suffix="]" delimiter=","><text variable="citation-number"/></layout>', '<layout><text variable="title"/></layout>');
const MEET_B = COMMENTED(85239, 'braces', '<layout prefix="{" suffix="}"><names variable="author"><name form="short"/></names></layout>', '<layout><names variable="author"><name/></names></layout>');

test('two files whose hashes meet never share a name in the register (review 5)', () => {
  const a = render(doc('a.csl'), { given: { 'a.csl': { content: MEET_A } } });
  const b = render(doc('b.csl'), { given: { 'b.csl': { content: MEET_B } } });
  assert.deepEqual(a.cites, ['[1]', '[2]']);
  assert.deepEqual(b.cites, ['{Birch}', '{Ash}'], 'the second file\'s style, not the first\'s');
  assert.notEqual(a.file.data[ENSCRIBE_CITATIONS].style, b.file.data[ENSCRIBE_CITATIONS].style);
});

test('a style file\'s form, as citeproc read it from its category, is kept beside the style (latex-export-style-form)', () => {
  const withForm = (form) => SQUARE.replace('<updated>', `<category citation-format="${form}"/><updated>`);
  const numbered = render(doc('n.csl'), { given: { 'n.csl': { content: withForm('numeric') } } });
  assert.equal(numbered.file.data[ENSCRIBE_CITATIONS].styleForm, 'numeric');
  const dated = render(doc('d.csl'), { given: { 'd.csl': { content: withForm('author-date') } } });
  assert.equal(dated.file.data[ENSCRIBE_CITATIONS].styleForm, 'author-date');
  const none = render(doc('square.csl'), { given: { 'square.csl': { content: SQUARE } } });
  assert.equal(none.file.data[ENSCRIBE_CITATIONS].styleForm, undefined, 'a file that names no form');
  const named = render(doc('vancouver'));
  assert.equal(named.file.data[ENSCRIBE_CITATIONS].styleForm, undefined, 'a style citation-js has by name');
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`citation-style-file: ${failed.length} of ${CASES.length} cases failed`);
}
