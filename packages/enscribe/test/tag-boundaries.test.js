// #482 — where a tag, its attributes and its content end.
//
// One section per class fixed by `parser-tag-boundaries`. Each finding's own input is a test,
// beside inputs that were right before the fix and must stay right. Two readers decide a tag's
// extent — the micromark finder (`src/parser/syntax.js`) and the Peggy grammar
// (`grammar/enscribe.peggy`) — so the tests read through the parser (`parse`) and, where the
// fault showed only after recursive content, through the full pipeline (`body`).

import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkEnscribe from '../src/parser/index.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const parse = (src) => unified().use(remarkParse).use(remarkEnscribe).parse(src);
const proc = buildEnscribePipeline({});
const body = (src) => {
  const html = String(proc.processSync(src));
  const m = html.match(/<article-body>([\s\S]*?)<\/article-body>/);
  return (m ? m[1] : html).replace(/\s*\n\s*/g, ' ').trim();
};
const noErrors = (html, what) => {
  assert.ok(!html.includes('<tag-error>'), `${what}: no tag error — ${html}`);
  assert.ok(!html.includes('<parse-error>'), `${what}: no parse error — ${html}`);
};

// ─── C. The edges of a line: a construct's source ends at its closer (U4) ──────────────────
//
// In flow position a closer may be followed by spaces or tabs before the line ending (PG-11).
// That whitespace is not part of the construct, so the grammar never reads it.
{
  // Every close site: named tag, sigil, footnote sigil, same-line long form; a space, a tab, both.
  const lone = [
    ['<b | x>', 'b'],
    ['<# Heading #>', '#'],
    ['<$$ x $$>', '$$'],
    ['<^ a note>', 'note'],
    ['<b>x</b>', 'b'],
  ];
  for (const [tag, tagname] of lone) {
    for (const trail of [' ', '\t', ' \t  ']) {
      const tree = parse(`${tag}${trail}`);
      assert.equal(tree.children.length, 1, `${JSON.stringify(tag + trail)}: one node`);
      const node = tree.children[0];
      assert.equal(node.type, 'enscribeTag', `${JSON.stringify(tag + trail)}: a flow enscribeTag, not ${node.type}`);
      assert.equal(node.tagname, tagname, `${JSON.stringify(tag + trail)}: tagname`);
    }
  }
  console.log('PASS: C — a lone construct with trailing spaces or tabs is the construct, at every close site');
}

{
  // U4 as the register guard met it: a heading title that is one lone tag.
  const html = body('<# <b | x> #>\n\nBody.');
  noErrors(html, 'U4 <# <b | x> #>');
  assert.ok(html.includes('<b>x</b>'), `U4: the title holds the tag — ${html}`);

  // U4 behind R7 (#513): a lone tag with a space before the outer closer.
  const sub = body('The value <i | S><sub | <i | i> >(<i | t>) changes.');
  noErrors(sub, 'U4 behind R7');
  assert.ok(sub.includes('<sub><i>i</i></sub>'), `U4 behind R7: <sub> holds <i> — ${sub}`);

  // The whole-heading form: `<# Heading #>` plus a space was a tag error, not a section.
  const head = body('<# Heading #> \n\nBody.');
  noErrors(head, '<# Heading #> + space');
  assert.ok(/<section id="sec:heading">.*Heading.*<p>Body\.<\/p>/.test(head), `<# Heading #> + space is a section — ${head}`);
  console.log('PASS: C — U4: a lone tag inside a title, behind R7, and a heading with a trailing space');
}

{
  // Right before the fix, and still right: no trailing whitespace; text after the closer.
  const block = parse('<b | x>');
  assert.equal(block.children[0].type, 'enscribeTag', '<b | x> alone is a flow tag');
  const para = parse('<b | x> y');
  assert.equal(para.children[0].type, 'paragraph', '<b | x> y is a paragraph');
  assert.equal(para.children[0].children[0].type, 'enscribeTag', '… holding the tag inline');
  const para2 = parse('<# Heading #> trailing');
  assert.equal(para2.children[0].type, 'paragraph', 'a sigil with text after it is inline');
  const tabThenText = parse('<b | x>\ty');
  assert.equal(tabThenText.children[0].type, 'paragraph', 'whitespace then text after the closer is inline');
  console.log('PASS: C — what was right stays right (no trailing whitespace; text after the closer)');
}

