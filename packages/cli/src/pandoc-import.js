// Pandoc bridge for `enscribe import` (LaTeX / Quarto / DOCX / …).
//
// Enscribe shells out to pandoc to read the input into pandoc's JSON AST, through the
// one call below (`runPandoc`: in the input's folder, under a time and a memory limit,
// #538), then `convertPandoc` maps that AST to an
// Enscribe mdast tree — the same shape the `jats-import` module produces, ready
// for the interpreter pipeline (→ HTML) or the canonical serializer (→ .emd).
//
// The converter targets the pandoc-types schema of pandoc 2.10+ (the
// TableHead/TableBody table model; the `Figure` block of pandoc 3.0+ is also
// handled). It runs WITHOUT --citeproc so `Cite` nodes keep their keys, which we
// map to `<cite @key>` and back with the document's .bib file as `<library>`.
//
// A file of a format with conventions of its own is read by that format's table, which extends the table
// of Pandoc's tree (notes/specs/interchange.md, "Which table reads a file"): Quarto's labels and
// cross-references; LaTeX's \label and \ref, its numbering by environment, its theorems and proofs.

import { pictureWidth } from '@enscribejs/enscribe/interpreter/lib/picture-width';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { writeFileGuarded, mkdirGuarded, mkdtempGuarded } from './lib/safe-write.js';
import { tmpdir } from 'node:os';
import yaml from 'js-yaml';
import { dirname, join, extname, basename, resolve, isAbsolute, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeTag, makeOpaqueTag } from '@enscribejs/enscribe/core/tag';
import { FILE_NOT_FOUND, FOLDER_NOT_FOUND } from '@enscribejs/enscribe/core/read-failure';
import { Refusal } from '@enscribejs/enscribe/core/refusal';
import { textOfLines } from '@enscribejs/enscribe/core/code-block-text';
import { cellLineOptions, optionName } from './cell-options.js';
import { VOCABULARY, idPrefixOf } from '@enscribejs/ehtml';
import { INTERCHANGE, loadRows, ENSCRIBE_SIDE, isMainRow, meetsSelector, namedRows, labelRules } from '@enscribejs/ehtml/interchange';
import { NAV_ITEM_TAGNAMES } from '@enscribejs/enscribe/interpreter/lib/section-kinds';
import { INLINE_TAGNAMES } from '@enscribejs/enscribe/interpreter/lib/content-model';
import { NUMBERED_TAGNAMES } from '@enscribejs/enscribe/interpreter/plugins/numbering';
import { STATEMENTS } from '@enscribejs/enscribe/interpreter/handlers/theorem';
import { getStructuredSpec } from '@enscribejs/enscribe/core/structured-elements';
import { LOCATOR_TERMS } from '@enscribejs/enscribe/interpreter/lib/cite-items';
import { inlineToCanonicalSource, kwargValue } from './serialize-canonical.js';
import { escapeHtml } from '@enscribejs/enscribe/core/escape-html'; // #263: shared 3-entity element-text escaper
import { starredMathEnvironment, MATH_ENVIRONMENTS as ENVIRONMENT_TABLE } from '@enscribejs/enscribe/core/math-environments';
import { definesBold, definitionsOf, latexSourceFacts, readInFiles, restateLatex, restatedFiles, theoremLines, usesOf, usesOfFile, writeCopies } from './latex-source.js';

// ─── pandoc invocation ──────────────────────────────────────────────────────

// Input extension → pandoc `--from` format. Override with the `from` option.
export const EXT_TO_FORMAT = {
  '.tex': 'latex', '.latex': 'latex',
  '.qmd': 'markdown', '.md': 'markdown', '.markdown': 'markdown', '.rmd': 'markdown',
  '.docx': 'docx', '.odt': 'odt', '.epub': 'epub',
  '.rst': 'rst', '.adoc': 'asciidoc', '.asciidoc': 'asciidoc',
  '.org': 'org', '.textile': 'textile', '.html': 'html', '.htm': 'html',
  '.ipynb': 'ipynb', '.typ': 'typst', '.rtf': 'rtf',
};

/**
 * The formats `enscribe export --to` offers, and the writer that writes each (#536; interchange.md,
 * "Export through Pandoc's tree"): Pandoc's writer, its options, the output's extension. The call's
 * arguments, as EXT_TO_FORMAT is the reader's; what a construct becomes is the table's.
 */
export const PANDOC_WRITERS = Object.freeze({
  quarto: Object.freeze({ writer: 'markdown', options: Object.freeze(['-s']), extension: 'qmd' }),
  // A document that cites: biblatex's citations, which Pandoc's LaTeX reader reads back. Their style is
  // the metadata's `biblio-style`, which LaTeX's table writes (its choice `citation-style`).
  latex: Object.freeze({ writer: 'latex', options: Object.freeze(['-s']), extension: 'tex', citations: Object.freeze(['--biblatex']) }),
});

/**
 * The limits every run of Pandoc is under, unless the caller gives others (`enscribe import
 * --pandoc-time <seconds> --pandoc-memory <size>`). The memory is Pandoc's heap, in the form
 * Pandoc's runtime reads (`+RTS -M2g`); its process holds about 1.4 times that when it stops.
 */
export const PANDOC_LIMITS = Object.freeze({ seconds: 120, memory: '2g' });

/**
 * How many different messages of Pandoc's are listed when its run did not finish (#538). A run that
 * finished imported a document, and its warnings are the account of what did not translate: all are
 * listed. A run that did not finish imported nothing; the author needs the one line that says why, and
 * enough of what Pandoc said before it to find the cause: the first this many, then how many more.
 */
export const UNFINISHED_MESSAGES_LISTED = 20;

/** The written form of each limit: whole seconds above zero, and a size as Pandoc's runtime reads it. */
const LIMIT_FORMS = Object.freeze({ seconds: /^[1-9]\d*$/, memory: /^[1-9]\d*[kKmMgG]$/ });

/**
 * The longest time limit, in seconds: one day (#932). Node holds a whole number exactly only up to
 * 2**53 - 1 (16 digits), and writes one from 1e21 on as `1e+21`; with no longest value, a flag could
 * be read as another limit than the author wrote, and from 1e21 on the call refused what the flag took.
 * A day is far more than any document needs.
 */
export const LONGEST_TIME_LIMIT = 86400;

/**
 * Whether `v`, a flag's text or a number, is a time limit the call takes: whole seconds from 1 to
 * LONGEST_TIME_LIMIT. The one check of it: the call below and the CLI's flag both use it (#932).
 */
export function isTimeLimit(v) {
  return LIMIT_FORMS.seconds.test(String(v)) && Number(v) <= LONGEST_TIME_LIMIT;
}

/** Whether `v` is a memory limit the call takes: a size as Pandoc's runtime reads it (`512m`, `4g`). */
export function isMemoryLimit(v) {
  return LIMIT_FORMS.memory.test(String(v));
}

/** Pandoc's tree of a long document is large; Node's own default for captured output is 1 MB. */
const MAX_OUTPUT = 256 * 1024 * 1024;

/** The status GHC's runtime exits with when Pandoc's heap reaches its limit (`+RTS -M`). */
const EXIT_HEAP_EXHAUSTED = 251;

/**
 * THE one place in the repository that starts Pandoc (#538; interchange.md, "The call to Pandoc").
 * Every run is bounded twice:
 *   - memory: the limit goes to Pandoc's own runtime on its command line. Never through GHCRTS: a
 *     Pandoc built without runtime options ignores GHCRTS with a warning and reads on with no limit,
 *     but refuses `+RTS -M` and stops, so on the command line the call fails closed;
 *   - time: Node ends Pandoc with SIGKILL at the limit, and returns only once it has exited.
 * stdin is closed, so Pandoc never waits on a terminal. stdout and stderr are captured: nothing
 * Pandoc says reaches the terminal except through the caller.
 */
function startPandoc(args, { cwd, limits, input, env }) {
  // A limit that is not one of its forms could leave Pandoc unbounded (Node reads a timeout of 0 as
  // none), so it is refused here, before Pandoc starts. The CLI reads its flags with the same checks.
  if (!isTimeLimit(limits?.seconds) || !isMemoryLimit(limits?.memory)) {
    throw new TypeError(`Pandoc's limits must be whole seconds from 1 to ${LONGEST_TIME_LIMIT} and a size such as 2g (got ${JSON.stringify(limits)})`);
  }
  return spawnSync('pandoc', ['+RTS', `-M${limits.memory}`, '-RTS', ...args], {
    cwd,
    encoding: 'utf8',
    // A read closes stdin; a write gives Pandoc its tree there, then the end of it (#536).
    stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    input,
    ...(env ? { env: { ...process.env, ...env } } : {}),
    timeout: limits.seconds * 1000,
    killSignal: 'SIGKILL',
    maxBuffer: MAX_OUTPUT,
  });
}

/** How a run that did not succeed ended (`{ ending, limit? }`), or null when it succeeded. */
function endingOf(run) {
  if (run.error?.code === 'ETIMEDOUT') return { ending: 'limit', limit: 'time' };
  if (run.status === EXIT_HEAP_EXHAUSTED) return { ending: 'limit', limit: 'memory' };
  if (run.error || run.status !== 0) return { ending: 'stopped' };
  return null;
}

// Pandoc prints each of its messages as one stderr line, `[WARNING] <text>` (the level in brackets).
const MESSAGE_LINE = /^\[([A-Z]+)\] (.*)$/;

// When Pandoc's heap reaches its limit, GHC's runtime writes its own lines, which begin with the
// program's name: `pandoc`, as the one place starts it.
const HEAP_EXHAUSTED = 'pandoc: Heap exhausted;';

/**
 * Pandoc's stderr, read: its messages, and (when the run failed) its error on one line. Pandoc prints
 * its error last, with no level in brackets: it starts at the first line that is neither a message nor
 * indented, and the rest of stderr is the error. Until then, an indented line continues the message
 * above it (Pandoc indents a warning's later lines), on a failed run as on one that finished; on a run
 * that finished, any line with no level continues the message above it. Under a parser error Pandoc
 * copies the source line (which may be blank) and points at the column with a caret; its first line
 * already names the line and column, so those two are left out.
 *
 * A message is `{ level, text, count }`: the same message said again is one message with a count, in
 * the order of its first appearance, because a looping input can repeat one warning without end.
 * Pandoc ends every line it writes, so a last line with no line ending was cut by a kill, and is dropped,
 * whatever the ending. On a memory ending the runtime's own text can land on the line Pandoc was cut in
 * the middle of: what stands before it on that line is the cut line, and is dropped.
 * On a run that finished, every different message is listed; on one that did not, the first
 * UNFINISHED_MESSAGES_LISTED, then one message saying how many more (an include whose file name grows
 * each turn makes Pandoc warn with a new text every time).
 */
function readStderr(stderr, end) {
  let text = String(stderr ?? '');
  if (end?.limit === 'memory') {
    const at = text.lastIndexOf(HEAP_EXHAUSTED);
    if (at > 0) text = text.slice(0, text.lastIndexOf('\n', at - 1) + 1) + text.slice(at);
  }
  const lines = text.split(/\r?\n/);
  if (!text.endsWith('\n')) lines.pop();
  const messages = [];
  const seen = new Map();
  let said = null; // the message being read: its continuation lines may follow
  const keep = () => {
    if (!said) return;
    const key = `${said.level} ${said.text}`;
    const known = seen.get(key);
    if (known) known.count += 1;
    else { said.count = 1; seen.set(key, said); messages.push(said); }
    said = null;
  };
  const error = [];
  for (const line of lines) {
    if (error.length > 0) { error.push(line.trim()); continue; } // Pandoc's error has started: the rest is it
    const m = MESSAGE_LINE.exec(line);
    if (m) { keep(); said = { level: m[1], text: m[2] }; }
    else if (line.trim() === '') continue;
    else if (said && (!end || /^\s/.test(line))) said.text += ` ${line.trim()}`;
    else if (end) error.push(line.trim());
    else said = { level: 'WARNING', text: line.trim() };
  }
  keep();
  const unlisted = end ? messages.length - UNFINISHED_MESSAGES_LISTED : 0;
  if (unlisted > 0) {
    messages.length = UNFINISHED_MESSAGES_LISTED;
    messages.push({ level: 'WARNING', text: `${unlisted.toLocaleString('en-US')} more different warning${unlisted === 1 ? '' : 's'}, not listed`, count: 1 });
  }
  while (error.length > 0 && error[error.length - 1] === '') error.pop();
  if (error.length >= 2 && error[error.length - 1] === '^') error.splice(-2);
  return { messages, error: error.filter((line) => line !== '').join(' ').replace(/\.$/, '') };
}

/** Why a failed run stopped, in Pandoc's words when it gave any. */
function reasonOf(run, error) {
  return error || run.error?.code || (run.signal ? `it was ended by ${run.signal}` : `exit status ${run.status}`);
}

/**
 * Pandoc stopped, or did not finish. `ending` is 'stopped' or 'limit'; `limit` is 'time' or
 * 'memory'. The message is the one line `enscribe import` prints (interchange.md states it).
 */
export class PandocError extends Refusal {
  constructor(message, { ending, limit }) {
    super(message);
    this.name = 'PandocError';
    this.ending = ending;
    if (limit) this.limit = limit;
  }
}

const LIMIT_ADVICE = 'Pandoc reads some inputs without end; in LaTeX, a macro that names itself after \\@ifnextchar is one. Simplify such a definition, or raise the limit.';

/** The one line for a read that did not succeed. */
function readFailure(input, end, reason, limits) {
  if (end.limit === 'memory') return `Pandoc did not finish reading ${input}: it reached its memory limit (--pandoc-memory ${limits.memory}) and was stopped. ${LIMIT_ADVICE}`;
  if (end.limit === 'time') return `Pandoc did not finish reading ${input}: it ran for its time limit (--pandoc-time ${limits.seconds}) and was stopped. ${LIMIT_ADVICE}`;
  return `Pandoc could not read ${input}: ${reason}. Change the source there, or try a newer Pandoc.`;
}

/**
 * The end of the line for a read of LaTeX that did not succeed: the files read in, where the fault can stand too, since
 * Pandoc often notices one (a brace left open) long after it. They are those of the file Pandoc names, and all of them
 * when it names the main file or none. Empty with none.
 */
function alsoReadIn(inputPath, error) {
  const files = readInFiles(inputPath);
  const named = files.find((file) => error.startsWith(`Error at "${file.name}"`));
  const its = named ? readInFiles(inputPath, named.text) : files;
  return its.length ? ` The fault can also stand in a file that is read in: ${its.map((file) => file.name).join(', ')}.` : '';
}

/** The one line for a write that did not succeed (#536). */
function writeFailure(label, end, reason, limits) {
  if (end.limit === 'memory') return `Pandoc did not finish writing ${label}: it reached its memory limit (--pandoc-memory ${limits.memory}) and was stopped. Raise the limit.`;
  if (end.limit === 'time') return `Pandoc did not finish writing ${label}: it ran for its time limit (--pandoc-time ${limits.seconds}) and was stopped. Raise the limit.`;
  return `Pandoc could not write ${label}: ${reason}.`;
}

/** A message of Pandoc's as an author reads it: its text once, and how many times when more than once. */
export function pandocSaid({ text, count }) {
  return count > 1 ? `${text} (${count.toLocaleString('en-US')} times)` : text;
}

// A caller with no sink for Pandoc's messages (make-pandoc-trees.mjs) still sees them.
const messagesToConsole = (message) => console.warn(`[pandoc-import] Pandoc ${message.level.toLowerCase()}: ${pandocSaid(message)}`);

/**
 * The version of the Pandoc on PATH (`3.10`), or null when there is none. Read through the one
 * place, under the same limits, so a check on the version has nothing else to call.
 */
export function pandocVersion(limits = PANDOC_LIMITS) {
  const run = startPandoc(['--version'], { limits });
  if (run.error?.code === 'ENOENT') return null;
  const end = endingOf(run);
  if (end) throw new PandocError(`Pandoc did not report its version: ${reasonOf(run, readStderr(run.stderr, end).error)}`, end);
  return run.stdout.split('\n')[0].split(' ')[1];
}

/**
 * The oldest Pandoc the project reads and writes with: one minimum for every format, import and export,
 * stated once, beside the one place that starts Pandoc (interchange.md, "The Pandoc it needs"). Pandoc
 * 3.10 hands over what the tables read: a LaTeX display's environment (from 3.8), a table's label on
 * the table (from 3.10).
 */
export const PANDOC_MINIMUM = '3.10';

/** Whether Pandoc version `a` (`3.6.3`) is older than `b` (`3.10`), part by part, as numbers. */
export function olderPandoc(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i] ?? 0, y[i] ?? 0];
    if (p !== q) return p < q;
  }
  return false;
}

/** The Pandoc found is older than the project needs. The message is the one line the CLI prints. */
export class PandocVersionError extends Refusal {
  constructor(found) {
    super(`Pandoc ${found} was found; Enscribe needs Pandoc ${PANDOC_MINIMUM} or later. Install it from https://pandoc.org/installing.html`);
    this.name = 'PandocVersionError';
    this.found = found;
  }
}

// The Pandoc found on each PATH that has been checked in this process, so a run reads the version once.
const _minimumChecked = new Map();

/**
 * Before a read or a write: the Pandoc on PATH is the project's minimum or newer. Its version is read
 * through the one place, once for a PATH. Throws PandocMissingError when there is none, and
 * PandocVersionError when it is older. A command that does work before it calls Pandoc (the export maps
 * the document first) calls it first itself, so the run stops before anything is done.
 *
 * @param {'import' | 'export'} what
 */
export function requirePandocMinimum(limits = PANDOC_LIMITS, what = 'import') {
  const key = process.env.PATH ?? '';
  if (_minimumChecked.has(key)) return;
  const found = pandocVersion(limits);
  if (found === null) throw new PandocMissingError(what);
  if (olderPandoc(found, PANDOC_MINIMUM)) throw new PandocVersionError(found);
  _minimumChecked.set(key, found);
}

/** True when Pandoc is on PATH. */
export function hasPandoc() {
  return pandocVersion() !== null;
}

export class PandocMissingError extends Refusal {
  /** @param {'import' | 'export'} [what] - what needed Pandoc: an import (a read) or an export (a write) */
  constructor(what = 'import') {
    super(
      `pandoc is required for LaTeX / Quarto / DOCX ${what}. ` +
        'Install it from https://pandoc.org/installing.html',
    );
    this.name = 'PandocMissingError';
    this.pandocMissing = true;
  }
}

/**
 * The formats with a disposition table of their own, by extension: a file of one is read by that table,
 * with the reader the table names (notes/specs/interchange.md, "Which table reads a file"). Quarto and R
 * Markdown (#187), LaTeX (#188), Word (#677). Pandoc reads an R Markdown chunk whose header is braced (```{r}) as inline code, not a
 * code block: slice 7's pre-pass is its.
 */
export const EXT_TO_TABLE = { '.qmd': 'quarto', '.rmd': 'rmarkdown', '.tex': 'latex', '.latex': 'latex', '.docx': 'word' };

/**
 * What a format named by hand (`--from`) is read by, `{ table, reader }` ("Which table reads a file"): a format
 * with a table of its own, named by Pandoc's name for what the table reads (`docx`) or by the table's own
 * (`quarto`), is that table's; any other name is a reader, read by the table of Pandoc's tree. Extensions are
 * read exactly as typed; a table's own name that Pandoc does not know stands for its reader. In capitals or not,
 * as Pandoc reads a name, and as a file's ending is read.
 */
function formatNamed(typed) {
  const [, name, extensions] = /^(\w+)((?:[+-]\w+)*)$/.exec(typed) ?? [];
  const own = Object.values(INTERCHANGE).filter((t) => t.reader);
  const read = own.find((t) => readerName(t.reader) === name?.toLowerCase());
  const table = read ?? own.find((t) => t.format === name?.toLowerCase());
  if (!table) return { table: 'pandoc', reader: typed };
  return { table: table.format, reader: !extensions ? table.reader : read ? typed : table.reader + extensions };
}

/** The table that reads an input: that of the format named by hand (`--from`), else its ending's, else the table of Pandoc's tree. */
export function tableFor(inputPath, from) {
  return from ? formatNamed(from).table : EXT_TO_TABLE[extname(inputPath).toLowerCase()] ?? 'pandoc';
}

/** The reader Pandoc reads an input with: that of the format named by hand (`--from`), else its table's, else its ending's. */
export function detectFormat(inputPath, from) {
  if (from) return formatNamed(from).reader;
  const ext = extname(inputPath).toLowerCase();
  const fmt = INTERCHANGE[EXT_TO_TABLE[ext]]?.reader ?? EXT_TO_FORMAT[ext];
  if (!fmt) {
    throw new Refusal(
      `cannot detect the input format from extension '${ext || '(none)'}'. ` +
        'Pass --from <format> (e.g. latex, markdown, docx, rst).',
    );
  }
  return fmt;
}

// Pandoc's rule for a custom reader: a reader whose name, before any `+ext` / `-ext` modifiers, ends
// in `.lua` is the path of a Lua script, looked for from Pandoc's working folder, then in the
// `custom/` folder of Pandoc's data folder.
const CUSTOM_READER = /^(.+\.lua)((?:[+-][A-Za-z0-9_]+)*)$/;

/** The folder of the readers the importer ships (interchange.md, "A reader the importer ships"). */
const SHIPPED_READERS = join(dirname(fileURLToPath(import.meta.url)), 'readers');

/**
 * The file of a reader the importer ships, for a custom reader named by a file name alone
 * (`quarto.lua-smart`, the Quarto table's), or null. A name with a folder (`./quarto.lua`) is the
 * caller's, as any other custom reader is (readerFromCaller). So a table names its reader by a name
 * that holds on every machine, and a stored tree records that name.
 */
export function shippedReader(fromFormat) {
  const m = CUSTOM_READER.exec(fromFormat);
  if (!m || m[1] !== basename(m[1])) return null;
  const file = join(SHIPPED_READERS, m[1]);
  return existsSync(file) ? file : null;
}

/**
 * The reader as the caller meant it, for Pandoc running in `folder` (the input's). A reader the
 * importer ships, named by its file name alone, is its file (shippedReader). A custom reader's
 * relative path that is found from the caller's folder is given to Pandoc relative to `folder`,
 * computed between real folders so that a symlinked folder still resolves; the reader keeps the file
 * name it was given, so a link named `x.lua` stays a reader by Pandoc's rule. One not found from the
 * caller's folder is passed as given, so that Pandoc's own lookup still applies (from its working
 * folder, the input's, then in its data folder).
 */
function readerFromCaller(fromFormat, folder) {
  const m = CUSTOM_READER.exec(fromFormat);
  if (!m) return fromFormat;
  const shipped = shippedReader(fromFormat);
  if (shipped) return shipped + m[2];
  if (isAbsolute(m[1]) || !existsSync(m[1])) return fromFormat;
  return relative(realpathSync(folder), join(realpathSync(dirname(resolve(m[1]))), basename(m[1]))) + m[2];
}

/** The file of the custom reader that read the input, as Pandoc was given it in `folder` (readerFromCaller), or null. */
function readerFileOf(fromFormat, folder) {
  const m = CUSTOM_READER.exec(fromFormat);
  if (!m) return null;
  const given = readerFromCaller(fromFormat, folder);
  return given.slice(0, given.length - m[2].length);
}

/**
 * The options a reader hands on in the tree it returns (`enscribe-reader-options`, the Quarto reader's; "Markdown
 * written in an attribute"), taken out of the metadata, which they are not part of: their text, or null.
 */
function takeReaderOptions(tree) {
  const entry = tree.meta?.['enscribe-reader-options'];
  if (entry === undefined) return null;
  delete tree.meta['enscribe-reader-options'];
  return entry.t === 'MetaString' ? entry.c : null;
}

/**
 * The macro file of a table for a document ("The macro file", notes/specs/interchange.md): its rows' `macro` lines, in
 * the order of its rows, one to a line; '' for a table with none. A line whose row has `macro-for` is given only where
 * the document uses that package or class (`uses`, the files LaTeX loads: `RJournal.sty`; condition 3, #908). The
 * compiler holds each line to its row (check 14).
 */
export function macroFileText(table, uses = NOTHING_USED) {
  const lines = (INTERCHANGE[table]?.import ?? []).filter((r) => r.macro !== undefined && (r['macro-for'] === undefined || uses.has(r['macro-for']))).map((r) => r.macro);
  return lines.length ? `${lines.join('\n')}\n` : '';
}
const NOTHING_USED = new Set();
/** Whether a table has a macro file at all: a span of the reserved prefix in a file it reads is then a mark (isMark). */
const hasMarks = (table) => (INTERCHANGE[table]?.import ?? []).some((r) => r.macro !== undefined);
/**
 * The packages and classes a source uses, whose lines of the macro file it is read with (#908; condition 3): a LaTeX
 * file's, what it and the files it reads in load (latex-source.js, `usesOf`); a file of another format, none here (its
 * LaTeX pieces take its output formats', `outputUses`).
 */
export function sourceUses(inputPath, fromFormat) {
  return readerName(fromFormat) === 'latex' ? usesOfFile(inputPath) : NOTHING_USED;
}
/**
 * The packages and classes a file of another format uses by its output formats (#908; "The R Markdown table",
 * `output-packages`): every format its `output` entry names (the keys of a map, or one name), by the table's map.
 */
function outputUses(meta, table) {
  const of = INTERCHANGE[table]?.['output-packages'] ?? {};
  return new Set(outputFormats(meta?.output).flatMap((f) => of[f] ?? []));
}
/** The TeX of a document's header (`header-includes`), each piece as written. */
const headerTex = (meta) => [...pandocNodes({ meta: { 'header-includes': meta?.['header-includes'] ?? { t: 'MetaList', c: [] } } })]
  .filter(({ node }) => isTeX(node)).map(({ node }) => node.c[1]);
/**
 * The packages and classes the LaTeX written in a file of another format is read with (#908; "The macro file", condition
 * 3): those its output formats use (outputUses), and those its header loads (`header-includes: \usepackage{RJournal}`).
 */
export function piecesUses(meta, table) {
  return new Set([...outputUses(meta, table), ...usesOf(headerTex(meta).join('\n'))]);
}

/** The kinds of node a table has rows for: an entry of Pandoc's log of one of these types is read by its row. */
const rowKindsOf = (table) => new Set((INTERCHANGE[table]?.import ?? []).map((r) => r.selectors.from.name));

/** Pandoc's log, as `--log` wrote it: its entries, each text of theirs through `asTheirs`, or none where it wrote no file. */
function readLog(file, asTheirs = (text) => text) {
  if (!existsSync(file)) return [];
  const entries = JSON.parse(readFileSync(file, 'utf8'), (key, value) => (typeof value === 'string' ? asTheirs(value) : value));
  return Array.isArray(entries) ? entries : [];
}

/**
 * Read `inputPath` with Pandoc's reader `fromFormat`, and return Pandoc's tree (its JSON AST), with
 * Pandoc's log beside its blocks, as its `log` ("Pandoc's log", notes/specs/interchange.md).
 *
 * `table` is the table that reads the file: its macro file is given to Pandoc before the input, from a
 * folder of its own, which the log is written to too and which is removed when Pandoc ends; and a
 * message that is an entry of the log of a type the table has rows for is not handed out, since its row
 * says it.
 *
 * A LaTeX file is read first by the importer (latex-source.js): where it, or a file it reads in, holds a form Pandoc
 * misreads, Pandoc is given a copy with the form restated, from the folder of the call's own, and each such form is
 * an entry of the log, `Restated` ("Restated forms"). `restate: false` gives Pandoc the files as they are, for the
 * test that finds when Pandoc has learnt a form.
 *
 * Pandoc runs in the input's folder, as LaTeX does, so `\input`, `\include` and a local `.sty`
 * resolve as the author's LaTeX resolves them; the file is named after `--`, so a name that starts
 * with `-` is never read as an option. A path the caller gives keeps the caller's meaning: the input's,
 * and a custom reader's (readerFromCaller). Pandoc's words name files by the paths Pandoc opened. Each
 * message Pandoc gives goes to `onMessage({ level, text, count })` (`pandocSaid` words it), however the
 * run ends.
 *
 * Throws PandocMissingError when there is no Pandoc (known from this run's own failure to start), and
 * PandocError when Pandoc stopped (`ending: 'stopped'`) or reached a limit (`ending: 'limit'`).
 */
