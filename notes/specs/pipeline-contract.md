# The interpreter/pipeline contract

**This document is the single source for the three list-shaped tables that the
interpreter and pipeline share: the plugin roster, the `file.data` namespace, and
the internal node types.** `notes/specs/interpreter.md` and `notes/specs/pipeline.md`
reference this document rather than restating these tables — each was previously
written in both specs and drifted in parallel (a dropped path and a dissolved
field once appeared in both copies; wired plugins were missing from one; a live
internal node type was missing from both). Keeping them in one place, each
**verified against code** (`packages/enscribe/src/interpreter/index.js` for the
roster; `packages/enscribe/src/core/file-data-keys.js` and the per-plugin sources
for the namespace; the `INTERNAL_REGISTRY` for the node types), removes that drift
surface. The interpreter and pipeline specs keep the *prose* that is each one's job
(interpreter: dispatch, handlers, schema, per-plugin algorithm detail, the
descent-order rationale and the centralized-walker design property; pipeline: the
stage/phase narrative, the ordering constraints, and the data-flow examples).

The tables' owning code is the authority; if code and this document disagree, the
code is right and this document has the bug. The roster is now **guarded**: the
root `check:roster` script (`scripts/check-pipeline-roster.mjs` — at the repo root
because the check reads both the engine source and this prose surface, which the
one-way boundary forbids engine code from doing) asserts this document's roster
table equals `index.js`'s actual `this.use(...)` registration order,
name for name — a new, removed, or reordered pass fails the suite until this table
names it (the wave-1 walk-merges slice built the guard this paragraph used to defer).
It also holds every plugin the other tables name (the `file.data` table's "Set by" /
"Read by", the internal-node table's "Produced by", and the roster's "after …" /
"before …" clauses) to the registered steps, so a merged or renamed step cannot
linger there (#567).
Its sibling, the `walk-budget` test, pins the shared-walker traversal count — see
"The walk budget" below.

---

## Plugin roster

The plugins registered on `enscribeInterpreter`, in **registration order**.
`enscribeInterpreter` registers two named stages, `enscribeReading` (steps 0a to 1)
and then `enscribeRendering` (steps 1.2 to 12.5) (`pipeline.md`, "Stages 1 and 2: the
reading"); each stage registers its plugins. The stages are not plugins of the roster:
the authority is the `this.use(...)` sequence of each stage in
`packages/enscribe/src/interpreter/index.js`, in the order `enscribeInterpreter`
registers the stages (`scripts/check-pipeline-roster.mjs` reads it so). Step numbers use the interpreter's
fractional convention — integers are the original steps; fractional steps mark
plugins inserted between them, so §3's step references stay stable. Phase legend:
**0** Normalize · **1** Discovery · **2** Structural · **3** Semantic · **compile**.

| Step | Plugin | Phase | Source file | Purpose | Key dependency / `file.data` output |
|------|--------|-------|-------------|---------|-------------------------------------|
| 0a | `languageParser` | parse | `src/interpreter/lib/content-model.js` | The parser's registers (`enscribeParser`, `src/parser/index.js`), stated once, handed the set of tags that sit in a line of text (#483), and used by every parser the interpreter assembles (outer, inner, recovery, lift, table cell, strict mode): `remark-math` (bare `$x$` / `$$x$$`), `remark-gfm` (bare GFM pipe tables), then `remarkEnscribe` — combined last, so its constructs are tried first (#562). Parser extensions, not enscribe transforms | after `remarkParse`; produces `inlineMath` / `math` / `table` nodes (later normalized) and `enscribeTag` nodes |
| 0c | `resolveStrictMode` | 0 | `src/interpreter/lib/strict-mode.js` | #36 — selects the strict-mode register; off the loosest rung, re-parses the source via the sigil / canonical processors | after `remarkEnscribe` (needs source); writes `file.data.enscribeStrictMode` |
| 0d | `remarkRecoverUnclosedTags` | 0 | `src/interpreter/plugins/recover-unclosed-tags.js` | #378, #562 always-render — splits every unclosed tag (long form, short form; at block position or inside a paragraph) into its flagged opener and its swallowed-to-EOF content read again as flow, placed in the document (repairs the finder's consume-to-EOF) | after `resolveStrictMode`; re-parses swallowed spans via the recovery processors |
| 1 | `remarkRecursiveContent` | 0 | `src/parser/recursive-content.js` | Re-parses each `enscribeTag`'s raw pipe-content string into an mdast subtree via the inner processor (skips opaque content) | after `remarkEnscribe` (string content set); sets `node.content` to `Node[]` |
| 1.2 | `enscribeSrcRebase` | 0 | `src/interpreter/plugins/src-rebase.js` | #408 — rebases relative `src=` paths in assembler-stamped (`_srcDir`) subtrees against the master; root scan, deep only into stamped subtrees | after `remarkRecursiveContent` (must see stamped subtrees before deep passes read src) |
| 1.4 | `enscribeDocTypeResolve` | 0 | `src/interpreter/plugins/doc-type.js` | #200 — resolves the document class and stamps `<meta type>` so structural plugins can branch on it | after `remarkRecursiveContent`; writes `file.data.enscribeDocType` |
| 1.5 | `enscribeNormalizeToCanonical` | 0 | `src/interpreter/plugins/normalize-to-canonical.js` | The single normalization gate: coerces every authored form (delegated-parser nodes, sigils, shorthands, kwarg lifts, markdown idioms) to canonical `enscribeTag` nodes | after `remarkRecursiveContent` (both parses complete); must precede every structural plugin |
| 2 | `enscribeConfigDiscovery` | 1 | `src/interpreter/plugins/config-discovery.js` | Collects the kwargs of every `<config>` tag (deep); no tree mutation | after `enscribeNormalizeToCanonical`; writes `file.data.enscribeConfig` |
| 2.4 | `enscribeWebsiteStructuring` | 2 | `src/interpreter/plugins/website-structuring.js` | #246 — owns `<meta type=website>`: builds the nav model on `file.data` (no `<article>`/`<book>` wrapper); byte-identical no-op otherwise; first of the three structurers | after `enscribeConfigDiscovery`; gated on `enscribeDocType === 'website'`; writes `file.data.enscribeNavModel` |
| 2.5 | `enscribeBookStructuring` | 2 | `src/interpreter/plugins/book-structuring.js` | Wraps a `<meta type=book\|book-part>` document into `<book>` front/body/back; no-op otherwise; runs before article-structuring | after `enscribeConfigDiscovery`; produces book structure nodes |
| 3 | `enscribeArticleStructuring` | 2 | `src/interpreter/plugins/article-structuring.js` | Wraps the flat root into `<article>` (front / body / back); promotes `<title>`; `<data>` stays a root sibling | after `remarkRecursiveContent`; skips a book-wrapped tree; produces article structure |
| 4 | `enscribeSectionNesting` | 2 | `src/interpreter/plugins/section-nesting.js` | Converts flat `section` / `sub-section` / `sub-sub-section` runs into a nested tree; promotes pipe titles | after `enscribeArticleStructuring`; produces the nested section tree |
| 4.5 | `enscribeHeadingLevels` | 2 | `src/interpreter/plugins/heading-levels.js` | #397: stamps `computedHeadingLevel` on outline titles (gated on `<config heading-tags>`, default on). It lowers no list: from the gate on, every list is the `<list>` tag holding `<li>` tags (`lists.md`, "One shape"; #484) | after `enscribeSectionNesting`; before the semantic plugins |
| 4.9 | `enscribeMinipageGuard` | 2 | `src/interpreter/plugins/minipage-guard.js` | #115 — on a **sealed** minipage sub-run, neutralizes a forbidden `@src` / `<data>` external pull to a visible `__asset-error`; no-op on every normal document | after `enscribeNormalizeToCanonical`; active only when `file.data.enscribeMinipageSubrun` is set; before the citation / asset index passes |
| 5 | `enscribeDataIndexes` (anon fn wrapping `buildCitationIndex` + `buildAssetIndex`) | 3 | `src/interpreter/plugins/library-load.js` + `asset-load.js` | ONE `collectDataNodes` harvest (wave-1 merge) feeds BOTH indexes: the citation index (parses BibTeX / CSL-JSON from `<library>` in `<data>`, builds a citation-js `Cite`) then the asset index (#190 — harvests embedded `<fig>` / `<dataset>` declarations into a keyed store and STRIPS each from its `<data>`, on the live harvested references, so numbering never counts a declaration). Order rule: citation before asset — both unshift visible error nodes at the same body target, so consumer order is the rendered error-block order and the `file.messages` order | after `enscribeConfigDiscovery` (reads `citation-style`) and the minipage guard (#411); writes `file.data.enscribeCitations` + `file.data.enscribeAssets` |
| 5.5 | `enscribeTableCellParse` | 3 | `src/interpreter/plugins/table-cell-parse.js` (+ `html-table-cells.js`) | ONE `table` walk, two mutually-exclusive branches (wave-1 merge): #21/#105 opt-in parse of DATA-format table cells as inline markup (`_parsedCells`), and the #108 no-format raw-HTML-grid stamp (`_htmlTable`, the JATS-import escape hatch). No-op without an opt-in or a grid | after `enscribeDataIndexes`; before notes/numbering/cross-references |
| 5.6 | `enscribeContentModel` | 2 | `src/interpreter/plugins/content-model.js` (+ `lib/content-model.js`) | #571 — a tag holding a kind its own declaration does not allow (`content.shape.contains`, the three kinds) gets one page mark (an `enscribeTagError` carrying `warnedAs`) and one warning (`content-model:not-allowed`); what it holds still renders, except that #590's heading where no section may stand becomes an ordinary line (a paragraph keeping its id; never numbered) (`shape-tokens.md` §"What a tag may hold is checked"). One walk of its own (a deliberate new walk, counted by the walk budget as `contentModel`: §The walk budget) records, over every tag's content, every Markdown node's children (a Markdown paragraph may hold no heading) and every parsed table cell; the marks are applied after it. Render path only | after `enscribeTableCellParse` (a data table's cells hold nodes) and so after the gate, where a list in any spelling became the one `<list>` tag holding `<li>` tags (#484); before numbering |
| 5.7 | `enscribeAssetResolution` | 3 | `src/interpreter/plugins/asset-load.js` | #190, #313 — resolves each `src="@id"` against the asset index: a `<fig>` gets its `data:` URI / external path, a `<diagram>`, `<code>` or `<code-block>` the dataset's text; unresolved → `__asset-error` and a message; walks with the shared `discover`, so a reference in a table's cell or caption is reached (#476) | after the asset index (in `enscribeDataIndexes`) and after `enscribeTableCellParse` (a data table's cells exist only once it has read them); before numbering (so a resolved asset numbers as a figure), and before `enscribeHeadingAddresses` (so the id a placed asset gives its figure is among the ids and the places that step learns; a link to it lands and is not warned of) |
| 5.8 | `enscribeHeadingAddresses` | 2 | `src/interpreter/plugins/heading-addresses.js` | #643 — the one step that makes a heading's address (`toc-and-numbering.md`, "A heading's address"): each section and book part without an id of its own gets `computedAddress`, from its title's words; each title, where `<config heading-links>` is on (the default), the target and name of its sign; and the run's places, every id and every address by the chapter that holds it, on `file.data[ENSCRIBE_PLACES]` (`spec-internal-links.md`, "A link to a place": the link handler, a book's pages and a website's Phase 1 read them, `lib/places.js`). Computed facts that the render and the lists read; no export and no written source does. One walk of its own (counted by the walk budget as `headingAddresses`): it needs every id in the document, those in table cells included, and whether a heading stands in a box, which no walk after the cells are parsed knows. Not in a minipage's own run | after `enscribeTableCellParse` (an id in a cell counts), `enscribeContentModel` (which makes a line of a heading that may not stand where it does) and `enscribeAssetResolution` (the id a placed asset gives its figure counts); before the compiler, whose lists only read it |
| 7 | `enscribeNumbering` | 3 | `src/interpreter/plugins/numbering.js` (+ `notes.js`) | The merged step 6+7 (wave-1): registers `<note>` elements AND the numbered (`$$` / figure / table) + label-indexed (section / code) elements in ONE discover walk (disjoint visitor keys; both record-only; per-type registry sequences make interleaving moot). DISCOVER-BRANCH ONLY: a scoped document (`counter-reset-scope` chapter/section) keeps notes' own discover walk beside `walkWithScope`, which stamps `_scope`; both walks reach a table's cells by the shared descent (#475). `enscribeNotes` remains a standalone public plugin | writes `file.data.enscribeNotesPending` + `file.data.enscribeNumberingPending`; sets `node.registryType` |
| 8 | `enscribeApplyNumbers` (anon inline fn) | 3 | `src/interpreter/index.js` (inline) | Single numbering pass: `numberRegistry()` assigns display numbers, `fillNumbering` writes them back, `numberSections` (#57) applies hierarchical section numbers | after `enscribeNumbering`; before `enscribeXrefResolution`; sets `node.computedNumber` + label index |
| 8.5 | `enscribeMinipageDeferred` (anon inline fn) | 3 | `src/interpreter/index.js` (inline; `src/interpreter/lib/minipage.js`) | #115 — sealed sub-interpret of each minipage's held opaque body in its own pipeline run + VFile (read-through parent registry); scope-qualifies ids (#267) | after `enscribeApplyNumbers` (parent registry complete); before `enscribeXrefResolution` |
| 9 | `enscribeXrefResolution` | 3 | `src/interpreter/plugins/xref-resolution.js` | Replaces each `<xref>` with `__xref-marker` (found) or `__xref-error`; computes display text from id prefix + number | after `enscribeApplyNumbers`; produces `__xref-marker` / `__xref-error` |
| 10 | `enscribeCiteResolution` | 3 | `src/interpreter/plugins/cite-resolution.js` | Replaces each `<cite>` with `__cite-marker` / `__cite-error`; records first-cited key order | after `enscribeDataIndexes` (`buildCitationIndex`); produces `__cite-marker` / `__cite-error`; fills `citations.order` |
| 11 | `enscribeNotePlacement` | 3 | `src/interpreter/plugins/note-placement.js` | Splices `__note-marker` in place of each `<note>`; builds `__note-list-item`s; injects `__note-list` into back-matter | after `enscribeCiteResolution` + `enscribeApplyNumbers`; produces `__note-marker` / `__note-list` / `__note-list-item` |
| 12 | `enscribeBibliography` | 3 | `src/interpreter/plugins/bibliography.js` | Renders the bibliography via citation-js; injects `__bibliography` into `<article-back>` / `<book-back>` | after `enscribeCiteResolution` (needs `citations.order`); produces `__bibliography` |
| 12.5 | `enscribeQuietSuppression` (anon inline fn) | 3 | `src/interpreter/index.js` (inline) | #281/#450 — a `<config quiet />` document clears its own `file.messages` stream (emission-only; tree/HTML byte-identical). This is the TRANSFORM tail; the compiler emits more (unknown-tag/handler-error #412, sidenote block-content), so the compiler clears again at its own tail (`compileToHtml` → `suppressMessagesIfQuiet`) — the transform tail alone does NOT catch every producer | after `enscribeConfigDiscovery`; the compiler-tail clear runs after every producer |
| — | compiler (`toHast`) | compile | `src/interpreter/index.js` (custom `this.compiler`) | Converts the final mdast → hast with the custom `enscribeTag` handler | after all mdast transforms; produces the hast tree |
| — | asset injection | compile | `src/interpreter/index.js` | Prepends conditional CSS/JS (ToC, margin, strict-flag, book scripts, fonts, theme, KaTeX, hover-preview, DSL) | after the compiler; prepends CSS/JS to `hast.children` |
| — | serialization | compile | `src/interpreter/index.js` (`formatHtml` → `hast-util-to-html`) | Formats then serializes the hast tree to the HTML fragment string | after asset injection; produces the HTML string |

**Naming note.** One roster entry is registered as an *anonymous* plugin function
that wraps imported workers: `enscribeDataIndexes` wraps `buildCitationIndex`
(from `library-load.js`) and `buildAssetIndex` (from `asset-load.js`) around one
shared `collectDataNodes` harvest. Prose that says "buildCitationIndex" /
"buildAssetIndex" is naming the worker; the registered plugin is the name above.

## The walk budget — the co-travel rule

**A new check joins an existing walk; a new full traversal is a deliberate,
reviewed act.** The pass-map audit measured the cost of the opposite habit — each
new check arriving as its own full-tree walk — and the wave-1 merges reclaimed the
mechanically mergeable ones (one table walk hosting two stamps; one registration
walk hosting notes + numbering; one `<data>` harvest feeding two indexes; bare-
boolean promotion riding the gate's rule walk; heading stamps riding the list
walk; the sidenote collect walk gated on the asset scan's `notes` flag). Before
adding a traversal, exhaust these shapes: a visitor added to an existing
`discover` Map, a branch in an existing visitor, a per-node hook in an existing
pass, a flag computed by a walk that already runs.

Two guards enforce the rule mechanically (`packages/enscribe/test/`):

- **`scripts/check-pipeline-roster.mjs`** (root `check:roster`) — this document's roster table must equal the
  actual registration order, name for name. A new pass fails the suite until the
  roster names it (and the PR diff on this spec is where the justification is
  reviewed). Every plugin the other tables name must be a registered step.
- **`walk-budget.test.js`** — the four shared walkers (`discover`, `walkReplace`,
  `walkNormalize`, `walkWithScope`) carry an inert once-per-walk tally hook; the
  test pins the exact walk count for a fixed probe document. A walk added inside
  an existing plugin fails it too — the budget moves only with a deliberate edit.

Stated limits: the budget sees only shared-walker entries — a hand-rolled
recursion is invisible to it (it is caught by the roster guard if it arrives as a
new pass, and by review under this rule if it hides inside an existing one), and
no shared hast walker exists yet, so the compile phase's walks are roster-and-
review terrain. Order-dependences the wave-1 merges surfaced and honor are
recorded in the merged rows above and at the merge sites in code: promotion
before dispatch per node (pre-alias tagname semantics); citation before asset
(error-unshift and message order); stamp-descend a `<list>` before lowering it;
`injectMarginLayout` after `injectToc` (the margin marker co-marks the ToC's
layout wrapper); host-format validation stays its own walk (its messages must
trail the rule walk's, and it must visit rule-less nodes with cell descent).

---

## The `file.data` namespace

The unified `VFile` is the shared data bus between plugins. The canonical key
registry is `packages/enscribe/src/core/file-data-keys.js` (the `ENSCRIBE_*`
constants); every field below is read/written through a constant except where
noted. "Set by" / "Read by" name the plugins (see the roster for their sources).

| `file.data` field | Type | Set by | Read by |
|-------------------|------|--------|---------|
| `enscribeStrictMode` | `'off' \| 'sigil' \| 'canonical'` | `resolveStrictMode` (#36) | `remarkRecursiveContent`, the compiler |
| `enscribeDocType` | `'article' \| 'book' \| 'book-part' \| 'website'` | `enscribeDocTypeResolve` (#200) | `enscribeArticleStructuring`, `enscribeBookStructuring`, `enscribeWebsiteStructuring`, `enscribeNormalizeToCanonical` |
| `enscribeConfig` | `Map<string, string>` | `enscribeConfigDiscovery` | `enscribeDataIndexes` (`buildCitationIndex`), `enscribeNumbering`, `enscribeApplyNumbers`, `enscribeXrefResolution`, `enscribeNotePlacement`, `enscribeBibliography`, `enscribeTableCellParse`, the book/ToC scaffold, the compiler, the website builder |
| `enscribeNavModel` | `{ entries: [...] }` (page/group tree) | `enscribeWebsiteStructuring` (#246) | the live-website render |
| `enscribeCitations` | `{ cite, order, style, incomplete }` | `enscribeDataIndexes` (`buildCitationIndex`) | `enscribeCiteResolution`, `enscribeBibliography` |
| `enscribeAssets` | `Map<id, { format, base64 }>` | `enscribeDataIndexes` (`buildAssetIndex`, #190) | `enscribeAssetResolution` |
| `enscribeLoadedSources` | `{ [src]: { content } \| { error } }` | the caller (browser / CLI) via `processSync` data (#133 — pre-loaded `<library src>` / `<table src>`) | `enscribeDataIndexes` (`buildCitationIndex`), `enscribeTableCellParse`, the compiler |
| `enscribeFilesRead` (`ENSCRIBE_FILES_READ`) | `Map<name, { content } \| { error, from } \| { missing: true, url } \| { document: true }>` (the last: a file assembly read) | the one reader of a library or a table's data (`readNamedFile`, `src/interpreter/lib/named-files.js`), called by `enscribeDataIndexes` (`buildCitationIndex`), `enscribeTableCellParse` and the compiler; the assembler's callers add its reads (#633) | the caller: the live page fetches what it missed, a build that moves a document copies or carries what was read (`delivery-modes.md` §What travels with a document) |
| `enscribeRegistry` | registry object | first `ensureRegistry(file)` call (read-through variants seeded for minipage / site runs) | `enscribeNumbering`, `enscribeApplyNumbers`, `enscribeMinipageDeferred`, `enscribeXrefResolution`, `harvestXrefRegistry` |
| `enscribeNotesPending` | array of `{ node, entry }` | `enscribeNumbering` (`buildNoteRegistration`, in `notes.js`) | `enscribeNotePlacement` |
| `enscribeNumberingPending` | array of `{ node, entry }` | `enscribeNumbering` | `enscribeApplyNumbers` |
| `enscribeCounterResetScope` (`ENSCRIBE_COUNTER_RESET_SCOPE`) | scope string (`'none'` default) | `enscribeNumbering` | `enscribeApplyNumbers` |
| `enscribeXrefRegistry` | `Map<anchor, { number, title, type }>` | `harvestXrefRegistry` (#204, master-document render) | a read-only product — runtime consumers read the harvester's return value |
| `enscribeMinipageSubrun` | boolean flag | the minipage deferred phase, on the child VFile (#115) | `enscribeMinipageGuard` |
| `enscribeMinipageDepth` | number (nesting depth) | the minipage deferred phase, on the child VFile (#115) | the minipage deferred phase |
| `enscribeListedAddresses` (`ENSCRIBE_LISTED_ADDRESSES`) | `Set<address>` | a website's builder, static or live: the places the site's links name on the page (compose-site.js `linkedOn`, #915); the book scaffold adds its lists and its chapters' links, where a book is cut into pages or live and `heading-links` is off (#643) | the compiler: a heading not in it, and in no list of the page, loses its computed address |
| `enscribeLinkedPlaces` (`ENSCRIBE_LINKED_PLACES`) | `Map<page \| null, Set<address>>` | the address pass (heading-addresses.js): the places the author's links name, by the page each names (null: the run's own, `#place`; a page's name: `<a page#place>`) | the book scaffold (the run's own) and a website's first pass (compose-site.js: the page each link lands on); #915 |
| `enscribePageLinkResolver` | `(slug, { empty }) => { href, label } \| { broken, label }` | the website builder, static / live (#318) | the compiler (last hast mutation before serialization) |

Initialization semantics (per-key, not part of the set/read contract above):

- `enscribeConfig` is set to a new (possibly empty) `Map` even when the document
  has no `<config>` blocks.
- `enscribeRegistry` is created lazily on the first `ensureRegistry(file)` call —
  the note and number registration in `enscribeNumbering` is typically first.
- `enscribeCitations` is set whenever at least one `<library>` is declared inside a
  `<data>` block, whether or not it loaded (#539): unset means none is declared, so
  `cite-resolution`'s "no `<library>` in scope" is true whenever it prints. `incomplete`
  is true when a declared source, or an entry of one, was not read.

---

## Internal node types

Internal node types (`__*` tagnames) are created by structural/semantic plugins
and rendered by `INTERNAL_REGISTRY` handlers (defined in
`src/interpreter/interpret-plugin.js`). They have no vocabulary entry, cannot be
authored directly, and are dispatched **before** the vocabulary lookup.

| Internal node type | Produced by | Handler | Rendered output |
|--------------------|-------------|---------|-----------------|
| `__note-marker` | `enscribeNotePlacement` | `noteMarkerHandler` | `<sup id="noteref-N" data-note-id="ID"><a href="#ID">N</a></sup>` |
| `__note-list` | `enscribeNotePlacement` | `noteListHandler` | `<note-list class="..."><ol>...</ol></note-list>` |
| `__note-list-item` | `enscribeNotePlacement` | `noteListItemHandler` | `<li id="ID">…</li>` (inner `<sup>` number + `<a class="note-backref">↩</a>` back-reference) |
| `__xref-marker` | `enscribeXrefResolution` | `xrefMarkerHandler` | `<a href="#ID" class="xref" [data-xref-type] [data-xref-format]>TEXT</a>`; in `-link` mode `<xref [data-xref-type] [data-xref-format]>TEXT</xref>` |
| `__xref-error` | `enscribeXrefResolution` | `xrefErrorHandler` | `<a href="#ID" class="xref-error">??xref: ID??</a>` |
| `__cite-marker` | `enscribeCiteResolution` | `citeMarkerHandler` | `<cite class="cite" data-keys="...">FORMATTED HTML</cite>` |
| `__cite-error` | `enscribeCiteResolution` | `citeErrorHandler` | `<cite class="cite-error" data-keys="...">??cite: KEY??</cite>` |
| `__bibliography` | `enscribeBibliography` | `bibliographyHandler` | `<bibliography>HEADING + BIB HTML</bibliography>` |
| `__library-error` | `enscribeDataIndexes` (`buildCitationIndex`, in `library-load.js`) | `libraryErrorHandler` | `<div class="enscribe-library-error" role="alert">⚠ …</div>` (#133 — a `<library src>` that could not load) |
| `__asset-error` | `enscribeAssetResolution` (in `asset-load.js`; reused by `minipage-guard.js`) | `assetErrorHandler` | `<div class="enscribe-asset-error" role="alert" [data-ref]>⚠ …</div>` (#190 — a `<fig src="@id">` that could not be resolved) |

**Suppressed apparatus.** Separately, `<data>` and `<library>` are **real
vocabulary tags** (they have `data.md` / `library.md` entries, category
`storage-hosts`) whose rendered body is suppressed — their content is consumed at
build time by `enscribeDataIndexes` (`buildCitationIndex`), so they render to
`null`. They are held in the `SUPPRESSED_APPARATUS` set (derived in
`lib/apparatus-allowlists.js` from the `storage-hosts` category) and suppressed in
dispatch **step 4**, *after* the vocabulary lookup confirms them — **not** in
`INTERNAL_REGISTRY`, which is reserved for plugin-created nodes with no vocabulary
entry, so each registry's name matches its contract.
