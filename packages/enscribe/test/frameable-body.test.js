// #653 — what a frameable holds beside its caption is its body, placed before the caption.
//
// notes/specs/frameable.md, "What a frameable holds beside its caption": every frameable places what
// it holds beside its caption and title before the caption (a figure's picture first), whichever form
// gave the caption — `caption=` or a `<caption>` child — and no member drops what it holds. A figure
// with no caption given apart keeps the figure-as-pipe-caption form: what it holds is its caption.
//
// Every input was written for #653. Each check is recorded and the file fails at the end, so a run
// shows every check that does not hold.

import { buildEnscribePipeline } from '../src/interpreter/index.js';

const render = (src) => String(buildEnscribePipeline({ embedResources: false }).processSync(src));
// The article's body, with the whitespace between tags taken out.
const body = (src) => {
  const html = render(src);
  const m = html.match(/<article-body>([\s\S]*?)<\/article-body>/);
  return (m ? m[1] : html).replace(/>\s+</g, '><').trim();
};

const failures = [];
let passed = 0;
function check(label, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(`${label}\n    ${e.message}`);
  }
}
function equal(got, want, what) {
  if (got !== want) throw new Error(`${what}\n      got:  ${got}\n      want: ${want}`);
}

// A caption of one paragraph stands on its label's line (frameable.md, "Rendering and the build"; reply 55).
const CAPTION = (n, words) => `<figcaption><figure-label>Figure ${n}.</figure-label> ${words}</figcaption>`;

// ─── A caption given apart: what the figure holds is its body, before the caption ─────────────

check('caption= with words beside it: the words, then the caption', () => {
  equal(body('<fig #fig:a caption="Cap words" | Body words.>\n'),
    `<figure id="fig:a"><p>Body words.</p>${CAPTION(1, 'Cap words')}</figure>`, 'the figure');
});
check('caption= with a picture and words: the picture, the words, then the caption', () => {
  equal(body('<fig #fig:b src=e.png caption="Cap two" | Body two.>\n'),
    `<figure id="fig:b"><img src="e.png" alt="Cap two"><p>Body two.</p>${CAPTION(1, 'Cap two')}</figure>`, 'the figure');
});
check('a <caption> child with words beside it: the words, then the caption', () => {
  equal(body('<fig #fig:c |\nBody three.\n<caption | Cap three>\n>\n'),
    `<figure id="fig:c"><p>Body three.</p>${CAPTION(1, 'Cap three')}</figure>`, 'the figure');
});
check('title=, caption= and words: the title, the words, then the caption', () => {
  equal(body('<fig #fig:d title="Head" caption="Cap four" | Body four.>\n'),
    `<figure id="fig:d"><figcaption class="title">Head</figcaption><p>Body four.</p>${CAPTION(1, 'Cap four')}</figure>`, 'the figure');
});
check('caption= beside a list: the list is the body', () => {
  equal(body('<fig #fig:e caption="Cap five" |\n- one\n- two\n>\n'),
    `<figure id="fig:e"><ul><li>one</li><li>two</li></ul>${CAPTION(1, 'Cap five')}</figure>`, 'the figure');
});

// ─── No caption given apart: what the figure holds is its caption (unchanged, pinned) ─────────

check('a picture and words with no caption given: the words are the caption, as on main', () => {
  equal(body('<fig #fig:f src=e.png | Words.>\n'),
    `<figure id="fig:f"><img src="e.png" alt="Words.">${CAPTION(1, 'Words.')}</figure>`, 'the figure');
});
check('words with no caption given and no picture: the words are the caption, as on main', () => {
  equal(body('<fig #fig:g | Only caption words.>\n'),
    `<figure id="fig:g">${CAPTION(1, 'Only caption words.')}</figure>`, 'the figure');
});

// ─── Every frameable places it the same way ────────────────────────────────────────────────────

check('a frame and a box place the same input the same way', () => {
  equal(body('<frame #frm caption="Frame cap" | Frame body.>\n'),
    `<figure id="frm" class="frameable-border"><p>Frame body.</p>${CAPTION(1, 'Frame cap')}</figure>`, 'the frame');
  equal(body('<aside #asd caption="Aside cap" | Aside body.>\n'),
    '<aside id="asd" class="frameable-border"><p>Aside body.</p><p class="caption"><box-label>Box 1.</box-label> Aside cap</p></aside>', 'the box (labelled, so numbered: the one rule, #836)');
});

