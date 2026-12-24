// Makes the stored Pandoc trees that the import read-back guard (import-readback.test.js, #187)
// imports, so that the guard runs on a machine with no Pandoc.
//
// Each Pandoc source under packages/cli/test/fixtures has the tree Pandoc printed for it
// stored beside it, as `<source>.pandoc.json`:
//
//   { "pandoc": <version>, "from": <Pandoc reader>, "source-sha256": <hash of the source>,
//     "tree": <Pandoc's JSON, unchanged, with Pandoc's log beside its blocks, as "log"> }
//
// A tree read with a table that has a macro file (the LaTeX table's, "The macro file") also records the
// hash of the file's lines, "macros-sha256", so that a tree read with other lines is stale. A tree with
// no log was made before the log was kept, and is stale too.
//
// A tree read with a reader the importer ships (the Quarto table's, `quarto.lua-smart`) also records
// the hash of the reader's file, "reader-sha256", so that the guards fail on a tree the reader, changed
// since, no longer makes, whether or not the machine has Pandoc (interchange.md, "A reader the
// importer ships").
//
// A source the Quarto reader pastes other files into (`{{< include >}}`, #665) also records the hash of
// each of them, "included-sha256" (keyed by its path from the source's folder, as the reader names it),
// so that an edit to an included file makes the tree of the file that includes it stale too.
//
// A document of a Quarto project whose files give it metadata (#906) also records the hash of the text the
// import gives the reader for the project, "project-sha256" (#943), so that the tree is stale whenever the
// import would give the reader other metadata, as "restated-sha256" does for a LaTeX file.
//
// The tree is made by the importer's own runPandoc, so it is what `enscribe import` gets.
//
//   node packages/cli/test/make-pandoc-trees.mjs <source>... [--from <reader>]
//       makes the tree of each source, read with --from, else with the reader `import` picks;
//   node packages/cli/test/make-pandoc-trees.mjs --rows
//       makes the trees of the table of Pandoc's tree, and the round trips of LaTeX's export rows (below);
//   node packages/cli/test/make-pandoc-trees.mjs
//       remakes every stored tree, each with the reader written in it, and the table's: the test fixtures',
//       and the real papers' under samples/ (notes/specs/documentation.md, "Real papers, imported"), which
//       no test reads, so that a new Pandoc reaches the docs site's papers as it reaches the fixtures.
//
// THE TABLE OF PANDOC'S TREE (packages/ehtml/interchange/pandoc.yaml, #187 slice 3). Each row's
// example, in its frame, is made into a tree the same way, and stored in one file beside the guard
// that runs the rows, interchange-pandoc-trees.json: one record for each row whose frame a reader
// reads (`row <id>`), and one for each such frame with nothing in it (`frame <name>`), which the
// guard compares a row's output with. The record's hash is the hash of the framed example.
// A table that extends Pandoc's (the Quarto table) has its own rows' trees there too, read with its
// `reader` and keyed with its name first (`quarto row <id>`, `quarto frame <name>`). The Word table's
// examples are in Word's markup, and are packed into the .docx Pandoc reads (word-file.js); the rows it
// inherits are the table of Pandoc's tree's (notes/specs/interchange.md, "`extends`").
//
// THE EXPORT ROWS OF LATEX'S TABLE (#536, step 2b; notes/specs/interchange.md, "The guard"). Each
// of LaTeX's own export rows (one it inherits is run in the table it comes from) is run through the
// exporter (which needs no Pandoc), and the tree it gives through Pandoc's LaTeX writer, as `enscribe export --to latex`
// writes it, and the file through Pandoc's reader, as `enscribe import` reads a `.tex`. The file and the
// tree read back are stored in the same file, keyed `latex export <row id>`, with the hash of the tree
// the exporter gave: the guard runs the true round trip with no Pandoc, and a record whose tree the
// exporter no longer gives is stale.
//
// The guard reads the trees through the helpers exported here, so what a stored tree is, and
// how one is made, is stated once.
import { heldPictureNames } from '../src/picture-files.js';
import { wordFile } from './word-file.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { runPandoc, detectFormat, tableFor, macroFileText, pandocVersion, shippedReader, writePandoc, pandocSaid, PANDOC_WRITERS, HOLDS_PICTURES_INSIDE, readerName, readsWord, readsQuarto, quartoProject, projectMetadataText, MEDIA_FILTER, LEFT_OUT_FILTER, PIECES_FILTER, MARKDOWN_FILTER, MARKDOWN_TEXTS, holdsLatexPieces, readLatexPieces, sourceUses, piecesUses } from '../src/pandoc-import.js';
import { exportPandocTree, writerOptions } from '../src/pandoc-export.js';
import { restatedFiles, restateLatex, usesOf } from '../src/latex-source.js';

