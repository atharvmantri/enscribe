// Book reading-model scaffolding (shared book-structure layer).
//
// The neutral, target-agnostic half of building a book's reading model off a
// numbered mdast tree (proc.runSync output): which nodes are the book / the
// chapters, each chapter's roster number, title, sub-sections, a deterministic
// slug STEM, and each heading's address (which the pipeline computed, #643).
//
// It is book STRUCTURE, not a publishing concern, so both consumers depend on it
// rather than one owning it: the static separate-pages publisher (P1, #205,
// publish-pages.js) and the live app-shell book render (L2, #208, live-book.js).
// The dependency points INTO here from each consumer — the publisher does not own
// the scaffolding the live path borrows. (L3 cross-chapter preview will reach for
// the same model.)
//
// TARGET PROJECTION stays in the consumer. The shared output is the neutral STEM
// (`counting-elephants` — the title slug, number-free) plus the ids both paths MUST share for content
// parity (renderChapter emits a chapter's book-part + sub-section ids into its fragment,
// so divergent ids = divergent content). P1 projects the stem to a page URL
// (`counting-elephants.html`); the live path projects it to a hash route
// (`#counting-elephants`). The `.html`-vs-`#` difference is legitimate
// per-target formatting, not drift — so it lives in each consumer, never here.
//
// It also holds the one shared piece of COVER content (#209): the book-title hero + lede.
// The static cover (P1 `pages/index.html`) and the live cover view render the SAME body —
// so the previewed cover IS the published cover — each wrapping it in its own rail + layout
// (page-URL hrefs vs hash routes). The `.html`-vs-`#` discipline again: shared body here,
// the wrapper in each consumer.

import { isEnscribeTag } from '../interpreter/lib/ast-helpers.js';
import { chapterListDepth, readTocConfig } from '../interpreter/lib/toc.js';
import { slugifyPage, uniqueId } from '../interpreter/lib/slugs.js';
import { addressOf, findTitleNode, isSectionTagname, titleTextOf } from '../interpreter/lib/section-kinds.js';
import { plainWords } from '../interpreter/lib/plain-words.js';
import { readConfigBool } from '../interpreter/lib/config-helpers.js';
import { bookPartType } from '../interpreter/plugins/book-structuring.js';
import { BOOK_REGIONS } from '../interpreter/lib/book-regions.js';
import { escapeHtml } from '../core/escape-html.js';
import { placeOfHref } from '../interpreter/lib/places.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_LISTED_ADDRESSES } from '../core/file-data-keys.js';
import { KNOWN_THEMES } from '../interpreter/assets/theme-css.js';

/** A section's / book-part's number, or '' when it has none. The numbering pass stamps the
 *  number on the TITLE node and nowhere else (numbering.js stampSection, #497), so it is read
 *  there — the same node the render and the JATS exporter read. */
const numberOf = (node) => findTitleNode(node)?.computedSectionNumber ?? '';

/** Sub-sections (and deeper) directly under a book-part, for the on-this-page rail. */
function collectSections(node) {
  const out = [];
  for (const c of (Array.isArray(node.content) ? node.content : [])) {
    if (isEnscribeTag(c) && isSectionTagname(c.tagname)) {
      out.push({ node: c, number: numberOf(c), clean: titleTextOf(c), id: addressOf(c), children: collectSections(c) });
    }
  }
  return out;
}

/** Find the `<book>` element in a numbered tree. */
export function findBook(tree) {
  for (const c of (tree?.children ?? [])) if (isEnscribeTag(c, 'book')) return c;
  return null;
}

/** The book's title (from `<meta><book-title>`), for page <title>s and the index. */
export function bookTitleOf(bookEl) {
  for (const region of (bookEl.content ?? [])) {
    for (const c of (Array.isArray(region.content) ? region.content : [])) {
      if (isEnscribeTag(c, 'meta')) {
        for (const g of (Array.isArray(c.content) ? c.content : [])) {
          if (isEnscribeTag(g, 'book-title')) return plainWords(g);
        }
      }
    }
  }
  return 'Book';
}

