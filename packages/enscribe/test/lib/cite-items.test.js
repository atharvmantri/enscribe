// The <cite> interior grammar (packages/ehtml/elements/cite.md, "The citation item grammar"):
// what the reader returns for an interior, and that the writer is the reader's inverse.
//
// ITEMS is the table: an interior, and the citation items the reader returns for it. It is the
// table of the #492 design note. Pandoc 3.6.3 was run beside every row; where a reading is
// deliberately not Pandoc's, the group says so.
//
// A re-serializer (the CLI's lift / lower) relies on the writer being the reader's inverse, so
// that it needs no knowledge of the grammar itself (#477).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import {
  parseCiteInterior, writeCiteInterior, citeArgsSource, mergeKwargLocators, LOCATOR_TERMS, LOCATOR_KWARGS,
} from '../../src/interpreter/lib/cite-items.js';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';

/** One citation item, in the argument order the rows read best in. */
const I = (key, label = '', locator = '', suffix = '', prefix = '') => ({ key, prefix, locator, label, suffix });

const ITEMS = {
  // The key's comma belongs to the locator it introduces; with no locator it is the first
  // character of the suffix. Everything after a locator is suffix, exactly as typed.
  'the comma': [
    ['@k, item C.3.a, p. 43',           [I('k', '', '', ', item C.3.a, p. 43')]],
    ['@k, sec. 3.4.1, p. 24',           [I('k', 'section', '3.4.1', ', p. 24')]],
    ['@k, Theorem 2.2',                 [I('k', '', '', ', Theorem 2.2')]],
    ['@k, p. 42, emphasis added',       [I('k', 'page', '42', ', emphasis added')]],
    ['@k, p. 42 and passim',            [I('k', 'page', '42', ' and passim')]],
    ['@k, and passim',                  [I('k', '', '', ', and passim')]],
    ['@k and passim',                   [I('k', '', '', ' and passim')]],
    ['@k, p. foo',                      [I('k', '', '', ', p. foo')]],
    ['@k, iv',                          [I('k', '', '', ', iv')]],
    ['@k, ch. 3 of the second edition', [I('k', 'chapter', '3', ' of the second edition')]],
    ['@k, sec. 2, p. 9',                [I('k', 'section', '2', ', p. 9')]],
    ['@k, pp. 85 and 110',              [I('k', 'page', '85', ' and 110')]],
    ['@k, pp. 85, p. 110',              [I('k', 'page', '85', ', p. 110')]],
    ['see @k, p. 42, emphasis added; cf. @j', [I('k', 'page', '42', ', emphasis added', 'see'), I('j', '', '', '', 'cf.')]],
    ['see @a, ch. 3; @b, pp. 10-12; cf. @c and elsewhere',
      [I('a', 'chapter', '3', '', 'see'), I('b', 'page', '10-12'), I('c', '', '', ' and elsewhere', 'cf.')]],
    // Generic attributes are no part of an item, and neither is the comma that only separates one.
    ['@k, page=42',                     [I('k')]],
    ['@k, p. 4, suffix="12 more"',      [I('k', 'page', '4')]],
    ['style=narrative @k, sec. 2, p. 9', [I('k', 'section', '2', ', p. 9')]],
    // Space around the key's comma does not matter; a run of whitespace is one space.
    ['@k , p. 42',                      [I('k', 'page', '42')]],
    ['@k,p. 42',                        [I('k', 'page', '42')]],
    ['@k,  p.  42   and   passim',      [I('k', 'page', '42', ' and passim')]],
  ],

  // A value is every word that follows, separated by a comma or a space. A word is whole, and a
  // roman numeral is a well-formed one.
  'the number list': [
    ['@k, pp. 85, 110',                 [I('k', 'page', '85, 110')]],
    ['@k, pp. 85, 110, 120-125',        [I('k', 'page', '85, 110, 120-125')]],
    ['@k, pp. 85,110',                  [I('k', 'page', '85, 110')]],
    ['@k, pp. iv, vi-xi',               [I('k', 'page', 'iv, vi-xi')]],
    ['@k, 42, 45',                      [I('k', 'page', '42, 45')]],
    ['@k, pp. 33-35, 38-39 and passim', [I('k', 'page', '33-35, 38-39', ' and passim')]],
    ['@k, pp. 85, 110, and 120',        [I('k', 'page', '85, 110', ', and 120')]],
    ['@k, p. 4, 12 more',               [I('k', 'page', '4, 12', ' more')]],
    ['@k, p. 5, 1998 edition',          [I('k', 'page', '5, 1998', ' edition')]],
    ['@k, p. 4 7',                      [I('k', 'page', '4 7')]],
    ['@k, p. 42, did not replicate',    [I('k', 'page', '42', ', did not replicate')]],
    ['@k, p. 42 did',                   [I('k', 'page', '42', ' did')]],
    ['@k, p. did',                      [I('k', '', '', ', p. did')]],
    ['@k, vol. mild',                   [I('k', '', '', ', vol. mild')]],
    ['@k, p. 42, I think',              [I('k', 'page', '42, I', ' think')]],
    ['@k, p. 42 mix',                   [I('k', 'page', '42 mix')]],
  ],

  // `-`, `–` and `--` join two numbers into a range; `--` is read as the en dash.
  'the range': [
    ['@k, pp. 1--3',                    [I('k', 'page', '1–3')]],
    ['@k, pp. 1--3, 7--9',              [I('k', 'page', '1–3, 7–9')]],
    ['@k, 42--45',                      [I('k', 'page', '42–45')]],
    ['@k, sec. 2--3',                   [I('k', 'section', '2–3')]],
    ['@k, para. 1.122--1.130',          [I('k', 'paragraph', '1.122–1.130')]],
    ['@k, pp. 1-3',                     [I('k', 'page', '1-3')]],
    ['@k, pp. 1–3',                     [I('k', 'page', '1–3')]],
    ['@k, pp. 1—3',                     [I('k', '', '', ', pp. 1—3')]],   // an em dash is not a range
    ['@k, pp. 1---3',                   [I('k', '', '', ', pp. 1---3')]],
  ],

  // The plural and abbreviated terms Pandoc reads for the seven labels.
  'the plurals': [
    ['@k, secs. 2, 3',                  [I('k', 'section', '2, 3')]],
    ['@k, paras. 1.122',                [I('k', 'paragraph', '1.122')]],
    ['@k, paras. 1.122--1.130',         [I('k', 'paragraph', '1.122–1.130')]],
    ['@k, chaps. 2, 3',                 [I('k', 'chapter', '2, 3')]],
    ['@k, figs. 2, 3',                  [I('k', 'figure', '2, 3')]],
    ['@k, nn. 2, 3',                    [I('k', 'note', '2, 3')]],
    ['@k, vols. 2, 3',                  [I('k', 'volume', '2, 3')]],
    ['@k, paragraphs 2, 3',             [I('k', 'paragraph', '2, 3')]],
    ['@k, §§ 2, 3',                     [I('k', 'section', '2, 3')]],
    ['@k, ¶¶ 4, 5',                     [I('k', 'paragraph', '4, 5')]],
  ],

  'read as before #492': [
    ['@smith2020',                      [I('smith2020')]],
    ['@a, @b',                          [I('a'), I('b')]],
    ['@a; @b',                          [I('a'), I('b')]],
    ['@k, p. 4',                        [I('k', 'page', '4')]],
    ['@k, pp. 10-12',                   [I('k', 'page', '10-12')]],
    ['@k, 42',                          [I('k', 'page', '42')]],
    ['@k, ch. 3',                       [I('k', 'chapter', '3')]],
    ['@k, sec. 2',                      [I('k', 'section', '2')]],
    ['@k, § 2.1',                       [I('k', 'section', '2.1')]],
    ['@k, fig. 7',                      [I('k', 'figure', '7')]],
    ['@k, n. 5',                        [I('k', 'note', '5')]],
    ['@k, vol. iv',                     [I('k', 'volume', 'iv')]],
    ['@k, para. 9',                     [I('k', 'paragraph', '9')]],
    ['@k, P. 42',                       [I('k', 'page', '42')]],
    ['@k, 3:22-25',                     [I('k', 'page', '3:22-25')]],
    ['@k, vol. 3:22',                   [I('k', 'volume', '3:22')]],
    ['see @k',                          [I('k', '', '', '', 'see')]],
    ['see @k, p. 4',                    [I('k', 'page', '4', '', 'see')]],
    ['see @k, pp. 33-35',               [I('k', 'page', '33-35', '', 'see')]],
    ['cf. @k',                          [I('k', '', '', '', 'cf.')]],
    ['@k, p. 42; @j, ch. 3',            [I('k', 'page', '42'), I('j', 'chapter', '3')]],
  ],

  // Pandoc reads a locator in each of these and Enscribe does not (or, in the one bare list,
  // reads a longer one). They are recorded on #492. What is not read is suffix, as typed.
  'where the reading is not Pandoc\'s': [
    ['@k, p. 12a',                      [I('k', '', '', ', p. 12a')]],              // a number with a letter
    ['@k, pp. 12, 12a, 15',             [I('k', 'page', '12', ', 12a, 15')]],       // …ends a list
    ['@k, p. 42, 3rd edition',          [I('k', 'page', '42', ', 3rd edition')]],
    ['@k, 2nd ed.',                     [I('k', '', '', ', 2nd ed.')]],
    ['@k, p.42',                        [I('k', '', '', ', p.42')]],                // no space after the term
    ['@k, p. 42.',                      [I('k', '', '', ', p. 42.')]],              // a full stop on the value
    ['@k, l. 5',                        [I('k', '', '', ', l. 5')]],                // a label outside the seven
    ['@k, 42, I think',                 [I('k', 'page', '42, I', ' think')]],       // one value rule, term or none
    ['@k, Theorem 2.2--2.4',            [I('k', '', '', ', Theorem 2.2--2.4')]],    // suffix prose is not retyped
  ],
};

