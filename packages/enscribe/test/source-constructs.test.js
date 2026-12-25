// The parts of the source, from the parse (#815; notes/specs/source-constructs.md). The editor colours the source by
// them; the list comes from the reading stage (readSource) and one walk of its tree (sourceConstructs). Every input is
// written for these tests; the rule cases were written for the editor's own reading (editor-marks, #815), checked then
// against the parser by place, and are kept here as inputs. The #796 rows are session 39's titles (reply 26).

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readSourceConstructs, liftToCanonicalMdast } from '../src/interpreter/index.js';
import { isKnownTag } from '../src/interpreter/lib/known-tags.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const constructsOf = (text, strictMode) => readSourceConstructs(text, strictMode ? { strictMode } : {});
const WORDS = new Set(['tag-words', 'tag-code', 'tag-math', 'tag-data', 'tag-language']);

/**
 * A tag's marks, as the editor's grey had them: each tag's whole place less its own words (its opening, and its
 * closer), a tag with no words whole, and an unclosed tag's opening (an error). In the order of the file.
 */
function marks(text) {
  const all = constructsOf(text);
  const out = [];
  for (const c of all) {
    if (c.kind === 'error' && /^(<|\^\{|_\{)/.test(text.slice(c.from, c.to))) { out.push([c.from, c.to]); continue; }
    if (c.kind !== 'tag') continue;
    // Its own words end where its closer begins: the words of a tag inside them end before, and so do the words of a
    // setting that is content, inside its opening.
    const own = all.filter((w) => WORDS.has(w.kind) && w.from >= c.from && w.to <= c.to).sort((a, b) => b.to - a.to || a.from - b.from)[0];
    if (!own) { out.push([c.from, c.to]); continue; }
    if (own.from > c.from) out.push([c.from, own.from]);
    if (c.to > own.to) out.push([own.to, c.to]);
  }
  return out.sort((a, b) => a[0] - b[0]).map(([from, to]) => text.slice(from, to).replace(/\s+$/, ''));
}

/** The parts of each kind, as `kind:text`, in the order of the file. */
const parts = (text, kinds) => constructsOf(text).filter((c) => kinds.has(c.kind)).map((c) => `${c.kind}:${text.slice(c.from, c.to)}`);

export async function run() {
  // ── A tag's marks: its opening and its closer, case by case ──
  for (const [what, text, want] of [
    ['a tag with a bar: its opening to the bar, and its closer', 'A <b .x | bold> word.', ['<b .x |', '>']],
    ['every word of an opening, a plain word and a quoted value with | and > in it among them', '<table #tab:x csv caption="a | b > c" |\nA,B\n>', ['<table #tab:x csv caption="a | b > c" |', '>']],
    ['a flag with a minus, a value without quotation marks', '<fig -numbered src=a.png width=50% | A cup.>', ['<fig -numbered src=a.png width=50% |', '>']],
    ['a link with +download and an address', '<a +download https://x.org/f.emd | get it>', ['<a +download https://x.org/f.emd |', '>']],
    ['an opening over two lines', '<aside #a\n  title="A | B" |\nwords\n>', ['<aside #a\n  title="A | B" |', '>']],
    ['a tag with no bar, and its closer by name', '<b>long *b*</b> end', ['<b>', '</b>']],
    ['an empty tag, whole', 'See <fig src=a.png width=50% /> here.', ['<fig src=a.png width=50% />']],
    ['tags with no closer, whole', '<hr>\n\n<toc>', ['<hr>', '<toc>']],
    ['a section\'s sign and its closer; its words are not marks', '<# Data, as a table #>', ['<#', '#>']],
    ['a deeper section\'s', '<## Sub ##>', ['<##', '##>']],
    ['the signs of math; their words are math, a bar included (#482)', 'E <$ a < b $> and <$$ #eqn:e | x $$>', ['<$', '$>', '<$$', '$$>']],
    ['math by its name, with a bar: a < in it is math', 'So <inline-math | a < b> it', ['<inline-math |', '>']],
    ['a footnote\'s sign, and a tag in its words', 'A note<^ Here, <b | bold>.> end', ['<^', '<b |', '>', '>']],
    ['the shortcuts\' signs and braces', 'x^{2} and H_{2}O', ['^{', '}', '_{', '}']],
    ['a list item\'s markers, each sign', '<-> one\n<*> two\n<li> three', ['<->', '<*>', '<li>']],
    ['a list in the long form: its opening and closing lines, and its items', '<list ordered>\n<-> a\n</list>', ['<list ordered>', '<->', '</list>']],
    ['the long form of code: its opening and closing lines; what it holds is code', '<code-block #c python>\nx = <b | 1>\n</code-block>', ['<code-block #c python>', '</code-block>']],
    ['the long form of math: its opening and closing lines', '<display-math #eqn:x>\na < b\n</display-math>', ['<display-math #eqn:x>', '</display-math>']],
    ['tags in tags, each closer to its own tag', '<b | a <i | b <u | c> d> e>', ['<b |', '<i |', '<u |', '>', '>', '>']],
    ['an escaped > is a word', '<b | a \\> b>', ['<b |', '>']],
    ['a span of code in the words is read whole, its > with it', '<b | in `code > x` here>', ['<b |', '>']],
    ['a < that begins no construct is a word', 'Ratio <b | 1 < 2> and 1 < 2 > 0', ['<b |', '>']],
    ['a tag whose closer is not written yet: its opening', 'Typing <b | still', ['<b |']],
    // What is not a mark of Enscribe.
    ['Markdown\'s marks are Markdown\'s', '# Heading\n\n*a* **b** [x](y)\n\n> q\n\n- one', []],
    ['in Markdown\'s math nothing begins', 'Math $a<b | c>$ and $$d<e>$$.', []],
    ['a dollar with no closer is a word', 'Costs $5 and <b | x>.', ['<b |', '>']],
    ['a code sign is a tag like any other: its signs are marks, what it holds is code', 'Code <`a <b> `> here', ['<`', '`>']],
    ['in backticks and in a fence nothing is a mark', 'A `<b | x>` and\n\n```\n<b | x>\n```', []],
    ['in a comment neither', '<!-- <b | x> --> after', []],
    ['an escaped < begins nothing', 'A \\<b | x> b', []],
    // What the review found (each the parser's reading, by a probe of it).
    ['#810: an opening that ends its line inside a sentence holds the words up to its closer', 'This is the <em>\nimportant</em> point.', ['<em>', '</em>']],
    ['#812: code in its long form in a tag\'s words, closed on its line: a > in it is code', 'Text<note | see <code>a > b</code> here> after.', ['<note |', '<code>', '</code>', '>']],
    ['#812: a tag in backticks is quoted, so two footnotes on a line stay two', 'Text<note | The `<code>` element.> more<note | Close with `</code>`.> end.', ['<note |', '>', '<note |', '>']],
    ['an opening alone on its line ends at a closer that begins a line', '<aside>\nSome words.</aside>\n\nAfter.', ['<aside>']],
    ['in a quotation, a line\'s own > is the quotation\'s', '> A <b | bold\n> words> end', ['<b |', '>']],
    ['an opening over two lines of a quotation', '> A quote <cite @key, p. 3;\n> @other> ends.', ['<cite @key, p. 3;\n> @other>']],
    ['Markdown\'s display math on lines of its own is math, whatever its lines begin with', '$$\nf(x) = a_{0}\n+ a_{1} x\n\n<b | c>\n$$', []],
    ['a \\| in an opening is one with its backslash', '<aside title=a\\|b>\nx\n</aside>', ['<aside title=a\\|b>', '</aside>']],
    ['and the bar is the next one', '<fig alt=a\\|b | caption>', ['<fig alt=a\\|b |', '>']],
    ['in a table\'s cell a | ends the cell, so no tag', '| a | b |\n|---|---|\n| <b | bold> | y |', []],
    ['in a table\'s cell \\| is the bar', '| a | b |\n|---|---|\n| <b \\| bold> | y |', ['<b \\|', '>']],
    ['a backtick in an opening is a word of it', '<fig caption=`x` | y>', ['<fig caption=`x` |', '>']],
    ['a comment begun at the start of a line and not closed yet holds the rest', '<!-- still typing\n<b | x>', []],
    // A heading sign's title, read by the rule of a tag's words to the sign's own closer (#796): the rows of
    // slice-report-heading-title-1.md, section 2.2, as session 39 wrote them (its titles-final.emd).
    ['#796: # The $\\alpha$ test', '# The $\\alpha$ test', []],
    ['#796: <section | The <$\\alpha$> test>', '<section | The <$\\alpha$> test>', ['<section |', '<$', '$>', '>']],
    ['#796: <# The <$\\alpha$> test #>', '<# The <$\\alpha$> test #>', ['<#', '<$', '$>', '#>']],
    ['#796: <# The $\\alpha$ test #>', '<# The $\\alpha$ test #>', ['<#', '#>']],
    ['#796: <# Use <`\\d+`> now #>', '<# Use <`\\d+`> now #>', ['<#', '<`', '`>', '#>']],
    ['#796: <# C\\# and F\\# #>', '<# C\\# and F\\# #>', ['<#', '#>']],
    ['#796: <# Either \\| or #>', '<# Either \\| or #>', ['<#', '#>']],
    ['#796: <# | Left | right #>', '<# | Left | right #>', ['<# |', '#>']],
    ['#796: <# #sec:alpha | The <$\\alpha$> test with an id #>', '<# #sec:alpha | The <$\\alpha$> test with an id #>', ['<# #sec:alpha |', '<$', '$>', '#>']],
    ['#796: <# Why a > b #>', '<# Why a > b #>', ['<#', '#>']],
    ['#796: <# E = mc^{2} #>', '<# E = mc^{2} #>', ['<#', '^{', '}', '#>']],
    ['#796: <# A <b | bold> word #>', '<# A <b | bold> word #>', ['<#', '<b |', '>', '#>']],
    ['#796: <# When <$a > \\beta$> holds #>', '<# When <$a > \\beta$> holds #>', ['<#', '<$', '$>', '#>']],
    ['#796: <# Use <`#>`> now #>', '<# Use <`#>`> now #>', ['<#', '<`', '`>', '#>']],
    ['#796: <# C\\#> and more #>', '<# C\\#> and more #>', ['<#', '#>']],
    ['#796: <# Bound 2^{n > 3} #>', '<# Bound 2^{n > 3} #>', ['<#', '^{', '}', '#>']],
    ['#796: <# The x^{2 term #>', '<# The x^{2 term #>', ['<#', '^{', '#>']],
    ['#796: <# x^{a #> b} #>', '<# x^{a #> b} #>', ['<#', '^{', '#>']],
    ['#796: <# Why a<b holds #>', '<# Why a<b holds #>', ['<#', '<b holds #>']],
    ['#796: <# Why a\\<b holds #>', '<# Why a\\<b holds #>', ['<#', '#>']],
  ]) {
    assert.deepEqual(marks(text), want, what);
  }
  console.log('PASS: source-constructs — 63 cases: each tag\'s opening and closer where the parse puts them');

  // ── Each part by its kind ──
  const OPENING = new Set(['bracket', 'tag-name', 'sign', 'id', 'class', 'flag', 'setting-name', 'setting-value', 'reference-key', 'format-word', 'address', 'bar']);
  for (const [what, text, want] of [
    ['every kind of argument', 'A <fig #fig:cup .wide -numbered src=a.png width=50% | A cup.> here',
      ['bracket:<', 'tag-name:fig', 'id:#fig:cup', 'class:.wide', 'flag:-numbered', 'setting-name:src', 'setting-value:=a.png', 'setting-name:width', 'setting-value:=50%', 'bar:|', 'bracket:>']],
    ['a reference key', 'See <xref @fig:cup>.', ['bracket:<', 'tag-name:xref', 'reference-key:@fig:cup', 'bracket:>']],
    ['a format word, by the vocabulary', '<table csv | a,b>', ['bracket:<', 'tag-name:table', 'format-word:csv', 'bar:|', 'bracket:>']],
    ['an address, by the vocabulary', 'A <a https://x.org | link>.', ['bracket:<', 'tag-name:a', 'address:https://x.org', 'bar:|', 'bracket:>']],
    ['a flag, by the vocabulary', '<list ordered>\n<-> a\n</list>', ['bracket:<', 'tag-name:list', 'flag:ordered', 'bracket:>', 'sign:<->', 'bracket:</', 'tag-name:list', 'bracket:>']],
    ['a positional word the vocabulary does not describe is a format word', 'A <note draft | x>.', ['bracket:<', 'tag-name:note', 'format-word:draft', 'bar:|', 'bracket:>']],
    ['a word a tag lists as a flag, written bare', '<details open | x>', ['bracket:<', 'tag-name:details', 'flag:open', 'bar:|', 'bracket:>']],
    ['a quoted value that is not content, its marks with it', '<fig src="a | b.png" | x>', ['bracket:<', 'tag-name:fig', 'setting-name:src', 'setting-value:="a | b.png"', 'bar:|', 'bracket:>']],
    ['a quoted value that is content: its = and quotes', '<fig caption="A | b" | x>', ['bracket:<', 'tag-name:fig', 'setting-name:caption', 'setting-value:="', 'setting-value:"', 'bar:|', 'bracket:>']],
    ['a self-closing tag', '<fig src=a.png />', ['bracket:<', 'tag-name:fig', 'setting-name:src', 'setting-value:=a.png', 'bracket:/>']],
    ['signs', '<# Title #> and <$ x $> and <^ note> and x^{2}', ['sign:<#', 'sign:#>', 'sign:<$', 'sign:$>', 'sign:<^', 'bracket:>', 'sign:^{', 'sign:}']],
    ['in a table\'s cell the bar is written \\|', '| a |\n|---|\n| <b \\| x> |', ['bracket:<', 'tag-name:b', 'bar:\\|', 'bracket:>']],
  ]) assert.deepEqual(parts(text, OPENING), want, what);

  const MARKDOWN = new Set(['md-mark', 'md-heading', 'md-emphasis', 'md-strong', 'md-strikethrough', 'md-code', 'md-math', 'escape', 'comment']);
  for (const [what, text, want] of [
    ['a heading', '# Head', ['md-mark:#', 'md-heading:Head']],
    ['emphasis, strong, struck through', '*a* **b** ~~c~~', ['md-mark:*', 'md-emphasis:a', 'md-mark:*', 'md-mark:**', 'md-strong:b', 'md-mark:**', 'md-mark:~~', 'md-strikethrough:c', 'md-mark:~~']],
    ['code and math', 'A `c` and $x$', ['md-mark:`', 'md-code:c', 'md-mark:`', 'md-mark:$', 'md-math:x', 'md-mark:$']],
    ['a list and a quotation', '- one\n\n> two', ['md-mark:-', 'md-mark:>']],
    ['an escape and a comment', 'A \\* b <!-- c -->', ['escape:\\*', 'comment:<!-- c -->']],
    ['Markdown\'s marks in a tag\'s words', 'A <b | *x*>', ['md-mark:*', 'md-emphasis:x', 'md-mark:*']],
  ]) assert.deepEqual(parts(text, MARKDOWN), want, what);

  const WORD_KINDS = new Set([...WORDS]);
  for (const [what, text, want] of [
    ['prose', 'A <aside | words>', ['tag-words: words']],
    ['code', 'A <`x = 1`>', ['tag-code:x = 1']],
    ['math', 'A <$ x $>', ['tag-math: x ']],
    ['data', '<table csv | a,b>', ['tag-data: a,b']],
    ['another language', '<diagram mermaid | graph>', ['tag-language: graph']],
  ]) assert.deepEqual(parts(text, WORD_KINDS), want, what);
  console.log('PASS: source-constructs — each part by its kind: arguments by the vocabulary, Markdown\'s marks and words, a tag\'s words by its content');

  // ── Errors and warnings ──
  {
    const kinds = new Set(['error', 'warning']);
    assert.deepEqual(parts('Typing <b | still\n\nNext *x*.', kinds), ['error:<b |'], 'an unclosed tag: its opening is an error');
    assert.ok(parts('Typing <b | still\n\nNext *x*.', new Set(['md-mark'])).includes('md-mark:*'), 'what follows it is read as the page reads it');
    assert.deepEqual(parts('A <bogus | x>', kinds), ['warning:bogus'], 'an unknown tag: its name is a warning');
    assert.deepEqual(parts('A <fig nosuch=1 | x>', kinds), [], 'a setting a known tag does not list: not coloured');
    console.log('PASS: source-constructs — an unclosed tag is an error, an unknown tag a warning, from the vocabulary');
  }

  // ── A document's strictness applies ──
  {
    const text = '<config strict-mode=canonical />\n\n<# like this #>\n';
    assert.deepEqual(parts(text, new Set(['sign'])), [], 'a sign a strict document shows as typed is words');
    console.log('PASS: source-constructs — a strict document\'s signs are words');
  }

  // ── Three levels deep, in a quotation ──
  {
    const text = '> <aside | one\n> <b | two <i | *three*>>>\n';
    const got = constructsOf(text);
    const at = (needle, nth = 0) => { let i = -1; for (let k = 0; k <= nth; k++) i = text.indexOf(needle, i + 1); return i; };
    assert.ok(got.some((c) => c.kind === 'md-mark' && c.from === at('*') && c.to === at('*') + 1), 'the first * of the emphasis three tags down');
    assert.ok(got.some((c) => c.kind === 'md-mark' && c.from === at('*', 1)), 'and the second');
    assert.ok(got.some((c) => c.kind === 'tag-name' && c.from === at('i |')), 'the third tag\'s name, on the quotation\'s second line');
    console.log('PASS: source-constructs — Markdown\'s marks three tags down, on a quotation\'s second line, stand in the file');
  }

  // ── What the review found (hand-over 3): parts the record lost or misplaced ──
  {
    const OPEN = new Set([...OPENING]);
    const markAt = (text, offset) => constructsOf(text).some((c) => c.kind === 'md-mark' && c.from === offset && c.to === offset + 1);
    // A tag that sits in a line of text, opened alone on its line with no closer and with arguments, is the tag with no
    // content (shorthand-syntax.md): the recovery makes it, and it keeps the parts its opening was read with.
    assert.deepEqual(parts('As shown by\n<cite @smith2020>\nthe effect holds.\n', OPEN),
      ['bracket:<', 'tag-name:cite', 'reference-key:@smith2020', 'bracket:>'], 'a tag with no content keeps its opening\'s parts');
    // A quotation's `>` on a later line of a tag stays a mark, the tag closed or left open.
    assert.ok(markAt('> A <b | bold\n> words> end\n', 14), 'the quotation\'s > on a pipe tag\'s second line');
    assert.ok(markAt('> A <b | bold\n> words end\n', 14), 'and on the second line of a tag left open');
    assert.ok(markAt('> <aside #a\n> .wide>\n> x\n> </aside>\n', 12), 'and on the second line of a long form\'s opening');
    // A long form's opening across lines, in a quotation and in a list item: each part where the file has it.
    const opening = ['bracket:<', 'tag-name:aside', 'id:#a', 'class:.wide', 'bracket:>', 'bracket:</', 'tag-name:aside', 'bracket:>'];
    assert.deepEqual(parts('> <aside #a\n> .wide>\n> x\n> </aside>\n', OPEN), opening, 'an opening on two lines of a quotation');
    assert.deepEqual(parts('- <aside #a\n  .wide>\n  x\n  </aside>\n', OPEN), opening, 'an opening on two lines of a list item');
    assert.deepEqual(parts('> <aside #a\n> .wide\n> .x>\n> y\n> </aside>\n', OPEN),
      ['bracket:<', 'tag-name:aside', 'id:#a', 'class:.wide', 'class:.x', 'bracket:>', 'bracket:</', 'tag-name:aside', 'bracket:>'], 'an opening on three lines of a quotation');
    // A fence or a `$$` with no closer yet is code or mathematics to the end of what holds it, as the page reads it.
    const inside = (text, kind, needle) => constructsOf(text).some((c) => c.kind === kind && c.from <= text.indexOf(needle) && c.to >= text.indexOf(needle) + needle.length);
    assert.ok(inside('```js\nlet a = <b>\n', 'md-code', 'let a = <b>'), 'a fence with no closer: what follows it is code');
    assert.ok(inside('$$\nx <b>\n', 'md-math', 'x <b>'), 'a $$ with no closer: what follows it is mathematics');
    // A `<table md>`'s rows are read as the gate reads them, with no indented code; they are the author's own words.
    const rows = '<table md>\n    | a | b |\n    |---|---|\n</table>\n';
    assert.ok(parts(rows, new Set(['md-mark'])).includes('md-mark:|'), 'indented rows of a <table md> are a table\'s rows');
    assert.deepEqual(constructsOf(rows).filter((c) => WORDS.has(c.kind)).map((c) => c.kind), ['tag-words'], 'a <table md>\'s rows are words, not data');
    // A second caption the reading set aside (#676): the page does not show it, but the source holds it as a tag.
    const twice = '<table csv caption="A">\n<caption | Set aside>\nx,y\n</table>\n';
    assert.deepEqual(parts(twice, new Set(['tag-name', 'tag-words'])).filter((p) => /caption|Set aside/.test(p)), ['tag-name:caption', 'tag-words: Set aside'], 'a caption set aside is drawn as a tag');
    console.log('PASS: source-constructs — what the review found: a tag with no content, a quotation\'s > under a tag, an opening across lines in a container, a fence with no closer, a <table md>\'s rows, a caption set aside');
  }

  // ── Inside a setting that is content: a tag's words (reply 34) ──
  {
    const kinds = new Set(['setting-name', 'setting-value', 'tag-words', 'md-mark', 'md-emphasis', 'md-math', 'tag', 'bracket', 'tag-name', 'reference-key', 'bar']);
    const fig = '<fig src=a.png caption="Cost in $\\alpha$ *units*, see <xref @tab:b>" />';
    assert.deepEqual(parts(fig, kinds), [
      'tag:' + fig, 'bracket:<', 'tag-name:fig', 'setting-name:src', 'setting-value:=a.png', 'setting-name:caption', 'setting-value:="',
      'tag-words:Cost in $\\alpha$ *units*, see <xref @tab:b>', 'md-mark:$', 'md-math:\\alpha', 'md-mark:$', 'md-mark:*', 'md-emphasis:units', 'md-mark:*',
      'tag:<xref @tab:b>', 'bracket:<', 'tag-name:xref', 'reference-key:@tab:b', 'bracket:>', 'setting-value:"', 'bracket:/>',
    ], 'a caption setting: its = and quotes as the setting, its words as a tag\'s, a mark a mark, a tag a tag');
    // The same caption written after the bar: the same parts inside.
    const after = '<fig src=a.png | Cost in $\\alpha$ *units*, see <xref @tab:b>>';
    const md = (text) => parts(text, new Set(['md-mark', 'md-emphasis', 'md-math', 'reference-key']));
    assert.deepEqual(md(after), md(fig), 'the same caption after the bar has the same marks inside');
    assert.deepEqual(parts('<theorem name="Bound on $x$" | Text.>', new Set(['setting-value', 'tag-words', 'md-mark', 'md-math'])),
      ['setting-value:="', 'tag-words:Bound on $x$', 'md-mark:$', 'md-math:x', 'md-mark:$', 'setting-value:"', 'tag-words: Text.'], 'a theorem\'s name setting');
    assert.deepEqual(parts('<fig src="C:\\dir\\a.png" | x>', new Set(['setting-value', 'tag-words'])), ['setting-value:="C:\\dir\\a.png"', 'tag-words: x'], 'a setting that is not content: one look for its whole value');
    // Where the file spells a value's quotes otherwise, the parts follow the file (review, 1 and 2): a caption inside a
    // caption, its quotes escaped; a caption in a table's cell, its bar written \|; a tag's > just before an escape.
    const kinds2 = new Set(['setting-value', 'tag-words', 'bar', 'bracket']);
    assert.deepEqual(parts('<fig src=a.png caption="See <fig src=b.png caption=\\"in\\" />" />', new Set(['setting-value', 'tag-words'])),
      ['setting-value:=a.png', 'setting-value:="', 'tag-words:See <fig src=b.png caption=\\"in\\" />', 'setting-value:=b.png', 'setting-value:=\\"', 'tag-words:in', 'setting-value:\\"', 'setting-value:"'], 'a caption inside a caption');
    assert.deepEqual(parts('| h |\n|---|\n| <fig src=a.png caption="A"\\| x> |\n', kinds2),
      ['bracket:<', 'setting-value:=a.png', 'setting-value:="', 'tag-words:A', 'setting-value:"', 'bar:\\|', 'tag-words: x', 'bracket:>'], 'a caption in a table\'s cell, before its bar');
    assert.ok(!parts('<fig src=a.png caption="He wrote \\"<b | yes>\\" twice" />', kinds2).includes('bracket:>\\'), 'a tag\'s > just before an escaped quote is the > alone');
    // An escape in a quoted value is an escape: Enscribe reads that backslash as one (reply 35).
    assert.deepEqual(parts('<fig src=a.png caption="The \\"best\\" cup" | x>', new Set(['escape'])), ['escape:\\"', 'escape:\\"'], 'the escapes in a caption setting');
    assert.deepEqual(parts("<fig src=a.png caption='Smith\\'s \\\\ cup' | x>", new Set(['escape'])), ["escape:\\'", 'escape:\\\\'], 'in single quotes, and a backslash escaped');
    console.log('PASS: source-constructs — inside a setting that is content, a tag\'s words: its marks and tags as anywhere, its = and quotes as the setting, its escapes as escapes');
  }

  // ── An example of Enscribe in a code box (#17): its words are read as a document of their own, so the editor shows
  // them as the page will; a box with no word, or another language's, holds code ──
  {
    const box = '<code-block enscribe>\n<b | bold> and *x*\n</code-block>\n';
    const inside = parts(box, new Set(['tag-words', 'tag-code', 'bracket', 'tag-name', 'md-mark']));
    assert.ok(inside.includes('tag-name:b') && inside.includes('md-mark:*'), `the example's parts are there: ${inside.join(' / ')}`);
    assert.ok(!inside.some((p) => p.startsWith('tag-code:')), 'and its words are not code');
    for (const [what, text] of [['no word', '<code-block>\n<b | bold>\n</code-block>\n'], ['python', '<code-block python>\n<b | bold>\n</code-block>\n']]) {
      const got = parts(text, new Set(['tag-code', 'tag-name']));
      assert.deepEqual(got.filter((p) => p.startsWith('tag-name:')), ['tag-name:code-block', 'tag-name:code-block'], `${what}: only the box's own name`);
      assert.ok(got.some((p) => p.startsWith('tag-code:')), `${what}: its words are code`);
    }
    assert.ok(parts('A line: <code language=emd><b | x></code>.\n', new Set(['tag-name'])).includes('tag-name:b'), 'a one-line <code> marked emd');
    console.log('PASS: source-constructs — an example in a box marked enscribe is read as Enscribe; a box with no word, or another language\'s, holds code');
  }

  // ── An example of Enscribe in a Markdown fence (#17): read where its lines stand, at the top, in a quotation, inside
  // a tag's words, with no closer yet, with Windows line endings; a fence with no word, or another language's, is code ──
  {
    const kinds = new Set(['tag-name', 'md-mark', 'md-emphasis', 'md-code', 'bar']);
    for (const [what, text] of [
      ['at the top', '```enscribe\n<b | bold> and *x*\n```\n'],
      ['a blank first line', '```enscribe\n\n<b | bold> and *x*\n```\n'],
      ['in a quotation', '> ```enscribe\n> A line.\n> <b | bold> and *x*\n> ```\n'],
      ['in a list item', '- An item:\n\n  ```enscribe\n  A line.\n  <b | bold> and *x*\n  ```\n'],
      ['inside a tag\'s words', '<aside | Before.\n\n```enscribe\nA line.\n<b | bold> and *x*\n```\n>\n'],
      ['with no closer yet', 'Before.\n\n```enscribe\n<b | bold> and *x*\n'],
      ['emd', '```emd\n<b | bold> and *x*\n```\n'],
      ['Windows line endings', '```enscribe\r\nA line.\r\n<b | bold> and *x*\r\n```\r\n'],
    ]) {
      const got = parts(text, kinds);
      for (const want of ['tag-name:b', 'bar:|', 'md-mark:*', 'md-emphasis:x']) assert.ok(got.includes(want), `${what}: ${want} is there (${got.join(' / ')})`);
      assert.ok(got.includes('md-mark:```'), `${what}: the fence's mark is a mark (${got.join(' / ')})`);
      assert.ok(!got.some((p) => p.startsWith('md-code:')), `${what}: the example is not code (${got.join(' / ')})`);
    }
    for (const [what, text] of [['no word', '```\n<b | bold>\n```\n'], ['python', '```python\n<b | bold>\n```\n']]) {
      const got = parts(text, kinds);
      assert.ok(got.some((p) => p.startsWith('md-code:') && p.includes('<b | bold>')), `${what}: its code is code (${got.join(' / ')})`);
      assert.ok(!got.includes('tag-name:b'), `${what}: nothing in it is read (${got.join(' / ')})`);
    }
    // A fence's code is its body: from its first line after the opening fence to where its closing fence begins, or to
    // its end. The word after the opening fence names the language and is no code; the body's line endings and blank
    // lines are, so the editor's help that closes a tag stays out of all of it (#881, and its review).
    for (const [what, text, code] of [
      ['a language word', '```python\nx = 1\ny = 2\n```\n', 'x = 1\ny = 2\n'],
      ['no word', '```\nx = 1\n```\n', 'x = 1\n'],
      ['a blank last line', '```html\n<p>hi</p>\n\n```\n', '<p>hi</p>\n\n'],
      ['a body that is one blank line', '```html\n\n```\n', '\n'],
      ['in a quotation', '> ```python\n> x = 1\n> ```\n', 'x = 1\n> '],
      ['in a list item', '- An item:\n\n  ```py\n  x\n  ```\n', 'x\n  '],
      ['with no closer yet', 'Before.\n\n```js\nlet a = 1\n', 'let a = 1\n'],
      ['tildes and settings', '~~~ ruby startline=3\nputs 1\n~~~\n', 'puts 1\n'],
    ]) {
      const got = parts(text, kinds).filter((p) => p.startsWith('md-code:'));
      assert.deepEqual(got, [`md-code:${code}`], `${what}: the code is the fence's body (${got.join(' / ')})`);
    }
    for (const text of ['```python\n```\n', 'Before.\n\n```js\n']) {
      assert.deepEqual(parts(text, kinds).filter((p) => p.startsWith('md-code:')), [], `a fence with no line after its opening holds no code: ${JSON.stringify(text)}`);
    }
    console.log('PASS: source-constructs — a fence\'s code is its body, without the word that names its language (#881)');
    console.log('PASS: source-constructs — an example in a fence marked enscribe is read where its lines stand; a fence with no word, or another language\'s, holds code');
  }

  // ── A fence's language is the gate's: its first line read as the code sign's opener, in any order (#17, review) ──
  {
    for (const text of ['```#ex enscribe\n<b | bold>\n```\n', '```.demo emd\n<b | bold>\n```\n']) {
      assert.ok(parts(text, new Set(['tag-name'])).includes('tag-name:b'), `${JSON.stringify(text)}: read as Enscribe, as the page reads it`);
    }
    console.log('PASS: source-constructs — a fence\'s language is read as the gate reads its first line');
  }

  // ── An example is read as the page reads it, whatever the document's strict mode, each part where it stands ──
  {
    // A strict document reads no Markdown fence, so its second example is a box too.
    const text = '<config strict-mode=sigil />\n\nWords *here*.\n\n<code-block enscribe>\nA *note* and <b | bold>.\n</code-block>\n\n<code-block enscribe>\n> A <i | quote>.\n</code-block>\n';
    for (const strictMode of [undefined, 'sigil']) {
      const got = constructsOf(text, strictMode).filter((c) => ['md-mark', 'md-emphasis', 'tag-name'].includes(c.kind)).map((c) => `${c.kind}:${text.slice(c.from, c.to)}`);
      for (const want of ['md-mark:*', 'md-emphasis:note', 'tag-name:b', 'md-mark:>', 'tag-name:i']) assert.ok(got.includes(want), `strict ${strictMode}: ${want} (${got.join(' / ')})`);
      assert.ok(!got.includes('md-emphasis:here'), `strict ${strictMode}: the document's own Markdown is not read in its strict mode`);
    }
    console.log('PASS: source-constructs — an example is read as the page reads it, as a document of its own, in a strict document too');
  }

  // ── A tag a step reads before the vocabulary is asked is known, and so is list, by its entry (#873) ──
  {
    const kinds = new Set(['warning']);
    assert.deepEqual(parts('Before.\n\n<include src=methods.emd />\n\nAfter.\n', kinds), [], 'include is known');
    assert.deepEqual(parts('<list>\n<li> one\n</list>\n', kinds), [], 'list is known, by its entry in the vocabulary');
    assert.deepEqual(parts('A <bogus | x>.\n', kinds), ['warning:bogus'], 'a tag nothing knows still is not');
    console.log('PASS: source-constructs — include is known by the step that reads it, and list by its entry in the vocabulary');
  }

  // ── A tag is known as the page's run knows it, in its kind of document (#875) ──
  {
    const kinds = new Set(['warning']);
    const warnings = (text, options = {}) => readSourceConstructs(text, options).filter((c) => kinds.has(c.kind)).map((c) => `${c.kind}:${text.slice(c.from, c.to)}`);
    const article = '<meta type=article>\n</meta>\n\n<chapter | A chapter>\n\nWords.\n';
    assert.deepEqual(warnings(article), ['warning:chapter'], 'in an article, <chapter> is a tag Enscribe does not know, as the page says');
    assert.deepEqual(warnings(article.replace('type=article', 'type=book')), [], 'in a book it is a book\'s part');
    assert.deepEqual(warnings('<meta type=article>\n</meta>\n\n<appendix | An appendix>\n'), [], 'an appendix is known in an article too');
    assert.deepEqual(warnings('<meta type=article>\n</meta>\n\n<glossary>\n<term | Otter>\nAn animal.\n</glossary>\n'), [], 'a glossary is a tag of its own in an article');
    // A book's chapter file has no <meta type> of its own: the page reads it as part of the book.
    const chapterFile = '<meta title="One" />\n\n<chapter | Inside>\n';
    assert.deepEqual(warnings(chapterFile), ['warning:chapter'], 'read alone, a file with no type is an article');
    assert.deepEqual(warnings(chapterFile, { documentType: 'book' }), [], 'read as a book\'s chapter, as the page gives it');
    // A book part counts as a book, as the gate reads it (isBookDocType).
    assert.deepEqual(warnings('<meta type=book-part>\n</meta>\n\n<chapter | A chapter>\n'), [], 'in a book part it is a book\'s part');
    // A minipage's box is a document of its own, read in its own kind, as the page's run of the box reads it: in a
    // book, a <chapter> in a box with no <meta type=book> of its own is a tag Enscribe does not know.
    const boxed = '<meta type=book>\n</meta>\n\n<chapter | Outer>\n\nWords.\n\n<minipage>\n<chapter | Inside a box>\n\nBox words.\n</minipage>\n';
    assert.deepEqual(warnings(boxed), ['warning:chapter'], 'the box\'s <chapter> is unknown, the book\'s own is not');
    assert.equal(boxed.lastIndexOf('chapter | Inside'), readSourceConstructs(boxed).find((c) => c.kind === 'warning').from, 'the warning is on the box\'s <chapter>');
    // Asked with no kind, a tag is read as in an article.
    assert.equal(isKnownTag('chapter'), false, 'with no kind, <chapter> is not known');
    assert.equal(isKnownTag('chapter', { isBook: true }), true, 'in a book it is');
    console.log('PASS: source-constructs — a tag is known as the page\'s run knows it, in its kind of document: a book part counts as a book, a box is read in its own kind (#875)');
  }

  // ── A tag's words as the gate reads the tag as written (the second review, hand-over 4) ──
  {
    const kinds = new Set(['flag', 'address', 'format-word']);
    // The gate makes a bare word a flag by the tag's name as written, before a shorthand becomes its host:
    // `<csv …>` has no entry, so its words stay words.
    assert.deepEqual(parts('<csv numbered | a,b>', kinds), ['format-word:numbered'], 'a shorthand\'s word is not its host\'s flag');
    // A sign is a spelling of its element, so its bare flag is a flag, as in the named tag (#554).
    assert.deepEqual(parts('<## listed | U ##>', kinds), parts('<sub-section listed | U>', kinds), 'a heading sign\'s bare flag is marked as the named tag\'s');
    assert.deepEqual(parts('<## listed | U ##>', kinds), ['flag:listed'], '… a flag');
    // A link's first word is where it leads, never a flag (`+download` is the flag).
    assert.deepEqual(parts('A <a download | x>.', kinds), ['address:download'], 'a link\'s first word is its address');
    // The format word is read after the flags are taken out: `numbered` is a flag, `md` the format.
    const rows = '<table numbered md>\n| a |\n|---|\n</table>\n';
    assert.deepEqual(parts(rows, kinds), ['flag:numbered', 'format-word:md'], 'a table\'s flag, then its format word');
    assert.ok(parts(rows, new Set(['md-mark'])).includes('md-mark:|'), 'and its rows are read as Markdown rows');
    console.log('PASS: source-constructs — a tag\'s flags and format word as the gate reads the tag as written');
  }

  // ── #868, part 1: a tag the gate makes from Markdown's emphasis keeps its place ──
  {
    const tree = liftToCanonicalMdast('Some *x* and **y** and ~~z~~.\n');
    const made = [];
    (function walk(n) { if (n.type === 'enscribeTag' && ['i', 'b', 's'].includes(n.tagname)) made.push(n); for (const c of n.children ?? []) walk(c); })(tree);
    assert.deepEqual(made.map((n) => n.position && `${n.position.start.offset}-${n.position.end.offset}`), ['5-8', '13-18', '23-28'], 'each where its Markdown stood');
    console.log('PASS: source-constructs — #868: a tag made from *x*, **y** or ~~z~~ stands where its Markdown stood');
  }

  // ── The check on every stored document, at every depth: each part, cut from the file, is the text of its kind ──
  {
    const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
    const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
    const SIGNS = /^(<#{1,3}|#{1,3}>|<\${1,2}|\${1,2}>|<`{1,3}|`{1,3}>|<\^|<->|<\*>|<li\b[^>]*>|\^\{|_\{|\})$/;
    const TEXT_OF = {
      tag: (s) => /^(<|\^\{|_\{)/.test(s) && /[>}]\s*$/.test(s),
      bracket: (s) => /^(<|>|<\/|\/>)$/.test(s),
      'tag-name': (s) => /^[a-zA-Z][\w-]*$/.test(s),
      sign: (s) => SIGNS.test(s),
      id: (s) => /^#\S+$/.test(s),
      class: (s) => /^\.\S+$/.test(s),
      flag: (s) => /^[+-]?[a-zA-Z][\w-]*$/.test(s),
      'setting-name': (s) => /^[a-zA-Z][\w-]*$/.test(s),
      'setting-value': (s) => s.length > 0,
      'reference-key': (s) => /^@\S+$/.test(s),
      'format-word': (s) => /^[^\s|>]+$/.test(s),
      address: (s) => /^[^\s|>]+$/.test(s),
      bar: (s) => /^\\?\|$/.test(s),
      'md-mark': (s) => /^(\*+|_+|~+|#+|[-*+]|\d+|[.)]|>|\||:?-+:?|:|`+|\$+|=+|\[\^|\[|\]|\[[ xX]\])$/.test(s),
      escape: (s) => /^\\[!-/:-@[-`{-~]$/.test(s),
      comment: (s) => /^<!--/.test(s),
      error: (s) => /^(<|\\|\^|_)/.test(s),
      warning: (s) => /^[a-zA-Z][\w-]*$/.test(s),
    };
    const counts = {};
    const differ = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      const name = file.split('/').slice(-2).join('/');
      for (const c of constructsOf(text)) {
        counts[c.kind] = (counts[c.kind] ?? 0) + 1;
        const check = TEXT_OF[c.kind];
        if (check && !check(text.slice(c.from, c.to))) differ.push(`${name}: ${c.kind} ${JSON.stringify(text.slice(c.from, c.to).slice(0, 40))} at ${c.from}`);
      }
    }
    assert.deepEqual(differ.slice(0, 12), [], `each part is the text of its kind (${differ.length} differ)`);
    for (const kind of Object.keys(TEXT_OF).filter((k) => !['error', 'warning'].includes(k))) assert.ok(counts[kind] > 0, `some ${kind} on the stored documents`);
    console.log(`PASS: source-constructs — ${files.length} stored documents, every depth: each part is the text of its kind: ${Object.entries(counts).sort().map(([k, n]) => `${k} ${n}`).join(', ')}`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => { console.error(err); process.exit(1); });
}
