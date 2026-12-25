// A document read from HTML is the tree the shorthand makes (notes/specs/ehtml-spelling.md, "Reading a document
// written in HTML"; first eHTML slice, test 6).
//
// Each example pair in ehtml-examples/ is one document written twice, by hand: `tea.html` and `tea.emd`, and
// `settings.html` and `settings.emd` (a setting whose value is quoted, and a code block: reply 5, condition e, the
// input that would catch a step reading the file's text by its line and column; the code block's language, a bare
// word in the shorthand, `<code-block js>`, and the attribute its entry names in HTML, `language="js"`). The reader's tree, through the
// gate's steps (canonicalizeTree), must equal the shorthand's (liftToCanonicalMdast).
//
// The comparison leaves out what records a place in a file (`position`, the parser's `contentPlaces`,
// `valuePlaces` and `constructs`, the reader's links in `data`) and what records how the shorthand spelled a tag:
// its form (`<tag | …>` or `<tag>…</tag>`, `form`), its arguments as typed (`rawArgs`), and that its words were
// read as one paragraph and unwrapped (`paragraphUnwrapped`). HTML has no such spelling. Everything else must be
// equal: each tag's name, id, classes, flags, settings, bare words, keys, content and its handler.

import assert from 'node:assert/strict';
import { canonicalizeTree, liftToCanonicalMdast } from '../src/interpreter/index.js';
import { readHtmlFixture, readFixture, withoutSpellingAndPlaces } from './ehtml-helpers.js';

export function run() {
  for (const [html, emd] of [['tea.html', 'tea.emd'], ['settings.html', 'settings.emd']]) {
    const fromHtml = withoutSpellingAndPlaces(canonicalizeTree(readHtmlFixture(html).tree));
    const fromEmd = withoutSpellingAndPlaces(liftToCanonicalMdast(readFixture(emd)));
    assert.deepEqual(fromHtml, fromEmd, `${html} and ${emd} read to different trees`);
    console.log(`PASS: ${html} reads to the tree the shorthand makes of ${emd}`);
  }

  // Condition e: the words of a quoted setting and of a code block are the file's, exactly.
  const { tree } = readHtmlFixture('settings.html');
  const tags = [];
  const walk = (n) => { if (n.type === 'enscribeTag') tags.push(n); for (const c of n.children ?? (Array.isArray(n.content) ? n.content : [])) walk(c); };
  walk(tree);
  const fig = tags.find((t) => t.id === 'fig:q');
  assert.equal(fig?.kwargs?.alt, 'A cup, still hot', 'the quoted setting keeps its words');
  const code = tags.find((t) => typeof t.content === 'string' && t.isOpaqueContent && t.contentHandler === 'code-block');
  assert.equal(code?.content, 'if (a < b) {\n  run("tea");\n}\n', 'the code block keeps its text exactly');
  console.log('PASS: a quoted setting and a code block read from HTML keep their words exactly');

  const config = readHtmlFixture('config-toc.html').tree.children.find((n) => n.type === 'enscribeTag' && n.tagname === 'config');
  assert.equal(config?.kwargs?.toc, 'true', 'a bare boolean config attribute is read as enabled');
  console.log('PASS: a bare boolean config attribute is read as enabled');
}
