// The static website shell (#295) — one frame for every page.
//
// A website is built like a normal site: ONE shell owns the page frame (a universal head +
// the sticky top nav), and each page's CONTENT FRAGMENT is pasted into it. There is no
// body-extraction and no chrome stapled onto a finished page — the bug #295 fixes (the old
// decorateBookPage did `replace(/<body…>/, …topBar…)`, and WEBSITE_NAV_CSS carries the literal
// `<body>` inside a CSS comment, so the top bar was spliced into the stylesheet in <head> as
// dead text and the book top nav never rendered). With the shell wrapping a fragment, the top
// nav is the OUTER frame and is visible by construction.
//
// The two fragments hosted here are uniform:
//   - an ARTICLE fragment — what renderArticleDocument returns (a `<article>` content fragment,
//     carrying its own per-page asset <link>/<style>/<script> inline, as today);
//   - a BOOK fragment — the chapter body (chapter rail + reading column) that composeBookBody
//     builds, exposed by publishBookPageBodies BEFORE pageShell wraps it.
//
// This module is a PURE string builder (no fs), like composeBookBody / pageShell — the caller
// (the CLI static-website build) reads default.css and passes it in.

import { WEBSITE_NAV_CSS, WEBSITE_DROPDOWN_JS } from '../interpreter/assets/website-nav-asset.js';
import { SETTINGS_PANEL_JS } from '../interpreter/assets/settings-panel.js';
import { pageEditorScripts } from '../interpreter/assets/page-editor-asset.js';
import {
  BOOK_NAV_NOLEFT_CSS,
  BOOK_NAV_DEPTH_CSS,
  BOOK_FLOAT_CSS,
  BACK_TO_TOP_CSS,
  BACK_TO_TOP_JS,
  CHAPTER_ARROWS_CSS,
  COMBINED_NAV_CSS,
  COMBINED_NAV_JS,
} from '../interpreter/assets/book-nav-asset.js';
import { MARGIN_CSS } from '../interpreter/assets/margin-css.js';   // #467 — book+margin layering on website book pages
import { SCROLL_SPY_JS } from '../interpreter/assets/scroll-spy-asset.js';
import { ON_THIS_PAGE_JS } from '../interpreter/assets/on-this-page-asset.js';
import { HEAD_ASSET_LINKS } from '../interpreter/assets/font-loader.js';
import { getRegisteredDsls } from '../interpreter/dsl/registry.js';
import { BOOK_HOME_CSS } from './publish-pages.js';
import { escapeHtml } from './book-scaffold.js';

// The static shell's own CSS — the content region below the sticky top nav. The body itself is
// reset to full width by WEBSITE_NAV_CSS's `body:has(.enscribe-site)` rule (every page is wrapped
// in `.enscribe-site`, so that reset still fires — unchanged from slice 1). These rules then:
//   - constrain a bare article fragment to the reading column and centre it (a book / toc fragment
//     carries its OWN `.enscribe-layout--*` width + centring, so it is left untouched: the
//     `.content > article` selector matches ONLY a top-level <article>, which a book/toc layout
//     never has at the top level);
//   - push the book's full-height chapter rail / an article ToC / the right on-this-page rail
//     BELOW the sticky nav (default.css sticks them at `top: space-8` ≈ 2rem, which would slide
//     them UNDER the 3.25rem nav — these overrides clear it). Same `@media` + higher specificity
//     (0,3,0 > 0,1,0) so they win the cascade.
export const WEBSITE_SHELL_CSS = `
/* Static website shell (#295): each page's content fragment sits below the sticky top nav. */
.enscribe-site .content { padding-top: var(--enscribe-space-6); }
.enscribe-site .content > article {
  max-width: var(--enscribe-content-width);
  margin: 0 auto;
  padding: 0 var(--enscribe-content-padding);
}
@media (min-width: 900px) {
  .enscribe-site .content .enscribe-toc,
  .enscribe-site .content .enscribe-onthispage {
    top: calc(var(--enscribe-site-nav-height, 3.25rem) + var(--enscribe-space-4));
    max-height: calc(100vh - var(--enscribe-site-nav-height, 3.25rem) - var(--enscribe-space-8));
  }
  /* Cover↔chapter jump: the book COVER has no right rail (a 2-col grid), the chapters have one (a
     3-col grid), so the centred grid recenters wider on a chapter and the chapter rail + reading
     column shift sideways. Give the cover the chapter's 3-col template + max-width (an empty reserved
     right column) so moving cover↔chapter does not move the layout. Website-only (scoped to
     .enscribe-site .content) — the standalone separate-pages book's own pageShell is untouched. */
  .enscribe-site .content .enscribe-layout--book:not(.enscribe-layout--book-3col) {
    grid-template-columns: 14rem minmax(0, var(--enscribe-content-width)) 13rem;
    max-width: calc(14rem + var(--enscribe-space-12) + var(--enscribe-content-width) + var(--enscribe-space-12) + 13rem);
  }
}`;

