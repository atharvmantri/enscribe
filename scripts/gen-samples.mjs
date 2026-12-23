// The real papers, imported (notes/specs/documentation.md, "Real papers, imported"; ruled 2026-12-23, replies 64 to 68).
//
// Each sample is a paper other authors published, under a licence that allows it to be shown with its authors named
// (samples/README.md). Its files live in samples/<name>/, outside docs-source/ and outside every folder a test reads.
// Nothing on its docs page is typed that a command can make: this script makes it.
//
//   node scripts/gen-samples.mjs              write each sample's paper.emd, and its docs page's generated region
//   node scripts/gen-samples.mjs --check      verify both are fresh; non-zero, naming what is out of date
//   node scripts/gen-samples.mjs --pictures   make each docs page's two pictures, beside it (Poppler's pdftocairo; the
//                                             tests' browser)
//   node scripts/gen-samples.mjs --site <dir> build each sample's paper.emd as a document of its own, with its licence's
//                                             notice at its top, into the folder paper/ beside its docs page in the
//                                             built site <dir>
//
// The import is the command's own step (importAst, in packages/cli/src/cli.js), given the paper's stored Pandoc tree
// (make-pandoc-trees) in place of a run of Pandoc, and the lines are printed by the command's own printer
// (createDiagnostics). So the "after" and the lines need no Pandoc, and --check, in docs:check, fails when the import
// would now write otherwise, or when the stored tree is stale by the import read-back guard's own test (staleBecause).

import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, unlinkSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { VFile } from 'vfile';
import { readSource } from '@enscribejs/enscribe';
import { importAst, rewriteSource, writeImported } from '../packages/cli/src/cli.js';
import { createDiagnostics } from '../packages/cli/src/diagnostics.js';
import { fence } from '../packages/cli/src/serialize-canonical.js';
import { pageAddresses } from '../packages/cli/src/static-website.js';
import { findChromium } from '../packages/cli/test/delivery-browser.mjs';
import { staleBecause } from '../packages/cli/test/make-pandoc-trees.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'packages/cli/bin/enscribe.js');
const DOCS = join(ROOT, 'docs-source');

/**
 * The samples. `credit` holds the words of the licence's notice on the paper's own page. Each passage is the author's
 * source, by its lines in the main file, beside the one part of paper.emd that the import made of it: the element with
 * that id, or the innermost element whose text holds those words.
 */
