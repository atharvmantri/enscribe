// Tests for the disposition tables (#491; notes/specs/interchange.md, "The disposition tables").
//
// Two parts:
//   1. THE COMPILE CHECKS, each provoked. A small valid set of files (an invented format with
//      both lists, and a pair joined by `extends`) compiles with no error; then one change at a
//      time makes it false, and the check the spec numbers must name the row. The checks of
//      `extends` that the Quarto table does not provoke are provoked here.
//   2. THE REAL TABLES: the compiled module the generator wrote (src/interchange.js) holds the
//      JATS table with both lists, and the vocabulary's `jats_counterpart` field agrees with the
//      main export rows, or the element is on the list of known differences.
//
// The package's test script runs this file, after data.test.js.

import { VOCABULARY } from '../src/index.js';
import { INTERCHANGE, meetsSelector, excludeEachOther, labelRules } from '../src/interchange.js';
import { compileInterchange, parseSelector, readTable } from '../build/interchange.js';

let pass = 0;
let fail = 0;
function check(label, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS: ${label}`); }
  else { fail++; console.log(`FAIL: ${label}${detail ? `\n      ${detail}` : ''}`); }
}

// ── 1. The compile checks ───────────────────────────────────────────────────

// An invented vocabulary, in the shape of the generated VOCABULARY (an alias shares its target's spec).
const B = { enscribe_attributes: { kwargs: { type: { values: ['keyword', 'term'] } } } };
const NOTE = { enscribe_attributes: { kwargs: { position: { values: ['foot', 'end', 'margin'] } } } };
const TABLE = { enscribe_attributes: { booleans: { numbered: {} }, positional: [{ name: 'format', values: ['csv', 'tsv'] }] } };
const VOCAB = { b: B, note: NOTE, table: TABLE, bold: B };

const FRAMES = {
  export: { body: 'HEAD\n{example}\n', meta: 'META {example} END' },
  import: { body: '<doc>{example}</doc>' },
};

/** A fresh, valid set of files. Every test changes one thing in its own copy. */
function valid() {
  return {
    alpha: {
      format: 'alpha',
      name: 'Alpha',
      'export-note': 'Characters are written as typed.',
      frames: structuredClone(FRAMES),
      choices: {
        notes: { default: 'fn', options: { fn: { description: 'a footnote', writes: 'fn' }, box: { description: 'a box', writes: 'boxed-text' } } },
        // A choice that follows a setting of the document: the document's value picks the option.
        style: {
          follows: 'citation-style', default: 'chi', unmatched: 'ay', message: 'The style has no form here: the author-year one is written.',
          options: { chi: { description: 'Chicago', for: ['chicago-author-date', 'chicago'], writes: 'style[name=chi]' }, ay: { description: 'author-year', for: ['author-year'], writes: 'style[name=ay]' } },
        },
      },
      export: [
        { id: 'b', from: 'b', example: 'x <b | y> z', disposition: 'maps', to: 'strong', back: 'b', 'round-trip': 'maps' },
        { id: 'b-keyword', from: 'b[type=keyword]', example: 'x <b type=keyword | y> z', disposition: 'degrades', to: 'strong', message: 'The type is not written.', back: 'b', 'round-trip': 'degrades' },
        { id: 'b-styled', from: 'b', variant: 'in a document that names a style', example: 'x <b | y> z', disposition: 'choice', choice: 'style', to: 'strong', back: 'b', 'round-trip': 'maps' },
        { id: 'bold', from: 'bold', example: 'x <bold | y> z', disposition: 'maps', to: 'strong', back: 'b', 'round-trip': 'degrades' },
        { id: 'note', from: 'note', example: 'x<note | y>', disposition: 'choice', choice: 'notes', to: 'fn', back: 'note', 'round-trip': 'maps' },
        { id: 'note-two', from: 'note', variant: 'two paragraphs', example: 'x<note | y\n\nz>', disposition: 'choice', choice: 'notes', to: 'fn', back: 'note', 'round-trip': 'maps' },
        { id: 'table', from: 'table', example: '<table csv | a,b>', disposition: 'none', message: 'A table is not written.', limit: 'format', 'round-trip': 'none' },
        { id: 'table-csv', from: 'table[format=csv][numbered=false]', frame: 'meta', example: '<table csv -numbered | a>', disposition: 'degrades', to: 'text', message: 'Only its words are kept.', back: 'text', 'round-trip': 'degrades' },
        { id: 'list', from: 'list', vocabulary: '#484', example: '- a', disposition: 'maps', to: 'list[list-type=bullet]', back: 'list', 'round-trip': 'maps' },
      ],
      import: [
        { id: 'strong', from: 'strong', example: '<strong>y</strong>', disposition: 'maps', to: 'b' },
        { id: 'meta-journal', from: 'journal-meta', example: '<journal-meta/>', disposition: 'none', message: 'The journal is not imported.', report: 'summary' },
        { id: 'xref-fig', from: 'xref[ref-type^=fig]', example: '<xref ref-type="fig"/>', disposition: 'maps', to: 'xref' },
        { id: 'xref', from: 'xref', example: '<xref/>', disposition: 'degrades', to: 'text', message: 'The link is lost.' },
      ],
    },
    base: {
      format: 'base',
      name: 'A tree that two formats read',
      frames: { import: { body: '{example}' } },
      choices: { headings: { default: 'paragraph', options: { paragraph: { description: 'a paragraph', writes: 'p' }, flatten: { description: 'a section', writes: 'section' } } } },
      import: [
        { id: 'header', from: 'Header', example: '# H', disposition: 'maps', to: 'section' },
        { id: 'header-deep', from: 'Header[level=4]', example: '#### H', disposition: 'choice', choice: 'headings', to: 'p' },
        { id: 'raw', from: 'RawBlock', example: '<x/>', disposition: 'none', message: 'Raw markup is not read.', limit: 'reader' },
        { id: 'div', from: 'Div', example: '::: {.x}\ny\n:::', disposition: 'degrades', to: 'text', message: 'The block is unwrapped; its words are kept.' },
        { id: 'span', from: 'Span', example: '[y]{.x}', disposition: 'degrades', to: 'text', message: 'The span is unwrapped; its words are kept.' },
        { id: 'twice', from: 'MacroAlreadyDefined', example: 'x', disposition: 'none', message: 'A command defined twice keeps its first definition.' },
      ],
    },
    ext: {
      format: 'ext',
      name: 'A format that extends base',
      extends: 'base',
      reader: 'markdown-smart-auto_identifiers',
      labels: { 'fig-': 'fig:', 'tbl-': 'tab:', 'eq-': 'eqn:' },
      frames: { import: { body: '{example}' } },
      import: [
        { id: 'callout', from: 'Div.callout-note', example: '::: {.callout-note}\nx\n:::', disposition: 'maps', to: 'aside[type=note]' },
        { id: 'header', from: 'Header', example: '# H {#sec-x}', disposition: 'maps', to: 'section[id]' },
        { id: 'appendix', from: 'Span[id=enscribe:appendix]', example: '\\appendix', disposition: 'maps', to: 'section', macro: '\\renewcommand{\\appendix}{\\label{enscribe:appendix}}' },
      ],
    },
  };
}

const compile = (files, vocab = VOCAB) => compileInterchange(files, vocab);
const errorsOf = (files, vocab) => compile(files, vocab).errors;

{
  const { errors } = compile(valid());
  check('the valid set compiles with no error', errors.length === 0, errors.map((e) => `${e.file} ${e.row ?? ''} [${e.check}] ${e.message}`).join('\n      '));
}

// 15 — a value that YAML cuts at " #" (#771): the note of a row ended in the middle of its sentence.
{
  const stops = (text) => { try { readTable(text); return null; } catch (err) { return err.message; } };
  for (const [label, text, line] of [
    ['a sentence that names an issue', 'a: 1\nnote: The words (ruled on #187, 2026).\n', 2],
    ['the same in a list', 'notes:\n  - one\n  - ruled on #187\n', 3],
    ['the second line of a value', 'note: The words\n  ruled on #187 and more\n', 2],
    ['a comment after a value', 'a: 1 # one\n', 1],
  ]) check(`check 15 stops on ${label}`, stops(text)?.startsWith(`check 15: line ${line} `) === true, String(stops(text)));
  const whole = '# a comment\nnote: "ruled on #187"\nexample: |\n  <section #one | One>\n  key: value #2\n# another\nid: x#1\n';
  check('check 15 leaves quoted values, blocks and comments on their own lines', stops(whole) === null && readTable(whole).note === 'ruled on #187', String(stops(whole)));
}

/** Change one thing; the error must carry the spec's check number and name the file and the row. */
function provoke(label, checkNo, mutate, { file = 'alpha', row = null, vocab = VOCAB } = {}) {
  const files = valid();
  mutate(files);
  const errors = errorsOf(files, vocab);
  const hit = errors.find((e) => e.check === checkNo && e.file === file && (row === null || e.row === row));
  check(`check ${checkNo} fails on a false row: ${label}`, Boolean(hit),
    `errors: ${errors.map((e) => `${e.file} ${e.row ?? ''} [${e.check}] ${e.message}`).join(' | ') || 'none'}`);
}
const row = (files, list, id) => files.alpha[list].find((r) => r.id === id);

// 1 — shape: keys, fields, values, selectors.
provoke('an unknown top-level key', 1, (f) => { f.alpha.status = 'built'; });
provoke('an `export-note` that is not one paragraph of text', 1, (f) => { f.alpha['export-note'] = ['a', 'b']; });
provoke('an `export-note` on a table with no export list', 1, (f) => { f.base['export-note'] = 'A note.'; }, { file: 'base' });
provoke('an `import-note` that is not one paragraph of text', 1, (f) => { f.alpha['import-note'] = 'One.\n\nTwo.'; });
provoke('a field no row may carry', 1, (f) => { row(f, 'export', 'b').first_version = 'in'; }, { row: 'b' });
provoke('`back` on an import row', 1, (f) => { row(f, 'import', 'strong').back = 'strong'; }, { row: 'strong' });
provoke('`vocabulary` on an import row', 1, (f) => { row(f, 'import', 'strong').vocabulary = '#1'; }, { row: 'strong' });
provoke('a disposition that is not one of the four', 1, (f) => { row(f, 'export', 'b').disposition = 'lossy'; }, { row: 'b' });
provoke('`report: never`', 1, (f) => { row(f, 'import', 'meta-journal').report = 'never'; }, { row: 'meta-journal' });
provoke('a `limit` that is not one of its values', 1, (f) => { row(f, 'export', 'table').limit = 'converter'; }, { row: 'table' });
provoke('a missing required field (example)', 1, (f) => { delete row(f, 'export', 'b').example; }, { row: 'b' });
provoke('`format` that is not the file\'s name', 1, (f) => { f.alpha.format = 'beta'; });
provoke('a selector with a descendant test', 1, (f) => { row(f, 'export', 'b').from = 'p b'; }, { row: 'b' });
provoke('a selector with a pseudo-class', 1, (f) => { row(f, 'export', 'b').from = 'b:nth-child(1)'; }, { row: 'b' });
provoke('a selector with an id test', 1, (f) => { row(f, 'export', 'b').to = 'strong#x'; }, { row: 'b' });
provoke('a selector with an attribute operator outside the six forms', 1, (f) => { row(f, 'export', 'b-keyword').from = 'b[type*=key]'; }, { row: 'b-keyword' });
provoke('a `>=` test whose value is not a whole number', 1, (f) => { row(f, 'import', 'xref-fig').from = 'xref[level>=four]'; }, { row: 'xref-fig' });
provoke('a comparison other than `>=` (`<=`)', 1, (f) => { row(f, 'import', 'xref-fig').from = 'xref[level<=4]'; }, { row: 'xref-fig' });
// What is written tests with a class, a presence test, `=` or `^=`: `>=` says nothing a written value needs.
provoke('a `to` that tests with `>=`', 1, (f) => { row(f, 'import', 'xref-fig').to = 'xref[level>=2]'; }, { row: 'xref-fig' });
provoke('a `back` that tests with `>=`', 1, (f) => { row(f, 'export', 'b').back = 'b[level>=2]'; }, { row: 'b' });
provoke('an option\'s `writes` that tests with `>=`', 1, (f) => { f.alpha.choices.notes.options.box.writes = 'boxed-text[level>=1]'; });
{
  // A presence test and a prefix test in what is written stay: the node's own value, and how a written
  // value begins (an internal link's `#`).
  const files = valid();
  row(files, 'import', 'xref-fig').to = 'xref[type]';
  row(files, 'import', 'xref').to = 'a[href^=#]';
  const errors = errorsOf(files);
  check('a `to` with a presence test, and one with a prefix test, compile', !errors.some((e) => e.check === 1), errors.map((e) => e.message).join(' | '));
}

