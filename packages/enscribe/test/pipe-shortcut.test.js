// A `^{…}` or `_{…}` in a tag's pipe content or a heading sign's title is read where the words around it are read as
// prose (#799; shorthand-syntax.md, "Inline TeX shortcuts", "One reading, where prose is read"). The grammar made it a
// node of its own there, which cut the words around it in two: `<b | <i>H_{2}O</i> x>` lost its italic, and `</i>`
// showed as text.
import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const processed = (src) => buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src);
const page = (src) => String(processed(src));
const body = (src) => (page(src).match(/<article-body>([\s\S]*?)<\/article-body>/)?.[1] ?? '').replace(/\s+/g, ' ').trim();
const notes = (src) => (page(src).match(/<note-list[\s\S]*?<\/note-list>/)?.[0] ?? '').replace(/\s+/g, ' ');

export function run() {
  {
    assert.equal(body('A <b | <i>H_{2}O</i> x> end.\n'), body('A <b><i>H_{2}O</i> x</b> end.\n'), 'a subscript in an italic in a bold written with a bar');
    assert.equal(body('A <b | <i>x^{2}</i> y> end.\n'), body('A <b><i>x^{2}</i> y</b> end.\n'), 'a superscript, the same');
    assert.ok(body('A <b | <i>H_{2}O</i> x> end.\n').includes('<b><i>H<sub>2</sub>O</i> x</b>'), 'the italic holds the formula');
    const note = notes('A claim.<note | see <i>H_{2}O</i>> More.\n');
    assert.ok(note.includes('see <i>H<sub>2</sub>O</i>'), `the note's words keep their italic: ${note}`);
    assert.equal(processed('A claim.<note | see <i>H_{2}O</i>> More.\n').messages.length, 0, 'no warning is displayed');
    console.log('PASS: a ^{…} or _{…} in a tag written with a bar is read with the words around it');
  }
  {
    assert.ok(body('<# <i>H_{2}O</i> x #>\n').includes('<h2><i>H<sub>2</sub>O</i> x</h2>'), `a heading sign's title, the same: ${body('<# <i>H_{2}O</i> x #>\n')}`);
    console.log('PASS: a ^{…} or _{…} in a heading sign\'s title is read with the words around it');
  }
}
