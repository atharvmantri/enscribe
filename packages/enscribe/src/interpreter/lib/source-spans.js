// An example of Enscribe source on a page, in the spans of its parts (#17; notes/specs/source-constructs.md,
// "Enscribe's source on a page"). The render of a code box or a one-line code whose language is Enscribe asks the walk
// the editor asks (readSourceConstructs) about the example's text, read as a document of its own, and writes each part
// as a span with its construct's class, nested as the editor nests its marks, so that each character takes the looks
// it takes in the editor (default.css gives each class its look). The text is the same, character for character.

import { readSourceConstructs, buildReadingPipeline } from '../index.js';

/** The reading stage, built once: every example is read as a document of its own, with the reading's defaults. */
let reading = null;

/**
 * The text of an example, as spans of its parts. Over each run of characters held by the same parts, the parts stand
 * in the order the editor nests its marks (CodeMirror's: the one that ends later is outside; of two that end at one
 * place, the first in the list is outside). A span already open for the outer ones goes on; the rest open there. So a
 * part inside another is one span inside the other's, and a part that overlaps another and ends sooner is cut where
 * they part, as the editor cuts a mark.
 *
 * @param {string} text - the example, as its box holds it
 * @returns {Array<import('hast').ElementContent>}
 */
export function sourceSpans(text) {
  reading ??= buildReadingPipeline();
  const parts = readSourceConstructs(text, {}, reading).map((part, order) => ({ ...part, order }));
  const cuts = [...new Set([0, text.length, ...parts.flatMap((p) => [p.from, p.to])])].sort((a, b) => a - b);
  const top = [];
  let open = [];   // the spans open now, outermost first: { part, children }
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const holding = parts.filter((p) => p.from <= from && p.to >= to).sort((a, b) => b.to - a.to || a.order - b.order);
    let kept = 0;
    while (kept < open.length && kept < holding.length && open[kept].part === holding[kept]) kept++;
    open = open.slice(0, kept);
    for (const part of holding.slice(kept)) {
      const span = { type: 'element', tagName: 'span', properties: { className: [`enscribe-source-${part.kind}`] }, children: [] };
      (open.length ? open[open.length - 1].children : top).push(span);
      open.push({ part, children: span.children });
    }
    const into = open.length ? open[open.length - 1].children : top;
    const last = into[into.length - 1];
    if (last?.type === 'text') last.value += text.slice(from, to);
    else into.push({ type: 'text', value: text.slice(from, to) });
  }
  return top;
}
