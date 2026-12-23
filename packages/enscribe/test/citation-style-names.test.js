// A citation style is a style citation-js has (#492; reply 16 to session 41; notes/specs/interpreter.md, "citation-style";
// packages/ehtml/elements/cite.md, "Citation styles"). Ariel, 2026-12-23: "Regarding citation styles, that should simply
// be a matter of tapping into the citation.js capability. Enscribe should not need to do anything there."
//
// Enscribe keeps no list of styles of its own: whether a name is a style is asked of citation-js's register. The
// default is apa, the style citation-js shows when no style is named, so every page stays as it was. A name citation-js
// does not have gets one warning, which names the styles it has, read from the register; the page still renders.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cite, plugins } from '../src/interpreter/lib/citation-js.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { DEFAULT_CITATION_STYLE, isCitationStyle, citationStyles } from '../src/interpreter/lib/citation-styles.js';
import { CONFIG_OPTIONS_DOC } from '../src/interpreter/lib/config-options-doc.js';
import { VOCABULARY } from '@enscribejs/ehtml';

const register = () => plugins.config.get('@csl').styles;
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

const LIB = `<data>
<library bibtex>
@article{ward2021, author={Ward, Ann}, title={Rivers}, journal={J}, year={2021}}
@book{okafor2019, author={Okafor, Bo}, title={Hills}, publisher={P}, year={2019}}
</library>
</data>`;

function render(config) {
  const head = config ? `${config}\n\n` : '';
  const file = buildEnscribePipeline({}).processSync(`${head}As <cite @ward2021> and <cite @okafor2019> found.\n\n${LIB}\n`);
  const html = String(file);
  const body = html.slice(html.indexOf('<article-body'), html.indexOf('</article-body>'));
  const cites = [...body.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
  return { html, cites, styleWarnings: file.messages.filter((m) => m.ruleId === 'unknown-style').map((m) => m.reason) };
}

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('the default style is apa, the style citation-js shows when no style is named', () => {
  assert.equal(DEFAULT_CITATION_STYLE, 'apa');
  const cite = new Cite([{ id: 'w', type: 'book', title: 'T', author: [{ family: 'Ward', given: 'Ann' }], issued: { 'date-parts': [[2021]] } }]);
  const unnamed = cite.format('citation', { entry: ['w'], format: 'html', lang: 'en-US' });
  assert.equal(cite.format('citation', { entry: ['w'], style: DEFAULT_CITATION_STYLE, format: 'html', lang: 'en-US' }), unnamed);
});

test('the styles are asked of citation-js: the list is its register\'s, and a style added to the register is a style', () => {
  assert.deepEqual(citationStyles(), register().list());
  assert.equal(isCitationStyle('vancouver'), true);
  assert.equal(isCitationStyle('ieee'), false);
  const xml = register().get('harvard1');
  register().add('test-only-style', xml);
  try {
    assert.equal(isCitationStyle('test-only-style'), true, 'a style citation-js has is a style, with no list in Enscribe to update');
    assert.ok(citationStyles().includes('test-only-style'));
    // Review F5: the settings gear asks when it is asked, as the render does, not once when the module loads.
    const option = CONFIG_OPTIONS_DOC.find((o) => o.key === 'citation-style');
    assert.ok(option.gear.options.includes('test-only-style'), 'the gear offers it');
    assert.match(option.values, /test-only-style/, 'and the settings page names it');
  } finally {
    register().remove('test-only-style');
  }
});

test('with no style set, nothing is said and the page shows apa, the same page as citation-style=apa', () => {
  const none = render(null);
  const apa = render('<config citation-style=apa />');
  assert.deepEqual(none.styleWarnings, []);
  assert.deepEqual(apa.styleWarnings, []);
  assert.deepEqual(none.cites, ['(Ward, 2021)', '(Okafor, 2019)']);
  assert.deepEqual(none.cites, apa.cites);
});

test('a style citation-js has is followed, and nothing is said', () => {
  const r = render('<config citation-style=vancouver />');
  assert.deepEqual(r.styleWarnings, []);
  assert.ok(r.cites.every((c) => /^\(\d+\)$/.test(c)), JSON.stringify(r.cites));
});

test('a name citation-js does not have gets one warning, which names the styles it has; the page shows apa', () => {
  for (const name of ['ieee', 'chicago-author-date', 'author-year']) {
    const r = render(`<config citation-style=${name} />`);
    assert.equal(r.styleWarnings.length, 1, `${name}: ${JSON.stringify(r.styleWarnings)}`);
    assert.match(r.styleWarnings[0], new RegExp(`"${name}"`), 'it names the name');
    for (const style of register().list()) assert.ok(r.styleWarnings[0].includes(style), `it names ${style}: ${r.styleWarnings[0]}`);
    assert.deepEqual(r.cites, ['(Ward, 2021)', '(Okafor, 2019)'], `${name}: the page shows apa`);
  }
});

test('the settings gear offers the styles citation-js has', () => {
  const option = CONFIG_OPTIONS_DOC.find((o) => o.key === 'citation-style');
  assert.deepEqual(option.gear.options, register().list());
  assert.equal(option.default, 'apa');
});

// Review F4: the docs name the styles for a reader, and they are citation-js's own: a citation-js that gains or loses a
// style fails here, so the words cannot go stale unseen. (The element page cite.md is outside an engine test's reach: the
// engine reads the language only through @enscribejs/ehtml, whose vocabulary holds no page's body.)
test('every docs passage that names the styles names citation-js\'s own, and no other', () => {
  const names = (text) => [...new Set([...text.matchAll(/`([a-z0-9-]+)`/g)].map((m) => m[1]))].sort();
  const want = [...register().list()].sort();
  const chapter = read('docs-source/authoring_guide/citations.emd');
  const sentence = chapter.slice(chapter.indexOf('Enscribe uses the citation styles'), chapter.indexOf('If you name another style'));
  assert.deepEqual(names(sentence), want, 'the Citations chapter');
  const row = read('docs-source/what-works/index.emd').split('\n').find((l) => l.includes('#ww-citations'));
  assert.deepEqual(names(row.slice(0, row.indexOf('Any other name'))), want, 'What Works Today');
  const cell = read('docs-gen/comparison.yaml').split('\n').find((l) => l.trim().startsWith('citation-styles:') && l.includes('ww-citations'));
  assert.deepEqual(names(cell.slice(0, cell.indexOf('Another name'))), want, 'the comparison page');
});

// Review F1: What translates says what the export does for a name the page does not take: the page's default, apa.
test('What translates says that a name the page does not take is exported as the page\'s default', () => {
  const page = read('docs-source/interchange/index.emd');
  const at = page.indexOf("| a value the page does not take | as the page's default, biblatex-apa's style");
  assert.ok(at > 0, 'the row of a value the page does not take');
  assert.ok(page.includes('| any other the page takes | biblatex\'s own author-year style'), 'and the row of a style with no form of biblatex\'s');
});

// Review F2: the vocabulary's examples, which the docs pages show, set only styles citation-js has (read through the
// vocabulary, the one way the engine reads the language).
test('every example of the vocabulary that sets a citation style sets one citation-js has', () => {
  let seen = 0;
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    for (const ex of entry.shorthand_examples ?? []) {
      for (const m of String(ex.source ?? '').matchAll(/citation-style=([a-z0-9-]+)/g)) {
        seen++;
        assert.ok(isCitationStyle(m[1]), `${name}: citation-style=${m[1]}`);
      }
    }
  }
  assert.ok(seen > 0, 'at least one example sets a style (config.md)');
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`citation-style-names: ${failed.length} of ${CASES.length} cases failed`);
}