// The version of the Pandoc on this machine (`3.10`), or null when there is none: read by the
// importer's one call to Pandoc (#538), and passed on to the guard.
export { pandocVersion };

export const TREE_SUFFIX = '.pandoc.json';
export const FIXTURES_DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');
/** The real papers the docs site shows (documentation.md, "Real papers, imported"): their trees are remade here, and no test takes them as its input. */
const SAMPLES_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'samples');

export function sourceSha256(source) {
  return createHash('sha256').update(readFileSync(source)).digest('hex');
}

/** The hash of a text (a framed example of the table of Pandoc's tree). */
export function textSha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** The hash of the file of a reader the importer ships, for a reader named so; null for any other. */
export function readerSha256(from) {
  const file = shippedReader(from);
  return file ? sourceSha256(file) : null;
}

/** The record's field for the reader's hash, where the reader is one the importer ships. */
const readerField = (from) => {
  const hash = readerSha256(from);
  return hash ? { 'reader-sha256': hash } : {};
};

/**
 * The hash of the filter that writes out the pictures a file holds (#677; src/pandoc-media.lua), for a reader whose file
 * holds them, whose record the filter made; null for any other reader.
 */
export function mediaFilterSha256(from) {
  return HOLDS_PICTURES_INSIDE.has(readerName(from)) ? sourceSha256(MEDIA_FILTER) : null;
}

/** The hash of the filter that says what Pandoc's reader of Word files leaves out (src/word-left-out.lua), for that reader; null for any other. */
export function leftOutFilterSha256(from) {
  return readsWord(from) ? sourceSha256(LEFT_OUT_FILTER) : null;
}

/** The record's fields for the filters' hashes, where the reader is one whose file holds its pictures, and where it reads Word files. */
const filterFields = (from) => {
  const [media, leftOut] = [mediaFilterSha256(from), leftOutFilterSha256(from)];
  return { ...(media ? { 'media-filter-sha256': media } : {}), ...(leftOut ? { 'left-out-filter-sha256': leftOut } : {}) };
};

/**
 * The hash of what the second call read a tree's pieces with: for the LaTeX pieces of a file of another format ("LaTeX
 * written in Markdown"), its filter and the LaTeX table's macro file, where the tree holds a piece, read or not; for the
 * Markdown written in an attribute ("Markdown written in an attribute"), its filter and the list of the texts it reads, so
 * that a text added to the list makes stale a tree that lacks its reading, where the call read such texts (the
 * reader, which reads them, is the record's `reader-sha256`). Null where the call read neither. A tree with LaTeX pieces
 * alone hashes as it did before the Markdown texts were read.
 */
export function piecesSha256(from, tree, table = null) {
  const parts = [];
  // The pieces are read with the LaTeX table's lines that the file's output formats and its header use (piecesUses; #908).
  if (readerName(from) !== 'latex' && holdsLatexPieces(tree)) parts.push(`${readFileSync(PIECES_FILTER, 'utf8')}\n${macroFileText('latex', piecesUses(tree?.meta, table))}`);
  if (tree?.markdown !== undefined) parts.push(`${readFileSync(MARKDOWN_FILTER, 'utf8')}\n${JSON.stringify(MARKDOWN_TEXTS)}`);
  return parts.length ? textSha256(parts.join('\n')) : null;
}
const piecesField = (from, tree, table) => {
  const hash = piecesSha256(from, tree, table);
  return hash ? { 'pieces-sha256': hash } : {};
};

