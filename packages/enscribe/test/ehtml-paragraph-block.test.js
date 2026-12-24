// A paragraph that holds a block (notes/specs/ehtml-spelling.md, "A paragraph that holds a block"; design note
// design-emd-p-1, accepted in reply 14).
//
//   - `<emd-p>`, whose note holds two paragraphs, reads to the tree the shorthand makes of the same paragraph, and says
//     nothing;
//   - a block written directly in an `<emd-p>`, or in an HTML tag in it, is said at its line and kept as written; a
//     note's blocks, inside an HTML tag in it, are not;
//   - a `<p>` that an HTML parser cut short where a note's block starts is said once, at the outermost tag closed there,
//     naming `<emd-p>`;
//   - a forgotten closing tag is said as one, with no word of paragraphs, also where an `<li>` closed it;
//   - in the strict mode, an `<emd-p>` that a `<p>` would keep whole is said, also when it holds inline tags; one whose
//     note holds a paragraph written with `<p>` is not, since a `<p>` would not keep it;
//   - a page read with no record of closing tags (a browser's) says nothing of them;
//   - a built file of a document with an `<emd-p>` writes no compartment for it, builds again to the same bytes, and
//     reads back to the same tree.
//
// Every input is written here. No test types a tag's HTML name: each comes from the vocabulary.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { fromHtml } from 'hast-util-from-html';
import { VOCABULARY } from '@enscribejs/ehtml';
import { canonicalizeTree, liftToCanonicalMdast, readHtmlDocument, readElements, buildRenderingPipeline, ENSCRIBE_PAGE_TREE } from '../src/interpreter/index.js';
import { writeBuiltFile } from '../src/elements/built-file.js';
import { withoutSpellingAndPlaces } from './ehtml-helpers.js';

const [article, p, note, term] = ['article', 'p', 'note', 'term'].map((key) => VOCABULARY[key].html_name);

/** A document of these lines, its root on the first line; its tree and what the reader said, with each line. */
function read(lines, { strict = false } = {}) {
  const text = [`<${article}${strict ? ' strict' : ''}>`, ...lines, `</${article}>`].join('\n');
  const file = new VFile({ path: 'paragraph.html', value: text });
  const { tree } = readHtmlDocument(text, { file });
  return { tree, said: file.messages.map((m) => ({ line: m.line, reason: m.reason })) };
}

