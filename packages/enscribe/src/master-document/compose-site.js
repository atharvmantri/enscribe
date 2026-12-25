// The browser-pure website COMPOSITION core (the live #300, step 1 — #324).
//
// This is `notes/specs/website.md` Phase 1, lifted verbatim out of the CLI's static-website.js so BOTH
// surfaces compose a site the same way: number each page in its OWN native scope (an article as an
// article via the pipeline; a book as a book via the injected assembleAndNumber + prepareBook), harvest
// each page's cross-reference registry, and MERGE every anchor into ONE site registry
// `anchor → { native number, owner, title, type }`. It returns those merge maps plus the
// makeReadThroughRegistry SEED that Phase 2 pre-seeds per page (own numbering shadows; a cross-page
// anchor reads through to the merge for its target's NATIVE number). NOTHING is flattened.
//
// BROWSER-PURE BY CONSTRUCTION (the point of the extraction — a guard locks it; see
// test/compose-site-browser-pure.test.js). It imports **no `node:*`**: the two environment bindings are
// INJECTED, not imported —
//   • `assembleAndNumber` — assemble a book master's `<chapter src>` children + number it. This is the ONE
//     I/O-bearing step (it reads child sources): the static caller passes its readFileSync-based
//     `render-document.js` one; a later live caller passes a fetch-based one (browser.js already
//     fetch-assembles a multi-file book). Injecting it keeps the Node fs out of this module AND avoids a
//     second copy of the assemble+number logic (§2).
//   • `buildPipeline(pipeOpts) → proc` — the engine constructor, supplied by the caller (the static side's
//     buildDocumentPipeline; the live side's configured pipeline). Pure (no I/O), injected so this module
//     stays decoupled from the engine entry and its import graph stays a small, walkable, browser-pure set.
// The article branch needs no I/O (its source is in hand), so the core owns it outright.
//
// Sibling to live-website.js / publish-pages.js (browser-pure by design); the static-website.js Node/fs +
// dir-per-page WRITE side stays in the CLI. The URL scheme is the caller's `destPrefixOf` hook — the one
// legitimate output difference between static (`.html` paths) and live (`?page=` routes), per website.md.

import { VFile } from 'vfile';
import { prepareBook } from './publish-pages.js';
import { harvestXrefRegistry } from '../interpreter/lib/xref-registry.js';
import { makeReadThroughRegistry } from '../core/registry.js';
import { ENSCRIBE_LINKED_PLACES, ENSCRIBE_REGISTRY } from '../core/file-data-keys.js';
import { pageOfOwner, siteOwnerOf, sitePlacesOf } from './cross-page-links.js';
import { placesOfRun } from '../interpreter/lib/places.js';

/**
 * Number every page in its native scope, harvest, and merge into one site cross-reference registry; build the
 * read-through seed Phase 2 consumes. (website.md "Phase 1 — number natively, harvest, merge.")
 *
 * @param {object} o
 * @param {Array<{ resolved: { sourcePath: string, pageDir: string }, source: string, slug: string, isBook: boolean }>} o.pages
 *   the resolved pages, in nav order. `resolved.sourcePath`/`pageDir` are opaque to this module (a filesystem
 *   path statically, a fetch key/URL live) — passed through to the pipeline (assetsDir / VFile path) and the
 *   injected assembleAndNumber.
 * @param {(slug: string) => string} o.destPrefixOf  the URL-scheme hook: slug → its output dir prefix
 *   (`''` for the home page). The owner→URL map is built from it; the scheme is the caller's (static vs live).
 * @param {(pipeOpts: object) => { parse: Function, runSync: Function }} o.buildPipeline  the engine constructor.
 * @param {(args: { source: string, sourcePath: string, masterDir: string, warn: Function, pipeOpts: object })
 *   => { numbered: object, file: object }} o.assembleAndNumber  the injected book assemble+number (the I/O step).
 * @param {(message: string) => void} o.warn  diagnostic sink (the static build collects these into `warnings`).
 * @returns {{ siteHarvest: Map, idToOwner: Map, ownerToUrl: Map, bookFnameOwner: Map, places: object, linkedPlaces: Map, seedRegistry: () => object }}
 *   siteHarvest: anchor → { number(native), title, type } (backs the read-through, the cross-reference TEXT);
 *   idToOwner: anchor → ownerKey (the page/chapter-page that OWNS it, for the href);
 *   ownerToUrl: ownerKey → site-relative URL; bookFnameOwner: a chapter-page outPath → its ownerKey;
 *   places: a page's slug → its places (spec-internal-links.md, "A link to a place"; cross-page-links.js sitePlacesOf), each
 *   → the owner it renders on and its kind, learned from the run that numbers the page, so no page is read again;
 *   linkedPlaces: a page's slug → the places the site's links name on it (linkedOn; #915);
 *   seedRegistry: () => fresh VFile.data seeding a read-through over the merged registry (one per render).
 */
