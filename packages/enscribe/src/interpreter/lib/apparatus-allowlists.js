// Apparatus-tag metadata: the <config> kwarg allowlist + the apparatus tag sets.
//
// Per the apparatus-tag reconciliation (2026-05-25, `578d6f0`), <meta> and
// <config> are both authorable with kwargs, with kwargs accepted against a
// per-tag allowlist and a misuse-feedback hint fired when a kwarg appears on
// the wrong apparatus tag.
//
// HISTORICAL NOTE on <meta>: <meta>'s kwarg allowlist used to live in this
// file (META_KWARGS, META_KWARGS_LIFTED, isMetaKwarg). The 2026-05-27
// structured-element-infrastructure slice moved <meta>'s spec to its
// canonical home — the structured-element registry at
// `@enscribejs/enscribe/core/structured-elements.js`. <meta> is now one of several
// structured-data-container tags (alongside <author>); its kwargs / lifted
// subset / misuse-partner pointer all live in that registry's spec entry.
// The interpreter's lift gate consumes the spec from there.
//
// This file holds <config>'s kwarg allowlist (below) and the apparatus TAG sets
// (which tags are apparatus, and which render — F13, at the foot). <config> is NOT
// a structured-data-container — its content is processing options, not a record of
// named document-descriptive fields, and the authoring surface today is kwargs-only
// (no child-tag form lifted by the gate). <config> stays kwarg-driven and stays here.
//
// The misuse-feedback pairing still works across the file boundary: <meta>'s
// spec (in structured-elements.js) names 'config' as its misusePartnerTag,
// and `isConfigKwarg` (exported from this file) is what the gate consults to
// fire the "did you mean <config>?" hint from the <meta> side. The reverse
// direction — `<meta>`-shaped kwarg on `<config>` — is handled by the
// <config> branch in normalize-to-canonical.js, which consults
// `isStructuredKwarg('meta', key)` (imported from structured-elements).

import { tagnamesInCategory } from './vocab-categories.js';

// ── <config> kwarg allowlist (F11: one typed Map) ─────────────────────────────
//
// Each entry carries TWO facts in one place: its implementation `status` ('live' = a
// plugin consumes it today; 'reserved' = settled future surface, accepted silently, no
// behavior) and its value `type` ('boolean' = a flag, so a BARE `<config X>` resolves to
// `X=true` per #219; 'valued' = requires a value, e.g. toc-depth / theme). Co-locating
// type with the key removes the F11 hazard the parallel CONFIG_BOOLEAN_KWARGS Set had:
// add a boolean key here and forget the Set and it was accepted but never bare-promoted
// (the silent-inert bug #221 had to dodge by hand). `boolean()` / `valued()` make the
// type visible at every entry; the allowlist predicate and isBooleanConfigKwarg both
// derive from this single Map.
// #401: each entry may also carry its VALUE spec (`accepts`), so key-allowlisting and
// value-validation share ONE source — the F11 lesson again (a parallel value table would
// drift exactly like the old CONFIG_BOOLEAN_KWARGS Set did). A `boolean()` key implicitly
// accepts true/false (bare `<config X>` → 'true' per #219), and may admit WORDS besides
// (`{ enum: [...] }` — #499: the numbering keys' `labeled`; it stays a boolean, so its bare
// form keeps meaning true); a `valued()` key accepts anything unless it names a spec:
//   { enum: [...] }               — one of the listed words
//   { int: { min } }              — an integer ≥ min
//   { enum: [...], int: { min } } — either form (toc-expand: a count, or 'all')
//   { …, spellings: { s: word } }  — a standard spelling `s` of an enum word, read as that word
//                                   (#499; resolved by canonicalConfigValue, not a second value)
// A key with no spec (citation-style — the CSL style registry is unbounded;
// bibliography-heading, toc-title — free text; the reserved keys) is not value-checked.
// Validation itself is validateConfigValue below; the config-discovery plugin calls it
// as the map is built, so a bad value warns ONCE, at the authored position, through the
// #402 diagnostics seam — and the reader's default still applies (warned-default, never
// silent-default: Ariel's #401 decision).
const boolean = (status = 'live', accepts = null) => ({ status, type: 'boolean', accepts });

