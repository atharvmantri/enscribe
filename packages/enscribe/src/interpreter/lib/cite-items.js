// The <cite> interior grammar (#409) — Pandoc's citation item syntax, adopted.
//
// Spec: packages/ehtml/elements/cite.md §"The citation item grammar". The parser captures
// the arguments region verbatim (node.rawArgs, shorthand-syntax.md §Per-tag argument
// interiors); THIS module interprets it — the same capture-then-interpret split as DSL
// content. Items are `prefix @key, locator suffix`, separated by `;` (or by `,` when the
// next token is an @key, so bare-key groups `<cite @a, @b>` stay key groups).
//
// Generic attribute tokens (kwargs `name=value`, `#id`, `.class`, `+`/`-` booleans) parse
// as ordinary attributes wherever they appear; they are skipped here — the citation
// grammar consumes only the remaining prose/keys/punctuation.
//
// Output items carry citeproc citation-item fields {key, prefix, locator, label, suffix}
// — resolved by cite-resolution flowing them straight into citation-js (Phase 0 verified:
// 0.7.22 renders locator/label/prefix/suffix natively through the CSL template).
//
// The suffix is everything the locator did not read, exactly as typed: it carries its own
// comma or leading space (`, p. 24`, ` and passim`), as in Pandoc (#492). Nothing downstream
// adds punctuation to it or takes any away.

import { QUOTED_VALUE } from '../../core/quoted-value.js';

// Locator vocabulary v1 (cite.md's table): recognized term → CSL label. For each label these
// are the terms Pandoc reads (long and abbreviated, singular and plural, and the two symbols),
// with the undotted abbreviations and `ch.` besides. The test binds this map to the table.
export const LOCATOR_TERMS = new Map([
  ['p', 'page'], ['p.', 'page'], ['pp', 'page'], ['pp.', 'page'], ['page', 'page'], ['pages', 'page'],
  ['ch', 'chapter'], ['ch.', 'chapter'], ['chap', 'chapter'], ['chap.', 'chapter'], ['chaps.', 'chapter'], ['chapter', 'chapter'], ['chapters', 'chapter'],
  ['sec', 'section'], ['sec.', 'section'], ['secs.', 'section'], ['section', 'section'], ['sections', 'section'], ['§', 'section'], ['§§', 'section'],
  ['fig', 'figure'], ['fig.', 'figure'], ['figs.', 'figure'], ['figure', 'figure'], ['figures', 'figure'],
  ['n', 'note'], ['n.', 'note'], ['nn.', 'note'], ['note', 'note'], ['notes', 'note'],
  ['vol', 'volume'], ['vol.', 'volume'], ['vols.', 'volume'], ['volume', 'volume'], ['volumes', 'volume'],
  ['para', 'paragraph'], ['para.', 'paragraph'], ['paras.', 'paragraph'], ['paragraph', 'paragraph'], ['paragraphs', 'paragraph'], ['¶', 'paragraph'], ['¶¶', 'paragraph'],
]);

// The kwarg long form's locator names (cite.md: page= / chapter= / … set the locator): the
// labels of the vocabulary, one kwarg for each. Derived, so the two cannot disagree.
export const LOCATOR_KWARGS = new Set(LOCATOR_TERMS.values());

// A locator VALUE, read from the front of the text: a list of words, separated by a comma or
// by a space. A word is numbers joined into a dotted path (`3.4.1`), a volume and page
// (`3:22`) or a range (`33-35`, `33–35`, `33--35`), and it is whole — it ends at a space, at
// a comma, or at the item's end (`12a` is not a number, so a list stops before it). A number
// is digits, or a roman numeral: a well-formed one, not any word spelled with its seven
// letters (`did`, `mild`).
const ROMAN = '(?=[ivxlcdm])m*(?:c[md]|d?c{0,3})(?:x[cl]|l?x{0,3})(?:i[xv]|v?i{0,3})';
const NUMBER = `(?:[0-9]+|${ROMAN})`;
const WORD = `${NUMBER}(?:(?:--|[.:–-])${NUMBER})*`;
const VALUE = new RegExp(`^${WORD}(?:(?:,\\s*|\\s+)${WORD})*(?![^\\s,])`, 'i');

// Generic-attribute tokens to skip: kwargs (quoted or bare values), #id, .class, +/-bools.
// A quoted value is read as the grammar reads one (QUOTED_VALUE; #573), so an escaped quote does not end the value.
const ATTR_TOKEN = new RegExp(String.raw`(^|\s)(?:[A-Za-z][\w-]*=(?:${QUOTED_VALUE}|[^\s,;]+)|[#.][^\s,;]+|[+-][A-Za-z][\w-]*)(?=\s|$|[,;])`, 'g');

/** Strip generic-attribute tokens from the raw args region, keeping citation prose. A comma
 *  left with nothing after it only separated an attribute that is now gone
 *  (`<cite @k, page=42>`), so it goes too. A run of whitespace is one space. */
