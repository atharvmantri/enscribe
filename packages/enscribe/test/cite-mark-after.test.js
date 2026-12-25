// #964 — a mark typed right after a citation curls as it does after a word (cite.md, "A mark right after a citation").
//
// The page holds a citation's words as HTML, a raw node, and the typography step started its quote context afresh after
// a raw node, as after a block. So `<cite style=narrative @reed2015>'s` showed "Reed (2015)‘s", an opening quote, and a
// closing quote after a citation opened. A citation stands in its line as a word, as inline code does: a mark right
// after it closes, and a mark after a space opens.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const LIBRARY = `
<data>
<library bibtex |
@book{reed2015, author={Reed, Ola}, title={Maps of Moor}, publisher={Fen Press}, year={2015}}
>
</data>
`;

const decode = (s) => s.replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
/** The first paragraph's words, with each citation written as [its words]. */
function paragraph(body, options = {}) {
  const html = String(buildEnscribePipeline({ embedResources: false, ...options }).processSync(`${body}\n${LIBRARY}`));
  const p = (/<article-body>\s*<p>([\s\S]*?)<\/p>/.exec(html) ?? [])[1] ?? '';
  return decode(p.replace(/<cite[^>]*>/g, '[').replace(/<\/cite>/g, ']').replace(/<[^>]+>/g, ''));
}

export async function run() {
  assert.equal(paragraph("As <cite style=narrative @reed2015>'s map shows, and Reed's too."),
    'As [Reed (2015)]’s map shows, and Reed’s too.', 'an apostrophe right after a citation curls as after a word');
  assert.equal(paragraph('Then "<cite @reed2015>" in quotes.'),
    'Then “[(Reed, 2015)]” in quotes.', 'a quote right after a citation closes');
  assert.equal(paragraph("See <cite @reed2015> 'here' too."),
    'See [(Reed, 2015)] ‘here’ too.', 'a quote after a citation and a space opens, as before');
  assert.equal(paragraph("As <cite style=narrative @reed2015>'s map shows.", { smartTypography: false }),
    "As [Reed (2015)]'s map shows.", 'with the typography off, the apostrophe stays as typed');
  console.log('PASS: cite-mark-after — a mark right after a citation curls as after a word; after a space it opens; with the typography off it stays');
}