export function runPandoc(inputPath, fromFormat, { table = null, limits = PANDOC_LIMITS, onMessage = messagesToConsole, restate = true } = {}) {
  requirePandocMinimum(limits, 'import');
  const folder = dirname(resolve(inputPath));
  const own = mkdtempGuarded(join(tmpdir(), 'enscribe-pandoc-'));
  try {
    const logFile = join(own, 'log.json');
    const restated = restate && readerName(fromFormat) === 'latex' ? restatedFiles(inputPath) : null;
    // The packages and classes whose lines of the macro file the document is given, each met first as an empty file.
    const uses = sourceUses(inputPath, fromFormat);
    const bindings = (INTERCHANGE[table]?.import ?? []).map((r) => r['macro-for']).filter((f, i, all) => f !== undefined && uses.has(f) && all.indexOf(f) === i);
    const copies = restated || bindings.length ? writeCopies(restated ?? { main: null, readIn: [] }, own, folder, bindings) : { main: null, env: {} };
    // Pandoc names the main file's copy by its path: the author's file, in its folder, is named as it would be.
    const asTheirs = (text) => (copies.main ? text.replaceAll(join(dirname(copies.main), sep), '') : text);
    const files = [copies.main ?? basename(inputPath)];
    const macros = macroFileText(table, uses);
    if (macros) {
      const macroFile = join(own, 'enscribe-macros.tex');
      writeFileGuarded(macroFile, macros);
      files.unshift(macroFile);
    }
    // A file that holds its pictures inside: the filter writes each into a folder of the call's own ("The call to Pandoc").
    const media = HOLDS_PICTURES_INSIDE.has(readerName(fromFormat)) ? join(own, 'media') : null;
    if (media) mkdirGuarded(media);
    // A Word file: a second filter writes what Pandoc's reader leaves out and does not log, as entries of a log of its own.
    // The Quarto reader writes there the passages for another output it leaves out ("What the Quarto reader leaves out").
    const leftOut = readsWord(fromFormat) || readsQuarto(fromFormat) ? join(own, 'left-out.json') : null;
    const filters = [...(media ? [`--lua-filter=${MEDIA_FILTER}`] : []), ...(readsWord(fromFormat) ? [`--lua-filter=${LEFT_OUT_FILTER}`] : [])];
    // A document of a Quarto project: what the project's files give it, which the reader merges with the document's own
    // metadata as soon as it has read it ("A project's metadata"; #906). Named for every Quarto read, empty for none.
    const project = projectOfRead(inputPath, fromFormat);
    const projectText = projectMetadataText(project);
    const projectFile = projectText === null ? '' : projectMetadataFile(projectText, own);
    const run = startPandoc(['-f', readerFromCaller(fromFormat, folder), '-t', 'json', `--log=${logFile}`, ...filters, '--', ...files],
      { cwd: folder, limits, env: { ...copies.env, ...(media ? { ENSCRIBE_MEDIA: media } : {}), ...(leftOut ? { ENSCRIBE_LEFT_OUT: leftOut } : {}),
        ...(readsQuarto(fromFormat) ? { ENSCRIBE_QUARTO_PROJECT: projectFile } : {}) } });
    if (run.error?.code === 'ENOENT') throw new PandocMissingError();
    const end = endingOf(run);
    // A run that did not finish imported nothing: no log is read, and every message is handed out.
    const log = end ? [] : [...readLog(logFile, asTheirs), ...(leftOut ? readLog(leftOut) : []), ...(restated?.entries ?? [])];
    const read = rowKindsOf(table);
    const saidByRows = new Set(log.filter((e) => read.has(e.type)).map((e) => e.pretty));
    const { messages, error } = readStderr(asTheirs(run.stderr), end);
    for (const message of messages) if (!saidByRows.has(message.text)) onMessage(message);
    if (end) throw new PandocError(readFailure(inputPath, end, reasonOf(run, error), limits) + (restated ? alsoReadIn(inputPath, error) : ''), end);
    let tree = JSON.parse(run.stdout);
    tree.log = log;
    if (project?.unread.length) onMessage(projectUnread(project));
    // The options the Quarto reader was given for the file, which it hands on ("Markdown written in an attribute").
    const readerOptions = takeReaderOptions(tree);
    // The LaTeX written in a file of another format, read as LaTeX, and the Markdown written in an attribute, read as
    // Quarto reads it: one second call for both ("LaTeX written in Markdown", "Markdown written in an attribute").
    if (readerName(fromFormat) !== 'latex') tree = withPiecesRead(tree, { inputPath, folder, own, limits, onMessage, table, readerOptions, readerFile: readerFileOf(fromFormat, folder) });
    // Beside the tree, the pictures the file holds inside: each its path in the file and its bytes.
    if (media) tree.media = filesUnder(media).map((path) => ({ path, bytes: readFileSync(join(media, path)) }));
    return tree;
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

// ─── LaTeX written in Markdown ("LaTeX written in Markdown", notes/specs/interchange.md; #741) ───────────

/** The filter of the second call, which reads each piece of LaTeX a tree holds (latex-pieces.lua). */
export const PIECES_FILTER = fileURLToPath(new URL('./latex-pieces.lua', import.meta.url));
/** The class of the root of a piece's own tree: a block, or a span for a piece in a sentence. */
export const PIECE = 'enscribe-latex';

// ─── Markdown written in an attribute ("Markdown written in an attribute", notes/specs/interchange.md; #828) ────────

/** The filter of the second call that reads each Markdown text by the Quarto reader (markdown-pieces.lua). */
export const MARKDOWN_FILTER = fileURLToPath(new URL('./markdown-pieces.lua', import.meta.url));
/** The class of the block that holds a Markdown text for the second call to read. */
const MARKDOWN_PIECE = 'enscribe-markdown';
/**
 * The texts Quarto reads as Markdown, with its own reader of the whole document (`string_to_quarto_ast_inlines`, Quarto
 * 1.11.9): a block's or a code block's attributes, and a cell's options by knitr's names ("Code cells"), in its option
 * lines or its header. Every one is read, words only too: nothing guesses from its signs. One list, beside the call, for
 * the reader the Quarto and R Markdown tables name (a table's own fields are not inherited).
 */
export const MARKDOWN_TEXTS = {
  attributes: ['title', 'name', 'fig-cap', 'tbl-cap', 'lst-cap'],
  cellOptions: ['fig.cap', 'tbl.cap', 'lst.cap'],
};
const isCell = (n) => n?.t === 'CodeBlock' && classesOf(n).includes('cell');
/** Each Markdown text of a tree, once, in the order of the document: its blocks' attributes, and its cells' captions. */
function markdownTextsOf(tree) {
  const texts = new Set();
  for (const { node } of pandocNodes({ blocks: tree.blocks ?? [] })) {
    if (node?.t !== 'Div' && node?.t !== 'CodeBlock') continue;
    for (const [key, value] of kvs(node)) if (MARKDOWN_TEXTS.attributes.includes(key) && value !== '') texts.add(value);
    if (!isCell(node)) continue;
    const cell = cellOptions(node);
    for (const name of MARKDOWN_TEXTS.cellOptions) {
      const text = optionText(cell, name);
      if (text) texts.add(text);
    }
  }
  return [...texts];
}
/**
 * Pandoc's tree's Markdown text, read as Quarto reads it, where the second call read it (`markdown`, beside the tree);
 * else its words, as typed.
 */
const readMarkdown = (text) => (_ast?.markdown && Object.hasOwn(_ast.markdown, text) ? _ast.markdown[text] : [{ t: 'Str', c: text }]);
/**
 * The entries of the log for a tree's cells, each cell found in the author's file by its code (`placesOf`): for a cell
 * whose option lines YAML cannot read ("Code cells"), what YAML said, at the line it names; and, for a table that reads
 * them (`table`, by its name), for each cell the table's figure rows make a figure of whose caption is R code ("A caption
 * written as R code"; #883, #888), the cell's label, at the line its caption is written on: its header's, the line
 * before its code, or its option line's.
 */
function cellEntries(tree, placesOf, table) {
  const read = rowKindsOf(table);
  const cells = [...pandocNodes({ blocks: tree.blocks ?? [] })].map(({ node }) => node).filter(isCell);
  const placeOf = placesOf(cells.map((n) => n.c[1]));
  const entries = [];
  for (const n of cells) {
    const where = placeOf(n.c[1]);
    const { unread } = cellLineOptions(classesOf(n)[0] ?? '', n.c[1]);
    if (unread) entries.push({ type: 'QuartoCellOptionsUnread', contents: unread.reason, ...(where.line === undefined ? {} : { line: where.line + unread.line }) });
    if (!read.has('CellCaptionCode') || !chunkMakesFigure(n, PANDOC_TABLES[table])) continue;
    const cell = cellOptions(n);
    const code = captionCode(cell);
    if (code === null) continue;
    // The option's line is not known where the option lines are one map in braces: then the chunk is named with no line.
    const at = code === 'header' ? -1 : cell.lines.linesOf.get('fig.cap')?.[0];
    const line = where.line === undefined || at === undefined ? undefined : where.line + at;
    entries.push({ type: 'CellCaptionCode', ...(cell.label ? { contents: cell.label } : {}), ...(line === undefined ? {} : { line }) });
  }
  return entries;
}
const isTeX = (n) => (n?.t === 'RawBlock' || n?.t === 'RawInline') && (n.c[0] === 'tex' || n.c[0] === 'latex');
export const isPiece = (n) => (n?.t === 'Div' || n?.t === 'Span') && n.c[0][1].includes(PIECE);
/** Whether a tree of another format than LaTeX's holds a piece of LaTeX, read or not: its second call ran. */
export const holdsLatexPieces = (tree) => [...pandocNodes({ blocks: tree?.blocks })].some(({ node }) => isTeX(node) || isPiece(node));

/**
 * Each piece of LaTeX under a list of a tree's body, read (its root) or not (a raw node), in the order of the document:
 * `{ list, i, node }`, where the list is the tree's own, so a piece can be put in its place. A piece is not walked into.
 */
function* piecesUnder(list) {
  for (const [i, node] of list.entries()) {
    if (isTeX(node) || isPiece(node)) yield { list, i, node };
    else for (const [, inner] of (node && PANDOC_CONTENT[node.t]?.(node.c)) ?? []) yield* piecesUnder(inner);
  }
}

/** bookdown's label in R Markdown, `(\#eq:x)`, as bookdown writes it in LaTeX: `\label{eq:x}` ("The R Markdown table"). */
const asBookdownWritesIt = (tex) => tex.replace(BOOKDOWN_LABEL, '\\label{$1}');

/**
 * A tree of another format than LaTeX's with each piece of LaTeX of its body read ("LaTeX written in Markdown"), and,
 * in a file the Quarto reader read, the Markdown it writes in an attribute read as Quarto reads it ("Markdown written in
 * an attribute"): one second call to Pandoc for both, made when the tree holds either.
 *
 * Each piece of LaTeX, restated (latex-source.js), stands in the root of a tree of its own (`PIECE`), read with the LaTeX
 * table's macro file and the LaTeX of the document's header before it. A piece that cannot be read stays the raw node it
 * was. What a piece's reading said (its messages, the forms restated in it, its comments) joins the tree's log, at the
 * author's lines, as entries the LaTeX table reads (`table: 'latex'`).
 *
 * Each Markdown text (`markdownTextsOf`) is read by the Quarto reader (`readerFile`), with the options it handed on
 * (`readerOptions`): what it reads as is kept beside the tree, text by text (`markdown`). A cell's option lines that
 * YAML cannot read join the log, at their lines. The tree as it was where it holds neither.
 */
function withPiecesRead(tree, { inputPath, folder, own, limits, onMessage, table, readerOptions = null, readerFile = null }) {
  // Where a text begins in the author's file, found by the text: where the file holds it as often as the document has
  // such texts, the k-th of them at the k-th place; else it is named with no line.
  let source = '';
  try { source = readFileSync(inputPath, 'utf8').replace(/\r\n?/g, '\n'); } catch { /* named with no line */ }
  const placesOf = (texts) => {
    const places = new Map();
    for (const text of texts) {
      if (places.has(text)) { places.get(text).pieces += 1; continue; }
      const at = [];
      for (let k = source.indexOf(text); k >= 0 && text; k = source.indexOf(text, k + 1)) at.push(k);
      places.set(text, { at, pieces: 1, next: 0 });
    }
    return (text) => {
      const p = places.get(text);
      const k = p.at.length === p.pieces ? p.at[p.next++] : undefined;
      return k === undefined ? {} : { line: source.slice(0, k).split('\n').length, column: k - source.lastIndexOf('\n', k - 1) };
    };
  };
  // Of a file the Quarto reader read (it hands on its options): the Markdown written in its attributes, and its cells'
  // option lines that YAML cannot read, each said at its line ("Code cells").
  const quarto = readerOptions !== null && readerFile !== null;
  if (quarto) tree.log = [...(tree.log ?? []), ...cellEntries(tree, placesOf, table)];
  // The call loads the reader by its path, from the input's folder; one Pandoc found only in its own data folder it cannot
  // load: its texts keep their words, said once, and the LaTeX is read all the same.
  const loadable = quarto && existsSync(isAbsolute(readerFile) ? readerFile : join(folder, readerFile));
  const markdown = loadable ? markdownTextsOf(tree) : [];
  if (quarto && !loadable && markdownTextsOf(tree).length) {
    onMessage({ level: 'WARNING', text: `The captions and titles written in attributes were not read as Markdown: the reader \`${readerFile}\` was not found by its path; each keeps its words as typed`, count: 1 });
  }
  // A piece that holds an expression knitr or Jupyter runs first (`r n`) is LaTeX only once that run has replaced it,
  // which the import does not make: it stays the marker it was.
  const knitted = table === 'quarto' || table === 'rmarkdown';
  const found = [...piecesUnder(tree.blocks ?? [])]
    .filter(({ node }) => !(knitted && [...node.c[1].matchAll(/`([^`\n]+)`/g)].some((m) => isExpression(m[1]))));
  if (!found.length && !markdown.length) return tree;
  let pieces = [];
  let copies = { entries: [] };
  let lines = 0;
  const env = {};
  if (found.length) {
    const placeOf = placesOf(found.map(({ node }) => node.c[1]));
    // The files the pieces read in, given as from a `.tex`: each restated, in a folder of the call's met first.
    const text = found.map(({ node }) => node.c[1]).join('\n');
    const files = readInFiles(inputPath, text);
    copies = restatedFiles(inputPath, text, headerTex(tree.meta));
    const ownBold = definesBold([text, ...files.map((f) => f.text), ...headerTex(tree.meta)]);
    Object.assign(env, writeCopies(copies, own, folder).env);
    // Each piece, restated, in the root of a tree of its own, which carries its number.
    pieces = found.map(({ list, i, node }, n) => {
      const written = table === 'rmarkdown' ? asBookdownWritesIt(node.c[1]) : node.c[1];
      const restated = restateLatex(written, files, 'body', ownBold);
      list[i] = { t: node.t === 'RawBlock' ? 'Div' : 'Span', c: [['', [PIECE], [['n', String(n)]]], [{ t: node.t, c: [node.c[0], restated.text] }]] };
      return { list, i, node, written, restated: restated.entries, ...placeOf(node.c[1]) };
    });
  }
  // The preamble: the LaTeX table's macro file, and what the document's header defines, as LaTeX reads the body after it;
  // for the pieces of the body, and for those a Markdown text's reading holds, which the LaTeX filter reads in this call.
  const header = headerTex(tree.meta).map(definitionsOf).join('');
  const preamble = `${macroFileText('latex', piecesUses(tree.meta, table))}${header}`;
  lines = preamble.split('\n').length - 1;
  writeFileGuarded(join(own, 'preamble.tex'), preamble);
  Object.assign(env, { ENSCRIBE_LATEX_PREAMBLE: join(own, 'preamble.tex'), ENSCRIBE_LATEX_READER: INTERCHANGE.latex.reader });
  // Each Markdown text in a block of its own (`MARKDOWN_PIECE`) after the document's, which carries its number.
  const blocks = tree.blocks ?? [];
  const first = blocks.length;
  if (markdown.length) {
    for (const [n, text] of markdown.entries()) blocks.push({ t: 'Div', c: [['', [MARKDOWN_PIECE], [['n', String(n)]]], [{ t: 'RawBlock', c: ['markdown', text] }]] });
    writeFileGuarded(join(own, 'reader-options.json'), readerOptions);
    // A passage a text leaves out is written as the reader writes the document's ("What the Quarto reader leaves out").
    Object.assign(env, { ENSCRIBE_QUARTO_READER: readerFile, ENSCRIBE_READER_OPTIONS: join(own, 'reader-options.json'), ENSCRIBE_LEFT_OUT: join(own, 'pieces-left-out.json') });
  }
  tree.blocks = blocks;
  // The Markdown filter first: the LaTeX its readings hold is read by the LaTeX filter after it, in this call.
  const filters = [...(markdown.length ? [MARKDOWN_FILTER] : []), PIECES_FILTER].map((f) => `--lua-filter=${f}`);
  const logFile = join(own, 'pieces-log.json');
  const run = startPandoc(['-f', 'json', '-t', 'json', `--log=${logFile}`, ...filters], { cwd: folder, limits, input: JSON.stringify(tree), env });
  if (run.error?.code === 'ENOENT') throw new PandocMissingError();
  const end = endingOf(run);
  const said = new Set(readLog(logFile).filter((e) => rowKindsOf('latex').has(e.type)).map((e) => e.pretty));
  const { messages, error } = readStderr(run.stderr, end);
  for (const message of messages) if (!said.has(message.text)) onMessage(message);
  // A second call that does not finish changes nothing: each piece stays the marker it was, each text keeps its words,
  // and the run says why.
  if (end) {
    for (const { list, i, node } of pieces) list[i] = node;
    tree.blocks = blocks.slice(0, first);
    const what = [found.length ? 'the LaTeX written in the document as LaTeX' : '', markdown.length ? 'the captions and titles written in attributes as Markdown' : ''].filter(Boolean).join(', nor ');
    const kept = [found.length ? 'each piece of LaTeX stays a marker' : '', markdown.length ? 'each caption and title keeps its words as typed' : ''].filter(Boolean).join(', and ');
    onMessage({ level: 'WARNING', text: `The second reading did not read ${what}: ${reasonOf(run, error)}; ${kept}`, count: 1 });
    return tree;
  }
  const read = JSON.parse(run.stdout);
  read.log = [...(tree.log ?? []), ...copies.entries.map((entry) => ({ ...entry, table: 'latex' })), ...readLog(join(own, 'pieces-left-out.json'))];
  read.meta ??= {};
  // A piece of LaTeX read, taken in: what its reading made metadata of joins the document's, where the document has none
  // of it (else the piece stays the marker it was), and what its reading said joins the log. The lines are the author's:
  // a piece's own at its place, a file it read in by its own name and lines; what the preamble gave each piece is the
  // preamble's, and is not said. `piece`: the body's piece it was; or, for one a Markdown text's reading holds, its text
  // alone, named with no line and not restated.
  const takePiece = (list, i, root, piece) => {
    const kv = Object.fromEntries(root.c[0][2]);
    root.c[0][2] = [];
    const meta = kv.meta ? JSON.parse(kv.meta).meta : {};
    if (Object.keys(meta).some((key) => read.meta[key] !== undefined)) { list[i] = piece.node; return; }
    Object.assign(read.meta, meta);
    const at = (l, c) => (piece.line === undefined ? {} : { line: piece.line + l - 1, ...(c === undefined ? {} : { column: l === 1 ? piece.column + c - 1 : c }) });
    for (const { source: file, line: l, column: c, ...entry } of JSON.parse(kv.log ?? '[]')) {
      if (file) read.log.push({ ...entry, source: file, line: l, column: c, table: 'latex' });
      else if (typeof l !== 'number' || l > lines) read.log.push({ ...entry, ...at(typeof l === 'number' ? l - lines : 1, c), table: 'latex' });
    }
    for (const entry of piece.restated) read.log.push({ ...entry, ...at(entry.line), table: 'latex' });
    // What Pandoc skipped in the piece, which its count does not read (#766).
    const pieceFacts = latexSourceFacts(piece.written, [], JSON.parse(kv.log ?? '[]').filter((e) => e?.type === 'SkippedContent' && !e.source));
    for (const { line: l } of pieceFacts.comments) read.log.push({ type: 'Comment', ...at(l), table: 'latex' });
    // A note's words Pandoc drops in the piece, which it reads on its own (#766).
    for (const { line: l } of pieceFacts.notes) read.log.push({ type: 'NoteWordsDropped', ...at(l), table: 'latex' });
  };
  // The Markdown texts, read: taken off the end of the document, each kept by its text, whatever the text. One the
  // reader could not read keeps its words, and the run says so.
  if (markdown.length) {
    read.markdown = Object.create(null);
    for (const root of (read.blocks ?? []).splice(first)) {
      const text = markdown[Number(Object.fromEntries(root.c[0][2]).n)];
      const [block] = root.c[1];
      if (block?.t !== 'Plain') continue;
      for (const { list, i, node } of [...piecesUnder(block.c)]) {
        if (!isPiece(node)) continue;
        const tex = Object.fromEntries(node.c[0][2]).tex ?? '';
        takePiece(list, i, node, { node: { t: 'RawInline', c: ['tex', tex] }, written: tex, restated: [] });
      }
      read.markdown[text] = block.c;
    }
    const kept = markdown.filter((text) => !Object.hasOwn(read.markdown, text));
    if (kept.length) onMessage({ level: 'WARNING', text: `A caption or a title written in an attribute could not be read as Markdown, and keeps its words as typed: ${kept.map((t) => `“${line(t)}”`).join(', ')}`, count: kept.length });
  }
  for (const { list, i, node: root } of [...piecesUnder(read.blocks ?? [])]) {
    if (isPiece(root)) takePiece(list, i, root, pieces[Number(Object.fromEntries(root.c[0][2]).n)]);
  }
  return read;
}

/**
 * The LaTeX pieces of a tree that comes from no file read, read as the import of a file of another format reads them:
 * the guard's round trip of the general table's export rows, whose LaTeX a Markdown file's import reads by the second
 * call. A piece is named with no line. Needs Pandoc.
 */
export function readLatexPieces(tree, { table = 'pandoc', limits = PANDOC_LIMITS } = {}) {
  requirePandocMinimum(limits, 'import');
  const own = mkdtempGuarded(join(tmpdir(), 'enscribe-pandoc-'));
  try {
    return withPiecesRead(tree, { inputPath: join(own, 'no-file'), folder: own, own, limits, onMessage: () => {}, table });
  } finally {
    rmSync(own, { recursive: true, force: true });
  }
}

/**
 * Write Pandoc's tree with Pandoc's writer `writer` and its `options`, and return the text it writes
 * (#536; interchange.md, "The call to Pandoc"): the same call as runPandoc, turned round. Pandoc runs
 * in `cwd`, the folder the output goes to, so a file the options name is read from there; the tree is
 * on its stdin. Each message Pandoc gives goes to `onMessage`, however the run ends. `label` names the
 * output in the one line of a failure.
 *
 * Throws PandocMissingError when there is no Pandoc, and PandocError when Pandoc stopped or reached a
 * limit.
 */
export function writePandoc(tree, writer, { options = [], cwd = process.cwd(), label = 'the export', limits = PANDOC_LIMITS, onMessage = messagesToConsole } = {}) {
  requirePandocMinimum(limits, 'export');
  // Pandoc runs in the folder the output goes to. When that folder is not there, Node cannot start Pandoc in it, and
  // says so as it says a program that is not there: the run says the folder, in the guarded writer's words (#930).
  if (!isFolder(cwd)) throw new Refusal(`cannot write ${label}: ${FOLDER_NOT_FOUND}`);
  const run = startPandoc(['-f', 'json', '-t', writer, ...options], { cwd, limits, input: JSON.stringify(tree) });
  if (run.error?.code === 'ENOENT') throw new PandocMissingError('export');
  const end = endingOf(run);
  const { messages, error } = readStderr(run.stderr, end);
  for (const message of messages) onMessage(message);
  if (end) throw new PandocError(writeFailure(label, end, reasonOf(run, error), limits), end);
  return run.stdout;
}

// ─── Pandoc's tree, as the table of Pandoc's tree reads it ──────────────────
//
// Pandoc's schema (pandoc-types 1.23): which part of each kind of node holds blocks, and which
// inlines. Stated once, here: the guard of the disposition tables walks Pandoc's trees with it, and
// the mapper reads a node's content with it. It is Pandoc's definition, not a translation: what a
// kind of node becomes is a row of packages/ehtml/interchange/pandoc.yaml.

/** The version of Pandoc's types this schema states (pandoc-types 1.23, Pandoc 3.0 on): a tree the exporter writes names it. */
export const PANDOC_API_VERSION = Object.freeze([1, 23, 1]);

const BLOCKS = 'Block';
const INLINES = 'Inline';
/** kind → (content) → [[family, nodes]]: each list of nodes the kind holds, with its family. */
const PANDOC_CONTENT = {
  Plain: (c) => [[INLINES, c]],
  Para: (c) => [[INLINES, c]],
  LineBlock: (c) => c.map((line) => [INLINES, line]),
  CodeBlock: () => [],
  RawBlock: () => [],
  BlockQuote: (c) => [[BLOCKS, c]],
  OrderedList: (c) => c[1].map((item) => [BLOCKS, item]),
  BulletList: (c) => c.map((item) => [BLOCKS, item]),
  DefinitionList: (c) => c.flatMap(([term, defs]) => [[INLINES, term], ...defs.map((d) => [BLOCKS, d])]),
  Header: (c) => [[INLINES, c[2]]],
  HorizontalRule: () => [],
  Table: (c) => {
    const [, caption, , head, bodies, foot] = c;
    const cells = (rows) => rows.flatMap((row) => row[1].map((cell) => [BLOCKS, cell[4]]));
    return [[INLINES, caption[0] ?? []], [BLOCKS, caption[1] ?? []], ...cells(head[1]),
      ...bodies.flatMap((b) => [...cells(b[2]), ...cells(b[3])]), ...cells(foot[1])];
  },
  Figure: (c) => [[INLINES, c[1][0] ?? []], [BLOCKS, c[1][1] ?? []], [BLOCKS, c[2]]],
  Div: (c) => [[BLOCKS, c[1]]],
  Str: () => [], Space: () => [], SoftBreak: () => [], LineBreak: () => [],
  Emph: (c) => [[INLINES, c]], Underline: (c) => [[INLINES, c]], Strong: (c) => [[INLINES, c]],
  Strikeout: (c) => [[INLINES, c]], Superscript: (c) => [[INLINES, c]], Subscript: (c) => [[INLINES, c]],
  SmallCaps: (c) => [[INLINES, c]],
  Quoted: (c) => [[INLINES, c[1]]],
  // A citation's own content is its items' prefixes and suffixes; its second part is the citation as
  // the reader saw it written, which Enscribe generates again from the library, so it is not read.
  Cite: (c) => c[0].flatMap((cit) => [[INLINES, cit.citationPrefix], [INLINES, cit.citationSuffix]]),
  Code: () => [], Math: () => [], RawInline: () => [],
  Link: (c) => [[INLINES, c[1]]],
  Image: (c) => [[INLINES, c[1]]],
  Note: (c) => [[BLOCKS, c]],
  Span: (c) => [[INLINES, c[1]]],
};

/** The lists of nodes a metadata value holds, with their family. */
function metaContent(value) {
  if (!value || typeof value !== 'object') return [];
  if (value.t === 'MetaInlines') return [[INLINES, value.c]];
  if (value.t === 'MetaBlocks') return [[BLOCKS, value.c]];
  if (value.t === 'MetaList') return value.c.flatMap(metaContent);
  if (value.t === 'MetaMap') return Object.values(value.c).flatMap(metaContent);
  return [];
}

/**
 * Every node of a Pandoc tree, as `{ node, family }`, in document order: first each entry of the
 * metadata, as a node `{ t: 'Meta', key, value }` of the family 'Meta', then the blocks. The family
 * of a block or an inline is where it stands, so a kind Pandoc adds after this schema is still
 * known as a block or an inline; what it holds is not walked.
 */
export function* pandocNodes(tree) {
  function* walk(family, list) {
    for (const node of list ?? []) {
      if (!node || typeof node !== 'object') continue;
      yield { node, family };
      const content = PANDOC_CONTENT[node.t];
      if (content) for (const [f, nodes] of content(node.c)) yield* walk(f, nodes);
    }
  }
  for (const [key, value] of Object.entries(tree?.meta ?? {})) {
    yield { node: { t: 'Meta', key, value }, family: 'Meta' };
    for (const [f, nodes] of metaContent(value)) yield* walk(f, nodes);
  }
  yield* walk(BLOCKS, tree?.blocks);
}

/** The kinds of node pandoc-types 1.23 defines (the keys of the schema above). */
export const PANDOC_KINDS = Object.freeze(Object.keys(PANDOC_CONTENT));

/** Each statement's word, the word its label prints (the engine's STATEMENTS), and the kind it names; not the proof's. */
const STATEMENT_WORDS = new Map(STATEMENTS.filter((s) => s.kind !== 'proof').map((s) => [s.word, s.kind]));
/** Every statement's name, the proof's too: a block of one of these names is seen by it. */
const STATEMENT_KINDS = new Set(STATEMENTS.map((s) => s.kind));
/** A `\newtheorem` line's kind: its environment's name, where that is a statement's, else its word's, else null. */
const kindOfLine = (d) => (STATEMENT_KINDS.has(d.env) && d.env !== 'proof' ? d.env : STATEMENT_WORDS.get(d.word) ?? null);
/**
 * The environments the run's source declares as statements ("Selectors", `statement-words`): each name, as Pandoc names
 * the block, to `{ kind, starred }`. A statement's own name, but the proof's, keeps its kind, whatever word its line gives
 * it, and its line says whether it is starred (`\newtheorem*{remark}{Remark}`, reply 29-70); another name is the kind of
 * its line's word (#905). A name declared twice keeps its first line, as LaTeX refuses the second (amsthm's "already
 * defined"): the main file's lines first, then those of each file it reads in. Read once in a run, the first time a block asks.
 */
function declaredStatements() {
  if (_declared === undefined) {
    _declared = new Map();
    const { lines } = _source?.text != null ? theoremLines(_source.text, _source.files ?? []) : { lines: [] };
    for (const d of lines) {
      const kind = kindOfLine(d);
      if (kind && !_declared.has(d.env)) _declared.set(d.env, { kind, starred: d.starred });
    }
  }
  return _declared;
}

/**
 * How a selector of the table of Pandoc's tree sees a node: its kind, its classes, and its attributes
 * (notes/specs/interchange.md, "Selectors"): the id, the key-value attributes, and the fields the
 * node carries with no attribute syntax, which win over a key-value attribute of the same name. A
 * metadata entry is `Meta`, with the attribute `key`. Stated once: the guard imports it.
 */
export function pandocView(node, table = _table) {
  const attrs = new Map();
  // A table whose reader names a starred environment's block with a `*` declares it ("Selectors").
  const starredByTable = INTERCHANGE[table]?.starred === true;
  let classes = [];
  const attr = (a) => {
    if (!Array.isArray(a)) return;
    if (a[0]) attrs.set('id', a[0]);
    // A class that ends in `*` (Pandoc's LaTeX reader names a starred environment's block so, `remark*`) is
    // seen without it, with the attribute `starred` ("Selectors"): a selector names no class holding `*`.
    classes = (a[1] ?? []).map((c) => (starredByTable && c.length > 1 && c.endsWith('*') ? (attrs.set('starred', 'true'), c.slice(0, -1)) : c));
    for (const [k, v] of a[2] ?? []) attrs.set(k, v);
  };
  const c = node?.c;
  switch (node?.t) {
    case 'Meta': {
      // An entry's value, where it is a word or a line, is the attribute of its own name, as the
      // importer reads it (attributesFor): `Meta[key=biblio-style][biblio-style=apa]`.
      attrs.set('key', node.key);
      const value = metaScalar(node.value);
      if (value !== null && value !== '' && node.key !== 'key') attrs.set(node.key, value);
      break;
    }
    case 'Header': attr(c[1]); attrs.set('level', String(c[0])); break;
    case 'Div':
      attr(c[0]);
      // A block of a name that is no statement's, which the source declares with a statement's word, is seen as that
      // statement, starred where its line is ("Selectors", `statement-words`; #905): `\newtheorem{thm}[prop]{Theorem}` gives
      // a block of class `thm`, seen as `Div.theorem`. A block of a statement's own name keeps it, whatever it prints, and is
      // starred where its line is (`\newtheorem*{remark}{Remark}`, which Pandoc gives the tree of `remark`; reply 29-70).
      if (INTERCHANGE[table]?.['statement-words'] === true && classes.length === 1) {
        const declared = declaredStatements().get(c[0][1][0]) ?? declaredStatements().get(classes[0]);
        if (declared) {
          if (!STATEMENT_KINDS.has(classes[0])) classes = [declared.kind];
          if (declared.starred) attrs.set('starred', 'true');
        }
      }
      break;
    case 'CodeBlock': case 'Code': case 'Span': case 'Table': case 'Figure': attr(c[0]); break;
    case 'Link': case 'Image':
      attr(c[0]);
      attrs.set('target', c[2][0]);
      if (c[2][1]) attrs.set('title', c[2][1]); else attrs.delete('title');
      break;
    case 'Math': case 'Quoted': attrs.set('type', c[0].t); break;
    // A raw node's text too, so that a row can name the exact line a form of the format's own writes.
    case 'RawBlock': case 'RawInline': attrs.set('format', c[0]); attrs.set('text', c[1]); break;
    case 'OrderedList': attrs.set('start', String(c[0][0])); attrs.set('style', c[0][1].t); attrs.set('delim', c[0][2].t); break;
    case 'Cite': {
      const modes = new Set((c[0] ?? []).map((cit) => cit.citationMode?.t));
      if (modes.size === 1) attrs.set('mode', [...modes][0]);
      break;
    }
    // An entry of Pandoc's log ("Selectors"): the command it holds, when it holds that command alone. Pandoc
    // logs an unknown command with the brace groups after it, so one that holds more has no `command`, and
    // a row keyed by a command never takes words of the author's with it.
    case 'SkippedContent': {
      const command = node.entry ? subjectOf(node.entry) : null;
      if (command && String(node.entry.contents ?? '').trim() === command) attrs.set('command', command);
      // The whole of what it holds, so that a row can be keyed by one exact line (the template's numbering).
      if (typeof node.entry?.contents === 'string') attrs.set('contents', node.entry.contents.trim());
      break;
    }
    case 'MacroAlreadyDefined':
      if (typeof node.entry?.name === 'string') attrs.set('command', node.entry.name.trim());
      break;
    default:
  }
  return { name: node?.t, classes, attrs };
}

// ─── The rows, as the importer takes them ───────────────────────────────────
//
// notes/specs/interchange.md, "How rows combine on one node": stated once, beside meetsSelector
// (@enscribejs/ehtml/interchange, `loadRows`), for every converter that reads a table. The importer
// gives it the view of a Pandoc node and the two sides of its rows: Pandoc's shapes in `from`,
// Enscribe's elements in `to`. The only code that names a row is CASES, one case for each row with a
// variant.

/** The kinds of node that carry an `Attr`: an id, classes, key-value attributes. */
export const PANDOC_ATTR_KINDS = new Set(['Header', 'CodeBlock', 'Code', 'Div', 'Span', 'Link', 'Image', 'Table', 'Figure']);
/** The fields a kind carries with no attribute syntax (pandocView reads them). */
export const PANDOC_FIELDS = {
  Header: ['level'], Math: ['type'], Quoted: ['type'], RawBlock: ['format'], RawInline: ['format'],
  OrderedList: ['start', 'style', 'delim'], Cite: ['mode'], Link: ['target', 'title'], Image: ['target', 'title'], Meta: ['key'],
};

/**
 * Pandoc's side of a row: a kind has one name, and takes an attribute when it carries an `Attr` (an
 * id, a key-value attribute) or the attribute is one of its fields. Stated beside pandocView, the
 * view of a Pandoc node, so that a reader and a writer of Pandoc's tree see the same node.
 */
export const PANDOC_SIDE = Object.freeze({
  key: (name) => name,
  takesAttribute: (kind, name) => (PANDOC_FIELDS[kind] ?? []).includes(name) || PANDOC_ATTR_KINDS.has(kind),
});

/**
 * The import rows of the table of Pandoc's tree, indexed for the importer: the engine of "How rows
 * combine on one node" over Pandoc's view, which refuses a tie (naming both rows), a row with a case
 * the importer has none for, and a case that names no row.
 *
 * @param {object[]} rows - the table's import rows (INTERCHANGE.pandoc.import)
 * @param {Record<string, Function>} cases - row id → (node, at) => boolean
 */
export function loadPandocRows(rows, cases, name = "the table of Pandoc's tree", text = INTERCHANGE.pandoc.text ?? []) {
  return loadRows(rows, { cases, view: pandocView, from: PANDOC_SIDE, to: ENSCRIBE_SIDE, table: name, converter: 'the importer', text });
}

// ─── The cases: what a node holds or where it sits, by row id ───────────────
//
// One case for each row with a `variant`, named by its row's id; or one decider for rows decided
// together, named by their ids with a space between them, which answers the id of the one that holds, or
// null ("Cases decided together", notes/specs/interchange.md). `at` is where the node stands:
// `{ container, wrappers, paragraph, siblings, afterAppendix }` — the nearest block quote, list item,
// definition, note, figure caption or table cell holding it (null in the flow of the document), how many
// inline wrappers hold it, the inlines of the paragraph it stands in (none in a table's cell, where
// nothing stands alone: "What a table's cells take"), the list it stands in, beside it (for an inline,
// its inlines: a label written after it; for a block, its blocks: the heading before a list of
// references), whether the walk of the blocks has passed `\appendix`, and whether it has passed a block that became an appendix (`inAppendix`) (mapBlocks).

/** A LaTeX math environment the vocabulary's `display-math` names (a starred one too), and its body. */
const MATH_ENVIRONMENTS = new Set((VOCABULARY['display-math'].enscribe_attributes.positional ?? [])
  .find((p) => p.name === 'environment')?.values ?? []);
const MATH_ENV = /^\s*\\begin\{([A-Za-z]+)(\*?)\}([\s\S]*)\\end\{\1\2\}\s*$/;
export function mathEnvironment(format, value) {
  if (format !== 'latex' && format !== 'tex') return null;
  const m = MATH_ENV.exec(value);
  // One environment, not two side by side: its body does not end it again.
  if (!m || m[3].includes(`\\end{${m[1]}${m[2]}}`)) return null;
  return MATH_ENVIRONMENTS.has(m[1]) ? { word: m[1] + m[2], body: m[3] } : null;
}
/**
 * A display's environment and body: a Math node's TeX, as one environment.
 * A Math node is any format's display, so its word is written without its star: whether a display is
 * numbered is each format's convention (LaTeX's by environment, in the LaTeX table; Quarto's by label), not
 * the word's. A star that is not LaTeX's numbering star (mathtools' `pmatrix*`) is no word, so such a
 * display is no environment and its TeX stays as written (the engine's table says which stars number).
 */
function displayEnvironment(n) {
  const env = mathEnvironment('latex', n.c[1]);
  if (!env || !env.word.endsWith('*')) return env;
  const base = starredMathEnvironment(env.word);
  return base ? { word: base, body: env.body } : null;
}
// A display's TeX as LaTeX reads it: what the display rows of the LaTeX table (and Pandoc's `multline` row) see.
const ANY_ENV = /^\s*\\begin\{([A-Za-z]+)(\*?)\}([\s\S]*)\\end\{\1\2\}\s*$/;
/** The environment round a display's whole TeX, whatever its name (`{ name, star, body }`), or null. */
function outerEnvironment(tex) {
  const m = ANY_ENV.exec(tex);
  if (!m || m[3].includes(`\\end{${m[1]}${m[2]}}`)) return null;
  return { name: m[1], star: m[2] === '*', body: m[3] };
}
/** Where a comment starts in a line of TeX: at its first `%` that no backslash escapes, or at the line's end. */
function commentAt(line) {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\') i++;
    else if (line[i] === '%') return i;
  }
  return line.length;
}
/** TeX as TeX reads it, without its comments: a comment holds no command of the display's. */
const withoutComments = (tex) => String(tex).split('\n').map((line) => line.slice(0, commentAt(line))).join('\n');
/** The labels a display's TeX holds, in order. */
const labelsIn = (tex) => [...withoutComments(tex).matchAll(/\\label\{([^}]*)\}/g)].map((m) => m[1]);
const NONUMBER = /\\(?:nonumber|notag)\b/;
const TAG = /\\tag\*?\{/;
/** A display's rows: its body, split at `\\`. */
const texRows = (n) => withoutComments(outerEnvironment(n.c[1])?.body ?? n.c[1]).split(/\\\\/).filter((r) => r.trim() !== '');
/**
 * A display's TeX without its \label commands, leaving no trace ("A `\label` in a display's TeX"): inside a line each is
 * one space, which mathematics ignores, so no two commands are joined; it leaves no space at a line's start or end, and a
 * line it stood alone on goes. A comment keeps what it holds.
 */
function withoutLabels(tex) {
  return tex.split(/(?<=\n)/).flatMap((line) => {
    const end = /\r?\n$/.exec(line)?.[0] ?? '';
    const text = line.slice(0, line.length - end.length);
    const at = commentAt(text);
    const code = text.slice(0, at);
    const comment = text.slice(at);
    if (!/\\label\{/.test(code)) return [line];
    const indent = /^[ \t]*/.exec(code)[0];
    let kept = code.slice(indent.length).replace(/[ \t]*\\label\{[^}]*\}[ \t]*/g, ' ').trimStart();
    if (!comment) kept = kept.trimEnd();
    return kept || comment ? [indent + kept + comment + end] : [];
  }).join('');
}
const numberedRows = (n) => texRows(n).filter((r) => !NONUMBER.test(r)).length;
/** A `multline` display, which the mathematics engine cannot draw (the row `math-display-multline`). */
const isMultline = (n) => outerEnvironment(n.c[1])?.name === 'multline';
/** Whether LaTeX numbers a display: its environment, unstarred, is one LaTeX numbers (the engine's table says which), or `multline`. */
function latexNumbers(n) {
  const env = outerEnvironment(n.c[1]);
  return Boolean(env && !env.star && (ENVIRONMENT_TABLE.get(env.name)?.latexNumbers || isMultline(n)));
}
/** Whether LaTeX numbers each row: an environment it numbers that is handed over in another form (`align` as `aligned`). */
function numbersRows(n) {
  const env = outerEnvironment(n.c[1]);
  const entry = env && !env.star ? ENVIRONMENT_TABLE.get(env.name) : null;
  return Boolean(entry?.latexNumbers && entry.tex);
}

/** header-nested's test, decided together with header-appendix: a heading inside a block quote, a list item, a definition, a note, an abstract or a statement. */
const nestedHeading = (n, at) => at.container !== null;
/** Inlines that are words, with or without formatting: no note, citation, link, mathematics, code or raw content. */
const FORMATTING = new Set(['Emph', 'Strong', 'Underline', 'Strikeout', 'Superscript', 'Subscript', 'SmallCaps']);
const wordsAndFormatting = (inlines) => (inlines ?? []).every((x) => x.t === 'Str' || x.t === 'Space' || x.t === 'SoftBreak' || (FORMATTING.has(x.t) && wordsAndFormatting(x.c)));
/**
 * A heading as the list's heading ("The list of references"): its words, read as the front matter's are,
 * and whether it held formatting; or null where its title is more than words.
 */
function listHeadingOf(h) {
  const inlines = h?.t === 'Header' ? h.c[2] : null;
  if (!inlines || !wordsAndFormatting(inlines)) return null;
  return { words: line(wordsOf(inlines)), markup: !plainWords(inlines) };
}

/**
 * Where Pandoc's `refs` block stands among the blocks beside it ("The list of references",
 * notes/specs/interchange.md), read from the structure alone, never from a heading's words: `heading`, the
 * heading of the section it is the whole of (it is one of the document's own blocks and holds nothing, the
 * heading stands right before it with a title of words, and after it comes a heading of its level or
 * above, `\appendix`, or the end), or null; and `moved`, whether the list will not stand where the block does:
 * the page places it where it is written, except after the back matter has begun, so it moves only when it stands
 * after `\appendix` and anything comes after it (#521).
 */
function listPlace(n, at) {
  const sib = at.siblings ?? [];
  const i = sib.indexOf(n);
  const own = i >= 0 && at.outermost === true;
  const before = i > 0 ? sib[i - 1] : null;
  let after = i + 1;
  while (after < sib.length && buildsNothing(sib[after])) after += 1;
  const next = sib[after];
  let heading = null;
  if (own && before?.t === 'Header' && blocksOf(n).length === 0 && listHeadingOf(before)) {
    if (next === undefined || (next.t === 'Header' && next.c[0] <= before.c[0]) || appendixBlock(next, at)) heading = before;
  }
  // The page places a list where it is written, except after the back matter has begun (lib/back-matter.js
  // listStandsInBody, #521): so a list after `\appendix` with anything after it moves, and only that.
  const moved = at.afterAppendix === true && next !== undefined;
  return { heading, moved };
}
/**
 * A paragraph that builds nothing: spaces and breaks, and spans that hold nothing and are no mark (a `\label`
 * on a line of its own, `[]{#x}`). It is not "anything after" a list (`listPlace`): the page has nothing there.
 */
const buildsNothing = (b) => (b?.t === 'Para' || b?.t === 'Plain')
  && b.c.every((x) => x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'LineBreak' || (x.t === 'Span' && !isMark(x) && x.c[1].length === 0));
/**
 * A reserved mark the macro file leaves ("The macro file"): a span whose id begins `enscribe:`, in a file read
 * with a macro file (the run's table has `macro` lines, `_marks`). In any other format such a span is the
 * author's own.
 */
const isMark = (x) => _marks && x?.t === 'Span' && String(attrOf(x)[0] ?? '').startsWith('enscribe:');
/**
 * `\appendix` as a block: the block LaTeX's macro file's mark for it is (a mark ends its paragraph,
 * `marksEndParagraphs`: a paragraph of that mark alone), in a LaTeX file or in a piece of LaTeX of another format's.
 */
function appendixBlock(n, at) {
  // A piece is read by the LaTeX table, whose macro file's mark it may hold, among its blocks.
  if (isPiece(n) && n.t === 'Div') return withTable('latex', () => marksEndParagraphs(n.c[1]).some((b) => appendixBlock(b, at)));
  if (!(n?.t === 'Para' || n?.t === 'Plain') || n.c.length !== 1 || !isMark(n.c[0]) || at.container !== null) return false;
  return decidingRows(_rows.take(n.c[0], FLOW) ?? { deciding: null, also: [], adding: [] }).some((r) => APPENDIX_COMMAND.has(r.id));
}
/**
 * The block a mark is: the paragraph the walk reads it in, where the mark is the whole of it, as a mark ends its
 * paragraph (`marksEndParagraphs`). A mark inside an inline (`\emph{the \printbibliography}`) or a heading's
 * title is no block, and stands at no place among the blocks.
 */
const markBlock = (n, at) => {
  const b = at.block;
  return b && (b.node.t === 'Para' || b.node.t === 'Plain') && b.node.c.length === 1 && b.node.c[0] === n ? b : null;
};
/** A list's mark is placed elsewhere than where it stands: it is no block, or its block is not the list's place. */
const listMarkMoved = (n, at) => {
  const b = markBlock(n, at);
  return !b || listPlace(b.node, b.at).moved;
};
/** Raw HTML holding only one comment. */
const onlyComment = (format, value) => format === 'html' && /^\s*<!--(?:(?!-->)[\s\S])*-->\s*$/.test(value);
const attrOf = (node) => (node.t === 'Header' ? node.c[1] : node.c[0]);
const kvs = (node) => attrOf(node)[2] ?? [];
const classesOf = (node) => attrOf(node)[1] ?? [];
/** An attribute block holding classes or key-value attributes; with `id`, an id too. */
const hasClassesOrKvs = (a) => (a?.[1]?.length ?? 0) > 0 || (a?.[2]?.length ?? 0) > 0;
const hasAttributes = (a) => Boolean(a?.[0]) || hasClassesOrKvs(a);
/** A list's items are loose: Pandoc gives a loose item's paragraphs as Para, a tight one's as Plain. */
const looseItems = (items) => items.some((blocks) => blocks.some((b) => b.t === 'Para'));
/** Whether an inline list holds an image, at any depth of inline wrappers. */
const holdsImage = (inlines) => (inlines ?? []).some((n) => n.t === 'Image'
  || (PANDOC_CONTENT[n.t]?.(n.c) ?? []).some(([family, list]) => family === INLINES && holdsImage(list)));
/**
 * A display equation: display math, or a piece of LaTeX in a sentence that holds display math only ("LaTeX written in
 * Markdown").
 */
const isDisplay = (n) => (n.t === 'Math' && n.c[0].t === 'DisplayMath') || (n.t === 'Span' && isPiece(n) && onlyDisplays(n.c[1]));
/** Whether a paragraph's inlines are display equations only, with the space between them. */
const onlyDisplays = (inlines) => (inlines ?? []).some(isDisplay)
  && (inlines ?? []).every((n) => isDisplay(n) || n.t === 'Space' || n.t === 'SoftBreak' || n.t === 'LineBreak');
/** A node alone in its paragraph or tight block, with only display equations beside it. */
const alone = (at) => at.wrappers === 0 && onlyDisplays(at.paragraph);
/** An image alone in its paragraph or tight block: nothing but space beside it. */
const imageAlone = (n, at) => at.wrappers === 0 && at.paragraph !== null
  && (at.paragraph ?? []).filter((x) => x.t !== 'Space' && x.t !== 'SoftBreak').every((x) => x === n);
/** Inlines that are words only: no node of another kind among them. */
const plainWords = (inlines) => (inlines ?? []).every((x) => x.t === 'Str' || x.t === 'Space' || x.t === 'SoftBreak');

/** The classes Pandoc gives an autolink of its own (`<https://…>`, `<name@host>`). */
const AUTOLINK_CLASSES = ['uri', 'email'];
/**
 * A block as Pandoc's LaTeX reader gives a theorem-like environment: one class (the environment's name),
 * and a first paragraph that opens with the name and number Pandoc printed, in bold (or, in amsthm's remark
 * style, in italics).
 */
const theoremShaped = (n) => classesOf(n).length === 1 && (blocksOf(n)[0]?.t === 'Para' || blocksOf(n)[0]?.t === 'Plain') && ['Strong', 'Emph'].includes(blocksOf(n)[0].c[0]?.t);
/**
 * Enscribe's statement elements and the proof, read from the LaTeX table's rows: each row with no case that
 * makes, of a block of one class, the statement element of that name (the vocabulary's `theorem-family`:
 * `Div.corollary` to `corollary[id][name]`), so a row of another kind of that shape does not join. The export writes them, so the import reads them back (ruled 2026-12-13). A theorem-like environment of any
 * other name is one Enscribe has no element for.
 */
const LATEX_STATEMENTS = (INTERCHANGE.latex?.import ?? []).filter((r) => r.variant === undefined && r.selectors.from.name === 'Div'
  && r.selectors.from.classes.length === 1 && r.selectors.from.attrs.length === 0 && r.selectors.to?.name === r.selectors.from.classes[0]
  && VOCABULARY[r.selectors.to.name]?.category === 'theorem-family')
  .map((r) => r.selectors.from.classes[0]);
/** The key-value attributes Pandoc gives a cross-reference of its own (its kind, and the label it names). */
const CROSS_REFERENCE_KVS = ['reference-type', 'reference'];

/** A table's parts (pandoc-types 1.23): its attributes, caption, column specs, head, bodies and foot. */
function tableParts(n) {
  const [attr, caption, colspecs, head, bodies, foot] = n.c;
  const headRows = head[1] ?? [];
  // A body's own head rows, then its rows; the foot's rows after every body.
  const bodyRows = (bodies ?? []).flatMap((b) => [...(b[2] ?? []), ...(b[3] ?? [])]);
  const footRows = foot[1] ?? [];
  return { attr, caption, colspecs, head, bodies: bodies ?? [], foot, headRows, bodyRows, footRows };
}
const tableRows = (t) => [...t.headRows, ...t.bodyRows, ...t.footRows];
const tableCells = (t) => tableRows(t).flatMap((row) => row[1] ?? []);
/** A cell's content is a line: one paragraph, or nothing. */
const isLine = (blocks) => (blocks ?? []).length === 0 || (blocks.length === 1 && (blocks[0].t === 'Plain' || blocks[0].t === 'Para'));

/**
 * The images of a figure's body, in order, at any depth (its caption is not its body). A picture is the figure's nearest
 * it ("What a figure takes in"): one inside a figure the body holds is that figure's, not this one's.
 */
function figureImages(n) {
  const out = [];
  const walk = (list) => {
    for (const node of list ?? []) {
      if (!node || typeof node !== 'object' || isFigureOfItsOwn(node)) continue;
      if (node.t === 'Image') out.push(node);
      for (const [, inner] of PANDOC_CONTENT[node.t]?.(node.c) ?? []) walk(inner);
    }
  };
  walk(n.c[2]);
  return out;
}
/**
 * A figure's own picture: its one image. A figure of several pictures has none of its own: each is a figure in it
 * (`figure-panels`, #743), whose own rows read it ("What a figure takes in").
 */
function figurePicture(n) {
  const images = figureImages(n);
  return images.length === 1 ? images[0] : null;
}
/** A block a figure's body holds that is a figure of its own, whose pictures are its own: a figure, or a block its rows make one of. */
const isFigureOfItsOwn = (node) => node.t === 'Figure' || (node.t === 'Div' && _rows?.take(node, FLOW)?.deciding?.selectors?.to?.name === 'fig');
/**
 * A tree with its brace groups opened: a group (`{\\small words}`) is to Pandoc a span of no id, class or attribute,
 * which keeps nothing of its own, so what it holds stands in its place, everywhere ("The table of Pandoc's tree").
 */
function openGroups(tree) {
  const group = (x) => x.t === 'Span' && x.c[0][0] === '' && x.c[0][1].length === 0 && x.c[0][2].length === 0;
  const opened = (inlines) => inlines.flatMap((x) => (group(x) ? opened(x.c[1]) : [x]));
  const open = (lists) => { for (const [family, list] of lists) if (family === INLINES && list?.some(group)) list.splice(0, list.length, ...opened(list)); };
  for (const value of Object.values(tree?.meta ?? {})) open(metaContent(value));
  for (const { node, family } of pandocNodes(tree)) if (family !== 'Meta') open(PANDOC_CONTENT[node.t]?.(node.c) ?? []);
  return tree;
}
/**
 * A block of a figure's body that holds only its images, with the space between them, or that centres them (LaTeX's
 * `center`): a figure of several gives each up as a figure of its own (`picturesOf`, #743).
 */
const onlyImages = (b) => (b.t === 'Div' && attrOf(b)[1].join(' ') === 'center' ? b.c[1].every(onlyImages) && figureImages({ c: [null, null, b.c[1]] }).length > 0
  : (b.t === 'Plain' || b.t === 'Para') && b.c.some((x) => x.t === 'Image') && b.c.every((x) => x.t === 'Image' || x.t === 'Space' || x.t === 'SoftBreak'));

/** A block that holds only pictures (`onlyImages`), as one block for each, in order: each the paragraph of a picture alone. */
const picturesOf = (b) => (b.t === 'Div' ? b.c[1].flatMap(picturesOf) : b.c.filter((x) => x.t === 'Image').map((img) => ({ t: 'Plain', c: [img] })));

/** An entry of the metadata's value, as a list of values (a list gives its items). */
const metaItems = (value) => (value?.t === 'MetaList' ? value.c : value ? [value] : []);
/** An entry of the metadata given as blocks (several paragraphs, or a block that is not one), or, where `maps` says, as a map of fields. */
const givenAsBlocks = (maps) => (n) => metaItems(n.value).some((v) => (v.t === 'MetaBlocks' && (v.c.length > 1 || !isLine(v.c))) || (maps && v.t === 'MetaMap'));

// ─── the works a document holds in itself, as CSL-JSON ("The metadata", notes/specs/interchange.md) ──
//
// Pandoc's `references` are CSL's records, field for field, as values of the metadata.

/** The inlines CSL-JSON writes as markup in a text, and the markup. */
const CSL_MARKUP = { Emph: ['<i>', '</i>'], Strong: ['<b>', '</b>'], Superscript: ['<sup>', '</sup>'], Subscript: ['<sub>', '</sub>'], SmallCaps: ['<span style="font-variant: small-caps;">', '</span>'] };
/** An inline as CSL-JSON writes it, `{ open, close, holds }`, or null for one it has no form for: its markup, a quotation's
 *  marks, words whose case stands (Pandoc's `nocase`), and one of CSL's own tags, typed in Markdown. */
function cslForm(x) {
  if (CSL_MARKUP[x.t]) return { open: CSL_MARKUP[x.t][0], close: CSL_MARKUP[x.t][1], holds: x.c };
  if (x.t === 'Quoted') return x.c[0].t === 'SingleQuote' ? { open: '‘', close: '’', holds: x.c[1] } : { open: '“', close: '”', holds: x.c[1] };
  if (x.t === 'Span' && classesOf(x).includes('nocase')) return { open: '<span class="nocase">', close: '</span>', holds: x.c[1] };
  if (x.t === 'RawInline' && x.c[0] === 'html' && /^<\/?(?:i|b|sup|sub)>$/.test(x.c[1])) return { open: x.c[1], close: '', holds: [] };
  return null;
}
/** Whether a text is words and what CSL-JSON has a form for, so that nothing of it is lost. */
const isCslText = (inlines) => inlines.every((x) => plainWords([x]) || (cslForm(x) !== null && isCslText(cslForm(x).holds)));
const cslText = (inlines) => inlines.map((x) => {
  const form = cslForm(x);
  return form ? `${form.open}${cslText(form.holds)}${form.close}` : wordsOf([x]);
}).join('');
/** CSL's names: a list of them, though Pandoc takes one alone; one given as text is its `literal` form. */
const CSL_NAMES = new Set(['author', 'chair', 'collection-editor', 'compiler', 'composer', 'container-author', 'contributor', 'curator', 'director', 'editor', 'editorial-director',
  'executive-producer', 'guest', 'host', 'illustrator', 'interviewer', 'narrator', 'organizer', 'original-author', 'performer', 'producer', 'recipient', 'reviewed-author',
  'script-writer', 'series-creator', 'translator']);
const cslNames = (v) => metaItems(v).map((x) => (x.t === 'MetaMap' ? cslValue(x) : { literal: cslValue(x) }));
/** CSL's dates: one written as text is its `raw` form; one given as a year, month and day is its parts, two for a range. */
const CSL_DATES = new Set(['issued', 'accessed', 'submitted', 'event-date', 'original-date', 'available-date']);
function cslDate(v) {
  const ends = metaItems(v).filter((x) => x.t === 'MetaMap' && x.c.year);
  if (ends.length) {
    const { year, month, day, ...rest } = ends[0].c;
    return { 'date-parts': ends.map(({ c }) => [c.year, c.month, c.day].filter(Boolean).map(cslValue)), ...cslValue({ t: 'MetaMap', c: rest }) };
  }
  return v.t === 'MetaMap' ? cslValue(v) : { raw: cslValue(v) };
}
function cslValue(v) {
  if (v.t === 'MetaMap') return Object.fromEntries(Object.entries(v.c).map(([k, x]) => [k, CSL_DATES.has(k) ? cslDate(x) : CSL_NAMES.has(k) ? cslNames(x) : cslValue(x)]));
  if (v.t === 'MetaList') return v.c.map(cslValue);
  return v.t === 'MetaBool' ? v.c : line(cslText(metaLine(v)));
}

// ─── labels: a format's id prefixes renamed to Enscribe's ("`labels`", notes/specs/interchange.md) ──
//
// The table's `labels` are the one statement of the renaming; the code knows no prefix. Only the prefix
// is renamed, whatever element carries the id, so that a reference and a link reach their target.

let _labels = null; // per run: the labels of the table the input is read by
/** An id with its format's prefix renamed to Enscribe's; an id with no prefix of the labels as it stands. */
function renameLabel(id) {
  // A prefix that maps to nothing (a kind with no element, `'cnj-': ~`) leaves the id as written.
  for (const [theirs, ours] of Object.entries(_labels ?? {})) if (id.startsWith(theirs)) return ours === null ? id : ours + id.slice(theirs.length);
  return id;
}
/** A citation key as Quarto looks it up: its first letter small (`@Fig-x` is `@fig-x`). */
const keyAsLookedUp = (key) => key.charAt(0).toLowerCase() + key.slice(1);
/**
 * A label written as words after its node, which Pandoc leaves as text and Quarto reads: the row that
 * reads it takes it in ("What a row takes in", notes/specs/interchange.md). Per run, the words taken in,
 * which stand nowhere and are no node's words, and the label each node reads, which is its id.
 */
let _takenIn = new WeakMap(); // a list of inlines → the indices of its words taken in
let _titleIds = []; // per run: the ids of headings taken in as statements' titles, which are not kept
let _fieldMarkup = false; // per run: whether `reference-section-title` held formatting (takeInListHeading says it where the field heads the list)
let _inAppendix = false; // per run: whether the walk is under an appendix: a block it passed became one, and none ended it (mapBlocks)
let _appendixLevel = 1; // per run: the level of the heading the appendix the walk is under was made from (mapBlocks)
let _afterAppendix = false; // per run: whether a block the walk has passed took a row of `\appendix` (mapBlocks, APPENDIX_COMMAND)
let _labelOf = new WeakMap();
/** Per run: the \label commands a display's TeX holds, where its row takes them in (`math-display-tex-label`). */
let _texLabels = new WeakMap();
/** A display's labels that are not its id, which reach it (`math-display-tex-labels`; a TeX label beside Quarto's). */
const OTHER_LABELS = Symbol('the labels of a display that are not its id');
/** Take in the word at `i` of `list`: by its place, not its object, since a tree may share one node in two places. */
function takeIn(list, i) {
  if (!_takenIn.has(list)) _takenIn.set(list, new Set());
  _takenIn.get(list).add(i);
}
const isTakenIn = (list, i) => _takenIn.get(list)?.has(i) === true;
/** Spaces: what may stand between a node and its label. */
const isSpace = (x) => x?.t === 'Space' || x?.t === 'SoftBreak';
/**
 * An equation's label as Quarto reads it: `{#eq-…}`, alone in a text node after display maths, with only
 * spaces between. `{ id, list, from, to }`: the label, and the places of the words it is (the spaces
 * before it included). It reads; it takes nothing in.
 */
function equationLabel(n, at) {
  const sib = at.siblings ?? [];
  let i = sib.indexOf(n);
  if (i < 0) return null;
  const from = i + 1;
  for (i += 1; isSpace(sib[i]); i++);
  const m = sib[i]?.t === 'Str' && /^\{#(eq-[^ }]+)\}$/.exec(sib[i].c);
  return m ? { id: m[1], list: sib, from, to: i } : null;
}
/** Whether a node meets the `from` of a row of the table the run reads by, as it is loaded: a decider reads it so, naming no kind. */
function meetsRowFrom(id, n, rows = _rows) {
  const row = (rows.rowsOf(n.t) ?? []).find((r) => r.id === id);
  return Boolean(row) && meetsSelector(row.selectors.from, pandocView(n));
}
/**
 * Whether a node has an id that is not a label of the element its row makes (#187): an id that none of the table's
 * format prefixes begins whose Enscribe prefix is that element's (`fig-` is a figure's, `tbl-` a table's). A case of
 * the Quarto table reads it so, naming no kind: the element is the row's `to`, as the table states it.
 */
function idNotItsLabel(rowId, n) {
  // The id the element is given (a figure's, or else its picture's), so the case and the element agree.
  const id = VALUE_OF.id(n);
  const row = (_rows.rowsOf(n.t) ?? []).find((r) => r.id === rowId);
  const prefix = row?.selectors?.to?.name ? idPrefixOf(row.selectors.to.name) : null;
  // A table with no labels, a row that makes no element, or an element with no prefix: nothing to tell.
  const { map, target } = labelRules(INTERCHANGE[_table]?.labels);
  if (!id || (!map && !target) || !prefix) return false;
  // Under the map, an element's label begins with a prefix the map gives its element's (`fig-heron`); under `target`, it
  // begins with its prefix and a colon, as a renamed label does (`fig:heron`). The R Markdown table has both (#838).
  const byMap = Boolean(map) && Object.entries(map).some(([theirs, enscribe]) => enscribe === `${prefix}:` && id.startsWith(theirs));
  const byTarget = target && id.startsWith(`${prefix}:`);
  return !byMap && !byTarget;
}
// ─── bookdown's forms, read by the R Markdown table ("The R Markdown table", notes/specs/interchange.md) ──────
//
// The cases and what their rows take in read them; the table says which rows there are, and its labels rename what
// they give. R Markdown's own syntax is named here, as LaTeX's `\label{…}` is above: no element kind is.

/** bookdown's reference in a word: `@ref(label)`, as Pandoc gives `\@ref(label)`. */
const BOOKDOWN_REF = /@ref\(([^()\s]+)\)/g;
/** The targets of the bookdown references a word holds. */
const bookdownRefs = (word) => [...String(word ?? '').matchAll(BOOKDOWN_REF)].map((m) => m[1]);
/** bookdown's label, `(\#eq:label)`, as written in TeX or in raw content. */
const BOOKDOWN_LABEL = /\(\\#([^()\s]+)\)/g;
/** An expression knitr or Jupyter runs and replaces by its value: inline code that starts with `r` and a space or `#`, or with a language in braces ("Inline expressions"). */
const isExpression = (code) => /^(?:r[ #]|\{[A-Za-z]+\} )/.test(code);
/** bookdown's labels in a text: each label, and its text as written. */
const bookdownLabelsIn = (tex) => [...String(tex ?? '').matchAll(BOOKDOWN_LABEL)].map((m) => ({ id: m[1], text: m[0] }));
/** A code block's header options, as the Quarto reader keeps them (`options`), or ''. */
const optionsOf = (n) => (attrOf(n)[2] ?? []).find(([k]) => k === 'options')?.[1] ?? '';
/**
 * A knitr chunk's header options (`curve, echo=FALSE, fig.cap="…"`), split at the commas outside quotes and
 * brackets: its label (the first part, where it names no option, or `label=`), and each option's value as written.
 */
function chunkOptions(header) {
  const parts = [];
  let cur = '';
  let quote = null;
  let depth = 0;
  for (let i = 0; i < header.length; i++) {
    const c = header[i];
    if (quote) {
      cur += c;
      if (c === '\\' && i + 1 < header.length) cur += header[++i];
      else if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'") quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (c === ',' && depth === 0) { parts.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur.trim());
  const options = {};
  let label = null;
  // Each part as written, with the option it gives (`label` for the label written first, without a name).
  const written = [];
  parts.forEach((part, i) => {
    const eq = part.indexOf('=');
    if (eq < 0) { if (i === 0) { label = part; written.push({ name: 'label', part }); } else written.push({ name: null, part }); return; }
    options[optionName(part.slice(0, eq).trim())] = part.slice(eq + 1).trim();
    written.push({ name: optionName(part.slice(0, eq).trim()), part });
  });
  if (options.label !== undefined) label = rString(options.label) ?? label;
  return { label, options, written };
}
/**
 * A cell's options ("Code cells", notes/specs/interchange.md; #740): its header's, in knitr's form, and its option lines'
 * (cell-options.js), each by its name as knitr reads it (`fig-cap` is `fig.cap`), the option line's winning where both give
 * one, as knitr reads them. `label` is its label.
 */
export function cellOptions(n) {
  const header = chunkOptions(optionsOf(n));
  const lines = cellLineOptions(classesOf(n)[0] ?? '', n.c[1]);
  const label = typeof lines.values.label === 'string' ? lines.values.label : header.label;
  return { header, lines, label };
}
/**
 * An option the cell gives as words, and where (`line` or `header`): an option line's string, its line breaks spaces, as
 * Markdown reads them (a YAML `|` keeps them), or the header's R string; null where the place that wins gives no words (a
 * list, R code).
 */
function optionUsed(cell, name) {
  const key = optionName(name);
  if (Object.hasOwn(cell.lines.values, key)) return typeof cell.lines.values[key] === 'string' ? { text: line(cell.lines.values[key]), from: 'line' } : null;
  if (key === 'label' && cell.header.label) return { text: cell.header.label, from: 'header' };
  const text = rString(cell.header.options[key]);
  return text === null ? null : { text, from: 'header' };
}
const optionText = (cell, name) => optionUsed(cell, name)?.text ?? null;
/**
 * A cell without the options of `names` that a row read into an element: each from the place its value came from, an
 * option line out of its code, a header's part out of its `options` where `header` says (the header's label as `label`).
 * An option not read (it gave no words) and the other place's, which lost, stay as written.
 */
function withoutOptions(n, cell, names, { header = false } = {}) {
  const used = names.map((name) => [optionName(name), optionUsed(cell, name)]).filter(([, u]) => u !== null);
  const gone = new Set(used.filter(([, u]) => u.from === 'line').flatMap(([key]) => cell.lines.linesOf.get(key) ?? []));
  const code = n.c[1].split('\n').filter((_, i) => !gone.has(i)).join('\n');
  const [id, classes, kv] = attrOf(n);
  const out = new Set(used.filter(([, u]) => u.from === 'header').map(([key]) => key));
  const kept = header ? cell.header.written.filter((w) => !out.has(w.name)).map((w) => w.part).join(', ') : null;
  const kvs = header && out.size ? kv.flatMap(([k, v]) => (k !== 'options' ? [[k, v]] : kept ? [[k, kept]] : [])) : kv;
  return { t: 'CodeBlock', c: [[id, classes, kvs], code] };
}
/** An R string literal's value (`"…"` or `'…'`, with R's backslash escapes), or null where the text is R code. */
export function rString(code) {
  const m = /^(["'])((?:\\.|(?!\1)[^\\])*)\1$/s.exec(String(code ?? '').trim());
  if (!m) return null;
  const escapes = { n: '\n', t: '\t', r: '\r', 0: '\0' };
  return m[2].replace(/\\(.)/gs, (_, c) => escapes[c] ?? c);
}
let _ast = null; // per run: the tree read
let _source = null; // per run: the source the tree was read from (`{ name, text, files }`), where it is given
let _uses = new Set(); // per run: the packages and classes whose lines of the LaTeX macro file the tree was read with (#908)
let _declared; // per run: the environments the source declares as statements, each with its kind and star (declaredStatements), read once
/**
 * Per run: the rows each node said its lines for; and a cell's listing made inside the figure the cell's options frame
 * (`quarto-cell-fig`) → the rows the cell said. A cell's options are read once: its listing is not read as a labelled cell
 * again (a header's label that a line's outvoted stays in it, as written), nor says the cell's lines again.
 */
let _rowsSaid = new WeakMap();
let _listingOfCell = new WeakMap();
let _listingChunks = null; // per run, on first need: the labels of the chunks that stay listings
let _givenLabels = null; // per run, on first need: the labels the document gives
let _displayLabels = null; // per run, on first need: the labels a display's TeX gives (`\label{…}`; bookdown's `(\#…)`, given as one)
/** The labels math displays give, as written: a reference to one is to an equation. A table's caption gives none. */
function displayLabels() {
  if (!_displayLabels) {
    _displayLabels = new Set([...pandocNodes(_ast)].flatMap(({ node }) => (node.t === 'Math' && node.c[0].t === 'DisplayMath' ? labelsIn(node.c[1]) : [])));
  }
  return _displayLabels;
}
let _unnamedChunks = null; // per run, on first need: each chunk with no label → its number among them
/**
 * A chunk's label: its own, or the one knitr gives a chunk with none, `unnamed-chunk-` and its number among the
 * document's chunks with no label (the chunks of the table's `cell` row).
 */
function chunkLabelOf(n) {
  const { label } = cellOptions(n);
  if (label) return label;
  if (!_unnamedChunks) {
    _unnamedChunks = new Map();
    for (const { node } of pandocNodes(_ast)) {
      if (node.t === 'CodeBlock' && meetsRowFrom('cell', node) && !cellOptions(node).label) _unnamedChunks.set(node, _unnamedChunks.size + 1);
    }
  }
  const k = _unnamedChunks.get(n);
  return k ? `unnamed-chunk-${k}` : null;
}
/**
 * Whether a chunk makes a figure, by the figure rows of the run's table, or of the table `rows` (where the file is read):
 * bookdown's (its caption), Quarto's (a figure's label, #740), and R Markdown's words for Quarto's (#838).
 */
const chunkMakesFigure = (n, rows = _rows) => ['bookdown-figure-chunk', ...CHUNK_FIGURE_ROWS].some((id) => meetsRowFrom(id, n, rows) && CASES[id](n));
/** The rows that read a chunk labelled as a figure as the labelled block Quarto would have round it: Quarto's, and R Markdown's own words for it. */
const CHUNK_FIGURE_ROWS = ['quarto-cell-fig', 'rmarkdown-cell-fig'];
/** Whether a chunk's options give a caption, as words or as R code (`fig-cap` and `fig.cap` are one option). */
const hasCaption = (cell) => Object.hasOwn(cell.lines.values, 'fig.cap') || cell.header.options['fig.cap'] !== undefined;
/**
 * Where a chunk's caption is written as R code ("A caption written as R code"; #883): `header` where its header's
 * `fig.cap` is not one R string (`paste(…)`, `c(…)`), `line` where its option line's has the tag `!expr`; null for words, a
 * list of them, or no caption. The option line's wins, as knitr reads them.
 */
function captionCode(cell) {
  if (Object.hasOwn(cell.lines.values, 'fig.cap')) return cell.lines.values['fig.cap']?.expr !== undefined ? 'line' : null;
  const code = cell.header.options['fig.cap'];
  return code !== undefined && rString(code) === null ? 'header' : null;
}
/**
 * Whether a cell's options say that no picture is shown ("Whether a cell shows a picture"; Ariel's addition to reply 61,
 * reply 62, #883, #888): `eval` or `include` false (`FALSE` or `F` in its header, `false` in its option lines), `fig.show`
 * `hide`, or `fig.keep` `none`, the option line's winning, as knitr reads them. The one test the figure rows of both
 * formats ask: knitr shows no plot of such a cell, and Quarto makes no figure of it. Whether the code of any other draws
 * one, or how many, cannot be known without running it; `eval` given as numbers or as R code is read as showing one.
 */
function showsNoPicture(cell) {
  const says = (name, inHeader, inLine) => (Object.hasOwn(cell.lines.values, name) ? inLine(cell.lines.values[name])
    : cell.header.options[name] !== undefined && inHeader(cell.header.options[name]));
  const no = (name) => says(name, (code) => code === 'FALSE' || code === 'F', (value) => value === false);
  const is = (name, word) => says(name, (code) => rString(code) === word, (value) => value === word);
  return no('eval') || no('include') || is('fig.show', 'hide') || is('fig.keep', 'none');
}
/** The labels of the chunks that stay listings: chunks of the table's `cell` row that no figure row takes. */
function listingChunks() {
  if (_listingChunks) return _listingChunks;
  _listingChunks = new Set([...pandocNodes(_ast)].map(({ node }) => node)
    .filter((n) => n.t === 'CodeBlock' && meetsRowFrom('cell', n) && !chunkMakesFigure(n))
    .map(chunkLabelOf).filter(Boolean));
  return _listingChunks;
}
/**
 * The labels the document gives, as written: every id a node carries, every label a display's TeX holds, every bookdown
 * label raw content holds (a table's caption in raw HTML, `(\#tab:x)`), and every chunk's figure's. A reference to one of
 * them is to that element, not to what code makes.
 */
function givenLabels() {
  if (_givenLabels) return _givenLabels;
  _givenLabels = new Set();
  for (const { node } of pandocNodes(_ast)) {
    if (PANDOC_ATTR_KINDS.has(node.t) && attrOf(node)[0]) _givenLabels.add(attrOf(node)[0]);
    if (node.t === 'Math' && node.c[0].t === 'DisplayMath') for (const l of labelsIn(node.c[1])) _givenLabels.add(l);
    if (node.t === 'RawInline' || node.t === 'RawBlock') for (const l of bookdownLabelsIn(node.c[1])) _givenLabels.add(l.id);
    if (node.t === 'CodeBlock' && meetsRowFrom('bookdown-figure-chunk', node) && chunkMakesFigure(node)) {
      const label = chunkFigureLabel('bookdown-figure-chunk', node);
      if (label) _givenLabels.add(label);
    }
  }
  return _givenLabels;
}
/**
 * Whether a reference's target is what a chunk that stays a listing makes: no label the document gives, and its label
 * after its first colon (bookdown labels a chunk's table `tab:` and the chunk's label) a listing chunk's.
 */
function madeByCode(target) {
  return !givenLabels().has(target) && listingChunks().has(target.slice(target.indexOf(':') + 1));
}
/**
 * A chunk's figure's label, as bookdown labels it: the prefix of the element the row makes (its `to`, read from the
 * table, so no kind is named here; a figure's, `fig:`, is bookdown's too) and the chunk's label. The table's labels
 * rename it by that element (`labels: target`), which keeps it.
 */
function chunkFigureLabel(rowId, n) {
  const row = (_rows.rowsOf(n.t) ?? []).find((r) => r.id === rowId);
  const prefix = row?.selectors?.to?.name ? idPrefixOf(row.selectors.to.name) : null;
  const label = chunkLabelOf(n);
  return label && prefix ? `${prefix}:${label}` : null;
}
/** A flag as R reads YAML (`yes`, `true` and `on`; `no`, `false` and `off`; any case), which Pandoc gives as a word: true, false, or null. */
function rYamlFlag(word) {
  if (/^(?:yes|true|on)$/i.test(word ?? '')) return true;
  if (/^(?:no|false|off)$/i.test(word ?? '')) return false;
  return null;
}
/** The output formats an `output` entry names, in Pandoc's order: a map's keys, or the one name it is; none where it is absent. */
const outputFormats = (value) => (value?.t === 'MetaMap' ? Object.keys(value.c) : [metaScalar(value)].filter(Boolean));
/** The output format an `output` entry names, its first (outputFormats), and that format's options. */
function outputFormat(value) {
  const [first = null] = outputFormats(value);
  return { format: first, options: value?.t === 'MetaMap' && value.c[first]?.t === 'MetaMap' ? value.c[first].c : {} };
}
/**
 * Whether R Markdown's output format numbers the sections: the first format `output` names (Pandoc's tree keeps a
 * map's keys in alphabetical order, not as written), by its `number_sections`, else by the table's `numbered-outputs`.
 */
function outputNumbering(value) {
  const { format, options } = outputFormat(value);
  if (!format) return null;
  const set = options.number_sections !== undefined ? rYamlFlag(metaScalar(options.number_sections)) : null;
  const numbered = set !== null ? set : (INTERCHANGE[_table]?.['numbered-outputs'] ?? []).includes(format);
  return numbered ? 'true' : null;
}

/** An item of a citation whose key is a label of the table. */
const isLabelItem = (it) => Object.keys(_labels ?? {}).some((p) => keyAsLookedUp(it.citationId).startsWith(p));
/** A citation each of whose keys is a label of the table: a reference. */
const allLabels = (n) => n.c[0].length > 0 && n.c[0].every(isLabelItem);
/** A citation some of whose keys are labels and some works: both (#638). */
const someLabels = (n) => n.c[0].some(isLabelItem) && !n.c[0].every(isLabelItem);

/**
 * The Quarto table's statements, read from its own rows by their shape, so that a kind added to the table
 * needs no line of code (reply 29-13): a row whose `to` names a theorem-like element (the vocabulary's
 * `theorem-family`). Without a case, it makes the element (`quarto-thm`); with a case, it adds to it: the
 * statement's classes and attributes (`quarto-thm-attributes`). Its title is its `<name>`, read as any inline content
 * is (buildStatement), so no row says anything of it. A row with a `word` is a kind with no element (read where the
 * line is said, NAMED_IN_LINE).
 */
const QUARTO_OWN_ROWS = (INTERCHANGE.quarto?.import ?? []).filter((r) => !(INTERCHANGE.pandoc?.import ?? []).some((p) => p.id === r.id));
/** The R Markdown table's own rows: bookdown's blocks, read by their class, and their cases, built as the Quarto table's are (#700). */
const RMARKDOWN_OWN_ROWS = (INTERCHANGE.rmarkdown?.import ?? []).filter((r) => !(INTERCHANGE.quarto?.import ?? []).some((q) => q.id === r.id));
const STATEMENT_OWN_ROWS = [...QUARTO_OWN_ROWS, ...RMARKDOWN_OWN_ROWS];
const isStatementRow = (r) => VOCABULARY[r.selectors?.to?.name]?.category === 'theorem-family';
const QUARTO_ATTRIBUTE_ROWS = STATEMENT_OWN_ROWS.filter((r) => isStatementRow(r) && r.variant !== undefined);
/**
 * The Quarto table's callouts (#820), read from its own rows by their shape, as its statements are: a row whose `to` names
 * `aside`, one that maps and one that says the settings for the callout's looks, for each kind.
 */
const QUARTO_CALLOUT_ROWS = QUARTO_OWN_ROWS.filter((r) => r.selectors?.to?.name === 'aside' && r.variant !== undefined);
/** A statement's own class: the class of the row that makes its element by a class (`Div.proof`, `proof`), if any. */
const OWN_CLASS = Object.fromEntries(STATEMENT_OWN_ROWS.filter((r) => isStatementRow(r) && r.variant === undefined && r.selectors.from.classes.length === 1)
  .map((r) => [r.selectors.to.name, r.selectors.from.classes[0]]));

const CASES = {
  // The Quarto table (quarto.yaml): a citation of labels is a reference.
  xref: allLabels,
  'xref-and-cite': someLabels,
  'math-display-label': (n, at) => equationLabel(n, at) !== null,
  // Pandoc's `cite-markup` and `cite-mixed`, for a citation that is not a reference (a reference keeps its
  // words' markup and each key's form).
  'cite-markup-of-works': (n) => !n.c[0].some(isLabelItem) && CASES['cite-markup'](n),
  'cite-mixed-of-works': (n) => !n.c[0].some(isLabelItem) && CASES['cite-mixed'](n),
  // A key-value attribute that no row the block meets keeps: the presence tests in the `to` of the rows
  // of its kind, without a case, whose `from` it meets (the Quarto table's `cell` keeps `options`). An
  // attribute from another format whose name an Enscribe attribute has is not that attribute.
  'code-block-attributes': (n) => {
    const view = pandocView(n);
    const kept = new Set((_rows.rowsOf('CodeBlock') ?? []).filter((r) => r.variant === undefined && meetsSelector(r.selectors.from, view))
      .flatMap((r) => r.selectors.to.attrs.filter((a) => a.op === 'present').map((a) => a.name)));
    return kvs(n).some(([k]) => !kept.has(k));
  },
  // Quarto's (quarto.yaml): inline code a knitr or Jupyter run would replace with its value. Pandoc
  // reads it as ordinary inline code, so the case reads its text (interchange.md, "The Quarto table").
  'code-expression': (n) => isExpression(n.c[1]),
  'raw-block-comment': (n) => onlyComment(n.c[0], n.c[1]),
  'bullet-list-loose': (n) => looseItems(n.c),
  'ordered-list-style': (n) => ['LowerAlpha', 'UpperAlpha', 'LowerRoman', 'UpperRoman'].includes(n.c[0][1].t),
  'ordered-list-loose': (n) => looseItems(n.c[1]),
  'definition-list-loose': (n) => n.c.some(([, defs]) => looseItems(defs)),
  // A heading inside a quotation is a paragraph, after `\appendix` too: an appendix is made only from a
  // heading in the flow of the document. (header-appendix's own `from` names the first level.) A heading marked
  // as an appendix (`{.appendix}`, #758) is one, at whatever level it stands.
  // Under an appendix (at.inAppendix), the headings below its own are read one level up, as Enscribe's export
  // writes them (`##` a section of the appendix). A heading of the marked appendix's level or above (at.appendixLevel)
  // that is not marked ends it, and is read at its own level; after `\appendix` none ends.
  'header-nested header-appendix header-appendix-marked header-appendix-2 header-appendix-3 header-appendix-4 header-appendix-deep': (n, at) => {
    if (nestedHeading(n, at)) return 'header-nested';
    if (classesOf(n).includes('appendix')) return 'header-appendix-marked';
    if (at.afterAppendix === true && n.c[0] === 1) return 'header-appendix';
    if (at.inAppendix !== true) return null;
    if (at.afterAppendix !== true && n.c[0] <= at.appendixLevel) return null;
    return n.c[0] === 2 ? 'header-appendix-2' : n.c[0] === 3 ? 'header-appendix-3' : n.c[0] === 4 ? 'header-appendix-4' : 'header-appendix-deep';
  },
  // A heading's classes, but the mark of an appendix in the flow, which the appendix spends (header-appendix-marked).
  'header-attributes': (n, at) => classesOf(n).some((c) => c !== 'unnumbered' && c !== 'unlisted' && !(c === 'appendix' && !nestedHeading(n, at))) || kvs(n).length > 0,
  // The list of references (div-refs): where it does not stand as the whole of a section of its own, before
  // the document's end or its appendices.
  'div-refs-moved': (n, at) => listPlace(n, at).moved,
  'div-refs-own-heading': (n, at) => listPlace(n, at).heading === null,
  'div-refs-attributes': (n) => classesOf(n).length > 0 || kvs(n).length > 0,
  'code-language': (n) => Boolean(attrOf(n)[0]) || classesOf(n).length > 0,
  'code-attributes': (n) => classesOf(n).length > 1 || kvs(n).length > 0,
  'math-display-alone': (n, at) => alone(at),
  'math-display-wrapped': (n, at) => at.wrappers > 0,
  'math-display-environment': (n) => displayEnvironment(n) !== null,
  'math-display-multline': (n) => isMultline(n),
  'math-display-tex-label': (n) => labelsIn(n.c[1]).length >= 1,
  'math-display-tex-labels': (n) => labelsIn(n.c[1]).length > 1,
  'math-display-tex-label-tag': (n) => labelsIn(n.c[1]).length >= 1 && TAG.test(withoutComments(n.c[1])),
  'math-display-tex-label-nonumber': (n) => labelsIn(n.c[1]).length >= 1 && numberedRows(n) === 0,
  // The LaTeX table's displays ("The LaTeX table").
  'latex-math-unnumbered': (n) => !latexNumbers(n),
  'latex-math-nonumber': (n) => latexNumbers(n) && numberedRows(n) === 0,
  'latex-math-tag': (n) => TAG.test(withoutComments(n.c[1])),
  'latex-math-rows': (n) => numbersRows(n) && numberedRows(n) > 1,
  'latex-ref-list': (n) => (kvs(n).find(([k]) => k === 'reference')?.[1] ?? '').includes(','),
  // A starred statement (`remark*`): its class seen without the `*`, with `starred` ("Selectors"). LaTeX's
  // proof has no starred form.
  // How LaTeX numbers a statement, decided together ("Cases decided together"): a starred one is
  // unnumbered (`latex-<kind>-starred`), and one with no star is numbered, which a row says only for an
  // element that has no document setting (`latex-remark-numbered`; the document's line numbers the rest, #836).
  // At most one holds for a block: the one of its class, as the view sees it, and its star.
  ...(() => {
    const ids = LATEX_STATEMENTS.flatMap((kind) => [`latex-${kind}-starred`, `latex-${kind}-numbered`])
      .filter((id) => (INTERCHANGE.latex?.import ?? []).some((r) => r.id === id));
    return { [ids.join(' ')]: (n) => {
      const view = pandocView(n);
      const id = `latex-${view.classes[0]}-${view.attrs.get('starred') === 'true' ? 'starred' : 'numbered'}`;
      return ids.includes(id) ? id : null;
    } };
  })(),
  // A statement's classes and attributes other than its element's own class (`proof`, `remark`, which a
  // `prf-` or a `rem-` block may carry too) and `name=`.
  ...Object.fromEntries(QUARTO_ATTRIBUTE_ROWS.map((r) => [r.id,
    (n) => kvs(n).some(([k]) => k !== 'name') || classesOf(n).some((c) => c !== OWN_CLASS[r.selectors.to.name])])),
  // Quarto's reading of its blocks (#820), one decider, so that its rows are decided together: a callout by its class
  // (the row of its own kind, the one that says its settings where it has any: attributes other than `title=`, classes
  // other than its own), else a float by its label's prefix (`parse_float_div`), and, for a table, whether the block holds
  // one, and whether more.
  [['quarto-fig quarto-lst quarto-tbl quarto-tbl-other-blocks quarto-tbl-no-table', ...QUARTO_CALLOUT_ROWS.map((r) => r.id)].join(' ')]: (n) => {
    const own = QUARTO_CALLOUT_ROWS.find((r) => classesOf(n).includes(r.selectors.from.classes[0]))?.selectors.from.classes[0];
    if (own) {
      const settings = kvs(n).some(([k]) => k !== 'title') || classesOf(n).some((c) => c !== own);
      return QUARTO_CALLOUT_ROWS.find((r) => r.selectors.from.classes[0] === own && (r.disposition !== 'maps') === settings)?.id ?? null;
    }
    const id = attrOf(n)[0];
    if (id.startsWith('fig-')) return 'quarto-fig';
    if (id.startsWith('lst-')) return 'quarto-lst';
    if (!id.startsWith('tbl-')) return null;
    const t = tableFrame(n);
    return !t ? 'quarto-tbl-no-table' : t.extra.length ? 'quarto-tbl-other-blocks' : 'quarto-tbl';
  },
  // Its kind as the view sees it (a starred one without its `*`): a kind with a row of its own is known.
  'latex-theorem-unknown': (n) => theoremShaped(n) && !_rows.rowsOf('Div')?.some((r) => r.variant === undefined
    && r.selectors.from.attrs.length === 0 && r.selectors.from.classes.length === 1 && r.selectors.from.classes[0] === pandocView(n).classes[0]),
  // Pandoc's log ("The LaTeX table"): where an entry stands, a package or a class, and a command the
  // reading table's macro file defines (condition 4 of "The macro file").
  // A setting of the preamble that no row of its own takes (the template's numbering line has one).
  'latex-skipped-preamble': (n) => n.stands === 'preamble' && !(_rows.rowsOf('SkippedContent') ?? []).some((r) => r.variant === undefined
    && r.selectors.from.attrs.length > 0 && meetsSelector(r.selectors.from, pandocView(n))),
  // The list's marks ("The LaTeX table"): its options, carried in the mark, and a list placed elsewhere than
  // where its mark stands, by the rules of "The list of references".
  'latex-printbibliography-options': (n) => lineHasWords(n.c[1] ?? []),
  'latex-printbibliography-moved': (n, at) => listMarkMoved(n, at),
  'latex-bibliography-moved': (n, at) => listMarkMoved(n, at),
  // An environment whose content Pandoc keeps: its entry is its `\begin{…}` alone (one read as verbatim
  // holds its `\end{…}` too).
  'latex-skipped-environment': (n) => n.stands === 'body' && /^\\begin\{[^{}]*\}/.test(n.entry?.contents ?? '') && !n.entry.contents.includes('\\end{'),
  'latex-package': (n) => /\.(?:sty|cls)$/i.test(n.entry?.path ?? ''),
  'latex-macro-ours': (n) => macroCommandsOf(_table, _uses).has(n.entry?.name),
  'link-attributes': (n) => classesOf(n).some((c) => !AUTOLINK_CLASSES.includes(c)) || kvs(n).some(([k]) => !CROSS_REFERENCE_KVS.includes(k)),
  'link-image': (n) => holdsImage(n.c[1]),
  'raw-inline-comment': (n) => onlyComment(n.c[0], n.c[1]),
  // bookdown's forms (the R Markdown table): a chunk's figure, and its reference, decided together with a reference to
  // what a chunk that stays a listing makes.
  // A chunk with a caption, whatever it is written as and whatever the chunk is named, unless its options say that no
  // picture is shown (reply 61 and Ariel's addition to it, #883): the one case of whether a chunk is a figure in an `.Rmd`.
  // A cell's options are read once: the listing made inside the figure they frame is no figure again, though a caption
  // written as R code stays among its options.
  'bookdown-figure-chunk': (n) => { if (_listingOfCell.has(n)) return false; const cell = cellOptions(n); return hasCaption(cell) && !showsNoPicture(cell); },
  // The Quarto table's cell labelled by its own options (#740), as Quarto's cross-references name a figure and a table
  // (`fig-`, `tbl-`): the label is the cell's own option, which no row's `from` reads.
  // It is no figure where the cell's options say that no picture is shown, as Quarto makes none (reply 62, #888).
  'quarto-cell-fig': (n) => !_listingOfCell.has(n) && /^fig-/.test(cellOptions(n).label ?? '') && !showsNoPicture(cellOptions(n)),
  // R Markdown's words for it: a figure only where bookdown's row makes one, by its caption (replies 60 and 61, #838, #883).
  'rmarkdown-cell-fig': (n) => CASES['quarto-cell-fig'](n) && CASES['bookdown-figure-chunk'](n),
  'quarto-cell-tbl': (n) => !_listingOfCell.has(n) && /^tbl-/.test(cellOptions(n).label ?? ''),
  'bookdown-ref bookdown-ref-to-code bookdown-ref-equation': (n) => {
    const targets = bookdownRefs(n.c);
    if (!targets.length) return null;
    if (targets.some(madeByCode)) return 'bookdown-ref-to-code';
    return targets.some((t) => displayLabels().has(t)) ? 'bookdown-ref-equation' : 'bookdown-ref';
  },
  // Tables.
  'table-spans': (n) => {
    const t = tableParts(n);
    return t.headRows.length > 1 || tableCells(t).some((c) => c[2] > 1 || c[3] > 1) || t.headRows.some((row) => (row[1] ?? []).some(cellHasMarkup));
  },
  'table-cell-blocks': (n) => { const cells = tableCells(tableParts(n)); return cells.length > 1 && cells.some((c) => !isLine(c[4])); },
  'table-layout': (n) => { const cells = tableCells(tableParts(n)); return cells.length === 1 && !isLine(cells[0][4]); },
  'table-caption-blocks': (n) => !isLine(tableParts(n).caption[1] ?? []),
  'table-alignment': (n) => { const t = tableParts(n); return t.colspecs.some((cs) => cs[0].t !== 'AlignDefault') || tableCells(t).some((c) => c[1].t !== 'AlignDefault'); },
  'table-widths': (n) => tableParts(n).colspecs.some((cs) => cs[1].t !== 'ColWidthDefault'),
  'table-attributes': (n) => {
    const t = tableParts(n);
    return hasClassesOrKvs(t.attr) || [t.head[0], t.foot[0], ...t.bodies.map((b) => b[0]), ...tableRows(t).map((r) => r[0]), ...tableCells(t).map((c) => c[0])].some(hasAttributes);
  },
  'table-row-heads': (n) => tableParts(n).bodies.some((b) => b[1] > 0),
  'table-bodies': (n) => { const t = tableParts(n); return t.bodies.length > 1 || t.bodies.some((b) => (b[2] ?? []).length > 0); },
  'table-short-caption': (n) => n.c[1][0] != null,
  'table-foot': (n) => tableParts(n).footRows.length > 0,
  // Figures and images.
  'figure-image-attributes': (n) => {
    const img = figurePicture(n);
    return hasClassesOrKvs(n.c[0]) || Boolean(img && (classesOf(img).length > 0 || kvs(img).some(([k]) => k !== 'width') || img.c[2][1]));
  },
  'figure-panels': (n) => figureImages(n).length > 1,
  // #748: a figure whose picture's width is none, said by a row of its own: a line that says a picture's width was not
  // kept serves the author better than one about a figure's attributes in general.
  'figure-width-unread': (n) => widthUnread(figurePicture(n)),
  'latex-figure-width-line': (n) => {
    const width = imageKv(figurePicture(n), 'width');
    return LINE_SHARE.test(String(width ?? '').trim()) && importedWidth(width) != null;
  },
  'figure-body': (n) => figureImages(n).length === 0 || (n.c[2] ?? []).some((b) => !onlyImages(b)),
  'figure-short-caption': (n) => n.c[1][0] != null,
  // What LaTeX leaves without a number, under the LaTeX table's line that numbers its kinds ("Numbering on import",
  // interchange.md; #836): a figure or a table with no caption.
  'latex-figure-uncaptioned': (n) => (n.c[1][1] ?? []).length === 0,
  'latex-table-uncaptioned': (n) => (tableParts(n).caption[1] ?? []).length === 0,
  // Quarto prints no number for a proof or a remark, even with its label: the label would number it here.
  'quarto-prf-labelled': (n) => Boolean(attrOf(n)[0]),
  'quarto-rem-labelled': (n) => Boolean(attrOf(n)[0]),
  // The same, labelled by its class with any id (`::: {.proof #x}`; bookdown's `::: {.remark #my-remark}`).
  'quarto-proof-labelled': (n) => Boolean(attrOf(n)[0]),
  'quarto-remark-labelled': (n) => Boolean(attrOf(n)[0]),
  'image-alone': (n, at) => imageAlone(n, at),
  // The Quarto table's figure and table whose id is not its kind's label (#187): not numbered, as Quarto leaves them.
  'figure-other-id': (n) => idNotItsLabel('figure-other-id', n),
  'table-other-id': (n) => idNotItsLabel('table-other-id', n),
  // The Quarto table's picture alone in its paragraph (#187, C1): `figure-bare` where it meets that row's `from` (a
  // figure's label), else `quarto-image-alone` (the row of Pandoc's tree for a picture alone, overridden there).
  'quarto-image-alone figure-bare': (n, at) => (!imageAlone(n, at) ? null : meetsRowFrom('figure-bare', n) ? 'figure-bare' : 'quarto-image-alone'),
  'image-attributes': (n) => Boolean(n.c[2][1]) || classesOf(n).length > 0 || kvs(n).some(([k]) => k !== 'width'),
  // #748: an image whose width is none, alone or in running text, said by a row of its own, as image-attributes says its
  // other attributes: a line that says a picture's width was not kept serves the author better than one about attributes.
  'image-width-unread': (n) => widthUnread(n),
  // Citations.
  'cite-markup': (n) => n.c[0].some((it) => !plainWords(it.citationPrefix) || !plainWords(it.citationSuffix))
    || (n.c[0].length > 1 && n.c[0].some((it) => endsWithComma(line(wordsOf(it.citationPrefix))))),
  'cite-mixed': (n) => new Set(n.c[0].map((it) => it.citationMode?.t)).size > 1,
  // A request for every work (`@*`), alone or beside works asked for by name.
  'meta-nocite-all': (n) => asksForEveryWork(n.value),
  // The metadata. An entry given as blocks, where its element holds a line ("The metadata").
  'meta-author-map': (n) => metaItems(n.value).some((v) => v.t === 'MetaMap'),
  // Works are maps of their fields; anything else under `references` is no record of a work (the main row).
  'meta-references-works meta-references-markup'(n) {
    const works = metaItems(n.value);
    if (!works.every((v) => v.t === 'MetaMap')) return null;
    return metaContent(n.value).every(([family, nodes]) => family === INLINES && isCslText(nodes)) ? 'meta-references-works' : 'meta-references-markup';
  },
  // An author given as a map is meta-author-map's; any other such field's map is its own row's.
  ...Object.fromEntries(['title', 'subtitle', 'author', 'date', 'keywords', 'lang', 'reference-section-title'].map((key) => [`meta-${key}-blocks`, givenAsBlocks(key !== 'author')])),
};

/**
 * Every table that reads Pandoc's tree, loaded: the table of Pandoc's tree, and each table that extends
 * it, with the rows it inherits ("`extends`", notes/specs/interchange.md). A table is loaded with the
 * cases of its own rows and of those it inherits, and a case that names a row of no table loaded is
 * refused, as is a tie, or a row with a case and none for it (loadPandocRows).
 */
export function loadPandocTables(interchange, cases) {
  // A table reads Pandoc's tree when its chain reaches it: the table of Pandoc's tree, and each that extends it,
  // directly or through another (R Markdown through Quarto; "`extends`").
  const names = Object.keys(interchange).filter((n) => (interchange[n].chain ?? [n]).includes('pandoc'));
  const cased = (rows) => new Set(rows.filter((r) => r.variant !== undefined).map((r) => r.id));
  // A case names one row; a decider several (their ids, a space between them): a table is given every
  // case and decider that names a row of its own, and the loader holds a decider to all of its rows.
  for (const key of Object.keys(cases)) {
    if (!names.some((n) => namedRows(key).some((id) => cased(interchange[n].import ?? []).has(id)))) {
      const what = namedRows(key).length > 1 ? 'a decider' : 'a case';
      throw new Error(`the importer has ${what} named ${key}, and no table that reads Pandoc's tree has a row with a case of ${what === 'a case' ? 'that id' : 'those ids'}`);
    }
  }
  return Object.fromEntries(names.map((n) => {
    const rows = interchange[n].import ?? [];
    const own = cased(rows);
    const label = n === 'pandoc' ? "the table of Pandoc's tree" : `the ${interchange[n].name} table`;
    return [n, loadPandocRows(rows, Object.fromEntries(Object.entries(cases).filter(([key]) => namedRows(key).some((id) => own.has(id)))), label, interchange[n].text ?? [])];
  }));
}

/** The tables, loaded once: the importer refuses to load on a tie or on a case that names no row. */
const PANDOC_TABLES = loadPandocTables(INTERCHANGE, CASES);
/** The table of Pandoc's tree, loaded. */
export const PANDOC_ROWS = PANDOC_TABLES.pandoc;
/** The cases of the rows given: those of their rows with a `variant`, and each decider that names one of them. */
export const casesFor = (rows) => Object.fromEntries(Object.entries(CASES).filter(([key]) => namedRows(key).some((id) => rows.some((r) => r.id === id && r.variant !== undefined))));
/** The cases of the table of Pandoc's tree's rows. */
export const PANDOC_CASES = casesFor(INTERCHANGE.pandoc.import);
/** Every case the importer has, for every table it loads. */
export { CASES as IMPORTER_CASES };

// ─── AST → Enscribe mdast ───────────────────────────────────────────────────

const _dropped = new Set(); // with no sink, each row's message is printed once to the console
let _onDropped = null; // per-run (#412); convertPandoc is synchronous and non-reentrant
let _onTaken = null; // per run: (node, { deciding, adding }) for each node the rows map (the guard reads it)
let _paths = null; // per run: { source, target }, the folders of "Paths an import writes"
let _rows = PANDOC_ROWS; // per run: the table the input is read by (convertPandoc's `table`)
let _table = 'pandoc'; // per run: that table's name
let _marks = false; // per run: the table has a macro file, so a span of the reserved prefix is a mark (isMark)
let _tables = PANDOC_TABLES; // per run: the tables loaded, of which `_rows` is one
/**
 * The table whose rule renames an element's label, where it is not the document's: a piece's, and a display's whose
 * id is a `\label` in its TeX ("LaTeX written in Markdown", Labels).
 */
const READ_BY = Symbol('the table that read it');

/** What `map` maps, read by the table `name` while it runs: the rows, cases and macro marks of that table. */
function withTable(name, map) {
  const was = [_rows, _table, _marks];
  [_rows, _table, _marks] = [_tables[name], name, hasMarks(name)];
  try { return map(); } finally { [_rows, _table, _marks] = was; }
}
// ─── A Quarto project's metadata (#906; "The Quarto table", "A project's metadata") ─────────────────

/** The names a Quarto project's own file may have, in the order Quarto looks for them. */
const PROJECT_FILES = ['_quarto.yml', '_quarto.yaml'];
/** The metadata entries whose values are paths, read from the folder of the file that names them. */
const PATH_ENTRIES = ['bibliography', 'csl'];
/** The names of a folder's own metadata file. */
const FOLDER_FILES = ['_metadata.yml', '_metadata.yaml'];
/** What Quarto leaves out of a project's metadata before Pandoc reads it (`format:` is kept: the import reads its numbering), and the entries that name more files. */
const LEFT_OUT_ENTRIES = ['project', 'website', 'about', 'metadata-files', 'metadata-file'];
/** YAML as Quarto reads it: JSON's schema, so a date stays the text it is, with Quarto's tag `!expr`, whose value is kept as typed. */
const QUARTO_YAML_SCHEMA = yaml.JSON_SCHEMA.extend([new yaml.Type('!expr', { kind: 'scalar', construct: (code) => `!expr ${code}` })]);
const isPlainFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
const isFolder = (path) => { try { return statSync(path).isDirectory(); } catch { return false; } };
const isMapValue = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The Quarto project a document belongs to: the nearest folder, from the document's own up, that holds the project's
 * file (PROJECT_FILES); null where none does. `files`: that file, then the `_metadata.yml` of each folder between the
 * project's and the document's, the document's own included, and the project folder's own only for a document in it
 * (#955), in the order Quarto merges them; `layers`: what each of them gives the document, its file
 * named from the document's folder (`file`) and its metadata (`metadata`): without the entries Quarto keeps from Pandoc
 * (LEFT_OUT_ENTRIES), a path (PATH_ENTRIES) read from the folder of the file that names it and written from the
 * document's. The reader merges the layers and then the document's own front matter, as Quarto merges them
 * (quarto.lua, `with_project`): the rule has that one place. `unread`: the project's files the import does not read,
 * from the document's folder: a `_quarto.yml.local`, a profile's `_quarto-<name>.yml`, a `_variables.yml`, the files a
 * `metadata-files:` entry names, and a file that is no YAML map.
 */
export function quartoProject(inputPath) {
  const docFolder = dirname(resolve(inputPath));
  const folders = [];
  let projectFile = null;
  for (let at = docFolder; ; at = dirname(at)) {
    folders.unshift(at);
    projectFile = PROJECT_FILES.map((name) => join(at, name)).find(isPlainFile) ?? null;
    if (projectFile || dirname(at) === at) break;
  }
  if (!projectFile) return null;
  const fromDocument = (path) => relative(docFolder, path).split(sep).join('/');
  const root = folders[0];
  const unread = new Set(readdirSync(root).filter((name) => /^_quarto(-[^.]+)?\.ya?ml(\.local)?$/.test(name) && !PROJECT_FILES.includes(name)
    || name === '_variables.yml' || name === '_variables.yaml').map((name) => fromDocument(join(root, name))));
  // Quarto reads a folder's `_metadata.yml` for a document in that folder and in each folder below it, but the project
  // folder's own only for a document in that folder (quarto-cli, `directoryMetadataForInputFile`; #955, the rule from pull
  // request #956). `folders` runs from the project's down to the document's own.
  const metadataFolders = folders.length === 1 ? folders : folders.slice(1);
  const files = [projectFile, ...metadataFolders.map((f) => FOLDER_FILES.map((name) => join(f, name)).find(isPlainFile)).filter(Boolean)];
  const layers = [];
  for (const file of files) {
    let data;
    try { data = yaml.load(readFileSync(file, 'utf8'), { schema: QUARTO_YAML_SCHEMA }); } catch { data = undefined; }
    // An empty file holds nothing; a file that is no YAML map, or no YAML at all, is not read, and is named.
    if (data === null) continue;
    if (!isMapValue(data)) { unread.add(fromDocument(file)); continue; }
    const own = Object.fromEntries(Object.entries(data).filter(([key]) => !LEFT_OUT_ENTRIES.includes(key)));
    for (const key of ['metadata-files', 'metadata-file']) {
      for (const name of [data[key] ?? []].flat()) unread.add(fromDocument(resolve(dirname(file), String(name))));
    }
    // A path is read from the folder of the file that names it, where such a file is there, as Quarto reads it.
    const toDocument = (v) => (typeof v === 'string' && !isAbsolute(v) && isPlainFile(resolve(dirname(file), v)) ? fromDocument(resolve(dirname(file), v)) : v);
    for (const key of PATH_ENTRIES) {
      if (Object.hasOwn(own, key)) own[key] = Array.isArray(own[key]) ? own[key].map(toDocument) : toDocument(own[key]);
    }
    if (Object.keys(own).length) layers.push({ file: fromDocument(file), metadata: own });
  }
  return { files, layers, unread: [...unread].sort() };
}

/** What the run says once of the project's files the import does not read ("A project's metadata"). */
function projectUnread(project) {
  const profile = project.unread.some((f) => /(^|\/)_quarto-[^/]+\.ya?ml$/.test(f)) ? '; Quarto reads a profile\'s file only while that profile is active' : '';
  return { level: 'WARNING', text: `A file of the Quarto project is not read: ${project.unread.map((f) => `\`${f}\``).join(', ')}. The document takes the metadata of the project's \`_quarto.yml\` and of the \`_metadata.yml\` Quarto reads for it only${profile}.`, count: 1 };
}

/**
 * The Quarto project whose metadata a read of `inputPath` with `fromFormat` takes (quartoProject): the Quarto reader's
 * reads only; null for any other read, or for a document of no project. runPandoc, the stored trees' hash and the
 * real papers' check ask it, so the rule has one place.
 */
export function projectOfRead(inputPath, fromFormat) {
  return readsQuarto(fromFormat) ? quartoProject(inputPath) : null;
}

/**
 * What the project's files give the document (quartoProject, `layers`), as the reader is given it: a JSON list of each
 * layer's file and its metadata as front matter alone, which the reader reads as it reads the document's own front
 * matter, then merges (quarto.lua, `with_project`); null where the project gives the document nothing, or there is no
 * project, and the reader is given no file. A stored tree holds its hash (`project-sha256`; #943), as one of a LaTeX
 * file holds the hash of what Pandoc was given (`restated-sha256`).
 */
export function projectMetadataText(project) {
  if (!project?.layers.length) return null;
  return JSON.stringify(project.layers.map(({ file: name, metadata }) => ({ file: name, text: `---\n${yaml.dump(metadata)}---\n` })));
}

/**
 * That text, written into the call's own folder (`own`; never the author's), for the reader. Pandoc's `--metadata-file`
 * is not used: it lets a document's list replace the file's, where Quarto joins the two (measured, Pandoc 3.10).
 */
function projectMetadataFile(text, own) {
  const file = join(own, 'project-metadata.json');
  // A temporary file of the call's: through the guarded writer (#918).
  writeFileGuarded(file, text);
  return file;
}

/**
 * A piece of LaTeX of a document of another format, mapped where it stands ("LaTeX written in Markdown"): what its
 * root holds, by the LaTeX table; each element it builds is marked as the LaTeX table's, so its label is renamed as
 * that table renames one. The root builds nothing of its own, as a document's root does not.
 */
function readPiece(map) {
  const built = withTable('latex', map);
  for (const tag of tagsOf({ type: 'root', children: [built].flat() })) tag[READ_BY] ??= 'latex';
  return built;
}

/**
 * The loss mark, `<lost what=… | words>` (packages/ehtml/elements/lost.md; #187 item 15): a tag of the
 * vocabulary, so the .emd keeps it, it reads back as itself, and it does not end a tag it stands in.
 * At block position it is a paragraph holding only the mark, as the parser reads such a line.
 */
function lostMark(what, words, block) {
  const mark = { ...makeTag('lost', [text(words)], { kwargs: { what } }), paragraphUnwrapped: true };
  return block ? { type: 'paragraph', children: [mark] } : mark;
}

const text = (value) => ({ type: 'text', value });

/**
 * The words of Pandoc nodes, by Pandoc's schema, as written: a space for a space or a break, the text of
 * code and of mathematics, a space between two blocks. Raw content is written for another format and
 * holds no words.
 */
function wordsOf(nodes) {
  let out = '';
  for (const [i, x] of (nodes ?? []).entries()) {
    if (!x || typeof x !== 'object' || isTakenIn(nodes, i)) continue;
    let words;
    if (x.t === 'Str') words = x.c;
    else if (x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'LineBreak') words = ' ';
    else if (x.t === 'Code' || x.t === 'Math' || x.t === 'CodeBlock') words = x.c[1];
    else if (x.t === 'RawInline' || x.t === 'RawBlock') words = '';
    // A citation's words are itself, as Pandoc's citation syntax writes it (`see @key, p. 4`).
    else if (x.t === 'Cite') words = citeItems(x);
    else words = (PANDOC_CONTENT[x.t]?.(x.c) ?? []).map(([, list]) => wordsOf(list)).filter((w) => w !== '').join(' ');
    // A block stands apart from what is beside it.
    out += BLOCK_KINDS.has(x.t) ? ` ${words} ` : words;
  }
  return out;
}
/** Pandoc's block kinds (pandoc-types 1.23). */
export const BLOCK_KINDS = new Set(['Plain', 'Para', 'LineBlock', 'CodeBlock', 'RawBlock', 'BlockQuote', 'OrderedList', 'BulletList',
  'DefinitionList', 'Header', 'HorizontalRule', 'Table', 'Figure', 'Div']);
/** Words as they read in a line: each run of space one space, none at the ends. */
const line = (s) => s.replace(/\s+/g, ' ').trim();

/**
 * A path the document names for Enscribe to read, as the import writes it: relative to the folder of the
 * `.emd` ("Paths an import writes", notes/specs/interchange.md). An absolute path, and an address with
 * a scheme, as they stand.
 */
function pathFor(p) {
  if (!_paths || !p || isAbsolute(p) || /^[a-z][a-z0-9+.-]*:/i.test(p)) return p;
  return relative(_paths.target, resolve(_paths.source, p)).split('\\').join('/') || '.';
}

/**
 * The readers whose file holds its pictures inside it: Word, OpenDocument, EPUB and RTF the pictures they name, a notebook
 * those its cells printed and those attached to them. The one list (#677; "The call to Pandoc"): for a file one of them
 * reads, the call writes the pictures out, and the import writes them beside its output.
 */
export const HOLDS_PICTURES_INSIDE = new Set(['docx', 'odt', 'epub', 'rtf', 'ipynb']);
/** A reader by its name alone, in lower case as Pandoc reads it: `docx+styles`, `DOCX` and a path to `docx` are `docx`. */
export const readerName = (reader) => basename(String(reader ?? '')).replace(/[+-].*$/, '').toLowerCase();
/** The filter of Enscribe's that writes the pictures a file holds inside (the call's `media`); its hash is in each stored record it made. */
export const MEDIA_FILTER = fileURLToPath(new URL('./pandoc-media.lua', import.meta.url));
/** Whether a reader reads Word files. */
export const readsWord = (reader) => readerName(reader) === 'docx';
/** The filter of Enscribe's that says what Pandoc's reader of Word files leaves out ("The Word table"); its hash is in each stored record it made. */
export const LEFT_OUT_FILTER = fileURLToPath(new URL('./word-left-out.lua', import.meta.url));
/** Whether a reader is the Quarto reader the importer ships, which writes the passages for another output it leaves out (#825). */
export const readsQuarto = (reader) => shippedReader(String(reader ?? '')) !== null && readerName(reader) === 'quarto.lua';
/** The files under a folder, by their paths from it, with `/` between their parts. */
function filesUnder(dir, at = '') {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? filesUnder(dir, join(at, e.name)) : [join(at, e.name).split('\\').join('/')])).sort();
}
let _media = null; // per run: the pictures the file holds inside, `{ names, folder, base, used }` (heldPath)
let _lookedFor = new Set(); // per run: the files looked for, so each is said once
let _unshown = new Set(); // per run: the pictures the output names that browsers do not show, as it names them

/**
 * A picture the page names, looked for (#639; notes/specs/interchange.md, "Paths an import writes"): from the
 * source's folder, where Pandoc read the document, its path as written, with its %-escapes read, and without a
 * `?` or a `#` and what follows. One line when no file is there, once for a file however its path is written.
 * An address and a picture with no path are not looked for; nor is anything when the run has no folder (a
 * row's example). Called where the import writes a picture, so a picture it does not write is not looked for.
 */
function lookForPicture(src) {
  if (!_paths?.source || !src || /^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || _media?.names?.[src]) return;
  let read = src;
  try { read = decodeURIComponent(src); } catch { /* not escaped: as written */ }
  const file = resolve(_paths.source, read.replace(/[?#].*$/, ''));
  if (_lookedFor.has(file)) return;
  _lookedFor.add(file);
  const ways = [...new Set([src, read].flatMap((p) => [p, p.replace(/[?#].*$/, '')]))].filter((p) => p !== '');
  if (ways.some((p) => { try { return statSync(resolve(_paths.source, p)).isFile(); } catch { return false; } })) return;
  say(`picture ${file}`, `The picture \`${src}\`: ${FILE_NOT_FOUND}.`);
}

/**
 * Where the output names a picture the file holds inside (#677; "Paths an import writes"): the file the import writes
 * beside it, from the output's folder; null for any other picture. Each name given is noted in the run's `used`, so the
 * import writes only the pictures the output names (not one inside a link, not a figure's later panels).
 */
function heldPath(src) {
  const name = _media?.names?.[src];
  if (!name) return null;
  _media.used?.add(name);
  return relative(_media.base, join(_media.folder, name)).split('\\').join('/') || '.';
}

/** Formats no browser shows as a picture (#707, #749; "Paths an import writes", "A picture browsers do not show"): Windows' drawings, and print's. */
const UNSHOWN = /\.(?:emf|wmf|pdf|eps|ps)$/i;
/** A picture's path as the output names it, noted where browsers do not show its format: the run says those in one line. */
function namedPicture(path) {
  if (UNSHOWN.test(path)) _unshown.add(path);
  return path;
}

// ─── The mapping: each node by the rows it takes ────────────────────────────
//
// Each node is mapped by the rows it takes: the deciding row names the element (or `text`, or nothing),
// the adding rows add their tests, and every row that loses something is reported in its words. A node
// of a kind with no row of its own takes its family's row (`block`, `inline`). A builder makes an
// element in the shape the parser (or, where the gate keeps a Markdown node, the gate) gives it; it
// knows how an element is built, not that a kind becomes it. What a builder is built from takes no row
// of its own ("What a row takes in", notes/specs/interchange.md); what it holds as children is mapped
// by its own rows.

/** Where a node stands in the flow of the document: no container, no wrapper, no paragraph. */
const FLOW = Object.freeze({ container: null, wrappers: 0, paragraph: null });
/** Where the document's own blocks stand: the flow, walked as the document's own (`at.outermost`, mapBlocks). */
const DOCUMENT = Object.freeze({ ...FLOW });

/** The rows reported once in a run (`report: summary`). */
let _summarized = new Set();
/** Per run: the entries of the metadata the main `Meta` row takes, in order, and that row. */
let _metaFields = [];
let _metaFieldsRow = null;

/**
 * The one line of the main row of the metadata: its message, then the entries it was said for, in the
 * order they stand (notes/specs/interchange.md, "Import loss accounting"). Stated once: the guard of the
 * disposition tables reads a report through it.
 */
export function fieldsLine(message, keys) {
  return `${message.replace(/\.$/, '')}: ${keys.map((k) => `\`${k}\``).join(', ')}.`;
}
/** The message a report says: a fields line says its row's message; any other report is its message. */
export function sayingOf(report) {
  // A fields line, or a line of what a reader leaves out naming what it is (outsideLine): names, then
  // how many more, then where or how many in all.
  const m = /^([\s\S]*): `[^`]+`(?:, `[^`]+`)*(?: and \d[\d,]* more)?(?: \((?:[^()]|\([^()]*\))*\))?\.$/.exec(report);
  if (m) return `${m[1]}.`;
  // A line of what a reader leaves out with no name: where it stood (a comment), or how many times; or each
  // kind there is with its count (tracked changes).
  const w = /^([\s\S]*?) \((?:\d[\d,]* times, )?(?:(?:[^()]|\([^()]*\))*, )?lines? \d[^()]*\)\.$/.exec(report)
    ?? /^([\s\S]*?) \(\d[\d,]* times\)\.$/.exec(report) ?? /^([\s\S]*): \d[\d,]* [a-z]+(?: [a-z]+)*(?:, \d[\d,]* [a-z]+(?: [a-z]+)*)*\.$/.exec(report);
  return w ? `${w[1]}.` : report;
}
/** The main row of the metadata, which takes every entry with no row of its own. */
const isMetaDefault = (row) => row.selectors.from.name === 'Meta' && isMainRow(row);

/** Say a line: to the run's sink, or once to the console when there is none. */
function say(id, line) {
  if (_onDropped) { _onDropped(line, null); return; }
  if (_dropped.has(id)) return;
  _dropped.add(id);
  // eslint-disable-next-line no-console
  console.warn(`[pandoc-import] ${line}`);
}

/** A row a node takes, reported if it loses something: its message, for each node or once a run. */
function reportRow(row, n) {
  if (row.disposition === 'maps') return;
  // The main row of the metadata says its one line after the metadata is read, naming its entries.
  if (isMetaDefault(row) && n?.t === 'Meta') {
    _metaFieldsRow = row;
    if (!_metaFields.includes(n.key)) _metaFields.push(n.key);
    return;
  }
  if (row.report === 'summary') {
    if (_summarized.has(row.id)) return;
    _summarized.add(row.id);
  }
  // A row whose line names what its node is (the environment a LaTeX theorem-like block of no known kind
  // is) says its message with that name, as a fields line does; the run counts the same line once.
  // A row whose line names what its node holds (the options a list's mark carries), as a fields line does.
  const fields = FIELDS_IN_LINE[row.id]?.(n);
  if (fields) { say(`${row.id}:${fields}`, fieldsLine(row.message, [fields])); return; }
  const name = NAMED_IN_LINE[row.id]?.(n);
  say(name ? `${row.id}:${name}` : row.id, name ? statementOfNoKindLine(name) : row.message);
}
/** The rows whose line names what their node holds, by row id: those words. */
const FIELDS_IN_LINE = {
  'latex-printbibliography-options': (n) => line(wordsOf(n.c[1] ?? [])) || null,
  // The output format R Markdown renders with, which is not imported (the R Markdown table).
  'output-number-sections': (n) => outputFormat(n.value).format,
};
/** The rows whose line names what their node is, by row id: what the name is. */
const NAMED_IN_LINE = {
  'latex-theorem-unknown': (n) => classesOf(n)[0] ?? null,
  // A row of a kind with no element names its kind by its `word` (the Quarto table's).
  ...Object.fromEntries(Object.values(INTERCHANGE).flatMap((t) => t.import ?? []).filter((r) => r.word).map((r) => [r.id, () => r.word])),
};

/**
 * Rows of different tables that say one line ("…for every format, with the same line"): the importer refuses
 * to load when two of a group say different things, so the words are one, wherever they are read. A
 * format's row joins its group (session 29: Quarto's).
 */
const SAME_LINE = {
  'a statement of a kind with no element': ['latex-theorem-unknown',
    ...Object.values(INTERCHANGE).flatMap((t) => t.import ?? []).filter((r) => r.word).map((r) => r.id).filter((id, i, all) => all.indexOf(id) === i)],
};
const ALL_IMPORT_ROWS = Object.values(INTERCHANGE).flatMap((t) => t.import ?? []);
/** The groups of SAME_LINE whose rows, of `rows`, say different things, as messages. */
export function sameLineProblems(rows) {
  return Object.entries(SAME_LINE).flatMap(([what, ids]) => {
    const said = new Set(rows.filter((r) => ids.includes(r.id)).map((r) => r.message));
    const out = said.size > 1 ? [`the rows of one line (${what}) say different things: ${[...said].join(' | ')}`] : [];
    // A line said for every format names no format (reply 32-6): a row's own note says what is one format's.
    for (const message of said) {
      const format = FORMAT_WORDS.find((w) => new RegExp(`\\b${w}\\b`).test(message));
      if (format) out.push(`the line of ${what} names a format, ${format}: ${message}`);
    }
    return out;
  });
}
/** The words that name a format: each table's name's first word (JATS, Pandoc, Quarto, LaTeX). */
const FORMAT_WORDS = [...new Set(Object.values(INTERCHANGE).map((t) => t.name.split(/[\s']/)[0]))];
const lineProblems = sameLineProblems(ALL_IMPORT_ROWS);
if (lineProblems.length) throw new Error(`the importer: ${lineProblems.join('; ')}`);

/**
 * The line for a statement of a kind Enscribe has no element for, called with the kind's word
 * (`conjecture`): the words of its rows (SAME_LINE), then the word.
 */
export function statementOfNoKindLine(word) {
  const row = ALL_IMPORT_ROWS.find((r) => SAME_LINE['a statement of a kind with no element'].includes(r.id));
  return fieldsLine(row.message, [word]);
}

/** The inlines a node holds, by Pandoc's schema; a line block's lines join with a space. */
function inlinesOf(n) {
  const lists = (PANDOC_CONTENT[n.t]?.(n.c) ?? []).filter(([family]) => family === INLINES).map(([, list]) => list);
  return lists.flatMap((list, i) => (i ? [{ t: 'Space' }, ...list] : list));
}
/** The blocks a node holds, by Pandoc's schema. */
const blocksOf = (n) => (PANDOC_CONTENT[n.t]?.(n.c) ?? []).filter(([family]) => family === BLOCKS).flatMap(([, list]) => list);

/** Adjacent text merged into one node, as the parser makes one node for each run of text. */
function merged(nodes) {
  const out = [];
  for (const n of nodes) {
    const last = out[out.length - 1];
    if (n.type === 'text' && last?.type === 'text') last.value += n.value;
    else out.push(n.type === 'text' ? { ...n } : n);
  }
  return out;
}

/** An image's key-value attribute. */
const imageKv = (img, key) => (img ? kvs(img).find(([k]) => k === key)?.[1] ?? null : null);

// #748: an imported picture's width, as a page reads it (render-quality RQ-FRM-M11). A share or a length is kept as it
// is (pictureWidth, the engine's one statement of a width); a share of the line as LaTeX writes it (`\linewidth`,
// `\textwidth`, `\columnwidth`, `.5\linewidth`, `0.5 \linewidth`), which Pandoc's reader leaves as written, is that
// share of the column. Any other is null: not kept, and the rows figure-width-unread and image-width-unread say so.
const LINE_SHARE = /^(\d+(?:\.\d+)?|\.\d+)?\s*\\(?:linewidth|textwidth|columnwidth)$/;
function importedWidth(raw) {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (pictureWidth(text) != null) return text;
  const share = text.match(LINE_SHARE);
  const percent = share && `${Number((Number(share[1] ?? 1) * 100).toFixed(4))}%`;
  return percent && pictureWidth(percent) != null ? percent : null;
}
const widthUnread = (img) => imageKv(img, 'width') != null && importedWidth(imageKv(img, 'width')) == null;

/**
 * A presence test's value, read from the node as the converter reads its kind (an attribute the
 * node does not carry has no value, and is left off).
 */
const VALUE_OF = {
  // A figure's id is its own, or else its image's.
  id: (n) => {
    // A label a row took in is its node's id (a display's, a chunk's figure's).
    if (_labelOf.has(n) && n.t !== 'Math') return _labelOf.get(n);
    if (n.t === 'Figure') return attrOf(n)[0] || figureImages(n)[0]?.c[0][0] || null;
    // A label read as words beside its node (an equation's, a table caption's) is its id.
    if (n.t === 'Math') return _labelOf.get(n) ?? null;
    return ['Header', 'CodeBlock', 'Code', 'Div', 'Span', 'Link', 'Image', 'Table'].includes(n.t) ? attrOf(n)[0] || null : null;
  },
  // A link's address, as written; one to an id follows the table's labels once the tree is mapped (renameLabels).
  href: (n) => (n.t === 'Link' ? n.c[2][0] || null : null),
  title: (n) => (n.t === 'Link' ? n.c[2][1] || null : null),
  start: (n) => (n.t === 'OrderedList' ? String(n.c[0][0]) : null),
  // Pandoc's number style, as the list-style word the vocabulary's lists take (LowerRoman → lower-roman).
  marker: (n) => (n.t === 'OrderedList' ? n.c[0][1].t.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase() : null),
  language: (n) => (n.t === 'Code' ? classesOf(n)[0] ?? null : null),
  environment: (n) => displayEnvironment(n)?.word ?? null,
  // An image's `width`; a figure's is its picture's (none for a figure of several pictures, each its own: #743).
  width: (n) => importedWidth(imageKv(n.t === 'Figure' ? figurePicture(n) : n.t === 'Image' ? n : null, 'width')),
  // Whether the sections are numbered: the entry's own value, or R Markdown's output format's (outputNumbering).
  'number-sections': (n) => (n.t !== 'Meta' ? null : n.key === 'number-sections' ? metaScalar(n.value) : outputNumbering(n.value)),
  // The list's heading, from `reference-section-title`: its words. Whether it held formatting is kept for
  // the step, which says it where the field heads the list (takeInListHeading).
  'bibliography-heading': (n) => {
    if (n.t !== 'Meta') return null;
    const inlines = n.value?.t === 'MetaInlines' ? n.value.c : [];
    if (!plainWords(inlines)) _fieldMarkup = true;
    return metaScalar(n.value);
  },
};

/** A metadata entry's value as one word: a flag's `true` or `false`, a string, or a line's words. */
function metaScalar(v) {
  if (v?.t === 'MetaBool') return String(v.c);
  if (v?.t === 'MetaString') return v.c;
  return line(wordsOf(metaLine(v))) || null;
}

/** The attributes the rows a node takes give the element it becomes: classes and value tests set, presence tests read. */
function attributesFor(n, taken, element) {
  // Every deciding row taken (they agree), and every adding row whose tests the element takes.
  const tests = [...decidingRows(taken).map((r) => r.selectors.to), ...taken.adding.filter((r) => _rows.takesTests(element, r)).map((r) => r.selectors.to)];
  const out = {};
  // A class a row's `to` names is set (interchange.md, "Selectors"), as a value test sets its value.
  const classes = [...new Set(tests.flatMap((sel) => sel.classes))];
  if (classes.length) out.classes = classes;
  for (const sel of tests) {
    for (const a of sel.attrs) {
      // A presence test reads the node: an entry of the metadata gives its value to the attribute of its
      // own name (`number-sections: false` is `number-sections=false`); a name the mapper has no reader
      // of its own for takes the value the node's view gives (pandocView: its id, its key-value attributes
      // and its fields), as a selector reads it.
      const v = a.op === '=' ? a.value : VALUE_OF[a.name] ? VALUE_OF[a.name](n) ?? null
        : n.t === 'Meta' ? (n.key === a.name ? metaScalar(n.value) : null) : pandocView(n).attrs.get(a.name) ?? null;
      if (v !== null && v !== '') out[a.name] = v;
    }
  }
  // A node's id is the id of the element it becomes, whatever row decides; the table's labels rename it once the
  // tree is mapped (renameLabels). A mark's id is the macro file's, reserved: no element takes it.
  const id = isMark(n) ? null : VALUE_OF.id(n);
  if (id) out.id = id;
  return out;
}

/**
 * An element's attributes placed as the vocabulary declares them: the id, its classes, its flags, its named
 * attributes, and a positional word only where the vocabulary declares the attribute as nothing else
 * (`display-math`'s environment; `a`'s address is also positional, and the gate makes it `href`).
 */
function placed(element, attrs) {
  const declared = VOCABULARY[element]?.enscribe_attributes ?? {};
  const words = (declared.positional ?? []).map((p) => p.name);
  const opts = { id: attrs.id ?? null, classes: attrs.classes ?? [], kwargs: {}, booleans: {}, positional: [] };
  for (const [name, value] of Object.entries(attrs)) {
    if (name === 'id' || name === 'classes') continue;
    if (declared.booleans?.[name] !== undefined) opts.booleans[name] = value === 'true';
    else if (declared.kwargs?.[name] === undefined && words.includes(name)) opts.positional[words.indexOf(name)] = value;
    else opts.kwargs[name] = value;
  }
  return opts;
}

/** The deciding rows a node takes: they agree, and all of them apply ("How rows combine on one node"). */
const decidingRows = (taken) => [taken.deciding, ...(taken.also ?? [])];

/**
 * What a row takes in beside its node, by the row's id ("What a row takes in"): done when the node takes
 * the row, and only then, so a row a node does not take changes nothing. A label taken in stands nowhere,
 * is no node's words, and is its node's id.
 */
const TAKES_IN = {
  // A display's \label is taken in: every one leaves the TeX, and the others reach the display (the builder). Its first
  // is the display's id, unless a label of the format's own markup is (Quarto's `{#eq-x}`, `math-display-label`, which
  // sets it whichever row is taken in first).
  'math-display-tex-label': (n) => {
    const labels = labelsIn(n.c[1]);
    _texLabels.set(n, labels);
    if (!_labelOf.has(n)) _labelOf.set(n, labels[0]);
  },
  // A chunk's figure takes its label.
  'bookdown-figure-chunk': (n) => {
    const label = chunkFigureLabel('bookdown-figure-chunk', n);
    if (label) _labelOf.set(n, label);
  },
  'math-display-label': (n, at) => {
    const label = equationLabel(n, at);
    for (let j = label.from; j <= label.to; j++) takeIn(label.list, j);
    _labelOf.set(n, label.id);
  },
};
// Each entry names a row of a table the importer loads, as each case does.
for (const id of Object.keys(TAKES_IN)) {
  if (!Object.values(INTERCHANGE).some((t) => (t.import ?? []).some((r) => r.id === id))) throw new Error(`the importer takes in for a row named ${id}, and no table has it`);
}

/**
 * The rows of `\appendix` ("The table of Pandoc's tree", notes/specs/interchange.md): the command is
 * written nowhere, and the blocks the walk reaches after it are after `\appendix` (mapBlocks), so the
 * first-level headings among them are appendices (header-appendix builds each). Only a node that takes
 * one of these rows starts the appendices.
 */
const APPENDIX_COMMAND = new Set(['latex-appendix']);
for (const id of APPENDIX_COMMAND) {
  if (!Object.values(INTERCHANGE).some((t) => (t.import ?? []).some((r) => r.id === id))) throw new Error(`the importer writes nowhere a row named ${id}, and no table has it`);
}

/** The rows a node takes: its kind's, or, for a kind with no row of its own, its family's; what they take in is taken in. */
function takeRows(n, at, family) {
  const taken = _rows.take(n, at) ?? _rows.take({ ...n, t: family }, at);
  for (const row of [...decidingRows(taken), ...taken.adding]) TAKES_IN[row.id]?.(n, at);
  return taken;
}

/**
 * A paragraph's inlines as its nodes stand in it once mapped: a node that takes a row to `text` (a span,
 * small capitals) gives its content in its place. "Alone in a paragraph" is read on this list.
 */
function standingInlines(inlines, at) {
  return (inlines ?? []).flatMap((x, i) => {
    if (isTakenIn(inlines, i)) return [];
    if (x.t === 'Str' || x.t === 'Space' || x.t === 'SoftBreak') return [x];
    const taken = takeRows(x, { ...at, siblings: inlines }, INLINES);
    return taken.deciding.to === 'text' ? standingInlines(inlinesOf(x), at) : [x];
  });
}

/** The rows that take in the paragraph their node stands alone in: the node stands in its place. */
const TAKES_IN_PARAGRAPH = new Set(['math-display-alone', 'image-alone']);
const STANDS_ALONE = Symbol('stands alone in its paragraph');
const TAKEN_IN = Symbol('a paragraph taken in by the node standing alone in it');
/** Where a table's cell stands: a line of its own, in which nothing stands alone. */
const IN_CELL = Object.freeze({ container: 'cell', wrappers: 0, paragraph: null });
/** Where a table's caption stands: a line of its own too. */
const IN_CAPTION = Object.freeze({ container: 'caption', wrappers: 0, paragraph: null });

/**
 * A cell's line, mapped once where its table stands (so what it loses is said in order) and kept (`_cellLines`), so
 * that the renaming of labels reaches a reference or a link in it before the table is written (notes/specs/
 * interchange.md, "`labels`"). What a cell holds beyond one paragraph is the table's (`table-cell-blocks`): the cell
 * holds its words.
 */
function cellLine(cell) {
  const blocks = cell[4] ?? [];
  if (!_cellLines.has(cell)) _cellLines.set(cell, isLine(blocks) ? mapInlines(blocks[0]?.c ?? [], IN_CELL) : [text(line(wordsOf(blocks)))]);
  return _cellLines.get(cell);
}
/** A cell's line written as Enscribe source, or, in a column that is not parsed, as its words. */
function cellText(cell, parsed) {
  const blocks = cell[4] ?? [];
  if (!parsed) return line(isLine(blocks) ? wordsOf(blocks[0]?.c ?? []) : wordsOf(blocks));
  return line(inlineToCanonicalSource(cellLine(cell)));
}
let _cellLines = new Map(); // per run: a table's cell → its line, mapped
let _captionLines = new Map(); // per run: a table → its caption, mapped (tableCaption)

/**
 * A table's caption, mapped once where its table stands, before its cells (as a cell's line is, cellLine), and kept, so
 * that what it holds is read in document order and the renaming of labels reaches it before the table is written. It
 * is content, read as any inline content is, its markup kept ("Attributes that are content", #515): the `<caption>` a
 * table carries beside its rows (`parts`), holding one paragraph. A caption of more than one block is that one
 * paragraph too (`table-caption-blocks`): a paragraph's inlines, then another's, a block that is not a paragraph by
 * its words. None where it has none.
 */
function tableCaption(n) {
  if (!_captionLines.has(n)) {
    const blocks = tableParts(n).caption[1] ?? [];
    const inlines = isLine(blocks) ? mapInlines(blocks[0]?.c ?? [], IN_CAPTION)
      : merged(blocks.flatMap((b, i) => [...(i ? [text(' ')] : []),
        ...(b.t === 'Para' || b.t === 'Plain' ? mapInlines(b.c, IN_CAPTION) : [text(line(wordsOf([b])))])]));
    _captionLines.set(n, inlines.length ? [makeTag('caption', [{ type: 'paragraph', children: inlines }])] : []);
  }
  return _captionLines.get(n);
}
let _writtenTables = []; // per run: each table, and how to write it once the tree is mapped (writeTable)
/** A cell holds markup: its line holds a node that is not a word. */
const cellHasMarkup = (cell) => { const blocks = cell[4] ?? []; return !isLine(blocks) || !plainWords(blocks[0]?.c ?? []); };
/** Quote a CSV cell when it holds a comma, a quote or a line break (RFC 4180). */
const csvCell = (s) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/**
 * A table, written (`table` maps its cells where it stands): from its rows, its caption and its cells ("What a
 * table's cells take"). A table of HTML rows when it takes `table-spans`, which keeps the spans and the head rows;
 * otherwise a CSV table whose first row is its head row. Its caption is content, mapped where it stood (tableCaption),
 * carried beside its rows as the reading carries one ("Attributes that are content", #515).
 */
function writeTable(n, taken, attrs) {
  const t = tableParts(n);
  const kwargs = {};
  const parts = tableCaption(n);
  if (taken.adding.some((r) => r.id === 'table-spans')) {
    // Every cell of an HTML row is read as Enscribe source.
    const rows = (list, cellTag) => list.map((row) => `<tr>${(row[1] ?? []).map((cell) => {
      const span = (cell[2] > 1 ? ` rowspan="${cell[2]}"` : '') + (cell[3] > 1 ? ` colspan="${cell[3]}"` : '');
      return `<${cellTag}${span}>${escapeHtml(cellText(cell, true))}</${cellTag}>`;
    }).join('')}</tr>`).join('');
    const head = t.headRows.length ? `<thead>${rows(t.headRows, 'th')}</thead>` : '';
    const html = head + `<tbody>${rows([...t.bodyRows, ...t.footRows], 'td')}</tbody>`;
    return withParts(makeOpaqueTag('table', html, { contentHandler: 'table', id: attrs.id ?? null, kwargs, booleans: placed('table', attrs).booleans }), parts);
  }
  const headRow = t.headRows[0] ?? null;
  const body = [...t.bodyRows, ...t.footRows];
  const width = Math.max(0, ...[headRow, ...body].filter(Boolean).map((row) => (row[1] ?? []).length));
  // A column is parsed when a body cell of it holds markup, named in parse-columns by its head. A
  // head that cannot name it (none, an empty one, one holding a comma or a quote, one another head
  // shares) leaves no name, so every cell is parsed.
  const parsedCols = new Set();
  for (let c = 0; c < width; c++) if (body.some((row) => row[1]?.[c] && cellHasMarkup(row[1][c]))) parsedCols.add(c);
  const headWords = headRow ? (headRow[1] ?? []).map((cell) => cellText(cell, false)) : null;
  const names = (c) => { const name = headWords?.[c]; return Boolean(name) && !/[,"]/.test(name) && headWords.filter((h) => h === name).length === 1; };
  const parseAll = parsedCols.size > 0 && ![...parsedCols].every(names);
  // Under +parse-text the head row is read as markup too (table.md, #516), so it is written as source, as each body
  // cell is; under parse-columns it is read as typed, and a column is named by its head's words.
  const headWritten = headRow ? (headRow[1] ?? []).map((cell) => cellText(cell, parseAll)) : null;
  const written = (row) => (row[1] ?? []).map((cell, c) => csvCell(cellText(cell, parseAll || parsedCols.has(c))));
  // A row whose cells are all empty is still a row: written `""`, not a blank line.
  const csv = [...(headWritten ? [headWritten.map(csvCell)] : []), ...body.map(written)].map((cells) => cells.join(',') || '""').join('\n');
  if (parsedCols.size && !parseAll) kwargs['parse-columns'] = [...parsedCols].map((c) => headWords[c]).join(', ');
  // The flags its rows give it (`table-other-id`: not numbered), then the CSV's own.
  const booleans = { ...placed('table', attrs).booleans };
  if (!headRow) booleans.headers = false;
  if (parseAll) booleans['parse-text'] = true;
  return withParts(makeOpaqueTag('table', csv, { contentHandler: 'table', positional: ['csv'], id: attrs.id ?? null, kwargs, booleans }), parts);
}

/** A tag carrying `parts` beside its body kept as written, where it has any. */
const withParts = (tag, parts) => (parts.length ? Object.assign(tag, { parts }) : tag);

/**
 * Builders by the element a deciding row names. Each is given the node, where it stands, the rows it
 * takes and the element's attributes, and says what of the node it is built from.
 */
/** On the marker of a list of references whose heading the step takes in, or on a last heading the step makes the list's: the heading's words ("The list of references"). */
const TAKES_LIST_HEADING = Symbol('the heading before this list heads it');
const IS_LIST_HEADING = Symbol('this last heading heads the list');
/** The run's lines of the step that takes in the list's heading (notes/specs/interchange.md, "The list of references"). */
const LIST_HEADING_MARKUP = 'The heading of the list of references keeps its words; its markup is not kept.';
const LIST_HEADING_FIELD = 'The front matter\'s `reference-section-title` is not used: the heading written before the list of references heads it.';
const LIST_SECOND = 'A second place for the list of references shows the list again, without the heading before it: that heading stays a section.';
const noTarget = (what, ids) => `${what} (${ids.map((id) => `\`#${_labels ? renameLabel(id) : id}\``).join(', ')}) is not kept, so a link or a reference to it finds no target.`;
/** The ids of `ids` that a link or a reference in the tree points at. */
const pointedAt = (root, ids) => ids.filter((id) => [...tagsOf(root)].some((t) => (t.tagname === 'xref' && (t.atRefs ?? []).includes(id)) || (t.tagname === 'a' && t.kwargs?.href === `#${id}`)));

// ─── A float framed by a labelled block ("The Quarto table", notes/specs/interchange.md; #820) ─────────

/**
 * A labelled block's float as Quarto's filter reads it (`parse_float_div`, Quarto 1.11.9): its caption, its last block
 * when that is a paragraph and the block holds more; else its attribute `<kind>-cap=` (`fig-cap=`, …), whose text is the
 * caption, read as Markdown ("Markdown written in an attribute"); else, for a listing, the attribute `lst-cap=` of a code
 * block it holds, read the same way. What remains is the
 * float. The block's other classes and attributes are the float's. `caption` is null where none is given apart.
 */
function floatParts(div) {
  const [id, classes, kv] = attrOf(div);
  const key = `${id.slice(0, id.indexOf('-'))}-cap`;
  let blocks = blocksOf(div);
  let caption = null;
  // The attribute is taken in where it is the caption; beside a caption paragraph it stays, and its float's rows say it.
  const given = kv.find(([k]) => k === key)?.[1];
  let taken = false;
  if (blocks.length > 1 && blocks.at(-1).t === 'Para') { caption = [blocks.at(-1)]; blocks = blocks.slice(0, -1); }
  else if (given !== undefined) { caption = [{ t: 'Plain', c: readMarkdown(given) }]; taken = true; }
  else if (key === 'lst-cap') {
    const code = blocks.find((b) => b.t === 'CodeBlock' && kvs(b).some(([k]) => k === key));
    if (code) {
      caption = [{ t: 'Plain', c: readMarkdown(kvs(code).find(([k]) => k === key)[1]) }];
      blocks = blocks.map((b) => (b === code ? { t: 'CodeBlock', c: [[attrOf(b)[0], attrOf(b)[1], kvs(b).filter(([k]) => k !== key)], b.c[1]] } : b));
    }
  }
  return { attr: [id, classes, taken ? kv.filter(([k]) => k !== key) : kv], caption, blocks };
}
/**
 * The table a table's block frames, as Quarto reads it: the table it holds, or a piece of LaTeX that is one ("LaTeX written
 * in Markdown"), with the block's caption, else its own. What else the block holds stands outside it, in its order
 * (`extra`): the blocks before it and after it, and the table's own caption where the block gives one, which wins, as in
 * Quarto. Null where the block holds no table.
 */
function tableFrame(div) {
  const { attr, caption, blocks } = floatParts(div);
  const i = blocks.findIndex((b) => b.t === 'Table' || (isPiece(b) && b.c[1].length === 1 && b.c[1][0].t === 'Table'));
  if (i < 0) return null;
  const piece = isPiece(blocks[i]);
  const found = piece ? blocks[i].c[1][0] : blocks[i];
  const [, own, ...rest] = found.c;
  const second = caption !== null && own[1].length > 0 ? own[1] : [];
  const table = { t: 'Table', c: [attr, caption !== null ? [null, caption] : own, ...rest] };
  return { before: blocks.slice(0, i), framed: piece ? { t: 'Div', c: [attrOf(blocks[i]), [table]] } : table,
    after: [...second, ...blocks.slice(i + 1)], extra: [...blocks.slice(0, i), ...second, ...blocks.slice(i + 1)] };
}

/**
 * The float a labelled block frames, as the node Pandoc's tree gives that kind written the other way
 * (`![A cup](cup.png){#fig-cup}`, `: Stops by town {#tbl-towns}`), with the block's label, classes, attributes and
 * caption, handed to the rows of its kind: what they build is the block's. A figure holds what remains as its body
 * (#826); a table is the table the block holds, its caption the block's where the block gives one (tableFrame), and what
 * else the block holds stands outside it, in its order (`quarto-tbl-other-blocks`). The values the block's own row sets (a listing's
 * `type=code`) are the float's.
 */
function framedFloat(div, at, attrs) {
  const { attr, caption, blocks } = floatParts(div);
  const own = (built) => {
    const element = [built].flat().find((x) => x?.type === 'enscribeTag');
    if (element) for (const [k, v] of Object.entries(attrs)) if (k !== 'id' && k !== 'classes' && element.kwargs?.[k] === undefined && VOCABULARY[element.tagname]?.enscribe_attributes?.kwargs?.[k]) element.kwargs[k] = v;
    return built;
  };
  if (!attr[0].startsWith('tbl-')) return own(byRows({ t: 'Figure', c: [attr, [null, caption ?? []], blocks] }, at, BLOCKS));
  const { before, framed, after } = tableFrame(div);
  return mapBlocks([...before, framed, ...after], at);
}

const BUILDERS = {
  // Pandoc's `refs` block (div-refs): what it holds, then the marker where the list stands.
  bibliography: (n, at, taken, attrs) => {
    const marker = { ...makeTag('bibliography', [], placed('bibliography', attrs)), selfClosing: true, content: null };
    // A mark of LaTeX's macro file (`\printbibliography`, `\bibliography`): a mark ends its paragraph
    // (`marksEndParagraphs`), so it stands alone in one, which is the list's place, as a `refs` block is; the
    // marker stands in the paragraph's place. A mark that is no block (`markBlock`: inside an inline, or a
    // heading's title) makes no marker: the page places the list, and the mark's moved row says so.
    // The metadata's request for every work (meta-nocite-all) stands nowhere (placeListOfEveryWork).
    if (n.t === 'Meta') return marker;
    if (isMark(n)) {
      const block = markBlock(n, at);
      if (!block) return null;
      const atMark = { ...makeTag('bibliography', [], placed('bibliography', attrs)), selfClosing: true, content: null };
      const place = listPlace(block.node, block.at);
      if (place.heading) atMark[TAKES_LIST_HEADING] = listHeadingOf(place.heading);
      return Object.assign(atMark, { [STANDS_ALONE]: true });
    }
    const { heading } = listPlace(n, at);
    if (heading) marker[TAKES_LIST_HEADING] = listHeadingOf(heading);
    return [...mapBlocks(blocksOf(n), at), marker];
  },
  // A paragraph: built from the node's inlines (a line block's lines, a heading's title). When every
  // node it holds stands alone in it by its row, it is taken in, and they stand in its place.
  // It holds an id as the `<p>` tag, which a Markdown paragraph cannot (a heading inside a quotation
  // keeps its id). A paragraph that would hold nothing is not made: the parser makes none.
  p(n, at, taken, attrs) {
    const inlines = inlinesOf(n);
    const inner = { container: at.container, wrappers: 0, paragraph: n.t === 'Para' || n.t === 'Plain' ? standingInlines(inlines, at) : null, block: { node: n, at } };
    const children = mapInlines(inlines, inner);
    // An inline that builds nothing (an empty span, or one of an id only) at the paragraph's edge takes the
    // space beside it: a paragraph neither starts nor ends in a space. Pandoc gives none that does.
    const last = children[children.length - 1];
    if (last?.type === 'text' && / $/.test(last.value)) {
      last.value = last.value.replace(/ +$/, '');
      if (last.value === '') children.pop();
    }
    const first = children[0];
    if (first?.type === 'text' && /^ /.test(first.value)) {
      first.value = first.value.replace(/^ +/, '');
      if (first.value === '') children.shift();
    }
    const shown = children.filter((c) => !(c.type === 'text' && /^\s*$/.test(c.value)));
    if (shown.length > 0 && shown.every((c) => c[STANDS_ALONE])) return Object.assign(shown.map(({ [STANDS_ALONE]: _, ...c }) => c), { [TAKEN_IN]: true });
    if (shown.length === 0) return null;
    if (attrs.id) return makeTag('p', children, placed('p', attrs));
    return { type: 'paragraph', children };
  },
  blockquote: (n) => ({ type: 'blockquote', children: mapBlocks(blocksOf(n), { ...FLOW, container: 'quote' }) }),
  // A list: the `<list>` tag, an `<li>` for each item, as every list is from the gate on (lists.md, "One shape";
  // #484). `ordered` is its flag, and a start other than 1 and a number style (its marker) its settings. Each item
  // holds its blocks; the gate decides its paragraphs, as for every list (shape-tokens.md, the tight/loose state).
  list(n, at, taken, attrs) {
    const items = n.t === 'BulletList' ? n.c : n.c[1];
    const ordered = attrs.ordered === 'true';
    const kwargs = {};
    if (ordered && attrs.start != null && Number(attrs.start) !== 1) kwargs.start = String(attrs.start);
    if (attrs.marker) kwargs.marker = attrs.marker;
    return makeTag('list', items.map((blocks) => makeTag('li', mapBlocks(blocks, { ...FLOW, container: 'list' }))),
      { booleans: ordered ? { ordered: true } : {}, kwargs });
  },
  // A definition list: built from its terms and definitions, as `<dt>` and `<dd>`.
  dl: (n) => makeTag('dl', n.c.flatMap(([term, defs]) => [
    makeTag('dt', mapInlines(term, { ...FLOW, container: 'definition' })),
    ...defs.map((blocks) => makeTag('dd', mapBlocks(blocks, { ...FLOW, container: 'definition' }))),
  ])),
  hr: () => ({ type: 'thematicBreak' }),
  // A code block: built from its text, its language (its first class, a format word) and its other
  // classes, which `<code-block>` has; and from what its rows give it (placed): a key-value attribute
  // only where a row keeps it (code-block-attributes reports the others). The code block the gate keeps
  // for every spelling (#480); its text is its lines, by the rule the gate asks for a fence's (textOfLines).
  'code-block'(n, at, taken, attrs) {
    const lang = classesOf(n)[0] ?? null;
    const { id, classes, kwargs } = placed('code-block', attrs);
    const kept = [...new Set([...classesOf(n).slice(1), ...classes])];
    return { ...makeOpaqueTag('code-block', textOfLines(n.c[1]), { contentHandler: 'code-block', id, classes: kept, kwargs, positional: lang ? [lang] : [] }), form: 'long' };
  },
  // Code's text; or a mark's words, as typed, where a package's command sets its words as code (`\code`, #908).
  'inline-code': (n) => ({ type: 'inlineCode', value: n.t === 'Code' ? n.c[1] : wordsOf(inlinesOf(n)) }),
  // A key and a sample a package's command holds as typed (`\kbd`, `\samp`; its line reads them in `\texttt`, #908): its
  // words as typed. Any other is built as any element is.
  kbd: (n, at, taken, attrs) => (isMark(n) ? makeTag('kbd', [text(wordsOf(inlinesOf(n)))], placed('kbd', attrs)) : buildTag('kbd', n, at, attrs)),
  samp: (n, at, taken, attrs) => (isMark(n) ? makeTag('samp', [text(wordsOf(inlinesOf(n)))], placed('samp', attrs)) : buildTag('samp', n, at, attrs)),
  code: (n, at, taken, attrs) => ({ ...makeOpaqueTag('code', n.c[1], { contentHandler: 'code', ...placed('code', attrs) }), form: 'long' }),
  'inline-math': (n) => makeOpaqueTag('inline-math', n.c[1], { contentHandler: 'math' }),
  // Display mathematics: built from its TeX.
  'display-math'(n, at, taken, attrs) {
    // A display that is one environment (its rows give it the word) holds the environment's body; a
    // \label taken in leaves it (`math-display-tex-label`), and each label that is not its id reaches the display.
    let body = attrs.environment ? outerEnvironment(n.c[1]).body : n.c[1];
    const labels = _texLabels.get(n);
    if (labels) body = withoutLabels(body);
    const node = makeOpaqueTag('display-math', body, { contentHandler: 'math-display', ...placed('display-math', attrs) });
    if (labels) {
      const others = labels.filter((l) => l !== node.id);
      if (others.length) node[OTHER_LABELS] = others;
      // An id written in LaTeX, in a document of another format, is renamed as the LaTeX table renames one
      // ("LaTeX written in Markdown", Labels).
      if (node.id === labels[0] && _table !== 'latex') node[READ_BY] ??= 'latex';
    }
    // The row that takes in the paragraph may decide or add (a display's case adds to the display).
    if ([...decidingRows(taken), ...taken.adding].some((r) => TAKES_IN_PARAGRAPH.has(r.id))) node[STANDS_ALONE] = true;
    return node;
  },
  // A comment: built from the raw HTML, which holds only the comment.
  comment: (n) => ({ type: 'html', value: n.c[1].trim() }),
  // A link: built from its inlines and its target. When it takes `link-image`, an image it holds is
  // taken in: its description stands in its place, and the image takes no row. An image in running
  // text is a link built from its description (its address, when it has none) and its address; an
  // address is the reader's to follow, written as the document wrote it.
  a(n, at, taken, attrs) {
    if (n.t === 'Image') {
      lookForPicture(n.c[2][0]);
      const words = mapInlines(n.c[1], { ...at, wrappers: at.wrappers + 1 });
      // A picture the file holds inside is the file the import writes beside the output (#677), and with no description
      // its words are that name, not its path in the file.
      const href = namedPicture(heldPath(n.c[2][0]) ?? n.c[2][0]);
      return makeTag('a', words.length ? words : [text(href)], placed('a', { ...attrs, href }));
    }
    const takesImages = taken.adding.some((r) => r.id === 'link-image');
    const inlines = takesImages ? withoutImages(n.c[1]) : n.c[1];
    return makeTag('a', mapInlines(inlines, { ...at, wrappers: at.wrappers + 1 }), placed('a', attrs));
  },
  // A figure: built from its picture (its `src`, a path the document names for Enscribe to read,
  // its `width`, and its description as the figure's `alt`) and its caption, whose blocks take rows of
  // their own. A figure of several pictures has none of its own: each is a figure in it, as a picture alone
  // in its paragraph is (`figure-panels`, #743). Its other blocks are its body, inside it,
  // and the caption is then a child of its own, after the body (`figure-body`, #826). An image
  // alone in its paragraph is a figure built from the image: its description is its `alt` (the row's
  // note), and it takes in the paragraph.
  fig(n, at, taken, attrs) {
    // A labelled block that frames a figure or a listing (`quarto-fig`, `quarto-lst`): the figure it frames, by the figure rows.
    if (n.t === 'Div') return framedFloat(n, at, attrs);
    // A chunk that draws a figure (`bookdown-figure-chunk`): a figure with the chunk's caption, holding the chunk's
    // listing, as the table's `cell` row makes it, where the picture would be. The id is the figure's.
    if (n.t === 'CodeBlock') {
      const options = cellOptions(n);
      // A Quarto cell labelled as a figure by its own options (`quarto-cell-fig`, #740; R Markdown's `rmarkdown-cell-fig`, with a caption): read as the labelled block Quarto
      // would have round it, its caption `fig-cap`; the label and the caption leave the cell, which is the figure's now.
      if (decidingRows(taken).some((r) => CHUNK_FIGURE_ROWS.includes(r.id))) {
        const caption = optionText(options, 'fig-cap');
        const cellOf = withoutOptions(n, options, ['label', 'fig-cap'], { header: true });
        // The cell's rows said their lines for the cell; the listing made of it, the same cell, does not say those again.
        _listingOfCell.set(cellOf, _rowsSaid.get(n) ?? new Set());
        const built = framedFloat({ t: 'Div', c: [[options.label, [], caption !== null ? [['fig-cap', caption]] : []], [cellOf]] }, at, {});
        // Where the table reads bookdown's forms (the R Markdown table's `bookdown-figure-chunk`), bookdown's label for a
        // figure a chunk makes, `fig:` and the chunk's label, whatever its caption is written as, is the figure's other
        // label, so `\@ref(fig:fig-flow)` reaches it as `@fig-flow` does (reply 59, #838; found by its review), as a
        // reference to a display's other label reaches the display.
        const fig = [built].flat().find((x) => x?.type === 'enscribeTag' && x.tagname === 'fig');
        const bookdowns = chunkFigureLabel('bookdown-figure-chunk', n);
        if (fig && bookdowns && bookdowns !== fig.id) fig[OTHER_LABELS] = [...(fig[OTHER_LABELS] ?? []), bookdowns];
        return built;
      }
      const cell = (_rows.rowsOf('CodeBlock') ?? []).find((r) => r.id === 'cell');
      // The chunk's option lines that gave its label and caption leave the listing, as its header is not shown.
      const chunk = withoutOptions(n, options, ['label', 'fig.cap']);
      const { id: _own, ...listingAttrs } = cell ? attributesFor(chunk, { deciding: cell, also: [], adding: [] }, 'code-block') : {};
      const listing = BUILDERS['code-block'](chunk, at, taken, listingAttrs);
      // Its caption, read as Markdown, as bookdown reads it ("Markdown written in an attribute"); one written as R code
      // gives no words (#883), and the caption is given apart, empty, so the listing is not read as one, as every figure
      // with a body has it.
      const caption = optionText(options, 'fig.cap');
      const given = caption ? [{ ...makeTag('caption', mapBlocks([{ t: 'Plain', c: readMarkdown(caption) }], { ...FLOW, container: 'figure' })), form: 'short' }]
        : [{ ...makeTag('caption', []), selfClosing: true }];
      return { ...makeTag('fig', [listing, ...given], placed('fig', attrs)), form: 'long' };
    }
    if (n.t === 'Image') {
      lookForPicture(n.c[2][0]);
      const alt = line(wordsOf(n.c[1]));
      const opts = placed('fig', { ...attrs, src: namedPicture(heldPath(n.c[2][0]) ?? pathFor(n.c[2][0])), ...(alt ? { alt } : {}) });
      return Object.assign({ ...makeTag('fig', [], opts), selfClosing: true }, { [STANDS_ALONE]: true });
    }
    const image = figurePicture(n);
    if (image) lookForPicture(image.c[2][0]);
    const caption = mapBlocks(n.c[1][1] ?? [], { ...FLOW, container: 'figure' });
    const alt = image ? line(wordsOf(image.c[1])) : '';
    const opts = placed('fig', { ...attrs, ...(image ? { src: namedPicture(heldPath(image.c[2][0]) ?? pathFor(image.c[2][0])) } : {}), ...(alt ? { alt } : {}) });
    // The short form holds one paragraph; any other caption is the long form's, as the parser makes it.
    const short = caption.length === 1 && caption[0].type === 'paragraph';
    // Its pictures, where it has several: each block of pictures is one paragraph for each, so that each is mapped as a
    // picture alone is (`image-alone`), in its place among the body's blocks.
    const blocks = n.c[2] ?? [];
    const several = figureImages(n).length > 1;
    const body = mapBlocks(several ? blocks.flatMap((b) => (onlyImages(b) ? picturesOf(b) : [b])) : blocks.filter((b) => !onlyImages(b)), { ...FLOW, container: 'figure' });
    if (body.length === 0) return caption.length ? { ...makeTag('fig', caption, opts), form: short ? 'short' : 'long' } : { ...makeTag('fig', [], opts), selfClosing: true };
    // With a body, the caption is given apart, so the body is not read as one: an empty caption where it has none.
    const given = caption.length ? { ...makeTag('caption', caption), form: short ? 'short' : 'long' } : { ...makeTag('caption', []), selfClosing: true };
    return { ...makeTag('fig', [...body, given], opts), form: 'long' };
  },
  // A callout (the Quarto table's `quarto-callout-…`, #820): an aside of its kind, titled by `title=`, or else by a heading
  // that is its first block, taken in as Quarto takes it (a heading taken in keeps no id, as a statement's); with neither,
  // it has no title. Its other blocks are its content, mapped where they stand in an aside, so a heading among them is a
  // paragraph. The title is the aside's `<title>`, which keeps a heading's markup.
  aside(n, at, taken, attrs) {
    const typed = kvs(n).find(([k]) => k === 'title')?.[1];
    const blocks = blocksOf(n);
    const heading = !typed && blocks[0]?.t === 'Header' ? blocks[0] : null;
    if (heading?.c[1][0]) _titleIds.push(heading.c[1][0]);
    if (heading) sayHeadingAttributes(heading);
    const title = typed ? readMarkdown(typed) : heading ? heading.c[2] : null;
    const inAside = { ...FLOW, container: 'aside' };
    const titled = title ? [{ ...makeTag('title', mapInlines(title, inAside)), paragraphUnwrapped: true }] : [];
    return { ...makeTag('aside', [...titled, ...mapBlocks(heading ? blocks.slice(1) : blocks, inAside)], placed('aside', attrs)), form: 'long' };
  },
  // A table: its caption and its cells' lines mapped where it stands (tableCaption, cellLine), so what they lose is said
  // in order; it is written
  // once the whole tree is mapped and its labels renamed (writeTable), since a reference in a cell follows them.
  table(n, at, taken, attrs) {
    // A labelled block that frames a table (`quarto-tbl`): the table it holds, by the table rows.
    if (n.t === 'Div') return framedFloat(n, at, attrs);
    const t = tableParts(n);
    tableCaption(n);
    for (const row of [...t.headRows, ...t.bodyRows, ...t.footRows]) for (const cell of row[1] ?? []) cellLine(cell);
    const tag = makeOpaqueTag('table', '', { contentHandler: 'table', id: attrs.id ?? null });
    _writtenTables.push({ tag, write: () => writeTable(n, taken, attrs) });
    return tag;
  },
  // A citation: built from its items, each in Pandoc's own citation syntax, which `<cite>` reads
  // (cite.md, the citation item grammar): its prefix, its key, and its suffix with the comma that
  // leads a locator. Its `style` is the form its rows give it.
  //
  // A prefix that ends with a comma cannot stand before its key (`, @key` starts a new item): a
  // citation of one item takes it as `prefix=`, which `<cite>` reads onto its one item, written by the
  // writer's rule for a value, whatever quote marks it holds (#573); in a citation of several, the comma is
  // dropped, and `cite-markup` says so.
  cite(n, at, taken, attrs) {
    const lone = n.c[0].length === 1 ? line(wordsOf(n.c[0][0].citationPrefix)) : '';
    const prefix = endsWithComma(lone) ? lone : null;
    const kwargs = { ...(attrs.style ? { style: attrs.style } : {}), ...(prefix ? { prefix } : {}) };
    const rawArgs = ` ${attrs.style ? `style=${attrs.style} ` : ''}${prefix ? `prefix=${kwargValue(prefix)} ` : ''}${citeItems(n, { written: true, prefixAsAttribute: Boolean(prefix) })}`;
    // A citation holds no content: its words are its items'.
    return { ...makeTag('cite', [], { kwargs }), atRefs: n.c[0].map((it) => it.citationId), rawArgs, content: null };
  },
  // The document's settings: built from the values its rows give, as one self-closing <config>, which the
  // document holds once, right after <meta> (convertPandoc gathers every row's settings into it).
  config(n, at, taken, attrs) {
    const { id: _, ...kwargs } = attrs;
    return { ...makeTag('config', [], { kwargs }), selfClosing: true, content: null };
  },
  // A reference: built from a citation each of whose keys is a label, one `<xref>` for each key, its target
  // the key as Quarto looks it up, renamed by the table's labels once the tree is mapped; several are separated by commas, as Quarto
  // prints them. Its `format` is what its rows give it. A reference holds no content: its words are made.
  // Each is built from its key as Quarto builds it ("The Quarto table", notes/specs/interchange.md), one key
  // at a time: a key written `-@x` prints its number alone; words written before a key are the reference's
  // word, so they stand before it, markup and all, and it prints its number alone (`[Fig. @x]` is "Fig. 1");
  // words written after the key, which Quarto does not print, stand after it, so nothing of them is lost.
  //
  // A citation that mixes labels and works (`xref-and-cite`, #638) is both, in the order written: each run of
  // labels written next to each other, and each run of works, a citation of its own that takes the rows a
  // citation takes (a reference, or a citation with its form and what it loses said); `; ` between them, as typed.
  xref(n, at, taken, attrs) {
    if (n.t === 'Link') return latexReference(n, taken, attrs);
    // bookdown's references in a word (`bookdown-ref`): each a reference, what the word holds round them its words. One
    // to an equation is written in parentheses, as `\eqref`'s is, wherever it stands (`bookdown-ref-equation` says so
    // for a word that holds one; a word with a reference to what code makes is decided by that row).
    if (n.t === 'Str') {
      const out = [];
      let last = 0;
      for (const m of n.c.matchAll(BOOKDOWN_REF)) {
        if (m.index > last) out.push(text(n.c.slice(last, m.index)));
        const kwargs = attrs.format ? { format: attrs.format } : {};
        const xref = { ...makeTag('xref', [], { kwargs }), atRefs: [m[1]], rawArgs: ` @${m[1]}${attrs.format ? ` format=${attrs.format}` : ''}`, content: null };
        out.push(...(displayLabels().has(m[1]) ? [text('('), xref, text(')')] : [xref]));
        last = m.index + m[0].length;
      }
      if (last < n.c.length) out.push(text(n.c.slice(last)));
      return out;
    }
    if (someLabels(n)) {
      const runs = [];
      for (const it of n.c[0]) {
        if (runs.at(-1)?.labels === isLabelItem(it)) runs.at(-1).items.push(it);
        else runs.push({ labels: isLabelItem(it), items: [it] });
      }
      return runs.flatMap((r, i) => [...(i ? [text('; ')] : []), ...mapInlines([{ t: 'Cite', c: [r.items, n.c[1]] }], at)]);
    }
    const inLine = { ...at, wrappers: at.wrappers + 1 };
    return n.c[0].flatMap((it, i) => {
      const target = keyAsLookedUp(it.citationId);
      const format = it.citationPrefix.length || it.citationMode?.t === 'SuppressAuthor' ? 'number' : attrs.format;
      const kwargs = format ? { format } : {};
      const xref = { ...makeTag('xref', [], { kwargs }), atRefs: [target], rawArgs: ` @${target}${format ? ` format=${format}` : ''}`, content: null };
      const before = it.citationPrefix.length ? [...mapInlines(it.citationPrefix, inLine), text(' ')] : [];
      const after = mapInlines(it.citationSuffix, inLine);
      // A suffix that starts with a word stands apart from the reference; one that starts with a comma does not.
      if (after[0]?.type === 'text' && /^[\p{L}\p{N}]/u.test(after[0].value)) after.unshift(text(' '));
      return [...(i ? [text(', ')] : []), ...before, xref, ...after];
    });
  },
  // An abstract: built from the entry's blocks (or its line, as one paragraph), which take rows of
  // their own, as a container's do: a heading in it is a paragraph (`header-nested`).
  abstract(n) {
    // A map's values each stand as the abstract's blocks (an abstract by language).
    const values = (v) => (v.t === 'MetaMap' ? Object.values(v.c).flatMap(values) : v.t === 'MetaList' ? v.c.flatMap(values) : [v]);
    const inAbstract = { ...FLOW, container: 'abstract' };
    const blocks = values(n.value).flatMap((v) => (v.t === 'MetaBlocks' ? mapBlocks(v.c, inAbstract)
      : lineHasWords(metaLine(v)) ? [{ type: 'paragraph', children: mapInlines(metaLine(v), inAbstract) }] : []));
    // An abstract with nothing in it makes no element ("The metadata").
    if (blocks.length === 0) return [];
    return { ...makeTag('abstract', blocks), form: 'long' };
  },
  // A library: built from a path the document names, one for each file, as named and as a path the
  // import writes, whether the file is there or not (reply 21-6); or from the works the document holds in
  // itself, one library of them all, in the format its row names.
  library(n, at, taken, attrs) {
    if (attrs.format === undefined) {
      return bibliographyPaths({ bibliography: n.value })
        .map((p) => ({ ...makeTag('library', [], { kwargs: { src: pathFor(p) } }), selfClosing: true, contentHandler: 'library' }));
    }
    const works = metaItems(n.value).map(cslValue);
    // An entry with nothing in it makes no element ("The metadata").
    if (!works.length) return [];
    // JSON reads `<\/` as `</`, so a text that holds the tag's own close does not end it.
    const json = JSON.stringify(works, null, 2).replace(/<\/(?=library)/gi, '<\\/');
    return { ...makeOpaqueTag('library', `${json}\n`, { contentHandler: 'library', positional: [attrs.format] }), form: 'long' };
  },
};

/**
 * A statement's parts as Pandoc's LaTeX reader gives an environment ("The LaTeX table"): its title (inlines,
 * or null) and its blocks. Pandoc opens the first paragraph with the name and number it printed, in bold,
 * then the title in parentheses and a point; a proof with "Proof." (or "Proof of …") in italics, and a box
 * at its end; and wraps each paragraph of a statement in amsthm's plain style in italics. All of that is
 * taken in here: what is left is the title and the blocks. Finding the title is each format's own
 * (STATEMENT_PARTS); building the element is shared (buildStatement).
 */
/** Whether a title's words are one parenthesis round the whole of them: the first `(` closes at the end. */
function wholeInParentheses(inlines) {
  const text = inlines.map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : '\u0000')).join('');
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i === text.length - 1;
  }
  return false;
}

export function latexStatementParts(n, element) {
  const blocks = structuredClone(blocksOf(n));
  const first = blocks[0];
  let title = null;
  if (first && (first.t === 'Para' || first.t === 'Plain')) {
    const xs = first.c;
    let i = 0;
    if (element === 'proof' && xs[0]?.t === 'Emph') {
      // "Proof." or "Proof of …": the words after "Proof", without the closing point.
      const inner = [...xs[0].c];
      const afterProof = inner[0]?.t === 'Str' && /^Proof\b/.test(inner[0].c);
      if (afterProof) {
        inner[0] = { t: 'Str', c: inner[0].c.replace(/^Proof\b/, '') };
        if (!inner[0].c) inner.shift();
      }
      while (inner[0]?.t === 'Space') inner.shift();
      const last = inner[inner.length - 1];
      if (last?.t === 'Str' && /\.$/.test(last.c)) {
        inner[inner.length - 1] = { t: 'Str', c: last.c.replace(/\.$/, '') };
        if (!inner[inner.length - 1].c) inner.pop();
      }
      // "Proof (X)", the head the render composes for a proof named X (the export writes it so): the
      // parentheses round the whole title are the head's, not the name's.
      const first = inner[0];
      const end = inner[inner.length - 1];
      if (afterProof && first?.t === 'Str' && end?.t === 'Str' && first.c.startsWith('(') && end.c.endsWith(')') && wholeInParentheses(inner)) {
        inner[0] = { t: 'Str', c: first.c.slice(1) };
        inner[inner.length - 1] = { t: 'Str', c: inner[inner.length - 1].c.slice(0, -1) };
        if (!inner[inner.length - 1].c) inner.pop();
        if (inner[0] && !inner[0].c) inner.shift();
      }
      title = inner.length ? inner : null;
      i = 1;
    } else if (xs[0]?.t === 'Strong' || xs[0]?.t === 'Emph') {
      // The head: in bold, or in italics in amsthm's remark style.
      i = 1;
      let j = i;
      while (xs[j]?.t === 'Space') j++;
      let k = j;
      if (xs[j]?.t === 'Str' && xs[j].c.startsWith('(')) {
        // The title runs to the parenthesis that closes the first: a title may hold parentheses of its own.
        let depth = 0;
        for (; k < xs.length; k++) {
          if (xs[k].t !== 'Str') continue;
          for (const ch of xs[k].c) depth += ch === '(' ? 1 : ch === ')' ? -1 : 0;
          if (depth <= 0) break;
        }
      }
      // A parenthesis that never closes is no title: the words stay where Pandoc put them.
      if (xs[j]?.t === 'Str' && xs[j].c.startsWith('(') && k < xs.length) {
        const inner = xs.slice(j, k + 1).map((x) => ({ ...x }));
        inner[0] = { t: 'Str', c: inner[0].c.replace(/^\(/, '') };
        inner[inner.length - 1] = { ...inner[inner.length - 1], c: inner[inner.length - 1].c.replace(/\)\.?$/, '') };
        title = inner.filter((x) => !(x.t === 'Str' && x.c === ''));
        i = k + 1;
        if (xs[i]?.t === 'Str' && xs[i].c === '.') i++;
      } else if (xs[j]?.t === 'Str' && xs[j].c === '.') i = j + 1;
    }
    while (xs[i]?.t === 'Space' || xs[i]?.t === 'SoftBreak') i++;
    first.c = xs.slice(i);
  }
  if (element === 'proof') {
    const last = blocks[blocks.length - 1];
    const end = last?.c?.[last.c.length - 1];
    if (end?.t === 'Str' && /◻$/.test(end.c)) {
      end.c = end.c.replace(/[\s ]*◻$/, '');
      if (!end.c) last.c.pop();
    }
  }
  // The italics Pandoc gives a statement in amsthm's plain style, which only its kinds take: an author's own
  // emphasis in another kind is the author's, and stays.
  if (PLAIN_STYLE.has(element)) {
    for (const b of blocks) {
      if (b.t !== 'Para' && b.t !== 'Plain') continue;
      const shown = b.c.filter((x) => x.t !== 'Space' && x.t !== 'SoftBreak');
      if (shown.length === 1 && shown[0].t === 'Emph') b.c = shown[0].c;
    }
  }
  return { title, blocks: blocks.filter((b) => !((b.t === 'Para' || b.t === 'Plain') && b.c.length === 0)) };
}

/**
 * amsthm's plain style, whose statements LaTeX sets in italics: the kinds that share the theorem counter, as
 * amsthm's usual setup has them share it (the engine's numbering states it).
 */
const PLAIN_STYLE = new Set([...NUMBERED_TAGNAMES].filter(([, counter]) => counter === 'theorem').map(([element]) => element));

/**
 * A statement's parts as Quarto writes a theorem-like block ("The Quarto table"): its title is `name=`, read as
 * Markdown ("Markdown written in an attribute"), or else a heading that is the block's first block (`heading`), which
 * is taken in and opens no section; with both, `name=` is the title and the heading stays in the blocks. No head is
 * printed in Pandoc's tree, so nothing else is taken in.
 */
export function quartoStatementParts(n) {
  const blocks = blocksOf(n);
  const typed = kvs(n).find(([k]) => k === 'name')?.[1];
  if (typed) return { title: readMarkdown(typed), blocks };
  if (blocks[0]?.t === 'Header') return { title: blocks[0].c[2], blocks: blocks.slice(1), headingId: blocks[0].c[1][0] || null, heading: blocks[0] };
  return { title: null, blocks };
}

/** How each format gives a statement's parts, by the name of the table that reads the file. */
const STATEMENT_PARTS = { latex: latexStatementParts, quarto: quartoStatementParts };
/** A table's step for a statement's parts: its own, or else that of the nearest table up its chain (R Markdown's is Quarto's). */
const statementParts = (table) => (INTERCHANGE[table]?.chain ?? [table]).map((name) => STATEMENT_PARTS[name]).find(Boolean);

/**
 * The blocks of a statement of a kind Enscribe has no element for, as the Quarto table keeps them: its text,
 * headed by its kind's word and its title in bold ("**Conjecture (A guess).**"), with no number. The word is
 * its row's (`word`); the title is the format's step's, taken in.
 */
function headedByItsWord(n, word) {
  const parts = statementParts(_table)?.(n) ?? { title: null, blocks: blocksOf(n) };
  // Its title, a heading's or what its name= reads as, keeps its markup in the bold head; a heading's classes do not.
  if (parts.heading) sayHeadingAttributes(parts.heading);
  const head = { t: 'Strong', c: [{ t: 'Str', c: word }, ...(parts.title ? [{ t: 'Space' }, { t: 'Str', c: '(' }, ...parts.title, { t: 'Str', c: ').' }] : [{ t: 'Str', c: '.' }])] };
  const [first, ...rest] = parts.blocks;
  if (first && (first.t === 'Para' || first.t === 'Plain')) return [{ t: first.t, c: [head, { t: 'Space' }, ...first.c] }, ...rest];
  return [{ t: 'Para', c: [head] }, ...parts.blocks];
}

/**
 * A heading taken in as a title (a callout's, a statement's) keeps its words and loses its classes and attributes, which
 * the run says in the words of a heading's (`header-attributes`; ruled 2026-12-17, #828).
 */
function sayHeadingAttributes(heading) {
  const [, classes, kv] = attrOf(heading);
  if (!classes.length && !kv.length) return;
  const row = ALL_IMPORT_ROWS.find((r) => r.id === 'header-attributes');
  say(`header-attributes:title:${classes.join(' ')}:${kv.map(([k]) => k).join(' ')}`, row.message);
}

/**
 * A theorem-like element or a proof, one builder for every format: from its kind (`element`), its
 * attributes (its id), its title (inlines, or null) and its blocks, which take rows of their own. Its title
 * is its `<name>` child, first, read as any inline content is, its markup kept, the same way for every format
 * ("Attributes that are content", #850): read before its blocks, in document order.
 */
export function buildStatement(element, attrs, title, blocks) {
  const inStatement = { ...FLOW, container: 'theorem' };
  const name = title ? mapInlines(title, inStatement) : [];
  const children = mapBlocks(blocks, inStatement);
  const named = name.length ? [makeTag('name', name)] : [];
  // A row's `[name]` (the attribute its `to` reads) is this child, not an attribute as well.
  const { name: _attribute, ...placedAttrs } = attrs;
  return { ...makeTag(element, [...named, ...children], placed(element, placedAttrs)), form: 'long' };
}

/**
 * A reference of LaTeX's, from a link Pandoc marks as one ("The LaTeX table"): one `<xref>` for each label
 * the link names (`reference`; `\cref{a,b}` names several), joined by commas and a last "and", as cleveref
 * joins them; its `format` is its row's. Its target is the label as LaTeX wrote it, renamed by its target
 * once the tree is mapped (`labels: target`). `\eqref` (the row `latex-eqref`) prints in parentheses. A
 * reference holds no content: its words are made.
 */
function latexReference(n, taken, attrs) {
  const labels = (kvs(n).find(([k]) => k === 'reference')?.[1] ?? '').split(',').map((l) => l.trim()).filter(Boolean);
  const kwargs = attrs.format ? { format: attrs.format } : {};
  const out = [];
  labels.forEach((label, i) => {
    if (i) out.push(text(i === labels.length - 1 ? ' and ' : ', '));
    out.push({ ...makeTag('xref', [], { kwargs }), atRefs: [label], content: null });
  });
  return decidingRows(taken).some((r) => r.id === 'latex-eqref') ? [text('('), ...out, text(')')] : out;
}

/**
 * A citation's items in Pandoc's citation syntax, which `<cite>` reads: each its prefix, key and suffix.
 * Written into `<cite>` (`written`), a prefix ends with no comma, which would start a new item, and a
 * prefix given as an attribute is left out here.
 */
function citeItems(n, { written = false, prefixAsAttribute = false } = {}) {
  return n.c[0].map((it) => {
    let prefix = prefixAsAttribute ? '' : line(wordsOf(it.citationPrefix));
    if (written) prefix = prefix.replace(/[\s,]+$/, '');
    return `${prefix ? `${prefix} ` : ''}@${it.citationId}${citeSuffix(wordsOf(it.citationSuffix).replace(/\s+/g, ' ').trimEnd())}`;
  }).join('; ');
}
/** A prefix that ends with a comma. */
const endsWithComma = (prefix) => /,\s*$/.test(prefix);

/** A citation item's suffix after its key: a locator follows the comma Enscribe reads it after. */
function citeSuffix(suffix) {
  if (suffix === '' || /^[,;\s]/.test(suffix)) return suffix;
  const first = suffix.split(/\s/)[0];
  return LOCATOR_TERMS.has(first) || /^\d/.test(first) ? `, ${suffix}` : ` ${suffix}`;
}

/** An inline list with each image replaced by its description, at any depth of inline wrappers. */
function withoutImages(inlines) {
  return (inlines ?? []).flatMap((x) => {
    if (x.t === 'Image') return withoutImages(x.c[1]);
    const lists = PANDOC_CONTENT[x.t]?.(x.c) ?? [];
    if (lists.length !== 1 || lists[0][0] !== INLINES) return [x];
    return [{ ...x, c: replaceInlines(x, withoutImages(lists[0][1])) }];
  });
}
/** A node's content with its list of inlines replaced, by Pandoc's schema for that kind. */
function replaceInlines(x, inlines) {
  switch (x.t) {
    case 'Quoted': case 'Span': return [x.c[0], inlines];
    case 'Link': case 'Image': return [x.c[0], inlines, x.c[2]];
    default: return inlines; // Emph, Strong, Underline, Strikeout, Superscript, Subscript, SmallCaps
  }
}

// The theorem-like elements and the proof, as the LaTeX table's rows name them.
for (const name of LATEX_STATEMENTS) {
  BUILDERS[name] = (n, at, taken, attrs) => {
    const parts = statementParts(_table)?.(n, name) ?? { title: null, blocks: blocksOf(n) };
    // A heading taken in as the title keeps no id: the step says so where a link or reference points at it. Its classes
    // and attributes are not kept, and the run says so.
    if (parts.headingId) _titleIds.push(parts.headingId);
    if (parts.heading) sayHeadingAttributes(parts.heading);
    return buildStatement(name, attrs, parts.title, parts.blocks);
  };
}

/**
 * The elements a heading becomes, built from its title, its inlines held as the parser's short form holds
 * them: the three sections, and a part (an appendix, after `\appendix`).
 */
for (const name of NAV_ITEM_TAGNAMES) {
  BUILDERS[name] = (n, at, taken, attrs) => ({
    ...makeTag(name, mapInlines(inlinesOf(n), { ...FLOW, container: at.container }), placed(name, attrs)),
    paragraphUnwrapped: true,
  });
}

/**
 * A metadata value as a line of inlines: its inlines, a string's text. Blocks give one line: a
 * paragraph its inlines, any other block its words, joined by a space. A map gives its name: its
 * `name`, its `literal`, or its `given` and `family` (CSL's name fields); else its values, joined
 * by commas.
 */
/** Whether a line of inlines holds a word: a `Str` with text, or any node that is not a space or a break. */
const lineHasWords = (inlines) => inlines.some((x) => (x.t === 'Str' ? x.c.trim() !== '' : !['Space', 'SoftBreak', 'LineBreak'].includes(x.t)));

function metaLine(v) {
  if (!v) return [];
  if (v.t === 'MetaInlines') return v.c;
  if (v.t === 'MetaString') return [{ t: 'Str', c: v.c }];
  if (v.t === 'MetaBool') return [{ t: 'Str', c: String(v.c) }];
  if (v.t === 'MetaMap') {
    const f = v.c;
    if (f.name) return metaLine(f.name);
    if (f.literal) return metaLine(f.literal);
    if (f.given || f.family) return [...metaLine(f.given), ...(f.given && f.family ? [{ t: 'Space' }] : []), ...metaLine(f.family)];
    return metaLine({ t: 'MetaList', c: Object.values(f) });
  }
  // An item with no words makes no item ("The metadata").
  if (v.t === 'MetaList') return v.c.filter((x) => lineHasWords(metaLine(x))).flatMap((x, i) => (i ? [{ t: 'Str', c: ',' }, { t: 'Space' }, ...metaLine(x)] : metaLine(x)));
  if (v.t === 'MetaBlocks') {
    return v.c.flatMap((b, i) => [...(i ? [{ t: 'Space' }] : []), ...(b.t === 'Para' || b.t === 'Plain' ? b.c : [{ t: 'Str', c: line(wordsOf([b])) }])]);
  }
  return [];
}

/**
 * An entry of the metadata whose element holds a line: one element for each item of a list when the
 * element may stand more than once in `<meta>` (an author, a date), else one holding the items,
 * separated by commas (the keywords).
 */
function metaElements(element, n, attrs) {
  const multiple = VOCABULARY.meta.content.shape.find((s) => s.element === element)?.multiple === true;
  // An entry with no words (LaTeX's `\date{}`) makes no element: there is nothing to keep ("The metadata").
  const values = (multiple ? metaItems(n.value) : [n.value]).filter((v) => lineHasWords(metaLine(v)));
  return values.map((v) => ({ ...makeTag(element, mapInlines(metaLine(v), FLOW), placed(element, attrs)), paragraphUnwrapped: true }));
}

/** Any other element of the vocabulary: a tag holding the node's content, mapped by its own rows. */
function buildTag(name, n, at, attrs) {
  if (n.t === 'Meta') return metaElements(name, n, attrs);
  const content = PANDOC_CONTENT[n.t]?.(n.c) ?? [];
  const holdsBlocks = content.some(([family]) => family === BLOCKS);
  const children = holdsBlocks
    ? mapBlocks(blocksOf(n), { ...FLOW, container: n.t === 'Note' ? 'note' : at.container })
    : mapInlines(inlinesOf(n), { ...at, wrappers: at.wrappers + 1 });
  return makeTag(name, children, placed(name, attrs));
}

/** A node mapped by the rows it takes: a node, a list of nodes, or nothing. */
function byRows(n, at, family) {
  const taken = takeRows(n, at, family);
  const built = buildByRows(n, at, taken, family);
  // A paragraph a node standing alone in it takes in takes no row of its own.
  if (!built?.[TAKEN_IN]) _onTaken?.(n, taken);
  return built;
}

/**
 * The line of a tie at run time ("A tie at run time", interchange.md), for an author: what happened in the
 * document (`what` is marked as both of two kinds, the rows' marks as written; Enscribe cannot tell which it is;
 * it is `as`), then the rows' ids in brackets, for whoever debugs. The importer and the exporter say it.
 */
export function tieLine(what, tie, as) {
  // Each mark as the author wrote it: a class by its name, an id as `#id`, another attribute as `[name=value]`.
  const markOf = (r) => {
    const [cls] = r.selectors.from.classes;
    const [a] = r.selectors.from.attrs;
    if (cls) return cls;
    if (a?.name === 'id' && a.op === '=') return `#${a.value}`;
    if (a?.name === 'id' && a.op === '^=') return `#${a.value}…`;
    return a ? `[${a.name}${a.op === 'present' ? '' : `${a.op}${a.value}`}]` : r.id;
  };
  const kinds = tie.map((r) => `\`${markOf(r)}\``);
  return `${what} is marked as both ${kinds.join(' and ')}, and Enscribe cannot tell which it is; it is ${as}. [rows ${tie.map((r) => r.id).join(', ')}]`;
}

/**
 * A node that meets two rows the rule cannot tell apart takes neither: its kind's main row maps it, and
 * a loss mark before it and a line in the run say so (tieLine).
 */
function tieMark(n, taken, family) {
  const what = n.t === 'Div' ? 'A block' : n.t === 'Span' ? 'A span' : `A ${n.t}`;
  const as = taken.deciding?.to === 'text' ? 'imported as plain content' : `imported as ${taken.deciding?.selectors.to.name ?? 'its words'}`;
  const message = tieLine(what, taken.tie, as);
  say(`tie:${taken.tie.map((r) => r.id).join('+')}`, message);
  return lostMark(n.t, message, family === BLOCKS);
}

/**
 * A node whose decider answers none of its rows ("Cases decided together", interchange.md) takes none of
 * them: its other rows map it, and a loss mark before it and a line in the run name the decider, its
 * answer and its rows. A decider's wrong answer is the importer's error, never the document's.
 */
function undecidedMark(n, taken, family) {
  const { name, answer, rows } = taken.undecided;
  const message = `The importer's decider ${name} answered ${JSON.stringify(answer)} for a ${n.t}, which is none of its rows (${rows.map((r) => r.id).join(', ')}); the ${n.t} is imported by its other rows.`;
  say(`undecided:${name}`, message);
  return lostMark(n.t, message, family === BLOCKS);
}

function buildByRows(n, at, taken, family) {
  if (taken.tie) return [tieMark(n, taken, family), ...[buildByRows(n, at, { deciding: taken.deciding, also: [], adding: taken.adding, undecided: taken.undecided }, family)].flat().filter(Boolean)];
  if (taken.undecided) return [undecidedMark(n, taken, family), ...[buildByRows(n, at, { ...taken, undecided: undefined }, family)].flat().filter(Boolean)];
  // Two rows of one node that say the same line say it once ("How rows combine on one node").
  const saidHere = new Set();
  for (const row of [...decidingRows(taken), ...taken.adding]) {
    const line = `${row.message ?? ''}\u0000${NAMED_IN_LINE[row.id]?.(n) ?? ''}`;
    if (row.disposition !== 'maps' && row.message && saidHere.has(line)) continue;
    saidHere.add(line);
    if (_listingOfCell.get(n)?.has(row.id)) continue;
    reportRow(row, n);
    if (!_rowsSaid.has(n)) _rowsSaid.set(n, new Set());
    _rowsSaid.get(n).add(row.id);
  }
  if (decidingRows(taken).some((r) => APPENDIX_COMMAND.has(r.id))) {
    _afterAppendix = true;
    return null;
  }
  const row = taken.deciding;
  if (row.disposition === 'none') {
    // A node a `none` row takes leaves a marker; a line break, which holds nothing, its space; an
    // entry of the metadata, which stands outside the reading flow, nothing.
    if (n.t === 'LineBreak') return text(' ');
    if (n.t === 'Meta') return null;
    const what = n.t === 'RawBlock' || n.t === 'RawInline' ? `${n.t}(${n.c[0]})` : n.t;
    return lostMark(what, row.message, family === BLOCKS);
  }
  if (row.to === 'text') {
    // A statement of a kind with no element: its text under its word and title in bold (`word`).
    if (row.word) return mapBlocks(headedByItsWord(n, row.word), { ...at, container: 'statement' });
    // Its content stands in its place: no element is made, so the node wraps nothing.
    const holdsBlocks = (PANDOC_CONTENT[n.t]?.(n.c) ?? []).some(([family]) => family === BLOCKS);
    return holdsBlocks ? mapBlocks(blocksOf(n), at) : mapInlines(inlinesOf(n), at);
  }
  const element = row.selectors.to.name;
  const attrs = attributesFor(n, taken, element);
  const build = BUILDERS[element];
  if (build) return build(n, at, taken, attrs);
  if (VOCABULARY[element]) return buildTag(element, n, at, attrs);
  throw new Error(`pandoc-import: the row ${row.id} names ${element}, which the importer has no builder for`);
}

/** Pandoc inlines to Enscribe inlines. */
function mapInlines(inlines, at = FLOW) {
  const out = [];
  for (const [i, n] of (inlines ?? []).entries()) {
    if (isTakenIn(inlines, i)) continue;
    // A word is the words, but where a row of the table meets it: a form of the format's own that Pandoc gives as a
    // word ("Pandoc's text has no row"; R Markdown's `\@ref(…)`).
    if (n.t === 'Str') {
      const where = { ...at, siblings: inlines };
      if (_rows.rowsOf('Str') && _rows.take(n, where)?.deciding) out.push(...[byRows(n, where, INLINES) ?? []].flat());
      else out.push(text(n.c));
    } else if (n.t === 'Space' || n.t === 'SoftBreak') out.push(text(' '));
    else if (isPiece(n)) out.push(...readPiece(() => mapInlines(n.c[1], at)));
    else { const r = byRows(n, { ...at, siblings: inlines }, INLINES); if (r) out.push(...(Array.isArray(r) ? r : [r])); }
  }
  return merged(out);
}

/** A mark that stands for a place among the blocks: one whose deciding row makes neither words nor an element of a line of text. */
const isBlockMark = (x) => isMark(x) && !decidingRows(_rows.take(x, FLOW) ?? { deciding: null, also: [], adding: [] })
  .some((r) => r.to === 'text' || INLINE_TAGNAMES.has(r.selectors.to?.name));
/**
 * Pandoc blocks to Enscribe blocks: the one walk of the document's blocks, in its order. Where a node
 * stands is its `at`; the walk adds `afterAppendix` to it once a block it walked took a row of
 * `\appendix` (APPENDIX_COMMAND: a switch in the order of the document, as in LaTeX, so a command inside
 * a fenced block counts for every block after it), and the cases read it there.
 */
/**
 * The blocks as the walk reads them: a mark ends its paragraph ("The LaTeX table"). A mark whose row makes a block
 * stands for a place among the blocks, as LaTeX starts what the command begins as a block wherever it stands:
 * the words before it are a paragraph, the mark a paragraph of its own, the words after it another paragraph;
 * the space round a mark goes with it. One rule for every such mark (`\appendix`'s, the list's). A mark whose row
 * makes words, or an element that sits in a line of text (`INLINE_TAGNAMES`, `source_position: inline`), stays in its
 * sentence (a package's command that prints words, #908).
 */
function marksEndParagraphs(blocks) {
  const ends = (b) => (b.t === 'Para' || b.t === 'Plain') && b.c.some(isBlockMark) && !(b.c.length === 1 && isBlockMark(b.c[0]));
  if (!(blocks ?? []).some(ends)) return blocks;
  // What stands between words goes with the mark: a space, a line's end, and a line break (`\\`), which ends no
  // line where the paragraph ends.
  const space = (x) => x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'LineBreak';
  return blocks.flatMap((b) => {
    if (!ends(b)) return [b];
    const out = [];
    let words = [];
    const flush = () => {
      while (words.length && space(words[0])) words.shift();
      while (words.length && space(words[words.length - 1])) words.pop();
      if (words.length) out.push({ t: b.t, c: words });
      words = [];
    };
    for (const x of b.c) {
      if (isBlockMark(x)) { flush(); out.push({ t: b.t, c: [x] }); } else words.push(x);
    }
    flush();
    return out;
  });
}

function mapBlocks(given, at = FLOW) {
  const out = [];
  const blocks = marksEndParagraphs(given);
  for (const b of blocks ?? []) {
    const here = { ...at, siblings: blocks, outermost: at === DOCUMENT, ...(_afterAppendix ? { afterAppendix: true } : {}), ...(_inAppendix ? { inAppendix: true, appendixLevel: _appendixLevel } : {}) };
    const r = isPiece(b) ? readPiece(() => mapBlocks(b.c[1], at)) : byRows(b, here, BLOCKS);
    if (r) out.push(...(Array.isArray(r) ? r : [r]));
    // Under an appendix: once a block the walk passed became one, read from what was built, from the level of its
    // heading. A heading in the flow of the marked appendix's level or above that became none ends it (#758).
    if ([r].flat().some((x) => x?.tagname === 'book-part' && x.kwargs?.type === 'appendix')) {
      _inAppendix = true;
      _appendixLevel = b.t === 'Header' ? b.c[0] : 1;
    } else if (_inAppendix && !_afterAppendix && b.t === 'Header' && !nestedHeading(b, here) && b.c[0] <= _appendixLevel) {
      _inAppendix = false;
    }
  }
  return out;
}

/**
 * The metadata: each entry by the rows it takes. An element `<meta>` holds stands in it (the gate's list
 * of its children, in that order); `<abstract>` stands at the head of the body; a `<library>` stands in
 * `<data>`, the one element whose content the vocabulary lets hold it, at the end ("The metadata",
 * notes/specs/interchange.md).
 */
function mapMeta(meta) {
  const order = [...getStructuredSpec('meta').childAllowlist];
  const host = (element) => Object.keys(VOCABULARY).filter((k) => VOCABULARY[k]?.content?.shape?.some?.((s) => s.element === element));
  const inMeta = [];
  const front = [];
  const back = [];
  for (const [key, value] of Object.entries(meta ?? {})) {
    const built = byRows({ t: 'Meta', key, value }, FLOW, 'Meta');
    for (const el of [built ?? []].flat()) {
      if (order.includes(el.tagname)) inMeta.push(el);
      else if (host(el.tagname).length === 1) back.push(el);
      else front.push(el);
    }
  }
  inMeta.sort((a, b) => order.indexOf(a.tagname) - order.indexOf(b.tagname));
  const head = inMeta.length ? [{ ...makeTag('meta', inMeta, { kwargs: { type: 'article' } }), form: 'long' }] : [];
  // Each element kept apart in the back stands in its one host, one host holding them all.
  const hosts = new Map();
  for (const el of back) {
    const name = host(el.tagname)[0];
    if (!hosts.has(name)) hosts.set(name, []);
    hosts.get(name).push(el);
  }
  const tail = [...hosts].map(([name, children]) => ({ ...makeTag(name, children), form: 'long' }));
  return { head: [...head, ...front], tail };
}

/** Elsevier's `keyword` environment becomes a `Div.keyword` whose `\\sep` markers Pandoc writes as commas. */
function takeLatexKeywords({ blocks: input = [], meta = {}, log = [] }) {
  if (_table !== 'latex') return { blocks: input, meta, log };
  let consumed = 0;
  const blocks = [];
  const values = [];
  for (const block of input) {
    const view = block?.t === 'Div' ? pandocView(block, 'latex') : null;
    if (!view?.classes.includes('keyword')) {
      blocks.push(block);
      continue;
    }
    const content = block.c?.[1] ?? [];
    const supported = content.length > 0 && content.every((part) =>
      (part?.t === 'Para' || part?.t === 'Plain')
      && part.c.every((inline) => ['Str', 'Space', 'SoftBreak', 'LineBreak'].includes(inline?.t)));
    if (!supported) {
      blocks.push(block);
      continue;
    }
    const extracted = content.flatMap((part) => line(wordsOf(part.c)).split(',').map((value) => value.trim()).filter(Boolean));
    if (!extracted.length) {
      blocks.push(block);
      continue;
    }
    consumed++;
    values.push(...extracted);
  }
  if (!consumed) return { blocks, meta, log };
  // Pandoc logs the opening even when we read its Div. Keep the warnings
  // if another keyword environment could not be matched to a consumed block.
  const opener = (e) => e?.type === 'SkippedContent' && /^\\begin\{keyword\}\s*$/.test(e.contents);
  if (log.filter(opener).length === consumed) log = log.filter((e) => !opener(e));
  const items = [...metaItems(meta.keywords), ...values.map((c) => ({ t: 'MetaString', c }))];
  return { blocks, meta: { ...meta, keywords: { t: 'MetaList', c: items } }, log };
}

/** The paths a `bibliography` entry of the metadata names, as the document wrote them (a string, a line, or a list of them). */
export function bibliographyPaths(meta) {
  return metaItems(meta?.bibliography).map((v) => line(wordsOf(metaLine(v)))).filter(Boolean);
}


/**
 * Convert a pandoc JSON AST to an Enscribe mdast tree, by the rows of a table that reads Pandoc's tree:
 * `table` names it (`tableFor` gives an input's), the table of Pandoc's tree when none is named.
 *
 * `onDropped(message)` hears each loss, in its row's words; `onTaken(node, { deciding, adding })` hears
 * the rows each node takes (the guard of the disposition tables reads it). `paths: { source, target }`
 * are the folders of the source and of the `.emd` written ("Paths an import writes",
 * notes/specs/interchange.md); with none, a path is written as the document wrote it.
 *
 * @param {object} ast  parsed pandoc JSON AST
 * @param {{ table?: string, onDropped?: Function, onTaken?: Function, paths?: { source: string, target: string } }} [opts]
 * @returns {import('mdast').Root}
 */
/** Whether a `nocite` entry holds a request for every work (`@*`; LaTeX's `\\nocite{*}`). */
const asksForEveryWork = (value) => [...pandocNodes({ meta: { nocite: value }, blocks: [] })].some(({ node }) => node.t === 'Cite' && node.c[0].some((it) => it.citationId === '*'));

/**
 * A request for every work (`meta-nocite-all`), once the whole tree is mapped: every list the document places
 * asks for them; where it places none, the list the row built stands at the end, where the page would add one:
 * a document with no library has no list (notes/specs/interchange.md, "What the list holds").
 */
function placeListOfEveryWork(root, list) {
  const placed = [...tagsOf(root)].filter((t) => t.tagname === 'bibliography');
  for (const t of placed) Object.assign(t.kwargs, list.kwargs);
  if (placed.length || ![...tagsOf(root)].some((t) => t.tagname === 'library')) return;
  const data = root.children.findIndex((x) => x?.tagname === 'data');
  root.children.splice(data < 0 ? root.children.length : data, 0, list);
}

/** Whether a document has a `refs` block anywhere. */
const hasRefsBlock = (ast) => [...pandocNodes(ast)].some(({ node }) => (node.t === 'Div' && attrOf(node)[0] === 'refs') || isListMark(node));
/** A mark LaTeX's macro file leaves for the list of references (`\printbibliography`, `\bibliography`): the list's place, as a `refs` block is. */
const isListMark = (x) => isMark(x) && decidingRows(_rows.take(x, FLOW) ?? { deciding: null, also: [], adding: [] }).some((r) => r.selectors.to?.name === 'bibliography');
/** Whether a document cites a work (a citation one of whose keys is not a label of the table), or names `nocite`. */
function citesAWork(ast) {
  if (ast.meta?.nocite !== undefined) return true;
  const isLabel = (key) => Object.keys(_labels ?? {}).some((p) => keyAsLookedUp(key).startsWith(p));
  return [...pandocNodes(ast)].some(({ node }) => node.t === 'Cite' && node.c[0].some((it) => !isLabel(it.citationId)));
}

/**
 * The list of references (notes/specs/interchange.md, "The table of Pandoc's tree"), once the whole tree is
 * mapped: the heading of the section that holds only the list, whose marker div-refs's builder marked, or
 * the last heading the walk marked, heads the list. Its words are the list's heading (`bibliography-heading`,
 * in the one `<config>`), its id the list's id, and no section is written for it. Each line is said once.
 */
function takeInListHeading(root) {
  const kids = root.children;
  const isHeading = (x) => x?.type === 'enscribeTag' && NAV_ITEM_TAGNAMES.includes(x.tagname);
  const configOf = () => {
    let config = kids.find((x) => x?.type === 'enscribeTag' && x.tagname === 'config');
    if (!config) {
      config = { ...makeTag('config', [], { kwargs: {} }), selfClosing: true, content: null };
      kids.splice(kids[0]?.tagname === 'meta' ? 1 : 0, 0, config);
    }
    return config;
  };
  const field = kids.some((x) => x?.tagname === 'config' && x.kwargs?.['bibliography-heading'] !== undefined);
  // The heading is removed by itself, not by its place: configOf may put a <config> before it.
  const replaced = [];
  const headList = (heading, list, { words, markup }) => {
    configOf().kwargs['bibliography-heading'] = words;
    if (heading.id && list.id && list.id !== heading.id) replaced.push(list.id);
    if (heading.id) list.id = heading.id;
    if (markup) say('list-heading-markup', LIST_HEADING_MARKUP);
  };
  const markers = kids.filter((x) => x?.[TAKES_LIST_HEADING]);
  let taken = false;
  for (const [k, list] of markers.entries()) {
    const heading = kids[kids.indexOf(list) - 1];
    if (!isHeading(heading)) continue;
    if (k > 0) { say('list-second', LIST_SECOND); break; }
    if (field) say('list-heading-field', LIST_HEADING_FIELD);
    headList(heading, list, list[TAKES_LIST_HEADING]);
    kids.splice(kids.indexOf(heading), 1);
    taken = true;
  }
  const last = kids.find((x) => x?.[IS_LIST_HEADING]);
  if (last && !taken) {
    const list = { ...makeTag('bibliography', [], {}), selfClosing: true, content: null };
    headList(last, list, last[IS_LIST_HEADING]);
    kids.splice(kids.indexOf(last), 1, list);
    taken = true;
  }
  if (!taken && field && _fieldMarkup) say('list-heading-markup', LIST_HEADING_MARKUP);
  // The list carries one id: the `refs` block's gives way to the heading's.
  const lost = pointedAt(root, replaced);
  if (lost.length) say('list-refs-id', noTarget('The `refs` block\'s id, which the list\'s heading replaces,', lost));
  // A heading taken in as a statement's title keeps no id ("The Quarto table").
  const titles = pointedAt(root, _titleIds);
  if (titles.length) say('title-id', noTarget('The id of a heading taken in as a statement\'s title', titles));
}

/** Every Enscribe tag in a tree, in document order. */
function* tagsOf(node) {
  if (!node || typeof node !== 'object') return;
  if (node.type === 'enscribeTag') yield node;
  for (const key of ['children', 'content']) if (Array.isArray(node[key])) for (const child of node[key]) yield* tagsOf(child);
}

/**
 * `labels` (notes/specs/interchange.md): each label renamed by the table's rule, once the whole tree is mapped,
 * since a reference may stand before its target; every reference to it and every link to it (`#label`) follow.
 * The rule is the table's `labels`: a map of prefixes (Quarto's: `fig-a` is `fig:a`, an id with no prefix of
 * the map as written), or `target` (LaTeX's): the element's prefix (`id_prefix`, from the vocabulary), a colon,
 * and the label after its own first colon (the whole label when it has none). Two labels that would become
 * one id are reported, and the second keeps its whole label after its element's prefix (and a number after
 * that, if that id is given too). A label no element of the tree carries is left as written by `target`, so
 * a reference to it is Enscribe's missing-target mark, and renamed by a map. `report(message)` hears it all.
 */
/** The characters an Enscribe identifier never holds: whitespace and the structural delimiters (shorthand-syntax.md). */
const NOT_IN_AN_ID = /[\s<>|"'\[\],]/g;

export function renameLabels(root, labels, report = () => {}, cells = []) {
  // A label of an element another table read is renamed by that table's labels, unless the document's own map knows
  // its prefix ("LaTeX written in Markdown"); a document's table with none keeps its own labels as they are.
  const { map, target } = labelRules(labels);
  const hasPrefix = (rules, id) => Boolean(rules.map) && Object.keys(rules.map).some((p) => id.startsWith(p));
  // The rule that renames a label: the map, where the label has one of its prefixes; else `target`, where the table has
  // it (the R Markdown table has both, the map first: #838); else the map, which leaves the label as it stands.
  const ruleOf = (tag) => {
    const rules = tag[READ_BY] && !hasPrefix({ map }, tag.id) ? labelRules(INTERCHANGE[tag[READ_BY]]?.labels) : { map, target };
    if (hasPrefix(rules, tag.id)) return 'map';
    return rules.target ? 'target' : rules.map ? 'map' : null;
  };
  // A table's cells are mapped beside the tree (cellText): the renaming reaches them too.
  const all = { type: 'root', children: [root, ...cells.flat()] };
  const renamed = new Map();
  const given = new Map(); // an id given → the label of the element that took it
  const byLatex = new Map(); // a label → whether LaTeX gave it, for the first element that has it
  for (const tag of tagsOf(all)) {
    if (!tag.id) continue;
    // One label given in LaTeX and in the document's own markup: a reference reaches the later, as LaTeX's does.
    if (byLatex.has(tag.id) && byLatex.get(tag.id) !== Boolean(tag[READ_BY])) report(`The label ${tag.id} is given in LaTeX and in the document's own markup; a reference or a link to it reaches the later of the two, as in LaTeX.`);
    if (!byLatex.has(tag.id)) byLatex.set(tag.id, Boolean(tag[READ_BY]));
    const prefix = idPrefixOf(tag.tagname, tag.kwargs ?? {});
    const rule = ruleOf(tag);
    if (!rule) { renamed.set(tag.id, tag.id); continue; }
    let id;
    if (rule === 'target') {
      if (!prefix) continue;
      const colon = tag.id.indexOf(':');
      const rest = colon >= 0 ? tag.id.slice(colon + 1) : tag.id;
      // A character an Enscribe id cannot hold (shorthand-syntax.md, "identifier") is written `-`, and said.
      const written = rest.replace(NOT_IN_AN_ID, '-');
      if (written !== rest) report(`The label ${tag.id} holds a character an Enscribe id cannot hold; it is written ${prefix}:${written}.`);
      id = `${prefix}:${written}`;
    } else id = renameLabel(tag.id);
    if (given.has(id)) {
      // The second keeps its whole label after its element's prefix (an element with none keeps the id), and, if
      // that too is given, a number after it. A reference to a label given twice follows the last.
      const first = given.get(id);
      const whole = prefix ? `${prefix}:${tag.id}` : id;
      let free = whole;
      for (let k = 2; given.has(free); k++) free = `${whole}-${k}`;
      report(`Two labels, ${first} and ${tag.id}, would both become the id ${id}; ${tag.id} becomes ${free}.`);
      id = free;
    }
    given.set(id, tag.id);
    renamed.set(tag.id, id);
    // A display's other labels reach that display (`math-display-tex-labels`).
    for (const other of tag[OTHER_LABELS] ?? []) if (!renamed.has(other)) renamed.set(other, id);
    tag.id = id;
  }
  const follow = (label) => renamed.get(label) ?? (map ? renameLabel(label) : label);
  for (const tag of tagsOf(all)) {
    if (tag.tagname === 'xref') tag.atRefs = (tag.atRefs ?? []).map(follow);
    if (tag.tagname === 'a') {
      const href = tag.kwargs?.href;
      if (typeof href === 'string' && href.startsWith('#')) tag.kwargs.href = `#${follow(href.slice(1))}`;
    }
  }
}

// ─── What a reader leaves out: Pandoc's log, and the source's comments ("The LaTeX table") ──────────────

/**
 * The commands the macro file given to a document defines ("The macro file"), for one that uses `uses` (condition 3):
 * check 14 holds each line to this form.
 */
function macroCommandsOf(table, uses) {
  // A line that marks a construct (its row keyed by the mark's span); a command of Pandoc's template, read
  // as its argument, has its row keyed by its own entry, which says nothing ("The macro file").
  return new Set((INTERCHANGE[table]?.import ?? []).filter((r) => r.selectors.from.name === 'Span' && (r['macro-for'] === undefined || uses.has(r['macro-for'])))
    .map((r) => /^\\(?:re)?newcommand\{(\\[A-Za-z@]+)\}/.exec(r.macro ?? '')?.[1]).filter(Boolean));
}

/**
 * Where an entry of Pandoc's log stands, 'preamble' or 'body' ("The LaTeX table"): an entry of the main
 * file by its line against `\begin{document}`'s; a package's or a class's in the preamble; another file's
 * where the file that reads it in does (latexSourceFacts); a file none names, in the body. With no source read
 * (a tree given by hand), in the body.
 */
function standsIn(entry, facts, main) {
  const file = entry.source ?? main;
  const begin = facts?.begin;
  if (file === main) {
    if (!begin) return 'body';
    // Pandoc's log places an entry where it finished reading the command: on the line of
    // `\begin{document}`, at or before its column is before it.
    return entry.line < begin.line || (entry.line === begin.line && (entry.column ?? Infinity) <= begin.column) ? 'preamble' : 'body';
  }
  if (/\.(?:sty|cls)$/i.test(file ?? '')) return 'preamble';
  return facts?.stands.get(file) ?? 'body';
}

/** What a line names an entry by: a command (an environment by its `\begin{…}`), a file or a name; null for a comment. */
function subjectOf(entry) {
  // A path, an address or the words of the document are their own name: one that begins with a backslash (`\\server\a.png`) is no command.
  if (typeof (entry.path ?? entry.words) === 'string') return (entry.path ?? entry.words).trim();
  const subject = entry.contents ?? entry.name ?? null;
  if (typeof subject !== 'string') return null;
  const command = /^\\(?:begin\{[^{}]*\}|[A-Za-z@]+\*?|.)/.exec(subject);
  return command ? command[0] : subject.trim();
}

/** The text of a skipped command in its line is cut after this many characters, and a line shows this many texts ("The LaTeX table"). */
const SHOWN = 80;
const SHOWN_TEXTS = 3;
/**
 * What a line shows of an entry: a skipped command with what it held, as Pandoc hands it over (the author's own
 * commands in it already replaced), on one line, cut after SHOWN characters (a backtick, LaTeX's opening
 * quotation mark, as that mark, since the line sets the text in backticks; no control character, which a
 * terminal would obey); anything else by its name.
 */
function shownOf(entry) {
  if (typeof entry.contents !== 'string') return subjectOf(entry);
  const text = [...line(entry.contents).replace(/`/g, '‘').replace(/\p{Cc}/gu, '')];
  return text.length > SHOWN ? `${text.slice(0, SHOWN).join('')}…` : text.join('');
}

/** A line names at most this many lines, or names, then how many more ("The LaTeX table"). */
const LISTED = 10;
/** Where entries stood: the main file's lines first, then each other file's, named; at most LISTED lines. */
function whereOf(entries, main) {
  const byFile = new Map();
  for (const e of entries) {
    if (typeof e.line !== 'number') continue;
    const file = e.source ?? main;
    if (!byFile.has(file)) byFile.set(file, new Set());
    byFile.get(file).add(e.line);
  }
  const files = [...byFile.keys()].sort((a, b) => (a === main ? -1 : b === main ? 1 : 0));
  let left = LISTED;
  let more = 0;
  const parts = [];
  for (const file of files) {
    const lines = [...byFile.get(file)].sort((a, b) => a - b);
    const shown = lines.slice(0, Math.max(left, 0));
    more += lines.length - shown.length;
    left -= shown.length;
    if (shown.length) parts.push(`${file === main ? '' : `${file}, `}${shown.length > 1 ? 'lines' : 'line'} ${shown.join(', ')}`);
  }
  return `${parts.join('; ')}${more ? ` and ${more} more` : ''}`;
}
/** Names in a line, at most `most` (LISTED), then how many more, and how many there are in all. */
function listed(names, count, most = LISTED) {
  const more = names.length > most ? ` and ${names.length - most} more` : '';
  return `${names.slice(0, most).map((x) => `\`${x}\``).join(', ')}${more}${count > 1 ? ` (${count.toLocaleString('en-US')} in all)` : ''}`;
}
/**
 * The line of a group of what a reader leaves out (notes/specs/interchange.md, "Import loss accounting"):
 * a summary row's names, at most LISTED, and how many in all, or, where each entry is a kind and its count
 * (Word's tracked changes), each kind with its count; any other row's one command or file, with the first
 * SHOWN_TEXTS texts it had (shownOf), how many times and where;
 * with no name, how many times and where.
 */
function outsideLine({ row, names, entries }, main) {
  const message = row.message.replace(/\.$/, '');
  const counted = (n, kind) => `${n.toLocaleString('en-US')} ${kind}${n === 1 ? '' : /x$/.test(kind) ? 'es' : 's'}`;
  if (row.report === 'summary' && entries.every((e) => e.count !== undefined && e.name)) return `${message}: ${entries.map((e) => counted(e.count, e.name)).join(', ')}.`;
  const count = entries.reduce((n, e) => n + (e.count ?? 1), 0);
  const times = count > 1 ? `${count.toLocaleString('en-US')} times` : '';
  const where = whereOf(entries, main);
  const paren = [times, where].filter(Boolean).join(', ');
  if (names.length === 0) return `${message}${paren ? ` (${paren})` : ''}.`;
  if (row.report === 'summary') return `${message}: ${listed(names, count)}.`;
  return `${message}: ${listed(names, 1, SHOWN_TEXTS)}${paren ? ` (${paren})` : ''}.`;
}

/**
 * The author's `\newtheorem` lines that count their statements otherwise than Enscribe does ("The LaTeX table", #905).
 * Enscribe counts the kinds that share a counter in the engine's numbering (NUMBERED_TAGNAMES) in one series, through
 * the whole document. A line's kind is kindOfLine's; a line of no kind counts in its series all the same, and a starred
 * line counts nothing. A series (the lines that count together, following `[prop]`, and aliascnt's aliases, to the line
 * that starts it) differs from Enscribe's when it starts again in each section, when it counts with a counter that is no
 * line's (`[equation]`), when it holds a line of no kind, when its kinds are not all of one of Enscribe's series, or when
 * a kind of it shares Enscribe's series with a kind of another. Each line of a series that differs and holds a kind is
 * returned, in the source's order.
 */
function countedOtherwise({ lines, aliases }) {
  const counting = lines.filter((d) => !d.starred);
  const byEnv = new Map(counting.map((d) => [d.env, d]));
  // The counter a line names, through aliascnt's aliases.
  const counterOf = (name, seen = new Set()) => (aliases.has(name) && !seen.has(name) ? counterOf(aliases.get(name), seen.add(name)) : name);
  // What starts a line's series: a line, or the name of a counter that is no line's.
  const rootOf = (d, seen = new Set()) => {
    if (d.shared === null) return d;
    const name = counterOf(d.shared);
    const next = byEnv.get(name);
    if (!next) return name;
    return next === d || seen.has(next.env) ? next : rootOf(next, seen.add(d.env));
  };
  const series = new Map();
  for (const d of counting) {
    const root = rootOf(d);
    if (!series.has(root)) series.set(root, []);
    series.get(root).push(d);
  }
  const counterOfKind = (kind) => NUMBERED_TAGNAMES.get(kind);
  const counters = (members) => new Set(members.map(kindOfLine).filter(Boolean).map(counterOfKind));
  const differs = (root, members) => {
    const kinds = members.map(kindOfLine);
    if (!kinds.some(Boolean)) return false;
    const own = counters(members);
    return typeof root === 'string' || root.within !== null || kinds.includes(null) || own.size > 1
      || [...series].some(([other, them]) => other !== root && [...counters(them)].some((c) => own.has(c)));
  };
  const named = new Set([...series].filter(([root, members]) => differs(root, members)).flatMap(([, members]) => members));
  return counting.filter((d) => named.has(d));
}

/**
 * Pandoc's log and the source's comments, mapped after the reading flow ("Selectors"): each entry a node
 * named by its type, each comment a node named `Comment`, taken by the rows of the reading table; an
 * entry of a type no row takes is not read. One line for each row and name, or for each summary row.
 * Returns the settings its rows give (a `<config>` for each), for the document's one `<config>`.
 */
function mapOutside(log, source) {
  const main = source?.name ?? null;
  let facts;
  // What Pandoc skipped, which the count of notes does not read (#766): its log's entries, the main file's with no source.
  const skipped = (Array.isArray(log) ? log : []).filter((e) => e?.type === 'SkippedContent').map((e) => ({ ...e, source: e.source && e.source !== main ? e.source : null }));
  const factsOf = () => (facts === undefined ? (facts = source?.text != null ? latexSourceFacts(source.text, source.files, skipped) : null) : facts);
  const nodes = [];
  for (const entry of Array.isArray(log) ? log : []) {
    if (!entry || typeof entry.type !== 'string' || !_rows.rowsOf(entry.type)) continue;
    // The `\end{…}` of an environment whose content Pandoc keeps is part of its `\begin{…}`'s line.
    if (entry.type === 'SkippedContent' && /^\\end\{[^{}]*\}\s*$/.test(entry.contents ?? '')) continue;
    // An entry with no line (what a Word file leaves out) stands nowhere a source's text could say.
    nodes.push({ t: entry.type, entry, stands: entry.line === undefined ? 'body' : standsIn(entry, factsOf(), main) });
  }
  if (_rows.rowsOf('Comment') && factsOf()) for (const comment of facts.comments) nodes.push({ t: 'Comment', entry: { source: main, ...comment }, stands: 'body' });
  // The words of each `\footnotetext` Pandoc drops, by its own count (#766), as the source's comments are counted.
  if (_rows.rowsOf('NoteWordsDropped') && factsOf()) for (const words of facts.notes) nodes.push({ t: 'NoteWordsDropped', entry: { source: main, ...words }, stands: 'body' });
  // Each `\newtheorem` line that counts its statements otherwise than Enscribe does (#905), as the source's comments are counted.
  if (_rows.rowsOf('StatementCounters') && factsOf()) {
    for (const { source: file, line: at, written } of countedOtherwise(facts.theorems)) {
      nodes.push({ t: 'StatementCounters', entry: { source: file ?? main, line: at, contents: written }, stands: 'body' });
    }
  }
  const groups = new Map();
  const settings = [];
  const places = new Set();
  for (const n of nodes) {
    // One place of the source counts once: Pandoc logs a command twice where it reads a stretch twice.
    const { type, contents, source: file, line: at, column } = n.entry;
    if (contents !== undefined && column !== undefined) {
      const place = [type, contents, file, at, column].join('\u0000');
      if (places.has(place)) continue;
      places.add(place);
    }
    const taken = _rows.take(n, FLOW);
    if (!taken?.deciding) continue;
    _onTaken?.(n, taken);
    const row = taken.deciding;
    // A row that maps takes its entry and says nothing; one whose `to` is the document's <config> sets its
    // setting there (`\tableofcontents`), and any other builds nothing (`\maketitle`: the title is <meta>'s).
    if (row.disposition === 'maps') {
      if (row.selectors.to?.name === 'config') settings.push(...[buildByRows(n, FLOW, taken, 'Pandoc') ?? []].flat());
      continue;
    }
    // One line for each command or file; a setting of the preamble is named by its command alone.
    const subject = subjectOf(n.entry);
    const name = row.report === 'summary' ? subject : shownOf(n.entry);
    const key = row.report === 'summary' ? row.id : `${row.id}\u0000${subject}`;
    if (!groups.has(key)) groups.set(key, { row, names: [], entries: [] });
    const group = groups.get(key);
    group.entries.push(n.entry);
    if (name !== null && !group.names.includes(name)) group.names.push(name);
  }
  for (const [key, group] of groups) say(`outside:${key}`, outsideLine(group, main));
  return settings;
}

export function convertPandoc(ast, opts = {}) {
  _dropped.clear();
  _summarized = new Set();
  _metaFields = [];
  _metaFieldsRow = null;
  _onDropped = opts.onDropped ?? null; // #412: complete drop account via the CLI's file.message
  _onTaken = opts.onTaken ?? null;
  _paths = opts.paths ?? null;
  // The pictures the file holds inside: each one's name, the folder they are written to, the output's folder, and the
  // set the names the output gives are noted in (#677).
  _media = opts.media ?? null;
  _lookedFor = new Set();
  _unshown = new Set();
  // `table`: the name of the table that reads the tree; `tables`: the tables loaded by loadPandocTables,
  // where they are not the committed ones (a test runs a table changed in memory).
  _tables = opts.tables ?? PANDOC_TABLES;
  _rows = _tables[opts.table ?? 'pandoc'];
  _table = opts.table ?? 'pandoc';
  _marks = hasMarks(_table);
  if (!_rows) throw new Error(`pandoc-import: no table named ${opts.table} reads Pandoc's tree`);
  // The table's labels rename once the tree is mapped, by one step for a map of prefixes and for `target` (renameLabels).
  _labels = labelRules(INTERCHANGE[opts.table ?? 'pandoc'].labels).map;
  _takenIn = new WeakMap();
  _afterAppendix = false;
  _inAppendix = false;
  _appendixLevel = 1;
  _titleIds = [];
  _fieldMarkup = false;
  _labelOf = new WeakMap();
  _texLabels = new WeakMap();
  _cellLines = new Map();
  _captionLines = new Map();
  _writtenTables = [];
  _ast = openGroups(ast);
  _source = opts.source ?? null;
  // A LaTeX file's are what it loads; a file of another format's, what its LaTeX pieces were read with (piecesUses).
  _uses = readerName(INTERCHANGE[opts.table ?? 'pandoc']?.reader ?? '') === 'latex'
    ? (_source?.text != null ? usesOf(_source.text, _source.files ?? []) : new Set()) : piecesUses(ast.meta, opts.table ?? 'pandoc');
  _declared = undefined;
  _rowsSaid = new WeakMap();
  _listingOfCell = new WeakMap();
  _listingChunks = null;
  _givenLabels = null;
  _displayLabels = null;
  _unnamedChunks = null;
  try {
    const { blocks: bodyBlocks, meta, log } = takeLatexKeywords({ ...ast, log: Array.isArray(ast.log) ? ast.log : [] });
    const { head, tail } = mapMeta(meta);
    if (_metaFieldsRow) say(_metaFieldsRow.id, fieldsLine(_metaFieldsRow.message, _metaFields));
    // The document itself is a node, `Pandoc` ("Selectors"): a table with a row for it sets what every
    // document of its format sets. A table with none sets nothing (it is no block, inline or entry).
    const doc = { t: 'Pandoc' };
    const docTaken = _rows.take(doc, FLOW);
    const docBuilt = docTaken ? [buildByRows(doc, FLOW, docTaken, 'Pandoc') ?? []].flat() : [];
    if (docTaken) _onTaken?.(doc, docTaken);
    const body = mapBlocks(bodyBlocks, DOCUMENT);
    // What the reader left out: Pandoc's log beside the tree, and the source's comments (`source`: the
    // main file's name, as Pandoc names it in its log, its text, and the files it reads in, where they are known).
    // Its rows may give a setting.
    // A piece's entries are read by the table that read the piece ("LaTeX written in Markdown").
    const outside = [...mapOutside(log.filter((e) => !e?.table), opts.source),
      ...[...new Set(log.map((e) => e?.table).filter(Boolean))].flatMap((name) => withTable(name, () => mapOutside(log.filter((e) => e?.table === name), { name: opts.source?.name })))];
    // The line names each as the output does, and says what helps (#749; ruled 2026-12-22, reply 58).
    if (_unshown.size) say('unshown', `Browsers do not show pictures in the EMF, WMF, PDF, EPS and PS formats: ${listed([..._unshown], _unshown.size)}. To show one, save it as SVG or PNG too, and name that file in its place.`);
    // The last heading heads the list where Pandoc puts the list under it: the document cites a work and
    // names a bibliography, and has no `refs` block and no `reference-section-title` ("The list of references").
    const lastBlock = (ast.blocks ?? []).at(-1);
    const lastHeading = listHeadingOf(lastBlock);
    if (lastHeading && body.length && !hasRefsBlock(ast) && ast.meta?.['reference-section-title'] === undefined
      && (bibliographyPaths(ast.meta).length > 0 || ast.meta?.references !== undefined) && citesAWork(ast)) {
      body.at(-1)[IS_LIST_HEADING] = lastHeading;
    }
    // Every setting the rows give, in one <config> right after <meta> (first when there is none); an entry's
    // setting wins over the document's for the same key ("The metadata").
    const isConfig = (el) => el?.tagname === 'config';
    const settings = [...docBuilt, ...outside, ...head, ...tail].filter(isConfig).reduce((k, el) => ({ ...k, ...el.kwargs }), {});
    const config = Object.keys(settings).length ? [{ ...makeTag('config', [], { kwargs: settings }), selfClosing: true, content: null }] : [];
    // A request for every work is no element of the front: it is where the lists stand (placeListOfEveryWork).
    const everyWork = head.find((el) => el.tagname === 'bibliography');
    const front = head.filter((el) => !isConfig(el) && el !== everyWork);
    const at = front[0]?.tagname === 'meta' ? 1 : 0;
    const root = { type: 'root', children: [...front.slice(0, at), ...config, ...front.slice(at), ...body, ...tail.filter((el) => !isConfig(el))] };
    // The list of references: its heading taken in, once the whole tree is mapped ("The list of references").
    takeInListHeading(root);
    // An entry of the log may name the ids of what a reader left out (a passage written for another output): a link or a
    // reference to one finds no target, and the run says so, as for a heading taken in as a title.
    const leftOutIds = pointedAt(root, log.flatMap((e) => (Array.isArray(e?.ids) ? e.ids : [])));
    if (leftOutIds.length) say('left-out-ids', noTarget('The id of what a passage left out holds', leftOutIds));
    if (everyWork) placeListOfEveryWork(root, everyWork);
    // The table's labels: each label renamed, by its map or by the element it names, once the whole tree is mapped.
    if (INTERCHANGE[opts.table ?? 'pandoc']?.labels || [...tagsOf(root)].some((t) => t[READ_BY])) {
      renameLabels(root, INTERCHANGE[opts.table ?? 'pandoc'].labels ?? null, (m) => say(`labels:${m}`, m), [..._cellLines.values(), ..._captionLines.values()]);
    }
    // Each table, written once its cells' labels are renamed; its id is its own, renamed with the rest.
    for (const { tag, write } of _writtenTables) {
      const { id: _id, ...written } = write();
      Object.assign(tag, written);
    }
    return root;
  } finally {
    _onDropped = null;
    _onTaken = null;
    _paths = null;
    _media = null;
    _cellLines = new Map();
    _captionLines = new Map();
    _writtenTables = [];
    _rows = PANDOC_ROWS;
    _tables = PANDOC_TABLES;
    _marks = false;
    _labels = null;
    _ast = null;
    _listingChunks = null;
    _givenLabels = null;
    _displayLabels = null;
    _unnamedChunks = null;
    // The run's source and its declarations go with it: a view after the run (an export's tree) reads none of them.
    _source = null;
    _declared = undefined;
  }
}
