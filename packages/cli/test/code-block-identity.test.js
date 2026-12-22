// A code block is one node in three spellings — the identity guard (#480, the fenced-code part).
//
// notes/specs/interpreter.md, "Fenced code: one node in three spellings": a Markdown fence, the sign
// <``` … ```> and the long form <code-block>…</code-block> leave the gate as one `code-block` node. So the
// same code, written each way, gives
//   - the same node after the gate;
//   - the same eHTML and the same JATS, which holds the code's words (the fence's code was missing, #762);
//   - the same output from `lift`, `lower` and `lower --markdown`;
// and, written back by each command and read again, the same node.
//
// WHAT IS NOT COMPARED, and why. `form`, `rawArgs` and the places (`position`, a tag's records of where its
// words and its settings' values stand, `contentPlaces` and `valuePlaces`, and the parts of its spelling, `constructs`) record how and where a node was
// spelled, not what it is, as for every idiom
// (table-identity.test.js).
//
// THE WRITER (lift-lower-round-trip.md, "Idiom precedence"; escape-rules-spec.md, "Writing text back"):
// `lift` and `lower` write the sign with its code on the lines after the opener; `lower --markdown` writes the
// fence for a block with at most a language whose text ends with a line break, and the sign otherwise. A code
// block an import makes (a Quarto cell) is written the same way.
//
// The reader's own rules (the text's first line break, the first line, placements, strict modes) are held by
// packages/enscribe/test/fenced-code.test.js.
import assert from 'node:assert';
import { VFile } from 'vfile';
import { liftToCanonicalMdast, buildEnscribePipeline } from '@enscribejs/enscribe';
import { discover } from '@enscribejs/enscribe/core/walkers/discover';
import { makeOpaqueTag } from '@enscribejs/enscribe/core/tag';
import { serializeCanonical, SERIALIZER_TARGETS } from '../src/serialize-canonical.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { writeImported } from '../src/cli.js';
import { convertPandoc, tableFor } from '../src/pandoc-import.js';

/** Each sample is the LINES of one code block (null: a block with no lines). */
export const SAMPLES = {
  'one line':               'x = 1',
  'indented lines':         'def f(x):\n    return x',
  'a greater-than':         'if a > b:\n    pass',
  'a bar':                  'a | b',
  'a blank first line':     '\nx = 1',
  'backticks in a line':    'a `b` c',
  'a line of backticks':    '```\ninner\n```',
  'the sign\'s closer':     'print("```>")',
  'tags and signs':         '<b | x> and <note | y> and <$ z $>',
  'no lines':               null,
};

/**
 * Code blocks where they stand inside tags and lines, and first lines the reader cannot read: each written by
 * every command reads back as the same document (the review of fenced-code, findings 1a to 1e).
 */
export const STANDING = {
  'a > in a code block among the blocks of a note in a sentence': 'A claim.<note | Para one.\n\n<``` |\nx > y\n```>> More.\n',
  'the same note on its own':                    '<note | Para one.\n\n<``` |\nx > y\n```>>\n',
  'a fence with a blank first line in a note':   'Words.<note | ```\n\nx\n```\n> More.\n',
  'a sign with a blank first line in a line':    'A claim <``` |\n\nx\n```> more.\n',
  'a sign with a blank first line in a note':    'A claim.<note | <``` |\n\nx\n```>> More.\n',
  'a first line of R Markdown':                  '```{r, fig.cap="A > B"}\nx = 1\n```\n',
  'a first word with a greater-than':            '```a>b\nx = 1\n```\n',
  'a first word with a bar':                     '```a|b\nx = 1\n```\n',
  'a first word with an equals sign':            '```=html\nx = 1\n```\n',
  'an @ word on the first line':                 '```python @x\nx = 1\n```\n',
  'code only a fence holds':                     '~~~\n<code-block>\nx\n</code-block>\n<``` python | y ```>\n~~~\n',
};

/** What stands after the fence on its first line, and before the bar of the sign. */
export const OPENERS = {
  'no language':                  '',
  'a language':                   'python',
  'an id and a class':            'python #code:a .wide',
  'words the page does not show': 'python title="demo.py" linenos',
};

