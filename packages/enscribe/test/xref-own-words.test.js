// #502 — a reference's own words are its link's text (xref.md, "Pipe content"; #558's ruling of 2026-12-11, point 5).
//
// `<xref @sec:soil | the soil chapter>` used to show "section 1": the resolver made the reference's text and dropped
// the words written after the pipe, with no warning. These tests render whole documents through the real pipeline:
//
//   1. words, plain and with markup, beside a reference with none (which does not change);
//   2. `-link` with words;
//   3. `format` with words: no text of its own; its value is still checked; no `xref:no-number`;
//   4. an empty pipe gives no words; a target that is not found shows the error, not the words;
//   5. the plain words of a reference, where a page asks for them (a figure's description): its own words, or the
//      words it prints without them.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const XREF_ELEMENT = VOCABULARY.xref.html_output.element;
const render = (src) => {
  const file = buildEnscribePipeline({}).processSync(src);
  return { html: String(file).replace(/>\s+</g, '><'), messages: file.messages };
};
const rule = (messages, id) => messages.filter((m) => `${m.source}:${m.ruleId}` === id);

const DOC = (body) => `<config number-sections />

<section #sec:soil | Soil samples>

The cores came from three sites.

<section #sec:yield | Yield>

${body}
`;

export async function run() {
  // ── 1. the words are the link's text, their markup kept; a reference with none is unchanged ────────────────
  {
    const { html, messages } = render(DOC('As <xref @sec:soil | the soil chapter> shows, and <xref @sec:soil> says, see <xref @sec:soil | the *first* part>.'));
    for (const piece of [
      '<a href="#sec:soil" class="xref">the soil chapter</a>',
      '<a href="#sec:soil" class="xref">section 1</a>',
      '<a href="#sec:soil" class="xref">the <i>first</i> part</a>',
    ]) assert.ok(html.includes(piece), `the page holds ${piece}\n${html}`);
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  console.log('PASS: xref own words — the words are the link\'s text, their markup kept; a reference with none prints its usual text');

  // ── 2. -link: the reference that links nothing shows the words too ────────────────────────────────────────
  {
    const { html, messages } = render(DOC('See <xref @sec:soil -link | the *soil* chapter>.'));
    assert.ok(html.includes(`<${XREF_ELEMENT}>the <i>soil</i> chapter</${XREF_ELEMENT}>`), `-link shows the words, their markup kept\n${html}`);
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  console.log('PASS: xref own words — -link shows the words');

  // ── 3. format with words: it prints nothing; its value is still checked; no xref:no-number ──────────────
  {
    const { html, messages } = render(DOC('See <xref @sec:soil format=number | the soil chapter>.'));
    assert.ok(html.includes('<a href="#sec:soil" class="xref" data-xref-format="number">the soil chapter</a>'),
      `format=number with words: the words, and the accepted value on the link\n${html}`);
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  {
    const { html, messages } = render('<section #sec:plain | Plain>\n\nWords.\n\nSee <xref @sec:plain format=number | the plain part>.\n');
    assert.ok(html.includes('class="xref" data-xref-format="number">the plain part</a>'), `the words, for a target with no number\n${html}`);
    assert.equal(rule(messages, 'xref:no-number').length, 0, 'no xref:no-number: no number is printed');
  }
  {
    const { html, messages } = render(DOC('See <xref @sec:soil format=nonsense | the soil chapter>.'));
    assert.ok(html.includes('<a href="#sec:soil" class="xref">the soil chapter</a>'), `an unaccepted format: the words, no data-xref-format\n${html}`);
    assert.equal(rule(messages, 'xref:invalid-format').length, 1, 'an unaccepted value is still said once');
  }
  console.log('PASS: xref own words — with words, format prints nothing, its value is still checked, and xref:no-number is not said');

  // ── 4. an empty pipe gives no words; a target that is not found shows the error ──────────────────────────
  {
    const { html, messages } = render(DOC('See <xref @sec:soil | > and <xref @sec:none | a missing part>.'));
    assert.ok(html.includes('<a href="#sec:soil" class="xref">section 1</a>'), `an empty pipe: the usual text\n${html}`);
    assert.ok(html.includes('<a href="#sec:none" class="xref-error">??xref: sec:none??</a>'), `a missing target: the error\n${html}`);
    assert.ok(!html.includes('a missing part'), 'a missing target: the words are not shown');
    assert.deepEqual(messages.map((m) => `${m.source}:${m.ruleId}`), ['xref:target-not-found'], 'the missing target is said once, and nothing else');
  }
  console.log('PASS: xref own words — an empty pipe gives no words; a missing target shows the error, not the words');

  // ── 5. the plain words of a reference, where a page asks for them: a figure's description, from its caption ─
  {
    const { html } = render(DOC('<fig src=map.png | A map of <xref @sec:soil | the *soil* sites>.>\n\n<fig src=plot.png | A plot from <xref @sec:soil>.>'));
    assert.ok(html.includes('alt="A map of the soil sites."'), `a reference with words gives its words to the figure's description\n${html}`);
    assert.ok(html.includes('alt="A plot from section 1."'), `a reference with none gives the words it prints, as before\n${html}`);
  }
  console.log('PASS: xref own words — a figure\'s description holds the words each reference prints, its own or the made ones');
}
