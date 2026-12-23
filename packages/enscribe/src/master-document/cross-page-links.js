// The cross-page LINK LAYER — the one home for resolving a rendered page fragment's links that
// point at *another* page of a multi-page output (a separate-pages book, or a website).
//
// Two resolvers live here, by deliberate split of concern:
//
//   rewriteCrossPageHrefs — cross-page `#place` hrefs: a `<xref @id>`'s (`<a … href="#id">`), and an authored
//     `<a href=#place>`'s (spec-internal-links.md, "A link to a place"). When the place's owner is a DIFFERENT page,
//     the bare in-page anchor must become a cross-page URL. This is HREF-ONLY (it never touches a link's label), so it
//     stays a string rewrite — safe by construction, and browser-safe (the live SPA calls it, and pulling
//     an HTML parser into the browser bundle would regress #25). It is the SINGLE resolver for BOTH
//     the separate-pages book publish (the old `rewriteCrossPageXrefs`) and the website composition + live SPA —
//     one job, the owner injected. A website asks siteOwnerOf, below; a book, the chapter that holds the place.
//
//   resolvePageSlugLinksInTree — `<a {slug}>` internal PAGE links (the #289 form the <a> handler emits
//     as `<a data-page-slug="slug">label</a>`). This one CAN auto-label an empty link from the target
//     page's title, so it must read the link's LABEL — and reading a label by regex
//     (`<a …>([\s\S]*?)</a>`) is fragile: a label that itself contains a nested anchor (a `<xref>`, or
//     another `<a {slug}>`) ends at the WRONG `</a>` and the inner link is left unresolved. So this
//     resolver is STRUCTURAL — it walks the `<a>` ELEMENT NODES and resolves each.
//
//     SEAM (the #318 Step-0 call): resolution runs at RENDER TIME, on the in-memory hast tree the
//     compiler already holds, JUST BEFORE serialization (interpreter/index.js compileToHtml, gated on
//     file.data[ENSCRIBE_PAGE_LINK_RESOLVER]) — so it needs NO HTML re-parse. The previous form ran on
//     the SERIALIZED string and so HAD to re-parse with parse5 (hast-util-from-html) to walk the labels;
//     that re-parse was both a browser-bundle hazard (#25) and an eHTML byte hazard (parse5 drops the
//     VOID `<meta>…</meta>` close tag, and #117 custom-element indentation does not survive a
//     parse→serialize round-trip). Walking the tree upstream of serialization removes the re-parse
//     entirely and lets ONE mechanism serve both the static and live surfaces (the URL scheme is the
//     injected resolver's, the one output difference per website.md). A broken slug DEGRADES
//     (always-renders): the label is kept, the live href dropped, and the `xref-error` marker applied —
//     never a thrown build.

import { visit } from 'unist-util-visit';
import { TAGS } from '../core/html-tag.js';
import { isPageTop, spellingsOf } from '../interpreter/lib/places.js';

/**
 * Rewrite a rendered fragment's CROSS-page anchor hrefs (`href="#anchor"` whose anchor is owned by
 * a DIFFERENT page) into a cross-page link; an in-page anchor (owner === the current page) and an
 * anchor with no known owner are left untouched (the page is mounted/served, so the browser scrolls
 * within it). Href-only — the link's label is never read, so this is a safe string rewrite.
 *
 * The links of the page's own lists and the signs beside its headings stay (#643; website.md, "Phase 2"): each means a
 * heading of its page, also where another page's author gave a heading the same id.
 *
 * One resolver for every call site, the difference injected: every `href="#anchor"` is a candidate; `ownerOf` maps the
 * anchor → the owning page/chapter-page key, null for an anchor that stays (a place of this page or chapter, a note's
 * link and its way back, which are no places, or a place no page holds); `hrefFor(owner, anchor)` builds the scheme
 * (live: `?page=…#…`; static: a depth-relative path URL; a book: the chapter's `.html`, null to skip when the chapter
 * has no page URL).
 *
 * @param {string}   html         - the rendered fragment.
 * @param {string}   currentOwner - the page/chapter key this fragment renders as (its own anchors stay in-page).
 * @param {object}   resolver
 * @param {Function} resolver.ownerOf - (anchor) => ownerKey | null
 * @param {Function} resolver.hrefFor - (owner, anchor) => href | null  (null ⇒ leave the anchor in-page)
 * @returns {string} the fragment with cross-page hrefs rewritten.
 */
