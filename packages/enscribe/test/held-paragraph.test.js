// #562 (root A of #482) — a tag holds its paragraph open.
//
// While a tag in a paragraph is open (its content has begun and its closer has not been read), the
// paragraph continues onto the next line whatever that line begins with; where no tag is open, it
// ends where Markdown's paragraph ends. A line that begins with an Enscribe opener is never
// Markdown's HTML block. notes/specs/shorthand-syntax.md, "A tag holds its paragraph open".
//
// Each section's inputs were written for #562. `parse` reads through the parser alone (the outer
// tree, before recursive content); `body` renders through the full pipeline.

import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
// GFM as the parser registers it: remark-gfm's two parts without its second pass over the text, which
// is inline and touches no block (idioms.md, "An address in text is a link").
import { remarkGfmReadOnce as remarkGfm } from '../src/parser/index.js';
import { enscribeParser, MARKDOWN_LINK_CONSTRUCTS } from '../src/parser/index.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const parser = (opts) => unified().use(remarkParse).use(enscribeParser(opts));
const parse = (src, opts) => parser(opts).parse(src);
const render = (src, options = {}) => buildEnscribePipeline({ embedResources: false, ...options }).processSync(src);
const body = (src, options) => {
  const html = String(render(src, options));
  const m = html.match(/<article-body>([\s\S]*?)<\/article-body>/);
  return (m ? m[1] : html).replace(/\s*\n\s*/g, ' ').trim();
};
const notes = (src) => {
  const html = String(render(src));
  const m = html.match(/<note-list[\s\S]*?<\/note-list>/);
  return (m ? m[0] : '').replace(/\s*\n\s*/g, ' ');
};
const noErrors = (html, what) => {
  assert.ok(!html.includes('<tag-error>'), `${what}: no tag error — ${html}`);
  assert.ok(!html.includes('<parse-error>'), `${what}: no parse error — ${html}`);
};
const types = (tree) => tree.children.map((n) => n.type);
const tagsIn = (node) => (node.children ?? []).filter((n) => n.type === 'enscribeTag').map((n) => n.tagname);
const L = (...lines) => lines.join('\n') + '\n';

// ─── A tag that opens inside a paragraph holds it ────────────────────────────────────────
{
  const math = body(L('The energy is <$$', 'E = m c^2,', '$$> where m is the mass.'));
  noErrors(math, 'display math closed at a line start');
  assert.match(math, /^<p>The energy is <display-math>[\s\S]*<\/display-math> where m is the mass\. ?<\/p>$/, `one paragraph — ${math}`);

  assert.equal(body(L('Note <i | first', '> second.')), '<p>Note <i>first</i> second.</p>', 'a `>` that starts a line is the closer');

  // Every line start that can begin a block: the paragraph holds it while the tag is open.
  for (const second of ['$$ two', '> two', '# two', '- two', '```', '***', '1. two', '| two |', '<!-- two -->', 'two']) {
    const tree = parse(L('Start <b | one', second, 'three> end.'));
    assert.deepEqual(types(tree), ['paragraph'], `${JSON.stringify(second)}: one paragraph — ${JSON.stringify(types(tree))}`);
    assert.deepEqual(tagsIn(tree.children[0]), ['b'], `${JSON.stringify(second)}: the paragraph holds the tag`);
  }
  console.log('PASS: a tag open at a line end holds its paragraph over every line that could start a block');
}

// ─── … on any line of the paragraph, not only its first ──────────────────────────────────
//
// Asked about the next line, GFM's table reads that line as a possible table head and waits for
// the line after it, during which the document decides that line's containers. A line that ends
// inside a tag is asked about only by the constructs keyed on its first character.
{
  for (const third of ['> two> end.', '- two> end.', '1. two> end.', '$$ two> end.']) {
    const tree = parse(L('Plain line.', 'Start <b | one', third, 'four> end.'));
    assert.deepEqual(types(tree), ['paragraph'], `a tag opened on line 2, then ${JSON.stringify(third)}: one paragraph — ${JSON.stringify(types(tree))}`);
    assert.deepEqual(tagsIn(tree.children[0]), ['b'], `${JSON.stringify(third)}: the paragraph holds the tag`);
  }
  assert.deepEqual(types(parse(L('Plain line.', 'Middle line.', 'Start <b | one', '> two> end.'))), ['paragraph'], 'opened on line 3');
  // With no tag open, a table head on the next line still interrupts the paragraph, as in Markdown.
  assert.deepEqual(types(parse(L('Plain line.', '| A | B |', '|---|---|', '| 1 | 2 |'))), ['paragraph', 'table'], 'a table after a paragraph line');
  // A line that would end inside a tag is still asked whether it heads a table: a row is cut at
  // its pipes before any tag in it is read (#478), so with a delimiter row after it, it does.
  assert.deepEqual(types(parse(L('Plain line.', 'Start <b | one', '|---|---|', '| 1 | 2 |'))), ['paragraph', 'table'], 'a table head with a `<` in it, after a paragraph line');
  console.log('PASS: a tag opened on a later line holds the paragraph too; a table head still interrupts where no tag is open');
}