// The link "Open in playground" (`playgroundHref`), for the command published as 0.5.0 only. 0.6.0 drops it (#730).
const PLAYGROUND_LINK_CSS = `.enscribe-site .content .enscribe-playground-cta {
  max-width: var(--enscribe-content-width);
  margin: 0 auto var(--enscribe-space-4);
  padding: 0 var(--enscribe-content-padding);
  text-align: right;
  font-family: var(--enscribe-font-sans);
  font-size: 0.875rem;
}
.enscribe-site .content .enscribe-playground-cta a {
  color: var(--enscribe-link);
  text-decoration: none;
  font-weight: 600;
}
.enscribe-site .content .enscribe-playground-cta a:hover { text-decoration: underline; }`;

/** The ONE universal website head — the union of every page type's current head-assets. Article
 *  heads carry default.css + WEBSITE_NAV_CSS; book heads (pageShell) carry default.css +
 *  BOOK_HOME_CSS (+ conditional book-nav CSS) and the website added WEBSITE_NAV_CSS. This union
 *  folds them all together: default.css, the nav/dropdown CSS (slice 1, unchanged), the book
 *  pageShell CSS (the #206 masthead + the chapter-rail / reading-column rules live in default.css),
 *  and the conditional book-nav CSS — each scoped to a class that only appears when its feature is
 *  active (`--book-noleft`, `.enscribe-rail-sections`, `.enscribe-back-to-top`), so it is INERT on a
 *  page that does not use it and is safe to include on every page. WEBSITE_SHELL_CSS is last so its
 *  content-region overrides win. (The KaTeX + document-fonts CSS are LINKED separately — see
 *  HEAD_ASSET_LINKS — not inlined here.) */
function universalHeadStyle(defaultCss) {
  return [
    defaultCss,
    WEBSITE_NAV_CSS,
    BOOK_HOME_CSS,
    BOOK_NAV_NOLEFT_CSS,
    BOOK_NAV_DEPTH_CSS,
    BACK_TO_TOP_CSS,
    // #420: the #293 chapter-arrows CSS — its markup reaches website book pages via the
    // shared composeBookBody (gated there on bookNav.pageNavigation, the ONE gate), but
    // this union omitted the stylesheet, so the arrows rendered as raw ‹Prev›/‹Next›
    // text on every embedded-book chapter page. Like its three siblings above it is
    // fully class-scoped (.enscribe-chapter-arrow*) — inert on any page without the
    // markup — so it rides the universal head unconditionally (the BACK_TO_TOP
    // precedent: gated at emission in pageShell, unconditional-inert here).
    CHAPTER_ARROWS_CSS,
    // #459 part 1: the floating book-nav regime — fully class-scoped (.enscribe-layout--book-float,
    // .enscribe-book-dock*), inert on any page without a moved nav, so it rides the union
    // unconditionally like its siblings. After CHAPTER_ARROWS_CSS so the float override of the
    // gutter chevrons wins; its dock `top:` reads --enscribe-site-nav-height, so the docks tuck
    // under this surface's sticky top bar automatically.
    BOOK_FLOAT_CSS,
    // #459 part 2: the combined expanding nav's expand/collapse layer — fully scoped to
    // .enscribe-chapter-rail--combined, inert on any page without a combined nav, so it rides the
    // union unconditionally like its siblings. After BOOK_FLOAT_CSS (the combined nav floats).
    COMBINED_NAV_CSS,
    // #467: the book+margin layering — fully class-scoped (.enscribe-layout--book.enscribe-layout--margin
    // …), inert on any page without a margin book, so it rides the union unconditionally like its
    // siblings (the per-chapter surface can't inject the compiler's copy — extractBookPart strips it).
    MARGIN_CSS,
    WEBSITE_SHELL_CSS,
  ].join('\n');
}

// The universal head's LINKED assets (document fonts + KaTeX math CSS, in `'link'` form) come from the
// single source HEAD_ASSET_LINKS in font-loader.js — the SAME set the separate-pages page shell links and
// the consolidated injector emits as hast for the full single-page render. Emitted UNCONDITIONALLY (like
// the rest of the head) so the head stays byte-identical across pages: a page without math just carries an
// unused KaTeX stylesheet, harmless. This head is now the SOLE linker of these assets on a website page:
// #296 stripped the article fragment's own KaTeX/fonts links (the static builder renders article fragments
// with documentFontsCss/katexCss:'skip'), so each asset is linked exactly once, here.