// #499: the word every key on the numbering ladder admits besides true/false — `labeled`,
// "number only an element that carries an id". Declared once, here; numbering.js asserts at
// load that each of its CONFIG_KEY keys admits it, and says what it means for a node (the
// node has an id) — this table only says the value is accepted.
// `spellings` (#499, Ariel's ruling on Q1, 2026-12-11: "Accept standard spellings"): a standard
// spelling of an admitted word, declared beside the word it spells. It is NOT a second value:
// config discovery reads it as its word where config enters the system (canonicalConfigValue),
// so the settings map, every reader, the warning, the docs values column and the gear see only
// the word. Removing a spelling is deleting its entry here, and its tests.
const NUMBERING = Object.freeze({
  enum: Object.freeze(['labeled']),
  spellings: Object.freeze({ labelled: 'labeled' }),
});
const valued = (status = 'live', accepts = null) => ({ status, type: 'valued', accepts });

export const CONFIG_KWARGS = new Map([
  // Live (consumed by current plugins).
  ['citation-style',          valued()],    // library-load.js:253 (builds the styled index; default chicago-author-date)
  ['number-equations',        boolean('live', NUMBERING)],   // numbering.js
  ['number-figures',          boolean('live', NUMBERING)],   // numbering.js
  ['number-tables',           boolean('live', NUMBERING)],   // numbering.js
  ['number-sections',         boolean()],   // numbering.js (#57; resolveNumberSections holds the default)
  ['number-depth',            valued('live', { int: { min: 0 } })],    // numbering.js (#218; deepest heading level numbered; default all levels; INDEPENDENT of toc-depth)

  // #218: table-of-contents settings — the config-driven contents listing, read in
  // the shared compiler (index.js → lib/toc.js applyConfigToc) so the static build and
  // the live render honor them identically. Default off. Numbering (number-depth) is the
  // sibling half (next slice). See notes/specs/toc-and-numbering.md.
  ['toc',                     boolean()],   // index.js compiler → applyConfigToc (default off)
  ['toc-depth',               valued('live', { int: { min: 1 } })],    // deepest heading level listed (default 3)
  ['toc-title',               valued()],    // heading above the listing (default "Contents")
  ['toc-location',            valued('live', { enum: ['body', 'left', 'right'] })],    // body | left | right (default body)
  ['toc-expand',              valued('live', { int: { min: 0 }, enum: ['all'] })],    // sidebar levels expanded initially (default 1)
  // Phase 3 slice 3a (2026-05-28): the three new theorem-family counter
  // settings. Same pattern as number-equations/figures/tables — false
  // suppresses the counter for the document; labeled (#499) numbers only
  // the elements that carry an id.
  ['number-theorems',         boolean('live', NUMBERING)],   // numbering.js (theorem/lemma/corollary/proposition)
  ['number-definitions',      boolean('live', NUMBERING)],   // numbering.js (<definition>)
  ['number-examples',         boolean('live', NUMBERING)],   // numbering.js (<example>)
  ['number-boxes',            boolean('live', NUMBERING)],   // numbering.js (numbered <aside> — the 'box' counter, #31)
  ['number-minipages',        boolean('live', NUMBERING)],   // numbering.js (<minipage> own counter, #115/#455 — read through numbering.js CONFIG_KEY; was consumed but undeclared, so the gate stripped it and the suppression never fired)

  // Phase 4 slice 4a (2026-05-29): two scope knobs for book documents.
  // Articles default to none/section; books default to chapter/chapter.
  // counter-reset-scope: 'none' | 'chapter' | 'section'
  //   none    — global counters across the whole document
  //   chapter — counters reset at each <book-part> boundary
  //   section — counters reset at each <book-part> AND outermost
  //             <section> boundary
  // note-scope: 'document' | 'chapter' | 'section'
  //   document — single back-matter <note-list> (article-back / book-back)
  //   chapter  — per-book-part <note-list> at each chapter's end
  //   section  — per-outermost-section <note-list> (article default;
  //              slice 7001aaa behavior)
  ['counter-reset-scope',     valued('live', { enum: ['none', 'chapter', 'section'] })],    // numbering.js + ref-resolution.js
  ['note-scope',              valued('live', { enum: ['document', 'chapter', 'section'] })],    // note-placement.js
  ['bibliography-heading',    valued()],    // bibliography.js (overrides the "References" heading)

  // #19: reveal the authored DSL source behind a rendered DSL block in a native
  // <details> disclosure. Document-level, default off. Read in index.js's
  // compileToHtml and threaded to the diagram engine handlers (mermaid / abc).
  ['show-source',             boolean()],   // index.js compileToHtml → handlers/{mermaid,abc}.js

  // #21: doc-wide default for whether DATA-format table cells (<table csv|json|…>)
  // parse their cells as Enscribe inline markup. Baseline OFF — data stays literal
  // unless the author opts in (per-table +parse-text / parse-columns, or this set
  // on purpose). Per-table attributes override it. Consumed by the table-cell-parse
  // plugin, which reads it through readBoolKwarg's config layer.
  ['parse-data-tables',       boolean()],   // plugins/table-cell-parse.js

  // #281: page-scoped warning suppression. A document carrying <config quiet /> suppresses
  // ITS OWN authoring warnings (the vfile file.messages stream — raw-HTML passthrough,
  // mis-placed apparatus, …) from build/console output. Gates EMISSION only; rendering and
  // the inline error markers are untouched. The supported way to quiet a teaching/demo page.
  ['quiet',                   boolean()],   // interpreter/index.js enscribeQuietSuppression (#281)

  // #221: book navigation chrome — the chapter rail, prev/next, cover, back-to-top,
  // and pagination unit. Book-only (<meta type=book>), default ON for books (declaring
  // a book opts into book conventions) EXCEPT back-to-top. Read in the shared book model
  // (master-document/book-scaffold.js → resolveBookNavConfig) so the static separate-pages
  // build and the live render honor them identically. Only split-by=chapter is built;
  // section|none are deferred. See notes/specs/book-navigation.md.
  ['chapter-nav',             boolean()],   // book-scaffold → buildChapterRail (the chapter rail)
  ['chapter-nav-depth',       valued('live', { int: { min: 1 } })],    // rail depth: 1 = chapters; >=2 = chapters + their sections
  // #459 part 1: independent left/right FLOATING placement of the two book navs. Sibling `-side`
  // modifiers (the chapter-nav-depth precedent) — the booleans stay booleans, so false=off /
  // bare=on-at-default-side keep meaning; the side only chooses where an on nav floats. Default sides
  // reproduce today's layout (rail left, on-this-page right), so a book that sets neither is byte-
  // identical. Read in resolveBookNavConfig; the layout is the opt-in floating regime. book-only.
  ['chapter-nav-side',        valued('live', { enum: ['left', 'right'] })],    // which side the chapter rail floats (default left)
  ['page-navigation',         boolean()],   // prev/next chapter links (chapterNavBar)
  ['cover',                   boolean()],   // cover landing page; off = land on the first chapter
  ['back-to-top',             boolean()],   // scroll-to-top control within a chapter
  ['on-this-page',            boolean()],   // book-scaffold resolveBookNavConfig / lib/toc.js applyBookToc — the per-chapter on-this-page rail (right column); default on; #248
  ['on-this-page-side',       valued('live', { enum: ['left', 'right'] })],    // which side the on-this-page rail floats (default right; #459 part 1)
  // #459 part 2: the scrollable expanding combined nav (bookdown/Quarto style). A book-nav MODE
  // switch (boolean, default OFF = the two separate navs, byte-stable). ON: ONE scrollable panel
  // ABSORBS the chapter rail + on-this-page rail, the CURRENT chapter expanded to its sections. The
  // panel takes ONE side (chapter-nav-side, default left → the right note gutter stays clear — the
  // ruling's margin pairing); on-this-page toggles whether the current chapter expands; on-this-page-
  // side is inert. Read in resolveBookNavConfig; rides the part-1 floating regime. See book-navigation.md.
  ['combined-nav',            boolean()],
  ['split-by',                valued('live', { enum: ['chapter', 'section', 'none'] })],    // pagination unit: chapter (built) | section | none (deferred)

  // #246: website navigation chrome. The website's primary nav is the sticky TOP bar; the left
  // sidebar (the full nav tree) is an opt-in, default OFF (the top bar suffices for a small site).
  // Read in the live website mount (browser.js mountLiveWebsite → readConfigBool) so the chrome is
  // built with the sidebar column only when the master asks for it. Website-only (<meta type=website>).
  ['sidebar',                 boolean()],   // mountLiveWebsite → buildWebsiteSidebar (the left nav rail; default off)
  // #392: the project-repository URL for the shell chrome's corner (the GitHub mark links here).
  // Free-valued (any URL). Read by the website chrome on BOTH surfaces (the static shell's top bar
  // and mountLiveWebsite's) — absent → no mark, the chrome is unchanged. The corner is the shell's
  // action home (#398's settings gear joins it); `repo` is its first config-driven affordance.
  ['repo',                    valued()],    // website-shell topBarFor + mountLiveWebsite → buildShellActions (the chrome corner's GitHub mark)
  // #719: a built site whose pages can be edited: their source is published beside them. Default OFF, and the site's
  // author decides it, for the whole site (the main file's <config>). Website-only.
  ['editable',                boolean()],   // static-website → the control, the source and the references of each page
  // What `editable` took the place of: the slug of one page of a live copy of the site. It does nothing now, and the
  // build says what to write instead. Whether the word goes, and what a document that still carries it is told then,
  // is Ariel's to decide (#844).
  ['playground',              valued()],

  // The remaining keys, enumerated as intended <config> surface by the
  // apparatus-tag reconciliation. Most are now LIVE with a named consumer
  // (see the inline comments). The two still marked 'reserved' —
  // `display-style` and `bibliography-position` — have no consumer yet; the
  // allowlist accepts them so author input is not rejected before that
  // consumer lands.
  ['theme',                   valued('live', { enum: ['modern', 'compact', 'tufte'] })],
  // #398 slice 2: the document-tier DEFAULT for the light/dark variant (the two-tier
  // model: the document sets the default; the reader-tier switch — the settings panel,
  // slice 3 — overrides it locally). 'auto' (the default) follows the OS via
  // prefers-color-scheme; 'light'/'dark' pin the variant by stamping
  // data-theme-variant on <html> (every STATIC shell honors it — the single-file
  // emitDocumentShell, the website composeWebsiteShellPage, and the separate-pages
  // pageShell, #431; the live shell wires it with the panel). Consumed via cli.js's
  // wrapStandalone → emitDocumentShell, static-website.js → composeWebsiteShellPage,
  // and publishBookPages → pageShell.
  ['theme-variant',           valued('live', { enum: ['light', 'dark', 'auto'] })],  // ⇄ index.js KNOWN_THEMES + themes/ dir (guarded by config-discovery.test.js equality, not an import — no cycle)
  ['display-style',           valued('reserved')],
  ['note-position',           valued('live', { enum: ['bottom', 'margin'] })],            // index.js compiler → sidenotes (#33, margin render mode)
  ['heading-links',           boolean()],           // heading-levels.js, interpreter/index.js (#643; DEFAULT ON — a heading's address and the sign that links to it)
  ['heading-tags',            boolean()],           // heading-levels.js (#397; DEFAULT ON — native heading wrap on outline titles)
  ['strict-mode',             valued('live', { enum: ['off', 'sigil', 'canonical'] })],            // strict-mode.js → the strictness register switch (#36):
                                                    // off | sigil | canonical (each names the loosest register on).
  ['bibliography-position',   valued('reserved')],
  // `reference-library` (a config-level external-library declaration) retired:
  // #133 settled that external library sources are the body element `<library
  // src=…>`, NEVER a <config> kwarg — so the reserved placeholder is superseded.
]);

