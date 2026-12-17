// Each heading's address, and the sign that shows it (#643; toc-and-numbering.md, "A heading's address").
//
// The one place that makes an address. A section or book part without an id of its own gets `computedAddress`, made from
// its title's words; each title outside a box gets `computedSign`. Computed facts, like the heading's level and its
// number: the render shows them, no export and no written source reads them, and every list, rail and page of a book only
// reads them (addressOf).
//
// Runs once the table cells are read (step 5.5) and the content model has made lines of the headings that may not stand
// where they do (5.6): an id the author wrote counts wherever it stands, in a cell too.

import { descendCellArrays } from '../../core/walkers/cell-descent.js';
import { isFrameableLiftable } from '../../core/frameable-elements.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_MINIPAGE_SUBRUN } from '../../core/file-data-keys.js';
import { TITLE_TAGNAME_MAP, addressOf, findTitleNode, isSectionTagname, titleTextOf } from '../lib/section-kinds.js';
import { headingAddress, uniqueId } from '../lib/slugs.js';
import { readConfigBool } from '../lib/config-helpers.js';
import { bookPartType } from './book-structuring.js';

/** Every id the author wrote, and the headings in document order. What stands in a box (a figure, an aside, a minipage)
 *  is an example or a document of its own: its headings have no address, as no list names them. */
function gather(tree) {
  const ids = new Set();
  const headings = [];
  const visit = (nodes, boxed) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      const id = node.id ?? node.data?.hProperties?.id;
      if (id != null) ids.add(id);
      if (!boxed && TITLE_TAGNAME_MAP.has(node.tagname)) headings.push(node);
      const inside = boxed || isFrameableLiftable(node.tagname);
      visit(node.content, inside);
      visit(node.children, inside);
      descendCellArrays(node, (cell) => visit(cell, inside));
    }
  };
  visit(tree.children, false);
  return { ids, headings };
}

/**
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeHeadingAddresses() {
  return (tree, file) => {
    if (file?.data?.[ENSCRIBE_MINIPAGE_SUBRUN]) return;   // a minipage is a box, read in a run of its own
    globalThis.__enscribeWalkTally?.('headingAddresses');   // walk-budget guard hook (once per walk)
    const { ids, headings } = gather(tree);
    // In document order; a title without a letter or digit is named by its kind, after the others, so it takes no
    // address from a heading that has words.
    const nameless = [];
    for (const heading of headings) {
      if (heading.id != null) continue;
      const address = headingAddress(titleTextOf(heading));
      if (address) heading.computedAddress = uniqueId(address, ids); else nameless.push(heading);
    }
    for (const heading of nameless) {
      heading.computedAddress = uniqueId(`sec:${isSectionTagname(heading.tagname) ? 'section' : bookPartType(heading)}`, ids);
    }
    if (!readConfigBool(file?.data?.[ENSCRIBE_CONFIG], 'heading-links', true)) return;
    for (const heading of headings) {
      const title = findTitleNode(heading);
      if (!title) continue;
      const words = titleTextOf(heading);
      title.computedSign = { href: `#${addressOf(heading)}`, label: words ? `Link to this heading: ${words}` : 'Link to this heading' };
    }
  };
}
