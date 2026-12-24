// The tips where Markdown is not read (#817; notes/specs/idioms.md, "What the run says where a form is not read").
// Each tip is held word for word, as Ariel approved them, in the run's messages (the terminal and the browser's
// console show them in plain text: a code's backticks are not shown), at the place of the first of its kind. Then
// what gets no tip: ordinary brackets, a hand-typed reference list, and anything in code or mathematics. Then the
// strict marks, whose hover text is the tip of their form, and the HTML tags Enscribe has a tag for, in a sentence
// and alone on a line, where the reading leaves an unclosed tag drawn on the page (#512).
//
// Every input below was written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { sayTip } from '../src/core/markdown-forms.js';

const processor = buildEnscribePipeline();

/** The run of a document: its page and its messages, each as { rule, text, line, column }. */
function runOf(source) {
  const file = processor.processSync(new VFile({ value: source }));
  return {
    page: String(file),
    messages: file.messages.map((m) => ({ rule: m.ruleId, text: m.reason, line: m.line, column: m.column })),
  };
}

const tipsOf = (source, rule) => runOf(source).messages.filter((m) => m.rule === rule);

export async function run() {
  let failed = 0;
  const check = (name, fn) => {
    try { fn(); console.log(`PASS: markdown-tips — ${name}`); } catch (err) { failed++; console.log(`FAIL: markdown-tips — ${name}\n  ${err.message.split('\n').slice(0, 8).join('\n  ')}`); }
  };

  // ── The four Markdown forms no register reads ───────────────────────────────────────────────────────
  const FORMS = [
    ['a link', 'See [my site](https://example.com).\n', 1, 5,
      'Enscribe does not read Markdown links, so [my site](https://example.com) shows as typed. Write <a https://example.com | my site>.'],
    ['a picture', 'Words.\n\n![a picture](picture.png)\n', 3, 1,
      'Enscribe does not read Markdown pictures, so ![a picture](picture.png) shows as typed. Write <fig src=picture.png | a picture>.'],
    ['a footnote', 'A claim.[^1]\n\n[^1]: The note.\n', 1, 9,
      'Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: The note. show as typed. Write the note where it belongs: <^ The note.>.'],
    ['a link named on its own line', 'See [my site][site].\n\n[site]: https://example.com\n', 3, 1,
      'Enscribe does not read Markdown\'s named links, so the line [site]: https://example.com shows as typed. Write the address where the link stands: <a https://example.com | …>.'],
  ];
  for (const [form, source, line, column, words] of FORMS) {
    check(`${form}: the tip, word for word, at its place`, () => {
      assert.deepEqual(tipsOf(source, 'markdown-as-typed'), [{ rule: 'markdown-as-typed', text: words, line, column }]);
    });
  }

  check('more of one kind in a file: one tip, at the first, with the count of the others', () => {
    const tips = tipsOf('See [one](https://a.example) and [two](https://b.example).\n\nAnd [three](https://c.example).\n', 'markdown-as-typed');
    assert.equal(tips.length, 1);
    assert.equal(tips[0].text, 'Enscribe does not read Markdown links, so [one](https://a.example) shows as typed. Write <a https://a.example | one>. (and 2 more in this file)');
    assert.deepEqual([tips[0].line, tips[0].column], [1, 5]);
  });

  check('each kind is said once: a link and a picture in one file give two tips', () => {
    assert.equal(tipsOf('See [my site](https://example.com).\n\n![a picture](picture.png)\n', 'markdown-as-typed').length, 2);
  });

  check('no tip for ordinary writing, a hand-typed reference list, code, mathematics or a code block', () => {
    const quiet = [
      'See [1] and [sic] and [see p. 3].\n',
      'References.\n\n[1]: Smith, 2001.\n',
      'Write `[my site](https://example.com)` for a link.\n',
      'Some <`[my site](https://example.com)`> code.\n',
      'The set $[a](b)$ here.\n',
      '```\n[my site](https://example.com)\n```\n',
      'Write <a https://example.com | my site>.\n',
    ];
    for (const source of quiet) assert.deepEqual(tipsOf(source, 'markdown-as-typed'), [], `no tip: ${JSON.stringify(source)}`);
  });

  check('in a strict document the mark of a link takes its tip as its hover text; an emphasis keeps today\'s words', () => {
    const { page } = runOf('<config strict-mode=sigil />\n\nSee [my site](https://example.com) and *this*.\n');
    assert.match(page, /<md-flag title="Enscribe does not read Markdown links, so \[my site\]\(https:\/\/example.com\) shows as typed. Write (?:<|&#x3C;)a https:\/\/example.com \| my site>.">/);
    assert.match(page, /<md-flag title="looks like markdown or a sigil — use a canonical tag">\*this\*<\/md-flag>/);
  });

  // ── A label inside the mathematics ──────────────────────────────────────────────────────────────────
  check('a label inside the mathematics: the tip, word for word, and the formula drawn as before', () => {
    const { messages, page } = runOf('Words.\n\n<$$ \\label{eq:sum} x = y + z $$>\n');
    assert.deepEqual(messages.filter((m) => m.rule === 'label-inside').map((m) => [m.text, m.line]),
      [['In Enscribe a label goes on the tag, not inside the mathematics, so \\label{eq:sum} is not a label. Write <display-math #eq:sum> … </display-math>.', 3]]);
    assert.match(page, /<display-math>/);
  });

  // ── An HTML tag Enscribe has a tag for ──────────────────────────────────────────────────────────────
  check('an HTML tag Enscribe has a tag for, in a sentence: the warning ends with the tip', () => {
    assert.deepEqual(tipsOf('A cup: <img src="x.png"> here.\n', 'unknown-tag').map((m) => m.text),
      ['unknown tag <img>. Enscribe\'s tag for a picture is <fig>: <fig src=x.png | …>.']);
    assert.deepEqual(tipsOf('<h1>A heading</h1>\n', 'unknown-tag').map((m) => m.text),
      ['unknown tag <h1>. Enscribe\'s tag for a heading is <section>: <# A heading #>.']);
    // A list, since `<list>` has its entry (#873).
    assert.deepEqual(tipsOf('<ul><li>green</li></ul>\n', 'unknown-tag').map((m) => m.text).slice(0, 1),
      ['unknown tag <ul>. Enscribe\'s tag for a list is <list>: <list><li> …</list>.']);
    assert.deepEqual(tipsOf('<ol><li>first</li></ol>\n', 'unknown-tag').map((m) => m.text).slice(0, 1),
      ['unknown tag <ol>. Enscribe\'s tag for a numbered list is <list>: <list ordered><li> …</list>.']);
  });

  check('an HTML tag with no tag of Enscribe\'s for it keeps today\'s warning', () => {
    assert.deepEqual(tipsOf('Some <span class="x">spanned</span> words.\n', 'unknown-tag').map((m) => m.text), ['unknown tag <span>']);
  });

  check('an HTML tag alone on its line, read as a tag never closed: the error on the page ends with the tip', () => {
    const { page } = runOf('Words.\n\n<img src="x.png">\n');
    assert.match(page, /<tag-error>\?\?tag: img — long-form tag has no closing tag\. Enscribe's tag for a picture is &#x3C;fig>: &#x3C;fig src=x\.png \| …>\?\?<\/tag-error>/);
  });

  // ── A code block opened the Quarto way ──────────────────────────────────────────────────────────────
  check('a code block opened the Quarto way: the tip, word for word, keeping the author\'s id', () => {
    assert.deepEqual(tipsOf('```{r}\nx <- 1\n```\n', 'fence-braces').map((m) => [m.text, m.line]),
      [['Enscribe does not read Pandoc\'s braces on a code block\'s first line, so ```{r} gives the code the language {r}. Write ```r.', 1]]);
    assert.deepEqual(tipsOf('```{.python #b}\nx = 1\n```\n', 'fence-braces').map((m) => m.text),
      ['Enscribe does not read Pandoc\'s braces on a code block\'s first line, so ```{.python #b} gives the code the language {.python and the id b}. Write ```python #b.']);
    assert.deepEqual(tipsOf('```python\nx = 1\n```\n', 'fence-braces'), [], 'a fence with a word of its own gets no tip');
  });

  // ── What the review found (the tips read the gate's tree, once per kind; idioms.md) ──────────────────
  const said = (source, rule) => tipsOf(source, rule).map((m) => [m.text, m.line, m.column]);
  check('a form is quoted as typed, at its own place, even after a picture and an apostrophe', () => {
    assert.deepEqual(said('See ![a cup](cup.png) and [Smith\'s site](https://a.example).\n', 'markdown-as-typed'), [
      ['Enscribe does not read Markdown pictures, so ![a cup](cup.png) shows as typed. Write <fig src=cup.png | a cup>.', 1, 5],
      ['Enscribe does not read Markdown links, so [Smith\'s site](https://a.example) shows as typed. Write <a https://a.example | Smith\'s site>.', 1, 27],
    ]);
  });
  check('the page\'s copies of the author\'s words are not counted: a contents list, a margin note', () => {
    assert.deepEqual(said('<config toc />\n\n# Results[^1]\n\n[^1]: The note.\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: The note. show as typed. Write the note where it belongs: <^ The note.>.']);
    assert.deepEqual(said('<config note-position=margin />\n\nA claim.<^ See [a](https://x.example).>\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown links, so [a](https://x.example) shows as typed. Write <a https://x.example | a>.']);
  });
  check('quotes stay as typed: a named link\'s title, a footnote\'s line', () => {
    assert.deepEqual(said('See [my site][site].\n\n[site]: https://example.com "The site"\n', 'markdown-as-typed'),
      [['Enscribe does not read Markdown\'s named links, so the line [site]: https://example.com "The site" shows as typed. Write the address where the link stands: <a https://example.com | …>.', 3, 1]]);
    assert.deepEqual(said('A claim.[^1]\n\n[^1]: Smith\'s "classic" study.\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: Smith\'s "classic" study. show as typed. Write the note where it belongs: <^ Smith\'s "classic" study.>.']);
  });
  check('an emphasis inside the words does not hide the form: its words are read', () => {
    assert.deepEqual(said('See [*Nature*](https://nature.com).\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown links, so [Nature](https://nature.com) shows as typed. Write <a https://nature.com | Nature>.']);
    assert.deepEqual(said('A claim.[^1]\n\n[^1]: See *Nature* 2020.\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: See Nature 2020. show as typed. Write the note where it belongs: <^ See Nature 2020.>.']);
  });
  check('a picture inside a link, and an address with parentheses, are read whole', () => {
    assert.deepEqual(said('[![CI](badge.svg)](ci.html)\n', 'markdown-as-typed').map(([t]) => t), [
      'Enscribe does not read Markdown links, so [![CI](badge.svg)](ci.html) shows as typed. Write <a ci.html | ![CI](badge.svg)>.',
      'Enscribe does not read Markdown pictures, so ![CI](badge.svg) shows as typed. Write <fig src=badge.svg | CI>.',
    ]);
    assert.deepEqual(said('See [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)).\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown links, so [Mercury](https://en.wikipedia.org/wiki/Mercury_(planet)) shows as typed. Write <a https://en.wikipedia.org/wiki/Mercury_(planet) | Mercury>.']);
  });
  check('every tip is said once in a file: the braces and the label with the count, an HTML tag on its first warning', () => {
    const braces = said('```{r}\na\n```\n\n```{r}\nb\n```\n\n```{r}\nc\n```\n', 'fence-braces').map(([t]) => t);
    assert.deepEqual(braces, ['Enscribe does not read Pandoc\'s braces on a code block\'s first line, so ```{r} gives the code the language {r}. Write ```r. (and 2 more in this file)']);
    const labels = said('<$$ \\label{a} x $$>\n\n<$$ \\label{b} y $$>\n', 'label-inside').map(([t]) => t);
    assert.deepEqual(labels, ['In Enscribe a label goes on the tag, not inside the mathematics, so \\label{a} is not a label. Write <display-math #a> … </display-math>. (and 1 more in this file)']);
    assert.deepEqual(said('A <img src="a.png"> and <img src="b.png">.\n', 'unknown-tag').map(([t]) => t),
      ['unknown tag <img>. Enscribe\'s tag for a picture is <fig>: <fig src=a.png | …>.', 'unknown tag <img>']);
  });
  check('what a tip suggests is escaped as Enscribe reads it; an escaped bracket gets no tip', () => {
    assert.deepEqual(said('A claim.[^1]\n\n[^1]: Wilcoxon, p > 0.05.\n', 'markdown-as-typed').map(([t]) => t),
      ['Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: Wilcoxon, p > 0.05. show as typed. Write the note where it belongs: <^ Wilcoxon, p \\> 0.05.>.']);
    assert.deepEqual(said('See \\[a\\](https://x.example).\n', 'markdown-as-typed'), []);
  });
  check('no braces tip for Pandoc\'s raw block; no tip for words in an attribute; a stand-in file is no fault', () => {
    assert.deepEqual(said('```{=html}\n<b>x</b>\n```\n', 'fence-braces'), []);
    assert.deepEqual(said('Some <span title="see [1](https://a.example)">x</span>.\n', 'markdown-as-typed'), []);
    assert.doesNotThrow(() => sayTip({ data: {}, message() {} }, 'link', 'Some `words`.', undefined, 'enscribe:markdown-as-typed'));
  });

  if (failed) throw new Error(`markdown-tips: ${failed} check(s) failed`);
}
