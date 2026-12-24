// A name that keeps a tag's content whole (packages/ehtml/SPEC.md, `html_name_whole`; notes/specs/ehtml-spelling.md,
// "A paragraph that holds a block"), held from the HTML parser itself.
//
// For each element of the vocabulary that is written with HTML's own name and holds words directly (its content holds
// `inline`), the test writes it holding a note that holds paragraphs, a list, a quote or a table, and reads that with an
// HTML parser. The parser ends the element early when the note no longer holds its blocks, or the words after the note
// have left the element. The test holds that this happens exactly to the elements that declare `html_name_whole`, and
// that each such element, written with that name, keeps the same content whole.
//
// A link inside a note inside a link is left out: HTML allows no link inside a link, whatever stands between them. The
// question is asked of the parser by the one function the reader asks too (src/elements/keeps-whole.js).

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { keepsWhole } from '../src/elements/keeps-whole.js';

/** What a note may hold that a line of words may not. */
const BLOCKS = {
  paragraphs: '<p>One.</p><p>Two.</p>',
  list: '<ul><li>green</li></ul>',
  quote: '<blockquote>Steep it.</blockquote>',
  table: '<table><tbody><tr><td>2</td></tr></tbody></table>',
};

/** Of the four blocks a note may hold, those that an HTML parser does not keep inside the element of this name. */
function cutBy(name) {
  const note = VOCABULARY.note.html_name;
  return Object.entries(BLOCKS).filter(([, block]) => !keepsWhole(name, `Words<${note}>${block}</${note}> after.`)).map(([kind]) => kind);
}

export function run() {
  const hosts = Object.entries(VOCABULARY).filter(([key, e]) => e._sourceFile === `${key}.md` && e.html_name
    && !e.html_name.includes('-') && (e.content?.shape?.contains ?? []).includes('inline'));
  assert.ok(hosts.length > 0, 'the vocabulary holds elements written with HTML\'s own name that hold words');

  const ended = [];
  for (const [key, entry] of hosts) {
    const cut = cutBy(entry.html_name);
    if (cut.length) ended.push(key);
    if (entry.html_name_whole) {
      assert.ok(cut.length > 0, `${key} declares html_name_whole (${entry.html_name_whole}), but the parser keeps a note's blocks whole inside <${entry.html_name}>`);
      assert.deepEqual(cutBy(entry.html_name_whole), [], `<${entry.html_name_whole}> keeps a note's blocks whole`);
    } else {
      assert.deepEqual(cut, [], `the parser ends <${entry.html_name}> early when a note in it holds ${cut.join(', ')}, and ${key} declares no html_name_whole`);
    }
  }
  const declared = hosts.filter(([, e]) => e.html_name_whole).map(([key, e]) => `${key} (${e.html_name_whole})`);
  console.log(`PASS: of the ${hosts.length} elements written with HTML's own name that hold words, the parser ends ${ended.join(', ') || 'none'} early when a note in it holds a block, and exactly those declare html_name_whole: ${declared.join(', ') || 'none'}`);
}
