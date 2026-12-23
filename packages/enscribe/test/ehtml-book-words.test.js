// A book part's two HTML spellings are one node (notes/specs/ehtml-spelling.md, "A book's parts"; first eHTML
// slice, test 7): `<emd-chapter>` is read as `<emd-book-part type="chapter">`, and so for every kind that has a
// name of its own. Both spellings are made here from the vocabulary, so this test types no tag's HTML name: the
// book's, the book part's, the title's and each kind's name come from `@enscribejs/ehtml`.

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { canonicalizeTree, readHtmlDocument } from '../src/interpreter/index.js';
import { withoutSpellingAndPlaces } from './ehtml-helpers.js';

const read = (html) => withoutSpellingAndPlaces(canonicalizeTree(readHtmlDocument(html).tree));

export function run() {
  const book = VOCABULARY.book.html_name;
  const part = VOCABULARY['book-part'].html_name;
  const title = VOCABULARY.title.html_name;
  const kinds = (VOCABULARY['book-part'].shorthand_expansions ?? []).filter((e) => e.html_name !== undefined);
  assert.ok(kinds.length >= 10, 'the vocabulary names a book part\'s kinds');
  for (const { shorthand: kind, html_name: name } of kinds) {
    const body = `<${title}>The ${kind}</${title}><p>Words of the ${kind}.</p>`;
    const short = read(`<${book}><${name}>${body}</${name}></${book}>`);
    const long = read(`<${book}><${part} type="${kind}">${body}</${part}></${book}>`);
    assert.deepEqual(short, long, `<${name}> and <${part} type="${kind}"> read to different trees`);
    const node = short.children.find((n) => n.type === 'enscribeTag' && n.tagname === 'book-part');
    assert.equal(node?.kwargs?.type, kind, `<${name}> is read as a book part of type ${kind}`);
  }
  console.log(`PASS: each of the ${kinds.length} kinds of book part with a name of its own reads to the node its long spelling reads to`);
}
