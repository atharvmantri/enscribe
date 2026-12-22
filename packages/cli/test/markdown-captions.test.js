// Markdown written in an attribute is read as Quarto reads it (notes/specs/interchange.md, "Markdown written in an
// attribute"; #828, ruled 2026-12-17; the way, reply 51): a callout's `title=`, a theorem's `name=`, a float's
// `fig-cap=`, `tbl-cap=` and `lst-cap=`, and a cell's caption in its option lines or its header, each read by the Quarto
// reader through the one second call. A heading taken in as a title says the classes it loses; an option line YAML
// cannot read is said at its line. Each case imports a file of its own and renders what it wrote, as an author does;
// with no Pandoc each is skipped and named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to an .emd as an author does: `{ code, emd, said, html }`, `html` the .emd rendered. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-markdown-captions-'));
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
const PNG = 'x';
const qmd = (...lines) => ['---', 'title: "Probe"', '---', '', ...lines, ''].join('\n');
const em = (words) => new RegExp(`<(em|i)>${words}</(em|i)>`);

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, body) => {
    if (!version) { skipped.push(name); return; }
    try { body(); passed.push(name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('a callout\'s title=, a figure\'s fig-cap=, a table\'s tbl-cap= and a listing\'s lst-cap= are read as Markdown', () => {
    const { code, emd, html, said } = imported({ 'a.qmd': qmd(
      '::: {.callout-note title="Use *this* and $x$"}', 'A note.', ':::', '',
      '::: {#fig-cup fig-cap="A *cup* of $T_0$ tea"}', '![](cup.png)', ':::', '',
      '::: {#tbl-prices tbl-cap="Prices in **dollars**"}', '| a | b |', '|---|---|', '| 1 | 2 |', ':::', '',
      '::: {#lst-code lst-cap="The `main` function"}', '```python', 'print(1)', '```', ':::'), 'cup.png': PNG }, 'a.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/\\\*|\\\$/.test(emd), `no sign is kept as typed:\n${emd}`);
    assert.match(html, em('this'), 'the callout\'s title: emphasis');
    assert.match(html, em('cup'), 'the figure\'s caption: emphasis');
    // A table's caption is content, as any table's is (#515): its bold is kept, and nothing is said of it.
    assert.match(html, /Prices in <(b|strong)>dollars<\/(b|strong)>/, 'the table\'s caption: bold');
    assert.doesNotMatch(said, /caption is not kept/, said);
    assert.match(html, /<code>main<\/code>/, 'the listing\'s caption: code');
    assert.ok((html.match(/class="katex"/g) ?? []).length >= 2, 'the title\'s and the caption\'s mathematics are set');
  });

  check('a theorem\'s name= is read as Markdown, and its markup is kept: it is content', () => {
    const { code, emd, said } = imported({ 't.qmd': qmd('::: {#thm-bound name="Bound on $x$"}', 'A statement.', ':::') }, 't.qmd');
    assert.equal(code, 0, said);
    // Its name is content, its <name> child ("Attributes that are content", #850): its mathematics is kept.
    assert.match(emd, /<theorem #thm:bound>\s*<name \| Bound on <\$x\$>>/, emd);
    assert.doesNotMatch(said, /keeps only its words/, said);
  });

  check('a heading taken in as a title that has classes or attributes: the run says they are not kept', () => {
    const { code, said } = imported({ 'h.qmd': qmd('::: {.callout-tip}', '## Title words {.smaller data-x="1"}', '', 'Inside.', ':::') }, 'h.qmd');
    assert.equal(code, 0, said);
    assert.match(said, /A heading's classes and key-value attributes are not kept/, said);
  });

  check('a cell\'s caption is read as Markdown, in its option lines and in its header', () => {
    const lines = imported({ 'c.qmd': qmd('```{python}', '#| label: fig-curve', '#| fig-cap: "The *fast* curve"', 'print(2)', '```') }, 'c.qmd');
    assert.equal(lines.code, 0, lines.said);
    assert.match(lines.html, em('fast'), `option lines: ${lines.emd}`);
    const header = imported({ 'r.Rmd': ['---', 'title: "R"', '---', '', '```{r curve, fig.cap="The *fast* curve"}', 'plot(1)', '```', ''].join('\n') }, 'r.Rmd');
    assert.equal(header.code, 0, header.said);
    assert.match(header.html, em('fast'), `the header: ${header.emd}`);
  });

  check('a caption of plain words comes in as before', () => {
    const { code, emd, said } = imported({ 'p.qmd': qmd('::: {#fig-pot fig-cap="A plain pot."}', '![](cup.png)', ':::'), 'cup.png': PNG }, 'p.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /<fig #fig:pot src=cup\.png \| A plain pot\.>/, emd);
  });

  check('option lines YAML cannot read are said at their line, with what YAML said, and stay in the cell\'s code', () => {
    const { code, emd, said } = imported({ 'y.qmd': qmd('Words.', '', '```{python}', '#| label: fig-broken', '#| fig-cap: "unclosed', 'print(3)', '```') }, 'y.qmd');
    assert.equal(code, 0, said);
    assert.match(emd, /#\| fig-cap: "unclosed/, `the lines stay in the cell's code:\n${emd}`);
    // The line YAML names is the file's: the title block, a blank line, "Words.", a blank line, the fence, the label's line,
    // then the caption's, line 9, where the string is not closed (Quarto names the same line).
    assert.match(said, /A cell's option lines could not be read as YAML, and stay in its code: `unexpected end of the stream within a double quoted scalar` \(line 9\)\./, said);
  });

  // ── What the review found ──────────────────────────────────────────────────────────────────────────────────────
  check('the LaTeX written in a caption is read as LaTeX, as the body\'s is', () => {
    const { code, emd, html, said } = imported({ 'l.qmd': qmd('::: {#fig-speed fig-cap="Speed in \\textbf{metres} per second"}', '![](cup.png)', ':::'), 'cup.png': PNG }, 'l.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/<lost/.test(emd), `no marker: ${emd}`);
    assert.match(html, /<(b|strong)>metres<\/(b|strong)>/, `the bold is read: ${emd}`);
  });

  check('no file is pasted into a caption, and nothing says the document was pasted together', () => {
    const { code, emd, html, said } = imported({ 'i.qmd': qmd('::: {#fig-inc fig-cap="{{< include _cap.md >}}"}', '![](cup.png)', ':::'), '_cap.md': 'Pasted words.\n', 'cup.png': PNG }, 'i.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/Pasted words/.test(emd), `the file is not pasted in: ${emd}`);
    // The shortcode stays as written, as in the body (the .emd escapes its signs; the page shows it).
    // A caption of one paragraph stands on its label's line (reply 55): its words end the caption.
    assert.match(html, /\{\{(&lt;|&#x3C;) include _cap\.md (&gt;|>)\}\}\s*<\/figcaption>/, `the shortcode stays as written: ${emd}`);
    assert.match(said, /A Quarto shortcode is not expanded; it is kept as written/, said);
    assert.ok(!/pasted together/.test(said), said);
  });

  check('a passage in a caption is kept or left out by the document\'s metadata', () => {
    const { code, html, said } = imported({ 'd.qmd': ['---', 'title: "D"', 'draft: true', '---', '',
      '::: {#fig-draft fig-cap="Shown [only in drafts]{.content-visible when-meta=\'draft\'}."}', '![](cup.png)', ':::', ''].join('\n'), 'cup.png': PNG }, 'd.qmd');
    assert.equal(code, 0, said);
    assert.match(html, /only in drafts/, 'draft is true in the document: the words are shown');
  });

  check('a cell\'s option given as R code with !expr is no unreadable YAML: the other options are read', () => {
    const { code, emd, said } = imported({ 'e.Rmd': ['---', 'title: "E"', '---', '', '```{r}', '#| label: fig-expr', '#| fig-cap: !expr paste("Built", "caption")', 'plot(1)', '```', ''].join('\n') }, 'e.Rmd');
    assert.equal(code, 0, said);
    assert.ok(!/could not be read as YAML/.test(said), said);
    assert.match(emd, /#fig:expr|fig-expr/, `the label is read: ${emd}`);
  });

  check('any text is kept by its reading, "__proto__" too', () => {
    const { code, html, said } = imported({ 'o.qmd': qmd('::: {.callout-note title="__proto__"}', 'A note.', ':::') }, 'o.qmd');
    assert.equal(code, 0, said);
    assert.ok(!/could not be read as Markdown/.test(said), said);
    assert.match(html, /<(b|strong)>proto<\/(b|strong)>/, 'read as Quarto reads it: strong');
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`markdown-captions: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `markdown-captions: ${failures.length} case(s) failed`);
}
