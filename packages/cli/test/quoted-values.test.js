// A quoted value (notes/specs/escape-rules-spec.md, "Escapes in attributes"; #573): inside `"…"` or `'…'`, a
// backslash before the value's own quote mark or before another backslash stands for that character, and every
// other backslash is kept as typed. One table of cases, run against each place that reads a quoted value and the
// one place that writes it, so that they agree:
//   - the grammar (`QuotedStringValue`, packages/enscribe/grammar/enscribe.peggy), as the writer asks it (parseTag);
//   - the tag scanner (packages/enscribe/src/parser/syntax.js), which finds where a tag ends: a document parsed;
//   - a citation's interior (packages/enscribe/src/interpreter/lib/cite-items.js), which picks a setting out of it;
//   - the writer (`bareOrQuoted`, serialize-canonical.js): a value written, then read back.
// A line break in a value has no spelling: the gate reads it as a space and the run says so; the writer, given text
// that never met the gate, writes it as a space too.
import assert from 'node:assert';
import { VFile } from 'vfile';
import { liftToCanonicalMdast, canonicalizeTree, plainWords } from '@enscribejs/enscribe';
import { parse as parseTag } from '@enscribejs/enscribe/parser/generated/parser';
import { parseCiteInterior } from '@enscribejs/enscribe/interpreter/lib/cite-items';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { writeImported } from '../src/cli.js';
import { renderArticleTreeFile } from '../src/render-document.js';
import { brokenLaws } from './round-trip-law.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  { typed: `" spaces at both ends "`, value: ' spaces at both ends ' },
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

/** A list's item written by the writer, and what it reads back. */
function writtenInList(value) {
  const tree = liftToCanonicalMdast('<aside [x, z] | Alpha.>\n');
  (function walk(n) { if (n?.tagname === 'aside') n.positional = [[value, 'z']]; for (const c of n?.children ?? []) walk(c); })(tree);
  const source = serializeCanonical(tree);
  const m = /<aside \[(.*), z\]/.exec(source);
  return { source, back: m ? byList(m[1]).document : null };
}

/** A citation's items (each key and the words before it) and what it could not read, its interior holding `prefix=<typed>`. */
function byCitation(typed) {
  const read = parseCiteInterior(` prefix=${typed} @smith2020`);
  return { items: (read.items ?? []).map((it) => [it.key, it.prefix]), malformed: read.malformed ?? [] };
}

/** A value written by the writer, and what it reads back. */
function written(value) {
  const tree = liftToCanonicalMdast('<aside k=x | Alpha.>\n');
  (function walk(n) { if (n?.tagname === 'aside') n.kwargs.k = value; for (const c of n?.children ?? []) walk(c); })(tree);
  const source = serializeCanonical(tree);
  return { source, back: byDocument(source.match(/k=(.*?) \| Alpha/)?.[1] ?? '') };
}

/**
 * A caption, a title or a name is content (#515; escape-rules-spec.md, "Escapes in attributes"): its quoted value is read
 * as a value, then as text. The caption a table carries beside its rows for `caption=<typed>` (its words), and the same
 * caption once the writer has written the table and it is read again.
 */
const captionSource = (typed) => `<table md caption=${typed}>\n| A |\n|---|\n| 1 |\n</table>\n`;
function captionWords(source) {
  let part = null;
  (function walk(n) { if (n?.tagname === 'table') part = (n.parts ?? []).find((p) => p.tagname === 'caption') ?? null; for (const c of n?.children ?? []) walk(c); })(liftToCanonicalMdast(source));
  return part ? plainWords(part.content) : null;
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
      // The value, then the text: a caption's words are the value's, read as text.
      const asText = plainWords(liftToCanonicalMdast(`${value}\n`).children);
      expect('a caption attribute (the value, then the text)', typed, captionWords(captionSource(typed)), asText);
      const rewritten = serializeCanonical(liftToCanonicalMdast(captionSource(typed)));
      expect(`a caption attribute, written (wrote ${rewritten.split('\n')[0]})`, typed, captionWords(rewritten), asText);
    }
  }
  // A line break in a value (escape-rules-spec.md, "Escapes in attributes"; reply 29-22): the gate reads it as a space
  // and says so once for each value, so the page an import shows and the file it saves agree (the read-back law). The
  // writer, given text that never met the gate, writes one as a space too.
  expect('the writer, a line break', '(a line break)', written('line one\nline two').back, 'line one line two');
  expect('the writer, a line break in a list\'s item', '(a line break)', writtenInList('line one\nline two').back, 'line one line two');
  const imported = () => {
    const tree = liftToCanonicalMdast('<aside k=x [y, z] | Alpha <a href=https://example.org title=t | here>.>\n');
    (function walk(n) {
      if (n?.tagname === 'aside') { n.kwargs.k = 'line one\nline two'; n.positional = [['item one\nitem two', 'z']]; }
      if (n?.tagname === 'a') n.kwargs.title = 'line one\r\nline two';
      for (const c of [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])]) walk(c);
    })(tree);
    return tree;
  };
  const values = (tree) => {
    const out = [];
    (function walk(n) {
      if (n?.tagname === 'aside') out.push(n.kwargs?.k, n.positional?.[0]?.[0]);
      if (n?.tagname === 'a') out.push(n.kwargs?.title);
      for (const c of [...(n?.children ?? []), ...(Array.isArray(n?.content) ? n.content : [])]) walk(c);
    })(tree);
    return out;
  };
  const LINES = ['The line break in the setting `k` of `<aside>` becomes a space.', 'The line break in an item of a list of `<aside>` becomes a space.',
    'The line break in the setting `title` of `<a>` becomes a space.'];
  const gated = new VFile({ path: 'x.emd' });
  expect('the gate, a line break', '(a line break)', values(canonicalizeTree(imported(), gated)), ['line one line two', 'item one item two', 'line one line two']);
  expect('the gate, said once for each value', '(a line break)', gated.messages.map((m) => [m.reason, m.ruleId]), LINES.map((l) => [l, 'line-break-in-value']));
  const tree = imported();
  const path = join(dirname(fileURLToPath(import.meta.url)), 'x.emd');
  const saved = new VFile({ path });
  let source = '';
  try { source = writeImported(structuredClone(tree), saved, null); } catch (e) { wrong.push(`the run, a line break: threw ${e.message}`); }
  expect('the run, a line break', '(a line break)', saved.messages.map((m) => m.reason), LINES);
  const page = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: dirname(path) }));
  expect('the read-back law, a line break in a value', '(a line break)', brokenLaws(tree, path, undefined, page, source), []);
  for (const line of wrong) console.error(`  QUOTED VALUE: ${line}`);
  assert.strictEqual(wrong.length, 0, `quoted values: ${wrong.length} disagreement(s) with the rule`);
  console.log(`PASS: quoted values — ${CASES.length} cases, each read alike by the grammar, a document's tag scanner and a citation's interior, a caption attribute read as the value and then as text, and written so that it reads back; a line break a space at the gate, said once, the page and the saved file agreeing`);
}
