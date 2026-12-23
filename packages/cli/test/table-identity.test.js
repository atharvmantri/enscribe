// A Markdown table is one node in two spellings — the identity guard (#478).
//
// notes/specs/idioms.md says of a bare idiom and its tagged form: "after normalization, they
// *are* the identical node." For a pipe table (notes/specs/interpreter.md §3.1.5) that means
// the same rows written bare and inside `<table md>…</table>` give
//
//   - the same node after the gate: the same `content` (the rows), the same `_parsedCells` (the
//     cells) and the same attributes;
//   - the same rendered eHTML and the same JATS;
//   - the same output from `lift`, `lower` and `lower --markdown`.
//
// WHAT IS NOT COMPARED, and why. `form`, `rawArgs` and the places (`position`, a tag's
// records of where its words and its settings' values stand, `contentPlaces` and `valuePlaces`, and the parts of its
// spelling, `constructs`)
// record how and where a node was spelled, not what it is: they differ between `*x*` and `<i>x</i>`. Inside the cells only the places
// are dropped: the same cell stands at another place in each spelling.
//
// THE NODE HOLDS THE TABLE TWICE: the rows (what the serializer writes) and the cells (what
// everything else reads). So the guard also checks that they agree: writing the node back and
// reading it again gives the same node.
//
// THE ONE-TAG FORM `<table md | …>` is tag pipe content: its rows are kept as typed, and the tag
// ends at the first `>` in them that closes nothing. It is equal to the other two wherever it ends
// where it should, and it is checked there.
// PIPE_FORM_DIFFERS names the samples where it does not, each with its reason. That list only
// shrinks: a sample listed there that starts to agree fails the guard.
import assert from 'node:assert';
import { VFile } from 'vfile';
import { liftToCanonicalMdast, buildEnscribePipeline } from '@enscribejs/enscribe';
import { discover } from '@enscribejs/enscribe/core/walkers/discover';
import { serializeCanonical, SERIALIZER_TARGETS } from '../src/serialize-canonical.js';
import { enscribeToJats } from '../src/jats-export/index.js';

const H = '| A | B |\n|---|---|\n';

/** Each sample is the ROWS of one Markdown table: a header row, a delimiter row, body rows. */
export const SAMPLES = {
  // The six rows of the slice's evidence table (issue #478), whole and one at a time.
  'evidence: all six rows':      '| *h1* | h2 |\n|---|:-:|\n| *c* | <i \\| x> |\n| a \\| b | `p|q` |\n| $x^2$ | <b | tagpipe> |\n| <cite @k> | plain |',
  'evidence: header markup':     '| *h1* | h2 |\n|---|:-:|\n| c | d |',
  'evidence: escaped tag pipe':  H + '| *c* | <i \\| x> |',
  'evidence: escaped pipe':      H + '| a \\| b | `p|q` |',
  'evidence: bare tag pipe':     H + '| $x^2$ | <b | tagpipe> |',
  'evidence: citation':          H + '| <cite @k> | plain |',
  // Cells.
  'plain cells':                 H + '| one | two |\n| three | four |',
  'emphasis, strong, strike':    H + '| **b** *i* | ~~s~~ and [t](https://e.x/) |',
  'inline code':                 H + '| `code` | ``a`b`` |',
  'math':                        H + '| $x^2$ | $a_{i}+b$ |',
  'cross-reference and cite':                H + '| see <xref @tab:t> | <cite @k1 @k2> |',
  'a note, long form':           H + '| x<note>a footnote</note> | y |',
  'a note, escaped pipe':        H + '| x<note \\| a footnote> | y |',
  'a tag, long form':            H + '| <b>x</b> | c |',
  'a tag, escaped pipe':         H + '| <b \\| x> | c |',
  'a tag, bare pipe':            H + '| x<note | a footnote> | y |',
  'empty cells':                 H + '| a |  |\n|  | d |',
  'character references':        H + '| a &amp; b | &lt;x&gt; |',
  // Rows.
  'alignment row with colons':   '| A | B | C |\n|:--|:-:|--:|\n| 1 | 2 | 3 |',
  'alignment row with spaces':   '| A | B |\n| --- | :---: |\n| 1 | 2 |',
  'no edge pipes':               'A | B\n--|--\n1 | 2',
  'a row with too few cells':    H + '| 1 |\n| 1 | 2 |',
  'a row with too many cells':   H + '| 1 | 2 | 3 |',
  'header only, no body':        '| A | B |\n|---|---|',
  // Headers.
  'header markup of every kind': '| *h* | **b** `c` $m$ <b>t</b> |\n|---|---|\n| 1 | 2 |',
  'header cells that are tags':  '| <b>H</b> | <i \\| J> |\n|---|---|\n| 1 | 2 |',
  'header cross-reference and cite':         '| see <xref @tab:t> | <cite @k1 @k2> |\n|---|---|\n| 1 | 2 |',
  'a note in a header cell':     '| H<note>in the header</note> | J |\n|---|---|\n| b<note>in the body</note> | c |',
  // Characters the one-tag form's own rules reach first (see PIPE_FORM_DIFFERS).
  'a sup and a sub shortcut':    H + '| x^{2} | H_{2}O |',
  'a greater-than in a cell':    H + '| a > b | c |',
  'a less-than in a cell':       H + '| a < b | n<k |',
  'backslash escapes':           H + '| a\\_b | c\\\\d |',
  'braces':                      H + '| a {b} | \\{c\\} |',
};