// 2 — ids unique in their list; the two lists are separate.
provoke('two rows of one list with one id', 2, (f) => { row(f, 'export', 'b-keyword').id = 'b'; }, { row: 'b' });
{
  const files = valid();
  row(files, 'import', 'strong').id = 'b';
  const errors = errorsOf(files);
  check('an import row may have the id of an export row', !errors.some((e) => e.check === 2), errors.map((e) => e.message).join(' | '));
}

// 3 — `vocabulary` exactly when `from` names no vocabulary element.
provoke('a construct with no vocabulary file and no `vocabulary`', 3, (f) => { delete row(f, 'export', 'list').vocabulary; }, { row: 'list' });
provoke('a vocabulary element that carries `vocabulary`', 3, (f) => { row(f, 'export', 'b').vocabulary = '#1'; }, { row: 'b' });

// 4 — attributes in an export row's `from` are declared, with a listed value.
provoke('an attribute the element does not declare', 4, (f) => { row(f, 'export', 'b-keyword').from = 'b[colour=red]'; }, { row: 'b-keyword' });
provoke('a value the element does not list', 4, (f) => { row(f, 'export', 'b-keyword').from = 'b[type=headline]'; }, { row: 'b-keyword' });
provoke('a boolean flag that is not true or false', 4, (f) => { row(f, 'export', 'table-csv').from = 'table[numbered=sometimes]'; }, { row: 'table-csv' });
provoke('a positional value the element does not list', 4, (f) => { row(f, 'export', 'table-csv').from = 'table[format=xml]'; }, { row: 'table-csv' });

