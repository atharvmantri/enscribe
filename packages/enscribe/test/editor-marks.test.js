// #815: in the editor, every mark of Enscribe is one grey, in every form (notes/specs/delivery-modes.md §"One control",
// "In the source …"). One reading of the source says where the marks are, where literal text is and where math is
// (`sourcePlaces`). Here: the rule, case by case; and the parser's word on every stored document, which is the
// acceptance (reply 15: "no document is taken out of it"). What it looks like is a real browser's to say
// (packages/cli/test/editor-marks.test.js).

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as editor from '../src/shell/editor-codemirror.js';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { VERBATIM_KINDS } from '../src/core/dsl-registry.js';
import { SIGIL_TO_TAGNAME } from '../src/core/tagname-sigil-map.js';
import { SAVE_STATUS } from '../src/master-document/live-edit-view.js';

const HERE = dirname(fileURLToPath(import.meta.url));

export async function run() {
  assert.equal(typeof editor.sourcePlaces, 'function', 'the editor reads the source once: sourcePlaces');
  const marks = (text) => editor.sourcePlaces(text).filter((p) => p.kind === 'mark').map(({ from, to }) => text.slice(from, to));

  // ── The parser's word, on every stored document ───────────────────────────────────────────────────
  // A tag's marks are its source less its words: its opening (`<`, its name or sign, its arguments as written, its bar,
  // which a table's cell writes `\|`) and its closer; an unclosed tag's opening, its words going on as words. Its words
  // are read again as the parser reads them again, from its content (a long form's without the indentation its lines
  // share), unless they are code or math; each character is placed back in the source by lining up the characters
  // that are not white space. A code sigil is code, its signs with it. Compared: every character that is not white space.
  const proc = buildEnscribePipeline({});
  // A tag's words are read again with no code by indentation, as the engine's inner reading does (interpreter/index.js,
  // `disableCodeIndented`: an indented body re-parses its inner constructs).
  const inner = buildEnscribePipeline({}).use(function () { (this.data().micromarkExtensions ??= []).push({ disable: { null: ['codeIndented'] } }); });
  const signOf = (tagname) => (Object.hasOwn(SIGIL_TO_TAGNAME, tagname) ? tagname : null);
  const lineUp = (content, raw) => {                    // where each character of `content` stands in `raw`, or null
    const at = []; let j = 0;
    for (const c of content) {
      if (/\s/.test(c)) { at.push(-1); continue; }
      while (j < raw.length && raw[j] !== c) j++;
      if (j >= raw.length) return null;
      at.push(j++);
    }
    return at;
  };
  const parserMarks = (words, place, into, odd, reader = proc) => {   // place(i): where words[i] stands in the document, or -1
    (function walk(node) {
      if ((node.type === 'enscribeTag' || node.type === 'enscribeTagError') && node.position) {
        const start = node.position.start.offset; const end = node.position.end.offset;
        const src = words.slice(start, end);
        const mark = (from, to) => { for (let i = from; i < to; i++) if (/\S/.test(words[i]) && place(i) !== -1) into.add(place(i)); };
        if (src.startsWith('<`')) return;                                       // code, signs and all
        if (node.form === 'item-marker') { const m = /^<(?:-|\*|li\b[^>]*)>/.exec(src); if (m) mark(start, start + m[0].length); return; }
        const sign = signOf(node.tagname);
        const args = node.rawArgs ?? '';
        const content = typeof node.content === 'string' ? node.content : '';
        let opening; let closer;
        if (node.type === 'enscribeTagError') { opening = content && src.endsWith(content) ? src.length - content.length : src.length; closer = ''; }
        else if (node.form === 'shortcut') { opening = 2; closer = '}'; }
        else if (src.startsWith('<^')) { opening = 2; closer = '>'; }
        else if (sign) { opening = 1 + sign.length + (node.rawArgs == null ? 0 : args.length + 1); closer = `${sign}>`; }
        else if (node.form === 'long') { opening = 1 + node.tagname.length + args.length + 1; closer = `</${node.tagname}>`; }
        else if (src.startsWith(`<${node.tagname}${args}|`)) { opening = 1 + node.tagname.length + args.length + 1; closer = '>'; }
        else if (src.startsWith(`<${node.tagname}${args}\\|`)) { opening = 2 + node.tagname.length + args.length + 1; closer = '>'; }
        else { opening = src.length; closer = ''; }                             // no words: all of it is the tag
        const wordsStart = start + opening;
        const wordsEnd = closer && src.endsWith(closer) ? end - closer.length : end;
        if (wordsStart > wordsEnd) { odd.push(src.slice(0, 40)); return; }
        mark(start, wordsStart); mark(wordsEnd, end);
        if (wordsEnd > wordsStart && !VERBATIM_KINDS.has(node.tagname) && !VERBATIM_KINDS.has(sign ?? '')) {
          const raw = words.slice(wordsStart, wordsEnd);
          const at = content ? lineUp(content, raw) : null;
          if (at) parserMarks(content, (i) => (at[i] === -1 || at[i] === undefined ? -1 : place(wordsStart + at[i])), into, odd, inner);
          else parserMarks(raw, (i) => place(wordsStart + i), into, odd, inner);
        }
        return;
      }
      // A shortcut whose brace is not closed yet: its opening, as an unclosed tag's.
      if (node.type === 'enscribeParseError' && node.subtype === 'unterminated-shortcut' && node.position) {
        for (let i = node.position.start.offset; i < node.position.start.offset + 2; i++) if (place(i) !== -1) into.add(place(i));
        return;
      }
      for (const child of node.children ?? []) walk(child);
    })(reader.parse(words));
  };
  // The characters the editor greys, and those the parser reads as marks: compared by place, not by string.
  const editorMarks = (text) => { const got = new Set(); for (const p of editor.sourcePlaces(text)) if (p.kind === 'mark') for (let i = p.from; i < p.to; i++) if (/\S/.test(text[i])) got.add(i); return got; };
  const sameAsParser = (text) => { const want = new Set(); parserMarks(text, (i) => i, want, []); const got = editorMarks(text); return want.size === got.size && [...want].every((i) => got.has(i)); };

  // ── The rule, case by case ────────────────────────────────────────────────────────────────────────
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
    ['the signs of math, with an id; its words are math', 'E <$ a < b $> and <$$ #eqn:e | x $$>', ['<$', '$>', '<$$ #eqn:e |', '$$>']],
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
    ['a code sigil is code, its signs with it', 'Code <`a <b> `> here', []],
    ['in backticks and in a fence nothing is a mark', 'A `<b | x>` and\n\n```\n<b | x>\n```', []],
    ['in a comment neither', '<!-- <b | x> --> after', []],
    ['an escaped < begins nothing', 'A \\<b | x> b', []],
    // What the review found (each the parser's reading, by a probe of it).
    ['an opening that ends its line, in a line of text, is a tag of its own', 'This is the <em>\nimportant</em> point.', ['<em>']],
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
    ['#796: <# Use <`\\d+`> now #>', '<# Use <`\\d+`> now #>', ['<#', '#>']],
    ['#796: <# C\\# and F\\# #>', '<# C\\# and F\\# #>', ['<#', '#>']],
    ['#796: <# Either \\| or #>', '<# Either \\| or #>', ['<#', '#>']],
    ['#796: <# | Left | right #>', '<# | Left | right #>', ['<# |', '#>']],
    ['#796: <# #sec:alpha | The <$\\alpha$> test with an id #>', '<# #sec:alpha | The <$\\alpha$> test with an id #>', ['<# #sec:alpha |', '<$', '$>', '#>']],
    ['#796: <# Why a > b #>', '<# Why a > b #>', ['<#', '#>']],
    ['#796: <# E = mc^{2} #>', '<# E = mc^{2} #>', ['<#', '^{', '}', '#>']],
    ['#796: <# A <b | bold> word #>', '<# A <b | bold> word #>', ['<#', '<b |', '>', '#>']],
    ['#796: <# When <$a > \\beta$> holds #>', '<# When <$a > \\beta$> holds #>', ['<#', '<$', '$>', '#>']],
    ['#796: <# Use <`#>`> now #>', '<# Use <`#>`> now #>', ['<#', '#>']],
    ['#796: <# C\\#> and more #>', '<# C\\#> and more #>', ['<#', '#>']],
    ['#796: <# Bound 2^{n > 3} #>', '<# Bound 2^{n > 3} #>', ['<#', '^{', '}', '#>']],
    ['#796: <# The x^{2 term #>', '<# The x^{2 term #>', ['<#', '^{', '#>']],
    ['#796: <# x^{a #> b} #>', '<# x^{a #> b} #>', ['<#', '^{', '#>']],
    ['#796: <# Why a<b holds #>', '<# Why a<b holds #>', ['<#', '<b holds #>']],
    ['#796: <# Why a\\<b holds #>', '<# Why a\\<b holds #>', ['<#', '#>']],
  ]) {
    assert.deepEqual(marks(text), want, what);
    assert.ok(sameAsParser(text), `${what}: each mark where the parser reads it`);
  }
  // Places are in order, none inside another, each of one kind.
  for (const text of ['A <b .x | x `y` $z$ <$ w $>> and ```\nc\n```', '<list>\n<-> <b | a>\n</list>']) {
    const places = editor.sourcePlaces(text);
    assert.ok(places.every((p, i) => p.from < p.to && ['mark', 'code', 'math'].includes(p.kind) && (i === 0 || places[i - 1].to <= p.from)), `places in order, apart, of one kind: ${JSON.stringify(places)}`);
  }
  console.log('PASS: editor-marks — every mark, in every form, is a mark; the words are not; nor are Markdown\'s marks, code or math');

  // ── The parser's word, on every stored document (the model above) ──────────────────────────────────
  const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
  const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
  const differ = []; const odd = []; let compared = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const want = new Set(); parserMarks(text, (i) => i, want, odd);
    const got = new Set();
    for (const p of editor.sourcePlaces(text)) if (p.kind === 'mark') for (let i = p.from; i < p.to; i++) if (/\S/.test(text[i])) got.add(i);
    compared += want.size;
    const show = (i) => JSON.stringify(text.slice(Math.max(0, i - 20), i) + '⟦' + text[i] + '⟧' + text.slice(i + 1, i + 20));
    const missing = [...want].filter((i) => !got.has(i)); const extra = [...got].filter((i) => !want.has(i));
    if (missing.length || extra.length) differ.push(`${file.split('/').slice(-2).join('/')}: ${missing.length} not grey (first ${missing.slice(0, 1).map(show)}), ${extra.length} grey and not a mark (first ${extra.slice(0, 1).map(show)})`);
  }
  assert.ok(files.length > 200 && compared > 20000, `there is something to compare: ${files.length} documents, ${compared} characters of marks`);
  assert.deepEqual(odd, [], 'every tag\'s words are where the parser says they are');
  assert.deepEqual(differ, [], 'the editor and the parser agree where the marks are');
  console.log(`PASS: editor-marks — on ${files.length} documents the editor greys exactly the parser's marks: ${compared} characters`);

  // ── The words for a browser that kept nothing (reply 14) ──────────────────────────────────────────
  assert.match(SAVE_STATUS.untilYouLeave.title, /^This browser could not keep the change\. /, 'it says what happened, and no more');
  console.log('PASS: editor-marks — a built page whose browser kept nothing says so: "This browser could not keep the change."');
}
