// Note placement plugin — splice __note-marker nodes, build __note-list(s).
//
// Runs after enscribeCiteResolution (step 10). At this point:
//   - <note> nodes are still in the tree at their authored positions
//   - Their content arrays contain resolved __xref-marker / __cite-marker nodes
//     (because cross-reference and cite resolution ran while notes were in the tree)
//   - file.data.enscribeNotesPending holds { node, entry } pairs in document order
//   - entry.number is set (numberRegistry() ran at enscribeApplyNumbers, step 8)
//
// Steps:
//   1. Build a section-membership map BEFORE walkReplace mutates the tree.
//      For each top-level <section> (children of <article-body>), walk its
//      subtree to find which pending-note nodes live inside it. Notes outside
//      every top-level section (e.g. front-matter, between sections) are the
//      "residual" set that goes to <article-back>.
//   2. Build a lookup Map<noteNode, entry> from enscribeNotesPending.
//   3. Walk the tree with walkReplace; for each <note> node found in the map,
//      build a __note-marker (number now known) and splice it in place. After
//      this pass, the original <note> nodes are removed from the tree (but
//      pending still holds references to them; the section-membership map
//      built in step 1 stays valid).
//   4. Build the per-section foot-note collections (Phase 2 slice — per-
//      section footnote collection, formerly PG-1): for each top-level
//      section that contains foot-placed notes, build a __note-list
//      (class "footnotes") and inject it at the end of that section's
//      content. Section-collected foot-notes are removed from the residual
//      set so they don't also appear in <article-back>.
//   5. Build the residual __note-list (end + margin + any foot-notes outside
//      top-level sections) and inject it into <article-back>, prepended
//      before any existing back-matter. If the residual set is empty, no
//      article-back list is emitted (don't emit empty lists).
//
// Numbering is global across the document — registry.numberRegistry()
// assigned numbers in document-order at step 8, before this plugin runs.
// Per-section grouping doesn't disturb the numbering; a section's list
// contains items numbered by their authored position in the document, which
// is the conventional behavior for sequential footnote numbering across
// sectioned documents.
//
// Outermost collection: notes inside a nested sub-section are collected
// into their outermost ancestor section's list (not into a nested
// sub-section list). The walk in step 1 captures every note descended from
// a top-level section, regardless of nesting depth.
//
// The internal nodes produced — __note-marker, __note-list-item, __note-list —
// are structurally identical to what fillNotes produced previously. The handlers
// in handlers/notes.js are unchanged.

import { makeTag, makeInternalMarker, isEnscribeTag } from '../../core/tag.js';
import { walkReplace } from '../../core/walkers/walk-replace.js';
import { descendCarried } from '../../core/walkers/cell-descent.js';
import { ENSCRIBE_NOTES_PENDING, ENSCRIBE_CONFIG } from '../../core/file-data-keys.js';
import { findTag } from '../lib/ast-helpers.js';
import { findOrCreateBackMatter } from '../lib/back-matter.js'; // #264: shared home
import { resolveConfigEnum } from '../lib/config-helpers.js';
import { isBookRegionTag } from '../lib/book-regions.js';
import { notePlacement } from './notes.js';
import { markMadeFrom } from '../../core/emd-from.js';


// ─── Top-level collection-unit helpers ────────────────────────────────────────

/**
 * Find the top-level structural collection units, in authored order. The unit
 * is what per-scope footnote collection groups by. Two scopes today:
 *
 *   'section' (article default; slice 7001aaa behavior):
 *      top-level units = sections (direct children of <article-body>).
 *      Books in this scope: top-level units = sections inside each book-part's
 *      content, flattened in document order.
 *
 *   'chapter' (book default; matches book.md's note-position: chapter-end):
 *      top-level units = book-parts (direct children of <book-body> plus
 *      those routed to book-front / book-back). Articles in this scope:
 *      effectively no top-level units (no book-parts exist) — falls through
 *      to the 'document' behavior.
 *
 *   'document':
 *      top-level units = [] (everything is residual).
 *
 * Phase 4 slice 4a (2026-05-29): generalized from the article-only
 * findTopLevelSections. The 'section' path preserves the slice-7001aaa
 * behavior for articles (zero-diff).
 *
 * @param {Array} treeChildren — root.children
 * @param {string} scope — 'document' | 'chapter' | 'section'
 * @returns {Array} top-level structural-unit nodes (enscribeTag objects)
 */
