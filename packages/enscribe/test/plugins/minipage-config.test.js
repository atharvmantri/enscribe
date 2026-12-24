// Tests for #530 — a minipage's numbering settings are its own (notes/specs/minipage.md,
// "The seal policy", the "Numbering settings" row).
//
// One test, both halves, each for an equation and a figure, end to end through the real
// pipeline (the box is numbered in its own run, so the rule is a pipeline property):
//   1. the document's numbering settings do not reach inside the box;
//   2. a <config> written inside the box sets them for the box, and reaches nothing outside it.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';

function render(source) {
  return String(buildEnscribePipeline({}).processSync(source));
}

/** The rendered element that starts at `<tag id="id"`, through its closing tag. */
function element(html, tag, id) {
  const start = html.indexOf(`<${tag} id="${id}"`);
  assert.ok(start >= 0, `<${tag} id="${id}"> is rendered`);
  return html.slice(start, html.indexOf(`</${tag}>`, start));
}

const equationNumber = (html, id) =>
  element(html, 'display-math', id).match(/<equation-number>([^<]*)<\/equation-number>/)?.[1] ?? null;
const figureLabel = (html, id) =>
  element(html, 'figure', id).match(/<figure-label>([^<]*)<\/figure-label>/)?.[1] ?? null;

export function run() {
  // ── 1. The document's numbering settings do not reach inside the box ──────────
  {
    const html = render(`<config number-equations=false number-figures=false />

<display-math #eqn:out>a=b</display-math>

<fig #fig:out src="a.png" | Outside.>

<minipage #mp:a |
<display-math #eqn:in>c=d</display-math>

<fig #fig:in src="b.png" | Inside.>
>
`);
    assert.equal(equationNumber(html, 'eqn:out'), null, 'the document setting applies outside: the equation is not numbered');
    assert.equal(figureLabel(html, 'fig:out'), null, 'the document setting applies outside: the figure is not numbered');
    assert.equal(equationNumber(html, 'mp-a-eqn:in'), '(1)', 'the document setting does not reach the equation in the box');
    assert.equal(figureLabel(html, 'mp-a-fig:in'), 'Figure 1.', 'the document setting does not reach the figure in the box');
    console.log("PASS: #530 — the document's numbering settings do not reach inside a minipage (equation, figure)");
  }

  // ── 2. A <config> inside the box sets them for the box, and reaches nothing outside ──
  {
    const html = render(`<minipage #mp:b |
<config number-equations=false number-figures=false />

<display-math #eqn:in>c=d</display-math>

<fig #fig:in src="b.png" | Inside.>
>

<display-math #eqn:out>a=b</display-math>

<fig #fig:out src="a.png" | Outside.>
`);
    assert.equal(equationNumber(html, 'mp-b-eqn:in'), null, "the box's <config> applies to the equation in the box");
    assert.equal(figureLabel(html, 'mp-b-fig:in'), null, "the box's <config> applies to the figure in the box");
    assert.equal(equationNumber(html, 'eqn:out'), '(1)', "the box's <config> does not reach the document's equation");
    assert.equal(figureLabel(html, 'fig:out'), 'Figure 1.', "the box's <config> does not reach the document's figure");
    console.log("PASS: #530 — a <config> inside a minipage sets the box's numbering and reaches nothing outside (equation, figure)");
  }

  console.log('minipage-config (#530): 2/2 passed');
}

if (import.meta.url === `file://${process.argv[1]}`) run();
