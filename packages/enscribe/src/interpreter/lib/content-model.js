// Content-model classification — the #326 single-paragraph wrapping gate's
// data source.
//
// Per `notes/specs/shape-tokens.md` §"Content model and single-paragraph
// wrapping", an element's `content.shape.contains` array IS its content model
// (read as "what it holds"):
//   - phrasing  — `[inline]` (inline only): a <p> is INVALID inside, so a
//     single-paragraph pipe body must UNWRAP to inline children (correctness).
//   - flow      — includes `block`, not `inline` (e.g. `[block]`): a <p> is
//     valid, so a single-paragraph pipe body WRAPS in <p> for consistency with
//     the multi-paragraph case (the #326 decision).
//   - tight/loose — `[inline, block]` (both, e.g. `<item>`): single stays bare.
//
// FLOW_TAGNAMES is the set of tagnames whose content model is flow. It is the
// single signal the parse-time central unwrap (`parser/recursive-content.js`
// `extractFromRoot`) consults: a flow tagname KEEPS its single paragraph;
// everything else unwraps (the prior unconditional behavior). The set is
// DERIVED from the vocabulary — there is no second, hand-maintained list — so
// adding `content.shape.contains` to an element is the only edit needed to
// change its wrapping. The parser stays vocab-agnostic: this set is computed
// here (interpreter band, where VOCABULARY is available) and passed into
// remarkRecursiveContent as an option.
//
// Note on the source-position vs content-model overload (shape-tokens.md):
// `<note>` SITS inline (a marker) but HOLDS block — its `contains: [block]`
// is the "holds" reading, which is the one the wrapping decision needs, so
// `note` is correctly flow here and wraps.

import { VOCABULARY } from '@enscribejs/ehtml';
import { enscribeParser } from '../../parser/index.js';
import { NAV_ITEM_TAGNAMES } from './section-kinds.js';

/**
 * Tagnames whose content model is flow (a <p> is valid inside, a bare inline
 * phrase is not) — derived from `content.shape.contains`. Shorthand aliases
 * share their target's spec object, so they classify identically.
 *
 * @type {Set<string>}
 */
export const FLOW_TAGNAMES = new Set(
  Object.entries(VOCABULARY)
    .filter(([, spec]) => {
      const contains = spec?.content?.shape?.contains;
      return (
        Array.isArray(contains) &&
        contains.includes('block') &&
        !contains.includes('inline')
      );
    })
    .map(([tagname]) => tagname),
);

/**
 * Tagnames whose content model is tight/loose: `content.shape.contains` holds both `inline` and `block` (a list's
 * item, `li`). Derived like FLOW_TAGNAMES, never listed; showsParagraphBare reads it.
 *
 * @type {Set<string>}
 */
export const TIGHT_LOOSE_TAGNAMES = new Set(
  Object.entries(VOCABULARY)
    .filter(([, spec]) => {
      const contains = spec?.content?.shape?.contains;
      return Array.isArray(contains) && contains.includes('block') && contains.includes('inline');
    })
    .map(([tagname]) => tagname),
);

/**
 * Whether a tag shows its one paragraph bare: its content model is tight/loose (TIGHT_LOOSE_TAGNAMES, a list's item)
 * and it holds exactly one paragraph, beside any other block it holds (notes/specs/shape-tokens.md, "The tight/loose
 * state, for a list's item"; #484). The tree keeps the paragraph, as the author wrote it; the page (handlers/list.js)
 * and the Pandoc export ask this one function, and nothing reads blank lines or Markdown's `spread`.
 *
 * @param {object} node - a tag
 * @returns {boolean}
 */
export function showsParagraphBare(node) {
  if (!TIGHT_LOOSE_TAGNAMES.has(node?.tagname)) return false;
  return (Array.isArray(node.content) ? node.content : []).filter((child) => child?.type === 'paragraph').length === 1;
}

/**
 * Tagnames that sit in a line of text — every entry that declares `source_position: inline`
 * (notes/specs/shape-tokens.md, "Where an element sits"). The one reading of that field (#483):
 * the parser is handed this set and never makes such a tag a whole-line block, so a line that
 * holds only one is a paragraph (shorthand-syntax.md, "A tag that sits in a line of text"); the
 * serializer counts such a tag as phrasing when it chooses pipe content or the long form
 * (lift-lower-round-trip.md, "Pipe content or the long form"). Derived, never listed: a tag joins
 * it by declaring the field. Shorthand aliases share their target's spec object.
 *
 * @type {ReadonlySet<string>}
 */
