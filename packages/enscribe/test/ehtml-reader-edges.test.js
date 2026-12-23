// What the independent review of the reader found (notes/specs/ehtml-spelling.md, "Strict and loose" and "Reading a
// document written in HTML"). Each case is an example file of ehtml-examples/, written by hand:
//
//   kept.html     a drawing's <svg> is kept as its HTML; a data table's caption written after its rows is said, and
//                 is neither its caption nor a row; a minipage is said as not read yet;
//   plain.html    a list, a <pre> and a table outside <emd-table> stay as written, with no paragraph made inside them
//                 and every space kept in the <pre>; a no-break space a paragraph opens with stays;
//   plain-strict  the same document, strict: the <pre> and the table are said, once each, the list is not;
//   …-off         strict="false": nothing is said;
//   outline.html  words after a section's end tag, and a section inside a section of its own depth, are said;
//   chapter-alone a chapter with no book around it is no document, and the page is said to hold none.

import assert from 'node:assert/strict';
import { readFixture, readHtmlFixture, renderHtmlFixture } from './ehtml-helpers.js';

const lineOf = (name, text) => readFixture(name).split('\n').findIndex((line) => line.includes(text)) + 1;
const tags = (tree) => {
  const out = [];
  const walk = (n) => { out.push(n); for (const c of [...(n.children ?? []), ...(Array.isArray(n.content) ? n.content : []), ...(n.parts ?? [])]) walk(c); };
  walk(tree);
  return out;
};
const linesSaid = (file) => file.messages.map((m) => m.line).sort((a, b) => a - b);

export function run() {
  {
    const { tree, file } = readHtmlFixture('kept.html');
    const nodes = tags(tree);
    const drawing = nodes.find((n) => n.id === 'fig:dot');
    assert.match(drawing?.content ?? '', /<svg[^>]*viewBox="0 0 10 10"[^>]*><circle[^>]*><\/circle><\/svg>/, `the drawing's <svg> is kept as its HTML: ${JSON.stringify(drawing?.content)}`);
    assert.ok(drawing.parts?.length === 1, 'the drawing keeps its caption');
    const late = nodes.find((n) => n.id === 'tab:late');
    assert.ok(!String(late?.content).includes('Late caption'), `a caption after the rows is not a row: ${JSON.stringify(late?.content)}`);
    assert.deepEqual(linesSaid(file), [lineOf('kept.html', 'Late caption'), lineOf('kept.html', 'width="50%"')],
      `the late caption and the minipage are said, at their lines: ${file.messages.map((m) => `${m.line}: ${m.reason}`).join(' | ')}`);
    console.log('PASS: a drawing keeps its <svg>; a late caption and a minipage are said where they stand');
  }
  {
    const { html, file, nodes } = renderHtmlFixture('plain.html');
    assert.match(html, /<ul>\s*<li>Green<\/li>\s*<li>Black<\/li>\s*<\/ul>/, 'the list stays as written');
    assert.ok(html.includes('<pre>  kept\n    as typed</pre>'), 'the <pre> keeps every space');
    // The page's formatter puts each part of a table on a line of its own, as it does on every page.
    assert.match(html, /<table>\s*<tbody>\s*<tr>\s*<td>a loose table<\/td>\s*<\/tr>\s*<\/tbody>\s*<\/table>/, 'the loose table stays as written');
    assert.ok(!/<(ul|pre|table|tbody|tr)>\s*<p>/.test(html), 'no paragraph is made inside plain HTML');
    assert.ok(nodes.length > 0 && html.includes('\u00a0\u00a0Indented') || html.includes('&#xA0;&#xA0;Indented'), 'the no-break spaces stay');
    assert.deepEqual(file.messages.map((m) => m.reason), [], 'a loose document says nothing of plain HTML');
    const strict = readHtmlFixture('plain-strict.html');
    assert.deepEqual(linesSaid(strict.file), [lineOf('plain-strict.html', '<pre>'), lineOf('plain-strict.html', '<table>')],
      `strict says the <pre> and the table, once each, and not the list: ${strict.file.messages.map((m) => `${m.line}: ${m.reason}`).join(' | ')}`);
    assert.deepEqual(readHtmlFixture('plain-strict-off.html').file.messages.map((m) => m.reason), [], 'strict="false" is loose');
    console.log('PASS: plain HTML stays as written; strict says what it forbids, once each; strict="false" is off');
  }
  {
    const { file } = readHtmlFixture('outline.html');
    assert.deepEqual(linesSaid(file), [lineOf('outline.html', 'id="sec:inner"'), lineOf('outline.html', 'After A.')],
      `a section inside a section of its depth, and words after a section, are said: ${file.messages.map((m) => `${m.line}: ${m.reason}`).join(' | ')}`);
    console.log('PASS: what has no place in the tree of sections is said where it stands');
  }
  {
    const { tree, file } = readHtmlFixture('chapter-alone.html');
    assert.deepEqual(tree.children, [], 'a chapter alone is no document');
    assert.equal(file.messages.length, 1, 'the page is said to hold no document');
    console.log('PASS: a chapter alone is no document, and the page says so');
  }
}