// ─── D. Which `|` separates: an escaped pipe is never the separator (U8) ───────────────────
//
// `\|` in the arguments region is part of the word it stands in, kept as written. So a sigil
// whose only pipes are escaped has no arguments, and its whole body is its content.
{
  const sigil = (src) => parse(src).children.flatMap((n) => (n.type === 'paragraph' ? n.children : [n]))
    .find((n) => n.type === 'enscribeTag');

  // U8: a hash-sigil title holding an escaped pipe keeps its whole title.
  const u8 = body('<# A title with a \\| in it #>\n\nBody.');
  assert.ok(u8.includes('A title with a | in it'), `U8: the whole title — ${u8}`);
  const u8b = body('<## a \\| b ##>\n\nBody.');
  assert.ok(u8b.includes('a | b'), `U8 at depth 2 — ${u8b}`);

  // The escaped pipe in a math sigil, in prose: the body reaches the math as written.
  for (const [src, content] of [
    ['N <$ \\|x\\| $> end.', ' \\|x\\| '],
    ['N <$ a \\| b $> end.', ' a \\| b '],
    ['<$$ \\|x\\| = 1 $$>', ' \\|x\\| = 1 '],
  ]) {
    const node = sigil(src);
    assert.equal(node.content, content, `${src}: the whole body is the content`);
    assert.deepEqual(node.positional, [], `${src}: no arguments`);
  }
  console.log('PASS: D — U8 and the escaped pipe in a math sigil read their whole body');
}

{
  // Right before the fix, and still right.
  const withId = body('<# #s:a | A \\| B #>\n\nBody.');
  assert.ok(withId.includes('id="s:a"') && withId.includes('A | B'), `id, then an escaped pipe in the title — ${withId}`);
  // A math sign takes no settings (#482, ruled 2026-12-24): every bar in it, escaped or not, is the formula's.
  const whole = parse('N <$ #eq:x | \\|x\\| $> end.').children[0].children.find((n) => n.type === 'enscribeTag');
  assert.ok(!whole.id, 'a math sign reads no id');
  assert.equal(whole.content, ' #eq:x | \\|x\\| ', '… its whole body is the formula');
  const word = parse('<$$ align | a = b $$>').children[0];
  assert.deepEqual(word.positional, [], 'a math sign reads no environment word; the word is written in the tag (#543)');
  assert.equal(word.content, ' align | a = b ', '… its whole body is the formula');
  const pipeContent = body('Text <aside | x \\| y> end.');
  assert.ok(pipeContent.includes('x | y'), `an escaped pipe in pipe content — ${pipeContent}`);
  // In a named tag's arguments, the escaped pipe stays in its word; the next bare `|` separates.
  const named = parse('<aside a\\|b | text>').children[0];
  assert.deepEqual(named.positional, ['a\\|b'], 'the escaped pipe is part of the word');
  assert.equal(named.content, ' text', 'the bare pipe separates');
  console.log('PASS: D — what was right stays right (arguments before a bare pipe; pipe content)');
}

// ─── B. One content model for the finder and the grammar ───────────────────────────────────
//
// A tag's pipe content is read by one rule (shorthand-syntax.md, "Closing rules — Short form"):
// `\X` is one unit; an opaque span ($…$, $$…$$, `…`, ``…``) is read whole; a nested math or code
// sigil is read to its mirrored closer; any other `<` + letter / # / ^ / / opens a nested
// construct. And an escape in tag content is read once, by the prose parse of the content (Q4).
{
  const cases = [
    // [what, source, a string the body must hold]
    ['U7: a nested math sigil holding `>`', 'Before.\n\n<aside | Let <$p > 0$> be prime.>\n\nAfter.', '<aside'],
    ['U7: a code span holding `<^ …>`', 'Before.\n\n<aside | The `<^ x>` sigil.>\n\nAfter.', '<code>&#x3C;^ x></code> sigil.'],
    ['U7: a nested code sigil holding `>`', 'Before.\n\n<aside | Run <` a > b `> now.>\n\nAfter.', '<code>a > b</code> now.'],
    ['U7: a nested math sigil holding `<`', 'Before.\n\n<aside | Let <$a<b$> hold.>\n\nAfter.', 'hold.</p>'],
    ['F3: the escape-rules example', 'Before.\n\n<aside | The tag \\<aside\\> text.>\n\nAfter.', 'The tag &#x3C;aside> text.'],
    ['F3: an escaped `<` before a letter', 'Before.\n\n<aside | x \\<y z.>\n\nAfter.', 'x &#x3C;y z.'],
    ['GAP-E-B6: `$x<y$` in pipe content', 'Before.\n\n<abstract | An abstract with $x<y$ math.>\n\nAfter.', 'math.</p>'],
    ['the LaTeX shape: `<i | … <$p > 0$> …>`', 'Before.\n\n<i | Let <$p > 0$> be prime.>\n\nAfter.', 'be prime.</i>'],
    ['the LaTeX shape on a `<li>` line', '<list>\n<li> Let <i | <$a<b$> hold>.\n</list>', 'hold</i>.'],
    ['N1: a footnote sigil nested in pipe content', 'Text <aside | a <^ note> b> end.', 'data-note-id="note-1"'],
    ['N3 (#553): `\\^{2}` and `\\_one\\_` are literal in tag content', 'Text <aside | x\\^{2} and \\_one\\_ and y^{2}> end.', 'x^{2} and _one_ and y<sup>2</sup>'],
    ['N4 (#553): `\\\\` is one backslash, then emphasis', 'Text <aside | a\\\\*b* c> end.', 'a\\<i>b</i> c'],
    ['B12: an escaped tag is text, not a tag', 'Text <aside | the \\<b | x\\> tag> end.', 'the &#x3C;b | x> tag'],
  ];
  for (const [what, src, holds] of cases) {
    const html = body(src);
    noErrors(html, what);
    assert.ok(!html.includes('<aside | '), `${what}: not passed through as raw HTML — ${html}`);
    assert.ok(html.includes(holds), `${what}: holds ${JSON.stringify(holds)} — ${html}`);
  }
  console.log(`PASS: B — every root-B finding reads (${cases.length} inputs)`);
}

