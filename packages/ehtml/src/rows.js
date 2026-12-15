// How rows combine on one node (notes/specs/interchange.md, "How rows combine on one node"): the
// one statement of it, for every converter that reads a table and for the guard that runs the
// tables. A node meets every row of its kind whose `from` its view matches and, for a row with a
// `variant`, whose case holds; it takes the deciding rows of highest rank it meets (all of them: rows
// of one rank that a node can meet together agree, or the loader refuses them) and every adding row it
// meets. A row with a case adds or decides against its base, the row of its own `from` with no case
// where that row decides. Two deciding rows that each make one test, not of the same class or attribute,
// do not tie at load; a node that meets both meets a tie, named in what `take` returns. Two rows whose cases cannot
// both hold may be decided together: one decider, named by their ids, says which of them holds, and is
// their only case. Everything here is computed from the rows; the only code that names a row is a
// converter's cases, one for each row with a variant, or one decider for the rows it names. Which rows a
// node takes never depends on their order (#645).
//
// The two sides of a row differ by direction: an import row's `from` is the other format's shape and
// its `to` an Enscribe element; an export row the other way round. What a side knows (which names are
// one element, which attributes an element takes) is given as a SIDE: Enscribe's is the vocabulary
// (ENSCRIBE_SIDE, below); Pandoc's is stated beside the view of a Pandoc node, in the CLI.

import { VOCABULARY } from './data.js';
import { meetsSelector, excludeEachOther } from './selector.js';

/** The tests of a selector that set a value: each class, and each `[attr=value]`. A presence test is not one. */
export const valueTests = (sel) => [...sel.classes.map((c) => `.${c}`), ...sel.attrs.filter((a) => a.op === '=').map((a) => `[${a.name}=${a.value}]`)];

/** A kind's main row: its `from` tests nothing, and it has no case. */
export const isMainRow = (row) => row.selectors.from.classes.length === 0 && row.selectors.from.attrs.length === 0 && row.variant === undefined;

/** A row's rank: a row with a case above every row without one; then the number of its `from`'s tests. */
const rankOf = (row) => (row.variant !== undefined ? 1000 : 0) + row.selectors.from.classes.length + row.selectors.from.attrs.length;

/** The canonical key of an element: an alias counts as the element it names (they share one entry). */
const enscribeKey = (name) => (VOCABULARY[name] ? Object.keys(VOCABULARY).find((k) => VOCABULARY[k] === VOCABULARY[name]) : name);

/**
 * Enscribe's side of a row: one element under its names (an alias counts as its target), and the
 * attributes the vocabulary gives an element (its id, kwargs, flags and named positionals).
 */
export const ENSCRIBE_SIDE = Object.freeze({
  key: enscribeKey,
  takesAttribute(element, name) {
    const declared = VOCABULARY[element]?.enscribe_attributes ?? {};
    return name === 'id' || ['kwargs', 'booleans'].some((k) => declared[k]?.[name] !== undefined)
      || (declared.positional ?? []).some((p) => p.name === name);
  },
});

/**
 * Whether a row decides the element of a node of its kind, or adds to it: it adds when its `to` names
 * the element its kind's main row names, with every test of a value the main row's `to` has, and
 * perhaps more. A presence test is not compared. The main row decides; so does a row to `text` or to
 * nothing. `side` is the side `to` names.
 */
export function rowDecides(row, main, side = ENSCRIBE_SIDE) {
  if (row === main || row.id === main.id) return true;
  if (!row.to || !main.to || row.to === 'text' || main.to === 'text') return true;
  if (side.key(row.selectors.to.name) !== side.key(main.selectors.to.name)) return true;
  const mine = new Set(valueTests(row.selectors.to));
  return !valueTests(main.selectors.to).every((t) => mine.has(t));
}

/** A row whose `from` makes one test and nothing else, with no case: one class (`Div.theorem`) or one attribute (`Div[id=refs]`). */
const oneTest = (row) => row.variant === undefined && row.selectors.from.attrs.length + row.selectors.from.classes.length === 1;
/** What a row of one test tests: its class, or its attribute's name. */
const testedOn = (row) => (row.selectors.from.classes.length ? `.${row.selectors.from.classes[0]}` : `[${row.selectors.from.attrs[0].name}]`);

