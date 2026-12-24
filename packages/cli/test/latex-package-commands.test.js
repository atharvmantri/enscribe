// A package's commands that print words (#908; notes/specs/interchange.md, "The macro file", conditions 2 and 3, and
// "A package's commands that print words"). Written for the slice latex-known-commands (reply 29-72):
//   - a LaTeX file that uses the R Journal's style (`\usepackage{RJournal}`) keeps the words of its commands, each as the
//     element the table says: a name set apart in `<b>` or `<i>`, inside the package's own link where the style links it;
//   - a file that does not use the style gets no line of its group: its `\code` is left out and said, as any command
//     Pandoc does not know;
//   - an R Markdown file uses the style where its `output:` names a format of rjtools, and the LaTeX written in it is
//     read with the style's lines;
//   - each mark stays in its sentence: the paragraph is one.
import assert from 'node:assert';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runPandoc, convertPandoc, detectFormat, tableFor, pandocVersion } from '../src/pandoc-import.js';

const failures = [];
const skipped = [];
const check = (name, fn) => {
  if (!pandocVersion()) { skipped.push(name); return; }
  try { fn(); console.log(`  ${name}`); } catch (err) { failures.push(name); console.log(`  FAILED: ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); }
};

/** The file at `path`, imported as `enscribe import` imports it: Pandoc's tree, mapped; what the run said. */
function importedFile(path) {
  const from = detectFormat(path);
  const table = tableFor(path);
  const text = readFileSync(path, 'utf8');
  const said = [];
  const tree = convertPandoc(runPandoc(path, from, { table, onMessage: (m) => said.push(m.text) }), { table, source: { name: path.split('/').pop(), text }, onDropped: (m) => said.push(m) });
  return { tree, said };
}
/** A file of `text`, imported as `enscribe import` imports it, from a folder of its own; `beside`, other files there. */
function imported(name, text, beside = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-package-commands-'));
  try {
    for (const [other, t] of Object.entries(beside)) writeFileSync(join(dir, other), t);
    writeFileSync(join(dir, name), text);
    const got = importedFile(join(dir, name));
    return { ...got, folder: readdirSync(dir).sort() };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
/** The ids of the elements of a tree that begin `enscribe:`: a mark's id, which no element may take. */
function reservedIds(tree) {
  const out = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (typeof n.id === 'string' && n.id.startsWith('enscribe:')) out.push(n.id);
    for (const k of ['children', 'content']) if (Array.isArray(n[k])) n[k].forEach(walk);
  })(tree);
  return out;
}
// The R Journal's style as its file defines the commands these cases use (RJournal.sty v0.17's definitions, as the spec
// quotes them): a paper's folder keeps it beside the paper.
const STYLE_FILE = '\\ProvidesPackage{RJournal}[2025/10/05 v0.17 RJournal package]\n\\DeclareRobustCommand\\code{\\bgroup\\@noligs\\@codex}\n'
  + '\\def\\@codex#1{{\\normalfont\\ttfamily\\hyphenchar\\font=-1 #1}\\egroup}\n\\newcommand{\\strong}[1]{{\\normalfont\\fontseries{b}\\selectfont #1}}\n'
  + '\\let\\pkg=\\strong\n\\newcommand{\\CRANpkg}[1]{\\href{https://CRAN.R-project.org/package=#1}{\\pkg{#1}}}%\n';
const PAPER = join(dirname(fileURLToPath(import.meta.url)), 'fixtures/import-readback/real-papers/rmarkdown/paper.Rmd');

/** A node's name: a tag's name, or the tree's own kind; with its address where it has one. */
const nameOf = (n) => {
  const name = n.type === 'enscribeTag' ? n.tagname : n.type;
  const address = n.url ?? n.kwargs?.href ?? n.attributes?.href ?? null;
  return address ? `${name}(${address})` : name;
};
/** The names from the paragraph down to the text that holds `word`, joined by " > "; null where no text holds it. */
function trail(tree, word) {
  let found = null;
  (function walk(n, path) {
    if (found || !n || typeof n !== 'object') return;
    if ((n.type === 'text' || n.type === 'inlineCode') && String(n.value).includes(word)) { found = [...path, ...(n.type === 'inlineCode' ? ['inlineCode'] : [])]; return; }
    const here = n.type === 'root' ? path : [...path, nameOf(n)];
    for (const k of ['children', 'content']) if (Array.isArray(n[k])) n[k].forEach((c) => walk(c, here));
  })(tree, []);
  return found ? found.slice(found.lastIndexOf('paragraph')).join(' > ') : null;
}

const RJ = (body) => `\\documentclass{article}\n\\usepackage{RJournal}\n\\begin{document}\n${body}\n\\end{document}\n`;
const SENTENCE = 'The \\CRANpkg{longevity} package and \\pkg{survival}, from \\BIOpkg{Icens}, in the \\ctv{Survival} view: '
  + '\\code{lmfit()} for a \\dfn{hazard}, \\kbd{Ctrl}, \\key{tab}, \\samp{sampled}, \\option{verbose}, \\var{nobs}, \\strong{never}, '
  + '\\file{data.csv}, \\env{RHOME}, \\command{Rscript}, \\email{ada@example.org}, \\acronym{GLM} and \\R{} end.';
const CODE = '(code|inlineCode)';

export function run_tests() {
  check('a file that uses the R Journal\'s style keeps each command\'s words, as the element the table says, in one paragraph', () => {
    const { tree } = imported('paper.tex', RJ(SENTENCE));
    const expect = {
      longevity: /^paragraph > (link|a)\(https:\/\/CRAN\.R-project\.org\/package=longevity\) > b$/,
      survival: /^paragraph > b$/,
      Icens: /^paragraph > (link|a)\(https:\/\/www\.bioconductor\.org\/packages\/release\/bioc\/html\/Icens\.html\) > b$/,
      Survival: /^paragraph > (link|a)\(https:\/\/CRAN\.R-project\.org\/view=Survival\) > i$/,
      'lmfit()': new RegExp(`^paragraph > ${CODE}$`),
      hazard: /^paragraph > term$/,
      Ctrl: /^paragraph > kbd$/,
      tab: /^paragraph > kbd$/,
      sampled: /^paragraph > samp$/,
      verbose: /^paragraph > kbd$/,
      nobs: /^paragraph > var$/,
      never: /^paragraph > (strong)$/,
      'data.csv': new RegExp(`^paragraph > ${CODE}$`),
      RHOME: new RegExp(`^paragraph > ${CODE}$`),
      Rscript: new RegExp(`^paragraph > ${CODE}$`),
      'ada@example.org': /^paragraph > (link|a)\(mailto:ada@example\.org\)$/,
      GLM: /^paragraph$/,
      'R end': /^paragraph$/,
    };
    const got = Object.fromEntries(Object.keys(expect).map((w) => [w, trail(tree, w)]));
    const wrong = Object.entries(expect).filter(([w, re]) => !re.test(got[w] ?? ''));
    assert.deepEqual(wrong.map(([w]) => `${w}: ${got[w]}`), [], 'each word, as its element');
    const paragraphs = tree.children.filter((c) => c.type === 'paragraph');
    assert.equal(paragraphs.length, 1, `the sentence is one paragraph: ${paragraphs.length}`);
    assert.deepEqual(reservedIds(tree), [], 'no element takes a mark\'s id');
  });

  check('what the style sets as typed comes in as typed: two hyphens, straight quotation marks', () => {
    const { tree } = imported('paper.tex', RJ('Run \\code{R CMD check --as-cran} with \\code{type = "response"}, \\option{--vanilla} and \\kbd{C-x --}.'));
    assert.match(trail(tree, '--as-cran') ?? '', new RegExp(`^paragraph > ${CODE}$`), '\\code keeps --');
    assert.match(trail(tree, 'type = "response"') ?? '', new RegExp(`^paragraph > ${CODE}$`), '\\code keeps its quotation marks');
    assert.match(trail(tree, '--vanilla') ?? '', /^paragraph > kbd$/, '\\option keeps --, and is what a user types');
    assert.match(trail(tree, 'C-x --') ?? '', /^paragraph > kbd$/, '\\kbd keeps --');
  });

  check('a paper whose folder keeps the style\'s own file is read with the style\'s lines all the same, and the folder is left as it was', () => {
    const { tree, said, folder } = imported('paper.tex', RJ('The \\pkg{survival} and \\CRANpkg{longevity} packages, and \\code{lm()}.'), { 'RJournal.sty': STYLE_FILE });
    assert.match(trail(tree, 'survival') ?? '', /^paragraph > b$/, '\\pkg is a name set apart, as the row says, not the style\'s \\strong');
    assert.match(trail(tree, 'longevity') ?? '', /^paragraph > (link|a)\(https:\/\/CRAN\.R-project\.org\/package=longevity\) > b$/, '\\CRANpkg');
    assert.deepEqual(said.filter((m) => /definition|RJournal/.test(m)), [], `nothing is said of the style's file: ${JSON.stringify(said)}`);
    assert.deepEqual(folder, ['RJournal.sty', 'paper.tex'], 'the folder holds what it held');
  });

  check('a mark that makes a block ends its paragraph, and a word mark in the same paragraph stays in it', () => {
    const { tree } = imported('paper.tex', RJ('The \\pkg{survival} package.\\printbibliography'));
    assert.match(trail(tree, 'survival') ?? '', /^paragraph > b$/, 'the word mark stays');
    const kinds = tree.children.filter((c) => c.type === 'paragraph' || c.type === 'enscribeTag').map((c) => (c.type === 'paragraph' ? 'paragraph' : c.tagname));
    assert.deepEqual(kinds.slice(-2), ['paragraph', 'bibliography'], `the list's mark ends the paragraph: ${JSON.stringify(kinds)}`);
  });

  check('an R Markdown file whose header loads the style reads its LaTeX with the style\'s lines', () => {
    const { tree } = imported('paper.Rmd', '---\ntitle: A paper\nheader-includes: \\usepackage{RJournal}\n---\n\nThe \\CRANpkg{longevity} package.\n');
    assert.match(trail(tree, 'longevity') ?? '', /> (link|a)\(https:\/\/CRAN\.R-project\.org\/package=longevity\) > b$/, '\\CRANpkg');
  });

  check('a file that does not use the style gets none of its lines: its \\code is left out and said', () => {
    const { tree, said } = imported('paper.tex', '\\documentclass{article}\n\\begin{document}\nThe \\code{lmfit()} function and \\CRANpkg{longevity}.\n\\end{document}\n');
    assert.equal(trail(tree, 'lmfit'), null, 'its words are left out, as Pandoc leaves out a command it does not know');
    assert.equal(trail(tree, 'longevity'), null, 'and \\CRANpkg\'s');
    assert.ok(said.some((m) => /\\code\{lmfit\(\)\}/.test(m)), `the run names \\code with what it held: ${JSON.stringify(said)}`);
  });

  check('a file that defines its own \\code, and does not use the style, keeps the author\'s definition', () => {
    const { tree } = imported('paper.tex', '\\documentclass{article}\n\\newcommand{\\code}[1]{\\texttt{#1}}\n\\begin{document}\nThe \\code{lmfit()} function.\n\\end{document}\n');
    assert.match(trail(tree, 'lmfit()') ?? '', new RegExp(`^paragraph > ${CODE}$`), 'the author\'s \\texttt');
  });

  check('an R Markdown file whose output is a format of rjtools reads the LaTeX written in it with the style\'s lines', () => {
    const rmd = (output) => `---\ntitle: A paper\noutput:\n  ${output}:\n    toc: false\n---\n\nThe \\CRANpkg{longevity} package's \\code{lmfit()} works.\n`;
    for (const format of ['rjtools::rjournal_web_article', 'rjtools::rjournal_pdf_article', 'rjtools::rjournal_article']) {
      const { tree } = imported('paper.Rmd', rmd(format));
      assert.match(trail(tree, 'longevity') ?? '', /> (link|a)\(https:\/\/CRAN\.R-project\.org\/package=longevity\) > b$/, `${format}: \\CRANpkg`);
      assert.match(trail(tree, 'lmfit()') ?? '', new RegExp(`> ${CODE}$`), `${format}: \\code`);
    }
    const { tree } = imported('paper.Rmd', rmd('bookdown::html_document2'));
    assert.equal(trail(tree, 'longevity'), null, 'another format: the command is left out, as Pandoc leaves it');
  });

  check('our R Markdown paper, whose output names a format of rjtools, keeps the R Journal\'s commands of its sentence', () => {
    const { tree } = importedFile(PAPER);
    assert.match(trail(tree, 'PKGR1') ?? '', /> (link|a)\(https:\/\/CRAN\.R-project\.org\/package=PKGR1\) > b$/, '\\CRANpkg{PKGR1}');
    assert.match(trail(tree, 'CODER1') ?? '', new RegExp(`> ${CODE}$`), '\\code{CODER1}');
  });

  check('bm\'s bold in the text keeps what it holds, in bold', () => {
    const { tree } = imported('paper.tex', '\\documentclass{article}\n\\usepackage{bm}\n\\begin{document}\nA \\bm{bold cup} and $\\bm{\\beta}$.\n\\end{document}\n');
    assert.match(trail(tree, 'bold cup') ?? '', /^paragraph > b$/, 'the words in bold, as the LaTeX table reads \\textbf');
    const maths = [];
    (function walk(n) { if (n?.tagname === 'inline-math') maths.push(n.content); for (const k of ['children', 'content']) if (Array.isArray(n?.[k])) n[k].forEach(walk); })(tree);
    assert.deepEqual(maths, ['\\bm{\\beta}'], 'inside mathematics it is left as it is, for the page\'s mathematics to read');
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  if (failures.length) throw new assert.AssertionError({ message: `latex-package-commands: ${failures.length} case(s) failed` });
  console.log('PASS: latex-package-commands — a package\'s commands that print words keep them, where the document uses the package');
}