// 5 — coverage: with an export list, every vocabulary key has an export row.
provoke('a vocabulary key with no export row', 5, () => {}, { vocab: { ...VOCAB, kbd: {} } });

// 6 — one main row per element; variants differ.
provoke('an element with no main row', 6, (f) => { row(f, 'export', 'note').variant = 'one paragraph'; });
provoke('two main rows for one element', 6, (f) => { delete row(f, 'export', 'note-two').variant; });
provoke('two rows with the same `from` and the same `variant`', 6, (f) => { f.alpha.export.push({ ...row(f, 'export', 'b-keyword'), id: 'b-keyword-2' }); });

// 7 — choices.
provoke('a choice no row names', 7, (f) => { f.alpha.choices.unused = { default: 'a', options: { a: { description: 'A', writes: 'a' }, b: { description: 'B', writes: 'b' } } }; });
provoke('a choice with one option', 7, (f) => { f.alpha.choices.notes.options = { fn: { description: 'a footnote', writes: 'fn' } }; });
provoke('a default that is not an option', 7, (f) => { f.alpha.choices.notes.default = 'endnote'; });
provoke('an option that writes what the default writes', 7, (f) => { f.alpha.choices.notes.options.box.writes = 'fn'; });
provoke('an option that is a sentence, not a description and a selector', 1, (f) => { f.alpha.choices.notes.options.box = 'a box'; });
provoke('an option with no `writes`', 1, (f) => { delete f.alpha.choices.notes.options.box.writes; });
provoke('an option whose `writes` is not a selector of the six forms', 1, (f) => { f.alpha.choices.notes.options.box.writes = 'div > p'; });
provoke('a row naming an undeclared choice', 7, (f) => { row(f, 'export', 'note').choice = 'placement'; }, { row: 'note' });
provoke('`choice` without `disposition: choice`', 7, (f) => { row(f, 'export', 'b').choice = 'notes'; }, { row: 'b' });
provoke('`disposition: choice` without `choice`', 7, (f) => { delete row(f, 'export', 'note-two').choice; }, { row: 'note-two' });
provoke('a choice that follows nothing and has a `message`', 1, (f) => { f.alpha.choices.notes.message = 'x'; });
provoke('an option with `for` in a choice that follows nothing', 1, (f) => { f.alpha.choices.notes.options.fn.for = ['x']; });
provoke('an option whose `for` is not a list of values', 1, (f) => { f.alpha.choices.style.options.ay.for = 'author-year'; });
provoke('an option of a choice that follows a setting, with no `for`', 7, (f) => { delete f.alpha.choices.style.options.ay.for; });
provoke('a value two options of a choice are for', 7, (f) => { f.alpha.choices.style.options.ay.for = ['author-year', 'chicago']; });
provoke('a choice that follows a setting, with no `message`', 7, (f) => { delete f.alpha.choices.style.message; });
provoke('an `unmatched` that is not an option', 7, (f) => { f.alpha.choices.style.unmatched = 'harvard'; });
provoke('a choice key declared in a file and in the file it extends', 7, (f) => { f.ext.choices = { headings: { default: 'a', options: { a: { description: 'A', writes: 'a' }, b: { description: 'B', writes: 'b' } } } }; }, { file: 'ext' });

// 8 — disposition against fields.
provoke('a `none` row with a `to`', 8, (f) => { row(f, 'export', 'table').to = 'table-wrap'; }, { row: 'table' });
provoke('a `maps` row with no `to`', 8, (f) => { delete row(f, 'export', 'b').to; }, { row: 'b' });
provoke('`to: text` on a `maps` row', 8, (f) => { Object.assign(row(f, 'export', 'b'), { to: 'text' }); }, { row: 'b' });
provoke('a `degrades` row with no `message`', 8, (f) => { delete row(f, 'export', 'b-keyword').message; }, { row: 'b-keyword' });
provoke('`report` on a row that is not `none`', 8, (f) => { row(f, 'import', 'xref').report = 'summary'; }, { row: 'xref' });
provoke('`report: page` in a file with no outside reader', 8, (f) => { Object.assign(row(f, 'import', 'xref'), { disposition: 'none', message: 'x.', report: 'page' }); delete row(f, 'import', 'xref').to; }, { row: 'xref' });
provoke('`limit` on a `maps` row', 8, (f) => { row(f, 'export', 'b').limit = 'format'; }, { row: 'b' });
provoke('`limit: reader` in a file with no outside reader', 8, (f) => { row(f, 'export', 'table').limit = 'reader'; }, { row: 'table' });

// 9 — export against round trip.
provoke('a `none` export that round-trips', 9, (f) => { Object.assign(row(f, 'export', 'table'), { 'round-trip': 'degrades', back: 'text' }); }, { row: 'table' });
// A `degrades` export may round-trip `maps`: what it loses the import computes again (an equation's
// number), and the guard holds the claim by running the row (reply 28-4; interchange.md, "The four
// dispositions"). The compiler admits it.
{
  const files = valid();
  row(files, 'export', 'b-keyword')['round-trip'] = 'maps';
  const nine = errorsOf(files, VOCAB).filter((e) => e.check === 9 && e.row === 'b-keyword');
  check('check 9 admits `round-trip: maps` after a `degrades` export', nine.length === 0, nine.map((e) => e.message).join(' | '));
}
provoke('`back` on a row that does not come back', 9, (f) => { row(f, 'export', 'table').back = 'table'; }, { row: 'table' });
provoke('no `round-trip` where the format has an import list', 9, (f) => { delete row(f, 'export', 'b')['round-trip']; }, { row: 'b' });

// 10 — maps in both directions names the same element coming back.
provoke('`round-trip: maps` with another element coming back', 10, (f) => { row(f, 'export', 'b').back = 'i'; }, { row: 'b' });

// 11 — frames.
provoke('a row in a frame its direction does not have', 11, (f) => { row(f, 'import', 'strong').frame = 'meta'; }, { row: 'strong' });
provoke('a frame without `{example}`', 11, (f) => { f.alpha.frames.export.meta = 'META END'; });
provoke('a frame with `{example}` twice', 11, (f) => { f.alpha.frames.export.meta = '{example} {example}'; });

