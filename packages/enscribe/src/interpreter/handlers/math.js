// Math handler — renders inline and display math through KaTeX.
//
// Coverage:
//   - inline-math (the `<$ ... $>` sigil's canonical name)
//   - display-math (the `<$$ ... $$>` sigil's canonical name; the gate also rewrites the
//     long form `<math>` and the environment shorthands `<align>`, `<cases>`, `<matrix>`,
//     `<eqnarray>` to it). Its leading word, on the named tag, names its LaTeX environment (`<math align>`,
//     #543): the author writes the environment's body, and displayMathTex
//     (core/math-environments.js, the one table of the words) wraps it in the environment
//     KaTeX is given — the form that prints no number of its own (`align` as `aligned`).
//
// Both arrive here as enscribeTag nodes with `node.content` as an opaque LaTeX
// source string and `isOpaqueContent: true`; the element emitted is the node's
// tagname, whatever the word.
//
// KaTeX's output is an HTML string; we parse it into hast with
// hast-util-from-html (fragment mode).
//
// Error handling: throwOnError: false makes KaTeX render a visible error
// span rather than throwing. Documents always render to something.

import katex from 'katex';
import { fromHtml } from 'hast-util-from-html';
import { formatScopedNumber } from '../lib/scoped-number.js';
import { MATH_ENVIRONMENTS, isMathEnvironment, displayMathTex } from '../../core/math-environments.js';

/**
 * Extract the LaTeX source string from the node.
 *
 * For math sigil nodes, `node.content` is always an opaque string.
 * The leading and trailing spaces are trimmed (the sigil syntax
 * `<$ ... $>` typically produces " x^2 " with surrounding spaces).
 *
 * @param {object} node - enscribeTag node with tagname "$" or "$$"
 * @returns {string}
 */
function extractLatex(node) {
  const raw = node.content ?? '';
  // content is a string for opaque nodes (isOpaqueContent: true)
  return (typeof raw === 'string' ? raw : '').trim();
}

/**
 * Render LaTeX source to a hast tree using KaTeX.
 *
 * @param {string} latex     - LaTeX source
 * @param {boolean} isDisplay - whether to use KaTeX display mode
 * @returns {import('hast').Element[]} hast children
 */
function renderToHast(latex, isDisplay) {
  const html = katex.renderToString(latex, {
    displayMode: isDisplay,
    throwOnError: false,
    errorColor: '#cc0000',
    output: 'html',
  });

  // Parse KaTeX's HTML string into a hast fragment. fromHtml wraps in a
  // root node; we take .children to get the bare element list.
  const root = fromHtml(html, { fragment: true });

  // Strip position data added by hast-util-from-html — it refers to the
  // KaTeX HTML string positions, which are meaningless in the output tree.
  return stripPositions(root.children);
}

/**
 * Recursively remove position data from hast nodes produced by fromHtml.
 * Position data in KaTeX output refers to character offsets inside KaTeX's
 * generated HTML string, not the source document — it would be confusing
 * and bulky to keep.
 */
function stripPositions(nodes) {
  return nodes.map(node => {
    if (node.type === 'element') {
      const { position: _p, children, ...rest } = node;
      return { ...rest, children: stripPositions(children ?? []) };
    }
    if (node.type === 'text' || node.type === 'comment') {
      const { position: _p, ...rest } = node;
      return rest;
    }
    return node;
  });
}

// ─── Per-tag dispatch spec ────────────────────────────────────────────────────
//
// displayMode: the KaTeX displayMode flag (true for block, false for inline).
// What a display's environment word wraps around its body is not here: it is the
// table's (core/math-environments.js), through displayMathTex.
const MATH_TAG_SPEC = new Map([
  ['inline-math',  { displayMode: false }],
  ['display-math', { displayMode: true }],
  // (#466: the authored long-form `<math>` is aliased to `display-math` at the gate before this
  //  handler runs, so `math` never reaches here — its entry is removed and the wrapper it emits is
  //  `<display-math>`, not the reserved-MathML `<math>` tag that ejected the KaTeX HTML. A stray
  //  `math` tagname, were one to bypass the gate, falls through to the display-math default below.
  //  #543: the same holds for `<align>`, `<cases>`, `<matrix>`, `<eqnarray>`, now gate shorthands.)
]);

