// #502 — a link inside a link is written in pieces around it (render-quality.md §0.5, "A link inside a link"; Ariel,
// 2026-12-24: "Try to follow the author's instructions, whatever they are").
//
// HTML's parser ends a link where another link starts. So the page writes the outer link in pieces around each link
// inside it, one rule for every kind of link: a plain `<a>`, a cross-reference with words of its own, a note's mark.
// Each case is read back as a browser reads the page (hast-util-from-html), and the browser's tree must be the tree
// Enscribe wrote: no link inside a link, the words before and after the inner link both lead to the outer address.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { fromHtml } from 'hast-util-from-html';
import { VFile } from 'vfile';
import { buildEnscribePipeline, readHtmlDocument, buildRenderingPipeline, ENSCRIBE_PAGE_TREE } from '../src/interpreter/index.js';
import { compartmentsOf } from '../src/elements/compartments.js';

const render = (src) => {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(src);
  return { html: String(file), messages: file.messages };
};
/** The page's first paragraph, as a browser reads it: each link's href and words, in order, and any link in a link. */
function linksAsRead(html) {
  const p = /<p>[\s\S]*?<\/p>/.exec(html.slice(html.indexOf('<article-body')))[0];
  const tree = fromHtml(p, { fragment: true });
  const links = [];
  let nested = 0;
  const words = (n) => (n.type === 'text' ? n.value : (n.children ?? []).map(words).join(''));
  const walk = (n, inLink) => {
    if (n.type === 'element' && n.tagName === 'a') {
      if (inLink) nested++;
      links.push([n.properties.href, words(n)]);
      for (const c of n.children ?? []) walk(c, true);
      return;
    }
    for (const c of n.children ?? []) walk(c, inLink);
  };
  walk(tree, false);
  return { links, nested, paragraph: p };
}

const SECTIONS = '<section #sec:soil | Soil>\n\nWords.\n\n<section #sec:yield | Yield>\n\n';

