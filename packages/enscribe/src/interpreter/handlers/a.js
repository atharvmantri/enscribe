// <a> handler (#289) — the website internal-link form `<a {slug} | label>`.
//
// normalize-to-canonical PROMOTES an <a>'s positional[0] to kwargs.href, so by handler time
// `<a design | label>` is an <a> whose href is the bare slug "design" (NOT a surviving positional).
// We therefore detect an INTERNAL page link by the href SHAPE — a bare slug (what slugifyPage emits:
// lowercase alphanumerics + hyphens, with no scheme `:`, path `/`, file extension `.`, or fragment
// `#`) — and emit a marker `<a data-page-slug="slug">label</a>` for the website BUILDER to resolve to
// the page's depth-relative URL (and to fill the label from the target page's title when it is empty).
// The engine renders ONE page in isolation, so it cannot resolve slug → URL here; it records intent.
// A page's name with a place after it (`<a design#sec:colors | label>`) is the same link, landing on the place: the
// marker carries the place too (`data-page-place`), and the builder writes it after the page's URL.
//
// Everything else — an external/absolute/relative href (`https://…`, `foo.html`, `./x`, `#frag`) or a
// bare <a> with no href — is the ordinary anchor, rendered via the schema dispatch; with no words, it
// shows its address.
//
// A link to a place, `<a page#place>` or `<a href=#place>`, is checked here, where the link is rendered, against the
// places the run learned (spec-internal-links.md, "A link to a place"): one rule for both forms, said once for each
// link, as a cross-reference to a missing target is.

import { schemaDispatch } from '../interpret-plugin.js';
import { isEmptyLabel, siteHoldsPlace } from '../../master-document/cross-page-links.js';
import { ENSCRIBE_SITE_PLACES, ENSCRIBE_PAGE_LINK_RESOLVER } from '../../core/file-data-keys.js';
import { holdsPlace, placeOfHref, placesOfRun } from '../lib/places.js';

// A bare page slug: slugifyPage's output. Any `:`/`/`/`.`/`#` means a real URL/path/fragment, not a slug.
const PAGE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The page a link leads to and the place on it, when its address is a page's name (`<a design | …>`, place null) or a
 * page's name and a place (`<a design#sec:colors | …>`); null for any other address. The one statement of the rule:
 * this handler asks it, and so does whatever else reads a page's links, such as the README's words (#829).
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

/**
 * The page a link leads to, when its address is a page's name, with or without a place after it; null for any other.
 * @param {unknown} href - the link's `href`
 * @returns {string|null}
 */
export function pageSlugOf(href) {
  return pagePlaceOf(href)?.slug ?? null;
}

/**
 * Say a link to a place that is not there (spec-internal-links.md, "A link to a place"). This page's places are its own
 * run's (a book's: every chapter's); on a website, the other pages' are those Phase 1 learned (`<a page#place>`: that
 * page's). A run that learned no places (a pipeline without the address pass) checks nothing; nor does `<a page#place>`
 * off a website, where no page has a name, which the handler says instead (#917), or to a page the website does not
 * have, which its builder says.
 */
function sayMissingPlace(file, node, place, slug) {
  const own = placesOfRun(file);
  if (!own) return;
  const site = file.data[ENSCRIBE_SITE_PLACES];
  const found = slug == null ? holdsPlace(own, place) || siteHoldsPlace(site, place)
    : slug === site?.self ? holdsPlace(own, place)
      : !site?.pages?.has(slug) || siteHoldsPlace(site, place, slug);
  if (found) return;
  const where = slug != null ? ` (on the page \`${slug}\`)` : '';
  file.message(`the link to \`#${place}\`${where} finds no such place`, node, 'link:place-missing');
}

export function aHandler(state, node, vocab, opts = {}) {
  // The normal anchor render first — gives the label children + the mapped href/target/rel/title/id/class.
  const el = schemaDispatch(state, node, vocab);
  const href = node.kwargs?.href;
  const page = pagePlaceOf(href);
  if (page != null) {
    // Internal page-slug link: drop the literal href (the builder writes the real relative URL) and
    // record the slug (and the place) as a marker; keep every other property (id, classes, …) and the label children.
    const { href: _dropped, ...rest } = el.properties || {};
    el.properties = { ...rest, 'data-page-slug': page.slug, ...(page.place != null ? { 'data-page-place': page.place } : {}) };
    // A page has a name only on a website, whose builder gives the run its page resolver (spec-internal-links.md, "A
    // link to a place"; #917). Off one, the link keeps its words and goes nowhere, and the render says so, once a
    // link; with no words it shows its address as written, since no page's title is known.
    if (!opts.file?.data?.[ENSCRIBE_PAGE_LINK_RESOLVER]) {
      opts.file?.message?.(`the link to the page \`${page.slug}\` goes nowhere: a page has a name only on a website`, node, 'link:page-off-website');
      if (isEmptyLabel(el)) el.children = [{ type: 'text', value: href }];
    }
  } else if (typeof href === 'string' && href !== '' && isEmptyLabel(el)) {
    // A link with no words shows its address; an email's without `mailto:`, as a typed address
    // shows (RUL-12; a.md). Made here, when the page is rendered: the document keeps the link as
    // written. (A page link with no words takes its page's title, in the builder, above.)
    el.children = [{ type: 'text', value: href.replace(/^mailto:/, '') }];
  }
  // A link the minipage renamed with a place of its box lands there (lib/minipage.js qualifyScopeIds): no check.
  const place = page != null ? page.place : placeOfHref(href);
  if (place != null && !node.placeInBox) sayMissingPlace(opts.file, node, place, page?.slug ?? null);
  keepAddressAsTyped(el);
  return el;
}

/**
 * The words of a link that shows its own address are an address's characters: they carry the
 * render's verbatim mark, so the page's typography leaves them as typed (a.md; the verbatim-exempt
 * class, lift-lower-round-trip.md). A link shows its own address when its one text is its `href`,
 * or the `href` without its `mailto:`, or a `www.` address without the `http://` the link adds. The
 * <email> handler marks its link's words with this too.
 *
 * @param {import('hast').Element} a - a rendered `<a>` (a page link has no `href` here: left as is)
 */
export function keepAddressAsTyped(a) {
  const href = a.properties?.href;
  const [only, ...rest] = a.children ?? [];
  if (typeof href !== 'string' || rest.length > 0 || only?.type !== 'text') return;
  const words = only.value;
  if (href === words || href === `mailto:${words}` || href === `http://${words}`) only.data = { ...only.data, verbatim: true };
}
