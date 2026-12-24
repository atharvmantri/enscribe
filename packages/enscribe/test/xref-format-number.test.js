// #540 — `<xref @id format=number>` prints the target's number alone, for a sentence where the
// author writes the word ("Equation <xref @eqn:x format=number>" reads "Equation 1").
//
// The text is made in one place, `computeXrefText` (xref-resolution.js). These tests render whole
// documents through the real pipeline, so whatever path a reference's text takes to the page is
// the one under test:
//
//   1. the sentence of #540, beside references written without `format` (which do not change);
//   2. every kind of numbered target, in an article and in a book: the number alone is the
//      default text with its word removed. The kinds are the counters of NUMBERED_TAGNAMES plus
//      the targets registered beside it (notes, sections, book parts); a counter added to that
//      table fails here until it has a case;
//   3. a target with no number: what <xref> prints today, and one `xref:no-number` warning;
//   4. a value that is not accepted (the reserved ones included): one `xref:invalid-format`
//      warning, the default text, no `data-xref-format` in the page, and the node keeps the
//      authored kwarg (so lift / lower write it back — their half is in the cli package's
//      serialize-canonical.test.js);
//   5. `-link`, and a missing target.

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { NUMBERED_TAGNAMES } from '../src/interpreter/plugins/numbering.js';
import { enscribeXrefResolution, referenceText } from '../src/interpreter/plugins/xref-resolution.js';
import { liftToCanonicalMdast } from '../src/interpreter/index.js';
import { ENSCRIBE_CONFIG } from '../src/core/file-data-keys.js';
import { ensureRegistry } from '../src/core/registry.js';
import { makeTag } from '../src/core/tag.js';

const ACCEPTED = VOCABULARY.xref.enscribe_attributes.kwargs.format.values;

const render = (src) => {
  const file = buildEnscribePipeline({}).processSync(src);
  return { html: String(file), messages: file.messages };
};
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text of the link to `id`: the one written without `data-xref-format` (`plain`), or the one
 *  with `data-xref-format="number"` (`number`). Exactly one of each is expected. */
function linkText(html, id, which) {
  const attrs = which === 'number' ? ' data-xref-format="number"' : '';
  const all = [...html.matchAll(new RegExp(`<a href="#${escapeRe(id)}" class="xref"${escapeRe(attrs)}>([^<]*)</a>`, 'g'))];
  assert.equal(all.length, 1, `exactly one ${which} link to #${id} (found ${all.length})`);
  return all[0][1];
}
const rule = (messages, id) => messages.filter((m) => `${m.source}:${m.ruleId}` === id);

/** For each case, the default text is "<word> <number>" and format=number prints "<number>". */
function checkKinds(html, cases, where) {
  for (const { id, word, num } of cases) {
    const plain = linkText(html, id, 'plain');
    const bare = linkText(html, id, 'number');
    assert.equal(plain, `${word} ${num}`, `${where}: <xref @${id}> reads "${word} ${num}" (unchanged)`);
    assert.equal(bare, num, `${where}: <xref @${id} format=number> reads "${num}", the default text without its word`);
  }
}
const xrefLines = (cases) => cases.map(({ id }) => `R <xref @${id}> / <xref @${id} format=number>.`).join('\n\n');

