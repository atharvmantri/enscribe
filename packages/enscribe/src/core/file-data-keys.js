// String constants for the `file.data.*` keys plugins use to communicate
// during a pipeline run.
//
// Per `notes/specs/interpreter.md` §9 and `notes/specs/pipeline.md` §11, the
// VFile's `data` property is the plugin-communication bus. The keys below
// are the project-wide set; every plugin that reads or writes one should
// import the constant rather than the literal string, so the connections
// between writers and readers are grep-discoverable and so a typo in one
// place breaks a test rather than silently dropping the connection.

export const ENSCRIBE_CONFIG             = 'enscribeConfig';
export const ENSCRIBE_REGISTRY           = 'enscribeRegistry';
// Slice A: the resolved document class ('article' | 'book' | 'book-part' | 'website'), computed
// ONCE by enscribeDocTypeResolve from <meta type> (validated against meta.md's declared
// set) before the structuring plugins. The structuring plugins and the gate's
// book-context detection read this instead of re-reading <meta type> ad-hoc; the
// <book>/<article> wrapper they build is the derived artifact downstream keys off.
export const ENSCRIBE_DOC_TYPE           = 'enscribeDocType';
// (#300/#299 slice 1) ENSCRIBE_PAGE_SLUG was retired: it was set by doc-type.js but read by nobody;
// the page slug now comes from the ONE three-tier resolver (resolvePageSlug, website-structuring.js).
// #36 strict mode: the resolved strictness mode ('off' | 'sigil' | 'canonical'),
// set by resolveStrictMode before recursive-content so the sub-parse inner
// processor (and the strict lint) can read it.
export const ENSCRIBE_STRICT_MODE        = 'enscribeStrictMode';
// #460: set by the assembly caller (render-document.js) when a MULTI-FILE document's children were
// parsed with the registers-off processor at assembly (the master's document-wide strict-mode). It
// tells resolveStrictMode the register already applied — record the mode, do NOT reparse file.value
// (the master only). Its value is the master's resolved mode ('sigil' | 'canonical').
export const ENSCRIBE_STRICT_ASSEMBLED    = 'enscribeStrictAssembled';
export const ENSCRIBE_CITATIONS          = 'enscribeCitations';
// The run's citations, in citing order (interpreter.md, "The citations are recorded in citing order", #763): each
// { marker, clusters, keys }, written by cite-resolution. The document's bibliography step words them; a box's run
// hands its record up with its body (node.minipageCitations), and the document takes it where the box stands.
export const ENSCRIBE_CITING             = 'enscribeCiting';
// #190: the embedded-asset store — a Map(id → { format, base64 }) harvested by
// buildAssetIndex (plugins/asset-load.js) from <fig #id fmt>base64</fig>
// declarations inside <data>, and read by enscribeAssetResolution to rewrite a
// body <fig src="@id"> into a data: URI. The asset twin of ENSCRIBE_CITATIONS.
export const ENSCRIBE_ASSETS             = 'enscribeAssets';
// #133: files the caller has already read for the run (a browser's fetches, a one-file page's carried
// files, a URL the command line fetched), keyed by the file's one name:
//   { [src]: { content: string } | { error: string } }
// The one reader (interpreter/lib/named-files.js) looks here first, then — under Node — on disk.
export const ENSCRIBE_LOADED_SOURCES     = 'enscribeLoadedSources';
// The page's HTML tree, kept when the document was read from HTML (its tree's root carries a link;
// ehtml-spelling.md, "The link"): the library reads each tag's parts from it (elements/compartments.js).
// Set by the compiler just before it writes the page; a document read from the shorthand keeps none.
export const ENSCRIBE_PAGE_TREE          = 'enscribePageTree';
// #626: the run's record of every file it read — a library, a table's data (the one reader) and the files
// assembly read (its callers) — keyed by the file's one name:
//   Map<name, { content: string } | { error: string, from: 'given' | 'disk' } | { missing: true, url: boolean }
//             | { document: true }>   (the last: a file assembly read, whose text is assembly's own)
// The live page fetches what the record says it missed; a build that moves a document copies or carries
// what it read (delivery-modes.md §"What travels with a document").
export const ENSCRIBE_FILES_READ         = 'enscribeFilesRead';
export const ENSCRIBE_NOTES_PENDING      = 'enscribeNotesPending';
export const ENSCRIBE_NUMBERING_PENDING  = 'enscribeNumberingPending';
export const ENSCRIBE_COUNTER_RESET_SCOPE = 'enscribeCounterResetScope';
// Lazy live book rendering, L1 (#204): the harvested cross-reference registry —
// a Map(anchor -> { number, title, type }) read off the numbered tree + the
// numbering registry (ENSCRIBE_REGISTRY) by harvestXrefRegistry(). It is a
// READ-ONLY product of the global pass for the per-chapter render / L3 preview
// layer (a cross-chapter cross-reference whose target chapter was never rendered still has its
// number+title here). Built from numbering's output — never re-numbered.
export const ENSCRIBE_XREF_REGISTRY      = 'enscribeXrefRegistry';
// S1 (#246): the website navigation model — the ordered page/group tree built by
// enscribeWebsiteStructuring from the master's <nav> (the Quarto-style tree that is
// BOTH the site's page set and its menu). Shape: { entries: [...] } where each entry is
//   { kind: 'page',  title, slug, src }    — an external page (<item src | Title>)
//   { kind: 'page',  title, slug, body }   — an inline page (<item | Title> + body)
//   { kind: 'group', title, children }     — a grouping (<nav-group title> … </nav-group>)
// The S2 live render reads this to build the ?page= router + the sidebar/top bar; no
// rendering happens in S1 (the model is the product). Per R1 the model lives here on
// file.data, not as a <website> hast wrapper, so both the live render and the later
// static projection consume a plain model rather than re-parsing hast.
export const ENSCRIBE_NAV_MODEL          = 'enscribeNavModel';
// #643: with <config heading-links=false />, the addresses something outside the page names, which the page keeps
// (toc.js dropUnlistedAddresses): a website's builder gives each page the places the site's links name on it
// (compose-site.js, #915), and a book cut into pages adds those its lists and its other chapters' links name
// (book-scaffold.js tellListedAddresses).
export const ENSCRIBE_LISTED_ADDRESSES   = 'enscribeListedAddresses';
// #115: minipage sealed sub-interpret. ENSCRIBE_MINIPAGE_SUBRUN is a boolean flag
// the deferred phase sets on a child VFile so the guard pass (enscribeMinipageGuard)
// knows it is processing a minipage body — where @src/<data> external pulls are
// forbidden — and is a no-op on every normal document run (flag absent).
// ENSCRIBE_MINIPAGE_DEPTH is the nesting depth carried into each sealed sub-run so a
// minipage-in-a-minipage chain is bounded (each sub-run starts a fresh
// recursive-content MAX_DEPTH, so nesting needs its own counter — the master's
// loop-guard role).
export const ENSCRIBE_MINIPAGE_SUBRUN    = 'enscribeMinipageSubrun';
export const ENSCRIBE_MINIPAGE_DEPTH     = 'enscribeMinipageDepth';
// #318: the render-time `<a {slug}>` internal-link resolver. The website BUILDER (static or live)
// injects a `(slug, { empty }) => { href, label } | { broken, label }` function here BEFORE a page
// renders; the compiler runs it over the in-memory hast `<a data-page-slug>` markers just before
// serialization (resolvePageSlugLinksInTree), so the SAME mechanism serves both surfaces and no HTML
// is re-parsed (the scheme — `.html` path vs `?page=` route — lives in the injected resolver, the one
// output difference per website.md). Absent → the marker is left for a (non-website) caller, byte-
// identical to a document with no website resolver.
export const ENSCRIBE_PAGE_LINK_RESOLVER = 'enscribePageLinkResolver';
// A link to a place (spec-internal-links.md, "A link to a place"). ENSCRIBE_PLACES: the run's places, what a link `#place`
// can land on: each chapter's, by the chapter's address (null outside every chapter, and for a page that has none), as
// a Map of Maps, each place → its kind ('id' the author wrote, or 'address' made from a heading's words). The address
// pass writes it (heading-addresses.js), from the walk that gathers the run's ids; the link handler, a book's pages and
// a website's Phase 1 read it (lib/places.js). ENSCRIBE_SITE_PLACES: the other pages' places, which a website's builder
// (static or live) gives each page it renders (cross-page-links.js sitePlacesOf).
export const ENSCRIBE_PLACES             = 'enscribePlaces';
// ENSCRIBE_LINKED_PLACES: the places that the links the author wrote name anywhere in the run, each in every spelling a
// browser tries (lib/places.js spellingsOf), as a Map from the page they name to a Set: null for the run's own
// (`<a href=#place>`), a page's name for `<a page#place>` on a website. The same walk writes it (heading-addresses.js).
// A book's pages read the run's own, so that with the heading signs off a heading another chapter links to keeps its
// address; a website's site pass reads them all, for the page each lands on (compose-site.js; #915).
export const ENSCRIBE_LINKED_PLACES      = 'enscribeLinkedPlaces';
export const ENSCRIBE_SITE_PLACES        = 'enscribeSitePlaces';

// #817: the tips the run has said in each file (core/markdown-forms.js, sayTipOnce): a Map from the file a tip's place
// stands in ('' for the file the run was given; #619) to each kind's first message and its count, and the forms already
// counted, so that a tip is said once for each kind in a file and a form the gate reads twice is counted once
// (notes/specs/idioms.md, "What the run says where a form is not read").
export const ENSCRIBE_TIPS_SAID = 'enscribeTipsSaid';
