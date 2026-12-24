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
import { buildEnscribePipeline } from '../src/interpreter/index.js';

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
    assert.deepEqual(links, [['https://example.com', 'the '], ['#note-1', '1'], ['https://example.com', ' site']],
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
      ['#sec:soil', 'the '], ['#note-1', '1'], ['#sec:soil', ' chapter'],
      ['#sec:soil', 'see '], ['#sec:yield', 'Yield'], ['#sec:soil', ' there'],   // an unnumbered section: its title
    ], `both references keep their words, in pieces around the note's mark and around the inner reference\n${p}`);
    assert.deepEqual(messages.map((m) => m.ruleId), [], 'nothing is said');
  }
  console.log('PASS: nested links — a reference\'s own words that hold a note or another reference');

  // ── a link with nothing inside it is as it was ────────────────────────────────────────────────────────────
  {
    const { html } = render('A <a https://example.com | plain words> here.\n');
    assert.match(html, /<a href="https:\/\/example\.com">plain words<\/a>/);
  }
  console.log('PASS: nested links — a link with no link inside is written as before');
}
