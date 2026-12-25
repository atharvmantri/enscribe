// #863 — the narrative form in a numbered style prints the authors and the number (cite.md, "The narrative form in a
// numbered style"; Ariel, reply 40).
//
// With a numbered style, `<cite style=narrative @moss2021>` showed "[NO_PRINTED_FORM] (1)": the narrative form is the
// style's author part and its number part, and a numbered style prints no names. The authors now come from the default
// style, apa, as an author-date narrative citation takes them, and the number from the document's style, as the plain
// citation takes it. An author-date style's narrative form is as before.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const LIBRARY = `
<data>
<library bibtex |
@article{moss2021, author = {Moss, Ada and Kern, Ivo}, title = {Rain on Dry Soil}, journal = {Field Water Letters}, year = {2021}}
@article{lund2018, author = {Lund, Pia}, title = {Wells in Winter}, journal = {Field Water Letters}, year = {2018}}
@article{smithann2020, author = {Smith, Ann}, title = {Dry Wells}, journal = {Field Water Letters}, year = {2020}}
@article{smithjo2020, author = {Smith, Jo}, title = {Wet Wells}, journal = {Field Water Letters}, year = {2020}}
>
</data>
`;

const decode = (s) => s.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
/** The words each citation of the page shows, in order, and what the run said. */
function citations(style, body) {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(`<config citation-style=${style} />\n\n${body}\n${LIBRARY}`);
  const html = (/<article\b[\s\S]*<\/article>/.exec(String(file)) ?? [''])[0];   // the document, not the hover preview's script
  return {
    words: [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => decode(m[1].replace(/<[^>]+>/g, ''))),
    list: [...html.matchAll(/data-csl-entry-id="([^"]+)"/g)].map((m) => m[1]),   // each entry of the list of references
    said: file.messages.map((m) => m.ruleId),
  };
}

export async function run() {
  // A numbered style: the authors, as apa writes them, then the number the plain citation shows.
  const one = citations('vancouver', 'Plain: <cite @moss2021>. <cite style=narrative @moss2021> measured it.');
  assert.deepEqual(one.words, ['(1)', 'Moss & Kern (1)'], 'vancouver: a narrative citation shows the authors and the number');
  assert.deepEqual(one.said, [], 'vancouver: the run says nothing');

  // The number is the one the plain citation takes: the work cited second is 2, and the list keeps the citing order.
  const two = citations('vancouver', 'First <cite @lund2018>. Then <cite style=narrative @moss2021> measured it.');
  assert.deepEqual(two.words, ['(1)', 'Moss & Kern (2)'], 'vancouver: a narrative citation of the second work cited shows 2');
  assert.deepEqual(two.list, ['lund2018', 'moss2021'], 'vancouver: the list holds the works in citing order');

  // A prefix stays with the authors; a page number stays with the number, written as the style writes it for a plain
  // citation with the same page.
  const pages = citations('vancouver', 'Plain <cite @moss2021, p. 4>. <cite style=narrative see @moss2021, p. 4> measured it.');
  assert.equal(pages.words[1], `see Moss & Kern ${pages.words[0]}`, 'vancouver: the prefix goes before the authors and the page with the number');

  // The names are those apa's own narrative form prints, told apart over the whole group as in an apa document: two
  // authors named Smith get their initials. A second narrative citation of one work keeps its number.
  const sameName = 'First <cite @smithann2020>. Then <cite style=narrative @smithjo2020> dug it. <cite style=narrative @moss2021> and <cite style=narrative @moss2021>.';
  assert.deepEqual(citations('apa', sameName).words, ['(A. Smith, 2020)', 'J. Smith (2020)', 'Moss & Kern (2021)', 'Moss & Kern (2021)'],
    'apa: two authors named Smith are told apart');
  assert.deepEqual(citations('vancouver', sameName).words, ['(1)', 'J. Smith (2)', 'Moss & Kern (3)', 'Moss & Kern (3)'],
    'vancouver: the narrative citations take the names apa gives them in that document, and their numbers');

  // An author-date style: as before.
  assert.deepEqual(citations('apa', '<cite style=narrative @moss2021> measured it.').words, ['Moss & Kern (2021)'], 'apa: the narrative form is unchanged');
  assert.deepEqual(citations('harvard1', '<cite style=narrative @lund2018> dug it.').words, ['Lund (2018)'], 'harvard1: the narrative form is unchanged');

  console.log('PASS: narrative-numbered — in vancouver a narrative citation shows the authors as apa writes them and the number the plain citation shows; apa and harvard1 are unchanged');
}
