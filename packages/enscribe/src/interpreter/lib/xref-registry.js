// Cross-reference registry harvest (lazy live book rendering, L1 — #204).
//
// A book's GLOBAL pass (proc.runSync) numbers every referenceable target and
// resolves every <xref> against the numbering registry (core/registry.js, on
// file.data.enscribeRegistry) — WITHOUT rendering. This harvests that registry,
// plus titles read off the tree, into a self-contained Map:
//
//   anchor (colon-id)  ->  { number, title, type }
//
// It is a READ-ONLY product of the global pass for the per-chapter render and the
// L3 cross-chapter preview: a cross-chapter <xref> whose target chapter is never
// rendered still has its number+title here. It reuses numbering's output and NEVER
// re-numbers — `number` is formatted exactly as a cross-reference renders it (via
// formatScopedNumber), so a harvested number equals the cross-reference text.

import { ENSCRIBE_REGISTRY, ENSCRIBE_XREF_REGISTRY } from '../../core/file-data-keys.js';
import { descendCarried } from '../../core/walkers/cell-descent.js';
import { formatScopedNumber } from './scoped-number.js';
import { isEnscribeTag } from './ast-helpers.js';
import { TITLE_TAGNAME_MAP, addressOf, titleTextOf } from './section-kinds.js';   // #506: the title rule's reader
import { plainWords } from './plain-words.js';


/**
 * The title/caption text of a referenceable node, number-free (the section-number
 * is a hast-render artifact added by schemaDispatch, never present in the mdast
 * title). Sections/book-parts: the text of their title element (the title rule, #506 —
 * every one has a title element, empty when untitled; never the body text). Floats
 * (fig/table/equation/…): the caption is the node's own pipe content.
 */
function titleOf(node) {
  if (TITLE_TAGNAME_MAP.has(node.tagname)) return titleTextOf(node);
  return plainWords(node);
}

/**
 * Harvest the cross-reference registry from a numbered tree (proc.runSync output).
 *
 * Walks the tree for every colon-id anchor, looks each up in the numbering registry
 * (file.data.enscribeRegistry) for its number + scope + type, and reads its title
 * off the node. The anchor set is exactly the registry's label index (every
 * referenceable target), since the registry was built from these same nodes.
 *
 * `chapter` records the id of the enclosing `<book-part>` (the chapter that OWNS the
 * anchor; a note's, wherever the book lists it, is the one that marks it), or null for
 * an anchor outside any book-part (an article, or book front/back-matter without one).
 * This is the field the separate-pages publisher (P1) and
 * the lazy live path (L2/L3) need to resolve a cross-CHAPTER reference to the page /
 * chapter that owns it: the chapter's address (addressOf).
 *
 * @param {object} tree - the numbered mdast tree
 * @param {object} file - the VFile carrying file.data[ENSCRIBE_REGISTRY]
 * @returns {Map<string, {number: string|null, title: string, type: string, chapter: string|null}>}
 *   also stored on file.data[ENSCRIBE_XREF_REGISTRY]
 */
export function harvestXrefRegistry(tree, file) {
  const registry = file?.data?.[ENSCRIBE_REGISTRY] ?? null;
  const out = new Map();
  const noteOwner = new Map();   // a note's id → the chapter that marks it, whose page lists it (#773)

  if (registry) {
    const visit = (node, chapter) => {
      if (node == null) return;
      // Entering a book-part sets the owning chapter for everything inside it.
      const owner = (isEnscribeTag(node, 'book-part')) ? addressOf(node) : chapter;
      if (isEnscribeTag(node, '__note-marker')) noteOwner.set(node.kwargs.noteId, owner);
      if (isEnscribeTag(node) && typeof node.id === 'string' && node.id.includes(':') && !out.has(node.id)) {
        const entry = registry.findByLabel(node.id);
        if (entry) {
          out.set(node.id, {
            // formatScopedNumber is the single source of truth computeXrefText uses,
            // so the harvested number is exactly the cross-reference display number.
            number: formatScopedNumber(entry.number, entry.data?.scope),
            title: titleOf(node),
            type: entry.type,
            chapter: owner,
          });
        }
      }
      const content = Array.isArray(node.content) ? node.content : null;
      if (content && !node.isOpaqueContent) for (const c of content) visit(c, owner);
      if (Array.isArray(node.children)) for (const c of node.children) visit(c, owner);
      descendCarried(node, (nodes) => { for (const c of nodes) visit(c, owner); });
    };
    visit(tree, null);
    // A list can precede the chapter that marks its notes (#999).
    for (const [id, owner] of noteOwner) {
      const entry = out.get(id);
      if (entry) entry.chapter = owner;
    }
  }

  if (file?.data) file.data[ENSCRIBE_XREF_REGISTRY] = out;
  return out;
}