// 12 — extends.
provoke('`extends` naming a file that does not exist', 12, (f) => { f.ext.extends = 'gamma'; }, { file: 'ext' });
// A table may extend one that itself extends another (R Markdown extends Quarto, which extends Pandoc's tree;
// reply 29-23); a loop is refused, wherever it closes.
provoke('`extends` that comes back to the file it starts from', 12, (f) => { f.base.extends = 'ext'; }, { file: 'ext' });
provoke('`extends` naming the file itself', 12, (f) => { f.ext.extends = 'ext'; }, { file: 'ext' });
// A loop further up, which does not pass through the file: top → ext → base → ext.
provoke('`extends` leading into a loop further up', 12, (f) => {
  f.top = { format: 'top', name: 'Top', extends: 'ext', frames: { import: { body: '{example}' } }, import: [] };
  f.base.extends = 'ext';
}, { file: 'top' });
{
  // A chain of three: `sub` extends `ext`, which extends `base`. It compiles; `sub` holds its own rows and those
  // it inherits from both, each naming the file it comes from; its row overrides the row with the same `from`
  // and `variant` two files up; its reader and labels are its own, inherited from neither.
  const files = valid();
  files.sub = {
    format: 'sub',
    name: 'A format that extends ext',
    extends: 'ext',
    reader: 'markdown-smart',
    labels: { 'eq:': 'eqn:' },
    'numbered-outputs': ['tool::numbered', 'tool::book'],
    frames: { import: { body: '{example}' } },
    import: [
      { id: 'twice', from: 'MacroAlreadyDefined', example: 'x', disposition: 'none', message: 'A command defined twice is said once here.' },
      // A row with a case on a kind of the base's text (`text`), which needs no main row (check 6).
      { id: 'word-ref', from: 'Str', variant: 'holding a reference', example: 'See @ref(x).', disposition: 'maps', to: 'b' },
    ],
  };
  files.base.text = ['Str', 'Space', 'SoftBreak'];
  const { tables, errors } = compile(files);
  check('a chain of three tables compiles with no error', errors.length === 0, errors.map((e) => `${e.file} ${e.row ?? ''} [${e.check}] ${e.message}`).join('\n      '));
  const sub = tables.sub ?? { import: [] };
  const origin = Object.fromEntries(sub.import.map((r) => [r.id, r.inherited ?? 'sub']));
  check('the table at the end of the chain names the one it extends', sub.extends === 'ext', JSON.stringify(sub.extends));
  check('it inherits the rows of the file it extends and of the file that one extends, each naming its file',
    origin.callout === 'ext' && origin.header === 'ext' && origin.div === 'base' && origin.raw === 'base', JSON.stringify(origin));
  check('its row overrides the row with the same `from` two files up', origin.twice === 'sub'
    && sub.import.filter((r) => r.id === 'twice').length === 1 && sub.import.find((r) => r.id === 'twice')?.message === 'A command defined twice is said once here.', JSON.stringify(sub.import.filter((r) => r.id === 'twice')));
  check('a row ext overrides is not brought back from base', sub.import.filter((r) => r.id === 'header').length === 1 && origin.header === 'ext', JSON.stringify(sub.import.filter((r) => r.id === 'header')));
  check('its reader, labels and numbered outputs are its own', sub.reader === 'markdown-smart' && JSON.stringify(sub.labels) === JSON.stringify({ 'eq:': 'eqn:' })
    && JSON.stringify(sub['numbered-outputs']) === JSON.stringify(['tool::numbered', 'tool::book']), JSON.stringify([sub.reader, sub.labels, sub['numbered-outputs']]));
  check('the base\'s text is inherited along the chain', JSON.stringify(sub.text) === JSON.stringify(['Str', 'Space', 'SoftBreak']), JSON.stringify(sub.text));
  const bare = valid();
  bare.base.text = ['Str', 'Space', 'SoftBreak'];
  bare.sub = { ...structuredClone(files.sub), reader: undefined, labels: undefined, 'numbered-outputs': undefined };
  for (const k of ['reader', 'labels', 'numbered-outputs']) delete bare.sub[k];
  const t2 = compile(bare).tables.sub ?? {};
  check('a file that names no reader or labels inherits none along the chain', t2.reader === undefined && t2.labels === undefined, JSON.stringify([t2.reader, t2.labels]));
  // A choice key declared in two files of the chain.
  // A file inherits a list's rows only when it has that list: `sub` has no export list, and `alpha`'s rows reach a file
  // that extends it only through an export list of its own, empty or not.
  check('a file with no export list inherits no export row', (sub.export ?? []).length === 0, JSON.stringify((sub.export ?? []).map((r) => r.id)));
  const reads = valid();
  reads.readonly = { format: 'readonly', name: 'Read only', extends: 'alpha', frames: { import: { body: '{example}' } }, import: [] };
  reads.writes = { format: 'writes', name: 'Writes too', extends: 'alpha', frames: { import: { body: '{example}' } }, import: [], export: [] };
  const { tables: lists, errors: listErrors } = compile(reads);
  check('a read-only format inherits no export row; one with an export list, empty, inherits them all',
    listErrors.length === 0 && (lists.readonly?.export ?? []).length === 0 && (lists.writes?.export ?? []).length === reads.alpha.export.length,
    JSON.stringify({ errors: listErrors.map((e) => `${e.file} [${e.check}] ${e.message}`), readonly: (lists.readonly?.export ?? []).length, writes: (lists.writes?.export ?? []).length }));
  check('a read-only format inherits no choice its rows do not name; one with the export list inherits them',
    Object.keys(lists.readonly?.choices ?? {}).length === 0 && ['notes', 'style'].every((k) => k in (lists.writes?.choices ?? {})),
    JSON.stringify({ readonly: Object.keys(lists.readonly?.choices ?? {}), writes: Object.keys(lists.writes?.choices ?? {}) }));
  // A file without a list passes the rows of that list from further up to a file that extends it and has the list:
  // `through` has no import list, and `top`, which has one, inherits base's import rows through it.
  const passing = valid();
  passing.through = { format: 'through', name: 'Through', extends: 'base', frames: { import: { body: '{example}' } } };
  passing.top = { format: 'top', name: 'Top', extends: 'through', frames: { import: { body: '{example}' } }, import: [] };
  const { tables: passed, errors: passErrors } = compile(passing);
  const topOrigins = (passed.top?.import ?? []).map((r) => r.inherited);
  check('a list passes through a file without it to one that has it, each row naming its file',
    passErrors.length === 0 && (passed.through?.import ?? []).length === 0 && topOrigins.length === passing.base.import.length && topOrigins.every((o) => o === 'base'),
    JSON.stringify({ errors: passErrors.map((e) => `${e.file} [${e.check}] ${e.message}`), through: (passed.through?.import ?? []).length, top: topOrigins }));
  // Without the base's `text`, a row with a case on a word has no main row.
  const untexted = valid();
  untexted.sub = structuredClone(files.sub);
  const noMain = errorsOf(untexted).find((e) => e.check === 6 && e.file === 'sub');
  check('check 6 fails on a cased row on a kind no file of the chain names as text', Boolean(noMain), errorsOf(untexted).map((e) => `${e.file} [${e.check}] ${e.message}`).join(' | ') || 'none');
  const twice = valid();
  twice.base.text = ['Str', 'Space', 'SoftBreak'];
  twice.sub = { ...structuredClone(files.sub), choices: { headings: { default: 'paragraph', options: { paragraph: { description: 'a paragraph', writes: 'p' }, flatten: { description: 'a section', writes: 'section' } } } } };
  const hit = errorsOf(twice).find((e) => e.check === 7 && e.file === 'sub');
  check('check 7 fails on a choice key declared in a file and in one two files up', Boolean(hit), errorsOf(twice).map((e) => `${e.file} [${e.check}] ${e.message}`).join(' | ') || 'none');
}

