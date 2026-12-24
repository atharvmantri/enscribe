// A figure's chapter number is the one its part's heading shows (notes/specs/interpreter.md, "The chapter's number is
// the one its heading shows"; #560). In a book with numbered sections, every element that counts within its chapter (a
// figure, a table, an equation, a theorem) carries, before its own number, the number section numbering gives the part
// it stands in: a chapter's number, an appendix's letter. A part that gets no number (the front matter, a `-numbered`
// chapter or appendix) leaves it as it was: none before the first chapter, the last part's after one. Within each
// chapter number each kind counts 1, 2, 3 in the order of the page, and a cross-reference prints its target's number.
//
// It states the rule, not an instance: the check reads each part's heading and each label from the page, so any book
// written below is held to it. The kinds that count through the book (a box, a remark, a proof, a minipage) are left
// out: how they count is open in #560.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const OPTIONS = { embedResources: false, hoverPreviewMode: 'link', dslMode: 'live-link' };
const text = (s) => s.replace(/<[^>]+>/g, '').trim();

// A preface, a chapter, a chapter outside the sequence, a chapter, an appendix, an appendix outside the sequence, and
// an appendix, each holding counted elements, and references to them.
const BOOK = `<meta type=book>
<title | Numbers>
</meta>

<config number-sections />

<preface | Preface>

<fig #fig:pre src=x.png | In the preface.>

<chapter | First>

<fig #fig:one src=x.png | One.>

<table #tab:one md |
| x |
|---|
| 1 |
>

<$$ #eqn:one | a = b $$>

<theorem #thm:one | A theorem.>

<fig #fig:one-b src=x.png | One again.>

<chapter -numbered | Interlude>

<fig #fig:mid src=x.png | In the interlude.>

<chapter | Second>

<fig #fig:two src=x.png | Two.>

<appendix | Notation>

<fig #fig:a1 src=x.png | In appendix A.>

<$$ #eqn:a1 | c = d $$>

<theorem #thm:a1 | Another theorem.>

<appendix -numbered | Unlettered>

<fig #fig:un src=x.png | In an appendix outside the sequence.>

<appendix | Data>

<fig #fig:b1 src=x.png | In appendix B.>

See <xref @fig:pre>, <xref @fig:one>, <xref @fig:mid>, <xref @fig:two>, <xref @fig:a1>, <xref @fig:un>, <xref @fig:b1>, <xref @tab:one>, <xref @eqn:one>, <xref @eqn:a1>, <xref @thm:one>, <xref @thm:a1>.
`;

/** Each top-level part of the page, in order: the number its heading shows ('' for none) and the counted labels in it,
 *  each with the id of its element. */
function partsOf(html) {
  const chunks = html.split(/(?=<book-part[\s>])/).slice(1);
  return chunks.map((chunk) => {
    const heading = /<book-part-title>[\s\S]*?<\/book-part-title>/.exec(chunk)?.[0] ?? '';
    const shown = /<section-number>([^<]*)</.exec(heading)?.[1] ?? '';
    const labels = [];
    const re = /<(figure|table|theorem)-label>([\s\S]*?)<\/\1-label>|<equation-number>([^<]*)</g;
    for (const m of chunk.matchAll(re)) {
      const kind = m[1] ?? 'equation';
      const number = /([A-Z0-9]+(?:\.[0-9]+)*)\)?\.?$/.exec(text(m[2] ?? m[3]))?.[1];
      const before = chunk.slice(0, m.index);
      const id = [...before.matchAll(/\sid="([^"]+)"/g)].at(-1)?.[1];
      labels.push({ kind, number, id });
    }
    return { shown, labels };
  });
}

export async function run() {
  const html = String(buildEnscribePipeline(OPTIONS).processSync(BOOK));
  const parts = partsOf(html);
  assert.ok(parts.length === 7, `the page shows the book's seven parts (found ${parts.length})`);

  // Every counted label carries the number its part shows, or the last one shown before it.
  const faults = [];
  const seen = new Map();   // `${kind}|${chapter}` → the numbers counted so far
  const numberOf = new Map();
  let chapter = '';
  for (const { shown, labels } of parts) {
    if (shown) chapter = shown;
    for (const { kind, number, id } of labels) {
      const dot = number.lastIndexOf('.');
      const [prefix, own] = dot < 0 ? ['', number] : [number.slice(0, dot), number.slice(dot + 1)];
      if (prefix !== chapter) faults.push(`${kind} ${number} (${id}) stands in the part numbered "${chapter}"`);
      const key = `${kind}|${prefix}`;
      const counted = [...(seen.get(key) ?? []), own];
      seen.set(key, counted);
      if (own !== String(counted.length)) faults.push(`${kind} ${number} (${id}) is not number ${counted.length} of its chapter`);
      numberOf.set(id, number);
    }
  }
  assert.deepEqual(faults, [], `each counted element carries its part's number:\n  ${faults.join('\n  ')}`);

  // The rule gives these numbers; written out so that a reader of the test sees them.
  assert.deepEqual(['fig:pre', 'fig:one', 'fig:one-b', 'fig:mid', 'fig:two', 'fig:a1', 'fig:un', 'fig:b1'].map((id) => numberOf.get(id)),
    ['1', '1.1', '1.2', '1.3', '2.1', 'A.1', 'A.2', 'B.1'], 'the figures, part by part');

  // A cross-reference prints its target's number.
  const refs = [...html.matchAll(/<a href="#([^"]+)" class="xref">([^<]*)<\/a>/g)];
  assert.equal(refs.length, 12, 'the twelve cross-references resolve');
  for (const [, id, words] of refs) {
    assert.ok(words.endsWith(` ${numberOf.get(id)}`) || words.endsWith(`(${numberOf.get(id)})`),
      `the cross-reference to ${id} prints "${words}", not its number ${numberOf.get(id)}`);
  }
  console.log('PASS: figure-chapter-number — in a book, each figure, table, equation and theorem carries the number its '
    + "part's heading shows, an appendix's letter included, and counts within it; a part with no number leaves it as it "
    + 'was; a cross-reference prints the same number (#560)');

  // With no numbers on the headings (`counter-reset-scope=chapter` alone), the elements still carry the number each
  // heading would show; a back part that is not an appendix (a glossary) leaves it as it was. Written out, since the
  // page shows no heading number to read.
  const unnumbered = String(buildEnscribePipeline(OPTIONS).processSync(`<meta type=book>
<title | No heading numbers>
</meta>

<config counter-reset-scope=chapter />

<chapter | First>

<fig #fig:u1 src=x.png | One.>

<chapter -numbered | Interlude>

<fig #fig:u2 src=x.png | In the interlude.>

<chapter | Second>

<fig #fig:u3 src=x.png | Two.>

<appendix | Notation>

<fig #fig:u4 src=x.png | In appendix A.>

<glossary | Terms>

<fig #fig:u5 src=x.png | In the glossary.>
`));
  assert.ok(!unnumbered.includes('<section-number>'), 'the headings show no number');
  assert.deepEqual([...unnumbered.matchAll(/<figure-label>([^<]*)</g)].map((m) => m[1].trim()),
    ['Figure 1.1.', 'Figure 1.2.', 'Figure 2.1.', 'Figure A.1.', 'Figure A.2.'],
    'with no heading numbers, each figure carries the number its heading would show; a glossary counts on');
  console.log('PASS: figure-chapter-number — with counter-reset-scope=chapter and no heading numbers, the figures carry '
    + 'the number each heading would show, a glossary counting on with the appendix before it (#560)');
}