{
  // Right before the fix, and still right.
  const keep = [
    ['the spec example `<figure | nested <$ x $>>`', 'Text <aside | nested <$ x $>> end.', null, '<inline-math>'],
    ['`$p > 0$` in pipe content still closes at `>` (#269)', 'Text <aside | Let $p > 0$ hold.> end.', null, '<p>0$ hold.> end.</p>'],
    ['a lone currency `$` stays literal', 'Text <aside | costs $5 and <b | x> > more', null, 'costs $5 and <b>x</b>'],
    ['an escaped pipe in pipe content', 'Text <aside | x \\| y> end.', null, 'x | y'],
    ['a code span keeps its backslashes', 'Text <aside | see `C:\\new\\folder` here> end.', null, '<code>C:\\new\\folder</code>'],
    ['an unknown escape is still flagged', 'Text <aside | C:\\new> end.', 'parse', 'unknown-escape-sequence'],
    ['an escaped brace in a shortcut', 'Text x^{a\\}b} end.', null, '<sup>a}b</sup>'],
    ['a same-line long form nested in pipe content', 'Text <aside | a <b>x</b> c> end.', null, 'a <b>x</b> c'],
  ];
  for (const [what, src, expectError, holds] of keep) {
    const html = body(src);
    if (expectError === 'parse') assert.ok(html.includes('<parse-error>'), `${what}: flagged — ${html}`);
    else noErrors(html, what);
    assert.ok(html.includes(holds), `${what}: holds ${JSON.stringify(holds)} — ${html}`);
  }
  console.log(`PASS: B — what was right stays right (${keep.length} inputs)`);
}

{
  // The finder and the grammar read a tag's content to the same extent. For each content, the
  // tag in `Text <aside | CONTENT> tail.` must come out whole: one enscribeTag (the grammar accepted
  // the finder's span), and the text after it exactly ` tail.` (the finder ended where it should).
  const contents = [
    'plain', 'a \\| b', 'a \\< b', 'a \\> b', 'x \\<y z', 'the \\<b | x\\> tag', 'a\\\\', 'a \\\\<b | x> c',
    '$x<y$', '$$x<y$$', '`a<b`', '``a<b``', 'a $5 and $6', 'a \\$x<y\\$ b c>d',
    '<$p > 0$>', '<$$ a > b $$>', '<` a > b `>', '<``` a > b ```>', '<$a<b$>', '<$ |x| $>',
    '<b | x>', '<b | <i | y>>', '<b | $x<y$>', '<b | <$a>b$>>', 'a <^ n> b', '`<^ x>`', 'a < b',
    '^{a < b}', '^{$a$}', 'x^{2} y_{i}', '<# h #>', 'a <b>x</b> c',
    // A span inside a shortcut's braces is read whole, as anywhere: the shortcut is kept as typed (#799).
    '^{$a<b$}', '_{`a<b`}',
    // Found by the slice's review (a fuzzer over random contents): a nested sigil whose longer
    // closer is missing falls back as the grammar's NestedSigil does, and a `<$` with no closer at
    // all opens a nested construct whose `$` is part of its opener, not the start of a span.
    '<$$ a > b $> c', '<``` a > b `> c', '<$ <i $ > x> y', 'a <``> b', '<$$ x $> <` y ``> z',
  ];
  for (const content of contents) {
    const tree = parse(`Text <aside | ${content}> tail.`);
    const para = tree.children[0];
    assert.equal(para.type, 'paragraph', `${JSON.stringify(content)}: one paragraph`);
    const [lead, tag, tail, ...rest] = para.children;
    assert.equal(lead.value, 'Text ', `${JSON.stringify(content)}: the text before`);
    assert.equal(tag.type, 'enscribeTag', `${JSON.stringify(content)}: the grammar reads the finder's span (${tag.type}: ${tag.error ?? ''})`);
    assert.equal(tag.tagname, 'aside', `${JSON.stringify(content)}: the outer tag`);
    assert.equal(tail?.value, ' tail.', `${JSON.stringify(content)}: the finder ends at the tag's own closer`);
    assert.equal(rest.length, 0, `${JSON.stringify(content)}: nothing after`);
  }
  console.log(`PASS: B — the finder and the grammar agree on where the tag ends (${contents.length} contents)`);
}

