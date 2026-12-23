// The environment words of display math (#543): the one table in core/math-environments.js.
//
// What a word means is stated once, in that table, and every reader derives from it. These
// tests hold the table to Ariel's ruling of 2026-12-11 (the first accept-set, written out
// here as the oracle), hold each row to KaTeX (every word sets, and none prints a number of
// its own: a display has one number, Enscribe's), and hold the two mirrors of the word list
// (the element page's `environment` positional, the host's accept-set) to the table.

import assert from 'node:assert/strict';
import katex from 'katex';
import { VOCABULARY } from '@enscribejs/ehtml';
import {
  MATH_ENVIRONMENTS,
  MATH_ENVIRONMENT_TAGS,
  DEFAULT_MATH_ENVIRONMENT,
  isMathEnvironment,
  starredMathEnvironment,
  displayMathTex,
} from '../src/core/math-environments.js';
import { HOST_ACCEPT_SETS } from '../src/interpreter/lib/host-accept-sets.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { getContentHandler } from '../src/core/dsl-registry.js';

const render = (src) => String(buildEnscribePipeline({ embedResources: false }).processSync(src));
// The text KaTeX typesets in the (one) display of `html`, and the display's error block if any.
function display(html) {
  const inner = (html.match(/<display-math[^>]*>([^]*?)<\/display-math>/)?.[1] ?? '')
    .replace(/<equation-number>[^<]*<\/equation-number>/, '');
  const block = inner.match(/<div class="enscribe-math-error"[^>]*>([^]*?)<\/div>/)?.[1] ?? null;
  const katexText = (inner.match(/<span class="katex-html"[^>]*>([^]*)/)?.[1] ?? '')
    .replace(/<[^>]+>/g, '').replace(/&#x26;/g, '&').replace(/\s+/g, '');
  return { block, katexText, katexError: inner.includes('katex-error') };
}

// The ruling (2026-12-11, #543 Q3), in the table's order.
const RULED_WORDS = [
  'equation', 'align', 'gather', 'alignat', 'eqnarray',
  'cases', 'dcases', 'rcases',
  'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix', 'smallmatrix',
];
// The environments LaTeX numbers: the words whose star reads as `-numbered` (Q1).
const LATEX_NUMBERS = ['equation', 'align', 'gather', 'alignat', 'eqnarray'];
// Ruled out (Q3): second spellings, mathtools stars, the array family, CD, what KaTeX lacks.
const RULED_OUT = [
  'aligned', 'gathered', 'alignedat', 'split', 'matrix*', 'pmatrix*', 'cases*',
  'array', 'darray', 'subarray', 'CD', 'multline', 'flalign', 'math', 'displaymath',
];

// A body each word can set: rows and columns of the kind the environment reads.
function bodyFor(word) {
  if (word === 'equation') return 'E = mc^2';
  if (word === 'alignat') return '{2} a &= b & c &= d \\\\ e &= f & g &= h';
  if (word === 'eqnarray') return 'f &=& g \\\\ h &=& k';
  if (word === 'gather') return 'a + b \\\\ c';
  if (word === 'align') return 'x &= a + b \\\\ &= c';
  if (/cases$/.test(word)) return 'x & x > 0 \\\\ -x & x \\le 0';
  return '1 & 2 \\\\ 3 & 4';
}

export function run() {
  // --- the table holds exactly the ruled words, in order ---
  {
    assert.deepEqual([...MATH_ENVIRONMENTS.keys()], RULED_WORDS,
      'the accept-set is the ruling of 2026-12-11');
    assert.equal(DEFAULT_MATH_ENVIRONMENT, 'equation', 'no word means equation');
    for (const w of RULED_OUT) assert.equal(isMathEnvironment(w), false, `${w} is not a word`);
    console.log('PASS: math-environments: the table holds exactly the ruled words');
  }

  // --- every word sets in KaTeX, and none prints KaTeX's own number ---
  {
    for (const word of MATH_ENVIRONMENTS.keys()) {
      const tex = displayMathTex(word, bodyFor(word));
      let html;
      assert.doesNotThrow(() => {
        html = katex.renderToString(tex, { displayMode: true, throwOnError: true, output: 'html', strict: 'ignore' });
      }, `${word}: KaTeX sets ${JSON.stringify(tex)}`);
      assert.equal((html.match(/eqn-num/g) ?? []).length, 0, `${word}: KaTeX prints no number of its own`);
    }
    console.log('PASS: math-environments: every word sets, and no word brings KaTeX numbers');
  }

  // --- what each word hands over: the unnumbered math-mode form, the rest by name ---
  {
    assert.equal(displayMathTex(null, 'a = b'), 'a = b', 'no word: the body as written');
    assert.equal(displayMathTex('equation', 'a = b'), 'a = b', 'equation: the body as written');
    assert.equal(displayMathTex('align', 'x &= a'), '\\begin{aligned}\nx &= a\n\\end{aligned}');
    assert.equal(displayMathTex('gather', 'a \\\\ b'), '\\begin{gathered}\na \\\\ b\n\\end{gathered}');
    assert.equal(displayMathTex('alignat', '{2} a &= b'), '\\begin{alignedat}\n{2} a &= b\n\\end{alignedat}');
    assert.equal(displayMathTex('eqnarray', 'f &=& g'), '\\begin{aligned}\nf &=& g\n\\end{aligned}',
      'eqnarray keeps the <eqnarray> tag\'s substitute (#549)');
    assert.equal(displayMathTex('pmatrix', '1 & 2'), '\\begin{pmatrix}\n1 & 2\n\\end{pmatrix}');
    assert.equal(displayMathTex('bogus', 'x'), 'x', 'a word outside the table wraps nothing');
    console.log('PASS: math-environments: each word hands over its environment');
  }

  // --- the star: read only for the words LaTeX numbers ---
  {
    assert.deepEqual([...MATH_ENVIRONMENTS].filter(([, row]) => row.latexNumbers).map(([w]) => w), LATEX_NUMBERS);
    for (const w of LATEX_NUMBERS) assert.equal(starredMathEnvironment(`${w}*`), w, `${w}* reads as ${w}`);
    for (const w of ['matrix*', 'pmatrix*', 'cases*', 'bogus*', 'align', '*', 'align**'])
      assert.equal(starredMathEnvironment(w), null, `${w} is not a starred word`);
    console.log('PASS: math-environments: a star reads as -numbered only where LaTeX numbers');
  }

  // --- the two mirrors of the word list are the table ---
  {
    const positional = VOCABULARY['display-math']?.enscribe_attributes?.positional ?? [];
    const environment = positional.find((p) => p?.name === 'environment');
    assert.ok(environment, 'display-math.md declares the environment positional');
    assert.deepEqual(environment.values, [...MATH_ENVIRONMENTS.keys()],
      'the element page lists the table\'s words, in order');
    assert.deepEqual([...HOST_ACCEPT_SETS.get('display-math') ?? []], [...MATH_ENVIRONMENTS.keys()],
      'the display-math accept-set is the table\'s words');
    console.log('PASS: math-environments: the element page and the accept-set mirror the table');
  }

  // --- mathematics that holds a bar: what each does (pinned for #482, which owns the bar) ---
  // In the sigil, what stands before the first `|` is the display's attributes. Which bar is
  // the separator is #482's; these pin what this slice makes of each case.
  {
    // 1. `P(A` stands before the first bar: it is read as the environment, and is not one.
    const pa = display(render('<$$ P(A | B) = 1 $$>\n'));
    assert.ok(pa.block?.startsWith('⚠ "P(A" was read as this display\'s environment, and it is not one'), pa.block);
    assert.ok(pa.block.includes('<pre>B) = 1</pre>'), 'the block shows the display\'s content');
    assert.equal(pa.katexText, '', 'nothing is typeset');
    // 2. A bar first: an empty attribute region, then `x| + 1` typeset (unchanged by #543).
    const abs = display(render('<$$ |x| + 1 $$>\n'));
    assert.equal(abs.block, null);
    assert.equal(abs.katexText, 'x∣+1');
    // 3. No attribute can be read before the bar: the whole is mathematics (unchanged by #543).
    const whole = display(render('<$$ x = |y| $$>\n'));
    assert.equal(whole.block, null);
    assert.equal(whole.katexText, 'x=∣y∣');
    // The two spellings the block prints both typeset the bar.
    for (const src of ['<$$ | P(A | B) = 1 $$>\n', '<math>\nP(A | B) = 1\n</math>\n']) {
      const d = display(render(src));
      assert.equal(d.block, null, src);
      assert.equal(d.katexText, 'P(A∣B)=1', src);
    }
    // A bar after a word's separator is the body's own.
    const caseBar = display(render('<$$ cases | x & |x| > 0 \\\\ 0 & x = 0 $$>\n'));
    assert.equal(caseBar.block, null);
    assert.equal(caseBar.katexError, false);
    console.log('PASS: math-environments: mathematics that holds a bar — the three cases pinned, the printed spellings typeset');
  }

  // ── The shorthands (#543 Q2: the four tags are kept; none is added) ─────────
  {
    assert.deepEqual([...MATH_ENVIRONMENT_TAGS], ['align', 'cases', 'matrix', 'eqnarray'], 'the kept tags');
    for (const tag of MATH_ENVIRONMENT_TAGS) {
      assert.ok(isMathEnvironment(tag), `${tag} is a word`);
      assert.equal(getContentHandler(tag), 'math-display', `<${tag}> holds its body opaque, as the $$ sigil does`);
      assert.equal(VOCABULARY[tag], undefined, `${tag} is no element of its own`);
    }
    const expansions = VOCABULARY['display-math']?.shorthand_expansions ?? [];
    assert.deepEqual(
      expansions.filter((e) => e.expands_to !== 'display-math').map((e) => [e.shorthand, e.expands_to]),
      MATH_ENVIRONMENT_TAGS.map((t) => [t, `display-math ${t}`]),
      'display-math.md lists the shorthands the table keeps',
    );
    console.log('PASS: math-environments: the four tags are shorthands, mirrored on the element page');
  }

  // --- each shorthand renders exactly what its word form renders ---
  {
    const bodies = { align: 'x &= a + b \\\\\n  &= c', cases: 'x & x > 0 \\\\\n-x & x \\le 0', matrix: '1 & 2 \\\\\n3 & 4', eqnarray: 'f &=& g \\\\\nh &=& k' };
    for (const [tag, body] of Object.entries(bodies)) {
      const short = render(`See <xref @eqn:x>.\n\n<${tag} #eqn:x -numbered>\n${body}\n</${tag}>\n\n<${tag}>\n${body}\n</${tag}>\n`);
      const word = render(`See <xref @eqn:x>.\n\n<math #eqn:x ${tag} -numbered>\n${body}\n</math>\n\n<math ${tag}>\n${body}\n</math>\n`);
      assert.equal(short, word, `<${tag}> renders as <math ${tag}>`);
      assert.ok(!new RegExp(`<${tag}[\\s>]`).test(short), `no <${tag}> element`);
      assert.ok(!short.includes('katex-error'), `<${tag}> sets without an error`);
    }
    console.log('PASS: math-environments: each shorthand renders exactly as its word form');
  }

  // --- #542: a document whose only mathematics is a shorthand gets KaTeX's stylesheet ---
  {
    for (const tag of MATH_ENVIRONMENT_TAGS) {
      const html = render(`<${tag}>\n1 & 2\n</${tag}>\n`);
      assert.ok(html.includes('katex.min.css'), `#542: a document of only <${tag}> links KaTeX's stylesheet`);
    }
    console.log('PASS: math-environments: #542 a document of only a shorthand gets the KaTeX stylesheet');
  }
}
