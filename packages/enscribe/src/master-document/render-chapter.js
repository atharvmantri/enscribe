// Per-chapter render entry (lazy live book rendering, L1 — #204).
//
// Renders a single <book-part> (chapter) to its HTML content fragment — byte-
// identical to that chapter's fragment within the full-book render. This is the
// engine half of lazy book rendering: the GLOBAL pass (proc.runSync) is cheap —
// it numbers every target and resolves every cross-reference WITHOUT rendering —
// and the expensive RENDER (mdast -> hast -> HTML; images, diagrams, tables, code)
// is bound here to one chapter, run only when that chapter is viewed (L2).
//
// WHY IT IS BYTE-IDENTICAL (the gate, confirmed): proc.runSync bakes every cross-
// chapter concern (ref text "figure 1.1", per-chapter numbering, per-chapter notes)
// into the tree. A <book-part> subtree taken from that tree is therefore self-
// contained; stringify-ing it is a pure projection of an already-resolved subtree.
// The only depth-sensitive detail is rehype-format's indentation, so the subtree is
// wrapped at its in-context nesting depth (book > book-body > book-part) before
// stringify — the book-part content is region-independent, so a fixed book-body
// wrapper reproduces the in-context indentation for any chapter.
//
// The `registry` (harvestCrossRefRegistry's output) is threaded for the L3 cross-
// chapter preview overlay: a cross-chapter <ref> whose rich target was never
// rendered falls back to the registry's number+title. The rendered fragment itself
// does NOT need it under L1 (the ref's number is already baked from the global pass)
// — it is plumbed here so L2/L3 have it at the per-chapter boundary.

import { makeTag } from '../core/tag.js';
import { ENSCRIBE_CONFIG } from '../core/file-data-keys.js';

// ── #467 / #773: the notes of a chapter that is a page of its own ─────────────────────────
//
// A book collects a chapter's notes into its <book-part> (note-scope=chapter, the default), so the part has
// its list, and applySidenotes (inside proc.stringify) projects from it what stands in the margin. With
// note-scope=document or section the book lists notes outside the part, where a page of this chapter alone
// does not have them. So the page gets a copy of those entries, at the chapter's end: no note is hidden
// (notes/specs/sidenotes.md). It is display only: the book's own lists, and so eHTML and JATS, are untouched,
// and the fragment is the full render's with that one list added.
//
// The layout wrapper (Problem B): when ANY note projects, the full render wraps the whole <book>
// in <div class="enscribe-layout--margin"><main class="enscribe-body">, nesting EVERY book-part two
// levels deeper — a whole-document decision. renderChapter runs the compiler per chapter, so a
// NOTE-LESS chapter in a margin book would otherwise not wrap and its interior would indent two
// spaces short of the full render. So when the document is a margin book we reproduce that wrapper
// here, matching the in-context nesting depth for every chapter, note-bearing or not.

/** The list of the notes this chapter marks and the book lists elsewhere; null when it lists them all itself. */
function notesListedElsewhere(bookPartNode, numbered) {
  const visit = (node, see) => {
    if (node == null) return;
    see(node);
    for (const kids of [node.children, node.content]) if (Array.isArray(kids)) for (const kid of kids) visit(kid, see);
  };
  const wanted = new Set();
  visit(bookPartNode, (n) => { if (n.tagname === '__note-marker') wanted.add(n.kwargs.noteId); });
  visit(bookPartNode, (n) => { if (n.tagname === '__note-list-item') wanted.delete(n.id); });
  if (wanted.size === 0) return null;
  let found = null;
  visit(numbered, (n) => {
    if (n.tagname !== '__note-list') return;
    const items = n.content.filter((item) => wanted.has(item.id));
    if (items.length > 0) found = { ...n, content: [...(found?.content ?? []), ...items] };
  });
  return found;
}

/**
 * Does the FULL render wrap this document in `.enscribe-layout--margin`? True exactly when
 * applySidenotes would relocate ≥1 note — i.e. `note-position=margin` with any note (every note
 * projects), OR any per-note margin note (a `sidenote:true` list item) regardless of the default.
 */