// ─── E. A heading sign's body is read by the same rule (#796) ─────────────────────────────────
//
// A title means the same in every notation (shorthand-syntax.md, "Closing rules — Short form"): the body
// of `<# … #>`, `<## … ##>` and `<### … ###>` is read by the content rule above, with the sign's own closer
// in place of the `>`. So a nested math or code sign and a bare span are read whole, backslashes kept; a
// `>` that closes nothing stays a character of the title; a nested sign may hold the closer.
{
  const cases = [
    // [what, source, strings the body must hold]
    ['the issue: a math sign in a title', '<# The <$\\alpha$> test #>\n\nBody.', ['<inline-math>', '</inline-math> test']],
    ['the issue: a bare $…$ in a title', '<# The $\\alpha$ test #>\n\nBody.', ['<inline-math>', '</inline-math> test']],
    ['the issue: a code sign with a backslash', '<# Use <`\\d+`> now #>\n\nBody.', ['<code>\\d+</code> now']],
    ['a code span with a backslash', '<# Use `\\d+` now #>\n\nBody.', ['<code>\\d+</code> now']],
    ['a title with an id', '<# #sec:alpha | The <$\\alpha$> test #>\n\nBody.', ['id="sec:alpha"', '</inline-math> test']],
    ['a sub-section title', '<# Top #>\n\n<## The <$\\beta$> case ##>\n\nBody.', ['</inline-math> case']],
    ['a sub-sub-section title', '<# Top #>\n\n<## Mid ##>\n\n<### Use <`\\w*`> here ###>\n\nBody.', ['<code>\\w*</code> here']],
    ['a code sign holding the closer', '<# Use <`#>`> now #>\n\nBody.', ['<code>#></code> now']],
    ['a math sign holding `>` and a backslash', '<# When <$a > \\beta$> holds #>\n\nBody.', ['</inline-math> holds']],
    ['a title over two lines', '<# The <$\\alpha$>\ntest #>\n\nBody.', ['</inline-math>', 'test']],
    ['an escaped `#` before `>`', '<# C\\#> and more #>\n\nBody.', ['C#> and more']],
  ];
  for (const [what, src, holds] of cases) {
    const html = body(src);
    noErrors(html, what);
    for (const h of holds) assert.ok(html.includes(h), `${what}: holds ${JSON.stringify(h)} — ${html}`);
    assert.ok(html.includes('<p>Body.</p>'), `${what}: the body after the title — ${html}`);
  }
  console.log(`PASS: E — a heading sign reads its title as a named tag reads its content (${cases.length} inputs)`);
}

{
  // Right before the mend, and still right.
  const keep = [
    ['an escaped `#`', '<# C\\# and F\\# #>', null, 'C# and F#'],
    ['an escaped bar', '<# Either \\| or #>', null, 'Either | or'],
    ['a bar after no settings', '<# | Left | right #>', null, 'Left | right'],
    ['a bare `>`', '<# Why a > b #>', null, 'Why a > b'],
    ['a superscript shortcut', '<# E = mc^{2} #>', null, 'mc<sup>2</sup>'],
    ['a nested tag', '<# A <b | bold> word #>', null, '<b>bold</b> word'],
    ['emphasis', '<# A *bold* heading #>', null, '<i>bold</i> heading'],
    ['escaped dollars', '<# Price \\$5 and \\$6 #>', null, 'Price $5 and $6'],
    ['a lone dollar', '<# Costs $5 now #>', null, 'Costs $5 now'],
    ['an unknown escape is still flagged', '<# A \\q title #>', 'parse', 'unknown-escape-sequence'],
    // Found by the branch's review: a `>` in a title's braces is a character, as in the title (and as on main).
    ['a `>` inside a superscript', '<# Bound 2^{n > 3} #>', null, '<sup>n > 3</sup>'],
    ['a `>` inside a subscript', '<# H_{a>b} #>', null, '<sub>a>b</sub>'],
    ['a nested superscript holding `>`', '<# a^{b^{c > d}} #>', null, '<sup>b<sup>c > d</sup></sup>'],
  ];
  for (const [what, src, expectError, holds] of keep) {
    const html = body(`${src}\n\nBody.`);
    if (expectError === 'parse') assert.ok(html.includes('<parse-error>'), `${what}: flagged — ${html}`);
    else noErrors(html, what);
    assert.ok(html.includes(holds), `${what}: holds ${JSON.stringify(holds)} — ${html}`);
  }
  console.log(`PASS: E — what was right in a title stays right (${keep.length} inputs)`);
}

