// A page's title block holds its title (#878; notes/specs/render-quality.md, RQ-DOC-M2 and RQ-BOOK-M2).
//
// The page writes the shorthand's <meta> as the element its vocabulary file names (`html_output.element`). A browser
// keeps that element's children only when HTML lets the element hold any: HTML's own <meta> holds nothing, and a
// browser reading the page moves the title out of it. Here each page is read back with an HTML parser, as a browser
// reads it, and the title must be found inside its block: an article's title, a book's, and a book part's. The
// element names are the vocabulary's; the test types none.

import assert from 'node:assert/strict';
import { fromHtml } from 'hast-util-from-html';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const element = (key) => VOCABULARY[key].html_output.element;
const render = (src) => fromHtml(String(buildEnscribePipeline({}).processSync(src)));
const all = (node, name, out = []) => { if (node.tagName === name) out.push(node); for (const c of node.children ?? []) all(c, name, out); return out; };

export function run() {
  const block = element('meta');
  const cases = [
    ['an article', '<meta type=article>\n<title | Tea and temperature>\n</meta>\n\nWords.\n', 'article-title'],
    ['a book', '<meta type=book>\n<title | A book of tea>\n</meta>\n\n<chapter | Green tea>\n\nWords.\n', 'book-title'],
    ['a book part', '<meta type=book>\n<title | A book of tea>\n</meta>\n\n<chapter | Green tea>\n\nWords.\n', 'book-part-title'],
  ];
  for (const [what, src, title] of cases) {
    const page = render(src);
    const blocks = all(page, block);
    assert.ok(blocks.length > 0, `${what}: the page has a title block <${block}>`);
    assert.ok(blocks.some((b) => all(b, element(title)).length > 0),
      `${what}: read back as a browser reads it, the title <${element(title)}> stands inside the title block <${block}>`);
  }
  console.log(`PASS: read back as a browser reads it, an article's, a book's and a book part's title stand inside the title block <${block}>`);
}