export function rewriteCrossPageHrefs(
  html,
  currentOwner,
  { ownerOf, hrefFor = (owner, anchor) => `?page=${owner}#${anchor}` } = {},
) {
  const link = / href="#([^"]+)"/;
  let lists = 0;
  return String(html).replace(TAGS, (tag, _, close, name) => {
    if (name === 'nav') lists += close ? -1 : 1;
    if (name !== 'a' || lists > 0 || tag.startsWith('<a class="enscribe-heading-link"')) return tag;
    return tag.replace(link, (whole, anchor) => {
      const owner = ownerOf(anchor);
      const href = owner == null || owner === currentOwner ? null : hrefFor(owner, anchor);
      return href == null ? whole : ` href="${href}"`;
    });
  });
}

/**
 * A website's places (spec-internal-links.md, "A link to a place"; website.md, "Places"), from each page's, which Phase
 * 1 learns (compose-site.js): `pages`, a page's slug → its places, each → `{ owner, kind }`, the owner it renders on
 * (the page's slug, or a book's chapter page `slug::<stem>.html`) and its kind (`'id'` the author wrote, `'address'`
 * made from a heading's words; lib/places.js). `ids` and `addresses`: a place → the owner of the page that holds it, of
 * each kind, a later page winning, as for a cross-reference (#403).
 * @param {Map<string, Map<string, {owner: string, kind: 'id'|'address'}>>} pages
 */
export function sitePlacesOf(pages) {
  const ids = new Map();
  const addresses = new Map();
  for (const held of pages.values()) {
    for (const [place, { owner, kind }] of held) (kind === 'id' ? ids : addresses).set(place, owner);
  }
  return { pages, ids, addresses };
}

/** The page an owner key names: `slug`, or a book's chapter page `slug::<stem>.html`. */
export const pageOfOwner = (owner) => String(owner).split('::')[0];

/** What a page holds of a place, `{ owner, kind }`, or undefined; tried as written and with its escapes read. */
function heldOn(site, slug, place) {
  const held = site?.pages.get(slug);
  for (const spelling of spellingsOf(place)) if (held?.has(spelling)) return held.get(spelling);
  return undefined;
}

/** The owner a place of one kind renders on, on the website; undefined when no page holds it so. */
function ownerOfKind(site, kind, place) {
  const owners = kind === 'id' ? site?.ids : site?.addresses;
  for (const spelling of spellingsOf(place)) if (owners?.has(spelling)) return owners.get(spelling);
  return undefined;
}

/** The owner a place renders on: on the page `slug`, or (no slug) on the website, an id an author wrote first. */
export function ownerOfPlace(site, place, slug = null) {
  if (slug != null) return heldOn(site, slug, place)?.owner;
  return ownerOfKind(site, 'id', place) ?? ownerOfKind(site, 'address', place);
}

/** Whether a website holds a place: on the page `slug`, or (no slug) on any page; every page holds its top. */
export function siteHoldsPlace(site, place, slug = null) {
  return isPageTop(place) || ownerOfPlace(site, place, slug) !== undefined;
}

/**
 * Where a link `#anchor` written on the page `slug` of a website lands (spec-internal-links.md, "A link to a place"),
 * in one order for every link, a cross-reference's too: an id this page's author wrote; else an id another page's
 * author wrote (the cross-reference registry's target, then any other id); else an address this page made from a
 * heading's words; else such an address on another page. An address made from words is no label
 * (toc-and-numbering.md, "A heading's address"), so an id an author wrote outranks it. A book's page has sent a link to
 * its own chapters already (publish-pages.js). The one answer for the static build and the live one.
 * @param {{ idToOwner: Map<string, string>, places?: ReturnType<typeof sitePlacesOf> }} site
 * @param {string} slug - the page the link is written on
 * @returns {(anchor: string) => string|null} null leaves the link as written, on its page
 */