/** Collect book-parts in reading order (front → body → back) with their region,
 *  roster number, title, and sub-sections. Read off the numbered mdast — no recompile.
 *  `src` is the file the part is written in, null for the master's own (assemble.js `_srcFile`).
 *  `id` is the heading's address (#643). `stem` starts null: assignSlugStems fills it. */
export function collectBookParts(bookEl) {
  const parts = [];
  for (const region of (bookEl.content ?? [])) {
    if (!isEnscribeTag(region) || !(region.tagname in BOOK_REGIONS)) continue;
    const regionKey = BOOK_REGIONS[region.tagname];
    for (const child of (Array.isArray(region.content) ? region.content : [])) {
      if (!isEnscribeTag(child, 'book-part')) continue;
      parts.push({
        node: child,
        region: regionKey,
        number: numberOf(child),
        clean: titleTextOf(child),
        src: child._srcFile ?? null,
        id: addressOf(child),
        stem: null,
        sections: collectSections(child),
      });
    }
  }
  return parts;
}

/** The cover page's stem — the book's landing page (`index.html` on the static paths). Reserved:
 *  assignSlugStems never leaves a chapter on it. (Not live-book.js's COVER_STEM, the live router's
 *  key for the cover view.) */
export const COVER_PAGE_STEM = 'index';

/** Assign each chapter a deterministic, collision-deduped slug STEM from its TITLE —
 *  `counting-elephants`, `field-data-sheets`, `about-this-book`. An untitled chapter's stem is its
 *  authored id (`#ch:start` → `ch-start`), or with no id its book-part type (`chapter`, `chapter-2`,
 *  `appendix`, `preface`) — RQ-BOOK-M8, #506: an author who wants a stable address gives the chapter
 *  an id or a title. The stem is
 *  **decoupled from chapter numbering** (#246/core): a chapter's URL must be stable whether or not
 *  section numbering is on, so the roster number is NOT part of the slug (it is a display concern — the
 *  rail/label render it). The NEUTRAL stem: P1 appends `.html` for a page URL, the live path prepends
 *  `#` for a hash route.
 *
 *  `kept` holds the stems given before. A book that is being edited passes the same map to each build, so a
 *  chapter keeps its address while its title changes (#718). A chapter is known there by its file, and by which
 *  of that file's chapters it is. */
export function assignSlugStems(parts, kept = new Map()) {
  const used = new Set(kept.values());
  const inFile = new Map();
  const keyOf = new Map(parts.map((p) => {
    inFile.set(p.src, (inFile.get(p.src) ?? 0) + 1);
    return [p, `${inFile.get(p.src)} ${p.src ?? ''}`];
  }));
  const authoredId = (p) => p.node.id;
  const nameOf = (p) => p.clean || authoredId(p) || bookPartType(p.node);
  // Titled chapters are named first, then untitled ones with an id, then untitled ones named from
  // their type: a titled chapter's address never depends on its untitled siblings, and an id names
  // its chapter before a type can take that name (`<chapter #chapter />` is `chapter.html`).
  const order = [
    ...parts.filter((q) => q.clean),
    ...parts.filter((q) => !q.clean && authoredId(q)),
    ...parts.filter((q) => !q.clean && !authoredId(q)),
  ];
  for (const p of order) p.stem = kept.get(keyOf.get(p)) ?? uniqueId(slugifyPage(nameOf(p)) || 'section', used);
  // `index` is the cover's page (COVER_PAGE_STEM). A chapter whose name came out as `index` — from its
  // title, its id or its type — would be overwritten by the cover and lost (#506), so it alone moves,
  // last, to the next free name; every other chapter keeps the name it was given above.
  for (const p of order) if (p.stem === COVER_PAGE_STEM) p.stem = uniqueId(COVER_PAGE_STEM, used);
  for (const p of parts) kept.set(keyOf.get(p), p.stem);
}

/** The file the chapter at this address is written in, by the map assignSlugStems keeps; null for the main file's own. */
export function fileOfChapter(kept, stem) {
  for (const [key, address] of kept) if (address === stem) return key.slice(key.indexOf(' ') + 1) || null;
  return null;
}

