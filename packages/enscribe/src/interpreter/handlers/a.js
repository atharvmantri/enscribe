// <a> handler (#289) — the website internal-link form `<a {slug} | label>`.
//
// normalize-to-canonical PROMOTES an <a>'s positional[0] to kwargs.href, so by handler time
// `<a design | label>` is an <a> whose href is the bare slug "design" (NOT a surviving positional).
// We therefore detect an INTERNAL page link by the href SHAPE — a bare slug (what slugifyPage emits:
// lowercase alphanumerics + hyphens, with no scheme `:`, path `/`, file extension `.`, or fragment
// `#`) — and emit a marker `<a data-page-slug="slug">label</a>` for the website BUILDER to resolve to
// the page's depth-relative URL (and to fill the label from the target page's title when it is empty).
// The engine renders ONE page in isolation, so it cannot resolve slug → URL here; it records intent.
//
// Everything else — an external/absolute/relative href (`https://…`, `foo.html`, `./x`, `#frag`) or a
// bare <a> with no href — is the ordinary anchor, rendered via the schema dispatch; with no words, it
// shows its address.

import { schemaDispatch } from '../interpret-plugin.js';
import { isEmptyLabel } from '../../master-document/cross-page-links.js';

// A bare page slug: slugifyPage's output. Any `:`/`/`/`.`/`#` means a real URL/path/fragment, not a slug.
const PAGE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The page a link leads to, when its address is a page's name (`<a design | …>`), or null for any other
 * address. The one statement of the rule: this handler asks it, and so does whatever else reads a page's
 * links, such as the README's words (#829).
 * @param {unknown} href - the link's `href`
 * @returns {string|null}
 */
export function pageSlugOf(href) {
  return typeof href === 'string' && PAGE_SLUG_RE.test(href) ? href : null;
}

export function aHandler(state, node, vocab) {
  // The normal anchor render first — gives the label children + the mapped href/target/rel/title/id/class.
  const el = schemaDispatch(state, node, vocab);
  const href = node.kwargs?.href;
  if (pageSlugOf(href) != null) {
    // Internal page-slug link: drop the literal href (the builder writes the real relative URL) and
    // record the slug as a marker; keep every other property (id, classes, …) and the label children.
    const { href: _dropped, ...rest } = el.properties || {};
    el.properties = { ...rest, 'data-page-slug': href };
  } else if (typeof href === 'string' && href !== '' && isEmptyLabel(el)) {
    // A link with no words shows its address; an email's without `mailto:`, as a typed address
    // shows (RUL-12; a.md). Made here, when the page is rendered: the document keeps the link as
    // written. (A page link with no words takes its page's title, in the builder, above.)
    el.children = [{ type: 'text', value: href.replace(/^mailto:/, '') }];
  }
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
