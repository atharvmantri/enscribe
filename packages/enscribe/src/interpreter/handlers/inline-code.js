// Inline code handler — renders <`lang #id.class | content `> sigil tags.
//
// The parser produces enscribeTag nodes with:
//   tagname: "`"
//   positional: [language]  (the first setting right after the back-tick, or [] if none)
//   id: string | null
//   classes: string[]
//   content: string (opaque code source), isOpaqueContent: true
//
// Output matches markdown inline code spans:
//   <code class="language-X" id="Y">...</code>
//
// Id and classes go directly on <code>. The language class ("language-X") is
// prepended to any sigil-provided classes. When no language is given, no
// language class is added. An example of Enscribe (`enscribe` or `emd`) is
// `language-enscribe`, written in its parts' spans (#17; lib/code-props.js).
//
// With a space after the back-tick, or no pipe, the entire body is opaque content; no language extraction occurs
// (shorthand-syntax.md, the code sign's settings). One space at each side of the code is the sign's own.

import { codeElementOf } from '../lib/code-props.js';

/**
 * Inline code handler. Called by the interpret-plugin dispatcher when
 * the vocabulary entry for "inline-code" specifies
 * interpreter_strategy: handler with handler_module: ./handlers/inline-code.js.
 *
 * @param {object} _state  - mdast-util-to-hast state (unused — opaque content)
 * @param {object} node    - enscribeTag with tagname "`"
 * @returns {import('hast').Element} <code> element
 */
export function inlineCodeHandler(_state, node) {
  // The shared <code> element (language class + classes + id, and its text) — #170, #17.
  const { properties, children } = codeElementOf(node);

  return {
    type: 'element',
    tagName: 'code',
    properties,
    children,
  };
}
