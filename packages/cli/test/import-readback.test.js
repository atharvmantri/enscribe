// The read-back law — the import guard (#187).
//
// THE LAW is the read-back law of notes/specs/lift-lower-round-trip.md ("Imported trees: the
// read-back law"), with the two checks that go with it. For a tree `t` an importer returns:
//
//     render(t)  ===  render(parse(serialize(gate(t))))
//
// `enscribe import --emd` and `enscribe import-jats --emd` write serialize(gate(t)), in one
// place, writeImported (cli.js), which this guard calls; without --emd the same commands
// render t.
//
// The comparison, and the rules this guard holds its registry
// (import-readback.known-failures.js) to, are in round-trip-law.js, shared with the register
// round-trip guard.
//
// THE CORPUS is every import input under packages/cli/test/fixtures:
//   - every Pandoc source with a stored tree beside it (make-pandoc-trees.mjs). The guard
//     imports the stored tree, so it runs on a machine with no Pandoc;
//   - every JATS `.xml`. A BITS book is skipped and counted: importJats refuses a book.
//
// A STORED TREE IS CHECKED before the law runs:
//   - always, that its source is the one it was made from (by hash), and so is each file the
//     Quarto reader pasted into it (#665), so a source or an included file edited without
//     remaking the tree fails, also where there is no Pandoc; and that it was read
//     with the reader `enscribe import` picks for that source, where import can tell it;
//   - when this machine has the Pandoc version that made it, that Pandoc gives the same tree
//     now, so a change to how the importer calls Pandoc fails;
//   - with another version, or none, one line says the trees were not compared, and the
//     guard goes on (that one Pandoc made every stored tree is held by the guard of the
//     tables, interchange-rows.test.js, which reads every stored tree);
//   - every file under the fixtures that `enscribe import` reads has a stored tree.
import { picturesFolder } from '../src/picture-files.js';
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { existsSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { SaxesParser } from 'saxes';
import { convertPandoc, detectFormat, sayingOf, tableFor } from '../src/pandoc-import.js';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { importJats } from '../src/jats-import/index.js';
import { VFile } from 'vfile';
import { writeImported } from '../src/cli.js';
import { THREW, brokenLaws, judgeRegistry, render } from './round-trip-law.js';
import { renderArticleTreeFile } from '../src/render-document.js';
import { FIXTURES_DIR, TREE_SUFFIX, filesUnder, storedTrees, sourceSha256, readerSha256, mediaFilterSha256, leftOutFilterSha256, piecesSha256, macrosSha256, restatedSha256, treeTable, pandocVersion, makeTree, treeText, readRowTrees, readerOfFrame, framedPandocExample, writeRowProbeFiles, pandocTables, ownRows, rowTreeKey } from './make-pandoc-trees.mjs';
import { readInFiles } from '../src/latex-source.js';
import { CLASSES as REGISTER_CLASSES } from './register-roundtrip.known-failures.js';
import { CLASSES as READBACK_CLASSES, KNOWN_FAILURES } from './import-readback.known-failures.js';
import { FAULTS as ACCEPTANCE_FAULTS, SAID as ACCEPTANCE_SAID } from './acceptance.known-failures.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// The two commands, by the name the registry uses. Both write an imported tree through the
// CLI's writeImported, which gives the serializer no target: the canonical register, its default.
const PANDOC = 'import --emd';
const JATS = 'import-jats --emd';

const docName = (path) => relative(REPO_ROOT, path).split(sep).join('/');

// THE ACCEPTANCE SET (#679; lift-lower-round-trip.md, "The acceptance set", "The real papers"): the first point of the
// import and export finish line. Each document is imported as `enscribe import` imports it (the source's text, its
// folder, its reader), and must import and hold the law: none can be in the registry. An error mark on its page, or a
// marker gone from it with no line, is a fault the acceptance registry lists with its issue (acceptance.known-failures.js).
const ACCEPTANCE_PAPERS = [
  'packages/cli/test/fixtures/import-readback/quarto/acceptance/paper.qmd',
  'packages/cli/test/fixtures/import-readback/quarto/acceptance-split/paper.qmd',
  'packages/cli/test/fixtures/import-readback/latex/acceptance/paper.tex',
  'packages/cli/test/fixtures/import-readback/rmarkdown/acceptance/paper.Rmd',
];
// The real papers (lift-lower-round-trip.md, "The real papers"; #679): the stocktake's seven, written as authors write, each
// with its markers. Only they may have entries in the acceptance registry.
export const REAL_PAPERS = [
  'packages/cli/test/fixtures/import-readback/real-papers/quarto/paper.qmd',
  'packages/cli/test/fixtures/import-readback/real-papers/quarto/report.qmd',
  'packages/cli/test/fixtures/import-readback/real-papers/rmarkdown/paper.Rmd',
  'packages/cli/test/fixtures/import-readback/real-papers/rmarkdown/report.Rmd',
  'packages/cli/test/fixtures/import-readback/real-papers/latex/paper.tex',
  'packages/cli/test/fixtures/import-readback/real-papers/latex/report.tex',
  'packages/cli/test/fixtures/import-readback/real-papers/latex/journal.tex',
];
export const ACCEPTANCE = [...ACCEPTANCE_PAPERS, ...REAL_PAPERS];

/** A page without its scripts and stylesheets, which hold no words of the document (`a ?? b`, `[role="alert"]`). */
const withoutCode = (html) => html.replace(/<script\b[\s\S]*?<\/script>/g, '').replace(/<style\b[\s\S]*?<\/style>/g, '');

// A real paper's markers ("The real papers"): a word of two to six capitals, then Q, R, L or J, then a digit, in every
// form whose words the author's own output shows. A marker stands on the page when the page's text holds it as a whole
// word, or a link's title does; not a picture's alt text, which the import fills from the caption.
const MARKER = /\b[A-Z]{2,6}[QRLJ]\d\b/g;
/** Whether a text holds a marker as a whole word (`CAPQ1` is not in `TCAPQ1`). */
export const holdsWord = (text, marker) => new RegExp(`(?<![A-Za-z0-9])${marker}(?![A-Za-z0-9])`).test(text);
/** The markers of a paper's text that its page does not hold, in the order the text first has them. */
export function markersGone(text, html) {
  const page = withoutCode(html);
  const seen = [page.replace(/<[^>]*>/g, ' '), ...[...page.matchAll(/<a\b[^>]*\btitle="([^"]*)"/g)].map((m) => m[1])].join('\n');
  return [...new Set(text.match(MARKER) ?? [])].filter((m) => !holdsWord(seen, m));
}
/** A real paper's whole text: its file, and each file it pastes in (an included file and a child document, as its stored tree names them; an `\input` file, as the command reads it). */
export function paperText(source) {
  const stored = JSON.parse(readFileSync(`${source}${TREE_SUFFIX}`, 'utf8'));
  const pasted = Object.keys(stored['included-sha256'] ?? {}).map((path) => readFileSync(resolve(dirname(source), path), 'utf8'));
  const readIn = tableFor(source) === 'latex' ? readInFiles(source).map((f) => f.text) : [];
  return [readFileSync(source, 'utf8'), ...pasted, ...readIn].join('\n');
}

// The engine's marks for what it could not do, by its own names (lift-lower-round-trip.md, "The acceptance set"):
// each one on a page, as its text. Its `??…??` family by its text, but the import's loss mark (`??import:`),
// which the run says in a line; a formula KaTeX could not read; an element of the `role="alert"` family.
// A page's scripts and stylesheets are not read (`a ?? b`, `[role="alert"]`).
const ERROR_MARKS = [
  /\?\?(?!import:)[a-z][a-z -]*:[^?<]*\?\?/g,
  /<[a-z]+\b[^>]*\bclass="[^"]*\bkatex-error\b[^"]*"[^>]*>/g,
  /<[a-z][a-z0-9-]*\b[^>]*\brole="alert"[^>]*>/g,
];
export function errorMarks(html) {
  const page = withoutCode(html);
  return ERROR_MARKS.flatMap((re) => [...page.matchAll(re)].map((m) => (m[0].startsWith('<') && /katex-error/.test(m[0]) ? `katex-error ${m[0]}` : m[0])));
}

// The CLI hands each importer an onDropped callback (its drops go on the run's file); without
// one, an importer prints them to the console. Where they go does not change the tree.
const onDropped = () => {};

/**
 * What keeps one document of the acceptance set from its checks, beyond its entries in the acceptance registry: a broken law;
 * an error mark, or a marker gone with no line, that FAULTS does not list; a marker gone whose row SAID names and the run
 * no longer says; and an entry that no longer holds.
 */
function acceptanceProblems(doc, record, registry = { faults: ACCEPTANCE_FAULTS, said: ACCEPTANCE_SAID }) {
  if (!record) return [`${doc}: not in the corpus (no source, or no stored tree)`];
  const problems = Object.values(record.results ?? {}).flat().map((b) => `${doc}: ${b}`);
  const { marks: faultMarks = {}, gone: faultGone = {} } = registry.faults[doc] ?? {};
  const said = registry.said[doc] ?? {};
  for (const issue of [...Object.values(faultMarks), ...Object.values(faultGone)]) {
    if (!/^#\d+$/.test(issue)) problems.push(`${doc}: a fault's issue is "${issue}", not a number such as #679`);
  }
  const marks = record.marks ?? [];
  for (const m of marks) if (!Object.hasOwn(faultMarks, m)) problems.push(`${doc}: ${m}`);
  for (const m of Object.keys(faultMarks)) if (!marks.includes(m)) problems.push(`${doc}: the registry lists the mark ${m}, which the page no longer shows`);
  // A document with no markers (an acceptance paper) is held to the law and the error marks only. A real paper whose page
  // was not read, as when its import stops, is named by the law's line above.
  if (!REAL_PAPERS.includes(doc)) return problems;
  if (!record.gone) return problems.length ? problems : [`${doc}: its page was not read for its markers`];
  const { gone, lines } = record;
  const sayings = new Set(lines.map(sayingOf));
  const rows = INTERCHANGE[tableFor(join(REPO_ROOT, doc))]?.import ?? [];
  for (const marker of gone) {
    const listed = Object.hasOwn(said, marker) || Object.hasOwn(faultGone, marker);
    if (lines.some((line) => holdsWord(line, marker))) {
      if (listed) problems.push(`${doc}: a line of the run quotes ${marker}, so the registry need not list it`);
    } else if (Object.hasOwn(said, marker)) {
      const row = rows.find((r) => r.id === said[marker]);
      if (!row) problems.push(`${doc}: the registry names the row ${said[marker]} for ${marker}, which the paper's table does not have`);
      else if (!sayings.has(row.message)) problems.push(`${doc}: ${marker} is gone, and the run does not say the line of ${row.id}`);
    } else if (!Object.hasOwn(faultGone, marker)) {
      problems.push(`${doc}: ${marker} is gone from the page, and no line says what took it`);
    }
  }
  for (const marker of [...Object.keys(said), ...Object.keys(faultGone)]) {
    if (!gone.includes(marker)) problems.push(`${doc}: the registry lists ${marker}, which is on the page`);
  }
  return problems;
}

/** The documents an acceptance registry lists that it may not: only the seven real papers may have entries. */
function registryProblems({ faults, said }) {
  return [...new Set([...Object.keys(faults), ...Object.keys(said)])].filter((doc) => !REAL_PAPERS.includes(doc))
    .map((doc) => (ACCEPTANCE.includes(doc) ? `${doc} is an acceptance paper, which holds every check` : `${doc} is not in the acceptance set`));
}

/** A file `enscribe import` reads: one whose format the importer can tell from its name. */
function isPandocSource(name) {
  try { detectFormat(name); return true; } catch { return false; }
}

function rootElement(xml) {
  let root = null;
  const parser = new SaxesParser();
  parser.on('opentag', (tag) => { root ??= tag.name; });
  parser.write(xml).close();
  return root;
}

/** The files pasted into a stored tree's source (#665) that are gone, or not the ones its tree was made from. */
function changedIncludes(source, stored) {
  return Object.entries(stored['included-sha256'] ?? {}).filter(([path, hash]) => {
    const file = resolve(dirname(source), path); // a child's path that starts with `/` stands as it is (#674)
    return !existsSync(file) || sourceSha256(file) !== hash;
  }).map(([path]) => path);
}

/** The stored-tree checks of the header. Prints one line for trees it could not compare. */
function checkStoredTrees(trees) {
  const here = pandocVersion();
  const problems = [];
  const notCompared = {};
  for (const treePath of trees) {
    const source = treePath.slice(0, -TREE_SUFFIX.length);
    const text = readFileSync(treePath, 'utf8');
    const stored = JSON.parse(text);
    if (!existsSync(source)) problems.push(`${docName(treePath)}: its source is gone (delete the tree, or put the source back)`);
    else if (sourceSha256(source) !== stored['source-sha256']) problems.push(`${docName(source)}: the source changed after its tree was made`);
    else if (changedIncludes(source, stored).length > 0) problems.push(`${docName(source)}: a file it includes changed after its tree was made (${changedIncludes(source, stored).join(', ')})`);
    else if (isPandocSource(source) && detectFormat(source) !== stored.from) problems.push(`${docName(source)}: its tree was read with -f ${stored.from}, and import reads it with -f ${detectFormat(source)}`);
    else if ((stored['reader-sha256'] ?? null) !== readerSha256(stored.from)) problems.push(`${docName(source)}: its tree was made by another version of the reader ${stored.from}`);
    // The pictures a file holds inside are named in its record by the filter that wrote them out (#677).
    else if ((stored['media-filter-sha256'] ?? null) !== mediaFilterSha256(stored.from)) problems.push(`${docName(source)}: its pictures were written out by another version of the filter, or before it`);
    else if ((stored['left-out-filter-sha256'] ?? null) !== leftOutFilterSha256(stored.from)) problems.push(`${docName(source)}: what Pandoc leaves out of it was said by another version of the filter, or before it`);
    else if ((stored['pieces-sha256'] ?? null) !== piecesSha256(stored.from, stored.tree)) problems.push(`${docName(source)}: the LaTeX or the attributes' Markdown written in it was read by another version of the filters or the macro file, or not read`);
    else if (!Array.isArray(stored.tree?.log)) problems.push(`${docName(source)}: its tree was made before Pandoc's log was kept beside it`);
    else if ((stored['macros-sha256'] ?? null) !== macrosSha256(treeTable(source, stored.from))) problems.push(`${docName(source)}: its tree was read with another macro file than its table's`);
    else if ((stored['restated-sha256'] ?? null) !== restatedSha256(stored.from, source)) problems.push(`${docName(source)}: its tree was made of other restated forms than the importer gives Pandoc now`);
    else if (stored.pandoc !== here) notCompared[stored.pandoc] = (notCompared[stored.pandoc] ?? 0) + 1;
    else if (treeText(makeTree(source, stored.from)) !== text) problems.push(`${docName(source)}: Pandoc ${here} gives another tree now`);
  }
  const withTree = new Set(trees.map((t) => t.slice(0, -TREE_SUFFIX.length)));
  for (const source of filesUnder(FIXTURES_DIR, isPandocSource)) {
    if (!withTree.has(source)) problems.push(`${docName(source)}: no stored tree`);
  }
  for (const [version, n] of Object.entries(notCompared)) {
    console.log(`import read-back: ${n} stored trees were made with Pandoc ${version}; this machine has ${here ? `Pandoc ${here}` : 'no Pandoc'}: not compared with a fresh run`);
  }
  for (const line of problems) console.error(`  STORED TREE: ${line}`);
  assert.equal(problems.length, 0,
    `${problems.length} stored Pandoc tree(s) stale or missing — remake each with: node packages/cli/test/make-pandoc-trees.mjs <source> (add --from <reader> if import cannot tell it)`);
}

/** One input under the law: its record, as round-trip-law.js's judgeRegistry reads it. */
/**
 * The vocabulary check (the decision's second check, #187 slice 3): an imported tree, rendered, holds
 * no tag the vocabulary does not hold, and the gate drops none of its attributes. The messages that
 * say so, by their rule.
 */
const VOCABULARY_RULES = {
  'unknown-tag': 'a tag the vocabulary does not hold',
  'unknown-config-kwarg': 'an attribute the gate drops',
};
function vocabularyProblems(file) {
  return file.messages.filter((m) => VOCABULARY_RULES[m.ruleId]).map((m) => `${VOCABULARY_RULES[m.ruleId]}: ${m.reason}`);
}

function readBack(path, command, importTree, doc = docName(path), more = null) {
  // The written source is rendered as the `.emd` beside the input, with the input's folder for
  // its assets: what `enscribe render` does with the file the import writes.
  const emdPath = path.slice(0, -extname(path).length) + '.emd';
  // A throw is recorded as the input's result, so the run goes on and reports every input.
  try {
    const tree = importTree();
    // The source is what the command writes: writeImported changes the tree it is given, so it
    // is given a copy, and the oracle renders the importer's own tree.
    const written = writeImported(structuredClone(tree), new VFile({ path: emdPath }), null);
    // The oracle: the import's HTML path, the interpreter over the importer's own tree. The run changes
    // the tree it is given, so it is given a copy; its messages are the vocabulary check's.
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dirname(emdPath) });
    return { doc, vocabulary: vocabularyProblems(file), marks: errorMarks(String(file)), ...(more ? more(String(file)) : {}),
      results: { [command]: brokenLaws(tree, emdPath, undefined, String(file), written) } };
  } catch (err) {
    return { doc, results: { [command]: [`${THREW}: ${err?.message ?? err}`] } };
  }
}

/**
 * Run the law over the corpus. Returns one record per input:
 *   { doc, skipped: 'JATS book' }  or  { doc, results: { <command>: string[] broken laws } }.
 */
export function runLaw() {
  const records = [];
  for (const treePath of storedTrees()) {
    const source = treePath.slice(0, -TREE_SUFFIX.length);
    // A real paper keeps the lines its run says, and the markers its page does not hold.
    const real = REAL_PAPERS.includes(docName(source));
    const lines = [];
    const more = real ? (html) => ({ lines, gone: markersGone(paperText(source), html) }) : null;
    records.push(readBack(source, PANDOC, () => {
      const stored = JSON.parse(readFileSync(treePath, 'utf8'));
      // A document of the acceptance set is imported as the command imports it, a LaTeX file with the files it reads in.
      const asTheCommand = ACCEPTANCE.includes(docName(source))
        ? { source: { name: basename(source), text: readFileSync(source, 'utf8'), files: tableFor(source) === 'latex' ? readInFiles(source) : [] },
          paths: { source: dirname(source), target: dirname(source) } } : {};
      // The pictures the file holds inside, as the command names them, written beside an .emd written beside the source (#677).
      const media = stored.media ? { media: { names: stored.media, ...picturesFolder(source, source.replace(/\.[^./]*$/, '.emd')) } } : {};
      return convertPandoc(stored.tree, { table: tableFor(source), onDropped: real ? (line) => lines.push(String(line)) : onDropped, ...asTheCommand, ...media });
    }, docName(source), more));
  }
  // The rows of each table that reads Pandoc's tree, each its example's tree in its frame, run beside the
  // files the rows name (lift-lower-round-trip.md, "Imported trees: the read-back law"): named "<table>
  // row <id>". An extending table's own rows only: those it inherits are run in the table they come from.
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-readback-rows-'));
  try {
    writeRowProbeFiles(dir);
    const trees = readRowTrees();
    for (const table of pandocTables()) {
      for (const row of ownRows(table)) {
        const doc = `${table.format} row ${row.id}`;
        const ast = readerOfFrame(row.frame, table) === null ? JSON.parse(framedPandocExample(table, row.frame, row.example)) : trees[rowTreeKey(table, 'row', row.id)]?.tree;
        if (!ast) { records.push({ doc, results: { [PANDOC]: [`${THREW}: no stored tree for the row`] } }); continue; }
        records.push(readBack(join(dir, `${row.id}.md`), PANDOC, () => convertPandoc(structuredClone(ast), { table: table.format, onDropped }), doc));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  for (const path of filesUnder(FIXTURES_DIR, (name) => name.endsWith('.xml'))) {
    const xml = readFileSync(path, 'utf8');
    if (rootElement(xml) === 'book') records.push({ doc: docName(path), skipped: 'JATS book' });
    else records.push(readBack(path, JATS, () => importJats(xml, { onDropped })));
  }
  return records;
}

export function run_tests() {
  for (const id of Object.keys(READBACK_CLASSES)) {
    assert.ok(!(id in REGISTER_CLASSES), `import-readback registry: class "${id}" is also a register class — a root is stated once, in one table`);
  }
  checkStoredTrees(storedTrees());

  // The vocabulary check fails on a tag the vocabulary does not hold: held by a tree that has one.
  const span = { type: 'root', children: [{ type: 'paragraph', children: [
    { type: 'text', value: 'Some ' }, { type: 'enscribeTag', form: 'short', tagname: 'span', positional: [], booleans: {}, kwargs: {}, id: null, classes: [], atRefs: [],
      content: [{ type: 'text', value: 'small caps' }], isOpaqueContent: false, contentHandler: 'default', selfClosing: false }] }] };
  assert.ok(vocabularyProblems(renderArticleTreeFile(span, { assetsDir: FIXTURES_DIR })).length === 1,
    'import read-back: the vocabulary check does not see a <span>, which the vocabulary does not hold');

  // The acceptance set's documents cannot be excused: one in the registry is refused.
  for (const doc of ACCEPTANCE) assert.ok(!(doc in KNOWN_FAILURES), `import read-back: ${doc} is in the acceptance set, and cannot be in the registry`);
  // The error marks are found by the engine's names: a page of each kind, rendered by the engine, shows each, and
  // its loss mark is not one.
  const marked = String(render([
    '<meta type=article>', '<title | Marks>', '</meta>', '',
    'See <xref @sec:nowhere> and <cite @nokey>.', '',
    'A formula KaTeX cannot read: $\\frac{1}{$.', '',
    '<table json | {not json>', '',
    'Lost: <lost what=raw | words>.', ''].join('\n'), join(FIXTURES_DIR, 'marks.emd')));
  const found = errorMarks(marked);
  // A table whose data cannot be read keeps its place and shows a flag row (table.md, "Reading a data table", #861).
  for (const kind of [/^\?\?xref: sec:nowhere\?\?$/, /^\?\?cite: nokey\?\?$/, /^katex-error/, /^<td class="enscribe-table-error" role="alert"/]) {
    assert.ok(found.some((m) => kind.test(m)), `import read-back: the error marks hold ${kind}: ${JSON.stringify(found)}`);
  }
  assert.ok(!found.some((m) => /import/.test(m)), `import read-back: the loss mark is not an error mark: ${JSON.stringify(found)}`);

  const records = runLaw();
  const ran = (command) => records.filter((r) => r.results && command in r.results).length;
  judgeRegistry(records, {
    classes: { ...READBACK_CLASSES, ...REGISTER_CLASSES },
    knownFailures: KNOWN_FAILURES,
    words: {
      registry: 'import-readback registry',
      law: 'the read-back law',
      pair: '(fixture, command)',
      thrower: 'the importer, the serializer or the renderer',
      summary: ({ tested, skipped, checks, failing }) =>
        `import read-back: ${tested + skipped} inputs, ${tested} imported (${ran(PANDOC)} ${PANDOC}, ${ran(JATS)} ${JATS}; ` +
        `${skipped} JATS books skipped); ${checks - failing} hold, ${failing} registered failures`,
      pass: 'PASS: import read-back law (render(t) === render(parse(serialize(gate(t)))) for import --emd / import-jats --emd)',
    },
  });

  const vocabulary = records.flatMap((r) => (r.vocabulary ?? []).map((v) => `${r.doc}: ${v}`));
  for (const line of vocabulary) console.error(`  VOCABULARY: ${line}`);
  assert.equal(vocabulary.length, 0, `import read-back: ${vocabulary.length} imported tree(s) hold what the vocabulary does not, or lose an attribute at the gate`);
  console.log(`PASS: the vocabulary check: ${records.filter((r) => r.vocabulary).length} imported trees hold only the vocabulary's tags, and the gate drops none of their attributes`);

  // The acceptance set: each document imports and holds the law, which no entry can excuse; every error mark on its page and
  // every marker gone from it with no line is a fault the acceptance registry lists with its issue (lift-lower-round-trip.md,
  // "The acceptance set", "The real papers").
  const listed = registryProblems({ faults: ACCEPTANCE_FAULTS, said: ACCEPTANCE_SAID });
  assert.deepEqual(listed, [], `import read-back: the acceptance registry lists documents it may not: ${listed.join('; ')}`);
  // The check's own rules: a made-up record and registry for a LaTeX real paper, each rule broken once, each named.
  {
    const doc = REAL_PAPERS.find((d) => d.endsWith('.tex'));
    const record = { results: { [PANDOC]: [] }, marks: ['??xref: a??', '??xref: b??'], gone: ['QUOTEL1', 'SAIDL1', 'GONEL1', 'LOSTL1', 'ROWL1'],
      lines: ['A command Enscribe does not read is left out, with all it holds: `\\x{QUOTEL1}` (line 3).', 'A comment is not kept (line 9).'] };
    const registry = { faults: { [doc]: { marks: { '??xref: a??': '#1', '??xref: gone??': '#2' }, gone: { GONEL1: '#3', BACKL1: '#4', QUOTEL1: 'none' } } },
      said: { [doc]: { SAIDL1: 'latex-skipped-environment', ROWL1: 'no-such-row' } } };
    const found = acceptanceProblems(doc, record, registry).join('\n');
    for (const rule of [/fault's issue is "none"/, /: \?\?xref: b\?\?$/m, /lists the mark \?\?xref: gone\?\?/, /quotes QUOTEL1/, /does not say the line of latex-skipped-environment/,
      /LOSTL1 is gone from the page, and no line says/, /row no-such-row for ROWL1/, /lists BACKL1, which is on the page/]) {
      assert.match(found, rule, `import read-back: the acceptance check breaks a rule without naming it: ${rule}\n${found}`);
    }
  }
  // What the review of real-papers-guard found ("The real papers"): a marker matches as a whole word, in the page's text or
  // a link's title, not in a picture's alt text or a script; a paper's markers include those of each file it pastes in;
  // only the seven papers may have registry entries.
  {
    const gone = markersGone('CAPQ1 TITLQ1 ALTQ1 SCRQ1 KEPTQ1', '<p>TCAPQ1 KEPTQ1</p><a title="TITLQ1">x</a><img alt="ALTQ1"><script>SCRQ1</script>');
    assert.deepEqual(gone, ['CAPQ1', 'ALTQ1', 'SCRQ1'], `import read-back: a marker is read as a whole word, in the text or a link's title only: ${JSON.stringify(gone)}`);
    for (const [doc, marker] of [['quarto/report.qmd', 'INCQ2'], ['rmarkdown/report.Rmd', 'CHILDR3'], ['latex/report.tex', 'INPR2']]) {
      const path = join(REPO_ROOT, 'packages/cli/test/fixtures/import-readback/real-papers', doc);
      assert.ok(paperText(path).includes(marker), `import read-back: ${doc}'s markers include ${marker}, of a file it pastes in`);
    }
    assert.equal(registryProblems({ faults: { [ACCEPTANCE[0]]: { marks: { '??xref: x??': '#1' } } }, said: {} }).length, 1, 'import read-back: an acceptance paper cannot have a registry entry');
  }
  const accepted = ACCEPTANCE.flatMap((doc) => acceptanceProblems(doc, records.find((r) => r.doc === doc)));
  for (const line of accepted) console.error(`  ACCEPTANCE: ${line}`);
  assert.equal(accepted.length, 0, `import read-back: the acceptance set: ${accepted.length} failure(s), each naming its document and its mark or marker`);
  const faults = Object.values(ACCEPTANCE_FAULTS).reduce((n, f) => n + Object.keys(f.marks ?? {}).length + Object.keys(f.gone ?? {}).length, 0);
  console.log(`PASS: the acceptance set: ${ACCEPTANCE.length} documents import as the command imports them, and their saved .emd gives the same page; each error mark and each marker gone with no line is a registered fault (${faults} left), and a line says every other marker gone`);
}