function theSentenceOf540() {
  // ── 1. The sentence of #540 ─────────────────────────────────────────────────────────────
  {
    const { html, messages } = render([
      '<display-math #eqn:x>a = b</display-math>', '',
      '<fig #fig:f src=x.png | A figure.>', '',
      '<section #sec:m | Methods>', '',
      'See <xref @eqn:x>, Equation <xref @eqn:x format=number>, <xref @fig:f>, and Section <xref @sec:m>.', '',
    ].join('\n'));
    assert.ok(html.includes('Equation <a href="#eqn:x" class="xref" data-xref-format="number">1</a>'),
      '#540: "Equation <xref @eqn:x format=number>" reads "Equation 1"');
    assert.ok(html.includes('See <a href="#eqn:x" class="xref">equation 1</a>'), 'a reference without format is unchanged');
    assert.ok(html.includes('<a href="#fig:f" class="xref">figure 1</a>'), 'a figure reference without format is unchanged');
    assert.ok(html.includes('Section <a href="#sec:m" class="xref">Methods</a>'), 'a section reference without format is unchanged');
    assert.deepEqual(messages.filter((m) => m.source === 'xref').map(String), [], 'no cross-reference warning');
    console.log('PASS: #540 — "Equation <xref @eqn:x format=number>" reads "Equation 1"; references without format are unchanged');
  }
}

function everyKindPrintsItsNumberAlone() {
  // ── 2. Every kind of numbered target, in an article and in a book ───────────────────────
  const covered = new Set();
  {
    const cases = [
      { counter: 'equation', id: 'eqn:e', word: 'equation', num: '1', src: '<display-math #eqn:e>a = b</display-math>' },
      { counter: 'figure', id: 'fig:f', word: 'figure', num: '1', src: '<fig #fig:f src=x.png | A figure.>' },
      { counter: 'table', id: 'tab:t', word: 'table', num: '1', src: '<table #tab:t md caption="A table.">\n| x |\n|---|\n| 1 |\n</table>' },
      { counter: 'theorem', id: 'thm:t', word: 'theorem', num: '1', src: '<theorem #thm:t | A theorem.>' },
      { counter: 'theorem', id: 'lem:l', word: 'lemma', num: '2', src: '<lemma #lem:l | A lemma, on the shared counter.>' },
      { counter: 'definition', id: 'def:d', word: 'definition', num: '1', src: '<definition #def:d | A definition.>' },
      { counter: 'example', id: 'ex:x', word: 'example', num: '1', src: '<example #ex:x | An example.>' },
      { counter: 'remark', id: 'rem:r', word: 'remark', num: '1', src: '<remark #rem:r +numbered | A remark.>' },
      { counter: 'proof', id: 'prf:p', word: 'proof', num: '1', src: '<proof #prf:p +numbered | A proof.>' },
      { counter: 'box', id: 'box:b', word: 'box', num: '1', src: '<aside #box:b +numbered | A box.>' },
      { counter: 'minipage', id: 'mp:m', word: 'minipage', num: '1', src: '<minipage #mp:m +numbered caption="A box." | Inside.>' },
      { counter: 'note', id: 'note:n', word: 'note', num: '1', src: 'Text.<note #note:n | A note.>' },
      { counter: 'section', id: 'sec:s', word: 'section', num: '1', src: '' },
    ];
    const { html, messages } = render([
      '<config number-sections />', '',
      '<section #sec:s | Targets>', '',
      ...cases.filter((c) => c.src).flatMap((c) => [c.src, '']),
      '<section | References>', '',
      xrefLines(cases), '',
    ].join('\n'));
    checkKinds(html, cases, 'article');
    assert.deepEqual(messages.filter((m) => m.source === 'xref').map(String), [], 'article: no cross-reference warning');
    for (const c of cases) covered.add(c.counter);
    console.log(`PASS: #540 — format=number in an article, every kind (${cases.length} targets): the default text without its word`);
  }
  {
    // A book with section numbering on: chapter-scoped numbers, an appendix's letter, the
    // document-wide note count. (No <part> here: a part's number is a question, #560.)
    const cases = [
      { counter: 'book-part', id: 'chapter:two', word: 'chapter', num: '2' },
      { counter: 'section', id: 'sec:m', word: 'section', num: '2.1' },
      { counter: 'figure', id: 'fig:f', word: 'figure', num: '2.1' },
      { counter: 'equation', id: 'eqn:x', word: 'equation', num: '2.1' },
      { counter: 'theorem', id: 'thm:t', word: 'theorem', num: '2.1' },
      { counter: 'note', id: 'note:n', word: 'note', num: '2' },
      { counter: 'book-part', id: 'app:a', word: 'appendix', num: 'A' },
      { counter: 'section', id: 'sec:app', word: 'section', num: 'A.1' },
    ];
    const { html, messages } = render([
      '<meta type=book title="A book">', '</meta>', '',
      '<config number-sections />', '',
      '<chapter #chapter:one | First>', '',
      'Text.<note | The first note.>', '',
      '<chapter #chapter:two | Second>', '',
      '<section #sec:m | Methods>', '',
      '<fig #fig:f src=x.png | A figure.>', '',
      '<display-math #eqn:x>a = b</display-math>', '',
      '<theorem #thm:t | A theorem.>', '',
      'Text.<note #note:n | The second note.>', '',
      xrefLines(cases), '',
      '<appendix #app:a | Notation>', '',
      '<section #sec:app | Symbols>', '',
    ].join('\n'));
    checkKinds(html, cases, 'book');
    assert.deepEqual(messages.filter((m) => m.source === 'xref').map(String), [], 'book: no cross-reference warning');
    for (const c of cases) covered.add(c.counter);
    console.log(`PASS: #540 — format=number in a book (${cases.length} targets): 2.1, A, A.1 and the book-wide note count`);
  }
  {
    // A part: whatever number it takes (#560), format=number prints that number without the word.
    const { html } = render([
      '<meta type=book title="A book">', '</meta>', '',
      '<config number-sections />', '',
      '<part #part:one | Part One>', '',
      '<chapter #chapter:one | First>', '',
      'R <xref @part:one> / <xref @part:one format=number>.', '',
    ].join('\n'));
    const plain = linkText(html, 'part:one', 'plain');
    assert.match(plain, /^part \S+$/, 'a part reads "part N"');
    assert.equal(linkText(html, 'part:one', 'number'), plain.slice('part '.length), 'format=number prints the part\'s number alone');
    console.log('PASS: #540 — format=number on a part prints the part\'s number without the word');
  }
  {
    const required = new Set([...NUMBERED_TAGNAMES.values(), 'note', 'section', 'book-part']);
    assert.deepEqual([...covered].sort(), [...required].sort(),
      'the cases above cover every kind of numbered target: each counter of NUMBERED_TAGNAMES, notes, sections and book parts');
    console.log(`PASS: #540 — the cases cover every kind of numbered target (${required.size} kinds, from NUMBERED_TAGNAMES)`);
  }
}

