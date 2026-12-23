// Code handler — renders long-form `<code>` tags.
//
// Sibling of handlers/inline-code.js. The two handlers share the same
// rendering shape (a single `<code>` element with the code text as a text
// child, or for an example of Enscribe its parts' spans, #17); they exist as separate modules because they're registered under
// different vocab entries (`code` long-form vs `inline-code` sigil), each
// marking its content opaque via `LANGUAGES` (the `getContentHandler` map).
//
// Phase 2 slice 2a (2026-05-27) added this handler to close the
// long-form `<code>` content-drop bug:
//   - the `LANGUAGES` entry `['code', 'code']` marks `<code>` content opaque
//     (parser sets isOpaqueContent: true; recursive-content plugin skips).
//   - Pre-fix: code.md declared `interpreter_strategy: schema`, which
//     routed through schemaDispatch. convertContent (interpret-plugin.js)
//     returns [] for opaque-content nodes — so `<code | print("hi")>`
//     rendered as `<code></code>` with no body content. The pipe text
//     was captured by the parser and silently dropped.
//   - Fix: code.md now declares `interpreter_strategy: handler` +
//     `handler_module: ./handlers/code.js`. This handler pulls the raw
//     text from node.content (same shape inline-code.js consumes) and
//     emits a `<code>` element with the text as a child.

import { codeElementOf } from '../lib/code-props.js';

/**
 * Handler for the `<code>` long-form / short-form-with-pipe tag.
 *
 * Reads the opaque content string and emits a `<code>` element with the
 * text as a text child (an example of Enscribe: its parts' spans). Honors the `language` kwarg (added as a
 * `language-X` class for downstream highlighter pickup) and the standard
 * id / classes attributes. An example of Enscribe (`language=enscribe` or
 * `emd`) is `language-enscribe`, written in its parts' spans (#17).
 *
 * @param {object} _state  - mdast-util-to-hast state (unused — opaque content)
 * @param {object} node    - enscribeTag with tagname "code"
 * @returns {import('hast').Element} <code> element
 */
export function codeHandler(_state, node) {
  // The shared <code> element (language class + classes + id, and its text) — #170, #17.
  const { properties, children } = codeElementOf(node);

  return {
    type: 'element',
    tagName: 'code',
    properties,
    children,
  };
}
