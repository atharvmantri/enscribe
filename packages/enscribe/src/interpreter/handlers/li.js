// An item outside a list (notes/specs/lists.md, "Recognition"; #484, part 2). The list handler (handlers/list.js)
// writes its own items, so an `<li>` that reaches this handler stands outside a list. The page shows it as it was
// written, as a tag that cannot stand where it is written is shown, and the run says so: a marker as its sign (`<li>`,
// `<->`, `<*>`), and `<li | …>` as its opener, its words and its closer.

import { makeUnknownElement } from '../interpret-plugin.js';

/**
 * Handler for an `<li>` met outside a list.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - enscribeTag with tagname "li"
 * @param {object} vocab - the item's vocabulary entry
 * @param {{ file?: import('vfile').VFile }} [opts]
 * @returns {object|object[]} the item as it was written
 */
export function itemHandler(state, node, vocab, opts = {}) {
  opts.file?.message?.('<li> stands only in a list: it is shown as it was written.', node, 'list:item-outside-a-list');
  if (node.form === 'item-marker') return { type: 'text', value: `<${node.marker ?? 'li'}>`, data: { verbatim: true } };
  return makeUnknownElement(state, node);
}
