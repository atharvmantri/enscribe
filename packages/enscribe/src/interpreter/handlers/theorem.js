// Theorem-family handler — prepends a "Theorem N (Name)." label to the
// rendered body of theorem, lemma, corollary, proposition, definition,
// example, remark, and proof.
//
// Phase 3 slice 3b (2026-05-28). Closes the theorem-family numbering
// loop opened in slice 3a:
//   - Slice 3a wired NUMBERED_TAGNAMES so theorem-family nodes get
//     `computedNumber` populated and cross-references resolve to
//     "Theorem N".
//   - This slice (3b) adds the visible label rendering on the element
//     itself. Pre-3b, theorems rendered as bare `<theorem id="..."
//     data-name="...">body</theorem>` via schema dispatch with no
//     visible number.
//
// COUNTER ASSIGNMENT (settled in `theorem.md`'s prose, wired in slice 3a's
// `numbering.js` extension):
//   - theorem / lemma / corollary / proposition → shared 'theorem'
//     counter (amsthm "plain" style; all four share one sequence)
//   - definition / example / remark / proof → a counter each
//   Whether one is numbered is the one rule of the counted kinds
//   (notes/specs/interpreter.md §3.7; #836): its flag, the document's setting, its label.
//
// LABEL FORMAT (amsthm convention):
//   "Theorem N." with no name, or "Theorem N (Pythagoras)." with a name; with no number, the word alone,
//   "Theorem." or "Theorem (Pythagoras).", for every kind (ruled 2026-12-17). The name is content (#850): `name=` was
//   read as the statement's `<name>` child where the content of tags is read (parser/recursive-content.js, "Attributes
//   that are content"), and it is written inside the head as `<theorem-name>` (one per kind, as the head itself is
//   `<theorem-label>`), never in the body and never as an attribute.
//
// HANDLER SHAPE: prepend the label element (`<theorem-label>`, one per kind)
// and a space to the converted body content, emit as the custom element
// matching the source tagname (preserves the source-intent distinction —
// `<theorem>` vs `<lemma>` vs etc. in the eHTML output).

import { mapAttributes } from '../../core/map-attributes.js';
import { htmlEmit, aggregateHtmlProps } from '../lib/html-emit.js';
import { formatScopedNumber } from '../lib/scoped-number.js';
import { convertChildren } from '../lib/ast-helpers.js';
import { labelElementOf } from '../lib/frameable.js';
import { tagnamesInCategory } from '../lib/vocab-categories.js';
import { markMadeFrom } from '../../core/emd-from.js';

// Tagname → display-prefix mapping. Title-Cased per the amsthm
// convention ("Theorem 1.", "Lemma 2.", etc.). Exported: the LaTeX export declares each
// environment with the word the page prints (#536).
export const THEOREM_PREFIXES = new Map([
  ['theorem',     'Theorem'],
  ['lemma',       'Lemma'],
  ['corollary',   'Corollary'],
  ['proposition', 'Proposition'],
  ['definition',  'Definition'],
  ['example',     'Example'],
  ['remark',      'Remark'],
  ['proof',       'Proof'],
]);

/**
 * Convert the theorem's pipe content (the body) to hast children. The
 * theorem family is FLOW (#326): a single-paragraph body keeps its <p>, so
 * `<theorem | text>` produces `<theorem><p>text</p></theorem>`, consistent
 * with the multi-paragraph case. The wrap/unwrap decision is made once at
 * parse time (recursive-content.js extractFromRoot); content is converted
 * as-is here.
 */
function buildBodyHast(state, node) {
  const content = node.content ?? [];
  if (!Array.isArray(content)) return [];
  return convertChildren(state, node, content.filter((c) => !isNameChild(c)));
}

/** The statement's name: its `<name>` child (`name=` is read as one, first). */
const isNameChild = (c) => c?.type === 'enscribeTag' && c.tagname === 'name';

/**
 * The statement's head: its word, its number when it has one, and its name in parentheses when it has one, as
 * `<{kind}-label>Theorem 1 (<{kind}-name>…</{kind}-name>).</{kind}-label>`. A per-kind derived-display element, as
 * a figure's `<figure-label>` is (ehtml-naming.md); the name's element is named for the statement it stands in.
 */
function statementLabel(state, node, prefix, number) {
  const nameChild = (Array.isArray(node.content) ? node.content : []).find(isNameChild) ?? null;
  const nameHast = nameChild ? convertChildren(state, nameChild, Array.isArray(nameChild.content) ? nameChild.content : []) : [];
  const head = number == null ? prefix : `${prefix} ${number}`;
  const children = nameHast.length
    ? [{ type: 'text', value: `${head} (` }, markMadeFrom({ type: 'element', tagName: `${node.tagname}-name`, properties: {}, children: nameHast }, nameChild), { type: 'text', value: ').' }]
    : [{ type: 'text', value: `${head}.` }];
  return { type: 'element', tagName: labelElementOf(prefix), properties: {}, children };
}

/** The word a statement labels with: its kind's (THEOREM_PREFIXES), or its tagname. */
const prefixOf = (tagname) => THEOREM_PREFIXES.get(tagname) ?? tagname;

/**
 * Every statement the vocabulary names (its category `theorem-family`), with the word its label prints and the label
 * element statementLabel makes for it: the one source of which elements are statements and statement labels. The
 * render-quality checks of statements read it (test/coverage/predicate-harness.mjs, RQ-THM-M1 and RQ-THM-M2).
 *
 * @type {ReadonlyArray<{ kind: string, word: string, label: string }>}
 */
export const STATEMENTS = Object.freeze([...tagnamesInCategory('theorem-family')]
  .map((kind) => Object.freeze({ kind, word: prefixOf(kind), label: labelElementOf(prefixOf(kind)) })));

/**
 * Every label element statementLabel makes, one for each statement (STATEMENTS). The stylesheet's rule for them is
 * made from it (scripts/gen-label-rule.mjs; frameable.md, "Every exhibit's label has one look"), and the page
 * formatter keeps them in a line of text (format-html.js).
 *
 * @type {ReadonlyArray<string>}
 */
export const STATEMENT_LABELS = Object.freeze([...new Set(STATEMENTS.map((s) => s.label))].sort());

/**
 * Theorem-family handler. Dispatched via HANDLER_REGISTRY when any of the
 * eight theorem-family vocab entries declares
 * `interpreter_strategy: handler` + `handler_module: ./handlers/theorem.js`.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - enscribeTag with one of the theorem-family tagnames
 * @param {object} vocab - vocabulary entry for that tagname
 * @returns {import('hast').Element}
 */
export function theoremFamilyHandler(state, node, vocab) {
  const prefix = prefixOf(node.tagname);
  const properties = aggregateHtmlProps(mapAttributes(node, vocab, 'html', htmlEmit));

  // A statement prints its word, with its number when it has one (ruled 2026-12-17, #836), and its name. Slice B
  // (RQ-BOOK-M4): the number is chapter-prefixed in books, so the head ("Theorem 2.1.") matches a reference
  // ("theorem 2.1"); formatScopedNumber gives the bare number in an article, and null for an unnumbered one.
  const effectiveLabel = statementLabel(state, node, prefix, formatScopedNumber(node.computedNumber, node._scope));

  const bodyHast = buildBodyHast(state, node);
  const children = effectiveLabel
    ? [effectiveLabel, { type: 'text', value: ' ' }, ...bodyHast]
    : bodyHast;

  return {
    type: 'element',
    tagName: node.tagname,
    properties,
    children,
  };
}
