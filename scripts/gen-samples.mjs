// The real papers, imported (notes/specs/documentation.md, "Real papers, imported"; ruled 2026-12-23, replies 64 to 66).
//
// Each sample is a paper other authors published, under a licence that allows it to be shown with its authors named
// (samples/README.md). Its files live in samples/<name>/, outside docs-source/ and outside every folder a test reads.
// Nothing on its docs page is typed that a command can make: this script makes it.
//
//   node scripts/gen-samples.mjs              write each sample's paper.emd, and its docs page's generated region
//   node scripts/gen-samples.mjs --check      verify both are fresh; non-zero, naming what is out of date
//   node scripts/gen-samples.mjs --pictures   make each sample's two pictures (Poppler's pdftocairo; the tests' browser)
//   node scripts/gen-samples.mjs --site <dir> build each sample's paper.emd as a document of its own, into <dir>/samples/<name>/
//
// The import is made from the paper's stored Pandoc tree (make-pandoc-trees), as `enscribe import --emd` makes it: the
// source's text, its folder, its reader, the run's lines counted as the command counts them (lossAccount). So the
// "after" and the lines need no Pandoc, and --check, in docs:check, fails when the import would now write otherwise.

import { readFileSync, writeFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { VFile } from 'vfile';
import { readSource } from '@enscribejs/enscribe';
import { convertPandoc, tableFor } from '../packages/cli/src/pandoc-import.js';
import { readInFiles } from '../packages/cli/src/latex-source.js';
import { lossAccount, rewriteSource, writeImported } from '../packages/cli/src/cli.js';
import { findChromium } from '../packages/cli/test/delivery-browser.mjs';
import { sourceSha256, readerSha256 } from '../packages/cli/test/make-pandoc-trees.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CLI = join(ROOT, 'packages/cli/bin/enscribe.js');

/**
 * The samples. Each passage is the author's source, by its lines in the main file, beside the part of paper.emd that
 * the import made of it: the element with that id, or the smallest block whose text holds those words.
 */
export const SAMPLES = [
  {
    name: 'longevity',
    source: 'samples/longevity/source/RJ-2025-034.Rmd',
    language: 'markdown',
    pdf: 'samples/longevity/source/RJ-2025-034.pdf',
    page: 'docs-source/sample-longevity/index.emd',
    passages: [
      { title: 'A figure that R code includes', lines: [264, 270], after: { id: 'fig:nesting' } },
      { title: 'A package name in a sentence', lines: [58, 58], after: { words: 'package also includes several parametric models' } },
      { title: 'A table that R code makes', lines: [70, 87], after: { words: 'tbl-japanese-women' } },
    ],
  },
];

const BEGIN = '<!-- BEGIN generated: the import\'s lines and passages (scripts/gen-samples.mjs) -->';
const END = '<!-- END generated: the import\'s lines and passages -->';

/**
 * Whether a sample's stored tree is the one its source and today's reader make: what an import of a stale tree writes
 * would fall behind the import itself. Returns what is out of date, or null.
 */
function staleTree(sample) {
  const source = join(ROOT, sample.source);
  const stored = JSON.parse(readFileSync(`${source}.pandoc.json`, 'utf8'));
  if (stored['source-sha256'] !== sourceSha256(source)) return 'its source is not the one its stored tree was made from';
  if ((stored['reader-sha256'] ?? null) !== readerSha256(stored.from)) return `its stored tree was made by another version of the reader ${stored.from}`;
  return null;
}

/** A sample's paper, imported from its stored tree as `enscribe import --emd` imports it: `{ emd, lines }`. */
export function importSample(sample) {
  const source = join(ROOT, sample.source);
  const stored = JSON.parse(readFileSync(`${source}.pandoc.json`, 'utf8'));
  const table = tableFor(source);
  const target = join(ROOT, 'samples', sample.name);
  const losses = lossAccount();
  const main = { name: basename(source), text: readFileSync(source, 'utf8'), files: table === 'latex' ? readInFiles(source) : [] };
  const tree = convertPandoc(stored.tree, { table, source: main, onDropped: losses.onDropped, paths: { source: dirname(source), target } });
  const file = new VFile({ path: join(target, 'paper.emd') });
  losses.report(file);
  const emd = writeImported(tree, file, null);
  const lines = [...new Set(file.messages.map((m) => m.reason))].sort((a, b) => a.localeCompare(b));
  return { emd, lines };
}

/** The part of paper.emd a passage names: the node with that id, or the smallest block whose text holds the words. */
function afterOf(emd, after) {
  const { tree } = readSource(emd);
  const text = (node) => emd.slice(node.position.start.offset, node.position.end.offset);
  const found = [];
  const walk = (node) => {
    if (node.position && (after.id ? node.id === after.id : text(node).includes(after.words))) found.push(node);
    for (const child of node.children ?? []) walk(child);
  };
  for (const child of tree.children) walk(child);
  // The deepest block that holds the words, so a passage is the paragraph or the listing, not the section round it.
  const blocks = found.filter((n) => after.id || n.type !== 'text');
  const node = blocks.at(-1);
  if (!node) throw new Error(`gen-samples: paper.emd holds nothing for the passage ${JSON.stringify(after)}`);
  return text(node);
}

/** A fence longer than any run of backticks the text holds. */
const fenceFor = (text) => '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));

/** The generated region: the run's lines, then each passage, written in Markdown and then through `enscribe lower`. */
function region(sample, { emd, lines }) {
  const sourceLines = readFileSync(join(ROOT, sample.source), 'utf8').split('\n');
  const parts = ['## What the import said', '', `Every line \`enscribe import\` printed for this paper, as it printed them:`, ''];
  for (const line of lines) parts.push(`- ${line}`);
  parts.push('', '## Passages', '', 'Each passage is the authors\' source, then what `enscribe import` wrote for it.', '');
  for (const p of sample.passages) {
    const from = sourceLines.slice(p.lines[0] - 1, p.lines[1]).join('\n');
    const to = afterOf(emd, p.after);
    const f1 = fenceFor(from);
    const f2 = fenceFor(to);
    parts.push(`### ${p.title}`, '', `The authors' source, lines ${p.lines[0]} to ${p.lines[1]} of \`${basename(sample.source)}\`:`, '',
      `${f1}${sample.language}`, from, f1, '', 'What `enscribe import` wrote:', '', `${f2}enscribe`, to, f2, '');
  }
  const markdown = `${parts.join('\n')}\n`;
  const file = new VFile({ path: join(ROOT, sample.page), value: markdown });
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

function pictures(sample) {
  const dir = join(ROOT, 'samples', sample.name);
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

/** A sample's paper.emd, built by itself into <out>/index.html, as `enscribe build` builds any document. */
function build(sample, out) {
  const run = spawnSync(process.execPath, [CLI, 'build', join(ROOT, 'samples', sample.name, 'paper.emd'), '-o', join(out, 'index.html')], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`gen-samples: the build of ${sample.name}'s paper failed:\n${run.stderr}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const check = args.includes('--check');
  const stale = [];
  for (const sample of SAMPLES) {
    if (args.includes('--pictures')) { pictures(sample); continue; }
    if (args.includes('--site')) {
      const dir = join(args[args.indexOf('--site') + 1], 'samples', sample.name);
      mkdirSync(dir, { recursive: true });
      build(sample, dir);
      continue;
    }
    const tree = staleTree(sample);
    if (tree) { stale.push(`samples/${sample.name}: ${tree} (node packages/cli/test/make-pandoc-trees.mjs ${sample.source})`); continue; }
    const made = importSample(sample);
    const emdPath = join(ROOT, 'samples', sample.name, 'paper.emd');
    const pagePath = join(ROOT, sample.page);
    const page = existsSync(pagePath) ? readFileSync(pagePath, 'utf8') : null;
    const newPage = page === null ? null : withRegion(page, region(sample, made));
    if (check) {
      if (!existsSync(emdPath) || readFileSync(emdPath, 'utf8') !== made.emd) stale.push(`samples/${sample.name}/paper.emd`);
      if (page === null) stale.push(`${sample.page} (missing)`);
      else if (newPage !== page) stale.push(`${sample.page} (its generated region)`);
      continue;
    }
    writeFileSync(emdPath, made.emd);
    if (newPage !== null) writeFileSync(pagePath, newPage);
  }
  if (stale.length) {
    console.error(`gen-samples: out of date: ${stale.join(', ')}. Run: node scripts/gen-samples.mjs`);
    process.exit(1);
  }
  if (check) console.log(`gen-samples: ${SAMPLES.length} sample(s) fresh`);
}
