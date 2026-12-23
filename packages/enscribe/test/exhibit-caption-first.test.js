// An exhibit's caption written as the first thing in its body (ruled 2026-12-22, #676, and reply 12 to session 41;
// notes/specs/frameable.md, "What a frameable holds beside its caption"; recursive-content-spec.md, "A body kept as
// written" and "One of each"; svg.md, diagram.md, minipage.md).
//
// Every exhibit whose body is kept as written takes its caption from caption= or from a whole <caption> tag that is the
// first thing in its body, whatever follows it on its line: a table, a drawing, a diagram and a minipage. The two forms
// give the same page. An exhibit has one caption: with caption= written too, the <caption> in the body is not shown,
// and is said. A <caption> further down is what the body makes of it. #668's flag, which told an author to write the
// caption in the caption attribute, is gone. A minipage's caption is the box's own, not a part of its document.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, leadingChildOf } from '../src/interpreter/index.js';

const HEAD = '<meta type=article>\n<title | Captions>\n</meta>\n\n';
const EXHIBIT_LINE = 5;   // the first line after HEAD

function render(body) {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: '/x/captions.emd', value: HEAD + body }));
  const html = String(file);
  const main = html.slice(html.indexOf('<article-body>'), html.indexOf('</article-body>'));
  return { html, main, messages: file.messages.map((m) => ({ reason: m.reason, line: m.line, source: m.source, ruleId: m.ruleId })) };
}
const words = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&#x3C;/g, '<').replace(/\s+/g, ' ').trim();
const figcaptionsOf = (html) => [...html.matchAll(/<figcaption>([\s\S]*?)<\/figcaption>/g)].map((m) => words(m[1]));
/** What the page holds beside its captions. */
const withoutCaptions = (html) => html.replace(/<figcaption>[\s\S]*?<\/figcaption>/g, '');
const reasons = (r) => JSON.stringify(r.messages.map((m) => m.reason));

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

// ── The hook names the child for every exhibit whose body is kept as written ─────────────────────────────

test('the hook names <caption> for every exhibit whose body is kept as written, a shorthand under its own name', () => {
  const tag = (tagname, content = '\nx\n', positional = []) => ({ type: 'enscribeTag', tagname, positional, content });
  for (const tagname of ['table', 'csv', 'tsv', 'svg', 'diagram', 'mermaid', 'abc', 'minipage']) {
    assert.equal(leadingChildOf(tag(tagname)), 'caption', tagname);
  }
  // A table with no format word, no rows written in HTML and no src= (reply 11: #668's flag still reached it).
  assert.equal(leadingChildOf(tag('table', '\n<caption | Only a caption>\n')), 'caption', 'a table with nothing else');
});

test('the hook names nothing for an exhibit whose body is content, or a tag that is no exhibit', () => {
  for (const tagname of ['fig', 'frame', 'aside', 'p', 'dataset', 'code-block']) {
    assert.equal(leadingChildOf({ type: 'enscribeTag', tagname, positional: [], content: '\nx\n' }), null, tagname);
  }
});

// ── The <caption> that opens the body is the caption: the same page as caption= ─────────────────────────────

const CIRCLE = '<circle cx="50" cy="50" r="40" />';
const FLOW = 'graph LR\n  A[Start] --> B[Stop]';
const TUNE = 'X:1\nK:C\nCDEF|';
const EXHIBITS = {
  'a drawing': {
    child: `<svg #fig:a viewBox="0 0 100 100" |\n<caption | A circle drawn in SVG>\n${CIRCLE}\n>\n`,
    attribute: `<svg #fig:a viewBox="0 0 100 100" caption="A circle drawn in SVG" |\n${CIRCLE}\n>\n`,
    caption: 'Figure 1. A circle drawn in SVG',
  },
  'a drawing on one line (reply 12)': {
    child: `<svg #fig:a viewBox="0 0 100 100" | <caption | A circle drawn in SVG>${CIRCLE}>\n`,
    attribute: `<svg #fig:a viewBox="0 0 100 100" caption="A circle drawn in SVG" |${CIRCLE}>\n`,
    caption: 'Figure 1. A circle drawn in SVG',
  },
  'a diagram': {
    child: `<diagram mermaid #fig:d>\n<caption | The decision, step by step>\n${FLOW}\n</diagram>\n`,
    attribute: `<diagram mermaid #fig:d caption="The decision, step by step">\n${FLOW}\n</diagram>\n`,
    caption: 'Figure 1. The decision, step by step',
  },
  'a diagram written <mermaid>': {
    child: `<mermaid #fig:d>\n<caption | The decision, step by step>\n${FLOW}\n</mermaid>\n`,
    attribute: `<mermaid #fig:d caption="The decision, step by step">\n${FLOW}\n</mermaid>\n`,
    caption: 'Figure 1. The decision, step by step',
  },
  'a diagram written <abc>': {
    child: `<abc #fig:m>\n<caption | A short tune>\n${TUNE}\n</abc>\n`,
    attribute: `<abc #fig:m caption="A short tune">\n${TUNE}\n</abc>\n`,
    caption: 'Figure 1. A short tune',
  },
  'a minipage': {
    child: '<minipage #mp:a |\n<caption | Two panels side by side>\nThe words of the box.\n>\n',
    attribute: '<minipage #mp:a caption="Two panels side by side" |\nThe words of the box.\n>\n',
    caption: 'Minipage 1. Two panels side by side',
  },
  'a minipage on one line (reply 12)': {
    child: '<minipage #mp:a | <caption | Two panels side by side> The words of the box.>\n',
    attribute: '<minipage #mp:a caption="Two panels side by side" | The words of the box.>\n',
    caption: 'Minipage 1. Two panels side by side',
  },
  'a minipage in the long form': {
    child: '<minipage #mp:a>\n<caption | Two panels side by side>\nThe words of the box.\n</minipage>\n',
    attribute: '<minipage #mp:a caption="Two panels side by side">\nThe words of the box.\n</minipage>\n',
    caption: 'Minipage 1. Two panels side by side',
  },
};
for (const [name, e] of Object.entries(EXHIBITS)) {
  test(`${name}: the <caption> that opens the body is the caption, and the page is the page of caption=`, () => {
    const child = render(e.child);
    const attribute = render(e.attribute);
    assert.deepEqual(figcaptionsOf(child.main), [e.caption], child.main);
    assert.doesNotMatch(withoutCaptions(child.main), /caption/i, `the body holds no caption: ${child.main}`);
    assert.equal(child.main, attribute.main, 'the same page from either form');
    assert.deepEqual(child.messages, [], reasons(child));
  });
}

