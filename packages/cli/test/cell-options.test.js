// A cell labelled by its own options (notes/specs/interchange.md, "The Quarto table", "A cell labelled by its own
// options", "Code cells", and "The R Markdown table"; #740, reply 45). Each case imports a file of its own with Pandoc,
// as an author does.
//
//   framed        a figure's cell (`#| label: fig-…`, `#| fig-cap:`) comes in exactly as the same cell in a labelled
//                 block does: the figure holding its listing, labelled and captioned; its other options stay;
//   header        a label in the cell's header counts, and so does an option line in another language's comment mark;
//   table         a table's cell keeps its listing as it is, and says its label is not kept;
//   caption only  a cell with a caption and no figure's label is not changed;
//   R Markdown    a chunk's `fig.cap` and label in its option lines make bookdown's figure, the option line winning
//                 over the header, as knitr reads them.
//
// The cases that need Pandoc are skipped with none, and each is named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to `.emd`, written beside the source, as an author does: `{ code, emd, said }`. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-cell-options-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    const target = join(dir, 'imported.emd');
    const code = run(['import', join(dir, name), '--emd', '-o', target], { stdout: out, stderr: said });
    return { code, emd: existsSync(target) ? readFileSync(target, 'utf8') : out.text, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The ids a document gives, and the references that reach none. */
const idsOf = (emd) => new Set([...emd.matchAll(/(?:<[\w$-]+|\|) ?#([^\s|>]+)/g)].map((m) => m[1]));
const unreached = (emd) => { const ids = idsOf(emd); return [...emd.matchAll(/<xref @([^\s>|]+)/g)].map((m) => m[1]).filter((r) => !ids.has(r)); };
/** The body of an import: what follows its `<config>`. */
const body = (emd) => emd.slice(emd.indexOf('/>', emd.indexOf('<config')) + 2).trim();
const FRONT = ['---', 'title: "Cells"', '---', ''];
const NOT_RUN = /A code cell is kept as a listing of its code and not run/;

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body_) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { const note = body_(); passed.push(note ? `${name} (${note})` : name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('a figure\'s cell comes in exactly as the same cell in a labelled block does', true, () => {
    const byOptions = imported({ 'a.qmd': [...FRONT,
      '```{python}', '#| label: fig-curve', '#| fig-cap: "How fast a cup cools."', '#| echo: false', 'plot(cooling)', '```', '',
      'See @fig-curve.', ''].join('\n') }, 'a.qmd');
    const framed = imported({ 'b.qmd': [...FRONT,
      '::: {#fig-curve}', '```{python}', '#| echo: false', 'plot(cooling)', '```', '', 'How fast a cup cools.', ':::', '',
      'See @fig-curve.', ''].join('\n') }, 'b.qmd');
    assert.equal(byOptions.code, 0, byOptions.said);
    assert.equal(body(byOptions.emd), body(framed.emd), `the same figure, however it is written:\n${byOptions.emd}\n---\n${framed.emd}`);
    assert.match(byOptions.emd, /<fig #fig:curve>\s*<``` \.cell python \|\n#\| echo: false\s*plot\(cooling\)\s*```>\s*<caption \| How fast a cup cools\.>\s*<\/fig>/, byOptions.emd);
    assert.deepEqual(unreached(byOptions.emd), [], byOptions.emd);
    assert.match(byOptions.said, NOT_RUN, byOptions.said);
  });

  check('a label in the cell\'s header counts; so does an option line in another language\'s comment mark', true, () => {
    const { code, emd, said } = imported({ 'c.qmd': [...FRONT,
      '```{r fig-header}', '#| fig-cap: "From the header\'s label."', 'plot(1)', '```', '',
      '```{ojs}', '//| label: fig-observed', '//| fig-cap: "Observed."', 'Plot.dot(data).plot()', '```', '',
      'See @fig-header and @fig-observed.', ''].join('\n') }, 'c.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<fig #fig:header>\s*<``` \.cell r[^]*?plot\(1\)\s*```>\s*<caption \| From the header's label\.>\s*<\/fig>/, emd);
    assert.match(emd, /<fig #fig:observed>\s*<``` \.cell ojs \|\nPlot\.dot\(data\)\.plot\(\)\s*```>\s*<caption \| Observed\.>\s*<\/fig>/, emd);
    assert.ok(!/fig-cap|label: fig/.test(emd), `the options read leave the listing:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
  });

  check('a table\'s cell keeps its listing as it is, and says its label is not kept', true, () => {
    const { code, emd, said } = imported({ 'd.qmd': [...FRONT,
      '```{r}', '#| label: tbl-cars', '#| tbl-cap: "The first cars."', 'knitr::kable(head(cars))', '```', '',
      'See @tbl-cars.', ''].join('\n') }, 'd.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<``` \.cell r \|\n#\| label: tbl-cars\s*#\| tbl-cap: "The first cars\."\s*knitr::kable\(head\(cars\)\)\s*```>/, emd);
    assert.ok(!idsOf(emd).has('tab:cars'), emd);
    assert.match(said, /A table's cell[^.]*label/, said);
    assert.match(said, NOT_RUN, said);
  });

  check('a cell with a caption and no figure\'s label is not changed', true, () => {
    const { code, emd, said } = imported({ 'e.qmd': [...FRONT, '```{python}', '#| fig-cap: "No label."', 'plot(1)', '```', ''].join('\n') }, 'e.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<``` \.cell python \|\n#\| fig-cap: "No label\."\s*plot\(1\)\s*```>/, emd);
    assert.ok(!/<fig\b/.test(emd), emd);
  });

  check('R Markdown: a chunk\'s fig.cap and label in its option lines make bookdown\'s figure, the option line winning', true, () => {
    const { code, emd, said } = imported({ 'f.Rmd': [...FRONT,
      '```{r}', '#| label: two', '#| fig.cap: "From the lines."', 'plot(2)', '```', '',
      '```{r three, fig.cap="From the header."}', '#| fig.cap: "The line wins."', 'plot(3)', '```', '',
      'See Figure \\@ref(fig:two) and \\@ref(fig:three).', ''].join('\n') }, 'f.Rmd');
    assert.equal(code, 0, said);
    const captioned = (id, words) => new RegExp(`<fig #${id}\\b[^>]*caption="${words}"|<fig #${id}\\b[^]*?<caption \\| ${words}>`);
    assert.match(emd, captioned('fig:two', 'From the lines\\.'), emd);
    assert.match(emd, captioned('fig:three', 'The line wins\\.'), emd);
    assert.ok(!/#\| (label|fig\.cap)/.test(emd), `the options read leave the listing:\n${emd}`);
    assert.deepEqual(unreached(emd), [], emd);
  });

  check('what the review found: R Markdown\'s fig- chunk is one figure; a caption not read stays; a lost header label stays; dash and dot are one option', true, () => {
    const rmd = imported({ 'g.Rmd': [...FRONT,
      '```{r fig-y, fig.cap="Header words."}', 'plot(1)', '```', '',
      '```{r}', '#| label: four', '#| fig-cap: "Dash only."', 'plot(4)', '```', '',
      '```{r fig-nocap}', 'plot(5)', '```', '',
      'See \\@ref(fig:fig-y) and \\@ref(fig:four).', ''].join('\n') }, 'g.Rmd');
    assert.equal(rmd.code, 0, rmd.said);
    // A fig- label with a caption makes a figure in an .Rmd too, as Quarto renders one (#838); one with no caption stays a
    // listing, as bookdown reads it (reply 60): one figure each, none inside another.
    assert.equal([...rmd.emd.matchAll(/<fig\b/g)].length, 2, `one figure each, none inside another, none for a fig- label alone:\n${rmd.emd}`);
    // The caption after the listing, as every figure with a body has it (#828: the chunk's caption read as Markdown). A
    // chunk named fig-y with bookdown's caption is Quarto's figure, fig:y, and bookdown's \@ref(fig:fig-y) reaches it.
    assert.match(rmd.emd, /<fig #fig:y>[^]*?```>\s*<caption \| Header words\.>\s*<\/fig>/, rmd.emd);
    assert.match(rmd.emd, /<``` \.cell r options=fig-nocap \|\s*plot\(5\)/, rmd.emd);
    assert.match(rmd.emd, /<xref @fig:y\b/, `bookdown's reference reaches the figure: ${rmd.emd}`);
    assert.match(rmd.emd, /<fig #fig:four>[^]*?```>\s*<caption \| Dash only\.>\s*<\/fig>/, rmd.emd);
    assert.ok(!/-numbered/.test(rmd.emd), rmd.emd);
    assert.deepEqual(unreached(rmd.emd), [], rmd.emd);
    const qmd = imported({ 'h.qmd': [...FRONT,
      '```{r}', '#| label: fig-panels', '#| fig-cap:', '#|   - "First panel words."', '#|   - "Second panel words."', 'plot(1)', '```', '',
      '```{r}', '#| label: fig-remark', '#| # a remark the author keeps', '#| fig-cap: "Remarked."', 'plot(2)', '```', '',
      '```{r fig-hdr}', '#| label: fig-line', 'plot(3)', '```', '',
      '```{r fig-knitr, fig.cap="Knitr header words.", echo=FALSE}', 'plot(4)', '```', ''].join('\n') }, 'h.qmd');
    assert.equal(qmd.code, 0, qmd.said);
    // A caption given as a list is not read: its lines stay in the listing, and nothing of them is lost.
    assert.match(qmd.emd, /<fig #fig:panels>[^]*?#\| fig-cap:\s*#\|\s+- "First panel words\."\s*#\|\s+- "Second panel words\."/, qmd.emd);
    // A YAML comment among the options is no option's, and stays.
    assert.match(qmd.emd, /<fig #fig:remark>[^]*?#\| # a remark the author keeps[^]*?<caption \| Remarked\.>/, qmd.emd);
    // A label in both places: the line's wins, as knitr reads them; the header's stays, as written.
    assert.match(qmd.emd, /<fig #fig:line>\s*<``` \.cell r options=fig-hdr/, qmd.emd);
    // knitr's `fig.cap` in the header is the caption, as `fig-cap` is.
    assert.match(qmd.emd, /<fig #fig:knitr>[^]*?<caption \| Knitr header words\.>/, qmd.emd);
  });

  // A caption written as R code (ruled 2026-12-22, reply 61, #883): the chunk is a figure, numbered, with no caption, the
  // code kept where it is written; the run says so once for each chunk, naming it by its label and the line its caption is
  // written on (a chunk with no label by its line alone). A chunk that shows no picture is no figure, and has no such line
  // (Ariel's addition to reply 61). The same text in a `.qmd` is read as before (the report of #883 says what Quarto does).
  const computed = [...FRONT,
    '```{r four, fig.cap=paste("Computed", "caption")}', 'plot(4)', '```', '',
    '```{r}', '#| label: fig-three', '#| fig-cap: !expr paste("Computed", n)', 'plot(3)', '```', '',
    '```{r fig.cap=paste("No", "label")}', 'plot(0)', '```', '',
    '```{r ev, fig.cap=paste("Not", "drawn"), eval=F}', 'plot(9)', '```', '',
    '```{r}', '#| label: fig-shy', '#| fig-cap: !expr paste("Not", "shown")', '#| fig-show: hide', 'plot(8)', '```', '',
    'See Figures \\@ref(fig:four), @fig-three and \\@ref(fig:fig-three).', ''].join('\n');
  const LINE = 'A caption written as R code is not run, so its figure has a number and no caption';
  check('R Markdown: a caption written as R code gives a figure with its number and no caption, and the run names the chunk and its line', true, () => {
    const { code, emd, said } = imported({ 'c.Rmd': computed }, 'c.Rmd');
    assert.equal(code, 0, said);
    assert.match(said, new RegExp(`${LINE}: \`four\` \\(line 5\\)\\.`), said);
    assert.match(said, new RegExp(`${LINE}: \`fig-three\` \\(line 11\\)\\.`), said);
    assert.match(said, new RegExp(`${LINE} \\(line 15\\)\\.`), said);
    assert.ok(!/`ev`|`fig-shy`/.test(said), `a chunk that shows no picture has no such line: ${said}`);
    assert.deepEqual([...emd.matchAll(/<fig #([^\s>]+)/g)].map((m) => m[1]), ['fig:four', 'fig:three', 'fig:unnamed-chunk-1'], `three figures, in order: ${emd}`);
    assert.match(emd, /<fig #fig:four>\s*<``` \.cell r options='four, fig\.cap=paste\("Computed", "caption"\)' \|/, `the header's code stays among the kept options: ${emd}`);
    assert.match(emd, /<fig #fig:three>[^]*?#\| fig-cap: !expr paste\("Computed", n\)/, `the option line's code stays in the listing: ${emd}`);
    assert.ok(!/Computed caption|No label/.test(emd), `no caption words are made up: ${emd}`);
    assert.match(emd, /<``` \.cell r options='ev, fig\.cap=paste\("Not", "drawn"\), eval=F' \|/, emd);
    assert.deepEqual(unreached(emd), [], emd);
  });
  // Found while building: option lines written as one YAML map in braces give the caption no line of its own; the chunk is
  // named by its label alone, and the import goes on.
  check('R Markdown: a caption written as R code in option lines that are one map in braces is said with no line', true, () => {
    const { code, emd, said } = imported({ 'm.Rmd': [...FRONT, '```{r}', '#| {label: fig-flow, fig-cap: !expr cap}', 'plot(1)', '```', ''].join('\n') }, 'm.Rmd');
    assert.equal(code, 0, said);
    assert.match(said, new RegExp(`${LINE}: \`fig-flow\`\\.`), said);
    assert.match(emd, /<fig #fig:flow>/, emd);
  });
  // The same text in a `.qmd` (ruled 2026-12-22, reply 62, #888): the fig- cell whose caption is R code is said as in an
  // `.Rmd`, and the fig- cell that shows no picture stays a listing, as Quarto makes no figure of it. A cell with a caption
  // and no fig- label stays a listing, as ruled for #740: no figure, and no line.
  check('Quarto: in a .qmd a fig- cell\'s caption written as R code is said, and a fig- cell that shows no picture stays a listing', true, () => {
    const { code, emd, said } = imported({ 'c.qmd': computed }, 'c.qmd');
    assert.equal(code, 0, said);
    assert.match(said, new RegExp(`${LINE}: \`fig-three\` \\(line 11\\)\\.`), said);
    assert.ok(!/`four`|`ev`|`fig-shy`|\(line 15\)/.test(said), said);
    assert.deepEqual([...emd.matchAll(/<fig #([^\s>]+)/g)].map((m) => m[1]), ['fig:three'], emd);
    assert.match(emd, /<fig #fig:three>[^]*?#\| fig-cap: !expr paste\("Computed", n\)/, emd);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`cell-options: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `cell-options: ${failures.length} case(s) failed`);
}
