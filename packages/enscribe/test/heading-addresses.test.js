// A heading's address and the sign that shows it (#643; notes/specs/toc-and-numbering.md, "A heading's address").
//
// One step gives every heading its address, from its words. So the same heading has the same address whatever list
// stands beside it, numbered or not, in a book on one page or cut into pages, with the switch on or off. And the
// sign beside the heading is the page's: wherever a heading's words are read again, they are its words alone.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages, buildLiveBook, renderLiveChapterView, renderLiveCoverView, rewriteCrossPageHrefs } from '../src/interpreter/index.js';
import { render } from '../src/interpreter/browser.js';

const OPTIONS = { embedResources: false, hoverPreviewMode: 'link', dslMode: 'live-link' };
const page = (source, options = {}) => String(buildEnscribePipeline({ ...OPTIONS, ...options }).processSync(source));
const doc = (html) => new JSDOM(`<!DOCTYPE html><body>${html}</body>`).window.document;

const SECTIONS = 'section, sub-section, sub-sub-section, book-part';
// By its children: jsdom cannot read `:scope >` on an element whose id holds a colon.
const titleOf = (el) => [...el.children].flatMap((c) => (c.localName === 'meta' || c.localName.endsWith('-meta') ? [...c.children] : [c])).find((c) => /^(section|sub-section|sub-sub-section|book-part)-title$/.test(c.localName));
/** Each heading of a page: its words as the page's reader has them, and its address. */
const headings = (html) => [...doc(html).querySelectorAll(SECTIONS)].map((el) => [titleOf(el)?.textContent.trim() ?? '', el.id || null]);
const address = (html, nth, words) => headings(html).filter(([w]) => w.endsWith(words))[nth]?.[1] ?? null;
const signs = (root) => root.querySelectorAll('.enscribe-heading-link');

const article = (body, config = '') => `<meta type=article>\n<title | T>\n</meta>\n\n${config ? `<config ${config} />\n\n` : ''}${body}`;
const book = (body, config = '') => `<meta type=book>\n<title | B>\n</meta>\n\n${config ? `<config ${config} />\n\n` : ''}${body}`;

const TWICE = '<# Methods #>\n\nWords.\n\n<## Results ##>\n\nWords.\n\n<# Results #>\n\nWords.';

function cut(source) {
  const proc = buildEnscribePipeline(OPTIONS); const file = new VFile({ path: 'b.emd' });
  return publishBookPages({ numbered: proc.runSync(proc.parse(source), file), file, proc, defaultCss: '' });
}
function live(source) {
  const proc = buildEnscribePipeline(OPTIONS); const file = new VFile({ path: 'b.emd' });
  const model = buildLiveBook({ numbered: proc.runSync(proc.parse(source), file), file });
  return { model, ctx: { proc, file } };
}

