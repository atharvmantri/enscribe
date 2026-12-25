// Static website build (#246 / #278). The static sibling of build-live.js: given a
// `<meta type=website>` master, walk its nav and emit a DIR-PER-PAGE static HTML site —
// a page → `<slug>/index.html`; the HOME page → the dist-root `index.html`; a page that is
// itself a `<meta type=book>` master → its per-chapter pages nested under the page's dir.
//
// PLACEMENT (a verify-first call): this lives beside build-live.js — a Node/fs, build-time
// module — NOT in master-document/, whose siblings (live-website.js, publish-pages.js) are
// browser-PURE (live-website.js is mounted in the browser). It FOLLOWS live-website.js's
// shape (the static counterpart of the live website) but, like build-live.js, owns the fs +
// asset side of a build, so the enscribe package stays browser-safe.
//
// RENDER MODEL (#300 slice 2 — COMPOSITION, replacing the #278 per-page-isolated model): the site is built
// by COMPOSITION over a merged site cross-reference registry — NOT by flattening every page to one page-scope
// assembly (the synthetic-`<book>` flatten the live SPA once used; removed in #320 — both surfaces now
// compose), and NOT by the per-page-ISOLATED render that bypassed the site registry (the #300 regression:
// a cross-page `<xref>` could not resolve, since each page was a separate pass). Two numbering/render phases,
// then a framing pass.
// PHASE 1 numbers each page in its OWN native
// scope — an article as an article, a book as a book (assembleAndNumber/prepareBook) — and harvests its
// cross-reference registry, MERGING every anchor into ONE site registry (anchor → its NATIVE number + the
// page/chapter-page that owns it). PHASE 2 renders each page NATIVELY through the SAME shared per-document
// path the CLI single-document build uses (renderArticleDocument for an article, assembleAndNumber +
// publishBookPageBodies for a book), with the page's numbering registry pre-seeded to a read-through over the
// site registry — so a cross-page `<xref>` resolves to its target's native number — then rewrites the outbound
// cross-reference href to the owning page's file. Each page is framed by the ONE static website shell
// (composeWebsiteShellPage, #295). Nothing is flattened: books keep book numbering, articles keep article
// numbering, and cross-page cross-references resolve in every direction. A website page passes only assetsDir, keeping
// its embed/dsl at the library defaults (a multi-page site does not inline KaTeX CSS into every page).

import { CliError } from './lib/cli-error.js';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, statSync, lstatSync, readdirSync } from 'node:fs';
import { join, dirname, extname, basename, posix } from 'node:path';
import { VFile } from 'vfile';
import {
  publishBookPageBodies,
  composeSiteRegistry,
  flattenNavPages,
  extractDocumentTitle,
  buildWebsiteTopBar,
  buildWebsiteSidebar,
  buildShellActions,
  composeWebsiteShellPage,
  KNOWN_THEMES,
  getThemeCss,
  collectDslNames,
  buildWebsiteDslHead,
  slugifyPage,
  resolvePageSlug,
  allocatePageSlug,
  rewriteCrossPageHrefs,
  siteOwnerOf,
  ownerOfPlace,
  sitePlacesOf,
  routesToAddresses,
  resolveAssemblyStrict,
  fileOfChapter,
  notFoundViewHtml,
  pageErrorViewHtml,
  NOT_FOUND_SLUG,
  assembleMasterDocument,
  hasMasterSrcEntries,
} from '@enscribejs/enscribe';
import { TAGS } from '@enscribejs/enscribe/core/html-tag';
import { ENSCRIBE_NAV_MODEL, ENSCRIBE_REGISTRY, ENSCRIBE_PAGE_LINK_RESOLVER, ENSCRIBE_SITE_PLACES, ENSCRIBE_PLACES, ENSCRIBE_CONFIG, ENSCRIBE_STRICT_ASSEMBLED, ENSCRIBE_FILES_READ, ENSCRIBE_LOADED_SOURCES, ENSCRIBE_LISTED_ADDRESSES } from '@enscribejs/enscribe/core/file-data-keys';
import { readFailureReason, FILE_NOT_FOUND } from '@enscribejs/enscribe/core/read-failure';
import { classifyDocType } from '@enscribejs/enscribe/interpreter/lib/classify-doc-type';
import { readConfigBool } from '@enscribejs/enscribe/interpreter/lib/config-helpers';
import { buildDocumentPipeline, renderArticleFile, renderArticleTreeFile, assembleAndNumber } from './render-document.js';
import { diagnosticsScript } from './diagnostics.js';
import { isMadeSvg } from './pdf-pictures.js';

/**
 * Walk the nav tree and map each page slug → its OUTPUT nav-path: the slugified titles of the groups
 * it sits under, then the page's own slug (`references/eHTML/export`). The home page (the first nav
 * page) maps to `''` (the dist root). The group nesting is NOT in flattenNavPages's flat list, so this
 * walks the tree directly. Group segments use slugifyPage — the same slugifier website-structuring uses
 * for page slugs (one implementation, no drift).
 *
 * @param {Array} entries - ENSCRIBE_NAV_MODEL.entries (the page / group tree)
 * @param {string} homeSlug - the first nav page's slug (it maps to the root)
 * @returns {Map<string,string>} slug → navPath ('' for home)
 */
function buildNavPaths(entries, homeSlug) {
  const map = new Map();
  const walk = (nodes, prefix) => {
    for (const e of nodes ?? []) {
      if (e?.kind === 'group') {
        const segment = slugifyPage(e.title);
        walk(e.children, segment ? [...prefix, segment] : prefix);
      }
      else if (e?.kind === 'page') map.set(e.slug, e.slug === homeSlug ? '' : [...prefix, e.slug].join('/'));
    }
  };
  walk(entries, []);
  return map;
}

/**
 * A page's slug, settled the one way (#300): the three-tier resolver (resolvePageSlug: `<meta slug>`, else
 * `<meta title>`, else the menu's title), then allocatePageSlug against the slugs the site has already given
 * out. What it says on the way (a slug normalized, a duplicate) goes to `warnings`. The build asks it for each
 * page it renders, and pageAddresses for each page it lists (#829), so the two cannot give a page two names.
 *
 * @param {object} page - a nav page (flattenNavPages)
 * @param {string} source - the page's source ('' for a page written in the main file)
 * @param {Set<string>} usedSlugs - the slugs given out so far (this call adds the page's)
 * @param {string[]} warnings
 * @returns {{ slug: string, pinned: boolean, pageTitle: string }}
 */
function settlePageSlug(page, source, usedSlugs, warnings) {
  const { slug: baseSlug, pinned, title, rawMetaSlug } = resolvePageSlug({
    source, navTitle: page.title || page.slug, src: page.src,
  });
  const pageTitle = title || page.slug;  // display title for <a> auto-labels (resolver's title else slug)
  if (pinned && rawMetaSlug && baseSlug !== rawMetaSlug) {
    warnings.push(
      `page "${page.src}": <meta slug="${rawMetaSlug}"> was normalized to "${baseSlug}" — ` +
      `author internal links to it as <a ${baseSlug}> (slugs are lowercase letters, digits, hyphens).`,
    );
  }
  // #300: a duplicate slug is said, and the build completes.
  const slug = allocatePageSlug(baseSlug, pinned, usedSlugs, (kind, s) => {
    warnings.push(
      kind === 'pinned'
        ? `duplicate pinned slug "${s}" (<meta slug>) on "${page.src}" — not renamed; links to it are ` +
          `ambiguous and won't resolve, but the build completes`
        : `duplicate page slug "${s}" — "${page.src}" disambiguated; give it a distinct ` +
          `<meta slug=…> or title so the public URL is stable`,
    );
  });
  return { slug, pinned, pageTitle };
}

/**
 * A website's menu: its master read through the document pipeline, which builds the nav model (#246). The
 * build's first step, shared with pageAddresses (#829). `given`: the files the command fetched (#761).
 * @returns {{ proc: object, file: VFile, entries: Array }}
 */