// A declared spelling must spell a word its own spec admits — a spelling of nothing would read a
// value into the map that no reader accepts. Checked at load.
for (const [key, entry] of CONFIG_KWARGS) {
  for (const [spelling, word] of Object.entries(entry.accepts?.spellings ?? {})) {
    if (!entry.accepts?.enum?.includes(word)) {
      throw new Error(`apparatus-allowlists: '${key}' declares the spelling '${spelling}' of '${word}', which its spec does not admit`);
    }
  }
}

/**
 * #499: the value config discovery stores for a key — a declared standard spelling of one of the
 * key's words is read as that word; any other value is returned as written. The one place a
 * spelling is resolved (config-discovery.js calls it as each kwarg enters the map).
 */
export function canonicalConfigValue(key, value) {
  const spellings = CONFIG_KWARGS.get(key)?.accepts?.spellings;
  return typeof value === 'string' && spellings && Object.hasOwn(spellings, value) ? spellings[value] : value;
}

/**
 * #499: every declared standard spelling, once each, as [spelling, word] pairs — for the docs
 * page's one note (a spelling is in no values cell, because it is not a second value).
 */
export function configValueSpellings() {
  const pairs = new Map();
  for (const entry of CONFIG_KWARGS.values()) {
    for (const [spelling, word] of Object.entries(entry.accepts?.spellings ?? {})) pairs.set(spelling, word);
  }
  return [...pairs];
}

