// #475 — numbering's scoped walk reaches a table's cells (pipeline.md, numbering: "Both of numbering's walks reach a
// table's cells by the shared descent").
//
// Under a scoped counter (`counter-reset-scope` chapter or section) numbering walks with walkWithScope, which did not
// descend a table's cells: a figure written in a cell got no number, and a reference to it failed. Under no scope the
// plain walk (discover) reaches cells. So a figure in a cell must be numbered as the same figure outside a table is,
// under every scope, in a pipe table and in a table written in HTML; and a note in a cell is still numbered.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const render = (src) => {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(src);
  return { html: String(file).replace(/>\s+</g, '><'), messages: file.messages };
};
const labels = (html) => [...html.matchAll(/<figure-label>([^<]*)<\/figure-label>/g)].map((m) => m[1]);
const refText = (html) => (/<a href="#fig:pond" class="(xref[^"]*)">([^<]*)<\/a>/.exec(html) ?? []).slice(1).join(' ');

const HEAD = (scope) => `<meta type=article>\n<title | Ponds>\n</meta>\n\n${scope ? `<config counter-reset-scope=${scope} />\n\n` : ''}`;
const FIG = '<fig #fig:pond src="pond.svg" />';
// The same figure in three places: a pipe table's cell, a cell of a table written in HTML, and a paragraph.
const PLACES = {
  'a pipe table': `| Picture | Words |\n|---|---|\n| ${FIG} | A pond. |\n`,
  'a table written in HTML': `<table>\n<tr><td>${FIG}</td><td>A pond.</td></tr>\n</table>\n`,
  'a paragraph': `${FIG}\n`,
};
const DOC = (scope, place) => `${HEAD(scope)}# Ponds\n\n<fig #fig:first src="pond.svg" />\n\n${PLACES[place]}\nSee <xref @fig:pond>.\n`;

export async function run() {
  for (const scope of [null, 'chapter', 'section']) {
    const outside = render(DOC(scope, 'a paragraph'));
    assert.equal(labels(outside.html).length, 2, `${scope ?? 'no scope'}: the two figures outside a table are numbered`);
    for (const place of ['a pipe table', 'a table written in HTML']) {
      const inCell = render(DOC(scope, place));
      assert.deepEqual(labels(inCell.html), labels(outside.html),
        `${scope ?? 'no scope'}, ${place}: the figure in the cell is numbered as it is outside a table\n${inCell.html.slice(0, 600)}`);
      assert.equal(refText(inCell.html), refText(outside.html), `${scope ?? 'no scope'}, ${place}: the reference to it reads the same`);
      assert.deepEqual(inCell.messages.map((m) => m.ruleId), [], `${scope ?? 'no scope'}, ${place}: nothing is said`);
    }
  }
  console.log('PASS: scoped cell numbering — a figure in a cell is numbered as outside a table, under no scope, chapter and section, in both kinds of table');

  // A book that numbers its sections: the chapter's index reaches a figure in a cell (review). In chapter 2, a figure in a
  // paragraph, then one in a pipe table's cell, then one in a cell of a table written in HTML, then one after: 2.1 to 2.4;
  // a reference from chapter 1 reads the cell's figure's number.
  {
    const book = '<meta type=book>\n<book-title | Ponds>\n</meta>\n\n<config number-sections />\n\n'
      + '<chapter | Ponds>\n\nSee <xref @fig:cell> and <xref @fig:html>.\n\n'
      + '<chapter | Lakes>\n\n<fig #fig:b src="pond.svg" />\n\n'
      + `| Picture | Words |\n|---|---|\n| <fig #fig:cell src="pond.svg" /> | A pond. |\n\n`
      + '<table>\n<tr><td><fig #fig:html src="pond.svg" /></td><td>A lake.</td></tr>\n</table>\n\n'
      + '<fig #fig:after src="pond.svg" />\n';
    const { html, messages } = render(book);
    assert.deepEqual(labels(html), ['Figure 2.1.', 'Figure 2.2.', 'Figure 2.3.', 'Figure 2.4.'], 'chapter 2\'s figures, the two in cells among them');
    assert.match(html, /<a href="#fig:cell" class="xref">figure 2\.2<\/a>/, 'the reference from chapter 1 reads 2.2');
    assert.match(html, /<a href="#fig:html" class="xref">figure 2\.3<\/a>/, 'and 2.3');
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  console.log('PASS: scoped cell numbering — in a book that numbers its sections, a figure in a cell takes its chapter\'s number');

  // A note in a cell is numbered under a scoped counter too (it rides notes' own walk on the scoped branch).
  {
    const { html } = render(`${HEAD('section')}# Ponds\n\n| Pond | Words |\n|---|---|\n| Mere<note \\| In a cell.> | A pond. |\n`);
    assert.match(html, /<sup id="noteref-1"/, 'the cell\'s note has its number');
  }
  console.log('PASS: scoped cell numbering — a note in a cell is numbered under a scoped counter');
}