export const SAMPLES = [
  {
    name: 'longevity',
    source: 'samples/longevity/source/RJ-2025-034.Rmd',
    language: 'markdown',
    pdf: 'samples/longevity/source/RJ-2025-034.pdf',
    credit: {
      title: 'longevity: An R Package for Modelling Excess Lifetimes',
      authors: 'Léo R. Belzile',
      published: { in: 'the R Journal', url: 'https://journal.r-project.org/articles/RJ-2025-034/' },
      licence: { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/' },
    },
    passages: [
      { title: 'A figure that R code includes', lines: [264, 270], after: { id: 'fig:nesting' } },
      { title: 'A package name in a sentence', lines: [58, 58], after: { words: 'package also includes several parametric models' } },
      { title: 'A table that R code makes', lines: [70, 87], after: { words: 'options="tbl-japanese-women' } },
    ],
  },
];

/** A sample's docs page: `docs-source/sample-<name>/index.emd`, whose folder also holds its two pictures. */
const pageSlug = (sample) => `sample-${sample.name}`;
const pageFile = (sample) => join(DOCS, pageSlug(sample), 'index.emd');
const paperFile = (sample) => join(ROOT, 'samples', sample.name, 'paper.emd');

const BEGIN = '<!-- BEGIN generated: the import\'s lines and passages (scripts/gen-samples.mjs) -->';
const END = '<!-- END generated: the import\'s lines and passages -->';

/**
 * A sample's paper, imported from its stored tree by the step `enscribe import --emd` runs once Pandoc has read the
 * file: `{ emd, printed }`, where `printed` is what the command prints on standard error, without colour. The file is
 * named as an author names it who runs the command in the source's folder.
 */
export function importSample(sample) {
  const source = join(ROOT, sample.source);
  const stored = JSON.parse(readFileSync(`${source}.pandoc.json`, 'utf8'));
  let printed = '';
  const diag = createDiagnostics({ err: { write: (s) => { printed += s; } } });
  const { text } = importAst(stored.tree, { input: source, output: paperFile(sample), emd: true }, new VFile({ path: basename(source) }), diag);
  diag.summary();
  // The printer colours its words on a terminal; the page shows the words.
  return { emd: text, printed: printed.replace(/\x1b\[[0-9;]*m/g, '') };
}

/**
 * The part of paper.emd a passage names: the element with that id, or the innermost element whose text holds the
 * words. Exactly one must answer, or the passage names nothing or names too much, and the script fails.
 */
function afterOf(emd, after) {
  const { tree } = readSource(emd);
  const text = (node) => emd.slice(node.position.start.offset, node.position.end.offset);
  const holds = (node) => Boolean(node.position) && node.type !== 'text' && (after.id ? node.id === after.id : text(node).includes(after.words));
  const found = [];
  // Whether the node or an element inside it holds the words; one that does, with no element inside it that does,
  // is innermost.
  const walk = (node) => {
    const inside = (node.children ?? []).map(walk).some(Boolean);
    const here = holds(node);
    if (here && (after.id || !inside)) found.push(node);
    return here || inside;
  };
  for (const child of tree.children) walk(child);
  if (found.length !== 1) {
    const where = found.length ? `, at lines ${found.map((n) => n.position.start.line).join(', ')}` : '';
    throw new Error(`gen-samples: the passage ${JSON.stringify(after)} names ${found.length} parts of paper.emd, not one${where}`);
  }
  return text(found[0]);
}

/** The generated region: the run's lines, then each passage, written in Markdown and then through `enscribe lower`. */
function region(sample, { emd, printed }) {
  const sourceLines = readFileSync(join(ROOT, sample.source), 'utf8').split('\n');
  const parts = ['## What the import said', '',
    `Every line \`enscribe import --emd\` printed for this paper, run in the folder of \`${basename(sample.source)}\`:`, '',
    fence('text', printed.replace(/\s+$/, '')), '',
    '## Passages', '', 'Each passage is the authors\' source, then what `enscribe import` wrote for it.', ''];
  for (const p of sample.passages) {
    const from = sourceLines.slice(p.lines[0] - 1, p.lines[1]).join('\n');
    parts.push(`### ${p.title}`, '', `The authors' source, lines ${p.lines[0]} to ${p.lines[1]} of \`${basename(sample.source)}\`:`, '',
      fence(sample.language, from), '', 'What `enscribe import` wrote:', '', fence('enscribe', afterOf(emd, p.after)), '');
  }
  const markdown = `${parts.join('\n')}\n`;
  const file = new VFile({ path: pageFile(sample), value: markdown });
  const written = rewriteSource(markdown, { command: 'lower', file });
  if (file.messages.length) throw new Error(`gen-samples: \`enscribe lower\` reports on ${sample.name}'s region:\n${file.messages.map((m) => `  ${m.reason}`).join('\n')}`);
  return written.replace(/\s+$/, '') + '\n';
}

/** A docs page with its region written again. */
function withRegion(page, body) {
  const b = page.indexOf(BEGIN);
  const e = page.indexOf(END);
  if (b < 0 || e < b) throw new Error(`gen-samples: the page has no region between "${BEGIN}" and "${END}"`);
  return `${page.slice(0, b + BEGIN.length)}\n\n${body}\n${page.slice(e)}`;
}

/** The docs page's two pictures, made beside it, where its figures name them. */
function pictures(sample) {
  const dir = dirname(pageFile(sample));
  // The first page as published, from the paper's own PDF.
  const pdf = spawnSync('pdftocairo', ['-png', '-f', '1', '-l', '1', '-singlefile', '-scale-to', '800', join(ROOT, sample.pdf), join(dir, 'first-page')], { encoding: 'utf8' });
  if (pdf.error || pdf.status !== 0) throw new Error(`gen-samples: pdftocairo did not make the first page (it comes with Poppler): ${pdf.error?.message ?? pdf.stderr}`);
  // Enscribe's page, built by itself as the site builds it, then its first screen, by the browser the tests use.
  const chrome = findChromium();
  if (!chrome) throw new Error('gen-samples: no Chrome or Chromium was found, which the picture of Enscribe\'s page needs');
  const out = mkdtempSync(join(tmpdir(), 'enscribe-sample-'));
  try {
    build(sample, out);
    const shot = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1000,800',
      `--screenshot=${join(dir, 'after.png')}`, pathToFileURL(join(out, 'index.html')).href], { encoding: 'utf8' });
    if (shot.status !== 0) throw new Error(`gen-samples: the browser did not make the picture of Enscribe's page: ${shot.stderr}`);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The licence's notice at the top of the paper's own page, in the sample's words: a visitor may come to that page from a
 * search, and never see the docs page. `../` is the docs page, beside which the page is built (`paper/`).
 */
function notice(sample) {
  const { title, authors, published, licence } = sample.credit;
  const words = { TITLE: title, AUTHORS: authors, VENUE: published.in, LICENCE: licence.name, DOCS: docsPage(sample).title };
  // The form, with the addresses written in it. Each word is set in the parsed tree, so that the writer `enscribe import`
  // writes with (writeImported) escapes what the tag form would read: a `>` in a title, a `*`, a backtick.
  const form = `<aside type=info | “TITLE”, by AUTHORS, <a href="${published.url}" | as published in VENUE>, is licensed under `
    + `<a href="${licence.url}" | LICENCE>. This page is Enscribe's import of the paper's source; <a href="../" | DOCS> says what the import changed.>\n`;
  const { tree } = readSource(form);
  const set = (node) => {
    if (node.type === 'text') node.value = node.value.replace(/\b(TITLE|AUTHORS|VENUE|LICENCE|DOCS)\b/g, (k) => words[k]);
    for (const child of [...(node.children ?? []), ...(Array.isArray(node.content) ? node.content : [])]) set(child);
  };
  set(tree);
  const file = new VFile({ path: 'notice.emd' });
  const written = writeImported(tree, file, null);
  if (file.messages.length) throw new Error(`gen-samples: the writer reports on ${sample.name}'s notice:\n${file.messages.map((m) => `  ${m.reason}`).join('\n')}`);
  return written.replace(/\s+$/, '');
}

/** paper.emd with the notice after its `<meta>`, where the page's body starts. */
function withNotice(emd, note) {
  const at = emd.indexOf('\n</meta>\n');
  if (at < 0) throw new Error('gen-samples: paper.emd has no `</meta>` line, after which the licence\'s notice stands');
  const end = at + '\n</meta>\n'.length;
  return `${emd.slice(0, end)}\n${note}\n${emd.slice(end)}`;
}

/**
 * The paper's page, built by itself into <out>/index.html, as `enscribe build` builds any document: paper.emd with the
 * notice, written in a folder of its own that links to the sample's other files, so that its paths resolve as beside
 * paper.emd. The build runs in that folder and names the file `paper.emd`, as an author runs it, so the page names no
 * path of this machine.
 */
function build(sample, out) {
  const from = dirname(paperFile(sample));
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-sample-page-'));
  try {
    for (const name of readdirSync(from)) if (name !== 'paper.emd') symlinkSync(join(from, name), join(dir, name));
    writeFileSync(join(dir, 'paper.emd'), withNotice(readFileSync(paperFile(sample), 'utf8'), notice(sample)));
    // The output's path is made whole first: the build runs in the folder, so a relative one would name a place in it.
    const run = spawnSync(process.execPath, [CLI, 'build', 'paper.emd', '-o', resolve(out, 'index.html')], { cwd: dir, encoding: 'utf8' });
    if (run.status !== 0) throw new Error(`gen-samples: the build of ${sample.name}'s paper failed:\n${run.stderr}`);
  } finally {
    // The links and the file, then the folder: a link is taken away, never what it names.
    for (const name of readdirSync(dir)) unlinkSync(join(dir, name));
    rmdirSync(dir);
  }
}

/** A sample's docs page as the site's menu names it (pageAddresses): its title and its path on the built site. */
function docsPage(sample) {
  const pages = pageAddresses({ masterSource: readFileSync(join(DOCS, 'index.emd'), 'utf8'), masterDir: DOCS });
  const page = pages.find((p) => p.slug === pageSlug(sample));
  if (!page) throw new Error(`gen-samples: the site's menu has no page ${pageSlug(sample)}, which the paper's page links to`);
  return page;
}

/**
 * The folder of a sample's docs page in the built site `site`, found as the site build names each page (pageAddresses),
 * so the page's link `paper/` reaches the paper. The site must be built, and the page must be in its menu.
 */
function builtPageFolder(sample, site) {
  const folder = join(site, docsPage(sample).path);
  if (!existsSync(join(folder, 'index.html'))) throw new Error(`gen-samples: ${join(folder, 'index.html')} is not there: build the site first`);
  return folder;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const stale = [];
  for (const sample of SAMPLES) {
    if (args.includes('--pictures')) { pictures(sample); continue; }
    if (args.includes('--site')) {
      const dir = join(builtPageFolder(sample, args[args.indexOf('--site') + 1]), 'paper');
      mkdirSync(dir, { recursive: true });
      build(sample, dir);
      continue;
    }
    // A stale stored tree is stale by the guard's own test: an import of it would fall behind the import itself.
    const source = join(ROOT, sample.source);
    const tree = staleBecause(source, JSON.parse(readFileSync(`${source}.pandoc.json`, 'utf8')));
    if (tree) { stale.push(`${sample.source}.pandoc.json: ${tree}. Run: node packages/cli/test/make-pandoc-trees.mjs ${sample.source}, then node scripts/gen-samples.mjs`); continue; }
    const made = importSample(sample);
    if (!existsSync(pageFile(sample))) throw new Error(`gen-samples: the docs page ${pageFile(sample)} is not there; its credit and its two marked lines are written by hand`);
    const page = readFileSync(pageFile(sample), 'utf8');
    const newPage = withRegion(page, region(sample, made));
    if (check) {
      if (!existsSync(paperFile(sample)) || readFileSync(paperFile(sample), 'utf8') !== made.emd) stale.push(`samples/${sample.name}/paper.emd. Run: node scripts/gen-samples.mjs`);
      if (newPage !== page) stale.push(`docs-source/${pageSlug(sample)}/index.emd, its generated region. Run: node scripts/gen-samples.mjs`);
      continue;
    }
    writeFileSync(paperFile(sample), made.emd);
    writeFileSync(pageFile(sample), newPage);
  }
  if (stale.length) {
    console.error(`gen-samples: out of date:\n${stale.map((s) => `  ${s}`).join('\n')}`);
    process.exit(1);
  }
  if (check) console.log(`gen-samples: ${SAMPLES.length} sample(s) fresh`);
}
