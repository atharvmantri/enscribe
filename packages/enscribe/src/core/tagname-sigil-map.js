/**
 * The tagname↔sigil map.
 *
 * A single source-of-truth list of [sigil, tagname] pairs relating each
 * sigil-form spelling of an eHTML element to its named-tag spelling.
 * Both lookup directions are derived from one literal so they cannot
 * drift. A load-time assertion enforces bijection in both directions.
 *
 * The two sides of a pair are structurally identical and differ only in
 * the tagname token — this is a *cipher* (substitution), not a transform.
 * Round-trip between sigil and named form is lossless by construction.
 *
 * Used by:
 *   - The normalize-to-canonical gate (lift direction: sigil → tagname) —
 *     `interpreter/plugins/normalize-to-canonical.js`.
 *   - The CLI's serializer (lower direction: tagname → sigil) —
 *     `packages/cli/src/serialize-canonical.js`, behind `enscribe lift` and
 *     `enscribe lower`. Every sigil it writes comes from this map.
 *
 * See `DESIGN.md` §"Lift and lower" for the three-level / two-mechanism
 * architecture this module is the cipher half of.
 */

const PAIRS = [
  ['#',   'section'],
  ['##',  'sub-section'],
  ['###', 'sub-sub-section'],
  ['$',   'inline-math'],
  ['$$',  'display-math'],
  ['`',   'inline-code'],
  ['```', 'code-block'],
];

/**
 * Build a lookup map from one direction of PAIRS, asserting no key
 * collision. A duplicate key would silently break the bijection — fail
 * loud at module load instead.
 */
function buildMap(direction, label) {
  const m = {};
  for (const [s, t] of PAIRS) {
    const key = direction === 'sigil-to-tagname' ? s : t;
    const value = direction === 'sigil-to-tagname' ? t : s;
    if (Object.prototype.hasOwnProperty.call(m, key)) {
      throw new Error(
        `tagname-sigil-map: duplicate key '${key}' in ${label}; the map must be bijective`,
      );
    }
    m[key] = value;
  }
  return Object.freeze(m);
}

/** Map from sigil token (e.g. '#') to canonical tagname (e.g. 'section'). */
export const SIGIL_TO_TAGNAME = buildMap('sigil-to-tagname', 'SIGIL_TO_TAGNAME');

/** Map from canonical tagname (e.g. 'section') to sigil token (e.g. '#'). */
export const TAGNAME_TO_SIGIL = buildMap('tagname-to-sigil', 'TAGNAME_TO_SIGIL');

// The other signs the tag finder reads (#815): stated here, beside the map, so that the finder
// (`parser/syntax.js`) and the editor's one reading of a source (`shell/editor-codemirror.js`) read
// one table, and cannot differ on what a sign is. Each is one character.

/** The footnote's sign: `<^ … >` (#416), read after a `<` as the map's signs are, and closed by `>`. */
export const FOOTNOTE_SIGN = '^';

/** A list item's signs: `<->` and `<*>` (with the named `<li>`), read at the start of a block only
 *  (notes/specs/lists.md §"Recognition"), so that prose `<-` and `->` stay prose. */
export const ITEM_SIGNS = Object.freeze(['-', '*']);

/** The shortcuts: `^{…}` and `_{…}`, the tags they stand for, and the braces that hold their words. */
export const SHORTCUT_SIGNS = Object.freeze({ '^': 'sup', _: 'sub' });
export const SHORTCUT_BRACES = Object.freeze({ open: '{', close: '}' });

/**
 * Predicate: is this tagname a sigil token (i.e. one of the keys of
 * SIGIL_TO_TAGNAME)? Used by the gate to decide whether a node's tagname
 * needs rewriting to its canonical form.
 *
 * @param {string} tagname
 * @returns {boolean}
 */
export function isSigilTagname(tagname) {
  return Object.prototype.hasOwnProperty.call(SIGIL_TO_TAGNAME, tagname);
}
