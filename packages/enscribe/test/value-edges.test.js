// Where a value and a list's item end (notes/specs/shorthand-syntax.md, "Identifiers" and `list_item`;
// escape-rules-spec.md, "Bracketed list items"; #482, reply 29-24).
//
// - An unquoted item of a bracketed list holds no space or line break at its edges: `[ a , b ]` is `a` and `b`,
//   and a list laid out over several lines is the same list, with nothing said. Spaces inside an item are kept,
//   and a line break inside one is a line break in a value (read as a space by the gate, and said).
// - A Windows line ending ends a bare value exactly as a Unix one does: no value holds a carriage return because
//   of how its file was saved.
// - A quoted value keeps every character inside its quotes, a space at its edges included.
//
// Before the fix, the grammar took the spaces and the line break before `,` or `]` into an unquoted item, and the
// carriage return of a Windows line ending into a bare value, so the gate said "The line break in … becomes a
// space." of a value the author never broke, and a picture's `src` ended in a space.
//
// Inputs of my own.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { parse } from '../src/parser/generated/parser.js';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const wrong = [];
const expect = (what, got, want) => {
  if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${what}: ${JSON.stringify(got)}, not ${JSON.stringify(want)}`);
};

/** The opener's attributes as the grammar reads them. */
const attrs = (opener) => {
  const n = parse(opener);
  return { positional: n.positional, kwargs: n.kwargs, id: n.id ?? null };
};

/** A document rendered: its page, and what the run said of line breaks in values. */
function rendered(source) {
  const file = new VFile({ path: 'value-edges.emd', value: source });
  const page = String(buildEnscribePipeline().processSync(file));
  const said = file.messages.filter((m) => m.ruleId === 'line-break-in-value').map((m) => m.reason);
  return { page, said };
}

/** Every tag's attributes in a document, as the parse and the gate leave them. */
function values(source) {
  const out = [];
  (function walk(n) {
    if (n?.type === 'enscribeTag') out.push([n.tagname, n.positional ?? [], n.kwargs ?? {}, n.id ?? null]);
    for (const c of [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])]) walk(c);
  })(liftToCanonicalMdast(source));
  return out;
}

const crlf = (s) => s.replace(/\n/g, '\r\n');

// 1. A list laid out over several lines (reply 29-24, the first case, in a tag of my own).
const overLines = '<aside [a,\n  b\n] | Alpha.>\n';
expect('a list over three lines, its items', attrs(overLines.split(' | ')[0] + '>').positional, [['a', 'b']]);
expect('a list over three lines, said', rendered(overLines).said, []);
expect('a list over three lines, with Windows line endings', attrs(crlf(overLines).split(' | ')[0] + '>').positional, [['a', 'b']]);
expect('a list over three lines, with Windows line endings, said', rendered(crlf(overLines)).said, []);

// 2. Spaces at an item's edges, on one line.
expect('[ a , b ]', attrs('<aside [ a , b ]>').positional, [['a', 'b']]);
expect('[a\t, b\t]', attrs('<aside [a\t, b\t]>').positional, [['a', 'b']]);

// 3. A tag over three lines in a file with Windows line endings (reply 29-24, the second case).
const fig = '<fig src=a.png\n  width=50%\n  #fig-a | A cap.>\n';
expect('a figure over three lines, Windows line endings, its settings', attrs(crlf(fig).split(' | ')[0] + '>'), { positional: [], kwargs: { src: 'a.png', width: '50%' }, id: 'fig-a' });
expect('a figure over three lines, Windows line endings, said', rendered(crlf(fig)).said, []);
expect('a figure over three lines, Windows line endings, the picture', rendered(crlf(fig)).page.match(/<img [^>]*>/)?.[0]?.match(/src="[^"]*"/)?.[0], 'src="a.png"');
expect('a figure, the same tag with Windows and Unix line endings', values(crlf(fig)), values(fig));
expect('a word and an id over two lines, Windows line endings', attrs('<aside x\r\n  #y\r\n  z>'), { positional: ['x', 'z'], kwargs: {}, id: 'y' });

// 4. What an item keeps: spaces inside it, an escaped comma, and a quoted item's every character.
expect('spaces inside an item', attrs('<aside [two words , b]>').positional, [['two words', 'b']]);
expect('an escaped comma, a space after the item', attrs('<aside [@smith2024\\, @jones2024 ]>').positional, [['@smith2024, @jones2024']]);
expect('a quoted item keeps its spaces', attrs('<aside [" a ", b ]>').positional, [[' a ', 'b']]);
expect('a quoted setting keeps its spaces', attrs('<aside k=" a ">').kwargs, { k: ' a ' });

// 4b. What stays as it was: an escaped comma at an item's end, an atref over a Windows line ending, and the lists
// that were never read (an empty list, an empty item) are still not read.
expect('an escaped comma ends an item, then a space', attrs('<aside [a\\, ]>').positional, [['a,']]);
expect('two atrefs over a Windows line ending', parse('<cite @a\r\n  @b>').atRefs, ['a', 'b']);
const notRead = (opener) => { try { parse(opener); return 'read'; } catch { return 'not read'; } };
for (const opener of ['<aside [ ]>', '<aside [a , ]>', '<aside [a, , b]>']) expect(`${opener} is still not a tag`, notRead(opener), 'not read');

// 5. A line break inside an item is a line break in a value, Windows or Unix: read as a space and said once.
for (const [name, source] of [['Unix', '<aside [one\ntwo, z] | Alpha.>\n'], ['Windows', '<aside [one\r\ntwo, z] | Alpha.>\r\n']]) {
  expect(`a line break inside an item (${name}), as read`, attrs(source.split(' | ')[0] + '>').positional, [[name === 'Unix' ? 'one\ntwo' : 'one\r\ntwo', 'z']]);
  expect(`a line break inside an item (${name}), after the gate`, values(source)[0][1], [['one two', 'z']]);
  expect(`a line break inside an item (${name}), said`, rendered(source).said, ['The line break in an item of a list of `<aside>` becomes a space.']);
}

for (const line of wrong) console.error(`  VALUE EDGE: ${line}`);
assert.equal(wrong.length, 0, `value edges: ${wrong.length} disagreement(s) with the rule`);
console.log('PASS: value edges — a list item holds no space or line break at its edges, a Windows line ending ends a bare value as a Unix one does, and a quoted value keeps every character');