export function run() {
  // ── The same heading, the same address ─────────────────────────────────────────────────────────────────────
  const ROWS = [
    ['no list', '', {}],
    ['a list of every level', 'toc', {}],
    ['a list one level deep', 'toc toc-depth=1', {}],
    ['a list at the side, numbered', 'toc toc-location=right number-sections', {}],
    ['the list the build asks for, numbered', 'number-sections', { toc: true }],
    ['numbered, no list', 'number-sections', {}],
  ];
  for (const [what, config, options] of ROWS) {
    const on = page(article(TWICE, config), options);
    assert.equal(address(on, 1, 'Results'), 'sec:results-2', `${what}: the second "Results"`);
    assert.equal(address(on, 0, 'Results'), 'sec:results', `${what}: the first "Results"`);
    const off = page(article(TWICE, `${config} heading-links=false`.trim()), options);
    const listed = /<nav/.test(off);
    assert.equal(address(off, 1, 'Results'), listed ? 'sec:results-2' : null, `${what}, the signs off: the same address where a list needs it, and none where nothing does`);
    assert.equal(address(off, 0, 'Results'), listed && !/toc-depth=1/.test(config) ? 'sec:results' : null, `${what}, the signs off: an id only where the list links to the heading`);
    assert.equal(signs(doc(off)).length, 0, `${what}, the signs off: there is none`);
    for (const a of doc(off).querySelectorAll('nav a[href^="#"]')) assert.ok(doc(off).getElementById(a.getAttribute('href').slice(1)), `${what}, the signs off: the list's link ${a.getAttribute('href')} leads somewhere`);
  }
  console.log('PASS: heading addresses — the second "Results" has one address, whatever list stands beside it, numbered or not, the signs on or off');

  // ── Its words, in every script ─────────────────────────────────────────────────────────────────────────────
  const WORDS = [
    ['Methods and materials', 'sec:methods-and-materials'],
    ['Résumé des données', 'sec:résumé-des-données'],
    ['Μέθοδοι', 'sec:μέθοδοι'],
    ['方法', 'sec:方法'],
    ['Методы: 2 шага', 'sec:методы-2-шага'],
    ['परिणाम', 'sec:परिणाम'],                       // vowel signs are part of the word
    ['Don\'t -- "stop"', 'sec:don-t-stop'],
    ['The value of <$k_0$>', 'sec:the-value-of-k-0'],
    ['Code <`a_b()`> here', 'sec:code-a-b-here'],
    ['With a note<note | The words of the note.>', 'sec:with-a-note'],
    ['Kept <i | in> <b | shape>', 'sec:kept-in-shape'],
  ];
  for (const [words, want] of WORDS) assert.equal(headings(page(article(`<# ${words} #>\n\nText.`)))[0][1], want, words);
  assert.equal(headings(page(article('<# Résumé #>\n\nText.')))[0][1], 'sec:résumé', 'an accent written as a sign of its own gives the same address');
  console.log('PASS: heading addresses — made from the title\'s own words, in letters of every script: French, Greek, Chinese, Russian, Hindi, mathematics, code, a title with a footnote');

  // ── Never shared, never taken from the author ──────────────────────────────────────────────────────────────
  {
    const got = headings(page(article([
      '<# Results #>', 'a', '<# #sec:own | Results #>', 'b', '<# Results #>', 'c', '<fig #sec:taken src=a.png | F.>', '<# Taken #>', 'd', '<# ??? #>', 'e', '<# Section #>', 'f',
    ].join('\n\n'))));
    assert.deepEqual(got.map(([, id]) => id), ['sec:results', 'sec:own', 'sec:results-2', 'sec:taken-2', 'sec:section-2', 'sec:section'],
      'the author\'s id is the address; it is given to no other heading; a title without a letter is named last');
    const boxed = page(article('<# One #>\n\n<aside>\n<# One #>\n\nText.\n</aside>\n\n<frame>\n<# One #>\n\nText.\n</frame>\n\n<minipage>\n<# One #>\n\nText.\n</minipage>\n\n<# One #>\n\nText.'));
    assert.deepEqual(headings(boxed).map(([, id]) => id), ['sec:one', null, null, null, 'sec:one-2'], 'a heading in a box has no address, and takes none from the document\'s');
    assert.equal(signs(doc(boxed)).length, 2, 'and no sign');
  }
  // Wherever the author writes an id: in a cell of every kind of table, on a list item, a figure, words in a line.
  for (const [where, source] of [
    ['a cell of a Markdown table', '| a |\n|---|\n| <b #sec:one \\| x> |'],
    ['a header cell', '| <b #sec:one \\| x> |\n|---|\n| a |'],
    ['a cell of a CSV table', '<table csv +parse-text>\na,b\n<b #sec:one | x>,2\n</table>'],
    ['a cell of an HTML table', '<table><tr><td><b #sec:one | x></td></tr></table>'],
    ['a term of a definition list', '<dl>\n<dt #sec:one | x>\n<dd | y>\n</dl>'],
    ['words in a list item', '- <b #sec:one | x>'],
    ['words in a figure', '<fig src=a.png | <b #sec:one | x>>'],
    ['a footnote', 'Words<note #sec:one | x>.'],
    ['words in a box', '<aside>\n<b #sec:one | x> words\n</aside>'],
  ]) {
    const html = page(article(`<# One #>\n\nText.\n\n${source}\n\nEnd.`));
    assert.equal(headings(html)[0][1], 'sec:one-2', `an id the author wrote on ${where} is given to no heading`);
    assert.ok(doc(html).querySelectorAll('[id="sec:one"]').length <= 1, `${where}: and stands once`);
  }
  // A list names a heading when it has an address, and only then: the two know the same boxes.
  for (const tag of ['aside', 'frame', 'fig', 'minipage', 'theorem', 'proof', 'example', 'blockquote', 'abstract', 'details']) {
    const html = page(article(`<# One #>\n\n<${tag}>\n<# Inner #>\n\nText.\n</${tag}>\n\nEnd.`, 'toc'));
    const inner = headings(html).find(([w]) => w === 'Inner');
    const listed = [...doc(html).querySelectorAll('nav a')].some((a) => a.textContent.trim() === 'Inner');
    if (inner) assert.equal(inner[1] != null, listed, `a heading in <${tag}>: an address and a place in the list, or neither`);
  }
  console.log('PASS: heading addresses — two headings never share one; an id the author wrote is given to no heading; a heading in a box has none');

  // ── A book: one page, cut into pages, live ─────────────────────────────────────────────────────────────────
  {
    const BODY = '<chapter | First>\n\n<# Introduction #>\n\na\n\n<# The value of <$k_0$> #>\n\nb\n\n<chapter | Introduction>\n\n<# Introduction #>\n\nc\n\n<chapter #ch:own | Third>\n\n<# Résumé #>\n\nd\n\n<chapter | >\n\ne';
    const WANT = ['sec:first', 'sec:introduction', 'sec:the-value-of-k-0', 'sec:introduction-2', 'sec:introduction-3', 'ch:own', 'sec:résumé', 'sec:chapter'];
    const ids = (html) => headings(html).map(([, id]) => id);
    for (const config of ['', 'number-sections', 'toc']) assert.deepEqual(ids(page(book(BODY, config))), WANT, `a book on one page (${config || 'plain'})`);
    assert.deepEqual(ids(page(book(BODY), { toc: true })), WANT, 'a book on one page, with the reading interface');
    const pages = [...cut(book(BODY)).entries()].filter(([name]) => name !== 'index.html').map(([, html]) => html);
    assert.deepEqual(pages.flatMap(ids), WANT, 'the same book cut into pages: the same addresses, mathematics included');
    const { model, ctx } = live(book(BODY));
    assert.deepEqual(model.parts.flatMap((_, i) => ids(renderLiveChapterView(model, i, ctx))), WANT, 'the same book, live');
    // Each chapter's "On this page" links to headings that are there, and shows their words alone.
    for (const html of pages) {
      const d = doc(html);
      for (const a of d.querySelectorAll('.enscribe-onthispage a[href^="#"]')) assert.ok(d.getElementById(a.getAttribute('href').slice(1)), a.outerHTML);
    }
    // The signs off: an id only where one of the book's lists links to the heading.
    const off = (config) => [...cut(book(BODY, `heading-links=false ${config}`)).entries()].filter(([name]) => name !== 'index.html').flatMap(([, html]) => ids(html));
    assert.deepEqual(off(''), WANT, 'the signs off: "On this page" lists every section, so each keeps the address it has');
    const chaptersOnly = ['sec:first', null, null, 'sec:introduction-2', null, 'ch:own', null, 'sec:chapter'];
    assert.deepEqual(off('on-this-page=false'), chaptersOnly, 'the signs off, no list of sections: only the chapters, which the chapter list names');
    assert.deepEqual(off('on-this-page=false chapter-nav-depth=2'), WANT, 'the signs off, a chapter list two levels deep');
    assert.deepEqual(off('on-this-page=false toc'), WANT, 'the signs off, a contents list on the cover');
    assert.deepEqual(off('on-this-page=false toc toc-depth=1'), chaptersOnly, 'the signs off, a contents list of chapters');
    assert.deepEqual(off('combined-nav'), WANT, 'the signs off, the one combined list: it opens each chapter to its sections');
    assert.deepEqual(off('combined-nav on-this-page=false chapter-nav-depth=3'), chaptersOnly, 'the signs off, the combined list of chapters alone, whatever its depth says');
    assert.deepEqual(off('combined-nav chapter-nav=false'), chaptersOnly, 'the signs off, the combined list turned off');
    // One page with the reading interface: its script and its lists know each chapter by its address.
    for (const config of ['chapter-nav=false page-navigation=false', 'chapter-nav=false on-this-page=false', 'on-this-page=false']) {
      const html = page(book(BODY, `heading-links=false ${config}`), { toc: true });
      const kept = headings(html).map(([, id]) => id);
      assert.deepEqual(kept.filter((_, i) => chaptersOnly[i]), chaptersOnly.filter(Boolean), `the signs off, one page read chapter by chapter (${config}): each chapter keeps its address`);
      for (const g of doc(html).querySelectorAll('[data-chapter]')) assert.ok(doc(html).getElementById(g.getAttribute('data-chapter')), `${config}: a group of "On this page" finds its chapter`);
    }
    assert.deepEqual(ids(page(book(BODY, 'heading-links=false'))).filter(Boolean), ['ch:own'], 'the signs off, one page and no list: only the id the author wrote');
    const { model: m2, ctx: c2 } = live(book(BODY, 'heading-links=false on-this-page=false'));
    assert.deepEqual(m2.parts.flatMap((_, i) => ids(renderLiveChapterView(m2, i, c2))), chaptersOnly, 'and the same live');
  }
  assert.equal(signs(doc(page(book('<chapter | First>\n\na\n\n<chapter | >\n\nb')))).length, 1, 'a title that shows nothing has no sign: there is nothing for it to stand beside');
    assert.deepEqual([...signs(doc(page(book('<chapter | >\n\na\n\n<chapter | >\n\nb', 'number-sections'))))].map((a) => a.getAttribute('aria-label')), ['Link to this heading', 'Link to this heading'], 'a chapter with a number and no title shows its number, and has its sign');
  console.log('PASS: heading addresses — a book on one page, cut into pages and live gives each heading one address; with the signs off, an id only where a list of the book needs it');

  // A heading that names a tag, as a page about HTML has: its words stand in the sign's label, where they are no tag.
  {
    const named = [...cut(book('<chapter | The `<book-part>` element>\n\nOne.\n\n<# And `</book-part>` #>\n\nTwo.\n\n<fig src=a.png alt="a <book-part> drawn" | F.>\n\nThree.\n\n<chapter | Next>\n\nFour.')).entries()];
    const [, first] = named.find(([name]) => name.startsWith('the-'));
    for (const words of ['One.', 'Two.', 'Three.']) assert.ok(first.includes(`<p>${words}</p>`), `the chapter's page holds "${words}"`);
    assert.ok(!first.includes('Four.'), 'and ends where the chapter ends');
  }
  console.log('PASS: heading addresses — a chapter whose headings or pictures name a tag in words keeps its whole page');

  // ── The sign, and the heading's words wherever they are read again ─────────────────────────────────────────
  {
    const source = article('<# #sec:own | The <i | first> one #>\n\nSee <xref @sec:own>.\n\n<## A & B ##>\n\nText.\n\n<# Last #>\n\nText.', 'toc toc-location=right');
    const d = doc(page(source));
    assert.equal(signs(d).length, 3, 'one sign for each heading');
    for (const sign of signs(d)) {
      const title = sign.parentElement; const native = title.querySelector('h2, h3, h4');
      assert.equal(title.lastElementChild, sign, 'the sign stands at the end of the title');
      assert.ok(native && !native.contains(sign), 'beside the native heading, not in it');
      assert.equal(sign.textContent, '', 'and holds no text');
      assert.equal(sign.getAttribute('href'), `#${title.parentElement.id}`, 'it leads to its own heading');
      assert.equal(sign.getAttribute('aria-label'), `Link to this heading: ${native.textContent.trim()}`, 'and is named in words');
      assert.equal(sign.getAttribute('tabindex'), null, 'the keyboard reaches it as any link');
    }
    const words = [...d.querySelectorAll('h2, h3')].map((h) => h.textContent.trim());
    assert.deepEqual(words, ['The first one', 'A & B', 'Last']);
    assert.equal(signs(d.querySelector('nav')).length, 0, 'a contents list has no sign');
    assert.deepEqual([...d.querySelectorAll('nav a')].map((a) => a.textContent.trim()), words, 'and shows the headings\' words alone');
    assert.equal(d.querySelector('a.xref').textContent.trim(), 'The first one', 'a reference prints the heading\'s words alone');
    assert.equal(signs(doc(page(source.replace('toc ', 'heading-links=false toc ')))).length, 0);
    assert.equal(signs(doc(page(source.replace('toc ', 'heading-tags=false toc ')))).length, 3, 'a title with no native heading in it has its sign too');

    const chapters = book('<chapter | One>\n\n<# Alpha #>\n\na\n\n<chapter | Two>\n\n<# Beta #>\n\nb', 'toc number-sections');
    for (const [name, html] of cut(chapters)) {
      const p = new JSDOM(html).window.document;
      assert.ok(!/Link to this heading/.test(p.title), `${name}: the page's title`);
      for (const nav of p.querySelectorAll('nav')) assert.equal(signs(nav).length, 0, `${name}: ${nav.getAttribute('aria-label')} has no sign`);
      assert.equal(signs(p).length, name === 'index.html' ? 0 : 2, `${name}: a sign at the chapter's heading and at each section's`);
    }
    const { model, ctx } = live(chapters);
    for (const nav of doc(renderLiveCoverView(model, ctx)).querySelectorAll('nav')) assert.equal(signs(nav).length, 0, 'the live cover\'s lists');
    assert.equal(render(source), page(source), 'the page in the browser is the built page');
  }
  console.log('PASS: heading links — a sign beside each heading, named in words; none of it in a contents list, "On this page", a reference, a page\'s title or the native heading');

  // ── A preview of a section ─────────────────────────────────────────────────────────────────────────────────
  {
    const d = doc(page(article('<# #sec:own | Own #>\n\nText.\n\nSee <xref @sec:own>.')));
    const { window } = new JSDOM(`<!DOCTYPE html><body>${d.querySelector('article').outerHTML}</body>`, { runScripts: 'outside-only' });
    let tip = null; window.tippy = (el, options) => { if (el.matches('a.xref')) tip = options; };
    window.eval(readFileSync(new URL('../src/interpreter/assets/hover-preview.js', import.meta.url), 'utf8'));
    if (!tip) window.document.dispatchEvent(new window.Event('DOMContentLoaded'));
    let shown = tip.content; tip.onShow?.({ setContent: (next) => { shown = next; } });
    assert.ok(/Own/.test(shown), 'the preview shows the section');
    assert.ok(!/enscribe-heading-link/.test(shown) && !/enscribe-heading-link/.test(tip.content), 'without the sign');
    assert.equal(signs(window.document).length, 1, 'and the page keeps its own');
  }
  console.log('PASS: heading links — a preview of a section leaves the sign out');

  // ── On a website, a list and a sign are their page's own; an author's link is the author's ─────────────────────────────────────────────
  {
    const owner = { ownerOf: (id) => (id === 'sec:results' ? 'other' : null), hrefFor: (o, id) => `../${o}/#${id}` };
    const html = '<nav><a href="#sec:results">Results</a></nav><section id="sec:results"><section-title><h2>Results</h2><a class="enscribe-heading-link" href="#sec:results"></a></section-title></section><a href="#sec:results" class="xref">section Results</a>';
    const out = rewriteCrossPageHrefs(html, 'here', owner);
    assert.equal((out.match(/href="#sec:results"/g) ?? []).length, 2, 'the list\'s link and the sign stay on their page, though another page\'s author gave a heading the same id');
    assert.ok(out.includes('href="../other/#sec:results" class="xref"'), 'and a reference goes to the heading its author named');
    const written = (words) => rewriteCrossPageHrefs(`<section id="sec:results">${words}</section>`, 'here', owner);
    assert.ok(written('<a href="#sec:results">the results there</a>').includes('href="../other/#sec:results"'), 'a link the author wrote goes to the id an author wrote, not to a heading that got the same address from its words');
    assert.ok(written('<a class="x" href="#sec:results" title="the <nav> of it">r</a>').includes('href="../other/#sec:results"'), 'words in an attribute are no list');
    assert.ok(written('<code>&#x3C;a href="#sec:results"></code>').includes('<code>&#x3C;a href="#sec:results"></code>'), 'and a link shown as code is no link');
  }
  console.log('PASS: website links — the lists and signs of a page stay on it, also when another page has the same id; a link the author wrote goes to the id an author wrote');
}
