// A math sign takes no settings (#482, ruled 2026-12-24: "sigil math doesn't take arguments so "|" means "|""): in
// `<$ … $>` and `<$$ … $$>` everything between the signs is the formula, a bar included. A label, a class, a flag or
// an environment word is written on the named tag (shorthand-syntax.md, the EBNF's note on `sigil_tag`).
import assert from 'node:assert/strict';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const page = (src) => String(buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src));
/** The first math node of a document, after the gate. */
const math = (src) => {
  const find = (n) => (['inline-math', 'display-math'].includes(n?.tagname) ? n : [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])].map(find).find(Boolean));
  return find(liftToCanonicalMdast(src));
};

export function run() {
  {
    for (const [src, content] of [
      ['Alpha <$ |S| $> end.\n', ' |S| '],
      ['Alpha <$ |x| < 1 $> end.\n', ' |x| < 1 '],
      ['<$$ \\left| x \\right| = 1 $$>\n', ' \\left| x \\right| = 1 '],
    ]) {
      const node = math(src);
      assert.equal(node?.content, content, `${JSON.stringify(src)}: the whole body is the formula`);
      assert.deepEqual([node.positional ?? [], node.id ?? null], [[], null], `${JSON.stringify(src)}: no settings`);
    }
    assert.ok(!page('<$$ \\left| x \\right| = 1 $$>\n').includes('enscribe-math-error'), 'a display that begins with \\left| shows its equation');
    console.log('PASS: a bar in a math sign is a character of the formula');
  }
  {
    // What a label or an environment word before a bar was, until this rule: words of the formula.
    const label = math('<$$ #eq:mass | E = mc^2 $$>\n');
    assert.equal(label.id ?? null, null, 'no label is read from a math sign');
    assert.equal(label.content, ' #eq:mass | E = mc^2 ', 'the words before the bar are the formula\'s');
    assert.ok(!page('<$$ #eq:mass | E = mc^2 $$>\n').includes('id="eq:mass"'), 'no equation has the id');
    assert.deepEqual(math('<$$ align | a &= b $$>\n').positional ?? [], [], 'no environment word is read from a math sign');
    console.log('PASS: a math sign reads no label and no environment word');
  }
  {
    // The named tag takes them, as it always has.
    assert.ok(page('<display-math #eq:mass>\nE = mc^2\n</display-math>\n').includes('id="eq:mass"'), 'the named tag takes a label');
    assert.deepEqual(math('<math align>\na &= b\n</math>\n').positional, ['align'], 'the named tag takes an environment word');
    console.log('PASS: the named tag takes a label and an environment word');
  }
}