/** The hash of a table's macro file ("The macro file") for a document that uses `uses` (condition 3), or null for none. */
export function macrosSha256(table, uses = new Set()) {
  const text = macroFileText(table, uses);
  return text ? textSha256(text) : null;
}
/** The record's field for the macro file's hash, where the table that reads the tree has one. */
const macrosField = (table, uses) => {
  const hash = macrosSha256(table, uses);
  return hash ? { 'macros-sha256': hash } : {};
};
/** What a text read with `reader` uses, whose lines of the macro file it is read with (#908): a LaTeX text's packages and class. */
export const textUses = (reader, text) => (readerName(reader) === 'latex' ? usesOf(text) : new Set());

/** The hash of the copies Pandoc is given in place of a LaTeX file and what it reads in ("Restated forms"), or null with none. */
const copiesSha256 = ({ main, readIn }) => (main || readIn.length ? textSha256([main?.text ?? '', ...readIn.flatMap((f) => [f.name, f.text])].join('\n')) : null);
/** That hash for the file `source`, read with `from`; null for a reader that is not LaTeX's. */
export const restatedSha256 = (from, source) => (readerName(from) === 'latex' ? copiesSha256(restatedFiles(source)) : null);
/** That hash for a text that reads in no file: a framed example, or a file the exporter wrote. */
export function restatedTextSha256(from, text) {
  const restated = readerName(from) === 'latex' ? restateLatex(text).text : text;
  return copiesSha256({ main: restated === text ? null : { text: restated }, readIn: [] });
}
/** The record's field for it, where there is one. */
const restatedField = (hash) => (hash ? { 'restated-sha256': hash } : {});

/**
 * The hash of the text the import gives the reader for the Quarto project of `source`, read with `from` (#943; interchange.md,
 * "A project's metadata"); null where the reader is given none: a read that is not Quarto's, a document of no project, or
 * one its project gives nothing, as runPandoc decides.
 */
export function projectSha256(from, source) {
  const project = readsQuarto(from) ? quartoProject(source) : null;
  return project?.layers.length ? textSha256(projectMetadataText(project)) : null;
}
/** The record's field for it, where there is one. */
const projectField = (hash) => (hash ? { 'project-sha256': hash } : {});

/** A file `enscribe import` reads: one whose format the importer can tell from its name. */
export function isPandocSource(name) {
  try { detectFormat(name); return true; } catch { return false; }
}

/** The files a stored tree's source pastes in (#665, #674) that are gone, or changed since the tree was made. */
export function changedIncludes(source, stored) {
  return Object.entries(stored['included-sha256'] ?? {}).filter(([path, hash]) => {
    const file = resolve(dirname(source), path); // a child's path that starts with `/` stands as it is (#674)
    return !existsSync(file) || sourceSha256(file) !== hash;
  }).map(([path]) => path);
}

/**
 * Why a stored tree is not the one its source, the files it pastes in, its reader, the filters and the table make today,
 * or null. The read-back guard asks it of every stored tree, and the real papers' check (scripts/gen-samples.mjs) of
 * each paper's. Whether this machine's Pandoc gives the same tree is asked apart, where the Pandoc that made it is here.
 */
