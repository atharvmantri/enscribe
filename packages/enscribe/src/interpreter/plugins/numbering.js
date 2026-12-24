// Numbering plugin — register display-math, figure, table, and section nodes;
// fill display numbers.
//
// Hosts note registration too (wave-1 walk merge M6+M7): the notes visitors ride
// this plugin's discover walk on the unscoped branch — one traversal, two
// register-only visitor sets with disjoint keys; the scoped branch keeps notes'
// own discover walk (walkWithScope stamps `_scope`).
// Per-type registry sequences make interleaving moot: each type numbers in its
// own insertion order, which is document order under either shape. Uses the
// shared discover() walk to visit the full mdast tree in document order and register:
//
//   Numbered elements ($$, figure, table):
//     - Calls registry.assign(type, id, { numbered }) to record the entry
//     - Sets node.registryType = 'equation' | 'figure' | 'table' (used by handlers)
//     - Pushes { node, entry } into file.data.enscribeNumberingPending
//     - After registry.numberRegistry() runs, fillNumbering() sets computedNumber
//
//   Section elements (section, sub-section, sub-sub-section) — AUD-09 fix:
//     - Calls registry.assign('section', id, { numbered: false })
//     - Sections with a colon-label id (e.g. sec:intro) land in the registry's
//       label index, so <xref #sec:intro> resolves via xref-resolution.js
//     - numbered: false — sections become findable by label, not sequentially
//       numbered through the registry
//
// The numbering decision for numbered elements is ONE call (readBoolKwarg, in the visitor
// below), the one rule of every counted kind — specified in notes/specs/interpreter.md §3.7
// (#836, ruled 2026-12-17):
//   1. the element's own flag: +numbered / -numbered, or numbered=true / numbered=false
//   2. the document's setting for its kind (CONFIG_KEY): true or false (the retired word
//      `labeled` is accepted and is no setting: config discovery leaves it out of the map)
//   3. its label: numbered iff the node carries an id when numbering runs
// "Locally always wins": 1 beats 2 and 3 in both directions; a document's false beats a label.
// No kind has a default of its own, and a caption plays no part.
//
// The shared discover() walk checks !node.isOpaqueContent before recursing into
// .content arrays, so numbered elements inside opaque-content nodes (e.g. a
// figure textually embedded in a math body) are correctly not registered.
// In practice this case does not arise in valid documents.
//
// fillNumbering(file) (exported):
//   - Reads enscribeNumberingPending and sets node.computedNumber from entry.number

import { plainWords } from '../lib/plain-words.js';
import { ensureRegistry } from '../../core/registry.js';
import { discover } from '../../core/walkers/discover.js';
import { descendCarried } from '../../core/walkers/cell-descent.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_NUMBERING_PENDING, ENSCRIBE_COUNTER_RESET_SCOPE } from '../../core/file-data-keys.js';
import { readBoolKwarg } from '../lib/bool-kwarg.js';
import { isEnscribeTag } from '../lib/ast-helpers.js';
import { SECTION_TAGNAMES, findTitleNode } from '../lib/section-kinds.js';   // #506: the title rule's reader
import { isBodyBookPart } from '../lib/book-regions.js';
import { resolveConfigEnum } from '../lib/config-helpers.js';
import { buildNoteRegistration } from './notes.js';