const fenceOf = (lines, char) => {
  const longest = Math.max(0, ...[...(lines ?? '').matchAll(new RegExp(`^ {0,3}(\\${char}+)`, 'gm'))].map((m) => m[1].length));
  return char.repeat(Math.max(3, longest + 1));
};
const SPELLINGS = {
  fence: (lines, opener) => { const f = fenceOf(lines, '`'); return lines === null ? `${f}${opener}\n${f}\n` : `${f}${opener}\n${lines}\n${f}\n`; },
  tildes: (lines, opener) => { const f = fenceOf(lines, '~'); return lines === null ? `${f}${opener}\n${f}\n` : `${f}${opener}\n${lines}\n${f}\n`; },
  // The sign holds no text that begins with its own character or holds its closer (escape-rules-spec.md).
  sign: (lines, opener) => (lines !== null && (lines.startsWith('`') || lines.includes('```>')) ? null
    : `<\`\`\`${opener ? ` ${opener}` : ''} |\n${lines === null ? '' : `${lines}\n`}\`\`\`>\n`),
  long: (lines, opener) => `<code-block${opener ? ` ${opener}` : ''}>\n${lines === null ? '' : `${lines}\n`}</code-block>\n`,
};

function dropKey(value, key) {
  if (Array.isArray(value)) return value.map((v) => dropKey(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) if (k !== key) out[k] = dropKey(value[k], key);
    return out;
  }
  return value;
}

/** The code blocks as the gate leaves them, without the fields that record their spelling. */
function nodesAfterGate(source) {
  const found = [];
  discover(liftToCanonicalMdast(source), new Map([['code-block', (node) => found.push(node)]]));
  return found.map(({ form, rawArgs, position, contentPlaces, valuePlaces, constructs, ...what }) => ['position', 'contentPlaces', 'valuePlaces', 'constructs'].reduce(dropKey, what));
}

function rendered(source) {
  const processor = buildEnscribePipeline({});
  const file = new VFile({ value: source });
  const tree = processor.runSync(processor.parse(file), file);
  return { ehtml: String(processor.stringify(tree, file)), jats: enscribeToJats(tree) };
}

const written = (source) => SERIALIZER_TARGETS.map((target) => serializeCanonical(liftToCanonicalMdast(source), { target }));

/** Every way `source` differs from `reference` ([] = one code block). */
function differences(source, reference) {
  const out = [];
  try { assert.deepStrictEqual(nodesAfterGate(source), nodesAfterGate(reference)); } catch { out.push('node after the gate'); }
  const a = rendered(source);
  const b = rendered(reference);
  if (a.ehtml !== b.ehtml) out.push('eHTML');
  if (a.jats !== b.jats) out.push('JATS');
  if (written(source).join('\u0000') !== written(reference).join('\u0000')) out.push('lift / lower output');
  return out;
}

