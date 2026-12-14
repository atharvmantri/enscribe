// A quoted value (notes/specs/escape-rules-spec.md, "Escapes in attributes"; #573): inside `"…"` or `'…'`, a
// backslash before the value's own quote mark or before another backslash stands for that character, and every
// other backslash is kept as typed. One table of cases, run against each place that reads a quoted value and the
// one place that writes it, so that they agree:
//   - the grammar (`QuotedStringValue`, packages/enscribe/grammar/enscribe.peggy), as the writer asks it (parseTag);
//   - the tag scanner (packages/enscribe/src/parser/syntax.js), which finds where a tag ends: a document parsed;
//   - a citation's interior (packages/enscribe/src/interpreter/lib/cite-items.js), which picks a setting out of it;
//   - the writer (`bareOrQuoted`, serialize-canonical.js): a value written, then read back.
// A line break in a value has no spelling: the writer writes it as a space, and the run says so.
import assert from 'node:assert';
import { VFile } from 'vfile';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { parse as parseTag } from '@enscribejs/enscribe/parser/generated/parser';
import { parseCiteInterior } from '@enscribejs/enscribe/interpreter/lib/cite-items';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { writeImported } from '../src/cli.js';

/** What an author types after `k=` (a setting the parse keeps a setting), and the value read, or null where the tag is no longer a tag. */
export const CASES = [
  { typed: `"one 'kind' only"`, value: "one 'kind' only" },
  { typed: `'one "kind" only'`, value: 'one "kind" only' },
  { typed: `"Smith's \\"big\\" run"`, value: 'Smith\'s "big" run' },
  { typed: `'Smith\\'s "big" run'`, value: 'Smith\'s "big" run' },
  { typed: `"C:\\path\\to\\file.png"`, value: 'C:\\path\\to\\file.png' },
  { typed: `"$\\alpha$ and Fr\\'echet"`, value: "$\\alpha$ and Fr\\'echet" },
  { typed: `"a \\\\ b"`, value: 'a \\ b' },
  { typed: `"ends in a backslash\\\\"`, value: 'ends in a backslash\\' },
  { typed: `"a \\"quoted\\" > sign | here"`, value: 'a "quoted" > sign | here' },
  { typed: `'it\\'s > here'`, value: "it's > here" },
  { typed: `"5\\" > 4"`, value: '5" > 4' },
  { typed: `'a \\"b'`, value: 'a \\"b' },
  { typed: `"C:\\dir\\"`, value: null },
];

/** The value the grammar reads for `k=<typed>`, or null where it reads no tag. */
function byGrammar(typed) {
  try { return parseTag(`<aside k=${typed}>`).kwargs?.k ?? null; } catch { return null; }
}

/** The value a document parsed reads for `k=<typed>`, or null where the parse makes no such tag. */
function byDocument(typed) {
  let found = null;
  (function walk(n) {
    if (n?.type === 'enscribeTag' && n.tagname === 'aside') found = n.kwargs?.k ?? null;
    for (const c of n?.children ?? []) walk(c);
  })(liftToCanonicalMdast(`<aside k=${typed} | Alpha.>\n`));
  return found;
}

/** The value the grammar, and a document, read for the first item of the list `[<typed>, z]`, or null. */
function byList(typed) {
  let grammar = null;
  try { grammar = parseTag(`<aside [${typed}, z]>`).positional?.[0]?.[0] ?? null; } catch { /* no tag */ }
  let document = null;
  (function walk(n) {
    if (n?.type === 'enscribeTag' && n.tagname === 'aside') document = n.positional?.[0]?.[0] ?? null;
    for (const c of n?.children ?? []) walk(c);
  })(liftToCanonicalMdast(`<aside [${typed}, z] | Alpha.>\n`));
  return { grammar, document };
}

