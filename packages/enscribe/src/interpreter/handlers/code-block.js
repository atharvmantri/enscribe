// Code block handler — renders <``` lang #id.class | content ```> sigil tags.
//
// The parser produces enscribeTag nodes with:
//   tagname: "```"
//   positional: [language]  (first token before pipe, or [] if none)
//   id: string | null
//   classes: string[]
//   content: string (opaque code source), isOpaqueContent: true
//
// Output matches markdown fenced code blocks:
//   <pre><code class="language-X" id="Y">...</code></pre>
//
// Id and classes go on <code>, not <pre>. The language class ("language-X")
// is prepended to any sigil-provided classes. When no language is given,
// no language class is added. An example of Enscribe (`enscribe` or `emd`) is
// `language-enscribe`, written in its parts' spans (#17; lib/code-props.js).
//
// No-pipe form: entire body is opaque content; no language extraction occurs.

import { codeElementOf } from '../lib/code-props.js';

/**
 * Code block handler. Called by the interpret-plugin dispatcher when
 * the vocabulary entry for "code-block" specifies
 * interpreter_strategy: handler with handler_module: ./handlers/code-block.js.
 *
 * @param {object} _state  - mdast-util-to-hast state (unused — opaque content)
 * @param {object} node    - enscribeTag with tagname "```"
 * @returns {import('hast').Element} <pre> element containing <code>
 */
export function codeBlockHandler(_state, node) {
  // The shared <code> element (language class + classes + id, and its text) — #170, #17.
  const { properties, children } = codeElementOf(node);

  return {
    type: 'element',
    tagName: 'pre',
    properties: {},
    children: [{ type: 'element', tagName: 'code', properties, children }],
  };
}
