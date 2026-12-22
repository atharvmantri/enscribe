// An example of Enscribe source on a page, in the spans of its parts (#17; notes/specs/source-constructs.md,
// "Enscribe's source on a page"). The render of a code box or a one-line code whose language is Enscribe asks the walk
// the editor asks (readSourceConstructs) about the example's text, read as a document of its own, and writes each piece
// of the text in a span with the classes of the parts that hold it; the theme gives each class its look, as in the
// editor (default.css). The text is the same, character for character.

import { readSourceConstructs, buildReadingPipeline } from '../index.js';

/** The reading stage, built once: every example is read as a document of its own, with the reading's defaults. */
let reading = null;

/**
 * The text of an example, cut wherever a part begins or ends. A piece that a part holds is a span with the class of
 * every part that holds it (`enscribe-source-<construct>`), the outermost first; a piece no part holds is text.
 *
 * @param {string} text - the example, as its box holds it
 * @returns {Array<import('hast').ElementContent>}
 */
export function sourceSpans(text) {
  reading ??= buildReadingPipeline();
  const parts = readSourceConstructs(text, {}, reading);
  const cuts = [...new Set([0, text.length, ...parts.flatMap((p) => [p.from, p.to])])].sort((a, b) => a - b);
  const pieces = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [from, to] = [cuts[i], cuts[i + 1]];
    const value = text.slice(from, to);
    const kinds = [...new Set(parts.filter((p) => p.from <= from && p.to >= to).map((p) => p.kind))];
    pieces.push(kinds.length
      ? { type: 'element', tagName: 'span', properties: { className: kinds.map((kind) => `enscribe-source-${kind}`) }, children: [{ type: 'text', value }] }
      : { type: 'text', value });
  }
  return pieces;
}
