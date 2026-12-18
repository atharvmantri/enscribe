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
    assert.match(emd, /<\$\$ #eqn:line \|/, `\\label{eq:line} is eqn:line:\n${emd}`);
    assert.match(emd, /<\$\$ #eqn:eq-other \|/, `a label with no colon keeps it whole after the prefix:\n${emd}`);
    assert.match(emd, /\na = b\n\$\$>/, `a \\label that ends a line takes the spaces before it:\n${JSON.stringify(emd)}`);
    assert.match(emd, /<ref @eqn:line format=number>/, `\\ref reaches the display:\n${emd}`);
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
    assert.match(emd, /<\$\$ #eqn:line \|/, emd);
    assert.match(emd, /<\$\$ #eqn:quarto \|/, emd);
    assert.match(emd, /<ref @eqn:line format=number>, <ref @eqn:quarto> and <ref @eqn:quarto format=number>/, emd);
    assert.deepEqual(numbers(html), ['(1)', '(2)']);
    assert.ok(!/label/i.test(said), said);
  });

  check('Quarto: a display with {#eq-x} after it and a \\label in its TeX has {#eq-x} as its id, and the \\label reaches it', () => {
    const { code, emd, html, said } = imported({ 'b.qmd': doc(
      '$$', 'e = f \\label{eq:both}', '$$ {#eq-own}', '', 'See \\ref{eq:both} and @eq-own.') }, 'b.qmd');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<\$\$ #eqn:own \|/, emd);
    assert.match(emd, /See <ref @eqn:own format=number> and <ref @eqn:own>\./, `both references reach the one display:\n${emd}`);
    assert.deepEqual(numbers(html), ['(1)']);
    assert.ok(!/label/i.test(said), `nothing is lost, and nothing is said: ${said}`);
  });

  check('R Markdown: a display\'s \\label is its id, and bookdown\'s \\@ref reaches it, in parentheses', () => {
    const { code, emd, said } = imported({ 'r.Rmd': doc('$$', 'a = b \\label{eq:line}', '$$', '', 'See \\@ref(eq:line).') }, 'r.Rmd');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<\$\$ #eqn:line \|/, emd);
    assert.match(emd, /See \(<ref @eqn:line format=number>\)\./, emd);
  });

  check('a \\label leaves no trace: the line it stands alone on goes, and where the line goes on no two commands are joined', () => {
    const { code, emd, said } = imported({ 's.md': doc('$$', '\\alpha \\label{eq:s}b', '$$', '', '$$', 'c = d', '  \\label{eq:alone}', '$$') }, 's.md');
    assert.equal(code, 0, said);
    assert.match(emd, /\\alpha b\n/, JSON.stringify(emd));
    assert.match(emd, /#eqn:alone \|\nc = d\n\$\$>/, JSON.stringify(emd));
  });

  check('several labels in one display: one id, its first; a reference to another reaches the display, and that is said', () => {
    const { code, emd, html, said } = imported({ 'g.md': doc(
      '$$\\begin{gather}', 'a = b \\label{eq:a}\\\\', 'c = d \\label{eq:c}', '\\end{gather}$$', '', 'See \\ref{eq:c}.') }, 'g.md');
    assert.equal(code, 0, said);
    assert.ok(!emd.includes('\\label'), emd);
    assert.match(emd, /<\$\$ #eqn:a /, emd);
    assert.match(emd, /See <ref @eqn:a format=number>\./, emd);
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
    assert.match(emd, /<ref @eqn:one format=number>/, emd);
    assert.ok(!/document's own markup/.test(said), said);
    for (const id of ['math-display-tex-label', 'math-display-tex-labels']) {
      assert.ok(INTERCHANGE.pandoc.import.some((r) => r.id === id), `the table of Pandoc's tree has ${id}`);
    }
    assert.ok(!INTERCHANGE.latex.import.some((r) => /^latex-math-labels?$/.test(r.id)), 'the LaTeX table has no rows of its own for a display\'s label');
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`display-label: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `display-label: ${failures.length} case(s) failed`);
}
