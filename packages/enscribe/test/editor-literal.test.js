// Where the editor takes text for literal (#776; notes/specs/delivery-modes.md §"One control", "In the source …").
// One rule, asked by the colours, the background and the closing of tags. What it looks like is a real browser's to say
// (packages/cli/test/editor-literal.test.js).

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { literalPlaces } from '../src/shell/editor-codemirror.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const found = (text) => literalPlaces(text).map(({ from, to }) => text.slice(from, to));

export async function run() {
  for (const [what, text, literal] of [
    ['a tag in backticks', 'The `<aside>` element.', ['`<aside>`']],
    ['a longer run holds a shorter one', 'So ``a `tick` in`` it.', ['``a `tick` in``']],
    ['over the end of a line, as in a paragraph', 'One `two\nthree` four `five`.', ['`two\nthree`', '`five`']],
    ['with no end, to the end of the line', 'One `<b>two\nthree\n\nfour` five', ['`<b>two', '` five']],
    ['an escaped backtick begins nothing', 'A \\` and a `b`.', ['`b`']],
    ['a fenced block, its fences with it', 'A\n\n```html\n<p>\n```\n\nB `c`', ['```html\n<p>\n```\n', '`c`']],
    ['a longer fence holds a shorter one', '````\n```\n<b>\n```\n````\nC', ['````\n```\n<b>\n```\n````\n']],
    ['a fence with no end', '```\n<p>\n', ['```\n<p>\n']],
    ['what a long element holds, whole lines', '<code-block #c>\n<aside | x>\n\n<b>\n</code-block>\n<b | y>', ['<aside | x>\n\n<b>\n']],
    ['on one line', '<code #c><aside></code> <b | y>', ['<aside>']],
    ['it ends at its first closer', '<code>\n<code>\n</code>\n<b | y>\n</code>', ['<code>\n']],
    ['with no end', '<code-block>\n<b>', ['<b>']],
    ['a short one holds no literal text by this rule', '<code | x> <b | y>', []],
    ['an empty element neither', '<library src="a.bib" /> <b | y>', []],
    ['#776: a long element that is only named, in backticks or in a block, begins nothing', '`<diagram>` <b | y>\n\n```\n<code>\n```\n\n<b | z>', ['`<diagram>`', '```\n<code>\n```\n']],
    ['an empty text', '', []],
  ]) assert.deepEqual(found(text), literal, what);
  console.log('PASS: editor-literal — backticks, fences and long opaque elements; what has no end yet; what is only named');

  // The parser's word, on every document of the docs and of the fixtures: what it takes for code is literal to the
  // editor, and no tag it finds is.
  const KNOWN = ['document-30-csv-tsv-code-handlers.emd'];   // its title has `<code>` in quotes, which the rule does not read
  const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
  const files = [...under(join(HERE, '../../../docs-source')), ...under(join(HERE, 'fixtures'))];
  const proc = buildEnscribePipeline({});
  let codes = 0; let tags = 0; const differ = new Map();
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const places = literalPlaces(text);
    const literal = (at) => places.some(({ from, to }) => at >= from && at < to);
    (function walk(node, tagged) {
      const at = node.position?.start?.offset; const src = at == null ? '' : text.slice(at, node.position.end.offset);
      const tag = node.type === 'enscribeTag';
      if (!tagged && (node.type === 'inlineCode' || (node.type === 'code' && /^\s*[`~]{3}/.test(src)))) { codes += 1; if (!literal(at) || !literal(at + src.length - 1)) differ.set(file, src.slice(0, 60)); }
      if (!tagged && tag && /^<[a-z]/i.test(src)) { tags += 1; if (literal(at)) differ.set(file, src.slice(0, 60)); }
      for (const child of node.children ?? []) walk(child, tagged || tag);   // inside a tag, the parser counts from the tag (#524)
    })(proc.parse(text), false);
  }
  assert.ok(files.length > 100 && codes > 500 && tags > 1000, `there is something to compare: ${files.length} documents, ${codes} pieces of code, ${tags} tags`);
  assert.deepEqual([...differ.keys()].map((f) => f.split('/').pop()), KNOWN, `the editor and the parser agree where literal text is: ${JSON.stringify([...differ])}`);
  console.log(`PASS: editor-literal — on ${files.length} documents the editor's rule is the parser's: ${codes} pieces of code are literal to it, ${tags} tags are not (${KNOWN.length} document registered)`);
}