export function siteOwnerOf({ idToOwner, places }, slug) {
  const elsewhere = (owner) => (owner != null && pageOfOwner(owner) !== slug ? owner : null);
  return (anchor) => {
    if (isPageTop(anchor)) return null;
    const mine = heldOn(places, slug, anchor);
    if (mine?.kind === 'id') return null;
    const registered = idToOwner?.get(anchor);
    if (registered != null) return elsewhere(registered);   // a cross-reference's target: on its page (this one: stays)
    const theirs = elsewhere(ownerOfKind(places, 'id', anchor));
    if (theirs != null || mine != null) return theirs;
    return elsewhere(ownerOfKind(places, 'address', anchor));
  };
}

/** An `<a>` has an empty label when it has no element children and no non-whitespace text: a page-slug
 *  link then takes its target's title, any other link its address (the <a> handler; a.md). */
export function isEmptyLabel(node) {
  return !(node.children || []).some(
    (c) => c.type === 'element' || (c.type === 'text' && c.value.trim() !== ''),
  );
}

/**
 * Write a website's routes (`href="?page=<slug>[&chapter=<stem>][#…]"`) as a built site's addresses. Only a link that
 * begins with the route is one; a `#…` behind it stays.
 *
 * @param {string} html
 * @param {(slug: string, stem: string|null) => string|null} addressOf - null leaves the link as it is
 * @returns {string}
 */
export function routesToAddresses(html, addressOf) {
  return String(html).replace(/href="\?page=([^"#&]+)(?:&(?:amp;|#x26;)?chapter=([^"#&]+))?/g, (route, slug, stem) => {
    const address = addressOf(slug, stem ?? null);
    return address == null ? route : `href="${address}`;
  });
}

/**
 * Resolve `<a data-page-slug="slug">label</a>` internal page links STRUCTURALLY, IN THE HAST TREE, at
 * render time — before the compiler serializes it (the #318 render-time resolver; no HTML re-parse).
 * Walks every `<a>` carrying the `data-page-slug` marker the <a> handler emits, and asks
 * `resolve(slug, { empty, place })` how to handle it (`place`: the `data-page-place` marker of `<a page#place>`, else
 * null):
 *
 *   - `{ href, label }`        → a resolvable link: set the real href (drop the marker), and when the
 *                                authored label was empty, fill it from `label` (the target's title). For a link to a
 *                                place, `href` is the page's (or a book's chapter page's) with `#place` after it.
 *   - `{ broken: true, label }`→ a broken authored link (slug resolves to no page): ALWAYS-RENDERS —
 *                                keep the label text, DROP the href (no live link), and flag it with
 *                                the `xref-error` marker class (the existing unresolved-link styling).
 *                                Never throws; the caller logs a warning.
 *
 * Mutates the tree in place; the compiler then serializes it normally, so every node outside a resolved
 * `<a>` is untouched. A tree with no markers is left exactly as-is (each `<a>` without `data-page-slug`
 * is skipped) — non-linking pages stay byte-identical. The marker key is the kebab `data-page-slug` the
 * <a> handler sets on the raw toHast node (NOT the camelCase a serialize→reparse would have produced).
 *
 * @param {import('hast').Root|import('hast').Element} tree - the in-memory hast tree (pre-serialize).
 * @param {Function} resolve - (slug, { empty, place }) => { href, label } | { broken, label }
 */
export function resolvePageSlugLinksInTree(tree, resolve) {
  visit(tree, 'element', (node) => {
    if (node.tagName !== 'a' || node.properties?.['data-page-slug'] == null) return;
    const slug = String(node.properties['data-page-slug']);
    const place = node.properties['data-page-place'] == null ? null : String(node.properties['data-page-place']);
    const empty = isEmptyLabel(node);
    const r = resolve(slug, { empty, place });
    delete node.properties['data-page-slug']; // the build-time markers are consumed either way
    delete node.properties['data-page-place'];
    if (r.broken) {
      delete node.properties.href; // degrade: no live href
      node.properties.className = [...(node.properties.className || []), 'xref-error'];
      if (empty) node.children = [{ type: 'text', value: r.label ?? slug }];
    } else {
      node.properties.href = r.href; // marker → the real URL in the caller's scheme
      if (empty && r.label != null) node.children = [{ type: 'text', value: r.label }];
    }
  });
}