// ─── #668: a <caption> written inside an opaque body is flagged, where the caption shows ────────
// frameable.md, "What a frameable holds beside its caption": such a member takes its caption only from
// caption=, so a <caption> at the start of its body is flagged on both channels, as a Markdown table flags
// content beside its rows. Every input written for #668.

const run = (src) => buildEnscribePipeline({ embedResources: false }).processSync(src);
const insideWarnings = (src) => run(src).messages.filter((m) => m.ruleId === 'caption-inside' && m.source === 'frameable');
const FLAG = 'written inside is not its caption (write its caption in the caption attribute)';
const flagIn = (html, el) => new RegExp(`<${el}[^>]*>(?:(?!</${el}>).)*${FLAG.replace(/[()]/g, '\\$&')}(?:(?!</${el}>).)*</${el}>`).test(html);

check('a <caption> at the start of a drawing is flagged in its caption, and warned about', () => {
  const src = '<svg #s1 | <caption | Svg cap><circle r="4" />>\n';
  const page = body(src);
  if (!flagIn(page, 'figcaption')) throw new Error(`no flag in the drawing's caption: ${page}`);
  equal(insideWarnings(src).length, 1, 'one warning');
});
// A table takes the <caption> that opens its body as its caption (ruled 2026-12-22, #676; table.md, "Captions"); a
// diagram and a minipage do not, until #676 is decided for them.
check('a <caption> at the start of a diagram and a minipage is flagged in its caption; a data table\'s is its caption', () => {
  const table = body('<table #t1 csv |\n<caption | Csv cap>\na,b\n1,2\n>\n');
  if (flagIn(table, 'caption') || !/<caption><table-label>Table 1\.<\/table-label> Csv cap<\/caption>/.test(table)) throw new Error(`the table's own caption, unflagged: ${table}`);
  const diagram = body('<diagram mermaid #d1>\n<caption | Diagram cap>\ngraph TD\n  A --> B\n</diagram>\n');
  if (!flagIn(diagram, 'figcaption')) throw new Error(`no flag in the diagram's caption: ${diagram}`);
  const minipage = body('<minipage #m1 |\n<caption | Mini cap>\nMini words.\n>\n');
  if (!flagIn(minipage, 'figcaption')) throw new Error(`no flag in the minipage's caption: ${minipage}`);
});
check('a caption given as caption= still shows, with the flag after it', () => {
  const page = body('<svg #s2 caption="Given cap" | <caption | Inner cap><circle r="4" />>\n');
  if (!/<figcaption>.*Given cap.*written inside is not its caption.*<\/figcaption>/.test(page)) throw new Error(`the caption, then the flag: ${page}`);
});
check('a drawing with its caption given as caption= alone is not flagged', () => {
  equal(insideWarnings('<svg #s3 caption="Cap" | <circle r="4" />>\n').length, 0, 'no warning');
});
check('a table written in HTML and a Markdown table each keep their own <caption>, unflagged', () => {
  equal(insideWarnings('<table #t3 |\n<caption>HTML cap</caption>\n<tr><td>a</td></tr>\n>\n').length, 0, 'the HTML table: no warning');
  const md = '<table md #t4 |\n<caption | Md cap>\n| a | b |\n|---|---|\n| 1 | 2 |\n>\n';
  equal(insideWarnings(md).length, 0, 'the Markdown table: not this flag');
  equal(run(md).messages.filter((m) => m.ruleId === 'content-beside-rows').length, 0, 'the Markdown table: nothing beside its rows');
  if (!/<caption><table-label>Table 1\.<\/table-label> Md cap<\/caption>/.test(body(md))) throw new Error(`the Markdown table's caption: ${body(md)}`);
});

if (failures.length) {
  console.error(`FAIL: ${failures.length} of ${passed + failures.length} frameable-body (#653) checks do not hold:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`PASS: frameable-body (#653) — ${passed} checks: what a frameable holds beside its caption is its body, before the caption; a figure with no caption given apart keeps its words as its caption`);
