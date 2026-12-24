// An item outside a list (notes/specs/lists.md, "Recognition"; #484, part 2). The list handler (handlers/list.js)
// writes its own items, so an `<li>` that reaches this handler stands outside a list. The gate has said so; the page
// shows it as it was written, as a tag that cannot stand where it is written is shown: a marker as its sign (`<li>`,
// `<->`, `<*>`), and `<li | …>` as its opener, its words and its closer.

import { makeUnknownElement } from '../interpret-plugin.js';

/**
 * Handler for an `<li>` met outside a list.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - enscribeTag with tagname "li"
 * @returns {object|object[]} the item as it was written
 */
export function itemHandler(state, node) {
  if (node.form === 'item-marker') return { type: 'text', value: `<${node.marker ?? 'li'}>`, data: { verbatim: true } };
  return makeUnknownElement(state, node);
}