// Maps the canonical post-gate tagname to the registry type used for display
// labels. Post-2026-05-25 (the normalize-to-canonical gate): sigil tagnames
// are rewritten to canonical eHTML names before this plugin runs, so the
// keys here are the canonical names ('display-math', not '$$').
//
// SHARED-COUNTER CONVENTION: when several tagnames map to the same
// registry-type string, the registry's per-type `entries` Map collects them
// into one sequence and `numberRegistry()` numbers them in document order.
// Example: theorem/lemma/corollary/proposition all map to 'theorem' so they
// share one counter (amsthm "plain" style). Every display is 'display-math'
// whatever its environment word (#543: `<math>` and the shorthands `<align>`,
// `<cases>`, `<matrix>`, `<eqnarray>` are rewritten to it at the gate).
export const NUMBERED_TAGNAMES = new Map([
  ['display-math', 'equation'],
  // (#466: the authored long-form `<math>` is rewritten to `display-math` at the gate — which
  //  runs before numbering — so no `math`-tagname node reaches here; its former entry is removed.
  //  #543: so are the environment shorthands `<align>`, `<cases>`, `<matrix>`, `<eqnarray>`, which
  //  become `display-math` carrying their word; their former entries are removed too.)
  // Theorem family (Phase 3 slice 3a, 2026-05-28): four propositional
  // tagnames share the 'theorem' counter (amsthm "plain" style);
  // <definition>, <example>, <remark> and <proof> get their own counters.
  // Each is numbered by the one rule (§3.7); theorem.js renders "Remark 1."
  // from node.computedNumber, and the word alone ("Remark.") when unnumbered.
  ['theorem',      'theorem'],
  ['lemma',        'theorem'],
  ['corollary',    'theorem'],
  ['proposition',  'theorem'],
  ['definition',   'definition'],
  ['example',      'example'],
  ['remark',       'remark'],
  ['proof',        'proof'],
  // Figures and tables — original Phase 1 entries.
  // 'figure' kept as a NUMBERED_TAGNAMES entry for the pre-gate-rewrite
  // path: nodes reach this plugin AFTER normalize-to-canonical, where
  // 'figure' has been rewritten to 'fig'. So in practice the 'figure'
  // entry below is a defensive backstop, not the live path; the live
  // path goes through 'fig'. Both map to the same 'figure' registry-
  // type counter (Phase 3 slice 3b alias-rewrite design).
  ['fig', 'figure'],
  ['figure', 'figure'],
  ['table', 'table'],
  // Phase 3 slice 3b (2026-05-28): the three new frameable members
  // and the four DSL frameable members all share counters with their
  // closest existing peer.
  ['svg',     'figure'],  // <svg> is a frameable, shares figure counter
  ['mermaid', 'figure'],  // external DSL; figure counter (Ariel's ruling)
  ['abc',     'figure'],  // external DSL; figure counter (Ariel's ruling)
  ['diagram', 'figure'],  // #22 slice 3: the diagram host (engine = format word); figure counter
  ['csv',     'table'],   // standalone CSV → table counter (parallel to <table csv>)
  ['tsv',     'table'],   // standalone TSV → table counter (parallel to <table tsv>)
  // <frame> shares the figure counter.
  ['frame',   'figure'],
  // #31: <aside> joins the frameable class with its OWN 'box' counter
  // ("Box N", config key number-boxes, xref-prefix box) — not the figure
  // counter. Per-type callout numbering ("Note 1"/"Tip 1") is deferred.
  ['aside',   'box'],
  // #115: <minipage> joins the frameable class with its OWN 'minipage' counter
  // ("Minipage N", config key number-minipages, xref-prefix mp) — not the figure
  // counter (Ariel's ruling: a sealed sub-document is distinct from a figure and
  // must not consume document figure numbers). Like 'box', it counts as every
  // counted kind does: within its chapter in a book numbered by chapter (#560).
  // The minipage node's OWN label is what numbers
  // here; its sealed body is opaque (raw source) so the discover walk never
  // descends into it — body floats never reach this counter.
  ['minipage', 'minipage'],
]);

// Maps registry type to its document-level setting (true | false). Exported
// (with NUMBERED_TAGNAMES) so the tests over the numbering keys iterate this table rather than
// a list typed again.
export const CONFIG_KEY = Object.freeze({
  equation: 'number-equations',
  figure: 'number-figures',
  table: 'number-tables',
  theorem: 'number-theorems',
  definition: 'number-definitions',
  example: 'number-examples',
  box: 'number-boxes',
  minipage: 'number-minipages',  // #115: <minipage> own counter setting
});

// SECTION_TAGNAMES (the three section depths, registered for cross-reference
// lookup — AUD-09) is the single source of truth in lib/section-kinds.js.