// 13 — reader and labels: a file's own, only in a file that extends another; labels read back one way.
provoke('`reader` in a file that extends no other', 13, (f) => { f.base.reader = 'markdown'; }, { file: 'base' });
provoke('`labels` in a file that extends no other', 13, (f) => { f.base.labels = { 'fig-': 'fig:' }; }, { file: 'base' });
provoke('a `reader` that Pandoc\'s -f could not take', 13, (f) => { f.ext.reader = 'markdown smart'; }, { file: 'ext' });
provoke('`labels` that is not a map of strings', 13, (f) => { f.ext.labels = ['fig-', 'fig:']; }, { file: 'ext' });
provoke('`labels` with a value that is not a string', 13, (f) => { f.ext.labels = { 'fig-': 3 }; }, { file: 'ext' });
provoke('`labels` with an empty prefix', 13, (f) => { f.ext.labels = { '': 'fig:' }; }, { file: 'ext' });
// Two of the format's prefixes may give one of Enscribe's, where Enscribe has one kind for both (Quarto's `lst-` and
// `fig-`, ruled 2026-12-17, #820): an export writes the last ("`labels`"). It compiles.
{
  const files = valid();
  files.ext.labels = { 'lst-': 'fig:', 'fig-': 'fig:' };
  const errors = errorsOf(files, VOCAB).filter((e) => e.check === 13);
  check('check 13 lets two of the format\'s prefixes give one Enscribe prefix', errors.length === 0, `errors: ${errors.map((e) => e.message).join(' | ')}`);
}
provoke('`labels` with a prefix of the format that begins with another', 13, (f) => { f.ext.labels = { 'fig-': 'fig:', 'fig-sub-': 'sub:' }; }, { file: 'ext' });
provoke('`labels` with an Enscribe prefix that begins with another', 13, (f) => { f.ext.labels = { 'fig-': 'fig:', 'sub-': 'fig:sub:' }; }, { file: 'ext' });
provoke('`labels` with an Enscribe prefix that does not end with a colon', 13, (f) => { f.ext.labels = { 'fig-': 'fig' }; }, { file: 'ext' });
provoke('`labels` that is a word other than `target`', 13, (f) => { f.ext.labels = 'element'; }, { file: 'ext' });
provoke('`labels: target` in a file that extends no other', 13, (f) => { f.base.labels = 'target'; }, { file: 'base' });
provoke('`text` in a file that extends another', 6, (f) => { f.ext.text = ['Str']; }, { file: 'ext' });
provoke('`text` that is not a list of words', 6, (f) => { f.base.text = 'Str'; }, { file: 'base' });
provoke('`numbered-outputs` in a file that extends no other', 13, (f) => { f.base['numbered-outputs'] = ['tool::numbered']; }, { file: 'base' });
provoke('`numbered-outputs` that is not a list', 13, (f) => { f.ext['numbered-outputs'] = 'tool::numbered'; }, { file: 'ext' });
provoke('`numbered-outputs` holding something other than a word', 13, (f) => { f.ext['numbered-outputs'] = ['tool::numbered', 'two words']; }, { file: 'ext' });
// #908: the packages an output format uses ("The R Markdown table", `output-packages`): a map from a word to a list of words.
{
  const files = valid();
  files.ext['output-packages'] = { 'tool::journal': ['Journal.sty'], 'tool::journal_pdf': ['Journal.sty', 'url.sty'] };
  // Each file it names is some row's package.
  for (const [id, sty] of [['journal-code', 'Journal.sty'], ['url-code', 'url.sty']]) {
    files.ext.import.push({ id, from: `Span[id=enscribe:${id}]`, example: 'x', disposition: 'maps', to: 'b', macro: `\\newcommand{\\${id.replace('-', '')}}[1]{{}\\hypertarget{enscribe:${id}}{#1}}`, 'macro-for': sty });
  }
  const { tables, errors } = compile(files);
  check('`output-packages` in a file that extends another compiles, and is the table\'s own', errors.length === 0
    && JSON.stringify(tables.ext?.['output-packages']) === JSON.stringify(files.ext['output-packages']), errors.map((e) => e.message).join(' | ') || JSON.stringify(tables.ext?.['output-packages']));
}
provoke('`output-packages` in a file that extends no other', 13, (f) => { f.base['output-packages'] = { 'tool::journal': ['Journal.sty'] }; }, { file: 'base' });
provoke('`output-packages` that is not a map', 13, (f) => { f.ext['output-packages'] = ['Journal.sty']; }, { file: 'ext' });
provoke('`output-packages` whose value is not a list', 13, (f) => { f.ext['output-packages'] = { 'tool::journal': 'Journal.sty' }; }, { file: 'ext' });
provoke('`output-packages` naming a package by no file of its own', 13, (f) => { f.ext['output-packages'] = { 'tool::journal': ['Journal'] }; }, { file: 'ext' });
provoke('`output-packages` naming a file that is a list', 13, (f) => { f.ext['output-packages'] = { 'tool::journal': [['Journal.sty']] }; }, { file: 'ext' });
provoke('`output-packages` naming a package no row is for', 13, (f) => { f.ext['output-packages'] = { 'tool::journal': ['Unknown.sty'] }; }, { file: 'ext' });

// 8 — a message names no issue (reply 32-13): an author reading the run does not know one.
provoke('a message that names an issue', 8, (f) => { row(f, 'import', 'xref').message = 'The link is lost (#521).'; }, { row: 'xref' });
provoke('a choice\'s message that names an issue', 8, (f) => { f.alpha.choices.style.message = 'The style has no form here (#536): the author-year one is written.'; });
{
  // A `#` that names no issue: a macro's parameter, an entity.
  const files = valid();
  row(files, 'export', 'b-keyword').message = 'The type is not written: `\\newcommand{\\x}[1]{#1}` and `&#38;` are kept.';
  const hit = errorsOf(files).filter((e) => e.check === 8);
  check('check 8 holds a message whose `#` names no issue', hit.length === 0, hit.map((e) => `${e.row ?? ''} ${e.message}`).join(' | '));
}

