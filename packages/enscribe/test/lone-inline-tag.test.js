// #483 — a tag that sits in a line of text never changes whether a line is a paragraph.
//
// notes/specs/shorthand-syntax.md, "A tag that sits in a line of text": only a blank line starts a
// new paragraph. A line that holds only a tag which sits in a line of text (its vocabulary entry
// declares `source_position: inline`) is paragraph text, as the words in it would be; on the line
// under or over a paragraph's line it continues that paragraph. Every other tag that fills its line
// is a block, as before. The rule is decided where a line is read, so the tree is right from the
// parse: every check reads the lifted tree (`liftToCanonicalMdast`, the parse + recursive content +
// gate) or the rendered body, in every position a line can stand.
//
// Every input was written for #483. Each check is recorded and the file fails at the end, so a run
// shows every check that does not hold.

import { buildEnscribePipeline, liftToCanonicalMdast, INLINE_TAGNAMES } from '../src/interpreter/index.js';
import { canonicalTagname } from '../src/interpreter/plugins/normalize-to-canonical.js';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { enscribeParser } from '../src/parser/index.js';
import { parseInlineCellToMdast } from '../src/interpreter/lib/parse-inline.js';

const L = (...lines) => lines.join('\n') + '\n';
const render = (src) => String(buildEnscribePipeline({ embedResources: false }).processSync(src));
const body = (src) => {
  const html = render(src);
  const m = html.match(/<article-body>([\s\S]*?)<\/article-body>/);
  return (m ? m[1] : html).replace(/\s*\n\s*/g, ' ').trim();
};
const notesOf = (src) => {
  const m = render(src).match(/<note-list[\s\S]*?<\/note-list>/);
  return (m ? m[0] : '').replace(/\s*\n\s*/g, ' ');
};
// The shape of a lifted tree: `p[…]` for a paragraph, `<name>` for a tag (its content in brackets
// when parsed), `"…"` for text, the type otherwise.
const shape = (nodes) => (nodes ?? []).map((n) => {
  if (n.type === 'enscribeTag') return `<${n.tagname}>${Array.isArray(n.content) && n.content.length ? `[${shape(n.content)}]` : ''}`;
  if (n.type === 'paragraph') return `p[${shape(n.children)}]`;
  if (n.type === 'text') return JSON.stringify(n.value);
  return n.children ? `${n.type}[${shape(n.children)}]` : n.type;
}).join(' ');
const lifted = (src) => shape(liftToCanonicalMdast(src).children);

const failures = [];
let passed = 0;
function check(label, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(`${label}\n    ${e.message}`);
  }
}
function equal(got, want, what) {
  if (got !== want) throw new Error(`${what}\n      got:  ${got}\n      want: ${want}`);
}
function ok(cond, what) {
  if (!cond) throw new Error(what);
}

// ─── Every tag that sits in a line, alone between blank lines, is a paragraph ─────────────────

// The set is the vocabulary's (source_position: inline), not a list kept here.
check('the set the parser is handed is the vocabulary\'s', () => {
  ok(INLINE_TAGNAMES.size >= 21, `INLINE_TAGNAMES has ${INLINE_TAGNAMES.size} names`);
  // A display sits in a line of text too, and shows as a block (#482, ruled 2026-12-24).
  for (const t of ['b', 'i', 'a', 'q', 'inline-code', 'inline-math', 'display-math', 'xref', 'cite', 'note']) ok(INLINE_TAGNAMES.has(t), `${t} sits in a line`);
  for (const t of ['aside', 'p', 'code', 'section', 'fig']) ok(!INLINE_TAGNAMES.has(t), `${t} does not`);
});

for (const tagname of INLINE_TAGNAMES) {
  check(`<${tagname} | …> alone between blank lines is a paragraph holding it`, () => {
    const parts = liftToCanonicalMdast(L('Before.', '', `<${tagname} | word>`, '', 'After.')).children;
    equal(parts.map((n) => n.type).join(' '), 'paragraph paragraph paragraph', 'three paragraphs');
    // An alias (`<math>`) is held under the name the gate gives it (`display-math`).
    equal(parts[1].children.map((n) => n.tagname ?? n.type).join(' '), canonicalTagname(tagname), 'the middle paragraph holds the tag alone');
  });
  check(`<${tagname} /> alone on a line is a paragraph holding it`, () => {
    const parts = liftToCanonicalMdast(L(`<${tagname} />`)).children;
    equal(parts.map((n) => n.type).join(' '), 'paragraph', 'one paragraph');
  });
}

