// The published command 0.5.0 still works with the engine and the vocabulary of this tree (#730).
//
// WHY: `@enscribejs/cli@0.5.0` asks for `^0.5.0` of both, so npm gives whoever installs it, or keeps it, the
// newest 0.5 engine. One renamed export stops every one of its commands at the start; an option that is no
// longer read changes what it writes, and nothing says so. From the next version on the packages name each
// other exactly (CONTRIBUTING.md, "Versions"), so 0.5.0 is the only version this is about.
//
// LIFESPAN: while the version is 0.5.x. 0.5.0 does not accept 0.6.0: delete this file with that version.
//
// WHAT IT HOLDS: (1) every name and file the tagged command takes from the engine and the vocabulary, and the
// tagged engine from the vocabulary, is still there; (2) the tagged command's own code, run against this tree,
// renders a page, builds a website, a live folder and a one-file page, exports and imports; (3) so does the
// tagged engine, with this tree's vocabulary, render a page: whoever installs that engine gets the newest 0.5
// vocabulary, and it compares the vocabulary's data with its own lists as it loads. The code comes from the
// tag, in this repository; a copy without the tag (an unpacked archive) says so and runs nothing. GitHub's
// checkout has no tags, so its test run fetches this one; that line is held here too.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { importSpecifiers, stripComments } from '../../../scripts/lib/import-scan.mjs';
import { getThemeCss } from '@enscribejs/enscribe';
import { olderPandoc, pandocVersion, PANDOC_MINIMUM } from '../src/pandoc-import.js';

const TAG = 'v0.5.0';
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../../..');
const OURS = /^@enscribejs\/(?:enscribe|ehtml)(?:\/|$)/;

/** The tag's `packages/` in a new folder, or null where this repository has no such tag. */
function unpackTag() {
  const archive = spawnSync('git', ['archive', TAG, 'packages/cli/src', 'packages/cli/bin', 'packages/cli/package.json', 'packages/enscribe/src', 'packages/enscribe/package.json'],
    { cwd: ROOT, maxBuffer: 1 << 28 });
  if (archive.status !== 0) return null;
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-published-'));
  const tar = spawnSync('tar', ['-x', '-C', dir], { input: archive.stdout });
  assert.equal(tar.status, 0, `the tag's files are unpacked: ${tar.stderr}`);
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');   // the engine and the vocabulary it finds are this tree's
  return dir;
}

const codeFiles = (dir) => readdirSync(dir, { recursive: true }).filter((f) => /\.(?:js|mjs)$/.test(f)).map((f) => join(dir, f));

