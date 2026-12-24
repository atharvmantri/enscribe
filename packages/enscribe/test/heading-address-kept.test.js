// #915 — with the heading signs off, a heading that a link the author wrote names keeps its address
// (notes/specs/toc-and-numbering.md, "The sign that shows it"). Every input here was written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages } from '../src/interpreter/index.js';

const OPTIONS = { embedResources: false };
const page = (source) => String(buildEnscribePipeline(OPTIONS).processSync(source));
/** The ids of a page's sections and book parts, in order (null where one has none). */
const ids = (html) => [...html.matchAll(/<(section|sub-section|book-part)(?=[\s>])([^>]*)>/g)].map((m) => m[2].match(/\sid="([^"]*)"/)?.[1] ?? null);
function cut(source) {
  const proc = buildEnscribePipeline(OPTIONS); const file = new VFile({ path: 'b.emd' });
  return publishBookPages({ numbered: proc.runSync(proc.parse(source), file), file, proc, defaultCss: '' });
}

export function run() {
  // ── A link on the same page ──
  {
    const html = page('<config heading-links=false />\n\n<# Methods #>\n\nWe measured.\n\n<# Results #>\n\nSee <a href=#sec:methods | the methods>.');
    assert.deepEqual(ids(html), ['sec:methods', null], `#915: the heading a link on its page names keeps its address; the other has none: ${JSON.stringify(ids(html))}`);
    assert.ok(/See <a href="#sec:methods">the methods<\/a>/.test(html), '#915: the link is as written');
    console.log('PASS: #915 — the signs off, a link on the same page keeps its heading\'s address');
  }
  // ── A book cut into pages: a link in one chapter to a section of another ──
  {
    const BOOK = `<meta type=book>
<title | B>
</meta>

<config heading-links=false on-this-page=false />

<chapter #ch:one | One>

See <a href=#sec:alpha | Alpha>.

<chapter #ch:two | Two>

<## Alpha ##>

a

<## Beta ##>

b`;
    const pages = cut(BOOK);
    const two = [...pages.entries()].find(([name]) => /two/.test(name))?.[1] ?? '';
    assert.ok(two, `#915: the book has a page for chapter two: ${[...pages.keys()].join(', ')}`);
    assert.deepEqual(ids(two), ['ch:two', 'sec:alpha', null], `#915: on chapter two's page, the section a link in chapter one names keeps its address; Beta has none: ${JSON.stringify(ids(two))}`);
    console.log('PASS: #915 — the signs off, in a book cut into pages, a link in another chapter keeps the heading\'s address');
  }
}
