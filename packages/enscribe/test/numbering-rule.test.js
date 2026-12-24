// One rule for every counted kind's number (notes/specs/interpreter.md §3.7, "The numbering decision"; #836, ruled
// 2026-12-17): an element is numbered by its own flag, else by the document's setting for its kind, else by its label.
// No kind has a default of its own, and a caption plays no part. A statement prints its word, with its number when it
// has one. A label does not number a heading.

import assert from 'node:assert';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const OPTIONS = { embedResources: false, hoverPreviewMode: 'link', dslMode: 'live-link' };
const META = '<meta type=article>\n<title | T>\n</meta>\n\n';
const page = (body) => {
  const file = buildEnscribePipeline(OPTIONS).processSync(META + body);
  const html = String(file);
  return { html: html.slice(html.indexOf('<article')), messages: file.messages.map((m) => String(m.reason ?? m.message)) };
};
/** The number markers a page prints, in order: "Figure 1.", "(1)", … */
// A statement's head holds its name as an element (`<lemma-name>`, #850): a head's words are read without its tags.
const numbers = (html) => [...html.matchAll(/<([a-z-]+)-label>([\s\S]*?)<\/\1-label>|<equation-number>([^<]*)</g)].map((m) => (m[2] ?? m[3]).replace(/<[^>]+>/g, '').trim());

// One item of each counted kind, each written as `make(attrs)`.
const KINDS = {
  fig: (a) => `<fig ${a} src=a.png | A caption.>`,
  table: (a) => `<table ${a} md |\n| x |\n|---|\n| 1 |\n>`,
  'display-math': (a) => `<display-math ${a}>a = b</display-math>`,   // a math sign takes no settings (#482)
  theorem: (a) => `<theorem ${a} | T.>`,
  lemma: (a) => `<lemma ${a} | L.>`,
  corollary: (a) => `<corollary ${a} | C.>`,
  proposition: (a) => `<proposition ${a} | P.>`,
  definition: (a) => `<definition ${a} | D.>`,
  example: (a) => `<example ${a} | E.>`,
  remark: (a) => `<remark ${a} | R.>`,
  proof: (a) => `<proof ${a} | Pf.>`,
  svg: (a) => `<svg ${a} viewBox="0 0 10 10" | <rect width=5 height=5 />>`,
  frame: (a) => `<frame ${a} | Frame words.>`,
  minipage: (a) => `<minipage ${a} | Minipage words.>`,
  aside: (a) => `<aside ${a} | Aside words.>`,
};
const LABEL = { fig: '#fig:x', table: '#tab:x', 'display-math': '#eqn:x', theorem: '#thm:x', lemma: '#lem:x', corollary: '#cor:x',
  proposition: '#prop:x', definition: '#def:x', example: '#ex:x', remark: '#rem:x', proof: '#prf:x', svg: '#fig:x', frame: '#fig:x',
  minipage: '#mp:x', aside: '#box:x' };
const hasNumber = (html) => numbers(html).some((n) => /\d/.test(n));