export function run() {
  const whole = VOCABULARY.p.html_name_whole;
  assert.ok(whole, 'the paragraph declares a name that keeps its content whole (html_name_whole, packages/ehtml/SPEC.md)');

  // The paragraph of the spec's example, written in HTML and in the shorthand.
  const written = read([`<${whole}>We waited.<${note}><p>Ten minutes is enough.</p><p>Less for green tea.</p></${note}> Then we poured.</${whole}>`]);
  assert.deepEqual(written.said, [], `a paragraph whose note holds two paragraphs, written <${whole}>, says nothing`);
  const shorthand = liftToCanonicalMdast('We waited.<note | Ten minutes is enough.\n\nLess for green tea.> Then we poured.\n');
  assert.deepEqual(withoutSpellingAndPlaces(canonicalizeTree(written.tree)), withoutSpellingAndPlaces(shorthand),
    `<${whole}> reads to the tree the shorthand makes of the same paragraph`);
  console.log(`PASS: <${whole}>, whose note holds two paragraphs, reads to the shorthand's tree of the same paragraph, and says nothing`);

  // A block written directly in an <emd-p>: said at its line, and kept as written.
  const direct = read([`<${whole}>We used`, '<ul><li>green</li></ul>', `and waited.</${whole}>`]);
  assert.deepEqual(direct.said.map((m) => m.line), [3], `a block directly in <${whole}> is said once, at its line: ${JSON.stringify(direct.said)}`);
  assert.ok(direct.said[0].reason.includes('it stands between two paragraphs'), `the message says where the list stands: ${direct.said[0].reason}`);
  assert.ok(JSON.stringify(direct.tree).includes('"tagName":"ul"'), 'the list is kept as written');
  console.log(`PASS: a list written directly in <${whole}> is said at its line ("${direct.said[0].reason}"), and kept as written`);

  // A block inside an HTML tag in <emd-p> is said; a note's blocks inside an HTML tag in it are not.
  const inTag = read([`<${whole}>A <em><div>x</div></em> b.<${note}><p>One.</p><p>Two.</p></${note}></${whole}>`]);
  assert.deepEqual(inTag.said.map((m) => m.reason.split(' ')[0]), ['<em>'], `a block inside <em> in <${whole}> is said: ${JSON.stringify(inTag.said)}`);
  const noteInTag = read([`<${whole}>He said <span>this<${note}><p>One.</p><p>Two.</p></${note}></span>.</${whole}>`]);
  assert.deepEqual(noteInTag.said, [], `a note's blocks inside a <span> in <${whole}> are not said: ${JSON.stringify(noteInTag.said)}`);
  console.log('PASS: a block inside an HTML tag in <emd-p> is said; a note\'s blocks inside one are not');

  // A <p> cut short where the note's first paragraph starts.
  const cut = read(['<p>Before.</p>', `<${p}>We waited.<${note}><p>Ten minutes is enough.</p><p>Less for green tea.</p></${note}> Then we poured.</${p}>`]);
  const aboutCut = cut.said.filter((m) => m.reason.includes(`<${note}>`));
  assert.deepEqual(aboutCut.map((m) => m.line), [3], `the cut paragraph is said once, at the note's line: ${JSON.stringify(cut.said)}`);
  assert.ok(aboutCut[0].reason.includes(`<${whole}>`), `the message says to write <${whole}>: ${aboutCut[0].reason}`);
  console.log(`PASS: a <${p}> cut short where its note's block starts is said at the note's line: "${aboutCut[0].reason}"`);

  // A forgotten closing tag: said as such, with no word of paragraphs.
  const forgot = read([`<${p}>We waited.<${note}>Ten minutes is enough. Then we poured.</${p}>`, `<${p}>Next.</${p}>`]);
  const aboutForgot = forgot.said.filter((m) => m.reason.includes(`<${note}>`));
  assert.deepEqual(aboutForgot.map((m) => m.line), [2], `the forgotten closing tag is said once, at the tag's line: ${JSON.stringify(forgot.said)}`);
  assert.match(aboutForgot[0].reason, /no closing tag/, `the message says the closing tag is missing: ${aboutForgot[0].reason}`);
  assert.ok(!aboutForgot[0].reason.includes(whole) && !/paragraph/.test(aboutForgot[0].reason), `the message says nothing of paragraphs: ${aboutForgot[0].reason}`);
  console.log(`PASS: a forgotten closing tag is said at the tag's line, with no word of paragraphs: "${aboutForgot[0].reason}"`);

  // An <li> that closes a note is no paragraph cut short; two tags closed at one place give one message.
  const inItem = read(['<ul><li>Green<' + note + '>Words.', '<li><p>Black.</p></li></ul>']);
  assert.deepEqual(inItem.said.map((m) => /has no closing tag/.test(m.reason)), [true], `a note an <li> closed lacks its closing tag, and no paragraph is said: ${JSON.stringify(inItem.said)}`);
  const nested = read([`<${p}>A<${note}>B<${term}>C<div>D.</div></${term}></${note}> E.</${p}>`]);
  const aboutNested = nested.said.filter((m) => m.reason.includes(`<${note}>`) || m.reason.includes(`<${term}>`));
  assert.equal(aboutNested.length, 1, `two tags closed at one place give one message: ${JSON.stringify(nested.said)}`);
  assert.ok(aboutNested[0].reason.includes(`<${note}>`) && aboutNested[0].reason.includes(`<${whole}>`), `it is about the outer tag: ${aboutNested[0].reason}`);
  console.log('PASS: an <li> that closes a note is no paragraph cut short, and two tags closed at one place give one message');

  // A page read with no record of closing tags, as a browser's, says nothing of them.
  const cutText = [`<${article}>`, `<${p}>We waited.<${note}><p>One.</p><p>Two.</p></${note}> Then.</${p}>`, `</${article}>`].join('\n');
  const quiet = new VFile({ path: 'quiet.html', value: cutText });
  readElements(fromHtml(cutText), { file: quiet });
  assert.deepEqual(quiet.messages.filter((m) => /closing tag|ended inside/.test(m.reason)).map((m) => m.reason), [], 'with no record of closing tags, nothing is said of them');
  console.log('PASS: a page read with no record of closing tags says nothing of them');

  // Strict: an <emd-p> that a <p> would keep whole is said; loose, it is not.
  const plain = [`<${whole}>We waited.<${note}>Ten minutes is enough.</${note}> Then we poured.</${whole}>`];
  assert.deepEqual(read(plain).said, [], `a loose document says nothing of an <${whole}> that needs no second name`);
  const strict = read(plain, { strict: true }).said;
  assert.deepEqual(strict.map((m) => m.line), [2], `the strict mode says an <${whole}> whose notes hold no block, at its line: ${JSON.stringify(strict)}`);
  assert.ok(strict[0].reason.includes(`<${p}>`), `the message says to write <${p}>: ${strict[0].reason}`);
  const inline = read([`<${whole}>Some <em>bold</em> words.<${note}>One.</${note}></${whole}>`], { strict: true }).said;
  assert.deepEqual(inline.map((m) => m.line), [2], `strict says an <${whole}> holding inline tags that a <${p}> keeps whole: ${JSON.stringify(inline)}`);
  const oneParagraph = read([`<${whole}>A<${note}><p>One.</p></${note}> B.</${whole}>`], { strict: true }).said;
  assert.deepEqual(oneParagraph, [], `strict says nothing of an <${whole}> whose note holds a <p>, which a <${p}> would not keep: ${JSON.stringify(oneParagraph)}`);
  console.log(`PASS: in the strict mode, an <${whole}> that a <${p}> keeps whole is said ("${strict[0].reason}"), with inline tags too; one a <${p}> would not keep is not`);

  // A built file: no compartment for <emd-p>, the same bytes built again, and the author's tree read back.
  const source = ['<!DOCTYPE html>', '<html lang="en"><head><meta charset="utf-8"><title>Waiting</title></head><body>', `<${article}>`,
    `<${whole}>We waited.<${note}><p>Ten minutes is enough.</p><p>Less for green tea.</p></${note}> Then we poured.</${whole}>`, `</${article}>`, '</body></html>', ''].join('\n');
  const build = (text) => {
    const file = new VFile({ path: 'waiting.html', value: text });
    const { tree, nodes, hast } = readHtmlDocument(text, { file });
    const proc = buildRenderingPipeline({});
    proc.stringify(proc.runSync(tree, file), file);
    return writeBuiltFile({ hast, nodes, page: file.data[ENSCRIBE_PAGE_TREE] }, { stylesheet: 'default.css' });
  };
  const built = build(source);
  assert.ok(new RegExp(`<${whole}( slot="[^"]*")?>We waited\\.`).test(built), `the built file keeps <${whole}> as written, with no compartment in it (a slot attribute is the article's)`);
  assert.equal(build(built), built, 'a built file built again gives the same bytes');
  const treeOf = (text) => withoutSpellingAndPlaces(canonicalizeTree(readHtmlDocument(text).tree));
  assert.deepEqual(treeOf(built), treeOf(source), 'the built file reads back to the tree the author\'s file reads to');
  console.log(`PASS: the built file of a document with an <${whole}> writes no compartment for it, builds again to the same bytes, and reads back to the author's tree`);
}
