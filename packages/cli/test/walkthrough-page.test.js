// The listings of the import pages are what the commands give (notes/specs/documentation.md, the page
// table). "Bring your own document" (docs-source/bring-your-document/index.emd) shows three documents,
// what `enscribe import` prints for each, the .emd it writes, and what `enscribe build --single-file`
// prints for that .emd; "How import and export work" (docs-source/import-export/index.emd) shows what the
// import prints for one of them. Each such listing is a <code-block> with an id; LISTINGS names every one
// and what it is held to, so a change to the importer or the build that moves a listing fails here,
// naming the listing and the page.
//
// The documents are inputs of the import read-back guard (fixtures/import-readback/walkthrough/), each
// with the tree Pandoc made of it stored beside it, so the import runs here with no Pandoc: the stored
// tree down the command's own path for `--emd` (doImport, cli.js: the table that reads the file, the
// account of what is left out, writeImported, the diagnostics seam), with the document named as the
// reader types it, in its own folder. Where this machine has the Pandoc that made the stored trees, the
// command itself also runs, in process, and must print and write the same: the path here cannot drift
// from the command's in a run of the gate.
//
// The page also says which Node.js the command needs, and so does the README; both are held to the
// minimum the three packages state (`engines`), as are the workflows that test and deploy. GitHub's test
// run is held to the Pandoc that made the stored trees.
//
// A listing is held whole, or, marked `excerpt`, line by line: each of its lines is a line of the
// output, in order. Printed lines are compared line by line with their spacing collapsed (the reporter
// pads its columns) and with no colour codes; blank lines are not compared.

import assert from 'node:assert';
import { readFileSync, writeFileSync, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VFile } from 'vfile';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { run, writeImported, lossAccount } from '../src/cli.js';
import { createDiagnostics } from '../src/diagnostics.js';
import { convertPandoc, tableFor } from '../src/pandoc-import.js';
import { TREE_SUFFIX, FIXTURES_DIR, pandocVersion } from './make-pandoc-trees.mjs';
import { buildEngineFromTree } from '../../enscribe/test/engine-bundle.mjs';
import { MODES } from '../../enscribe/src/master-document/live-edit-view.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DOCS = join(ROOT, 'docs-source');
const DIR = join(FIXTURES_DIR, 'import-readback', 'walkthrough');

// Every listing of a document or of a command's output on these pages, and what it is held to:
// `source`, the document's text; `said`, what the import prints; `emd`, the .emd it writes; `built`, what
// `enscribe build <the .emd> --single-file --assets inlined -o <name>.html` prints for that .emd.
const LISTINGS = {
  'bring-your-document': {
    'code:byod-qmd': { doc: 'cups.qmd', what: 'source' },
    'code:byod-qmd-said': { doc: 'cups.qmd', what: 'said' },
    'code:byod-qmd-emd': { doc: 'cups.qmd', what: 'emd' },
    'code:byod-rmd': { doc: 'cups.Rmd', what: 'source', excerpt: true },
    'code:byod-rmd-emd': { doc: 'cups.Rmd', what: 'emd', excerpt: true },
    'code:byod-rmd-said': { doc: 'cups.Rmd', what: 'said' },
    'code:byod-tex': { doc: 'cups.tex', what: 'source' },
    'code:byod-tex-said': { doc: 'cups.tex', what: 'said' },
    'code:byod-live-said': { doc: 'cups.qmd', what: 'built' },
  },
  'import-export': {
    'code:ie-said': { doc: 'cups.tex', what: 'said' },
  },
};
// The prefixes of the ids above: a listing with one of them that LISTINGS does not name fails, so no
// listing of output is left unheld. (A listing of commands, such as the live step, has another id.)
const HELD_PREFIXES = ['code:byod-', 'code:ie-'];

function sink() {
  return { text: '', write(s) { this.text += s; return true; } };
}

