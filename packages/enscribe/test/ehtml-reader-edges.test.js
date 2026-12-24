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
//   chapter-alone a page with no root tag is a loose article whose root is its <body> (#934): its chapter, which
//                 stands only in a book, is said at its line, and its words are read;
//   a plain page  of HTML, written here, with one Enscribe tag and no root tag, is read with no message;
//   a drawing     written here, whose tag carries viewBox: the parser gives the name in lower case, and the reader
//                 sets SVG's own name, viewBox (#949).

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { readHtmlDocument } from '../src/interpreter/index.js';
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
    const chapter = VOCABULARY['book-part'].shorthand_expansions.find((e) => e.expands_to === 'book-part type="chapter"').html_name;
    const at = lineOf('chapter-alone.html', `<${chapter}`);
    assert.deepEqual(file.messages.map((m) => m.line), [at], `the chapter is said once, at its line: ${file.messages.map((m) => `${m.line}: ${m.reason}`).join(' | ')}`);
    assert.match(file.messages[0].reason, new RegExp(`<${chapter}>.*book`), `the message says a chapter stands in a book: ${file.messages[0].reason}`);
    assert.ok(JSON.stringify(tree).includes('A chapter with no book around it.'), 'the chapter\'s words are read');
    console.log(`PASS: a page with no root tag is read as an article; its chapter is said at its line ("${file.messages[0].reason}"), and its words are read`);
  }
  {
    const code = VOCABULARY['code-block'].html_name;
    const text = ['<!doctype html>', '<html><head><meta charset="utf-8"><title>Kettle</title></head><body>', '<h1>Kettle</h1>',
      '<p>Set the timer:</p>', `<${code} language="js">const minutes = 3;</${code}>`, '</body></html>', ''].join('\n');
    const file = new VFile({ path: 'kettle.html', value: text });
    const { tree } = readHtmlDocument(text, { file });
    assert.deepEqual(file.messages.map((m) => m.reason), [], 'a plain page with one Enscribe tag and no root tag says nothing');
    assert.ok(JSON.stringify(tree).includes('"tagname":"code-block"'), 'its Enscribe tag is read');
    assert.ok(JSON.stringify(tree).includes('"tagName":"h1"'), 'its own HTML is kept as written');
    console.log('PASS: a plain page with one Enscribe tag and no root tag is read with no message: its tag read, its own HTML kept');
  }
  {
    // A book part's short name stands where the shorthand's expands: an appendix in an article, a chapter only in a book.
    const [article, title] = ['article', 'title'].map((key) => VOCABULARY[key].html_name);
    const kind = (k) => VOCABULARY['book-part'].shorthand_expansions.find((e) => e.shorthand === k).html_name;
    const said = (body) => { const file = new VFile({ path: 'parts.html', value: body }); readHtmlDocument(body, { file }); return file.messages.map((m) => m.reason); };
    assert.deepEqual(said(`<${article}><${kind('appendix')}><${title}>Methods</${title}><p>Words.</p></${kind('appendix')}></${article}>`), [], 'an appendix in an article says nothing');
    const chapter = said(`<${article}><${kind('chapter')}><${title}>Origins</${title}><p>Words.</p></${kind('chapter')}></${article}>`);
    assert.deepEqual(chapter, [`<${kind('chapter')}> stands only in a book: its words are shown as they stand.`], `a chapter in an article is said: ${JSON.stringify(chapter)}`);
    // The strict flag on a <body> is no root's: the page stays loose, and plain HTML in it is not said.
    assert.deepEqual(said(`<!doctype html><html><head><title>t</title></head><body strict><div class="box">Words.</div></body></html>`), [], 'a page whose root is its <body> is loose, whatever its attributes');
    console.log('PASS: an appendix in an article says nothing, a chapter in an article is said and kept, and a page whose root is its <body> stays loose');
  }
  {
    // A name is read whatever its capitals (SPEC.md, "What an attribute or a tag's words hold in HTML"; #949).
    const [article, svg] = ['article', 'svg'].map((key) => VOCABULARY[key].html_name);
    const page = `<${article}><${svg} id="fig:sq" viewBox="0 0 24 24"><svg><rect width="8" height="8"></rect></svg></${svg}></${article}>`;
    const drawing = tags(readHtmlDocument(page).tree).find((n) => n.id === 'fig:sq');
    assert.equal(drawing?.kwargs?.viewBox, '0 0 24 24', `the drawing's viewBox is read under SVG's name: ${JSON.stringify(drawing?.kwargs)}`);
    assert.ok(!Object.hasOwn(drawing.kwargs, 'viewbox'), 'and not under the name in lower case');
    console.log('PASS: a setting written viewBox is read as viewBox, though the parser gives its name in lower case');
  }
}
