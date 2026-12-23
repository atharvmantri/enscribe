// #506 / #510 — the title rule for book parts, where book structuring applies it
// (notes/specs/interpreter.md §3.4 and §3.3.5).
//
//   - assembleBookPartContents makes a book part's title element from the tag's OWN content
//     before it absorbs the body, so the two never share one array (a formatted or mixed title is
//     the whole title; nothing of it is left in the body);
//   - restructureBookPart always leaves a book part with a <meta> holding its title: the one made
//     from its own content, else a title tag written for it, else an EMPTY one — and it never
//     throws on a part whose content is null (#510);
//   - a nested book part (inside a single-file <meta type=book-part>) takes its title the same way;
//   - the live book reads the same title element as the static build (number, label, page stem).
//
// The CLI-level surfaces (rails, pages, JATS, the four masters) are in
// packages/cli/test/untitled-book-part.test.js. Inputs are written here.

import assert from 'node:assert';
import { VFile } from 'vfile';
import { buildEnscribePipeline, buildLiveBook } from '../src/interpreter/index.js';
import { assembleBookPartContents, restructureBookPart } from '../src/interpreter/plugins/book-structuring.js';
import { makeTag } from '../src/core/tag.js';
import { BODY_ENCLOSING_BOOK_PARTS, ownContentIsTitle, alwaysHasTitleElement } from '../src/interpreter/lib/section-kinds.js';
import { VOCABULARY } from '@enscribejs/ehtml';

// The page's element for a book part's <meta>, its title block (#878), as the vocabulary names it.
const BLOCK = VOCABULARY.meta.html_output.element;

const text = (value) => ({ type: 'text', value });
const para = (value) => ({ type: 'paragraph', children: [text(value)] });
const chapter = (content) => ({ ...makeTag('book-part', [], { kwargs: { type: 'chapter' } }), content });
const titleOf = (bp) => {
  const meta = (bp.content ?? []).find((c) => c.tagname === 'meta');
  return (meta?.content ?? []).filter((c) => c.tagname === 'book-part-title');
};
const squash = (s) => s.replace(/>[ \t\r\n]+</g, '><').replace(/[ \t\r\n]+/g, ' ');
const render = (src) => squash(String(buildEnscribePipeline({}).processSync(src)));

