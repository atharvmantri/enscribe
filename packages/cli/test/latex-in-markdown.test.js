// LaTeX written in a Quarto, R Markdown or Markdown file (notes/specs/interchange.md, "LaTeX written in Markdown";
// #741). Each case imports a file of its own with Pandoc, as an author does, so it holds whatever the steps inside do.
//
//   bookdown      R Markdown's own equation numbers: a display's `(\#eq:…)` is its id, and `\@ref(eq:…)` prints its
//                 number in parentheses. Held as they are before LaTeX in Markdown is read (reply 39): they must not
//                 get worse; and each label of an aligned display now reaches it;
//   read          a piece of LaTeX comes in as from a `.tex`: bold words, a quotation, a table with its caption and its
//                 restated box, `\appendix`, a display with its label, a theorem the header defines; no marker;
//   labels        a label written in LaTeX is renamed as the LaTeX table renames one, unless the document's own map knows
//                 its prefix; every reference, written in LaTeX or in Markdown, reaches its target;
//   the run       what a piece holds is said as from a `.tex`, at the author's lines; the header is said once;
//   unread        a piece Pandoc cannot read stays a marker, and stops nothing.
//
// The cases that need Pandoc are skipped with none, and each is named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to `.emd`, as an author does: `{ code, emd, said }`. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-latex-in-markdown-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    const code = run(['import', join(dir, name), '--emd'], { stdout: out, stderr: said });
    return { code, emd: out.text, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { const note = body(); passed.push(note ? `${name} (${note})` : name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('R Markdown: a display\'s (\\#eq:…) is its id, and \\@ref(eq:…) prints its number in parentheses', true, () => {
    const { code, emd, said } = imported({
      'eq.Rmd': [
        '---', 'title: "Cooling"', 'output: bookdown::pdf_document2', '---', '', '# Model', '',
        '\\begin{equation}', 'T(t) = T_0 e^{-kt}', '(\\#eq:cooling)', '\\end{equation}', '',
        'Inline \\begin{equation}a = b (\\#eq:mid)\\end{equation} here.', '',
        'By Equation \\@ref(eq:cooling), and (\\@ref(eq:mid)).', '',
      ].join('\n'),
    }, 'eq.Rmd');
    assert.equal(code, 0, said);
    const displays = [...emd.matchAll(/<display-math([^>]*)>([^]*?)<\/display-math>/g)].map((m) => [m[1].trim(), m[2].trim()]);
    assert.deepEqual(displays, [['#eqn:cooling', 'T(t) = T_0 e^{-kt}'], ['#eqn:mid', 'a = b']], emd);
    assert.match(emd, /By Equation \(<xref @eqn:cooling format=number>\), and \(\(<xref @eqn:mid format=number>\)\)\./);
    assert.ok(!/\?\?import|\(\\#eq/.test(emd), `no mark and no label left as typed:\n${emd}`);
    assert.ok(!/[Rr]aw|LaTeX/.test(said), `the run says nothing of the LaTeX: ${said}`);
  });

  /** The ids a document gives, and the targets of its references. */
  const idsOf = (emd) => new Set([...emd.matchAll(/(?:<[\w$-]+|\|) ?#([^\s|>]+)/g)].map((m) => m[1]));
  const xrefsOf = (emd) => [...emd.matchAll(/<xref @([^\s>|]+)/g)].map((m) => m[1]);
  const reached = (emd) => { const ids = idsOf(emd); return xrefsOf(emd).filter((r) => !ids.has(r)); };

  check('Quarto: what LaTeX pieces hold comes in, with their labels, and the run names the author\'s lines', true, () => {
    const { code, emd, said } = imported({
      'paper.qmd': [
        '---', 'title: "Stops"', '---', '',
        'Words \\textbf{bold \\foo{x}} here, and \\vspace{1em} more.', '',
        '\\begin{table}', '\\caption{Stops by night.}\\label{tab:stops}', '\\resizebox{\\textwidth}{!}{%', '\\begin{tabular}{lr}', 'Night & n \\\\ \\hline', '1 & 12 \\\\', '\\end{tabular}}', '\\end{table}', '',
        '\\begin{table}', '\\caption{Raw.}\\label{tbl-raw}', '\\begin{tabular}{lr}', 'A & b \\\\ \\hline', '1 & 2 \\\\', '\\end{tabular}', '\\end{table}', '',
        '| A | b |', '|---|---|', '| 1 | 2 |', '', ': Markdown. {#tbl-md}', '',
        '\\begin{quote}', 'Quoted words.', '\\end{quote}', '',
        'See Table \\ref{tab:stops}, \\ref{tbl-raw}, @tbl-raw, \\ref{tbl-md} and @tbl-md.', '',
        '\\begin{tikzpicture}', '\\draw (0,0) -- (1,1);', '\\end{tikzpicture}', '',
        '\\appendix', '', '# Notes', '', 'Appendix words.', '',
      ].join('\n'),
    }, 'paper.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/<lost|\?\?import/.test(emd), `no marker:\n${emd}`);
    assert.match(emd, /Words <b \| bold> here, and +more\./);
    assert.match(emd, /<blockquote[^]*Quoted words\./);
    assert.match(emd, /<table #tab:stops[^>]*caption="Stops by night\."[^>]*>\nNight,n\n1,12\n<\/table>/);
    assert.match(emd, /<table #tab:raw[^>]*caption=Raw\./);
    assert.match(emd, /<table #tab:md[^>]*caption=Markdown\./);
    assert.deepEqual(reached(emd), [], `every reference reaches its target:\n${emd}`);
    assert.equal(xrefsOf(emd).length, 5);
    assert.match(emd, /<book-part #notes type=appendix \| Notes>\n\nAppendix words\./);
    assert.match(said, /left out, with all it holds: `\\foo\{x\}` \(line 5\)/);
    assert.match(said, /`\\vspace\{1em\}` \(line 5\)/);
    assert.match(said, /How LaTeX sets a table or a picture on the paper[^:]*: `\\resizebox`\./);
    assert.match(said, /A comment is not kept \(line 9\)/);
    // A drawing the LaTeX import does not read is said, at its line, as of a `.tex`.
    assert.match(said, /`\\begin\{tikzpicture\}[^`]*` \(line 36\)/);
    assert.ok(!/Raw content/.test(said), said);
  });

  check('R Markdown: each label of an aligned display reaches it; the header defines a theorem, and is said once', true, () => {
    const { code, emd, said } = imported({
      'report.Rmd': [
        '---', 'title: "Report"', 'output: bookdown::pdf_document2', 'header-includes:', '  - \\usepackage{booktabs}', '  - \\newtheorem{theorem}{Theorem}', '---', '',
        '\\begin{align}', 'x &= 1 (\\#eq:first) \\\\', 'y &= 2 (\\#eq:second)', '\\end{align}', '',
        '\\begin{theorem}\\label{thm:sum}', 'All is well.', '\\end{theorem}', '',
        '\\begin{tabular}{lr}', 'A & b \\\\', '\\end{tabular}', '',
        'By \\@ref(eq:first), \\@ref(eq:second) and Theorem \\ref{thm:sum}.', '',
      ].join('\n'),
    }, 'report.Rmd');
    assert.equal(code, 0, said);
    assert.ok(!/<lost|\?\?import|\(\\#eq/.test(emd), `no marker and no label as typed:\n${emd}`);
    assert.deepEqual(reached(emd), [], `every reference reaches its target:\n${emd}`);
    assert.equal(xrefsOf(emd).length, 3);
    assert.match(emd, /<theorem #thm:sum[^]*All is well\./);
    assert.ok((said.match(/booktabs/g) ?? []).length <= 1, `the header is said once: ${said}`);
  });

  check('Markdown: a display\'s \\label and \\appendix are read; a piece Pandoc cannot read stays a marker', true, () => {
    const { code, emd, said } = imported({
      'notes.md': [
        '# Start', '',
        '\\begin{equation}\\label{eq:a}', 'a = b', '\\end{equation}', '',
        'By Equation \\ref{eq:a}.', '',
        '```{=latex}', '\\begin{itemize}', '\\item never ended', '```', '',
        '\\appendix', '', '# More', '', 'Words.', '',
      ].join('\n'),
    }, 'notes.md');
    assert.equal(code, 0, said);
    assert.match(emd, /<display-math #eqn:a>\s*a = b\s*<\/display-math>/);
    assert.deepEqual(reached(emd), [], emd);
    assert.equal((emd.match(/<lost what=RawBlock\(latex\)/g) ?? []).length, 1, `the piece Pandoc cannot read is a marker:\n${emd}`);
    assert.match(emd, /<book-part #more type=appendix \| More>\n\nWords\./);
  });

  // What the review found (2026-12-17).
  check('a piece the reader makes metadata of joins the document\'s metadata, or stays a marker where the document has it', true, () => {
    const one = imported({ 'a.qmd': ['---', 'title: "Cups"', '---', '', '\\begin{abstract}', 'We study the cooling of cups.', '\\end{abstract}', '', 'Words.', ''].join('\n') }, 'a.qmd');
    assert.match(one.emd, /<abstract[^]*We study the cooling of cups\./, one.emd);
    const two = imported({ 'b.qmd': ['---', 'title: "Cups"', 'abstract: "Ours."', '---', '', '\\begin{abstract}', 'Theirs.', '\\end{abstract}', '', 'Words.', ''].join('\n') }, 'b.qmd');
    assert.equal((two.emd.match(/<lost what=RawBlock\(tex\)/g) ?? []).length, 1, `the second abstract is a marker:\n${two.emd}`);
    assert.match(two.said, /Raw content written for one output format is not imported/);
  });

  check('R Markdown: a piece that holds an expression knitr runs stays a marker', true, () => {
    const { emd, said } = imported({ 'r.Rmd': ['---', 'title: "R"', '---', '', '\\begin{tabular}{ll}', 'Size & `r n` \\\\', '\\end{tabular}', '', 'The count is \\textbf{`r n`} cases.', ''].join('\n') }, 'r.Rmd');
    assert.equal((emd.match(/<lost what=Raw/g) ?? []).length, 2, emd);
    assert.ok(!/‘r n‘/.test(emd), `no expression turned to words: ${emd}`);
    assert.match(said, /Raw content written for one output format is not imported/);
  });

  check('a file a piece reads in is restated as from a .tex, and named at its own lines', true, () => {
    const { emd, said } = imported({
      'paper.qmd': ['---', 'title: "In"', '---', '', 'Before.', '', '\\input{part}', '', 'See Table \\ref{tab:res}.', ''].join('\n'),
      'part.tex': ['\\vspace{1em}', '\\begin{table}', '\\caption{Results.}\\label{tab:res}', '\\resizebox{\\textwidth}{!}{\\begin{tabular}{lr}', 'A & 1 \\\\', '\\end{tabular}}', '\\end{table}', ''].join('\n'),
    }, 'paper.qmd');
    assert.match(emd, /<table #tab:res[^>]*caption=Results\./, emd);
    assert.deepEqual(reached(emd), [], emd);
    assert.match(said, /`\\vspace\{1em\}` \(part\.tex, line 1\)/);
    assert.match(said, /How LaTeX sets a table or a picture[^:]*: `\\resizebox`\./);
  });

  check('the header gives its definitions only: no setting of it is said for each piece', true, () => {
    const { emd, said } = imported({
      'h.qmd': ['---', 'title: "H"', 'header-includes: |', '  \\usepackage{booktabs}', '  \\setlength{\\parindent}{0pt}', '  \\newtheorem{lemma}{Lemma}', '---', '',
        'A \\textbf{one}, \\textbf{two} and \\textbf{three}.', '', '\\begin{lemma}\\label{lem:a}', 'Small.', '\\end{lemma}', ''].join('\n'),
    }, 'h.qmd');
    assert.ok(!/setlength|booktabs\.sty|\(\d+ times/.test(said), `the header's settings are not said for each piece: ${said}`);
    assert.match(emd, /<lemma #lem:a[^]*Small\./, emd);
  });

  check('a line is named only where the file tells it; a command written once is said once', true, () => {
    const { said } = imported({ 'l.qmd': ['---', 'title: "L"', '---', '', 'Write `\\newpage` to begin a page.', '', 'One \\zap{c} here.', '', '\\newpage', ''].join('\n') }, 'l.qmd');
    assert.match(said, /`\\zap\{c\}` \(line 7\)/);
    assert.ok(!/\(2 times/.test(said), `said once: ${said}`);
    assert.ok(!/`\\newpage` \(line 5\)/.test(said), `not at the line of the inline code: ${said}`);
  });

  // A note's words written apart from its mark, in LaTeX written in a Quarto file (#766): each LaTeX piece is read by
  // Pandoc on its own, so words in a piece with no mark are dropped, and the run names them at the file's lines.
  check('Quarto: the words of a note Pandoc drops in a LaTeX piece are said, at the file\'s lines', true, () => {
    const { code, said } = imported({
      'notes.qmd': ['---', 'title: Notes', '---', '', 'Text.', '', '\\begin{tabular}{lr}', 'Small\\footnotemark & 1 \\\\', 'Large\\footnotemark & 2 \\\\',
        '\\end{tabular}', '\\footnotetext{Words one.}', '\\footnotetext{Words two.}', '', 'After.', ''].join('\n'),
    }, 'notes.qmd');
    assert.equal(code, 0, said);
    assert.match(said, /The words of a note written apart from its mark \(`\\footnotetext`\) are not kept, where Pandoc gives them no mark or gives their mark later words \(2 times, lines 11, 12\)\./, said);
  });

  check('Markdown: one label in LaTeX and in the document\'s own markup is said', true, () => {
    const { emd, said } = imported({ 'd.md': ['# Results', '', '\\begin{table}', '\\caption{T.}\\label{results}', '\\begin{tabular}{l}', 'a \\\\', '\\end{tabular}', '\\end{table}', '', 'Read [the section](#results).', ''].join('\n') }, 'd.md');
    assert.match(said, /The label results is given in LaTeX and in the document's own markup/, said);
    assert.ok(emd.length > 0);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`latex-in-markdown: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `latex-in-markdown: ${failures.length} case(s) failed`);
}
