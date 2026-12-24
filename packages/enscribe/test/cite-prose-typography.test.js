// #492, item B5 — a citation's prefix and suffix get the page's typography (cite.md, "A prefix and a suffix are words of
// the sentence").
//
// The citation's HTML is a raw node, which the typography step (smart-typography.js) does not enter, so `--` in a
// prefix or a suffix stayed two hyphens while the rest of the text got an en dash, and `...` stayed three dots. Quotes
// were curled by the style engine, which always runs in en-US: 'passim' showed “passim”, where the text shows ‘passim’
// (and Pandoc shows ‘passim’ in both). The resolver now gives the prefix and the suffix the page's whole rule. These tests render whole documents
// through the real pipeline, with the default style (APA), and read the words of each citation.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const LIBRARY = '<data>\n<library bibtex>\n'
  + '@book{lark2019, author={Lark, Ada}, title={Field Notes on Soil}, publisher={Moor Press}, year={2019}}\n'
  + '@book{fen2020, author={Fen, Ivo}, title={Bog Water}, publisher={Moor Press}, year={2020}}\n'
  + '</library>\n</data>\n';

// The page's character references: named, and by number (`&#38;` is how the style writes `&`).
const decode = (s) => s
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const words = (html) => decode(html.replace(/<[^>]+>/g, '')).replace(/\s+/g, ' ').trim();

/** The words of each citation of the page, in order, and the words of the page's text. */
function cites(body, options = {}) {
  const page = String(buildEnscribePipeline({ embedResources: false, ...options }).processSync(`${body}\n\n${LIBRARY}`));
  const html = page.slice(page.indexOf('<article-body'), page.indexOf('</article-body>'));   // the text, not the page's scripts
  return [...html.matchAll(/<cite class="cite"[^>]*>([\s\S]*?)<\/cite>/g)].map((m) => words(m[1]));
}

const CASES = [
  // [the citation as typed, what the page shows]
  ['<cite @lark2019, p. 4, and 7--9 there>', '(Lark, 2019, p. 4, and 7–9 there)'],
  ['<cite @lark2019, p. 4---and more>', '(Lark, 2019, p. 4—and more)'],
  // A quote in the arguments starts a quoted value, so words that hold one are given by name (cite.md, the long form).
  // A quote curls as in the text (the style engine keeps a curled quote it is handed); the ellipsis is the page's.
  ['<cite @lark2019 page=4 suffix=", and \'passim\' and so on...">', '(Lark, 2019, p. 4, and ‘passim’ and so on…)'],
  ['<cite @lark2019 page=4 suffix=", the author\'s view">', '(Lark, 2019, p. 4, the author’s view)'],
  ['<cite @lark2019 suffix=", as in 1--3">', '(Lark, 2019, as in 1–3)'],
  ['<cite @lark2019 prefix="see -- briefly --">', '(see – briefly – Lark, 2019)'],
  ['<cite style=narrative @lark2019 prefix="as -- noted --">', 'as – noted – Lark (2019)'],
  ['<cite style=suppress-author @lark2019, p. 2, and 3--4>', '(2019, p. 2, and 3–4)'],
  ['<cite @fen2020; see @lark2019, x--y>', '(Fen, 2020; see Lark, 2019, x–y)'],
  ['<cite @lark2019 suffix=", a --> b">', '(Lark, 2019, a → b)'],
  ['<cite @lark2019 suffix=", A & B--C">', '(Lark, 2019, A & B–C)'],
  // Unchanged: a locator's range was read as an en dash before; a locator given by name is handed to the style as
  // written (cite.md, the long form); a citation with no prose is as it was.
  ['<cite @lark2019, pp. 1--3>', '(Lark, 2019, pp. 1–3)'],
  ['<cite @lark2019 page=1--3>', '(Lark, 2019, pp. 1--3)'],
  ['<cite @lark2019>', '(Lark, 2019)'],
];

export async function run() {
  const got = cites(CASES.map(([typed]) => `A sentence ${typed}.`).join('\n\n'));
  assert.equal(got.length, CASES.length, `one citation for each case (got ${got.length})`);
  const wrong = CASES.map(([typed, want], i) => (got[i] === want ? null : `${typed}\n    want: ${want}\n    got:  ${got[i]}`)).filter(Boolean);
  assert.deepEqual(wrong, [], `a citation's prefix and suffix get the page's typography:\n  ${wrong.join('\n  ')}`);
  console.log(`PASS: cite prose typography — in ${CASES.length} citations, a prefix's and a suffix's dashes, arrows, ellipsis and quotes are the page's; a locator's and a bare citation's as before`);

  // A numbered style: the same words.
  {
    const [got] = cites('<config citation-style=vancouver />\n\nA sentence <cite @lark2019, and 7--9 there>.');
    assert.equal(got, '(1, and 7–9 there)', 'a numbered style: the suffix gets the page\'s dash');
  }
  // `smartTypography: false` turns the typography off for the whole page, a citation's words included.
  {
    const [got] = cites('A sentence <cite @lark2019, and 7--9 there>, and 7--9 here.', { smartTypography: false });
    assert.equal(got, '(Lark, 2019, and 7--9 there)', 'with smartTypography: false, the suffix is as typed, as the text is');
  }
  console.log('PASS: cite prose typography — a numbered style gets the same words; smartTypography: false leaves them as typed');
}