export function staleBecause(source, stored) {
  if (!existsSync(source)) return 'its source is gone (delete the tree, or put the source back)';
  if (sourceSha256(source) !== stored['source-sha256']) return 'the source changed after its tree was made';
  const changed = changedIncludes(source, stored);
  if (changed.length > 0) return `a file it includes changed after its tree was made (${changed.join(', ')})`;
  if ((stored['project-sha256'] ?? null) !== projectSha256(stored.from, source)) return 'its tree was made of other metadata of its Quarto project than the importer gives the reader now';
  if (isPandocSource(source) && detectFormat(source) !== stored.from) return `its tree was read with -f ${stored.from}, and import reads it with -f ${detectFormat(source)}`;
  if ((stored['reader-sha256'] ?? null) !== readerSha256(stored.from)) return `its tree was made by another version of the reader ${stored.from}`;
  // The pictures a file holds inside are named in its record by the filter that wrote them out (#677).
  if ((stored['media-filter-sha256'] ?? null) !== mediaFilterSha256(stored.from)) return 'its pictures were written out by another version of the filter, or before it';
  if ((stored['left-out-filter-sha256'] ?? null) !== leftOutFilterSha256(stored.from)) return 'what Pandoc leaves out of it was said by another version of the filter, or before it';
  if ((stored['pieces-sha256'] ?? null) !== piecesSha256(stored.from, stored.tree, treeTable(source, stored.from))) return 'the LaTeX or the attributes\' Markdown written in it was read by another version of the filters or the macro file, or not read';
  if (!Array.isArray(stored.tree?.log)) return 'its tree was made before Pandoc\'s log was kept beside it';
  if ((stored['macros-sha256'] ?? null) !== macrosSha256(treeTable(source, stored.from), sourceUses(source, stored.from))) return 'its tree was read with another macro file than its table\'s';
  if ((stored['restated-sha256'] ?? null) !== restatedSha256(stored.from, source)) return 'its tree was made of other restated forms than the importer gives Pandoc now';
  return null;
}

/** The table `enscribe import` reads `source` by, when Pandoc reads it with `from`: its ending's, where that is its reader, else that of the format `from` names. */
export function treeTable(source, from) {
  return from === detectFormat(source) ? tableFor(source) : tableFor(source, from);
}

// The line the Quarto reader gives when it has pasted files in (src/readers/quarto.lua, paste_includes): included
// files, as Quarto pastes them, or child documents, as knitr pastes them (#674), or both; the files, each in backticks,
// the source's own first.
const PASTED_LINE = /^This document is pasted together from several files, as (?:Quarto pastes them|knitr pastes them|Quarto and knitr paste them) \((.*)\); the split into files is not kept\.$/;

