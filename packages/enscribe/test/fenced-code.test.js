// A Markdown fence is the code block — what the reader and the gate make of it (#480, the fenced-code part).
//
// notes/specs/interpreter.md, "Fenced code: one node in three spellings", and shorthand-syntax.md, "Sigil-tag
// and DSL-tag verbatim content". Held here:
//   1. a code block's text begins on the line after its opener, in the sign as in the long form: one rule;
//   2. a fence leaves the gate as the `code-block` node, wherever an author puts it, and no Markdown code
//      node is left (a list item, a quotation, an indented fence, tildes, a note, an aside, indented code);
//   3. its first line is read as the sign's opener: language, id, classes, attributes, words the page does
//      not show; an id makes it a target for <xref>;
//   4. a first line that reader cannot read loses nothing: the first word stays the language, the code shows,
//      and the run names the words not read (code-block:fence-words);
//   5. where Markdown is off (strict-mode=sigil, strict-mode=canonical) a fence is not read, as before.
// The writer and the exports are held by packages/cli/test/code-block-identity.test.js.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';
import { discover } from '../src/core/walkers/discover.js';

function render(source) {
  const processor = buildEnscribePipeline({ embedResources: false });
  const file = new VFile({ value: source, path: 'fenced.emd' });
  const html = String(processor.processSync(file));
  return { html, messages: file.messages };
}

/** Every code block the gate leaves, and every Markdown code node it leaves (which must be none). */
function codeNodes(source) {
  const blocks = [];
  const markdown = [];
  const tree = liftToCanonicalMdast(source);
  discover(tree, new Map([['code-block', (node) => blocks.push(node)]]));
  (function walk(node) {
    if (node?.type === 'code') markdown.push(node);
    for (const child of node?.children ?? []) walk(child);
    if (Array.isArray(node?.content)) for (const child of node.content) walk(child);
  })(tree);
  return { blocks, markdown };
}

const pre = (html) => (html.match(/<pre>[\s\S]*?<\/pre>/g) ?? []);
// A message's origin `code-block:fence-words` is kept by vfile as its source and its rule id.
const saysWordsNotRead = (m) => `${m.source}:${m.ruleId}` === 'code-block:fence-words';