{
  // Found by the branch's review: a `^{` or `_{` left open in a title is an unterminated shortcut in the title, as on
  // main and as in a named tag's content; the sign's closer ends the title, and the section is kept.
  for (const title of ['<# The x^{2 term #>', '<# The _{ token #>', '<## Big O^{n ##>']) {
    const html = body(`<# Top #>\n\n${title}\n\nTwo.`);
    assert.ok(!html.includes('<tag-error>'), `${title}: no tag error — ${html}`);
    assert.ok(html.includes('unterminated-shortcut'), `${title}: the open brace is said, in the title — ${html}`);
    assert.equal((html.match(/<(?:sub-)?section[ >]/g) ?? []).length, 2, `${title}: the section is kept — ${html}`);
    assert.ok(/<\/h[23]>.*<p>Two\.<\/p>/.test(html), `${title}: the next paragraph is its body — ${html}`);
  }
  console.log('PASS: E — an open brace keeps its title');
}

{
  // The finder and the grammar read a heading sign's body to the same extent: alone on its line (flow)
  // and in a line of text, at each level. The tag must come out whole, and what follows exactly as written.
  const contents = [
    'plain', 'a > b', 'a \\> b', 'a \\| b', 'a \\\\', '\\#', 'C\\#> x', '<$p > 0$>', '<$\\alpha$>', '$\\alpha$',
    '$x<y$', '`\\d+`', '<`\\d+`>', '<`#>`>', '<``` #> ```>', '<$$ a #> b $$>', '<b | x>', '<b | x #> y>',
    '<b | <i | y>>', 'a <^ n> b', '<# h #>', '^{a > b}', 'x^{2} y_{i}', 'a < b', 'a <b>x</b> c', '^{$a<b$}', '_{`a<b`}',
    '#sec:a | The <$\\alpha$> test', '| a | b',
    // Found by the branch's review: braces in a title, open or holding `>`; a quoted setting that holds the closer.
    'x^{2 term', '_{ token', '2^{n > 3}', 'a^{b^{c > d}}', '#a key="x #> y" | Title', "It's a | b's",
  ];
  const levels = [['#', '#'], ['##', '##'], ['###', '###']];
  for (const [sigil, tagname] of levels) for (const content of contents) {
    const label = `${JSON.stringify(content)} in <${sigil} … ${sigil}>`;
    const flow = parse(`<${sigil} ${content} ${sigil}>\n\nBody.`);
    assert.equal(flow.children[0]?.type, 'enscribeTag', `${label}: the grammar reads the finder's span (${flow.children[0]?.type}: ${flow.children[0]?.error ?? ''})`);
    assert.equal(flow.children[0].tagname, tagname, `${label}: the heading sign`);
    assert.equal(flow.children[1]?.type, 'paragraph', `${label}: then the body`);
    assert.equal(flow.children[1].children[0]?.value, 'Body.', `${label}: the finder ends at the sign's own closer`);
    const para = parse(`Text <${sigil} ${content} ${sigil}> tail.`).children[0];
    const [lead, tag, tail, ...rest] = para.children;
    assert.equal(lead.value, 'Text ', `${label} in text: the text before`);
    assert.equal(tag.type, 'enscribeTag', `${label} in text: one tag (${tag.type}: ${tag.error ?? ''})`);
    assert.equal(tail?.value, ' tail.', `${label} in text: the finder ends at the sign's own closer`);
    assert.equal(rest.length, 0, `${label} in text: nothing after`);
  }
  // At level two and three, a shorter run before `>` is a character of the title.
  for (const [src, tagname] of [['<## a #> b ##>', '##'], ['<### a ##> b #> c ###>', '###']]) {
    const flow = parse(`${src}\n\nBody.`);
    assert.equal(flow.children[0]?.tagname, tagname, `${src}: one heading sign`);
    assert.equal(flow.children[1]?.children?.[0]?.value, 'Body.', `${src}: ends at its own closer`);
  }
  console.log(`PASS: E — the finder and the grammar agree on where a heading sign ends (${contents.length * levels.length * 2 + 2} readings)`);
}

