// The docs check that every code box on a docs page names its language (notes/specs/documentation.md, "Every code box
// names its language"). The check reads a page as the page reads it and asks each box's language as the gate reads
// it, so every spelling of a box counts and it keeps no list of languages: this test holds that a box with no language
// fails in each spelling, that a box with one passes, whichever word it is, and that what is no box of the page is
// not named.
//
// Every page below was written for this test.

import assert from 'node:assert/strict';
import { boxesWithoutLanguage } from '../../../docs-gen/check-code-languages.mjs';

const PAGE = 'authoring_guide/sample.emd';

/** The lines the check names on a page, as numbers. */
const linesNamed = (text) => boxesWithoutLanguage(PAGE, text).map((m) => Number(/, line (\d+):/.exec(m)[1]));

export function run_tests() {
  // A box with no language fails, in each spelling, on the line where it opens.
  {
    const boxes = {
      'the code sign': '<```\nls -l\n```>',
      'the code sign with an id': '<``` #code:a |\n<b | x>\n```>',
      'the code sign with a class': '<``` .wide |\nx = 1\n```>',
      'the tag': '<code-block #c>\nx = 1\n</code-block>',
      'a Markdown fence': '```\nx = 1\n```',
      'an indented code block': '    x = 1',
      'a box in another tag\'s words': '<aside | <```\nx = 1\n```>>',
    };
    for (const [spelling, box] of Object.entries(boxes)) {
      assert.deepEqual(linesNamed(`Words.\n\n${box}\n`), [3], `${spelling}: the check names its line`);
    }
    const [message] = boxesWithoutLanguage(PAGE, 'Words.\n\n<```\nls -l\n```>\n');
    assert.equal(message, 'docs-source/authoring_guide/sample.emd, line 3: a code box with no language, ls -l', 'the message names the page, the line and the box\'s first line');
    console.log(`PASS: code languages check — a box with no language fails in each of ${Object.keys(boxes).length} spellings, naming the page, the line and its first line`);
  }

  // A box with a language passes, whichever word it is: the check keeps no list of languages.
  {
    const boxes = [
      '<``` enscribe |\n<b | x>\n```>',
      '<``` #code:a enscribe |\n<b | x>\n```>',
      '<``` text |\nWrote a.html.\n```>',
      '<``` csv |\ncrop,yield\n```>',
      '<code-block latex>\n\\section{A}\n</code-block>',
      '<code-block #c emd>\n<i | y>\n</code-block>',
      '```bash\nls -l\n```',
    ];
    for (const box of boxes) assert.deepEqual(linesNamed(`Words.\n\n${box}\n`), [], `passes: ${JSON.stringify(box)}`);
    console.log(`PASS: code languages check — a box with a language passes, in ${boxes.length} spellings and words`);
  }

  // What is not a box of the page: a box inside an example's box, a box shown inside an example of Enscribe, and a
  // one-line code in a sentence.
  {
    const pages = {
      'a box inside an example\'s box': '<minipage #mp:x -numbered>\n<```\nx = 1\n```>\n</minipage>',
      'a box shown inside an example of Enscribe': '<code-block enscribe>\n<```\nx = 1\n```>\n</code-block>',
      'a one-line code in a sentence': 'Some <`x = 1`> and <code | y = 2> words.',
      'a tag\'s words indented with a tab, which the page reads as words (#486)': '<aside>\n\t<b | x> and more words.\n</aside>',
    };
    for (const [what, text] of Object.entries(pages)) assert.deepEqual(linesNamed(`${text}\n`), [], `${what}: not named`);
    assert.deepEqual(linesNamed('<code-block enscribe>\n<```\nx = 1\n```>\n</code-block>\n\n<```\ny = 2\n```>\n'), [7],
      'beside such a box, a box of the page with no language is still named');
    console.log('PASS: code languages check — a box in an example\'s box or in an example of Enscribe, a one-line code, and a tag\'s indented words, are not the page\'s boxes');
  }
}