const SPELLINGS = {
  bare: (rows) => `${rows}\n`,
  long: (rows) => `<table md>\n${rows}\n</table>\n`,
  pipe: (rows) => `<table md |\n${rows}\n>\n`,
};

/**
 * Where the table stands. A tagged table's rows are read by the document's own inner parser
 * (the gate is handed it), so they read as a bare table's do in the same place. Two of these
 * pin how that parser is set up, which no corpus document does:
 *   - the footnote in the cell keeps its paragraph only if tag content is parsed with the
 *     document's content model (a flow tag keeps its `<p>`);
 *   - the indented aside body is a table only if indented code is off in tag content.
 * Compared in eHTML and JATS. (Not in lift output: a table in an indented container is
 * written back as a code fence by lift's own drifted parser assembly — registry class U1, #486.)
 */
const PLACEMENT_ROWS = '| A | B |\n|---|---|\n| *c* | x<note>a footnote</note> |';
const indented = (text, by) => text.split('\n').map((line) => (line ? by + line : line)).join('\n');
const PLACEMENTS = {
  'in a long-form aside':                    (table) => `<aside>\n${table}</aside>\n`,
  'in an aside body indented four spaces':   (table) => `<aside>\n${indented(table, '    ')}</aside>\n`,
  'in a list item':                          (table) => `- item\n\n${indented(table, '  ')}`,
  'in a block quote':                        (table) => indented(table, '> '),
  'after a paragraph line, no blank line':   (table) => `A paragraph.\n${table}`,
};

/**
 * Samples on which `<table md | …>` does NOT equal the bare table, and why. The tag layer
 * owns each reason (the grammar, fenced off from #478; the root is in #482). An entry that
 * stops differing must be deleted: the guard fails on it.
 */
export const PIPE_FORM_DIFFERS = {
  'a greater-than in a cell': 'the tag ends at the first `>`',
  'a less-than in a cell':    '`n<k` opens a nested tag for the tag finder, and the tag fails to parse',
};

// ─── the three views of one source ───────────────────────────────────────────

function dropKey(value, key) {
  if (Array.isArray(value)) return value.map((v) => dropKey(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) if (k !== key) out[k] = dropKey(value[k], key);
    return out;
  }
  return value;
}

