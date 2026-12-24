// #476 — asset resolution reaches a table's cells (pipeline.md 4.4.7: it walks with the shared walker).
//
// A `<code src="@id">` written in a pipe table's cell rendered an empty `<code></code>`, with no error and no warning:
// asset resolution walked with a recursion of its own that never reached a table's cells. The same reference in a
// paragraph shows the dataset's text. So each reference below must render in a cell as it renders in a paragraph, and a
// reference to a dataset that does not exist must show its error, and be said, in a cell as in a paragraph.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const render = (src) => {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(src);
  return { html: String(file).replace(/>\s+</g, '><'), messages: file.messages };
};
const STORE = '\n<data>\n<dataset #snip csv>\nyear,tonnes\n</dataset>\n</data>\n';
// The rendered reference: what stands between the marks `[[` and `]]` written around it. The error box is a block. A
// paragraph cannot hold a block, so the page closes the paragraph before the box and opens one after it; a cell can hold
// it, and the page's formatter writes a line break before it there. So the paragraph's own tags, and the whitespace next
// to the box, are not part of what the reference renders.
const between = (html) => ((/\[\[([\s\S]*?)\]\]/.exec(html) ?? [])[1] ?? '')
  .replace(/<\/?p>/g, '').replace(/\s*(<\/?div\b[^>]*>)\s*/g, '$1');

const PLACES = {
  'a paragraph': (ref) => `In a paragraph: [[${ref}]].\n`,
  'a pipe table\'s cell': (ref) => `| Name | Code |\n|---|---|\n| pear | [[${ref}]] |\n`,
  'a cell of a table written in HTML': (ref) => `<table>\n<tr><td>pear</td><td>[[${ref}]]</td></tr>\n</table>\n`,
};

export async function run() {
  for (const [what, ref] of [['a dataset that exists', '<code src="@snip" />'], ['a dataset that does not exist', '<code src="@nope" />']]) {
    const inParagraph = render(`${PLACES['a paragraph'](ref)}${STORE}`);
    assert.ok(between(inParagraph.html), `${what}: the paragraph shows something for the reference`);
    for (const place of ['a pipe table\'s cell', 'a cell of a table written in HTML']) {
      const inCell = render(`${PLACES[place](ref)}${STORE}`);
      assert.equal(between(inCell.html), between(inParagraph.html), `${what}, in ${place}: the reference renders as in a paragraph\n${inCell.html.slice(0, 500)}`);
      assert.deepEqual(inCell.messages.map((m) => m.ruleId), inParagraph.messages.map((m) => m.ruleId), `${what}, in ${place}: what is said is what a paragraph says`);
    }
  }
  console.log('PASS: asset cells — a reference to a dataset, and one to a dataset that does not exist, render in a cell as in a paragraph');
}
