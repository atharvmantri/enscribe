// The link changes no page (notes/specs/ehtml-spelling.md, "The link"; first eHTML slice, test 2).
//
// Every stored page (renderAllFixtures, the list render-fixtures.js writes and the validity gate checks) is made
// twice: as Enscribe makes it, and with a step between the reading and the rendering that gives every node of the
// tree a link, the root included, and every tag the links a section's title and a table's own rows keep
// (`emdTitleFrom`, `emdBodyFrom`). The two must be the same, byte for byte. So whatever the reader of HTML documents
// links, and whatever step carries a link on, the page Enscribe makes today cannot move: the links ride in `data`,
// which the page's writer never writes.

import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { enscribeReading, enscribeRendering } from '../src/interpreter/index.js';
import { renderAllFixtures } from './render-fixtures.js';

/** A step that links every node of the tree: each node a number of its own, in the order of a walk. */
function linkEveryNode() {
  return (tree) => {
    let next = 0;
    const walk = (node) => {
      if (!node || typeof node !== 'object' || !node.type) return;
      node.data = { ...node.data, emdFrom: next++ };
      if (node.type === 'enscribeTag') node.data = { ...node.data, emdTitleFrom: next++, emdBodyFrom: next++ };
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
      for (const part of node.parts ?? []) walk(part);
    };
    walk(tree);
  };
}

const linkedPipeline = (options) => unified().use(remarkParse).use(enscribeReading, options).use(linkEveryNode).use(enscribeRendering, options);

export function run() {
  const plain = renderAllFixtures();
  const linked = new Map(renderAllFixtures(linkedPipeline).map(({ relPath, html }) => [relPath, html]));
  const moved = plain.filter(({ relPath, html }) => linked.get(relPath) !== html).map(({ relPath }) => relPath);
  assert.equal(linked.size, plain.length, 'both runs make the same pages');
  assert.deepEqual(moved, [], `a page moved when every node carries a link: ${moved.join(', ')}`);
  console.log(`PASS: the link changes no page — all ${plain.length} stored pages are the same, byte for byte, with every tree node linked`);
}
