// Shared inline-cell parser (#21).
//
// Parses a raw string (a data-table cell that opted into markup) into canonical
// eHTML inline mdast, through the SAME parse + recursive-content + gate
// assembly the rest of the document uses (the front of the real pipeline, the
// same steps `liftToCanonicalMdast` opens with) — NOT a forked parser. The
// result is canonical inline `enscribeTag` / text nodes: `<a>` links, `<i>` /
// `<b>` emphasis, inline `<code>`, inline math, and the still-authorable
// `<xref>` / `<cite>` (resolved later by the resolution plugins, once the
// table-cell-parse plugin has made these nodes tree-resident).
//
// "Inline" = phrasing content only: a cell is the words of one line, as a Markdown
// table's cell is (table.md, "What 'parse' means"; #990). The reader reads a
// document, so each line of the cell is read with a mark before it that no block
// can begin with, and the mark is taken out of what was read. A line that begins
// `# `, `- `, `1. ` or `>` is then words, as in a Markdown table's cell, and the
// cell parses to one paragraph, which we unwrap to its inline children (the
// standard `unwrapSingleParagraph` idiom).

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { languageParser } from './content-model.js';
import remarkRecursiveContent from '../../parser/recursive-content.js';
import { enscribeNormalizeToCanonical } from '../plugins/normalize-to-canonical.js';
import { unwrapSingleParagraph } from '../../core/paragraph-unwrap.js';
import { withoutPlaces } from '../../core/content-places.js';

// The mark each line of a cell is read with: a character of the private-use area, which means nothing to Markdown or to
// Enscribe, so the line is the words of a paragraph whatever it begins with.
const LINE_MARK = '\uE000';
const unmarked = (s) => s.split(LINE_MARK).join('');

/** Take the line marks out of a read cell: its words, the words of a tag kept as written, and a tag's settings. */
function withoutLineMarks(node) {
  if (!node || typeof node !== 'object') return;
  if (typeof node.value === 'string') node.value = unmarked(node.value);
  if (typeof node.content === 'string') node.content = unmarked(node.content);
  if (node.kwargs && typeof node.kwargs === 'object') {
    for (const [key, value] of Object.entries(node.kwargs)) if (typeof value === 'string') node.kwargs[key] = unmarked(value);
  }
  for (const list of [node.children, Array.isArray(node.content) ? node.content : null]) {
    if (!list) continue;
    for (const child of list) withoutLineMarks(child);
    // A text node that held only the mark (a line that begins with a tag or a mark of emphasis) is gone.
    for (let i = list.length - 1; i >= 0; i--) if (list[i]?.type === 'text' && list[i].value === '') list.splice(i, 1);
  }
}

/**
 * Parse a cell string into canonical inline mdast nodes.
 *
 * @param {string} text - the raw cell value
 * @returns {Array<object>} canonical inline mdast (phrasing) nodes
 */
export function parseInlineCellToMdast(text) {
  const inner = unified().use(remarkParse).use(languageParser());
  const tree = unified()
    .use(remarkParse).use(languageParser())
    .parse(String(text).split('\n').map((line) => LINE_MARK + line).join('\n'));
  unified()
    .use(remarkRecursiveContent, { processor: inner })
    .use(enscribeNormalizeToCanonical, { processor: inner })
    .runSync(tree);
  withoutLineMarks(tree);
  // Where the cell stands in the file, the table's reader does not say (and its rows may be another file's): what is
  // read from it has no place (#524; recursive-content-spec.md, "What is not placed").
  return withoutPlaces(unwrapSingleParagraph(tree.children ?? []));
}
