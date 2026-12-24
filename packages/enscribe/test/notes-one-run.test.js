// A note's number, words and arrow back stand in one run (#816; notes/specs/render-quality.md, RQ-NOTE-M3): the number
// begins the note's first paragraph and the arrow ends its last, as in a printed footnote. Where it stands on a screen
// and on paper is a real browser's to say (packages/cli/test/notes-in-one-run.test.js).

import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const NOTES = [
  'One<note | short note> here.',
  'Two<note | Its first paragraph, with *emphasis*.\n\nIts second paragraph.> there.',
  'Three<note |\n- one\n- two\n\nAnd words after.> on.',
  'Four<note | Words first.\n\n```\ncode\n```\n> on.',
  'Five<^ A note written with its sign.> on.',
].join('\n\n');
const CELL = '<table csv parse-columns="b">\na,b\n1,y<note | A cell note.>\n</table>\n';
const ARROW = '<a href="#noteref-1" class="note-backref" aria-label="back to text">↩</a>';

/** The elements a note's list item holds, a paragraph with the elements in it. */
const shape = (li) => [...li.children].map((c) => (c.tagName === 'P' ? `p(${[...c.children].map((x) => x.tagName.toLowerCase()).join(' ')})` : c.tagName.toLowerCase())).join(' ');
const words = (li) => li.textContent.replace(/\s+/g, ' ').trim();

export function run() {
  const html = String(buildEnscribePipeline({}).processSync(`${NOTES}\n\n${CELL}`));
  const items = [...new JSDOM(html).window.document.querySelectorAll('note-list > ol > li')];
  const flat = (markup) => markup.replace(/>\s+</g, '><').replace(/\s+/g, ' ');
  assert.equal(flat(items[0].outerHTML), `<li id="note-1"><p><sup>1</sup> short note ${ARROW}</p></li>`, 'a short note: the number, its words and the arrow, in its one paragraph');
  assert.deepEqual(items.map(shape), [
    'p(sup a)',
    'p(sup i) p(a)',
    'sup ul p(a)',
    'p(sup) pre a',
    'p(sup a)',
    'sup a',
  ], 'the number begins the first paragraph and the arrow ends the last; before a list and after code they stand outside; a note in a data table\'s cell has no paragraph, and is one run already (#531)');
  assert.deepEqual(items.map(words), [
    '1 short note ↩', '2 Its first paragraph, with emphasis. Its second paragraph. ↩', '3 one two And words after. ↩', '4 Words first. code ↩',
    '5 A note written with its sign. ↩', '6 A cell note. ↩',
  ], 'read as text, each note is its number, its words and the arrow, in that order');
  // Something written as it stands, such as a table with no rows of its own, is a part of the note like any other: the
  // number stands before it when the note begins with it, the arrow after it when the note ends with it.
  const raw = String(buildEnscribePipeline({}).processSync('Six<note | Words before the table.\n\n<table>\n<p>no rows, last</p>\n</table>\n> on. Seven<note |\n<table>\n<p>no rows, first</p>\n</table>\n\nWords after it.> on.\n'));
  const item = (n) => /<li id="note-\d+">[^]*?<\/li>\s*(?=<li|<\/ol>)/g.exec(raw.slice(raw.indexOf(`<li id="note-${n}"`)))?.[0] ?? '';
  const order = (html) => ['<sup>', '<table', '</table>', 'note-backref'].map((part) => html.indexOf(part));
  const [num1, open1, close1, back1] = order(item(1));
  assert.ok(num1 >= 0 && num1 < open1 && close1 < back1, `a note that ends with such a table: the number first, the arrow after the table: ${item(1)}`);
  const [num2, open2, close2, back2] = order(item(2));
  assert.ok(num2 >= 0 && num2 < open2 && close2 < back2, `a note that begins with one: the number before it, the arrow last: ${item(2)}`);
  console.log('PASS: notes-one-run — a note\'s number, words and arrow back stand in one run');

  // The copy of a note in the margin stands inside a sentence: it holds what may stand there, as before #816.
  const margin = String(buildEnscribePipeline({ notePosition: 'margin' }).processSync(NOTES));
  assert.deepEqual(margin.match(/<sidenote>[^]*?<\/sidenote>/g).slice(0, 2), [
    '<sidenote><sup>1</sup> short note</sidenote>',
    '<sidenote><sup>2</sup> Its first paragraph, with <i>emphasis</i>.<br><br>Its second paragraph.</sidenote>',
  ], 'the margin copies: the number and the words, no paragraph, no arrow, and not the space before it (#790)');
  console.log('PASS: notes-one-run — the copy of a note in the margin holds its number and words, and no space after them');
}