// ─── F. The long form of a tag that keeps its words as written, in a tag's words (#812) ─────────────────────
//
// shorthand-syntax.md, "Closing rules — Short form": the long form of a tag whose content handler is not `default`
// (code, mathematics, data, …) is read to its own closer as one unit, when that closer is on the opener's line, so a
// `>` in it closes nothing outside it. A backtick that opens no span quotes the tag right after it, so prose about
// tags keeps its meaning. Every input below was written for this test.
{
  const cases = [
    // [what, source, strings the body must hold]
    ['the issue: code holding `> in a footnote', 'Text<note | see <inline-code>a `> b</inline-code> here> after.', ['data-note-id="note-1"', '</sup> after.', '<code>a `> b</code> here']],
    ['code holding > in a footnote', 'Text<note | see <code>a > b</code> here> after.', ['data-note-id="note-1"', '</sup> after.', '<code>a > b</code> here']],
    ['code holding > in a bold', 'Text <b | see <inline-code>x > y</inline-code> here> after.', ['<b>see <code>x > y</code> here</b> after.']],
    ['math holding > in a bold', 'Text <b | let <inline-math>a > b</inline-math> hold> after.', ['</inline-math> hold</b> after.']],
    ['code holding the closer of a heading sign', '<# Use <code>a #> b</code> now #>\n\nBody.', ['<code>a #> b</code> now', '<p>Body.</p>']],
    ['a tag in the code is code, not a tag', 'Text <b | see <code><i | x></code> here> after.', ['<code>&#x3C;i | x></code> here</b> after.']],
    ['code in a bold in a footnote', 'Text<note | see <b | <code>a > b</code>> here> after.', ['</sup> after.', '<b><code>a > b</code></b> here']],
    ['an escaped backtick does not quote', 'Text <b | a \\`<code>x > y</code> b> after.', ['<code>x > y</code> b</b> after.']],
  ];
  // The whole page: a footnote's words stand in the list of notes, after the body.
  const page = (src) => String(proc.processSync(src)).replace(/\s*\n\s*/g, ' ');
  for (const [what, src, holds] of cases) {
    const html = page(src);
    noErrors(html, what);
    for (const h of holds) assert.ok(html.includes(h), `${what}: holds ${JSON.stringify(h)} — ${html}`);
  }

  // Prose about tags, from the review of the first attempt (phone-and-parser, 2026-12-18): a tag written in backticks
  // is quoted, and a long form whose closer is on a later line is not read whole.
  const prose = [
    ['the review\'s crash: a quoted tag in a footnote, then a heading', '# Title\n\nSee <note | the `<math>` tag>.\n\n## Next\n\nBody.',
      ['data-note-id="note-1"', '<h3>Next</h3>', '<p>Body.</p>', 'the <code>&#x3C;math></code> tag']],
    ['prose about a tag in a bold', 'The <b | `<code>`> tag is closed by `</code>`.',
      ['<b><code>&#x3C;code></code></b> tag is closed by <code>&#x3C;/code></code>.']],
    ['prose about a tag in a link', 'Use <a href="#c" | `<code>`> for code. Close with `</code>`.',
      ['<code>&#x3C;code></code></a> for code. Close with <code>&#x3C;/code></code>.']],
    ['two footnotes on one line stay two', 'Text<note | The `<code>` element.> more<note | Close with `</code>`.> end.',
      ['data-note-id="note-1"', 'data-note-id="note-2"', '</sup> end.']],
    ['two footnotes on two lines stay two', 'Text<note | The `<code>` element.>\nmore<note | Close with `</code>`.> end.',
      ['data-note-id="note-1"', 'data-note-id="note-2"', '</sup> end.']],
    // The second review's inputs: two tags in backticks in one sentence, where the backtick before the second one
    // closes a span with the backtick after the first; and other ways of writing a tag in backticks.
    ['two tags in backticks in one footnote', 'See<note | Use `<em>` or `<code>` here.> The `</code>` tag closes it.',
      ['data-note-id="note-1"', '</sup> The <code>&#x3C;/code></code> tag closes it.', '<code>&#x3C;em></code> or <code>&#x3C;code></code> here']],
    ['two tags in backticks, two footnotes', 'Text<note | Use `<b>` or `<code>`.> more<note | Close with `</code>`.> end.',
      ['data-note-id="note-1"', 'data-note-id="note-2"', '</sup> more<sup', '</sup> end.']],
    ['two tags in backticks in a bold', 'Text <b | `<i>`, `<math>`> and `</math>`.',
      ['<b><code>&#x3C;i></code>, <code>&#x3C;math></code></b> and <code>&#x3C;/math></code>.']],
    ['two tags in one pair of backticks', 'Text<note | Write `<pre><code>`.> Close with `</code>`.',
      ['data-note-id="note-1"', '</sup> Close with <code>&#x3C;/code></code>.']],
    ['a tag after words in backticks', 'Text<note | Write `the <code> tag`.> Close with `</code>`.',
      ['data-note-id="note-1"', '</sup> Close with <code>&#x3C;/code></code>.']],
    ['a tag in two backticks', 'Text<note | Write ``<code>``.> Close with `</code>`.',
      ['data-note-id="note-1"', '</sup> Close with <code>&#x3C;/code></code>.']],
    ['a tag in backticks in a superscript', 'Text <b | x^{`<code>`} and `</code>`> tail.',
      ['x<sup><code>&#x3C;code></code></sup> and <code>&#x3C;/code></code></b> tail.']],
  ];
  for (const [what, src, holds] of prose) {
    const html = page(src);
    noErrors(html, what);
    for (const h of holds) assert.ok(html.includes(h), `${what}: holds ${JSON.stringify(h)} — ${html}`);
  }

  // Right before the change, and still right: the sign; a prose tag's long form; code over two lines (not read whole).
  const keep = [
    ['the code sign', 'Text <b | see <`a > b`> here> after.', '<b>see <code>a > b</code> here</b> after.'],
    ['a prose tag in its long form', 'Text <b | see <i>x</i> here> after.', '<b>see <i>x</i> here</b> after.'],
  ];
  for (const [what, src, holds] of keep) {
    const html = body(src);
    noErrors(html, what);
    assert.ok(html.includes(holds), `${what}: holds ${JSON.stringify(holds)} — ${html}`);
  }

  // The finder and the grammar end the outer tag at the same place.
  const contents = [
    '<inline-code>a `> b</inline-code>', '<code>a > b</code>', '<inline-math>a > b</inline-math>', '<code title="t">a>b</code>',
    '<code title="a>b">c > d</code>', '<code>x</code> and <code>y > z</code>', '<code>a <b | x> c</code>', '<b | <code>a > b</code>>',
    '`<code>` x', '`<code>`', 'x `<code>` y', '\\`<code>a > b</code>', '<code lang=js>a > b</code>',
    '<code / >x', '<code\\|x>y', '<diagram mermaid>A --> B</diagram>', '<csv>a,b > c</csv>',
    '`<em>` or `<code>`', '`<pre><code>` x', '`the <code> tag`', '``<code>``', 'x^{`<code>`}', '`a` <code>x > y</code>',
    '<code a\\|b>c</code>', '<minipage>a <b | x> b</minipage>',
  ];
  for (const content of contents) {
    const para = parse(`Text <aside | ${content}> tail.`).children[0];
    const [lead, tag, tail, ...rest] = para.children;
    assert.equal(lead.value, 'Text ', `${JSON.stringify(content)}: the text before`);
    assert.equal(tag.type, 'enscribeTag', `${JSON.stringify(content)}: the grammar reads the finder's span (${tag.type}: ${tag.error ?? ''})`);
    assert.equal(tail?.value, ' tail.', `${JSON.stringify(content)}: the finder ends at the tag's own closer (got ${JSON.stringify(tail?.value)})`);
    assert.equal(rest.length, 0, `${JSON.stringify(content)}: nothing after`);
  }
  // A box's words are the author's own writing, so its long form is not read whole: as on main, the `>` in it ends
  // the footnote. And in a table's cell `\|` is the bar, so a long form whose opener holds it is not read whole.
  {
    const box = body('Text<note | see <minipage>a > b</minipage> here> after.');
    assert.ok(box.includes('</sup> b</minipage> here> after.'), `a box in a footnote is not read whole — ${box}`);
    const cell = body('| a | b |\n|---|---|\n| <^ see <code \\|>a > b</code> here> | d |');
    assert.ok(!cell.includes('<tag-error>') && cell.includes('<td>d</td>'), `a long form with \\| in a cell: the readers agree — ${cell}`);
  }
  // Over a line ending the long form is not read whole: both readers end the outer tag at the code's own `>`.
  for (const content of ['<code>a\nb > c</code>', '<code>a > b\n</code>']) {
    const flow = parse(`<aside | ${content}>\n\nAfter.`);
    const html = body(`<aside | ${content}>\n\nAfter.`);
    assert.ok(flow.children.length >= 1 && html.includes('<p>After.</p>'), `${JSON.stringify(content)}: the document goes on — ${html}`);
  }
  console.log(`PASS: F — the long form of a tag that keeps its words as written, closed on its line, is read whole (${cases.length + prose.length + keep.length} inputs, ${contents.length} agreements)`);
}