/** The stored-tree record of `source`, made now. Needs Pandoc. Pandoc's messages are printed, as the importer prints them. */
export function makeTree(source, from) {
  const table = treeTable(source, from);
  const pasted = [];
  const tree = runPandoc(resolve(source), from, {
    table,
    onMessage: (message) => {
      const line = PASTED_LINE.exec(message.text);
      if (line) pasted.push(...[...line[1].matchAll(/`([^`]+)`/g)].slice(1).map((m) => m[1]));
      console.warn(`[pandoc-import] Pandoc ${message.level.toLowerCase()}: ${pandocSaid(message)}`);
    },
  });
  // The pictures the file holds inside (#677): the record keeps each one's path in the file and the name the import gives
  // it, not its bytes, so that an import from the stored tree names the same files as the command and writes none.
  const media = tree.media ?? [];
  delete tree.media;
  return {
    'pandoc': pandocVersion(),
    'from': from,
    ...readerField(from),
    ...macrosField(table, sourceUses(source, from)),
    ...restatedField(restatedSha256(from, source)),
    ...projectField(projectSha256(from, source)),
    'source-sha256': sourceSha256(source),
    ...includedField(source, pasted),
    ...filterFields(from),
    ...piecesField(from, tree, table),
    ...(media.length ? { 'media': heldPictureNames(media) } : {}),
    'tree': tree,
  };
}

/** The record's field for the hashes of the files pasted into `source`, where there are any. */
function includedField(source, pasted) {
  // A path from the source's folder; a child's that starts with `/` as it stands ("Child documents").
  return pasted.length === 0 ? {} : { 'included-sha256': Object.fromEntries(pasted.map((p) => [p, sourceSha256(resolve(dirname(resolve(source)), p))])) };
}

/** The text of a stored-tree file. Indented, so that a remade tree shows as a readable diff. */
export function treeText(record) {
  return JSON.stringify(record, null, 1) + '\n';
}

/** Every file under `dir` whose name `keep` accepts: the paths, sorted. */
export function filesUnder(dir, keep) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...filesUnder(abs, keep));
    else if (keep(entry.name)) out.push(abs);
  }
  return out.sort();
}

/** Every stored tree under `dir`: the paths of the `.pandoc.json` files, sorted. */
export function storedTrees(dir = FIXTURES_DIR) {
  return filesUnder(dir, (name) => name.endsWith(TREE_SUFFIX));
}

// ─── the table of Pandoc's tree ───────────────────────────────────────────────

/** The stored trees of the table's rows, beside the guard that runs them. */
export const ROW_TREES_PATH = join(dirname(fileURLToPath(import.meta.url)), 'interchange-pandoc-trees.json');

/** A picture of one pixel, which an example names (the rows' `probe.png`, the JATS rows' `elephant.png`). */
export const PROBE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
/** The probe's bibliography, which the frame `cited` names. */
const PROBE_BIB = '@article{probe2024, title={A Probe}, author={Probe, Ada}, journal={Probes}, year={2024}}\n@article{other2023, title={Another Probe}, author={Other, Bea}, journal={Probes}, year={2023}}\n';
/**
 * The files the rows of the table of Pandoc's tree name beside their example, written into `dir`: the
 * guards run an example's tree there, as `enscribe import` runs beside its source.
 */
export function writeRowProbeFiles(dir) {
  writeFileSync(join(dir, 'probe.bib'), PROBE_BIB);
  writeFileSync(join(dir, 'probe.png'), PROBE_PNG);
}

/**
 * The Pandoc reader that reads a frame of a table that reads Pandoc's tree (notes/specs/interchange.md,
 * "The table of Pandoc's tree"): `html` is read by Pandoc's HTML reader; `tree` by none, since it is
 * Pandoc's tree itself; every other frame by the table's `reader`, else by Pandoc's Markdown reader.
 */
export function readerOfFrame(frame, table = INTERCHANGE.pandoc) {
  if (frame === 'tree') return null;
  return frame === 'html' ? 'html' : table.reader ?? 'markdown';
}

/** The tables that read Pandoc's tree: the table of Pandoc's tree, and each table that extends it, directly or through
 *  another (its chain reaches it: R Markdown through Quarto). */
export function pandocTables() {
  return Object.values(INTERCHANGE).filter((t) => (t.chain ?? [t.format]).includes('pandoc'));
}

/** A table's own rows: for a table that extends another, those it does not inherit. */
export const ownRows = (table) => (table.import ?? []).filter((r) => !r.inherited);

/** The key of a stored tree of a table's row (`row`) or bare frame (`frame`): the table's name first, but for Pandoc's. */
export function rowTreeKey(table, kind, name) {
  return `${table.format === 'pandoc' ? '' : `${table.format} `}${kind} ${name}`;
}

/** A row's example in its frame (or the bare frame, with `example` empty). */
export function framedPandocExample(table, frame, example) {
  return table.frames.import[frame].replace('{example}', () => example);
}

/** What the table's stored trees are made from: `{ key, text, reader }`, for each row and frame a reader reads. */
export function rowTreeJobs(table = INTERCHANGE.pandoc) {
  const jobs = [];
  // A table with no import frames of its own (one that only writes, so far) has no bare frame to read.
  for (const frame of Object.keys(table.frames?.import ?? {})) {
    const reader = readerOfFrame(frame, table);
    if (reader) jobs.push({ key: rowTreeKey(table, 'frame', frame), text: framedPandocExample(table, frame, ''), reader, table: table.format });
  }
  for (const row of ownRows(table)) {
    const reader = readerOfFrame(row.frame, table);
    if (reader) jobs.push({ key: rowTreeKey(table, 'row', row.id), text: framedPandocExample(table, row.frame, row.example), reader, table: table.format });
  }
  return jobs;
}

/** The name of the file a framed example is written to, which Pandoc's log names it by. A table that reads Word files has its examples in Word's markup ("The Word table"). */
export const probeName = (reader) => (reader === 'html' ? 'probe.html' : readsWord(reader) ? 'probe.docx' : 'probe.md');

/** The stored-tree record of a framed example, made now, through the one call to Pandoc, for the table that reads it. Needs Pandoc. */
export function makeTextTree(text, reader, table = 'pandoc') {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-pandoc-row-'));
  try {
    const file = join(dir, probeName(reader));
    writeFileSync(file, readsWord(reader) ? wordFile(text) : text);
    const tree = runPandoc(file, reader, { table });
    delete tree.media;
    return { 'pandoc': pandocVersion(), 'from': reader, ...readerField(reader), ...macrosField(table, textUses(reader, text)), ...restatedField(restatedTextSha256(reader, text)), 'source-sha256': textSha256(text), ...filterFields(reader), ...piecesField(reader, tree, table), 'tree': tree };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The stored trees of the table of Pandoc's tree, as they are written to ROW_TREES_PATH. */
export function readRowTrees() {
  return JSON.parse(readFileSync(ROW_TREES_PATH, 'utf8'));
}

function makeRowTrees() {
  const out = {};
  for (const table of pandocTables()) for (const { key, text, reader } of rowTreeJobs(table)) out[key] = makeTextTree(text, reader, table.format);
  let trips = 0;
  for (const { key, table, row, example } of exportTripJobs()) {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-trip-'));
    try {
      const { tree } = exportedTree(table, framedRowExample(table, 'export', row, example), dir);
      if (tree) { out[key] = makeExportTrip(table, tree); trips++; }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  for (const { key, table, row, example } of piecesTripJobs()) {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-trip-'));
    try {
      const { tree } = exportedTree(table, framedRowExample(table, 'export', row, example), dir);
      if (tree && holdsLatexPieces(tree)) { out[key] = makePiecesTrip(tree); trips++; }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  writeFileSync(ROW_TREES_PATH, JSON.stringify(out, null, 1) + '\n');
  console.log(`${ROW_TREES_PATH}  (${Object.keys(out).length - trips} trees, ${trips} export round trips, pandoc ${pandocVersion()})`);
}

// ─── the export rows of LaTeX's table ─────────────────────────────────────────

/**
 * The round trips of the general table's export rows whose tree holds LaTeX ("LaTeX written in Markdown"): `{ key, table,
 * row, example }`, as exportTripJobs gives them for a written table, for each of its own rows and the frames they
 * stand in. Its rows run through no file; what comes back is the tree with its LaTeX read, as the import of a Markdown
 * file reads it, stored, so that the guard needs no Pandoc.
 */
export function piecesTripJobs() {
  const table = INTERCHANGE.pandoc;
  const jobs = new Map();
  for (const row of (table.export ?? []).filter((r) => !r.inherited)) {
    for (const example of [row.example, '']) {
      const key = exportTripKey(table, row, example);
      if (!jobs.has(key)) jobs.set(key, { key, table, row, example });
    }
  }
  return [...jobs.values()];
}
/** A stored round trip of an exported tree that holds LaTeX, made now: the tree with its LaTeX read. Needs Pandoc. */
export function makePiecesTrip(tree) {
  const read = readLatexPieces(structuredClone(tree));
  return { 'pandoc': pandocVersion(), 'tree-sha256': exportTreeSha256(tree), ...piecesField('markdown', read), 'tree': read };
}

/** The tables whose export rows also run through the file their format's writer makes (interchange.md, "The guard"). */
export const WRITTEN_TABLES = Object.freeze(['latex', 'quarto']);

/** A row's example in its frame of a direction: a frame of the row's own file (an inherited row keeps the frames of the file it comes from). A function replacer, so that `$$` in an example stays. */
export function framedRowExample(table, direction, row, example = row.example) {
  const frames = (row.inherited ? INTERCHANGE[row.inherited] : table).frames;
  return frames[direction][row.frame].replace('{example}', () => example);
}

/** The key of a stored export round trip: of a row's example, or of the bare frame it stands in (`example` empty). */
export function exportTripKey(table, row, example) {
  return example === '' ? `${table.format} export frame ${row.inherited ?? table.format} ${row.frame}` : `${table.format} export ${row.id}`;
}

/**
 * The export round trips to store: `{ key, table, row, example }`, for each of the table's own export
 * rows (a row it inherits is run in the table it comes from: "`extends`"), for each table in
 * WRITTEN_TABLES, and for each bare frame those rows stand in (`example` empty), which the guard
 * compares a row's output with.
 */
export function exportTripJobs() {
  const jobs = new Map();
  for (const name of WRITTEN_TABLES) {
    const table = INTERCHANGE[name];
    for (const row of (table.export ?? []).filter((r) => !r.inherited)) {
      for (const example of [row.example, '']) {
        const key = exportTripKey(table, row, example);
        if (!jobs.has(key)) jobs.set(key, { key, table, row, example });
      }
    }
  }
  return [...jobs.values()];
}

/**
 * The tree the exporter gives for a framed example, run in `dir` beside the probe's picture (`elephant.png`)
 * and its library, as the guard runs an export row: `{ tree, library, reports, taken, error, probe }`.
 * Needs no Pandoc.
 */
export function exportedTree(table, text, dir) {
  writeFileSync(join(dir, 'elephant.png'), PROBE_PNG);
  const probe = join(dir, 'probe.emd');
  writeFileSync(probe, text);
  const reports = [];
  const taken = [];
  try {
    const { tree, library } = exportPandocTree(text, probe, { table: table.format, outDir: dir, onDropped: (m) => reports.push(m), onTaken: (node, t) => taken.push({ node, t }) });
    // The library's BibTeX file, beside the probe, as the command writes it beside its output.
    if (library !== null) writeFileSync(join(dir, 'probe.bib'), library);
    return { tree, library, reports, taken, error: null, probe };
  } catch (error) {
    return { tree: null, library: null, reports, taken, error, probe };
  }
}

/** The hash of a tree the exporter gave: what a stored round trip was made from. */
export const exportTreeSha256 = (tree) => textSha256(JSON.stringify(tree));

/**
 * A stored round trip of an exported tree, made now: the file Pandoc's writer makes of it, with the
 * options `enscribe export` gives, and the tree Pandoc's reader reads back from that file, with the
 * reader `enscribe import` picks for it. Needs Pandoc.
 */
export function makeExportTrip(table, tree) {
  const writer = PANDOC_WRITERS[table.format];
  const written = writePandoc(tree, writer.writer, { options: writerOptions(table.format, tree), onMessage: () => {} });
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-read-'));
  try {
    const file = join(dir, `probe.${writer.extension}`);
    writeFileSync(file, written);
    const reader = detectFormat(file);
    const table = tableFor(file);
    const read = runPandoc(file, reader, { table, onMessage: () => {} });
    return { 'pandoc': pandocVersion(), 'tree-sha256': exportTreeSha256(tree), 'from': reader, ...readerField(reader), ...macrosField(table, textUses(reader, written)), ...restatedField(restatedTextSha256(reader, written)), 'written': written, 'tree': read, ...piecesField(reader, read, table) };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main(args) {
  if (args.length === 1 && args[0] === '--rows') { makeRowTrees(); return; }
  const at = args.indexOf('--from');
  if (at >= 0 && !args[at + 1]) throw new Error('--from needs a Pandoc reader (e.g. markdown)');
  const from = at >= 0 ? args[at + 1] : undefined;
  const sources = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  const jobs = sources.length > 0
    ? sources.map((source) => ({ source, from: detectFormat(source, from) }))
    : [...storedTrees(), ...storedTrees(SAMPLES_DIR)].map((tree) => ({
      source: tree.slice(0, -TREE_SUFFIX.length),
      from: JSON.parse(readFileSync(tree, 'utf8')).from,
    }));
  for (const { source, from: reader } of jobs) {
    writeFileSync(source + TREE_SUFFIX, treeText(makeTree(source, reader)));
    console.log(`${source}${TREE_SUFFIX}  (pandoc ${pandocVersion()}, -f ${reader})`);
  }
  if (sources.length === 0) makeRowTrees();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`make-pandoc-trees: ${err?.message ?? err}`);
    process.exit(1);
  }
}