/**
 * Math handler. Called by the interpret-plugin dispatcher when the
 * vocabulary entry for `inline-math` or `display-math` specifies
 * `interpreter_strategy: handler` + `handler_module: ./handlers/math.js`.
 *
 * The parser emits sigil tagnames `$` and `$$`, and authored `<math>`,
 * `<align>`, `<cases>`, `<matrix>`, `<eqnarray>`; the normalize-to-canonical
 * gate rewrites all of them to `inline-math` / `display-math` (the shorthands
 * carrying their word) before downstream stages run. The handler dispatches on
 * `node.tagname` against `MATH_TAG_SPEC`.
 *
 * @param {object} _state - mdast-util-to-hast state (unused — no child nodes)
 * @param {object} node   - enscribeTag with one of the canonical math
 *                           tagnames in MATH_TAG_SPEC
 * @returns {import('hast').Element} hast element
 */
export function mathHandler(_state, node) {
  const spec = MATH_TAG_SPEC.get(node.tagname);
  if (!spec) {
    // Defensive — should be unreachable given the vocab/registry wiring.
    // Fall through to display-mode-no-wrap as a sensible default.
    return mathHandler(_state, { ...node, tagname: 'display-math' });
  }

  const rawLatex = extractLatex(node);

  // #543: display math names its LaTeX environment as its leading word. The table in
  // core/math-environments.js says what each word means; displayMathTex sets the body in that
  // environment (the JATS exporter calls the same function). A word outside the table — the gate
  // has warned (host:unaccepted-format) — renders the error block in place of KaTeX's output.
  const word = node.tagname === 'display-math' ? (node.positional?.[0] ?? null) : null;
  if (word !== null && !isMathEnvironment(word)) {
    return mathElement(node, [unknownEnvironmentBlock(word, rawLatex)]);
  }
  return mathElement(node, renderToHast(displayMathTex(word, rawLatex), spec.displayMode));
}

/**
 * The math element: the node's tagname, its id and classes, the given children, and — for a
 * numbered node — its <equation-number> after them.
 */
function mathElement(node, katexChildren) {
  // Build properties: id and classes, if present on the node.
  const properties = {};
  if (node.id) properties.id = node.id;
  if (node.classes?.length) properties.className = node.classes;

  // For any numbered math-family node, append an equation-number element
  // after the KaTeX output: <equation-number>(N)</equation-number>. A derived-
  // display artifact, not archival vocabulary — JATS re-applies the parens from
  // node.computedNumber at export, never reading this element.
  //
  // The dispatch is implicit: any node arriving here with computedNumber != null
  // gets numbered — every display-math (on the 'equation' counter in
  // NUMBERED_TAGNAMES), whatever its word. The inline-math sigil never gets
  // computedNumber (not in NUMBERED_TAGNAMES) so it stays unaffected.
  const children =
    node.computedNumber != null
      ? [
          ...katexChildren,
          {
            type: 'element',
            tagName: 'equation-number',
            properties: {},
            // Slice B (RQ-BOOK-M4): chapter-prefix the equation number in
            // books ("(2.1)") to match cross-references ("equation 2.1").
            // Bare number for articles (node._scope absent).
            children: [{ type: 'text', value: `(${formatScopedNumber(node.computedNumber, node._scope)})` }],
          },
        ]
      : katexChildren;

  return {
    type: 'element',
    tagName: node.tagname,
    properties,
    children,
  };
}

/**
 * The error block for a display whose leading word is not an environment (#543): the house
 * `⚠ [role=alert]` block (styled by the name-agnostic selector in default.css), as the diagram
 * host renders for an unknown engine. Its words hold whatever stood there: a misspelt environment on the
 * named tag (`<math bogus>`). A math sign takes no word (#482), so it never meets this block. The content is
 * shown below.
 */
function unknownEnvironmentBlock(word, content) {
  const accepted = [...MATH_ENVIRONMENTS.keys()].join(', ');
  return {
    type: 'element',
    tagName: 'div',
    properties: { className: ['enscribe-math-error'], role: 'alert' },
    children: [
      {
        type: 'text',
        value:
          `⚠ "${String(word)}" was read as this display's environment, and it is not one — expected one of: ${accepted}. ` +
          'The display\'s content:',
      },
      { type: 'element', tagName: 'pre', properties: {}, children: [{ type: 'text', value: content }] },
    ],
  };
}