const spellings = [
  ['the same-line long form', '<b>Warning.</b>', 'b'],
  ['the same-line long form with arguments', '<em #key .x>Warning.</em>', 'em'],
  ['arguments', '<b type=lead | Warning.>', 'b'],
  ['a link with its text', '<a href=https://example.org | the example site>', 'a'],
  ['the inline code sigil', '<`x = 1`>', 'inline-code'],
  ['the inline code sigil with a language', '<` python | factorial(n) `>', 'inline-code'],
  ['the inline math sigil', '<$ x^2 $>', 'inline-math'],
  ['a cross-reference', '<xref @sec-a />', 'xref'],
  ['a citation', '<cite @knuth84 />', 'cite'],
  ['a note', '<note | A note.>', 'note'],
  ['the footnote sigil', '<^ A note.>', 'note'],
  ['a note across lines', '<note | One line\nand the next.>', 'note'],
  ['a bold across lines', '<b | one\ntwo>', 'b'],
];
for (const [what, line, tagname] of spellings) {
  check(`${what} alone between blank lines is a paragraph: ${JSON.stringify(line)}`, () => {
    const parts = liftToCanonicalMdast(L('Before.', '', line, '', 'After.')).children;
    equal(parts.map((n) => n.type).join(' '), 'paragraph paragraph paragraph', 'three paragraphs');
    equal(parts[1].children.map((n) => n.tagname ?? n.type).join(' '), tagname, 'the middle paragraph holds the tag alone');
  });
}

// The review of the build (findings F3, F4). A sigil whose run is longer than a registered sigil is
// read as the grammar reads it, the longest registered sigil that begins the run: `` <``x``> `` is
// inline code holding `` `x` ``, so it sits in a line. A name is compared as written: the interpreter
// knows `<B>` as no tag (it echoes it), so `<B | …>` is not a tag that sits in a line.
check('a sigil run the grammar reads as inline code alone is a paragraph: <``x``>', () => {
  const parts = liftToCanonicalMdast(L('Before.', '', '<``x``>', '', 'After.')).children;
  equal(parts.map((n) => n.type).join(' '), 'paragraph paragraph paragraph', 'three paragraphs');
  equal(parts[1].children.map((n) => n.tagname ?? n.type).join(' '), 'inline-code', 'the middle paragraph holds the inline code');
});
check('a name in another case is not one of the set: <B | …> and <B>…</B> read as before', () => {
  equal(lifted(L('Words.', '<B | Warning.>')), 'p["Words."] <B>["Warning."]', 'under a paragraph line, the unknown tag stands as a block, as on main');
  equal(lifted(L('<B>Warning.</B>')), '<B>["Warning."]', 'the same-line long form alone');
  equal(lifted(L('Words.', '<Note | A note.>')), 'p["Words."] <Note>["A note."]', 'a note\'s name in another case');
});

check('the page: a bold alone is a paragraph, as its Markdown spelling is', () => {
  equal(body(L('Before.', '', '<b | Warning.>', '', 'After.')), '<p>Before.</p> <p><b>Warning.</b></p> <p>After.</p>', 'tag spelling');
  equal(body(L('Before.', '', '<b | Warning.>', '', 'After.')), body(L('Before.', '', '**Warning.**', '', 'After.')), 'the same page as **Warning.**');
});
check('the page: inline code and inline math alone are paragraphs', () => {
  ok(/^<p><code>x = 1<\/code><\/p>$/.test(body(L('<`x = 1`>'))), `inline code: ${body(L('<`x = 1`>'))}`);
  ok(/^<p><inline-math>/.test(body(L('<$ x $>'))) && /<\/inline-math><\/p>$/.test(body(L('<$ x $>'))), `inline math: ${body(L('<$ x $>'))}`);
});

// ─── Other tags alone on a line stay as they are ──────────────────────────────────────────────