// The shell's body-end scripts, appended once on EVERY page. The first three are the book
// reading-interface scripts — each guards on its target element (`nav.enscribe-toc` /
// `nav.enscribe-onthispage` / `[data-enscribe-back-to-top]`) and returns immediately when it is absent,
// so they are pure no-ops on a page without that chrome (e.g. a plain article). The last is the website
// nav-bar dropdown dismissal (outside-click + Escape) — the static counterpart of the live shell's direct
// bindWebsiteNavDismiss() call, so a static page's "Reference" dropdown closes like the live one's. It is
// a no-op on a page whose chrome has no dropdown (its handlers find no open `.enscribe-site-dropdown`).
// Uniform shell, no per-page-type branching.
const SHELL_BODY_SCRIPTS =
  `<script>${SCROLL_SPY_JS}</script>\n` +
  `<script>${ON_THIS_PAGE_JS}</script>\n` +
  `<script>${BACK_TO_TOP_JS}</script>\n` +
  `<script>${COMBINED_NAV_JS}</script>\n` +   // #459 part 2: guards on nav.enscribe-chapter-rail--combined; no-op otherwise
  `<script>${WEBSITE_DROPDOWN_JS}</script>\n` +
  `<script>${SETTINGS_PANEL_JS}</script>`;   // #430: the reader-tier gear (static delivery)

// The external-DSL contract marker the diagram handler emits on every diagram's `<pre>` container,
// regardless of render mode (the value is the DSL's registry name). collectDslNames reads it back
// from a rendered page to learn which DSLs it uses; the value space is the lowercase [a-z0-9-] of a
// registry name. It counts only as an attribute of a tag: a page that shows the marker in a listing holds
// no diagram, and there the tag's `<` is written `&lt;` or `&#x3C;`.
const DSL_MARKER_RE = /<[a-z][^<>]*\sdata-enscribe-dsl="([a-z0-9-]+)"/gi;

/**
 * Collect the `data-enscribe-dsl` marker names present in a rendered content fragment (#298). The marker
 * is mode-independent contract markup — it is present whether or not the live runtime is loaded — so
 * scanning the rendered body is the canonical "does this page use mermaid/abc" signal, independent of
 * which delivery the runtime takes.
 *
 * @param {string} contentHtml - a page's rendered content fragment.
 * @param {Set<string>} into   - a set to add to (returned). The command published as 0.5.0 gathers a whole
 *   site's names this way, and it accepts any later 0.5 engine.
 * @returns {Set<string>}
 */
export function collectDslNames(contentHtml, into = new Set()) {
  for (const m of String(contentHtml ?? '').matchAll(DSL_MARKER_RE)) into.add(m[1].toLowerCase());
  return into;
}

/**
 * A page's live-diagram runtime (#298): for each REGISTERED external DSL named in `dslNames`, the DSL's
 * pinned-CDN `<script src>` (the library — browser-cached across pages, NEVER inlined)
 * followed by its init `<script>`, in registry order. '' for a page with no diagram.
 *
 * This is the live-link delivery (CDN `<script src>`), relocated from the per-document body — where
 * `injectDslAssets` prepends it — to the page shell: a book chapter's body-injected runtime is sliced
 * off by extractBookPart, and an article fragment's would duplicate within the page. The CDN URL + init
 * script are REUSED from each DSL's `liveAssets` (the same pinned versions the standalone live-link
 * render emits — cdn-versions.test.js guards them), never hardcoded here.
 *
 * #717: the shell puts it at the END of the body, so a page's words never wait for a library (a
 * `<script src>` holds back everything after it). The page is still loading there, so both inits work as
 * written: mermaid's `startOnLoad` and abc's `document.readyState` guard each wait for the page's own event.
 * (Its name, and the shell's `dslHead`, are from when it stood in the head. They stay: the command published
 * as 0.5.0 calls both, and it accepts any later 0.5 engine.)
 *
 * @param {Iterable<string>} dslNames - the page's `data-enscribe-dsl` names (collectDslNames output).
 * @returns {string} the page's diagram-runtime HTML, or '' if it holds no registered DSL's diagram.
 */
export function buildWebsiteDslHead(dslNames) {
  const present = new Set(dslNames);
  const blocks = [];
  for (const dsl of getRegisteredDsls()) {
    if (!present.has(dsl.name)) continue;
    const { cdnUrl, initScript } = dsl.liveAssets;
    blocks.push(
      `<script src="${escapeHtml(cdnUrl)}"></script>\n<script>${initScript}</script>`,
    );
  }
  return blocks.join('\n');
}