// 14 — the macro file ("The macro file"): one line per row, a definition of one command whose body
// sets one reserved label, which is the id its row's `from` tests; only in a file with a reader.
const extRow = (files, id) => files.ext.import.find((r) => r.id === id);
provoke('a `macro` in a file with no `reader`', 14, (f) => { f.base.import.push({ ...extRow(f, 'appendix') }); }, { file: 'base', row: 'appendix' });
provoke('a `macro` of two lines', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}\n{\\label{enscribe:appendix}}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` that defines no command', 14, (f) => { extRow(f, 'appendix').macro = '\\label{enscribe:appendix}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` whose body sets no reserved label', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}{\\label{appendix}}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` whose body sets two labels', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}{\\label{enscribe:appendix}\\label{enscribe:other}}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` whose label is not the id its `from` tests', 14, (f) => { extRow(f, 'appendix').from = 'Span[id=enscribe:other]'; }, { file: 'ext', row: 'appendix' });
provoke('two rows whose lines define one command', 14, (f) => {
  f.ext.import.push({ id: 'appendix-again', from: 'Span[id=enscribe:again]', example: '\\appendix', disposition: 'maps', to: 'section', macro: '\\newcommand{\\appendix}{\\label{enscribe:again}}' });
}, { file: 'ext', row: 'appendix-again' });
provoke('a `macro` on an export row', 1, (f) => { row(f, 'export', 'b').macro = '\\renewcommand{\\b}{\\label{enscribe:b}}'; }, { row: 'b' });
// The review of slice L3: a line of two commands, unbalanced braces, a `%` that comments out the closing
// brace, and space round the line all passed.
provoke('a `macro` that defines two commands on one line', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}{\\label{enscribe:appendix}}\\renewcommand{\\other}{b}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` whose braces do not balance', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}{\\label{enscribe:appendix}}}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` holding a `%`', 14, (f) => { extRow(f, 'appendix').macro = '\\renewcommand{\\appendix}{\\label{enscribe:appendix}%}'; }, { file: 'ext', row: 'appendix' });
provoke('a `macro` with space round it', 14, (f) => { extRow(f, 'appendix').macro = ' \\renewcommand{\\appendix}{\\label{enscribe:appendix}}'; }, { file: 'ext', row: 'appendix' });
{
  const files = valid();
  extRow(files, 'appendix').macro = '\\renewcommand{\\appendix}{{}\\label{enscribe:appendix}}';
  const { errors } = compile(files);
  check('a `macro` whose body begins with an empty group is accepted', errors.length === 0, errors.map((e) => e.message).join(' | '));
}
// Reply 32-12: a mark that carries text, a default for the first argument, and a command of Pandoc's template.
{
  const files = valid();
  files.ext.import.push({ id: 'list', from: 'Span[id=enscribe:list]', example: '\\printbibliography', disposition: 'maps', to: 'section',
    macro: '\\newcommand{\\printbibliography}[1][]{{}\\hypertarget{enscribe:list}{#1}}' });
  files.ext.import.push({ id: 'bounded', from: 'MacroAlreadyDefined[command=\\pandocbounded]', example: 'x', disposition: 'maps', to: 'section',
    macro: '\\newcommand{\\pandocbounded}[1]{#1}', note: 'Measured with Pandoc 3.10; the upstream report is on the list of #654.' });
  const { errors } = compile(files);
  check('check 14 accepts a mark that carries text, a default for the first argument, and a command of Pandoc\'s template in its own row', errors.length === 0, errors.map((e) => e.message).join(' | '));
}
const withBounded = (f, row) => f.ext.import.push({ id: 'bounded', from: 'MacroAlreadyDefined[command=\\pandocbounded]', example: 'x', disposition: 'maps', to: 'section',
  macro: '\\newcommand{\\pandocbounded}[1]{#1}', note: 'Measured with Pandoc 3.10; the upstream report is on the list of #654.', ...row });
provoke('a line that reads a command as its argument, in a row not keyed by that command\'s entry', 14, (f) => withBounded(f, { from: 'Span[id=enscribe:bounded]' }), { file: 'ext', row: 'bounded' });
provoke('a line that reads a command as its argument, its row keyed by another command', 14, (f) => withBounded(f, { from: 'MacroAlreadyDefined[command=\\other]' }), { file: 'ext', row: 'bounded' });
provoke('a line that reads a command as its argument, its row naming no Pandoc version', 14, (f) => withBounded(f, { note: 'The upstream report is on the list of #654.' }), { file: 'ext', row: 'bounded' });
provoke('a line that reads a command as its argument, its row naming no upstream report', 14, (f) => withBounded(f, { note: 'Measured with Pandoc 3.10.' }), { file: 'ext', row: 'bounded' });
provoke('a line that reads a command as its argument, with a default for it', 14, (f) => withBounded(f, { macro: '\\newcommand{\\pandocbounded}[1][junk]{#1}' }), { file: 'ext', row: 'bounded' });
// #908: a package's line, given only to a document that uses the package (`macro-for`); a command that links its words
// holds its mark inside the package's own link.
const withPackage = (f, row) => f.ext.import.push({ id: 'pkg', from: 'Span[id=enscribe:pkg]', example: 'x', disposition: 'maps', to: 'b',
  macro: '\\newcommand{\\CRANpkg}[1]{{}\\href{https://CRAN.R-project.org/package=#1}{\\hypertarget{enscribe:pkg}{#1}}}', 'macro-for': 'RJournal.sty', ...row });
{
  const files = valid();
  withPackage(files, {});
  files.ext.import.push({ id: 'code', from: 'Span[id=enscribe:code]', example: 'x', disposition: 'maps', to: 'code',
    macro: '\\newcommand{\\code}[1]{{}\\hypertarget{enscribe:code}{#1}}', 'macro-for': 'rjournal.cls' });
  const { tables, errors } = compile(files);
  check('check 14 accepts a package\'s line, a class\'s line, and a package\'s mark inside its own link', errors.length === 0, errors.map((e) => e.message).join(' | '));
  check('a row keeps its `macro-for`', tables.ext?.import.find((r) => r.id === 'pkg')?.['macro-for'] === 'RJournal.sty',
    JSON.stringify(tables.ext?.import.find((r) => r.id === 'pkg')));
}
provoke('a mark inside a link, on a row with no `macro-for`', 14, (f) => withPackage(f, { 'macro-for': undefined }), { file: 'ext', row: 'pkg' });
provoke('a link that holds more than the mark', 14, (f) => withPackage(f, { macro: '\\newcommand{\\CRANpkg}[1]{{}\\href{https://x/#1}{\\hypertarget{enscribe:pkg}{#1} more}}' }), { file: 'ext', row: 'pkg' });
provoke('a `macro-for` on a row with no `macro`', 14, (f) => withPackage(f, { macro: undefined }), { file: 'ext', row: 'pkg' });
provoke('a `macro-for` that names neither a package\'s file nor a class\'s', 14, (f) => withPackage(f, { 'macro-for': 'RJournal' }), { file: 'ext', row: 'pkg' });
provoke('a `macro-for` that names two', 14, (f) => withPackage(f, { 'macro-for': 'RJournal.sty article.cls' }), { file: 'ext', row: 'pkg' });
// The review of latex-known-commands: a list for a file, a package's line that sets more than its mark, another link,
// a command in the address, no empty group; and two packages that each define a command of one name.
provoke('a `macro-for` that is a list', 14, (f) => withPackage(f, { 'macro-for': ['RJournal.sty'] }), { file: 'ext', row: 'pkg' });
provoke('a package\'s line that sets more than its mark', 14, (f) => withPackage(f, { macro: '\\newcommand{\\CRANpkg}[1]{{}\\hypertarget{enscribe:pkg}{#1}\\renewcommand{\\appendix}{}}' }), { file: 'ext', row: 'pkg' });
provoke('a mark inside a link that is not the package\'s `\\href`', 14, (f) => withPackage(f, { macro: '\\newcommand{\\CRANpkg}[1]{{}\\hyperlink{x}{\\hypertarget{enscribe:pkg}{#1}}}' }), { file: 'ext', row: 'pkg' });
provoke('a link whose address holds a command', 14, (f) => withPackage(f, { macro: '\\newcommand{\\CRANpkg}[1]{{}\\href{\\let\\appendix\\relax}{\\hypertarget{enscribe:pkg}{#1}}}' }), { file: 'ext', row: 'pkg' });
provoke('a linked mark with no empty group before it', 14, (f) => withPackage(f, { macro: '\\newcommand{\\CRANpkg}[1]{\\href{https://x/#1}{\\hypertarget{enscribe:pkg}{#1}}}' }), { file: 'ext', row: 'pkg' });
{
  const files = valid();
  withPackage(files, {});
  files.ext.import.push({ id: 'pkg-other', from: 'Span[id=enscribe:pkg-other]', example: 'x', disposition: 'maps', to: 'b',
    macro: '\\newcommand{\\CRANpkg}[1]{{}\\hypertarget{enscribe:pkg-other}{#1}}', 'macro-for': 'other.cls' });
  const { errors } = compile(files);
  check('check 14 lets two packages each define a command of one name', errors.length === 0, errors.map((e) => e.message).join(' | '));
}
provoke('a package\'s line and a line for every document that define one command', 14, (f) => {
  withPackage(f, {});
  f.ext.import.push({ id: 'pkg-all', from: 'Span[id=enscribe:pkg-all]', example: 'x', disposition: 'maps', to: 'b', macro: '\\newcommand{\\CRANpkg}[1]{{}\\hypertarget{enscribe:pkg-all}{#1}}' });
}, { file: 'ext', row: 'pkg-all' });
// Check 8: a row read from the reserved mark its own line sets may keep its words as a map; no other row may.
{
  const files = valid();
  withPackage(files, { to: 'text' });
  const errors = compile(files).errors.filter((e) => e.check === 8);
  check('check 8 lets a mark\'s row keep its words as a map', errors.length === 0, errors.map((e) => e.message).join(' | '));
}
provoke('a row that keeps its words as a map, read from no mark of its own', 8, (f) => { row(f, 'import', 'xref').to = 'text'; row(f, 'import', 'xref').disposition = 'maps'; }, { row: 'xref' });
provoke('a line whose body is more than its argument and sets no mark', 14, (f) => withBounded(f, { macro: '\\newcommand{\\pandocbounded}[1]{\\fbox{#1}}' }), { file: 'ext', row: 'bounded' });