const xml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function run_tests() {
  const failures = [];
  let checked = 0;

  for (const [name, lines] of Object.entries(SAMPLES)) {
    for (const [opened, opener] of Object.entries(OPENERS)) {
      const fence = SPELLINGS.fence(lines, opener);
      const label = `"${name}", ${opened}`;

      // 1. The fence, the fence with tildes, the sign and the long form are one code block.
      for (const spelling of ['tildes', 'sign', 'long']) {
        const other = SPELLINGS[spelling](lines, opener);
        if (other === null) continue;
        checked++;
        const out = differences(other, fence);
        if (out.length) failures.push(`${label}: the ${spelling} differs from the fence in: ${out.join(', ')}`);
      }

      // 2. Written back by each command and read again, it is the same code block.
      for (const [i, target] of SERIALIZER_TARGETS.entries()) {
        checked++;
        const back = written(fence)[i];
        const out = differences(back, fence).filter((d) => d !== 'lift / lower output');
        if (out.length) failures.push(`${label}: written by the ${target} target (${JSON.stringify(back)}) and read again, differs in: ${out.join(', ')}`);
      }

      // 3. JATS holds the code's words.
      const word = (lines ?? '').split('\n').find((line) => line.trim());
      if (word) {
        checked++;
        if (!rendered(fence).jats.includes(xml(word.trim()))) failures.push(`${label}: the JATS file does not hold the code's words (${word.trim()})`);
      }
    }
  }

  // 3b. Where a code block stands, and first lines the reader cannot read: written back by each command, the same.
  for (const [name, source] of Object.entries(STANDING)) {
    for (const [i, target] of SERIALIZER_TARGETS.entries()) {
      checked++;
      const back = written(source)[i];
      const out = differences(back, source).filter((d) => d !== 'lift / lower output');
      if (back.includes('??serializer')) out.push('a marker in place of the code');
      if (out.length) failures.push(`"${name}": written by the ${target} target (${JSON.stringify(back)}) and read again, differs in: ${out.join(', ')}`);
    }
  }

  // 4. What the commands write.
  const lift = (source, target) => serializeCanonical(liftToCanonicalMdast(source), { target });
  const WRITES = [
    ['a fence, lift',                         '```python\nx = 1\n```\n', 'canonical', '<``` python |\nx = 1\n```>\n'],
    ['a fence, lower',                        '```python\nx = 1\n```\n', 'shorthand', '<``` python |\nx = 1\n```>\n'],
    ['a fence, lower --markdown',             '```python\nx = 1\n```\n', 'markdown',  '```python\nx = 1\n```\n'],
    ['the sign, lower --markdown',            '<``` python |\nx = 1\n```>\n', 'markdown', '```python\nx = 1\n```\n'],
    ['a long form, lower',                    '<code-block python>\nx = 1\n</code-block>\n', 'shorthand', '<``` python |\nx = 1\n```>\n'],
    ['a sign on one line, lower --markdown',  '<``` python | x = 1 ```>\n', 'markdown', '<``` python | x = 1 ```>\n'],
    ['a fence that shows a fence, lower --markdown', '````\n```\ninner\n```\n````\n', 'markdown', '````\n```\ninner\n```\n````\n'],
  ];
  for (const [what, source, target, expected] of WRITES) {
    checked++;
    const got = lift(source, target);
    if (got !== expected) failures.push(`${what}: wrote ${JSON.stringify(got)}, not ${JSON.stringify(expected)}`);
  }
  // An id is not a language: the fence written by lower --markdown holds at most a language.
  checked++;
  const withId = lift('```python #code:a\nx = 1\n```\n', 'markdown');
  if (!withId.startsWith('<```')) failures.push(`a code block with an id, lower --markdown: wrote ${JSON.stringify(withId)}, not the sign`);

  // 5. A code block an import makes, as a Quarto cell does: written with its code on lines of its own.
  checked++;
  const cell = makeOpaqueTag('code-block', 'x <- 1\n', { contentHandler: 'code-block', positional: ['r'], classes: ['cell'], kwargs: { options: 'setup, echo=FALSE' } });
  const saved = serializeCanonical({ type: 'root', children: [cell] });
  if (!saved.includes('|\nx <- 1\n```>')) failures.push(`an imported cell is written ${JSON.stringify(saved)}, its code not on a line of its own`);
  else {
    const back = nodesAfterGate(saved);
    if (back.length !== 1 || back[0].content !== 'x <- 1\n' || back[0].kwargs.options !== 'setup, echo=FALSE') failures.push(`an imported cell, written and read again, is ${JSON.stringify(back)}`);
  }

  // 6. The importer's code blocks have one text, whatever Pandoc's block carries: an empty one is empty, with an id or not.
  checked++;
  const pandoc = { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [
    { t: 'CodeBlock', c: [['', ['python'], []], ''] }, { t: 'CodeBlock', c: [['code:b', ['python'], []], ''] },
    { t: 'CodeBlock', c: [['', ['python'], []], 'x = 1'] }, { t: 'CodeBlock', c: [['code:c', ['python'], []], 'x = 1'] }] };
  const importedTree = convertPandoc(pandoc, { table: tableFor('probe.md'), onDropped: () => {} });
  const importedSource = writeImported(importedTree, new VFile({ path: 'probe.md' }), null);
  const texts = nodesAfterGate(importedSource).map((node) => node.content);
  if (JSON.stringify(texts) !== JSON.stringify(['', '', 'x = 1\n', 'x = 1\n'])) failures.push(`the importer's code blocks hold ${JSON.stringify(texts)}, not one text whatever they carry`);

  for (const line of failures) console.error(`  DIFFERS: ${line}`);
  console.log(`code-block identity: ${Object.keys(SAMPLES).length} samples × ${Object.keys(OPENERS).length} openers, the commands' forms and an imported cell = ${checked} checks; ${checked - failures.length} hold, ${failures.length} differ`);
  assert.equal(failures.length, 0, `a code block is not one node in three spellings on ${failures.length} check(s)`);
  console.log('PASS: a code block is one node in three spellings (node after the gate, eHTML, JATS, lift / lower), and the commands write it as the spec says');
}