/** Every node of a page's tree, in the order of the page: a node, its children, then a tag's content. */
function* nodesOf(node) {
  yield node;
  for (const child of node.children ?? []) yield* nodesOf(child);
  if (Array.isArray(node.content)) for (const child of node.content) yield* nodesOf(child);
}

/** The words of a node: its text, and its children's and its content's, in order. */
const textOf = (node) => (typeof node.value === 'string' ? node.value
  : [...(node.children ?? []), ...(Array.isArray(node.content) ? node.content : [])].map(textOf).join(''));

/**
 * A docs page, read as the parser reads it (liftToCanonicalMdast): the tree is the same whether the page writes a
 * heading `<# … #>` or `# …`, bold `<b | …>` or `**…**`, a listing with the code sign or as a `<code-block>` tag
 * (notes/specs/documentation.md, "Every page in signs").
 */
const pageTree = (slug) => liftToCanonicalMdast(readFileSync(join(DOCS, slug, 'index.emd'), 'utf8'));

/** The code blocks of a page that have an id: id → its text, as typed. */
function listingsOf(slug) {
  return new Map([...nodesOf(pageTree(slug))]
    .filter((n) => n.type === 'enscribeTag' && n.tagname === 'code-block' && typeof n.id === 'string' && n.id.startsWith('code:'))
    .map((n) => [n.id, n.content.replace(/\n$/, '')]));
}

/** `enscribe import <name> --emd`, from the stored tree, on the command's path: what it writes and prints. */
function importStored(name) {
  const source = join(DIR, name);
  const stored = JSON.parse(readFileSync(source + TREE_SUFFIX, 'utf8'));
  const file = new VFile({ path: name });
  const losses = lossAccount();
  const tree = convertPandoc(structuredClone(stored.tree), {
    table: tableFor(source), source: { name, text: readFileSync(source, 'utf8') },
    onDropped: losses.onDropped, paths: { source: DIR, target: DIR },
  });
  losses.report(file);
  const err = sink();
  const diag = createDiagnostics({ err });
  const emd = writeImported(tree, file, diag);
  diag.summary();
  return { emd, said: err.text, pandoc: stored.pandoc };
}

/** The command itself, in process, in the document's folder, as the page has the reader type it. */
function importByCommand(name) {
  const out = sink(), err = sink();
  const here = process.cwd();
  process.chdir(DIR);
  try {
    const code = run(['import', name, '--emd'], { stdout: out, stderr: err });
    return { code, emd: out.text, said: err.text };
  } finally {
    process.chdir(here);
  }
}

/**
 * The one-file page's build, as the page has the reader type it: the .emd the import writes, beside the
 * files it names, in a folder of its own; then the command itself, in process, in that folder. What it
 * prints on standard output (the lines that say what the page holds and how it opens). `--assets inlined`
 * reads the built engine, so it is built from this tree first, as every test that loads it does
 * (engine-bundle.mjs).
 */
function buildOneFile(name, emd) {
  buildEngineFromTree('walkthrough-page');
  const stem = name.replace(/\.[^.]+$/, '');
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-walkthrough-'));
  const out = sink(), err = sink();
  const here = process.cwd();
  try {
    writeFileSync(join(dir, `${stem}.emd`), emd);
    for (const f of ['refs.bib', 'cooling.png']) copyFileSync(join(DIR, f), join(dir, f));
    process.chdir(dir);
    const code = run(['build', `${stem}.emd`, '--single-file', '--assets', 'inlined', '-o', `${stem}.html`], { stdout: out, stderr: err });
    assert.equal(code, 0, `walk-through: \`enscribe build ${stem}.emd --single-file\` exits 0, got ${code}:\n${err.text}`);
    return out.text;
  } finally {
    process.chdir(here);
    rmSync(dir, { recursive: true, force: true });
  }
}

// eslint-disable-next-line no-control-regex
const saidLines = (text) => text.replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean);

