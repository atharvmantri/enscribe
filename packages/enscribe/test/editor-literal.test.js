// Where the editor takes text for literal (#776; notes/specs/delivery-modes.md §"One control", "In the source …").
// One rule, asked by the colours, the background and the closing of tags. What it looks like is a real browser's to say
// (packages/cli/test/editor-literal.test.js).

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as editor from '../src/shell/editor-codemirror.js';
import { readAsTheRender } from './the-reading.mjs';
import { getContentHandler, LANGUAGES } from '../src/core/dsl-registry.js';

const HERE = dirname(fileURLToPath(import.meta.url));
// The one reading of the source (#815), less its marks: where the text is literal, and where it is math.
const literalPlaces = (text) => editor.sourcePlaces(text).filter((p) => p.kind !== 'mark').map((p) => ({ ...p, math: p.kind === 'math' }));
const { LITERAL_ELEMENTS } = editor;
const found = (text) => literalPlaces(text).map(({ from, to }) => text.slice(from, to));

export async function run() {
  assert.equal(typeof editor.sourcePlaces, 'function', 'the editor reads the source once: sourcePlaces');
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
    ['in a line, its closer stands in the paragraph', 'So <code>a\nb</code> it.\n\nC', ['a\nb']],
    ['in a line with no closer, to the end of the line', 'So <code>a\nb\n\nC </code>', ['a']],
    ['its opener over several lines, with > and | in a value', '<code-block\n  #id title="a | b > c">\n<b>\n</code-block>\n\n`y`', ['<b>\n', '`y`']],
    ['an opener that never ends begins nothing', 'We say <code and go on.\n\nNext > `y`', ['`y`']],
    ['a short one holds no literal text by this rule', '<code | x> <b | y>', []],
    ['a code sigil, whole, with a backtick in it', 'A <`a ` <b>`> and `y`', ['<`a ` <b>`>', '`y`']],
    ['a cell as an import writes it, with an empty line', '<``` .cell r |#| x\na\n\nif (x<b) y\n```>\n\n<i | z> `y`', ['<``` .cell r |#| x\na\n\nif (x<b) y\n```>\n', '`y`']],
    ['a fence in a list item, with an empty line', '- ```js\n  x\n\n  y\n  ```\n\nAfter `z`', ['- ```js\n  x\n\n  y\n  ```\n', '`z`']],
    ['a fence in a quotation', '> ```js\n> x\n> ```\n\nAfter `z`', ['> ```js\n> x\n> ```\n', '`z`']],
    ['a stray backtick in each of two list items', '- one ` tick\n- two ` tick <b>', ['` tick', '` tick <b>']],
    ['what is escaped begins nothing; an escaped backslash does not escape', '\\<code> \\\\`a` b', ['`a`']],
    ['what is only named in a comment or in a value begins nothing', '<!-- the <code> ` element -->\n\n<meta title="a <code> ` b">\n</meta>\n\n`y`', ['`y`']],
    ['an empty element neither', '<library src="a.bib" /> <b | y>', []],
    ['#776: a long element that is only named, in backticks or in a block, begins nothing', '`<diagram>` <b | y>\n\n```\n<code>\n```\n\n<b | z>', ['`<diagram>`', '```\n<code>\n```\n']],
    ['an empty text', '', []],
  ]) assert.deepEqual(found(text), literal, what);
  console.log('PASS: editor-literal — backticks, fences and long opaque elements; what has no end yet; what is only named');

  // Math is read as it stands, so nothing begins in it; it is marked as math, as it has no background.
  const math = (text) => literalPlaces(text).filter((p) => p.math).map(({ from, to }) => text.slice(from, to));
  for (const [what, text, places, maths] of [
    ['code by its name', 'So <inline-code>a `b <b | c></inline-code> it, `d`', ['a `b <b | c>', '`d`'], []],
    ['math by its name', 'So <inline-math>a `b <c</inline-math> it, `d`', ['a `b <c', '`d`'], ['a `b <c']],
    ['a display on lines of its own', '<display-math #eqn:x>\na `b\n\n<c\n</display-math>\n`d`', ['a `b\n\n<c\n', '`d`'], ['a `b\n\n<c\n']],
    ['a sigil: its words; its signs are marks (#815)', 'So <$a `b <c$> it, `d`', ['a `b <c', '`d`'], ['a `b <c']],
    ['a display sigil with an empty line', '<$$ #eqn:x | a `b $> c\n\nd $$>\n`d`', [' a `b $> c\n\nd ', '`d`'], [' a `b $> c\n\nd ']],
    ['Markdown\'s math, a run of dollars, as backticks are read (#815)', 'So $a `b <c$ and $$d`$$ it, `e`', ['$a `b <c$', '$$d`$$', '`e`'], ['$a `b <c$', '$$d`$$']],
    ['a dollar with no closer is a word', 'Costs $5 and `e`', ['`e`'], []],
    ['with a bar, to its own >', 'So <math #x | a `b \\> <b> <$ > $> c> it, `d`', [' a `b \\> <b> <$ > $> c', '`d`'], [' a `b \\> <b> <$ > $> c']],
    ['with no end yet, to the end of the line; its sign is a mark', 'So <$a `b\nc `d`', ['a `b', '`d`'], ['a `b']],
    ['with a bar and no end yet', 'So <math | a `b\nc `d`', [' a `b', '`d`'], [' a `b']],
  ]) { assert.deepEqual(found(text), places, what); assert.deepEqual(math(text), maths, `${what}: which of it is math`); }

  // The names and the sigils are the parser's: each that it reads as it stands, the editor does too, whatever is added.
  const word = (name) => /^[a-z]/i.test(name);
  const begins = [...LANGUAGES.keys()].filter((name) => !literalPlaces(word(name) ? `So <${name}>a <b | c></${name}> it` : `So <${name}a <b | c>${name}> it`).length);
  assert.deepEqual(begins, ['table', 'minipage'], 'a tag can begin only in the two that may hold Enscribe\'s own writing');
  console.log('PASS: editor-literal — math is read as it stands and marked as math; the names and the sigils are the parser\'s own');

  assert.deepEqual(LITERAL_ELEMENTS.filter((name) => getContentHandler(name) === 'default'), [], 'each of those elements is opaque to the parser too');

  // The parser's word, on every document of the docs and of both packages' fixtures, imported ones among them: what it
  // takes for code is literal to the editor; its tags and its prose are not. Inside tags too: the render's reading
  // reads a tag's words, and what it reads stands in the file (#524). Code by indentation has no marks to go by, and
  // is left out.
  const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
  const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
  const seen = { code: 0, tags: 0, prose: 0, math: 0 }; const differ = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const places = literalPlaces(text);
    const ask = (what, literal, from, to) => {
      seen[what] += 1;
      const touched = places.filter((p) => p.from < to && p.to > from);
      if (literal ? !touched.some((p) => p.from <= from && p.to >= to) : touched.length) differ.push(`${file.split('/').pop()}: ${what} ${JSON.stringify(text.slice(from, to).slice(0, 50))}`);
    };
    (function walk(node) {
      const from = node.position?.start?.offset; const to = node.position?.end?.offset; const src = from == null ? '' : text.slice(from, to);
      if (node.type === 'enscribeTag') {
        if (getContentHandler(node.tagname).startsWith('math')) {      // math, in every form: no code begins in it
          seen.math += 1;
          if (places.some((p) => p.kind === 'code' && p.from < to && p.to > from)) differ.push(`${file.split('/').pop()}: math ${JSON.stringify(src.slice(0, 50))}`);
        }
        if (src.startsWith('<`')) ask('code', true, from, to);
        else if (/^<[a-z]/i.test(src)) ask('tags', false, from, from + 1);
        if (Array.isArray(node.content)) for (const child of node.content) if (typeof child === 'object') walk(child);
        return;
      }
      if (node.type === 'inlineCode' || (node.type === 'code' && /^[`~]{3}/.test(src))) ask('code', true, from, to);
      else if (node.type === 'text' && src) ask('prose', false, from, to);
      for (const child of node.children ?? []) walk(child);
    })(readAsTheRender(text));
  }
  assert.ok(files.length > 200 && seen.code > 500 && seen.tags > 1000 && seen.prose > 5000 && seen.math > 80, `there is something to compare: ${files.length} documents, ${JSON.stringify(seen)}`);
  assert.deepEqual(differ, [], 'the editor and the parser agree where literal text is');
  console.log(`PASS: editor-literal — on ${files.length} documents, inside tags too, the editor and the parser agree: ${seen.code} pieces of code are literal, ${seen.tags} tags and ${seen.prose} pieces of prose are not; none begins in ${seen.math} pieces of math`);
}
