// Every Enscribe tag of the tea document has its part of the page, in one place (notes/specs/ehtml-spelling.md,
// "How Enscribe finds each tag's parts" and "One link in two places"; first eHTML slice, test 5; reply 5,
// condition i).
//
// tea.html is read and its page made with the rendering stage alone. For each element of the file that Enscribe
// acts on (an `emd-` name, asked of the vocabulary), the page must hold HTML carrying its link (`data.emdFrom`),
// and that HTML must stand in one place: side by side under one parent. A tag the test names below may differ,
// with the reason. Any other tag with no part, or with parts in two places, fails the test: a step that drops a
// link, or a step that copies a tag's HTML, shows here.

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { renderHtmlFixture, enscribeNames } from './ehtml-helpers.js';

// The tags of tea.html with no HTML of their own, by vocabulary entry, and why.
const NO_PART = new Map([
  [VOCABULARY.data.html_name, 'it holds data; its handler makes nothing'],
  [VOCABULARY.library.html_name, 'it holds data; its handler makes nothing'],
  [VOCABULARY.table.html_name, 'its rows are written in HTML: the page\'s table is the author\'s, so the tag adds no HTML around it'],
]);
// The tags of tea.html whose HTML stands in two places, and why. None today.
const TWO_PLACES = new Map();

/** For each link, the outermost HTML nodes that carry it, with their parents. The page as a whole is no tag's part. */
function partsByLink(page) {
  const parts = new Map();
  const walk = (node, parent, inside) => {
    const link = node.data?.emdFrom;
    const outer = link !== undefined && !inside.has(link);
    if (outer) parts.set(link, [...(parts.get(link) ?? []), { node, parent }]);
    const within = outer ? new Set([...inside, link]) : inside;
    for (const child of node.children ?? []) walk(child, node, within);
  };
  for (const child of page.children ?? []) walk(child, page, new Set());
  return parts;
}

export function run() {
  const { nodes, page } = renderHtmlFixture('tea.html');
  assert.ok(page, 'the run keeps the page\'s HTML tree');
  const names = enscribeNames();
  const parts = partsByLink(page);
  let seen = 0;
  for (const [link, el] of nodes.entries()) {
    if (el?.type !== 'element' || !names.has(el.tagName)) continue;
    seen++;
    const which = `<${el.tagName}${el.properties?.id ? ` id="${el.properties.id}"` : ''}> (link ${link})`;
    const found = parts.get(link) ?? [];
    if (NO_PART.has(el.tagName)) {
      assert.equal(found.length, 0, `${which} is listed as having no part (${NO_PART.get(el.tagName)}), but has one`);
      continue;
    }
    assert.ok(found.length > 0, `${which} has no HTML on the page that carries its link`);
    const places = new Set(found.map((p) => p.parent));
    if (places.size > 1) assert.ok(TWO_PLACES.has(el.tagName), `${which} stands in ${places.size} places on the page, and the test does not list why`);
  }
  assert.ok(seen >= 15, `the test sees the tea document's Enscribe tags (${seen})`);
  console.log(`PASS: each of the ${seen} Enscribe tags of tea.html has its part of the page in one place (${NO_PART.size} names listed with no part, ${TWO_PLACES.size} in two places)`);
}