/** Why `listing` is not `output` (null when it is): held whole, or, as an excerpt, line by line in order. */
function difference(listing, output, { excerpt, said }) {
  const want = said ? saidLines(listing) : listing.split('\n');
  const have = said ? saidLines(output) : output.replace(/\n+$/, '').split('\n');
  if (!excerpt) {
    const at = want.findIndex((l, i) => l !== have[i]);
    if (at === -1 && want.length === have.length) return null;
    const i = at === -1 ? Math.min(want.length, have.length) : at;
    return `line ${i + 1}: the page has ${JSON.stringify(want[i] ?? '(nothing)')}, the command gives ${JSON.stringify(have[i] ?? '(nothing)')}`;
  }
  let from = 0;
  for (const line of want) {
    const found = have.indexOf(line, from);
    if (found === -1) return `the page's line ${JSON.stringify(line)} is not a line of what the command gives (after line ${from})`;
    from = found + 1;
  }
  return null;
}

/** Where a newcomer reads which Node.js the command needs; each must name the packages' stated minimum. */
const NODE_STATED_IN = ['docs-source/bring-your-document/index.emd', 'README.md'];
/** The workflows that run the tests and build the site: on that same Node, so the promise is what is tried. */
const NODE_RUN_BY = ['.github/workflows/test.yml', '.github/workflows/static.yml'];

/** The Node.js the page and the README ask for is the minimum the three packages state (`engines`). */
function checkNodeMinimum() {
  const packages = ['ehtml', 'enscribe', 'cli'].map((name) => {
    const { name: pkg, engines } = JSON.parse(readFileSync(join(ROOT, 'packages', name, 'package.json'), 'utf8'));
    return [pkg, engines?.node];
  });
  const [[, minimum]] = packages;
  assert.match(String(minimum), /^>=\d+(?:\.\d+)*$/, `node minimum: "engines": { "node": … } of ${packages[0][0]} is not of the form ">=N" (got ${minimum})`);
  for (const [pkg, node] of packages) assert.equal(node, minimum, `node minimum: ${pkg} states ${node}, ${packages[0][0]} ${minimum}; the three packages state one minimum`);
  const wanted = minimum.slice('>='.length);
  for (const file of NODE_STATED_IN) {
    const said = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/Node\.js (\d+(?:\.\d+)*) or later/g)].map((m) => m[1]);
    assert.ok(said.length > 0, `node minimum: ${file} no longer says which Node.js the command needs ("Node.js ${wanted} or later")`);
    for (const n of said) assert.equal(n, wanted, `node minimum: ${file} says "Node.js ${n} or later"; the packages state ${minimum}`);
  }
  for (const file of NODE_RUN_BY) {
    const runs = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^\s*node-version: *(\S+)/gm)].map((m) => m[1]);
    assert.deepEqual(runs, [wanted], `node minimum: ${file} runs on Node ${runs.join(', ') || '(none named)'}; it must run on ${wanted}, the lowest Node the packages promise (#709)`);
  }
  console.log(`PASS: walk-through: the page and the README ask for Node.js ${wanted} or later, the minimum the packages state, and the workflows run on it`);
}

/** #718: the page names the buttons of the page it has the reader build. Those names are the engine's own. */
function checkButtonNames() {
  // The step: from its heading to the next heading of its level. The parser leaves a heading where it stands, beside
  // what follows it (sections are nested by a later step), so the step is the page's parts between the two.
  const parts = pageTree('bring-your-document').children;
  const isHeading = (n) => n.type === 'enscribeTag' && n.tagname === 'section';
  const at = parts.findIndex((n) => isHeading(n) && textOf(n).startsWith('Open it in your browser'));
  assert.ok(at >= 0, 'the page "Bring Your Own Document" still has the step "Open it in your browser"');
  const next = parts.findIndex((n, i) => i > at && isHeading(n));
  const step = parts.slice(at + 1, next === -1 ? parts.length : next);
  const named = new Set(step.flatMap((n) => [...nodesOf(n)]).filter((n) => n.type === 'enscribeTag' && n.tagname === 'b').map(textOf));
  assert.deepEqual([...named].sort(), [...Object.values(MODES), 'Save'].sort(),
    '#718: the buttons the page names in bold are the ones on the page it has the reader build');
  console.log('PASS: walk-through — the buttons "Bring Your Own Document" names are the engine\'s own words');
}