function aTargetWithNoNumber() {
  // ── 3. A target with no number ──────────────────────────────────────────────────────────
  {
    const { html, messages } = render([
      '<section #sec:m | Methods>', '',
      '<fig #fig:un -numbered src=x.png | An unnumbered figure.>', '',
      '<``` python #code:hello | print(1) ```>', '',
      'A <xref @sec:m> / Section <xref @sec:m format=number>.', '',
      'B <xref @fig:un> / <xref @fig:un format=number>.', '',
      'C <xref @code:hello> / Listing <xref @code:hello format=number>.', '',
      'D <xref @sec:m format=number> again.', '',
    ].join('\n'));
    // What <xref> prints today: the section's title, the label's tail. format=number changes nothing.
    assert.equal(linkText(html, 'sec:m', 'plain'), 'Methods');
    assert.equal(linkText(html, 'fig:un', 'plain'), 'un');
    assert.equal(linkText(html, 'code:hello', 'plain'), 'hello');
    assert.equal(linkText(html, 'fig:un', 'number'), 'un', 'an unnumbered float prints its label tail under format=number');
    assert.equal(linkText(html, 'code:hello', 'number'), 'hello', 'a code listing prints its label tail under format=number');
    assert.equal((html.match(/<a href="#sec:m" class="xref" data-xref-format="number">Methods<\/a>/g) ?? []).length, 2,
      'an unnumbered section prints its title under format=number (twice written, twice printed)');
    const noNumber = rule(messages, 'xref:no-number');
    assert.equal(noNumber.length, 4, 'one xref:no-number per reference that asks a number of a target with none (the plain ones do not warn)');
    for (const id of ['sec:m', 'fig:un', 'code:hello']) {
      assert.ok(noNumber.some((m) => m.reason.includes(id)), `the warning names ${id}`);
    }
    assert.ok(noNumber.every((m) => m.line != null), 'each warning carries the reference\'s position');
    assert.ok(!html.includes('xref-error'), 'no flag in the document: the link works and points at the right target');
    console.log('PASS: #540 — an unnumbered target prints what <xref> prints today; one xref:no-number per reference, on the stream only');
  }
}