// The locator table in cite.md: term → CSL label, as the spec states it.
function specLocatorTerms() {
  const spec = readFileSync(new URL('../../../ehtml/elements/cite.md', import.meta.url), 'utf8');
  const start = spec.indexOf('**Locator vocabulary');
  assert.ok(start >= 0, 'cite.md has its "Locator vocabulary" table (the premise of this check)');
  const lines = spec.slice(start).split('\n');
  const first = lines.findIndex((line) => line.startsWith('|'));
  const terms = new Map();
  for (let i = first; i < lines.length && lines[i].startsWith('|'); i++) {
    const row = lines[i].match(/^\| (\w+) \| (.+) \|$/);   // the header and the rule do not match
    if (!row) continue;
    for (const [, term] of row[2].matchAll(/`([^`]+)`/g)) terms.set(term, row[1]);
  }
  return terms;
}

// The printed citation, end to end: reader → resolver → style. One entry, so no `&` to escape.
const LIBRARY = `<data>
<library bibtex>
@book{k, author={Kay, Ada}, title={On Keys}, publisher={P}, year={2020}}
</library>
</data>`;

const PRINTS = [
  ['<cite @k, sec. 3.4.1, p. 24>',                  '(Kay, 2020, Section 3.4.1, p. 24)'],   // APA spells a section out (citation-js 0.9's styles)
  ['<cite @k, Theorem 2.2>',                        '(Kay, 2020, Theorem 2.2)'],
  ['<cite @k, p. 42 and passim>',                   '(Kay, 2020, p. 42 and passim)'],
  ['<cite @k and passim>',                          '(Kay, 2020 and passim)'],
  ['<cite @k, pp. 85, 110>',                        '(Kay, 2020, pp. 85, 110)'],
  ['<cite @k, pp. 1--3>',                           '(Kay, 2020, pp. 1–3)'],
  ['<cite @k, secs. 2, 3>',                         '(Kay, 2020, Sections 2, 3)'],
  ['<cite style=narrative @k, sec. 2, p. 9>',       'Kay (2020, Section 2, p. 9)'],
  ['<cite style=suppress-author @k, pp. 85, 110>',  '(2020, pp. 85, 110)'],
  // The kwarg long form: a bare suffix is set off by a space; one that brings its comma is not.
  ['<cite @k page=4 suffix="12 more">',             '(Kay, 2020, p. 4 12 more)'],
  ['<cite @k page=4 suffix=", 12 more">',           '(Kay, 2020, p. 4, 12 more)'],
  ['<cite @k suffix="and passim">',                 '(Kay, 2020 and passim)'],
  ['<cite @k, page=42>',                            '(Kay, 2020, p. 42)'],
  ['<cite @k page="85, 110">',                      '(Kay, 2020, pp. 85, 110)'],
];

export function run() {
  const failures = [];
  const check = (group, label, fn) => {
    try { fn(); return 1; } catch (err) { failures.push(`[${group}] ${label}\n      ${String(err.message).split('\n').join('\n      ')}`); return 0; }
  };
  // Deep equality, reported as the two values on two lines (a table row reads better than a diff).
  const same = (actual, expected, note = '') => {
    if (!isDeepStrictEqual(actual, expected)) throw new Error(`${note}got  ${JSON.stringify(actual)}\nwant ${JSON.stringify(expected)}`);
  };
  const tally = [];

  // 1. Item in, fields out.  2. The inverse: writing the fields and reading them back gives the
  //    same fields.
  for (const [group, rows] of Object.entries(ITEMS)) {
    let read = 0;
    let inverse = 0;
    for (const [interior, expected] of rows) {
      read += check(group, `reads "${interior}"`, () => {
        const parsed = parseCiteInterior(interior);
        same(parsed.kind === 'items' ? { items: parsed.items, malformed: parsed.malformed } : parsed, { items: expected, malformed: [] });
      });
      inverse += check(group, `writes and reads back the items of "${interior}"`, () => {
        const written = writeCiteInterior(expected);
        const parsed = parseCiteInterior(written);
        same(parsed.items, expected, `written as "${written}"\n`);
      });
    }
    tally.push(`${group}: reads ${read}/${rows.length}, inverse ${inverse}/${rows.length}`);
  }

  // 3. The spec's locator table and the reader's vocabulary are one list, and every term in it
  //    introduces a locator.
  {
    const spec = specLocatorTerms();
    let ok = check('the locator table', 'cite.md\'s table lists the terms of LOCATOR_TERMS, each under its label', () => {
      same([...LOCATOR_TERMS].sort(), [...spec].sort());
    });
    for (const [term, label] of spec) {
      ok += check('the locator table', `"${term}" reads as a ${label} locator`, () => {
        same(parseCiteInterior(`@k, ${term} 2, 3`).items, [I('k', label, '2, 3')]);
      });
    }
    tally.push(`the locator table: ${ok}/${spec.size + 1}`);
  }

  // 4. The kwarg long form. Its locator names are the labels of the vocabulary; a bare suffix is
  //    set off by a space, and one that begins with a space or with , ; : . ! ? is taken as typed.
  {
    const merged = (kwargs) => mergeKwargLocators([I('k')], kwargs).items[0];
    const rows = [
      ['the kwarg locator names are the vocabulary\'s labels', () => same([...LOCATOR_KWARGS].sort(), [...new Set(LOCATOR_TERMS.values())].sort())],
      ['suffix="and passim" is set off by a space', () => same(merged({ suffix: 'and passim' }).suffix, ' and passim')],
      ['suffix=", 12 more" is taken as typed', () => same(merged({ suffix: ', 12 more' }).suffix, ', 12 more')],
      ['suffix="; see also p. 9" is taken as typed', () => same(merged({ suffix: '; see also p. 9' }).suffix, '; see also p. 9')],
      ['suffix=" and passim" (its own space) is taken as typed', () => same(merged({ suffix: ' and passim' }).suffix, ' and passim')],
      ['suffix="(emphasis added)" is set off by a space', () => same(merged({ suffix: '(emphasis added)' }).suffix, ' (emphasis added)')],
      ['page="85, 110" is the locator as written', () => same(merged({ page: '85, 110' }), I('k', 'page', '85, 110'))],
      ['an inline suffix and a suffix= kwarg conflict', () => same(mergeKwargLocators([I('k', '', '', ', and passim')], { suffix: 'x' }).conflicts.length, 1)],
    ];
    let ok = 0;
    for (const [label, fn] of rows) ok += check('the kwarg long form', label, fn);
    tally.push(`the kwarg long form: ${ok}/${rows.length}`);
  }

  // 5. The writer is exact: it writes every label the reader can return, and refuses any other
  //    (it used to write the word "undefined", #490 OBS-9).
  {
    let ok = check('the writer', 'every label is written with a term that reads back as that label', () => {
      for (const label of new Set(LOCATOR_TERMS.values())) same(parseCiteInterior(writeCiteInterior([I('k', label, '3')])).items, [I('k', label, '3')]);
    });
    ok += check('the writer', 'a label with no term is refused', () => {
      assert.throws(() => writeCiteInterior([I('k', 'nosuchlabel', '3')]), /nosuchlabel/);
    });
    tally.push(`the writer: ${ok}/2`);
  }

  // 6. What is printed, end to end. The suffix reaches the style as it was read.
  {
    const source = PRINTS.map(([cite], n) => `P${n}: ${cite} :END`).join('\n\n') + '\n\n' + LIBRARY;
    const html = String(buildEnscribePipeline({}).processSync(source));
    let ok = 0;
    PRINTS.forEach(([cite, printed], n) => {
      ok += check('what is printed', `${cite} prints ${printed}`, () => {
        const found = html.match(new RegExp(`P${n}: <cite[^>]*>(.*?)</cite> :END`));
        assert.ok(found, `no rendered citation for ${cite}`);
        same(found[1], printed);
      });
    });
    tally.push(`what is printed: ${ok}/${PRINTS.length}`);
  }

  // 7. A parsed cite is written back exactly as typed — generic attributes and all, and a
  //    legacy bare-key interior left alone. The generic writer is not consulted.
  {
    const unused = () => { throw new Error('the generic attribute writer must not be called for a parsed cite'); };
    const raws = ['style=narrative @k, sec. 2, p. 9', '@a, @b', 'a, b', '#c1 .x @k, p. 4'];
    let ok = 0;
    for (const raw of raws) {
      ok += check('the arguments region', `rawArgs "${raw}" is written verbatim`, () => {
        assert.equal(citeArgsSource({ rawArgs: raw, atRefs: ['k'] }, unused), ' ' + raw);
      });
    }
    // A synthesized cite (no rawArgs): its keys are written as items the grammar reads back
    // one per key; every other attribute is left to the caller's generic writer.
    ok += check('the arguments region', 'a synthesized cite: its keys as items, then generic attributes', () => {
      const generic = (node) => {
        assert.deepEqual(node.atRefs, [], 'the keys are not handed to the generic writer a second time');
        return ' style=narrative';
      };
      const synthesized = citeArgsSource({ rawArgs: '', atRefs: ['a', 'b'], kwargs: { style: 'narrative' } }, generic);
      assert.equal(synthesized, ' @a; @b style=narrative');
      assert.deepEqual(parseCiteInterior(synthesized).items.map((item) => item.key), ['a', 'b'], 'the keys read back as two items');
      assert.equal(citeArgsSource({ rawArgs: '', atRefs: [] }, () => ''), '', 'a cite with no arguments writes none');
    });
    tally.push(`the arguments region: ${ok}/${raws.length + 1}`);
  }

  for (const line of tally) console.log(`  ${line}`);
  if (failures.length > 0) {
    throw new Error(`cite-items: ${failures.length} check(s) failed\n  - ${failures.join('\n  - ')}`);
  }
  console.log('PASS: cite-items — the reader returns the table\'s items, and the writer is its inverse');
}
