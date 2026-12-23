// The docs check that keeps Markdown off the docs pages (#772; notes/specs/documentation.md, "Every page in
// signs"). Every docs page is written in Enscribe's signs and tags. Markdown stays in four places only: the cells
// of a `<table md>`, an example's box (`<minipage #mp:<name>>`), code, and the Markdown section of "Try It!". The
// check reads a page with the parser's own walk of a source, so it keeps no list of characters: this test holds
// that it fails on each form of Markdown, and passes on each of the four places.
//
// Every page below was written for this test.

import assert from 'node:assert/strict';
import { markdownOnPage } from '../../../docs-gen/check-signs.mjs';

const PAGE = 'authoring_guide/sample.emd';
const TRY_IT = 'try-it/index.emd';

/** The lines the check names on a page, as numbers. */
const linesNamed = (page, text) => markdownOnPage(page, text).map((m) => Number(/, line (\d+):/.exec(m)[1]));

export function run_tests() {
  // Each form of Markdown fails, on its own line.
  {
    const forms = {
      'a heading': '# A heading',
      'a heading underlined': 'A heading\n=========',
      'bold': 'Some **bold** words.',
      'italics': 'Some *slanted* words.',
      'code in backticks': 'Some `code` words.',
      'mathematics between dollar signs': 'Some $x^2$ words.',
      'a strikethrough': 'Some ~~struck~~ words.',
      'a list': '- one\n- two',
      'a numbered list': '1. one\n2. two',
      'a quotation': '> quoted words',
      'a rule': 'Words.\n\n---\n\nMore words.',
      'a table written with bars': '| a | b |\n|---|---|\n| c | d |',
      'a fenced code block': '```\ncode\n```',
      'a footnote': 'Words.[^1]\n\n[^1]: The note.',
      'bold inside a tag\'s words': '<aside | Some **bold** words.>',
      'a list inside a list tag\'s words': '<list>\n- one\n</list>',
    };
    for (const [form, text] of Object.entries(forms)) {
      const found = markdownOnPage(PAGE, `Signs: <b | bold>.\n\n${text}\n`);
      assert.ok(found.length > 0, `${form}: the check names it`);
      assert.match(found[0], /docs-source\/authoring_guide\/sample\.emd, line \d+:/, `${form}: the message names the page and the line`);
    }
    console.log(`PASS: signs check — each of ${Object.keys(forms).length} forms of Markdown fails, naming the page and the line`);
  }

  // The message names what is written in Markdown, and shows what `enscribe lower` writes for it.
  {
    const [message] = markdownOnPage(PAGE, 'Words.\n\n**Note:** more words.\n');
    assert.match(message, /line 3: bold in Markdown, \*\*Note:\*\* {2}Write: <b \| Note:>/, `the message says what to write (got ${message})`);
    const [heading] = markdownOnPage(PAGE, 'A heading\n=========\n');
    assert.ok(!/Write: A heading$/.test(heading), `a heading underlined is not shown as its words alone (got ${heading})`);
    console.log('PASS: signs check — the message names the bold and shows the sign `lower` writes for it');
  }

  // The four places where Markdown stays pass.
  {
    const allowed = [
      'Before.\n\n<table md>\n| a | b |\n|---|---|\n| **c** | `d` |\n</table>\n\nAfter.',
      'Before.\n\n<table md -numbered #tab:x>\n| a | b |\n|---|---|\n| *c* | d |\n</table>',
      '<minipage #mp:sample -numbered>\n# A heading\n\nSome **bold** words.\n\n- one\n</minipage>',
      '<minipage #mp:sample | Some **bold** words.>',
      '<``` #code:sample |\n# A heading\n**bold**\n```>',
      'Some <`**code**`> words.',
    ];
    for (const text of allowed) assert.deepEqual(markdownOnPage(PAGE, `${text}\n`), [], `passes: ${JSON.stringify(text)}`);
    const tryIt = [
      '<# Your first document #>', '', 'Words.', '',
      '<# If you would rather write Markdown #>', '', '# A heading', '', '| a | b |', '|---|---|', '| c | d |', '',
      '<# The next section #>', '', 'Signs again.', '',
    ].join('\n');
    assert.deepEqual(markdownOnPage(TRY_IT, tryIt), [], 'Try It!: its Markdown section passes');
    assert.deepEqual(linesNamed(TRY_IT, `${tryIt}\n**bold** after it.\n`), [17], 'Try It!: Markdown after its section fails');
    assert.deepEqual(linesNamed(PAGE, tryIt), [7, 9, 10, 11], 'another page: the same section fails');
    console.log('PASS: signs check — a table\'s cells, an example\'s box, code and Try It!\'s Markdown section pass');
  }

  // Code marked as Enscribe is code too. The walk gives the parts of the example inside it, for its colours (#17),
  // and the Markdown the example shows stays: a box written as a sign or as a tag, and a one-line code.
  {
    const examples = [
      '<``` #code:sample enscribe |\n# A heading\n**bold**\n```>',
      '<code-block #code:sample enscribe>\n<frame #fig:x |\n1. Collect data.\n2. Clean.\n>\n</code-block>',
      '<code #code:sample language=enscribe>\nSome **bold** words.\n</code>',
      'Some <code language=emd | *slanted*> words.',
    ];
    for (const text of examples) assert.deepEqual(markdownOnPage(PAGE, `${text}\n`), [], `passes: ${JSON.stringify(text)}`);
    assert.deepEqual(linesNamed(PAGE, 'Some <code language=enscribe | *slanted*> and **bold** words.\n'), [1],
      'Markdown beside a code marked as Enscribe, on the same line, fails');
    console.log('PASS: signs check — the Markdown an example of Enscribe shows in code stays; Markdown beside it fails');
  }

  // Only the cells of a table, and only an example's box: not the tag around them, and not a sign that holds one.
  {
    assert.deepEqual(linesNamed(PAGE, '<table md caption="A **bold** caption">\n| a |\n|---|\n| b |\n</table>\n'), [1],
      'a table\'s caption is not one of its cells');
    assert.deepEqual(linesNamed(PAGE, 'Words<^ a **bold** note <minipage #mp:z | y>>.\n'), [1],
      'a note that holds a box is not a box');
    assert.deepEqual(linesNamed(PAGE, '<# A **bold** title <`x`> #>\n\n<table md>\n| a |\n|---|\n| b |\n</table>\n'), [1],
      'a heading is not a table');
    assert.deepEqual(linesNamed(PAGE, '<minipage #sample | Some **bold** words.>\n'), [1],
      'a box without the label of an example (`#mp:`) is not an example\'s box');
    console.log('PASS: signs check — Markdown in a table\'s caption, around a box, or in a box that is not an example\'s fails');
  }
}
