// Single source of truth for the section tagname family.
//
// eHTML has exactly three section depths. Every place that asks "is this a
// section?", "what depth is it?", or "which tagname sits at depth N?" derives
// from the one frozen array here — so adding a depth (or wiring the vocab
// `category` field per the later F14 slice) is a single edit, not a hunt across
// numbering.js, toc.js, normalize-to-canonical.js, ast-helpers.js, and
// book-scaffold.js (which each used to hand-write the list in their own shape).
//
// `book-part` is a REGION (a chapter/part), not a section depth — it joins only
// NAV_ITEM_TAGNAMES (for nav listing), never the depth machinery.
//
// F14 link to the vocab: the `sections` category is now EXACTLY these three depth tagnames.
// (The section title/subtitle children — section-title, sub-section-subtitle, … — that used to
// share the `sections` category were moved to `metadata` with every other title, #233.) So the
// set IS the category — but the ORDER (depth) is interpreter knowledge a category cannot hold,
// so the ordered array stays the source and a load-time EQUALITY assertion ties it to the vocab.

import { VOCABULARY } from '@enscribejs/ehtml';
import { makeTag, isEnscribeTag } from '../../core/tag.js';
import { tagnamesInCategory } from './vocab-categories.js';

// The three section tagnames, in canonical nesting order (outermost first).
export const SECTION_TAGNAMES = Object.freeze(['section', 'sub-section', 'sub-sub-section']);

// F14 guard (#233): SECTION_TAGNAMES is EXACTLY the vocab `sections` category — equality in both
// directions. Throws at load if a section element is de-categorized OR a non-depth element is
// added to `sections` (the regression #233 fixed). Order is enforced by SECTION_DEPTH_MAP below.
{
  const sectionsCategory = tagnamesInCategory('sections');
  const equal = sectionsCategory.size === SECTION_TAGNAMES.length
    && SECTION_TAGNAMES.every((t) => sectionsCategory.has(t));
  if (!equal) {
    throw new Error(
      `section-kinds (F14): SECTION_TAGNAMES {${SECTION_TAGNAMES.join(', ')}} != vocab 'sections' ` +
      `category {${[...sectionsCategory].sort().join(', ')}} — drift.`,
    );
  }
}

// tagname → 1-based nesting depth (section=1, sub-section=2, sub-sub-section=3),
// derived from SECTION_TAGNAMES. A Map (not a plain object) so a lookup of any
// non-section string — including 'toString' and other Object.prototype keys —
// is a clean miss. Replaces ast-helpers' sectionDepth if-ladder and the inverse
// of normalize-to-canonical's heading depth→tagname map.
export const SECTION_DEPTH_MAP = new Map(SECTION_TAGNAMES.map((t, i) => [t, i + 1]));

// Nav-listing tagnames: the three section depths PLUS `book-part`. `book-part`
// is a top-level nav entry (a chapter/part) whose nested sections become its
// children — a region, not a section depth, so it is added here and nowhere
// else. Used by toc.js for both nav-entry collection and title-search bounds.
export const NAV_ITEM_TAGNAMES = Object.freeze([...SECTION_TAGNAMES, 'book-part']);

/** Whether a tagname is one of the three section depths (not book-part). */
export function isSectionTagname(tagname) {
  return SECTION_DEPTH_MAP.has(tagname);
}

// ── The title rule (#506; notes/specs/interpreter.md §3.4) ─────────────────────
// Every section and every book part has a title element, `<tag>-title`. It is made from the tag's
// OWN content — what follows the pipe, or what the long form encloses — at the moment the body is
// gathered (section-nesting for a section, book-structuring's assembleBookPartContents for a book
// part), so title and body never mix; a section's is made even from empty content, and a book part
// with no own content takes a title tag written for it or an empty one. An empty title element is how
// an untitled section or book part is recorded: it holds the number, and every surface reads it. The
// three pieces live here: each structural tag's title tagname, the builder, and the reader.

/** tagname → its title element (`section` → `section-title`, …, `book-part` → `book-part-title`). */
export const TITLE_TAGNAME_MAP = new Map(NAV_ITEM_TAGNAMES.map((t) => [t, `${t}-title`]));

// tagname → its title element name for the three section depths only (section → section-title, …):
// the section half of TITLE_TAGNAME_MAP, so the section→title pairing has one origin (#251, #506).
// A Map so a lookup of any non-section string is a clean miss.
export const SECTION_TITLE_MAP = new Map(SECTION_TAGNAMES.map((t) => [t, TITLE_TAGNAME_MAP.get(t)]));

// Guard (#506): every title element named above exists in the vocabulary, so a renamed or removed
// title element fails at load rather than silently producing an unknown tag.
for (const title of TITLE_TAGNAME_MAP.values()) {
  if (!VOCABULARY[title]) {
    throw new Error(`section-kinds (#506): title element <${title}> is not in the vocabulary — drift.`);
  }
}