function readSiteMenu(masterSource, masterDir, given = null) {
  const proc = buildDocumentPipeline({ assetsDir: masterDir });
  const file = new VFile({ path: 'index.emd', value: masterSource, ...(given ? { data: { [ENSCRIBE_LOADED_SOURCES]: given } } : {}) });
  proc.runSync(proc.parse(masterSource), file);
  return { proc, file, entries: file.data?.[ENSCRIBE_NAV_MODEL]?.entries ?? [] };
}

/**
 * Every page of a website, read and named, and the path the build writes it at (#300; shared by #829). In the
 * menu's order, each page's source is found (a page written in the main file has none; a page whose source cannot
 * be read is `failed` and keeps its menu slug, as the build gives it an error page at that address); then its slug
 * is settled (settlePageSlug) and the nav model takes it; then the menu's groups give the paths (buildNavPaths),
 * the home page, the first, at ''. The build reads its pages through this, and pageAddresses lists them through
 * it, so the README's links to the site's pages and the built site cannot disagree. What settling a slug says is
 * handed back per page (`slugWarnings`), for the build to say where it always has.
 *
 * @returns {{ pages: Array<{ page, resolved, source, failed, slug, pinned, pageTitle, slugWarnings }>, homeSlug: string, navPathOf: Map<string,string> }}
 */
function readSitePages(entries, masterDir) {
  const usedSlugs = new Set([NOT_FOUND_SLUG]);   // #404: `not-found` is reserved for the not-found page
  const named = (page, resolved, source) => {
    const slugWarnings = [];
    const settled = settlePageSlug(page, source, usedSlugs, slugWarnings);
    page.slug = settled.slug;                      // remap the nav model → the unified slug is the page's identity
    return { page, resolved, source, failed: false, ...settled, slugWarnings };
  };
  const pages = flattenNavPages(entries).map((page) => {
    // #417: an inline `<item | Title>` page has no file: its body is in the main file; its slug derives from the nav title.
    if (page.src == null) return named(page, { sourcePath: join(masterDir, `${page.slug || 'index'}.emd`), pageDir: masterDir }, '');
    const resolved = resolvePageSource(masterDir, page.src);
    if (!resolved) return { page, resolved: null, source: null, failed: true, slugWarnings: [] };
    return named(page, resolved, readFileSync(resolved.sourcePath, 'utf8'));
  });
  const homeSlug = pages[0]?.page.slug;
  return { pages, homeSlug, navPathOf: buildNavPaths(entries, homeSlug) };
}

/**
 * Each page of a website and its path on the built site, in the menu's order, without rendering a page (#829):
 * the README's links to the site's pages are made from it. It reads the site as the build does (readSiteMenu,
 * readSitePages). The home page's path is ''.
 *
 * @param {{ masterSource: string, masterDir: string }} o
 * @returns {Array<{ slug: string, title: string, path: string }>}
 */
export function pageAddresses({ masterSource, masterDir }) {
  const { entries } = readSiteMenu(masterSource, masterDir);
  if (flattenNavPages(entries).length === 0) throw new CliError('website master has a <meta type=website> but no nav pages');
  const { pages, navPathOf } = readSitePages(entries, masterDir);
  return pages.map(({ page, pageTitle }) => ({ slug: page.slug, title: pageTitle ?? page.title ?? page.slug, path: navPathOf.get(page.slug) ?? page.slug }));
}

/**
 * Resolve a nav `<item src>` to a renderable source file — the #278 page-body model. NO
 * resolver existed before (verify-first): a bare `src="home"` pointing at the page-directory
 * `home/` (whose body is `home/index.emd`) is what makes the live copy-path throw EISDIR.
 *
 *   <src> is a directory      → <src>/index.emd   (the page-directory body)
 *   <src>.emd exists          → <src>.emd         (a flat page)
 *   <src> is itself a file    → <src>             (src already carried its extension)
 *
 * @returns {{ sourcePath: string, pageDir: string }|null} null if unresolved.
 */
export function resolvePageSource(masterDir, src) {
  const direct = join(masterDir, src);
  if (existsSync(direct) && statSync(direct).isDirectory()) {
    const idx = join(direct, 'index.emd');
    if (existsSync(idx)) return { sourcePath: idx, pageDir: direct };
    // A directory without index.emd is not itself a page body — fall through to a sibling
    // `<src>.emd` rather than failing here (so a `mybook/` chapter dir does not shadow a `mybook.emd`).
  }
  if (existsSync(`${direct}.emd`)) return { sourcePath: `${direct}.emd`, pageDir: masterDir };
  if (existsSync(direct) && statSync(direct).isFile()) return { sourcePath: direct, pageDir: dirname(direct) };
  return null;
}

/**
 * Co-located, non-source files in a page-directory (images, data) that travel with the page — e.g. a
 * `<fig src=elephant.jpg>` example image sitting beside the chapter that references it. The figure
 * handler emits `<img src="elephant.jpg">` verbatim, so the asset must ship at the page's own depth or
 * it 404s (#fig-404). Returns `{from, to}` pairs (`to` = `destPrefix` + filename). The `pageDir ===
 * masterDir` guard is deliberate: a flat page shares the master directory, and scanning that would copy
 * unrelated top-level files (built site chrome, READMEs) — only a page with its OWN subdirectory has a
 * private asset set. SINGLE AUTHORITY for "what co-located files travel with a page": the live build
 * (build-live.js) calls this with `destPrefix=`${src}/`` to copy the SAME set PER-FOLDER under the page's
 * dir (#352 — the live SPA resolves a page's `<img src>` against `<src>/`, matching the static tree).
 */
export function pageDirAssets(pageDir, masterDir, destPrefix) {
  if (pageDir === masterDir) return []; // a flat page has no private dir of its own
  const out = [];
  for (const name of readdirSync(pageDir)) {
    const full = join(pageDir, name);
    if (!statSync(full).isFile()) continue;
    if (extname(name) === '.emd') continue; // sources are rendered, not copied
    if (isMadeSvg(full)) continue; // the SVG a build made of the PDF beside it: each build makes it again (#907)
    out.push({ from: full, to: `${destPrefix}${name}` });
  }
  return out;
}