const blocks = [
  ['a box', '<aside | A box.>', /^<aside\b/],
  ['a quotation', '<blockquote | Quoted.>', /^<blockquote\b/],
  ['a display equation', '<$$ x = 1 $$>', /^<display-math\b/],
  ['a heading', '<# A heading #>', /^<section\b/],
  ['a paragraph tag', '<p | Words.>', /^<p>Words\.<\/p>$/],
  ['the HTML-named code tag', '<code | x>', /^<code>x<\/code>$/],
  ['a rule', '<hr />', /^<hr\b/],
];
for (const [what, line, pattern] of blocks) {
  check(`${what} alone on a line stays a block: ${JSON.stringify(line)}`, () => {
    const got = body(L(line));
    ok(pattern.test(got), `body: ${got}`);
  });
}
check('a link written with no text, alone on a line, is the link showing its address (#596; ruled 2026-12-08)', () => {
  equal(body(L('<a https://example.org>')), '<p><a href="https://example.org">https://example.org</a></p>', 'the page');
});
check('the multi-line long form is a paragraph holding the tag, as its one-line spellings are (#596)', () => {
  equal(lifted(L('<b>', 'Warning.', '</b>')), 'p[<b>["Warning."]]', 'the tree');
  equal(body(L('<b>', 'Warning.', '</b>')), '<p><b>Warning.</b></p>', 'the page');
});
check('the parser alone, without the set, reads a lone tag as a block (the vocabulary-free reading)', () => {
  const tree = unified().use(remarkParse).use(enscribeParser()).parse(L('<b | Warning.>'));
  equal(tree.children.map((n) => n.type).join(' '), 'enscribeTag', 'enscribeParser() alone');
});

// ─── Only a blank line starts a new paragraph (the ruling's cases) ────────────────────────────

const LIBRARY = L('<data>', '<library |', '@book{knuth84, author = {Knuth, Donald E.}, title = {The TeXbook}, publisher = {Addison-Wesley}, year = 1984}', '>', '</data>');
check('a sentence that breaks round a citation is one sentence', () => {
  const src = L('This was first shown by', '<cite @knuth84 />', 'and later confirmed by two other groups.', '', LIBRARY);
  const parts = liftToCanonicalMdast(src).children.filter((n) => !(n.type === 'enscribeTag' && n.tagname === 'data'));
  equal(parts.map((n) => n.type).join(' '), 'paragraph', 'one paragraph');
  equal(parts[0].children.map((n) => n.tagname ?? n.type).join(' '), 'text cite text', 'the citation inside the sentence');
  const page = body(src);
  ok(/^<p>\s?This was first shown by <cite[^>]*>.*<\/cite> and later confirmed by two other groups\.\s?<\/p>$/.test(page), `the page: ${page}`);
  ok(!page.includes('cite-error'), `the citation resolves: ${page}`);
});
check('a footnote on the line under its sentence belongs to that sentence', () => {
  const src = L('The result holds for every prime.', '<note | Proved in the appendix.>');
  const parts = liftToCanonicalMdast(src).children;
  equal(parts.map((n) => n.type).join(' '), 'paragraph', 'one paragraph');
  equal(parts[0].children.map((n) => n.tagname ?? n.type).join(' '), 'text note', 'the sentence, then its note');
  ok(/^<p>\s?The result holds for every prime\.\s*<sup id="noteref-1"[^>]*><a href="#note-1">1<\/a><\/sup>\s?<\/p>$/.test(body(src)), `the marker ends the sentence: ${body(src)}`);
  ok(notesOf(src).includes('Proved in the appendix.'), 'the note is listed');
});
check('a footnote after a blank line stands alone: a paragraph holding only its marker', () => {
  const src = L('The result holds for every prime.', '', '<note | Proved in the appendix.>');
  const parts = liftToCanonicalMdast(src).children;
  equal(parts.map((n) => n.type).join(' '), 'paragraph paragraph', 'two paragraphs');
  equal(parts[1].children.map((n) => n.tagname ?? n.type).join(' '), 'note', 'the second holds the note alone');
  ok(/<\/p> <p><sup id="noteref-1"[^>]*><a href="#note-1">1<\/a><\/sup><\/p>$/.test(body(src)), `the page: ${body(src)}`);
});

// ─── Every position a line can stand in ───────────────────────────────────────────────────────

