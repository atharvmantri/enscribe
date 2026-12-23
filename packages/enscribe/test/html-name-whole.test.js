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
// one list this test keeps is HTML's, not Enscribe's: the element an element needs around it to be read at all.

import assert from 'node:assert/strict';
import { fromHtml } from 'hast-util-from-html';
import { VOCABULARY } from '@enscribejs/ehtml';

/** What HTML needs around an element for its parser to read it in place. */
const AROUND = { dt: ['<dl>', '</dl>'], summary: ['<details>', '</details>'] };

/** What a note may hold that a line of words may not. */
const BLOCKS = {
  paragraphs: '<p>One.</p><p>Two.</p>',
  list: '<ul><li>green</li></ul>',
  quote: '<blockquote>Steep it.</blockquote>',
  table: '<table><tbody><tr><td>2</td></tr></tbody></table>',
};

const text = (node) => (node.type === 'text' ? node.value : (node.children ?? []).map(text).join(''));
const squash = (s) => s.replace(/\s+/g, '');
const find = (node, test) => {
  if (test(node)) return node;
  for (const kid of node.children ?? []) { const found = find(kid, test); if (found) return found; }
  return null;
};

/** Of the four blocks a note may hold, those that make an HTML parser end the element written with this name early. */
function cutBy(name, around) {
  const note = VOCABULARY.note.html_name;
  const [open, close] = around;
  return Object.entries(BLOCKS).filter(([, block]) => {
    const tree = fromHtml(`${open}<${name}>Words<${note}>${block}</${note}> after.</${name}>${close}`, { fragment: true });
    const noteEl = find(tree, (n) => n.tagName === note);
    const host = find(tree, (n) => n.tagName === name);
    const whole = noteEl && squash(text(noteEl)) === squash(text(fromHtml(block, { fragment: true }))) && host && text(host).includes(' after.');
    return !whole;
  }).map(([kind]) => kind);
}

export function run() {
  const hosts = Object.entries(VOCABULARY).filter(([key, e]) => e._sourceFile === `${key}.md` && e.html_name
    && !e.html_name.includes('-') && (e.content?.shape?.contains ?? []).includes('inline'));
  assert.ok(hosts.length > 0, 'the vocabulary holds elements written with HTML\'s own name that hold words');

  const ended = [];
  for (const [key, entry] of hosts) {
    const cut = cutBy(entry.html_name, AROUND[entry.html_name] ?? ['<div>', '</div>']);
    if (cut.length) ended.push(key);
    if (entry.html_name_whole) {
      assert.ok(cut.length > 0, `${key} declares html_name_whole (${entry.html_name_whole}), but the parser keeps a note's blocks whole inside <${entry.html_name}>`);
      assert.deepEqual(cutBy(entry.html_name_whole, AROUND[entry.html_name] ?? ['<div>', '</div>']), [], `<${entry.html_name_whole}> keeps a note's blocks whole`);
    } else {
      assert.deepEqual(cut, [], `the parser ends <${entry.html_name}> early when a note in it holds ${cut.join(', ')}, and ${key} declares no html_name_whole`);
    }
  }
  const declared = hosts.filter(([, e]) => e.html_name_whole).map(([key, e]) => `${key} (${e.html_name_whole})`);
  console.log(`PASS: of the ${hosts.length} elements written with HTML's own name that hold words, the parser ends ${ended.join(', ') || 'none'} early when a note in it holds a block, and exactly those declare html_name_whole: ${declared.join(', ') || 'none'}`);
}