export function isMarginBook(numbered, file) {
  const configMap = file?.data?.[ENSCRIBE_CONFIG];
  const notePosition = configMap?.get?.('note-position') ?? 'bottom';
  let anyItem = false;
  let anySidenote = false;
  (function walk(node) {
    if (node?.type === 'enscribeTag' && node.tagname === '__note-list-item') {
      anyItem = true;
      if (node.kwargs?.sidenote) anySidenote = true;
    }
    for (const c of node?.children ?? []) walk(c);
    for (const c of (Array.isArray(node?.content) ? node.content : [])) walk(c);
  })(numbered);
  return notePosition === 'margin' ? anyItem : anySidenote;
}

/**
 * Extract the OUTERMOST `<book-part>…</book-part>` fragment from rendered HTML,
 * matching nested book-parts (a <part> containing <chapter>s) correctly.
 */
export function extractBookPart(html) {
  // `<book-part>` / `<book-part …>` — the trailing [\s>] excludes `<book-part-title>`
  // and `<book-part-…>` children from counting as nested opens.
  const openRe = /<book-part[\s>]/g;
  const CLOSE = '</book-part>';
  const first = openRe.exec(html);
  if (!first) return '';
  const start = first.index;
  let i = start;
  let depth = 0;
  while (i < html.length) {
    openRe.lastIndex = i + 1;
    const nextOpenMatch = openRe.exec(html);
    const nextOpen = nextOpenMatch ? nextOpenMatch.index : -1;
    const nextClose = html.indexOf(CLOSE, i + 1);
    if (nextClose === -1) return '';
    if (nextOpen !== -1 && nextOpen < nextClose) {
      depth += 1;
      i = nextOpen;
    } else if (depth === 0) {
      return html.slice(start, nextClose + CLOSE.length);
    } else {
      depth -= 1;
      i = nextClose;
    }
  }
  return '';
}

/**
 * Render one chapter (a <book-part> from the numbered runSync tree) to its HTML
 * content fragment, byte-identical to the in-context full-render fragment.
 *
 * @param {object} bookPartNode - a `<book-part>` node from the numbered tree
 * @param {Map} registry - the harvested cross-ref registry (L3 plumbing; not needed
 *   for ref text under L1, where refs are baked by the global pass)
 * @param {object} opts
 * @param {object} opts.proc - a configured pipeline (buildEnscribePipeline(options));
 *   its stringify MUST use the SAME options as the full render for byte-identity
 * @param {object} [opts.file] - the VFile threading compiler config (loadedSources,
 *   <config>, …); pass the same one used for the full render
 * @param {object} [opts.numbered] - the full numbered tree (proc.runSync output). Needed only
 *   for the chapter's notes (#467, #773): it carries the lists that stand outside the chapter and the
 *   note-position config. Omit it and the chapter lacks the notes the book lists elsewhere, and a margin
 *   book its wrapper.
 * @returns {string} the chapter's `<book-part>` HTML fragment
 */
export function renderChapter(bookPartNode, registry, opts = {}) {
  const { proc, file, numbered } = opts;
  if (!proc || typeof proc.stringify !== 'function') {
    throw new Error('renderChapter: opts.proc must be a configured pipeline (buildEnscribePipeline(options))');
  }

  const elsewhere = numbered ? notesListedElsewhere(bookPartNode, numbered) : null;
  const part = elsewhere ? { ...bookPartNode, content: [...bookPartNode.content, elsewhere] } : bookPartNode;

  // Wrap at the in-context nesting depth so rehype-format indents identically. extractBookPart
  // strips the wrappers — only the depth matters. For a margin book (Problem B) the full render
  // wraps <book> in the .enscribe-layout--margin div>main, nesting book-parts two levels deeper;
  // reproduce that here so EVERY chapter (note-bearing or not) matches. markMarginLayout, running
  // in the compiler, then finds this .enscribe-layout wrapper and only re-stamps the class (no-op).
  const book = makeTag('book', [makeTag('book-body', [part])]);
  const rootChildren = (numbered && isMarginBook(numbered, file))
    ? [{
        type: 'element', tagName: 'div', properties: { className: ['enscribe-layout', 'enscribe-layout--margin'] },
        children: [{ type: 'element', tagName: 'main', properties: { className: ['enscribe-body'] }, children: [book] }],
      }]
    : [book];
  const html = String(proc.stringify({ type: 'root', children: rootChildren }, file));
  return extractBookPart(html);
}
