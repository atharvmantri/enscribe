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
// "Inline" = phrasing content only. A single-line cell parses to one paragraph;
// we unwrap it to its inline children (the standard `unwrapSingleParagraph`
// idiom). A cell that somehow parses to block content (a list, a heading) keeps
// those blocks — the same as GFM, which does not allow block content in a cell;
// the renderer simply converts whatever phrasing it gets.

import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { languageParser } from './content-model.js';
import remarkRecursiveContent from '../../parser/recursive-content.js';
import { enscribeNormalizeToCanonical } from '../plugins/normalize-to-canonical.js';
import { unwrapSingleParagraph } from '../../core/paragraph-unwrap.js';
import { withoutPlaces } from '../../core/content-places.js';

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
    .parse(text);
  unified()
    .use(remarkRecursiveContent, { processor: inner })
    .use(enscribeNormalizeToCanonical, { processor: inner })
    .runSync(tree);
  // Where the cell stands in the file, the table's reader does not say (and its rows may be another file's): what is
  // read from it has no place (#524; recursive-content-spec.md, "What is not placed").
  return withoutPlaces(unwrapSingleParagraph(tree.children ?? []));
}
