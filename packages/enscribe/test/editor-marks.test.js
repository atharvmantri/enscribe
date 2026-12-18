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
  ]) assert.deepEqual(marks(text), want, what);
  // Places are in order, none inside another, each of one kind.
  for (const text of ['A <b .x | x `y` $z$ <$ w $>> and ```\nc\n```', '<list>\n<-> <b | a>\n</list>']) {
    const places = editor.sourcePlaces(text);
    assert.ok(places.every((p, i) => p.from < p.to && ['mark', 'code', 'math'].includes(p.kind) && (i === 0 || places[i - 1].to <= p.from)), `places in order, apart, of one kind: ${JSON.stringify(places)}`);
  }
  console.log('PASS: editor-marks — every mark, in every form, is a mark; the words are not; nor are Markdown\'s marks, code or math');

  // ── The parser's word, on every stored document ───────────────────────────────────────────────────
  // A tag's marks are its source less its words: its opening and its closer. Its words are read again where they
  // begin, as the parser reads them again, unless they are code or math. A code sigil is code, its signs with it.
  // Compared: every character that is not white space.
  const proc = buildEnscribePipeline({});
  const signOf = (tagname) => (Object.hasOwn(SIGIL_TO_TAGNAME, tagname) ? tagname : null);
  const parserMarks = (text, at, into, odd) => {
    (function walk(node) {
      if (node.type === 'enscribeTag' && node.position) {
        const start = at + node.position.start.offset; const end = at + node.position.end.offset;
        const src = text.slice(start, end);
        if (src.startsWith('<`')) return;                                       // code, signs and all
        if (node.form === 'item-marker') { const m = /^<(?:-|\*|li\b[^>]*)>/.exec(src); if (m) for (let i = start; i < start + m[0].length; i++) into.add(i); return; }
        const words = String(node.content ?? '');
        const sign = signOf(node.tagname);
        const closer = node.form === 'long' ? `</${node.tagname}>` : node.form === 'shortcut' ? '}' : sign ? `${sign}>` : '>';
        let wordsEnd = end - (src.endsWith(closer) ? closer.length : 0);
        let wordsStart = wordsEnd - words.length;
        if (!words) wordsStart = wordsEnd = end;                                // no words: all of it is the tag
        else if (text.slice(wordsStart, wordsEnd) !== words) { odd.push(src.slice(0, 40)); return; }
        for (let i = start; i < end; i++) if ((i < wordsStart || i >= wordsEnd) && /\S/.test(text[i])) into.add(i);
        if (words && !VERBATIM_KINDS.has(node.tagname) && !VERBATIM_KINDS.has(sign ?? '')) parserMarks(text.slice(0, wordsEnd), wordsStart, into, odd);
        return;
      }
      for (const child of node.children ?? []) walk(child);
    })(proc.parse(text.slice(at)));
  };
  const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
  const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
  const differ = []; const odd = []; let compared = 0;
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    const want = new Set(); parserMarks(text, 0, want, odd);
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