// ─── A raw-text tag's pipe content is kept as typed (#482, Q6, ruled 2026-12-11; built with #488) ────
//
// "I think `\` should be literal." The content of `<code | …>`, `<table md | …>`, `<inline-math | …>` is what
// stands between the delimiters, as in the long form: no escape, shortcut or span in it means anything.
{
  const pinned = [
    ['`<code | C:\\\\dir>` keeps both its backslashes', 'Path <code | C:\\\\dir> here.', '<code>C:\\\\dir</code>'],
    ['`<code | a \\| b>` keeps its backslash', 'Use <code | a \\| b> here.', '<code>a \\| b</code>'],
    ['`<code | C:\\temp>`: a backslash before a letter', 'Path <code | C:\\temp> here.', '<code>C:\\temp</code>'],
    ['`<inline-code | C:\\temp>`: the same by its name', 'Path <inline-code | C:\\temp> here.', '<code>C:\\temp</code>'],
    ['`<code | x^{2}>`: a shortcut is text', 'Use <code | x^{2}> here.', '<code>x^{2}</code>'],
    ['`<inline-math | \\frac{1}{2}>` draws a fraction', 'Half <inline-math | \\frac{1}{2}> here.', 'class="mfrac"'],
    ['`<table md | …>`: `\\|` is a pipe in a cell, as in the long form', '<table md |\n| A | B |\n|---|---|\n| a \\| b | c |\n>', '<td>a | b</td>'],
  ];
  // `\>` ends no tag, and keeps its backslash for the embedded language (in TeX, `\>` is a medium space).
  const math = parse('Text <math | a \\> b> end.').children[0].children.find((n) => n.type === 'enscribeTag');
  assert.equal(math.content, ' a \\> b', '`<math | a \\> b>` keeps `\\>` for TeX');
  for (const [what, src, holds] of pinned) {
    const html = body(src);
    noErrors(html, what);
    assert.ok(html.includes(holds), `${what}: holds ${JSON.stringify(holds)} — ${html}`);
  }
  console.log(`PASS: Q6 — a raw-text tag's pipe content is kept as typed (${pinned.length} inputs)`);
}