/**
 * GitHub's test run installs the Pandoc that made the stored trees (#729). With none, every case that starts
 * Pandoc is skipped there and a green run says nothing about import and export; with another version, the
 * guards do not compare the stored trees with a fresh run.
 */
function checkPandocRun(made) {
  const file = '.github/workflows/test.yml';
  const installed = [...readFileSync(join(ROOT, file), 'utf8').matchAll(/^\s*PANDOC_VERSION: *'([^']+)'/gm)].map((m) => m[1]);
  assert.deepEqual(installed, made, `pandoc run: ${file} installs Pandoc ${installed.join(', ') || '(none)'}; the stored trees were made with ${made.join(', ')}, and the import and export tests must run on it there (#729)`);
  console.log(`PASS: walk-through: GitHub's test run installs Pandoc ${made.join(', ')}, which made the stored trees`);
}

export function run_tests() {
  checkNodeMinimum();
  checkButtonNames();
  const docs = [...new Set(Object.values(LISTINGS).flatMap((l) => Object.values(l).map((x) => x.doc)))];
  const imported = Object.fromEntries(docs.map((d) => [d, importStored(d)]));

  // Where this machine has the Pandoc that made the stored trees, the command gives what the stored path gives.
  const here = pandocVersion();
  const made = [...new Set(Object.values(imported).map((x) => x.pandoc))];
  checkPandocRun(made);
  if (here && made.length === 1 && made[0] === here) {
    for (const d of docs) {
      const got = importByCommand(d);
      assert.equal(got.code, 0, `walk-through: \`enscribe import ${d} --emd\` exits 0, got ${got.code}:\n${got.said}`);
      assert.equal(got.emd.replace(/\n+$/, ''), imported[d].emd.replace(/\n+$/, ''), `walk-through: the command writes for ${d} what the stored tree gives`);
      assert.deepEqual(saidLines(got.said), saidLines(imported[d].said), `walk-through: the command prints for ${d} what the stored tree gives`);
    }
    console.log(`PASS: walk-through: the command, run with Pandoc ${here}, writes and prints for each of the ${docs.length} documents what its stored tree gives`);
  } else {
    console.log(`walk-through: the stored trees were made with Pandoc ${made.join(', ')}; this machine has ${here ? `Pandoc ${here}` : 'no Pandoc'}: the command itself was not run`);
  }

  const problems = [];
  let held = 0;
  for (const [slug, listings] of Object.entries(LISTINGS)) {
    const onPage = listingsOf(slug);
    for (const [id, spec] of Object.entries(listings)) {
      if (!onPage.has(id)) { problems.push(`${slug}: no listing #${id} on the page`); continue; }
      const output = spec.what === 'source' ? readFileSync(join(DIR, spec.doc), 'utf8')
        : spec.what === 'built' ? buildOneFile(spec.doc, imported[spec.doc].emd) : imported[spec.doc][spec.what];
      const why = difference(onPage.get(id), output, { excerpt: spec.excerpt, said: spec.what === 'said' });
      if (why) problems.push(`${slug} #${id} (${spec.what} of ${spec.doc}): ${why}`);
      else held++;
    }
    for (const id of onPage.keys()) {
      if (HELD_PREFIXES.some((p) => id.startsWith(p)) && !(id in listings)) problems.push(`${slug}: the listing #${id} is held to nothing (name it in LISTINGS)`);
    }
  }
  for (const p of problems) console.error(`  WALK-THROUGH: ${p}`);
  assert.equal(problems.length, 0, `walk-through: ${problems.length} listing(s) of the import pages are not what the command gives`);
  console.log(`PASS: walk-through: the ${held} listings of the import pages are the documents and what \`enscribe import\` and \`enscribe build\` print and write for them`);
}
