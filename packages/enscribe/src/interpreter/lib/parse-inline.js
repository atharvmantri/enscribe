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
// table's cell is (table.md, "What 'parse' means"; #990). parseInlineCellToMdast reads
// the cell with the constructs that begin a block switched off by name (micromark's
// `disable`, as the strict modes switch the Markdown idioms off, lib/strict-mode.js),
// so `# of plots`, `- none`, `1. first` and `>65 years` are words, as in a Markdown
// table's cell; every inline construct reads as before, and the words are not
// changed. The reader of a tag's own words inside the cell (a note's) stays whole.
// A single-line cell parses to one paragraph, which we unwrap to its inline children
// (the standard `unwrapSingleParagraph` idiom).

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { languageParser } from './content-model.js';
import remarkRecursiveContent from '../../parser/recursive-content.js';
import { enscribeNormalizeToCanonical } from '../plugins/normalize-to-canonical.js';
import { unwrapSingleParagraph } from '../../core/paragraph-unwrap.js';
import { withoutPlaces } from '../../core/content-places.js';

// The constructs that begin a block, by their names in micromark, CommonMark's, remark-math's and GFM's. A cell has
// none of them (table.md, "What 'parse' means").
export const CELL_BLOCK_CONSTRUCTS = Object.freeze([
  'headingAtx', 'setextUnderline', 'list', 'blockQuote', 'codeFenced', 'codeIndented', 'thematicBreak', 'htmlFlow',
  'mathFlow', 'table', 'gfmFootnoteDefinition',
]);

/** Switch off the constructs that begin a block, for the reader of a cell. @this {import('unified').Processor} */
function cellWords() {
  const data = this.data();
  data.micromarkExtensions ??= [];
  data.micromarkExtensions.push({ disable: { null: [...CELL_BLOCK_CONSTRUCTS] } });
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
    .use(remarkParse).use(languageParser()).use(cellWords)
    .parse(text);
  unified()
    .use(remarkRecursiveContent, { processor: inner })
    .use(enscribeNormalizeToCanonical, { processor: inner })
    .runSync(tree);
  // Where the cell stands in the file, the table's reader does not say (and its rows may be another file's): what is
  // read from it has no place (#524; recursive-content-spec.md, "What is not placed").
  return withoutPlaces(unwrapSingleParagraph(tree.children ?? []));
}