test('blank lines before the caption are passed over', () => {
  const r = render(`<svg #fig:a viewBox="0 0 100 100" |\n\n\n<caption | After blank lines>\n${CIRCLE}\n>\n`);
  assert.deepEqual(figcaptionsOf(r.main), ['Figure 1. After blank lines']);
  assert.deepEqual(r.messages, [], reasons(r));
});

test('the caption is content: mathematics, emphasis and a note, in a drawing\'s caption and a minipage\'s', () => {
  for (const [child, attribute] of [
    [`<svg #fig:a viewBox="0 0 100 100" |\n<caption | Radius $r$, *not* to scale<note | Drawn by hand.>>\n${CIRCLE}\n>\n`,
      `<svg #fig:a viewBox="0 0 100 100" caption="Radius $r$, *not* to scale<note | Drawn by hand.>" |\n${CIRCLE}\n>\n`],
    ['<minipage #mp:a |\n<caption | Radius $r$, *not* to scale<note | Drawn by hand.>>\nThe words of the box.\n>\n',
      '<minipage #mp:a caption="Radius $r$, *not* to scale<note | Drawn by hand.>" |\nThe words of the box.\n>\n'],
  ]) {
    const r = render(child);
    assert.match(r.main, /class="katex/, 'the mathematics is typeset');
    assert.match(r.main, /<i>not<\/i>/, 'the emphasis');
    assert.match(r.html, /Drawn by hand\./, 'the note');
    assert.equal(r.html, render(attribute).html, 'the same page as caption=');
    assert.deepEqual(r.messages, [], reasons(r));
  }
});

// ── A minipage's caption is the box's own, not a part of its document ─────────────────────────────────────

test('a minipage: a note in the caption goes with the document around the box, as one in caption= does; the box keeps its own', () => {
  const tail = '\n\nAfter the box.<note | In the text.>\n';
  const child = render(`<minipage #mp:a |\n<caption | The box<note | In the caption.>>\nThe words of the box.<note | In the box.>\n>${tail}`);
  const attribute = render(`<minipage #mp:a caption="The box<note | In the caption.>" |\nThe words of the box.<note | In the box.>\n>${tail}`);
  assert.equal(child.html, attribute.html, 'the same page as caption=');
  const box = child.main.slice(child.main.indexOf('<figure id="mp:a"'), child.main.indexOf('<figcaption><minipage-label>'));
  assert.match(box, /In the box\./, 'the box keeps the note of its document');
  assert.doesNotMatch(box, /In the caption\./, 'the note of the caption is not in the box\'s document');
  assert.deepEqual(child.messages, [], reasons(child));
});

test('a minipage: the box\'s document begins after the caption, and numbers its own figures', () => {
  const r = render('<minipage #mp:a |\n<caption | Two panels>\n<fig #fig:left src="left.png" | Left panel.>\n>\n');
  assert.deepEqual(figcaptionsOf(r.main), ['Figure 1. Left panel.', 'Minipage 1. Two panels'], r.main);
  assert.deepEqual(r.messages, [], reasons(r));
});

// ── One caption ────────────────────────────────────────────────────────────────────────────────────────────

const twoCaptions = (tagname) => `<${tagname}>: the <caption> in its body is not shown: caption= already gives its caption.`;
const BOTH = {
  svg: `<svg #fig:a viewBox="0 0 100 100" caption="From the attribute" |\n<caption | From the body>\n${CIRCLE}\n>\n`,
  diagram: `<diagram mermaid #fig:d caption="From the attribute">\n<caption | From the body>\n${FLOW}\n</diagram>\n`,
  minipage: '<minipage #mp:a caption="From the attribute" |\n<caption | From the body>\nThe words of the box.\n>\n',
};
for (const [tagname, source] of Object.entries(BOTH)) {
  test(`<${tagname}> with caption= and a <caption> first in its body: the attribute's is shown, the other is not, and it is said once`, () => {
    const r = render(source);
    const [caption] = figcaptionsOf(r.main);
    assert.match(caption ?? '', /From the attribute/, r.main);
    assert.match(caption ?? '', /the <caption> in its body is not shown: caption= already gives its caption/, 'the mark stands after the caption');
    assert.doesNotMatch(r.main, /From the body/, 'the body\'s caption is not shown');
    const said = r.messages.filter((m) => m.reason === twoCaptions(tagname));
    assert.equal(said.length, 1, reasons(r));
    assert.deepEqual([said[0].line, said[0].source, said[0].ruleId], [EXHIBIT_LINE, 'frameable', 'two-captions']);
    assert.deepEqual(r.messages.filter((m) => m.reason !== twoCaptions(tagname)), [], 'nothing else is said');
  });
}

// ── #668's flag is gone ────────────────────────────────────────────────────────────────────────────────────

test('no exhibit hears the old advice to write its caption in the caption attribute', () => {
  const sources = [
    ...Object.values(EXHIBITS).map((e) => e.child), ...Object.values(BOTH),
    `<svg #fig:a viewBox="0 0 100 100" |\n${CIRCLE}\n<caption | Late>\n>\n`,
    '<table #tab:a>\n<caption | Only a caption>\n</table>\n',
  ];
  for (const source of sources) {
    const r = render(source);
    assert.deepEqual(r.messages.filter((m) => m.ruleId === 'caption-inside' || /caption attribute/.test(m.reason)), [], source);
    assert.doesNotMatch(r.html, /caption attribute/, source);
  }
});

// Such a table shows no caption from either form, as on main for caption=: the table's handler draws none for a table
// with no rows (outside this branch, which changes no handler; reported).
test('a table with no format word, no rows and no src= takes its caption: the page of caption=, and no tag written raw', () => {
  const child = render('<table #tab:a>\n<caption | Only a caption>\n</table>\n');
  const attribute = render('<table #tab:a caption="Only a caption">\n</table>\n');
  assert.doesNotMatch(child.main, /<caption \||&#x3C;caption/, `no caption tag written into the page: ${child.main}`);
  assert.equal(child.main, attribute.main, 'the same page as caption=');
  assert.deepEqual(child.messages, [], reasons(child));
});

// ── A <caption> further down is what the body makes of it (reply 12: as today) ──────────────────────────────

test('a drawing: a <caption> below the SVG stays in the SVG as written, is not the caption, and nothing is said', () => {
  const r = render(`<svg #fig:a viewBox="0 0 100 100" |\n${CIRCLE}\n<caption | Late>\n>\n`);
  assert.deepEqual(figcaptionsOf(r.main), ['Figure 1.']);
  assert.match(r.main, /<svg[^>]*>[\s\S]*<caption \| Late>[\s\S]*<\/svg>/, r.main);
  assert.deepEqual(r.messages, [], reasons(r));
});

test('a diagram: a <caption> below the source is a line of the source given to the engine, and nothing is said', () => {
  const r = render(`<diagram mermaid #fig:d>\n${FLOW}\n<caption | Late>\n</diagram>\n`);
  assert.deepEqual(figcaptionsOf(r.main), ['Figure 1.']);
  assert.match(r.main, /<pre class="mermaid"[^>]*>graph LR[\s\S]*&#x3C;caption \| Late><\/pre>/, r.main);
  assert.deepEqual(r.messages, [], reasons(r));
});

test('a minipage: a <caption> below the words is a tag of the box\'s document, and nothing is said', () => {
  const r = render('<minipage #mp:a |\nThe words of the box.\n\n<caption | Late>\n>\n');
  assert.deepEqual(figcaptionsOf(r.main), ['Minipage 1.']);
  assert.match(r.main, /<p>The words of the box\.<\/p>\s*<caption>\s*<p>Late<\/p>\s*<\/caption>/, r.main);
  assert.deepEqual(r.messages, [], reasons(r));
});

test('an exhibit whose body is content holds its <caption> child as it did: a figure, a frame', () => {
  const fig = render('<fig #fig:a src="a.png">\n<caption | A picture>\n</fig>\n');
  assert.deepEqual(figcaptionsOf(fig.main), ['Figure 1. A picture']);
  const frame = render('<frame #fig:b>\nWords.\n\n<caption | A frame>\n</frame>\n');
  assert.deepEqual(figcaptionsOf(frame.main), ['Figure 1. A frame'], frame.main);
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`exhibit-caption-first: ${failed.length} of ${CASES.length} cases failed`);
}