/**
 * Compose a full static website page: the universal head, the sticky top nav (the outer frame),
 * and the page's content fragment in `<div class="content">`.
 *
 * @param {object} o
 * @param {string} o.defaultCss - default.css text, inlined into the universal head.
 * @param {string} o.title      - the page `<title>`.
 * @param {string} o.topBar     - the website top bar (buildWebsiteTopBar output).
 * @param {string} o.content    - the page's content fragment (article or book body).
 * @param {string} [o.dslHead] - the runtime of the page's own diagrams (buildWebsiteDslHead output),
 *        put last in the body, after the shell's scripts; '' (the default) for a page with none. #298, #717.
 * @param {object} [o.pageEditor] - what the page's editor needs to know (pageEditorScripts), on a site whose author
 *        asks for one (#719); the buttons are the top bar's (`buildShellActions({ modes: true })`).
 * @param {string} [o.playgroundHref] - the page's counterpart in a live copy of the site: a link "Open in playground"
 *        at the top of the content. Only the command published as 0.5.0 passes it. 0.6.0 drops it (#730).
 * @param {string} [o.headMeta] - a pre-composed block of extra `<head>` tags (favicon links, meta
 *        description, OpenGraph/Twitter cards — #393/W12), emitted right after `<title>` and before
 *        HEAD_ASSET_LINKS. The caller owns the content (per-page title suffix, depth-relative favicon
 *        hrefs, absolute og:image URL); this stays a dumb string-builder. '' (default) ⇒ head unchanged.
 * @param {string} [o.themeVariant] - #431: the site's document-tier light/dark default
 *        (`<config theme-variant=…>` on the website master, uniform across every page — the same
 *        site-wide read as `repo`/`playground`/`icon`). 'light'/'dark' stamp data-theme-variant on
 *        <html>, the hook the baked dark CSS keys on (`:root[data-theme-variant="dark"]`, and the auto
 *        media block's `:not([data-theme-variant="light"])` escape) — mirrors emitDocumentShell. Any
 *        other value ('auto'/absent/invalid) stamps nothing: the page follows prefers-color-scheme. The
 *        reader-tier switch overrides locally on top, unchanged.
 * @returns {string} a standalone `<html>` document.
 */
export function composeWebsiteShellPage({ defaultCss, title, topBar, content, dslHead = '', playgroundHref, headMeta = '', themeVariant, sidebar = '', themeCss = '', pageEditor = null }) {
  const variantAttr = themeVariant === 'light' || themeVariant === 'dark'
    ? ` data-theme-variant="${themeVariant}"` : '';
  // #452: the site MASTER's `<config theme>` tokens — a separate <style> AFTER the universal head style so its
  // `:root` overrides win the cascade (mirroring the compiler's injectTheme + the book pageShell). '' (default
  // / no master theme) ⇒ the head is byte-unchanged. A page's OWN theme, rendered inside its content fragment,
  // still wins locally over this site default.
  const themeStyle = themeCss ? `\n<style>\n${themeCss}\n</style>` : '';
  const cta = playgroundHref
    ? `<div class="enscribe-playground-cta"><a href="${escapeHtml(playgroundHref)}">Open in playground ↗</a></div>\n`
    : '';
  // #456: the opt-in `<config sidebar>` left nav — parity with the live shell (composeWebsiteShell), which
  // wraps `${sidebar}${content}` in `.enscribe-site-withsidebar`. Absent (default) ⇒ the byte-unchanged
  // single-column body. The sidebar's `?page=` links are relativized per page by the caller's `staticize`.
  const editor = pageEditor ? pageEditorScripts(pageEditor) : { hold: '', putBack: '', open: '' };
  const contentBlock = `${editor.hold}<div class="content">\n${cta}${content}${editor.putBack}\n</div>`;
  const body = sidebar
    ? `<div class="enscribe-site-withsidebar">\n${sidebar}\n${contentBlock}\n</div>`
    : contentBlock;
  return `<!DOCTYPE html>
<html lang="en"${variantAttr}>
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title || 'Enscribe')}</title>
${headMeta ? headMeta + '\n' : ''}${HEAD_ASSET_LINKS}
<style>
${universalHeadStyle(defaultCss)}${playgroundHref ? `\n${PLAYGROUND_LINK_CSS}` : ''}
</style>${themeStyle}
</head>
<body>
<div class="enscribe-site">
${topBar}
${body}
</div>
${SHELL_BODY_SCRIPTS}${editor.open ? `\n${editor.open}` : ''}${dslHead ? `\n${dslHead}` : ''}
</body>
</html>
`;
}
