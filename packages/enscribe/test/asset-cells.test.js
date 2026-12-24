// #476 — asset resolution reaches a table's cells and its caption (pipeline.md 4.4.7: it walks with the shared walker).
//
// A `<code src="@id">` written in a pipe table's cell rendered an empty `<code></code>`, with no error and no warning:
// asset resolution walked with a recursion of its own that never reached a table's cells, nor a caption a table carries
// (`parts`). A `<fig src="@id">` there kept `@id` as its picture's path. The same reference in a paragraph shows the
// dataset's text, or the picture. So, first, each reference below must render in a paragraph as it should, and the run
// must say what it should of it; then it must render in a cell, and in a table's caption, as it renders in a paragraph,
// and the run must say the same of it.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const render = (src) => {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(src);
  return { html: String(file).replace(/>\s+</g, '><'), messages: file.messages.map((m) => m.ruleId) };
};
const STORE = '\n<data>\n<dataset #snip csv>\nyear,tonnes\n</dataset>\n<fig #pic src="p.png" />\n</data>\n';

// The rendered reference: what stands between the marks `[[` and `]]` written around it. The error box and the figure
// are blocks. A paragraph cannot hold a block, so the page closes the paragraph just before it and opens one just after
// it; a cell can hold it, and the page's formatter writes a line break before it there. So those two paragraph tags,
// and the whitespace next to the block's own tags, are not part of what the reference renders.
const BLOCK = '(?:div|figure)';
const between = (html) => ((/\[\[([\s\S]*?)\]\]/.exec(html) ?? [])[1] ?? '')
  .replace(new RegExp(`^</p>(?=<${BLOCK}\\b)`), '').replace(new RegExp(`(</${BLOCK}>)<p>$`), '$1')
  .replace(new RegExp(`\\s*(</?${BLOCK}\\b[^>]*>)\\s*`, 'g'), '$1');

const PLACES = {
  'a paragraph': (ref) => `In a paragraph: [[${ref}]].\n`,
  'a pipe table\'s cell': (ref) => `| Name | Code |\n|---|---|\n| pear | [[${ref}]] |\n`,
  'a cell of a table written in HTML': (ref) => `<table>\n<tr><td>pear</td><td>[[${ref}]]</td></tr>\n</table>\n`,
  'a table\'s caption': (ref) => `<table #tab:c csv>\n<caption | Made by [[${ref}]].>\na,b\n1,2\n</table>\n`,
};

// [what, the reference, what a paragraph shows for it, what the run says of it, the places it is written in].
// A figure is not written in a caption: a caption holds words.
const CELLS = ['a pipe table\'s cell', 'a cell of a table written in HTML'];
const CASES = [
  ['a dataset that exists', '<code src="@snip" />', '<code class="language-csv">year,tonnes</code>', [],
    [...CELLS, 'a table\'s caption']],
  ['a dataset that does not exist', '<code src="@nope" />',
    '<div class="enscribe-asset-error" role="alert" data-ref="@nope">⚠ could not resolve asset reference @nope: no data declared with id "nope"</div>',
    ['unresolved'], [...CELLS, 'a table\'s caption']],
  ['a stored picture', '<fig src="@pic" />',
    '<figure id="pic"><img src="p.png" alt=""><figcaption><figure-label>Figure 1.</figure-label></figcaption></figure>', [],
    CELLS],
];

export async function run() {
  for (const [what, ref, shows, says, places] of CASES) {
    const inParagraph = render(`${PLACES['a paragraph'](ref)}${STORE}`);
    assert.equal(between(inParagraph.html), shows, `${what}: what a paragraph shows`);
    assert.deepEqual(inParagraph.messages, says, `${what}: what the run says of it in a paragraph`);
    for (const place of places) {
      const inPlace = render(`${PLACES[place](ref)}${STORE}`);
      assert.equal(between(inPlace.html), shows, `${what}, in ${place}: the reference renders as in a paragraph\n${inPlace.html.slice(0, 500)}`);
      assert.deepEqual(inPlace.messages, says, `${what}, in ${place}: what the run says is what it says of a paragraph`);
    }
  }
  console.log('PASS: asset cells — a dataset, a dataset that does not exist and a stored picture render in a cell, and a dataset in a table\'s caption, as in a paragraph, and the run says the same of them');
}
