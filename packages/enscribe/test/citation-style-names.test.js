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
import Cite from 'citation-js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { DEFAULT_CITATION_STYLE, isCitationStyle, citationStyles } from '../src/interpreter/lib/citation-styles.js';
import { CONFIG_OPTIONS_DOC } from '../src/interpreter/lib/config-options-doc.js';

const register = () => Cite.plugins.config.get('@csl').templates;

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
  assert.equal(cite.format('citation', { entry: ['w'], template: DEFAULT_CITATION_STYLE, format: 'html', lang: 'en-US' }), unnamed);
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

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`citation-style-names: ${failed.length} of ${CASES.length} cases failed`);
}