export function run() {
  const failures = [];
  const block = (name, fn) => {
    try { fn(); } catch (e) { failures.push(`${name}: ${e.message}`); console.log(`FAIL: ${name}`); }
  };

  block('a part with no content gets an empty title element and does not throw', () => {
    for (const content of [null, []]) {
      const bp = chapter(content);
      const [out] = assembleBookPartContents([bp], null);
      restructureBookPart(out);
      const titles = titleOf(out);
      assert.equal(titles.length, 1, `content ${JSON.stringify(content)}: exactly one title element`);
      assert.deepEqual(titles[0].content ?? [], [], `content ${JSON.stringify(content)}: the title element is empty`);
      assert.equal(out.content.length, 1, `content ${JSON.stringify(content)}: nothing but the <meta>`);
    }
  });

  block('the own content is the whole title, taken before the body is absorbed', () => {
    const own = [text('The '), makeTag('i', [text('Big')]), text(' Idea')];
    const bp = chapter(own.slice());
    const [out] = assembleBookPartContents([bp, para('Body.')], null);
    restructureBookPart(out);
    const titles = titleOf(out);
    assert.equal(titles.length, 1, 'one title element');
    assert.deepEqual(titles[0].content, own, 'the title holds every node of the own content');
    assert.deepEqual(out.content.slice(1), [para('Body.')], 'the body holds only what followed the tag');
  });

  block('a whitespace-only title stays in the title', () => {
    for (const ch of [' ', '​']) {
      const [out] = assembleBookPartContents([chapter([text(ch)]), para('Body.')], null);
      restructureBookPart(out);
      assert.deepEqual(titleOf(out)[0].content, [text(ch)], `U+${ch.codePointAt(0).toString(16)}: the title holds it`);
      assert.deepEqual(out.content.slice(1), [para('Body.')], `U+${ch.codePointAt(0).toString(16)}: nothing stray in the body`);
    }
  });

  block('with no own content, a title tag written for the part is its one title', () => {
    const bp = chapter(null);
    const [out] = assembleBookPartContents([bp, makeTag('title', [text('Written')]), para('Body.')], null);
    restructureBookPart(out);
    const titles = titleOf(out);
    assert.equal(titles.length, 1, 'one title element, not an empty one beside it');
    assert.deepEqual(titles[0].content, [text('Written')], 'the written title');
  });

  block('a nested chapter in a single-file book part keeps its title', () => {
    const html = render('<meta type=book-part>\n<title | Outer>\n</meta>\n\n<chapter #ch:n | Nested>\n\nNested words.\n');
    assert.ok(html.includes(`<book-part id="ch:n" book-part-type="chapter"><${BLOCK}><book-part-title><h3>Nested</h3><a class="enscribe-heading-link" href="#ch:n" aria-label="Link to this heading: Nested"></a></book-part-title></${BLOCK}>`),
      `the nested chapter's title — got:\n${html.slice(html.indexOf('<book-part'), html.indexOf('<book-part') + 500)}`);
  });

  block('a single-file book part with no title gets an empty one', () => {
    const html = render('<meta type=book-part />\n\nOnly words.\n');
    assert.ok(html.includes(`<book-part-title><h2></h2></book-part-title></${BLOCK}><p>Only words.</p>`),
      `an empty title in the part's <meta> — got:\n${html.slice(html.indexOf('<book-part'), html.indexOf('<book-part') + 400)}`);
  });

  block('a section is unchanged: its own content is its title, in either form, empty included', () => {
    const html = render('<section>Methods</section>\n\nText.\n\n<section />\n\nMore.\n');
    assert.ok(html.includes('<section id="sec:methods"><section-title><h2>Methods</h2><a class="enscribe-heading-link" href="#sec:methods" aria-label="Link to this heading: Methods"></a></section-title><p>Text.</p></section>'), 'long form: the title');
    assert.ok(html.includes('<section id="sec:section"><section-title><h2></h2></section-title><p>More.</p></section>'), 'slash form: an empty title');
  });

  block('a glossary holds its entries: its long form encloses its body, its pipe content is its title', () => {
    // Ariel's ruling D1: the fact is the vocabulary's (a book-part type that is also a container element).
    assert.deepEqual([...BODY_ENCLOSING_BOOK_PARTS], ['glossary'], 'glossary is the one book-part type with a container element of its own');
    const entry = makeTag('glossary-entry', [makeTag('dt', [text('Alpha')])]);
    const longGlossary = { ...makeTag('book-part', [entry], { kwargs: { type: 'glossary' } }), form: 'long' };
    assert.equal(ownContentIsTitle(longGlossary), false, 'the long form of a glossary encloses its body');
    assert.equal(ownContentIsTitle({ ...longGlossary, form: 'short' }), true, 'its pipe content is its title');
    // Ariel's ruling 19-8: a phrase alone between the tags is the title — the parser records it as one paragraph
    // of running text it unwrapped (`paragraphUnwrapped`); anything else is the body, entries or not.
    assert.equal(ownContentIsTitle({ ...longGlossary, content: [text('Glossary')], paragraphUnwrapped: true }), true, 'a long form holding only a phrase is its title, as on main');
    const dl = makeTag('dl', [makeTag('dt', [text('Gamma')])]);
    assert.equal(ownContentIsTitle({ ...longGlossary, content: [dl] }), false, 'a long form holding a definition list (no entry) is its body, as on main');
    assert.equal(ownContentIsTitle({ ...longGlossary, content: [para('One.'), para('Two.')] }), false, 'a long form holding two paragraphs is its body, as on main');
    assert.equal(ownContentIsTitle({ ...longGlossary, kwargs: { type: 'chapter' } }), true, 'a chapter\'s long form is its title');
    const [out] = assembleBookPartContents([longGlossary], null);
    restructureBookPart(out);
    assert.deepEqual(out.content, [entry], 'an untitled long-form glossary keeps its entries as its body, with no <meta>');
    const titled = { ...makeTag('book-part', [makeTag('title', [text('Terms')]), entry], { kwargs: { type: 'glossary' } }), form: 'long' };
    const [t] = assembleBookPartContents([titled], null);
    restructureBookPart(t);
    assert.deepEqual(titleOf(t)[0].content, [text('Terms')], 'a <title> among its entries is its title');
    assert.deepEqual(t.content.slice(1), [entry], 'and the entries stay its body');
    // In every form, a glossary is titled only when a title is written (the review's finding 5).
    const slash = { ...makeTag('book-part', [], { kwargs: { type: 'glossary' } }), form: 'short' };
    assert.equal(alwaysHasTitleElement(slash), false, 'a glossary does not always have a title element');
    assert.equal(alwaysHasTitleElement(chapter(null)), true, 'a chapter always has one');
    const [sl] = assembleBookPartContents([slash, entry], null);
    restructureBookPart(sl);
    assert.deepEqual(sl.content, [entry], '<glossary /> followed by entries: no <meta>, no empty title');
  });

  block('the live book reads the same title element: number, label, page stem', () => {
    const src = '<meta type=book title="B">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a />\n\nFirst.\n\n' +
      '<chapter />\n\nSecond.\n\n<chapter | Third>\n\nThird words.\n';
    const proc = buildEnscribePipeline({});
    const file = new VFile({ path: 'b.emd' });
    const numbered = proc.runSync(proc.parse(src), file);
    const { parts } = buildLiveBook({ numbered, file });
    assert.deepEqual(parts.map((p) => [p.number, p.clean, p.stem]),
      [['1', '', 'ch-a'], ['2', '', 'chapter'], ['3', 'Third', 'third']],
      'an untitled chapter: its number, an empty label, a stem from its id or else its type');
    // The third review's finding 6: naming reads the author's id, never one the scaffold generated, so building
    // the book again on the same tree (as the live-book parity test does after the static build) names it the same.
    const again = buildLiveBook({ numbered, file }).parts.map((p) => p.stem);
    assert.deepEqual(again, ['ch-a', 'chapter', 'third'], 'a second build on the same tree gives the same stems');
  });

  assert.equal(failures.length, 0, `#506/#510 (book structuring): ${failures.length} block(s) failed:\n  ${failures.join('\n  ')}`);
  console.log('PASS: #506/#510 — a book part has one title element, made from its own content before its body is absorbed (or a written title, or empty); a glossary\'s long form encloses its entries; the live book reads it');
}