/**
 * Wildcard <config> kwarg prefixes — `ref-prefix-eqn`, `ref-prefix-fig`,
 * etc. Any kwarg starting with one of these prefixes is accepted (live;
 * consumed by ref-resolution.js).
 */
export const CONFIG_KWARG_PREFIXES = ['ref-prefix-'];

/**
 * Predicate: does the given key match a <config>-accepted kwarg?
 */
export function isConfigKwarg(key) {
  if (CONFIG_KWARGS.has(key)) return true;
  return CONFIG_KWARG_PREFIXES.some(prefix => key.startsWith(prefix));
}

/**
 * Predicate: is `key` a BOOLEAN <config> kwarg (so a bare `<config key>` means `key=true`,
 * #219)? Derived from the one allowlist Map — boolean-ness lives WITH the key (F11), so it
 * cannot drift from the accepted set. The VALUED kwargs (`toc-depth`, `theme`, …) return
 * false: a bare valued kwarg is meaningless and stays unrecognized, never a spurious flag.
 */
export function isBooleanConfigKwarg(key) {
  return CONFIG_KWARGS.get(key)?.type === 'boolean';
}

// ── #401: config VALUE validation (one policy, family-wide) ───────────────────
//
// A recognized key whose value fails its spec is a warned-default: the message below
// flows through the #402 diagnostics seam (emitted by config-discovery at the authored
// position) and every reader's existing default/coercion still applies. Warning-channel
// only — never an in-document flag (Ariel's #401/#403 clarification: this family is
// presentation config, not content).