/** The table node as the gate leaves it, without the fields that record its spelling. */
function nodeAfterGate(source) {
  const found = [];
  discover(liftToCanonicalMdast(source), new Map([['table', (node) => found.push(node)]]));
  if (found.length !== 1) return { tables: found.length };
  const { form, rawArgs, position, contentPlaces, valuePlaces, constructs, ...what } = found[0];
  return ['position', 'contentPlaces', 'valuePlaces', 'constructs'].reduce(dropKey, what);
}

function rendered(source) {
  const processor = buildEnscribePipeline({});
  const file = new VFile({ value: source });
  const tree = processor.runSync(processor.parse(file), file);
  return { ehtml: String(processor.stringify(tree, file)), jats: enscribeToJats(tree) };
}

const written = (source) => SERIALIZER_TARGETS.map((target) => serializeCanonical(liftToCanonicalMdast(source), { target }));

/** Every way `source` differs from `reference` ([] = the two are one table). */
function differences(source, reference) {
  const out = [];
  try { assert.deepStrictEqual(nodeAfterGate(source), nodeAfterGate(reference)); } catch { out.push('node after the gate'); }
  const a = rendered(source);
  const b = rendered(reference);
  if (a.ehtml !== b.ehtml) out.push('eHTML');
  if (a.jats !== b.jats) out.push('JATS');
  if (written(source).join('\u0000') !== written(reference).join('\u0000')) out.push('lift / lower output');
  return out;
}

export function run_tests() {
  const failures = [];
  let checked = 0;

  for (const [name, rows] of Object.entries(SAMPLES)) {
    const bare = SPELLINGS.bare(rows);

    // 1. The bare table and <table md>…</table> are one table.
    checked++;
    const long = differences(SPELLINGS.long(rows), bare);
    if (long.length) failures.push(`"${name}": <table md>…</table> differs from the bare table in: ${long.join(', ')}`);

    // 2. The node's rows and its cells agree: written back and read again, it is the same node.
    checked++;
    const again = differences(written(bare)[0], bare);
    if (again.length) failures.push(`"${name}": the bare table, written by lift and read again, differs in: ${again.join(', ')}`);

    // 3. The one-tag form, wherever the tag layer leaves the rows alone.
    checked++;
    const pipe = differences(SPELLINGS.pipe(rows), bare);
    const expected = name in PIPE_FORM_DIFFERS;
    if (pipe.length && !expected) failures.push(`"${name}": <table md | …> differs from the bare table in: ${pipe.join(', ')}`);
    if (!pipe.length && expected) failures.push(`"${name}": <table md | …> now equals the bare table — delete it from PIPE_FORM_DIFFERS`);
  }

  // 4. Wherever the table stands, the two spellings read the same.
  for (const [where, place] of Object.entries(PLACEMENTS)) {
    checked++;
    const a = rendered(place(SPELLINGS.long(PLACEMENT_ROWS)));
    const b = rendered(place(SPELLINGS.bare(PLACEMENT_ROWS)));
    const out = [];
    if (!/<td><i>c<\/i><\/td>/.test(b.ehtml)) out.push('(the bare table is not read as a table here)');
    if (a.ehtml !== b.ehtml) out.push('eHTML');
    if (a.jats !== b.jats) out.push('JATS');
    if (out.length) failures.push(`${where}: <table md>…</table> differs from the bare table in: ${out.join(', ')}`);
  }

  for (const name of Object.keys(PIPE_FORM_DIFFERS)) {
    assert.ok(name in SAMPLES, `PIPE_FORM_DIFFERS names "${name}", which is not a sample`);
  }

  for (const line of failures) console.error(`  DIFFERS: ${line}`);
  console.log(`table identity: ${Object.keys(SAMPLES).length} samples × 3 checks + ${Object.keys(PLACEMENTS).length} placements = ${checked}; ${checked - failures.length} hold, ${failures.length} differ`);
  assert.equal(failures.length, 0, `a Markdown table is not one node in two spellings on ${failures.length} check(s)`);
  console.log('PASS: a Markdown table is one node in two spellings (node after the gate, eHTML, JATS, lift / lower)');
}
