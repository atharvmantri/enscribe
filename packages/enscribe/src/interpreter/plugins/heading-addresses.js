// Each heading's address, and the sign that shows it (#643; toc-and-numbering.md, "A heading's address").
//
// The one place that makes an address. A section or book part without an id of its own gets `computedAddress`, made from
// its title's words; each title outside a box gets `computedSign`. Computed facts, like the heading's level and its
// number: the render shows them, no export and no written source reads them, and every list, rail and page of a book only
// reads them (addressOf).
//
// Runs once the table cells are read (step 5.5), the content model has made lines of the headings that may not stand
// where they do (5.6) and the assets are placed (5.7): an id the author wrote counts wherever it stands, in a cell too,
// and so does the id a placed asset gives its figure.
//
// The same walk learns the run's places (spec-internal-links.md, "A link to a place"): every id, and every heading's
// address, each under the chapter that holds it. It keeps them on the run's file (ENSCRIBE_PLACES), where the link
// handler, a book's pages and a website's Phase 1 read them (lib/places.js), so no page is read a second time for them.

import { descendCarried } from '../../core/walkers/cell-descent.js';
import { isFrameable } from '../../core/frameable-elements.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_LINKED_PLACES, ENSCRIBE_MINIPAGE_SUBRUN, ENSCRIBE_PLACES } from '../../core/file-data-keys.js';
import { placeOfHref, spellingsOf } from '../lib/places.js';
import { pagePlaceOf } from '../handlers/a.js';
import { isEnscribeTag } from '../../core/tag.js';
import { TITLE_TAGNAME_MAP, addressOf, findTitleNode, isSectionTagname, titleTextOf } from '../lib/section-kinds.js';
import { headingAddress, uniqueId } from '../lib/slugs.js';
import { readConfigBool } from '../lib/config-helpers.js';
import { bookPartType } from './book-structuring.js';

/** Every id the author wrote, and the headings in document order. What stands in a box (a figure, an aside, a minipage)
 *  is an example or a document of its own: its headings have no address, as no list names them. `placed`: each id and
 *  each heading in document order, with the book part around it (itself, for a book part), for the run's places.
 *  `linked`: the places the links the author wrote name (#915), by the page each names: null for this run's own
 *  (`<a href=#place>`), a page's name for a link to a place on a page of a website (`<a page#place>`). */
function gather(tree) {
  const ids = new Set();
  const headings = [];
  const placed = [];
  const linked = new Map();   // page → the places the author's links name there (#915), each in every spelling a browser tries
  const link = (page, place) => {
    if (!linked.has(page)) linked.set(page, new Set());
    for (const spelling of spellingsOf(place)) linked.get(page).add(spelling);
  };
  const visit = (nodes, boxed, chapter) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      const within = isEnscribeTag(node, 'book-part') ? node : chapter;
      if (isEnscribeTag(node, 'a')) {
        const here = placeOfHref(node.kwargs?.href);
        if (here != null) link(null, here);
        const there = pagePlaceOf(node.kwargs?.href);   // a website's site pass reads these (compose-site.js)
        if (there?.place != null) link(there.slug, there.place);
      }
      const id = node.id ?? node.data?.hProperties?.id;
      if (id != null) { ids.add(id); placed.push({ id, chapter: within }); }
      if (!boxed && TITLE_TAGNAME_MAP.has(node.tagname)) {
        headings.push(node);
        if (id == null) placed.push({ heading: node, chapter: within });
      }
      const inside = boxed || isFrameable(node.tagname);
      visit(node.content, inside, within);
      visit(node.children, inside, within);
      descendCarried(node, (cell) => visit(cell, inside, within));
    }
  };
  visit(tree.children, false, null);
  return { ids, headings, placed, linked };
}

/** The run's places, under each chapter's address: each id the author wrote (`'id'`), and each address made from a
 *  heading's words once it has one (`'address'`); the first of an id written twice (lib/places.js). */
function placesOf(placed) {
  const places = new Map();
  for (const { id, heading, chapter } of placed) {
    const place = id ?? heading.computedAddress;
    if (place == null) continue;
    const key = chapter ? addressOf(chapter) : null;
    if (!places.has(key)) places.set(key, new Map());
    const held = places.get(key);
    if (!held.has(String(place))) held.set(String(place), id != null ? 'id' : 'address');
  }
  return places;
}

/**
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeHeadingAddresses() {
  return (tree, file) => {
    if (file?.data?.[ENSCRIBE_MINIPAGE_SUBRUN]) return;   // a minipage is a box, read in a run of its own
    globalThis.__enscribeWalkTally?.('headingAddresses');   // walk-budget guard hook (once per walk)
    const { ids, headings, placed, linked } = gather(tree);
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
    if (file?.data) { file.data[ENSCRIBE_PLACES] = placesOf(placed); file.data[ENSCRIBE_LINKED_PLACES] = linked; }
    if (!readConfigBool(file?.data?.[ENSCRIBE_CONFIG], 'heading-links', true)) return;
    for (const heading of headings) {
      const title = findTitleNode(heading);
      if (!title) continue;
      const words = titleTextOf(heading);
      title.computedSign = { href: `#${addressOf(heading)}`, label: words ? `Link to this heading: ${words}` : 'Link to this heading' };
    }
  };
}
