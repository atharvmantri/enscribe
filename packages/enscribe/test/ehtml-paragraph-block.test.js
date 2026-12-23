// A paragraph that holds a block (notes/specs/ehtml-spelling.md, "A paragraph that holds a block"; design note
// design-emd-p-1, accepted in reply 14).
//
//   - `<emd-p>`, whose note holds two paragraphs, reads to the tree the shorthand makes of the same paragraph, and says
//     nothing;
//   - a block written directly in an `<emd-p>` is said at its line ("stands between paragraphs") and kept as written;
//   - a `<p>` that an HTML parser cut short where a note's block starts is said at the note's line, naming `<emd-p>`;
//   - a forgotten closing tag is said at the tag's line as a missing closing tag, with no word of paragraphs;
//   - in the strict mode, an `<emd-p>` whose notes hold no block is said, so each paragraph has one spelling.
//
// Every input is written here. No test types a tag's HTML name: each comes from the vocabulary.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { canonicalizeTree, liftToCanonicalMdast, readHtmlDocument } from '../src/interpreter/index.js';
import { withoutSpellingAndPlaces } from './ehtml-helpers.js';

const [article, p, note] = ['article', 'p', 'note'].map((key) => VOCABULARY[key].html_name);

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
  assert.match(direct.said[0].reason, /stands between paragraphs/, 'the message says where a list stands');
  assert.ok(JSON.stringify(direct.tree).includes('"tagName":"ul"'), 'the list is kept as written');
  console.log(`PASS: a list written directly in <${whole}> is said at its line ("${direct.said[0].reason}"), and kept as written`);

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

  // Strict: an <emd-p> whose notes hold no block is said; loose, it is not.
  const plain = [`<${whole}>We waited.<${note}>Ten minutes is enough.</${note}> Then we poured.</${whole}>`];
  assert.deepEqual(read(plain).said, [], `a loose document says nothing of an <${whole}> that needs no second name`);
  const strict = read(plain, { strict: true }).said;
  assert.deepEqual(strict.map((m) => m.line), [2], `the strict mode says an <${whole}> whose notes hold no block, at its line: ${JSON.stringify(strict)}`);
  assert.ok(strict[0].reason.includes(`<${p}>`), `the message says to write <${p}>: ${strict[0].reason}`);
  console.log(`PASS: in the strict mode, an <${whole}> whose notes hold no block is said: "${strict[0].reason}"`);
}
