// Cross-reference handlers — render __xref-marker and __xref-error internal nodes to hast.
//
// These internal node types are produced by the xref-resolution plugin, which
// runs before hast conversion. The handlers here are registered in
// interpret-plugin.js under the INTERNAL_REGISTRY.
//
// __xref-marker kwargs (post-2026-05-25 apparatus-tag reconciliation):
//   targetId    — id of the referenced element
//   text        — pre-computed display text ("equation 3", "figure 1", etc.)
//   xrefType    — author-supplied type= kwarg (or null); flows to data-xref-type
//   xrefFormat  — the checked format= value (number or default), or null when absent or not accepted (#540); flows to data-xref-format
//   linkFlag    — true (default) emits <a>; false (-link) emits the entry's element, XREF_ELEMENT
//   previewFlag — true (default) allows hover-preview; false (-preview) adds
//                 data-no-preview="true" so hover-preview.js skips attachment
// Its content is the reference's own words, when the author gave it any (#502): they are its text in place of
// `text`, their markup converted as any inline content is.
//
//   Renders: <a href="#targetId" class="xref" [data-*]>TEXT</a>
//        or  <span class="xref" [data-*]>TEXT</span>      (when -link)
//
// __xref-error kwargs: { targetId }
//   Renders: <a href="#targetId" class="xref-error">??xref: targetId??</a>
//   Visible in the output so authors see unresolved cross-references immediately.

import { VOCABULARY } from '@enscribejs/ehtml';
import { convertChildren } from '../lib/ast-helpers.js';

/** The page's element for a cross-reference written with -link: the vocabulary entry's own (reply 31, condition 5). */
export const XREF_ELEMENT = VOCABULARY.xref.html_output.element;

/**
 * Handler for __xref-marker nodes (successfully resolved cross-references).
 *
 * @param {object} state  - mdast-util-to-hast state (it converts the reference's own words)
 * @param {object} node   - enscribeTag with tagname '__xref-marker'
 * @returns {import('hast').Element}
 */
export function xrefMarkerHandler(state, node) {
  const { targetId, text, xrefType, xrefFormat, linkFlag, previewFlag } = node.kwargs;
  // The reference's own words, else the text the resolver made (xref.md, "Pipe content").
  const children = Array.isArray(node.content) && node.content.length > 0
    ? convertChildren(state, node, node.content)
    : [{ type: 'text', value: text }];

  // -link (non-navigable): emit a hrefless <xref> element — the reference is
  // semantic, just not wrapped in an <a>. (The linked case below stays
  // <a class="xref">…</a>: a reference wrapped in a real anchor when navigable.)
  // Killing the old dead <span class="xref"> — <span> is not in the vocabulary,
  // and all cross-reference CSS/JS is <a class="xref">-qualified, so the span was unstyled.
  if (linkFlag === false) {
    const properties = {};
    if (xrefType) properties['data-xref-type'] = xrefType;
    if (xrefFormat) properties['data-xref-format'] = xrefFormat;
    if (previewFlag === false) properties['data-no-preview'] = 'true';
    return {
      type: 'element',
      tagName: XREF_ELEMENT,
      properties,
      children,
    };
  }

  // Default: emit an <a> anchor. Property order preserves the pre-2026-05-25
  // shape (href, className) so existing snapshots stay byte-identical when no
  // new kwargs / flags are authored.
  const properties = {
    href: `#${targetId}`,
    className: ['xref'],
  };
  if (xrefType) properties['data-xref-type'] = xrefType;
  if (xrefFormat) properties['data-xref-format'] = xrefFormat;
  if (previewFlag === false) properties['data-no-preview'] = 'true';
  return {
    type: 'element',
    tagName: 'a',
    properties,
    children,
  };
}

/**
 * Handler for __xref-error nodes (unresolved cross-references).
 *
 * @param {object} _state - mdast-util-to-hast state (unused)
 * @param {object} node   - enscribeTag with tagname '__xref-error'
 * @returns {import('hast').Element}
 */
export function xrefErrorHandler(_state, node) {
  const targetId = node.kwargs?.targetId ?? '(unknown)';

  return {
    type: 'element',
    tagName: 'a',
    properties: {
      href: `#${targetId}`,
      className: ['xref-error'],
    },
    children: [{ type: 'text', value: `??xref: ${targetId}??` }],
  };
}

