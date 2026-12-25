// Tests for the pandoc bridge (`enscribe import`).
//
// The converter (pandoc JSON AST → Enscribe mdast) is tested against
// hand-built ASTs, so it runs WITHOUT pandoc installed — the part that needs
// pandoc is only the invocation, exercised by a skippable integration check in
// cli.test.js. The synthetic ASTs follow the pandoc-types schema (pandoc 2.10+).
import assert from 'node:assert';
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VFile } from 'vfile';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { convertPandoc, detectFormat, tableFor, loadPandocTables, loadPandocRows, IMPORTER_CASES, PANDOC_CASES, bibliographyPaths, renameLabels, tieLine, sameLineProblems, statementOfNoKindLine, sayingOf, fieldsLine, pandocView } from '../src/pandoc-import.js';
import { latexSourceFacts } from '../src/latex-source.js';
import { makeTag, makeOpaqueTag } from '@enscribejs/enscribe/core/tag';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { writeImported } from '../src/cli.js';
import { brokenLaws } from './round-trip-law.js';
import { renderArticleTreeFile } from '../src/render-document.js';
import { buildEnscribePipeline, liftToCanonicalMdast, plainWords } from '@enscribejs/enscribe';

// A caption, a title or a name is content, the child of its name: in the body, or beside a body kept as written
// (`parts`; notes/specs/recursive-content-spec.md, "Attributes that are content"). Its words, or null.
const contentWords = (n, child) => {
  const c = [...(n?.parts ?? []), ...(Array.isArray(n?.content) ? n.content : [])].find((x) => x?.tagname === child);
  return c ? plainWords(c.content) : null;
};

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

// pandoc AST builders
const A = (id = '') => [id, [], []];
const S = (s) => ({ t: 'Str', c: s });
const SP = { t: 'Space' };
const cell = (inlines) => [A(), { t: 'AlignDefault' }, 1, 1, [{ t: 'Plain', c: inlines }]];
const cellSpan = (inlines, colspan) => [A(), { t: 'AlignDefault' }, 1, colspan, [{ t: 'Plain', c: inlines }]];
const row = (cells) => [A(), cells];
const colspec = { t: 'AlignDefault' };

const tagged = (tree, name) => {
  const out = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'enscribeTag' && n.tagname === name) out.push(n);
    for (const k of ['children', 'content']) if (Array.isArray(n[k])) n[k].forEach(walk);
  })(tree);
  return out;
};
const errorNodes = (tree) => {
  const out = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'enscribeParseError' || n.type === 'enscribeTagError') out.push(n);
    for (const k of ['children', 'content']) if (Array.isArray(n[k])) n[k].forEach(walk);
  })(tree);
  return out;
};