/** A list's item written by the writer, and what it reads back; and what the writer said. */
function writtenInList(value) {
  const tree = liftToCanonicalMdast('<aside [x, z] | Alpha.>\n');
  (function walk(n) { if (n?.tagname === 'aside') n.positional = [[value, 'z']]; for (const c of n?.children ?? []) walk(c); })(tree);
  const breaks = [];
  const source = serializeCanonical(tree, { onLineBreakInValue: (at) => breaks.push(at) });
  const m = /<aside \[(.*), z\]/.exec(source);
  return { source, back: m ? byList(m[1]).document : null, breaks };
}

/** A citation's items (each key and the words before it) and what it could not read, its interior holding `prefix=<typed>`. */
function byCitation(typed) {
  const read = parseCiteInterior(` prefix=${typed} @smith2020`);
  return { items: (read.items ?? []).map((it) => [it.key, it.prefix]), malformed: read.malformed ?? [] };
}

/** A value written by the writer, and what it reads back; and what the writer said. */
function written(value) {
  const tree = liftToCanonicalMdast('<aside k=x | Alpha.>\n');
  (function walk(n) { if (n?.tagname === 'aside') n.kwargs.k = value; for (const c of n?.children ?? []) walk(c); })(tree);
  const breaks = [];
  const source = serializeCanonical(tree, { onLineBreakInValue: (at) => breaks.push(at) });
  return { source, back: byDocument(source.match(/k=(.*?) \| Alpha/)?.[1] ?? ''), breaks };
}

export function run_tests() {
  // Every disagreement, by reader and case, before any assertion: so a failure shows each place that reads otherwise.
  const wrong = [];
  const expect = (who, typed, got, want) => { if (JSON.stringify(got) !== JSON.stringify(want)) wrong.push(`${who}: k=${typed} gives ${JSON.stringify(got)}, not ${JSON.stringify(want)}`); };
  for (const { typed, value } of CASES) {
    expect('the grammar', typed, byGrammar(typed), value);
    expect('the tag scanner (a document)', typed, byDocument(typed), value);
    if (value !== null) {
      expect('a list\'s item (the grammar, a document)', typed, byList(typed), { grammar: value, document: value });
      expect('a list\'s item, written', typed, writtenInList(value).back, value);
      expect('a citation\'s interior', typed, byCitation(typed), { items: [['smith2020', '']], malformed: [] });
      const w = written(value);
      expect(`the writer (wrote ${w.source.trim().replace(/\n/g, ' ')})`, typed, w.back, value);
    }
  }
  // A line break: written as a space, and said, naming the tag and the setting.
  const broken = written('line one\nline two');
  expect('the writer, a line break', '(a line break)', broken.back, 'line one line two');
  expect('the writer, a line break said', '(a line break)', broken.breaks.map(({ tagname, key }) => [tagname, key]), [['aside', 'k']]);
  const brokenItem = writtenInList('line one\nline two');
  expect('the writer, a line break in a list\'s item', '(a line break)', [brokenItem.back, brokenItem.breaks.map(({ tagname, key }) => [tagname, key])], ['line one line two', [['aside', null]]]);
  const tree = liftToCanonicalMdast('<aside k=x | Alpha.>\n');
  (function walk(n) { if (n?.tagname === 'aside') n.kwargs.k = 'line one\nline two'; for (const c of n?.children ?? []) walk(c); })(tree);
  const file = new VFile({ path: 'x.emd' });
  try { writeImported(tree, file, null); } catch (e) { wrong.push(`the run, a line break: threw ${e.message}`); }
  expect('the run, a line break', '(a line break)', file.messages.map((m) => m.reason), ['The line break in the setting `k` of `<aside>` is written as a space.']);
  for (const line of wrong) console.error(`  QUOTED VALUE: ${line}`);
  assert.strictEqual(wrong.length, 0, `quoted values: ${wrong.length} disagreement(s) with the rule`);
  console.log(`PASS: quoted values — ${CASES.length} cases, each read alike by the grammar, a document's tag scanner and a citation's interior, and written so that it reads back; a line break written as a space and said`);
}
