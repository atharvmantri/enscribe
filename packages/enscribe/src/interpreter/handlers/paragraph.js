// A paragraph on the page (notes/specs/shape-tokens.md, "How an element shows"; #482).
//
// A paragraph that holds nothing but a tag that shows as a block is shown as that tag alone, so a display between
// two blank lines shows as a display, not inside a paragraph; every other paragraph is mdast's own `<p>`. Which
// paragraph that is, and the tags it is shown as, tagsShownBare says (lib/content-model.js), from the vocabulary's
// `shows_as`; this writer names no tag.

import { defaultHandlers } from 'mdast-util-to-hast';
import { tagsShownBare } from '../lib/content-model.js';

/**
 * The page's writer of a paragraph, for mdast-util-to-hast's `handlers`.
 *
 * @param {object} state - mdast-util-to-hast's state
 * @param {object} node - an mdast paragraph
 */
export function paragraphHandler(state, node) {
  const tags = tagsShownBare(node);
  return tags ? state.all({ ...node, children: tags }) : defaultHandlers.paragraph(state, node);
}