// Phase 5 slice (book-side bugfixes, 2026-05-28): only BODY book-parts
// (chapter, part, introduction, conclusion, other — the default region)
// participate in chapter-counter numbering. Front-matter (preface, foreword,
// dedication) and back-matter (appendix, glossary, colophon, afterword)
// book-parts do NOT increment the chapter counter. The body check is
// `isBodyBookPart` from lib/book-regions.js — the complement of FRONT ∪ BACK —
// so this pass and book-structuring's region routing derive from one source
// and can never disagree.
//
// Without this gate, slice 4a's walker treated all `<book-part>`s
// uniformly, so a preface pushed the first chapter to chapter 2 and a
// chapter-prefixed cross-reference to fig:intro rendered as "figure 2.1"
// instead of "figure 1.1" (visible in doc-38's pre-fix HTML snapshot).
// #560: the gate lives in bookPartNumbers (below), the one rule for a part's
// number, which the headings and the walker both read. An appendix gets its
// letter there, and its elements carry it; a part that gets no number leaves
// the walker's number as it was.

/**
 * Resolve the effective counter-reset-scope for a document, per Phase 4
 * slice 4a config knob.
 *
 * Defaults:
 *   - article documents: 'none' (global counters, current behavior)
 *   - book documents:    'chapter' (per-book-part resets)
 *
 * Overrides via <config counter-reset-scope="...">. Valid values:
 * 'none' | 'chapter' | 'section'.
 *
 * @param {Array} treeChildren — root.children
 * @param {Map|null} config
 * @returns {string} 'none' | 'chapter' | 'section'
 */
// counter-reset-scope: none|chapter|section; default chapter for books, none otherwise.
// The shared resolveConfigEnum (F8) does the read + book-default; the allowed set + the
// two defaults are the only per-setting difference from note-scope.
//
// #246/core: chaptered float scope ('chapter') only makes sense when chapters are NUMBERED — the float
// prefix IS the chapter number. With heading numbering off (the default since the numbering-default
// slice), a book's bookDefault falls back to 'none' so floats number flat ("Figure 1, 2, 3"), not
// "Figure 1.1" against a chapter number that no longer renders. An explicit <config counter-reset-scope=…>
// still wins (an author can force chaptered floats); only the DEFAULT follows the heading scheme.
const COUNTER_RESET_SCOPES = new Set(['none', 'chapter', 'section']);
function resolveCounterResetScope(treeChildren, config) {
  const bookDefault = resolveNumberSections(treeChildren, config) ? 'chapter' : 'none';
  return resolveConfigEnum(treeChildren, config, 'counter-reset-scope', COUNTER_RESET_SCOPES, bookDefault, 'none');
}