/**
 * The deciders among a converter's cases ("Cases decided together"): an entry whose key names several
 * rows, their ids with a space between them, is a decider; its function answers, for a node, the id of
 * the one of its rows that holds, or none. Every other entry is one row's case.
 */
export const DECIDER_SEPARATOR = ' ';
const isDecider = (key) => key.includes(DECIDER_SEPARATOR);
/** The ids a case or a decider names. */
export const namedRows = (key) => key.split(DECIDER_SEPARATOR).filter(Boolean);

/** What a deciding row decides, as one string: an element with its value tests, `text`, or nothing. */
function decision(row, side) {
  if (row.disposition === 'none' || !row.to) return 'nothing';
  if (row.to === 'text') return 'text';
  const to = row.selectors.to;
  return [side.key(to.name), ...valueTests(to).sort()].join('');
}

/**
 * The rows of a table's list, indexed for a converter, with the checks the spec puts on loading them:
 * a tie between two rows of one kind is refused, naming both; every row with a case has one in
 * `cases`, or is named by one decider there, and every case and decider names such rows.
 *
 * @param {object[]} tableRows - one list of a table (`INTERCHANGE.<format>.import` or `.export`)
 * @param {object} how
 * @param {Record<string, Function>} how.cases - row id → (node, at) => boolean; and, for rows decided
 *   together, their ids with a space between them → (node, at) => the id of the one that holds, or null
 * @param {(node: object) => ({ name: string, classes: string[], attrs: Map<string, string> } | null)} how.view
 *   what a selector sees of a node of the side `from` names (null: the node is no construct)
 * @param {{ key: Function, takesAttribute: Function }} how.from - the side `from` names
 * @param {{ key: Function, takesAttribute: Function }} how.to - the side `to` names
 * @param {string} how.table - how the refusals name the table ("the table of Pandoc's tree")
 * @param {string} how.converter - how they name the converter ("the importer")
 * @param {string[]} [how.text] - the kinds of the format's text (the table's `text`): they need no main row, and a
 *   node of one that meets none of its rows takes none (`take` gives no deciding row), and is the converter's words
 * @param {boolean} [how.complete] - that the converter has code for every row with a case, so that one without is
 *   refused. Each converter of this repository says so. The command published as 0.5.0 does not, and it can be
 *   given a later 0.5 table: a row it has no code for is left out (#730; CONTRIBUTING.md, "Versions"). 0.6.0
 *   drops this: every converter is then held to its table.
 */
