// Per-chapter render entry (lazy live book rendering, L1 — #204).
//
// Renders a single <book-part> (chapter) to its HTML content fragment — byte-
// identical to that chapter's fragment within the full-book render, but for the notes
// the book lists outside the chapter, which the page adds (below). This is the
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

import { makeTag, isEnscribeTag } from '../core/tag.js';
import { discover } from '../core/walkers/discover.js';
import { ENSCRIBE_CONFIG } from '../core/file-data-keys.js';

// ── #467 / #773: the notes of a page ──────────────────────────────────────────────────────
//
// A book lists some of a chapter's notes outside the chapter: those set in the margin (#333), and with
// note-scope=document or section the others too. A page of this chapter alone does not have that list, so the
// entries of the notes it marks are added to its own (withItsNotes): no note is hidden (notes/specs/sidenotes.md),
// and applySidenotes, inside proc.stringify, finds there what it copies into the margin. It is display only: the
// book's own lists, and so eHTML and JATS, are untouched.
//
// The layout wrapper (Problem B): when ANY note projects, the full render wraps the whole <book>
// in <div class="enscribe-layout--margin"><main class="enscribe-body">, nesting EVERY book-part two
// levels deeper — a whole-document decision. renderChapter runs the compiler per chapter, so a
// NOTE-LESS chapter in a margin book would otherwise not wrap and its interior would indent two
// spaces short of the full render. So when the document is a margin book we reproduce that wrapper
// here, matching the in-context nesting depth for every chapter, note-bearing or not.

/**
 * The content of a page (a chapter's, or the cover's) with every note it marks: those the book lists elsewhere join
 * the list that stands in this content, in the order of their numbers; where there is none, they make one at its end.
 *
 * @param {object[]} content - the nodes the page shows; returned as they are when they lack no note
 * @param {object} numbered - the full numbered tree (proc.runSync output)
 * @returns {object[]}
 */
export function withItsNotes(content, numbered) {
  const lacking = new Set();
  discover({ children: content }, new Map([['__note-marker', (n) => lacking.add(n.kwargs.noteId)]]));
  discover({ children: content }, new Map([['__note-list-item', (n) => lacking.delete(n.id)]]));
  if (lacking.size === 0) return content;
  let elsewhere = null;
  discover(numbered, new Map([['__note-list', (list) => {
    const items = list.content.filter((item) => lacking.has(item.id));
    if (items.length > 0) elsewhere = { ...list, content: items };
  }]]));
  if (!elsewhere) return content;
  const own = content.find((n) => isEnscribeTag(n, '__note-list'));
  if (!own) return [...content, elsewhere];
  const items = [...own.content, ...elsewhere.content].sort((a, b) => a.kwargs.number - b.kwargs.number);
  return content.map((n) => (n === own ? { ...own, content: items } : n));
}

/**
 * Does the FULL render wrap this document in `.enscribe-layout--margin`? True exactly when
 * applySidenotes copies ≥1 note into the margin: one that is set there (a `sidenote:true` list item), or any note
 * when the document sets them all (`note-position=margin`), whose marker stands where a margin is beside it: not
 * in a table's cell, which this walk does not enter.
 */
export function isMarginBook(numbered, file) {
  const all = file?.data?.[ENSCRIBE_CONFIG]?.get?.('note-position') === 'margin';
  const wanted = new Set();
  const marked = [];
  (function walk(node) {
    if (node?.tagname === '__note-list-item' && (all || node.kwargs?.sidenote)) wanted.add(node.id);
    if (node?.tagname === '__note-marker') marked.push(node.kwargs.noteId);
    for (const kids of [node?.children, node?.content, node?.minipageResolved]) if (Array.isArray(kids)) for (const kid of kids) walk(kid);
  })(numbered);
  return marked.some((id) => wanted.has(id));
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
 * content fragment: the in-context full-render fragment, with the notes the book lists elsewhere.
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

  const part = numbered ? { ...bookPartNode, content: withItsNotes(bookPartNode.content, numbered) } : bookPartNode;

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