export function composeSiteRegistry({ pages, destPrefixOf, buildPipeline, assembleAndNumber, warn }) {
  const siteHarvest = new Map();
  const idToOwner = new Map();
  const ownerToUrl = new Map();
  const bookFnameOwner = new Map();
  const pagePlaces = new Map();   // a page's slug → its places, each → { owner it renders on, kind }
  const pageLinks = new Map();    // a page's slug → the places its links name, by the page each names (#915)

  // #403 (deferred row, landed here): cross-page duplicate-anchor detection at the ONE point
  // every site anchor flows through — the merge itself (the one-sink policy's site-scale
  // analogue: detect at the choke point, one sink, zero per-branch wiring). Later page in nav
  // order still wins site-wide (last-wins so documents fully render — Ariel's #403 policy),
  // but the eviction is now accounted for with per-page provenance on both surfaces (static:
  // the build warnings; live: the console).
  const mergeAnchor = (anchor, entry, owner, sourcePath) => {
    const prev = idToOwner.get(anchor);
    if (prev != null && prev !== owner) {
      warn(`site-registry: duplicate anchor "${anchor}" — "${owner}" (${sourcePath}) overrides "${prev}"; cross-references between pages now resolve to the later page (site-registry:duplicate-anchor)`);
    }
    siteHarvest.set(anchor, entry);
    idToOwner.set(anchor, owner);
  };

  for (const { resolved, source, tree, slug, isBook, bookTrailing } of pages) {
    const destPrefix = destPrefixOf(slug);
    try {
      if (isBook) {
        // #433: thread the book page's TRAILING interstitial (marker-7 body) into the assemble+number so
        // its ids are HARVESTED here in Phase 1 (a cross-page <xref> into the interstitial resolves) — the
        // same body Phase 2 splices to render. Both phases assemble fresh + clone the body (assembleAndNumber
        // → spliceBookInterstitial), so the two agree without sharing mutated nodes.
        const { numbered, file } = assembleAndNumber({
          source, sourcePath: resolved.sourcePath, masterDir: resolved.pageDir,
          warn: (m) => warn(`page "${slug}": ${m}`), pipeOpts: { assetsDir: resolved.pageDir },
          trailingBody: bookTrailing,
        });
        // prepareBook assigns chapter <book-part> ids + harvests + maps chapter-id → its `<stem>.html`,
        // WITHOUT rendering. Tag every anchor with the CHAPTER-PAGE it renders on, not one book slug.
        const { registry: harvest, idToUrl } = prepareBook(numbered, file);
        for (const [anchor, e] of harvest) {
          const fname = e.chapter != null ? idToUrl.get(e.chapter) : null;
          const owner = `${slug}::${fname ?? 'index.html'}`;
          mergeAnchor(anchor, { number: e.number, title: e.title, type: e.type }, owner, resolved.sourcePath);
          ownerToUrl.set(owner, `${destPrefix}${fname ?? 'index.html'}`);
          if (fname) bookFnameOwner.set(`${destPrefix}${fname}`, owner);
        }
        // Each place renders on its chapter's page; a place outside every chapter, on the cover.
        const held = new Map();
        for (const [chapter, places] of placesOfRun(file) ?? []) {
          const fname = (chapter != null ? idToUrl.get(chapter) : null) ?? 'index.html';
          const owner = `${slug}::${fname}`;
          ownerToUrl.set(owner, `${destPrefix}${fname}`);
          for (const [place, kind] of places) if (!held.has(place)) held.set(place, { owner, kind });
        }
        pagePlaces.set(slug, held);
        pageLinks.set(slug, file.data?.[ENSCRIBE_LINKED_PLACES]);
      } else {
        const proc = buildPipeline({ assetsDir: resolved.pageDir });
        const file = new VFile({ path: resolved.sourcePath });
        // #417: an inline `<item | Title>` page carries a pre-parsed body tree (no source file); a
        // normal external page carries source. Either numbers natively in its own article scope — the
        // composition MODEL (number-per-page, merge, never flatten) is unchanged, only the input shape.
        // #428: number a CLONE of a pre-built tree, never the shared object. `runSync` mutates the tree in
        // place and the pipeline transforms are NOT idempotent (numbering, id registration, apparatus
        // harvest all fire on structure), so a tree shared with Phase 2's render would be double-transformed
        // — the latent defect #426's regression rode on (a tree-seam page manufactured 9 spurious error
        // boxes). This realizes website.md's "fresh tree per phase" invariant for the pre-built-tree seam
        // (inline #417 / interstitial #404 marker 7 / assembled #424): a SOURCE page re-parses fresh in each
        // phase and is immune for free; a TREE page has no source to re-parse and no children to re-assemble,
        // so Phase 1 clones and hands Phase 2 the pristine original. structuredClone is a faithful mdast copy
        // (plain data, no functions) and ~10× cheaper than the re-parse it stands in for (measured: 3.4 ms
        // vs 32 ms on the heaviest docs page); it runs only on the tree seam, never the source path.
        const numbered = proc.runSync(tree ? structuredClone(tree) : proc.parse(source), file);  // number only — no render
        ownerToUrl.set(slug, destPrefix);                          // the article's pretty URL ('' = root)
        for (const [anchor, e] of harvestXrefRegistry(numbered, file)) {
          mergeAnchor(anchor, { number: e.number, title: e.title, type: e.type }, slug, resolved.sourcePath);
        }
        pagePlaces.set(slug, new Map([...(placesOfRun(file) ?? new Map()).values()].flatMap((places) => [...places]).map(([place, kind]) => [place, { owner: slug, kind }])));
        pageLinks.set(slug, file.data?.[ENSCRIBE_LINKED_PLACES]);
      }
    } catch (err) {
      warn(`page "${slug}" failed to number for the site registry: ${err.message}`);
    }
  }

  return { siteHarvest, idToOwner, ownerToUrl, bookFnameOwner, places: pagePlaces, linkedPlaces: linkedOn(pageLinks, pagePlaces, idToOwner), seedRegistry: seedOf(siteHarvest) };
}

