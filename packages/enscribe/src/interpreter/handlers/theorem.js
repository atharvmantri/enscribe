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
//   "Theorem N." with no name, or "Theorem N (Pythagoras)." with the
//   optional `name=` kwarg; with no number, the word alone, "Theorem." or
//   "Theorem (Pythagoras).", for every kind (ruled 2026-12-17). The kwarg lifts to `data-name` per the vocab
//   schema (for accessibility / CSS targeting / JATS export); the handler
//   reads `node.kwargs.name` directly for the label rendering. Same
//   primitive `formatLabel` used by figure / table handlers — see
//   `lib/frameable.js` for the shared-helper design rationale.
//
// HANDLER SHAPE: prepend label span + non-breaking-space-equivalent
// (regular space) to the converted body content, emit as the custom
// element matching the source tagname (preserves the source-intent
// distinction — `<theorem>` vs `<lemma>` vs etc. in the eHTML output).

import { mapAttributes } from '../../core/map-attributes.js';
import { htmlEmit, aggregateHtmlProps } from '../lib/html-emit.js';
import { formatLabel } from '../lib/frameable.js';
import { formatScopedNumber } from '../lib/scoped-number.js';
import { convertChildren } from '../lib/ast-helpers.js';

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
  return convertChildren(state, node, content);
}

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
  const prefix = THEOREM_PREFIXES.get(node.tagname) ?? node.tagname;
  const properties = aggregateHtmlProps(mapAttributes(node, vocab, 'html', htmlEmit));

  // A statement prints its word, with its number when it has one (ruled 2026-12-17, #836).
  const name = node.kwargs?.name ?? null;
  // Slice B (RQ-BOOK-M4): chapter-prefix the theorem number in books so
  // the label ("Theorem 2.1.") matches cross-references ("theorem 2.1").
  // formatScopedNumber returns the bare number when node._scope is absent
  // (articles) and null when computedNumber is null (unnumbered
  // remark/proof), so formatLabel's null-guard and the fallbackLabel path
  // below are both preserved unchanged.
  const labelSpan = formatLabel(prefix, formatScopedNumber(node.computedNumber, node._scope), name);

  // With no number, the word alone, as amsthm prints a starred statement: "Theorem." / "Theorem (Name).".
  // The shared formatLabel helper requires a number; build the numberless label here, the same
  // <${prefix}-label> element shape.
  const fallbackLabel =
    labelSpan == null
      ? {
          type: 'element',
          tagName: `${prefix.toLowerCase()}-label`,
          properties: {},
          children: [{ type: 'text', value: name ? `${prefix} (${name}).` : `${prefix}.` }],
        }
      : null;

  const effectiveLabel = labelSpan ?? fallbackLabel;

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