// `starred` (reply 32-12): a file's own, only in a file that extends another, and only `true`.
provoke('`starred` in a file that extends no other', 13, (f) => { f.base.starred = true; }, { file: 'base' });
provoke('`starred` that is not `true`', 13, (f) => { f.ext.starred = 'yes'; }, { file: 'ext' });
{
  const files = valid();
  files.ext.starred = true;
  const { tables, errors } = compile(files);
  check('`starred: true` is accepted, and the compiled table carries it, not the table it extends', errors.length === 0 && tables.ext.starred === true && tables.base.starred === undefined, errors.map((e) => e.message).join(' | '));
}

{
  const { tables, errors } = compile(valid());
  check('a row\'s `macro` reaches the compiled table', errors.length === 0 && tables.ext.import.find((r) => r.id === 'appendix')?.macro === '\\renewcommand{\\appendix}{\\label{enscribe:appendix}}',
    errors.map((e) => e.message).join(' | '));
}

// reader and labels reach the compiled table, and are not inherited.
{
  const { tables } = compile(valid());
  check('the compiled table carries its `reader` and its `labels`',
    tables.ext.reader === 'markdown-smart-auto_identifiers' && tables.ext.labels?.['tbl-'] === 'tab:');
  check('a table that names no `reader` or `labels` has none in its compiled form',
    tables.base.reader === undefined && tables.base.labels === undefined);
}
// `labels: target` (a label renamed by the element it names) is accepted, and reaches the compiled table.
{
  const files = valid();
  files.ext.labels = 'target';
  const { tables, errors } = compile(files);
  check('`labels: target` is accepted, and the compiled table carries it', errors.length === 0 && tables.ext.labels === 'target');
}
// A map, then `target` ("`labels`", #838): a list that names a table the file extends, whose labels are a map, then
// `target`. The compiled table carries the named table's map itself, then `target`; every reader reads it by labelRules.
{
  const chained = () => {
    const files = valid();
    files.base.text = ['Str', 'Space', 'SoftBreak'];
    files.sub = { format: 'sub', name: 'A format that extends ext', extends: 'ext', frames: { import: { body: '{example}' } }, import: [] };
    return files;
  };
  const files = chained();
  files.sub.labels = ['ext', 'target'];
  const { tables, errors } = compile(files);
  check('`labels: [ext, target]` is accepted, and the compiled table carries ext\'s map, then `target`',
    errors.length === 0 && JSON.stringify(tables.sub?.labels) === JSON.stringify([tables.ext.labels, 'target']), errors.map((e) => e.message).join(' | ') || JSON.stringify(tables.sub?.labels));
  check('labelRules reads it: the map, then target', JSON.stringify(labelRules(tables.sub?.labels)) === JSON.stringify({ map: tables.ext.labels, target: true }), JSON.stringify(labelRules(tables.sub?.labels)));
  const refused = (what, labels) => {
    const f = chained();
    f.sub.labels = labels;
    const hit = errorsOf(f, VOCAB).find((e) => e.check === 13 && e.file === 'sub');
    check(`check 13 fails on ${what}`, Boolean(hit), errorsOf(f, VOCAB).map((e) => `${e.file} [${e.check}] ${e.message}`).join(' | ') || 'none');
  };
  refused('a list that names a table the file does not extend', ['alpha', 'target']);
  refused('a list that names a table whose labels are no map', ['base', 'target']);
  refused('a list in the other order', ['target', 'ext']);
  refused('a list whose second is not `target`', ['ext', 'element']);
  refused('a list of one', ['ext']);
}
// labelRules: what each form of `labels` says, as every reader reads it.
check('labelRules: a map', JSON.stringify(labelRules({ 'fig-': 'fig:' })) === JSON.stringify({ map: { 'fig-': 'fig:' }, target: false }));
check('labelRules: target', JSON.stringify(labelRules('target')) === JSON.stringify({ map: null, target: true }));
check('labelRules: none', JSON.stringify(labelRules(undefined)) === JSON.stringify({ map: null, target: false }));

// extends: the extending file's row overrides the base row with the same `from` and `variant`;
// the base's other rows apply as they are.
{
  const { tables } = compile(valid());
  const rows = tables.ext.import;
  const header = rows.filter((r) => r.from === 'Header');
  check('extends: the extending file\'s row overrides the base row with the same from and variant',
    header.length === 1 && header[0].example === '# H {#sec-x}');
  check('extends: the base\'s other rows apply as they are',
    rows.some((r) => r.id === 'raw') && rows.some((r) => r.id === 'header-deep') && rows.some((r) => r.id === 'callout'));
}

// The selector parser: exactly the six forms, and the parsed form the module carries.
{
  const s = parseSelector('Cite.a.b[id^=fig-][x][y="two words"]');
  check('a selector parses to its name, classes and attribute tests',
    s.name === 'Cite' && s.classes.join() === 'a,b'
    && JSON.stringify(s.attrs) === JSON.stringify([
      { name: 'id', op: '^=', value: 'fig-' }, { name: 'x', op: 'present' }, { name: 'y', op: '=', value: 'two words' },
    ]));
  // A name may carry a namespace prefix (the ruling on Q6): `mml:math` is one name. So a
  // pseudo-class with no argument (`a:hover`) reads as a prefixed name; one with an argument,
  // or a pseudo-element, is still refused.
  const m = parseSelector('mml:math');
  check('a name may carry a namespace prefix', m.name === 'mml:math' && m.classes.length === 0 && m.attrs.length === 0);
  const h = parseSelector('Header[level>=4]');
  check('`[attr>=number]` parses to the `>=` test with its number',
    h.name === 'Header' && JSON.stringify(h.attrs) === JSON.stringify([{ name: 'level', op: '>=', value: '4' }]));
  // Only `>=`, and only a whole number: no other comparison, no range, no sign, no fraction.
  for (const bad of ['', '[x]', 'a b', 'a>b', 'a,b', 'a::before', 'a:nth-child(2)', 'a:b:c', ':x', '*', 'a#id', 'a[x~=y]', 'a[x$=y]', 'a[x|=y]', 'a[x', 'a[=y]',
    'a[x>=y]', 'a[x>=-1]', 'a[x>=1.5]', 'a[x>="1 2"]', 'a[x>=]', 'a[x<=1]', 'a[x>1]', 'a[x<1]', 'a[x>=1..3]']) {
    let threw = false;
    try { parseSelector(bad); } catch { threw = true; }
    check(`the selector parser refuses ${JSON.stringify(bad)}`, threw);
  }
}