// The book-part types whose LONG FORM encloses their body, not their title (#506 D1). Ariel,
// 2026-12-11: "A glossary in a book should work the same way it does in LaTeX or quarto or JATS" —
// in all three a glossary HOLDS its entries (JATS/BITS `<glossary>` contains its `title?` and its
// `<def-list>`; LaTeX's `theglossary` environment; Pandoc's one DefinitionList block). Chapters and
// sections are LaTeX heading commands, whose text follows them; a glossary is an environment. The
// fact is the vocabulary's: a book-part type that is also an element of its own, with its own
// content model (`glossary` holds a sequence of <glossary-entry>). Derived, so a new such type joins
// by its vocabulary page alone. Its pipe content is still its title, as for every book part, and so is
// a phrase alone in its long form (ownContentIsTitle).
export const BODY_ENCLOSING_BOOK_PARTS = new Set(
  (VOCABULARY['book-part']?.enscribe_attributes?.kwargs?.type?.values ?? [])
    .filter((type) => VOCABULARY[type]?.content?.shape),
);

// Guard (#506 D1): each such type's own element is a CONTAINER — its content model names the child
// elements it holds — so a book-part type that later gains a vocabulary page of a different kind
// (a phrasing element, say) fails at load rather than silently turning its long form into a body.
for (const type of BODY_ENCLOSING_BOOK_PARTS) {
  const shape = VOCABULARY[type].content.shape;
  if (!Array.isArray(shape) || !shape.every((s) => typeof s?.element === 'string')) {
    throw new Error(`section-kinds (#506): <${type}> is a book-part type with its own element, but its content model is not a list of child elements — decide whether its long form encloses a body.`);
  }
}

/**
 * Whether a structural tag's own content is its TITLE (the title rule). True for every section and
 * book part, except a book part written in the LONG form of a body-enclosing type (a glossary): there a
 * phrase alone between the tags is its title (`<glossary>Glossary</glossary>`), and anything else —
 * entries, a definition list, paragraphs, a figure — is its body (Ariel's ruling 19-8). "A phrase" is
 * the parser's own record: the content was one paragraph of running text, as the parser reads it,
 * which recursive content unwrapped (`paragraphUnwrapped`; recursive-content-spec.md, "One paragraph,
 * as the parser reads it" — tags written several to a line count, and so does one alone on its line
 * that sits in a line of text, #483), so no element is
 * named here. Reads the
 * parser's recorded form and that record, so call it before any body is absorbed.
 */
export function ownContentIsTitle(node) {
  if (node?.tagname !== 'book-part' || node.form !== 'long') return true;
  if (!BODY_ENCLOSING_BOOK_PARTS.has(node.kwargs?.type)) return true;
  return node.paragraphUnwrapped === true;
}

/**
 * Whether a structural tag always has a title element — an empty one when no title is written,
 * which is where its number appears. True for every section and book part except one of a
 * body-enclosing type (a glossary), in every form: a glossary is titled only when a title is
 * written for it (its pipe content, a phrase alone in its long form, or a `<title>` written for
 * it), as JATS's `<glossary>` has
 * `title?` and an article is titled only from its `<meta>`; it is never numbered.
 */
export function alwaysHasTitleElement(node) {
  return !(node?.tagname === 'book-part' && BODY_ENCLOSING_BOOK_PARTS.has(node.kwargs?.type));
}

/**
 * The title element made from a section's or book part's own content (already parsed by
 * recursive-content). Paragraph wrappers are removed — a lone paragraph's children are the title's
 * content, and several paragraphs' children run together — and empty or absent content gives an
 * empty title element.
 *
 * @param {object} node - a section-family or book-part enscribeTag, before its body is gathered
 * @returns {object} the `<tag>-title` enscribeTag
 */
export function titleFromOwnContent(node) {
  const own = Array.isArray(node.content) ? node.content : [];
  const inline = own.flatMap((n) => (n?.type === 'paragraph' ? (n.children ?? []) : [n]));
  return makeTag(TITLE_TAGNAME_MAP.get(node.tagname), inline);
}

const childrenOf = (node) => (Array.isArray(node?.content) ? node.content : (Array.isArray(node?.children) ? node.children : []));

/**
 * The title element of a section or book part — a DIRECT `<tag>-title` child for a section, one inside
 * the synthesized `<meta>` for a book part — or null (and null for any other node). The one reader
 * every surface uses: numbering's stamp and its unnumbered-ref title, the book scaffold (rails, page
 * stems, page titles), and the cross-ref registry.
 */
export function findTitleNode(node) {
  const titleTag = TITLE_TAGNAME_MAP.get(node?.tagname);
  if (!titleTag) return null;
  const kids = childrenOf(node);
  let title = kids.find((c) => isEnscribeTag(c, titleTag));
  if (!title) {
    const meta = kids.find((c) => isEnscribeTag(c, 'meta'));
    if (meta) title = childrenOf(meta).find((c) => isEnscribeTag(c, titleTag));
  }
  return title ?? null;
}

/** The text a node holds. The words of a note are the note's, not its place's. */
export function textOf(node) {
  if (node == null || isEnscribeTag(node, 'note')) return '';
  if (node.type === 'text') return node.value ?? '';
  if (typeof node.content === 'string') return node.content;
  return childrenOf(node).map(textOf).join('');
}

/** A heading's address on the page: the id its author wrote, or the one computed from its words (plugins/heading-levels.js;
 *  toc-and-numbering.md, "A heading's address"). Null for a heading in a box. */
export const addressOf = (node) => node.id ?? node.computedAddress ?? null;

/** The words of a section's or book part's title, on one line: '' when it is untitled. Its number is no part of them (it
 *  is drawn by the render), nor is the body. Read by a heading's address, the book's rails and page names, and the
 *  cross-reference registry. */
export function titleTextOf(node) {
  return textOf(findTitleNode(node)).replace(/\s+/g, ' ').trim();
}