/** What the code under `dir` takes from the packages `wanted` matches: specifier → the names it asks for. */
function taken(dir, wanted) {
  const asked = new Map();
  const ask = (spec, ...names) => { if (wanted.test(spec)) asked.set(spec, new Set([...(asked.get(spec) ?? []), ...names])); };
  for (const file of codeFiles(dir)) {
    const code = stripComments(readFileSync(file, 'utf8'));
    for (const { spec } of importSpecifiers(code)) ask(spec);
    // A path kept in a string and resolved later (the files a live folder copies).
    for (const [, spec] of code.matchAll(/['"](@enscribejs\/[\w./-]+)['"]/g)) ask(spec);
    for (const [, clause, spec] of code.matchAll(/\b(?:import|export)\s+([\w*\s{},$]*?)from\s*['"]([^'"\n]+)['"]/g)) {
      const braced = clause.match(/\{([^}]*)\}/)?.[1] ?? '';
      ask(spec, ...braced.split(',').map((n) => n.trim().split(/\s+as\s+/)[0]).filter(Boolean));
      const first = clause.replace(/\{[^}]*\}/, '').split(',')[0].trim();
      if (/^[\w$]+$/.test(first)) ask(spec, 'default');
    }
  }
  return asked;
}

async function namesAreThere(who, asked) {
  let names = 0;
  for (const [spec, wanted] of asked) {
    let file = null;
    try { file = fileURLToPath(import.meta.resolve(spec)); } catch { /* not offered: said below */ }
    if (!file || !existsSync(file)) {
      assert.fail(`${who}, as published in 0.5.0, takes '${spec}', which this tree no longer offers. 0.5.0 accepts any later 0.5 version, so it would stop at the start (CONTRIBUTING.md, "Versions"; #730)`);
    }
    if (wanted.size === 0) continue;
    const there = await import(spec);
    for (const name of wanted) {
      assert.ok(name in there, `${who}, as published in 0.5.0, takes \`${name}\` from '${spec}', which no longer exports it. 0.5.0 accepts any later 0.5 version, so it would stop at the start (CONTRIBUTING.md, "Versions"; #730)`);
      names += 1;
    }
  }
  return names;
}

/** GitHub's checkout holds no tags: without this line there, its run would say SKIP and stay green (#730). */
const FETCH_TAG = `git fetch --depth=1 origin tag ${TAG}`;
function githubFetchesTheTag() {
  const file = '.github/workflows/test.yml';
  const lines = readFileSync(join(ROOT, file), 'utf8').split('\n').map((l) => l.replace(/^\s*(?:run: )?/, ''));
  assert.ok(lines.includes(FETCH_TAG) && lines.indexOf(FETCH_TAG) < lines.findIndex((l) => l.startsWith('npm test')),
    `published-command: ${file} does not run \`${FETCH_TAG}\` before the suites, so on GitHub the published command would not be run (#730)`);
}

export async function run_tests() {
  githubFetchesTheTag();
  const dir = unpackTag();
  try { await hold(dir); } finally { if (dir) rmSync(dir, { recursive: true, force: true }); }
}

async function hold(dir) {
  if (!dir) { console.log(`SKIP: published-command — this repository does not hold the tag ${TAG}, so the published command was not run (${FETCH_TAG})`); return; }

  // 1. The names.
  const command = taken(join(dir, 'packages/cli/src'), OURS);
  const engine = taken(join(dir, 'packages/enscribe/src'), /^@enscribejs\/ehtml(?:\/|$)/);
  const count = await namesAreThere('the command', command) + await namesAreThere('the engine', engine);
  assert.ok(command.get('@enscribejs/enscribe')?.has('buildEnscribePipeline') && engine.get('@enscribejs/ehtml')?.has('VOCABULARY'), 'the scan reads the imports it is about');
  console.log(`PASS: published-command — the ${count} names that 0.5.0 takes from the engine and the vocabulary are there`);

  // 2. The command itself.
  const run = (...args) => {
    const r = spawnSync(process.execPath, [join(dir, 'packages/cli/bin/enscribe.js'), ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, `0.5.0's command, run with this engine: ${args[0]} exits 0\n${r.stderr}`);
    return r;
  };
  const write = (name, text) => { const p = join(dir, name); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); return p; };
  const read = (name) => readFileSync(join(dir, name), 'utf8');
  const has = (text, what) => { for (const [part, why] of what) assert.ok(text.includes(part), `0.5.0's command, run with this engine: ${why} (looked for ${JSON.stringify(part)})`); };

  // A document on a page of its own, and a website that uses every option the command hands to the page shell.
  write('doc/plain.emd', '<meta type=article>\n<title | Plain>\n</meta>\n\nWords, and $x^2$.\n');
  run('render', 'doc/plain.emd', '-o', 'doc/plain.html');
  has(read('doc/plain.html'), [['<title>Plain</title>', 'a rendered page has its title'], ['--enscribe-content-width:', 'and its stylesheet'], ['class="katex"', 'and its formula']]);
  write('site/index.emd', '<meta type=website>\n<title | Old Site>\n</meta>\n\n<config repo="https://example.org/repo" playground=one sidebar theme=tufte theme-variant=dark />\n\n<nav>\n<item src="one" +homepage | One>\n<item src="two" | Two>\n</nav>\n');
  write('site/one.emd', '<meta type=article slug=one>\n<title | One>\n</meta>\n\nFirst words of the page.\n\n<diagram mermaid |\ngraph TD\n  A[Start] --- B[End]\n>\n');
  write('site/two.emd', '<meta type=article slug=two>\n<title | Two>\n</meta>\n\nSee <a one | the first page>.\n');
  run('build', 'site/index.emd', '-o', 'site-out');
  const one = read('site-out/index.html');
  has(one, [
    ['<title>Old Site</title>', 'the page has its title'],
    ['data-theme-variant="dark"', 'the page has the site\'s light or dark default'],
    [getThemeCss('tufte').trim().slice(0, 80), 'and its theme'],
    ['First words of the page.', 'the page has its words'],
    ['mermaid.min.js"></script>', 'the diagram\'s library is loaded'],
    ['mermaid.initialize', 'and started'],
    ['href="live/?page=one&amp;edit"', 'the link to the live copy is there'],
    ['class="enscribe-site-sidebar"', 'the sidebar is there'],
    ['href="https://example.org/repo"', 'the repository\'s mark is there'],
    ['enscribe-settings-panel', 'the gear is there'],
    ['name="description" content="First words of the page."', 'the page has its description'],
  ]);
  has(read('site-out/two/index.html'), [['href="../">the first page</a>', 'a link to another page is resolved']]);
  has(one.slice(one.lastIndexOf('</style>')), [['<div class="content">', 'the page shell holds the content']]);

  // A one-file page: the shell the editor stands in.
  write('doc/refs.bib', '@book{k1, author={Doe, Jo}, title={A Title}, publisher={P}, year={2020}}\n');
  write('doc/paper.emd', '<meta type=article>\n<title | Old Paper>\n</meta>\n\n<# #sec:a | Opening #>\n\nIt cites <cite @k1> and points at <ref @sec:a>.\n\n<data>\n<library src=refs.bib />\n</data>\n\n<bibliography>\n</bibliography>\n');
  run('build', 'doc/paper.emd', '--single-file', '-o', 'doc/paper.html');
  has(read('doc/paper.html'), [
    ['<template id="enscribe-source">', 'the one-file page carries its source'],
    ['refs.bib', 'and the file it names'],
    ['editorFactory', 'and can be edited'],
  ]);

  // A live folder: the files it copies from the engine.
  run('build', 'doc/plain.emd', '--live', '-o', 'live-out');
  for (const name of ['index.html', 'plain.emd', 'enscribe.browser.global.js', 'editor-codemirror.js', 'default.css', 'enscribe-shell.css']) {
    assert.ok(existsSync(join(dir, 'live-out', name)), `0.5.0's command, run with this engine: the live folder holds ${name}`);
  }

  // The JATS pair needs no Pandoc; the Quarto pair does.
  run('export-jats', 'doc/paper.emd', '-o', 'doc/paper.xml');
  has(read('doc/paper.xml'), [['<article-title>Old Paper</article-title>', 'the JATS export has the title'], ['Opening', 'and the section']]);
  run('import-jats', 'doc/paper.xml', '--emd', '-o', 'doc/back.emd');
  has(read('doc/back.emd'), [['Old Paper', 'the JATS import has the title'], ['Opening', 'and the section']]);
  const version = pandocVersion();
  const pandoc = version !== null && !olderPandoc(version, PANDOC_MINIMUM);
  if (pandoc) {
    run('export', 'doc/paper.emd', '--to', 'quarto', '-o', 'doc/paper.qmd');
    has(read('doc/paper.qmd'), [['Old Paper', 'the Quarto export has the title'], ['@k1', 'and the citation'], ['(#sec-a)', 'and the reference']]);
    run('import', 'doc/paper.qmd', '--emd', '-o', 'doc/again.emd');
    has(read('doc/again.emd'), [['Old Paper', 'the Quarto import has the title'], ['@k1', 'and the citation'], ['sec:a', 'and the reference']]);
    // The blocks and cells the Quarto table reads since 0.5.0 (#820, #740): each of their rows has a case, which 0.5.0 has no code for, so
    // it leaves them out and imports the file as it did, every word kept. And its export still writes a figure's label as
    // a figure's: Quarto's `lst-` and `fig-` both give `fig:`, and the export writes the last the map lists.
    write('doc/cup.png', 'a picture');
    write('doc/blocks.qmd', ['---', 'title: "Blocks"', '---', '', '::: {#fig-cup}', '![](cup.png)', '', 'Cup words.', ':::', '',
      '::: {#tbl-towns}', '| Town | Stops |', '|---|---|', '| Ash | 3 |', '', 'Stops by town.', ':::', '',
      '::: {#lst-hello}', '```python', 'print(1)', '```', '', 'A greeting.', ':::', '',
      '::: {.callout-note collapse="true"}', '## Mind the step', '', 'Steep stairs.', ':::', '',
      '```{python}', '#| label: fig-drawn', '#| fig-cap: "Drawn."', 'plot(4)', '```', ''].join('\n'));
    run('import', 'doc/blocks.qmd', '--emd', '-o', 'doc/blocks.emd');
    has(read('doc/blocks.emd'), [['Cup words.', 'a figure\'s block imports'], ['Stops by town.', 'and a table\'s'], ['print(1)', 'and a listing\'s'], ['Mind the step', 'and a callout'], ['plot(4)', 'and a cell labelled as a figure by its own options (#740)']]);
    write('doc/fig.emd', '<meta type=article>\n<title | Figures>\n</meta>\n\n<fig #fig:cup src=cup.png | A cup.>\n\nSee <ref @fig:cup>.\n');
    run('export', 'doc/fig.emd', '--to', 'quarto', '-o', 'doc/fig.qmd');
    has(read('doc/fig.qmd'), [['#fig-cup', 'a figure\'s label is exported as a figure\'s']]);
  }

  // 3. The published engine, with this tree's vocabulary: found before the one in node_modules, above.
  mkdirSync(join(dir, 'packages/node_modules/@enscribejs'), { recursive: true });
  symlinkSync(join(dir, 'packages/enscribe'), join(dir, 'packages/node_modules/@enscribejs/enscribe'), 'dir');
  run('render', 'doc/paper.emd', '-o', 'doc/then.html');
  has(read('doc/then.html'), [['Old Paper', 'the published engine, with this vocabulary, renders a page'], ['A Title', 'with the work it cites']]);
  console.log(`PASS: published-command — 0.5.0's command renders, builds a website, a live folder and a one-file page, exports and imports with this engine; 0.5.0's engine renders with this vocabulary${pandoc ? '' : ` (its Quarto export and import not run: there is no Pandoc ${PANDOC_MINIMUM} on PATH)`}`);
}