/**
 * The words a BOOLEAN <config> key admits besides true/false (#499: the numbering keys'
 * `labeled`) — [] for any other key. Derived from the one Map, so the docs page, the settings
 * gear and numbering.js's load-time check all read the same declaration.
 */
export function booleanConfigWords(key) {
  const entry = CONFIG_KWARGS.get(key);
  return entry?.type === 'boolean' ? [...(entry.accepts?.enum ?? [])] : [];
}

/** Human wording of a spec's accepted values, for the warning text. */
function describeAccepted(entry) {
  if (entry.type === 'boolean') {
    const words = entry.accepts?.enum ?? [];
    return 'true or false (or the bare flag form)' + (words.length ? `, or ${words.join(', ')}` : '');
  }
  const parts = [];
  if (entry.accepts?.enum) parts.push(entry.accepts.enum.join(', '));
  if (entry.accepts?.int) parts.push(`an integer ≥ ${entry.accepts.int.min}`);
  return parts.join(', or ');
}

/** An integer-shaped string/number (no trailing junk: '2' yes, '2.7'/'two' no). */
function isIntAtLeast(value, min) {
  const s = String(value).trim();
  if (!/^-?\d+$/.test(s)) return false;
  return parseInt(s, 10) >= min;
}

/**
 * Validate a recognized <config> kwarg's VALUE against the allowlist entry's spec.
 * Returns null when acceptable (or when the key is unspecced/unknown/wildcard — key
 * validation is the normalize gate's job, not this one's), else the warning text.
 *
 * @param {string} key
 * @param {*} value - as stored by the parser (bare boolean → 'true' per #219)
 * @returns {string|null}
 */