// ─── Where no tag is open, the paragraph is Markdown's ──────────────────────────────────
{
  for (const [src, want] of [
    [L('Closed <b | one> here.', '> a quote'), ['paragraph', 'blockquote']],
    [L('Closed <b | one> here.', '# A heading'), ['paragraph', 'heading']],
    [L('A line.', '<aside | x>'), ['paragraph', 'enscribeTag']],       // a whole-line tag still interrupts
    [L('A line.', '<!-- hidden -->'), ['paragraph', 'html']],          // not an Enscribe opener
    [L('If x<y then', '> a quote'), ['paragraph', 'blockquote']],      // an attribute section is not content
    [L('Text <figure src=a', '> a quote'), ['paragraph', 'blockquote']],
  ]) {
    assert.deepEqual(types(parse(src)), want, `${JSON.stringify(src)}`);
  }
  console.log('PASS: with no tag open, the paragraph ends where Markdown\'s does; an attribute section holds nothing');
}

// ─── A line that begins with an Enscribe opener is never Markdown's HTML block ──────────
{
  for (const [src, tagname, rest] of [
    ['<aside | Kilo lima.> mike november', 'aside', ' mike november'],
    ['<aside | Sum 2 > 1 holds.>', 'aside', ' 1 holds.>'],
    ['<figure | 3 > 2>', 'figure', ' 2>'],
    ['<b | 3 > 2>', 'b', ' 2>'],
  ]) {
    const file = render(src + '\n');
    assert.ok(!file.messages.some((m) => m.ruleId === 'raw-html-passthrough'), `${src}: not raw HTML`);
    const tree = parse(src + '\n');
    assert.deepEqual(types(tree), ['paragraph'], `${src}: a paragraph`);
    const [tag, text] = tree.children[0].children;
    assert.equal(tag.tagname, tagname, `${src}: the paragraph holds the tag`);
    assert.equal(text.value, rest, `${src}: then its text`);
  }
  // As the continuation of a paragraph.
  const cont = parse(L('A line.', '<aside | x> trailing'));
  assert.deepEqual(types(cont), ['paragraph'], 'a tag line with text after its closer continues the paragraph');
  assert.ok(!render(L('A line.', '<aside | x> trailing')).messages.some((m) => m.ruleId === 'raw-html-passthrough'), 'not raw HTML');

  // A labelled display equation, as `enscribe import` writes it: the label stays text, the next
  // paragraph stays a paragraph.
  const eq = body(L('<$$', 'p = q', '$$> {#eq-two}', '', 'Next paragraph.'));
  noErrors(eq, 'labelled equation');
  assert.match(eq, /^<p> ?<display-math>[\s\S]*<\/display-math> \{#eq-two\} ?<\/p> <p>Next paragraph\.<\/p>$/, `labelled equation — ${eq}`);
  console.log('PASS: a line that begins with an Enscribe opener is Enscribe\'s, at a paragraph\'s start and inside one');
}

// ─── An open tag crosses a blank line, in every position ─────────────────────────────────
{
  const two = L('A remark.<note | Opening sentence.', '', 'Closing sentence.> Then more.');
  assert.deepEqual(types(parse(two)), ['paragraph'], 'one paragraph');
  const b = body(two);
  noErrors(b, 'two-paragraph note');
  assert.match(b, /^<p>A remark\.<sup[^>]*>.*<\/sup> Then more\.<\/p>$/, `the body paragraph keeps its text — ${b}`);
  const n = notes(two);
  assert.match(n, /<p><sup>1<\/sup> Opening sentence\.<\/p> <p>Closing sentence\. <a [^>]*>↩<\/a><\/p>/, `the note holds both paragraphs, its number in the first and its arrow in the last (#816) — ${n}`);

  const three = notes(L('Claim.<note | One.', '', 'Two.', '', 'Three.> After.'));
  assert.match(three, /<p><sup>1<\/sup> One\.<\/p> <p>Two\.<\/p> <p>Three\. <a [^>]*>↩<\/a><\/p>/, `three paragraphs — ${three}`);

  assert.deepEqual(types(parse(L('<b | one', '', 'two> end.'))), ['paragraph'], 'at a line start too');
  console.log('PASS: an open tag crosses blank lines, at text position and at a line start');
}

// ─── What is inside an open tag is its content ───────────────────────────────────────────
{
  const n = notes(L('Text<note | see', '$$', 'x = 1', '$$', 'done.> more.'));
  assert.match(n, /<display-math>/, `a display equation inside a note is the note's — ${n}`);
  const code = body(L('Text <` code', '# not a heading', '`> more.'));
  assert.ok(code.includes('# not a heading') && !code.includes('<h2'), `an opaque tag keeps the line verbatim — ${code}`);
  assert.equal(body(L('The value <i | S><sub | <i | i>', '>(<i | t>) changes.')),
    '<p>The value <i>S</i><sub><i>i</i></sub>(<i>t</i>) changes.</p>', 'a closer that starts a line (the R7 shape)');
  console.log('PASS: inside an open tag, a block-starting line is content; a `>` at a line start is the closer');
}

// ─── The footnote sigil crosses a line ending as <note | …> does ─────────────────────────
{
  const n = notes(L('Text <^ a note', 'continues.> more.'));
  assert.match(n, /a note\s+continues\./, `the footnote holds both lines — ${n}`);
  assert.ok(!body(L('Text <^ a note', 'continues.> more.')).includes('&#x3C;^'), 'not literal text');
  console.log('PASS: <^ …> crosses a line ending inside a paragraph');
}

// ─── Containers end first ────────────────────────────────────────────────────────────────
{
  const cases = [
    [L('> Start <b | one', '> two> end.'), ['blockquote'], 'a prefixed line'],
    [L('> Start <b | one', 'two> end.'), ['blockquote'], 'a lazy line'],
    [L('> Start <b | one', '>', '> two> end.'), ['blockquote'], 'the quote\'s own blank line is held'],
    [L('> Start <b | one', '', 'two> end.'), ['blockquote', 'paragraph'], 'a blank line without `>` ends the quote'],
    [L('- Start <b | one', '', '  two> end.'), ['list'], 'a blank line that continues the item is held'],
    [L('- Start <b | one', '- two> end.'), ['list'], 'a new item ends the old one'],
  ];
  for (const [src, want, what] of cases) assert.deepEqual(types(parse(src)), want, `${what}: ${JSON.stringify(src)}`);
  const quote = parse(L('> Start <b | one', '> > two> end.'));
  assert.deepEqual(types(quote.children[0]), ['paragraph'], 'no nested quote while the tag is open: the `>` closes it');
  const items = parse(L('- Start <b | one', '- two> end.')).children[0].children;
  assert.equal(items.length, 2, 'two items');
  // A line that does not continue the container after a blank line ends it: laziness is for a
  // paragraph's own continuation lines, not for lines after a blank one.
  for (const [src, want] of [
    [L('- a <b | x', '', 'Para one.', '', '# Heading'), ['list', 'paragraph', 'heading']],
    [L('- a <b | x', '', 'two> end.'), ['list', 'paragraph']],
    [L('> a <b | x', '>', 'Para one.'), ['blockquote', 'paragraph']],
  ]) assert.deepEqual(types(parse(src)), want, `after a blank line, a line outside the container: ${JSON.stringify(src)}`);
  // A line of spaces or tabs is a blank line, as in Markdown.
  for (const [src, want] of [
    [L('> a <b | x', '   ', 'Para one.'), ['blockquote', 'paragraph']],
    [L('> a <b | x', '\t', 'Para one.'), ['blockquote', 'paragraph']],
    [L('> a <b | x', '>   ', 'Para one.'), ['blockquote', 'paragraph']],
    [L('- a <b | x', '     ', 'Para one.'), ['list', 'paragraph']],
    [L('1. a <b | x', '      ', 'Para one.'), ['list', 'paragraph']],
  ]) assert.deepEqual(types(parse(src)), want, `a whitespace-only line is blank: ${JSON.stringify(src)}`);
  console.log('PASS: a paragraph does not outlive its block quote or list item');
}

// ─── Blank lines at the end of the document ──────────────────────────────────────────────
{
  for (const src of [L('Text <b | one', 'two', ''), L('Text <b | one', '', '', ''), 'Text <b | one\n\n']) {
    const tree = parse(src);
    assert.deepEqual(types(tree), ['paragraph'], `${JSON.stringify(src)}: one paragraph, no trailing blank lines in it`);
  }
  // Lines of spaces or tabs at the end are blank lines too.
  const spaced = parse('A <b | x\n   \n\n\t\n');
  assert.deepEqual([types(spaced), spaced.children[0].position.end.line], [['paragraph'], 1], 'the paragraph ends on line 1, before the whitespace-only lines');
  console.log('PASS: a held paragraph ends before the blank lines at the end of the document');
}

// ─── Markdown tables read their own rows ─────────────────────────────────────────────────
//
// A row is cut at its pipes before any tag in it is read (#478). Where a line would end inside a
// tag, the table is still asked whether that line heads a table; the next line's block quotes and
// list items are held meanwhile, so the answer cannot cut an open tag.
{
  assert.deepEqual(types(parse(L('| A | B |', '|---|---|', '| 1 | <b | 2 |'))), ['table'], 'a body row with a tag open at its end stays a row (#478)');
  assert.deepEqual(types(parse(L('| A | <b | B |', '|---|---|---|', '| 1 | 2 | 3 |'))), ['table'], 'a head row cut at its pipes: a table');
  assert.deepEqual(types(parse(L('| A | <b | B |', '|---|---|', '| 1 | 2 |'))), ['paragraph'], 'a head row whose cells do not match its delimiter row is no table, as in Markdown');
  assert.deepEqual(types(parse(L('| T<Tc | phase |', '|---|---|', '| 1 | solid |'))), ['table'], 'a comparison in a head cell: a table');
  assert.deepEqual(types(parse(L('Plain line.', '| T<Tc | phase |', '|---|---|', '| 1 | solid |'))), ['paragraph', 'table'], '…after a paragraph line too');
  assert.deepEqual(types(parse(L('See the counts for n<m', '| n | m |', '|---|---|', '| 1 | 2 |', '', 'After.'))), ['paragraph', 'table', 'paragraph'],
    'an attribute section at a line end holds nothing: the table after it is a table');
  // A head row that begins with a tag is asked of the table too, as in Markdown.
  assert.deepEqual(types(parse(L('<b>Name</b> | Value', '--- | ---', 'x | 1'))), ['table'], 'a head row that begins with a tag: a table');
  assert.deepEqual(types(parse(L('<$x$> | y', '--- | ---', 'a | b'))), ['table'], '…a sigil');
  assert.deepEqual(types(parse(L('Some text.', '<b>Name</b> | Value', '--- | ---', 'x | 1'))), ['paragraph', 'table'], '…after a paragraph line');
  const quoted = parse(L('> <b>N</b> | V', '> --- | ---', '> x | 1'));
  assert.deepEqual([types(quoted), types(quoted.children[0])], [['blockquote'], ['table']], '…in a block quote');
  assert.deepEqual(types(parse(L('| A | B |', '|---|---|', '<b | x> | y |'))), ['table'], 'a body row that begins with a tag is a row, as in Markdown');
  // While the table decides, the line after is held: a list marker there is paragraph text.
  assert.deepEqual(types(parse(L('| A | <b | B |', '- item', 'more>'))), ['paragraph'], 'a possible head row, then a list line: one paragraph');
  assert.deepEqual(types(parse(L('Plain line.', '| A | <b | B |', '- item', 'more>'))), ['paragraph'], '…after a paragraph line too');
  console.log('PASS: a table reads its own rows, its head included; the next line\'s containers are held while it decides');
}

// ─── The strict modes ────────────────────────────────────────────────────────────────────
{
  for (const strictMode of ['sigil', 'canonical']) {
    const file = render('<aside | Kilo lima.> mike november\n', { strictMode });
    assert.ok(!file.messages.some((m) => m.ruleId === 'raw-html-passthrough'), `${strictMode}: an A2 line is not raw HTML`);
  }
  // In canonical mode the sigils are not openers: `<$` at a line start is not Enscribe's.
  const canonical = parse('<$$ a $$> b\n', { markdown: false, sigils: false });
  assert.deepEqual(types(canonical), ['paragraph'], 'canonical: a paragraph');
  assert.deepEqual(tagsIn(canonical.children[0]), [], 'canonical: no tag read');
  console.log('PASS: the strict modes: an opener line is Enscribe\'s; canonical has no sigil openers');
}

// ─── A link definition line is paragraph text ────────────────────────────────────────────
//
// Markdown's link syntax is not read (shorthand-syntax.md, "Markdown links and images are not read"),
// definition lines included: `[x]: url` is a line of words, and a `<` in it starts a tag as it does
// everywhere (ruled 2026-12-08).
{
  assert.deepEqual(types(parse(L('[x]: https://e.com', '', 'See [x].'))), ['paragraph', 'paragraph'], 'a definition line is a paragraph');
  const quoted = parse(L('[x]: https://e.com "a <b | c"', '> quote'));
  assert.deepEqual(types(quoted), ['paragraph'], `a <b | in the line opens a tag, which holds the paragraph — ${JSON.stringify(types(quoted))}`);
  assert.deepEqual(tagsIn(quoted.children[0]), ['b'], 'the tag is read');
  console.log('PASS: a link definition line is paragraph text, and a `<` in it starts a tag');
}

// ─── A paragraph that opens with a link definition line ──────────────────────────────────
//
// The line is the paragraph's first line of words, so a tag after it holds the one paragraph.
{
  const behind = parse(L('[x]: https://example.com', 'Start <b | one', '> two> end.'));
  assert.deepEqual(types(behind), ['paragraph'], `one paragraph — ${JSON.stringify(types(behind))}`);
  assert.deepEqual(tagsIn(behind.children[0]), ['b'], 'the tag is read in it');
  console.log('PASS: a definition line and the line after it are one paragraph');
}

// ─── The paragraph is Markdown's own wherever no Enscribe opener is involved ─────────────
//
// The held paragraph restates Markdown's paragraph continuation (micromark's content construct
// does not export it). Wherever no Enscribe construct can start, the two must read every input
// into the same blocks: the block structure from Enscribe's parser equals the one from
// remark-math + remark-gfm alone, with Markdown's link syntax off as in Enscribe's reading
// (MARKDOWN_LINK_CONSTRUCTS). Only blocks are compared — what is inside a paragraph or a
// heading is the inline step's, which this does not touch. (This cannot be red first: before
// #562, Enscribe used Markdown's paragraph itself.)
{
  const noLinkSyntax = function () { (this.data().micromarkExtensions ??= []).push({ disable: { null: [...MARKDOWN_LINK_CONSTRUCTS] } }); };
  const markdownOnly = unified().use(remarkParse).use(remarkMath).use(remarkGfm).use(noLinkSyntax);
  const LEAF = new Set(['paragraph', 'heading', 'tableCell']);
  const shape = (node) => {
    const out = { type: node.type };
    if (['code', 'math', 'html'].includes(node.type)) out.value = node.value;
    if (node.depth) out.depth = node.depth;
    if (node.ordered != null) out.ordered = node.ordered;
    if (node.children && !LEAF.has(node.type)) out.children = node.children.map(shape);
    return out;
  };
  const inputs = [
    'a\nb', 'a\n\nb', 'a\n# h', 'a\n   # h', 'a\n    # h', 'a\n===', 'a\n---', 'a\n***',
    'a\n```\ncode\n```', 'a\n    code', 'a\n> q', 'a\n- item', 'a\n1. item', 'a\n2. item', 'a\n-',
    'a\n$$\nx\n$$', 'a\n| h |\n|---|', '| h |\n|---|\n| c |', '> a\nb', '> a\n\nb', '- a\nb',
    '- a\n\n  b', '[x]: http://e.com\ntext', 'a\n<!-- c -->', 'a\n</div>', 'a < b\n> q', 'x <- y\n# h',
    'a  \nb', 'a\\\nb', 'a\n\t# h', '> a\n> b\nc', '1. a\nb\n2. c', 'a\n\n\n', '\n\na',
  ];
  for (const src of inputs) {
    assert.deepEqual(shape(parse(src)), shape(markdownOnly.parse(src)), `the same block structure: ${JSON.stringify(src)}`);
  }
  console.log(`PASS: with no Enscribe opener, the paragraph reads ${inputs.length} inputs as Markdown's does`);
}