export const INLINE_TAGNAMES = new Set(
  Object.entries(VOCABULARY)
    .filter(([, spec]) => spec?.source_position === 'inline')
    .map(([tagname]) => tagname),
);

/**
 * The attributes that are content, by tagname: `[attribute, child]` pairs, each an attribute whose entry declares
 * `role: content` and the child it is (`lifts_to_child`): a caption, a title, a name (notes/specs/recursive-content-spec.md,
 * "Attributes that are content"; #515, #850). Derived, never listed: an element joins by declaring it. Shorthand aliases
 * share their target's spec object; a tag the gate rewrites to its host (`<csv>` → `<table>`) is resolved by the gate's
 * own table (normalize-to-canonical.js, contentAttributesOf).
 *
 * @type {ReadonlyMap<string, ReadonlyArray<[string, string]>>}
 */
export const CONTENT_ATTRIBUTES = new Map(
  Object.entries(VOCABULARY)
    .map(([tagname, spec]) => [tagname, Object.entries(spec?.enscribe_attributes?.kwargs ?? {})
      .filter(([, def]) => def?.role === 'content' && typeof def.lifts_to_child === 'string')
      .map(([attribute, def]) => [attribute, def.lifts_to_child])])
    .filter(([, pairs]) => pairs.length > 0),
);

/**
 * The parser's registers (`enscribeParser`, parser/index.js), handed the language's facts: the one
 * function every parser the interpreter assembles goes through (#483) — the outer processor, the
 * inner (recursive-content), recovery and lift processors (interpreter/index.js), the table-cell
 * parser (lib/parse-inline.js) and the strict modes' processor (lib/strict-mode.js).
 * test/parser-assembly.test.js holds each site to it. The fact handed in is INLINE_TAGNAMES, so a
 * line that holds only a tag which sits in a line of text is a paragraph in every processor alike.
 * Exported from the package root, so a caller who parses without rendering reads as the
 * interpreter reads.
 *
 * @param {{ markdown?: boolean, sigils?: boolean }} [options] forwarded to enscribeParser.
 * @returns {import('unified').Preset}
 */
export function languageParser(options = {}) {
  return enscribeParser({ ...options, inlineTags: INLINE_TAGNAMES });
}

// ─── The content-model check (#571, #590) ────────────────────────────────────────────────────
//
// notes/specs/shape-tokens.md §"What a tag may hold is checked". Two facts read here, both from
// the vocabulary: what a tag may HOLD (its own `content.shape.contains`, when that is a list of the
// three kinds), and what kind a tag IS — which the vocabulary does not record yet beyond the
// outline ladder.

const KINDS = new Set(['inline', 'block', 'section']);

/**
 * The kinds a tag may hold, from its own entry's `content.shape.contains`, or null when that is
 * not a list of the three kinds (a list of child elements, `opaque`, or nothing): such a tag is
 * not checked (#598). A tag that may hold blocks may also hold inline content standing alone —
 * that is its paragraph.
 *
 * @param {string} tagname
 * @returns {Set<string>|null}
 */
export function allowedKinds(tagname) {
  const contains = VOCABULARY[tagname]?.content?.shape?.contains;
  if (!Array.isArray(contains) || contains.length === 0 || !contains.every((t) => KINDS.has(t))) return null;
  const allowed = new Set(contains);
  if (allowed.has('block')) allowed.add('inline');
  return allowed;
}

const OUTLINE_LADDER = new Set(NAV_ITEM_TAGNAMES);

/**
 * What kind a TAG is, or null when the vocabulary does not say. The one place the check asks.
 * Today it knows only the outline ladder (the section depths and `<book-part>`): every other tag
 * has no kind here, so a box, a figure or a display equation written inside a bold is not yet
 * flagged (#597). The field that records each tag's kind is #483's; it lands in this function and
 * nowhere else.
 *
 * @param {string} tagname
 * @returns {'inline'|'block'|'section'|null}
 */
export function tagKind(tagname) {
  if (OUTLINE_LADDER.has(tagname)) return 'section';
  // LIFESPAN: a list was Markdown's list until the gate made every list the `<list>` tag (#484), and the check counted
  // it a block, by Markdown's own answer; it still does. When each tag's kind comes from its entry (#597, #483), this
  // line goes.
  if (tagname === 'list') return 'block';
  return null;
}