export function validateConfigValue(key, value) {
  const entry = CONFIG_KWARGS.get(key);
  if (!entry) return null; // unknown / ref-prefix-* wildcard: not this check's job
  if (entry.type === 'boolean') {
    const ok = value === true || value === false || value === 'true' || value === 'false'
      || (entry.accepts?.enum?.includes(value) ?? false);
    return ok ? null : `config: ${key}="${value}" is not a recognized value — expected ${describeAccepted(entry)}; the default applies`;
  }
  if (!entry.accepts) return null; // free-valued (citation-style, toc-title, …)
  const { enum: words, int } = entry.accepts;
  if (words && words.includes(String(value))) return null;
  if (int && isIntAtLeast(value, int.min)) return null;
  return `config: ${key}="${value}" is not a recognized value — expected ${describeAccepted(entry)}; the default applies`;
}

// ── Apparatus tag sets (F13 set + F14 category-derived suppressed subset) ──────
//
// Apparatus tags are document-apparatus, not body content — they belong at the document
// edges (the positioning check in article-structuring's warnMisplacedApparatus). Of these,
// one RENDERS (meta → front matter) and the rest produce no output: the STORAGE HOSTS (data →
// a citation registry; library → bibtex source) and the CONFIGURATION (config → discovered into
// the run's settings, then nothing: it holds options that never render, #578) — the hast
// handler returns null for these (interpret-plugin).
//
// APPARATUS_TAGS and RENDERED_APPARATUS stay CURATED: "apparatus" is document-edge-ness, an
// axis orthogonal to vocab category (meta is apparatus but its structured-data-containers
// sibling author is NOT), so neither maps to a category union. The SUPPRESSED subset is two
// categories — the storage-hosts and the configuration — so it derives from the vocab (F14): a
// future storage host or configuration tag is auto-suppressed by the vocab, not a hand-edit
// (R4's "safe default" now enforced).
export const APPARATUS_TAGS = new Set(['meta', 'config', 'data', 'library']);

// The apparatus tags that render/are-handled (curated — see above).
const RENDERED_APPARATUS = new Set(['meta']);

// Apparatus that renders nothing — DERIVED from the vocab `category` (the one place category is
// read is lib/vocab-categories.js). A copy, so the exported set is independent of the shared index.
export const SUPPRESSED_APPARATUS = new Set([...tagnamesInCategory('storage-hosts'), ...tagnamesInCategory('configuration')]);

// Invariant (load-time cross-check): RENDERED == APPARATUS − SUPPRESSED still holds — i.e. the
// category-derived suppressed set is consistent with the curated apparatus/rendered sets.
// Throws if the vocab storage-hosts category drifts from them (e.g. a storage host that is in
// APPARATUS_TAGS but not the category, or vice-versa within the apparatus set).
{
  const derivedRendered = [...APPARATUS_TAGS].filter((tag) => !SUPPRESSED_APPARATUS.has(tag));
  const consistent =
    derivedRendered.length === RENDERED_APPARATUS.size &&
    derivedRendered.every((tag) => RENDERED_APPARATUS.has(tag));
  if (!consistent) {
    throw new Error(
      `apparatus-allowlists (F14): RENDERED_APPARATUS {${[...RENDERED_APPARATUS].join(', ')}} != ` +
      `APPARATUS_TAGS − SUPPRESSED_APPARATUS {${derivedRendered.join(', ')}} — the vocab ` +
      `'storage-hosts' or 'configuration' category drifted from the curated apparatus sets.`,
    );
  }
}