/**
 * Unified plugin. Registers display-math, figure, table, and section nodes in
 * the document registry and stores pending { node, entry } pairs in
 * file.data.enscribeNumberingPending. Does NOT assign computedNumber —
 * call fillNumbering(file) after registry.numberRegistry() runs.
 *
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeNumbering() {
  return (tree, file) => {
    const registry = ensureRegistry(file);
    const config = file?.data?.[ENSCRIBE_CONFIG] ?? null;
    const pending = [];

    const visitors = new Map();

    // Visitors for numbered element types ($$, figure, table).
    for (const [tagname, registryType] of NUMBERED_TAGNAMES) {
      visitors.set(tagname, (node) => {
        const configKey = CONFIG_KEY[registryType];
        // The one rule (§3.7; #836): the element's own flag, then the document's setting for its
        // kind, then its label.
        const labelled = Boolean(node.id);
        const numbered = readBoolKwarg(node, 'numbered', config, configKey, labelled);
        // An element with no number and no label is not registered: nothing could refer to it.
        if (!numbered && !labelled) {
          return;
        }
        const entry = registry.assign(
          registryType,
          node.id || null,
          { numbered, data: {}, node },
        );
        node.registryType = registryType;  // used by compile-time handlers
        // computedNumber is set later by fillNumbering(), after numberRegistry() runs.
        pending.push({ node, entry });
      });
    }

    // Visitors for section types. Sections are registered with numbered: false —
    // they become findable by label for <xref #sec:...> but are not sequentially
    // numbered through the registry (AUD-09 fix, sections only). The title is stored so a `<xref>` to an
    // UNnumbered section renders the section's title rather than its id-tail (#246/core).
    for (const tagname of SECTION_TAGNAMES) {
      visitors.set(tagname, (node) => {
        registry.assign('section', node.id || null, { numbered: false, data: { title: structuralTitleText(node) }, node });
      });
    }

    // Visitor for book-parts (chapters / parts / appendices). Registered numbered:false with their
    // title so a cross-reference to a chapter RESOLVES even when section numbering is off (#246/core: a
    // `<xref @ch:methods>` then shows "Methods", not an xref-error). When numbering is ON, numberSections
    // (#57 Layer 2) stamps the chapter/appendix number onto this same entry. This is the one place a
    // book-part is registered: stampSection registers nothing (#505).
    visitors.set('book-part', (node) => {
      registry.assign('book-part', node.id || null, { numbered: false, data: { title: structuralTitleText(node) }, node });
    });

    // Visitor for code-block nodes (canonical tagname 'code-block'; the gate
    // rewrites the sigil ```' to its canonical name before this plugin runs).
    // Code blocks are registered with numbered: false — they become findable
    // by colon-label for <xref @code:snippet> but are not sequentially
    // numbered (G4, PG-6).
    //
    // DELIBERATE REVERSIBLE CHOICE (G4 chat session, 2026-05-23): code blocks
    // are unnumbered. Switching to numbered listings later means changing
    // `numbered: false` to `numbered: true` here, adding `'code-block'` to
    // NUMBERED_TAGNAMES, and adding a CONFIG_KEY entry for 'code' — the same
    // mechanism figures and tables already use.
    visitors.set('code-block', (node) => {
      registry.assign('code', node.id || null, { numbered: false, data: {}, node });
    });

    // A glossary entry with an id (#794; interpreter.md, "Glossary entry registration"): findable by its label, as a
    // code block is, so <xref @term:otter> resolves into it (glossary-entry.md, "Cross-referencing"). Not numbered. Its
    // term is its name, as a section's title is (reply 29-91), so a reference to it prints the term, by the rule for a
    // target with a title; an empty term leaves the label's tail.
    visitors.set('glossary-entry', (node) => {
      const term = (Array.isArray(node.content) ? node.content : []).find((n) => isEnscribeTag(n, 'dt'));
      if (node.id) registry.assign('glossary-entry', node.id, { numbered: false, data: { title: plainWords(term?.content ?? []) }, node });
    });

    // Phase 4 slice 4a (2026-05-29): for books / scoped documents, use a
    // custom walker that tracks the current part's number (bookPartNumbers) and
    // section index, stamping each registered entry's `data.scope` with that
    // context. For articles (scope === 'none'), use the existing
    // discover() walk — no scope tracking, no behavior change.
    //
    // Wave-1 walk merge (M6+M7): note registration rides THIS walk on the
    // discover branch — the two visitor Maps have disjoint tagname keys
    // (asserted below: a silent Map-spread collision would drop a visitor),
    // both are register-only, and nothing between the old step 6 and step 7
    // consumed either registry. The merge is DISCOVER-BRANCH ONLY, and that is
    // the honest shape: walkWithScope wraps every visitor with a `_scope` stamp
    // notes must not acquire — so a scoped document keeps notes' own discover
    // walk, exactly as before the merge. (Both walks reach a table's cells, #475.)
    const notes = buildNoteRegistration(file);
    const scope = resolveCounterResetScope(tree.children, config);
    if (scope === 'none') {
      const merged = new Map([...notes.visitors, ...visitors]);
      if (merged.size !== notes.visitors.size + visitors.size) {
        throw new Error('numbering/notes visitor tagname collision — a visitor was silently dropped');
      }
      discover(tree, merged);
    } else {
      discover(tree, notes.visitors);
      const book = (tree.children ?? []).find((c) => isEnscribeTag(c, 'book')) ?? null;
      walkWithScope(tree.children ?? [], visitors, scope, bookPartNumbers(book));
    }
    notes.commit();

    if (file?.data) {
      file.data[ENSCRIBE_NUMBERING_PENDING] = pending;
      file.data[ENSCRIBE_COUNTER_RESET_SCOPE] = scope;
    }
  };
}

/**
 * Phase 4 slice 4a (2026-05-29): scope-aware tree walker. Like discover(),
 * but tracks two contextual counters during the walk:
 *
 *   - chapter:      the number bookPartNumbers gives the last numbered
 *                   top-level <book-part> walked into ("2", "A"; #560), or 0
 *                   before the first: a part that gets no number keeps it
 *                   (nested parts-containing-chapters use the outermost's).
 *   - sectionIndex: incremented on entering each outermost <section>
 *                   within the current chapter (book-part), reset to 0
 *                   on each chapter change. Only consulted when
 *                   scope === 'section'.
 *
 * Visitors are called with the node only (matching discover()'s contract). Each is wrapped so that, once it has run,
 * the node it visited carries the scope it stands in (`node._scope = { chapter, section }`), which the post-pass copies
 * to its registry entry. Like discover(), the walk reaches a table's cells by the shared descent (#475).
 *
 * @param {Array} nodes
 * @param {Map<string, function>} visitors
 * @param {string} scope — 'chapter' | 'section'
 * @param {Map<object, string>} partNumbers — each numbered top-level part's number (bookPartNumbers)
 */