function findCollectionUnits(treeChildren, scope) {
  if (scope === 'document') return [];

  const book = findTag(treeChildren, 'book');
  if (book) {
    if (scope === 'chapter') {
      // Per-book-part collection. Gather book-parts from front/body/back
      // in document order. Nested book-parts (parts containing chapters)
      // are NOT individually collected — the outermost book-part absorbs
      // their notes (matches the "outermost-section" rule's parallel for
      // books).
      const units = [];
      for (const region of book.content ?? []) {
        if (!isEnscribeTag(region)) continue;
        if (!isBookRegionTag(region.tagname)) continue;
        for (const child of region.content ?? []) {
          if (isEnscribeTag(child) && child.tagname === 'book-part') {
            units.push(child);
          }
        }
      }
      return units;
    }
    // scope === 'section': sections inside each book-part's content,
    // flattened. Recurse through nested book-parts.
    const units = [];
    function collectSectionsFromBookPart(bookPart) {
      for (const child of bookPart.content ?? []) {
        if (!isEnscribeTag(child)) continue;
        if (child.tagname === 'section') units.push(child);
        else if (child.tagname === 'book-part') collectSectionsFromBookPart(child);
      }
    }
    for (const region of book.content ?? []) {
      if (!isEnscribeTag(region)) continue;
      if (!isBookRegionTag(region.tagname)) continue;
      for (const child of region.content ?? []) {
        if (isEnscribeTag(child) && child.tagname === 'book-part') {
          collectSectionsFromBookPart(child);
        }
      }
    }
    return units;
  }

  // Article tree. 'chapter' scope is meaningless for articles (no book-parts);
  // fall through to no-units (everything becomes residual → article-back).
  if (scope === 'chapter') return [];
  // scope === 'section' — original behavior.
  const article = findTag(treeChildren, 'article');
  if (!article) return [];
  const body = findTag(article.content ?? [], 'article-body');
  if (!body) return [];
  return (body.content ?? []).filter(c => isEnscribeTag(c, 'section'));
}

/**
 * Determine the effective note-scope for a document, per Phase 4 slice 4a
 * note-scope config knob.
 *
 * Defaults:
 *   - article documents: 'section' (preserves slice 7001aaa behavior)
 *   - book documents:    'chapter' (matches book.md's note-position: chapter-end)
 *
 * Overrides via <config note-scope="...">. Valid values:
 * 'document' | 'chapter' | 'section'.
 *
 * @param {Array} treeChildren — root.children
 * @param {Map|null} config
 * @returns {string} 'document' | 'chapter' | 'section'
 */
// note-scope: document|chapter|section; default chapter for books, section otherwise.
// Shares resolveConfigEnum (F8) with counter-reset-scope — only the allowed set + the
// two defaults differ.
const NOTE_SCOPES = new Set(['document', 'chapter', 'section']);
function resolveNoteScope(treeChildren, config) {
  return resolveConfigEnum(treeChildren, config, 'note-scope', NOTE_SCOPES, 'chapter', 'section');
}

/**
 * Walk a subtree and return every descendant node in `targetNodes`. Uses
 * reference identity (Set lookup), not structural matching, so a note
 * node found in the tree maps to the same object pending holds.
 *
 * Recurses into both `.children` (mdast nodes) and `.content` arrays
 * (enscribeTag content). The walk does not stop at any boundary —
 * notes inside any depth of nesting under the given root are collected.
 *
 * @param {object} root — subtree root (any node with children/content)
 * @param {Set<object>} targetNodes — set of node references to collect
 * @returns {Array<object>} matched nodes in DFS pre-order
 */
function collectMatchingNodes(root, targetNodes) {
  const found = [];
  const visit = (node) => {
    if (node == null) return;
    if (targetNodes.has(node)) found.push(node);
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) visit(child);
    }
    // What a node carries beside its body (a caption read from an attribute, a parsed cell): its notes are the
    // document's too, in its order (the shared descent, cell-descent.js).
    descendCarried(node, (nodes) => { for (const child of nodes) visit(child); });
  };
  visit(root);
  return found;
}