export async function run() {
  // ── With no flag and no setting, every counted kind is numbered exactly when it has a label ───────────────
  {
    const wrong = [];
    for (const [kind, make] of Object.entries(KINDS)) {
      if (hasNumber(page(make('')).html)) wrong.push(`${kind} with no label is numbered`);
      if (!hasNumber(page(make(LABEL[kind])).html)) wrong.push(`${kind} with a label is not numbered`);
    }
    assert.deepStrictEqual(wrong, [], wrong.join('; '));
    console.log(`PASS: #836 — every counted kind (${Object.keys(KINDS).length}) is numbered exactly when it has a label`);
  }

  // ── A caption plays no part ────────────────────────────────────────────────────────────────────────────────
  {
    const { html } = page('<fig src=pot.png | A pot, with a caption and no label.>');
    assert.deepStrictEqual(numbers(html), [], html);
    assert.ok(html.includes('A pot, with a caption and no label.'), 'the caption stands alone');
    console.log('PASS: #836 — a caption with no label brings no number');
  }

  // ── The order: the element's flag, then the document's setting, then its label ────────────────────────────
  {
    const on = page('<config number-figures />\n\n' + KINDS.fig('') + '\n\n' + KINDS.fig('#fig:b'));
    assert.deepStrictEqual(numbers(on.html), ['Figure 1.', 'Figure 2.'], 'the document turns every figure on');
    const off = page('<config number-figures=false />\n\n' + KINDS.fig('#fig:a') + '\n\n' + KINDS.fig('+numbered'));
    assert.deepStrictEqual(numbers(off.html), ['Figure 1.'], 'the document\'s off wins over a label; the element\'s own flag wins over both');
    const minus = page(KINDS.fig('#fig:a -numbered') + '\n\n' + KINDS.fig('+numbered'));
    assert.deepStrictEqual(numbers(minus.html), ['Figure 1.'], '-numbered wins over a label; +numbered numbers one with none');
    console.log('PASS: #836 — the element\'s flag, then the document\'s setting (its off beats a label), then the label');
  }

  // ── `labeled` is accepted and means what no setting means; an invalid value is warned, and is no setting ──
  // (#529): the label decides, as the warning says.
  {
    const labeled = page('<config number-figures=labeled />\n\n' + KINDS.fig('') + '\n\n' + KINDS.fig('#fig:b'));
    assert.deepStrictEqual(numbers(labeled.html), ['Figure 1.'], labeled.html);
    assert.ok(!labeled.messages.some((m) => /invalid/.test(m)), `labeled says nothing: ${labeled.messages}`);
    const invalid = page('<config number-figures=yes-please />\n\n' + KINDS.fig('') + '\n\n' + KINDS.fig('#fig:b'));
    assert.ok(invalid.messages.some((m) => /the default applies/.test(m)), `the warning: ${invalid.messages}`);
    assert.deepStrictEqual(numbers(invalid.html), ['Figure 1.'], 'an invalid value is no setting: the label decides, as the warning says');
    // Like any later setting of the key, the retired word replaces an earlier one, with no setting: the label decides.
    const later = page('<config number-figures=false />\n\n<config number-figures=labeled />\n\n' + KINDS.fig('') + '\n\n' + KINDS.fig('#fig:b'));
    assert.deepStrictEqual(numbers(later.html), ['Figure 1.'], `false, then labeled: ${later.html}`);
    console.log('PASS: #836 — labeled means what no setting means; an invalid value is warned');
  }

  // ── Kinds that share a count advance it only for the numbered ones ──────────────────────────────────────────
  {
    const { html } = page('<theorem | A.>\n\n<lemma #lem:b | B.>\n\n<theorem #thm:c | C.>');
    assert.deepStrictEqual(numbers(html), ['Theorem.', 'Lemma 1.', 'Theorem 2.'], html);
    console.log('PASS: #836 — a shared count advances only for the numbered elements');
  }

  // ── A statement prints its word, with its number when it has one ────────────────────────────────────────────
  {
    const { html } = page('<theorem | Every circle is round.>\n\n<lemma name=Pythagoras | A sum.>\n\n<definition #def:a -numbered | A word.>');
    assert.deepStrictEqual(numbers(html), ['Theorem.', 'Lemma (Pythagoras).', 'Definition.'], html);
    console.log('PASS: #836 — every statement prints its word, numbered or not');
  }

  // ── A label does not number a heading ───────────────────────────────────────────────────────────────────────
  {
    const { html } = page('<section #sec:methods | Methods>\n\nWords.\n\nSee <xref @sec:methods>.');
    assert.ok(!/<section-number>/.test(html), 'no section number');
    assert.ok(/class="xref">Methods</.test(html), `a reference prints the title: ${html.slice(html.indexOf('See'), html.indexOf('See') + 120)}`);
    console.log('PASS: #836 — a label does not number a heading');
  }
}