function aValueThatIsNotAccepted() {
  // ── 4. A value that is not accepted ─────────────────────────────────────────────────────
  {
    assert.deepEqual(ACCEPTED, ['number', 'default'], 'xref.md declares the built values, number and default (premise)');
    for (const bad of ['numbr', 'Number', 'name', 'full', 'label-only', '""']) {
      const { html, messages } = render(`<display-math #eqn:x>a = b</display-math>\n\nEquation <xref @eqn:x format=${bad}>.\n`);
      const shown = bad === '""' ? '' : bad;
      assert.ok(html.includes('Equation <a href="#eqn:x" class="xref">equation 1</a>'),
        `format=${bad}: the default text, and no data-xref-format in the page, as if no format were written`);
      const invalid = rule(messages, 'xref:invalid-format');
      assert.equal(invalid.length, 1, `format=${bad}: exactly one xref:invalid-format`);
      assert.ok(invalid[0].reason.includes(`format="${shown}"`), `format=${bad}: the warning names the kwarg and the value`);
      assert.ok(invalid[0].reason.includes(`expected ${ACCEPTED.join(', ')}`), `format=${bad}: the warning names the accepted values, read from the vocabulary`);
      assert.ok(invalid[0].reason.includes('the default applies'), `format=${bad}: the warning says the default applies`);
      assert.ok(invalid[0].line != null, `format=${bad}: the warning carries the reference's position`);
    }
    for (const good of ACCEPTED) {
      const { html, messages } = render(`<display-math #eqn:x>a = b</display-math>\n\nEquation <xref @eqn:x format=${good}>.\n`);
      assert.equal(rule(messages, 'xref:invalid-format').length, 0, `format=${good} is accepted: no warning`);
      assert.ok(html.includes(`data-xref-format="${good}"`), `format=${good} is written as data-xref-format`);
    }
    // The node keeps the authored kwarg: the resolver replaces the <xref> with a marker and does not
    // rewrite the author's node (the serializers write the author's source back from it).
    {
      const file = { data: {}, message() {} };
      const registry = ensureRegistry(file);
      registry.assign('equation', 'eqn:x', { numbered: true, data: {} });
      registry.numberRegistry();
      const xref = { ...makeTag('xref', null), atRefs: ['eqn:x'], kwargs: { format: 'numbr' }, booleans: {} };
      const tree = { type: 'root', children: [{ type: 'paragraph', children: [xref] }] };
      enscribeXrefResolution()(tree, file);
      assert.deepEqual(xref.kwargs, { format: 'numbr' }, 'the authored node keeps format=numbr');
      const marker = tree.children[0].children[0];
      assert.equal(marker.tagname, '__xref-marker');
      assert.equal(marker.kwargs.xrefFormat, null, 'the marker carries no format for a value that is not accepted');
      assert.equal(marker.kwargs.text, 'equation 1', 'the marker carries the default text');
    }
    console.log(`PASS: #540 — a value that is not accepted (the reserved name / full / label-only included): one xref:invalid-format, the default text, no data-xref-format; the node keeps the kwarg`);
  }
}

