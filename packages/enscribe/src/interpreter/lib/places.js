// The places of a page (notes/specs/spec-internal-links.md, "A link to a place"): what a link `#place` can land on. The
// address pass learns a run's places as it gathers its ids (heading-addresses.js), each chapter's by the chapter's
// address, and keeps them on the run's file (ENSCRIBE_PLACES). What reads them asks here: the link handler, which says
// a link to a place that is not there; a book's pages, which send a link to the chapter that holds its place; and a
// website's Phase 1, which learns every page's (master-document/compose-site.js). Browser-safe: no Node imports.

import { ENSCRIBE_PLACES } from '../../core/file-data-keys.js';

/**
 * Each chapter's places, by its address (null outside every chapter), each with its kind: `'id'`, an id the author
 * wrote, or `'address'`, an address Enscribe made from a heading's words (toc-and-numbering.md, "A heading's address").
 * The kind matters on a website, where an id an author wrote on another page outranks an address made on this one.
 * @typedef {Map<string|null, Map<string, 'id'|'address'>>} Places
 */

/** `#` and `#top` land on the page's top in every browser (HTML, "the indicated part of the document"). */
export const isPageTop = (place) => place === '' || place.toLowerCase() === 'top';

/** A place as a link writes it, and with its `%` escapes read, as a browser tries both. */
export function spellingsOf(place) {
  let read = place;
  try { read = decodeURIComponent(place); } catch { /* a stray `%`: the place as written */ }
  return read === place ? [place] : [place, read];
}

/** The place a link's address names when the address is `#place`; null for any other address. */
export function placeOfHref(href) {
  return typeof href === 'string' && href.startsWith('#') ? href.slice(1) : null;
}

// A bare page slug: slugifyPage's output. Any `:`/`/`/`.`/`#` means a real URL/path/fragment, not a slug.
const PAGE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The page a link leads to and the place on it, when its address is a page's name (`<a design | …>`, place null) or a
 * page's name and a place (`<a design#sec:colors | …>`); null for any other address. The one statement of the rule: the
 * link handler asks it (handlers/a.js), so does the address pass, for the places a page's links name on other pages
 * (#915), and so does whatever else reads a page's links, such as the README's words (#829).
 * @param {unknown} href - the link's `href`
 * @returns {{ slug: string, place: string|null }|null}
 */
export function pagePlaceOf(href) {
  if (typeof href !== 'string') return null;
  const hash = href.indexOf('#');
  const slug = hash < 0 ? href : href.slice(0, hash);
  const place = hash < 0 ? null : href.slice(hash + 1);
  // `page#` is the page: `#` alone is the page's top.
  return PAGE_SLUG_RE.test(slug) ? { slug, place: place === '' ? null : place } : null;
}

/** A run's places, as the address pass kept them; undefined for a run that learned none (a minipage's own run). */
export const placesOfRun = (file) => file?.data?.[ENSCRIBE_PLACES];

/**
 * Where a run holds a place: the chapter (its address, or null outside every chapter) and the place's kind; undefined
 * when the run does not hold it. The first in the document's order, as a browser lands on the first element that has
 * the id.
 * @param {Places|undefined} places
 * @param {string} place
 * @returns {{ chapter: string|null, kind: 'id'|'address' }|undefined}
 */
export function placeIn(places, place) {
  for (const spelling of spellingsOf(place)) {
    for (const [chapter, held] of places ?? []) if (held.has(spelling)) return { chapter, kind: held.get(spelling) };
  }
  return undefined;
}

/** Whether a run holds a place: the page's top, or a place of one of its chapters. */
export function holdsPlace(places, place) {
  return isPageTop(place) || placeIn(places, place) !== undefined;
}