// #190 <endnotes> placement marker. Deep-find an author <endnotes> in a subtree,
// returning the array + index that holds it, so the collected note-list can replace it
// in place. A chapter's <endnotes> nests under the chapter's section (the heading wraps
// the trailing content), so the search descends both .content and .children. Unlike
// <bibliography>, <endnotes> is NOT a BACK_MATTER_TAGS boundary, so a child's marker is
// already absorbed into its book-part by book-structuring — no chapter-scoped stamping.
function findEndnotesWithParent(root) {
  for (const arr of [root.content, root.children]) {
    if (!Array.isArray(arr)) continue;
    const idx = arr.findIndex((n) => isEnscribeTag(n, 'endnotes'));
    if (idx !== -1) return { parent: arr, index: idx };
    for (const child of arr) {
      if (child && typeof child === 'object') {
        const found = findEndnotesWithParent(child);
        if (found) return found;
      }
    }
  }
  return null;
}

// #406: a placement marker must never render raw. Remove every remaining <endnotes>
// marker (deep) so a stray, extra, or (on the zero-notes path) empty <endnotes>
// renders NOTHING rather than leaking a bare `<endnotes></endnotes>` shell. Used
// both on the zero-notes early return and after residual placement below.
function sweepStrayEndnotes(treeChildren) {
  let stray;
  while ((stray = findEndnotesWithParent({ content: treeChildren }))) {
    stray.parent.splice(stray.index, 1);
  }
}

// ─── List-item builder (shared by per-section + residual passes) ──────────────

/**
 * Build a __note-list-item internal marker from a pending entry.
 * Same shape as the pre-PG-1 implementation; factored out so the per-
 * section and residual passes share the construction.
 *
 * @param {{ node: object, entry: object }} pendingEntry
 * @returns {object} __note-list-item internal-marker tag
 */
function makeNoteListItem({ node: noteNode, entry }) {
  const { id: noteId } = entry;
  const number = entry.number;
  const refId = entry.refId; // computed once in enscribeNotePlacement; see the stamp loop there
  const placement = notePlacement(noteNode);
  const sidenote = placement === 'margin';
  return makeInternalMarker('__note-list-item', {
    id: noteId,
    kwargs: { number, refId, sidenote },
    content: Array.isArray(noteNode.content) ? noteNode.content : [],
  });
}

/**
 * Compute the CSS class for a __note-list given the set of placements
 * its items carry.
 *
 *   'endnotes'  — only end notes
 *   'footnotes' — only foot notes
 *   'notes'     — mixed (includes side, or mix of end+foot)
 *
 * @param {Set<'end'|'foot'|'side'>} placements
 * @returns {string[]}
 */
