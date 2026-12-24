// A `^{…}` or `_{…}` in a tag's pipe content or a heading sign's title is read where the words around it are read as
// prose (#799; shorthand-syntax.md, "Inline TeX shortcuts", "One reading, where prose is read"). The grammar made it a
// node of its own there, which cut the words around it in two: `<b | <i>H_{2}O</i> x>` lost its italic, and `</i>`
// showed as text.
import assert from 'node:assert/strict';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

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
  {
    // The node the prose reading makes in pipe content, and its two errors (from the grammar's G1a, which made them
    // there until #799).
    const find = (n) => (n?.tagname === 'sup' ? n : [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])].map(find).find(Boolean));
    const sup = find(liftToCanonicalMdast('<aside | 1^{st}>\n'));
    assert.ok(sup && sup.form === 'shortcut' && sup.contentHandler === 'default', `a sup of the shortcut's form: ${JSON.stringify(sup)}`);
    assert.ok(body('<aside | x^{y_{1}}>\n').includes('x<sup>y<sub>1</sub></sup>'), 'a sub inside a sup');
    assert.ok(body('<aside | ^{}>\n').includes('??parse: empty-shortcut "^{}"??'), 'an empty shortcut is an error');
    assert.ok(body('<aside | ^{abc>\n').includes('??parse: unterminated-shortcut "^{abc"??'), 'an unterminated shortcut is an error');
    console.log('PASS: in pipe content the prose reading makes the sup or sub, and says an empty or unterminated one');
  }
}