check('the line under a paragraph\'s line continues the paragraph', () => {
  equal(lifted(L('The reactor is stable.', '<b | Do not open the valve.>')), 'p["The reactor is stable.\\n" <b>["Do not open the valve."]]', 'the tree');
});
check('the line over a paragraph\'s line begins the paragraph', () => {
  equal(lifted(L('<b | Warning.>', 'The valve is open.')), 'p[<b>["Warning."] "\\nThe valve is open."]', 'the tree');
});
check('in a block quote', () => {
  equal(lifted(L('> <b | Warning.>')), 'blockquote[p[<b>["Warning."]]]', 'the tree');
  equal(body(L('> <b | Warning.>')), '<blockquote> <p><b>Warning.</b></p> </blockquote>', 'the page');
});
check('a lazy line after a block quote continues the quote\'s paragraph', () => {
  equal(lifted(L('> A quotation.', '<b | Warning.>')), 'blockquote[p["A quotation.\\n" <b>["Warning."]]]', 'the tree');
});
check('in a list item, and as a lazy line after one', () => {
  equal(lifted(L('- <b | Warning.>')), 'list[listItem[p[<b>["Warning."]]]]', 'the item');
  equal(body(L('- <b | Warning.>')), '<ul> <li><b>Warning.</b></li> </ul>', 'a one-paragraph item stays tight on the page');
  equal(lifted(L('- An item.', '<b | Warning.>')), 'list[listItem[p["An item.\\n" <b>["Warning."]]]]', 'the lazy line');
});
check('in a tag\'s content, pipe and long form', () => {
  equal(lifted(L('<aside | <b | Warning.>>')), '<aside>[p[<b>["Warning."]]]', 'pipe');
  equal(lifted(L('<aside>', '<b | Warning.>', '</aside>')), '<aside>[p[<b>["Warning."]]]', 'long form');
  equal(lifted(L('<aside | First.', '', '<b | Warning.>', '', 'Last.>')), '<aside>[p["First."] p[<b>["Warning."]] p["Last."]]', 'among paragraphs');
  equal(lifted(L('Text<note | <b | Warning.>> more.')), 'p["Text" <note>[p[<b>["Warning."]]] " more."]', 'a note\'s content');
});
check('in a mixed content array, behind an error (F26 on #482): one paragraph', () => {
  const b = body(L('Text <u | \\z<b | x>> more.'));
  ok(/^<p>Text <u><parse-error>.*<\/parse-error><b>x<\/b><\/u> more\.<\/p>$/.test(b), `bold: ${b}`);
  const c = body(L('Text <u | \\z<cite @k />> more.'));
  ok(/^<p>Text <u><parse-error>.*<\/parse-error><cite[^>]*>.*<\/cite><\/u> more\.<\/p>$/.test(c), `citation: ${c}`);
});
check('in a data-table cell that reads markup', () => {
  const cell = parseInlineCellToMdast('<b | x>');
  equal(shape(cell), '<b>["x"]', 'the cell\'s inline content');
  ok(/<td><b>x<\/b><\/td>/.test(body(L('<table csv +parse-text>', 'A', '<b | x>', '</table>'))), 'the page');
});
check('in the strict modes', () => {
  for (const mode of ['sigil', 'canonical']) {
    const src = L(`<config strict-mode=${mode} />`, '', '<b | Warning.>', '', 'After.');
    ok(/<p><b>Warning\.<\/b><\/p>/.test(body(src)), `${mode}: ${body(src)}`);
  }
});

// ─── What follows from the rule (design note §5.5, accepted) ──────────────────────────────────

check('over a line ---, a heading\'s title, as a line of words is (until #480 turns Setext off)', () => {
  equal(lifted(L('<b | x>', '---')), '<sub-section>[p[<b>["x"]]]', 'the tag');
  equal(lifted(L('x', '---')), '<sub-section>[p["x"]]', 'a line of words');
});
check('unclosed at the start of a line: the flag and the words it took are one paragraph', () => {
  const b = body(L('Before.', '', '<b | Warning.', '', 'After.'));
  ok(/^<p>Before\.<\/p> <p><tag-error>.*<\/tag-error> Warning\.<\/p> <p>After\.<\/p>$/.test(b), `the page: ${b}`);
});
check('holding blocks, on a line of its own: inside a paragraph in the tree; the page as on main, with the content check\'s mark', () => {
  equal(lifted(L('<b | One.', '', 'Two.>')), 'p[<b>[p["One."] p["Two."]]]', 'the tree');
  // The interpreter lifts a tag that holds blocks out of its paragraph, and the content-model check
  // (#571) marks it where the first thing it may not hold begins: the same page as main's.
  equal(body(L('<b | One.', '', 'Two.>')), '<b><p><tag-error>??tag: &#x3C;b> — holds 2 paragraphs, which it may not hold??</tag-error>One.</p><p>Two.</p></b>', 'the page');
});

// ─── Summary ──────────────────────────────────────────────────────────────────────────────────

if (failures.length) {
  console.log(`FAIL: ${failures.length} of ${failures.length + passed} lone-inline-tag (#483) checks do not hold:`);
  for (const f of failures) console.log(`  ${f}`);
  process.exit(1);
}
console.log(`PASS: ${passed} lone-inline-tag (#483) checks: a tag that sits in a line of text never changes whether a line is a paragraph`);
