// Global configuration options — verification that the live <config> counter
// suppressors and the hoverPreviewMode render option change output as
// documented (#15).
//
// Scope-related config (note-scope, counter-reset-scope) is exercised by the
// book fixtures (document-44/45/46: chapter-prefixed numbers and per-book-part
// footnote lists). This suite covers the on/off counter suppressors and the
// hover-preview switch, which previously had no direct coverage.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

function processHtml(source, options = {}) {
  return String(buildEnscribePipeline({ embedResources: false, ...options }).processSync(source));
}

const withConfig = (src, kw) => `${src}\n\n<config ${kw}>\n</config>`;

export function run() {
  // --- number-figures: default labels the figure; =false suppresses it ---
  {
    const figSrc = '<fig #f1 | A cat.>';
    const on = processHtml(figSrc);
    const off = processHtml(withConfig(figSrc, 'number-figures=false'));
    assert.ok(/Figure\s*1\./.test(on), 'number-figures default: "Figure 1." label present');
    assert.ok(!/Figure\s*1\./.test(off), 'number-figures=false: figure label suppressed');
    console.log('PASS: config: number-figures=false suppresses the figure label');
  }

  // --- number-minipages: a label numbers the minipage; =true numbers one with none; =false suppresses (#455, #836) ---
  // Regression: `number-minipages` was READ by numbering but never DECLARED in
  // CONFIG_KWARGS, so the gate stripped it before the read and the setting could
  // never fire. Declaring it makes the documented setting work.
  {
    const labelled = '<minipage #mp:a | A boxed preview.>';
    const bare = '<minipage | A boxed preview.>';
    assert.ok(/Minipage\s*1/.test(processHtml(labelled)), 'no setting: a labelled minipage is "Minipage 1"');
    assert.ok(!/Minipage\s*1/.test(processHtml(bare)), 'no setting: a minipage with no label is not numbered');
    assert.ok(/Minipage\s*1/.test(processHtml(withConfig(bare, 'number-minipages=true'))),
      'number-minipages=true: a minipage with no label is numbered (the key survives the gate and is read)');
    assert.ok(!/Minipage\s*1/.test(processHtml(withConfig(labelled, 'number-minipages=false'))),
      'number-minipages=false: even a labelled minipage is not numbered');
    console.log('PASS: config: number-minipages true / false / absent, by the one rule (#455, #836)');
  }

  // --- number-equations: default numbers the display equation; =false suppresses ---
  {
    const eqSrc = '<display-math #e1>x = 1</display-math>';
    const on = processHtml(eqSrc);
    const off = processHtml(withConfig(eqSrc, 'number-equations=false'));
    assert.ok(on !== off, 'number-equations=false changes the equation output');
    assert.ok(/eqn-number|equation-number|\(1\)/.test(on), 'number-equations default: equation numbered');
    assert.ok(!/eqn-number|equation-number|\(1\)/.test(off), 'number-equations=false: equation number suppressed');
    console.log('PASS: config: number-equations=false suppresses the equation number');
  }

  // --- hoverPreviewMode: ONE switch for footnote / cross-reference / cite previews ---
  {
    const noteSrc = 'Body text.<note | The note body.>';
    const inline = processHtml(noteSrc, { hoverPreviewMode: 'inline' });
    const skip = processHtml(noteSrc, { hoverPreviewMode: 'skip' });
    assert.ok(/tippy|popper/i.test(inline), 'hoverPreviewMode inline: bundles Tippy/Popper assets');
    assert.ok(!/tippy|popper/i.test(skip), 'hoverPreviewMode skip: no Tippy/Popper assets');
    assert.ok(/note-list|noteref|note-id/i.test(skip), 'hoverPreviewMode skip: footnote list still rendered');
    console.log('PASS: config: hoverPreviewMode skip omits hover assets but keeps the footnote list');
  }

  // ── #836: with no setting, what carries a label is numbered (the one rule, interpreter.md §3.7) ──
  // The decision is one call (numbering.js → readBoolKwarg); everything downstream (the
  // "(N)" span, the <xref> text) only reads its result. So each case below checks the two
  // things an author sees: which equations carry a number, and what a <xref> reads.
  const numbersOf = (html) => html.match(/<equation-number>[^<]*<\/equation-number>/g) ?? [];
  const xrefTo = (html, id) => (html.match(new RegExp(`<a href="#${id}" class="xref">([^<]*)</a>`)) ?? [])[1];
  // The document of #499 §3: an unlabelled equation, then a labelled one, then a reference.
  const issueDoc = (configLine) => `${configLine}\n\n<$$ a = b $$>\n\n<display-math #eqn:x>c = d</display-math>\n\nSee <xref @eqn:x>.\n`;

  // --- no setting: one number, (1), on the labelled equation; the cross-reference reads "equation 1". The retired
  //     word `labeled` (#499), and its spelling `labelled`, mean exactly that, silently ---
  {
    const pages = [];
    for (const configLine of ['', '<config number-equations=labeled />', '<config number-equations=labelled />']) {
      const file = new VFile({ value: issueDoc(configLine), path: 'rule.emd' });
      const html = String(buildEnscribePipeline({ embedResources: false }).processSync(file));
      const what = configLine || 'no setting';
      assert.deepEqual(numbersOf(html), ['<equation-number>(1)</equation-number>'],
        `${what}: only the labelled equation is numbered, and it is (1)`);
      assert.ok(/id="eqn:x"[^]*?<equation-number>\(1\)/.test(html), `${what}: the (1) is on eqn:x`);
      assert.equal(xrefTo(html, 'eqn:x'), 'equation 1', `${what}: <xref @eqn:x> reads "equation 1"`);
      assert.deepEqual(file.messages.map((m) => m.reason), [], `${what}: no diagnostic of any kind`);
      pages.push(html.replace(/<config[^>]*>/g, ''));
    }
    assert.ok(pages.every((p) => p === pages[0]), 'labeled and labelled give the page no setting gives');
    console.log('PASS: config: with no setting only the labelled equation is numbered; labeled and labelled are the same page, silently (#836)');
  }

  // --- local still wins, both directions (L3) ---
  {
    const plus = processHtml('<display-math +numbered>a = b</display-math>\n\n<display-math #eqn:x>c = d</display-math>\n');
    assert.deepEqual(numbersOf(plus), ['<equation-number>(1)</equation-number>', '<equation-number>(2)</equation-number>'],
      '`+numbered` on an equation with no id: the flag wins, it is numbered');
    const minus = processHtml('<display-math #eqn:x -numbered>c = d</display-math>\n\n<display-math #eqn:y>e = f</display-math>\n\nSee <xref @eqn:x>.\n');
    assert.deepEqual(numbersOf(minus), ['<equation-number>(1)</equation-number>'],
      '`-numbered` on a labelled equation: the flag wins, it is not numbered');
    assert.ok(/id="eqn:y"[^]*?<equation-number>\(1\)/.test(minus), 'the next labelled equation is (1)');
    assert.equal(xrefTo(minus, 'eqn:x'), 'x', 'a <xref> to the unnumbered labelled equation reads its label tail');
    // The same order holds for the other two values: the flag beats `false` and `true` too.
    assert.equal(numbersOf(processHtml('<config number-equations=false />\n\n<display-math +numbered>a = b</display-math>\n')).length, 1,
      'false + `+numbered`: numbered');
    assert.equal(numbersOf(processHtml('<config number-equations=true />\n\n<display-math #eqn:x -numbered>a = b</display-math>\n')).length, 0,
      'true + `-numbered`: not numbered');
    // The value form numbered=true / numbered=false wins over the label too (step 1 of the rule).
    const kwTrue = processHtml('<display-math numbered=true>a = b</display-math>\n');
    assert.equal(numbersOf(kwTrue).length, 1, 'numbered=true on an equation with no id: numbered');
    const kwFalse = processHtml('<display-math #eqn:x numbered=false>a = b</display-math>\n');
    assert.equal(numbersOf(kwFalse).length, 0, 'numbered=false on a labelled equation: not numbered');
    const boxKw = processHtml('<aside numbered=true | One.>\n\n<aside #box:z numbered=false | Two.>\n');
    assert.deepEqual(boxKw.match(/<box-label>[^<]*/g) ?? [], ['<box-label>Box 1.'],
      'numbered=true numbers a box with no id; numbered=false leaves a labelled box unnumbered');
    console.log('PASS: config: the tag\'s own flag wins over the label and over the setting, in both directions (L3)');
  }

  // --- an asset id adopted by <fig src=@id> counts as a label (asset resolution runs first) ---
  {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const html = processHtml([
      '<data>', `   <fig #fig:scatter png>${png}</fig>`, '</data>', '',
      '<fig src="@fig:scatter" | A placed asset: it answers to fig:scatter.>', '',
      '<fig src=chart.png | A figure with no id.>', '',
      'See <xref @fig:scatter>.',
    ].join('\n'));
    assert.deepEqual(html.match(/<figure-label>[^<]*/g) ?? [], ['<figure-label>Figure 1.'],
      'the placed asset figure is numbered (it adopted the asset id); the figure with no id is not');
    assert.equal(xrefTo(html, 'fig:scatter'), 'figure 1', '<xref @fig:scatter> reads "figure 1"');
    console.log('PASS: config: an asset id adopted by <fig src=@id> counts as a label');
  }

  // --- on, bare and off: true numbers every equation, false none, labelled or not ---
  {
    for (const line of ['<config number-equations />', '<config number-equations=true />']) {
      const html = processHtml(issueDoc(line));
      assert.deepEqual(numbersOf(html),
        ['<equation-number>(1)</equation-number>', '<equation-number>(2)</equation-number>'],
        `${line}: every equation is numbered`);
      assert.equal(xrefTo(html, 'eqn:x'), 'equation 2', `${line}: <xref @eqn:x> reads "equation 2"`);
    }
    const off = processHtml(issueDoc('<config number-equations=false />'));
    assert.deepEqual(numbersOf(off), [], 'number-equations=false: no equation is numbered');
    assert.equal(xrefTo(off, 'eqn:x'), 'x', 'number-equations=false: <xref @eqn:x> reads its label tail');
    console.log('PASS: config: number-equations true / bare / false (#836)');
  }

  // --- boxes, a kind that had a default of its own (off) before #836: the same rule ---
  {
    const boxes = '<aside #box:a title="One" | First.>\n\n<aside title="Two" | Second.>\n\n<aside #box:c title="Three" | Third.>\n\nSee <xref @box:c>.\n';
    const html = processHtml(boxes);
    assert.deepEqual(html.match(/<box-label>[^<]*/g) ?? [], ['<box-label>Box 1.', '<box-label>Box 2.'],
      'no setting: the two boxes with an id are numbered, the one without is not');
    assert.equal(xrefTo(html, 'box:c'), 'box 2', 'the second labelled box is box 2 (the unlabelled one takes no number)');
    assert.deepEqual(processHtml(`<config number-boxes=false />\n\n${boxes}`).match(/<box-label>[^<]*/g) ?? [], [],
      'number-boxes=false: no box is numbered, labelled or not');
    console.log('PASS: config: boxes follow the one rule (#836)');
  }

  // --- #529: a wrong word in a setting warns, and then the default applies, as the warning says ---
  {
    const run = (source) => {
      const file = new VFile({ value: source, path: 'wrong.emd' });
      const html = String(buildEnscribePipeline({ embedResources: false }).processSync(file));
      return { html, said: file.messages.map((m) => `${m.ruleId}: ${m.reason}`) };
    };
    const headings = '<section | Alpha>\n\nText.\n\n<section | Beta>\n\nText.\n';
    // toc is off by default: a wrong word leaves it off.
    const toc = run(`<config toc=yes />\n\n${headings}`);
    assert.ok(!/enscribe-contents/.test(toc.html), 'toc=yes: no contents listing, as with no setting');
    assert.equal(toc.said.filter((m) => /invalid-value/.test(m)).length, 1, `toc=yes: one warning: ${toc.said}`);
    // number-figures=yes: the label decides, as with no setting.
    const figs = run('<config number-figures=yes />\n\n<fig src=a.png | One.>\n\n<fig #fig:b src=a.png | Two.>\n');
    assert.deepEqual(figs.html.match(/<figure-label>[^<]*/g) ?? [], ['<figure-label>Figure 1.'], 'number-figures=yes: only the labelled figure is numbered');
    // quiet=yes: quiet stays off, so the warning about it is seen, and so are the others.
    const quiet = run('<config quiet=yes />\n\nSee <xref @fig:none>.\n');
    assert.ok(quiet.said.some((m) => /quiet="yes"/.test(m)) && quiet.said.some((m) => /fig:none/.test(m)), `quiet=yes: both warnings are said: ${quiet.said}`);
    // theme=zzz: said once, where the setting is read, not again by the theme's reader.
    const theme = run('<config theme=zzz />\n\nText.\n');
    assert.deepEqual(theme.said.filter((m) => /zzz/.test(m)).length, 1, `theme=zzz: said once: ${theme.said}`);
    console.log('PASS: config: a wrong word in a setting warns, and the default applies (#529)');
  }
}
