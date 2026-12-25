// A code sign in a line of text takes settings only right after its back-tick (Ariel, 2026-12-24: "Follow markdown in
// that the languaage name has no space after back-tic"; shorthand-syntax.md, the sentence on the code sign): with a
// space after the back-tick everything up to its closer is code, a bar included; one space at each side of the code is
// the sign's own, as Markdown reads a code span; a `{` right after the back-tick is no setting (kept for code that
// runs, #353). A code block's sign is as before. Every input here was written for this test.
import assert from 'node:assert/strict';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const page = (src) => String(buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src));
/** The first inline code node of a document, after the gate. */
const code = (src) => {
  const find = (n) => (n?.tagname === 'inline-code' ? n : [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])].map(find).find(Boolean));
  return find(liftToCanonicalMdast(src));
};
/** What a sign's node says: its language, id, classes and code. */
const read = (src) => {
  const node = code(src);
  return { language: node?.positional?.[0] ?? null, id: node?.id ?? null, classes: node?.classes ?? [], code: node?.content };
};

export function run() {
  const failures = [];
  let passed = 0;
  const check = (label, fn) => {
    try {
      fn();
      passed++;
      console.log(`PASS: code-sign-settings — ${label}`);
    } catch (error) {
      failures.push(`${label}\n    ${error.message.split('\n')[0]}`);
    }
  };

  check('with a space after the back-tick, everything up to the closer is code, a bar included', () => {
    assert.deepEqual(read('Count <` ls | wc -l `> lines.\n'), { language: null, id: null, classes: [], code: 'ls | wc -l' });
    assert.ok(page('Count <` ls | wc -l `> lines.\n').includes('<code>ls | wc -l</code>'), 'the page shows the whole command');
  });
  check('settings right after the back-tick: a language, an id, a class', () => {
    assert.deepEqual(read('Call <`python | factorial(n) `> here.\n'), { language: 'python', id: null, classes: [], code: 'factorial(n)' });
    assert.deepEqual(read('Call <`python #code:fact .wide | factorial(n) `> here.\n'), { language: 'python', id: 'code:fact', classes: ['wide'], code: 'factorial(n)' });
    assert.ok(page('Call <`python | factorial(n) `> here.\n').includes('<code class="language-python">factorial(n)</code>'), 'the page shows the language class');
  });
  check('the old spaced form is code now, its words and bar included', () => {
    assert.deepEqual(read('Call <` python | factorial(n) `> here.\n'), { language: null, id: null, classes: [], code: 'python | factorial(n)' });
  });
  check('tight code that begins with < keeps its bar', () => {
    assert.deepEqual(read('Write <`<b | bold>`> for bold.\n'), { language: null, id: null, classes: [], code: '<b | bold>' });
    assert.deepEqual(read('Write <`<aside>`> to open.\n'), { language: null, id: null, classes: [], code: '<aside>' });
  });
  check('at least one setting stands right after the back-tick', () => {
    assert.deepEqual(read('A bar: <`|x|`> here.\n'), { language: null, id: null, classes: [], code: '|x|' });
  });
  check('a { right after the back-tick is no setting: the code is shown as written', () => {
    assert.deepEqual(read('Run <`{js} | 1 + 1`> later.\n'), { language: null, id: null, classes: [], code: '{js} | 1 + 1' });
    assert.deepEqual(read('Run <`{js} 1 + 1`> later.\n'), { language: null, id: null, classes: [], code: '{js} 1 + 1' });
  });
  check('one space at each side is the sign\'s own, as in a Markdown code span', () => {
    for (const [src, want] of [
      ['A <` a `> b.\n', 'a'],
      ['A <`  a  `> b.\n', ' a '],
      ['A <` a`> b.\n', ' a'],
      ['A <`a`> b.\n', 'a'],
      ['A <`   `> b.\n', '   '],
      ['A <`python | x = 1 `> b.\n', 'x = 1'],
    ]) assert.equal(read(src).code, want, JSON.stringify(src));
  });
  check('a code block\'s sign is as before: its settings may follow a space', () => {
    const html = page('<``` #code:x python |\nprint(1)\n```>\n');
    assert.ok(/<code class="language-python"[^>]*id="code:x"|id="code:x"[^>]*class="language-python"/.test(html), 'the block keeps its language and id');
  });

  if (failures.length) throw new Error(`${failures.length} of ${passed + failures.length} code-sign-settings checks do not hold:\n  ${failures.join('\n  ')}`);
}