function walkWithScope(nodes, visitors, scope, partNumbers) {
  globalThis.__enscribeWalkTally?.('walkWithScope');   // walk-budget guard hook
  let chapter = 0;
  let sectionIndex = 0;
  let insideBookPart = false;
  let insideSection = false;

  // Module-level "current scope" the visitor reads. Use the visitors Map's
  // sentinel slot — visitors are functions that close over this enclosing
  // scope through walkWithScope's outer `pending`/`registry`. Since the
  // visitor closures are built in enscribeNumbering(), we rebind them
  // here to wrap them with scope-stamping behavior.
  const wrappedVisitors = new Map();
  for (const [tagname, fn] of visitors) {
    wrappedVisitors.set(tagname, (node) => {
      // Run the original visitor (which calls registry.assign and pushes
      // a pending entry whose entry.data is shared with the registry
      // entry). After the call, the most-recently-pushed entry's data
      // gets the scope stamp.
      fn(node);
      // The visitor's registry.assign produces the entry that just got
      // pushed to `pending`. We can't easily reach into pending here, but
      // we can stash a scope marker on the node itself; the post-pass
      // copies node._scope to entry.data.scope.
      node._scope = { chapter, section: sectionIndex };
    });
  }

  function visit(node) {
    if (node == null) return;

    // Entering a top-level book-part: its elements carry the number its heading
    // gets (bookPartNumbers, #560): a chapter's number, an appendix's letter.
    // The section count starts again with it. A part that gets no number (the
    // front matter, a `-numbered` chapter or appendix, the other back matter)
    // leaves the number as it was: 0 before the first chapter (no chapter
    // number before an element's own; fillNumbering counts them in one group),
    // the last part's after one, as LaTeX's book class counts. Nested
    // book-parts (parts containing chapters) do NOT get their own number —
    // they use the outermost's, so figures inside <part 1><chapter 1> count
    // with the part.
    let enteredBookPart = false;
    let enteredSection = false;
    if (isEnscribeTag(node) && node.tagname === 'book-part' && !insideBookPart) {
      const number = partNumbers.get(node);
      if (number != null) {
        chapter = number;
        sectionIndex = 0;
      }
      // insideBookPart marks the top-level part: a book-part nested in it
      // (a chapter inside a part) takes no number of its own here and does
      // not start the section count again. bookPartNumbers numbers only
      // top-level parts, so the guard holds the section count, not the number.
      insideBookPart = true;
      enteredBookPart = true;
    } else if (
      isEnscribeTag(node) && node.tagname === 'section' &&
      !insideSection && scope === 'section'
    ) {
      sectionIndex += 1;
      insideSection = true;
      enteredSection = true;
    }

    if (isEnscribeTag(node)) {
      const visitor = wrappedVisitors.get(node.tagname);
      if (visitor) visitor(node);
      if (Array.isArray(node.content) && !node.isOpaqueContent) {
        for (const child of node.content) visit(child);
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
    // A table's cells, and what a tag carries beside its content (`parts`), by the shared descent, in discover()'s
    // order (#475): a float in a cell is numbered under a scoped counter as under none.
    descendCarried(node, (nodes) => { for (const child of nodes) visit(child); });

    if (enteredBookPart) insideBookPart = false;
    if (enteredSection) insideSection = false;
  }

  for (const root of nodes) visit(root);
}

/**
 * Fill computedNumber on each pending node from the registry entry.
 *
 * Must be called after registry.numberRegistry() has run. Reads
 * file.data.enscribeNumberingPending and sets node.computedNumber = entry.number
 * (a positive integer for numbered entries, null for unnumbered).
 *
 * Phase 4 slice 4a (2026-05-29): when the document's counter-reset-scope
 * is 'chapter' or 'section', renumbers entries within each scope before
 * filling. The visitor (walkWithScope) stamped each node with `_scope =
 * { chapter, section }`; we group entries by (type, scope) and assign
 * 1-based per-group numbers. The entry's data.scope is preserved so
 * xref-resolution can render prefix paths ("Figure 1.3").
 *
 * For 'none' scope (default for articles), the original global numbering
 * stands — no renumbering happens.
 *
 * @param {import('vfile').VFile} file
 */
export function fillNumbering(file) {
  const pending = file?.data?.[ENSCRIBE_NUMBERING_PENDING] ?? [];
  const scope = file?.data?.[ENSCRIBE_COUNTER_RESET_SCOPE] ?? 'none';

  if (scope === 'none') {
    for (const { node, entry } of pending) {
      node.computedNumber = entry.number;
    }
    return;
  }

  // Scoped: renumber per (registryType, scope-key) group.
  // First, propagate node._scope onto entry.data.scope so xref-resolution
  // can access it (entries are reachable from the registry's label
  // index by colon-id).
  for (const { node, entry } of pending) {
    if (node._scope) {
      entry.data = entry.data || {};
      entry.data.scope = node._scope;
    }
  }

  // Group pending entries by registry type, then by scope-key: every counted
  // kind starts again where the scope says, a box, a remark, a proof and a
  // minipage as a figure does (#560; Ariel, 2026-12-24: "Everything the same").
  // Only the counted kinds are pending; sections and the like are not.
  const groups = new Map(); // `${type}|${chapter}|${section}` → entries[]
  for (const p of pending) {
    if (!p.entry.numbered) continue;
    const type = p.entry.type;
    const sc = p.entry.data?.scope ?? { chapter: 0, section: 0 };
    const scopeKey = scope === 'chapter'
      ? `${type}|${sc.chapter}`
      : `${type}|${sc.chapter}|${sc.section}`;
    if (!groups.has(scopeKey)) groups.set(scopeKey, []);
    groups.get(scopeKey).push(p);
  }

  // Renumber each group 1-based in document order (pending preserves
  // document order).
  for (const entries of groups.values()) {
    let n = 0;
    for (const p of entries) {
      n += 1;
      p.entry.number = n;
    }
  }

  // Fill computedNumber on nodes from (now-renumbered) entries.
  for (const { node, entry } of pending) {
    node.computedNumber = entry.number;
  }
}

// ─── Section numbering (#57) ─────────────────────────────────────────────────
//
// Optional hierarchical section numbering, computed at build time so the number
// is REAL content (cross-references render it, JATS carries it, no-JS/archival readers
// see it) — not a CSS counter. Gated by the `number-sections` config key, which
// resolveNumberSections (below) reads and whose comment states the default. When
// off, numberSections is a no-op, so nothing is stamped and emission is unchanged.
//
// The number is a dotted hierarchical string ("3.1.2") — the CANONICAL number.
// Body sections: top component is the section index (articles) or the chapter
// index (books, so "3.1" = chapter 3 §1). It is stamped on the element's TITLE
// node and on no other node (#497): the title is the node that displays it, and
// schemaDispatch prints a <section-number> for whichever node carries the stamp.
// Every reader of the number (the HTML render, the JATS <label>, the book
// scaffold's rail entries) reads it there. It is also written onto the section's
// registry entry (so cross-references render it via the existing computeXrefText — one
// registry, one source of truth). Presentation (separators, "Chapter N" framing)
// is the theme's job.

const SECTION_TAG_SET = new Set(SECTION_TAGNAMES);

/** Structural children of a node (enscribeTag content, or mdast children). */
function structuralChildren(node) {
  if (Array.isArray(node?.content)) return node.content;
  if (Array.isArray(node?.children)) return node.children;
  return [];
}

function findRegionChild(node, tagname) {
  return structuralChildren(node).find((c) => isEnscribeTag(c, tagname)) ?? null;
}

/** A section / book-part's title text, or null — the cross-reference label when the heading is unnumbered
 *  (#246/core: numbering is opt-in, so a `<xref>` to an unnumbered heading shows its title). */
function structuralTitleText(node) {
  const title = findTitleNode(node);
  if (!title) return null;
  const text = plainWords(title);
  return text || null;
}

/**
 * Resolve whether section/heading numbering is on. **Default OFF for every document type**
 * (#246/core) — an author opts IN with `<config number-sections>` (or `=true`). Previously books
 * defaulted ON via a `<book>` heuristic; that heuristic is removed, so a book now renders headings
 * unnumbered unless the document asks for numbers. Float numbering (figures / tables / equations) is
 * independent and stays ON. When a heading is unnumbered, a `<xref>` to it falls back to the heading's
 * TITLE (see computeXrefText), so section/book-part registry entries carry their title text for that purpose.
 *
 * (A website composes one page at a time — each page numbers NATIVELY through this same resolver, an
 * article as an article and a book page as a book; #320. Website-wide heading opt-in still waits on
 * master `<config>` threading into the page pass — the tracked follow-on — so a website's pages are
 * unnumbered until each page asks for numbers.)
 */
function resolveNumberSections(treeChildren, config) {
  const cv = config?.get?.('number-sections');
  return cv === true || cv === 'true';
}

/**
 * Resolve the deepest heading level that receives a number (#218). Config `number-depth`
 * (a non-negative integer); default ALL levels (Infinity). INDEPENDENT of `toc-depth`
 * (which bounds the contents LISTING, in the compiler) — a heading may be numbered but not
 * listed, or listed but not numbered. For a book the chapter/appendix heading is level 1
 * and its sections level 2 (so number-depth=2 numbers chapters + their direct sections).
 */
function resolveNumberDepth(config) {
  const n = parseInt(config?.get?.('number-depth'), 10);
  return Number.isFinite(n) && n >= 0 ? n : Infinity;
}

/**
 * Stamp a section's / book-part's computed number on its title node (the one node
 * that displays it — see the block comment above) and on its registry entry (for
 * cross-references). The container node itself is NOT stamped (#497): schemaDispatch
 * prints the number for any node that carries the stamp, so a stamp on the
 * container would print a second copy outside its title.
 */
function stampSection(node, num, registry) {
  const title = findTitleNode(node);
  if (title) title.computedSectionNumber = num;
  if (node.id) {
    // The element's own entry, the one the numbering visitor made: every section and book-part has
    // one (#246), whatever the form of its id. Nothing is registered here (#505).
    const entry = registry.lookup(node.tagname === 'book-part' ? 'book-part' : 'section', node.id);
    if (entry) entry.number = num; // a string ("1" / "A" / "3.1.2"); computeXrefText renders it
  }
}

/**
 * Number a level of the section tree. `prefix` is the parent's number ('' at the
 * article top level, the chapter index for a book chapter, a letter for an
 * appendix — Layer 2). Recurses into each section's nested sub-sections.
 */
function numberSectionLevel(nodes, prefix, registry, maxDepth = Infinity, level = 1) {
  if (level > maxDepth) return; // #218 number-depth: this level (and deeper) is past the cutoff.
  let i = 0;
  for (const n of nodes) {
    if (isEnscribeTag(n) && SECTION_TAG_SET.has(n.tagname)) {
      // #218 -numbered: outside the numbered sequence — no number, the counter does NOT advance
      // (the next numbered sibling continues unbroken), and the subtree is unnumbered (not recursed).
      // Default (numbered) is absent from node.booleans; only an explicit -numbered opts out (#230).
      if (n.booleans?.numbered === false) continue;
      i += 1;
      const num = prefix ? `${prefix}.${i}` : String(i);
      stampSection(n, num, registry);
      numberSectionLevel(structuralChildren(n), num, registry, maxDepth, level + 1);
    }
  }
}

/**
 * Section-numbering pass. Runs after numberRegistry()/fillNumbering() (so the
 * section registry entries exist) and before xref-resolution (so cross-references see
 * the numbers). No-op when numbering is off.
 *
 * @param {import('mdast').Root} tree
 * @param {import('vfile').VFile} file
 */
export function numberSections(tree, file) {
  const config = file?.data?.[ENSCRIBE_CONFIG] ?? null;
  if (!resolveNumberSections(tree.children, config)) return;
  const registry = ensureRegistry(file);
  const maxDepth = resolveNumberDepth(config); // #218: deepest numbered level; default Infinity (all).

  const docRoot = (tree.children ?? []).find(
    (c) => isEnscribeTag(c, 'article') || isEnscribeTag(c, 'book'),
  );
  if (!docRoot) return;

  // A top book-part heading (chapter / appendix / article-appendix) is level 1, its sections level 2.
  // #218: skip a `-numbered` part (no label, the counter does NOT advance — caller `continue`s
  // before the idx bump); number the heading only within number-depth (level 1 ≤ maxDepth); its
  // sections recurse at level 2 (so number-depth=2 numbers chapters + their direct sections).
  const numberBookPart = (part, label) => {
    if (maxDepth >= 1) stampSection(part, label, registry);
    numberSectionLevel(structuralChildren(part), label, registry, maxDepth, 2);
  };

  if (isEnscribeTag(docRoot, 'article')) {
    const body = findRegionChild(docRoot, 'article-body');
    if (body) numberSectionLevel(structuralChildren(body), '', registry, maxDepth, 1);
    // #100: article appendices (book-part-type="appendix" in <article-back>, the
    // article projection of <appendix>) join #57's appendix letter scheme — `A`,
    // `A.1` — exactly as book-back appendices do below. Same stamp + section
    // prefix, so "Appendix A" cross-references resolve identically.
    const articleBack = findRegionChild(docRoot, 'article-back');
    if (articleBack) {
      let appendixIdx = 0;
      for (const part of structuralChildren(articleBack)) {
        if (!isEnscribeTag(part, 'book-part')) continue;
        if ((part.kwargs?.type ?? 'other') !== 'appendix') continue;
        if (part.booleans?.numbered === false) continue; // #218/#230: -numbered — no letter, no advance.
        const letter = String.fromCharCode(65 + appendixIdx); // A, B, C, …
        appendixIdx += 1;
        numberBookPart(part, letter);
      }
    }
    return;
  }

  // Book: number every book-part heading (#57 Layer 2) by bookPartNumbers, the rule its elements' chapter
  // number follows too (#560): a chapter's arabic number prefixes its sections ("3.1"), an appendix's letter
  // its sections ("A.1"). Front-matter and non-appendix back-matter are conventionally unnumbered, so they
  // are left alone.
  for (const [part, number] of bookPartNumbers(docRoot)) numberBookPart(part, number);
}

/**
 * The number each top-level part of a book gets (#57 Layer 2; #560): a body part (a chapter, a part, …) its arabic
 * number, counting only the parts in the sequence; an appendix in the back its letter. A part outside the sequence
 * (`-numbered`), the front matter and the other back matter get none. One rule for the part's heading
 * (numberSections) and for the chapter number before its elements' own (walkWithScope), so the two cannot disagree.
 * It numbers the parts whether or not the book shows its headings' numbers: `counter-reset-scope=chapter` numbers
 * elements by chapter without them.
 *
 * @param {object|null} book - the `<book>` node; anything else has no parts to number (an empty Map)
 * @returns {Map<object, string>} each numbered part's node → its number ("1", "A")
 */
function bookPartNumbers(book) {
  const numbers = new Map();
  if (!isEnscribeTag(book, 'book')) return numbers;
  const number = (region, counts, label) => {
    let n = 0;
    for (const part of structuralChildren(findRegionChild(book, region))) {
      if (!isEnscribeTag(part, 'book-part') || !counts(part.kwargs?.type ?? 'other')) continue;
      if (part.booleans?.numbered === false) continue; // #218/#230: -numbered — no number, no advance.
      n += 1;
      numbers.set(part, label(n));
    }
  };
  number('book-body', isBodyBookPart, String);
  number('book-back', (type) => type === 'appendix', (n) => String.fromCharCode(64 + n)); // A, B, C, …
  return numbers;
}
