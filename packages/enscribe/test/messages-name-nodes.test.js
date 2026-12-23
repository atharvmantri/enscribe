// A step's message names the tree node it is about (notes/specs/ehtml-spelling.md, "Messages"), so that in a browser
// the library can find the element and hand it to the console. Three of the four messages that gave only a place are
// run here (the fourth, a minipage nested past the maximum depth, the docs build never reaches): each must carry its
// node in `ancestors`, and keep its place.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const messages = (src) => buildEnscribePipeline({}).processSync(src).messages;

export function run() {
  const cases = [
    ['the tag handler: a tag outside the vocabulary', '<fgi | x>\n', /unknown tag <fgi>/],
    ['list structuring: an unknown marker', '<list marker=bogus>\n<li> a\n</list>\n', /unknown marker "bogus"/],
    ['the content model: a tag holding what it may not', '<b | one\n\ntwo>\n', /may not hold/],
  ];
  for (const [what, src, words] of cases) {
    const m = messages(src).find((x) => words.test(x.reason));
    assert.ok(m, `${what}: the message is given`);
    assert.ok(m.ancestors?.at(-1)?.type, `${what}: the message names its node`);
    assert.ok(m.line >= 1, `${what}: the message keeps its place`);
  }
  console.log('PASS: the tag handler, list structuring and the content model name the node of each message');
}
