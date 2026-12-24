// <email> handler (#487) — an email shows its address as a mailto: link, however the field is
// written: an <email> line, `email=` on <author> (the gate lifts it to the same element), or an
// <email> read from JATS. The document holds only the address; the link is made here, when the
// page is rendered, from the element's words (packages/ehtml/elements/email.md).
//
// The link is the element's own. An address the reader found in its words is already words
// (the gate: a link's words hold no link), so the words are wrapped once. Words that hold a link
// of their own are left as they are, so no link is put inside a link; no words, no link. The link
// shows the address, so its words keep their characters as typed (keepAddressAsTyped, a.js).

import { schemaDispatch } from '../interpret-plugin.js';
import { extractPlainText } from '../lib/ast-helpers.js';
import { keepAddressAsTyped } from './a.js';

export function emailHandler(state, node, vocab) {
  const el = schemaDispatch(state, node, vocab);
  // The address is the words outside any link a note or a reference put in them (#502): the link holds them all, and
  // the page writes it in pieces around those links (lib/split-nested-links.js).
  const words = extractPlainText(outsideLinks(el.children ?? []));
  if (!words) return el;
  const href = words.startsWith('mailto:') ? words : `mailto:${words}`;
  const link = { type: 'element', tagName: 'a', properties: { href }, children: el.children };
  keepAddressAsTyped(link);
  el.children = [link];
  return el;
}

/** The nodes, with every link inside them left out (an element that holds one keeps its other children). */
function outsideLinks(nodes) {
  return nodes.flatMap((n) => {
    if (n.type !== 'element') return [n];
    if (n.tagName === 'a') return [];
    return [{ ...n, children: outsideLinks(n.children ?? []) }];
  });
}