/**
 * With `<config heading-links=false />`, a heading has an id only where a list links to it (toc-and-numbering.md, "The
 * sign that shows it"). The lists of a book cut into pages stand outside the chapter that is rendered, so the render is
 * told which headings they name: every chapter (the chapter list, and the page's own script, know it by its id), and
 * each section that "On this page", a deeper chapter list or the contents on the cover shows, and each place a link the
 * author wrote names, in any chapter (#915).
 */
/** The places that the links an author wrote anywhere in the book name (`<a href=#place>`, a Markdown link; #915). */
function linkedPlaces(node, out = new Set()) {
  if (!node || typeof node !== 'object') return out;
  const place = placeOfHref(isEnscribeTag(node, 'a') ? node.kwargs?.href : node.type === 'link' ? node.url : null);
  if (place) out.add(place);
  for (const key of ['children', 'content']) if (Array.isArray(node[key])) for (const c of node[key]) linkedPlaces(c, out);
  return out;
}

export function tellListedAddresses(file, parts, bookNav, bookEl) {
  const config = file?.data?.[ENSCRIBE_CONFIG];
  if (readConfigBool(config, 'heading-links', true)) return;
  const contents = readTocConfig(config ?? null);
  const depth = Math.max(
    bookNav.onThisPage && !bookNav.combined ? Infinity : 0,
    chapterListDepth(bookNav) - 1,
    contents ? contents.depth - 1 : 0,
  );
  const listed = new Set();
  const add = (sections, level) => { for (const s of level <= depth ? sections : []) { listed.add(s.id); add(s.children, level + 1); } };
  for (const p of parts) { listed.add(p.id); add(p.sections, 1); }
  // A link the author wrote in any chapter names its place too (#915): the chapter that holds the place is told.
  for (const place of linkedPlaces(bookEl)) listed.add(place);
  file.data[ENSCRIBE_LISTED_ADDRESSES] = listed;
}

// ─── Shared cover content (#209) ──────────────────────────────────────────────
// The one presentation fragment both render targets share. Kept as a raw string (not a
// hast builder) so P1's committed cover golden stays byte-identical to the existing form.

// escapeHtml is the shared element-text escaper from core/escape-html.js (#254);
// re-exported here so publish-pages.js keeps importing it from book-scaffold.
export { escapeHtml };

/** The book cover's `<main>` body: the book-title hero + the "select a chapter" lede.
 *  Rendered verbatim by P1's static cover (`pages/index.html`) and the live cover view, so
 *  the published cover and the previewed cover are the same artifact. Each consumer wraps
 *  this in its own `<main class="enscribe-body">` + rail + layout. A book with no part yet
 *  says so in place of the lede (#931). */
export function coverBodyHtml(bookTitle, contentsHtml = '', frontHtml = '', { chapters = true } = {}) {
  // #404/#406: `frontHtml` is the rendered pre-first-part front-region content — it renders on the
  // cover (the front region's landing page) after the lede, before the contents. '' (the default)
  // keeps the cover byte-identical for a book with no pre-first-part content.
  const lede = chapters ? 'Select a chapter to begin reading.' : 'This book has no chapters yet.';
  return `<book-title>${escapeHtml(bookTitle)}</book-title><p class="enscribe-book-index-lede">${lede}</p>${frontHtml}${contentsHtml}`;
}

/**
 * A book with no part of any kind yet is built as its cover alone, on every surface (principles.md, "Structure never fails
 * the build"; #931). The cover is shown even when the book's `cover` setting is off, since there is no page
 * to open on, and the run says so once, at the book's `<meta>`. The separate pages (publish-pages.js, prepareBook) and
 * the live book (live-book.js, buildLiveBook) each call this with their own navigation settings, a fresh object.
 *
 * @param {object[]} parts - the book's parts, as collectBookParts gives them
 * @param {object} bookNav - the book's navigation settings (resolveBookNavConfig): `cover` is set on when there are none
 * @param {object} file - the run's file, which takes the message
 * @param {object} bookEl - the book element (findBook)
 */
export function coverWhenNoChapters(parts, bookNav, file, bookEl) {
  if (parts.length > 0) return;
  bookNav.cover = true;
  file?.message?.('the book has no chapters yet: its pages are its cover alone', bookDeclaration(bookEl), 'book-navigation:no-chapters');
}

/** Where a message about the book as a whole stands: its `<meta>`, the line that declares it a book. The book element
 *  that structuring makes has no place in the source, and the meta is in its front region (#931). */