function listClassFor(placements) {
  if (placements.size === 1 && placements.has('foot')) return ['footnotes'];
  if (placements.size === 1 && placements.has('end')) return ['endnotes'];
  return ['notes'];
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * One free space before a note's marker (#613; interpreter.md, enscribeNotePlacement, "One free space before the
 * marker"): where the node before a note is text that ends in a space, a tab or one line break, that one character is
 * left out, so the number sits against the word. A second space stays. The source is not touched.
 */
function takeFreeSpace(node) {
  if (node?.type === 'text') node.value = node.value.replace(/(?:\r\n|[ \t\n\r])$/, '');
}

/**
 * Unified plugin. Runs after cite-resolution. Splices __note-marker nodes
 * into the tree at authored positions; collects foot-placed notes into
 * per-top-level-section __note-lists at the end of each containing section;
 * collects residual notes (end + side + foot-notes outside any top-level
 * section) into a single article-back __note-list.
 *
 * Must be called after registry.numberRegistry() has assigned entry.number
 * (which happens in enscribeApplyNumbers, step 8).
 *
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeNotePlacement() {
  return (tree, file) => {
    const pending = file?.data?.[ENSCRIBE_NOTES_PENDING];
    if (!pending || pending.length === 0) {
      // #406: with zero notes there is no list to place, but an authored <endnotes>
      // placement marker must still not render raw ("a marker must never render raw").
      // Sweep any stray marker(s) so the zero-notes path renders NOTHING, not a bare
      // <endnotes></endnotes> shell (the leak the #406 investigation found).
      sweepStrayEndnotes(tree.children);
      return;
    }

    // Compute each note's marker id (noteref-N) ONCE and stamp it on the registry entry, so the
    // marker (Step 3) and the list-item (makeNoteListItem) read the same `entry.refId` instead of
    // each rebuilding `noteref-${number}` — they must agree, and a single source is the only way
    // a later rewrite (e.g. the minipage scope-qualification) keeps them in lockstep. entry.number
    // is set by now (numberRegistry ran in apply-numbers, before this placement step).
    for (const { entry } of pending) entry.refId = `noteref-${entry.number}`;

    // ─── Step 1: collection-unit-membership map ────────────────────────
    //
    // BEFORE walkReplace mutates the tree. For each top-level collection
    // unit (sections for the 'section' scope; book-parts for the
    // 'chapter' scope; none for 'document' scope), walk its subtree to
    // find which pending-note nodes live inside it. After this step we
    // know, per note, which unit (if any) collects it.
    //
    // Phase 4 slice 4a (2026-05-29): generalized from article-only
    // top-level <section> to support book documents with a
    // <config note-scope> knob (defaulting to 'chapter' for books and
    // 'section' for articles).
    const config = file?.data?.[ENSCRIBE_CONFIG] ?? null;
    const scope = resolveNoteScope(tree.children, config);
    const pendingNoteSet = new Set(pending.map(p => p.node));
    const collectionUnits = findCollectionUnits(tree.children, scope);
    const noteToUnit = new Map(); // noteNode → top-level collection unit
    for (const unit of collectionUnits) {
      const containedNotes = collectMatchingNodes(unit, pendingNoteSet);
      for (const noteNode of containedNotes) {
        noteToUnit.set(noteNode, unit);
      }
    }

    // ─── Step 2: lookup map for the splice walk ────────────────────────
    //
    // pending.node references are the same objects as in the tree (no deep
    // copy was made during registration), so Map lookup by reference
    // equality works.
    const noteMap = new Map(pending.map(p => [p.node, p.entry]));

    // ─── Step 3: walkReplace splices __note-marker nodes in place ──────
    //
    // entry.number is now set; noteref-N IDs are computed here. The
    // defensive check (entry guard) handles the pathological case of an
    // unregistered note node (which should not occur after enscribeNotes
    // has run). After this pass, the original <note> nodes are removed
    // from the tree; the section-membership map from Step 1 stays valid
    // because it keys off note-node references.
    const replaceNote = (noteNode, siblings, index) => {
      // walkReplace intentionally does not descend into a matching node. Notes can
      // contain notes, though, and their inner markers must be resolved before the
      // outer note is moved into its list item (#1020).
      if (Array.isArray(noteNode.content)) {
        walkReplace(noteNode.content, 'note', replaceNote);
      }
      const entry = noteMap.get(noteNode);
      if (!entry) return [noteNode]; // defensive: unregistered note stays in place
      const { id: noteId } = entry;
      const number = entry.number;
      const refId = entry.refId; // computed once in enscribeNotePlacement; see the stamp loop there
      takeFreeSpace(siblings[index - 1]);
      return [makeInternalMarker('__note-marker', {
        kwargs: { noteId, number, refId },
        content: [],
      })];
    };
    walkReplace(tree.children, 'note', replaceNote);

    // ─── Step 4: per-unit collection by scope ──────────────────────────
    //
    // Split pending into per-unit buckets + residual. Which placements
    // collect per-unit depends on scope:
    //   - 'section' scope (article default): only placement=foot collects
    //     per-section; everything else (end / margin / foot outside any
    //     section) goes to residual. Preserves slice 7001aaa behavior.
    //   - 'chapter' scope (book default): both placement=foot AND
    //     placement=end collect per-book-part (the chapter-end convention
    //     book.md L17-20 anticipated; per `note-position: chapter-end`).
    //     placement=margin goes to residual too — its content is projected
    //     into the margin column from the residual list (#333).
    //   - 'document' scope: no per-unit collection — all collect to
    //     back-matter as residual.
    const unitBuckets = new Map(); // unit → pending entries (in document order)
    const residual = [];
    for (const p of pending) {
      const placement = notePlacement(p.node);
      const containingUnit = noteToUnit.get(p.node) ?? null;
      const collectsPerUnit =
        containingUnit !== null && (
          (scope === 'section' && placement === 'foot') ||
          (scope === 'chapter' && (placement === 'foot' || placement === 'end'))
        );
      if (collectsPerUnit) {
        if (!unitBuckets.has(containingUnit)) unitBuckets.set(containingUnit, []);
        unitBuckets.get(containingUnit).push(p);
      } else {
        residual.push(p);
      }
    }

    // Inject per-unit lists. Iterate units in authored order
    // (unitBuckets preserves insertion order from the collectionUnits
    // loop above, which itself is in authored order). Each per-unit
    // list is class="footnotes" (only foot notes by construction).
    // Append to the end of the unit's content so the list sits below
    // the unit's body. Empty buckets — units with no foot-notes —
    // produce no list (we never insert into unitBuckets for them, so
    // this branch doesn't fire).
    // Iterate collection units in authored order. #190 <endnotes>: if the unit (chapter)
    // placed an <endnotes> marker, render its collected block AT the marker; else append
    // at the unit's end (the default). A unit with a marker but no collected notes drops
    // the empty marker. listClassFor handles the foot/end mix per the chapter-end convention.
    for (const unit of collectionUnits) {
      const unitPending = unitBuckets.get(unit);
      // Only a BOOK collects end-notes per chapter, so only a chapter (scope=chapter) honors an
      // in-unit <endnotes> marker. For an article (scope=section) the per-unit list is footnotes —
      // an <endnotes> marker there relocates the document-level end-notes residual (Step 5).
      const at = scope === 'chapter' ? findEndnotesWithParent(unit) : null;
      if (unitPending && unitPending.length > 0) {
        const items = unitPending.map(makeNoteListItem);
        const placements = new Set(unitPending.map(({ node }) => notePlacement(node)));
        const list = makeInternalMarker('__note-list', {
          classes: listClassFor(placements),
          content: items,
        });
        if (at) {
          at.parent.splice(at.index, 1, ...markMadeFrom([list], at.parent[at.index]));   // the list carries its tag's link
        } else {
          if (!Array.isArray(unit.content)) unit.content = [];
          unit.content.push(list);
        }
      } else if (at) {
        at.parent.splice(at.index, 1); // marker, no notes in this unit → drop it
      }
    }

    // ─── Step 5: residual __note-list — at a document-level <endnotes>, else back-matter ──
    //
    // After Step 4 consumed every per-chapter marker, any remaining <endnotes> is a
    // document-level placement marker. Place the residual block at it (the first one);
    // else default to back-matter (article-back / book-back). Build only if there are
    // residual notes — don't emit an empty list.
    const docMarker = findEndnotesWithParent({ content: tree.children });
    if (residual.length > 0) {
      const items = residual.map(makeNoteListItem);
      const placements = new Set(residual.map(({ node }) => notePlacement(node)));
      const noteList = makeInternalMarker('__note-list', {
        classes: listClassFor(placements),
        content: items,
      });
      if (docMarker) {
        docMarker.parent.splice(docMarker.index, 1, ...markMadeFrom([noteList], docMarker.parent[docMarker.index]));
      } else {
        const back = findOrCreateBackMatter(tree.children);
        if (back) {
          back.content.unshift(noteList);
        } else {
          // #406: findOrCreateBackMatter returns null when the tree has neither an
          // <article> nor a <book> root — the three rootless shapes the investigation
          // confirmed: a website master rendered directly, a standalone
          // <meta type=book-part> chapter, and a root-level <book-part> in an untyped
          // document. Never lose the note bodies: IMPROVISE a home at the document's
          // end — the SAME __note-list the normal path emits (heading + items, no
          // parallel variant), placed as the last root element. (Ariel #406: "End of
          // the document is correct for all cases.")
          tree.children.push(noteList);
        }
      }
    } else if (docMarker) {
      docMarker.parent.splice(docMarker.index, 1); // marker, no residual → drop it
    }

    // Defensive: a document has at most one residual block, so remove any further stray
    // <endnotes> markers — a marker must never render raw.
    sweepStrayEndnotes(tree.children);
  };
}