/**
 * The places the site's links name on each page (toc-and-numbering.md, "The sign that shows it"; website.md, Phase 1;
 * #915), which a page with its heading signs off keeps: a link `<a page#place>` names a place on that page; a link
 * `#place` lands where the order Phase 2 writes its address by says (`siteOwnerOf`), on its own page or another.
 * @param {Map<string, Map<string|null, Set<string>>|undefined>} pageLinks - each page's links, by the page each names
 * @param {Map<string, Map<string, {owner: string, kind: string}>>} pagePlaces - each page's places
 * @param {Map<string, string>} idToOwner - the site registry's owners
 * @returns {Map<string, Set<string>>} a page's slug → the addresses links name on it, in every spelling
 */
function linkedOn(pageLinks, pagePlaces, idToOwner) {
  const linked = new Map();
  const keep = (slug, spelling) => {
    if (!linked.has(slug)) linked.set(slug, new Set());
    linked.get(slug).add(spelling);
  };
  for (const [slug, links] of pageLinks) {
    const landsOn = siteOwnerOf({ idToOwner, site: sitePlacesOf(pagePlaces, slug) });
    for (const [page, spellings] of links ?? []) {
      for (const spelling of spellings) {
        if (page != null) keep(page, spelling);
        else { const owner = landsOn(spelling); if (owner != null) keep(pageOfOwner(owner), spelling); }
      }
    }
  }
  return linked;
}

/**
 * What every render of a page of the site starts from: a read-through over the site's registry.
 * @param {Map<string, {number, title, type}>} siteHarvest - anchor → what a reference to it shows
 * @returns {() => object} fresh VFile.data, one per render
 */
export function seedOf(siteHarvest) {
  // The read-through PARENT — a page's own numbering shadows; a CROSS-page anchor reads through to here for
  // its target's NATIVE number. `number` is the harvested native-number string and `scope: undefined` makes
  // formatScopedNumber return it verbatim; `title` is the unnumbered-target fallback. (findByLabel is the
  // only method a read-through calls on its parent.)
  const siteParent = {
    findByLabel: (id) => {
      const e = siteHarvest.get(id);
      return e ? { number: e.number, type: e.type, data: { title: e.title, scope: undefined } } : null;
    },
  };
  // A FRESH read-through per render, so the page's own numbering writes locally and only cross-page lookups
  // fall through to the merged site registry.
  return () => ({ [ENSCRIBE_REGISTRY]: makeReadThroughRegistry(siteParent) });
}
