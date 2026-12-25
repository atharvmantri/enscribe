// Round-trip tests for `enscribe lift` (the canonical serializer).
//
// The strongest practical fidelity check is IDEMPOTENCE: if
//   canonical = serialize(lift(src))
// then lifting the canonical output again must produce the same string —
//   serialize(lift(canonical)) === canonical
// A fixed point proves the canonical source faithfully represents its own tree
// (escaping is correct, every node re-parses to itself). We also assert the
// lifted output re-parses with no error nodes.
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { COMMAND_TARGETS } from '../src/cli.js';
import { brokenLaws, render } from './round-trip-law.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The interpreter fixture corpus now lives in the consolidated `enscribe`
// package's test tree (packages/enscribe/test/fixtures).
const INTERP_FIXTURES = join(__dirname, '..', '..', 'enscribe', 'test', 'fixtures');

const lift = (src) => serializeCanonical(liftToCanonicalMdast(src));

function countErrorNodes(tree) {
  let n = 0;
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'enscribeParseError' || node.type === 'enscribeTagError') n++;
    if (node.type === 'enscribeTag' && (node.tagname === 'enscribeParseError' || node.tagname === 'enscribeTagError')) n++;
    for (const k of ['children', 'content']) if (Array.isArray(node[k])) node[k].forEach(walk);
  };
  walk(tree);
  return n;
}

/** Lift output is valid (no error nodes) and a fixed point (idempotent). */
function checkRoundTrip(label, src) {
  const once = lift(src);
  const reparsed = liftToCanonicalMdast(once);
  const errs = countErrorNodes(reparsed);
  assert.equal(errs, 0, `${label}: lifted output re-parses with no error nodes (found ${errs})`);
  const twice = serializeCanonical(reparsed);
  if (twice !== once) {
    // Show a small diff to make a failure debuggable.
    const a = once.split('\n'), b = twice.split('\n');
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if (a[i] !== b[i]) {
        console.error(`  ${label} diverges at line ${i + 1}:\n    once : ${JSON.stringify(a[i])}\n    twice: ${JSON.stringify(b[i])}`);
        break;
      }
    }
  }
  assert.equal(twice, once, `${label}: lift is idempotent (round-trip fixed point)`);
}

