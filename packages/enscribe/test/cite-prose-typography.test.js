// #492, item B5 — a citation's prefix and suffix get the page's typography (cite.md, "A prefix and a suffix are words of
// the sentence").
//
// The citation's HTML is a raw node, which the typography step (smart-typography.js) does not enter, so `--` in a
// prefix or a suffix stayed two hyphens while the rest of the text got an en dash, and `...` stayed three dots. Quotes
// were always curled, by the style engine, for the document's language. These tests render whole documents
// through the real pipeline, with the default style (APA), and read the words of each citation.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const LIBRARY = '<data>\n<library bibtex>\n'
  + '@book{lark2019, author={Lark, Ada}, title={Field Notes on Soil}, publisher={Moor Press}, year={2019}}\n'
  + '</library>\n</data>\n';

const decode = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
const words = (html) => decode(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** The words of each citation of the page, in order. */
function cites(body) {
  const page = String(buildEnscribePipeline({ embedResources: false }).processSync(`${body}\n\n${LIBRARY}`));
  const html = page.slice(page.indexOf('<article-body'), page.indexOf('</article-body>'));   // the text, not the page's scripts
  return [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => words(m[1]));
}

const CASES = [
  // [the citation as typed, what the page shows]
  ['<cite @lark2019, p. 4, and 7--9 there>', '(Lark, 2019, p. 4, and 7–9 there)'],
  ['<cite @lark2019, p. 4---and more>', '(Lark, 2019, p. 4—and more)'],
  // A quote in the arguments starts a quoted value, so words that hold one are given by name (cite.md, the long form).
  // Quotes and apostrophes are the style's: it curls them for the document's language (APA: double quotes first), as it
  // did before. The ellipsis is the page's.
  ['<cite @lark2019 page=4 suffix=", and \'passim\' and so on...">', '(Lark, 2019, p. 4, and “passim” and so on…)'],
  ['<cite @lark2019 page=4 suffix=", the author\'s view">', '(Lark, 2019, p. 4, the author’s view)'],
  ['<cite @lark2019 suffix=", as in 1--3">', '(Lark, 2019, as in 1–3)'],
  ['<cite @lark2019 prefix="see -- briefly --">', '(see – briefly – Lark, 2019)'],
  ['<cite style=narrative @lark2019 prefix="as -- noted --">', 'as – noted – Lark (2019)'],
  // Unchanged: a locator's range was read as an en dash before; a citation with no prose is as it was.
  ['<cite @lark2019, pp. 1--3>', '(Lark, 2019, pp. 1–3)'],
  ['<cite @lark2019>', '(Lark, 2019)'],
];

export async function run() {
  const got = cites(CASES.map(([typed]) => `A sentence ${typed}.`).join('\n\n'));
  assert.equal(got.length, CASES.length, `one citation for each case (got ${got.length})`);
  const wrong = CASES.map(([typed, want], i) => (got[i] === want ? null : `${typed}\n    want: ${want}\n    got:  ${got[i]}`)).filter(Boolean);
  assert.deepEqual(wrong, [], `a citation's prefix and suffix get the page's typography:\n  ${wrong.join('\n  ')}`);
  console.log(`PASS: cite prose typography — in ${CASES.length} citations, a prefix's and a suffix's dashes and ellipsis are the page's, their quotes the style's, a locator's and a bare citation's as before`);
}