export function run() {
  // ── 1. One rule for where a code block's text begins ─────────────────────────
  {
    const text = (source) => codeNodes(source).blocks.map((node) => node.content);
    assert.deepEqual(text('<``` python |\nx = 1\n```>\n'), ['x = 1\n'], 'the sign: its text begins on the line after the opener');
    assert.deepEqual(text('<code-block python>\nx = 1\n</code-block>\n'), ['x = 1\n'], 'the long form: the same text');
    assert.deepEqual(text('<``` |\n\nx = 1\n```>\n'), ['\nx = 1\n'], 'a blank first line the author wrote is kept');
    assert.deepEqual(text('<``` python | x = 1 ```>\n'), [' x = 1 '], 'a sign written on one line keeps its text as typed, spaces included (#327)');
    assert.deepEqual(text('<``` python |\r\nx = 1\r\n```>\r\n'), ['x = 1\r\n'], 'in a file whose lines end with \\r\\n, the sign\'s opener\'s line break is the opener\'s too');
    assert.deepEqual(text('<code-block python>\r\nx = 1\r\n</code-block>\r\n'), ['x = 1\r\n'], '…and the long form\'s');
    const spellings = ['```python\nx = 1\n```\n', '<``` python |\nx = 1\n```>\n', '<code-block python>\nx = 1\n</code-block>\n'];
    const shown = spellings.map((source) => pre(render(source).html).join(''));
    assert.ok(shown.every((html) => html === '<pre><code class="language-python">x = 1\n</code></pre>'),
      `the fence, the sign and the long form show the same code block: ${JSON.stringify(shown)}`);
    console.log('PASS: fenced-code — a code block\'s text begins on the line after its opener, in the sign as in the long form; the three spellings show one block');
  }

  // ── 2. Wherever an author puts a fence, it is the code block ─────────────────
  {
    const PLACES = {
      'at the top':                    ['```python\nx = 1\n```\n', 'x = 1\n'],
      'with tildes':                   ['~~~python\nx = 1\n~~~\n', 'x = 1\n'],
      'indented three spaces':         ['   ```python\n   x = 1\n   ```\n', 'x = 1\n'],
      'in a list item':                ['- An item.\n\n  ```python\n  x = 1\n  ```\n', 'x = 1\n'],
      'in a quotation':                ['> ```python\n> x = 1\n> ```\n', 'x = 1\n'],
      'in a note written long':        ['Words.<note>\n```python\nx = 1\n```\n</note>\n', 'x = 1\n'],
      'in an aside':                   ['<aside>\n```python\nx = 1\n```\n</aside>\n', 'x = 1\n'],
      'indented code (no first line)': ['Words.\n\n    x = 1\n', 'x = 1\n'],
    };
    for (const [where, [source, content]] of Object.entries(PLACES)) {
      const { blocks, markdown } = codeNodes(source);
      assert.equal(markdown.length, 0, `${where}: no Markdown code node is left after the gate`);
      assert.equal(blocks.length, 1, `${where}: the fence is one code block`);
      assert.equal(blocks[0].content, content, `${where}: its text is the lines between the fences`);
    }
    console.log(`PASS: fenced-code — a fence is the code block wherever it stands (${Object.keys(PLACES).join(', ')})`);
  }

  // ── 3. The first line is read as the sign's opener ───────────────────────────
  {
    const one = (source) => codeNodes(source).blocks[0];
    const fence = one('```python #code:a .wide caption="A demo."\nx = 1\n```\n');
    const sign = one('<``` python #code:a .wide caption="A demo." |\nx = 1\n```>\n');
    for (const field of ['positional', 'booleans', 'kwargs', 'id', 'classes', 'atRefs', 'content']) {
      assert.deepEqual(fence[field], sign[field], `the fence's first line is read as the sign's opener: ${field}`);
    }
    assert.deepEqual(one('```python @x\nx = 1\n```\n').atRefs, one('<``` python @x |\nx = 1\n```>\n').atRefs, 'its @ words are kept as the sign keeps them');
    assert.equal(fence.id, 'code:a', 'the fence takes an id');
    const words = one('```python title="demo.py" linenos\nx = 1\n```\n');
    assert.deepEqual(words.positional, ['python', 'linenos'], 'words the page does not show are kept as the sign keeps them');
    assert.equal(words.kwargs.title, 'demo.py', 'an attribute the page does not show is kept');
    const { html } = render('```python #code:a\nx = 1\n```\n\nSee <xref @code:a>.\n');
    assert.ok(!/xref-error|\?\?xref/.test(html), 'a fence with an id is a target for <xref>');
    console.log('PASS: fenced-code — a fence\'s first line is read as the sign\'s opener: language, id, classes, attributes and words kept; an id is a <xref> target');
  }

  // ── 4. A first line the reader cannot read loses nothing ─────────────────────
  {
    const UNREAD = {
      'a quotation mark never closed': ['```python title="demo\nx = 1\n```\n', 'title="demo'],
      'a greater-than':                ['```python a>b\nx = 1\n```\n', 'a>b'],
      'a second bar':                  ['```python | x\nx = 1\n```\n', '| x'],
    };
    for (const [what, [source, words]] of Object.entries(UNREAD)) {
      const { html, messages } = render(`Before.\n\n${source}\nAfter.\n`);
      assert.deepEqual(pre(html), ['<pre><code class="language-python">x = 1\n</code></pre>'],
        `${what}: the code shows, its first word the language`);
      assert.ok(/<p>Before\.<\/p>[\s\S]*<p>After\.<\/p>/.test(html), `${what}: the text around it is read as before`);
      const said = messages.filter(saysWordsNotRead);
      assert.equal(said.length, 1, `${what}: the run says once what it did not read`);
      assert.ok(said[0].reason.includes(words), `${what}: the message names the words not read: ${said[0].reason}`);
    }
    const FIRST_UNREAD = {
      'a chunk header of R Markdown': ['```{r, fig.cap="A > B"}\nx = 1\n```\n', '{r, fig.cap="A > B"}'],
      'one word with a greater-than': ['```a>b\nx = 1\n```\n', 'a>b'],
    };
    for (const [what, [source, words]] of Object.entries(FIRST_UNREAD)) {
      const { html, messages } = render(`Before.\n\n${source}\nAfter.\n`);
      assert.deepEqual(pre(html), ['<pre><code>x = 1\n</code></pre>'], `${what}: its first word is not read either, so the code shows with no language`);
      const said = messages.filter(saysWordsNotRead);
      assert.equal(said.length, 1, `${what}: the run says once what it did not read`);
      assert.ok(said[0].reason.includes(words), `${what}: the message names the whole first line: ${said[0].reason}`);
    }
    const quiet = render('```python #code:a\nx = 1\n```\n').messages.filter(saysWordsNotRead);
    assert.equal(quiet.length, 0, 'a first line that is read says nothing');
    console.log(`PASS: fenced-code — a first line the reader cannot read loses nothing and is said (${Object.keys(UNREAD).join(', ')})`);
  }

  // ── 5. Where Markdown is off, a fence is not read, as before ─────────────────
  {
    for (const mode of ['sigil', 'canonical']) {
      const source = `<config strict-mode=${mode} />\n\nWords.\n\n\`\`\`python\nx = 1\n\`\`\`\n`;
      const { blocks, markdown } = codeNodes(source);
      assert.equal(blocks.length + markdown.length, 0, `strict-mode=${mode}: a fence is not read as code`);
      assert.ok(render(source).html.includes('```python'), `strict-mode=${mode}: the fence's characters show as typed`);
    }
    console.log('PASS: fenced-code — in strict-mode=sigil and strict-mode=canonical a fence is not read, as before');
  }
}
