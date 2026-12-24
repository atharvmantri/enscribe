// No import loses a number its source showed, nor adds one (notes/specs/interchange.md, "Numbering on import"; #836,
// ruled 2026-12-17), under the one rule of the counted kinds (interpreter.md §3.7): the element's flag, the document's
// setting, its label. Each case imports a file of its own, as an author does; those that need Pandoc are skipped with
// none, and each is named.
//
//   LaTeX       one line for the document says LaTeX numbers its displays, figures, tables and statements; what LaTeX
//               leaves unnumbered carries -numbered, a figure or a table with no \caption among them;
//   Quarto      no numbering setting is written; a labelled proof or remark carries -numbered, by its prefix or its class;
//   R Markdown  no numbering setting is written; a remark labelled in bookdown's class form carries -numbered;
//   JATS        a <label> that holds a number is the number: an id and no number carries -numbered, a number and no id
//               +numbered; a label of words only ("Key points", "Proof of Theorem 1") holds none;
//   JATS out    a statement with no number is written with its word, "Theorem.".
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Run the command on `name` of `files`, as an author does: `{ code, out, said }`, `out` the file written. */
function command(files, args, written) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-numbering-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    const target = join(dir, written);
    const code = run(args.map((a) => (a.startsWith('@') ? join(dir, a.slice(1)) : a === '-o' ? a : a)).concat(['-o', target]), { stdout: out, stderr: said });
    return { code, out: existsSync(target) ? readFileSync(target, 'utf8') : out.text, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const imported = (files, name) => command(files, ['import', `@${name}`, '--emd'], 'imported.emd');
const configOf = (emd) => (emd.match(/<config [^>]*\/>/) ?? [''])[0];

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { body(); passed.push(name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('LaTeX: one line for the document, and -numbered on what LaTeX leaves unnumbered', true, () => {
    const { code, out, said } = imported({ 'p.tex': ['\\documentclass{article}', '\\usepackage{amsthm}', '\\newtheorem{theorem}{Theorem}', '\\begin{document}',
      '\\begin{equation}', 'a = b', '\\end{equation}', '',
      '\\[ c = d \\]', '',
      '\\begin{figure}', '\\includegraphics{a.png}', '\\caption{A captioned figure.}', '\\end{figure}', '',
      '\\begin{figure}', '\\includegraphics{b.png}', '\\end{figure}', '',
      '\\begin{table}', '\\begin{tabular}{l}', 'x \\\\', '\\end{tabular}', '\\end{table}', '',
      '\\begin{theorem}', 'Every circle is round.', '\\end{theorem}', '',
      '\\begin{proof}\\label{prf:round}', 'Look at one.', '\\end{proof}', '',
      '\\end{document}', ''].join('\n'), 'a.png': 'x', 'b.png': 'x' }, 'p.tex');
    assert.equal(code, 0, said);
    for (const key of ['number-equations', 'number-figures', 'number-tables', 'number-theorems', 'number-definitions', 'number-examples']) {
      assert.match(configOf(out), new RegExp(`\\b${key}(=true)?\\b`), `${key} in the document's line:\n${out}`);
    }
    assert.match(out, /<display-math -numbered>\s*c = d\s*<\/display-math>/, out);
    assert.match(out, /<fig src=b\.png -numbered/, out);
    assert.match(out, /<table\b[^>]*-numbered/, out);
    // A LaTeX proof has no label of its own (a \label inside it is a point in its text): no number, no mark.
    assert.match(out, /<proof \| Look at one\.>/, out);
    assert.ok(!/<fig src=a\.png -numbered/.test(out) && !/<theorem[^>]*-numbered/.test(out), `what LaTeX numbers carries no mark:\n${out}`);
  });

  check('Quarto: no numbering setting; a labelled proof or remark carries -numbered', true, () => {
    const { code, out, said } = imported({ 'q.qmd': ['---', 'title: "Q"', '---', '',
      '::: {#prf-round}', 'Look at one.', ':::', '', '::: {#rem-note}', 'A remark.', ':::', '', '::: {#thm-round}', 'Round.', ':::', ''].join('\n') }, 'q.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/number-(equations|figures|tables|boxes)/.test(configOf(out)), `no numbering setting:\n${configOf(out)}`);
    assert.match(out, /<proof #prf:round -numbered/, out);
    assert.match(out, /<remark #rem:note -numbered/, out);
    assert.match(out, /<theorem #thm:round[ |>]/, out);
    assert.ok(!/<theorem #thm:round -numbered/.test(out), out);
  });

  check('Quarto: a proof or a remark labelled by its class, with any id, carries -numbered', true, () => {
    const { code, out, said } = imported({ 'c.qmd': ['---', 'title: "C"', '---', '',
      '::: {.proof #pf-a}', 'Look at one.', ':::', '', '::: {.remark #note-a}', 'A remark.', ':::', '', '::: {.proof}', 'No id.', ':::', ''].join('\n') }, 'c.qmd');
    assert.equal(code, 0, said);
    assert.match(out, /<proof #pf-a -numbered/, out);
    assert.match(out, /<remark #note-a -numbered/, out);
    assert.match(out, /<proof \| No id\.>/, `an unlabelled one carries no mark:\n${out}`);
  });

  check('R Markdown: a remark labelled in bookdown\'s class form carries -numbered', true, () => {
    const { code, out, said } = imported({ 'b.Rmd': ['---', 'title: "B"', '---', '', '::: {.remark #my-remark}', 'A remark.', ':::', ''].join('\n') }, 'b.Rmd');
    assert.equal(code, 0, said);
    assert.match(out, /<remark #[\w:-]*my-remark -numbered/, out);
  });

  check('R Markdown: no numbering setting', true, () => {
    const { code, out, said } = imported({ 'r.Rmd': ['---', 'title: "R"', '---', '', 'Words.', ''].join('\n') }, 'r.Rmd');
    assert.equal(code, 0, said);
    assert.ok(!/number-(equations|figures|tables|boxes)/.test(configOf(out)), `no numbering setting:\n${configOf(out)}`);
  });

  check('JATS: a <label> is the number', false, () => {
    const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<article xmlns:xlink="http://www.w3.org/1999/xlink"><front><article-meta><title-group><article-title>J</article-title></title-group></article-meta></front><body>',
      '<fig id="F1"><label>Figure 1</label><caption><p>Labelled and numbered.</p></caption><graphic xlink:href="a.png"/></fig>',
      '<fig id="F2"><caption><p>An id and no label.</p></caption><graphic xlink:href="b.png"/></fig>',
      '<fig><label>Figure 2</label><caption><p>A label and no id.</p></caption><graphic xlink:href="c.png"/></fig>',
      '<fig id="F3"><label>Extended Data Fig. 1</label><caption><p>Words before the number.</p></caption><graphic xlink:href="d.png"/></fig>',
      '<disp-formula id="E1"><label>(i)</label><tex-math>a = b</tex-math></disp-formula>',
      '<disp-formula id="E2"><label>(A.1)</label><tex-math>c = d</tex-math></disp-formula>',
      '<statement content-type="lemma"><label>Lemma A.1</label><p>An appendix lemma with no id.</p></statement>',
      '<table-wrap id="T1"><label>Key resources table</label><table><tr><td>x</td></tr></table></table-wrap>',
      '<boxed-text><label>Key points</label><p>A box whose label is words.</p></boxed-text>',
      '<statement content-type="proof"><label>Proof of Theorem 1.</label><p>A proof whose label names another.</p></statement>',
      '</body></article>'].join('\n');
    const { code, out, said } = command({ 'j.xml': xml }, ['import-jats', '@j.xml', '--emd'], 'imported.emd');
    assert.equal(code, 0, said);
    assert.match(out, /<fig #fig:F1 src=a\.png[ |]/, out);
    assert.ok(!/<fig #fig:F1[^>|]*numbered/.test(out), out);
    assert.match(out, /<fig #fig:F2[^>|]*-numbered/, out);
    assert.match(out, /<fig[^>|]*\+numbered[^>|]*src=c\.png|<fig src=c\.png[^>|]*\+numbered/, out);
    // Words before the number, and a tag in parentheses: the label holds a number, so the id numbers it, with no mark.
    assert.ok(!/<fig #fig:F3[^>|]*numbered/.test(out), `Extended Data Fig. 1 is a number:\n${out}`);
    assert.ok(!/<display-math[^>]*-numbered/.test(out), `(i) and (A.1) are numbers:\n${out}`);
    assert.match(out, /<lemma[^>|]*\+numbered/, `Lemma A.1 is a number:\n${out}`);
    // A label of words only holds no number: with an id, -numbered; with none, nothing is added.
    assert.match(out, /<table #[\w:-]*T1[^>|]*-numbered/, out);
    assert.ok(!/<aside[^>|]*\+numbered/.test(out), `"Key points" is no number:\n${out}`);
    assert.ok(!/<proof[^>|]*\+numbered/.test(out), `"Proof of Theorem 1." is no number of the proof's:\n${out}`);
  });

  check('JATS export: a statement with no number is written with its word', false, () => {
    const { code, out, said } = command({ 'd.emd': '<meta type=article>\n<title | D>\n</meta>\n\n<theorem | Every circle is round.>\n\n<lemma #lem:a | A labelled lemma.>\n' },
      ['export-jats', '@d.emd'], 'd.xml');
    assert.equal(code, 0, said);
    assert.match(out, /<label>Theorem\.<\/label>/, out);
    assert.match(out, /<label>Lemma 1\.<\/label>/, out);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`numbering-import: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `numbering-import: ${failures.length} case(s) failed`);
}