export function run_tests() {
  // ── synthetic mixed-form documents ──────────────────────────────────────────
  const synthetic = {
    'headings (markdown + sigil + canonical)':
      '# Intro\n\nBody.\n\n<# Sigil #>\n\nMore.\n\n<section | Canonical>\n\nEnd.',
    'inline formatting':
      'A paragraph with **bold**, *italic*, `code`, and a <b>canonical b</b>.',
    'inline + display math':
      'Inline $E = mc^2$ here.\n\n<display-math #eqn:g>\\int e^{-x^2} dx</display-math>',
    'lists and rules':
      '- one\n- two\n- three\n\n1. first\n2. second\n\n---\n\nAfter.',
    'blockquote':
      '> a quoted line\n\nAfter the quote.',
    'figure + table + theorem':
      '<fig #fig:x src=a.png | A caption.>\n\n<table csv #tab:y caption="Data" |\na,b\n1,2\n>\n\n<theorem #thm:z name="Pyth" | The statement.>',
    'citations + cross-references + notes':
      'See <xref @fig:x> and <cite @smith2020, @jones2019>.<note | A footnote.>',
    'special characters in prose':
      'Compare a < b and use a pipe and backslash carefully.',
    'data + library + bibliography':
      'Text <cite @a>.\n\n<data>\n<library |\n@misc{a, title={T}, year={2020}}\n>\n</data>\n\n<bibliography>\n</bibliography>',
    // Lists (#140): every item register lifts to the canonical `<li>` marker, and
    // multi-paragraph / nested / arg-bearing lists round-trip as a fixed point.
    'lists — every item register (<li> / <-> / <*> / `-`)':
      '<list>\n<li> canonical\n<-> dash sigil\n<*> star sigil\n- markdown idiom\n</list>',
    'lists — multi-paragraph item (peer-close)':
      '<list>\n<li> First line of the item.\n\nA second paragraph in the same item.\n<li> A short item.\n</list>',
    'lists — nested, ordered, with args':
      '<list ordered marker=lower-roman start=2 reversed>\n<li> One\n<list>\n<li> Nested a\n<li> Nested b\n</list>\n<li> Two\n</list>',
  };
  for (const [label, src] of Object.entries(synthetic)) {
    checkRoundTrip(label, src);
    console.log(`PASS: round-trip — ${label}`);
  }

  // ── #36 strict mode: sigil/canonical documents round-trip LOSSLESSLY ─────────
  // The markdown register was the lossy round-trip element (the ambiguous `#`:
  // serialize a <section> and you cannot tell whether it was authored `# H` or
  // `<section>`). With the register off, the lifted source carries the literal
  // text — no <section> coercion — so re-lift is a fixed point AND the markdown
  // (and, in canonical, the sigils) survive verbatim. `lift` now honors the
  // document's <config strict-mode>. The literal text is written with the escapes every
  // mode reads: one rule for writing text in every strict mode (#479), so `*lit*` is written
  // `\*lit\*` here as it is in an `off` document.
  {
    const sigilDoc = '<config strict-mode=sigil />\n\n# NotHeading\n\n*lit* and <# Real Head #> here.';
    const lifted = lift(sigilDoc);
    assert.ok(lifted.includes('\\# NotHeading'), 'strict sigil: literal `# NotHeading` survives lift (not coerced to <section>)');
    assert.ok(lifted.includes('\\*lit\\*'), 'strict sigil: literal `*lit*` survives lift');
    assert.ok(/<section \| Real Head>/.test(lifted), 'strict sigil: the <# … #> sigil lifts to canonical <section>');
    checkRoundTrip('strict sigil', sigilDoc);
    console.log('PASS: round-trip — strict sigil document is lossless (markdown literal, sigils interpret)');

    const canonDoc = '<config strict-mode=canonical />\n\n# NotHeading\n\n<# SigHead #> and *lit*\n\n<section | Real>\n\n<list>\n<li> item\n</list>';
    const liftedC = lift(canonDoc);
    assert.ok(liftedC.includes('\\# NotHeading'), 'strict canonical: literal `# NotHeading` survives lift');
    assert.ok(liftedC.includes('# SigHead #'), 'strict canonical: the <# … #> sigil stays literal text');
    assert.ok(!/<section[^>]*SigHead/.test(liftedC), 'strict canonical: <# SigHead #> is NOT interpreted as a section');
    assert.ok(/<section \| Real>/.test(liftedC), 'strict canonical: canonical <section> round-trips');
    checkRoundTrip('strict canonical', canonDoc);
    console.log('PASS: round-trip — strict canonical document is lossless (markdown + sigils literal)');
  }

  // off documents are unchanged: markdown-on, lossy by design (# → <section>).
  {
    const lifted = lift('# Heading\n\n*emph*');
    assert.ok(/<section \| Heading>/.test(lifted) && !lifted.includes('# Heading'),
      'strict off: markdown is still interpreted on lift (lossy by design, byte-identical to before)');
    console.log('PASS: round-trip — off document unchanged (markdown interpreted, lossy by design)');
  }

  // ── #457: a SELF-CLOSING frameable whose caption= kwarg lifts to a <caption> child ──
  // The gate lifts `caption="X"` on a self-closing `<fig … />` into a <caption> child, so
  // the node arrives at the serializer selfClosing===true but WITH content. The serializer
  // used to short-circuit on selfClosing and emit `<fig … />`, dropping the caption from
  // lift/lower output. It must now serialize the lifted child; a genuinely empty self-
  // closing tag (hr, cite/xref via @refs) must still self-close.
  {
    const figCaption = '<fig #f src=a.png caption="A dropped caption" />';
    const lifted = lift(figCaption);
    assert.ok(/A dropped caption/.test(lifted), '#457: the lifted caption survives (not dropped to <fig … />)');
    assert.ok(/<caption \| A dropped caption>/.test(lifted), '#457: the caption serializes as a <caption> child');
    checkRoundTrip('#457 self-closing fig caption', figCaption);
    console.log('PASS: round-trip — #457 self-closing <fig caption/> preserves its caption');

    // Genuinely-empty self-closing tags are untouched — they still serialize `… />`.
    const empties = 'Text <cite @a> and <xref @f>.<hr />\n\n<data>\n<library |\n@misc{a, title={T}, year={2020}}\n>\n</data>';
    const liftedEmpty = lift(empties);
    assert.ok(/<hr \/>/.test(liftedEmpty), '#457: an empty self-closing <hr /> still self-closes');
    assert.ok(/<cite @a>/.test(liftedEmpty) && /<xref @f>/.test(liftedEmpty), '#457: attribute-only cite/xref are unchanged');
    console.log('PASS: round-trip — #457 empty self-closing tags still self-close (no false positives)');
  }

  // ── real fixtures ───────────────────────────────────────────────────────────
  const fixtures = [
    'document-9-demo.emd',
    'document-45-calibration.emd',
    'document-5-linear-regression.emd',
    'document-7-tables.emd',
    'document-56-lists.emd',
  ];
  for (const f of fixtures) {
    const p = join(INTERP_FIXTURES, f);
    if (!existsSync(p)) { console.log(`SKIP: ${f} (not found)`); continue; }
    checkRoundTrip(f, readFileSync(p, 'utf8'));
    console.log(`PASS: round-trip — ${f}`);
  }

  // #499, #836: `labelled` (with `labeled`, a retired word of the numbering keys) is read as no setting
  // where config enters the system, and nowhere else. The author's source is not rewritten: lift, lower
  // and lower --markdown each write the word the author wrote. (The register guard holds the
  // same file's round trip; this pins the word, which the render alone cannot show.)
  {
    const p = join(__dirname, 'fixtures', 'register-roundtrip', 'number-labelled.emd');
    const src = readFileSync(p, 'utf8');
    for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
      const out = serializeCanonical(liftToCanonicalMdast(src), { target });
      const configLine = out.split('\n').find((l) => l.includes('<config')) ?? '';
      assert.ok(/\bnumber-equations=labelled\b/.test(configLine) && /\bnumber-figures=labelled\b/.test(configLine),
        `${command}: the <config> line keeps the spelling labelled — got: ${configLine}`);
    }
    console.log('PASS: lift / lower / lower --markdown keep the author\'s retired word labelled (#499, #836)');
  }

  // #554: a bare known boolean in a heading's sign is the flag, as in the named tag: every writer writes the sign as
  // it writes the named tag (lift `<sub-section +listed | U>`, lower `<## +listed | U ##>`), and once.
  {
    for (const [sign, named] of [
      ['<## listed | U ##>\n\nText.\n', '<sub-section listed | U>\n\nText.\n'],
      ['<# numbered | T #>\n\nText.\n', '<section numbered | T>\n\nText.\n'],
    ]) {
      for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
        const out = serializeCanonical(liftToCanonicalMdast(sign), { target });
        assert.equal(out, serializeCanonical(liftToCanonicalMdast(named), { target }), `${command} ${JSON.stringify(sign)} is written as ${JSON.stringify(named)} is`);
        assert.equal(serializeCanonical(liftToCanonicalMdast(out), { target }), out, `${command} ${JSON.stringify(sign)}: a fixed point`);
      }
    }
    console.log('PASS: lift / lower / lower --markdown write a heading sign\'s bare flag as the flag, once (#554)');
  }

  // An inline code sign takes settings only right after its back-tick, and one space at each side of its code is its own
  // (shorthand-syntax.md, the sentence on the code sign). Every writer writes each such code so that it reads the same.
  {
    const cases = [
      'Call <`python | factorial(n) `> to recurse.\n',
      'Call <`python #code:fact .wide | factorial(n) `> here.\n',
      'Count <` ls | wc -l `> lines.\n',
      'A Markdown span `a | b` here.\n',
      'Write <`<b | bold>`> for bold.\n',
      'A bar <`|x|`> and code that runs <`{js} | 1 + 1`> later.\n',
      'Spaces <`  a  `> and <` a`> kept.\n',
      'Named <inline-code python>x = 1</inline-code> here.\n',
    ];
    const path = join(__dirname, 'code-sign.emd');
    for (const src of cases) {
      const rendered = render(src, path);
      for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
        assert.deepEqual(brokenLaws(liftToCanonicalMdast(src), path, target, rendered), [], `${command} ${JSON.stringify(src)}`);
      }
    }
    const lifted = serializeCanonical(liftToCanonicalMdast(cases[0]), { target: COMMAND_TARGETS.lift });
    assert.ok(lifted.includes('<`python | factorial(n)'), `lift writes a code sign's language right after its back-tick: ${lifted}`);
    console.log(`PASS: lift / lower / lower --markdown write an inline code sign so that it reads the same (${cases.length} sources × 3)`);
  }

  // #977: a <config> flag written with its sign is the setting, so every writer writes it as the setting with `=`,
  // and once; a signed name that is not one of <config>'s flags is kept as it was written.
  {
    for (const [signed, valued] of [
      ['<config +toc -number-sections />\n\nText.\n', '<config toc=true number-sections=false />\n\nText.\n'],
      ['<config +flooble />\n\nText.\n', '<config +flooble />\n\nText.\n'],
    ]) {
      for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
        const out = serializeCanonical(liftToCanonicalMdast(signed), { target });
        assert.equal(out, serializeCanonical(liftToCanonicalMdast(valued), { target }), `${command} ${JSON.stringify(signed)} is written as ${JSON.stringify(valued)} is`);
        assert.equal(serializeCanonical(liftToCanonicalMdast(out), { target }), out, `${command} ${JSON.stringify(signed)}: a fixed point`);
      }
    }
    console.log('PASS: lift / lower / lower --markdown write a <config> flag\'s sign as the setting, once (#977)');
  }

  // #543: a display's environment word, which the gate puts in canonical form: the default `equation` is not written,
  // a starred word is the word with -numbered. A math sign takes no settings (#482, ruled 2026-12-24), so a display
  // with a word, a label or a flag is written as the named tag, and one with none as the sign; a bar in a sign is the
  // formula's, and what was a label before a bar is now the formula's words, written back as they were typed.
  {
    const cases = [
      ['<math equation>\nE = mc^2\n</math>\n', '<$$\nE = mc^2\n$$>\n'],
      ['<math align*>\nx &= a \\\\ &= c\n</math>\n', '<display-math align -numbered>\nx &= a \\\\ &= c\n</display-math>\n'],
      ['<math #eqn:s align* +numbered>\nx &= a\n</math>\n', '<display-math #eqn:s align +numbered>\nx &= a\n</display-math>\n'],
      ['<math gather>\na \\\\\nb\n</math>\n', '<display-math gather>\na \\\\\nb\n</display-math>\n'],
      ['<math pmatrix>\n1 & 2\n</math>\n', '<display-math pmatrix>\n1 & 2\n</display-math>\n'],
      ['<math bogus>\nx\n</math>\n', '<display-math bogus>\nx\n</display-math>\n'],
      ['<align #eqn:al>\nx &= a \\\\\n  &= c\n</align>\n', '<display-math #eqn:al align>\nx &= a \\\\\n  &= c\n</display-math>\n'],
      ['<matrix>\n1 & 2\n</matrix>\n', '<display-math matrix>\n1 & 2\n</display-math>\n'],
      ['<$$ P(A | B) = 1 $$>\n', '<$$ P(A | B) = 1 $$>\n'],
      ['<$$ |x| + 1 $$>\n', '<$$ |x| + 1 $$>\n'],
      ['<$$ x = |y| $$>\n', '<$$ x = |y| $$>\n'],
      ['<$$ #eq:x | E $$>\n', '<$$ #eq:x | E $$>\n'],
    ];
    for (const [src, want] of cases) {
      for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
        const out = serializeCanonical(liftToCanonicalMdast(src), { target });
        assert.equal(out, want, `${command} ${JSON.stringify(src)}`);
      }
      checkRoundTrip(`#543 ${JSON.stringify(src)}`, src);
    }
    console.log('PASS: lift / lower / lower --markdown write a display\'s environment word in its one form (#543)');
  }

  // #482 (reply 32): a display sits in a line of text and shows as a block. Wherever it stands, in its sign or its named
  // tag, lift, lower and lower --markdown write it so that it reads the same: the same page, written once, no error.
  {
    const spellings = ['<$$ a = b $$>', '<display-math #eqn:x>a = b</display-math>', '<display-math #eqn:x>\na = b\n</display-math>'];
    const places = [
      'Alpha.\n\nDM\n\nBravo.\n',
      'Alpha.\n\nDM and words.\n',
      'Words DM more words.\n',
      'Words before DM\n\nNext.\n',
      '<list>\n<li> Item DM after.\n<li> Two\n</list>\n',
      'Text<note>A note DM done.</note> end.\n',
      '<fig src=a.png>\n<caption | A cup DM here.>\n</fig>\n',
      '<minipage>\nBox words DM after.\n</minipage>\n',
    ];
    const cases = [
      ...places.flatMap((place) => spellings.map((dm) => place.replace('DM', () => dm))),
      ...spellings.slice(0, 2).map((dm) => '| A | B |\n|---|---|\n| DM | b |\n'.replace('DM', () => dm)),   // a row is one line
      // A display alone whose row begins as a Markdown list would: written where a block stands, as it was read.
      'Alpha.\n\n<display-math #eqn:x gather>\na = b \\\\\n+ c\n</display-math>\n\nBravo.\n',
      // The same display, standing where a line begins: in a paragraph after its words, and alone in a container (the
      // review's inputs), written where it stands, at the start of its line (#596).
      ...[
        'Words\nDM\nafter.\n', 'Text<note>\nDM\n</note> end.\n', '<list>\n<li>\nDM\n<li> Two\n</list>\n', '<theorem>\nDM\n</theorem>\n',
        '<blockquote>\nDM\n</blockquote>\n', '<dl>\n<dt | Term>\n<dd>\nDM\n</dd>\n</dl>\n', '<aside>\nDM\n</aside>\n',
      ].map((place) => place.replace('DM', () => '<display-math #eqn:y gather>\na = b \\\\\n+ c\n</display-math>')),
      // Two displays, one under the other, are one paragraph shown as the two displays.
      'A.\n\n<$$ a $$>\n<$$ b $$>\n\nB.\n',
      'A.\n\n<display-math #eqn:a>\na\n</display-math>\n<display-math #eqn:b>\nb\n</display-math>\n\nB.\n',
    ];
    const path = join(__dirname, 'display-in-a-line.emd');
    for (const src of cases) {
      const rendered = render(src, path);
      for (const [command, target] of Object.entries(COMMAND_TARGETS)) {
        assert.deepEqual(brokenLaws(liftToCanonicalMdast(src), path, target, rendered), [], `${command} ${JSON.stringify(src)}`);
      }
    }
    console.log(`PASS: lift / lower / lower --markdown write a display so that it reads the same, wherever it stands (${cases.length} sources × 3)`);
  }

  // #1009: a display-math-only container must keep its block form after repeated lifts.
  checkRoundTrip('display-math-only aside', '<aside>\n$$\nx^2\n$$\n</aside>\n');
  console.log('PASS: #1009 display-math-only aside is idempotent');

  console.log('All lift round-trip tests passed.');
}