function citationProse(rawArgs) {
  return String(rawArgs ?? '')
    .replace(ATTR_TOKEN, '$1')
    .replace(/,(?=\s*(?:[,;]|$))/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Split the citation prose into item strings: `;` always separates; `,` separates when
 *  what follows (after whitespace) is an @key — so `@a, @b` is two items, `@a, p. 42` one. */
function splitItems(prose) {
  const items = [];
  let cur = '';
  for (let i = 0; i < prose.length; i++) {
    const c = prose[i];
    if (c === ';') { items.push(cur); cur = ''; continue; }
    if (c === ',' && /^\s*@/.test(prose.slice(i + 1))) { items.push(cur); cur = ''; continue; }
    cur += c;
  }
  items.push(cur);
  return items.map((s) => s.trim()).filter((s) => s !== '');
}

const NO_LOCATOR = { label: '', locator: '', length: 0 };

/**
 * Read the locator at the front of `rest`, the text that follows an item's key.
 *
 * The locator part begins only at the key's comma. Then comes a recognized term and its
 * value, or a bare value that starts with a digit (Pandoc's rule: a bare number is a page).
 *
 * @param {string} rest
 * @returns {{label: string, locator: string, length: number}} `length` is how much of `rest`
 *   the locator took, the key's comma included. It is 0 when there is no locator: then all of
 *   `rest` is suffix, comma and all.
 */
function readLocator(rest) {
  const comma = /^\s*,\s*/.exec(rest);
  if (!comma) return NO_LOCATOR;
  const after = rest.slice(comma[0].length);
  const term = /^(\S+)\s+/.exec(after);
  const label = term ? LOCATOR_TERMS.get(term[1].toLowerCase()) : undefined;
  if (label === undefined && !/^\d/.test(after)) return NO_LOCATOR;
  const termLength = label === undefined ? 0 : term[0].length;
  const value = VALUE.exec(after.slice(termLength));
  if (!value) return NO_LOCATOR; // a term with no value is not a locator
  return {
    label: label ?? 'page',
    // In a value a comma is written ", " and a space stays; "--" is the en dash. The style
    // engine makes an en dash of a hyphen only between whole numbers, so it is handed one.
    locator: value[0].replace(/,\s*/g, ', ').replace(/--/g, '–'),
    length: comma[0].length + termLength + value[0].length,
  };
}

/** Parse one item: `prefix @key, locator suffix`. Returns an item or {malformed: raw}. */
function parseItem(raw) {
  const keyMatches = [...raw.matchAll(/@([^\s,;@]+)/g)];
  if (keyMatches.length !== 1) return { malformed: raw }; // zero or multiple @keys — never guess
  const m = keyMatches[0];
  const key = m[1];
  const prefix = raw.slice(0, m.index).trim();
  // What follows the key. The locator reads what it can from the front; the suffix is all
  // that is left, exactly as typed.
  const rest = raw.slice(m.index + m[0].length);
  const { label, locator, length } = readLocator(rest);
  return { key, prefix, locator, label, suffix: rest.slice(length) };
}

/**
 * Parse a <cite> interior (the rawArgs region) into citation items.
 *
 * @param {string} rawArgs - node.rawArgs (the args region, verbatim).
 * @returns {{ kind: 'legacy', keys: string[] } |
 *           { kind: 'items', items: object[], malformed: string[] }}
 *   legacy — no '@' anywhere: a plain key list (commas are separators), unchanged
 *   pre-#409 behavior. items — the Pandoc grammar parse.
 */
export function parseCiteInterior(rawArgs) {
  const prose = citationProse(rawArgs);
  if (!prose.includes('@')) {
    const keys = prose.split(/[\s,;]+/).filter(Boolean);
    return { kind: 'legacy', keys };
  }
  const items = [];
  const malformed = [];
  for (const rawItem of splitItems(prose)) {
    const parsed = parseItem(rawItem);
    if (parsed.malformed !== undefined) malformed.push(parsed.malformed);
    else items.push(parsed);
  }
  return { kind: 'items', items, malformed };
}

// ─── The writing half ────────────────────────────────────────────────────────
//
// Everything above READS an interior. The two functions below WRITE one, so that a tool
// which re-serializes a document (the CLI's lift / lower) holds no knowledge of this
// grammar: it asks this module. test/lib/cite-items.test.js checks the two halves are
// inverses.

// The term each locator label is written with: the first dotted term LOCATOR_TERMS lists
// for it (`page` → `p.`, `section` → `sec.`). Derived, so the two cannot disagree. Every label
// must have one; that is checked here, at load, so that no label the reader or a kwarg can
// give an item is one the writer cannot write.
const TERM_FOR_LABEL = new Map();
for (const [term, label] of LOCATOR_TERMS) {
  if (term.endsWith('.') && !TERM_FOR_LABEL.has(label)) TERM_FOR_LABEL.set(label, term);
}
for (const label of LOCATOR_KWARGS) {
  if (!TERM_FOR_LABEL.has(label)) throw new Error(`cite-items: the locator label "${label}" has no dotted term in LOCATOR_TERMS to be written with`);
}

/**
 * Citation items → the interior prose that `parseCiteInterior` reads back as those items:
 * `prefix @key, term locator` and then the suffix as it stands, items joined by `; `.
 *
 * An item's `label` must be one the reader yields — a value of LOCATOR_TERMS. No other
 * label has a term to be written with, and the writer refuses one: it throws, naming the
 * label. (The CLI's serializer calls this with keys only; the locator, prefix and suffix
 * paths are exercised by the inverse test alone.)
 *
 * @param {Array<{key: string, prefix?: string, locator?: string, label?: string, suffix?: string}>} items
 * @returns {string}
 */
export function writeCiteInterior(items) {
  return items.map(({ key, prefix = '', locator = '', label = '', suffix = '' }) => {
    let item = (prefix ? prefix + ' ' : '') + '@' + key;
    if (locator) {
      const term = TERM_FOR_LABEL.get(label);
      if (term === undefined) throw new Error(`writeCiteInterior: no locator term for the label "${label}"`);
      item += `, ${term} ${locator}`;
    }
    // The suffix is written as it was read: it carries its own comma or leading space.
    return item + suffix;
  }).join('; ');
}

/**
 * The arguments region of a <cite> node, as source text.
 *
 * A parsed cite carries the region verbatim (`rawArgs`) and is written back exactly as it
 * was typed — generic attributes included, and a legacy bare-key `<cite a, b>` left as it
 * is. A synthesized cite (an importer's: keys in the @ref channel, no `rawArgs`) has its
 * keys written as items under the grammar; its remaining attributes are generic, so the
 * caller's own attribute writer writes them.
 *
 * @param {object} node - a <cite> enscribeTag
 * @param {(node: object) => string} writeGenericAttributes - the caller's attribute writer
 * @returns {string} the region, with its leading space ('' when the cite has no arguments)
 */
export function citeArgsSource(node, writeGenericAttributes) {
  const verbatim = String(node.rawArgs ?? '').trim();
  if (verbatim !== '') return ' ' + verbatim;
  const keys = node.atRefs ?? [];
  const items = keys.length > 0 ? ' ' + writeCiteInterior(keys.map((key) => ({ key }))) : '';
  return items + writeGenericAttributes({ ...node, atRefs: [] });
}

// A kwarg suffix is typed bare (`suffix="and passim"`), while an item's suffix carries its own
// lead. So a bare one is given the space. One that already begins with a space, or with a mark
// that closes up to the word before it, is taken as typed (`suffix=", 12 more"`).
const kwargSuffix = (typed) => (/^[\s,;:.!?]/.test(typed) ? typed : ' ' + typed);

/**
 * Merge the kwarg long form (page= / …, prefix=, suffix=) into parsed items, per the
 * spec's rules: kwargs address a SINGLE-key cite; with multiple items, or when both the
 * inline grammar and a kwarg carry a locator, the conflict is flagged (never guessed).
 *
 * @returns {{ items: object[], conflicts: string[] }}
 */
export function mergeKwargLocators(items, kwargs = {}) {
  const locatorEntries = Object.entries(kwargs ?? {}).filter(([k]) => LOCATOR_KWARGS.has(k));
  const prefix = kwargs?.prefix;
  const suffix = kwargs?.suffix;
  if (locatorEntries.length === 0 && prefix == null && suffix == null) return { items, conflicts: [] };

  const conflicts = [];
  if (items.length !== 1) {
    conflicts.push(`locator/prefix/suffix kwargs address a single-key cite; this cite has ${items.length} items`);
    return { items, conflicts };
  }
  if (locatorEntries.length > 1) {
    conflicts.push(`multiple locator kwargs (${locatorEntries.map(([k]) => k).join(', ')}) — one locator per cite`);
    return { items, conflicts };
  }
  const item = { ...items[0] };
  if (locatorEntries.length === 1) {
    const [label, value] = locatorEntries[0];
    if (item.locator) {
      conflicts.push(`both the inline grammar ("${item.label} ${item.locator}") and the ${label}= kwarg carry a locator`);
      return { items, conflicts };
    }
    item.label = label;
    item.locator = String(value);
  }
  if (prefix != null) {
    if (item.prefix) { conflicts.push('both inline prose and the prefix= kwarg carry a prefix'); return { items, conflicts }; }
    item.prefix = String(prefix);
  }
  if (suffix != null) {
    if (item.suffix) { conflicts.push('both inline prose and the suffix= kwarg carry a suffix'); return { items, conflicts }; }
    item.suffix = kwargSuffix(String(suffix));
  }
  return { items: [item], conflicts: [] };
}