export async function run() {
  // ── a plain link whose words hold a note ─────────────────────────────────────────────────────────────────
  {
    const { html } = render('A <a https://example.com | the <note | a note> site> here.\n');
    const { links, nested, paragraph } = linksAsRead(html);
    assert.equal(nested, 0, `no link inside a link, as a browser reads the page\n${paragraph}`);
    // The space before a note's mark is not kept (note-marker-space, #613): "the" ends where the mark begins.
    assert.deepEqual(links, [['https://example.com', 'the'], ['#note-1', '1'], ['https://example.com', ' site']],
      `"the" and " site" both lead to the outer address, and the note's mark between them leads to the note\n${paragraph}`);
  }
  console.log('PASS: nested links — a plain link whose words hold a note is written in pieces around the note\'s mark');

  // ── emphasis across the whole link, with a second link inside ──────────────────────────────────────────
  {
    const { html } = render('A <a https://example.com | *the <a https://other.example | other> site*> here.\n');
    const { links, nested, paragraph } = linksAsRead(html);
    assert.equal(nested, 0, paragraph);
    assert.deepEqual(links, [['https://example.com', 'the '], ['https://other.example', 'other'], ['https://example.com', ' site']], paragraph);
    assert.match(paragraph, /<a href="https:\/\/example\.com"><i>the <\/i><\/a>|<i><a href="https:\/\/example\.com">the <\/a>/, `the emphasis still holds "the"\n${paragraph}`);
    assert.equal((paragraph.match(/<i>/g) ?? []).length >= 1 && /<\/i>/.test(paragraph), true, 'the emphasis is still there');
  }
  console.log('PASS: nested links — emphasis across a link holds a piece on each side of the inner link');

  // ── a cross-reference with words of its own that hold a note, and one that holds a reference ──────────────
  {
    const { html, messages } = render(`${SECTIONS}See <xref @sec:soil | the <note | a note> chapter> and <xref @sec:soil | see <xref @sec:yield> there>.\n`);
    const p = /<section id="sec:yield"[\s\S]*?<p>[\s\S]*?<\/p>/.exec(html)[0];
    const { links, nested } = linksAsRead(`<article-body>${p.slice(p.lastIndexOf('<p>'))}`);
    assert.equal(nested, 0, p);
    assert.deepEqual(links, [
      ['#sec:soil', 'the'], ['#note-1', '1'], ['#sec:soil', ' chapter'],
      ['#sec:soil', 'see '], ['#sec:yield', 'Yield'], ['#sec:soil', ' there'],   // an unnumbered section: its title
    ], `both references keep their words, in pieces around the note's mark and around the inner reference\n${p}`);
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  console.log('PASS: nested links — a reference\'s own words that hold a note or another reference');

  // ── a link whose words are only a link: the outer link stays, empty, where it began, with its id (the limit) ─
  {
    const { html } = render('A <a #out https://a.example | <a https://b.example | y>> here.\n');
    const { links, nested, paragraph } = linksAsRead(html);
    assert.equal(nested, 0, paragraph);
    assert.deepEqual(links, [['https://a.example', ''], ['https://b.example', 'y']], `the outer link stays, empty, before the inner one\n${paragraph}`);
    assert.match(paragraph, /<a id="out" href="https:\/\/a\.example"><\/a>/, 'it keeps its id, so a link to it still leads there');
  }
  console.log('PASS: nested links — a link whose words are only a link stays, empty, with its id');

  // ── an email address whose words hold a note: its address is the words outside the link, then the note ──────
  {
    const { html } = render('Write to <email | me@example.org<note | a note>>.\n');
    const { links, nested, paragraph } = linksAsRead(html);
    assert.equal(nested, 0, paragraph);
    assert.deepEqual(links, [['mailto:me@example.org', 'me@example.org'], ['#note-1', '1']], `the address leads to its mailbox, and the note's mark to the note\n${paragraph}`);
  }
  console.log('PASS: nested links — an email address whose words hold a note is a link, with the note beside it');

  // ── a reference in the words of a reference whose target is not found is still said ────────────────────────
  {
    const { messages } = render('See <xref @sec:gone | x <xref @sec:alsogone> y>.\n');
    assert.deepEqual(messages.map((m) => m.reason).sort(), ['Reference target not found: sec:alsogone', 'Reference target not found: sec:gone'],
      'both missing targets are said');
  }
  console.log('PASS: nested links — a reference in an unresolved reference\'s words is still said');

  // ── a document written in HTML: the library's tree keeps the tag whole (its shadow root keeps links apart) ──
  {
    const text = '<!DOCTYPE html>\n<html lang="en">\n<head><title>Ponds</title></head>\n<body>\n<emd-article>\n'
      + '<emd-section id="sec:a"><emd-section-title>Soil</emd-section-title>\n'
      + '<p>See <emd-xref target="sec:a">the <emd-note>a note</emd-note> chapter</emd-xref> now.</p>\n</emd-section>\n</emd-article>\n</body>\n</html>\n';
    const file = new VFile({ path: 'ponds.html', value: text });
    const { tree, nodes } = readHtmlDocument(text, { file });
    const proc = buildRenderingPipeline({});
    const page = String(proc.stringify(proc.runSync(tree, file), file));
    const result = compartmentsOf(nodes, file.data[ENSCRIBE_PAGE_TREE]);
    assert.deepEqual(result.unwritable, [], 'every compartment can be written: the reference\'s words go to one slot');
    assert.deepEqual(result.twoPlaces, [], 'no tag stands in two places');
    const { nested } = linksAsRead(`<article-body>${/<p>See[\s\S]*?<\/p>/.exec(page)[0]}`);
    assert.equal(nested, 0, 'the page\'s own HTML holds no link inside a link');
  }
  console.log('PASS: nested links — a document written in HTML keeps each tag whole in the library\'s tree, and its page is split');

  // ── a link with nothing inside it is as it was ────────────────────────────────────────────────────────────
  {
    const { html } = render('A <a https://example.com | plain words> here.\n');
    assert.match(html, /<a href="https:\/\/example\.com">plain words<\/a>/);
  }
  console.log('PASS: nested links — a link with no link inside is written as before');
}