export function loadRows(tableRows, { cases, view, from, to, table, converter, text = [], complete = false }) {
  const named = new Set(Object.keys(cases).flatMap(namedRows));
  const rows = complete ? tableRows : tableRows.filter((r) => r.variant === undefined || named.has(r.id));
  const textKinds = new Set(text.map((k) => from.key(k)));
  const byKind = new Map();
  for (const row of rows) {
    const kind = from.key(row.selectors.from.name);
    if (!byKind.has(kind)) byKind.set(kind, []);
    byKind.get(kind).push(row);
  }
  // The deciders, held to the table ("Cases decided together"): each names two rows or more, each a row of
  // the table, of one kind, with a variant and no case of its own; no row is named by two.
  const byId = new Map(rows.map((r) => [r.id, r]));
  const deciderOf = new Map(); // row id → the key of the decider that names it
  for (const key of Object.keys(cases).filter(isDecider)) {
    const ids = namedRows(key);
    const refuse = (why) => { throw new Error(`${table}: ${converter}'s decider ${key} ${why}`); };
    if (new Set(ids).size < 2) refuse('names fewer than two rows');
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) refuse(`names ${missing.join(', ')}, which the table does not have`);
    const kinds = new Set(ids.map((id) => from.key(byId.get(id).selectors.from.name)));
    if (kinds.size > 1) refuse(`names rows of ${kinds.size} kinds (${ids.map((id) => `${id}: ${byId.get(id).selectors.from.name}`).join(', ')})`);
    for (const id of ids) {
      if (byId.get(id).variant === undefined) refuse(`names ${id}, a row with no variant`);
      if (typeof cases[id] === 'function') refuse(`names ${id}, which has a case of its own`);
      if (deciderOf.has(id)) refuse(`names ${id}, which the decider ${deciderOf.get(id)} names too`);
      deciderOf.set(id, key);
    }
  }
  // Every row with a case has one, or a decider; every case names such a row. Checked before the ties,
  // which are read from the cases.
  const variants = rows.filter((r) => r.variant !== undefined);
  for (const row of variants) {
    if (typeof cases[row.id] !== 'function' && !deciderOf.has(row.id)) throw new Error(`${table}: the row ${row.id} has a case ("${row.variant}") and ${converter} has none for it, nor a decider that names it`);
  }
  for (const id of Object.keys(cases).filter((k) => !isDecider(k))) {
    if (!variants.some((r) => r.id === id)) throw new Error(`${converter} has a case named ${id}, and ${table} has no row with a case of that id`);
  }
  // A row's `word` names a kind with no element, whose text is kept: it is refused on a row that maps to an
  // element, whose word is the engine's ("A file", the field `word`; reply 29-11).
  for (const row of rows) {
    if (row.word !== undefined && row.to !== 'text') throw new Error(`${table}: the row ${row.id} has a word ("${row.word}") and maps to an element (${row.to}); a word is only for a kind with no element`);
  }
  const deciding = new Map();
  for (const [kind, list] of byKind) {
    // An element and its aliases are one kind, each name with a main row of its own: every main row
    // decides, and a node takes the one of the name it is written under (`take`, below).
    const main = list.find((r) => isMainRow(r) && from.key(r.selectors.from.name) === r.selectors.from.name) ?? list.find(isMainRow);
    // A kind of the format's text needs none ("Pandoc's text has no row"): each of its rows decides, from the words.
    if (!main && !textKinds.has(kind)) throw new Error(`${table}: the kind ${kind} has no main row (one with no test and no case)`);
    if (!main) {
      for (const row of list) deciding.set(row.id, true);
    }
    // A row's base: its kind's main row, except that a row with a case whose own `from` has a row with
    // no case, which decides, is compared with that row (`math-display-alone` with `math-display`), so
    // a display's cases add to the display and combine.
    const ownFrom = (row) => list.find((r) => r.variant === undefined && !isMainRow(r) && r.from === row.from && rowDecides(r, main, to));
    if (main) for (const row of list) deciding.set(row.id, isMainRow(row) || rowDecides(row, (row.variant !== undefined && ownFrom(row)) || main, to));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const [a, b] = [list[i], list[j]];
        if (excludeEachOther(a.selectors.from, b.selectors.from)) continue;
        // Rows decided together are never met together: their decider names at most one.
        if (deciderOf.has(a.id) && deciderOf.get(a.id) === deciderOf.get(b.id)) continue;
        if (deciding.get(a.id) && deciding.get(b.id)) {
          // They decide differently: another element, value, `text` or nothing, or another disposition.
          // Two rows of one rank, or two rows with cases (a case cannot be shown to exclude another),
          // must then have selectors that exclude each other: else the order of the rows would decide.
          const differ = decision(a, to) !== decision(b, to) || a.disposition !== b.disposition;
          const cased = a.variant !== undefined && b.variant !== undefined;
          // Two rows that each make one test, not of the same class or attribute, are told apart at run
          // time ("A tie at run time"): a reader that gives such a block one class makes no node that meets
          // both, and a block a class and its id both mark is the author's to correct.
          if (oneTest(a) && oneTest(b) && testedOn(a) !== testedOn(b)) continue;
          if (differ && (rankOf(a) === rankOf(b) || cased)) {
            throw new Error(`${table}: the rows ${a.id} and ${b.id} tie: ${cased ? 'both have a case' : 'one rank'}, and they decide ${decision(a, to)} (${a.disposition}) and ${decision(b, to)} (${b.disposition})`);
          }
        } else if (!deciding.get(a.id) && !deciding.get(b.id)) {
          for (const x of a.selectors.to.attrs) {
            const y = b.selectors.to.attrs.find((t) => t.name === x.name && t.op === '=' && x.op === '=' && t.value !== x.value);
            if (y) throw new Error(`${table}: the rows ${a.id} and ${b.id} tie: they set ${x.name} to ${x.value} and ${y.value}`);
          }
        }
      }
    }
  }

  /**
   * The rows a node takes, of the rows it meets ("How rows combine on one node"): every deciding row of the
   * highest rank, and every adding row. Deciding rows of one rank that a node can meet together agree (the
   * checks above refuse any two that would decide differently), so all of them are taken: `deciding` is the
   * first in the table's order, whose element they all make, and `also` the others. Which rows are taken is
   * a set, read from the rows alone: it never depends on their order (#645). The one pair of one rank that
   * may disagree, two rows of one test each, is a tie at run time (`tie`).
   */
  const choose = (met) => {
    let top = -Infinity;
    for (const r of met) if (deciding.get(r.id)) top = Math.max(top, rankOf(r));
    const decide = rows.filter((r) => met.includes(r) && deciding.get(r.id) && rankOf(r) === top);
    const adding = rows.filter((r) => met.includes(r) && !deciding.get(r.id));
    // Two of them that disagree can only be two rows of one test each, which the checks above let stand:
    // a node carrying both takes neither. Its kind's main row maps it, and `tie` names the two, for the
    // converter to report ("A tie at run time").
    if (decide.some((r) => decision(r, to) !== decision(decide[0], to))) {
      return { deciding: met.find(isMainRow) ?? null, also: [], adding, tie: decide };
    }
    return { deciding: decide[0] ?? null, also: decide.slice(1), adding };
  };

  /** Whether an element takes an adding row's tests: it is the element the row names, or its side gives it every attribute the row tests. */
  const takesTests = (element, row) => to.key(element) === to.key(row.selectors.to.name)
    || row.selectors.to.attrs.every((a) => to.takesAttribute(element, a.name));

  return {
    /** The rows of a kind, or undefined for a kind the table has no row for. */
    rowsOf: (kind) => byKind.get(from.key(kind)),
    /** Whether a row decides the element of its node, or adds to it. */
    decides: (row) => deciding.get(row.id),
    /** The key of the decider that names a row, or null for a row no decider names. */
    decidedWith: (id) => deciderOf.get(id) ?? null,
    /**
     * The rows a node takes: `{ deciding, also, adding }`, or null for a node of a kind with no row of its
     * own; `tie` when it meets two rows the rule tells apart only at run time (`choose`); and `undecided`,
     * `{ name, answer, rows }`, when a decider answers none of its rows: the node then meets none of them,
     * and the converter reports it ("Cases decided together"). `at` is where the node stands, for the cases.
     */
    take(node, at) {
      const v = view(node);
      const list = v ? byKind.get(from.key(v.name)) : undefined;
      if (!list) return null;
      // Each decider answers once for the node, and only where one of its rows' `from` matches it.
      const answers = new Map();
      let undecided = null;
      const holds = (r) => {
        if (r.variant === undefined) return true;
        const key = deciderOf.get(r.id);
        if (key === undefined) return cases[r.id](node, at);
        if (!answers.has(key)) {
          const answer = cases[key](node, at) ?? null;
          const ids = namedRows(key);
          if (answer !== null && !ids.includes(answer)) {
            undecided = { name: key, answer, rows: ids.map((id) => byId.get(id)) };
            answers.set(key, null);
          } else answers.set(key, answer);
        }
        return answers.get(key) === r.id;
      };
      let met = list.filter((r) => meetsSelector(r.selectors.from, v) && holds(r));
      // Of the main rows of an element and its aliases, the node takes the one of its own name.
      const mains = met.filter(isMainRow);
      if (mains.length > 1) {
        const own = mains.find((r) => r.selectors.from.name === v.name) ?? mains.find((r) => from.key(r.selectors.from.name) === r.selectors.from.name) ?? mains[0];
        met = met.filter((r) => !isMainRow(r) || r === own);
      }
      const taken = choose(met);
      return undecided ? { ...taken, undecided } : taken;
    },
    /** The rows taken of the rows given as met, by the rule alone (the guard holds it to order). */
    choose,
    /** The tests an adding row gives the element a node becomes, if the element takes them. */
    takesTests,
  };
}