function linkOffAndAMissingTarget() {
  // ── 5. -link, and a missing target ──────────────────────────────────────────────────────
  {
    const { html, messages } = render('<display-math #eqn:x>a = b</display-math>\n\nEquation <xref @eqn:x format=number -link>.\n');
    assert.ok(html.includes('Equation <xref data-xref-format="number">1</xref>'), '-link with format=number: the number alone, in a <xref> with no href');
    assert.deepEqual(messages.filter((m) => m.source === 'xref').map(String), [], '-link: no cross-reference warning');
  }
  {
    const { html, messages } = render('Equation <xref @eqn:missing format=number>.\n');
    assert.ok(html.includes('<a href="#eqn:missing" class="xref-error">??xref: eqn:missing??</a>'), 'a missing target keeps its error marker');
    assert.equal(rule(messages, 'xref:target-not-found').length, 1, 'a missing target keeps its warning');
    assert.equal(rule(messages, 'xref:no-number').length + rule(messages, 'xref:invalid-format').length, 0, 'and gets no format warning');
  }
  {
    // The value is checked before the target is looked up: two mistakes, two warnings.
    const { messages } = render('Equation <xref @eqn:missing format=numbr>.\n');
    assert.equal(rule(messages, 'xref:invalid-format').length, 1, 'a value that is not accepted is reported even when the target is missing');
    assert.equal(rule(messages, 'xref:target-not-found').length, 1, 'and the missing target is reported too');
  }
  console.log('PASS: #540 — format=number with -link prints the number in a <xref>; a missing target is unchanged');
}

function theWordsAnExportWrites() {
  // ── 6. the words of a <xref>, outside the render (#536) ──────────────────────────────────
  // The Pandoc export writes a reference as a link holding the words the render prints for it. It
  // reads them from the one place they are made, given the render's registry and settings, for the
  // <xref> nodes of the canonical tree: they are the words on the page, whatever the format and the
  // word set in <config>, and nothing for a target that does not exist.
  const src = [
    '<config xref-prefix-eqn="Eq." />', '',
    '<section #sec:intro | Intro>', '',
    '<display-math #eqn:x>a = b</display-math>', '',
    '<fig #fig:a src=a.png | A figure.>', '',
    'See <xref @eqn:x>, <xref @fig:a format=number>, <xref @sec:intro> and <xref @eqn:missing>.', '',
  ].join('\n');
  const file = buildEnscribePipeline({}).processSync(src);
  const html = String(file);
  const registry = ensureRegistry(file);
  const config = file.data[ENSCRIBE_CONFIG];
  const xrefs = [];
  (function walk(n) { if (n?.type === 'enscribeTag' && n.tagname === 'xref') xrefs.push(n); for (const k of ['children', 'content']) if (Array.isArray(n?.[k])) n[k].forEach(walk); })(liftToCanonicalMdast(src));
  assert.equal(xrefs.length, 4, 'the canonical tree holds the four references');
  const words = xrefs.map((r) => referenceText(r, registry, config));
  assert.deepEqual(words.slice(0, 2), [linkText(html, 'eqn:x', 'plain'), linkText(html, 'fig:a', 'number')],
    'the words of a reference are the words on the page, with the word <config> sets and with format=number');
  assert.equal(words[0], 'Eq. 1', 'xref-prefix-eqn sets the word');
  assert.equal(words[2], 'Intro', 'a section with no number prints its title, as on the page');
  assert.equal(words[3], null, 'a reference to an id that does not exist has no words');
  console.log('PASS: #536 — referenceText gives the words the render prints for a <xref> of the canonical tree, and nothing for a missing target');
}

// Each behaviour is its own function, so a red run can name each one that fails.
export const BLOCKS = [theSentenceOf540, everyKindPrintsItsNumberAlone, aTargetWithNoNumber, aValueThatIsNotAccepted, linkOffAndAMissingTarget, theWordsAnExportWrites];

export function run() {
  for (const block of BLOCKS) block();
}
