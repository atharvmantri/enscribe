// The acceptance run of `enscribe export` (#536; notes/specs/interchange.md, "Accepted"). Each document
// of the corpus (the register guard's: every `.emd` under CORPUS_ROOTS) is exported to Quarto and to
// LaTeX, and the file is made by the format's tool (`quarto render --to html`, `latexmk -xelatex`), one
// command at a time. A pair (document, format) is accepted when every step exits 0 and nothing warns
// that something is missing or unresolved; a layout warning (an overfull box, a font substituted, a
// float moved) does not count. A pair that is not accepted is in the registry beside this file
// (export-acceptance.known-failures.js), judged by judgeRegistry as the guards' registries are:
// classes with owners, a list that only shrinks.
//
// It needs Pandoc 3.10, Quarto and TeX Live, so it runs before a merge, where they are; CI has the first only.
//
//   node packages/cli/test/export-acceptance.mjs [--work <dir>] [<document>...]
//
// With no document, the whole corpus; with documents (repo-relative paths, as the registry names
// them), those only, as after a merge that changed them, and the registry's other entries are left
// unjudged. The files are made in --work (by default a new folder in the system's temporary folder)
// and kept, so a failure can be read there.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { exportPandocTree } from '../src/pandoc-export.js';
import { judgeRegistry } from './round-trip-law.js';
import { CORPUS_ROOTS, emdFilesUnder } from './register-roundtrip.test.js';
import { CLASSES, KNOWN_FAILURES } from './export-acceptance.known-failures.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CLI = join(REPO_ROOT, 'packages', 'cli', 'bin', 'enscribe.js');

/** The formats, each with its file's extension and the command that makes it, and the log that says what it warned. */
const FORMATS = {
  quarto: { extension: 'qmd', tool: (file) => ['quarto', ['render', file, '--to', 'html']], seconds: 300, log: (dir, stem, output) => output },
  latex: {
    extension: 'tex',
    tool: (file) => ['latexmk', ['-xelatex', '-interaction=nonstopmode', '-halt-on-error', file]],
    seconds: 600,
    // The last run's log: latexmk's earlier runs leave references undefined by design.
    log: (dir, stem) => (existsSync(join(dir, `${stem}.log`)) ? readFileSync(join(dir, `${stem}.log`), 'utf8') : ''),
  },
};

/** What warns that something is missing or unresolved, on a line that is a warning or an error. */
const MISSING = /undefined|Undefined|not found|unresolved|Unable to resolve|Missing character|There were undefined/;
const WARNING_LINE = /Warning|WARNING|Error|ERROR|Missing character/;
/** A font LaTeX put in the place of another: a layout warning, which does not count. */
const FONT_SUBSTITUTED = /Font Warning: Font shape .* (undefined|not available)/;
/** Whether a line of a tool's log says that something is missing or unresolved. */
export const countsAsMissing = (line) => WARNING_LINE.test(line) && MISSING.test(line) && !FONT_SUBSTITUTED.test(line);

/** Each step of one pair, run: the laws it breaks (none: accepted). */
function acceptPair(doc, format, work) {
  const { extension, tool, seconds, log } = FORMATS[format];
  const dir = join(work, `${doc.replace(/\.emd$/, '').split('/').join('--')}-${format}`);
  mkdirSync(dir, { recursive: true });
  const stem = basename(doc, '.emd');
  const file = `${stem}.${extension}`;
  const exported = spawnSync(process.execPath, [CLI, 'export', join(REPO_ROOT, doc), '--to', format, '-o', join(dir, file)], { encoding: 'utf8', timeout: 300_000 });
  if (exported.status !== 0) {
    const line = (exported.stderr ?? '').split('\n').find((l) => /\S/.test(l) && !/^\s*(⚠|enscribe: diagnostics)/.test(l)) ?? `exit ${exported.status ?? exported.signal}`;
    return [`the export stops: ${line.trim().slice(0, 200)}`];
  }
  const [command, args] = tool(file);
  const made = spawnSync(command, args, { cwd: dir, encoding: 'utf8', timeout: seconds * 1000 });
  const output = `${made.stdout ?? ''}\n${made.stderr ?? ''}`;
  const broken = [];
  if (made.error?.code === 'ENOENT') return [`${command} is not on this machine`];
  if (made.status !== 0) {
    const first = format === 'latex'
      ? (/^!.*\n.*/m.exec(log(dir, stem, output))?.[0] ?? /libpng error.*/.exec(output)?.[0] ?? '')
      : (output.split('\n').find((l) => /ERROR|Error/.test(l)) ?? '');
    broken.push(`${command} exits ${made.status ?? made.signal}${first ? `: ${first.replace(/\s+/g, ' ').trim().slice(0, 200)}` : ''}`);
  }
  const warned = [...new Set(log(dir, stem, output).split('\n').filter(countsAsMissing).map((l) => l.trim()))];
  for (const line of warned.slice(0, 3)) broken.push(`warns: ${line.slice(0, 200)}`);
  if (format === 'quarto' && made.status === 0 && existsSync(join(dir, `${stem}.html`))) {
    for (const line of quartoNumbersHeld(doc, readFileSync(join(dir, `${stem}.html`), 'utf8')).slice(0, 3)) broken.push(line);
  }
  return broken;
}

