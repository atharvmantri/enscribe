// A `\label` in a display's TeX is the display's label, in every format (notes/specs/interchange.md, the table of
// Pandoc's tree, "A `\label` in a display's TeX"; #822, ruled 2026-12-17): it is the display's id and leaves the TeX,
// renamed as a label written in LaTeX is ("LaTeX written in Markdown", Labels), so the display is numbered and a
// reference to the label reaches it. Each case imports a file of its own and renders what it wrote, as an author does;
// with no Pandoc each is skipped and named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to an .emd as an author does: `{ code, emd, said, html }`, `html` the .emd rendered. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-display-label-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write() { return true; } };
    const target = join(dir, 'imported.emd');
    const code = run(['import', join(dir, name), '--emd', '-o', target], { stdout: out, stderr: said });
    const emd = existsSync(target) ? readFileSync(target, 'utf8') : '';
    const html = emd ? String(buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: target, value: emd }))) : '';
    return { code, emd, html, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const doc = (...lines) => ['---', 'title: "Probe"', '---', '', ...lines, ''].join('\n');
/** The equation numbers the page prints, in order. */
const numbers = (html) => [...html.matchAll(/<equation-number>([^<]*)<\/equation-number>/g)].map((m) => m[1]);
/** The message of a row of a table. */
const message = (table, id) => INTERCHANGE[table].import.find((r) => r.id === id)?.message;

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, body) => {
    if (!version) { skipped.push(name); return; }
    try { body(); passed.push(name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('Markdown: a display\'s \\label is its id, renamed by what it stands on, it is numbered, and \\ref reaches it', () => {
    const { code, emd, html, said } = imported({ 'm.md': doc(
      'The line', '$$', 'a = b \\label{eq:line}', '$$', 'is used in \\ref{eq:line}.', '',
      '$$', 'c = d \\label{eq-other}', '$$') }, 'm.md');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), `the \\label leaves the TeX:\n${emd}`);
    assert.match(emd, /<display-math #eqn:line>/, `\\label{eq:line} is eqn:line:\n${emd}`);
    assert.match(emd, /<display-math #eqn:eq-other>/, `a label with no colon keeps it whole after the prefix:\n${emd}`);
    assert.match(emd, /\na = b\n<\/display-math>/, `a \\label that ends a line takes the spaces before it:\n${JSON.stringify(emd)}`);
    assert.match(emd, /<xref @eqn:line format=number>/, `\\ref reaches the display:\n${emd}`);
    assert.deepEqual(numbers(html), ['(1)', '(2)'], 'each display is numbered by its label');
    assert.ok(!/label/i.test(said), `nothing is lost, and nothing is said: ${said}`);
  });

  check('Quarto: \\label{eq:x} is eqn:x by what it stands on, \\label{eq-x} is eqn:x by Quarto\'s map, and @eq-x and \\ref reach it', () => {
    const { code, emd, html, said } = imported({ 'q.qmd': doc(
      '$$', 'a = b \\label{eq:line}', '$$', '',
      '$$', 'c = d \\label{eq-quarto}', '$$', '',
      'See \\ref{eq:line}, @eq-quarto and \\ref{eq-quarto}.') }, 'q.qmd');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), `the \\label leaves the TeX:\n${emd}`);
    assert.match(emd, /<display-math #eqn:line>/, emd);
    assert.match(emd, /<display-math #eqn:quarto>/, emd);
    assert.match(emd, /<xref @eqn:line format=number>, <xref @eqn:quarto> and <xref @eqn:quarto format=number>/, emd);
    assert.deepEqual(numbers(html), ['(1)', '(2)']);
    assert.ok(!/label/i.test(said), said);
  });

  check('Quarto: a display with {#eq-x} after it and a \\label in its TeX has {#eq-x} as its id, and the \\label reaches it', () => {
    const { code, emd, html, said } = imported({ 'b.qmd': doc(
      '$$', 'e = f \\label{eq:both}', '$$ {#eq-own}', '', 'See \\ref{eq:both} and @eq-own.') }, 'b.qmd');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<display-math #eqn:own>/, emd);
    assert.match(emd, /See <xref @eqn:own format=number> and <xref @eqn:own>\./, `both references reach the one display:\n${emd}`);
    assert.deepEqual(numbers(html), ['(1)']);
    assert.ok(!/label/i.test(said), `nothing is lost, and nothing is said: ${said}`);
  });

  check('R Markdown: a display\'s \\label is its id, and bookdown\'s \\@ref reaches it, in parentheses', () => {
    const { code, emd, said } = imported({ 'r.Rmd': doc('$$', 'a = b \\label{eq:line}', '$$', '', 'See \\@ref(eq:line).') }, 'r.Rmd');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<display-math #eqn:line>/, emd);
    assert.match(emd, /See \(<xref @eqn:line format=number>\)\./, emd);
  });

  check('a \\label leaves no trace: the line it stands alone on goes, and where the line goes on no two commands are joined', () => {
    const { code, emd, said } = imported({ 's.md': doc('$$', '\\alpha \\label{eq:s}b', '$$', '', '$$', 'c = d', '  \\label{eq:alone}', '$$') }, 's.md');
    assert.equal(code, 0, said);
    assert.match(emd, /\\alpha b\n/, JSON.stringify(emd));
    assert.match(emd, /#eqn:alone>\nc = d\n<\/display-math>/, JSON.stringify(emd));
  });

  check('several labels in one display: one id, its first; a reference to another reaches the display, and that is said', () => {
    const { code, emd, html, said } = imported({ 'g.md': doc(
      '$$\\begin{gather}', 'a = b \\label{eq:a}\\\\', 'c = d \\label{eq:c}', '\\end{gather}$$', '', 'See \\ref{eq:c}.') }, 'g.md');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<display-math #eqn:a[ >]/, emd);
    assert.match(emd, /See <xref @eqn:a format=number>\./, emd);
    assert.deepEqual(numbers(html), ['(1)']);
    const loss = message('pandoc', 'math-display-tex-labels');
    assert.ok(loss, 'the table of Pandoc\'s tree has the row for several labels');
    assert.ok(said.includes(loss), said);
  });

  check('a display\'s \\label and a heading\'s id given alike in Markdown: the run says the label is given twice', () => {
    const { code, said } = imported({ 'h.md': doc('# Results {#results}', '', '$$', 'a = b \\label{results}', '$$') }, 'h.md');
    assert.equal(code, 0, said);
    assert.match(said, /The label results is given in LaTeX and in the document's own markup/, said);
  });

  check('LaTeX: the same rows, inherited: an equation\'s \\label is its id, and a section and a display labelled alike are not said as LaTeX and Markdown', () => {
    const { code, emd, said } = imported({ 't.tex': ['\\documentclass{article}', '\\begin{document}', '\\section{Results}\\label{results}',
      '\\begin{equation}\\label{results}', 'a = b', '\\end{equation}', '\\begin{equation}\\label{eq:one}', 'c = d', '\\end{equation}',
      'See \\ref{eq:one}.', '\\end{document}', ''].join('\n') }, 't.tex');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /#eqn:one/, emd);
    assert.match(emd, /<xref @eqn:one format=number>/, emd);
    assert.ok(!/document's own markup/.test(said), said);
    for (const id of ['math-display-tex-label', 'math-display-tex-labels']) {
      assert.ok(INTERCHANGE.pandoc.import.some((r) => r.id === id), `the table of Pandoc's tree has ${id}`);
    }
    assert.ok(!INTERCHANGE.latex.import.some((r) => /^latex-math-labels?$/.test(r.id)), 'the LaTeX table has no rows of its own for a display\'s label');
  });

  // ── What the review found (spec commit 828aa106).
  check('a labelled display with a \\tag or with \\nonumber on each row is not numbered, in Markdown; a \\tag says what it loses', () => {
    const { code, emd, html, said } = imported({ 't.md': doc(
      '$$', 'E = mc^2 \\tag{E1} \\label{eq:e1}', '$$', '',
      '$$\\begin{equation}', 'a = b \\nonumber \\label{eq:n}', '\\end{equation}$$', '',
      '$$', 'c = d \\notag \\label{eq:m}', '$$', '',
      'See \\eqref{eq:e1}.') }, 't.md');
    assert.equal(code, 0, said);
    for (const id of ['e1', 'n', 'm']) assert.match(emd, new RegExp(`#eqn:${id}[^|]*-numbered`), `eqn:${id} is not numbered:\n${emd}`);
    assert.deepEqual(numbers(html), [], 'no number of Enscribe\'s beside the tag');
    const loss = message('pandoc', 'math-display-tex-label-tag');
    assert.ok(loss && loss === message('latex', 'latex-math-tag'), 'the row of a labelled \\tag says what LaTeX\'s says');
    assert.ok(said.includes(loss), said);
  });

  check('a display with a \\tag and no label: nothing changes in Markdown, and nothing is said', () => {
    const { code, emd, said } = imported({ 'u.md': doc('$$', 'E = mc^2 \\tag{1}', '$$') }, 'u.md');
    assert.equal(code, 0, said);
    assert.match(emd, /<\$\$\nE = mc\^2 \\tag\{1\}\n\$\$>/, emd);
    assert.ok(!/tag/i.test(said), said);
  });

  check('a comment holds no command: a \\label after an unescaped % is no label, and stays in the comment', () => {
    const md = imported({ 'c.md': doc(
      '$$', 'a = b % \\label{eq:old}', '$$', '',
      '$$', 'c = 50\\% \\label{eq:c}', '$$', '', 'See \\ref{eq:c}.') }, 'c.md');
    assert.equal(md.code, 0, md.said);
    assert.match(md.emd, /<\$\$\na = b % \\label\{eq:old\}\n\$\$>/, `the commented label stays, and gives no id:\n${md.emd}`);
    assert.match(md.emd, /<display-math #eqn:c>\nc = 50\\%\n<\/display-math>/, `an escaped % is no comment:\n${md.emd}`);
    assert.match(md.emd, /See <xref @eqn:c format=number>\./, md.emd);
    assert.deepEqual(numbers(md.html), ['(1)'], 'one number, the labelled display\'s');
    const tex = imported({ 'c.tex': ['\\documentclass{article}', '\\begin{document}', '\\begin{equation}', 'a = b % \\label{eq:old}',
      '\\label{eq:new}', '\\end{equation}', 'See \\ref{eq:new}.', '\\end{document}', ''].join('\n') }, 'c.tex');
    assert.equal(tex.code, 0, tex.said);
    assert.match(tex.emd, /#eqn:new/, tex.emd);
    assert.match(tex.emd, /% \\label\{eq:old\}/, tex.emd);
  });

  check('a \\label right after a command joins nothing: \\alpha\\label{x} b is \\alpha b', () => {
    const { code, emd, said } = imported({ 'j.md': doc('$$', '\\alpha\\label{eq:j} b + c', '$$') }, 'j.md');
    assert.equal(code, 0, said);
    assert.match(emd, /\n\\alpha b \+ c\n/, JSON.stringify(emd));
  });

  check('a reference to a display\'s other label reaches that display, not an element that has its first label', () => {
    const heading = imported({ 'h.qmd': doc('# Results {#results}', '',
      '$$\\begin{gather}', 'a \\label{results}\\\\', 'b \\label{eq:b}', '\\end{gather}$$', '', 'See \\ref{eq:b}.') }, 'h.qmd');
    assert.equal(heading.code, 0, heading.said);
    assert.match(heading.emd, /<display-math #eqn:results[ >]/, heading.emd);
    assert.match(heading.emd, /See <xref @eqn:results format=number>\./, heading.emd);
    const twice = imported({ 'd.md': doc(
      '$$\\begin{gather}', 'a \\label{eq:a}\\\\', 'b \\label{eq:b}', '\\end{gather}$$', '',
      '$$\\begin{gather}', 'c \\label{eq:a}\\\\', 'd \\label{eq:c}', '\\end{gather}$$', '', 'See \\ref{eq:b} and \\ref{eq:c}.') }, 'd.md');
    assert.equal(twice.code, 0, twice.said);
    assert.match(twice.emd, /<display-math #eqn:a[ >]/, twice.emd);
    assert.match(twice.emd, /<display-math #eqn:eq:a[ >]/, twice.emd);
    assert.match(twice.emd, /See <xref @eqn:a format=number> and <xref @eqn:eq:a format=number>\./, twice.emd);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`display-label: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `display-label: ${failures.length} case(s) failed`);
}
