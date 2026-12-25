// Single source of truth for the tags that belong in a document's back-matter
// region (<article-back> / <book-back>).
//
// Shared by article-structuring.js and book-structuring.js, which each keep a
// trivial local isBackMatter() predicate over this set (the membership is the
// shared fact; the predicate is one line per plugin). The two used to hand-list
// identical sets (BACK_MATTER_TAGS / BOOK_BACK_TAGS) — add a back-matter tag to
// one and articles vs books would route it differently.
//
// <data> is deliberately NOT here: it is a root-level sibling of <article> /
// <book> (a citation registry processed by the library-load plugin), not
// document content rendered inside a back region.
//
// <config> is not here either (#578): it is in no region. It holds options that
// never render, which config discovery has already read into the run's settings
// (file.data, where every later reader looks), so both sorters take every
// root-level configuration tag out of the children FIRST (takeOutConfiguration,
// below) and set it at root after the document element. Taken out first, it ends
// nothing: a book chapter it is written inside goes on past it, as an article's
// section does (interpreter.md §3.3, "Region classification").
import { findTag } from './ast-helpers.js';
import { makeTag, isEnscribeTag } from '../../core/tag.js';
import { APPARATUS_TAGS } from './apparatus-allowlists.js';
import { tagnamesInCategory } from './vocab-categories.js';

export const BACK_MATTER_TAGS = new Set(['bibliography', 'note-list']);

/** A comment the author wrote (`<!-- … -->`): no part of what the page shows. */
export const isComment = (node) => node?.type === 'html' && /^\s*<!--/.test(node.value ?? '');

/**
 * Where an article's list of references stands (#521; interpreter.md, enscribeBibliography, "Placement"; Ariel,
 * 2026-12-24: "if they choose it, that's where it goes"): in the body when it stands before the back matter begins and
 * something the body shows follows it; otherwise it is back matter, as it always was. What the body never shows does not count: a
 * comment, an apparatus tag (APPARATUS_TAGS: <meta>, <config>, <data>, <library>) and back matter itself. The back
 * matter begins at `startsBack(node)` (an appendix). Every reader of an article's list asks here; a book's lists keep
 * their own rules (a chapter's list stands in its chapter).
 *
 * @param {Array} siblings - the article's sequence of nodes
 * @param {number} index - the list's place in it
 * @param {(node: object) => boolean} [startsBack] - whether a node begins the back matter
 */
export function listStandsInBody(siblings, index, startsBack = () => false) {
  // After the back matter has begun (an appendix before it), the list is back matter, in its place there.
  if (siblings.slice(0, index).some(startsBack)) return false;
  for (const node of siblings.slice(index + 1)) {
    if (startsBack(node)) return false;
    if (isComment(node) || (node?.type === 'text' && !String(node.value ?? '').trim())) continue;
    if (isEnscribeTag(node) && (APPARATUS_TAGS.has(node.tagname) || BACK_MATTER_TAGS.has(node.tagname))) continue;
    return true;
  }
  return false;
}

// The configuration tags, from the vocabulary's `configuration` category (#251: today exactly {config}).
const CONFIGURATION_TAGS = new Set(tagnamesInCategory('configuration'));

/**
 * #578: split a document's root children into its configuration tags and the rest, each in
 * document order. Both sorters call it before they partition, and set `configuration` at root
 * after the document element.
 * @returns {{ configuration: Array, rest: Array }}
 */
export function takeOutConfiguration(children) {
  const configuration = [];
  const rest = [];
  for (const node of children ?? []) {
    (isEnscribeTag(node) && CONFIGURATION_TAGS.has(node.tagname) ? configuration : rest).push(node);
  }
  return { configuration, rest };
}

/**
 * Find — or create — the document's back-matter region: <article-back> for an
 * article, <book-back> for a book. A document has exactly one root, so order is
 * moot; returns null if the tree has neither root.
 *
 * #264: consolidated from the equivalent copies that lived in note-placement.js
 * and bibliography.js. <article>/<book> are root children and <…-back> is a direct
 * child of their content, so the shallow `findTag` is correct for both — making
 * this the single home is output-neutral (proven by the empty fixture diff).
 */
export function findOrCreateBackMatter(treeChildren) {
  const article = findTag(treeChildren, 'article');
  if (article) {
    let back = findTag(article.content ?? [], 'article-back');
    if (!back) { back = makeTag('article-back'); (article.content ??= []).push(back); }
    return back;
  }
  const book = findTag(treeChildren, 'book');
  if (book) {
    let back = findTag(book.content ?? [], 'book-back');
    if (!back) { back = makeTag('book-back'); (book.content ??= []).push(back); }
    return back;
  }
  return null;
}