export function run_tests() {
  // ── format detection ─────────────────────────────────────────────────────
  {
    // A .tex is read by the LaTeX table, with its reader ("The LaTeX table").
    assert.equal(detectFormat('paper.tex'), 'latex-auto_identifiers');
    // A .qmd is read by the Quarto table, with its reader (notes/specs/interchange.md, "Which table
    // reads a file"; ruled on #187, 2026-12-10: quotes and dashes as typed).
    assert.equal(detectFormat('slides.qmd'), 'quarto.lua-smart');
    assert.equal(detectFormat('slides.qmd'), INTERCHANGE.quarto.reader, 'the reader is the Quarto table\'s own');
    assert.equal(tableFor('slides.qmd'), 'quarto');
    assert.equal(tableFor('notes.md'), 'pandoc', 'a plain Markdown file is read by the table of Pandoc\'s tree');
    // An .Rmd is read by the R Markdown table, which extends the Quarto table, with its own reader, the same file
    // (reply 29-23; "The R Markdown table").
    assert.equal(tableFor('cups.Rmd'), 'rmarkdown');
    assert.equal(detectFormat('cups.Rmd'), INTERCHANGE.rmarkdown?.reader ?? 'no R Markdown table', 'the reader is the R Markdown table\'s own');
    assert.equal(detectFormat('cups.Rmd'), 'quarto.lua-smart', 'which is the Quarto reader');
    assert.equal(tableFor('paper.tex'), 'latex');
    assert.equal(detectFormat('report.docx'), 'docx+citations', 'a Word file is read by the Word table, with its reader (#677)');
    assert.equal(tableFor('report.docx'), 'word');
    assert.equal(detectFormat('notes.rst'), 'rst');
    // A format named by hand decides how the file is read, as its ending does ("Which table reads a file"; ruled 2026-12-15):
    // [typed, the table, the reader], whatever the file's name ends in.
    for (const [typed, table, reader] of [
      // A format with a table of its own, by the table's name or Pandoc's.
      ['docx', 'word', INTERCHANGE.word.reader], ['word', 'word', INTERCHANGE.word.reader], ['latex', 'latex', INTERCHANGE.latex.reader],
      ['quarto', 'quarto', INTERCHANGE.quarto.reader], ['rmarkdown', 'rmarkdown', INTERCHANGE.rmarkdown.reader],
      ['DOCX', 'word', INTERCHANGE.word.reader], ['Quarto', 'quarto', INTERCHANGE.quarto.reader], ['Markdown', 'pandoc', 'Markdown'],
      // With extensions: that table, read exactly as typed; a name Pandoc does not know stands for the table's reader.
      ['docx+styles', 'word', 'docx+styles'], ['latex+smart-raw_tex', 'latex', 'latex+smart-raw_tex'], ['quarto+hard_line_breaks', 'quarto', `${INTERCHANGE.quarto.reader}+hard_line_breaks`],
      // Pandoc's other formats, and a reader of one's own, one named as a table's reader is too: as typed, by Pandoc's table.
      ['markdown', 'pandoc', 'markdown'], ['markdown-smart', 'pandoc', 'markdown-smart'], ['rst', 'pandoc', 'rst'], ['odt', 'pandoc', 'odt'], ['jats', 'pandoc', 'jats'],
      ['./mine.lua', 'pandoc', './mine.lua'], ['./docx.lua', 'pandoc', './docx.lua'], ['./quarto.lua-smart', 'pandoc', './quarto.lua-smart'],
    ]) {
      for (const file of ['whatever.xyz', 'slides.qmd', 'paper.tex', 'report.docx']) {
        assert.deepEqual([tableFor(file, typed), detectFormat(file, typed)], [table, reader], `--from ${typed}, on ${file}: the ${table} table, read with ${reader}`);
      }
    }
    assert.throws(() => detectFormat('mystery.zzz'), /detect the input format/, 'unknown extension throws');
    console.log('PASS: pandoc format detection');
  }

  // ── the tables that read Pandoc's tree (notes/specs/interchange.md, "`extends`") ──
  {
    const tables = loadPandocTables(INTERCHANGE, IMPORTER_CASES);
    assert.deepEqual(Object.keys(tables).sort(), ['latex', 'pandoc', 'quarto', 'rmarkdown', 'word'], 'every table that reads Pandoc\'s tree is loaded: Pandoc\'s, and each that extends it, directly or through another (R Markdown through Quarto)');
    assert.throws(() => loadPandocTables(INTERCHANGE, { ...IMPORTER_CASES, 'case-of-no-row': () => true }),
      /case-of-no-row/, 'a case that names a row of no table the importer loads is refused');
    // A .qmd read by the Quarto table takes the rows it inherits (a heading is a section).
    const tree = convertPandoc({ meta: {}, blocks: [{ t: 'Header', c: [1, A(), [S('Intro')]] }] }, { table: 'quarto' });
    assert.equal(tagged(tree, 'section').length, 1, 'the Quarto table takes the rows it inherits');
    // An .Rmd read by the R Markdown table takes the rows it inherits from both files up its chain: Quarto's cell,
    // and Pandoc's heading.
    const rmd = convertPandoc({ meta: {}, blocks: [{ t: 'Header', c: [1, A(), [S('Intro')]] }, { t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', 'setup']]], 'x <- 1'] }] }, { table: 'rmarkdown', onDropped: () => {} });
    assert.deepEqual([tagged(rmd, 'section').length, tagged(rmd, 'code-block')[0]?.kwargs?.options], [1, 'setup'], 'the R Markdown table takes the rows of Quarto\'s and of Pandoc\'s tables');
    assert.throws(() => convertPandoc({ meta: {}, blocks: [] }, { table: 'nowhere' }), /nowhere/, 'a table no file declares is refused');
    console.log('PASS: pandoc-import — every table that reads Pandoc\'s tree is loaded, with its cases');
  }

  // ── what a row's `to` says is written (notes/specs/interchange.md, "Selectors"): a class it names is
  //    set on the element. Run on a table changed in memory (the loaded tables may be given as `tables`),
  //    since no row of a committed table names a class in its `to` yet.
  {
    const altered = structuredClone(INTERCHANGE);
    const row = altered.pandoc.import.find((r) => r.id === 'code-language');
    row.to = 'code.probe[language]';
    row.selectors.to.classes = ['probe'];
    const tables = loadPandocTables(altered, IMPORTER_CASES);
    const code = { t: 'Code', c: [['', ['python'], []], 'x = 1'] };
    const [tag] = tagged(convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [code] }] }, { tables }), 'code');
    assert.deepEqual(tag?.classes, ['probe'], 'a class a row\'s `to` names is set on the element it makes');
    assert.equal(tag?.positional?.[0] ?? tag?.kwargs?.language, 'python', 'and the row\'s other tests still give their values');
    const [plain] = tagged(convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [code] }] }), 'code');
    assert.deepEqual(plain?.classes, [], 'the committed table names no class, and sets none');
    console.log('PASS: pandoc-import — a class a row\'s `to` names is set on the element');
  }

  // ── a presence test in a row's `to` takes the value from the node (interchange.md, "Selectors"): an
  //    attribute the mapper reads no other way is the node's own key-value attribute of that name, on a
  //    kind of node that carries attributes. Run on a table changed in memory, as above.
  {
    const altered = structuredClone(INTERCHANGE);
    const code = altered.pandoc.import.find((r) => r.id === 'code-language');
    code.to = 'code[language][probe-key]';
    code.selectors.to.attrs.push({ name: 'probe-key', op: 'present' });
    const emph = altered.pandoc.import.find((r) => r.id === 'emph');
    emph.to = 'i[probe-key]';
    emph.selectors.to.attrs.push({ name: 'probe-key', op: 'present' });
    const tables = loadPandocTables(altered, IMPORTER_CASES);
    const run = (inline) => convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [inline] }] }, { tables, onDropped: () => {} });
    const [given] = tagged(run({ t: 'Code', c: [['', ['python'], [['probe-key', 'v']]], 'x = 1'] }), 'code');
    assert.equal(given?.kwargs?.['probe-key'], 'v', 'a presence test takes the node\'s own attribute of that name');
    const [absent] = tagged(run({ t: 'Code', c: [['', ['python'], []], 'x = 1'] }), 'code');
    assert.equal(absent?.kwargs?.['probe-key'], undefined, 'a node without the attribute gives none');
    const [i] = tagged(run({ t: 'Emph', c: [S('word')] }), 'i');
    assert.ok(i && i.kwargs?.['probe-key'] === undefined, 'a kind of node that carries no attributes gives none, and is mapped');
    console.log('PASS: pandoc-import — a presence test in a row\'s `to` takes the node\'s own attribute');
  }

  // ── a code block keeps its classes: its first class is its language, and `<code-block>` has classes
  //    (packages/ehtml/elements/code-block.md), so the others are kept on the tag. A block with only a
  //    language is the code block too: the gate keeps one for every spelling (#480).
  {
    const block = (classes, id = '') => convertPandoc({ meta: {}, blocks: [{ t: 'CodeBlock', c: [[id, classes, []], 'x = 1'] }] });
    const [tag] = tagged(block(['python', 'numberLines', 'probe']), 'code-block');
    assert.equal(tag?.positional?.[0], 'python', 'the first class is the language');
    assert.deepEqual(tag?.classes, ['numberLines', 'probe'], 'the other classes are kept');
    const [plain] = tagged(block(['python']), 'code-block');
    assert.ok(plain?.positional?.[0] === 'python' && plain.content === 'x = 1\n', 'a code block with only a language is the code block, its text its lines');
    const [withId] = tagged(block(['python'], 'listing-one'), 'code-block');
    assert.ok(withId?.id === 'listing-one' && withId.classes.length === 0, 'an id still makes the tag, with no class');
    console.log('PASS: pandoc-import — a code block keeps its classes');
  }

  // ── the row code-block-attributes: a code block's key-value attributes are not kept, except one a
  //    row it meets keeps (the Quarto table's `cell` keeps `options`), and the row says so, once, in
  //    its words. Its classes are kept (above). An attribute from another format whose name an Enscribe
  //    attribute has (`src`, which reads a stored dataset) is not that attribute (the review, finding 5).
  {
    const row = INTERCHANGE.pandoc.import.find((r) => r.id === 'code-block-attributes');
    const reports = [];
    const tree = convertPandoc({ meta: {}, blocks: [{ t: 'CodeBlock', c: [['', ['python', 'numberLines'], [['key', 'value'], ['src', '@snippet']]], 'x = 1'] }] },
      { onDropped: (m) => reports.push(String(m)) });
    const [tag] = tagged(tree, 'code-block');
    assert.deepEqual(tag?.kwargs, {}, 'no key-value attribute is kept, `src` included');
    assert.deepEqual(tag?.classes, ['numberLines'], 'its classes are kept');
    assert.deepEqual(reports, [row.message], 'the loss is reported once, in the row\'s words');
    const quiet = [];
    convertPandoc({ meta: {}, blocks: [{ t: 'CodeBlock', c: [['', ['python', 'numberLines'], []], 'x = 1'] }] }, { onDropped: (m) => quiet.push(String(m)) });
    assert.deepEqual(quiet, [], 'a code block with classes and no attribute reports nothing');
    console.log('PASS: pandoc-import — a code block keeps its classes, and no key-value attribute a row does not keep, and says so');
  }

  // ── `options`: a code cell's label and options, as its header wrote them, kept on `<code-block>`
  //    (code-block.md) by the Quarto table's `cell`, so that an export can write the cell back. The gate
  //    keeps it; the page does not show it; the run says only that the cell was not run. Read by the
  //    table of Pandoc's tree, which has no `cell`, it is not kept, and that is reported.
  {
    const cell = INTERCHANGE.quarto.import.find((r) => r.id === 'cell');
    const lost = INTERCHANGE.pandoc.import.find((r) => r.id === 'code-block-attributes');
    const ast = { meta: {}, blocks: [{ t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', 'setup, echo=FALSE']]], 'x <- 1'] }] };
    const reports = [];
    const [tag] = tagged(convertPandoc(structuredClone(ast), { table: 'quarto', onDropped: (m) => reports.push(String(m)) }), 'code-block');
    assert.equal(tag?.kwargs?.options, 'setup, echo=FALSE', 'the header\'s options are kept on the tag');
    assert.deepEqual(reports, [cell.message], 'the run says only that the cell was not run');
    const file = renderArticleTreeFile(convertPandoc(structuredClone(ast), { table: 'quarto', onDropped: () => {} }));
    assert.deepEqual(file.messages.map((m) => m.ruleId).filter((r) => /unknown|dropped/.test(String(r))), [], 'the gate keeps them');
    assert.ok(!String(file).includes('echo=FALSE') && String(file).includes('class="language-r cell"'), 'the page shows the code, not the options');
    const elsewhere = [];
    const [plain] = tagged(convertPandoc(structuredClone(ast), { onDropped: (m) => elsewhere.push(String(m)) }), 'code-block');
    assert.ok(plain && plain.kwargs.options === undefined, 'the table of Pandoc\'s tree does not keep them');
    assert.deepEqual(elsewhere, [lost.message], 'and says so');
    console.log('PASS: pandoc-import — a code cell\'s `options` are kept by the Quarto table, not shown, and lost and reported elsewhere');
  }

  // ── Quarto's labels and references (notes/specs/interchange.md, "`labels`", "The Quarto table") ──
  {
    const cit = (id, mode = 'AuthorInText', prefix = []) => ({ citationId: id, citationPrefix: prefix, citationSuffix: [], citationMode: { t: mode }, citationNoteNum: 1, citationHash: 0 });
    const cite = (...items) => ({ t: 'Cite', c: [items, [S('@x')]] });
    const ast = { meta: {}, blocks: [
      { t: 'Header', c: [1, ['sec-methods', [], []], [S('Methods')]] },
      { t: 'Figure', c: [['fig-river', [], []], [null, [{ t: 'Plain', c: [S('A'), SP, S('river.')] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [S('A'), SP, S('river.')], ['river.png', '']] }] }]] },
      { t: 'Para', c: [
        cite(cit('sec-methods')), SP, cite(cit('fig-river', 'NormalCitation')), SP, cite(cit('fig-river', 'SuppressAuthor')), SP,
        cite(cit('Fig-river')), SP, cite(cit('fig-river', 'NormalCitation'), cit('sec-methods', 'NormalCitation')), SP,
        cite(cit('fig-river', 'NormalCitation', [S('Fig.')])), SP,
        cite(cit('fig-river', 'NormalCitation'), cit('knuth1984', 'NormalCitation')), SP, cite(cit('rpt-main')), SP,
        cite(cit('fig-river', 'NormalCitation', [{ t: 'Emph', c: [S('Fig.')] }])), SP,
        cite(cit('fig-river', 'NormalCitation', [{ t: 'Emph', c: [S('see')] }]), cit('sec-methods', 'SuppressAuthor')), SP,
        { t: 'Link', c: [A(), [S('the'), SP, S('methods')], ['#sec-methods', '']] },
      ] },
    ] };
    const said = [];
    const tree = convertPandoc(structuredClone(ast), { table: 'quarto', onDropped: (m) => said.push(m) });
    assert.equal(tagged(tree, 'section')[0].id, 'sec:methods', 'a heading\'s label is renamed by the table\'s labels');
    assert.equal(tagged(tree, 'fig')[0].id, 'fig:river', 'a figure\'s label is renamed');
    const xrefs = tagged(tree, 'xref');
    // The last citation mixes forms (`[*see* @fig-river; -@sec-methods]`): each key keeps its own, as Quarto builds it.
    // `[@fig-river; @knuth1984]` mixes a label and a work: its label is a reference too (#638), the eighth here.
    assert.deepEqual(xrefs.map((r) => r.atRefs[0]), ['sec:methods', 'fig:river', 'fig:river', 'fig:river', 'fig:river', 'sec:methods', 'fig:river', 'fig:river', 'fig:river', 'fig:river', 'sec:methods'],
      `each citation of labels is a reference, one for each key, its target renamed: ${JSON.stringify(xrefs.map((r) => r.atRefs))}`);
    assert.deepEqual(xrefs.map((r) => r.kwargs.format ?? null), [null, null, 'number', null, null, null, 'number', null, 'number', 'number', 'number'],
      '[-@x] prints the number alone; so does a key with the author\'s words before it, which are its word (Quarto: "Fig. 1")');
    const para = tree.children.find((n) => n.type === 'paragraph');
    const two = para.children.findIndex((n) => n.tagname === 'xref' && n.atRefs[0] === 'sec:methods' && para.children.indexOf(n) > 0);
    assert.equal(para.children[two - 1]?.value?.endsWith(', '), true, 'two keys in one bracket are two references, separated by a comma');
    const cites = tagged(tree, 'cite');
    assert.deepEqual(cites.map((c) => c.atRefs), [['knuth1984'], ['rpt-main']], 'a bracket that mixes a label and a work keeps its work as a citation (#638), and a key whose prefix is no label of the table (`rpt-`) stays one');
    assert.equal(tagged(tree, 'a')[0].kwargs.href, '#sec:methods', 'a link to a label follows its renaming');
    const fig = para.children.findIndex((n) => n.type === 'text' && n.value.endsWith('Fig. '));
    assert.ok(fig >= 0 && para.children[fig + 1]?.tagname === 'xref', `the author's words beside a reference stand before it: ${JSON.stringify(para.children.map((n) => n.value ?? n.tagname))}`);
    assert.deepEqual(said, [], `nothing is lost, so nothing is reported: the italic before a reference's key is kept: ${JSON.stringify(said)}`);
    assert.equal(tagged(tree, 'i').length, 2, 'the markup of the words before a reference\'s key is kept');
    // The table of Pandoc's tree renames nothing, and a citation stays a citation.
    const plain = convertPandoc(structuredClone(ast), { onDropped: () => {} });
    assert.equal(tagged(plain, 'section')[0].id, 'sec-methods');
    assert.equal(tagged(plain, 'xref').length, 0);
    console.log('PASS: pandoc-import — Quarto: labels renamed, citations of labels are references (#187 items 13, GAP-I1, I7, I9, I12)');
  }

  // ── A picture with a figure's label and no caption (#187, C1; interchange.md, "The Quarto table"): Quarto numbers
  //    it by its label, so the Quarto table reads it as a numbered figure, and a reference to it prints "Figure 1".
  //    Pandoc gives it as a picture alone in a paragraph (a Figure only with a caption). Inputs of my own.
  {
    const cit = (id) => ({ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 1, citationHash: 0 });
    const alone = (id) => ({ t: 'Para', c: [{ t: 'Image', c: [[id, [], []], [], ['a.png', '']] }] });
    const run = (blocks, table = 'quarto') => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table, onDropped: (m) => said.push(m) });
      const html = String(renderArticleTreeFile(structuredClone(tree), {}));
      const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
      return { said, figs: tagged(tree, 'fig').map((f) => [f.id, f.booleans?.numbered ?? f.kwargs?.numbered ?? null]), text };
    };
    const bare = run([alone('fig-a'), { t: 'Para', c: [S('See'), SP, { t: 'Cite', c: [[cit('fig-a')], [S('@fig-a')]] }, S('.')] }]);
    assert.deepStrictEqual(bare.figs, [['fig:a', null]], `a figure, numbered, its label renamed: ${JSON.stringify(bare.figs)}`);
    assert.ok(/See Figure 1\./.test(bare.text), `the reference prints the figure's number: ${bare.text.slice(bare.text.indexOf('See'), bare.text.indexOf('See') + 30)}`);
    assert.deepStrictEqual(bare.said, [], 'nothing is lost, so nothing is said');
    const other = run([alone('heron')]);
    assert.deepStrictEqual(other.figs, [['heron', false]], `a picture with another id stays a figure not numbered, as Quarto leaves it: ${JSON.stringify(other.figs)}`);
    const plain = run([alone('fig-a')], 'pandoc');
    assert.deepStrictEqual(plain.figs, [['fig-a', false]], `in a plain Markdown file the row of Pandoc's tree holds: not numbered: ${JSON.stringify(plain.figs)}`);
    // After the review: the edges the decider meets, and a table with a label and no caption.
    const linkIn = run([{ t: 'Para', c: [S('A'), SP, { t: 'Image', c: [['fig-c', [], []], [], ['a.png', '']] }, SP, S('picture.')] }]);
    assert.deepStrictEqual(linkIn.figs, [], 'a picture with a figure\'s label in running text is no figure: it is a link, as before');
    const noId = run([alone('')]);
    assert.deepStrictEqual(noId.figs.map(([, n]) => n), [false], `a picture with no id stays a figure not numbered: ${JSON.stringify(noId.figs)}`);
    const inTightList = run([{ t: 'BulletList', c: [[{ t: 'Plain', c: [{ t: 'Image', c: [['fig-d', [], []], [], ['a.png', '']] }] }]] }]);
    assert.deepStrictEqual(inTightList.figs, [['fig:d', null]], `alone in a tight list item, numbered: ${JSON.stringify(inTightList.figs)}`);
    const withMore = run([{ t: 'Para', c: [{ t: 'Image', c: [['fig-e', [], [['fig-align', 'center']]], [], ['a.png', '']] }] }]);
    assert.deepStrictEqual(withMore.figs, [['fig:e', null]], 'with another attribute, numbered');
    assert.ok(withMore.said.includes(INTERCHANGE.pandoc.import.find((r) => r.id === 'image-attributes').message), `and the attribute it loses is said: ${JSON.stringify(withMore.said)}`);
    const table = { t: 'Table', c: [['tbl-a', [], []], [null, []], [[colspec, { t: 'ColWidthDefault' }]], [A(), [row([cell([S('x')])])]], [[A(), 0, [], [row([cell([S('1')])])]]], [A(), []]] };
    const captionless = run([table, { t: 'Para', c: [S('See'), SP, { t: 'Cite', c: [[cit('tbl-a')], [S('@tbl-a')]] }, S('.')] }]);
    assert.ok(/See Table 1\./.test(captionless.text), `a table with a label and no caption is numbered, as Quarto prints it (measured, 1.11.9): ${captionless.text.slice(captionless.text.indexOf('See'), captionless.text.indexOf('See') + 20)}`);
    // The Quarto table's picture alone overrides the row of Pandoc's tree, so that the two are decided together: it
    // says what that row says, which this holds (the review: nothing else keeps the copy in step).
    const ours = INTERCHANGE.quarto.import.find((r) => r.id === 'quarto-image-alone');
    const theirs = INTERCHANGE.pandoc.import.find((r) => r.id === 'image-alone');
    for (const field of ['from', 'variant', 'example', 'disposition', 'to']) {
      assert.deepStrictEqual(ours[field], theirs[field], `quarto-image-alone says what image-alone says: its ${field}`);
    }
    console.log('PASS: pandoc-import — Quarto: a picture with a figure\'s label and no caption is a numbered figure; in running text a link; a table with a label and no caption numbered (#187)');
  }

  // ── A figure or a table whose id is not its kind's label (#187; found on #638): Quarto numbers a figure or a table
  //    only by its label, so `{#heron}` on a captioned figure, and `{#counts}` on a captioned table, are not numbered,
  //    and the labelled ones after them are numbered from 1 (measured, Quarto 1.11.9). Inputs of my own.
  {
    const cit = (id) => ({ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 1, citationHash: 0 });
    const figure = (id, words) => ({ t: 'Figure', c: [[id, [], []], [null, [{ t: 'Plain', c: [S(words)] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [S(words)], ['a.png', '']] }] }]] });
    const table = (id, words) => ({ t: 'Table', c: [[id, [], []], [null, [{ t: 'Plain', c: [S(words)] }]], [[colspec, { t: 'ColWidthDefault' }]], [A(), [row([cell([S('x')])])]], [[A(), 0, [], [row([cell([S('1')])])]]], [A(), []]] });
    const run = (blocks, table = 'quarto') => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table, onDropped: (m) => said.push(m) });
      const html = String(renderArticleTreeFile(structuredClone(tree), {}));
      const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
      const flags = (name) => tagged(tree, name).map((t) => [t.id, t.booleans?.numbered ?? null]);
      return { said, figs: flags('fig'), tables: flags('table'), text };
    };
    const quarto = run([figure('heron', 'Heron.'), figure('fig-b', 'Grey.'), table('counts', 'Counts.'), table('tbl-b', 'Upstream.'), figure('fig:x', 'Colon.'),
      { t: 'Para', c: [S('See'), SP, { t: 'Cite', c: [[cit('fig-b')], [S('@fig-b')]] }, SP, S('and'), SP, { t: 'Cite', c: [[cit('tbl-b')], [S('@tbl-b')]] }, S('.')] }]);
    assert.deepStrictEqual(quarto.figs, [['heron', false], ['fig:b', null], ['fig:x', false]], `a figure whose id is not a figure's label is not numbered: ${JSON.stringify(quarto.figs)}`);
    assert.deepStrictEqual(quarto.tables, [['counts', false], ['tab:b', null]], `a table whose id is not a table's label is not numbered: ${JSON.stringify(quarto.tables)}`);
    assert.ok(/See Figure 1 and Table 1\./.test(quarto.text), `the labelled ones are numbered from 1, as Quarto prints them: ${quarto.text.slice(quarto.text.indexOf('See'), quarto.text.indexOf('See') + 40)}`);
    assert.deepStrictEqual(quarto.said, [], 'nothing is lost, so nothing is said');
    // A table whose head cell spans its columns (an HTML table, `table-spans`) with such an id: not numbered either.
    const spanned = { t: 'Table', c: [['wide', [], []], [null, [{ t: 'Plain', c: [S('Wide.')] }]], [[colspec, { t: 'ColWidthDefault' }], [colspec, { t: 'ColWidthDefault' }]],
      [A(), [row([cellSpan([S('both')], 2)])]], [[A(), 0, [], [row([cell([S('1')]), cell([S('2')])])]]], [A(), []]] };
    const html = run([spanned]);
    assert.deepStrictEqual(html.tables, [['wide', false]], `a table of HTML rows whose id is not a table's label is not numbered: ${JSON.stringify(html.tables)}`);
    const plain = run([figure('heron', 'Heron.'), table('counts', 'Counts.')], 'pandoc');
    assert.deepStrictEqual([plain.figs, plain.tables], [[['heron', null]], [['counts', null]]], 'in a plain Markdown file, the rows of Pandoc\'s tree hold as before');
    console.log('PASS: pandoc-import — Quarto: a figure or a table whose id is not its kind\'s label is not numbered, as Quarto prints it (#187)');
  }

  // ── Two elements with one id (#638, item 4; interchange.md, "`labels`"): the Quarto table renames by the one step
  //    `labels: target` takes, so an id its map renames onto one another element already has is said in the LaTeX
  //    table's words, and the second keeps its whole label after its element's prefix; each reference and each
  //    link follows the id its element ends with. Inputs of my own.
  {
    const cit = (id) => ({ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 1, citationHash: 0 });
    const heading = { t: 'Header', c: [1, ['fig:a', [], []], [S('One')]] };
    const figure = { t: 'Figure', c: [['fig-a', [], []], [null, [{ t: 'Plain', c: [S('A'), SP, S('figure.')] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [], ['a.png', '']] }] }]] };
    const pointers = { t: 'Para', c: [{ t: 'Link', c: [A(), [S('the'), SP, S('heading')], ['#fig:a', '']] }, SP, { t: 'Cite', c: [[cit('fig-a')], [S('@fig-a')]] }] };
    const run = (blocks) => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table: 'quarto', onDropped: (m) => said.push(m) });
      const file = renderArticleTreeFile(structuredClone(tree), {});
      return { said, ids: [...tagged(tree, 'section'), ...tagged(tree, 'fig')].map((t) => `${t.tagname} ${t.id}`),
        link: tagged(tree, 'a')[0]?.kwargs.href, xref: tagged(tree, 'xref')[0]?.atRefs[0], warnings: file.messages.map((m) => m.reason) };
    };
    const headingFirst = run([heading, figure, pointers]);
    assert.deepEqual(headingFirst.ids, ['section fig:a', 'fig fig:fig-a'], `the figure, second, keeps its whole label after its prefix: ${JSON.stringify(headingFirst)}`);
    assert.deepEqual([headingFirst.link, headingFirst.xref], ['#fig:a', 'fig:fig-a'], 'the link follows the heading, the reference the figure');
    assert.deepEqual(headingFirst.said, ['Two labels, fig:a and fig-a, would both become the id fig:a; fig-a becomes fig:fig-a.'], `one line, in the LaTeX table's words: ${JSON.stringify(headingFirst.said)}`);
    assert.ok(!headingFirst.warnings.some((w) => /duplicate id/.test(w)), `no duplicate id on the page: ${JSON.stringify(headingFirst.warnings)}`);
    const figureFirst = run([figure, heading, pointers]);
    assert.deepEqual(figureFirst.ids, ['section sec:fig:a', 'fig fig:a'], `the heading, second, keeps its whole label after its prefix: ${JSON.stringify(figureFirst)}`);
    assert.deepEqual([figureFirst.link, figureFirst.xref], ['#sec:fig:a', 'fig:a'], 'the link follows the heading, the reference the figure');
    assert.deepEqual(figureFirst.said, ['Two labels, fig-a and fig:a, would both become the id fig:a; fig:a becomes sec:fig:a.'], `one line: ${JSON.stringify(figureFirst.said)}`);
    const apart = run([{ t: 'Header', c: [1, ['sec-one', [], []], [S('One')]] }, figure, { t: 'Para', c: [{ t: 'Link', c: [A(), [S('one')], ['#sec-one', '']] }, SP, { t: 'Cite', c: [[cit('fig-a')], [S('@fig-a')]] }, SP, { t: 'Cite', c: [[cit('fig-gone')], [S('@fig-gone')]] }] }]);
    assert.deepEqual([apart.ids, apart.link, apart.said], [['section sec:one', 'fig fig:a'], '#sec:one', []], 'with no two ids made one, the map renames as before, and nothing is said');
    assert.deepEqual(tagged(convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [{ t: 'Cite', c: [[cit('fig-gone')], [S('@fig-gone')]] }] }] }, { table: 'quarto', onDropped: () => {} }), 'xref')[0].atRefs, ['fig:gone'],
      'a reference to a label no element carries is renamed by the map');
    // After the review: a reference and a link in a table's cell follow too, the cell written once the renaming is made.
    const table = (cells) => ({ t: 'Table', c: [A(), [null, []], [[colspec, { t: 'ColWidthDefault' }], [colspec, { t: 'ColWidthDefault' }]],
      [A(), [row([cell([S('What')]), cell([S('Where')])])]], [[A(), 0, [], cells.map((c) => row([cell([S('x')]), cell(c)]))]], [A(), []]] });
    const inCells = run([heading, figure, { t: 'Header', c: [1, ['sec-b', [], []], [S('Two')]] },
      table([[{ t: 'Cite', c: [[cit('fig-a')], [S('@fig-a')]] }], [{ t: 'Link', c: [A(), [S('two')], ['#sec-b', '']] }]])]);
    const csv = tagged(convertPandoc({ meta: {}, blocks: [heading, figure, { t: 'Header', c: [1, ['sec-b', [], []], [S('Two')]] },
      table([[{ t: 'Cite', c: [[cit('fig-a')], [S('@fig-a')]] }], [{ t: 'Link', c: [A(), [S('two')], ['#sec-b', '']] }]])] }, { table: 'quarto', onDropped: () => {} }), 'table')[0].content;
    assert.ok(csv.includes('<xref @fig:fig-a>') && csv.includes('#sec:b') && !csv.includes('@fig-a>') && !csv.includes('#sec-b'), `a cell's reference and link follow their elements: ${csv}`);
    assert.ok(!inCells.warnings.some((w) => /not found|duplicate/.test(w)), `and the page finds both: ${JSON.stringify(inCells.warnings)}`);
    // A label three elements carry: each after the first said, naming the first; a reference follows the last.
    const fig = (id, words) => ({ t: 'Figure', c: [[id, [], []], [null, [{ t: 'Plain', c: [S(words)] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [], ['a.png', '']] }] }]] });
    const three = run([fig('fig-a', 'One.'), fig('fig-a', 'Two.'), fig('fig-a', 'Three.'), pointers]);
    assert.deepEqual(three.said, ['Two labels, fig-a and fig-a, would both become the id fig:a; fig-a becomes fig:fig-a.', 'Two labels, fig-a and fig-a, would both become the id fig:a; fig-a becomes fig:fig-a-2.'],
      `each after the first said, naming the first: ${JSON.stringify(three.said)}`);
    assert.equal(three.xref, 'fig:fig-a-2', 'a reference to a label given twice follows the last, as the engine resolves an id given twice');
    // An element with no prefix of its own keeps the renamed id with a number, which a reference can reach.
    const plain = run([figure, { t: 'Para', c: [{ t: 'Link', c: [['fig-a', [], []], [S('a'), SP, S('link')], ['https://example.org', '']] }] }, pointers]);
    assert.ok(plain.said.some((m) => /fig-a becomes fig:a-2\.$/.test(m)), `the second, with no prefix, is fig:a-2: ${JSON.stringify(plain.said)}`);
    console.log('PASS: pandoc-import — Quarto: two labels made one id are said in the LaTeX table\'s words, the second given another, references and links following, in cells too (#638)');
  }

  // ── #645: an entry of the metadata that meets two rows that agree takes both, and both report. Two
  //    authors, one given as a map of fields, one as paragraphs: each loss is said.
  {
    const meta = { author: { t: 'MetaList', c: [
      { t: 'MetaMap', c: { name: { t: 'MetaInlines', c: [S('Ada')] }, email: { t: 'MetaInlines', c: [S('ada@example.org')] } } },
      { t: 'MetaBlocks', c: [{ t: 'Para', c: [S('Bea')] }, { t: 'Para', c: [S('of'), SP, S('the'), SP, S('lab')] }] },
    ] } };
    const said = [];
    convertPandoc({ meta, blocks: [] }, { onDropped: (m) => said.push(m) });
    const message = (id) => INTERCHANGE.pandoc.import.find((r) => r.id === id).message;
    assert.deepEqual([...said].sort(), [message('meta-author-blocks'), message('meta-author-map')].sort(),
      `both authors' losses are reported, whichever row is listed first (#645): ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — two rows that agree are both taken: an author\'s map and another\'s paragraphs both report (#645)');
  }

  // ── Quarto's label written as words after display mathematics, `{#eq-…}` ("What a row takes in",
  //    "The Quarto table", notes/specs/interchange.md). A labelled equation alone in its paragraph meets two
  //    rows with a case (it stands alone; its label is its id), and takes both: they add to `math-display`,
  //    their base ("How rows combine on one node"), which decides.
  {
    const M = (tex) => ({ t: 'Math', c: [{ t: 'DisplayMath' }, tex] });
    const ast = { meta: {}, blocks: [
      { t: 'Para', c: [M('a = b'), SP, S('{#eq-one}')] },
      { t: 'Para', c: [S('Text'), SP, M('e = f'), SP, S('{#eq-mid}'), SP, S('after.')] },
      { t: 'Para', c: [M('g = h'), SP, S('{#eq-dot}.')] },
      { t: 'Para', c: [M('i = j'), SP, S('{#other-label}')] },
    ] };
    const said = [];
    const taken = [];
    const tree = convertPandoc(structuredClone(ast), { table: 'quarto', onDropped: (m) => said.push(m),
      onTaken: (n, t) => { if (n.t === 'Math') taken.push([t.deciding, ...t.also, ...t.adding].map((r) => r.id).sort()); } });
    assert.deepEqual(taken[0], ['math-display', 'math-display-alone', 'math-display-label'], `a labelled equation alone in its paragraph takes both its rows, and their base: ${JSON.stringify(taken)}`);
    const maths = tagged(tree, 'display-math');
    assert.deepEqual(maths.map((m) => m.id ?? null), ['eqn:one', 'eqn:mid', null, null], `an equation's label is its id, renamed; Quarto reads only {#eq-…} with only spaces before it: ${JSON.stringify(maths.map((m) => m.id))}`);
    const blocks = tree.children.filter((c) => c.tagname !== 'config');
    assert.equal(blocks[0]?.tagname, 'display-math', 'a labelled equation alone in its paragraph stands as a block, the label taken in');
    const words = JSON.stringify(tree);
    assert.ok(!words.includes('{#eq-one}') && !words.includes('{#eq-mid}'), 'a label taken in is not words on the page');
    assert.ok(words.includes('{#eq-dot}.') && words.includes('{#other-label}'), 'what Quarto does not read as a label stays as written');
    assert.deepEqual(said, [], `nothing is lost, so nothing is reported: ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — Quarto: an equation\'s label written as words is its id (#187 item 1, GAP-I2)');
  }

  // ── the document's settings ("The Quarto table", notes/specs/interchange.md): every Quarto document
  //    prints Quarto's reference words, and sets nothing for numbering (Quarto numbers what it labels,
  //    which is the one rule with no setting, #836); its
  //    `number-sections` and `toc` are the settings of the same name, with the author's value. One
  //    <config>, right after <meta>.
  {
    const configOf = (tree) => tagged(tree, 'config');
    const meta = { title: { t: 'MetaInlines', c: [S('T')] }, 'number-sections': { t: 'MetaBool', c: true }, toc: { t: 'MetaBool', c: false } };
    const said = [];
    const tree = convertPandoc({ meta, blocks: [{ t: 'Para', c: [S('Text.')] }] }, { table: 'quarto', onDropped: (m) => said.push(m) });
    const configs = configOf(tree);
    assert.equal(configs.length, 1, 'one <config>');
    assert.deepEqual(tree.children.slice(0, 2).map((n) => n.tagname), ['meta', 'config'], 'the <config> stands right after <meta>');
    assert.deepEqual(configs[0].kwargs, {
      'xref-prefix-fig': 'Figure', 'xref-prefix-tab': 'Table', 'xref-prefix-eqn': 'Equation', 'xref-prefix-sec': 'Section',
      'xref-prefix-thm': 'Theorem', 'xref-prefix-lem': 'Lemma', 'xref-prefix-cor': 'Corollary', 'xref-prefix-prop': 'Proposition',
      'xref-prefix-def': 'Definition', 'xref-prefix-ex': 'Example', 'xref-prefix-prf': 'Proof', 'xref-prefix-rem': 'Remark', 'xref-prefix-box': 'Box',
      'number-sections': 'true', toc: 'false',
    }, `the document's settings, and the author's own values: ${JSON.stringify(configs[0].kwargs)}`);
    assert.deepEqual(said, [], `nothing is lost: ${JSON.stringify(said)}`);
    // With no front matter, the document's settings stand first.
    const bare = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('Text.')] }] }, { table: 'quarto' });
    assert.equal(bare.children[0]?.tagname, 'config', 'with no <meta>, the <config> stands first');
    // The table of Pandoc's tree sets nothing for the document, and names the keys it does not import.
    const plainSaid = [];
    const plain = convertPandoc({ meta, blocks: [] }, { onDropped: (m) => plainSaid.push(m) });
    assert.equal(configOf(plain).length, 0, 'a document read by the table of Pandoc\'s tree has no <config>');
    assert.ok(plainSaid.some((m) => m.includes('`number-sections`, `toc`')), `Pandoc's table names the keys it leaves out: ${JSON.stringify(plainSaid)}`);
    console.log('PASS: pandoc-import — Quarto: the document\'s settings, and number-sections and toc, in one <config> after <meta> (GAP-I3, I13)');
  }

  // ── The acceptance file (#187, ruling Q6): an invented paper of my own, with one of each construct an
  //    ordinary Quarto paper uses (`import-readback/quarto/acceptance/paper.qmd`; the read-back guard holds
  //    its law). Imported by the Quarto table and rendered: every reference resolves, no label shows as
  //    text, only the labelled equation is numbered, and what is lost is exactly this list, each item with
  //    the work that removes it. The list only shrinks.
  {
    const dir = join(FIXTURES, 'import-readback', 'quarto', 'acceptance');
    const stored = JSON.parse(readFileSync(join(dir, 'paper.qmd.pandoc.json'), 'utf8'));
    assert.equal(stored.from, detectFormat('paper.qmd'), 'the acceptance paper is read with the reader for a .qmd');
    const said = [];
    const tree = convertPandoc(stored.tree, { table: 'quarto', onDropped: (m) => said.push(m), paths: { source: dir, target: dir } });
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dir });
    const html = String(file);
    const message = (table, id) => INTERCHANGE[table].import.find((r) => r.id === id).message;
    // Nothing is lost: the `refs` block is the list's marker, and its heading heads the list (part 5a).
    assert.deepEqual(said, [], `the run reports nothing: ${JSON.stringify(said)}`);
    const marks = html.match(/\?\?[a-z]+:[^?]*\?\?/g) ?? [];
    assert.deepEqual(marks, [], `no mark on the page: the raw \\appendix stands nowhere (part 4): ${JSON.stringify(marks)}`);
    // The section after `\appendix` is an appendix, and the link to it still reaches it (part 4).
    assert.ok(/<book-part id="sec:appendix-a" book-part-type="appendix">/.test(html), 'the section after \\appendix is an appendix, with its id');
    assert.ok(html.includes('href="#sec:appendix-a"'), 'the link to it reaches it');
    // One "References", the list under it, before the appendix (part 5a).
    const headings = [...html.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    assert.equal(headings.filter((h) => h === 'References').length, 1, `one "References" heading: ${JSON.stringify(headings)}`);
    assert.ok(html.indexOf('<bibliography') < html.indexOf('<book-part id="sec:appendix-a"'), 'the list stands before the appendix');
    assert.equal(file.messages.length, 0, `rendering it says nothing: ${file.messages.map((m) => m.reason).join(' | ')}`);
    assert.equal((html.match(/class="xref"/g) ?? []).length, 10, 'all ten references resolve');
    assert.ok(!/\{#[a-z]+-/.test(html), 'no label shows as text');
    assert.deepEqual(html.match(/<equation-number>[^<]*/g), ['<equation-number>(1)'], 'only the labelled equation is numbered, as in Quarto');
    console.log('PASS: pandoc-import — the acceptance paper: every reference resolves, no label as text, the labelled equation alone numbered, the section after \\appendix an appendix, one "References" before it, and nothing lost');
  }

  // ── The split acceptance document (#665, reply 29-13): a paper of three files, written here, joined by
  //    `{{< include >}}` as Quarto joins them (the Quarto reader pastes the parts; its stored tree holds them).
  //    Every heading, every reference across the files resolved, and one list of references.
  {
    const dir = join(FIXTURES, 'import-readback', 'quarto', 'acceptance-split');
    const stored = JSON.parse(readFileSync(join(dir, 'paper.qmd.pandoc.json'), 'utf8'));
    assert.deepEqual(Object.keys(stored['included-sha256'] ?? {}), ['_methods.qmd', '_results.qmd'],
      'its stored tree holds the hash of each file it includes, so the read-back guard sees an edit to one');
    const said = [];
    const tree = convertPandoc(stored.tree, { table: 'quarto', onDropped: (m) => said.push(m), paths: { source: dir, target: dir } });
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dir });
    const html = String(file);
    const headings = [...html.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim());
    for (const h of ['Introduction', 'Methods', 'Results', 'References']) {
      assert.equal(headings.filter((x) => x.endsWith(h)).length, 1, `the heading ${h}, once: ${JSON.stringify(headings)}`);
    }
    assert.deepEqual([...html.matchAll(/<a [^>]*class="xref"[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]), ['Section 2', 'Section 3', 'Section 1', 'Equation 1', 'Section 2'],
      'every reference across the files resolves, numbered across them');
    assert.deepEqual(html.match(/\?\?[a-z]+:[^?]*\?\?/g) ?? [], [], 'no mark on the page');
    assert.equal((html.match(/<bibliography/g) ?? []).length, 1, 'one list of references');
    assert.ok(html.includes('Rivers at night') && html.includes('Watching rivers'), 'which lists the works cited in each file');
    assert.deepEqual(said, [], `nothing is lost: ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — the split acceptance document: three files, every heading, every reference across them, one list of references');
  }

  // ── The LaTeX acceptance file (#188, slice L1): an invented paper of my own, with one of each construct an
  //    ordinary LaTeX paper uses (`import-readback/latex/acceptance/paper.tex`; the read-back guard holds its
  //    law). Imported by the LaTeX table and rendered: every number is the one LaTeX's PDF prints (sections
  //    1, 2, 2.1, 3; equations (1) to (3), the unnumbered ones none; Definition 1, Theorem 1, Lemma 2;
  //    Figure 1; Table 1), every reference resolves, no mark is on the page (it is one of the acceptance set,
  //    #679; a reference to nothing is ref-to-nothing.tex's, below), and what is lost is exactly this list: what the rows of the tree
  //    see, and what Pandoc's log holds (slice L3), read with the paper's own text, as the command reads it.
  {
    const dir = join(FIXTURES, 'import-readback', 'latex', 'acceptance');
    const stored = JSON.parse(readFileSync(join(dir, 'paper.tex.pandoc.json'), 'utf8'));
    assert.equal(stored.from, detectFormat('paper.tex'), 'the acceptance paper is read with the reader for a .tex');
    const said = [];
    const source = { name: 'paper.tex', text: readFileSync(join(dir, 'paper.tex'), 'utf8') };
    const tree = convertPandoc(stored.tree, { table: 'latex', source, onDropped: (m) => said.push(m), paths: { source: dir, target: dir } });
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dir });
    const html = String(file);
    const message = (table, id) => INTERCHANGE[table].import.find((r) => r.id === id).message;
    const line = (id) => message('latex', id).replace(/\.$/, '');
    const LOST = [
      message('pandoc', 'figure-image-attributes'), // the figure's placement, [h]: how LaTeX set it, not what it is
      message('pandoc', 'table-alignment'), // the columns' alignment, lr: the same
      message('pandoc', 'bullet-list-loose'), // the space between the items Pandoc reads
      // Pandoc's log (slice L3): the packages, counted; and two commands of the body it skips, each how
      // LaTeX was told to set the page (centring; the citation style of natbib). `\maketitle` is taken and
      // nothing is said (L4): the page prints the title from <meta>.
      `${line('latex-package')}: \`amsmath.sty\`, \`amsthm.sty\`, \`graphicx.sty\`, \`natbib.sty\`, \`hyperref.sty\`, \`cleveref.sty\` (6 in all).`,
      `${line('latex-skipped')}: \`\\centering\` (2 times, lines 56, 61).`,
      `${line('latex-skipped')}: \`\\bibliographystyle{plainnat}\` (line 81).`,
    ];
    assert.deepEqual([...said].sort(), [...LOST].sort(), `the run reports exactly these losses: ${JSON.stringify(said)}`);
    assert.deepEqual(html.match(/\?\?[a-z]+:[^?]*\?\?/g), null, 'no mark on the page: every reference resolves');
    assert.deepEqual(file.messages.map((m) => m.reason), [], 'and rendering says nothing');
    assert.ok(!/\\label/.test(html), 'no \\label is left in the mathematics');
    assert.deepEqual(html.match(/<equation-number>[^<]*/g), ['<equation-number>(1)', '<equation-number>(2)', '<equation-number>(3)'],
      'three equation numbers, as in the PDF: \\[ … \\] and equation* have none, and the align one');
    assert.deepEqual(html.match(/<section-number>[^<]*/g), ['<section-number>1', '<section-number>2', '<section-number>2.1', '<section-number>3'], 'the sections are numbered as in the PDF');
    const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    for (const words of ['Definition 1.', 'Theorem 1 (Half-life).', 'Lemma 2.', 'Figure 1.', 'Table 1.', 'Section 2 states the model, and section 3 compares it',
      'Under (1), the excess temperature', 'By lemma 2 and Theorem 1, see also Equation (3).', 'as equation 1 and equation 3 predict']) {
      assert.ok(text.includes(words), `the page reads "${words}", as the PDF does (cleveref's "eqs. (1) and (3)" aside)`);
    }
    console.log('PASS: pandoc-import — the LaTeX acceptance paper: every number as LaTeX prints it, every reference resolved, no mark, its losses reported: three of the tree, three of Pandoc\'s log');
  }

  // ── A reference to nothing is marked (#679): out of the acceptance paper, where an author would not put one, and
  //    into a small LaTeX input of its own (`import-readback/latex/ref-to-nothing.tex`). The reference to the
  //    section that is there resolves; the one to a label that exists nowhere shows the engine's mark, where
  //    LaTeX prints "??", and rendering says so.
  {
    const dir = join(FIXTURES, 'import-readback', 'latex');
    const stored = JSON.parse(readFileSync(join(dir, 'ref-to-nothing.tex.pandoc.json'), 'utf8'));
    const source = { name: 'ref-to-nothing.tex', text: readFileSync(join(dir, 'ref-to-nothing.tex'), 'utf8') };
    const tree = convertPandoc(stored.tree, { table: 'latex', source, onDropped: () => {}, paths: { source: dir, target: dir } });
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dir });
    const html = String(file);
    assert.deepEqual(html.match(/\?\?[a-z]+:[^?]*\?\?/g), ['??xref: sec:nowhere??'], 'one mark: the reference to a label that exists nowhere');
    assert.ok(html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').includes('Section 1 is this one.'), 'the reference to the section that is there resolves (LaTeX\'s ~ a space that does not break)');
    assert.deepEqual(file.messages.map((m) => m.reason), ['Reference target not found: sec:nowhere'], 'and rendering says so, and nothing else');
    console.log('PASS: pandoc-import — a reference to nothing is marked, in a small LaTeX input of its own (#679)');
  }

  // ── the warning for front-matter fields names them (Ariel, 2026-12-12: "just report what actually
  //    happened"; notes/specs/interchange.md, "Import loss accounting"). The main row of the metadata
  //    takes every entry with no row of its own, and its one line names those entries, in order.
  {
    const said = [];
    const meta = {
      title: { t: 'MetaInlines', c: [S('A'), SP, S('Title')] },
      'custom-setting': { t: 'MetaString', c: 'x' },
      'other-key': { t: 'MetaBool', c: true },
    };
    convertPandoc({ meta, blocks: [] }, { onDropped: (m) => said.push(m) });
    const row = INTERCHANGE.pandoc.import.find((r) => r.id === 'meta');
    const line = `${row.message.replace(/\.$/, '')}: \`custom-setting\`, \`other-key\`.`;
    assert.deepEqual(said, [line], `one line names the fields not imported: ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — the warning for front-matter fields names them, in one line');
  }

  // ── checklist item 7 on #187: a .qmd keeps its quotation marks as typed. Read from the stored tree
  //    of the read-back input, which is made with the reader `enscribe import` uses for a .qmd.
  {
    const treeOf = (rel) => JSON.parse(readFileSync(join(FIXTURES, 'import-readback', 'findings', rel, 't.qmd.pandoc.json'), 'utf8'));
    const quotes = treeOf('07-quotes');
    assert.equal(quotes.from, detectFormat('t.qmd'), 'the quotes input is read with the reader for a .qmd');
    assert.equal(tagged(convertPandoc(quotes.tree, { table: 'quarto' }), 'q').length, 0, 'a quoted phrase in a .qmd is not a <q> element: its marks are typed');
    console.log('PASS: pandoc-import — a .qmd keeps its quotation marks as typed (#187 item 7)');
  }

  // ── a link to a heading reaches it. A .qmd's headings keep the ids Pandoc gives them, as Quarto's do:
  //    an author links to them, by address (`[the methods](#methods)`) or by Pandoc's short form
  //    (`[Methods]`), whose address Pandoc fills from the id (the review of part 2, 2026-12-12).
  {
    const stored = JSON.parse(readFileSync(join(FIXTURES, 'import-readback', 'shapes', 'link-to-heading.qmd.pandoc.json'), 'utf8'));
    assert.equal(stored.from, detectFormat('t.qmd'), 'the input is read with the reader for a .qmd');
    const tree = convertPandoc(stored.tree, { table: 'quarto' });
    const ids = new Set(tagged(tree, 'section').map((n) => n.id).filter(Boolean));
    const targets = tagged(tree, 'a').map((n) => n.kwargs?.href ?? n.positional?.[0]);
    assert.equal(targets.length, 2, `both links come through: ${JSON.stringify(targets)}`);
    for (const href of targets) assert.ok(href?.startsWith('#') && ids.has(href.slice(1)), `the link to ${href} reaches a heading with that id (ids: ${[...ids].join(', ')})`);
    console.log('PASS: pandoc-import — a link to a heading of a .qmd reaches it, by address and by Pandoc\'s short form');
  }

  // ── structure + inline + metadata ────────────────────────────────────────
  {
    const ast = {
      meta: {
        title: { t: 'MetaInlines', c: [S('A'), SP, S('Paper')] },
        author: { t: 'MetaList', c: [{ t: 'MetaInlines', c: [S('Ada'), SP, S('Lovelace')] }] },
        date: { t: 'MetaString', c: '2024-03-01' },
        bibliography: { t: 'MetaInlines', c: [S('refs.bib')] },
      },
      blocks: [
        { t: 'Header', c: [1, A('intro'), [S('Introduction')]] },
        { t: 'Para', c: [S('Text'), SP, { t: 'Strong', c: [S('bold')] }, SP, { t: 'Emph', c: [S('italic')] }, SP,
          { t: 'Strikeout', c: [S('struck')] }, SP, { t: 'Superscript', c: [S('2')] }, SP,
          { t: 'Math', c: [{ t: 'InlineMath' }, 'x^2'] }, SP, { t: 'Code', c: [A(), 'f()'] }, SP,
          { t: 'Cite', c: [[{ citationId: 'smith2020', citationMode: { t: 'NormalCitation' } }], [S('[1]')]] },
          { t: 'Note', c: [{ t: 'Para', c: [S('A'), SP, S('footnote.')] }] }] },
        { t: 'Para', c: [{ t: 'Math', c: [{ t: 'DisplayMath' }, 'E = mc^2'] }] },
        { t: 'Header', c: [2, A('m'), [S('Methods')]] },
        { t: 'BulletList', c: [[{ t: 'Plain', c: [S('one')] }], [{ t: 'Plain', c: [S('two')] }]] },
        { t: 'Para', c: [{ t: 'Image', c: [A('fig1'), [S('A'), SP, S('caption')], ['img.png', '']] }] },
        { t: 'CodeBlock', c: [[A()[0], ['python'], []], 'print(1)'] },
        { t: 'Para', c: [{ t: 'Link', c: [A(), [S('link')], ['http://x.com', '']] }] },
        { t: 'BlockQuote', c: [{ t: 'Para', c: [S('quoted')] }] },
        { t: 'HorizontalRule' },
      ],
    };
    const tree = convertPandoc(ast);

    assert.equal(tagged(tree, 'title')[0] && 1, 1, 'title from meta');
    assert.equal(tagged(tree, 'author').length, 1, 'author from meta');
    assert.equal(tagged(tree, 'date').length, 1, 'date from meta');
    assert.equal(tagged(tree, 'section').length, 1, 'Header level 1 → section');
    assert.equal(tagged(tree, 'sub-section').length, 1, 'Header level 2 → sub-section');
    assert.equal(tagged(tree, 'section')[0].id, 'intro', 'header id preserved');
    assert.equal(tagged(tree, 'b').length, 1, 'Strong → b');
    assert.equal(tagged(tree, 'i').length, 1, 'Emph → i');
    assert.equal(tagged(tree, 's').length, 1, 'Strikeout → s');
    assert.equal(tagged(tree, 'sup').length, 1, 'Superscript → sup');
    assert.equal(tagged(tree, 'inline-math').length, 1, 'InlineMath → inline-math');
    assert.equal(tagged(tree, 'display-math').length, 1, 'DisplayMath → display-math');
    assert.deepEqual(tagged(tree, 'cite')[0].atRefs, ['smith2020'], 'Cite → <cite @key>');
    assert.equal(tagged(tree, 'note').length, 1, 'Note → note');
    assert.equal(tagged(tree, 'a')[0].kwargs.href, 'http://x.com', 'Link → a href');
    assert.equal(tagged(tree, 'fig')[0].kwargs.src, 'img.png', 'standalone Image → fig src');
    // Part 3b of pandoc-mapper: the document's bibliography is named, not copied (Q1), and the
    // pipeline places the list of references, so no <bibliography> is written.
    assert.equal(tagged(tree, 'library')[0]?.kwargs.src, 'refs.bib', 'bibliography: refs.bib → <library src=refs.bib>');
    assert.equal(tagged(tree, 'bibliography').length, 0, 'no <bibliography> is written: the pipeline places the list');
    assert.ok(tree.children.some((n) => n.type === 'thematicBreak'), 'HorizontalRule → thematic break');
    assert.ok(tagged(tree, 'list').length > 0 && tagged(tree, 'list')[0].content.every((item) => item.tagname === 'li'), 'BulletList → <list> holding <li> tags (#484)');
    assert.ok(tagged(tree, 'code-block').some((n) => n.positional?.[0] === 'python'), 'CodeBlock → <code-block> (its language), the code block the gate keeps (#480)');
    console.log('PASS: pandoc structure + inline + metadata conversion');
  }

  // ── renders cleanly + serializes to .emd ─────────────────────────────────
  {
    const ast = { blocks: [
      { t: 'Header', c: [1, A('intro'), [S('Intro')]] },
      { t: 'Para', c: [{ t: 'Strong', c: [S('bold')] }, SP, { t: 'Math', c: [{ t: 'InlineMath' }, 'a^2'] }] },
    ] };
    assert.equal(errorNodes(convertPandoc(ast)).length, 0, 'no error nodes');
    // .emd from a fresh tree — runSync (below) mutates the tree in place.
    const emd = serializeCanonical(convertPandoc(ast));
    assert.ok(emd.includes('<section #intro | Intro>') && emd.includes('<$a^2$>'), '.emd is canonical');
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(convertPandoc(ast)));
    assert.ok(html.includes('<b>bold</b>'), 'renders bold');
    assert.ok(html.includes('katex'), 'renders math via KaTeX');
    assert.match(html, /<section-title>\s*<h2>Intro<\/h2>/, 'renders the section');
    console.log('PASS: pandoc import renders + serializes');
  }

  // ── tables: simple → CSV, complex (colspan) → raw HTML ───────────────────
  {
    const simple = { t: 'Table', c: [A('t1'),
      [null, [{ t: 'Plain', c: [S('Cap')] }]],
      [[colspec, { t: 'ColWidthDefault' }], [colspec, { t: 'ColWidthDefault' }]],
      [A(), [row([cell([S('A')]), cell([S('B, x')])])]],
      [[A(), 0, [], [row([cell([S('1')]), cell([S('2')])])]]],
      [A(), []]] };
    const complex = { t: 'Table', c: [A('t2'), [null, []],
      [[colspec, { t: 'ColWidthDefault' }], [colspec, { t: 'ColWidthDefault' }]],
      [A(), [row([cellSpan([S('spanning')], 2)])]],
      [[A(), 0, [], [row([cell([S('1')]), cell([S('2')])])]]],
      [A(), []]] };
    const tree = convertPandoc({ blocks: [simple, complex] });
    const tbls = tagged(tree, 'table');
    assert.equal(tbls[0].content, 'A,"B, x"\n1,2', 'simple table → CSV (comma cell quoted)');
    assert.deepEqual(tbls[0].positional, ['csv'], 'simple table is csv format');
    assert.equal(contentWords(tbls[0], 'caption'), 'Cap', 'table caption, carried beside its rows');
    assert.equal(tbls[1].positional.length, 0, 'complex table → no-format (raw HTML)');
    assert.ok(/colspan="2"/.test(tbls[1].content), 'complex table keeps colspan');
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    console.log('PASS: pandoc table conversion (CSV / raw HTML)');
  }

  // ── #516: under +parse-text the head row is read as markup, so the importer writes it as source ──
  // A column whose body cells hold markup and whose head cannot name it (here, an empty head) makes the importer write
  // +parse-text. The head row is then read as markup too, so a head `2*3*4` must show as typed. Inputs of my own.
  {
    const table = { t: 'Table', c: [A(), [null, []], [[colspec, { t: 'ColWidthDefault' }], [colspec, { t: 'ColWidthDefault' }]],
      [A(), [row([cell([]), cell([S('2*3*4')])])]],
      [[A(), 0, [], [row([cell([{ t: 'Emph', c: [S('Poa')] }]), cell([S('7')])])]]],
      [A(), []]] };
    const tree = convertPandoc({ meta: {}, blocks: [table] });
    const [csvTable] = tagged(tree, 'table');
    assert.equal(csvTable.booleans?.['parse-text'], true, 'an empty head over a column with markup: the importer writes +parse-text');
    const html = String(renderArticleTreeFile(structuredClone(tree), {}));
    const heads = [...html.matchAll(/<th>([\s\S]*?)<\/th>/g)].map((m) => m[1].trim());
    assert.deepEqual(heads, ['', '2*3*4'], `the head row shows what the file holds: ${JSON.stringify(heads)}`);
    assert.ok(/<td><i>Poa<\/i><\/td>/.test(html.replace(/>\s+</g, '><')), 'the body cell keeps its italics');
    console.log('PASS: pandoc-import — under +parse-text the head row is written as source, so it shows what the file holds (#516)');
  }

  // ── A display that is one whole environment (interchange.md, "The table of Pandoc's tree"; #543) ──
  // Pandoc 3.10's LaTeX reader keeps a numbered equation's environment inside the mathematics; the display
  // takes the environment's word and its body, so the page shows one number, Enscribe's, not KaTeX's too.
  {
    const para = (...inl) => ({ t: 'Para', c: inl });
    const math = (tex) => ({ t: 'Math', c: [{ t: 'DisplayMath' }, tex] });
    const ast = { 'pandoc-api-version': [1, 23, 1, 2], meta: {}, blocks: [
      para(math('\\begin{equation}\na = b\n\\end{equation}')),
      para(math('\\begin{align}\nc &= d \\\\\ne &= f\n\\end{align}')),
      para(math('\\begin{equation*}\ng = h\n\\end{equation*}')),
      para(math('\\begin{aligned} i &= j \\end{aligned}')),
      para(math('\\begin{pmatrix*}[r] 1 & -2 \\end{pmatrix*}')),
    ] };
    const tree = convertPandoc(ast, { onDropped: () => {} });
    const [eq, al, star, aligned, mstar] = tree.children;
    assert.deepEqual([eq.tagname, eq.positional, eq.content.trim()], ['display-math', ['equation'], 'a = b'], 'an equation environment is the display with its word, its body the content');
    assert.deepEqual([al.positional, al.content.includes('\\begin')], [['align'], false], 'an align environment is the display with the word align');
    // Whether a display is numbered is each format's convention (LaTeX by environment, Quarto by label), so the
    // word is written without its star; a star that is not LaTeX's numbering star (mathtools') is no word.
    assert.deepEqual(star.positional, ['equation'], 'a starred environment takes its word without the star');
    assert.ok(mstar.content.includes('\\begin{pmatrix*}') && mstar.positional.length === 0, 'a mathtools star (pmatrix*) is no word: the TeX stays as written');
    assert.ok(aligned.content.includes('\\begin{aligned}') && aligned.positional.length === 0, 'a word Enscribe has no entry for (aligned) stays in the TeX');
    const numbersOf = (t) => {
      const page = String(renderArticleTreeFile(t, { assetsDir: '.' }));
      return { page, numbers: [...page.matchAll(/<equation-number>([^<]*)<\/equation-number>/g)].map((m) => m[1]) };
    };
    // The table of Pandoc's tree sets nothing for numbering, so these unlabelled displays have no number (#836).
    const bare = numbersOf(structuredClone(tree));
    assert.deepEqual(bare.numbers, [], `no label and no setting: no number: ${JSON.stringify(bare.numbers)}`);
    // With the document's setting, one number each, Enscribe's, by the setting, as LaTeX's own table writes it.
    const set = structuredClone(tree);
    set.children.unshift({ ...makeTag('config', [], { kwargs: { 'number-equations': 'true' } }), selfClosing: true, content: null });
    const { page: html, numbers } = numbersOf(set);
    assert.deepEqual(numbers, ['(1)', '(2)', '(3)', '(4)', '(5)'], `one number each, Enscribe's, by the document's setting: ${JSON.stringify(numbers)}`);
    assert.ok(!/class="tag"/.test(html) && !/class="tag"/.test(bare.page), 'and the mathematics engine prints no number of its own');
    const emd = writeImported(structuredClone(tree), new VFile({ path: 'x.emd' }), null);
    assert.ok(/<display-math align>/.test(emd) && !/-numbered/.test(emd), `the .emd writes the word, and no flag of numbering: ${emd}`);
    // A labelled Quarto display holding a starred environment: Quarto numbers a labelled equation, so it keeps its
    // label as its id and its number, and a reference to it its word and number.
    const q = convertPandoc({ meta: {}, blocks: [
      para(math('\\begin{gather*} m = n \\end{gather*}'), { t: 'Space' }, { t: 'Str', c: '{#eq-star}' }),
      para({ t: 'Str', c: 'See' }, { t: 'Space' }, { t: 'Cite', c: [[{ citationId: 'eq-star', citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 0, citationHash: 0 }], [{ t: 'Str', c: '@eq-star' }]] }),
    ] }, { table: 'quarto', onDropped: () => {} });
    const qmath = q.children.find((c) => c.tagname === 'display-math');
    assert.ok(qmath.id === 'eqn:star' && qmath.positional[0] === 'gather' && qmath.booleans?.numbered !== false, `the labelled starred display keeps its id and is not unnumbered: ${JSON.stringify({ id: qmath.id, positional: qmath.positional, booleans: qmath.booleans })}`);
    const qhtml = String(renderArticleTreeFile(structuredClone(q), { assetsDir: '.' }));
    assert.ok(/class="xref"[^>]*>Equation 1</.test(qhtml), `and a reference to it prints its word and number: ${(qhtml.match(/class="xref"[^>]*>[^<]*</) ?? [''])[0]}`);
    console.log('PASS: pandoc-import — a display that is one whole environment takes its word; one number each, none from the mathematics engine');
  }

  // ── The LaTeX table ("The LaTeX table", notes/specs/interchange.md): a .tex is read by it, with its reader;
  //    an article numbers its sections; each label is renamed by the element it names (`labels: target`).
  {
    const str = (w) => ({ t: 'Str', c: w });
    const head = (id, words) => ({ t: 'Header', c: [1, [id, [], []], [str(words)]] });
    assert.equal(tableFor('paper.tex'), 'latex', 'a .tex is read by the LaTeX table');
    assert.equal(tableFor('paper.latex'), 'latex', 'and a .latex');
    assert.equal(detectFormat('paper.tex'), 'latex-auto_identifiers', 'with its reader');
    const tree = convertPandoc({ meta: {}, blocks: [
      head('intro', 'Intro'),
      { t: 'Para', c: [{ t: 'Link', c: [['', [], []], [str('the start')], ['#intro', '']] }] },
      head('0th', 'Zero'),
    ] }, { table: 'latex', onDropped: () => {} });
    const config = tree.children.find((c) => c.tagname === 'config');
    assert.equal(config?.kwargs['number-sections'], 'true', 'an article numbers its sections');
    const sections = tree.children.filter((c) => c.tagname === 'section');
    assert.deepEqual(sections.map((c) => c.id), ['sec:intro', 'sec:0th'], 'each section\'s label takes the section\'s prefix');
    const link = tree.children.find((c) => c.type === 'paragraph').children[0];
    assert.equal(link.kwargs.href, '#sec:intro', 'a link to a label follows it');
    console.log('PASS: pandoc-import — the LaTeX table reads a .tex: its reader, an article\'s numbered sections, labels renamed by their target');
  }

  // ── The LaTeX table's displays ("The LaTeX table"): LaTeX numbers by environment; a \label is the id;
  //    \nonumber, \tag, several labels, rows; and multline, written as gather (Pandoc's table, Q1).
  {
    const M = (tex) => ({ t: 'Para', c: [{ t: 'Math', c: [{ t: 'DisplayMath' }, tex] }] });
    const said = [];
    const tree = convertPandoc({ meta: {}, blocks: [
      M('\\begin{equation}\n\\label{eq:newton}\nE = mc^2\n\\end{equation}'),
      M('t = 1'),
      M('\\begin{equation*}\nk = 2\n\\end{equation*}'),
      M('\\begin{pmatrix} 1 & 2 \\end{pmatrix}'),
      M('\\begin{align}\nE &= m c u \\label{eq:energy}\\\\\nP &= x \\nonumber\n\\end{align}'),
      M('\\begin{equation}\na = b \\nonumber\n\\end{equation}'),
      M('\\begin{equation}\nc = d \\tag{$\\ast$}\\label{eq:tag}\n\\end{equation}'),
      M('\\begin{gather}\ne = f \\label{eq:g1}\\\\\ng = h \\label{eq:g2}\n\\end{gather}'),
      M('\\begin{multline}\ni = j \\\\ + k\n\\end{multline}'),
      M('\\begin{multline*}\nl = m \\\\ + n\n\\end{multline*}'),
      { t: 'Para', c: [{ t: 'Link', c: [['', [], []], [{ t: 'Str', c: 'row' }], ['#eq:g2', '']] }] },
    ] }, { table: 'latex', onDropped: (m) => said.push(m) });
    const maths = tagged(tree, 'display-math');
    const view = (m) => [m.id ?? null, m.positional[0] ?? null, m.booleans?.numbered === false ? 'unnumbered' : 'numbered'];
    assert.deepEqual(maths.map(view), [
      ['eqn:newton', 'equation', 'numbered'],
      [null, null, 'unnumbered'],
      [null, 'equation', 'unnumbered'],
      [null, 'pmatrix', 'unnumbered'],
      ['eqn:energy', 'align', 'numbered'],
      [null, 'equation', 'unnumbered'],
      ['eqn:tag', 'equation', 'unnumbered'],
      ['eqn:g1', 'gather', 'numbered'],
      [null, 'gather', 'numbered'],
      [null, 'gather', 'unnumbered'],
    ], `each display: its label, its word, numbered as LaTeX numbers it: ${JSON.stringify(maths.map(view))}`);
    assert.ok(maths.every((m) => !/\\label|\\begin\{multline/.test(m.content)), 'no \\label and no multline is left in the TeX');
    const link = tree.children.find((c) => c.type === 'paragraph' && c.children[0]?.tagname === 'a').children[0];
    assert.equal(link.kwargs.href, '#eqn:g1', 'a link to the label of another row of a display reaches the display');
    const message = (table, id) => INTERCHANGE[table].import.find((r) => r.id === id).message;
    for (const [table, id] of [['latex', 'latex-math-tag'], ['latex', 'math-display-tex-labels'], ['latex', 'latex-math-rows'], ['pandoc', 'math-display-multline']]) {
      assert.ok(said.includes(message(table, id)), `the loss of ${id} is reported: ${JSON.stringify(said)}`);
    }
    const html = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: '.' }));
    const numbers = [...html.matchAll(/<equation-number>([^<]*)<\/equation-number>/g)].map((m) => m[1]);
    assert.deepEqual(numbers, ['(1)', '(2)', '(3)', '(4)'], `four numbers, as LaTeX numbers the displays (rows aside): ${JSON.stringify(numbers)}`);
    assert.ok(!/color:#cc0000|katex-error/.test(html), 'and nothing the mathematics engine cannot read');
    console.log('PASS: pandoc-import — LaTeX displays: numbered by environment, the label the id, \\nonumber, \\tag, several labels, rows, multline as gather');
  }

  // ── The LaTeX table's references ("The LaTeX table"): \ref and \vref the number after the author's word;
  //    \eqref the number in parentheses; \autoref and \cref Enscribe's word; \cref{a,b} one each; \Cref reported.
  {
    const str = (w) => ({ t: 'Str', c: w });
    const sp = { t: 'Space' };
    const xref = (type, labels, words) => ({ t: 'Link', c: [['', [], [['reference-type', type], ['reference', labels]]], [str(words)], [`#${labels}`, '']] });
    const said = [];
    const tree = convertPandoc({ meta: {}, blocks: [
      { t: 'Header', c: [1, ['sec:m', [], []], [str('Methods')]] },
      { t: 'Para', c: [{ t: 'Math', c: [{ t: 'DisplayMath' }, '\\begin{equation}\\label{eq:a}\na = b\n\\end{equation}'] }] },
      { t: 'Para', c: [str('Section '), xref('ref', 'sec:m', '1'), str(','), sp, xref('eqref', 'eq:a', '[eq:a]'), str(','), sp,
        xref('ref+label', 'sec:m', '1'), str(','), sp, xref('ref+Label', 'sec:m', '1'), str(','), sp,
        xref('ref+label', 'sec:m,eq:a', '[sec:m,eq:a]'), str(','), sp, str('Section '), xref('ref', 'sec:nowhere', '[sec:nowhere]'), str('.')] },
    ] }, { table: 'latex', onDropped: (m) => said.push(m) });
    const para = tree.children.filter((c) => c.type === 'paragraph').pop();
    const xrefs = tagged(para, 'xref').map((r) => [r.atRefs[0], r.kwargs.format ?? null]);
    assert.deepEqual(xrefs, [['sec:m', 'number'], ['eqn:a', 'number'], ['sec:m', null], ['sec:m', null], ['sec:m', null], ['eqn:a', null], ['sec:nowhere', 'number']],
      `each reference: its target renamed with its element, the number alone where the author typed the word: ${JSON.stringify(xrefs)}`);
    assert.ok(!tagged(para, 'a').length, 'no reference is left a link with frozen words');
    const capital = INTERCHANGE.latex.import.find((r) => r.id === 'latex-autoref-capital').message;
    assert.deepEqual(said, [capital], `the one loss is \\Cref's capital: ${JSON.stringify(said)}`);
    const html = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: '.' }));
    const text = html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    assert.ok(text.includes('Section 1, (1), section 1, section 1, section 1 and equation 1, Section ??xref: sec:nowhere??.'),
      `the page reads as LaTeX prints it, the missing label marked: ${text.slice(text.indexOf('Section 1,'), text.indexOf('Section 1,') + 120)}`);
    console.log('PASS: pandoc-import — LaTeX references: \\ref, \\eqref, \\autoref, \\cref, \\cref{a,b}, \\Cref reported, a label that names nothing marked');
  }

  // ── The LaTeX table's theorems and proofs ("The LaTeX table"), as Pandoc's LaTeX reader prints them.
  {
    const str = (w) => ({ t: 'Str', c: w });
    const sp = { t: 'Space' };
    const words = (...ws) => ws.flatMap((w, i) => (i ? [sp, str(w)] : [str(w)]));
    const div = (id, classes, blocks) => ({ t: 'Div', c: [[id, classes, []], blocks] });
    const head = (name, n) => ({ t: 'Strong', c: [str(name), sp, str(String(n))] });
    const xref = (type, label, w) => ({ t: 'Link', c: [['', [], [['reference-type', type], ['reference', label]]], [str(w)], [`#${label}`, '']] });
    const said = [];
    const tree = convertPandoc({ meta: {}, blocks: [
      div('thm:half', ['theorem'], [{ t: 'Para', c: [head('Theorem', 1), sp, str('(Half-life).'), sp, sp, { t: 'Emph', c: words('It', 'halves.') }] }]),
      div('lem:mono', ['lemma'], [{ t: 'Para', c: [head('Lemma', 2), str('.'), sp, sp, { t: 'Emph', c: words('It', 'never', 'crosses.') }] }]),
      div('def:excess', ['definition'], [{ t: 'Para', c: [head('Definition', 1), str('.'), sp, sp, ...words('The', 'excess.')] }]),
      div('', ['proof'], [{ t: 'Para', c: [{ t: 'Emph', c: [str('Proof.')] }, sp, ...words('Substitute', 'it.'), str(' ◻')] }]),
      div('', ['proof'], [{ t: 'Para', c: [{ t: 'Emph', c: [str('Proof'), sp, str('of'), sp, xref('ref+label', 'thm:half', '1'), str('.')] }, sp, ...words('Trivial.'), str(' ◻')] }]),
      div('conj:a', ['conjecture'], [{ t: 'Para', c: [head('Conjecture', 1), str('.'), sp, { t: 'Emph', c: words('Hard.') }] }]),
      div('conj:b', ['conjecture'], [{ t: 'Para', c: [head('Conjecture', 2), str('.'), sp, { t: 'Emph', c: words('Harder.') }] }]),
      div('both', ['theorem', 'lemma'], [{ t: 'Para', c: words('Two', 'kinds.') }]),
      { t: 'Para', c: [xref('ref', 'thm:half', '1'), sp, xref('ref', 'conj:a', '1')] },
    ] }, { table: 'latex', onDropped: (m) => said.push(m) });
    const [thm, lem, def, proof, titled] = tree.children.filter((c) => c.tagname !== 'config');
    assert.deepEqual([thm.tagname, thm.id, contentWords(thm, 'name')], ['theorem', 'thm:half', 'Half-life'], 'a theorem: its label its id, its title its name');
    assert.deepEqual([lem.tagname, lem.id, def.tagname, def.id], ['lemma', 'lem:mono', 'definition', 'def:excess'], 'a lemma and a definition');
    const wordsIn = (node) => JSON.stringify(node.content).match(/"value":"([^"]*)"/g)?.join(' ') ?? '';
    assert.ok(!/Theorem|Half-life\)/.test(wordsIn(thm)) && !tagged(thm, 'i').length, `what Pandoc printed at its head, and the italics of its style, are taken in: ${wordsIn(thm)}`);
    assert.ok(!/Definition/.test(wordsIn(def)) && /excess/.test(wordsIn(def)), 'a definition keeps its words, not its printed head');
    assert.ok(proof.tagname === 'proof' && !/Proof|◻/.test(wordsIn(proof)) && /Substitute/.test(wordsIn(proof)), `a proof: its printed head and its box are taken in: ${wordsIn(proof)}`);
    // One builder for every format: a title is the `<name>` child, read as any inline content is (#850): a reference
    // in it is a reference, and nothing is said of it.
    const nameChild = (n) => (Array.isArray(n.content) ? n.content : []).find((c) => c?.tagname === 'name');
    assert.deepEqual([titled.tagname, tagged({ type: 'root', children: [nameChild(titled)] }, 'xref').map((r) => r.atRefs[0])], ['proof', ['thm:half']], 'a proof titled with a reference keeps the reference');
    const message = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message;
    assert.ok(!said.some((m) => /keeps only its words/.test(m)), `and says nothing of it: ${JSON.stringify(said)}`);
    // The rows of one line, of every table, say one thing; the importer refuses a table where one of them says another.
    const rowsNow = INTERCHANGE.latex.import;
    const everyRow = Object.values(INTERCHANGE).flatMap((t) => t.import ?? []);
    assert.deepEqual(sameLineProblems(everyRow), [], 'the rows of one line say one thing');
    const falseRows = everyRow.map((r) => (r.id === 'latex-theorem-unknown' ? { ...r, message: 'A statement is lost.' } : r));
    assert.equal(sameLineProblems(falseRows).length, 1, 'and the importer refuses a table where one of them says another');
    // A line said for every format names no format, and nothing only one format has (reply 32-6).
    const named = rowsNow.map((r) => (r.id === 'latex-theorem-unknown' ? { ...r, message: 'A LaTeX environment of no kind is kept.' } : r));
    assert.equal(sameLineProblems(named).length, 1, 'the importer refuses a shared line that names a format');
    const unknown = said.filter((m) => m.startsWith(message('latex-theorem-unknown').replace(/\.$/, '')));
    assert.deepEqual(unknown, [`${message('latex-theorem-unknown').replace(/\.$/, '')}: \`conjecture\`.`, `${message('latex-theorem-unknown').replace(/\.$/, '')}: \`conjecture\`.`],
      `an environment of a name no row knows: its line names it, once for each (the run counts them): ${JSON.stringify(said)}`);
    assert.ok(!tree.children.some((c) => c.id === 'conj:a'), 'its label is not kept');
    const tie = said.find((m) => m.includes('is marked as both'));
    assert.equal(tie, 'A block is marked as both `theorem` and `lemma`, and Enscribe cannot tell which it is; it is imported as plain content. [rows latex-theorem, latex-lemma]',
      'a block of two kinds: the author\'s line, the rows in brackets');
    assert.ok(tagged(tree, 'lost').some((m) => JSON.stringify(m).includes('is marked as both')), 'and a loss mark where it stood');
    const html = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: '.' })).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
    assert.ok(/Theorem 1 \(Half-life\)\./.test(html) && /Lemma 2\./.test(html) && /Definition 1\./.test(html), 'they number as LaTeX numbers them (a lemma shares the theorems\' counter)');
    assert.ok(/1 \?\?xref: conj:a\?\?/.test(html), `a reference to the conjecture shows as missing, as its line said: ${html.slice(-200)}`);
    // From the review: amsthm's remark style prints its head in italics; only the plain style's italics are
    // Pandoc's, so an author's own emphasis in another kind stays; a title holding parentheses is read whole.
    const said2 = [];
    const more = convertPandoc({ meta: {}, blocks: [
      div('lem:r', ['lemma'], [{ t: 'Para', c: [{ t: 'Emph', c: [str('Lemma'), sp, str('3')] }, sp, str('(Remark'), sp, str('styled).'), sp, sp, ...words('Plain', 'words.')] }]),
      div('n:a', ['note'], [{ t: 'Para', c: [{ t: 'Emph', c: [str('Note'), sp, str('1')] }, str('.'), sp, sp, ...words('A', 'remark.')] }]),
      div('def:e', ['definition'], [{ t: 'Para', c: [head('Definition', 2), str('.'), sp, sp, { t: 'Emph', c: words('All', 'of', 'it', 'emphasised.') }] }]),
      div('', ['proof'], [{ t: 'Para', c: [{ t: 'Emph', c: [str('Proof.')] }, sp, { t: 'Emph', c: words('An', 'emphasised', 'proof.') }] }]),
      div('thm:s', ['theorem'], [{ t: 'Para', c: [head('Theorem', 4), sp, ...words('(Theorem', 'of', 'Smith', '(1990)', 'on', 'sums).'), sp, sp, { t: 'Emph', c: words('Sums', 'are', 'finite.') }] }]),
    ] }, { table: 'latex', onDropped: (m) => said2.push(m) });
    const [rem, note, defE, proofE, smith] = more.children.filter((c) => c.tagname !== 'config');
    assert.deepEqual([rem.tagname, rem.id, contentWords(rem, 'name')], ['lemma', 'lem:r', 'Remark styled'], 'a remark-style head (in italics) is taken in, its title the name');
    assert.ok(!/Lemma/.test(wordsIn(rem)), `and is not left in the body: ${wordsIn(rem)}`);
    assert.ok(said2.some((m) => m.endsWith('`note`.')), `a remark-style environment of a name no row knows is named: ${JSON.stringify(said2)}`);
    assert.equal(tagged(defE, 'i').length, 1, 'an author\'s emphasis in a definition (no plain style) is kept');
    assert.equal(tagged(proofE, 'i').length, 1, 'and in a proof');
    assert.equal(contentWords(smith, 'name'), 'Theorem of Smith (1990) on sums', 'a title holding parentheses is read whole');
    assert.ok(/Sums are finite/.test(wordsIn(smith)) && !/on sums\)/.test(wordsIn(smith)), `and the statement is the statement: ${wordsIn(smith)}`);
    console.log('PASS: pandoc-import — LaTeX theorems and proofs: the label the id, the title the name, the printed head taken in; an unknown environment named; a block of two kinds told');
  }

  // ── What the LaTeX reader leaves out ("The LaTeX table", #647, #652): each entry of Pandoc's log, beside
  //    the tree, by a row of the LaTeX table; where it stands read from the main file (the line of
  //    \begin{document}, the lines that read files in); the comments of the main file's body counted. An
  //    entry of a type no row takes is not read. Every entry and comment is a node the rows take (onTaken).
  {
    const text = [
      '\\documentclass{article}', // 1
      '\\usepackage{tikz}', // 2
      '\\usepackage{mystyle}', // 3
      '\\geometry{margin=1in} % the page: a comment of the preamble, not counted', // 4
      '\\input{mydefs}', // 5
      '\\newcommand{\\appendix}{Mine}', // 6
      '\\newcommand{\\twice}{a}', // 7
      '\\newcommand{\\twice}{b}', // 8
      '\\begin{document}', // 9
      'Text. % a comment at a line\'s end', // 10
      '% a comment on its own line', // 11
      'Half: 50\\% and \\verb|%| and \\url{https://example.org/a%20b} and \\href{https://example.org/c%20d}{e}.', // 12
      '\\begin{verbatim}', // 13
      'a % inside verbatim', // 14
      '\\end{verbatim}', // 15
      '\\vspace{2em}\\noindent Set close. \\vspace{1em}', // 16
      '\\input{part}', // 17
      '\\input{missing}', // 18
      '\\begin{tikzpicture}', // 19
      '\\draw (0,0);', // 20
      '\\end{tikzpicture}', // 21
      '\\end{document}', // 22
    ].join('\n');
    const e = (type, fields) => ({ type, verbosity: 'INFO', ...fields });
    const log = [
      e('CouldNotLoadIncludeFile', { path: 'tikz.sty', source: 'doc.tex', line: 2 }),
      e('SkippedContent', { contents: '\\setlength{\\parskip}{1em}', source: 'mystyle.sty', line: 2 }),
      e('SkippedContent', { contents: '\\geometry{margin=1in}', source: 'doc.tex', line: 4 }),
      e('SkippedContent', { contents: '\\setlength{\\parindent}{0pt}', source: 'mydefs.tex', line: 2 }),
      e('MacroAlreadyDefined', { name: '\\appendix', source: 'doc.tex', line: 6, verbosity: 'WARNING' }),
      e('MacroAlreadyDefined', { name: '\\twice', source: 'doc.tex', line: 8, verbosity: 'WARNING' }),
      e('SkippedContent', { contents: '\\vspace{2em}', source: 'doc.tex', line: 16 }),
      e('SkippedContent', { contents: '\\noindent ', source: 'doc.tex', line: 16 }),
      e('SkippedContent', { contents: '\\vspace{1em}', source: 'doc.tex', line: 16 }),
      e('SkippedContent', { contents: '\\vspace{3em}', source: 'part.tex', line: 1 }),
      e('CouldNotLoadIncludeFile', { path: 'missing.tex', source: 'doc.tex', line: 18, verbosity: 'WARNING' }),
      e('SkippedContent', { contents: '\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}', source: 'doc.tex', line: 19 }),
      e('UnusualEntry', { contents: 'x', source: 'doc.tex', line: 12 }), // a type no row takes: not read
    ];
    const said = [];
    const taken = [];
    convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('Text.')] }], log }, { table: 'latex', source: { name: 'doc.tex', text },
      onDropped: (m) => said.push(m), onTaken: (node, t) => { if (!['Pandoc', 'Para'].includes(node.t)) taken.push(`${node.t} ${t.deciding.id}`); } });
    const msg = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message.replace(/\.$/, '');
    const expected = [
      `${msg('latex-package')}: \`tikz.sty\`.`,
      `${msg('latex-skipped-preamble')}: \`\\setlength\`, \`\\geometry\` (3 in all).`,
      `${msg('latex-macro-ours')}: \`\\appendix\` (line 6).`,
      `${msg('latex-macro-twice')}: \`\\twice\` (line 8).`,
      `${msg('latex-skipped')}: \`\\vspace{2em}\`, \`\\vspace{1em}\`, \`\\vspace{3em}\` (3 times, line 16; part.tex, line 1).`,
      `${msg('latex-skipped')}: \`\\noindent\` (line 16).`,
      `${msg('latex-file-missing')}: \`missing.tex\` (line 18).`,
      `${msg('latex-skipped')}: \`\\begin{tikzpicture} \\draw (0,0); \\end{tikzpicture}\` (line 19).`,
      `${msg('latex-comment')} (2 times, lines 10, 11).`,
    ];
    assert.deepEqual([...said].sort(), [...expected].sort(), `one line for each command, file or row, with where it stood:\n${said.join('\n')}`);
    for (const line of said) {
      const row = INTERCHANGE.latex.import.find((r) => r.message === sayingOf(line));
      assert.ok(row, `the guard reads each line as its row's message: ${line}`);
    }
    assert.equal(taken.length, 14, `every entry a row takes, and each comment, is a node the rows take: ${JSON.stringify(taken)}`);
    assert.ok(taken.includes('SkippedContent latex-skipped-preamble') && taken.includes('Comment latex-comment') && !taken.some((x) => x.startsWith('UnusualEntry')),
      `the entries are taken by their rows; a type no row takes is not read: ${JSON.stringify(taken)}`);

    // A line names at most ten lines, or ten names, then how many more.
    const many = [];
    const skipped = Array.from({ length: 12 }, (_, i) => e('SkippedContent', { contents: '\\vspace{1em}', source: 'doc.tex', line: 10 + i }));
    const packages = Array.from({ length: 12 }, (_, i) => e('CouldNotLoadIncludeFile', { path: `p${i + 1}.sty`, source: 'doc.tex', line: 2 }));
    convertPandoc({ meta: {}, blocks: [], log: [...packages, ...skipped] }, { table: 'latex', source: { name: 'doc.tex', text: `\\documentclass{article}\n${'\n'.repeat(5)}\\begin{document}\n` },
      onDropped: (m) => many.push(m) });
    assert.ok(many.includes(`${msg('latex-skipped')}: \`\\vspace{1em}\` (12 times, lines 10, 11, 12, 13, 14, 15, 16, 17, 18, 19 and 2 more).`), `ten lines, then how many more:\n${many.join('\n')}`);
    assert.ok(many.includes(`${msg('latex-package')}: ${Array.from({ length: 10 }, (_, i) => `\`p${i + 1}.sty\``).join(', ')} and 2 more (12 in all).`), `ten names, then how many more:\n${many.join('\n')}`);

    // The line shows what went (#744): on one line, cut after 80 characters, a backtick as LaTeX's
    // opening quotation mark; a command logged twice at one place counts once.
    const shown = (...contents) => {
      const lines = [];
      convertPandoc({ meta: {}, blocks: [], log: contents.map(([c, line, column]) => e('SkippedContent', { contents: c, source: 'doc.tex', line, column })) },
        { table: 'latex', source: { name: 'doc.tex', text: '\\begin{document}\n' }, onDropped: (m) => lines.push(m) });
      for (const line of lines) assert.equal(sayingOf(line), `${msg('latex-skipped')}.`, `the guard reads the line as its row's message: ${line}`);
      return lines.map((l) => l.slice(`${msg('latex-skipped')}: `.length));
    };
    assert.deepEqual(shown(['\\framebox[3cm]{these words}', 4, 30]), ['`\\framebox[3cm]{these words}` (line 4).'], 'the words it held');
    assert.deepEqual(shown(['\\resizebox{\\textwidth}{!}{%\n\\begin{tabular}{lr}\nApple & 1\\\\\nPear & 2\\\\\n\\end{tabular}}', 10, 15]),
      ['`\\resizebox{\\textwidth}{!}{% \\begin{tabular}{lr} Apple & 1\\\\ Pear & 2\\\\ \\end{tabu…` (line 10).'], 'a table, as far as the line goes');
    assert.deepEqual(shown(['\\endlastfoot\n  1', 14, 4], ['\\endlastfoot\n  1', 14, 4]), ['`\\endlastfoot 1` (line 14).'], 'the cell that went with it; one place, though Pandoc logs it twice');
    assert.deepEqual(shown(["\\todo{Say ``why'' here}", 3, 1]), ["`\\todo{Say ‘‘why'' here}` (line 3)."], 'a backtick does not end the line\'s own');
    assert.deepEqual(shown(['\\noindent ', 3, 1], ['\\noindent ', 5, 1]), ['`\\noindent` (2 times, lines 3, 5).'], 'a command that held nothing, as it was');
    assert.deepEqual(shown(...Array.from({ length: 12 }, (_, i) => [`\\vspace{${i + 1}em}`, i + 2, 1])).map((l) => l.replace(/\(.*/, '(…')),
      ['`\\vspace{1em}`, `\\vspace{2em}`, `\\vspace{3em}` and 9 more (…'], 'one command that held many things: one line, three of them, then how many more');
    assert.deepEqual(shown(['\\todo{a\u001b[31mb}', 3, 1]), ['`\\todo{a[31mb}` (line 3).'], 'no character a terminal would obey');

    // No log, no source: nothing more is said (a tree given by hand).
    const none = [];
    convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('Text.')] }] }, { table: 'latex', onDropped: (m) => none.push(m) });
    assert.deepEqual(none, [], `a tree with no log says nothing of one: ${JSON.stringify(none)}`);
    console.log('PASS: pandoc-import — LaTeX: what Pandoc\'s reader leaves out, from its log, one line for each command or file with its lines; the preamble\'s settings and the packages counted; comments counted');
  }

  // A heading marked as an appendix (`{.appendix}`, the mark Quarto and R Markdown's distill give one) is an appendix, with
  // the result `\appendix` gives: the headings under it are read one level up, and the next heading of its level or above
  // that is not marked ends it (#758; interchange.md, "`\appendix`"). The mark is spent on the appendix: no line says a
  // heading's class was lost.
  {
    const H = (level, id, words, classes = []) => ({ t: 'Header', c: [level, [id, classes, []], [S(words)]] });
    const P = (words) => ({ t: 'Para', c: [S(words)] });
    const emdOf = (table, blocks) => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table, onDropped: (m) => said.push(m) });
      return { said, emd: writeImported(structuredClone(tree), new VFile({ path: 'a.emd' }), null).replace(/^<config [^\n]*\n\n/, '') };
    };
    for (const table of ['quarto', 'rmarkdown', 'pandoc']) {
      const first = emdOf(table, [H(1, 'intro', 'Intro'), P('Text.'), H(1, 'app-form', 'The form', ['appendix']), P('Form.'),
        H(2, 'part-one', 'Part one'), P('Sub.'), H(1, 'after', 'After'), P('More.'), H(2, 'after-part', 'After part'), P('Last.')]);
      // A table whose labels are renamed by their target (R Markdown's) gives the ids its prefixes (`app:`, `sec:`).
      assert.match(first.emd, /<book-part #(?:app:)?app-form type=appendix \| The form>\n\nForm\.\n\n<section #(?:sec:)?part-one \| Part one>\n\nSub\./, `${table}: the marked heading is an appendix, and the heading under it a section of it:\n${first.emd}`);
      assert.match(first.emd, /<section #(?:sec:)?after \| After>\n\nMore\.\n\n<sub-section #(?:sec:)?after-part \| After part>/, `${table}: the next unmarked heading of its level ends the appendix:\n${first.emd}`);
      assert.ok(!first.said.some((m) => /classes/.test(m)), `${table}: no line says the class was lost: ${JSON.stringify(first.said)}`);
      // A document whose sections are `##`: the marked `##` is the appendix, and its `###` is read one level up.
      const second = emdOf(table, [H(2, 'a', 'A'), P('Text.'), H(2, 'app', 'App', ['appendix']), P('Form.'), H(3, 'sub', 'Sub'), P('Sub.')]);
      assert.match(second.emd, /<sub-section #(?:sec:)?a \| A>\n\nText\.\n\n<book-part #(?:app:)?app type=appendix \| App>\n\nForm\.\n\n<sub-section #(?:sec:)?sub \| Sub>/, `${table}: at the second level:\n${second.emd}`);
    }
    console.log('PASS: pandoc-import (#758) — a heading marked as an appendix is an appendix, its headings read one level up, until the next unmarked heading of its level');
  }

  // A picture in a format browsers do not show is said in one line, whatever the format it is read from (#707, #749).
  {
    const picture = (src) => ({ t: 'Figure', c: [A(), [null, [{ t: 'Plain', c: [S('A plot.')] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [], [src, '']] }] }]] });
    for (const table of ['latex', 'quarto', 'pandoc']) {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks: ['figures/plot.pdf', 'b.EPS', 'c.ps', 'd.png', 'e.svg', 'f.emf', 'figures/plot.pdf'].map(picture) }, { table, onDropped: (m) => said.push(m) });
      assert.deepEqual(said.filter((m) => /Browsers/.test(m)), ['Browsers do not show pictures in the EMF, WMF, PDF, EPS and PS formats: `figures/plot.pdf`, `b.EPS`, `c.ps`, `f.emf` (4 in all). To show one, save it as SVG or PNG too, and name that file in its place.'], `${table}: ${said.join(' | ')}`);
      assert.equal(tagged(tree, 'fig')[0].kwargs.src, 'figures/plot.pdf', 'the picture stays as the document names it');
    }
    console.log('PASS: pandoc-import (#749) — a picture in a format for print is said to be one browsers do not show');
  }

  // ── The review of slice L3 ("The LaTeX table"): an environment whose content Pandoc keeps is said by its
  //    own row, named by its \begin, its \end part of that line; the comment counter's exceptions; a file
  //    with no \begin{document} is all body; a command before \begin{document} on its line is in the
  //    preamble; a file name holding parentheses; a paragraph keeps a closing non-breaking space.
  {
    const msg = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message.replace(/\.$/, '');
    const e = (contents, line, column = 1) => ({ type: 'SkippedContent', verbosity: 'INFO', contents, source: 'doc.tex', line, column });
    const said = [];
    convertPandoc({ meta: {}, blocks: [], log: [
      e('\\begin{landscape}', 3), e('\\end{landscape}', 5), e('\\begin{landscape}', 7), e('\\end{landscape}', 9),
      e('\\begin{spacing}', 11), e('\\end{spacing}', 13),
      e('\\begin{tikzpicture}\n\\draw (0,0);\n\\end{tikzpicture}', 15),
    ] }, { table: 'latex', source: { name: 'doc.tex', text: '\\documentclass{article}\n\\begin{document}\n' }, onDropped: (m) => said.push(m) });
    assert.deepEqual([...said].sort(), [
      `${msg('latex-skipped-environment')}: \`\\begin{landscape}\` (2 times, lines 3, 7).`,
      `${msg('latex-skipped-environment')}: \`\\begin{spacing}\` (line 11).`,
      `${msg('latex-skipped')}: \`\\begin{tikzpicture} \\draw (0,0); \\end{tikzpicture}\` (line 15).`,
    ].sort(), `an environment whose content is kept, by its own row; its \\end no line of its own; one read as verbatim, left out whole:\n${said.join('\n')}`);

    const comments = (text) => latexSourceFacts(text).comments.map((c) => c.line);
    assert.deepEqual(comments('A % one\nB\nC % two\n'), [1, 3], 'a file with no \\begin{document} is all body: its comments are counted');
    const body = (lines) => comments(['\\documentclass{article}', '\\begin{document}', ...lines].join('\n')).map((n) => n - 2);
    assert.deepEqual(body([
      '\\begin{verbatim} 50% literal', // 1: after \begin{verbatim}, verbatim
      'a % verbatim', // 2
      '\\end{verbatim} % a comment', // 3: after \end{verbatim}, a comment
      'See \\url|a%b| and \\url{a{b}%c}.', // 4
      'Code \\lstinline|printf("%d")| and \\lstinline{x%y}.', // 5
      'Code \\mintinline{c}|%d| and \\mintinline{c}{%d}.', // 6
      'Text % at last', // 7
    ]), [3, 7], 'the counter skips what is literal, and counts a comment after \\end{verbatim}');

    const placed = [];
    convertPandoc({ meta: {}, blocks: [], log: [
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\geometry{a}', source: 'doc.tex', line: 2, column: 13 },
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\vspace{1em}', source: 'doc.tex', line: 2, column: 41 },
    ] }, { table: 'latex', source: { name: 'doc.tex', text: '\\documentclass{article}\n\\geometry{a}\\begin{document}\\vspace{1em} Words.\n\\end{document}\n' },
      onDropped: (m) => placed.push(m) });
    assert.deepEqual([...placed].sort(), [`${msg('latex-skipped-preamble')}: \`\\geometry\`.`, `${msg('latex-skipped')}: \`\\vspace{1em}\` (line 2).`].sort(),
      `on the line of \\begin{document}, a command before it is in the preamble, one after it in the body:\n${placed.join('\n')}`);

    assert.equal(sayingOf(`${msg('latex-skipped')}: \`\\z\` (ch(1).tex, line 1).`), `${msg('latex-skipped')}.`, 'a file name holding parentheses is read');

    const nbsp = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('Ends'), SP, S('here\u00a0')] }] }, { table: 'latex' });
    const para = nbsp.children.find((c) => c.type === 'paragraph');
    assert.ok(para.children[para.children.length - 1].value.endsWith('\u00a0'), `a paragraph keeps a closing non-breaking space: ${JSON.stringify(para.children)}`);
    console.log('PASS: pandoc-import — LaTeX, the review of slice L3: environments of two kinds, the comment counter, \\begin{document}\'s line, a file name with parentheses, a closing non-breaking space');
  }

  // ── A brace group (Pandoc's span of no id, class or attribute) keeps nothing of its own: what it holds stands in its
  //    place, everywhere, and nothing is said ("The table of Pandoc's tree"). A picture in braces is its figure's.
  {
    const bare = (...c) => ({ t: 'Span', c: [['', [], []], c] });
    const said = [];
    const image = { t: 'Image', c: [['', [], []], [], ['river.png', '']] };
    const tree = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [bare(S('Otters'))] } }, blocks: [
      { t: 'Para', c: [S('Some'), SP, bare(S('small'), SP, bare(S('words'))), S('.')] },
      { t: 'Header', c: [1, ['', [], []], [S('A'), SP, bare(S('river'))]] },
      { t: 'Figure', c: [['fig:r', [], []], [null, [{ t: 'Plain', c: [S('A'), SP, S('river.')] }]], [{ t: 'Plain', c: [bare(image)] }]] },
      // The same of a picture in `center`, as many LaTeX figures are written.
      { t: 'Figure', c: [['fig:s', [], []], [null, [{ t: 'Plain', c: [S('Centred.')] }]], [{ t: 'Div', c: [['', ['center'], []], [{ t: 'Para', c: [image] }]] }]] },
      // Two pictures centred: the figure keeps the first, and nothing of them leaves the document.
      { t: 'Figure', c: [['fig:t', [], []], [null, [{ t: 'Plain', c: [S('Two.')] }]], [{ t: 'Div', c: [['', ['center'], []], [{ t: 'Para', c: [image, SP, { t: 'Image', c: [['', [], []], [], ['second.png', '']] }] }]] }]] },
    ] }, { table: 'latex', onDropped: (m) => said.push(m) });
    const emd = writeImported(tree, new VFile({ path: 'x.emd' }), null);
    assert.match(emd, /Some small words\./, emd);
    assert.match(emd, /second\.png/, emd);
    assert.equal(emd.slice(0, emd.indexOf('fig:t')).match(/<fig\b/g).length - 1, 2, `each picture stands once, in its figure:\n${emd}`);
    assert.deepEqual(said.filter((m) => /span/.test(m)), [], `and nothing is said of the group: ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — a brace group is opened: its words, a heading\'s, a title\'s and a figure\'s picture in their place, with nothing said');
  }

  // ── What the LaTeX export writes, read back (slice L4; replies 32-9 and 32-10): every statement element of
  //    Enscribe's and the proof, as amsthm's styles print them; a starred environment, unnumbered; a proof's
  //    "Proof (X)" the name X; an empty date, no element; \maketitle and \tableofcontents taken, nothing said.
  {
    const str = (w) => ({ t: 'Str', c: w });
    const sp = { t: 'Space' };
    const words = (...ws) => ws.flatMap((w, i) => (i ? [sp, str(w)] : [str(w)]));
    const div = (id, classes, inlines) => ({ t: 'Div', c: [[id, classes, []], [{ t: 'Para', c: inlines }]] });
    const strong = (...ws) => ({ t: 'Strong', c: words(...ws) });
    const emph = (...ws) => ({ t: 'Emph', c: words(...ws) });
    assert.deepEqual(pandocView({ t: 'Div', c: [['', ['remark*'], []], []] }, 'latex').classes, ['remark'], 'a class ending in * is seen without it');
    assert.equal(pandocView({ t: 'Div', c: [['', ['remark*'], []], []] }, 'latex').attrs.get('starred'), 'true', 'with the attribute starred');
    const said = [];
    const tree = convertPandoc({ meta: { date: { t: 'MetaInlines', c: [] }, title: { t: 'MetaInlines', c: words('A', 'Probe') } }, blocks: [
      div('cor:even', ['corollary'], [strong('Corollary', '1'), str('.'), sp, sp, emph('Even', 'sums.')]),
      div('prop:even', ['proposition'], [strong('Proposition', '2'), str('.'), sp, sp, emph('Even', 'sums.')]),
      div('ex:even', ['example'], [strong('Example', '1'), str('.'), sp, sp, ...words('Two', 'and', 'two.')]),
      div('rem:note', ['remark'], [emph('Remark', '1'), str('.'), sp, sp, ...words('A', 'note.')]),
      div('', ['remark*'], [emph('Remark', '2'), str('.'), sp, sp, ...words('Unnumbered.')]),
      div('', ['theorem*'], [strong('Theorem', '1'), sp, str('(Parity).'), sp, sp, emph('Even', 'sums.')]),
      div('', ['proof'], [{ t: 'Emph', c: [str('Proof'), sp, str('(of'), sp, str('parity).')] }, sp, ...words('Let', 'a', 'be', 'even.'), str(' \u25FB')]),
    ], log: [
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\maketitle', source: 'doc.tex', line: 4, column: 11 },
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\tableofcontents', source: 'doc.tex', line: 5, column: 17 },
    ] }, { table: 'latex', source: { name: 'doc.tex', text: '\\documentclass{article}\n\\begin{document}\n\n\\maketitle\n\\tableofcontents\n' },
      onDropped: (m) => said.push(m) });
    const stmts = tree.children.filter((c) => c.type === 'enscribeTag' && !['config', 'meta'].includes(c.tagname));
    const view = (n) => [n.tagname, n.id ?? null, contentWords(n, 'name'), n.booleans?.numbered === false ? 'unnumbered' : n.booleans?.numbered === true ? 'numbered' : 'as its element is'];
    assert.deepEqual(stmts.map(view), [
      ['corollary', 'cor:even', null, 'as its element is'],
      ['proposition', 'prop:even', null, 'as its element is'],
      ['example', 'ex:even', null, 'as its element is'],
      ['remark', 'rem:note', null, 'numbered'], // LaTeX numbers it, and Enscribe's remark is unnumbered unless told
      ['remark', null, null, 'unnumbered'],
      ['theorem', null, 'Parity', 'unnumbered'],
      ['proof', null, 'of parity', 'as its element is'],
    ], `each statement as its element, a starred one unnumbered, "Proof (X)" the name X: ${JSON.stringify(stmts.map(view))}`);
    const text = JSON.stringify(stmts);
    assert.ok(!/Corollary|Proposition|Remark 2|Theorem 1|"Proof/.test(text), `what Pandoc printed at each head is taken in: ${text.slice(0, 300)}`);
    assert.deepEqual(said, [], `nothing is said: no statement is lost, the empty date is nothing, and \\maketitle and \\tableofcontents carry no loss: ${JSON.stringify(said)}`);
    const meta = tree.children.find((c) => c.tagname === 'meta');
    assert.ok(!tagged(meta, 'date').length && tagged(meta, 'title').length === 1, 'an empty date makes no <date>; the title stands');
    const config = tree.children.find((c) => c.tagname === 'config');
    assert.equal(config?.kwargs?.toc, 'true', `\\tableofcontents sets toc in the document's <config>: ${JSON.stringify(config?.kwargs)}`);
    console.log('PASS: pandoc-import — LaTeX, what the export writes read back: every statement element, a starred one unnumbered, "Proof (X)" the name X, an empty date nothing, \\maketitle and \\tableofcontents taken');
  }

  // ── bookdown's blocks in an .Rmd (#700): a case says what else a block carries that is not kept, as the Quarto table's
  //    statements do; a statement in Quarto's form keeps its name, read by the Quarto table's step.
  {
    const str = (w) => ({ t: 'Str', c: w });
    const div = (id, classes, kvs, words) => ({ t: 'Div', c: [[id, classes, kvs], [{ t: 'Para', c: [str(words)] }]] });
    const said = [];
    const tree = convertPandoc({ meta: {}, blocks: [
      div('thm:margin', ['theorem', 'column-margin'], [], 'Margin.'),
      div('thm-quarto', [], [['name', 'Quarto\'s form']], 'Kept.'),
    ] }, { table: 'rmarkdown', onDropped: (m) => said.push(String(m)) });
    const stmts = tree.children.filter((c) => c.tagname === 'theorem');
    assert.deepEqual(stmts.map((n) => n.id), ['thm:margin', 'thm:quarto'], 'both are theorems');
    assert.ok(contentWords(stmts[1], 'name') === 'Quarto\'s form', `the Quarto form keeps its name in an .Rmd: ${JSON.stringify(stmts[1])}`);
    assert.ok(said.some((m) => /A statement's classes and attributes other than its title are not kept/.test(m)), `the extra class is said: ${JSON.stringify(said)}`);
    console.log('PASS: pandoc-import — R Markdown: a bookdown block\'s other classes said; a Quarto statement keeps its name in an .Rmd');
  }

  // ── A statement read by the word its `\newtheorem` line gives it (#905): only an environment the source declares,
  //    starred where its line is; and the line that says where the author's lines count the statements otherwise.
  {
    const str = (w) => ({ t: 'Str', c: w });
    const sp = { t: 'Space' };
    const words = (...ws) => ws.flatMap((w, i) => (i ? [sp, str(w)] : [str(w)]));
    const div = (id, classes, inlines) => ({ t: 'Div', c: [[id, classes, []], [{ t: 'Para', c: inlines }]] });
    const strong = (...ws) => ({ t: 'Strong', c: words(...ws) });
    const doc = (preamble) => `\\documentclass{article}\n\\usepackage{amsthm}\n${preamble}\n\\begin{document}\nWords.\n\\end{document}\n`;
    const read = (blocks, preamble) => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks, log: [] }, { table: 'latex', source: { name: 'doc.tex', text: doc(preamble) }, onDropped: (m) => said.push(m) });
      const stmts = tree.children.filter((c) => c.type === 'enscribeTag' && !['config', 'meta'].includes(c.tagname));
      return { stmts: stmts.map((n) => [n.tagname, n.id ?? null, n.booleans?.numbered === false ? 'unnumbered' : 'as its element is']), said };
    };
    // An environment the source declares with a statement's word is that statement; one it declares starred is unnumbered.
    const declared = read([
      div('t:main', ['thm'], [strong('Theorem', '1'), str('.'), sp, ...words('A', 'word.')]),
      div('', ['thmu'], [strong('Theorem', '2'), str('.'), sp, ...words('Another.')]),
    ], '\\newtheorem{thm}{Theorem}\n\\newtheorem*{thmu}{Theorem}');
    assert.deepEqual(declared.stmts, [['theorem', 'thm:main', 'as its element is'], ['theorem', null, 'unnumbered']],
      `a declared environment is its word's statement, a starred one unnumbered: ${JSON.stringify(declared.stmts)}`);
    // An environment of a statement's own name whose \newtheorem* line is starred is unnumbered, as LaTeX prints it
    // (reply 29-70): Pandoc gives it the tree of one with no star, its number printed at its head (in italics under
    // \theoremstyle{remark}: the stored tree of latex-remark-starred), so only its line says it. Each block's numbering as
    // its element says it: true, false, or none said; and its words, from which the printed head is taken.
    const emph = (...ws) => ({ t: 'Emph', c: words(...ws) });
    const numbering = (blocks, preamble, files = []) => {
      const tree = convertPandoc({ meta: {}, blocks, log: [] }, { table: 'latex', source: { name: 'doc.tex', text: doc(preamble), files }, onDropped: () => {} });
      return tree.children.filter((c) => c.type === 'enscribeTag' && !['config', 'meta'].includes(c.tagname))
        .map((n) => [n.tagname, n.id ?? null, n.booleans?.numbered ?? 'none said', plainWords(n.content)]);
    };
    const remarkBlock = (id, cls = 'remark') => div(id, [cls], [emph('Remark', '1'), str('.'), sp, ...words('A', 'remark.')]);
    assert.deepEqual(numbering([remarkBlock('rem:a'), div('lem:a', ['lemma'], [strong('Lemma', '1'), str('.'), sp, ...words('A', 'lemma.')])],
      '\\theoremstyle{remark}\n\\newtheorem*{remark}{Remark}\n\\theoremstyle{plain}\n\\newtheorem*{lemma}{Lemma}'),
    [['remark', 'rem:a', false, 'A remark.'], ['lemma', 'lem:a', false, 'A lemma.']], 'a statement of Enscribe\'s own name declared starred: unnumbered, its printed head taken in');
    assert.deepEqual(numbering([remarkBlock('rem:b')], '\\theoremstyle{remark}\n\\newtheorem{remark}{Remark}').map((x) => x[2]), [true], 'with no star it is numbered');
    assert.deepEqual(numbering([remarkBlock('rem:c')], '\\input{defs}', [{ name: 'defs.tex', text: '\\theoremstyle{remark}\n\\newtheorem*{remark}{Remark}\n' }]).map((x) => x[2]), [false], 'a line in a file the source reads in');
    assert.deepEqual(numbering([remarkBlock('rem:d')], '\\newtheorem*{remark}{Observation}').map((x) => [x[0], x[2]]), [['remark', false]], 'another word: still a remark, by its own name');
    assert.deepEqual(numbering([remarkBlock('rem:e'), div('', ['remark*'], [emph('Remark', '2'), str('.'), sp, ...words('Another.')])],
      '\\theoremstyle{remark}\n\\newtheorem{remark}{Remark}\n\\newtheorem*{remark*}{Remark}').map((x) => x[2]), [true, false], 'the export\'s own pair: remark numbered, remark* not');
    assert.deepEqual(numbering([div('', ['remark*'], [emph('Lemma'), str('.'), sp, ...words('A', 'word.')])], '\\newtheorem*{remark*}{Lemma}').map((x) => [x[0], x[2]]),
      [['remark', false]], 'a starred block of a statement\'s own name stays that statement, whatever word its line gives it');
    assert.deepEqual(numbering([remarkBlock('rem:f')], '\\theoremstyle{remark}\n\\newtheorem{remark}{Remark}\n\\newtheorem*{remark}{Remark}').map((x) => x[2]), [true],
      'a name declared twice keeps its first line, as LaTeX refuses the second');
    // A block that only looks like one, a box the author opens in bold, stays what it is.
    const box = read([div('', ['center'], [strong('Example.'), sp, ...words('Two', 'and', 'two.')])], '\\newtheorem{thm}{Theorem}');
    assert.deepEqual(box.stmts, [], `a box opened in bold with a statement's word is no statement: ${JSON.stringify(box.stmts)}`);
    // The line, and where it stays silent.
    const COUNTED = /numbered as Enscribe numbers them/;
    const lineOf = (preamble) => read([], preamble).said.filter((m) => COUNTED.test(m));
    assert.deepEqual(lineOf('\\newtheorem{theorem}{Theorem}\n\\newtheorem{lemma}[theorem]{Lemma}\n\\theoremstyle{definition}\n\\newtheorem{definition}{Definition}\n\\newtheorem{example}{Example}'), [],
      'the lines the LaTeX export writes count as Enscribe counts: nothing is said');
    // The lines a line names, each in backticks (the message's own `\newtheorem` holds no brace).
    const named = (preamble) => (lineOf(preamble)[0] ?? '').match(/`\\newtheorem\*?\s*\{[^`]*`/g) ?? [];
    assert.deepEqual(named('\\newtheorem{theorem}{Theorem}[section]\n\\newtheorem{lemma}[theorem]{Lemma}'),
      ['`\\newtheorem{theorem}{Theorem}[section]`', '`\\newtheorem{lemma}[theorem]{Lemma}`'], 'a series numbered again in each section: both its lines');
    assert.deepEqual(named('\\newtheorem{theorem}{Theorem}\n\\newtheorem{claim}[theorem]{Claim}'),
      ['`\\newtheorem{theorem}{Theorem}`', '`\\newtheorem{claim}[theorem]{Claim}`'], 'a kind Enscribe does not count in the theorems\' series: LaTeX\'s next theorem is one higher');
    assert.deepEqual(named('\\newtheorem{conj}{Conjecture}[section]\n\\newtheorem{thm}[conj]{Theorem}'),
      ['`\\newtheorem{conj}{Conjecture}[section]`', '`\\newtheorem{thm}[conj]{Theorem}`'], 'a series started by a kind Enscribe has none of, again in each section');
    assert.deepEqual(named('\\newtheorem{theorem}{Satz}[section]'), ['`\\newtheorem{theorem}{Satz}[section]`'],
      'a line of Enscribe\'s name with a word of another language is that kind');
    assert.deepEqual(named('\\newtheorem{thm}[equation]{Theorem}'), ['`\\newtheorem{thm}[equation]{Theorem}`'], 'theorems counted with the equations');
    assert.deepEqual(lineOf('\\usepackage{aliascnt}\n\\newtheorem{theorem}{Theorem}\n\\newaliascnt{lemma}{theorem}\n\\newtheorem{lemma}[lemma]{Lemma}\n\\aliascntresetthe{lemma}'), [],
      'a lemma counted in the theorems\' series through aliascnt counts as Enscribe counts');
    console.log('PASS: pandoc-import — LaTeX, a statement read by the word its \\newtheorem line gives it, starred where the line is, a box in bold no statement; the counter line, and where it is silent');
  }

  {
    const warnings = [];
    const keywords = convertPandoc({ log: [{ type: 'SkippedContent', contents: '\\begin{keyword}' }], meta: { keywords: { t: 'MetaList', c: [{ t: 'MetaString', c: 'existing' }] } }, blocks: [
      { t: 'Div', c: [['', ['keyword'], []], [
        { t: 'Para', c: [S('thermometers'), SP, S(',calibration'), SP, S(',drift')] },
        { t: 'Para', c: [S('temperature')] },
      ]] },
      { t: 'Para', c: [S('The paper begins here.')] },
    ] }, { table: 'latex', onDropped: (m) => warnings.push(m) });
    assert.deepEqual(warnings, [], 'a consumed keyword environment is not reported as skipped');
    const keywordText = tagged(keywords, 'keywords')[0]?.content?.map((part) => part.value).join('');
    assert.equal(keywordText, 'existing, thermometers, calibration, drift, temperature', `Elsevier's keyword block becomes metadata, preserving existing metadata and separating paragraphs: ${JSON.stringify(keywordText)}`);
    assert.equal(keywords.children.filter((child) => child.type === 'paragraph').length, 1, 'the keyword block is not left in the article body');
    const mixed = convertPandoc({ meta: {}, blocks: [
      { t: 'Div', c: [['', ['keyword'], []], [{ t: 'Para', c: [S('first')] }, { t: 'CodeBlock', c: [A(), 'second'] }]] },
    ] }, { table: 'latex' });
    assert.equal(tagged(mixed, 'keywords').length, 0, 'a keyword block with unsupported mixed content is not partially consumed');
    assert.ok(JSON.stringify(mixed).includes('first') && JSON.stringify(mixed).includes('second'), 'unsupported mixed content remains in the article body');
    const otherFormat = convertPandoc({ meta: {}, blocks: [{ t: 'Div', c: [['', ['keyword'], []], [{ t: 'Para', c: [S('ordinary')] }]] }] }, { table: 'pandoc' });
    assert.equal(tagged(otherFormat, 'keywords').length, 0, 'the Elsevier special case applies only to LaTeX imports');
    console.log('PASS: pandoc-import — Elsevier LaTeX keyword blocks become keyword metadata');
  }

  // ── The review of L4's settled items: a command taken with nothing said only when it stands alone (Pandoc logs
  //    an unknown command with the brace groups after it); a proof's title unwrapped only after "Proof"; an
  //    entry, or an item, with no words makes nothing.
  {
    const msg = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message.replace(/\.$/, '');
    const said = [];
    const tree = convertPandoc({ meta: {
      date: { t: 'MetaString', c: '' },
      keywords: { t: 'MetaList', c: [{ t: 'MetaString', c: '' }, { t: 'MetaString', c: 'tea' }] },
      abstract: { t: 'MetaBlocks', c: [] },
    }, blocks: [
      { t: 'Div', c: [['', ['proof'], []], [{ t: 'Para', c: [{ t: 'Emph', c: [{ t: 'Str', c: '(sketch).' }] }, { t: 'Space' }, { t: 'Str', c: 'Trivial.' }] }]] },
    ], log: [
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\maketitle\n{\\let\\thefootnote\\relax\\footnotetext{Corresponding author: A.}}', source: 'doc.tex', line: 4, column: 70 },
      { type: 'SkippedContent', verbosity: 'INFO', contents: '\\tableofcontents{\\small Draft}', source: 'doc.tex', line: 6, column: 31 },
    ] }, { table: 'latex', source: { name: 'doc.tex', text: '\\documentclass{article}\n\\begin{document}\n\n\\maketitle\n\n\\tableofcontents{\\small Draft}\n' },
      onDropped: (m) => said.push(m) });
    assert.deepEqual([...said].sort(), [`${msg('latex-skipped')}: \`\\maketitle {\\let\\thefootnote\\relax\\footnotetext{Corresponding author: A.}}\` (line 4).`, `${msg('latex-skipped')}: \`\\tableofcontents{\\small Draft}\` (line 6).`].sort(),
      `a command holding more than itself is said, with what it holds: ${JSON.stringify(said)}`);
    assert.ok(!tree.children.some((c) => c.tagname === 'config' && c.kwargs?.toc), 'and \\tableofcontents{…} sets nothing');
    const proof = tagged(tree, 'proof')[0];
    assert.equal(contentWords(proof, 'name'), '(sketch)', `a title with no "Proof" before it is kept as typed: ${JSON.stringify(proof.content?.[0])}`);
    const meta = tree.children.find((c) => c.tagname === 'meta');
    assert.ok(!tagged(meta ?? {}, 'date').length, 'an empty string makes no <date>');
    const kw = tagged(meta ?? {}, 'keywords')[0];
    assert.equal(JSON.stringify(kw?.children ?? kw?.content).match(/"value":"([^"]*)"/g)?.join(''), '"value":"tea"', `an item with no words makes no item: ${JSON.stringify(kw)}`);
    assert.ok(!tagged(tree, 'abstract').length, 'an abstract with no blocks makes no <abstract>');
    console.log('PASS: pandoc-import — LaTeX, the review of L4: a command holding more is said; "(sketch)" kept; no element and no item from no words');
  }

  // ── Reply 32-12: `starred` only for a table that declares it; a picture in the command of Pandoc's template
  //    keeps its picture (#661); the list of references where its mark stands, by the rules of "The list of
  //    references" unchanged; its options named, not read.
  {
    const starredDiv = { t: 'Div', c: [['', ['remark*'], []], []] };
    assert.deepEqual(pandocView(starredDiv, 'pandoc').classes, ['remark*'], 'from a reader no table declares starred for, a class ending in * stays as it is');
    assert.equal(pandocView(starredDiv, 'pandoc').attrs.get('starred'), undefined, 'and is not starred');

    // The pictures: files of my own, read with the macro file, from their stored trees.
    const dir = join(FIXTURES, 'import-readback', 'latex', 'pictures');
    const read = (name) => {
      const said = [];
      const stored = JSON.parse(readFileSync(join(dir, `${name}.tex.pandoc.json`), 'utf8'));
      const tree = convertPandoc(stored.tree, { table: 'latex', source: { name: `${name}.tex`, text: readFileSync(join(dir, `${name}.tex`), 'utf8') }, onDropped: (m) => said.push(m) });
      return { said, figs: tagged(tree, 'fig'), lost: tagged(tree, 'lost') };
    };
    const bounded = read('bounded');
    assert.equal(bounded.figs.length, 1, `a file in the shape Pandoc writes, the template's definition in its preamble, keeps its picture: ${JSON.stringify(bounded.said)}`);
    assert.equal(bounded.lost.length, 0, 'and no raw line of the template\'s definition is left as a loss');
    // The preamble's own line counts the template's setup, as for any preamble (slice L3); nothing of the body
    // (the definition's expansion) is said, and nothing of the command or its definition.
    const preamble = INTERCHANGE.latex.import.find((r) => r.id === 'latex-skipped-preamble').message.replace(/\.$/, '');
    assert.ok(!bounded.said.some((m) => !m.startsWith(preamble) && /pandoc@box|\\sbox|Gscale|pandocbounded|defin/.test(m)), `nothing of the command or its definition is said: ${JSON.stringify(bounded.said)}`);
    const unbounded = read('unbounded');
    assert.equal(unbounded.figs.length, 1, 'a file that uses the command with no definition reads as it did: its picture');
    assert.ok(!unbounded.said.some((m) => /pandocbounded|defin/i.test(m)), `and nothing is said of the command: ${JSON.stringify(unbounded.said)}`);

    // The list of references, where its mark stands.
    const H = (level, id, words, classes = []) => ({ t: 'Header', c: [level, [id, classes, []], [S(words)]] });
    const P = (...inlines) => ({ t: 'Para', c: inlines });
    const mark = (id, inlines = []) => ({ t: 'Span', c: [[id, [], id === 'enscribe:printbibliography' ? [] : [['label', id]]], inlines] });
    const list = (inlines) => mark('enscribe:printbibliography', inlines);
    const appendix = mark('enscribe:appendix');
    const emdOf = (blocks, meta = {}) => {
      const said = [];
      const tree = convertPandoc({ meta, blocks }, { table: 'latex', onDropped: (m) => said.push(m) });
      return { said, tree, emd: writeImported(structuredClone(tree), new VFile({ path: 'list.emd' }), null).replace(/^<config [^\n]*\n\n/, '') };
    };
    const msg = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message.replace(/\.$/, '');
    const atEnd = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), P(list())]);
    assert.equal(atEnd.emd, '<section #sec:main | Main>\n\nText.\n\n<bibliography />\n', `\\printbibliography at the end: the list there:\n${atEnd.emd}`);
    assert.deepEqual(atEnd.said, [], 'and nothing is said');
    const beforeAppendix = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), P(list(), { t: 'SoftBreak' }, appendix), H(1, 'sec:extra', 'Extra'), P(S('More.'))]);
    assert.equal(beforeAppendix.emd, '<section #sec:main | Main>\n\nText.\n\n<bibliography />\n\n<book-part #app:extra type=appendix | Extra>\n\nMore.\n',
      `a list before \\appendix (on the next line) stays before the appendix:\n${beforeAppendix.emd}`);
    assert.deepEqual(beforeAppendix.said, [], 'and nothing is said');
    const headed = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), H(1, 'sec:cited', 'Works cited', ['unnumbered']), P(list())]);
    const headedConfig = headed.tree.children.find((c) => c.tagname === 'config')?.kwargs ?? {};
    assert.equal(headedConfig['bibliography-heading'], 'Works cited', `the heading of the section that holds only the list heads it, as "The list of references" has it: ${JSON.stringify(headedConfig)}`);
    assert.ok(/<bibliography #sec:cited \/>/.test(headed.emd), `and the list takes its id:\n${headed.emd}`);
    assert.ok(!/<section[^>]*Works cited/.test(headed.emd), `and no section is written for it:\n${headed.emd}`);
    const options = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), P(list([S('title='), { t: 'Span', c: [['', [], []], [S('Works'), { t: 'Space' }, S('cited')]] }]))]);
    assert.ok(/<bibliography \/>/.test(options.emd), 'a list with options: the list there');
    assert.deepEqual(options.said, [`${msg('latex-printbibliography-options')}: \`title=Works cited\`.`], `its options named, not read: ${JSON.stringify(options.said)}`);
    // #521: the page places a list where it is written, so a list with a section after it stands there, and nothing is
    // said; after \appendix it stays back matter, at the end, and the run says so.
    const stays = emdOf([P(list()), H(1, 'sec:after', 'After'), P(S('Text.'))]);
    assert.deepEqual(stays.said, [], `a list with a section after it stands there, and nothing is said: ${JSON.stringify(stays.said)}`);
    const moved = emdOf([H(1, 'sec:main', 'Main'), P(appendix), H(1, 'sec:extra', 'Extra'), P(list()), H(1, 'sec:after', 'After'), P(S('Text.'))]);
    assert.deepEqual(moved.said, [`${msg('latex-printbibliography-moved')}`.replace(/$/, '.')], `a list after \\appendix with a section after it is placed at the end, and says so: ${JSON.stringify(moved.said)}`);
    const natbib = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), P(mark('enscribe:bibliography')), P(appendix), H(1, 'sec:extra', 'Extra')],
      { bibliography: { t: 'MetaList', c: [{ t: 'MetaInlines', c: [S('a.bib')] }, { t: 'MetaInlines', c: [S('b.bib')] }] } });
    assert.ok(/Text\.\n\n<bibliography \/>\n\n<book-part/.test(natbib.emd), `\\bibliography{…}: the list where it stands, before the appendix:\n${natbib.emd}`);
    assert.equal(tagged(natbib.tree, 'library').length, 2, 'and both its libraries');

    // The review of part 2. A list's mark is the list's place for the last-heading step too: an empty last
    // section after the list stays the section it is, and no second list is made.
    const cite = { t: 'Cite', c: [[{ citationId: 'a1', citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], [S('[a1]')]] };
    const lastEmpty = emdOf([H(1, 'sec:main', 'Main'), P(S('Text'), { t: 'Space' }, cite, S('.')), P(list()), P(appendix), H(1, 'sec:supp', 'Supplementary')],
      { bibliography: { t: 'MetaInlines', c: [S('refs.bib')] } });
    assert.equal(tagged(lastEmpty.tree, 'bibliography').length, 1, `one list, where its mark stands:\n${lastEmpty.emd}`);
    assert.ok(/<book-part #app:supp type=appendix \| Supplementary>/.test(lastEmpty.emd), `the empty last section stays an appendix:\n${lastEmpty.emd}`);
    // The options line says only that the options are not read: a heading of the author's may head the list.
    const headedOptions = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), H(1, 'sec:refs', 'References', ['unnumbered']), P(list([S('heading=none')]))]);
    assert.ok(!headedOptions.said.some((m) => /own heading/.test(m)), `the line does not say the list has Enscribe's heading, where the author's heads it: ${JSON.stringify(headedOptions.said)}`);
    assert.deepEqual(headedOptions.said, [`${msg('latex-printbibliography-options')}: \`heading=none\`.`], 'it names the options');
    // A second place for the list: the line names no format.
    const second = emdOf([H(1, 'sec:a', 'Refs one'), P(list()), H(1, 'sec:b', 'Refs two'), P(mark('enscribe:bibliography'))]);
    assert.ok(second.said.length > 0 && !second.said.some((m) => /`refs`/.test(m)), `the second list's line names no \`refs\` block: ${JSON.stringify(second.said)}`);
    // A mark that builds nothing at a paragraph's start leaves no space before the words after it.
    const lead = emdOf([H(1, 'sec:main', 'Main'), P(S('Text.')), P(list(), { t: 'SoftBreak' }, S('Hello.'))]);
    assert.ok(!/&#x20;/.test(lead.emd) && /\nHello\.\n/.test(lead.emd), `no stray space before the words after a mark:\n${lead.emd}`);
    // The entry for a command the template defines, its name read with any space Pandoc keeps after it.
    const named = [];
    convertPandoc({ meta: {}, blocks: [], log: [{ type: 'MacroAlreadyDefined', verbosity: 'WARNING', name: '\\pandocbounded ', source: 'doc.tex', line: 5, column: 1 }] },
      { table: 'latex', onDropped: (m) => named.push(m) });
    assert.deepEqual(named, [], `the template's command is taken with nothing said, its name read trimmed: ${JSON.stringify(named)}`);
    console.log('PASS: pandoc-import — LaTeX, reply 32-12: starred only where declared; a bounded picture kept; the list where \\printbibliography or \\bibliography stands, its options named');
  }

  // ── Item 9 of L4: the template's section-numbering line, read. Pandoc's LaTeX template writes
  //    `\setcounter{secnumdepth}{-\maxdimen}` for no numbers and `{5}` for numbers; each sets number-sections and
  //    says nothing. An author's own `\setcounter{secnumdepth}{0}` is a setting of the preamble, counted.
  {
    const preamble = (contents) => ({ type: 'SkippedContent', verbosity: 'INFO', contents, source: 'doc.tex', line: 3, column: 40 });
    const run = (contents) => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('Text.')] }], log: [preamble(contents)] },
        { table: 'latex', source: { name: 'doc.tex', text: '\\documentclass{article}\n\n\\setcounter{secnumdepth}{x}\n\\begin{document}\nText.\n' }, onDropped: (m) => said.push(m) });
      return { said, config: tree.children.find((c) => c.tagname === 'config')?.kwargs ?? {} };
    };
    const off = run('\\setcounter{secnumdepth}{-\\maxdimen}');
    assert.equal(off.config['number-sections'], 'false', `the template's line for no numbers: ${JSON.stringify(off.config)}`);
    assert.deepEqual(off.said, [], 'and nothing is said');
    const on = run('\\setcounter{secnumdepth}{5}');
    assert.equal(on.config['number-sections'], 'true', `the template's line for numbers: ${JSON.stringify(on.config)}`);
    assert.deepEqual(on.said, [], 'and nothing is said');
    const own = run('\\setcounter{secnumdepth}{0}');
    assert.equal(own.config['number-sections'], 'true', 'an author\'s own setting is not read: the article\'s numbering stands');
    assert.equal(own.said.length, 1, `and it is counted with the preamble's settings: ${JSON.stringify(own.said)}`);
    console.log('PASS: pandoc-import — LaTeX, item 9: the template\'s section-numbering line read; an author\'s own counted');
  }

  // ── Reply 32-13: a mark ends its paragraph. Files of my own, read by Pandoc 3.10 (their stored trees): a list
  //    written on the line after a paragraph keeps its place, before `\appendix` or at the end, and nothing is
  //    said; with options, only the options; in the middle of a sentence, the sentence is two paragraphs round it.
  {
    const dir = join(FIXTURES, 'import-readback', 'latex', 'list-place');
    const read = (name) => {
      const said = [];
      const stored = JSON.parse(readFileSync(join(dir, `${name}.tex.pandoc.json`), 'utf8'));
      const tree = convertPandoc(stored.tree, { table: 'latex', source: { name: `${name}.tex`, text: readFileSync(join(dir, `${name}.tex`), 'utf8') },
        onDropped: (m) => said.push(m), paths: { source: dir, target: dir } });
      const emd = writeImported(structuredClone(tree), new VFile({ path: join(dir, `${name}.emd`) }), null).replace(/^<config [^\n]*\n\n/, '').replace(/\n<data>[\s\S]*$/, '');
      const own = INTERCHANGE.latex.import.filter((r) => ['latex-package', 'latex-skipped-preamble'].includes(r.id)).map((r) => r.message.replace(/\.$/, ''));
      return { emd, said: said.filter((m) => !own.some((o) => m.startsWith(o))) };
    };
    const msg = (id) => INTERCHANGE.latex.import.find((r) => r.id === id).message.replace(/\.$/, '');
    const before = 'The kettle boils <cite @kettle2025>. This is the last sentence.\n\n<bibliography />\n\n<book-part type=appendix | Extra>\n\nMore words.\n';
    for (const name of ['blank-lines', 'next-line', 'next-line-bibliography']) {
      const got = read(name);
      assert.ok(got.emd.endsWith(before), `${name}: the list stands where it was written, before the appendix:\n${got.emd}`);
      assert.deepEqual(got.said, [], `${name}: and nothing is said: ${JSON.stringify(got.said)}`);
    }
    const atEnd = read('at-end');
    assert.ok(atEnd.emd.endsWith('This is the last sentence.\n\n<bibliography />\n'), `at the end, written on the line after the paragraph: the list there:\n${atEnd.emd}`);
    assert.deepEqual(atEnd.said, [], `and no line says it was moved: ${JSON.stringify(atEnd.said)}`);
    const options = read('options');
    assert.ok(options.emd.endsWith(before), `with options, the list stands where it was written:\n${options.emd}`);
    assert.deepEqual(options.said, [`${msg('latex-printbibliography-options')}: \`title=Works cited\`.`], `and only the options are said: ${JSON.stringify(options.said)}`);
    // In the middle of a sentence: the mark ends the paragraph; the words after it are another. No `\appendix`
    // comes before it, so the page places the list where it is written, between the two paragraphs, and nothing
    // is said (#521).
    const middle = read('mid-sentence');
    assert.ok(/The works are listed\n\n<bibliography \/>\n\nhere in the middle of a sentence\.\n$/.test(middle.emd), `the sentence is two paragraphs round the list's place:\n${middle.emd}`);
    assert.deepEqual(middle.said, [], `and nothing is said: ${JSON.stringify(middle.said)}`);
    // A brace group round the command (`{\small\printbibliography}`, Pandoc's span of no id, class or attribute)
    // is no inline of its own: the mark in it ends the paragraph, and the list stands there.
    const moved = msg('latex-printbibliography-moved');
    const group = read('brace-group');
    assert.ok(group.emd.endsWith(before), `in a brace group, the list stands where it was written:\n${group.emd}`);
    assert.ok(group.said.length === 1 && /`\\small`/.test(group.said[0]), `and only the skipped \\small is said: ${JSON.stringify(group.said)}`);
    // What builds nothing next to the mark (a `\label` after it, a line break before it) neither moves the list
    // nor is said as a line joined.
    for (const name of ['label-after', 'line-break']) {
      const got = read(name);
      assert.ok(got.emd.endsWith('This is the last sentence.\n\n<bibliography />\n'), `${name}: the list at the end:\n${got.emd}`);
      assert.ok(!got.said.some((m) => m.startsWith(moved) || /hard line break/.test(m)), `${name}: no line says it moved, nor that lines join: ${JSON.stringify(got.said)}`);
    }
    // A mark is one the macro file leaves, so only a file read with one (LaTeX's) has marks: in Markdown a span
    // whose id begins `enscribe:` is the author's own, and its paragraph stays one. And an inline that builds
    // nothing at a paragraph's edge (an empty span, or one of an id only) leaves no space there, on either table.
    const paragraph = (table, c) => writeImported(structuredClone(convertPandoc({ meta: {}, blocks: [{ t: 'Para', c }] }, { table, onDropped: () => {} })),
      new VFile({ path: 'edge.emd' }), null).replace(/^<config [^\n]*\n\n/, '').replace(/\n<data>[\s\S]*$/, '');
    const authors = { t: 'Span', c: [['enscribe:note', [], []], [S('here')]] };
    assert.equal(paragraph('pandoc', [S('Words'), SP, authors, SP, S('more.')]), 'Words here more.\n', 'in Markdown, a span of the reserved prefix is not a mark: one paragraph');
    const empty = { t: 'Span', c: [A(), []] };
    const idOnly = { t: 'Span', c: [A('anch'), []] };
    for (const table of ['pandoc', 'latex']) {
      assert.equal(paragraph(table, [S('Words'), SP, empty]), 'Words\n', `${table}: an empty span at a paragraph's end leaves no space`);
      assert.equal(paragraph(table, [empty, SP, S('Words')]), 'Words\n', `${table}: nor at its start`);
      assert.equal(paragraph(table, [S('Words'), SP, idOnly]), 'Words\n', `${table}: nor a span of an id only`);
    }
    // A mark inside an inline (`\emph{the \printbibliography}`) is not a place among the blocks: the paragraph
    // does not end there, no marker stands inside the emphasis, and the run says where the list is placed.
    const listMark = { t: 'Span', c: [['enscribe:printbibliography', [], []], []] };
    const nestedSaid = [];
    const nested = writeImported(structuredClone(convertPandoc({ meta: {}, blocks: [{ t: 'Header', c: [1, A('sec:main'), [S('Main')]] },
      { t: 'Para', c: [S('See'), SP, { t: 'Emph', c: [S('the'), SP, listMark] }, SP, S('end.')] }] }, { table: 'latex', onDropped: (m) => nestedSaid.push(m) })),
    new VFile({ path: 'nested.emd' }), null).replace(/^<config [^\n]*\n\n/, '').replace(/\n<data>[\s\S]*$/, '');
    assert.ok(!/<bibliography/.test(nested), `a mark inside emphasis makes no marker there:\n${nested}`);
    assert.deepEqual(nestedSaid, [`${msg('latex-printbibliography-moved')}.`], `and the run says where the list is placed: ${JSON.stringify(nestedSaid)}`);
    console.log('PASS: pandoc-import — LaTeX, reply 32-13: a mark ends its paragraph; a list on the line after a paragraph keeps its place, and nothing is said; a Markdown span is no mark');
  }

  // ── Reply 32-14: a reference in a table's cell reaches its target. A file of my own, read by Pandoc 3.10 (its
  //    stored tree): an equation whose label the LaTeX table renames (`eq:heat` to `eqn:heat`) and a section whose
  //    bare label it renames (`setup` to `sec:setup`), each referred to from a cell of a tabular. The page shows
  //    each number, with no mark, and nothing is said of them: the run says only that the columns' alignment is
  //    not kept, and the render says nothing.
  {
    const dir = join(FIXTURES, 'import-readback', 'latex', 'cell-refs');
    const stored = JSON.parse(readFileSync(join(dir, 'cell-refs.tex.pandoc.json'), 'utf8'));
    const said = [];
    const tree = convertPandoc(stored.tree, { table: 'latex', source: { name: 'cell-refs.tex', text: readFileSync(join(dir, 'cell-refs.tex'), 'utf8') },
      onDropped: (m) => said.push(m), paths: { source: dir, target: dir } });
    const file = renderArticleTreeFile(structuredClone(tree), { assetsDir: dir });
    const html = String(file);
    const cells = [...html.matchAll(/<td>(<a [^>]*>[^<]*<\/a>)<\/td>/g)].map((m) => m[1]);
    assert.equal(cells.length, 2, `two references in the table's cells: ${JSON.stringify(cells)}`);
    assert.ok(/^<a href="#eqn:heat" class="xref"[^>]*>1<\/a>$/.test(cells[0]), `the cell's reference reaches the equation: ${cells[0]}`);
    assert.ok(/^<a href="#sec:setup" class="xref"[^>]*>1<\/a>$/.test(cells[1]), `the cell's reference reaches the section: ${cells[1]}`);
    const marks = html.match(/\?\?[a-z]+:[^?]*\?\?/g) ?? [];
    assert.deepEqual(marks, [], `no mark on the page: ${JSON.stringify(marks)}`);
    const alignment = INTERCHANGE.pandoc.import.find((r) => r.id === 'table-alignment').message;
    assert.deepEqual(said, [alignment], `the run says only that the alignment is not kept: ${JSON.stringify(said)}`);
    assert.deepEqual(file.messages.map((m) => m.reason), [], 'and the render says nothing');
    console.log('PASS: pandoc-import — LaTeX, reply 32-14: a reference in a table\'s cell reaches its renamed target, an equation\'s and a section\'s');
  }

  // ── \appendix, by the macro file's mark (#659): the span of the reserved label stands nowhere, and each
  //    first-level heading after it is an appendix, renamed by its own prefix (`labels: target`). The mark
  //    on a line of its own is a paragraph of its own, which is not made; at a paragraph's end it leaves
  //    the paragraph's words.
  {
    const mark = { t: 'Span', c: [['enscribe:appendix', [], [['label', 'enscribe:appendix']]], []] };
    const H = (level, id, words) => ({ t: 'Header', c: [level, A(id), [S(words)]] });
    const emdOf = (blocks) => {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table: 'latex', onDropped: (m) => said.push(m) });
      return { said, emd: writeImported(structuredClone(tree), new VFile({ path: 'appendix.emd' }), null).replace(/^<config [^\n]*\n\n/, '') };
    };
    const alone = emdOf([H(1, 'sec:main', 'Main'), { t: 'Para', c: [S('Text.')] }, { t: 'Para', c: [mark] }, H(1, 'sec:extra', 'Extra'), { t: 'Para', c: [S('More.')] }]);
    assert.equal(alone.emd, '<section #sec:main | Main>\n\nText.\n\n<book-part #app:extra type=appendix | Extra>\n\nMore.\n', `the heading after the mark is an appendix; the mark stands nowhere:\n${alone.emd}`);
    assert.deepEqual(alone.said, [], 'and nothing is said');
    const atEnd = emdOf([{ t: 'Para', c: [S('Ends'), SP, S('here.'), { t: 'SoftBreak' }, mark] }, H(1, 'sec:extra', 'Extra'), { t: 'Para', c: [S('More.')] }]);
    assert.equal(atEnd.emd, 'Ends here.\n\n<book-part #app:extra type=appendix | Extra>\n\nMore.\n', `at a paragraph's end, the paragraph keeps its words:\n${atEnd.emd}`);
    // A \subsection after the first \section that follows \appendix is a section of that appendix (the
    // headings under an appendix, read one level up: the table of Pandoc's tree, #187 part 5b), and the
    // next \section is the next appendix (reply 32-10; measured on a file of my own with Pandoc 3.10).
    const sub = emdOf([H(1, 'sec:main', 'Main'), { t: 'Para', c: [S('Text.')] }, { t: 'Para', c: [mark] },
      H(1, 'sec:proofs', 'Proofs'), { t: 'Para', c: [S('Intro.')] }, H(2, 'sec:first', 'First proof'), { t: 'Para', c: [S('Detail.')] },
      H(1, '', 'Data'), { t: 'Para', c: [S('More.')] }]);
    assert.equal(sub.emd, '<section #sec:main | Main>\n\nText.\n\n<book-part #app:proofs type=appendix | Proofs>\n\nIntro.\n\n<section #sec:first | First proof>\n\nDetail.\n\n'
      + '<book-part type=appendix | Data>\n\nMore.\n', `a \\subsection under an appendix is a section of it:\n${sub.emd}`);
    console.log('PASS: pandoc-import — LaTeX: \\appendix by the macro file\'s mark; the headings after it are appendices, a \\subsection a section of its appendix');
  }

  // ── `link-attributes` does not count the two attributes Pandoc gives a cross-reference of its own
  //    (`reference-type`, `reference`) as lost, as it does not an autolink's classes; any other is lost, and said.
  {
    const link = (kvs) => ({ t: 'Para', c: [{ t: 'Link', c: [['', [], kvs], [{ t: 'Str', c: '2' }], ['#sec:m', '']] }] });
    const run = (kvs) => { const said = []; convertPandoc({ meta: {}, blocks: [link(kvs)] }, { onDropped: (m) => said.push(m) }); return said; };
    const lost = INTERCHANGE.pandoc.import.find((r) => r.id === 'link-attributes').message;
    assert.deepEqual(run([['reference-type', 'ref'], ['reference', 'sec:m']]), [], 'a cross-reference\'s own two attributes are not reported as lost');
    assert.deepEqual(run([['reference-type', 'ref'], ['reference', 'sec:m'], ['data-x', 'y']]), [lost], 'any other attribute is, in the row\'s words');
    assert.deepEqual(run([['data-x', 'y']]), [lost], 'as on any link');
    console.log('PASS: pandoc-import — link-attributes: a cross-reference\'s own attributes are not reported as lost; any other is');
  }

  // ── A tie at run time, told to an author (interchange.md, "A tie at run time"): what happened in the
  //    document (the block is marked as both of two kinds, Enscribe cannot tell which, it is imported as
  //    plain content), and the two rows' ids in brackets, for whoever debugs.
  {
    const classRow = (id, cls, to) => ({ id, from: `Div.${cls}`, to, disposition: 'maps',
      selectors: { from: { name: 'Div', classes: [cls], attrs: [] }, to: { name: to, classes: [], attrs: [] } } });
    const rows = [...INTERCHANGE.pandoc.import, classRow('probe-theorem', 'theorem', 'theorem'), classRow('probe-lemma', 'lemma', 'lemma')];
    const taken = loadPandocRows(rows, PANDOC_CASES).take({ t: 'Div', c: [['', ['theorem', 'lemma'], []], []] }, null);
    assert.equal(tieLine('A block', taken.tie, 'imported as plain content'),
      'A block is marked as both `theorem` and `lemma`, and Enscribe cannot tell which it is; it is imported as plain content. [rows probe-theorem, probe-lemma]',
      'the line says what happened in the document, then the rows in brackets');
    console.log('PASS: pandoc-import — a tie at run time is told to an author, the rows in brackets');
  }

  // ── `labels: target` (notes/specs/interchange.md, "`labels: target`"): a label renamed by the element it names ──
  {
    const xrefTag = (target, kwargs = {}) => ({ ...makeTag('xref', [], { kwargs }), atRefs: [target], content: null });
    const tree = { type: 'root', children: [
      makeTag('section', [{ type: 'text', value: 'Intro' }], { id: 'intro' }),
      makeOpaqueTag('display-math', 'a = b', { contentHandler: 'math-display', id: 'eq:newton' }),
      makeOpaqueTag('display-math', 'c = d', { contentHandler: 'math-display', id: 'eqn:newton' }),
      makeTag('theorem', [{ type: 'text', value: 'True.' }], { id: 'thm1' }),
      makeTag('fig', [], { id: 'fig:river', kwargs: { src: 'r.png' } }),
      makeTag('p', [{ type: 'text', value: 'Kept.' }], { id: 'note-a' }),
      { type: 'paragraph', children: [
        xrefTag('eq:newton', { format: 'number' }), xrefTag('thm1'), xrefTag('intro'), xrefTag('nowhere'),
        makeTag('a', [{ type: 'text', value: 'the theorem' }], { kwargs: { href: '#thm1' } }),
        makeTag('a', [{ type: 'text', value: 'elsewhere' }], { kwargs: { href: 'https://example.org/#thm1' } }),
      ] },
    ] };
    const reports = [];
    renameLabels(tree, 'target', (m) => reports.push(m));
    const [sec, eq1, eq2, thm, fig, p, para] = tree.children;
    assert.equal(sec.id, 'sec:intro', 'a section labelled with no colon takes its element\'s prefix');
    assert.equal(eq1.id, 'eqn:newton', 'a display labelled eq:… takes eqn:, the label after its first colon kept');
    assert.equal(eq2.id, 'eqn:eqn:newton', 'a label that would become an id already given keeps its whole label after the prefix');
    assert.equal(reports.length, 1, 'the collision is reported, once');
    assert.ok(reports[0].includes('eqn:newton') && reports[0].includes('eq:newton'), `the report names both labels: ${reports[0]}`);
    assert.equal(thm.id, 'thm:thm1', 'a theorem labelled thm1 is thm:thm1');
    assert.equal(fig.id, 'fig:river', 'a label already in its element\'s form stays as it is');
    assert.equal(p.id, 'note-a', 'an element with no prefix keeps its id');
    const [r1, r2, r3, r4, a1, a2] = para.children;
    assert.deepEqual([r1.atRefs, r2.atRefs, r3.atRefs, r4.atRefs], [['eqn:newton'], ['thm:thm1'], ['sec:intro'], ['nowhere']],
      'each reference follows its label; one to a label no element has is left as written');
    assert.equal(r1.kwargs.format, 'number', 'a reference keeps its own attributes');
    assert.equal(a1.kwargs.href, '#thm:thm1', 'a link to a label follows it');
    assert.equal(a2.kwargs.href, 'https://example.org/#thm1', 'a link elsewhere is not a link to a label');
    // A fallback that is itself taken: `w:q:x` is eqn:q:x, `p:x` is eqn:x, so `q:x` can be neither, and
    // takes a free id; each reference reaches its own label's element.
    const three = { type: 'root', children: [
      makeOpaqueTag('display-math', 'a', { contentHandler: 'math-display', id: 'w:q:x' }),
      makeOpaqueTag('display-math', 'b', { contentHandler: 'math-display', id: 'p:x' }),
      makeOpaqueTag('display-math', 'c', { contentHandler: 'math-display', id: 'q:x' }),
      { type: 'paragraph', children: [xrefTag('w:q:x'), xrefTag('p:x'), xrefTag('q:x')] },
    ] };
    const said = [];
    renameLabels(three, 'target', (m) => said.push(m));
    const ids = three.children.slice(0, 3).map((n) => n.id);
    assert.equal(new Set(ids).size, 3, `three labels give three ids: ${JSON.stringify(ids)}`);
    assert.deepEqual(three.children[3].children.map((r) => r.atRefs[0]), ids, 'each reference reaches its own label\'s element');
    assert.ok(said.length === 1 && said[0].includes(ids[2]), `the line names the id given: ${JSON.stringify({ said, ids })}`);
    // A label holding a character an Enscribe id cannot hold (whitespace, `< > | " ' [ ] ,`): the character is
    // written `-`, the reference follows, and the run says so (the review: `thm:a|b` wrote a broken .emd).
    const odd = { type: 'root', children: [
      makeTag('theorem', [{ type: 'text', value: 'One.' }], { id: 'thm:a|b' }),
      makeOpaqueTag('display-math', 'x', { contentHandler: 'math-display', id: 'eq:a b' }),
      { type: 'paragraph', children: [xrefTag('thm:a|b'), xrefTag('eq:a b')] },
    ] };
    const saidOdd = [];
    renameLabels(odd, 'target', (m) => saidOdd.push(m));
    assert.deepEqual(odd.children.slice(0, 2).map((n) => n.id), ['thm:a-b', 'eqn:a-b'], 'a character an id cannot hold is written -');
    assert.deepEqual(odd.children[2].children.map((r) => r.atRefs[0]), ['thm:a-b', 'eqn:a-b'], 'and the references follow');
    assert.equal(saidOdd.length, 2, `each is said: ${JSON.stringify(saidOdd)}`);
    const back = writeImported(structuredClone(odd), new VFile({ path: 'odd.emd' }), null);
    assert.ok(back.includes('<theorem #thm:a-b') && back.includes('#eqn:a-b'), `the .emd holds ids that read back: ${back}`);
    console.log('PASS: pandoc-import — labels: target renames each label by the element it names, references and links follow, a collision is reported');
  }

  console.log('All pandoc-import tests passed.');

  // ── #412: unmapped pandoc nodes → sink + placeholder; explicit bibliography miss warns ──
  {
    const drops = [];
    const ast = { meta: {}, blocks: [
      { t: 'Para', c: [{ t: 'Str', c: 'ok' }] },
      { t: 'SomeExoticBlock', c: [] },
      { t: 'RawBlock', c: ['html', '<marquee>hi</marquee>'] },
    ] };
    const tree = convertPandoc(ast, { onDropped: (name) => drops.push(name) });
    // A kind with no row of its own takes its family's row, `block`, in its words.
    const blockRow = INTERCHANGE.pandoc.import.find((r) => r.id === 'block');
    assert.ok(drops.includes(blockRow.message), 'a block of a kind with no row is reported, in the words of the row block');
    const rawBlock = INTERCHANGE.pandoc.import.find((r) => r.id === 'raw-block');
    assert.ok(drops.includes(rawBlock.message), 'raw block reported, in its row\'s words');
    const markers = [];
    (function walk(ns) { for (const n of ns ?? []) {
      if (n?.type === 'enscribeTag' && n.tagname === 'lost') markers.push(n); // the loss mark, #187 item 15
      if (Array.isArray(n?.children)) walk(n.children);
      if (Array.isArray(n?.content)) walk(n.content);
    } })(tree.children ?? tree);
    assert.equal(markers.length, 2, 'placeholders for both lost blocks');
    assert.equal(markers[0].kwargs.what, 'SomeExoticBlock', 'placeholder names the node kind');

    // The paths a `bibliography` entry names, as the document wrote them (the CLI says each missing one).
    assert.deepEqual(bibliographyPaths({ bibliography: { t: 'MetaString', c: 'gone.bib' } }), ['gone.bib'], 'a string names one file');
    assert.deepEqual(bibliographyPaths({ bibliography: { t: 'MetaList', c: [{ t: 'MetaInlines', c: [S('a.bib')] }, { t: 'MetaString', c: 'sub/b.bib' }] } }),
      ['a.bib', 'sub/b.bib'], 'a list names each file');
    console.log('PASS: pandoc-import (#412) — sink + placeholders; the bibliography files named');
  }

  // A heading below the third level, at any depth, is a third-level section: the one row header-deep,
  // `Header[level>=4]`. Each is reported once, in the row's words, and goes the same way on the HTML
  // path (the interpreter over the importer's tree) and in the source `--emd` writes (writeImported):
  // a level-4, a level-7, a level-9 and a level-12 heading, from trees written here, each against a
  // level-3 heading; and the level-7 heading Pandoc's LaTeX reader makes of `\subparagraph` in a book
  // with parts (shapes/deep-heading.tex, its stored tree).
  {
    const deep = INTERCHANGE.pandoc.import.find((r) => r.id === 'header-deep');
    const heading = (level) => ({ meta: {}, blocks: [{ t: 'Header', c: [level, A('deep'), [S('Deep')]] }, { t: 'Para', c: [S('Words.')] }] });
    const paths = (ast) => {
      const reports = [];
      const tree = convertPandoc(ast, { onDropped: (m) => reports.push(m) });
      const html = String(renderArticleTreeFile(structuredClone(tree), {}));
      const emd = writeImported(structuredClone(tree), new VFile({ path: 'deep.emd' }), null);
      return { tree, reports, html, emd };
    };
    const third = paths(heading(3));
    assert.deepEqual(third.reports, [], 'a level-3 heading is reported nothing');
    assert.equal(third.emd, '<sub-sub-section #deep | Deep>\n\nWords.\n', 'a level-3 heading is written as a sub-sub-section');
    for (const level of [4, 7, 9, 12]) {
      const got = paths(heading(level));
      assert.deepEqual(tagged(got.tree, 'sub-sub-section').map((n) => n.id), ['deep'], `a level-${level} heading is a sub-sub-section`);
      assert.deepEqual(got.reports, [deep.message], `a level-${level} heading is reported once, in the words of header-deep`);
      assert.equal(got.html, third.html, `a level-${level} heading renders as a level-3 heading does (the HTML path)`);
      assert.equal(got.emd, third.emd, `a level-${level} heading is written as a level-3 heading is (--emd)`);
    }
    const latex = join(FIXTURES, 'import-readback', 'shapes', 'deep-heading.tex');
    const stored = JSON.parse(readFileSync(`${latex}.pandoc.json`, 'utf8')).tree;
    assert.deepEqual(stored.blocks.filter((b) => b.t === 'Header').map((b) => b.c[0]), [1, 2, 3, 7],
      'Pandoc\'s LaTeX reader makes \\subparagraph, in a book with parts, a level-7 heading');
    const book = paths(stored);
    const titles = (name) => tagged(book.tree, name).map((n) => JSON.stringify(n).match(/"value":"([^"]*)"/)?.[1]);
    assert.deepEqual(titles('sub-sub-section'), ['Echo Section', 'Foxtrot Detail'], 'the level-7 heading of the LaTeX file is a sub-sub-section, as its level-3 heading is');
    assert.deepEqual(book.reports.filter((m) => m === deep.message), [deep.message], 'the LaTeX file\'s level-7 heading is reported once');
    // The LaTeX file's tree is read with the LaTeX table's reader, so its headings carry no id Pandoc made up.
    for (const title of ['Echo Section', 'Foxtrot Detail']) {
      assert.ok(new RegExp(`<sub-sub-section id="sec:${title.toLowerCase().replace(' ', '-')}">\\s*<sub-sub-section-title>\\s*<h4>${title}</h4>`).test(book.html),
        `the HTML path renders ${title} as a sub-sub-section, inside the part and the chapter`);
    }
    assert.ok(book.emd.includes('<sub-sub-section | Foxtrot Detail>'), `--emd writes it as a sub-sub-section: ${book.emd}`);
    console.log('PASS: pandoc-import — a heading at level 4, 7, 9 or 12 (and LaTeX\'s \\subparagraph at level 7) is a third-level section, reported once, on the HTML path and with --emd');
  }

  // `\appendix` (notes/specs/interchange.md, "The table of Pandoc's tree"; #187 part 4): LaTeX written in Markdown is
  // read as LaTeX ("LaTeX written in Markdown", #741), so the command is a piece whose root holds the LaTeX table's mark
  // for it, as the second call gives it. It stands nowhere, and each first-level heading after it is an appendix, with
  // its id and what follows it, its sub-sections included. A heading inside a quotation stays a paragraph, after
  // `\appendix` too: header-nested and header-appendix are decided together, and the quotation decides ("Cases decided
  // together"). The same in the Quarto table and in Pandoc's.
  {
    const PIECE = (blocks) => ({ t: 'Div', c: [['', ['enscribe-latex'], []], blocks] });
    // What the second call gives for `\appendix`: the mark of the LaTeX table's macro file, a paragraph of its own.
    const APPENDIX = () => PIECE([{ t: 'Para', c: [{ t: 'Span', c: [['enscribe:appendix', [], [['label', 'enscribe:appendix']]], []] }] }]);
    const H = (level, id, words) => ({ t: 'Header', c: [level, A(id), [S(words)]] });
    const P = (words) => ({ t: 'Para', c: [S(words)] });
    const run = (blocks, table = 'quarto') => {
      const reports = [];
      const taken = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table, onDropped: (m) => reports.push(m),
        onTaken: (node, t) => { if (node.t === 'Header' || (node.t === 'Span' && node.c[0][0].startsWith('enscribe:'))) taken.push(`${node.t} ${t.deciding.id}`); } });
      const html = String(renderArticleTreeFile(structuredClone(tree), {}));
      const emd = writeImported(structuredClone(tree), new VFile({ path: 'appendix.emd' }), null);
      return { tree, reports, taken, html, emd, lost: tagged(tree, 'lost') };
    };
    const message = (id) => INTERCHANGE.pandoc.import.find((r) => r.id === id).message;
    const shape = () => [H(1, 'sec-main', 'Main'), P('Body.'), APPENDIX(), H(1, 'sec-a', 'Extra'), P('Text.'),
      H(2, 'sec-a-detail', 'Detail'), P('More.'), H(1, 'sec-b', 'Second'), P('Two.')];
    for (const table of ['quarto', 'pandoc']) {
      const got = run(shape(), table);
      const ids = table === 'quarto' ? ['sec:main', 'sec:a', 'sec:a-detail', 'sec:b'] : ['sec-main', 'sec-a', 'sec-a-detail', 'sec-b'];
      assert.deepEqual(got.taken, ['Header header', 'Span latex-appendix', 'Header header-appendix', 'Header header-appendix-2', 'Header header-appendix'],
        `${table}: the command takes latex-appendix, each first-level heading after it header-appendix`);
      // The Quarto table's document row writes its `<config>` first ("The Quarto table"); the rest is compared.
      assert.equal(got.emd.replace(/^<config [^\n]*\n\n/, ''), `<section #${ids[0]} | Main>\n\nBody.\n\n<book-part #${ids[1]} type=appendix | Extra>\n\nText.\n\n`
        + `<section #${ids[2]} | Detail>\n\nMore.\n\n<book-part #${ids[3]} type=appendix | Second>\n\nTwo.\n`,
        `${table}: the headings after \\appendix are appendices, with their ids; the command stands nowhere`);
      assert.deepEqual([got.reports, got.lost.length], [[], 0], `${table}: nothing is reported, and no loss mark stands for the command`);
      const appendix = new RegExp(`<book-part id="${ids[1]}" book-part-type="appendix">[\\s\\S]*<section id="${ids[2]}">[\\s\\S]*</book-part>\\s*<book-part id="${ids[3]}" book-part-type="appendix">`);
      assert.ok(appendix.test(got.html), `${table}: the page has two appendices, the sub-section inside the first: ${got.html.slice(got.html.indexOf('<book-part'), got.html.indexOf('<book-part') + 400)}`);
    }

    // Both at once: a first-level heading inside a quotation, after \appendix. The quotation decides: it
    // is header-nested's paragraph, as it is before \appendix, and the heading after the quotation is
    // still an appendix.
    const quoted = run([APPENDIX(), { t: 'BlockQuote', c: [H(1, 'sec-q', 'Quoted')] }, H(1, 'sec-a', 'Extra')]);
    assert.deepEqual(quoted.taken, ['Span latex-appendix', 'Header header-nested', 'Header header-appendix'],
      'a heading inside a quotation after \\appendix takes header-nested, not header-appendix');
    const [p] = tagged(quoted.tree, 'p');
    assert.ok(p && p.id === 'sec:q', `and it is a paragraph keeping its id: ${JSON.stringify(p).slice(0, 160)}`);
    assert.deepEqual(quoted.reports, [message('header-nested')], 'reported once, in the words of header-nested');
    assert.deepEqual(tagged(quoted.tree, 'book-part').map((n) => n.id), ['sec:a'], 'the heading after the quotation is the one appendix');

    // The headings under an appendix are read one level up (part 5b): `##` a section of the appendix, `###`
    // a sub-section, `####` a sub-sub-section, a deeper one a sub-sub-section, reported once.
    const levels = run([H(1, 'sec-main', 'Main'), APPENDIX(), H(1, 'sec-a', 'Extra'), H(2, 'sec-m', 'Methods'), P('M.'), H(3, 'sec-d', 'Detail'),
      H(4, 'sec-e', 'Deeper'), H(5, 'sec-f', 'Deepest'), P('F.')]);
    assert.deepEqual(levels.taken, ['Header header', 'Span latex-appendix', 'Header header-appendix', 'Header header-appendix-2', 'Header header-appendix-3', 'Header header-appendix-4', 'Header header-appendix-deep'],
      `the headings under an appendix take their rows: ${JSON.stringify(levels.taken)}`);
    assert.deepEqual(['section', 'sub-section', 'sub-sub-section'].map((t) => tagged(levels.tree, t).map((n) => n.id)), [['sec:main', 'sec:m'], ['sec:d'], ['sec:e', 'sec:f']],
      'one level up: a section, a sub-section, two sub-sub-sections');
    assert.deepEqual(levels.reports, [message('header-appendix-deep')], `the heading below the third level of an appendix is reported once: ${JSON.stringify(levels.reports)}`);
    // A level-2 heading after \appendix, before any first-level one, is a sub-section; a first-level
    // heading before \appendix is a section.
    const early = run([H(1, 'sec-main', 'Main'), APPENDIX(), H(2, 'sec-x', 'Early'), H(1, 'sec-a', 'Extra')]);
    assert.deepEqual(early.taken, ['Header header', 'Span latex-appendix', 'Header header-2', 'Header header-appendix'],
      'a level-2 heading after \\appendix is a sub-section, the first-level heading after it an appendix');

    // The command inside a quotation starts the appendices too, as LaTeX's `\appendix` does, which is global.
    const inQuote = run([{ t: 'BlockQuote', c: [APPENDIX()] }, H(1, 'sec-a', 'Extra')]);
    assert.deepEqual(inQuote.taken, ['Span latex-appendix', 'Header header-appendix'], `\\appendix inside a quotation starts the appendices, as in LaTeX: ${JSON.stringify(inQuote.taken)}`);

    // The command inside a fenced block (a Div, which stays in the flow) counts for every block after it,
    // as in LaTeX: the heading after the block is an appendix.
    const fenced = run([{ t: 'Div', c: [A(), [APPENDIX()]] }, H(1, 'sec-a', 'Extra')]);
    assert.deepEqual(fenced.taken, ['Span latex-appendix', 'Header header-appendix'], 'a command inside a fenced block counts for the blocks after the block');

    // An equation environment written in Markdown is a display, before and after \appendix: a piece in a sentence that
    // holds display math, alone in its paragraph, which it takes in.
    const align = () => ({ t: 'Para', c: [{ t: 'Span', c: [['', ['enscribe-latex'], []], [{ t: 'Math', c: [{ t: 'DisplayMath' }, '\\begin{align}\nq &= r\n\\end{align}'] }]] }] });
    const math = run([align(), APPENDIX(), H(1, 'sec-a', 'Extra'), align()]);
    assert.deepEqual(math.taken, ['Span latex-appendix', 'Header header-appendix'], 'the command and the heading after it');
    assert.deepEqual(tagged(math.tree, 'display-math').map((d) => d.kwargs?.environment ?? d.positional?.[0] ?? 'align'), ['align', 'align'], 'both equations are displays');
    assert.equal(tagged(math.tree, 'p').length, 0, 'each takes in the paragraph it stands alone in');
    console.log('PASS: pandoc-import — \\appendix written in Markdown, read as LaTeX: the first-level headings after it are appendices; a quoted heading stays a paragraph; the command in a quotation starts them, as in LaTeX; an equation environment is a display');
  }

  // A decider that answers none of its rows (notes/specs/interchange.md, "Cases decided together") is an
  // error that names it: the node takes none of the decider's rows, its kind's main row maps it, and a loss
  // mark and a line in the run name the decider, its answer and its rows. Run on the tables loaded with a
  // wrong decider (the loaded tables may be given as `tables`).
  {
    const name = 'header-nested header-appendix header-appendix-marked header-appendix-2 header-appendix-3 header-appendix-4 header-appendix-deep';
    assert.equal(typeof IMPORTER_CASES[name], 'function', 'the importer decides header-nested and header-appendix together');
    const tables = loadPandocTables(INTERCHANGE, { ...IMPORTER_CASES, [name]: () => 'header-2' });
    const reports = [];
    const taken = [];
    const tree = convertPandoc({ meta: {}, blocks: [{ t: 'Header', c: [1, A('sec-a'), [S('Extra')]] }] }, { tables, onDropped: (m) => reports.push(m),
      onTaken: (node, t) => { if (node.t === 'Header') taken.push(t.deciding.id); } });
    assert.deepEqual(taken, ['header'], 'a heading whose decider answers none of its rows takes neither, and its kind\'s main row maps it');
    assert.equal(tagged(tree, 'section').length, 1, 'it is a section');
    const lost = tagged(tree, 'lost');
    assert.equal(lost.length, 1, 'a loss mark stands at its place');
    assert.equal(reports.length, 1, `one line in the run: ${JSON.stringify(reports)}`);
    for (const word of [name, 'header-2', 'header-nested', 'header-appendix']) {
      assert.ok(reports[0].includes(word), `the line names the decider, its answer and its rows (${word}): ${reports[0]}`);
    }
    // A node that meets a tie at run time and a decider's wrong answer is marked for both (finding 2): a
    // span of two one-class rows, beside two rows of its kind decided together, whose decider answers
    // wrongly (rows added to a table in memory; on Span, which has no row that tests an attribute).
    const altered = structuredClone(INTERCHANGE);
    const spanRow = (id, fields, from) => ({ id, example: '[Words]{.probe}', disposition: 'maps', ...fields,
      selectors: { from, to: { name: fields.to, classes: [], attrs: [] } } });
    altered.pandoc.import.push(
      spanRow('span-probe-a', { from: 'Span.probe-a', to: 'b' }, { name: 'Span', classes: ['probe-a'], attrs: [] }),
      spanRow('span-probe-b', { from: 'Span.probe-b', to: 'i' }, { name: 'Span', classes: ['probe-b'], attrs: [] }),
      spanRow('span-case-a', { from: 'Span', variant: 'probe a', to: 'sup' }, { name: 'Span', classes: [], attrs: [] }),
      spanRow('span-case-b', { from: 'Span', variant: 'probe b', to: 'sub' }, { name: 'Span', classes: [], attrs: [] }));
    const both = loadPandocTables(altered, { ...IMPORTER_CASES, 'span-case-a span-case-b': () => 'header-2' });
    const bothSaid = [];
    const bothTree = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [{ t: 'Span', c: [['', ['probe-a', 'probe-b'], []], [S('Words.')]] }] }] },
      { tables: both, table: 'pandoc', onDropped: (m) => bothSaid.push(m) });
    assert.equal(tagged(bothTree, 'lost').length, 2, `a tie and a wrong answer leave two marks: ${JSON.stringify(bothSaid)}`);
    assert.ok(bothSaid.some((m) => m.includes('span-case-a span-case-b')) && bothSaid.some((m) => m.includes('span-probe-a') && m.includes('span-probe-b')),
      `and two lines, the decider's and the tie's: ${JSON.stringify(bothSaid)}`);
    console.log('PASS: pandoc-import — a decider that answers none of its rows is reported with a loss mark, naming it, and takes none of them; a raw block answered wrongly starts no appendices; a tie and a wrong answer are both marked');
  }

  // A request for every work (`nocite: "@*"`, `\nocite{*}`) is `<bibliography type=full>`; one that names
  // works has no form, and the run says so (notes/specs/interchange.md, "What the list holds"; #155).
  {
    const CITES = (...keys) => keys.map((id) => ({ t: 'Cite', c: [[{ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 1, citationHash: 0 }], [S(`@${id}`)]] }));
    const BIB = { bibliography: { t: 'MetaInlines', c: [S('refs.bib')] } };
    const H = (id, words) => ({ t: 'Header', c: [1, [id, [], []], [S(words)]] });
    const REFS = { t: 'Div', c: [['refs', [], []], []] };
    const TEXT = { t: 'Para', c: [S('Read'), SP, ...CITES('otter2020')] };
    const NAMED = `${INTERCHANGE.pandoc.import.find((r) => r.id === 'meta-nocite')?.message}`;
    const run = (nocite, blocks, table = 'quarto') => {
      const said = [];
      const tree = convertPandoc({ meta: { ...BIB, ...(nocite ? { nocite } : {}) }, blocks }, { table, onDropped: (m) => said.push(m) });
      return { said, lists: tagged(tree, 'bibliography').map((n) => [n.id ?? null, n.kwargs.type ?? null]), emd: writeImported(tree, new VFile({ path: 'refs.emd' }), null) };
    };
    // Markdown gives the request as a line; with several works, as a paragraph; LaTeX, as a list of requests.
    const all = { t: 'MetaInlines', c: CITES('*') };
    const both = { t: 'MetaBlocks', c: [{ t: 'Para', c: [...CITES('heron2021'), S(','), SP, ...CITES('*')] }] };
    const latex = { t: 'MetaList', c: [{ t: 'MetaInlines', c: CITES('heron2021') }, { t: 'MetaInlines', c: CITES('*') }] };
    for (const [what, request] of Object.entries({ all, both, latex })) {
      const placed = run(request, [TEXT, H('references', 'References'), REFS]);
      assert.deepEqual([placed.lists, placed.said], [[['references', 'full']], []], `${what}: the list the document places asks for every work: ${JSON.stringify(placed)}`);
      assert.ok(placed.emd.includes('<bibliography #references type=full />'), placed.emd);
      const none = run(request, [TEXT]);
      assert.deepEqual([none.lists, none.said], [[[null, 'full']], []], `${what}: with no list placed, one is written`);
      assert.ok(/otter2020>\.?\n\n<bibliography type=full \/>\n\n<data>/.test(none.emd), `at the end, before the library:\n${none.emd}`);
    }
    // With no bibliography there is nothing to list, and the page would add no list: none is written.
    const bare = [];
    const noWorks = convertPandoc({ meta: { nocite: all }, blocks: [{ t: 'Para', c: [S('Text.')] }] }, { table: 'quarto', onDropped: (m) => bare.push(m) });
    assert.deepEqual([tagged(noWorks, 'bibliography').length, bare], [0, []], 'a request with no bibliography writes no list');
    const named = run({ t: 'MetaInlines', c: CITES('heron2021') }, [TEXT, H('references', 'References'), REFS]);
    assert.deepEqual([named.lists, named.said], [[['references', null]], [NAMED]], `works asked for by name: said, and the list as it was: ${JSON.stringify(named)}`);
    const plain = run(null, [TEXT, H('references', 'References'), REFS]);
    assert.deepEqual([plain.lists, plain.said], [[['references', null]], []], 'no request: the list of the works cited, with nothing said');
    console.log('PASS: pandoc-import (#155) — a request for every work is `<bibliography type=full>`, wherever the list stands; one that names works is said');
  }

  // The list of references (notes/specs/interchange.md, "The table of Pandoc's tree"; #187 part 5a): Pandoc's
  // `refs` block is Enscribe's `<bibliography />` marker, and one step, once the tree is mapped, takes in the
  // heading of the section that holds only the list (its words the list's heading, its id the list's) or the
  // last heading of a document that names a bibliography, has no `refs` block and no
  // `reference-section-title`. What it does not cover is reported by two rows (#521). Trees written here.
  {
    const root = mkdtempSync(join(tmpdir(), 'enscribe-import-refs-'));
    try {
      writeFileSync(join(root, 'refs.bib'), '@article{otter2020,\n  author = {Otter, Ada},\n  title = {Rivers at night},\n  journal = {Journal of Small Mammals},\n  year = {2020}\n}\n');
      const H = (level, id, inlines, classes = []) => ({ t: 'Header', c: [level, [id, classes, []], typeof inlines === 'string' ? [S(inlines)] : inlines] });
      const P = (words) => ({ t: 'Para', c: [S(words)] });
      const CITE = { t: 'Para', c: [S('Otters'), SP, S('fish.'), SP, { t: 'Cite', c: [[{ citationId: 'otter2020', citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], [S('[@otter2020]')]] }] };
      const REFS = (blocks = []) => ({ t: 'Div', c: [['refs', [], []], blocks] });
      // `\appendix` as the second call gives it ("LaTeX written in Markdown"): the LaTeX table's mark, in a piece's root.
      const APPENDIX = { t: 'Div', c: [['', ['enscribe-latex'], []], [{ t: 'Para', c: [{ t: 'Span', c: [['enscribe:appendix', [], [['label', 'enscribe:appendix']]], []] }] }]] };
      const BIB = { bibliography: { t: 'MetaInlines', c: [S('refs.bib')] } };
      const FIELD = { 'reference-section-title': { t: 'MetaInlines', c: [S('Works'), SP, S('Cited')] } };
      const message = (id) => INTERCHANGE.pandoc.import.find((r) => r.id === id)?.message;
      const run = (blocks, { meta = BIB, table = 'quarto' } = {}) => {
        const reports = [];
        const taken = [];
        const tree = convertPandoc({ meta, blocks }, { table, onDropped: (m) => reports.push(m), paths: { source: root, target: root },
          onTaken: (node, t) => { if (node.t === 'Div') taken.push([t.deciding.id, ...t.adding.map((r) => r.id).sort()].join(' + ')); } });
        const html = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: root }));
        const headings = [...html.matchAll(/<h([1-4])[^>]*>([\s\S]*?)<\/h\1>/g)].map((m) => m[2].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
        const lists = tagged(tree, 'bibliography');
        const config = tagged(tree, 'config')[0]?.kwargs ?? {};
        return { tree, reports, taken, html, headings, lists, heading: config['bibliography-heading'], sections: tagged(tree, 'section').map((n) => n.id), emd: writeImported(structuredClone(tree), new VFile({ path: join(root, 'refs.emd') }), null) };
      };
      // Each heading on the page in order, the list's entries at their place.
      const order = (got) => got.headings.concat().join(' | ');

      // The paper's shape: the heading, the block, `\appendix`, an appendix. One heading, the list before the appendix.
      for (const table of ['quarto', 'pandoc']) {
        const got = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS(), APPENDIX, H(1, 'extra', 'Extra counts'), P('Counts.')], { table });
        assert.deepEqual(got.taken, ['div-refs'], `${table}: the refs block takes div-refs alone`);
        assert.deepEqual([got.lists.map((n) => n.id), got.heading, got.sections], [['references'], 'References', ['introduction']],
          `${table}: the heading is taken in: the list has its id and its words, and no section is written for it: ${JSON.stringify([got.lists.map((n) => n.id), got.heading, got.sections])}`);
        assert.deepEqual(got.reports, [], `${table}: nothing is reported: ${JSON.stringify(got.reports)}`);
        assert.ok(got.emd.includes('<bibliography #references />') && got.emd.includes('bibliography-heading=References'), `${table}: the .emd writes the marker and the heading: ${got.emd}`);
        assert.ok(/Introduction \| References \| [A ]*Extra counts/.test(order(got)) && got.headings.filter((h) => h === 'References').length === 1,
          `${table}: the page has one "References", before the appendix: ${order(got)}`);
        assert.ok(got.html.indexOf('Rivers at night') < got.html.indexOf('Extra counts') && got.html.includes('Rivers at night'), `${table}: the list stands before the appendix`);
      }

      // The list last: one heading.
      const last = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS()]);
      assert.deepEqual([last.taken, last.reports, last.headings.filter((h) => h === 'References').length], [['div-refs'], [], 1], `the list last: one heading, nothing reported: ${order(last)}`);

      // Between two sections: the heading is taken in, and the list stands there (#521): nothing to report.
      const between = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS(), H(1, 'afterword', 'Afterword'), P('A closing note.')]);
      assert.deepEqual(between.taken, ['div-refs'], `between two sections: the list stands there: ${JSON.stringify(between.taken)}`);
      assert.deepEqual([between.reports, between.heading, between.sections], [[], 'References', ['introduction', 'afterword']],
        `between two sections: reported once, the heading taken in: ${JSON.stringify(between.reports)}`);

      // A paragraph of the author's between the heading and the block: the section stays, the list has its own heading.
      const para = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), P('The works below are cited.'), REFS(), H(1, 'afterword', 'Afterword'), P('A closing note.')]);
      assert.deepEqual(para.taken, ['div-refs + div-refs-own-heading'], `a paragraph before the block: its heading stays a section: ${JSON.stringify(para.taken)}`);
      assert.deepEqual([[...para.reports].sort(), para.lists.map((n) => n.id), para.sections], [[message('div-refs-own-heading')], ['refs'], ['introduction', 'references', 'afterword']],
        `a paragraph before the block: the section stays, the list keeps the block's id, both reported: ${JSON.stringify(para.reports)}`);
      // What the block holds stands before the marker, and the section stays.
      const inside = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS([P('A note before the list.')])]);
      assert.deepEqual([inside.taken, inside.reports, inside.sections], [['div-refs + div-refs-own-heading'], [message('div-refs-own-heading')], ['introduction', 'references']],
        `a refs block that holds a note: the section stays: ${JSON.stringify(inside.reports)}`);
      assert.ok(inside.emd.indexOf('A note before the list.') < inside.emd.indexOf('<bibliography'), 'and the note stands before the marker');
      // The export's form today: the block holds the heading. Not taken in; reported.
      const exported = run([H(1, 'introduction', 'Introduction'), CITE, REFS([H(1, 'references', 'References', ['unnumbered'])])]);
      assert.deepEqual([exported.taken, exported.reports], [['div-refs + div-refs-own-heading'], [message('div-refs-own-heading')]], 'a refs block that holds its heading: reported, not taken in');

      // The last heading of a document that names a bibliography and has no refs block: the list's heading.
      const lastHeading = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered'])]);
      assert.deepEqual([lastHeading.lists.map((n) => n.id), lastHeading.heading, lastHeading.sections, lastHeading.reports], [['references'], 'References', ['introduction'], []],
        `a last heading, no refs block: the list's heading: ${JSON.stringify([lastHeading.lists.map((n) => n.id), lastHeading.heading, lastHeading.sections])}`);
      assert.equal(lastHeading.headings.filter((h) => h === 'References').length, 1, `one heading on the page: ${order(lastHeading)}`);
      // ... not where the document names no bibliography,
      const noBib = run([H(1, 'introduction', 'Introduction'), P('No citations.'), H(1, 'references', 'References', ['unnumbered'])], { meta: {} });
      assert.deepEqual([noBib.lists.length, noBib.heading, noBib.sections], [0, undefined, ['introduction', 'references']], 'with no bibliography, a last heading stays a section');
      // ... nor where the front matter names the list's heading: the field heads the list, the heading stays (as Quarto shows).
      const fieldLast = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered'])], { meta: { ...BIB, ...FIELD } });
      assert.deepEqual([fieldLast.lists.length, fieldLast.heading, fieldLast.sections, fieldLast.reports], [0, 'Works Cited', ['introduction', 'references'], []],
        `the field and a last heading: the field heads the list, the heading stays: ${JSON.stringify([fieldLast.heading, fieldLast.sections, fieldLast.reports])}`);

      // reference-section-title alone heads the list; it is no longer reported as left out.
      const field = run([H(1, 'introduction', 'Introduction'), CITE], { meta: { ...BIB, ...FIELD } });
      assert.deepEqual([field.heading, field.reports], ['Works Cited', []], `the field heads the list: ${JSON.stringify([field.heading, field.reports])}`);
      assert.ok(field.headings.includes('Works Cited'), `the page heads the list with it: ${order(field)}`);
      // The field and a heading before a refs block: the heading wins, as Quarto shows, and the run says the field is not used.
      const both = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS()], { meta: { ...BIB, ...FIELD } });
      assert.equal(both.heading, 'References', 'the heading before the block wins over the field');
      assert.ok(both.reports.length === 1 && both.reports[0].includes('reference-section-title'), `the run says the field is not used: ${JSON.stringify(both.reports)}`);

      // A heading with markup: its words, and one line.
      const markup = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'works-cited', [{ t: 'Emph', c: [S('Works')] }, SP, S('cited')], ['unnumbered']), REFS()]);
      assert.equal(markup.heading, 'Works cited', 'a heading with markup keeps its words');
      assert.ok(markup.reports.length === 1 && /markup/.test(markup.reports[0]), `and the run says its markup is not kept: ${JSON.stringify(markup.reports)}`);

      // After the review of part 5a. A title that is more than words (a note, raw content) is not taken in:
      // the heading stays a section, reported by div-refs-own-heading.
      for (const [label, inlines] of [['a note', [S('References'), { t: 'Note', c: [P('Compiled by hand.')] }]],
        ['LaTeX', [S('References'), SP, { t: 'Span', c: [['', ['enscribe-latex'], []], [{ t: 'Span', c: [['sec:refs', [], [['label', 'sec:refs']]], []] }]] }]]]) {
        const got = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', inlines, ['unnumbered']), REFS()]);
        assert.deepEqual([got.taken, got.sections, got.heading], [['div-refs + div-refs-own-heading'], ['introduction', 'references'], undefined],
          `a heading holding ${label} is not taken in: ${JSON.stringify([got.taken, got.sections, got.heading])}`);
      }
      // A refs block inside a fenced block is not the document's own block: its heading is not taken in, and the list stands there.
      const wrapped = run([H(1, 'introduction', 'Introduction'), CITE, { t: 'Div', c: [['', ['content-visible'], []], [H(1, 'references', 'References', ['unnumbered']), REFS()]] }, H(1, 'afterword', 'Afterword'), P('A closing note.')]);
      assert.deepEqual(wrapped.taken, ['div-refs + div-refs-own-heading', 'div'], `a refs block in a fenced block: its heading stays a section, and the list stands there (#521): ${JSON.stringify(wrapped.taken)}`);
      assert.deepEqual(wrapped.sections, ['introduction', 'references', 'afterword'], 'and its heading stays a section');
      // Inside a quotation: the heading's row; the list stands there.
      const quotedRefs = run([H(1, 'introduction', 'Introduction'), CITE, { t: 'BlockQuote', c: [REFS()] }]);
      assert.deepEqual(quotedRefs.taken, ['div-refs + div-refs-own-heading'], `a refs block in a quotation: the list stands there (#521): ${JSON.stringify(quotedRefs.taken)}`);
      // After \appendix, anything after the block moves: div-refs-moved.
      const late = run([H(1, 'introduction', 'Introduction'), CITE, APPENDIX, H(1, 'a', 'A'), REFS(), H(2, 'a-1', 'A.1'), P('Text.')]);
      assert.ok(late.taken[0].includes('div-refs-moved'), `a refs block after \\appendix, with a section after it: moved: ${JSON.stringify(late.taken)}`);
      // The refs block's classes and attributes: div-refs-attributes.
      const classed = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), { t: 'Div', c: [['refs', ['small'], [['style', 'font-size: small']]], []] }]);
      assert.ok(classed.taken[0].includes('div-refs-attributes') && classed.reports.includes(message('div-refs-attributes')), `a refs block's classes are reported: ${JSON.stringify([classed.taken, classed.reports])}`);
      // The field given as two paragraphs: meta-reference-section-title-blocks.
      const fieldBlocks = run([H(1, 'introduction', 'Introduction'), CITE], { meta: { ...BIB, 'reference-section-title': { t: 'MetaBlocks', c: [P('Works'), P('Cited')] } } });
      assert.ok(fieldBlocks.reports.includes(message('meta-reference-section-title-blocks')), `the field as paragraphs is reported: ${JSON.stringify(fieldBlocks.reports)}`);
      // A last heading in a document that names a bibliography but cites nothing stays a section; `nocite` cites.
      const uncited = run([H(1, 'introduction', 'Introduction'), P('No citations.'), H(1, 'references', 'References', ['unnumbered'])]);
      assert.deepEqual([uncited.lists.length, uncited.sections], [0, ['introduction', 'references']], 'with nothing cited, a last heading stays a section');
      const nocite = run([H(1, 'introduction', 'Introduction'), P('No citations.'), H(1, 'references', 'References', ['unnumbered'])],
        { meta: { ...BIB, nocite: { t: 'MetaInlines', c: [{ t: 'Cite', c: [[{ citationId: '*', citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], [S('@*')]] }] } } });
      assert.deepEqual([nocite.lists.map((n) => n.id), nocite.sections], [['references'], ['introduction']], 'with `nocite`, the last heading heads the list');
      // A second refs block: its heading stays a section, and the run says the list is shown once.
      const twice = run([H(1, 'introduction', 'Introduction'), CITE, H(1, 'references', 'References', ['unnumbered']), REFS(), H(1, 'more', 'More'), REFS()]);
      assert.deepEqual(twice.sections, ['introduction', 'more'], `the second refs block's heading stays a section: ${JSON.stringify(twice.sections)}`);
      assert.ok(twice.reports.some((m) => /second place for the list of references/.test(m)), `and the run says the list is shown once: ${JSON.stringify(twice.reports)}`);
      // A LaTeX theorem whose label is `refs`: a class row and an attribute row, one test each (the widened rule):
      // a tie at run time, plain content, one mark, one line naming both as written.
      const tieSaid = [];
      const tieTree = convertPandoc({ meta: {}, blocks: [{ t: 'Div', c: [['refs', ['theorem'], []], [P('A statement.')]] }] }, { table: 'latex', onDropped: (m) => tieSaid.push(m) });
      assert.equal(tagged(tieTree, 'lost').length, 1, `a theorem labelled refs leaves one mark: ${JSON.stringify(tieSaid)}`);
      assert.ok(tieSaid.some((m) => m.includes('`theorem`') && m.includes('`#refs`')), `and a line naming both as written: ${JSON.stringify(tieSaid)}`);
      // Once the heading's id is the list's, a link to `#refs` finds no target, and the run says so.
      const refsLink = run([H(1, 'introduction', 'Introduction'), { t: 'Para', c: [{ t: 'Link', c: [['', [], []], [S('the list')], ['#refs', '']] }] }, CITE,
        H(1, 'references', 'References', ['unnumbered']), REFS()]);
      assert.ok(refsLink.reports.some((m) => m.includes('#refs')), `a link to #refs is said: ${JSON.stringify(refsLink.reports)}`);
      // A link to the list's heading reaches the list, which carries the heading's id on the page (part 5b).
      const linked = run([H(1, 'introduction', 'Introduction'), { t: 'Para', c: [S('See'), SP, { t: 'Link', c: [['', [], []], [S('the list')], ['#references', '']] }, S('.')] }, CITE,
        H(1, 'references', 'References', ['unnumbered']), REFS()]);
      assert.ok(linked.html.includes('<bibliography id="references">') && linked.html.includes('href="#references"'), 'a link to the list\'s heading reaches the list');
      assert.deepEqual(linked.reports, [], `and nothing is said: ${JSON.stringify(linked.reports)}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    console.log('PASS: pandoc-import — the list of references: the refs block is the marker; the heading of a section that holds only the list, or the last heading, heads it; the field; what is not covered is reported (#521)');
  }

  // Quarto's theorems and proofs (notes/specs/interchange.md, "The Quarto table"; #187 part 5b): each kind
  // Enscribe has is its element, with the builder every format shares; the title is `name=`, or else a first
  // heading, taken in; a kind with no element keeps its text under its word and title in bold, and loses its
  // label; references are `<xref>`s. Trees written here, after the forms of the design note.
  {
    const H = (level, id, words) => ({ t: 'Header', c: [level, [id, [], []], typeof words === 'string' ? [S(words)] : words] });
    const P = (words) => ({ t: 'Para', c: [S(words)] });
    const DIV = (id, classes, kvs, blocks) => ({ t: 'Div', c: [[id, classes, kvs], blocks] });
    const CITE = (key, mode = 'AuthorInText') => ({ t: 'Cite', c: [[{ citationId: key, citationPrefix: [], citationSuffix: [], citationMode: { t: mode }, citationNoteNum: 1, citationHash: 0 }], [S(`@${key}`)]] });
    const run = (blocks, meta = {}, markdown = undefined) => {
      const reports = [];
      const taken = [];
      const tree = convertPandoc({ meta, blocks, ...(markdown ? { markdown } : {}) }, { table: 'quarto', onDropped: (m) => reports.push(m),
        onTaken: (node, t) => { if (node.t === 'Div') taken.push(t.deciding.id); } });
      const html = String(renderArticleTreeFile(structuredClone(tree), {}));
      return { tree, reports, taken, html, emd: writeImported(structuredClone(tree), new VFile({ path: 'thm.emd' }), null) };
    };
    const message = (table, id) => INTERCHANGE[table].import.find((r) => r.id === id)?.message;
    const name = (t, el) => tagged(t, el).map((n) => [n.id, contentWords(n, 'name')]);

    // The forms: a heading title, `name=`, a title one level down, a proof, a conjecture; references to each.
    const forms = run([
      DIV('thm-line', [], [], [H(2, 'straight-lines', 'Straight lines'), P('Through two points passes one line.')]),
      DIV('', ['proof'], [], [P('Take the two points.')]),
      DIV('lem-helper', [], [['name', 'A helper']], [P('Every line has two points.')]),
      DIV('prp-deep', [], [], [H(3, 'deep', 'A title one level down'), P('A proposition.')]),
      DIV('cnj-guess', [], [], [H(2, 'a-guess', 'A guess'), P('Every circle is round.')]),
      { t: 'Para', c: [S('See'), SP, CITE('thm-line'), S(','), SP, CITE('lem-helper'), S(','), SP, CITE('prp-deep'), SP, S('and'), SP, CITE('cnj-guess'), S('.')] },
    ]);
    assert.deepEqual(forms.taken, ['quarto-thm', 'quarto-proof', 'quarto-lem', 'quarto-prp', 'quarto-cnj'], `each block takes its kind's row: ${JSON.stringify(forms.taken)}`);
    assert.deepEqual([name(forms.tree, 'theorem'), name(forms.tree, 'lemma'), name(forms.tree, 'proposition'), tagged(forms.tree, 'proof').length],
      [[['thm:line', 'Straight lines']], [['lem:helper', 'A helper']], [['prop:deep', 'A title one level down']], 1], 'each kind its element, its label its id, its title its name');
    assert.equal(['section', 'sub-section', 'sub-sub-section'].reduce((k, t) => k + tagged(forms.tree, t).length, 0), 0, 'a heading title opens no section');
    assert.deepEqual(tagged(forms.tree, 'xref').map((n) => n.atRefs[0]), ['thm:line', 'lem:helper', 'prop:deep', 'cnj-guess'], 'each reference is a <xref>, a conjecture\'s as written');
    assert.ok(/<(b|strong)>Conjecture \(A guess\)\.<\/(b|strong)>\s*Every circle is round\./.test(forms.html), `a conjecture is its text under its word and title in bold: ${forms.html.slice(forms.html.indexOf('Conjecture') - 80, forms.html.indexOf('Conjecture') + 120)}`);
    assert.deepEqual(forms.reports, [statementOfNoKindLine('Conjecture')], `one line, naming the kind: ${JSON.stringify(forms.reports)}`);
    assert.ok(forms.html.includes('??xref') && !forms.html.includes('cnj-guess" id'), 'a reference to the conjecture shows as missing');

    // A title given twice: `name=` is the title; the heading stays inside, a paragraph, said once.
    const twice = run([DIV('thm-twice', [], [['name', 'From the attribute']], [H(2, 'from-the-heading', 'From the heading'), P('A statement.')])]);
    assert.deepEqual(name(twice.tree, 'theorem'), [['thm:twice', 'From the attribute']], 'name= is the title');
    assert.ok(tagged(twice.tree, 'theorem')[0].children?.some?.((c) => c.tagname === 'p') ?? JSON.stringify(tagged(twice.tree, 'theorem')[0]).includes('"tagname":"p"'), 'the heading stays inside, a paragraph');
    assert.deepEqual(twice.reports, [message('pandoc', 'header-nested')], `said once: ${JSON.stringify(twice.reports)}`);

    // A title with markup keeps it, as any inline content does; so does the markup name= reads as (#828: read by the
    // second call, whose reading the tree keeps beside it, `markdown`). Nothing is said of it (#850).
    const boundOnX = [S('Bound'), SP, S('on'), SP, { t: 'Math', c: [{ t: 'InlineMath' }, 'x'] }];
    const marked = run([DIV('thm-bound', [], [], [H(2, 'bound', boundOnX), P('A statement.')]),
      DIV('lem-typed', [], [['name', 'Bound on $x$']], [P('Another.')])], {}, { 'Bound on $x$': boundOnX });
    assert.deepEqual(marked.taken, ['quarto-thm', 'quarto-lem'], 'the kinds\' rows');
    assert.equal((marked.emd.match(/<name \| Bound on <\$x\$>>/g) ?? []).length, 2, `each name keeps its mathematics: ${marked.emd}`);
    assert.deepEqual(marked.reports, [], `nothing is said: ${JSON.stringify(marked.reports)}`);

    // A block marked as two kinds: a tie at run time, named as the author wrote it.
    const both = run([DIV('thm-both', ['proof'], [], [P('A block that is both.')])]);
    assert.equal(tagged(both.tree, 'lost').length, 1, 'one mark');
    assert.ok(both.reports.some((m) => m.includes('`#thm-…`') && m.includes('`proof`')), `a line naming both as written: ${JSON.stringify(both.reports)}`);

    // Links: to a theorem's label, renamed and reaching it; to a conjecture's, as written.
    const links = run([DIV('thm-line', [], [], [P('A statement.')]), DIV('cnj-guess', [], [], [P('Round.')]),
      { t: 'Para', c: [{ t: 'Link', c: [['', [], []], [S('the theorem')], ['#thm-line', '']] }, SP, { t: 'Link', c: [['', [], []], [S('the guess')], ['#cnj-guess', '']] }] }]);
    assert.deepEqual(tagged(links.tree, 'a').map((n) => n.kwargs.href), ['#thm:line', '#cnj-guess'], 'a link to a theorem follows its label; one to a conjecture stays as written');

    // The other prefixes and classes: each to its element, or kept as text under its word.
    const kinds = run([DIV('cor-c', [], [], [P('C.')]), DIV('def-d', [], [], [P('D.')]), DIV('exm-e', [], [], [P('E.')]), DIV('rem-r', [], [], [P('R.')]),
      DIV('', ['remark'], [], [P('R2.')]), DIV('prf-p', [], [], [P('P.')]), DIV('exr-x', [], [], [P('X.')]), DIV('alg-a', [], [], [P('A.')]),
      DIV('sol-s', [], [], [P('S.')]), DIV('', ['solution'], [], [P('S2.')])]);
    assert.deepEqual(['corollary', 'definition', 'example', 'remark', 'proof'].map((el) => tagged(kinds.tree, el).map((n) => n.id)),
      [['cor:c'], ['def:d'], ['ex:e'], ['rem:r', null], ['prf:p']], 'each prefix or class with an element makes it');
    for (const word of ['Exercise', 'Algorithm', 'Solution']) assert.ok(kinds.html.includes(`<b>${word}.</b>`), `a kind with no element is headed by its word: ${word}`);
    // One line for each block (a `sol-` block and a `.solution` block are two).
    assert.deepEqual([...kinds.reports].sort(), ['Algorithm', 'Exercise', 'Solution', 'Solution'].map((w) => statementOfNoKindLine(w)).sort(), `one line for each block: ${JSON.stringify(kinds.reports)}`);

    // The file asked for (reply 29-10): a titled theorem, a lemma on the same counter, a proof, a conjecture, and
    // a reference to each. Numbered by the page: the theorem 1, the lemma 2 (one count, #528).
    const asked = run([
      DIV('thm-main', [], [], [H(2, 'main', 'Main result'), P('All otters swim.')]),
      DIV('lem-aux', [], [], [P('Some otters swim.')]),
      DIV('', ['proof'], [], [P('By the lemma.')]),
      DIV('cnj-open', [], [], [P('All otters fish.')]),
      { t: 'Para', c: [S('See'), SP, CITE('thm-main'), S(','), SP, CITE('lem-aux'), SP, S('and'), SP, CITE('cnj-open'), S('.')] },
    ]);
    assert.ok(/Theorem 1[\s\S]{0,80}Main result/.test(asked.html) && /Lemma 2/.test(asked.html), `the theorem is 1 and the lemma 2: ${asked.html.slice(asked.html.indexOf('<theorem'), asked.html.indexOf('<theorem') + 300)}`);
    assert.ok(/See [\s\S]{0,120}Theorem[\s\S]{0,40}1[\s\S]{0,200}Lemma[\s\S]{0,40}2/.test(asked.html), 'the references print the theorem\'s and the lemma\'s words and numbers');
    assert.deepEqual(asked.reports, [statementOfNoKindLine('Conjecture')], `only the conjecture is said: ${JSON.stringify(asked.reports)}`);
    // After the review of part 5b. A statement's classes and attributes other than name= are said.
    const classed = run([DIV('thm-a', ['column-margin'], [['key', 'v']], [P('A.')]), DIV('', ['proof', 'small'], [], [P('B.')])]);
    assert.deepEqual(classed.reports, [message('quarto', 'quarto-thm-attributes'), message('quarto', 'quarto-proof-attributes')], `a statement's classes and attributes are said: ${JSON.stringify(classed.reports)}`);
    // A statement's own class is the one its row in the table names (reply 29-13, section 2): `proof` on a prf-
    // block and `remark` on a rem- block are their own; `.thm` on a thm- block is no class of Quarto's, and
    // is said (before the kinds were read from the table, the kind's prefix was taken as its own class).
    const own = run([DIV('thm-b', ['thm'], [], [P('C.')]), DIV('prf-c', ['proof'], [], [P('D.')]), DIV('rem-d', ['remark'], [], [P('E.')])]);
    assert.deepEqual(own.reports, [message('quarto', 'quarto-thm-attributes')], `only the class that is not the row's is said: ${JSON.stringify(own.reports)}`);
    // A heading taken in as a title keeps no id: a link to it is said.
    const titled = run([DIV('thm-line', [], [], [H(2, 'sec-lines', 'Straight lines'), P('One line.')]),
      { t: 'Para', c: [{ t: 'Link', c: [['', [], []], [S('the lines')], ['#sec-lines', '']] }] }]);
    assert.ok(titled.reports.some((m) => m.includes('#sec:lines') && /title/.test(m)), `a link to a title's heading is said: ${JSON.stringify(titled.reports)}`);
    // A kind with no element, with name= and a heading: the heading is a paragraph, as in a statement; no section.
    const noKind = run([DIV('cnj-x', [], [['name', 'A guess']], [H(2, 'why', 'Why'), P('Text.')]), P('After.')]);
    assert.equal(['section', 'sub-section', 'sub-sub-section'].reduce((k, t) => k + tagged(noKind.tree, t).length, 0), 0, 'its heading opens no section');
    assert.ok(noKind.reports.includes(message('pandoc', 'header-nested')), `and header-nested says so: ${JSON.stringify(noKind.reports)}`);
    // What name= reads as (#828: by the second call, its reading kept beside the tree): a theorem's name keeps its markup,
    // a subscript included; a kind with no element keeps the markup in its bold head; neither says anything of it.
    const onX = [S('On'), SP, { t: 'Math', c: [{ t: 'InlineMath' }, 'x'] }];
    const typedNoKind = run([DIV('cnj-y', [], [['name', 'On $x$']], [P('T.')]), DIV('thm-h', [], [['name', 'H~2~O']], [P('W.')])], {},
      { 'On $x$': onX, 'H~2~O': [S('H'), { t: 'Subscript', c: [S('2')] }, S('O')] });
    assert.match(typedNoKind.html, /H<sub>2<\/sub>O/, 'the theorem\'s name keeps its subscript');
    assert.deepEqual(typedNoKind.reports, [statementOfNoKindLine('Conjecture')], `only the conjecture's line is said: ${JSON.stringify(typedNoKind.reports)}`);
    assert.ok(/<(b|strong)>Conjecture \(On <inline-math><span class="katex">/.test(typedNoKind.html), 'the conjecture\'s head keeps the mathematics its name reads as');
    // One block of two rows that say the same line says it once.
    const once = run([DIV('prf-x', ['proof'], [], [H(2, 'b', [S('Bound'), SP, { t: 'Math', c: [{ t: 'InlineMath' }, 'x'] }]), P('P.')]), DIV('sol-x', ['solution'], [], [P('S.')])]);
    assert.deepEqual(once.reports, [statementOfNoKindLine('Solution')], `the line once for one block: ${JSON.stringify(once.reports)}`);
    console.log('PASS: pandoc-import — Quarto: theorems and proofs by prefix and class, titles from name= or a first heading, kinds with no element under their word, references and links (#187 part 5b)');
  }

  // Paths an import writes (notes/specs/interchange.md): a file the document names for Enscribe to read
  // (a bibliography, a figure's image) is written relative to the folder of the .emd; an absolute path,
  // an address with a scheme, and a link's address as they stand; a named bibliography is written as
  // named, whether it is there or not (reply 21-6).
  {
    const root = mkdtempSync(join(tmpdir(), 'enscribe-import-paths-'));
    try {
      mkdirSync(join(root, 'doc'));
      writeFileSync(join(root, 'doc', 'refs.bib'), '');
      writeFileSync(join(root, 'more.bib'), '');
      const more = join(root, 'more.bib');
      const img = (src) => ({ t: 'Para', c: [{ t: 'Image', c: [A(), [], [src, '']] }] });
      const ast = {
        meta: { bibliography: { t: 'MetaList', c: [{ t: 'MetaString', c: 'refs.bib' }, { t: 'MetaString', c: more }, { t: 'MetaString', c: 'gone.bib' }] } },
        blocks: [img('figs/a.png'), img('https://example.org/b.png'),
          { t: 'Para', c: [S('See'), SP, { t: 'Link', c: [A(), [S('the data')], ['data/x.csv', '']] }, SP, S('here.')] }],
      };
      const srcs = (tree) => ({ libs: tagged(tree, 'library').map((n) => n.kwargs.src), figs: tagged(tree, 'fig').map((n) => n.kwargs.src), href: tagged(tree, 'a')[0].kwargs.href });
      assert.deepEqual(srcs(convertPandoc(ast)), { libs: ['refs.bib', more, 'gone.bib'], figs: ['figs/a.png', 'https://example.org/b.png'], href: 'data/x.csv' },
        'with no folders, every path as the document wrote it');
      const source = join(root, 'doc');
      assert.deepEqual(srcs(convertPandoc(ast, { paths: { source, target: source } })), { libs: ['refs.bib', more, 'gone.bib'], figs: ['figs/a.png', 'https://example.org/b.png'], href: 'data/x.csv' },
        'written beside the source: as the document wrote it, the file that does not exist too');
      assert.deepEqual(srcs(convertPandoc(ast, { paths: { source, target: join(root, 'out', 'site') } })), { libs: ['../../doc/refs.bib', more, '../../doc/gone.bib'], figs: ['../../doc/figs/a.png', 'https://example.org/b.png'], href: 'data/x.csv' },
        'written to another folder: rebased, an absolute path and an address as they stand, a link as written');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    console.log('PASS: pandoc-import — paths an import writes (beside the source, another folder; absolute, address, link; a missing bibliography written as named)');
  }

  // A picture that is not there (#639; interchange.md, "Paths an import writes"): each picture the page names,
  // looked for from the source's folder, one line for each. A picture the file holds inside is written out (#677): the
  // stored record names each one's path in the file and the name the import gives it, so an import from the stored tree
  // names the file the command writes, beside its output, and does not look for it. The three files are my own: Pandoc
  // 3.10 wrote six lines of Markdown with one picture, a PNG of 8 by 6 pixels, to each (`pandoc src.md -o heron.docx`,
  // and so for .odt and .epub); the PNG is not beside them.
  {
    const pictureLines = (said) => said.filter((m) => m.startsWith('The picture `'));
    const dir = join(FIXTURES, 'import-readback', 'office');
    for (const [file, reader, picture] of [['heron.docx', 'docx', 'media/rId9.png'], ['heron.odt', 'odt', 'Pictures/0.png'], ['heron.epub', 'epub', 'media/file0.png']]) {
      const stored = JSON.parse(readFileSync(join(dir, `${file}.pandoc.json`), 'utf8'));
      const name = stored.media?.[picture];
      assert.ok(/^[0-9a-f]{40}\.png$/.test(name ?? ''), `${file}: the record names its picture ${picture} by its bytes: ${JSON.stringify(stored.media)}`);
      const said = [];
      const tree = convertPandoc(structuredClone(stored.tree), { table: tableFor(file), reader, source: { name: file, text: '' }, onDropped: (m) => said.push(m),
        paths: { source: dir, target: dir }, media: { names: stored.media, folder: join(dir, 'heron-media'), base: dir } });
      assert.deepEqual(pictureLines(said), [], `${file}: the picture it holds is not looked for: ${JSON.stringify(said)}`);
      assert.equal(tagged(tree, 'fig')[0]?.kwargs?.src, `heron-media/${name}`, `${file}: the figure names the file the command writes`);
      const unlooked = [];
      convertPandoc(structuredClone(stored.tree), { table: tableFor(file), reader, source: { name: file, text: '' }, onDropped: (m) => unlooked.push(m) });
      assert.deepEqual(pictureLines(unlooked), [], `${file}: given no folder, the import looks for nothing`);
    }
    const root = mkdtempSync(join(tmpdir(), 'enscribe-import-pictures-'));
    try {
      mkdirSync(join(root, 'doc', 'figs'), { recursive: true });
      writeFileSync(join(root, 'doc', 'figs', 'here.png'), '');
      writeFileSync(join(root, 'doc', 'with space.png'), '');
      mkdirSync(join(root, 'doc', 'a-folder.png'));
      const img = (src) => ({ t: 'Image', c: [A(), [S('A picture.')], [src, '']] });
      const figure = (...srcs) => ({ t: 'Figure', c: [A(), [null, [{ t: 'Plain', c: [S('Panels.')] }]], [{ t: 'Plain', c: srcs.map(img) }]] });
      const ast = { meta: {}, blocks: [
        { t: 'Para', c: [img('figs/here.png')] },
        { t: 'Para', c: [img('kingfisher.png')] },
        { t: 'Para', c: [S('In'), SP, img('figs/gone.png'), SP, S('text.')] },
        { t: 'Para', c: [img('https://example.org/b.png')] },
        { t: 'Para', c: [img('data:image/png;base64,iVBORw0KGgo=')] },
        { t: 'Para', c: [img('//example.org/c.png')] },
        { t: 'Para', c: [img('')] },
        { t: 'Para', c: [img('with%20space.png')] },
        { t: 'Para', c: [img('figs/here.png?raw=true'), SP, img('figs/here.png#part')] },
        { t: 'Para', c: [S('Again'), SP, img('./kingfisher.png')] },
        { t: 'Para', c: [{ t: 'Link', c: [A(), [img('badge.png')], ['https://example.org/ci', '']] }] },
        figure('figs/here.png', 'second-panel.png'),
        { t: 'Para', c: [img('a-folder.png')] },
        { t: 'Para', c: [img('/nowhere/at/all.png')] },
      ] };
      const source = join(root, 'doc');
      // Every picture of a figure is looked for, each a figure of its own (#743): its second picture too.
      const lines = ['The picture `kingfisher.png`: file not found.', 'The picture `figs/gone.png`: file not found.', 'The picture `second-panel.png`: file not found.',
        'The picture `a-folder.png`: file not found.', 'The picture `/nowhere/at/all.png`: file not found.'];
      for (const target of [source, join(root, 'out')]) {
        const said = [];
        convertPandoc(structuredClone(ast), { source: { name: 'notes.md', text: '' }, onDropped: (m) => said.push(m), paths: { source, target } });
        assert.deepEqual(pictureLines(said), lines,
          `looked for from the source's folder, in the order the page names them, a file once however written; not an address, a picture with no path, one that is there (escaped, with ? or #), one inside a link; a figure's second picture is: ${JSON.stringify(said)}`);
      }
      // Which pictures the file holds inside is the call's `media` (the record's, for a stored tree), not the reader's
      // name nor the file's: one it holds is written out and not looked for; one it does not hold is looked for.
      const byMedia = (reader, name, names, ...srcs) => {
        const said = [];
        const tree = convertPandoc({ meta: {}, blocks: srcs.map((s) => ({ t: 'Para', c: [img(s)] })) }, { reader, source: { name, text: '' }, onDropped: (m) => said.push(m),
          paths: { source, target: source }, ...(names ? { media: { names, folder: join(source, 'paper-media'), base: source } } : {}) });
        return { said: pictureLines(said), srcs: [...JSON.stringify(tree).matchAll(/"src":"([^"]*)"|"href":"([^"]*)"/g)].map((m) => m[1] ?? m[2]) };
      };
      const hash = '5ee8d2482d9e6bdeba99b04254fd6c41e3430329.png';
      assert.deepEqual(byMedia('docx', 'paper.docx', null, '/nowhere/at/all.png').said, ['The picture `/nowhere/at/all.png`: file not found.'], 'a picture a Word file names by an absolute path is looked for');
      assert.deepEqual(byMedia('docx', 'report.bin', { 'media/image1.png': hash }, 'media/image1.png'), { said: [], srcs: [`paper-media/${hash}`] }, 'one the file holds is written out, named from the output\'s folder, whatever the file is called');
      assert.deepEqual(byMedia('docx', 'paper.docx', null, 'media/image1.png').said, ['The picture `media/image1.png`: file not found.'], 'one it does not hold is looked for, whatever the reader');
      assert.deepEqual(byMedia('ipynb', 'notes.ipynb', { [hash]: hash, 'heron.png': `${'1'.repeat(40)}.png` }, hash, 'heron.png').said, [],
        'a notebook holds what its cells printed and what is attached to them: both written out');
      // Only the pictures the output names are written (#677): the import notes each name it gives. One inside a link is not
      // named; every picture of a figure is, each a figure of its own (#743); a picture in running text with no description
      // takes the written name as its words.
      {
        const used = new Set();
        const linked = { t: 'Link', c: [A(), [img('media/in-link.png')], ['https://example.org', '']] };
        const panels = { t: 'Figure', c: [A(), [null, [{ t: 'Plain', c: [S('Panels.')] }]], [{ t: 'Plain', c: [img('media/first.png'), img('media/second.png')] }]] };
        const bare = { t: 'Image', c: [A(), [], ['media/bare.png', '']] };
        const names = { 'media/in-link.png': 'a.png', 'media/first.png': 'b.png', 'media/second.png': 'c.png', 'media/bare.png': 'd.png' };
        const tree = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [linked] }, panels, { t: 'Para', c: [S('See'), SP, bare, SP, S('here.')] }] },
          { source: { name: 'p.docx', text: '' }, onDropped: () => {}, paths: { source, target: source }, media: { names, folder: join(source, 'p-media'), base: source, used } });
        assert.deepEqual([...used].sort(), ['b.png', 'c.png', 'd.png'], `only the pictures the output names: ${JSON.stringify([...used])}`);
        const bareLink = tagged(tree, 'a').find((a) => a.kwargs?.href === 'p-media/d.png');
        assert.equal(bareLink?.content?.[0]?.value, 'p-media/d.png', `a picture with no description reads as the written name, not its path in the file: ${JSON.stringify(bareLink?.content)}`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    console.log('PASS: pandoc-import — a picture that is not there is said, one line each; one the file holds inside is written out, named from the output\'s folder, and not looked for (#639, #677)');
  }

  // The works a document holds in itself (`references`; #677; interchange.md, "The metadata"): one library of CSL-JSON,
  // field for field. A date written as text is CSL's `raw`; parts, and Pandoc's older year, month and day, are its parts.
  // Markup CSL-JSON has a form for is kept; any other is words, and said. Inputs of my own.
  {
    const str = (c) => ({ t: 'MetaString', c });
    const map = (c) => ({ t: 'MetaMap', c });
    const list = (...c) => ({ t: 'MetaList', c });
    const ink = (...c) => ({ t: 'MetaInlines', c });
    const worksOf = (...works) => {
      const said = [];
      const tree = convertPandoc({ meta: { references: list(...works.map(map)) }, blocks: [] }, { onDropped: (m) => said.push(m) });
      const library = tagged(tree, 'library');
      assert.equal(library.length, 1, `one library: ${JSON.stringify(tree)}`);
      assert.deepEqual(library[0].positional, ['csl-json'], 'in CSL-JSON');
      return { works: JSON.parse(library[0].content), said };
    };
    const r = worksOf(
      { id: str('7'), type: str('book'), title: ink(S('Cooling'), SP, S('of'), SP, { t: 'Emph', c: [S('small')] }, SP, S('cups'), { t: 'Subscript', c: [S('2')] }), author: list(map({ family: str('Quist'), given: str('Ada') })), issued: str('2020-05') },
      { id: str('8'), issued: map({ 'date-parts': list(list(str('2020'), str('5'))) }) },
      { id: str('9'), issued: list(map({ year: str('2019'), month: str('3') })), accessed: map({ year: str('2024') }) },
    );
    assert.deepEqual(r.works, [
      { id: '7', type: 'book', title: 'Cooling of <i>small</i> cups<sub>2</sub>', author: [{ family: 'Quist', given: 'Ada' }], issued: { raw: '2020-05' } },
      { id: '8', issued: { 'date-parts': [['2020', '5']] } },
      { id: '9', issued: { 'date-parts': [['2019', '3']] }, accessed: { 'date-parts': [['2024']] } },
    ], 'each work, field for field');
    assert.deepEqual(r.said, [], 'nothing lost, nothing said');
    // A quotation is its marks; case kept as typed, and CSL's own tags typed in Markdown, are CSL's; a name alone is one name;
    // what a date says beside its parts is kept.
    const raw = (c) => ({ t: 'RawInline', c: ['html', c] });
    const q = worksOf({ id: str('q'), title: ink({ t: 'Quoted', c: [{ t: 'DoubleQuote' }, [{ t: 'Strong', c: [S('Probe')] }]] }, SP, { t: 'Span', c: [['', ['nocase'], []], [S('DNA')]] }, SP, raw('<i>'), S('in'), raw('</i>'), SP, { t: 'SmallCaps', c: [S('situ')] }, { t: 'Superscript', c: [S('2')] }),
      author: str('ACME Corp'), editor: map({ family: str('Quist') }), issued: map({ year: str('2019'), season: str('2') }) });
    assert.deepEqual(q.works, [{ id: 'q', title: '“<b>Probe</b>” <span class="nocase">DNA</span> <i>in</i> <span style="font-variant: small-caps;">situ</span><sup>2</sup>',
      author: [{ literal: 'ACME Corp' }], editor: [{ family: 'Quist' }], issued: { 'date-parts': [['2019']], season: '2' } }], 'marks, case, names and seasons kept');
    assert.deepEqual(q.said, [], 'nothing lost, nothing said');
    const text = [];
    const none = convertPandoc({ meta: { references: ink(S('See'), SP, S('refs.bib')) }, blocks: [] }, { onDropped: (x) => text.push(x) });
    assert.ok(tagged(none, 'library').length === 0 && text.length === 1 && /`references`|records/.test(text[0]), `\`references\` that are no records are said: ${JSON.stringify(text)}`);
    const empty = [];
    const nothing = convertPandoc({ meta: { references: list() }, blocks: [] }, { onDropped: (x) => empty.push(x) });
    assert.ok(tagged(nothing, 'library').length === 0 && empty.length === 0, 'an empty list makes no library, and nothing is said');
    const m = worksOf({ id: str('a'), title: ink(S('On'), SP, { t: 'Math', c: [{ t: 'InlineMath' }, 'x^2'] }) });
    assert.equal(m.works[0].title, 'On x^2', 'mathematics as its words');
    assert.deepEqual(m.said, ['In the record of a cited work, markup that CSL-JSON has no form for (mathematics, code, a link) is imported as its words.'], 'and said');
    const closing = worksOf({ id: str('b'), title: ink(S('</library>')) });
    assert.equal(closing.works[0].title, '</library>', 'a title holding the tag\'s own close reads back whole');
    console.log('PASS: pandoc-import — the works a document holds in itself are one library of CSL-JSON: dates, markup, and what is kept as words said (#677)');
  }

  // A citation that mixes labels and works (#638, item 2; interchange.md, "The Quarto table", References): both, in
  // the order written, the label a <xref>, each run of works one <cite>, `; ` between the parts as typed; nothing
  // lost, nothing said. Quarto prints the references and drops the works. Inputs of my own.
  {
    const root = mkdtempSync(join(tmpdir(), 'enscribe-import-mixed-'));
    try {
      writeFileSync(join(root, 'refs.bib'), '@book{smith2020, author = {Smith, Ann}, title = {Rivers}, publisher = {P}, year = {2020}}\n'
        + '@book{jones2021, author = {Jones, Ben}, title = {Weirs}, publisher = {P}, year = {2021}}\n');
      writeFileSync(join(root, 'a.png'), '');
      const item = (key, prefix = [], suffix = [], mode = 'NormalCitation') => ({ citationId: key, citationPrefix: prefix, citationSuffix: suffix, citationMode: { t: mode }, citationNoteNum: 1, citationHash: 0 });
      const bracket = (...items) => ({ t: 'Cite', c: [items, [S('[…]')]] });
      const figure = { t: 'Figure', c: [['fig-a', [], []], [null, [{ t: 'Plain', c: [S('A'), SP, S('figure.')] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [], ['a.png', '']] }] }]] };
      const run = (cite) => {
        const said = [];
        const tree = convertPandoc({ meta: { bibliography: { t: 'MetaInlines', c: [S('refs.bib')] } }, blocks: [figure, { t: 'Para', c: [S('See'), SP, cite, S('.')] }] },
          { table: 'quarto', source: { name: 'mixed.qmd', text: '' }, onDropped: (m) => said.push(m), paths: { source: root, target: root } });
        const para = tree.children.find((n) => n.type === 'paragraph' && n.children.some((c) => c.tagname === 'xref' || c.tagname === 'cite'));
        const tags = para.children.map((c, i) => (c.tagname ? i : -1)).filter((i) => i >= 0);
        const parts = para.children.slice(tags[0], tags.at(-1) + 1).map((c) => (c.tagname ? `${c.tagname} ${c.atRefs.join(',')}${c.kwargs?.format ? ` format=${c.kwargs.format}` : ''}${c.kwargs?.style ? ` style=${c.kwargs.style}` : ''}` : JSON.stringify(c.value)));
        const html = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: root }));
        const text = html.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');
        return { said, parts, text, marks: html.match(/\?\?[a-z]+:[^?]*\?\?/g) ?? [] };
      };
      const xrefFirst = run(bracket(item('fig-a'), item('smith2020')));
      assert.deepEqual(xrefFirst.parts, ['xref fig:a', '"; "', 'cite smith2020'], `the reference first, then the work: ${JSON.stringify(xrefFirst.parts)}`);
      assert.deepEqual([xrefFirst.marks, xrefFirst.said], [[], []], `no mark, and nothing said: ${JSON.stringify(xrefFirst)}`);
      assert.ok(/See Figure 1; \(?Smith/.test(xrefFirst.text), `the page reads both: ${xrefFirst.text.slice(xrefFirst.text.indexOf('See'), xrefFirst.text.indexOf('See') + 60)}`);
      const workFirst = run(bracket(item('smith2020'), item('fig-a')));
      assert.deepEqual(workFirst.parts, ['cite smith2020', '"; "', 'xref fig:a'], `the work first, then the reference: ${JSON.stringify(workFirst.parts)}`);
      const twoWorks = run(bracket(item('smith2020'), item('jones2021'), item('fig-a')));
      assert.deepEqual(twoWorks.parts, ['cite smith2020,jones2021', '"; "', 'xref fig:a'], `two works written together are one citation, then the reference: ${JSON.stringify(twoWorks.parts)}`);
      const between = run(bracket(item('smith2020'), item('fig-a'), item('jones2021')));
      assert.deepEqual(between.parts, ['cite smith2020', '"; "', 'xref fig:a', '"; "', 'cite jones2021'], `a reference between two works: three parts: ${JSON.stringify(between.parts)}`);
      const prefixed = run(bracket(item('fig-a', [S('see')]), item('smith2020', [S('also')])));
      assert.deepEqual(prefixed.parts.filter((x) => !x.startsWith('"')), ['xref fig:a format=number', 'cite smith2020'], `a prefix: ${JSON.stringify(prefixed.parts)}`);
      assert.ok(/See see 1; \(?also Smith/.test(prefixed.text), `the reference's word before its number, the work's prefix in its citation: ${prefixed.text.slice(prefixed.text.indexOf('See'), prefixed.text.indexOf('See') + 60)}`);
      assert.deepEqual([prefixed.marks, prefixed.said], [[], []], 'no mark, and nothing said');
      const markup = run(bracket(item('fig-a', [{ t: 'Emph', c: [S('see')] }]), item('smith2020', [{ t: 'Emph', c: [S('cf.')] }])));
      assert.deepEqual(markup.said, [INTERCHANGE.quarto.import.find((r) => r.id === 'cite-markup-of-works').message], `markup is lost in the work's prefix only, and said once: ${JSON.stringify(markup.said)}`);
      const labels = run(bracket(item('fig-a'), item('fig-a')));
      assert.deepEqual(labels.parts, ['xref fig:a', '", "', 'xref fig:a'], 'a citation of labels only is as before: references separated by commas');
      // After the review: each run of works takes the rows a citation takes, its form and what it loses its own.
      const suppressed = run(bracket(item('fig-a', [], [], 'SuppressAuthor'), item('smith2020', [], [], 'SuppressAuthor')));
      assert.deepEqual(suppressed.parts, ['xref fig:a format=number', '"; "', 'cite smith2020 style=suppress-author'], `each keeps its form: ${JSON.stringify(suppressed.parts)}`);
      assert.deepEqual(suppressed.said, [], 'and nothing is said');
      const formsInARun = run(bracket(item('smith2020'), item('jones2021', [], [], 'SuppressAuthor'), item('fig-a')));
      assert.deepEqual(formsInARun.said, [INTERCHANGE.pandoc.import.find((r) => r.id === 'cite-mixed').message], `a run of works whose forms differ says it, once: ${JSON.stringify(formsInARun.said)}`);
      const commaAlone = run(bracket(item('smith2020', [S('see,')]), item('fig-a'), item('jones2021')));
      assert.deepEqual(commaAlone.said, [], `a prefix that ends with a comma on a run of one work is kept, so nothing is said: ${JSON.stringify(commaAlone.said)}`);
      const twoLabels = run(bracket(item('fig-a'), item('fig-a'), item('smith2020')));
      assert.deepEqual(twoLabels.parts, ['xref fig:a', '", "', 'xref fig:a', '"; "', 'cite smith2020'], `a run of labels is a reference as the row \`xref\` builds one: ${JSON.stringify(twoLabels.parts)}`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
    console.log('PASS: pandoc-import — a citation that mixes labels and works is both, in the order written, nothing lost or said (#638)');
  }

  // A citation's prefix written as `prefix=` (interchange.md, "The table of Pandoc's tree"; #573): by the writer's rule
  // for a value, whatever quote marks or backslashes it holds, so it reads back. Before, a prefix holding `"` lost its
  // comma and said so, and one holding `\\` read back with one backslash. Inputs of my own.
  {
    const item = (words) => ({ citationId: 'smith2020', citationPrefix: [S(words)], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 });
    for (const words of ['Smith\'s "view",', 'paths a\\\\b,', 'see,']) {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [{ t: 'Cite', c: [[item(words)], [S('[…]')]] }] }] }, { onDropped: (m) => said.push(m) });
      assert.equal(tagged(tree, 'cite')[0]?.kwargs?.prefix, words, `the prefix ${JSON.stringify(words)} is the citation's: ${JSON.stringify(tagged(tree, 'cite')[0]?.kwargs)}`);
      assert.deepEqual(said, [], `nothing is lost, so nothing is said: ${JSON.stringify(said)}`);
      const emd = writeImported(structuredClone(tree), new VFile({ path: 'x.emd' }), null);
      assert.equal(tagged(liftToCanonicalMdast(emd), 'cite')[0]?.kwargs?.prefix, words, `and it reads back from ${emd.trim()}`);
    }
    console.log('PASS: pandoc-import — a citation\'s prefix is written by the writer\'s rule for a value, and reads back (#573)');
  }

  // ── R Markdown's own cross-references: bookdown's forms, read by the R Markdown table only (notes/specs/
  //    interchange.md, "The R Markdown table"; #187, reply 29-23). Trees as the Quarto reader and the second call give
  //    an `.Rmd` ("LaTeX written in Markdown"), written by hand: bookdown's `(\#eq:x)` is given to it as `\label{eq:x}`.
  {
    const EQ = (tex) => ({ t: 'Para', c: [{ t: 'Span', c: [['', ['enscribe-latex'], []], [{ t: 'Math', c: [{ t: 'DisplayMath' }, tex] }]] }] });
    const rows = Object.fromEntries((INTERCHANGE.rmarkdown?.import ?? []).map((r) => [r.id, r]));
    const cellNode = (options, code) => ({ t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', options]]], code] });
    const meta = (output) => ({ title: { t: 'MetaInlines', c: [S('Cups')] }, ...(output ? { output } : {}) });
    const doc = (output) => ({ meta: meta(output), blocks: [
      { t: 'Header', c: [1, ['intro', [], []], [S('Introduction')]] },
      EQ('\\begin{equation}\na = b\n\\label{eq:cooling}\n\\end{equation}'),
      { t: 'Para', c: [S('Equation'), SP, S('@ref(eq:cooling)'), SP, S('and'), SP, S('Figure'), SP, S('@ref(fig:curve)'), SP,
        S('and'), SP, S('Table'), SP, S('@ref(tab:counts),'), SP, S('see'), SP, S('Section'), SP, S('@ref(intro).')] },
      cellNode('curve, echo=FALSE, fig.cap="The temperature of one cup."', 'plot(cooling)'),
      cellNode('counts, echo=FALSE', 'knitr::kable(counts, caption = "Counts.")'),
    ] });
    const html2 = { t: 'MetaInlines', c: [S('bookdown::html_document2')] };
    const said = [];
    const tree = convertPandoc(structuredClone(doc(html2)), { table: 'rmarkdown', onDropped: (m) => said.push(String(m)) });
    const xrefs = tagged(tree, 'xref').map((r) => [r.atRefs?.[0], r.kwargs?.format]);
    assert.deepEqual(xrefs, [['eqn:cooling', 'number'], ['fig:curve', 'number'], ['tab:counts', 'number'], ['sec:intro', 'number']],
      `each \\@ref(…) is a reference that prints the number, its target renamed by the element it names: ${JSON.stringify(xrefs)}`);
    assert.equal(tagged(tree, 'section')[0]?.id, 'sec:intro', 'a section\'s id, which bookdown gives no prefix, takes the section\'s');
    const words = JSON.stringify(tree);
    assert.ok(!words.includes('@ref('), 'no `@ref(` is left as words');
    const para = (tree.children ?? []).find((c) => c.type === 'paragraph' && tagged(c, 'xref').length === 4);
    const after = (target) => { const kids = para?.children ?? []; const i = kids.findIndex((k) => k.atRefs?.[0] === target); return kids[i + 1]?.value ?? null; };
    const before = (target) => { const kids = para?.children ?? []; const i = kids.findIndex((k) => k.atRefs?.[0] === target); return kids[i - 1]?.value ?? null; };
    assert.deepEqual([after('tab:counts')?.slice(0, 1), after('sec:intro')], [',', '.'], 'what the word holds after the reference stays beside it');
    // bookdown prints an equation's number in parentheses, a figure's, a table's and a section's bare (reply 29-26).
    assert.deepEqual([before('eqn:cooling')?.slice(-1), after('eqn:cooling')?.slice(0, 1)], ['(', ')'], `a reference to an equation is written in parentheses: ${JSON.stringify(para?.children?.slice(0, 6))}`);
    // Each reference to an equation in parentheses, wherever it stands; a figure's, a table's bare; the author's own kept.
    const inWord = (para0) => convertPandoc(structuredClone({ ...doc(html2), blocks: [...doc(html2).blocks.slice(0, 2), { t: 'Para', c: [S(para0)] }, ...doc(html2).blocks.slice(3)] }), { table: 'rmarkdown', onDropped: () => {} });
    const shape = (t) => ((t.children ?? []).find((c) => c.type === 'paragraph' && tagged(c, 'xref').length)?.children ?? []).map((k) => (k.atRefs ? `@${k.atRefs[0]}` : k.value)).join('');
    assert.equal(shape(inWord('(@ref(eq:cooling),@ref(fig:curve))')), '((@eqn:cooling),@fig:curve)', 'an equation and a figure in one word');
    assert.equal(shape(inWord('@ref(eq:cooling)–@ref(tab:counts)')), '(@eqn:cooling)–@tab:counts', 'an equation beside what code makes, in one word');
    assert.equal(shape(inWord('(@ref(eq:cooling))')), '((@eqn:cooling))', 'parentheses the author typed stay, as bookdown keeps them');
    // A label a piece gives that is no math display's is no equation's: `\begin{table}\caption{(\#tab:raw) Counts.}\end{table}`,
    // which holds no `tabular`, and of which Pandoc gives nothing (#780).
    const rawTable = convertPandoc({ meta: {}, blocks: [
      { t: 'Div', c: [['', ['enscribe-latex'], []], []] },
      { t: 'Para', c: [S('@ref(tab:raw)')] },
    ] }, { table: 'rmarkdown', onDropped: () => {} });
    assert.equal(shape(rawTable), '@tab:raw', 'a label in a raw table is no equation\'s: bare');
    // A second run, with no display, keeps nothing of the first's equations.
    assert.equal(shape(convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [S('@ref(eq:cooling)')] }] }, { table: 'rmarkdown', onDropped: () => {} })), '@eq:cooling', 'a run with no display: bare');
    const [display] = tagged(tree, 'display-math');
    assert.equal(display?.id, 'eqn:cooling', `the display's id is its bookdown label, renamed: ${JSON.stringify(display?.id)}`);
    assert.ok(display && !String(display.content).includes('#eq:') && /a = b/.test(String(display.content)), `the label leaves the formula: ${JSON.stringify(display?.content)}`);
    const figs = tagged(tree, 'fig');
    assert.equal(figs.length, 1, `one figure, the chunk that draws one: ${figs.length}`);
    const [fig] = figs;
    assert.equal(fig?.id, 'fig:curve', `the figure is labelled fig: and the chunk's label: ${JSON.stringify(fig?.id)}`);
    // Its caption, the chunk's fig.cap read as Markdown (#828), the figure's <caption>, after the listing it holds.
    const caption = (fig?.content ?? []).find((c) => c?.tagname === 'caption');
    assert.ok(caption && JSON.stringify(caption).includes('The temperature of one cup.') && fig.content.at(-1) === caption, `its caption is the chunk's fig.cap: ${JSON.stringify(fig?.content?.map((c) => c?.tagname))}`);
    const inFig = tagged({ children: [fig] }, 'code-block');
    assert.equal(inFig.length, 1, 'the figure holds the chunk\'s listing');
    assert.equal(inFig[0]?.kwargs?.options, 'curve, echo=FALSE, fig.cap="The temperature of one cup."', 'the listing keeps the chunk\'s options as written');
    const listings = tagged(tree, 'code-block');
    assert.equal(listings.length, 2, 'the chunk that makes a table stays a listing, outside any figure');
    const [config] = tagged(tree, 'config');
    assert.equal(String(config?.kwargs?.['number-sections'] ?? config?.booleans?.['number-sections']), 'true', `bookdown's html_document2 numbers its sections: ${JSON.stringify(config?.kwargs)}`);
    // The lines said, each once a node: the output format's, the reference to what code makes, and the cell's, for
    // each chunk (the figure's chunk too: its figure row maps, and the cell's line says what is lost).
    const line = (id) => (rows[id] ?? INTERCHANGE.quarto.import.find((r) => r.id === id))?.message;
    assert.deepEqual(said, [fieldsLine(line('output-number-sections'), ['bookdown::html_document2']), line('bookdown-ref-to-code'), line('cell'), line('cell')], `the run's lines: ${JSON.stringify(said, null, 1)}`);
    assert.ok(!said.some((m) => /no row of its own is not imported: `output`/.test(m)), `\`output\` has a row now: ${JSON.stringify(said)}`);
    // The read-back law: the page the import shows and the page its saved file gives.
    const path = join(FIXTURES, 'rmd-refs.emd');
    const page = String(renderArticleTreeFile(structuredClone(tree), { assetsDir: FIXTURES }));
    const source = writeImported(structuredClone(tree), new VFile({ path }), null);
    assert.deepEqual(brokenLaws(tree, path, undefined, page, source), [], 'the page and the saved file agree');
    assert.ok(/Figure 1\./.test(page) && /class="xref"[^>]*>1</.test(page), 'the figure is numbered, and a reference to it prints its number');
    assert.ok(/Equation \(<a [^>]*class="xref"[^>]*>1<\/a>\)/.test(page), `the page prints "Equation (1)", as bookdown does: ${page.match(/Equation.{0,120}/)?.[0]}`);
    assert.deepEqual([...page.matchAll(/class="xref-error"[^>]*>([^<]*)</g)].map((m) => m[1]), ['??xref: tab:counts??'], 'only the reference to what code makes is missing');

    // Section numbering: the author's `number_sections`, or the format's default (`numbered-outputs`).
    const numbered = (output) => {
      const t = convertPandoc(structuredClone(doc(output)), { table: 'rmarkdown', onDropped: () => {} });
      const [c] = tagged(t, 'config');
      return String(c?.kwargs?.['number-sections'] ?? c?.booleans?.['number-sections'] ?? 'unset');
    };
    const map = (format, options) => ({ t: 'MetaMap', c: { [format]: { t: 'MetaMap', c: options } } });
    assert.equal(numbered({ t: 'MetaInlines', c: [S('html_document')] }), 'unset', 'R Markdown\'s html_document numbers none');
    assert.equal(numbered(map('bookdown::html_document2', { number_sections: { t: 'MetaBool', c: false } })), 'unset', 'the author\'s false wins over the format\'s default');
    assert.equal(numbered(map('bookdown::pdf_document2', { toc: { t: 'MetaBool', c: true } })), 'true', 'a format numbered by default, given other options');
    assert.equal(numbered(map('rmarkdown::html_document', { number_sections: { t: 'MetaBool', c: true } })), 'true', 'the author\'s true on a format that numbers none');
    assert.equal(numbered(undefined), 'unset', 'no output: nothing');

    // In an `.Rmd`, a citation whose key has one of Quarto's prefixes is a reference, as Quarto reads it (#838); any
    // other is a citation, as in bookdown (`fig:y` has none of Quarto's prefixes).
    const cit = (id) => ({ t: 'Cite', c: [[{ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], [S('@x')]] });
    const mixed = convertPandoc({ meta: {}, blocks: [{ t: 'Para', c: [cit('fig-x'), SP, cit('fig:y')] }] }, { table: 'rmarkdown', onDropped: () => {} });
    assert.deepEqual([tagged(mixed, 'cite').length, tagged(mixed, 'xref').length], [1, 1], 'in an .Rmd, @fig-x is a reference and @fig:y a citation');

    // A reference to a label the document gives is not to what code makes, even beside a chunk of the same name after
    // the label's prefix (an equation `eq:share`, a kable chunk `share`).
    const near = [];
    convertPandoc({ meta: {}, blocks: [
      EQ('\\begin{equation}\np = 1\n\\label{eq:share}\n\\end{equation}'),
      { t: 'Para', c: [S('Equation'), SP, S('@ref(eq:share).')] },
      cellNode('share, echo=FALSE', 'knitr::kable(shares)'),
    ] }, { table: 'rmarkdown', onDropped: (m) => near.push(String(m)) });
    assert.ok(!near.includes(line('bookdown-ref-to-code')), `the equation's reference is not said to be made by code: ${JSON.stringify(near)}`);
    // bookdown's label written in raw content (a table's caption in raw HTML, `(\#tab:probe)`) is a label the document
    // gives too: a reference to it is not to what a chunk of the same name makes (the review of cleanup-060, F1).
    const raw = [];
    convertPandoc({ meta: {}, blocks: [
      { t: 'Para', c: [S('See'), SP, S('Table'), SP, S('@ref(tab:probe).')] },
      { t: 'RawBlock', c: ['html', '<table><caption>(\\#tab:probe) A table</caption><tr><td>1</td></tr></table>'] },
      cellNode('probe', 'knitr::kable(probe)'),
    ] }, { table: 'rmarkdown', onDropped: (m) => raw.push(String(m)) });
    assert.ok(!raw.includes(line('bookdown-ref-to-code')), `a reference to a label in raw content is not said to be made by code: ${JSON.stringify(raw)}`);

    // From the review: what bookdown leaves unnumbered and numbers, R's YAML, and the words round a reference.
    {
      const fig = (id, words) => ({ t: 'Figure', c: [[id, [], []], [null, [{ t: 'Plain', c: [S(words)] }]], [{ t: 'Plain', c: [{ t: 'Image', c: [A(), [S(words)], ['heron.png', '']] }] }]] });
      const said2 = [];
      const t2 = convertPandoc({ meta: {}, blocks: [
        fig('heron', 'A heron.'),
        cellNode('', 'x <- 1'),
        cellNode('fig.cap="A *bold* | b < c."', 'plot(x)'),
        { t: 'Para', c: [S('(@ref(fig:unnamed-chunk-2),@ref(fig:heron))')] },
        EQ('\\begin{equation}\na = b \\label{eq:mid}\n\\end{equation}'),
      ] }, { table: 'rmarkdown', onDropped: (m) => said2.push(String(m)) });
      const figs2 = tagged(t2, 'fig');
      assert.deepEqual(figs2.map((f) => [f.id ?? null, f.booleans?.numbered ?? null]), [['fig:heron', false], ['fig:unnamed-chunk-2', null]],
        `a figure whose id is not a figure's label is not numbered, and a chunk with no label is knitr's unnamed-chunk-N: ${JSON.stringify(figs2.map((f) => [f.id, f.booleans]))}`);
      const para2 = (t2.children ?? []).find((c) => c.type === 'paragraph' && tagged(c, 'xref').length === 2);
      assert.deepEqual((para2?.children ?? []).map((k) => (k.atRefs ? `@${k.atRefs[0]}` : k.value)), ['(', '@fig:unnamed-chunk-2', ',', '@fig:heron', ')'],
        'a word holding two references, with words before, between and after them');
      const [mid] = tagged(t2, 'display-math');
      assert.ok(mid?.id === 'eqn:mid' && !String(mid.content).includes('#eq') && /a = b/.test(String(mid.content)), `a label in the middle of a line leaves it: ${JSON.stringify([mid?.id, mid?.content])}`);
      const page2 = String(renderArticleTreeFile(structuredClone(t2), { assetsDir: FIXTURES }));
      const source2 = writeImported(structuredClone(t2), new VFile({ path: join(FIXTURES, 'rmd-review.emd') }), null);
      assert.deepEqual(brokenLaws(t2, join(FIXTURES, 'rmd-review.emd'), undefined, page2, source2), [], 'a caption holding markup, | and < reads back');
      assert.ok(/Figure 1\./.test(page2) && !/Figure 2\./.test(page2), 'the chunk\'s figure is Figure 1: the heron is not numbered');
      // number_sections as R reads YAML: Pandoc gives `yes` and `no` as words.
      const word = (w) => ({ t: 'MetaInlines', c: [S(w)] });
      assert.equal(numbered(map('rmarkdown::html_document', { number_sections: word('yes') })), 'true', '`yes` is true, as R reads it');
      assert.equal(numbered(map('bookdown::html_document2', { number_sections: word('No') })), 'unset', '`No` is false, as R reads it');
    }

    // A `.qmd` keeps `\@ref(…)` as typed, as Quarto shows it.
    const qmd = convertPandoc(structuredClone(doc(undefined)), { table: 'quarto', onDropped: () => {} });
    assert.equal(tagged(qmd, 'xref').length, 0, 'a .qmd has no reference made of \\@ref(…)');
    assert.ok(JSON.stringify(qmd).includes('@ref(eq:cooling)'), 'its words are kept as typed');
    assert.equal(tagged(qmd, 'fig').length, 0, 'and a chunk with fig.cap stays a listing');
    console.log('PASS: pandoc-import — R Markdown reads bookdown\'s \\@ref(…), (\\#eq:…) and a chunk\'s figure, numbers sections by its output format, and a .qmd keeps them as typed (#187)');
  }

  // A bookdown paper whose chunks are named as Quarto names a figure (`fig-…`) keeps its references: each `\@ref(fig:…)`
  // reaches the figure its chunk draws, which is numbered, whatever id the figure is given (ruled 2026-12-22, reply 59,
  // on #838: a reference follows the same renaming as the label it names). It holds on `main` before #838, and after.
  {
    const cellNode = (options, code) => ({ t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', options]]], code] });
    const tree = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [S('Flows')] } }, blocks: [
      { t: 'Para', c: [S('See'), SP, S('Figure'), SP, S('@ref(fig:fig-flow)'), SP, S('and'), SP, S('Figure'), SP, S('@ref(fig:fig-cup).')] },
      cellNode('fig-flow, echo=FALSE, fig.cap="The flow in one pipe."', 'plot(flow)'),
      cellNode('', '#| label: fig-cup\n#| fig.cap: "A cup, cooling."\nplot(cup)'),
    ] }, { table: 'rmarkdown', onDropped: () => {} });
    const figs = tagged(tree, 'fig').map((f) => ({ id: f.id, numbered: f.booleans?.numbered ?? f.kwargs?.numbered ?? null, caption: JSON.stringify(f.content ?? []) }));
    assert.equal(figs.length, 2, `each chunk with a caption draws a figure: ${JSON.stringify(figs)}`);
    assert.ok(figs.every((f) => f.numbered !== false && f.numbered !== 'false'), `both figures are numbered: ${JSON.stringify(figs)}`);
    assert.ok(figs[0].caption.includes('The flow in one pipe.') && figs[1].caption.includes('A cup, cooling.'), `each with its caption: ${JSON.stringify(figs)}`);
    const xrefs = tagged(tree, 'xref').map((r) => [r.atRefs?.[0], r.kwargs?.format]);
    assert.deepEqual(xrefs, [[figs[0].id, 'number'], [figs[1].id, 'number']], `each \\@ref(fig:…) reaches its chunk's figure and prints its number: ${JSON.stringify({ xrefs, figs })}`);
    // A chunk named fig-… with no caption is no figure to bookdown ("By default, figures have no captions"; with fig.cap a
    // plot is "automatically labeled and numbered": bookdown's own book, "Figures"), so the figures after it keep the
    // numbers bookdown prints (ruled 2026-12-22, reply 60). It holds on `main` before #838, and after.
    const paper = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [S('Flows')] } }, blocks: [
      cellNode('fig-setup, echo=FALSE', 'library(flows)'),
      cellNode('fig-main, fig.cap="The main plot."', 'plot(main)'),
      cellNode('other, fig.cap="Another plot."', 'plot(other)'),
      { t: 'Para', c: [S('See'), SP, S('Figures'), SP, S('@ref(fig:fig-main)'), SP, S('and'), SP, S('@ref(fig:other).')] },
    ] }, { table: 'rmarkdown', onDropped: () => {} });
    assert.equal(tagged(paper, 'fig').length, 2, `the chunk with no caption is no figure: ${JSON.stringify(tagged(paper, 'fig').map((f) => f.id))}`);
    const page = String(renderArticleTreeFile(structuredClone(paper), { assetsDir: FIXTURES }));
    assert.ok(/Figure 1\.\s*(?:<\/[^>]+>\s*)*The main plot\./.test(page) && /Figure 2\.\s*(?:<\/[^>]+>\s*)*Another plot\./.test(page),
      `the page prints Figure 1 and Figure 2, as bookdown does: ${(page.match(/Figure \d\.[^]{0,80}/g) ?? []).join(' | ')}`);
    assert.deepEqual([...page.matchAll(/class="xref"[^>]*>(\d+)</g)].map((m) => m[1]), ['1', '2'], 'and the references print 1 and 2');
    // A chunk with a caption is a figure whatever the caption is written as, and whatever the chunk is named: bookdown
    // numbers it (ruled 2026-12-22, reply 61, #883). A caption written as R code gives no words, and stays among the kept
    // options. A chunk whose options say that no picture is shown (`eval=FALSE`, `include: false`, `fig.show='hide'`) is
    // no figure, whatever its caption: knitr shows no plot of it, so bookdown numbers none (Ariel's addition to reply 61).
    const computed = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [S('Flows')] } }, blocks: [
      cellNode('fig-setup, echo=FALSE', 'library(flows)'),
      cellNode('four, fig.cap=paste("Computed", "caption")', 'plot(four)'),
      cellNode('fig-ev, fig.cap="Not drawn.", eval=FALSE', 'plot(ev)'),
      cellNode('', '#| label: inc\n#| fig-cap: "Not shown."\n#| include: false\nplot(inc)'),
      cellNode('hide, fig.cap="Hidden.", fig.show=\'hide\'', 'plot(hide)'),
      cellNode('kept, fig.cap="None kept.", fig.keep=\'none\'', 'plot(kept)'),
      cellNode('fig-three, fig.cap=paste("Computed", n)', 'plot(three)'),
      cellNode('five, fig.cap="Plain caption."', 'plot(five)'),
      { t: 'Para', c: [S('See'), SP, S('Figures'), SP, S('@ref(fig:four),'), SP, S('@ref(fig:fig-three)'), SP, S('and'), SP, S('@ref(fig:five).')] },
    ] }, { table: 'rmarkdown', onDropped: () => {} });
    const computedFigs = tagged(computed, 'fig');
    assert.deepEqual(computedFigs.map((f) => f.id), ['fig:four', 'fig:three', 'fig:five'],
      `each chunk with a caption that shows its picture is a figure, and no other: ${JSON.stringify(computedFigs.map((f) => f.id))}`);
    const four = JSON.stringify(computedFigs[0]);
    assert.ok(four.includes('fig.cap=paste(\\"Computed\\", \\"caption\\")') && !four.includes('"Computed caption'), `the code of the caption stays among the kept options, and gives no words: ${four}`);
    assert.equal(tagged(computed, 'code-block').length, 8, 'every chunk keeps its listing: the chunk with no caption and the four that show no picture stand alone');
    const computedPage = String(renderArticleTreeFile(structuredClone(computed), { assetsDir: FIXTURES }));
    assert.deepEqual([...computedPage.matchAll(/Figure (\d)\.<\/figure-label>/g)].map((m) => m[1]), ['1', '2', '3'], `the page prints Figures 1, 2 and 3, as bookdown does: ${(computedPage.match(/Figure \d\.[^]{0,80}/g) ?? []).join(' | ')}`);
    assert.ok(/Figure 3\.\s*(?:<\/[^>]+>\s*)*Plain caption\./.test(computedPage), 'the figure with a plain caption is Figure 3, as bookdown prints it');
    assert.deepEqual([...computedPage.matchAll(/class="xref"[^>]*>(\d+)</g)].map((m) => m[1]), ['1', '2', '3'], 'and the references print 1, 2 and 3');
    console.log('PASS: pandoc-import — a bookdown paper whose chunks are named fig-… keeps every \\@ref(fig:…) to their figures, and bookdown\'s figure numbers, whatever a caption is written as and with chunks that show no picture (replies 59, 60 and 61, #838, #883)');
  }

  // A Quarto paper whose figure cells say that no picture is shown keeps Quarto's figure numbers. Quarto 1.11.9 makes no
  // figure of such a cell, and a reference to it stays unresolved (measured 2026-12-22, every option in the option lines
  // and in the header; ruled 2026-12-22, reply 62, #888). The test is the one bookdown's row asks ("Whether a cell shows a
  // picture").
  {
    const cell = (options, code) => ({ t: 'CodeBlock', c: [['', ['r', 'cell'], options ? [['options', options]] : []], code] });
    const cite = (key, n) => ({ t: 'Cite', c: [[{ citationId: key, citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: n, citationHash: 0 }], [S(`@${key}`)]] });
    const paper = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [S('Hidden pictures')] } }, blocks: [
      { t: 'Para', c: [S('See'), SP, cite('fig-ev', 1), S(','), SP, cite('fig-inc', 2), S(','), SP, cite('fig-hide', 3), SP, S('and'), SP, cite('fig-keep', 4), S(','), SP, S('then'), SP, cite('fig-shown', 5), S('.')] },
      cell('', '#| label: fig-ev\n#| fig-cap: "Eval false."\n#| eval: false\nplot(1)'),
      cell('fig-inc, fig.cap="Include false.", include=FALSE', 'plot(2)'),
      cell('', '#| label: fig-hide\n#| fig-cap: "Show hide."\n#| fig-show: hide\nplot(3)'),
      cell('fig-keep, fig.cap="Keep none.", fig.keep=\'none\'', 'plot(4)'),
      cell('', '#| label: fig-shown\n#| fig-cap: "Shown."\nplot(5)'),
    ] }, { table: 'quarto', onDropped: () => {} });
    assert.deepEqual(tagged(paper, 'fig').map((f) => f.id), ['fig:shown'], `only the cell that shows its picture is a figure: ${JSON.stringify(tagged(paper, 'fig').map((f) => f.id))}`);
    assert.equal(tagged(paper, 'code-block').length, 5, 'every cell keeps its listing');
    const page = String(renderArticleTreeFile(structuredClone(paper), { assetsDir: FIXTURES }));
    assert.deepEqual([...page.matchAll(/Figure (\d)\.<\/figure-label>/g)].map((m) => m[1]), ['1'], `the page prints Figure 1 alone, as Quarto does: ${(page.match(/Figure \d\.[^]{0,80}/g) ?? []).join(' | ')}`);
    assert.ok(/Figure 1\.\s*(?:<\/[^>]+>\s*)*Shown\./.test(page), 'the cell that shows its picture is Figure 1');
    assert.equal([...page.matchAll(/class="xref-error"/g)].length, 4, 'each reference to a cell that shows no picture finds nothing, as Quarto leaves it unresolved');
    assert.ok(/class="xref">Figure 1</.test(page), 'and the reference to the figure prints Figure 1');
    console.log('PASS: pandoc-import — a Quarto paper whose figure cells show no picture keeps Quarto\'s figure numbers (reply 62, #888)');
  }

  // Quarto's forms in an `.Rmd` are read as Quarto reads them, beside bookdown's (ruled 2026-12-22, #838; interchange.md,
  // "The R Markdown table", `labels: [quarto, target]`). The tree is the one the Quarto reader gives such a file.
  {
    const cite = (key, n) => ({ t: 'Cite', c: [[{ citationId: key, citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: n, citationHash: 0 }], [S(`@${key}`)]] });
    const quartoForms = () => [
      { t: 'Div', c: [['fig-cup', [], []], [{ t: 'Para', c: [{ t: 'Image', c: [['', [], []], [], ['cup.png', '']] }] }, { t: 'Para', c: [S('A'), SP, S('cup.')] }]] },
      { t: 'Para', c: [S('See'), SP, cite('fig-cup', 1), S('.')] },
      { t: 'Para', c: [{ t: 'Math', c: [{ t: 'DisplayMath' }, ' e = f '] }, SP, S('{#eq-own}')] },
      { t: 'Para', c: [S('See'), SP, cite('eq-own', 2), S('.')] },
      { t: 'CodeBlock', c: [['', ['r', 'cell'], []], '#| label: fig-x\n#| fig-cap: "A plot."\nplot(1)'] },
    ];
    const bookdownForms = () => [
      { t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', 'cars, fig.cap="Cars."']]], 'plot(cars)'] },
      { t: 'Para', c: [S('See'), SP, S('@ref(fig:cars).')] },
      { t: 'Header', c: [1, ['methods', [], []], [S('Methods')]] },
      { t: 'Para', c: [S('See'), SP, S('Section'), SP, S('@ref(methods).')] },
    ];
    const read = (table, blocks) => {
      const tree = convertPandoc({ meta: { title: { t: 'MetaInlines', c: [S('Cups')] } }, blocks }, { table, onDropped: () => {} });
      return {
        figs: tagged(tree, 'fig').map((f) => [f.id, f.booleans?.numbered ?? f.kwargs?.numbered ?? null]),
        displays: tagged(tree, 'display-math').map((d) => d.id ?? null),
        xrefs: tagged(tree, 'xref').map((r) => r.atRefs?.[0]),
        cites: tagged(tree, 'cite').length,
        sections: tagged(tree, 'section').map((s) => s.id),
      };
    };
    const rmd = read('rmarkdown', quartoForms());
    assert.deepEqual(rmd, read('quarto', quartoForms()), `an .Rmd written in Quarto's way comes in as the same .qmd does: ${JSON.stringify(rmd)}`);
    assert.deepEqual(rmd, { figs: [['fig:cup', null], ['fig:x', null]], displays: ['eqn:own'], xrefs: ['fig:cup', 'eqn:own'], cites: 0, sections: [] },
      `the figures numbered, their labels renamed by Quarto's map; @fig-cup and @eq-own references, no citation: ${JSON.stringify(rmd)}`);
    // bookdown's forms beside them keep their meaning: a chunk's figure by its fig.cap, a section's id by its element.
    const both = read('rmarkdown', [...quartoForms(), ...bookdownForms()]);
    assert.deepEqual(both, { figs: [['fig:cup', null], ['fig:x', null], ['fig:cars', null]], displays: ['eqn:own'], xrefs: ['fig:cup', 'eqn:own', 'fig:cars', 'sec:methods'], cites: 0, sections: ['sec:methods'] },
      `bookdown's forms in the same file: ${JSON.stringify(both)}`);
    // A chunk labelled fig-… with no caption: a figure in a .qmd, as Quarto renders it; a listing in an .Rmd, as bookdown
    // reads it, so a bookdown paper keeps bookdown's figure numbers (reply 60).
    const uncaptioned = [{ t: 'CodeBlock', c: [['', ['r', 'cell'], []], '#| label: fig-y\nplot(2)'] }];
    assert.deepEqual([read('quarto', uncaptioned).figs, read('rmarkdown', uncaptioned).figs], [[['fig:y', null]], []], 'with no caption: a figure in a .qmd, none in an .Rmd');
    // A citation whose key has none of Quarto's prefixes stays a citation, as in bookdown.
    assert.equal(read('rmarkdown', [{ t: 'Para', c: [cite('knuth1984', 1)] }]).cites, 1, 'a citation of a work stays a citation');
    // A chunk whose caption is R code makes Quarto's figure, and bookdown's reference to it reaches it, as bookdown labels
    // every figure a chunk makes `fig:` and the chunk's label (found by the review); no line says code makes its target.
    {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks: [
        { t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', 'fig-flow, fig.cap=paste("Flow", n)']]], 'plot(flow)'] },
        { t: 'Para', c: [S('See'), SP, S('Figure'), SP, S('@ref(fig:fig-flow).')] },
      ] }, { table: 'rmarkdown', onDropped: (m) => said.push(String(m)) });
      assert.deepEqual([tagged(tree, 'fig').map((f) => f.id), tagged(tree, 'xref').map((r) => r.atRefs?.[0])], [['fig:flow'], ['fig:flow']], `bookdown's reference reaches the figure: ${JSON.stringify(said)}`);
      assert.ok(!said.some((m) => /what a code chunk makes/.test(m)), `no line says code makes the target: ${JSON.stringify(said)}`);
    }
    console.log('PASS: pandoc-import — an .Rmd written in Quarto\'s forms comes in as a .qmd does, and bookdown\'s forms beside them keep their meaning (#838)');
  }

  // A figure of several pictures keeps every one: each is a figure of its own inside it, unnumbered, with its width, as a
  // picture alone in a paragraph is (`image-alone`); the figure keeps its id and caption and has no picture of its own, and
  // a reference to it reaches it (ruled 2026-12-22, reply 59, #743; interchange.md, "What a figure takes in"). The trees
  // are those Pandoc 3.10 gives two files of my own: LaTeX's, and the Quarto reader's.
  {
    const img = (src, kvs = [], alt = []) => ({ t: 'Image', c: [['', [], kvs], alt, [src, '']] });
    const twoShapes = [{ t: 'Plain', c: [S('Two'), SP, S('shapes.')] }];
    const half = [['width', '.45\\linewidth']];
    const cases = {
      latex: { table: 'latex', id: 'fig:pair', blocks: [{ t: 'Figure', c: [['fig:pair', [], []], [null, twoShapes], [{ t: 'Para', c: [img('a.png', half, [S('image')]), { t: 'SoftBreak' }, img('b.png', half, [S('image')])] }]] }] },
      quarto: { table: 'quarto', id: 'fig:shapes', blocks: [
        { t: 'Div', c: [['fig-shapes', [], [['layout-ncol', '2']]], [{ t: 'Para', c: [img('a.png')] }, { t: 'Para', c: [img('b.png')] }, { t: 'Para', c: [S('Two'), SP, S('shapes.')] }]] },
        { t: 'Para', c: [S('See'), SP, { t: 'Cite', c: [[{ citationId: 'fig-shapes', citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 1, citationHash: 0 }], [S('@fig-shapes')]] }, S('.')] },
      ] },
      // A `center` that holds the two pictures gives them up the same way.
      centred: { table: 'pandoc', id: 'pair', blocks: [{ t: 'Figure', c: [['pair', [], []], [null, twoShapes], [{ t: 'Div', c: [['', ['center'], []], [{ t: 'Plain', c: [img('a.png'), SP, img('b.png')] }]] }]] }] },
    };
    for (const [name, { table, id, blocks }] of Object.entries(cases)) {
      const said = [];
      const tree = convertPandoc({ meta: {}, blocks }, { table, onDropped: (m) => said.push(String(m)) });
      const outer = tagged(tree, 'fig').find((f) => f.id === id);
      assert.ok(outer, `${name}: the figure keeps its id: ${JSON.stringify(tagged(tree, 'fig').map((f) => f.id))}`);
      assert.equal(outer.kwargs?.src, undefined, `${name}: the figure has no picture of its own: ${JSON.stringify(outer.kwargs)}`);
      const panels = (outer.content ?? []).filter((c) => c?.tagname === 'fig')
        .map((p) => [p.kwargs?.src ?? null, p.kwargs?.width ?? null, String(p.booleans?.numbered ?? p.kwargs?.numbered ?? 'numbered')]);
      const width = name === 'latex' ? '45%' : null;
      assert.deepEqual(panels, [['a.png', width, 'false'], ['b.png', width, 'false']], `${name}: each picture once, a figure of its own, unnumbered, with its width: ${JSON.stringify(panels)}`);
      const last = (outer.content ?? []).at(-1);
      assert.ok(last?.tagname === 'caption' && JSON.stringify(last).includes('shapes.'), `${name}: the caption is the figure's, after the pictures: ${JSON.stringify(last)}`);
      assert.equal(tagged(tree, 'fig').length, 3, `${name}: no other figure, and no picture twice: ${tagged(tree, 'fig').length}`);
      assert.ok(said.some((m) => /pictures are shown one under the other/.test(m)) && !said.some((m) => /Only the first image/.test(m)), `${name}: the line says the pictures are not set side by side: ${JSON.stringify(said)}`);
      if (name === 'quarto') assert.deepEqual(tagged(tree, 'xref').map((r) => r.atRefs?.[0]), ['fig:shapes'], 'a reference to the whole figure reaches it');
    }
    console.log('PASS: pandoc-import — a figure of several pictures keeps each, a figure of its own, unnumbered, and says they are not side by side (#743)');
  }
}