function bookDeclaration(bookEl) {
  const inside = (n) => [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])];
  const front = inside(bookEl).find((c) => isEnscribeTag(c, 'book-front'));
  return inside(front).find((c) => isEnscribeTag(c, 'meta') && c.position) ?? bookEl;
}

// ─── Book navigation config (#221) ────────────────────────────────────────────
// The shared read of the book-navigation <config> settings gates every book shape's chrome
// identically (the #218/#207 static≡live discipline). #454 relocated resolveBookNavConfig to
// interpreter/lib/book-nav-config.js so the COMPILER's single-scroll interface can share the ONE
// reader too (importing it here would be a cycle: this module imports interpreter/lib/toc.js). It is
// re-exported here so publish-pages.js and live-book.js keep their existing imports unchanged.
// Authority: notes/specs/book-navigation.md.
export { resolveBookNavConfig } from '../interpreter/lib/book-nav-config.js';

/**
 * Resolve the book's contents-OVERVIEW config — the `<config toc>` listing rendered on the
 * cover / landing page (#226). Returns the toc config ({depth,title,location,expand}) or null
 * when `toc` is off. Per the document-class decision (notes/decisions.md "Table of contents by
 * document class"), `<config toc>` on a book is a cover overview, not a sidebar: a
 * `toc-location=left|right` emits a located non-fatal diagnostic (the chapter rail is the
 * book's sidebar table of contents) and the listing renders on the cover regardless.
 *
 * @param {object} file - the VFile carrying file.data[ENSCRIBE_CONFIG]
 * @returns {{depth:number,title:string,location:'body'|'left'|'right',expand:number}|null}
 */
export function resolveBookContentsConfig(file) {
  const cfg = readTocConfig(file?.data?.[ENSCRIBE_CONFIG] ?? null);
  if (cfg && cfg.location !== 'body' && typeof file?.message === 'function') {
    file.message(
      `toc-location=${cfg.location} is not supported on a book — the chapter rail is the book's ` +
      `sidebar table of contents; <config toc> renders a contents overview on the cover instead.`,
      undefined,
      'book-navigation:toc-location-on-book',
    );
  }
  return cfg;
}

/**
 * Resolve the book's document-tier light/dark DEFAULT — the `<config theme-variant=…>` on the book
 * master (#398/#431). A book has ONE config scope (unlike a website's per-page documents), so the
 * authored variant is the single default for every chapter page. Sibling of resolveBookNavConfig /
 * resolveBookContentsConfig: the book's config reads live together here. Returns the validated pin
 * ('light'/'dark') the separate-pages pageShell stamps on <html>, or undefined for auto/absent/invalid
 * (the OS follows via prefers-color-scheme) — the same light/dark-only gate the render path's
 * configThemeVariant applies. config-discovery already warned on an invalid value at the gate; this
 * just does not stamp it. The reader-tier switch overrides locally on top, unchanged.
 *
 * @param {object} file - the VFile carrying file.data[ENSCRIBE_CONFIG]
 * @returns {'light'|'dark'|undefined}
 */
export function resolveBookThemeVariant(file) {
  const v = file?.data?.[ENSCRIBE_CONFIG]?.get?.('theme-variant');
  return v === 'light' || v === 'dark' ? v : undefined;
}

/**
 * #452: resolve the book's `<config theme>` — the token theme (modern / compact / tufte). Sibling of
 * resolveBookThemeVariant: the book's config reads live together here. The compiler injects this theme's
 * `<style>` at the document root, but the per-chapter render (renderChapter → extractBookPart) slices out
 * only the `<book-part>`, discarding it — so the separate-pages / live book shell must re-inject it, exactly
 * as it re-stamps the variant. Returns the validated theme name (a KNOWN_THEMES member) or undefined
 * (default / unknown / absent → no injection; the compiler already warned on an unknown value at the gate).
 *
 * @param {import('vfile').VFile} file
 * @returns {string|undefined}
 */
export function resolveBookTheme(file) {
  const t = file?.data?.[ENSCRIBE_CONFIG]?.get?.('theme');
  return KNOWN_THEMES.has(t) ? t : undefined;
}
