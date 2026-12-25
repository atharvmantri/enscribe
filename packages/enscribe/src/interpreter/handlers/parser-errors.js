// Compile-step handlers for parser-error mdast node types.
//
// The parser produces two error-node shapes when it cannot parse a construct
// (see `notes/specs/shorthand-syntax.md` §"Error nodes" and
// `packages/enscribe/src/core/error-nodes.js`):
//
//   enscribeParseError — produced by the grammar for malformed escape
//     sequences or empty/unterminated shortcut constructs. Shape:
//       { type: 'enscribeParseError', subtype, source, position? }
//     subtype ∈ { 'unknown-escape-sequence', 'empty-shortcut',
//                 'unterminated-shortcut', 'max-recursion-depth' }
//
//   enscribeTagError — produced when the grammar rejects a construct's interior,
//     or a tag's closer is missing (a short-form or long-form opener that
//     reaches the end of its input). Variants (shorthand-syntax.md, "Error nodes"):
//       Grammar error:       { type, source, error, position? }
//       Unclosed short form: { type, source, form: 'short', content, contentPlaces, error, position? }
//       Long-form:           full enscribeTag fields + `error` (no `source`)
//
// Before this slice, neither node type had a compile-step handler — they fell
// through silently in the rendered output. The always-renders guarantee
// (`notes/specs/principles.md`) requires the opposite: every error renders
// visibly at its source location, in the same house style the interpreter
// already uses for unresolved cross-references (`??xref: id??`) and unresolved cites
// (`??cite: key??`). These handlers register that visible rendering.
//
// Rendered output, by node type (a derived-display diagnostic element, not
// vocabulary — stripped from any archival export):
//   enscribeParseError → <parse-error>??parse: SUBTYPE "SOURCE"??</parse-error>
//   enscribeTagError   → <tag-error>??tag: NAME — ERROR??</tag-error>
//                         (NAME is `tagname` for the long-form variant, or the
//                          `source` fragment for the others, where no tagname was
//                          ever populated; the recovery cuts an unclosed short
//                          form's `source` to its opener)
//
// Both handlers preserve mdast `position` on the emitted hast element so the
// rendered output carries the source location and the error message.

import { counterpartTip } from '../../core/markdown-forms.js';

/**
 * Handler for enscribeParseError mdast nodes.
 *
 * @param {object} _state - mdast-util-to-hast state (unused — leaf node)
 * @param {object} node   - enscribeParseError node
 * @returns {import('hast').Element}
 */
export function parseErrorHandler(_state, node) {
  const subtype = node.subtype ?? 'unknown';
  const source = typeof node.source === 'string' ? node.source : '';
  const text = source
    ? `??parse: ${subtype} ${JSON.stringify(source)}??`
    : `??parse: ${subtype}??`;
  const el = {
    type: 'element',
    tagName: 'parse-error',
    properties: {},
    // data.verbatim: the message embeds the literal source fragment (e.g. an
    // escape sequence in quotes); smart typography (#54) must not curl it.
    children: [{ type: 'text', value: text, data: { verbatim: true } }],
  };
  if (node.position) el.position = node.position;
  return el;
}

/**
 * Handler for enscribeTagError mdast nodes. Branches on the variants per the
 * error-node spec: those with `source` (a grammar error, an unclosed short form)
 * vs long-form (full tag fields + `error`).
 *
 * @param {object} _state - mdast-util-to-hast state (unused — leaf node)
 * @param {object} node   - enscribeTagError node (either variant)
 * @returns {import('hast').Element}
 */
export function tagErrorHandler(_state, node) {
  const error = node.error ?? 'parse error';
  // Long-form variant carries `tagname`; the others carry `source` (the raw
  // fragment, cut to the opener for an unclosed short form).
  const name = node.tagname
    ? node.tagname
    : (typeof node.source === 'string' ? node.source : 'unknown');
  // #817: a tag left open that is an HTML tag Enscribe has a tag of its own for (`<img …>` alone on its line) ends its
  // error with the tip. The error is drawn on the page and is not on the run's channel yet (#512).
  const tip = node.tagname ? counterpartTip({ tagname: node.tagname, kwargs: node._authoredKwargs ?? node.kwargs, words: '' }) : null;
  const text = `??tag: ${name} — ${error}${tip ? `. ${tip}` : ''}??`;
  const el = {
    type: 'element',
    tagName: 'tag-error',
    properties: {},
    // data.verbatim: the message lists literal grammar/regex tokens (e.g.
    // Expected "$", ="'[\],]); smart typography (#54) must not curl them.
    children: [{ type: 'text', value: text, data: { verbatim: true } }],
  };
  if (node.position) el.position = node.position;
  return el;
}
