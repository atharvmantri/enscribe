// Quarto's labelled `:::` blocks, its callouts and its passages written for one output, and a figure's body in every
// format (notes/specs/interchange.md, "The Quarto table", "The Quarto reader", "What a figure takes in"; #820, #825,
// #826). Each case imports a file of its own with Pandoc, as an author does, so it holds whatever the steps inside do.
//
//   tables        a table's block is the table it holds, labelled and captioned, a Markdown table or a LaTeX one;
//   figures       a figure's block is the figure it frames; the commonest, a code cell and its caption, is a figure
//                 holding the cell's listing; panels framed inside it are figures of its body, each with its picture;
//   no table      a table's block that holds no table keeps what it holds, and the run says its label is not kept;
//   listings      a listing's block is a figure holding its code, `type=code`, numbered among the figures;
//   callouts      a callout is an aside with its kind and its title; its heading opens no section; a labelled one is
//                 numbered; the run says the settings for its looks are not kept;
//   passages      what Quarto's web page shows is kept; a passage it does not show is left out, named at its line with
//                 the author's condition, in an included file too, and in an `.Rmd`;
//   body          a figure's blocks other than its picture are inside it, in LaTeX too.
//
// The cases that need Pandoc are skipped with none, and each is named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to `.emd`, as an author does: `{ code, emd, said }`. A picture named in `files` is written. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-quarto-blocks-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    // Written beside the source, so a picture's path is the one the author wrote.
    const target = join(dir, 'imported.emd');
    const code = run(['import', join(dir, name), '--emd', '-o', target], { stdout: out, stderr: said });
    return { code, emd: existsSync(target) ? readFileSync(target, 'utf8') : out.text, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The ids a document gives, and the targets of its references; a reference that reaches no id. */
const idsOf = (emd) => new Set([...emd.matchAll(/(?:<[\w$-]+|\|) ?#([^\s|>]+)/g)].map((m) => m[1]));
const refsOf = (emd) => [...emd.matchAll(/<ref @([^\s>|]+)/g)].map((m) => m[1]);
const unreached = (emd) => { const ids = idsOf(emd); return refsOf(emd).filter((r) => !ids.has(r)); };
/** The line of a file's text at which `words` first stand, counted from 1. */
const lineOf = (lines, words) => lines.findIndex((l) => l.includes(words)) + 1;
const PNG = 'not a picture, only a file that is there';
const BLOCK_NOT_KEPT = /A block that groups other blocks is not kept/;
const FRONT = ['---', 'title: "Blocks"', '---', ''];

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { const note = body(); passed.push(note ? `${name} (${note})` : name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('a table\'s block is its table, labelled and captioned: Markdown, LaTeX, and a caption given as an attribute', true, () => {
    const { code, emd, said } = imported({
      'tables.qmd': [...FRONT,
        '::: {#tbl-towns}', '| Town | Stops |', '|---|---|', '| Ash | 3 |', '', 'Stops by town', ':::', '',
        '::: {#tbl-night}', '\\begin{tabular}{lr}', 'Night & n \\\\ \\hline', '1 & 12 \\\\', '\\end{tabular}', '', 'Stops by night', ':::', '',
        '::: {#tbl-years tbl-cap="Counts by year"}', '| Year | n |', '|---|---|', '| 2020 | 4 |', ':::', '',
        'See @tbl-towns, @tbl-night and @tbl-years.', ''].join('\n'),
    }, 'tables.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<table #tab:towns [^>]*caption="Stops by town"/, emd);
    assert.match(emd, /<table #tab:night [^>]*caption="Stops by night"/, emd);
    assert.match(emd, /<table #tab:years [^>]*caption="Counts by year"/, emd);
    assert.ok(!/^Stops by (town|night)$/m.test(emd), `no caption is left as a paragraph:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
    assert.ok(!BLOCK_NOT_KEPT.test(said), `nothing is said of the block round a table: ${said}`);
  });

  check('a figure\'s block is its figure; one round a code cell holds the cell\'s listing; panels are figures of its body', true, () => {
    const lines = [...FRONT,
      '::: {#fig-cup}', '![](cup.png)', '', 'A cup', ':::', '',
      '::: {#fig-curve}', '```{r}', 'plot(1:10)', '```', '', 'A curve', ':::', '',
      '::: {#fig-pair}', '::: {#fig-left}', '![](left.png)', '', 'Left', ':::', '', '::: {#fig-right}', '![](right.png)', '', 'Right', ':::', '', 'Two panels', ':::', '',
      'See @fig-cup, @fig-curve, @fig-pair, @fig-left and @fig-right.', ''];
    const { code, emd, said } = imported({ 'figures.qmd': lines.join('\n'), 'cup.png': PNG, 'left.png': PNG, 'right.png': PNG }, 'figures.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<fig #fig:cup src=cup\.png[^>|]*\| A cup>/, emd);
    // The commonest case in a paper: the figure, labelled and captioned, holding the code; the cell's own line says nothing ran.
    assert.match(emd, /<fig #fig:curve>\s*<``` \.cell r \|\nplot\(1:10\)\s*```>\s*<caption \| A curve>\s*<\/fig>/, emd);
    assert.match(said, /A code cell is kept as a listing of its code and not run/, said);
    // The panels: the figure round them has no picture of its own; each picture stands once, in its panel.
    assert.match(emd, /<fig #fig:pair>\s*<fig #fig:left src=left\.png[^>|]*\| Left>\s*<fig #fig:right src=right\.png[^>|]*\| Right>\s*<caption \| Two panels>\s*<\/fig>/, emd);
    assert.equal(emd.split('left.png').length - 1, 1, `a panel's picture stands once:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
    assert.ok(!BLOCK_NOT_KEPT.test(said) && !/imported as they stand, after it/.test(said), `nothing is said of the blocks: ${said}`);
  });

  check('a table\'s block that holds no table keeps what it holds, and says its label is not kept; more than a table is said', true, () => {
    const { code, emd, said } = imported({
      'model.qmd': [...FRONT,
        '::: {#tbl-model}', '```{r}', 'knitr::kable(head(cars))', '```', '', 'The first cars', ':::', '',
        '::: {#tbl-more}', '| a | b |', '|---|---|', '| 1 | 2 |', '', 'A note under the table.', '', 'More caption', ':::', '',
        'See @tbl-model.', ''].join('\n'),
    }, 'model.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<``` \.cell r \|\nknitr::kable\(head\(cars\)\)\s*```>\s*The first cars/, emd);
    assert.ok(!idsOf(emd).has('tab:model'), `no table, so no table's label:\n${emd}`);
    assert.match(said, /holds no table/, said);
    assert.match(emd, /<table #tab:more [^>]*caption="More caption"[^]*?<\/table>\s*A note under the table\./, emd);
    assert.match(said, /blocks other than the table/, said);
  });

  check('a listing\'s block is a figure holding its code, numbered among the figures; its reference is no citation', true, () => {
    const { code, emd, said } = imported({
      'listings.qmd': [...FRONT,
        '::: {#lst-hello}', '```python', 'print("hello")', '```', '', 'A greeting', ':::', '',
        '::: {#lst-sum}', '```{.python lst-cap="A sum"}', 'x = 1 + 2', '```', ':::', '',
        'See @lst-hello and @lst-sum.', ''].join('\n'),
    }, 'listings.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<fig #fig:hello type=code>\s*<?```\s?python\s*\|?\s*print\("hello"\)\s*```>?\s*<caption \| A greeting>\s*<\/fig>/, emd);
    assert.match(emd, /<fig #fig:sum type=code>\s*<?```\s?python\s*\|?\s*x = 1 \+ 2\s*```>?\s*<caption \| A sum>\s*<\/fig>/, emd);
    assert.ok(!/<cite/.test(emd), `a reference to a listing is no citation:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
    assert.ok(!BLOCK_NOT_KEPT.test(said), said);
  });

  check('a callout is an aside with its kind and its title; a labelled one is numbered; its looks are said', true, () => {
    const { code, emd, said } = imported({
      'callouts.qmd': [...FRONT,
        '::: {.callout-note}', '## Mind the step', '', 'The stairs are steep.', ':::', '',
        '::: {.callout-important #imp-heads title="Heads up"}', 'Read this first.', ':::', '',
        '::: {.callout-warning}', 'No title here.', ':::', '',
        '::: {.callout-tip collapse="true" icon=false}', '## Folded', '', 'A folded tip.', ':::', '',
        '::: {.callout-caution}', 'Mind the gap.', ':::', '',
        '# After', '', 'See @imp-heads.', ''].join('\n'),
    }, 'callouts.qmd');
    assert.equal(code, 0, said);
    const asides = [...emd.matchAll(/<aside\b([^>|]*)[>|]([^]*?)(?=<aside\b|<section|$)/g)].map((m) => m[1].trim());
    assert.equal(asides.length, 5, `five asides:\n${emd}`);
    const titled = (head, words) => new RegExp(`${head}[^>|]*title="${words}"|${head}[^>|]*>\\s*<title \\| ${words}>`);
    assert.match(emd, titled('<aside type=note', 'Mind the step'), emd);
    assert.match(emd, /<aside #box:heads [^>|]*type=callout/, emd);
    assert.match(emd, titled('<aside #box:heads', 'Heads up'), emd);
    // A labelled box is numbered, as Quarto numbers a labelled callout: the document numbers every box with a label.
    assert.match(emd, /<config [^>]*number-boxes=labeled/, emd);
    assert.match(emd, /<aside type=warning( |>|\|)/, emd);
    assert.ok(!/<aside type=warning[^>|]*title/.test(emd) && !/Warning/.test(emd), `no title the author did not write:\n${emd}`);
    assert.match(emd, /<aside type=caution/, emd);
    // A heading in a callout opens no section of the document: the one section is the author's.
    assert.equal([...emd.matchAll(/<(?:sub-)*section\b/g)].length, 1, emd);
    assert.deepEqual(unreached(emd), [], emd);
    assert.match(said, /A callout's settings for its looks/, said);
    assert.ok(!BLOCK_NOT_KEPT.test(said), said);
  });

  check('what Quarto\'s web page shows is kept; each passage it does not show is named at its line, with its condition', true, () => {
    const lines = ['---', 'title: "Passages"', 'draft: true', '---', '',
      '::: {.content-visible when-format="html"}', 'Web words.', ':::', '',
      '::: {.content-visible when-format="html:js"}', 'Script words.', ':::', '',
      '::: {.content-hidden unless-format="html"}', 'Unless words.', ':::', '',
      '::: {.content-visible when-meta="draft"}', 'Draft words.', ':::', '',
      '::: {.content-visible when-format="pdf"}', 'Print words.', ':::', '',
      '::: {.content-visible when-format="html5"}', 'Five words.', ':::', '',
      '::: {.content-hidden when-meta="draft"}', 'Final words.', ':::', '',
      '::: {.content-visible when-profile="book"}', 'Profile words.', ':::', '',
      'A [web span]{.content-visible when-format="html"} and [print span]{.content-visible when-format="pdf"} here.', '',
      '```{.python .content-visible when-format="pdf"}', 'print("pdf")', '```', ''];
    const { code, emd, said } = imported({ 'passages.qmd': lines.join('\n') }, 'passages.qmd');
    assert.equal(code, 0, said);
    for (const kept of ['Web words.', 'Script words.', 'Unless words.', 'Draft words.', 'web span']) assert.ok(emd.includes(kept), `${kept} is kept:\n${emd}`);
    for (const left of ['Print words', 'Five words', 'Final words', 'Profile words', 'print span', 'print("pdf")']) assert.ok(!emd.includes(left), `${left} is left out:\n${emd}`);
    const pdf = [lineOf(lines, 'Print words') - 1, lineOf(lines, '[print span]'), lineOf(lines, 'print("pdf")') - 1];
    assert.ok(said.includes(`A passage written for another output is left out: \`.content-visible when-format="pdf"\` (3 times, lines ${pdf.join(', ')}).`), said);
    assert.ok(said.includes(`\`.content-visible when-format="html5"\` (line ${lineOf(lines, 'Five words') - 1})`), said);
    assert.ok(said.includes(`\`.content-hidden when-meta="draft"\` (line ${lineOf(lines, 'Final words') - 1})`), said);
    assert.ok(said.includes(`\`.content-visible when-profile="book"\` (line ${lineOf(lines, 'Profile words') - 1})`), said);
    assert.ok(!BLOCK_NOT_KEPT.test(said) && !/An inline span is not kept/.test(said), `nothing is said of a passage kept: ${said}`);
  });

  check('a passage in a file pasted in by include is named at its line in that file', true, () => {
    const part = ['Part words.', '', '::: {.content-visible when-format="pdf"}', 'Part print.', ':::', ''];
    const { code, emd, said } = imported({
      'main.qmd': [...FRONT, 'Before.', '', '{{< include _part.qmd >}}', '', 'After.', ''].join('\n'),
      '_part.qmd': part.join('\n'),
    }, 'main.qmd');
    assert.equal(code, 0, said);
    assert.ok(emd.includes('Part words.') && !emd.includes('Part print.'), emd);
    assert.ok(said.includes(`\`.content-visible when-format="pdf"\` (_part.qmd, line ${lineOf(part, 'when-format')})`), said);
  });

  check('an .Rmd is read as Quarto reads it: the same passages are left out', true, () => {
    const lines = [...FRONT, '::: {.content-visible when-format="pdf"}', 'Print only.', ':::', '', 'Kept.', ''];
    const { code, emd, said } = imported({ 'p.Rmd': lines.join('\n') }, 'p.Rmd');
    assert.equal(code, 0, said);
    assert.ok(emd.includes('Kept.') && !emd.includes('Print only.'), emd);
    assert.ok(said.includes(`(line ${lineOf(lines, 'when-format')})`), said);
  });

  check('a LaTeX figure holds its table or its code, and the figure round panels has no picture of its own', true, () => {
    const { code, emd, said } = imported({
      'paper.tex': ['\\documentclass{article}', '\\usepackage{subcaption}', '\\begin{document}',
        '\\begin{figure}', '\\centering', '\\begin{tabular}{lr}', 'A & 1 \\\\', '\\end{tabular}', '\\caption{A table in a figure.}\\label{fig:tab}', '\\end{figure}', '',
        '\\begin{figure}', '\\begin{verbatim}', 'x = 1', '\\end{verbatim}', '\\caption{Code in a figure.}\\label{fig:code}', '\\end{figure}', '',
        '\\begin{figure}', '\\begin{subfigure}{0.4\\textwidth}\\includegraphics{left.png}\\caption{Left}\\label{fig:left}\\end{subfigure}',
        '\\begin{subfigure}{0.4\\textwidth}\\includegraphics{right.png}\\caption{Right}\\label{fig:right}\\end{subfigure}',
        '\\caption{Two panels}\\label{fig:pair}', '\\end{figure}', '',
        'See \\ref{fig:tab}, \\ref{fig:code}, \\ref{fig:pair} and \\ref{fig:left}.', '\\end{document}', ''].join('\n'),
      'left.png': PNG, 'right.png': PNG,
    }, 'paper.tex');
    assert.equal(code, 0, said);
    assert.match(emd, /<fig #fig:tab>\s*<table\b[^]*?<\/table>\s*<caption \| A table in a figure\.>\s*<\/fig>/, emd);
    assert.match(emd, /<fig #fig:code>\s*<?```[^]*?x = 1\s*```>?\s*<caption \| Code in a figure\.>\s*<\/fig>/, emd);
    assert.match(emd, /<fig #fig:pair>\s*<fig #fig:left src=left\.png[^]*?<fig #fig:right src=right\.png[^]*?<caption \| Two panels>\s*<\/fig>/, emd);
    assert.equal(emd.split('left.png').length - 1, 1, `a panel's picture stands once:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
    assert.ok(!/imported as they stand, after it/.test(said), said);
  });

  check('a caption attribute beside a caption paragraph is said; the block\'s caption wins over a table\'s own; a reference into a passage left out is said', true, () => {
    const lines = [...FRONT,
      '::: {#fig-both fig-cap="Attribute caption words"}', '![](cup.png)', '', 'Paragraph caption.', ':::', '',
      '::: {#tbl-two}', '| a | b |', '|---|---|', '| 1 | 2 |', '', ': Inner caption', '', 'Outer caption.', ':::', '',
      '::: {.content-visible when-format="pdf"}', '![Print cup](cup.png){#fig-print}', ':::', '',
      '## Kept heading {.content-hidden}', '', 'A [gone]{.content-hidden} word.', '',
      'See @fig-both, @tbl-two and @fig-print again.', ''];
    const { code, emd, said } = imported({ 'review.qmd': lines.join('\n'), 'cup.png': PNG }, 'review.qmd');
    assert.equal(code, 0, said);
    // The attribute is no caption here: it stays the figure's, and the figure's row says its attributes are not kept.
    assert.match(emd, /<fig #fig:both src=cup\.png[^>|]*\| Paragraph caption\.>/, emd);
    assert.match(said, /A figure's classes, and its image's title, `height` and other attributes, and a width that is not a share of the column, a length or a share of the line, are not kept\./, said);
    // The block's caption wins, as in Quarto; the table's own stands after it, and is said.
    assert.match(emd, /<table #tab:two [^>]*caption="Outer caption\."[^]*?<\/table>\s*Inner caption/, emd);
    assert.match(said, /blocks other than the table/, said);
    // A reference to what a passage left out held finds no target, and the run says so.
    assert.match(said, /The id of what a passage left out holds \(`#fig:print`\) is not kept/, said);
    // A heading's `.content-hidden` is no passage (Quarto hides none), so the span's line is still found.
    assert.ok(emd.includes('Kept heading') && !emd.includes('gone'), emd);
    assert.ok(said.includes(`\`.content-hidden\` (line ${lineOf(lines, '[gone]')})`), said);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`quarto-blocks: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `quarto-blocks: ${failures.length} case(s) failed`);
}