/** The number a reference's words end in, or a title's after its word: `figure&nbsp;1.2` → `1.2`, `(3)` → `3`, `A.1`. */
const numberAtEnd = (words) => /([0-9A-Z]+(?:\.[0-9]+)*)\W*$/.exec(plainWords(words))?.[1] ?? null;
const numberAfterWord = (title) => /^\S+\s+([0-9A-Z]+(?:\.[0-9]+)*)/.exec(plainWords(title))?.[1] ?? null;
const plainWords = (html) => String(html).replace(/<[^>]+>/g, '').replace(/&nbsp;|\u00a0/g, ' ').trim();

/**
 * Whether the references Quarto prints as its own print the numbers they should (interchange.md,
 * "Accepted"): each reference in Quarto's page (`class="quarto-xref"`) is paired, by the label the export
 * wrote for an id (its own renaming, read back), with the page's references to the same target. A statement's (a block whose
 * title prints its number, Quarto's `theorem-title`) shows the number Quarto prints on the block, since
 * Quarto counts each kind of statement on its own and the page counts some together; any other's shows
 * the page's number. Returns the references that do not, one line each.
 */
export function quartoNumbersHeld(doc, quartoPage) {
  const source = join(REPO_ROOT, doc);
  const page = String(buildEnscribePipeline({}).processSync(new VFile({ value: readFileSync(source, 'utf8'), path: source })));
  const pageNumbers = new Map();
  for (const m of page.matchAll(/<a href="#([^"]+)" class="xref"[^>]*>([\s\S]*?)<\/a>/g)) {
    if (!pageNumbers.has(m[1])) pageNumbers.set(m[1], new Set());
    pageNumbers.get(m[1]).add(numberAtEnd(m[2]));
  }
  // The id each label was written for: the export's own renaming, read back (an id without its kind's
  // prefix takes Quarto's in front of all of it, `eq:gauss` is `eq-eq:gauss`), so no prefix is guessed.
  const { labels } = exportPandocTree(readFileSync(source, 'utf8'), source, { table: 'quarto', onDropped: () => {} });
  const ids = new Map([...labels].map(([id, label]) => [label, id]));
  const idOf = (label) => ids.get(label) ?? label;
  const broken = [];
  for (const m of quartoPage.matchAll(/<a href="#([^"]+)" class="quarto-xref"[^>]*>([\s\S]*?)<\/a>/g)) {
    const [label, printed] = [m[1], numberAtEnd(m[2])];
    const at = quartoPage.indexOf(`id="${label}"`);
    const title = at >= 0 ? /^[^>]*>\s*<p><span class="theorem-title"><strong>([\s\S]*?)<\/strong>/.exec(quartoPage.slice(at)) : null;
    if (title) {
      const own = numberAfterWord(title[1]);
      if (printed !== own) broken.push(`numbers: Quarto prints ${printed} for a reference to ${label}, and ${own} on the statement itself`);
      continue;
    }
    // The page's numbers for the target, from each of its references there that ends in one (a reference
    // the author gave words of their own ends in none).
    const expected = [...(pageNumbers.get(idOf(label)) ?? [])].filter((x) => x !== null);
    if (!expected.includes(printed)) broken.push(`numbers: Quarto prints ${printed} for a reference to ${label}, the page ${expected.join(' or ') || 'none'}`);
  }
  return broken;
}

function main(args) {
  const at = args.indexOf('--work');
  const work = at >= 0 ? resolve(args[at + 1]) : mkdtempSync(join(tmpdir(), 'enscribe-export-acceptance-'));
  const named = at >= 0 ? [...args.slice(0, at), ...args.slice(at + 2)] : args;
  const corpus = CORPUS_ROOTS.flatMap((root) => emdFilesUnder(join(REPO_ROOT, root)).map((p) => relative(REPO_ROOT, p).split(sep).join('/')));
  for (const doc of named) if (!corpus.includes(doc)) throw new Error(`${doc} is not a document of the corpus (${CORPUS_ROOTS.join(', ')})`);
  const docs = named.length ? named : corpus;
  mkdirSync(work, { recursive: true });
  console.log(`export acceptance: ${docs.length} document(s), in ${work}`);
  const records = docs.map((doc) => {
    const results = Object.fromEntries(Object.keys(FORMATS).map((format) => [format, acceptPair(doc, format, work)]));
    console.log(`${doc}: ${Object.entries(results).map(([f, b]) => `${f} ${b.length ? 'NOT ACCEPTED' : 'accepted'}`).join(', ')}`);
    return { doc, results };
  });
  // A run of some documents judges the registry's entries for those only.
  const knownFailures = named.length ? Object.fromEntries(Object.entries(KNOWN_FAILURES).filter(([doc]) => docs.includes(doc))) : KNOWN_FAILURES;
  judgeRegistry(records, {
    classes: CLASSES,
    knownFailures,
    words: {
      registry: 'export-acceptance.known-failures.js',
      law: 'the acceptance of an export (it exits 0, and nothing warns that something is missing)',
      pair: '(document, format)',
      thrower: 'the export',
      summary: ({ tested, checks, failing }) => `export acceptance: ${tested} document(s), ${checks} export(s), ${checks - failing} accepted, ${failing} registered or not`,
      pass: 'PASS: every export of the corpus is accepted by its format\'s tool, or is a registered failure',
    },
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`export-acceptance: ${err?.message ?? err}`);
    process.exit(1);
  }
}