// #408: the referenced-vs-shipped audit (+ referenced-subdirectory shipping). pageDirAssets
// ships a page dir's TOP-LEVEL files; nothing verified that what a page's markup actually
// REFERENCES exists and ships — a renamed image broke silently, and a child-subdirectory
// asset (now correctly rebased by the universal src rebase) could never ship at its
// referenced path. This scan closes both: every relative src attribute in a page's content
// region either ships at its referenced dest path (so the URL-depth resolution is correct
// by construction — the file lands exactly where the reference points) or produces a
// visible build warning.
// A value that names no file: a URL (any scheme, `data:` included), an absolute path, a store `@id`,
// an in-page `#anchor`, a `?query` route.
const NOT_A_FILE = /^(?:[a-z][a-z0-9+.-]*:|\/|@|#|\?)/i;
const decodeAttr = (v) => v
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
  .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/**
 * The files a rendered page shows and links to (#408, #626; delivery-modes.md §"What travels with a
 * document"): its relative `src`s (`shown`) and relative `href`s (`linked`), each once, in page order,
 * entity-decoded, a `#…` or `?…` tail dropped; of a whole page, its body only. `<pre>`, `<code>` and `<script>` regions are left out (a
 * docs page demonstrates `src=` in escaped examples; the diagnostics recap carries JSON). `pdfs`: each shown name that is the SVG
 * of a picture in PDF, by the PDF's name the figure writes beside it (`data-enscribe-pdf`; #907, "A picture in PDF").
 * @param {string} html
 * @returns {{ shown: string[], linked: string[], pdfs: Map<string, string> }}
 */
export function pageFileNames(html) {
  // A whole page's head (its stylesheet and icon links) is the page's, not the document's: read its body.
  const page = String(html);
  const body = page.search(/<body\b/i);
  const found = { src: [], href: [] };
  const pdfs = new Map();
  let code = 0;
  for (const [tag, , close, element] of (body >= 0 ? page.slice(body) : page).matchAll(TAGS)) {
    if (element === 'pre' || element === 'code') code += close ? -1 : 1;
    if (!element || code > 0) continue;
    for (const [, attr, written] of tag.matchAll(/ (src|href)="([^"]+)"/g)) {
      const value = decodeAttr(written);
      if (NOT_A_FILE.test(value)) continue;
      const name = value.replace(/[?#].*$/, '');
      if (name && !found[attr].includes(name)) found[attr].push(name);
      const pdf = attr === 'src' ? / data-enscribe-pdf="([^"]+)"/.exec(tag)?.[1] : undefined;
      if (name && pdf) pdfs.set(name, decodeAttr(pdf).replace(/[?#].*$/, ''));
    }
  }
  return { shown: found.src, linked: found.href, pdfs };
}

const PICTURE = /\.(?:png|jpe?g|gif|svg|webp|avif)$/i;

/**
 * The mark of a page: it changes with whatever a visitor sees there (#469), so by it a change made on a page that has been
 * published anew since is known (delivery-modes.md §"An editor on a built page"). It is made from the page's content as built,
 * which holds what came from other pages and from files the page reads, and the bytes of the pictures it shows.
 * @param {string} html - the page's content
 * @param {string} baseDir - the folder its pictures are named from
 */
function markOf(html, baseDir) {
  const seen = createHash('sha256').update(html);
  const { shown, linked, pdfs } = pageFileNames(html);
  for (const name of [...shown, ...linked.filter((n) => PICTURE.test(n))]) {   // a drawing in the page shows a picture by `href`
    // A picture in PDF is shown from the SVG made of it: the PDF's bytes are its picture's (#907).
    const named = pdfs.get(name) ?? name;
    const file = [named, named.replace(/(?:%[0-9a-f]{2})+/gi, (bytes) => Buffer.from(bytes.replaceAll('%', ''), 'hex').toString())].map((n) => join(baseDir, n)).find((f) => existsSync(f));
    if (file) seen.update(name).update(readFileSync(file));
  }
  return seen.digest('base64url').slice(0, 16);
}

function auditReferencedAssets(html, baseDir, destPrefix, shipped, warnings, label) {
  const out = [];
  const { shown, pdfs } = pageFileNames(html);
  for (const src of shown) {
    const to = `${destPrefix}${src}`;
    if (shipped.has(to)) continue;
    shipped.add(to);
    // A picture in PDF (#907, "A picture in PDF"): its SVG is made where the page is placed, of the PDF, and within the
    // site, as any file the page shows is placed.
    const pdf = pdfs.get(src);
    if (pdf !== undefined) {
      let there = false;
      try { there = statSync(join(baseDir, pdf)).isFile(); } catch { /* missing */ }
      if (posix.normalize(to).startsWith('../')) warnings.push(`page "${label}": "${pdf}" is outside the site's folder — its picture is not made`);
      else if (there) out.push({ from: join(baseDir, pdf), to, pdf });
      else warnings.push(`page "${label}": referenced asset "${pdf}" not found under ${baseDir} — the emitted page will 404 its picture`);
      continue;
    }
    const from = join(baseDir, src);
    let ok = false;
    try { ok = statSync(from).isFile(); } catch { /* missing */ }
    if (ok) out.push({ from, to });
    // #408: a referenced asset that is not there is said, never a silent 404.
    else warnings.push(`page "${label}": referenced asset "${src}" not found under ${baseDir} — the emitted page will 404 it`);
  }
  return out;
}

// #295: the per-page-type composition (composeArticlePage / decorateBookPage) is retired. ONE
// shell (composeWebsiteShellPage) now frames every page — the universal head + the sticky top
// nav (the outer frame) + the page's content fragment in `.content`. The book top nav is visible
// by construction (no `replace(/<body…>/, …)` to mis-splice the bar into a CSS comment in <head>).

/**
 * Build the whole static site from a website master.
 *
 * @param {object} opts
 * @param {string} opts.masterSource - the `<meta type=website>` master .emd source
 * @param {string} opts.masterDir    - the master's directory (page srcs resolve relative to it)
 * @param {string} opts.defaultCss   - default.css text, inlined into each page
 * @param {string} [opts.siteBaseUrl] - where the site is published (#824: `--site-url`), ending in `/` (the command's
 *   siteAddress adds it); with it, and the site's assets/icon-512.png, a shared page names its picture (#727: no
 *   default address)
 * @returns {{ pages: Map<string,string>, files: Map<string,string>, editable: boolean, assets: Array<{from,to}>, warnings: string[], site: object }}
 *   pages: outputPath → HTML; editable: the author asks for an editor on the pages (#719), and files: what is written
 *   beside them for it, outputPath → text; assets: co-located files to copy; warnings: non-fatal diagnostics;
 *   site: what a one-file copy of a page carries of the site (#824): its references (each page's place and each
 *   target's), the source each page is written in, and its look (theme, light or dark).
 */
// #719 (notes/specs/delivery-modes.md, "An editor on a built page"): what the pages of a site with `<config editable />`
// load for their editor. The first three stand at the site's root; the source stands beside the page.
export const EDITOR_FILES = { engine: 'enscribe.browser.global.js', editor: 'editor-codemirror.js', styles: 'enscribe-shell.css' };
const REFERENCES_FILE = 'enscribe-references.json';
const SOURCE_FILE = 'enscribe-source.json';

/**
 * A page's source: its main file and every file it reads, by its one name, as text. The run's record names them
 * (#626). A file that could not be read is there too, with the reason in plain words: the computer's own words
 * name a folder of the author's (#574).
 * @param {object} page - the pageData entry
 * @param {object} file - the run file the page was rendered with
 * @returns {Record<string, string|{error: string}>}
 */
function sourceFiles({ source, resolved }, file) {
  const files = { [basename(resolved.sourcePath)]: source };
  for (const [name, read] of file.data[ENSCRIBE_FILES_READ] ?? []) {
    if (name in files) continue;
    if (typeof read.content === 'string') files[name] = read.content;
    else if (read.error != null) files[name] = { error: read.error };   // already plain: the one reader's words (core/read-failure.js)
    else if (read.document) {
      try { files[name] = readFileSync(join(resolved.pageDir, name), 'utf8'); } catch (err) { files[name] = { error: readFailureReason(err) }; }
    }
  }
  return files;
}

// #393/W12 — per-page head metadata (icon links, meta description, OpenGraph/Twitter cards), under the rule of #727
// (website.md, "Page head metadata"): a build puts on a page only what it made or was told of. The icons are the
// site's own files, in the assets/ folder beside its main file (the command copies that folder whole); a page links
// each one the site has, and none it does not.
const SITE_ICONS = [
  { file: 'favicon.svg', link: (href) => `<link rel="icon" href="${href}" type="image/svg+xml">` },
  { file: 'favicon.ico', link: (href) => `<link rel="icon" href="${href}" sizes="any">` },
  { file: 'apple-touch-icon.png', link: (href) => `<link rel="apple-touch-icon" href="${href}">` },
];
// The shared picture is the ONE head field that cannot be depth-relative (a crawler fetches it out of page context),
// so it needs the site's address: a page names it only when the build was told the address (`--site-url`, #824) and
// the site has the picture. There is no default address: a site not told its own names no picture.
const SHARED_PICTURE = 'icon-512.png';

/**
 * The site's own assets folder (#727): `assets/` beside the site's main file, which the command copies whole into the
 * built site, and the names of the files at its top, as written there. The one place that says where it is: the build
 * reads it for the icons and the shared picture, and the command copies the folder it names, a link as the file it
 * points to, so every name a page links is a file the built site holds. A site with no such folder has none.
 * @returns {{ dir: string|null, files: Set<string> }}
 */
function readSiteAssets(masterDir) {
  const dir = join(masterDir, 'assets');
  let kind;
  try { kind = statSync(dir); } catch {
    // Not there, or a link to nothing: a site with no assets folder has none, and a link to nothing is said (reply 22).
    let link = false;
    try { link = lstatSync(dir).isSymbolicLink(); } catch { /* not there */ }
    return { dir: null, files: new Set(), said: link ? 'assets is a link that points to nothing, so it was not copied' : null };
  }
  if (!kind.isDirectory()) return { dir: null, files: new Set(), said: 'assets is not a folder, so it was not copied' };
  let names;
  try { names = readdirSync(dir); } catch (e) { throw new CliError(`cannot read ${dir}: ${readFailureReason(e)}`); }
  const isFile = (name) => { try { return statSync(join(dir, name)).isFile(); } catch { return false; } };
  return { dir, files: new Set(names.filter(isFile)), said: null };
}

/** Escape a string for use inside an HTML double-quoted attribute value. */
function escAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** A meta-description derived from a rendered page's first prose paragraph: the first `<p>…</p>`'s
 *  text with inline tags stripped, the handful of entities the renderer emits decoded, whitespace
 *  collapsed, and truncated at a word boundary to ~155 chars. '' when the page has no paragraph — the
 *  caller then omits the description tags rather than emitting a weak one. */
function firstParagraphText(contentHtml) {
  const html = String(contentHtml);
  const edges = [...html.matchAll(TAGS)].filter((m) => m[3] === 'p');
  if (edges.length < 2) return '';
  let text = html.slice(edges[0].index + edges[0][0].length, edges[1].index)
    .replace(TAGS, '')                                         // strip inline tags (cross-reference/cite anchors, emphasis, …)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
  if (text.length > 155) text = text.slice(0, 155).replace(/\s+\S*$/, '') + '…';
  return text;
}

/** Compose the extra `<head>` tags for one page: the links to the icons the site has (`icons`, depth-relative via
 *  `up`), a meta description (omitted when empty), and OpenGraph/Twitter cards, with the shared picture only when
 *  there is one (`picture`, an absolute address, or null). Every attribute value is escaped. */
function buildHeadMeta({ up, description, ogTitle, siteName, icons, picture }) {
  const desc = escAttr(description);
  const lines = [
    ...icons.map((icon) => icon.link(`${up}assets/${icon.file}`)),
    `<meta property="og:type" content="website">`,
    `<meta property="og:site_name" content="${escAttr(siteName)}">`,
    `<meta property="og:title" content="${escAttr(ogTitle)}">`,
    ...(picture ? [`<meta property="og:image" content="${escAttr(picture)}">`] : []),
    `<meta name="twitter:card" content="summary">`,
    `<meta name="twitter:title" content="${escAttr(ogTitle)}">`,
    ...(picture ? [`<meta name="twitter:image" content="${escAttr(picture)}">`] : []),
  ];
  if (description) {
    lines.push(
      `<meta name="description" content="${desc}">`,
      `<meta property="og:description" content="${desc}">`,
      `<meta name="twitter:description" content="${desc}">`,
    );
  }
  return lines.join('\n');
}

export function buildStaticWebsite({ masterSource, masterDir, defaultCss, siteBaseUrl = null, diagnostics = null, given = null, onRun = null }) {
  // The files the command fetched for the site, by address (#944, #761): every page's run reads with them, and the
  // menu's run. `onRun(file)` is called on each run's file once it has run, before its messages are said and before a
  // page lists them: the command adds its note of what it fetched there (cli.js, readFetching).
  const givenFiles = given ? { [ENSCRIBE_LOADED_SOURCES]: given } : {};
  const warnings = [];
  // #727: the icons the site has, and its shared picture only at the address the build was told.
  const siteAssets = readSiteAssets(masterDir);
  if (siteAssets.said) warnings.push(siteAssets.said);
  const icons = SITE_ICONS.filter((icon) => siteAssets.files.has(icon.file));
  const picture = siteBaseUrl && siteAssets.files.has(SHARED_PICTURE) ? `${siteBaseUrl}assets/${SHARED_PICTURE}` : null;

  // 1. Parse the master → the S1 nav model on file.data. (Nav-model extraction, not a page render —
  //    it just needs the structuring pass; it shares the one pipeline constructor all the same.)
  const { proc: navProc, file: navFile, entries } = readSiteMenu(masterSource, masterDir, given);
  onRun?.(navFile);
  // Surface the nav-parse diagnostics — website-structuring raises real ones (a duplicate page slug,
  // a pipe-label nav-group, a zero-entry nav). They live on navFile.messages. Through the
  // diagnostics seam when the caller passed one (#402 — this loop was the seam's one pre-existing
  // ancestor, the audit's "one exception"); the legacy warnings[] account otherwise (callers and
  // tests without a collector).
  if (diagnostics) {
    diagnostics.report(navFile);
  } else {
    for (const m of navFile.messages ?? []) {
      warnings.push(m.ruleId ? `nav: ${m.ruleId}: ${m.reason}` : `nav: ${m.reason ?? m}`);
    }
  }
  const pages = flattenNavPages(entries);
  if (pages.length === 0) throw new CliError('website master has a <meta type=website> but no nav pages');

  // 2. PRE-PASS (#300/#299 slice 1): a page's SLUG is its stable identity, via the ONE three-tier
  //    resolver (resolvePageSlug — the single home in website-structuring.js, retiring this file's
  //    private META_SLUG_RE + inline title fallback): (1) `<meta slug>`, else (2) `<meta title>`,
  //    else (3) the nav menu title, through the one slugifyPage. We harvest every page up front (so
  //    an `<a {slug}>` can target ANY page), REMAP the nav model's page.slug to it (so buildNavPaths
  //    + the chrome + every link key use it uniformly), and build slug → {title, isDerived, src}.
  //    Collisions are ALWAYS-RENDER (allocatePageSlug; never a build error): a derived (tier 2/3)
  //    duplicate uniquifies + warns; a pinned `<meta slug>` duplicate is NOT renamed — it warns and
  //    its links are ambiguous (the per-link non-resolution is #299 slice 3), but the build completes.
  const pageData = [];                 // [{ page, resolved, source, slug, isBook }] in nav order
  const failedPages = [];              // #405: [{ slug, title, reason }] — each ships an error page at its address
  const pageInfo = new Map();          // slug → { title, isDerived, src }
  // Each page read and named, and its path (readSitePages, shared with pageAddresses, #829). #404: `not-found`
  // is RESERVED — the lazy not-found page emits at `not-found/index.html`, so no author page may take that slug
  // (else the framing pass would clobber the user's page with the not-found view); readSitePages seeds it, so a
  // page titled "Not Found" is uniquified to `not-found-2` etc.
  const site = readSitePages(entries, masterDir);
  // The page's OWN document class — the shared classifier (1-C from #316) over a PARSED tree, so a
  // `<meta>` inside a code EXAMPLE is correctly skipped (it is a code node, not an enscribeTag). This
  // replaces a raw-source regex that matched the first literal `type=` and could mis-read an example.
  // One parse-only proc, reused across pages (parse ignores assetsDir).
  const classifyProc = buildDocumentPipeline({});
  for (const { page, resolved, source, failed, slug, pinned, pageTitle, slugWarnings } of site.pages) {
    // #417: an inline `<item | Title>` page has NO `src` child file — it is the zero-length-splice
    // case of §Transclusion: its page content is the body authored in the master (captured by the
    // website structurer as `page.body`). Build it into an article tree that renders as a standalone
    // page; its assets resolve against the master dir. (Do NOT call resolvePageSource with an
    // undefined src — that is the #417 TypeError; the inline form is legal by construction.)
    let tree;
    let isBook = false;
    let reads = [];                   // the files its assembly read
    let assembledStrictMode = 'off';  // #460: a multi-file ARTICLE page's document-wide strict-mode (from its master's <config>)
    if (page.src == null) {
      tree = { type: 'root', children: page.body ?? [] };
    } else {
      if (failed) {
        // #405: the page cannot be read — it degrades to an ERROR PAGE AT ITS OWN ADDRESS
        // (the decision: never a silent skip, never a chrome link into a 404). The nav
        // entry keeps its structurer slug; the stub emits after the render loop.
        // The page's file is not there: the one wording, as the live site says it (principles.md; #919).
        warnings.push(`could not load "${page.src}": ${FILE_NOT_FOUND} — its address ships the failed-page view`);
        failedPages.push({ slug: page.slug, title: page.title || page.slug, reason: `could not load "${page.src}": ${FILE_NOT_FOUND}` });
        continue;
      }
      // ONE parse serves classification, the structural assembly gate (#426), and the marker-7
      // splice base below — a parse is ~50% of a full render (measured), so it is not repeated.
      const pageTree = classifyProc.parse(source);
      isBook = classifyDocType(pageTree).type === 'book';
      // #404 marker 7: interstitial master content authored after this `<item src>` (captured as
      // `page.body` by the website structurer) JOINS this page. For an ARTICLE page, splice it as
      // trailing content of ONE tree — so a figure in the interstitial numbers within this page and
      // its ids are owned by this page (the routing invariant needs the ids on a real page) — and
      // render via the tree seam. No interstitial → tree stays unset → source render, byte-identical.
      // #424/#426: an ARTICLE page whose PARSE carries src-entries (an <include>, or a structural
      // src form) ASSEMBLES into the same tree seam. The gate is STRUCTURAL (hasMasterSrcEntries on
      // the parsed tree) — a src-form inside a code fence or inline-code span is literal text and
      // never triggers assembly, so a page that TEACHES `<include src=…>` in fenced examples (the
      // Design page) renders as the plain article it is. Paths resolve page-relative.
      const needsAssembly = !isBook && hasMasterSrcEntries(pageTree);
      if (needsAssembly) {
        const assembleProc = buildDocumentPipeline({ assetsDir: resolved.pageDir });
        // #460: strict-mode is document-wide — a multi-file article page assembles HERE (not via
        // renderArticleFile, so the interstitial can splice into one tree below), so thread strict here
        // too: resolve the page-master's <config strict-mode> and, when strict, off-parse every child so
        // the register reaches them. The website has no CLI strict option — the mode is the master's
        // config alone (detectStrictMode's option is undefined). The mode rides pageData2 into the tree
        // render (renderArticleTreeFile) as ENSCRIBE_STRICT_ASSEMBLED, so resolveStrictMode records it.
        const strict = resolveAssemblyStrict(assembleProc, pageTree, undefined);
        assembledStrictMode = strict.mode;
        tree = assembleMasterDocument({
          source,
          readFile: (fp) => readFileSync(fp, 'utf8'),
          resolve: (rel) => join(resolved.pageDir, rel),
          parse: strict.parse,
          warn: (m) => warnings.push(`page "${page.src}": ${m}`),
          selfSrc: basename(resolved.sourcePath),
          onRead: (name) => reads.push(name),
        });
      }
      if (!isBook && page.body && page.body.length > 0) {
        if (!tree) tree = pageTree;    // the one parse above — the former fresh re-parse, reused
        tree.children.push(...structuredClone(page.body));   // a copy: the render changes its tree, and an editor is given the body (#719)
      }
      // #433: a BOOK page's trailing interstitial (page.body) is no longer dropped — it rides `bookTrailing`
      // (below) into assembleAndNumber for BOTH phases (Phase 1 id-harvest + Phase 2 render), splicing into
      // the LAST book-part (deepest-open-container) via spliceBookInterstitial. The article branch above
      // still splices its interstitial into the one page tree; only the insertion mechanism differs by type.
    }
    warnings.push(...slugWarnings);    // said here, after the page's own assembly, as they always were
    pageInfo.set(slug, { title: pageTitle, isDerived: !pinned, src: page.src });
    // #433: `bookTrailing` carries a book page's trailing interstitial (page.body) to both compose phases;
    // an article page already spliced its body into `tree` above, so it carries none.
    const bookTrailing = isBook && page.body && page.body.length > 0 ? page.body : undefined;
    pageData.push({ page, resolved, source, tree, slug, isBook, bookTrailing, reads, assembledStrictMode });
  }
  // #405: an all-pages-failed site still BUILDS — shell + a failed-page stub per nav entry +
  // the loud summary (never a crash, never empty silence). Only a genuinely empty nav —
  // nothing resolvable AND nothing that failed — is a hard authoring error.
  if (pageData.length === 0 && failedPages.length === 0) throw new CliError('website master <nav> has no resolvable pages');

  // 3. Output location mirrors the nav TREE (slice 1): group segments (slugified group titles) + the
  //    page's slug; home (the first nav page) → the dist root. Now keyed on meta-slugs (remapped above).
  const homeSlug = site.homeSlug;
  const masterTitle = extractDocumentTitle(masterSource) || 'Enscribe';
  const navPathOf = site.navPathOf;

  // Links are PRETTY trailing-slash path URLs, RELATIVE to the current page's depth. Two link layers:
  //   - the chrome's `?page=slug` (live-SPA router form) → the target's `<navPath>/` (staticize, PASS 2);
  //   - an authored `<a {slug}>` internal link, the <a> handler's `<a data-page-slug="X">` marker
  //     → the target's `<navPath>/`, auto-labelled with the target's TITLE when the link has no text
  //     (makePageLinkResolver, injected on file.data per page in PHASE 2 — the engine resolves the marker
  //     IN-TREE at render time via resolvePageSlugLinksInTree, so a nested-element/link label is walked
  //     structurally, never regex-captured, and no HTML is re-parsed: 1-G / #318).
  // ALWAYS-RENDERS (1-G / 2-C, the always-render decision): a `<a {slug}>` to a missing page DEGRADES —
  // the label text stays, the live href is dropped, and the `xref-error` marker class flags it — and the
  // build COMPLETES with a warning, never a thrown build. A link to a DERIVED (un-pinned) slug warns.

  // The depth-relative path from a page at `outPath` up to a target slug's pretty URL. Shared by the
  // `?page=` chrome rewrite (staticize) and the `<a {slug}>` resolver, so the dist-root walk has one home.
  const relToFor = (outPath) => {
    const up = '../'.repeat((outPath.match(/\//g) || []).length);
    return (slug) => { const np = navPathOf.get(slug); return np === '' ? (up || './') : `${up}${np}/`; };
  };

  // Build the authored `<a {slug}>` internal-link resolver for a page rendered at `outPath` (#318). It is
  // INJECTED on the page's file.data (ENSCRIBE_PAGE_LINK_RESOLVER) and the engine runs it over the in-memory
  // hast `<a data-page-slug>` markers at render time — no post-serialize re-parse. A resolvable slug → its
  // depth-relative URL (+ the target's title when the authored label is empty); a missing slug → DEGRADE
  // (the engine drops the href + flags `xref-error`, the label stays); a derived (un-pinned) slug → warn.
  // `<a page#place>` (spec-internal-links.md, "A link to a place"): the page's URL with `#place` after it, or the
  // chapter page of a book that holds the place; the engine says a place the page does not hold.
  const makePageLinkResolver = (outPath, currentSlug) => {
    const relTo = relToFor(outPath);
    return (slug, { empty, place = null }) => {
      if (!navPathOf.has(slug)) {
        warnings.push(`"${currentSlug}": <a ${slug}> → no page has slug "${slug}" — link rendered inert (always-renders)`);
        return { broken: true, label: empty ? slug : undefined };
      }
      const info = pageInfo.get(slug);
      if (info?.isDerived) {
        warnings.push(
          `"${currentSlug}": <a ${slug}> resolves to a DERIVED slug (from "${info.src}"'s title) — pin ` +
          `<meta slug="${slug}"> there so a title rename does not silently break the link`,
        );
      }
      const owner = place != null ? ownerOfPlace(sitePlacesOf(places), place, slug) : undefined;
      const href = place == null ? relTo(slug)
        : owner != null && owner !== slug ? crossPageHref(outPath)(owner, place) : `${relTo(slug)}#${place}`;
      return { href, label: empty ? (info?.title ?? slug) : undefined };
    };
  };

  // The chrome's `?page=slug` router links → depth-relative pretty URLs (PASS 2, on the composed page).
  // Only a link that begins with the route is one (routesToAddresses).
  const staticize = (html, outPath) => {
    const relTo = relToFor(outPath);
    return routesToAddresses(html, (slug, stem) => (navPathOf.has(slug) ? `${relTo(slug)}${stem ? `${stem}.html` : ''}` : null));
  };

  // 4. The top bar (cross-site nav) is built once; its `?page=` links are relativized PER PAGE below.
  //    #456: the opt-in left site sidebar (`<config sidebar>` on the master, default OFF) is now built on
  //    the STATIC site too — parity with the LIVE website (browser.js mountLiveWebsite), which read the
  //    same key. Built once here (its `?page=` links are relativized per page by `staticize` on the whole
  //    framed page, like the top bar) and threaded into composeWebsiteShellPage. The BOOK pages keep their
  //    own chapter rail inside the book body fragment (untouched); the site sidebar is the cross-page nav
  //    tree, the top bar's opt-in second surface.
  const siteConfig = navFile.data?.[ENSCRIBE_CONFIG] ?? null;
  const siteSidebar = readConfigBool(siteConfig, 'sidebar', false) ? buildWebsiteSidebar(entries) : '';
  // #719: the author asks for an editor on the pages.
  const editable = readConfigBool(siteConfig, 'editable', false);
  const pageMap = new Map();
  const assets = [];
  const shippedAssetDests = new Set(); // #408: dedupe referenced-asset shipping across pages

  // #405 (surface parity): the live top bar renders `<meta icon>`; the static build discarded
  //   it. Read it from the parsed nav master, ship the file, and render it PER PAGE with the
  //   same depth-relative `up` treatment the favicon links get (the topBar's `?page=` hrefs are
  //   already relativized per page by staticize — the icon src needs the same, so the once-built
  //   bar becomes a per-page build; buildWebsiteTopBar is a cheap string join).
  const masterMeta = (navProc.parse(masterSource).children ?? []).find((n) => n?.type === 'enscribeTag' && n.tagname === 'meta');
  const brandClasses = masterMeta?.classes ?? [];   // #829: the <meta>'s classes go on the brand (`.logo`)
  const brandIconRel = (() => {
    const icon = masterMeta?.kwargs?.icon ?? null;
    if (!icon || /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(icon)) return icon; // URL/absolute: use verbatim, ship nothing
    try {
      if (statSync(join(masterDir, icon)).isFile()) { assets.push({ from: join(masterDir, icon), to: icon }); return icon; }
    } catch { /* missing */ }
    // #405: a missing icon is said; the top bar renders without it.
    warnings.push(`<meta icon="${icon}"> not found under ${masterDir} — the top bar renders without it`);
    return null;
  })();
  // #392 chrome corner: the GitHub mark (`<config repo=…>` on the master) and the gear; before them the one control, on
  // a page that has an editor (#719).
  const repoUrl = navFile.data?.[ENSCRIBE_CONFIG]?.get?.('repo') ?? null;
  // #431: the site's document-tier light/dark DEFAULT — `<config theme-variant=…>` on the website
  // MASTER, read the SAME site-wide way as repo/editable/icon above (a website's chrome config is the
  // master's, uniform across every page — NOT per-page-document, which would flip appearance jarringly
  // between pages of one site). Passed to composeWebsiteShellPage in the framing pass, which stamps
  // data-theme-variant on <html> for light/dark and nothing otherwise (auto/absent → follow the OS).
  const themeVariant = navFile.data?.[ENSCRIBE_CONFIG]?.get?.('theme-variant') ?? null;
  // #452: the site's document-tier token THEME — `<config theme=…>` on the website MASTER, read the SAME
  // site-wide way as theme-variant above (a website's look is the master's, uniform across every page). The
  // compiler injects a theme only when a PAGE carries its own `<config theme>`; the MASTER theme reached no
  // page. Inject the master theme's tokens into every page's universal head (composeWebsiteShellPage), so a
  // `<config theme=tufte>` master themes the whole site. Unknown/absent → '' → head byte-unchanged. A page's
  // own `<config theme>` still renders in its content and overrides locally (the same page-local escape the
  // per-page pipeline already gives).
  const siteTheme = navFile.data?.[ENSCRIBE_CONFIG]?.get?.('theme');
  const siteThemeCss = KNOWN_THEMES.has(siteTheme) ? getThemeCss(siteTheme) : '';
  // #430: the settings gear joins the corner (reader tier — always available on a static website page;
  // the SETTINGS_PANEL_JS inline script wires it). The document tier is the editor's to put in. With the gear always
  // present, the corner renders even on a repo-less site (the empty-corner case retires).
  const topBarFor = (up, hasEditor) => buildWebsiteTopBar(
    { title: masterTitle, icon: brandIconRel ? (/^(?:[a-z][a-z0-9+.-]*:)/i.test(brandIconRel) ? brandIconRel : `${up}${brandIconRel}`) : null, firstSlug: homeSlug, classes: brandClasses }, entries, buildShellActions({ repoUrl, settings: true, modes: hasEditor }));


  // ── #300 slice 2: COMPOSITION model. Number each page in its OWN native scope, harvest its cross-reference
  //    registry, MERGE into one SITE registry, then render each page natively and resolve cross-page cross-references
  //    against the merge. NOTHING is flattened: a book keeps book numbering (a figure is "3.2"), an article
  //    keeps article numbering; an <xref @id> across pages reads the target's NATIVE number + links to the
  //    page (or book chapter-page) it renders on. (Replaces the per-page-ISOLATED render that bypassed the
  //    site registry — the #300 regression. The live SPA's old page-scope flatten is gone too — #320 — so
  //    both surfaces share this one composition core.)
  const destPrefixOf = (slug) => { const np = navPathOf.get(slug) ?? slug; return np === '' ? '' : `${np}/`; };

  // PHASE 1 (website.md) — number every page natively, harvest, MERGE into one site cross-reference registry, and
  // build the read-through SEED Phase 2 consumes. The composition is the BROWSER-PURE core
  // (master-document/compose-site.js, the live #300 step 1, #324) — this static build is now just one caller
  // of it; a later live caller is the other. The static side injects its readFileSync-based assembleAndNumber
  // + document pipeline (the live side will inject fetch-based ones) and keeps the static URL scheme via
  // destPrefixOf. Returned maps: idToOwner + ownerToUrl resolve a cross-page href; bookFnameOwner is the
  // per-chapter-page "current owner" in Phase 2; seedRegistry() seeds each render's read-through over the merge;
  // linkedPlaces gives each page the places the site's links name on it (#915).
  const { siteHarvest, idToOwner, ownerToUrl, bookFnameOwner, places, linkedPlaces, seedRegistry } = composeSiteRegistry({
    pages: pageData,
    destPrefixOf,
    buildPipeline: buildDocumentPipeline,
    assembleAndNumber,
    warn: (m) => warnings.push(m),
  });

  // #404 routing invariant: a cross-page cross-reference whose owner page is not among the emitted pages routes to
  // the graceful NOT-FOUND view — never the old silent bare `#anchor` (point 3). `needsNotFound` triggers
  // the lazy emission of one `not-found/` page after the render loop (so a healthy site — every owner
  // emitted — is byte-identical, no not-found page written). The URL is a pure function of ownership +
  // slug (point 2), so it is computed here without consulting the emitted output.
  let needsNotFound = false;
  const upFrom = (outPath) => '../'.repeat((outPath.match(/\//g) || []).length);
  // Static cross-page href resolver: ownerKey → its file, RELATIVE to the page being rendered. (LIVE keeps
  // `?page=owner#anchor` via rewriteCrossPageHrefs's default — the scheme differs by design; see hrefFor.)
  const crossPageHref = (currentOutPath) => (owner, anchor) => {
    const target = ownerToUrl.get(owner);
    if (target == null) {
      // The owner's page is not in the emitted set (a page that failed to number/render, or an internal
      // owner-map inconsistency). Route to the not-found view + warn — never a silent dead `#anchor`.
      needsNotFound = true;
      warnings.push(
        `cross-page reference to "#${anchor}" — its owning page was not emitted; the link routes to the ` +
        `not-found page. This usually means that page failed to build (see its warning).`,
      );
      return `${upFrom(currentOutPath)}${NOT_FOUND_SLUG}/`;
    }
    return `${upFrom(currentOutPath)}${target}#${anchor}`;
  };

  // PHASE 2 — render each page NATIVELY (book/article scope intact) with the read-through pre-seeded, then
  // rewrite OUTBOUND cross-page cross-reference hrefs to the owning page's file. (Per-page render options stay at the
  // library default dslMode 'skip'; the page shell delivers the diagram runtime — #298.)
  const rendered = [];                 // [{ outPath, slug, title, content, editor } | { outPath, slug, page }]
  const files = new Map();             // #719: what is written beside the pages for their editors
  const publishSource = (data, sources, more) => {
    files.set(`${destPrefixOf(data.slug)}${SOURCE_FILE}`, JSON.stringify({ main: basename(data.resolved.sourcePath), files: sources, ...more }));
  };
  for (const data of pageData) {
    const { page, resolved, source, tree, slug, isBook, bookTrailing, reads, assembledStrictMode } = data;
    const destPrefix = destPrefixOf(slug);
    const colocatedAssets = pageDirAssets(resolved.pageDir, masterDir, destPrefix);
    for (const a of colocatedAssets) shippedAssetDests.add(a.to); // seed BEFORE the audit (no dup ships)
    try {
      if (isBook) {
        // Re-number with the read-through seeded so the book's OUTBOUND cross-page cross-references resolve to native
        // numbers (the assembler warnings were already collected in Phase 1, so suppress them here). The
        // authored `<a {slug}>` resolver (#318) rides the SAME file.data: the engine resolves the markers
        // in-tree as publishBookPageBodies stringifies each chapter. Every chapter page sits at the book's
        // `${destPrefix}…` depth (a flat filename, no sub-dir), so ONE resolver — built at that depth —
        // serves them all; the within-book scheme + warnings match the per-page form this replaced.
        const { numbered, file, proc } = assembleAndNumber({
          source, sourcePath: resolved.sourcePath, masterDir: resolved.pageDir,
          // #405: the dead sink dies — Phase-2 assembler warnings ride the book's own vfile
          // like every other producer (#402). Phase 1 collected the site-scoped copies; these
          // carry the per-book provenance the seam's summary and recap group by.
          pipeOpts: { assetsDir: resolved.pageDir },
          fileData: { ...seedRegistry(), [ENSCRIBE_PAGE_LINK_RESOLVER]: makePageLinkResolver(`${destPrefix}index.html`, slug), [ENSCRIBE_SITE_PLACES]: sitePlacesOf(places, slug), [ENSCRIBE_LISTED_ADDRESSES]: new Set(linkedPlaces.get(slug)), ...givenFiles },
          trailingBody: bookTrailing,   // #433: splice the trailing interstitial into the last chapter (same as Phase 1)
        });
        // #405 (#403's unowned-anchor row for website books): routing diagnostics reach the stream.
        const addresses = new Map();
        const bookBodies = publishBookPageBodies({ numbered, file, proc, addresses,
          onUnowned: (anchor, owner) => file.message(`anchor "${anchor}" has no owning chapter — routed to ${owner}`, undefined, 'routing:unowned-anchor') });
        // #405: the book's message stream reaches BOTH seam channels (it was dropped whole
        // before): the terminal per-document report, and the embedded recap on every chapter
        // page — any chapter is an entry point, mirroring the standalone separate-pages build.
        onRun?.(file);
        diagnostics?.report(file);
        const bookRecap = diagnosticsScript(file.messages);
        // A chapter can be edited when the file it is written in is a chapter's, and is there (#719). The book's source
        // is published for those: a book written wholly in its main file keeps it.
        const sources = editable ? sourceFiles(data, file) : {};
        const canEdit = (stem) => typeof sources[fileOfChapter(addresses, stem)] === 'string';
        if ([...addresses.values()].some(canEdit)) publishSource(data, sources, { trailing: bookTrailing, chapters: [...addresses] });
        for (const [fname, entry] of bookBodies) {
          const outPath = `${destPrefix}${fname}`;
          if (entry.page != null) {
            rendered.push({ outPath, slug, page: entry.page });   // cover-OFF redirect — hosted as-is
          } else {
            // WITHIN-book cross-chapter hrefs are already `chapter.html#id` (publishBookPageBodies), so only
            // OUTBOUND cross-page cross-references (still bare `#anchor`) rewrite; pass this chapter-page's own owner key
            // so its OWN anchors stay intra-page. (Authored `<a {slug}>` links were already resolved in-tree
            // during the stringify above — #318.)
            const body = rewriteCrossPageHrefs(entry.body, bookFnameOwner.get(outPath), {
              ownerOf: siteOwnerOf({ idToOwner, site: sitePlacesOf(places, slug) }, file.data[ENSCRIBE_PLACES]), hrefFor: crossPageHref(outPath),
            });
            // A book chapter's static file is `<stem>.html` (its cover is `index.html`).
            const chapterStem = fname === 'index.html' ? null : fname.replace(/\.html$/, '');
            const editor = canEdit(chapterStem) ? { slug, chapter: chapterStem, mark: markOf(body, resolved.pageDir) } : null;
            rendered.push({ outPath, slug, title: entry.title, content: body + bookRecap, editor });
            assets.push(...auditReferencedAssets(body, resolved.pageDir, destPrefix, shippedAssetDests, warnings, slug));
          }
        }
      } else {
        const outPath = `${destPrefix}index.html`;
        // Pass the read-through via the {value,data} VFile-like source (#133 form) so article numbering +
        // xref-resolution see the merged site registry for cross-page targets.
        // #296: this fragment is hosted in the universal shell, whose head already links the document
        // fonts + KaTeX (HEAD_ASSET_LINKS via composeWebsiteShellPage, PASS 2 below — the single source).
        // Skip the fragment's own font/KaTeX injection so each asset is linked ONCE, in the head. (The
        // STANDALONE single-article build is a separate call site (cli.js) and is unaffected — it keeps
        // embed:true → inline self-contained assets.)
        // Authored `<a {slug}>` links resolve in-tree during this render — the resolver rides file.data
        // alongside the read-through seed (#318); the bare-`#anchor` cross-page cross-references rewrite after (a
        // disjoint href set — slug links carry a path URL, never `href="#…"` — so the order is immaterial).
        // #402: each page renders on its own vfile (path = the page's source file), reported
        // through the seam as it completes — channel 1's per-document granularity. #415: the
        // page's own diagnostics ride the page as its recap script ('' when clean).
        // #417: an inline `<item | Title>` page renders its pre-parsed body TREE (no source file)
        // via renderArticleTreeFile — also a vfile, so it reaches the SAME seam (reported + recapped)
        // exactly like an external page; an external page renders its source.
        const pageData2 = {
          ...seedRegistry(),
          ...givenFiles,
          [ENSCRIBE_PAGE_LINK_RESOLVER]: makePageLinkResolver(outPath, slug),
          [ENSCRIBE_SITE_PLACES]: sitePlacesOf(places, slug),   // every page's places: a link to a place is checked against them (a.js)
          [ENSCRIBE_LISTED_ADDRESSES]: new Set(linkedPlaces.get(slug)),   // the places the site's links name here (#915)
          // #626: the run's record of what it read begins with what its assembly read.
          [ENSCRIBE_FILES_READ]: new Map(reads.map((name) => [name, { document: true }])),
          // #460: a strict multi-file article page was off-parsed at assembly (above) — record the mode so
          // resolveStrictMode keeps the lint + recursive sub-parses consistent without reparsing.
          ...(assembledStrictMode !== 'off' ? { [ENSCRIBE_STRICT_ASSEMBLED]: assembledStrictMode } : {}),
        };
        const renderOpts = { assetsDir: resolved.pageDir, documentFontsCss: 'skip', katexCss: 'skip' };
        const pageFile = tree
          ? renderArticleTreeFile(tree, renderOpts, pageData2, page.src != null ? resolved.sourcePath : undefined)
          : renderArticleFile({ value: source, path: resolved.sourcePath, data: pageData2 }, renderOpts);
        onRun?.(pageFile);
        diagnostics?.report(pageFile);
        const content = rewriteCrossPageHrefs(String(pageFile), slug, {
          ownerOf: siteOwnerOf({ idToOwner, site: sitePlacesOf(places, slug) }, pageFile.data[ENSCRIBE_PLACES]), hrefFor: crossPageHref(outPath),
        });
        // A page written in the website's main file has no source of its own to show (#719).
        const editor = editable && page.src != null ? { slug, chapter: null, mark: markOf(content, resolved.pageDir) } : null;
        if (editor) publishSource(data, sourceFiles(data, pageFile), { trailing: page.body?.length ? page.body : undefined });
        rendered.push({ outPath, slug, title: page.title, content: content + diagnosticsScript(pageFile.messages), editor });
        assets.push(...auditReferencedAssets(content, resolved.pageDir, destPrefix, shippedAssetDests, warnings, slug));
      }
    } catch (err) {
      // #405: a page that fails to parse/render degrades the same way — error page at its address.
      warnings.push(`page "${slug}" failed to render: ${err.message} — its address ships the failed-page view`);
      failedPages.push({ slug, title: page.title || slug, reason: err.message });
      continue;
    }
    assets.push(...colocatedAssets);
  }

  // #404 routing invariant, point 3 (lazy emission): if any cross-page cross-reference routed to the not-found view,
  // emit ONE `not-found/` page so that route resolves to a real, explicable landing — the same view the
  // live `?page=` router already renders (notFoundViewHtml, single-sourced). Added to `rendered` BEFORE
  // the framing pass, so it is framed in the universal shell like any other page. A healthy site (every
  // owner emitted) never sets the flag → no not-found page → byte-identical output.
  if (needsNotFound) {
    const outPath = `${NOT_FOUND_SLUG}/index.html`;
    rendered.push({
      outPath, slug: NOT_FOUND_SLUG, title: 'Page not found',
      content: notFoundViewHtml('this page', upFrom(outPath)),   // homeHref → the site root (serves home)
    });
  }

  // #405: every failed page ships the failed-page view AT ITS OWN ADDRESS (pageErrorViewHtml,
  // single-sourced with the live SPA's view) — the chrome's link to it lands on a real,
  // explicable page, so the routing invariant holds THROUGH the failure. Emitted before the
  // framing pass: the stub wears the universal shell like any page. A site whose every page
  // failed still emits its shell + stubs + a loud summary — never a crash, never empty silence.
  for (const f of failedPages) {
    const outPath = `${destPrefixOf(f.slug)}index.html`;
    rendered.push({
      outPath, slug: f.slug, title: f.title,
      content: pageErrorViewHtml(f.slug, f.reason, upFrom(outPath)),
    });
  }
  if (failedPages.length > 0) {
    // #405: the count of failed pages, each shipped as the failed-page view.
    warnings.push(`${failedPages.length} of ${pageData.length + failedPages.length} pages failed — each ships the failed-page view at its address`);
  }

  // FRAMING PASS — frame each rendered fragment in the universal shell, with the runtime of the diagrams
  // the page itself holds (#298, #717), then staticize its `?page=` chrome links for the page's depth. (The
  // authored `<a {slug}>` content links were already resolved per fragment in PHASE 2.)
  for (const { outPath, slug, title, content, page, editor } of rendered) {
    // A redirect stub (cover-OFF book root) is hosted as-is — no shell, no head, no CTA.
    if (page != null) { pageMap.set(outPath, staticize(page, outPath)); continue; }
    // #393/W12 — the per-page head: the `<title>` suffixed with the site name (the home page stays the
    // bare site name, not "Home — Enscribe"), a meta description from the page's first paragraph, favicon
    // links to the icons the site has (depth-relative to site/assets/), and OpenGraph/Twitter cards (#727).
    const up = '../'.repeat((outPath.match(/\//g) || []).length);
    const pageTitle = slug === homeSlug || title === masterTitle ? masterTitle : `${title} — ${masterTitle}`;
    const headMeta = buildHeadMeta({
      up, description: firstParagraphText(content), ogTitle: pageTitle, siteName: masterTitle, icons, picture,
    });
    const html = composeWebsiteShellPage({
      defaultCss, title: pageTitle, topBar: topBarFor(up, !!editor), content, headMeta,
      dslHead: buildWebsiteDslHead(collectDslNames(content)),
      pageEditor: editor && {
        ...editor, up, variant: themeVariant,
        files: { engine: `${up}${EDITOR_FILES.engine}`, editor: `${up}${EDITOR_FILES.editor}`, styles: `${up}${EDITOR_FILES.styles}`, source: SOURCE_FILE, references: `${up}${REFERENCES_FILE}` },
      },
      themeVariant, sidebar: siteSidebar,
      themeCss: siteThemeCss,
    });
    pageMap.set(outPath, staticize(html, outPath));
  }

  // A broken `<a {slug}>` does NOT fail the build (always-renders, #289 → the always-render decision):
  // PHASE 2's resolveSlugLinks already degraded each one to an inert `xref-error` marker and pushed a
  // warning. The build completes; the warnings surface on the CLI (cli.js prints the returned `warnings`).
  // What a page refers to in the others, and where each stands: what an editor needs of the rest of the site (#719), and
  // a one-file copy of a page (#824), with the source each page is written in (none for one written in the main file)
  // and the site's look.
  const references = {
    pages: Object.fromEntries([...pageInfo].map(([slug, { title, isDerived }]) => [slug, { title, isDerived, address: destPrefixOf(slug) }])),
    targets: Object.fromEntries([...idToOwner].map(([anchor, owner]) => [anchor, { owner, ...siteHarvest.get(anchor) }])),
    // Each page's places, each → the owner it renders on (spec-internal-links.md, "A link to a place").
    places: Object.fromEntries([...places].map(([slug, held]) => [slug, Object.fromEntries(held)])),
    // The places the site's links name on each page, which it keeps with its heading signs off (#915).
    linked: Object.fromEntries([...linkedPlaces].map(([slug, spellings]) => [slug, [...spellings]])),
  };
  if (files.size > 0) files.set(REFERENCES_FILE, JSON.stringify(references));
  const sourceOf = new Map(pageData.map((d) => [d.slug, d.page?.src != null ? d.resolved?.sourcePath ?? null : null]));
  const look = { theme: KNOWN_THEMES.has(siteTheme) ? siteTheme : null, variant: themeVariant };
  return { pages: pageMap, files, editable: files.size > 0, assets, siteAssets: siteAssets.dir, warnings, site: { references, sourceOf, look } };
}