// ─── Inputs one step away, found by the slice's independent review ────────────────────────
{
  // C: a long-form opener followed by trailing whitespace, then its line ending, is the
  // multi-line form (the whitespace is not part of the construct, as at every closer).
  for (const trail of [' ', '\t', ' \t ']) {
    const html = body(`<aside>${trail}\nBody.\n</aside>\n\nAfter.`);
    noErrors(html, `<aside> + ${JSON.stringify(trail)}`);
    assert.ok(/<aside[^>]*> <p>Body\.<\/p> <\/aside> <p>After\.<\/p>/.test(html), `<aside> + ${JSON.stringify(trail)} holds its body — ${html}`);
  }
  const list = body('<list> \n<li> a\n<li> b\n</list>');
  assert.ok(/<ul> <li>a<\/li> <li>b<\/li> <\/ul>/.test(list), `<list> + space is a list — ${list}`);
  // Still right: a same-line long form whose content starts with a space.
  assert.ok(body('Text <b> x</b> end.').includes('<b>x</b>'), 'same-line long form with a leading space');
  console.log('PASS: review C — a long-form opener with trailing whitespace is the multi-line form');
}

{
  // D: `\\` in the arguments region is an escaped backslash, so the pipe after it separates.
  const b = body('Text <b x\\\\| bold> end.');
  assert.ok(b.includes('<b>bold</b>'), `<b x\\\\| bold> — ${b}`);
  const h = body('<# x\\\\| y #>\n\nBody.');
  assert.ok(/<h2>y<\/h2>/.test(h), `<# x\\\\| y #> has the title y — ${h}`);
  const named = parse('<aside a\\\\\\|b | text>').children[0];
  assert.deepEqual(named.positional, ['a\\\\\\|b'], 'an escaped backslash then an escaped pipe, in one word');
  console.log('PASS: review D — an escaped backslash before a pipe leaves the pipe a separator');
}

{
  // B: a minipage's content is Enscribe source, parsed as prose in its own run, so its escapes are
  // read once, there (not by the grammar as raw text, then again by the sub-document).
  const mp = body('<minipage | a\\\\*b* and x\\^{2} and \\> q>');
  noErrors(mp, 'minipage escapes');
  assert.ok(mp.includes('a\\<i>b</i> and x^{2} and > q'), `minipage: each escape read once — ${mp}`);
  const gt = body('<minipage |\n\\> not a quote\n>');
  assert.ok(!gt.includes('<blockquote>') && gt.includes('> not a quote'), `minipage: \\> at a line start is a bracket — ${gt}`);
  console.log('PASS: review B — a minipage reads its escapes once');
}