// What each form tests: one table of cases for the one function every converter that reads a table,
// and the guard, test a node with (src/selector.js, exported by the compiled module).
{
  const view = (name, classes, attrs) => ({ name, classes, attrs: new Map(Object.entries(attrs)) });
  const H = (level) => view('Header', ['unnumbered'], { level: String(level), id: 'sec-a' });
  const CASES = [
    ['Header', H(2), true],
    ['Header', view('Para', [], {}), false],
    ['Header.unnumbered', H(2), true],
    ['Header.unlisted', H(2), false],
    ['Header[id]', H(2), true],
    ['Header[title]', H(2), false],
    ['Header[level=2]', H(2), true],
    ['Header[level=2]', H(3), false],
    ['Header[id^=sec-]', H(2), true],
    ['Header[id^=fig-]', H(2), false],
    ['Header[level>=4]', H(3), false],
    ['Header[level>=4]', H(4), true],
    ['Header[level>=4]', H(7), true],
    ['Header[level>=4]', H(9), true],
    ['Header[level>=4]', H(12), true],
    ['Header[level>=4]', view('Header', [], { level: 'four' }), false],
    ['Header[level>=4]', view('Header', [], {}), false],
    ['Header[level>=10]', H(9), false],
    ['Header[level>=10]', H(12), true],
    // An alias counts as its target: `quote` is `blockquote`.
    ['quote', view('blockquote', [], {}), true],
  ];
  for (const [text, v, want] of CASES) {
    check(`${text} ${want ? 'meets' : 'does not meet'} ${v.name}${v.classes.map((c) => `.${c}`).join('')} ${JSON.stringify(Object.fromEntries(v.attrs))}`,
      meetsSelector(parseSelector(text), v) === want);
  }
  // Which two selectors no node meets both (the tie rule, "How rows combine on one node").
  const EXCLUDE = [
    ['Header[level=2]', 'Header[level=3]', true],
    ['Header[level=2]', 'Header[level=2]', false],
    ['Header[level>=4]', 'Header[level=2]', true],
    ['Header[level>=4]', 'Header[level=3]', true],
    ['Header[level=3]', 'Header[level>=4]', true],
    ['Header[level>=4]', 'Header[level=4]', false],
    ['Header[level>=4]', 'Header[level=5]', false],
    ['Header[level>=4]', 'Header[level>=6]', false],
    ['Header[level>=4]', 'Header[level=four]', true],
    ['Header[level>=4]', 'Header[id=x]', false],
    ['Header.a', 'Header.b', false],
    // Two "starts with" tests exclude each other when neither value starts with the other, and one excludes an
    // `=` test whose value does not start with its own (ruled 2026-12-13, reply 29-11); where one value starts
    // with the other, no value is ruled out.
    ['Header[id^=a]', 'Header[id^=b]', true],
    ['Div[id^=thm-]', 'Div[id^=lem-]', true],
    ['Div[id^=th]', 'Div[id^=thm-]', false],
    ['Div[id^=thm-]', 'Div[id=refs]', true],
    ['Div[id^=thm-]', 'Div[id=thm-x]', false],
    ['Div[id^=thm-]', 'Div[lang^=thm-]', false],
  ];
  for (const [a, b, want] of EXCLUDE) {
    check(`${a} and ${b} ${want ? 'exclude' : 'do not exclude'} each other`, excludeEachOther(parseSelector(a), parseSelector(b)) === want);
  }
}

// ── 2. The real tables ──────────────────────────────────────────────────────

check('the compiled module holds the JATS table', Boolean(INTERCHANGE.jats));
check('the JATS table has an export list and an import list',
  (INTERCHANGE.jats?.export?.length ?? 0) > 0 && (INTERCHANGE.jats?.import?.length ?? 0) > 0);
check('the compiled module is frozen, rows included',
  Object.isFrozen(INTERCHANGE) && Object.isFrozen(INTERCHANGE.jats?.export?.[0] ?? {}));

// The vocabulary's `jats_counterpart` against the JATS table (#491, Q4).
//
// LIFESPAN: this check, and the list below, are deleted with the `jats_counterpart` field, in the
// slice where the JATS exporter reads its targets from the table (#496).
//
// The field and the table state the same fact. Until the field goes, each element's main export
// row must have the `to` element the field names, unless the element is listed here: the
// differences found on 2026-12-11 (the dispositions-table design note, L5). The list only shrinks:
// an element listed here that now agrees fails, so the entry is deleted.
const COUNTERPART_DIFFERS = new Set([
  // The field names a JATS element the exporter does not write, and the table does not give.
  // (abbr, code-block, frame, glossary, hr, minipage and term left the list when their rows were judged
  // by what JATS allows: the table now gives the field's element, which the exporter does not yet
  // write, a registered failure of the guard.)
  'q',
  // The field is a sentence, not an element name.
  'config', 'data', 'dataset', 'details', 'diagram', 'kbd', 'lang', 'library', 'meta', 'output',
  'samp', 'summary', 'var', 'version',
]);
{
  const mainTo = new Map();
  for (const r of INTERCHANGE.jats?.export ?? []) {
    const sel = r.selectors.from;
    if (!r.variant && sel.classes.length === 0 && sel.attrs.length === 0) mainTo.set(sel.name, r.selectors.to?.name ?? null);
  }
  const disagree = [];
  const nowAgree = [];
  const seen = new Set();
  for (const [name, spec] of Object.entries(VOCABULARY)) {
    if (seen.has(spec)) continue; // an alias shares its target's spec and its field
    seen.add(spec);
    const field = spec.jats_counterpart?.element;
    if (!field) continue;
    const fieldName = field.split(/\s/)[0];
    const agrees = mainTo.get(name) === fieldName;
    if (COUNTERPART_DIFFERS.has(name)) { if (agrees) nowAgree.push(name); }
    else if (!agrees) disagree.push(`${name}: the field says ${fieldName}, the main export row says ${mainTo.get(name) ?? 'nothing'}`);
  }
  check('jats_counterpart agrees with the main export row of every element not on the list', disagree.length === 0, disagree.join('; '));
  check('every element on the list still disagrees (the list only shrinks)', nowAgree.length === 0, `now agree: ${nowAgree.join(', ')}`);
  check(`the list names ${COUNTERPART_DIFFERS.size} elements, each of which has the field`,
    [...COUNTERPART_DIFFERS].every((n) => VOCABULARY[n]?.jats_counterpart?.element));
}

console.log(`\n${pass}/${pass + fail} interchange tests passed`);
if (fail > 0) process.exit(1);
