// The Quarto reader (notes/specs/interchange.md, "The Quarto reader"; #187 slice 7, #636): the pre-pass
// before Pandoc's Markdown reader for the two text patterns it cannot read, a code cell's fence and a
// shortcode. The Quarto table names it as its reader (`quarto.lua-smart`), and the importer ships it
// (src/readers/quarto.lua; "A reader the importer ships").
//
// Each case runs the reader through the one call to Pandoc (runPandoc), on an input of its own under
// test/quarto-reader/ (not under fixtures/, where every importable file must have a stored tree). With
// no Pandoc on PATH the cases that need it are skipped, and each is named.
import assert from 'node:assert';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { runPandoc, detectFormat, shippedReader, pandocVersion, hasPandoc, cellOptions, rString } from '../src/pandoc-import.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INPUTS = join(__dirname, 'quarto-reader');
const READER = INTERCHANGE.quarto.reader;
const quiet = () => {};

/** Pandoc's tree of an input, read with `reader` (the Quarto table's, unless another is given). */
const read = (name, reader = READER, onMessage = quiet) => runPandoc(join(INPUTS, name), reader, { onMessage });

/** Every node of Pandoc's tree whose kind is `t`, in document order. */
function nodes(tree, t) {
  const out = [];
  (function walk(x) {
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!x || typeof x !== 'object') return;
    if (x.t === t) out.push(x);
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v);
  })(tree);
  return out;
}
const codeBlocks = (tree) => nodes(tree, 'CodeBlock').map((n) => ({ classes: n.c[0][1], attrs: n.c[0][2], text: n.c[1] }));
const words = (tree) => nodes(tree, 'Str').map((n) => n.c);
/** The characters the reader can hand out as placeholders (two private-use planes), found in a text. */
const handedOut = (text) => [...text].filter((c) => c.codePointAt(0) >= 0xF0000);
/** The text of a list of inlines as Pandoc writes it plain: its words and its spaces. */
const textOf = (inlines) => inlines.map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' || x.t === 'SoftBreak' ? ' ' : textOf(x.t === 'Span' ? x.c[1] : []))).join('');

export function run_tests() {
  const version = pandocVersion?.() ?? (hasPandoc() ? 'unknown version' : null);
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try {
      const note = body();
      passed.push(note ? `${name} (${note})` : name);
    } catch (e) {
      failures.push(`${name}: ${e?.message ?? e}`);
    }
  };

  check('the Quarto table reads with the reader the importer ships, found by its file name alone', false, () => {
    assert.equal(READER, 'quarto.lua-smart', 'the Quarto table\'s reader');
    assert.equal(detectFormat('paper.qmd'), READER);
    assert.equal(detectFormat('paper.Rmd'), READER, 'an R Markdown file is read by the same reader');
    assert.equal(shippedReader('quarto.lua-smart'), join(__dirname, '..', 'src', 'readers', 'quarto.lua'), 'the name is the shipped file');
    assert.equal(shippedReader('./quarto.lua'), null, 'a name with a folder is the caller\'s');
    assert.equal(shippedReader('no-such-reader.lua'), null, 'a name the importer ships no file of is not one of its readers');
    assert.equal(shippedReader('markdown-smart'), null, 'a reader that is not a file is not one');
  });

  check('a file with no cell and no shortcode gives exactly the tree markdown-smart gives', true, () => {
    for (const name of ['plain.qmd', 'not-cells.qmd', 'in-comment.qmd', 'in-example.qmd']) {
      assert.deepEqual(read(name), read(name, 'markdown-smart'), `${name}: the same tree`);
    }
    return 'four inputs: headings and their ids, quotation marks, a link to a heading, fences, raw content, a note; what is not a cell; a cell\'s fence in a comment and in a code block';
  });

  check('a cell is a code block: its language, the class cell, its options as written, its text as typed', true, () => {
    const blocks = codeBlocks(read('cells.qmd'));
    const want = [
      { classes: ['r', 'cell'], attrs: [], text: 'x <- c(1, 2, 3)\nmean(x)' },
      { classes: ['python', 'cell'], attrs: [], text: '#| label: fig-wave\n#| echo: false\ncounts = [3, 1, 4]\n\n# Totals for each site\n*head, tail = counts\nnote = """\n$a + b$ stays as typed\n"""' },
      { classes: ['r', 'cell'], attrs: [['options', 'setup, echo=FALSE']], text: 'library(stats)' },
      { classes: ['r', 'cell'], attrs: [['options', 'include=FALSE']], text: 'y <- 2' },
      { classes: ['python', 'cell'], attrs: [], text: 'md = """\n```\nnot a fence of the document\n```\n"""' },
      { classes: ['r', 'cell'], attrs: [], text: 'z <- 3' },
      { classes: ['R', 'cell'], attrs: [], text: 'w <- 4' },
    ];
    assert.deepEqual(blocks, want, 'each cell, as written');
    return '7 cells: a blank line and lines that start with #, * and $; header options; a comma after the language; an inner fence; in a list item; a capital; a space before the brace';
  });

  check('a shortcode is a span classed shortcode, as written; an escaped one is its text; in code and in an address, as typed', true, () => {
    const tree = read('shortcodes.qmd');
    const spans = nodes(tree, 'Span').filter((s) => s.c[0][1].includes('shortcode'));
    const written = spans.map((s) => nodes(s.c[1], 'Str').map((x) => x.c).join(' '));
    assert.deepEqual(written, ['{{< meta title >}}', '{{< kbd Ctrl-C >}}', '{{< pagebreak >}}'], 'three shortcodes in running text, each as written');
    assert.ok(words(tree).includes('{{<') && words(tree).join(' ').includes('{{< meta title >}}'), 'the escaped shortcode is its text, {{< … >}}');
    assert.equal(codeBlocks(tree)[0].text, 'print("{{< meta title >}}")', 'in code, as typed');
    const [link] = nodes(tree, 'Link');
    assert.equal(link.c[2][0], '{{< meta guide-url >}}', 'in a link\'s address, as typed');
  });

  check('a word of the author\'s that looks like a placeholder arrives as typed', true, () => {
    // The placeholders are private-use characters; the author's own are left alone, and so is a word
    // like the earlier placeholders.
    const pua = '\ue000\ue001\uf8ff';
    const tree = read('placeholder-words.qmd');
    const typed = words(tree).join(' ');
    for (const w of ['enscribecell1e,', pua, `${pua}.`, '\u{F0000}\u{10FFFD}']) assert.ok(typed.includes(w), `"${w}" as typed: ${typed}`);
    assert.equal(nodes(tree, 'Code')[0].c[1], pua, 'in inline code, as typed');
    assert.deepEqual(codeBlocks(tree), [{ classes: ['r', 'cell'], attrs: [], text: `x <- 1 # ${pua}` }], 'the cell is a cell, its text as typed');
    assert.equal(nodes(tree, 'Span').filter((s) => s.c[0][1].includes('shortcode')).length, 1, 'the shortcode is one');
  });

  check('a shortcode in a table, in math, in a heading, and text between two code spans', true, () => {
    const tree = read('shortcode-places.qmd');
    const plain = read('shortcode-places.qmd', 'markdown-smart');
    const shortcodeWords = (x) => nodes(x, 'Span').filter((s) => s.c[0][1].includes('shortcode')).map((s) => words(s.c[1]).join(' '));
    // Tables Pandoc reads by column: a placeholder as long as the shortcode keeps the columns.
    const tables = nodes(tree, 'Table');
    assert.equal(tables.length, 2, 'two tables, as Pandoc reads the text alone');
    assert.deepEqual(tables.map((t) => JSON.stringify(t.c[2])), nodes(plain, 'Table').map((t) => JSON.stringify(t.c[2])), 'the same columns');
    assert.deepEqual(tables.map(shortcodeWords), [['{{< fa x >}}'], ['{{< fa check >}}']], 'each shortcode in its cell, as written');
    assert.deepEqual(tables.map((t) => words(t.c[4]).filter((w) => /Export|Status/.test(w))), [['Export'], ['Status']], 'the cells beside it as they were');
    // Math holds text: the shortcode, as typed.
    assert.deepEqual(nodes(tree, 'Math').map((m) => m.c[1]), nodes(plain, 'Math').map((m) => m.c[1]), 'in math, as typed');
    // A heading's id leaves the shortcode out, as Quarto's does (measured: `results-for`, `#intro`).
    assert.deepEqual(nodes(tree, 'Header').map((h) => h.c[1][0]), ['results-for', 'intro'], 'the ids Quarto gives');
    assert.deepEqual(nodes(tree, 'Link').map((l) => l.c[2][0]), ['#results-for', '#intro'], 'a link, and Pandoc\'s short form, reach them');
    // Quarto's second escape, {{</* … */>}}, is a shortcode written as text.
    assert.ok(nodes(tree, 'Para').some((p) => textOf(p.c) === "Quarto's other escape: {{< var n >}}."), 'the second escape is its text');
    // Text that only looks like a shortcode, between two code spans, is left to Pandoc.
    assert.deepEqual(nodes(tree, 'Code').map((c) => c.c[1]), ['{{<', '>}}'], 'two code spans, as Pandoc reads them');
    assert.deepEqual(handedOut(JSON.stringify(tree)), [], 'no placeholder is left');
  });

  check('a shortcode cut by a table\'s column, wide or accented, and an escape in mathematics, as Pandoc reads the text', true, () => {
    // Each character of a placeholder stands for one column of the text it hides: a piece Pandoc cuts
    // at a column is put back as Pandoc reads the text there, and a wide character takes its columns.
    const tree = read('shortcode-columns.qmd');
    const plain = read('shortcode-columns.qmd', 'markdown-smart');
    const cells = (t) => nodes(t, 'Table').map((x) => nodes(x.c[4], 'Plain').map((p) => textOf(p.c)));
    assert.deepEqual(cells(tree), cells(plain), 'each table\'s body as Pandoc reads it alone');
    assert.deepEqual(nodes(tree, 'Table').map((x) => JSON.stringify(x.c[2])), nodes(plain, 'Table').map((x) => JSON.stringify(x.c[2])), 'the same columns');
    assert.deepEqual(nodes(tree, 'Math').map((m) => m.c[1]), ['x^{{{< var n >}}}'], 'in mathematics, as typed, the escape kept');
    assert.deepEqual(handedOut(JSON.stringify(tree)), [], 'no placeholder is left');
  });

  check('a document with more cells and shortcodes than the reader has placeholders for stops, with a message', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-quarto-many-'));
    try {
      const many = join(dir, 'many.qmd');
      // Each distinct shortcode takes as many placeholder characters as it is wide: 7,500 of 19
      // columns are more than the two planes hold.
      writeFileSync(many, Array.from({ length: 7500 }, (_, i) => `{{< var v${String(i).padStart(6, '0')} >}}`).join('\n\n') + '\n');
      let message = null;
      try { runPandoc(many, READER, { onMessage: quiet, limits: { seconds: 120, memory: '2g' } }); } catch (e) { message = e.message; }
      assert.ok(message && /ran out of placeholders/.test(message), `the read stops, saying why: ${message}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a cell\'s fence in an HTML comment, or in a code block that shows Markdown, arrives as typed', true, () => {
    const [comment] = nodes(read('in-comment.qmd'), 'RawBlock');
    assert.equal(comment.c[1], '<!--\n```{r}\nx <- 1\n```\n-->', 'the comment, as typed');
    const [example] = codeBlocks(read('in-example.qmd'));
    assert.deepEqual(example, { classes: ['markdown'], attrs: [], text: 'A cell, shown:\n\n```{r}\nx <- 1\n```' }, 'the example, as typed, not a cell');
  });

  check('Windows line endings: a cell is read as with Unix line endings', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-quarto-crlf-'));
    try {
      const crlf = join(dir, 'crlf.qmd');
      writeFileSync(crlf, readFileSync(join(INPUTS, 'lf.qmd'), 'utf8').replace(/\n/g, '\r\n'));
      const tree = runPandoc(crlf, READER, { onMessage: quiet });
      assert.deepEqual(tree, read('lf.qmd'), 'the same tree');
      assert.deepEqual(codeBlocks(tree), [{ classes: ['r', 'cell'], attrs: [['options', 'setup, echo=FALSE']], text: 'x <- 1\n\n# A comment' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a warning of Pandoc\'s names the file and the line', true, () => {
    const said = [];
    read('warn.qmd', READER, (m) => said.push(m.text));
    assert.equal(said.length, 1, `one warning: ${said.join(' | ')}`);
    assert.match(said[0], /Duplicate note reference '1' at warn\.qmd line 5 column 1/, said[0]);
  });

  check('the reader writes no file', true, () => {
    const before = readdirSync(INPUTS).sort();
    for (const name of before) if (name.endsWith('.qmd')) read(name);
    assert.deepEqual(readdirSync(INPUTS).sort(), before, 'the folder holds what it held');
  });

  check('a reader of one\'s own with the same file name, given with its folder, is the caller\'s', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-own-reader-'));
    try {
      copyFileSync(join(__dirname, 'pandoc-call', 'reader', 'lines-reader.lua'), join(dir, 'quarto.lua'));
      const own = runPandoc(join(INPUTS, 'lf.qmd'), relative(process.cwd(), join(dir, 'quarto.lua')), { onMessage: quiet });
      assert.ok(nodes(own, 'CodeBlock').length === 0 && nodes(own, 'Para').length > 3, 'the caller\'s reader read it: each line a paragraph');
      const ours = runPandoc(join(INPUTS, 'lf.qmd'), 'quarto.lua', { onMessage: quiet });
      assert.equal(nodes(ours, 'CodeBlock').length, 1, 'the file name alone is the importer\'s reader');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Included files (notes/specs/interchange.md, "The Quarto reader", #665): each rule as measured with Quarto
  // 1.11.9, on files written here (quarto-reader/include/).
  const inc = (name, onMessage = quiet) => runPandoc(join(INPUTS, 'include', name), READER, { onMessage });
  const said = (name) => { const out = []; const all = []; const tree = inc(name, (m) => { out.push(m.text); all.push(m); }); return { tree, out, all }; };
  /** The messages a run gave that match `re`, each with how many times it was given (Pandoc's lines are merged). */
  const givenTimes = (all, re) => all.filter((m) => re.test(m.text)).reduce((n, m) => n + m.count, 0);
  check('included files: a line that starts with the shortcode is pasted, in a code block and a cell too; after a list marker or > it is not', true, () => {
    const { tree, out } = said('positions.qmd');
    const pasted = (t) => textOf(nodes(t, 'Para').flatMap((p) => p.c)).split('Included words.').length - 1;
    assert.equal(pasted(tree), 1, 'the line of its own is pasted as a paragraph');
    assert.ok(codeBlocks(tree).filter((b) => b.text.includes('Included words.')).length === 2, `pasted in the code block and in the cell: ${JSON.stringify(codeBlocks(tree))}`);
    assert.equal(nodes(tree, 'Span').filter((s) => s.c[0][1].includes('shortcode')).length, 2, 'after a list marker and after >, it stays a shortcode');
    assert.ok(textOf(nodes(tree, 'Para').flatMap((p) => p.c)).includes('Quoted words.'), 'a quoted path is read');
    assert.ok(out.some((m) => m.includes('`positions.qmd`') && m.includes('`_a.qmd`') && /not kept/.test(m)), `the run names the files and says the split is not kept: ${out.join(' | ')}`);
  });
  check('included files: in a list item, a line of its own is pasted flush left and ends the list, as in Quarto; after a marker it is not; in a fenced block in an item it stays in the block', true, () => {
    const { tree } = said('lists.qmd');
    const blocks = tree.blocks.map((b) => b.t);
    assert.deepEqual(blocks.slice(0, 4), ['Header', 'BulletList', 'Para', 'BulletList'], `the pasted text ends the list: ${blocks.join(' ')}`);
    assert.equal(textOf(tree.blocks[2].c), 'Included words.', 'and stands between the two lists');
    const inItem = nodes(nodes(tree, 'BulletList'), 'CodeBlock').map((b) => b.c[1]);
    assert.ok(inItem.some((t) => t.includes('Included words.')), `pasted in the item's fenced block: ${JSON.stringify(inItem)}`);
    const shortcodes = nodes(tree, 'Span').filter((s) => s.c[0][1].includes('shortcode')).map((s) => textOf(s.c[1]));
    assert.equal(shortcodes.length, 2, `after a list marker, and with two spaces after {{<, the line stays a shortcode: ${JSON.stringify(shortcodes)}`);
    assert.ok(!words(tree).join(' ').includes('main folder'), 'the line with two spaces after {{< is not pasted (Quarto stops there)');
    assert.equal(textOf(tree.blocks.at(-1).c), 'Included words.', 'spaces before >}} are allowed');
  });
  check('included files: what follows the shortcode on its line is not kept, as in Quarto, and said', true, () => {
    const { tree, out } = said('rest.qmd');
    const text = textOf(nodes(tree, 'Para').flatMap((p) => [...p.c, { t: 'Space' }]));
    assert.ok(text.includes('Included words.') && text.split('main folder').length - 1 === 1, `each line pastes its first file: ${text}`);
    assert.ok(!text.includes('see') && !nodes(tree, 'Span').some((s) => s.c[0][1].includes('shortcode')), 'the rest of each line is not kept');
    assert.ok(out.includes('include: the rest of the line after the include of `_a.qmd` is not kept: `{{< include _c.qmd >}}`'), `said for the first line: ${out.join(' | ')}`);
    assert.ok(out.includes('include: the rest of the line after the include of `_c.qmd` is not kept: `see {{< kbd X >}}`'), `and for the second: ${out.join(' | ')}`);
    assert.ok(text.includes('Words of d2.') && out.some((m) => m.includes('`_d2.qmd`') && !m.includes('sub/..')), `a path with .. is folded: ${out.join(' | ')}`);
  });
  check('included files: a path is read from the main file\'s folder, in an included file too, and one that starts with /', true, () => {
    const all = words(inc('paths.qmd')).join(' ');
    assert.ok(all.includes('main folder\'s c.') && !all.includes('sub folder\'s'), `the include inside sub/_b.qmd reads the main folder's _c.qmd: ${all}`);
    assert.ok(all.includes('Words of d.'), 'a path that starts with / is read from the main file\'s folder');
  });
  check('included files: a loop stops, the line kept as typed, said in <include>\'s words', true, () => {
    const { tree, out } = said('loop.qmd');
    assert.ok(words(tree).includes('After.') && nodes(tree, 'Span').some((s) => s.c[0][1].includes('shortcode')), 'the rest imports, and the repeating line stays a shortcode');
    assert.ok(out.some((m) => /^include: cycle detected — the include is skipped: `loop\.qmd → _loop\.qmd → _loop\.qmd`/.test(m)), `the loop is said: ${out.join(' | ')}`);
  });
  check('included files: a file that is not there leaves its line, said in <include>\'s words, and the rest imports', true, () => {
    const { tree, out } = said('missing.qmd');
    assert.ok(words(tree).includes('Before.') && words(tree).includes('After.'), 'the rest imports');
    assert.ok(out.some((m) => /^include: could not load `_gone\.qmd`: file not found/.test(m)), `the missing file is said: ${out.join(' | ')}`);
    assert.ok(out.some((m) => /^include: could not load `sub`: it is a folder/.test(m)), `a folder is said as one: ${out.join(' | ')}`);
  });
  check('included files: a picture keeps its path as written', true, () => {
    assert.deepEqual(nodes(inc('picture.qmd'), 'Image').map((n) => n.c[2][0]), ['river.png'], 'the picture\'s path, read from the main file\'s folder, as Quarto reads it');
  });
  check('included files: front matter is merged, as Quarto shows, and said once naming the file', true, () => {
    const { tree, out, all } = said('frontmatter.qmd');
    assert.equal(textOf(tree.meta.title.c), 'From the part', `the part's title, as in Quarto: ${JSON.stringify(tree.meta.title)}`);
    assert.ok(tree.meta.author, 'and its author');
    assert.equal(givenTimes(all, /`_fm\.qmd`.*merged/), 1, `said once, the file included twice: ${JSON.stringify(all)}`);
    const not = said('frontmatter-not.qmd');
    assert.ok(!not.out.some((m) => /merged/.test(m)), `not said where Pandoc reads no metadata block (a rule, after a paragraph, in a code block): ${not.out.join(' | ')}`);
    assert.ok(!not.tree.meta.title, `and none is merged: ${JSON.stringify(not.tree.meta)}`);
  });
  check('included files: a byte-order mark is dropped, a Windows line ending read as one, a file that is not UTF-8 said', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-include-bytes-'));
    try {
      writeFileSync(join(dir, '_win.qmd'), Buffer.from('\uFEFF# Windows part {#sec-win}\r\n\r\nWords of the part.\r\n\r\n```\r\ncode\r\n```', 'utf8'));
      writeFileSync(join(dir, '_latin.qmd'), Buffer.from([0x43, 0x61, 0x66, 0xE9, 0x2E, 0x0A]));
      writeFileSync(join(dir, 'main.qmd'), '# Main\n\n{{< include _win.qmd >}}\nAfter.\n\n{{< include _latin.qmd >}}\n');
      const out = [];
      const tree = runPandoc(join(dir, 'main.qmd'), READER, { onMessage: (m) => out.push(m.text) });
      assert.deepEqual(nodes(tree, 'Header').map((h) => h.c[1][0]), ['main', 'sec-win'], 'the part\'s heading is read, its mark dropped');
      assert.deepEqual(codeBlocks(tree).map((b) => b.text), ['code'], 'its lines end where they end, a code block closed');
      assert.ok(words(tree).includes('After.') && !JSON.stringify(tree).includes('\\r'), 'no carriage return is left');
      assert.ok(out.some((m) => /^include: could not load `_latin\.qmd`: it is not UTF-8 text/.test(m)), `a file that is not UTF-8 is said: ${out.join(' | ')}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  check('included files: at most 64 are pasted; past the cap a line stays as typed, and the run says so once', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-include-cap-'));
    try {
      writeFileSync(join(dir, '_one.qmd'), 'One.\n');
      writeFileSync(join(dir, 'many.qmd'), Array.from({ length: 66 }, () => '{{< include _one.qmd >}}\n').join('\n'));
      const all = [];
      const tree = runPandoc(join(dir, 'many.qmd'), READER, { onMessage: (m) => all.push(m) });
      assert.equal(words(tree).filter((w) => w === 'One.').length, 64, 'sixty-four are pasted');
      assert.equal(givenTimes(all, /^include: more than 64 includes in one document/), 1, `the cap is said once: ${JSON.stringify(all)}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  check('included files: the reader writes no file', true, () => {
    const before = readdirSync(join(INPUTS, 'include'), { recursive: true }).sort();
    for (const name of ['positions.qmd', 'lists.qmd', 'rest.qmd', 'paths.qmd', 'loop.qmd', 'missing.qmd', 'picture.qmd', 'frontmatter.qmd', 'frontmatter-not.qmd']) inc(name);
    assert.deepEqual(readdirSync(join(INPUTS, 'include'), { recursive: true }).sort(), before, 'the folder holds what it held');
  });

  // ── Child documents (#674; interchange.md, "The Quarto reader", "Child documents"): knitr's `child=`, pasted where its
  //    chunk stood, as knitr 1.51 and Quarto 1.11.9 paste it (measured 2026-12-22); inputs of my own (quarto-reader/child/).
  const child = (name) => {
    const out = [];
    const tree = runPandoc(join(INPUTS, 'child', name), READER, { onMessage: (m) => out.push(m.text) });
    return { tree, out, paras: nodes(tree, 'Para').map((p) => textOf(p.c)) };
  };
  check('child documents: each is pasted where its chunk stood, in order, its front matter left out; what is not read keeps its chunk, said', true, () => {
    const { tree, out, paras } = child('main.Rmd');
    assert.deepEqual(paras, ['Before.', 'Words of part one.', 'Words of the grandchild beside the child.', 'Middle one.', 'Words of the other file.', 'Words of the last part.',
      'Middle two.', 'Words of one.', 'Words of two.', 'Middle three.', 'Words of one.', 'Words of one.', 'After.'],
    `in an .Rmd, a child's own child is read from the child's folder; a string is split at its commas and semicolons; the option line reads one too: ${JSON.stringify(paras)}`);
    assert.deepEqual(nodes(tree, 'Header').map((h) => textOf(h.c[2])), ['Part one'], 'the child\'s heading is the document\'s');
    assert.equal(textOf(tree.meta.title.c), 'Parts', `a child's front matter is not pasted, nor merged: ${JSON.stringify(tree.meta.title)}`);
    const kept = codeBlocks(tree).map((b) => (b.attrs.find(([k]) => k === 'options') ?? [])[1]);
    assert.deepEqual(kept, ['child="one.Rmd", eval=FALSE', 'skipped, child="two.Rmd", eval = F', 'child = parts', 'child="gone.Rmd"'],
      `each chunk not read stays as typed, an empty listing: ${JSON.stringify(kept)}`);
    const lines = out.filter((m) => /^child: |pasted together/.test(m));
    assert.deepEqual(lines, [
      'child: the lines that open `other.Rmd`, from its first `---` line to the next, are not pasted, as knitr leaves them out.',
      'child: the chunk that reads `one.Rmd` holds code, which knitr does not run; it is not kept.',
      'child: the chunk names its child document by R code, `parts`, which is not run; the chunk is kept as typed.',
      'child: could not load `gone.Rmd`: file not found; the chunk is kept as typed.',
      'This document is pasted together from several files, as knitr pastes them (`main.Rmd`, `sub/part.Rmd`, `sub/grand.Rmd`, `other.Rmd`, `sub/last.Rmd`, `one.Rmd`, `two.Rmd`); the split into files is not kept.',
    ], `a line for each chunk not read, but those whose eval is false, and one for the files: ${JSON.stringify(out)}`);
  });
  check('child documents: in a .qmd, a child\'s own child is read from the main file\'s folder, as Quarto reads it', true, () => {
    const { paras, out } = child('main.qmd');
    assert.deepEqual(paras, ['Before.', 'Words of part one.', 'Words of the grandchild beside the main file.', 'After.'], JSON.stringify(paras));
    assert.ok(out.includes('This document is pasted together from several files, as knitr pastes them (`main.qmd`, `sub/part.Rmd`, `grand.Rmd`); the split into files is not kept.'), out.join(' | '));
  });

  // Found by the review: a child's opening lines between two rules, which knitr leaves out whatever they hold (measured
  // with knitr 1.51), said; and a child's own child under a path that starts with `/`, read from that child's folder.
  check('child documents: a child\'s opening lines between `---` lines are left out and said; an absolute child\'s own child is beside it', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-child-review-'));
    try {
      mkdirSync(join(dir, 'abs'));
      writeFileSync(join(dir, 'shape.Rmd'), '---\nSome words of the child.\n\nMore words\n---\n\nLast words of the child.\n');
      writeFileSync(join(dir, 'abs', 'x.Rmd'), 'Words of x.\n\n```{r, child="y.Rmd"}\n```\n');
      writeFileSync(join(dir, 'abs', 'y.Rmd'), 'Words of y.\n');
      writeFileSync(join(dir, 'main.Rmd'), ['Before.', '', '```{r, child="shape.Rmd"}', '```', '', `\`\`\`{r, child="${join(dir, 'abs', 'x.Rmd')}"}`, '```', '', 'After.', ''].join('\n'));
      const out = [];
      const tree = runPandoc(join(dir, 'main.Rmd'), READER, { onMessage: (m) => out.push(m.text) });
      assert.deepEqual(nodes(tree, 'Para').map((p) => textOf(p.c)), ['Before.', 'Last words of the child.', 'Words of x.', 'Words of y.', 'After.'], out.join(' | '));
      assert.ok(out.includes('child: the lines that open `shape.Rmd`, from its first `---` line to the next, are not pasted, as knitr leaves them out.'), out.join(' | '));
      assert.ok(!out.some((m) => /could not load/.test(m)), out.join(' | '));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // One list of chunk headers, each run through the reader, which pastes a child, and through the importer's reading of a
  // chunk's options (cellOptions, rString): the two read the same files from each, or none (ruled 2026-12-22, reply 59,
  // condition 3: the reader is Lua and the importer JavaScript, so they share no function). [header, option lines, files]
  check('child documents: the reader and the importer read each chunk header of one list alike', true, () => {
    const HEADERS = [
      ['r, child="a.Rmd"', [], ['a.Rmd']], ["r, child='a.Rmd'", [], ['a.Rmd']], ['r child="a.Rmd"', [], ['a.Rmd']], ['r, child = "a.Rmd"', [], ['a.Rmd']],
      ['r part, child="a.Rmd", echo=FALSE', [], ['a.Rmd']], ['r, child=c("a.Rmd", "b.Rmd")', [], ['a.Rmd', 'b.Rmd']], ['r, child=c("b.Rmd")', [], ['b.Rmd']],
      ['r, child="a.Rmd, b.Rmd"', [], ['a.Rmd', 'b.Rmd']], ['r, child="b.Rmd;a.Rmd"', [], ['b.Rmd', 'a.Rmd']],
      ['r, child="a.Rmd", eval=FALSE', [], []], ['r, child="a.Rmd", eval=F', [], []], ['r, eval = FALSE, child="a.Rmd"', [], []],
      ['r, child="a.Rmd", eval=TRUE', [], ['a.Rmd']], ['r, child="a.Rmd", eval=T', [], ['a.Rmd']],
      ['r', ['child: a.Rmd'], ['a.Rmd']], ['r', ['child: "b.Rmd"'], ['b.Rmd']], ['r', ["child: 'b.Rmd'"], ['b.Rmd']], ['r', ['child: [a.Rmd, b.Rmd]'], ['a.Rmd', 'b.Rmd']],
      ['r', ['child:', '  - b.Rmd', '  - a.Rmd'], ['b.Rmd', 'a.Rmd']], ['r', ['child: a.Rmd, b.Rmd'], ['a.Rmd', 'b.Rmd']],
      ['r', ['child: "b.Rmd"  # the second part'], ['b.Rmd']], ['r', ["child: 'a.Rmd' # the first"], ['a.Rmd']],
      ['r, child="a.Rmd"', ['eval: false'], []], ['r, child="a.Rmd", eval=FALSE', ['eval: true'], ['a.Rmd']], ['r, child="a.Rmd"', ['child: b.Rmd'], ['b.Rmd']],
      ['r, child=parts', [], []], ['r, child=paste0("a", ".Rmd")', [], []], ['r, child="a.Rmd", eval=run', [], []], ['r', ['child: !expr parts'], []],
      ['r, echo=FALSE', [], []], ['r, label="child"', [], []], ['r child', [], []],
    ];
    // The importer's reading: its own readers of a chunk's header and option lines, the line winning, as knitr reads them.
    const strings = (code) => {
      const one = rString(code);
      if (one !== null) return [one];
      const inner = /^c\(([\s\S]*)\)$/.exec(String(code ?? '').trim());
      if (!inner) return null;
      const parts = inner[1].match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^,\s][^,]*/g) ?? [];
      const values = parts.map(rString);
      return values.every((v) => v !== null) ? values : null;
    };
    const importerReads = (header, lines) => {
      const cell = cellOptions({ t: 'CodeBlock', c: [['', ['r', 'cell'], [['options', header.replace(/^r\s*,?\s*/, '')]]], [...lines.map((l) => `#| ${l}`), ''].join('\n')] });
      const fromLines = Object.hasOwn(cell.lines.values, 'child') ? cell.lines.values.child : undefined;
      const files = fromLines !== undefined ? (typeof fromLines === 'string' ? [fromLines] : Array.isArray(fromLines) && fromLines.every((f) => typeof f === 'string') ? fromLines : null)
        : cell.header.options.child !== undefined ? strings(cell.header.options.child) : [];
      const evalOption = Object.hasOwn(cell.lines.values, 'eval') ? cell.lines.values.eval : cell.header.options.eval;
      const evalFalse = evalOption === false || /^(?:FALSE|F)$/.test(String(evalOption ?? '').trim());
      const evalTrue = evalOption === undefined || evalOption === true || /^(?:TRUE|T)$/.test(String(evalOption).trim());
      if (!files || evalFalse || !evalTrue) return [];
      return files.length === 1 ? files[0].split(/[;,]/).map((f) => f.trim()) : files;
    };
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-child-headers-'));
    try {
      writeFileSync(join(dir, 'a.Rmd'), 'Words of a.\n');
      writeFileSync(join(dir, 'b.Rmd'), 'Words of b.\n');
      HEADERS.forEach(([header, lines, files], i) => {
        const name = `case${i}.Rmd`;
        writeFileSync(join(dir, name), ['Before.', '', `\`\`\`{${header}}`, ...lines.map((l) => `#| ${l}`), '```', '', 'After.', ''].join('\n'));
        const tree = runPandoc(join(dir, name), READER, { onMessage: () => {} });
        const readerReads = nodes(tree, 'Para').map((p) => textOf(p.c)).filter((t) => /^Words of [ab]\.$/.test(t)).map((t) => `${t.slice(9, 10)}.Rmd`);
        assert.deepEqual({ header, lines, reader: readerReads, importer: importerReads(header, lines) }, { header, lines, reader: files, importer: files },
          'the reader and the importer read the same files from the header, and the files knitr reads');
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // ── What bookdown does before Pandoc (#700; interchange.md, "The R Markdown table", "What bookdown does before Pandoc"):
  //    in an .Rmd, a theorem chunk is its block, a block's id the label bookdown refers to it by, a table's label leaves its
  //    caption, a text reference is written in, and the headings after `(APPENDIX)` are appendices; a .qmd keeps each as typed.
  const divs = (tree) => nodes(tree, 'Div').map((d) => ({ id: d.c[0][0], classes: d.c[0][1], attrs: d.c[0][2], text: d.c[1].map((b) => textOf(b.c ?? [])).join(' ') }));
  check('bookdown, in an .Rmd: a theorem written as a chunk is its block, and each block of a kind takes the label bookdown refers to it by', true, () => {
    const tree = read('bookdown/forms.Rmd');
    // bookdown's blocks (the LaTeX pieces' own block, round the appendix's mark, is not one).
    const blocks = divs(tree).filter((d) => d.classes.length && !d.classes.includes('enscribe-latex'));
    assert.deepEqual(blocks.map(({ id, classes, attrs }) => ({ id, classes, attrs })), [
      { id: 'thm:pyth', classes: ['theorem'], attrs: [['name', 'Pythagoras']] },
      { id: 'prp:half', classes: ['proposition'], attrs: [] },
      { id: '', classes: ['proof'], attrs: [] },
      { id: 'thm:cool', classes: ['theorem'], attrs: [['name', 'Decay']] },
    ], `the blocks: ${JSON.stringify(blocks)}`);
    assert.deepEqual(blocks.map((d) => d.text), ['For a right triangle, .', 'Half of two is one.', 'By counting.', 'A cup cools.'], 'each holds its words (its mathematics apart)');
    assert.ok(!codeBlocks(tree).some((b) => b.classes.includes('theorem')), 'no chunk of a theorem is left');
  });
  check('bookdown, in an .Rmd: a table\'s label leaves its caption for its id', true, () => {
    const table = nodes(read('bookdown/forms.Rmd'), 'Table')[0];
    assert.equal(table.c[0][0], 'tab:rates', 'its id');
    assert.equal(textOf(table.c[1][1][0].c), 'Rates of cooling.', 'its caption');
  });
  check('bookdown, in an .Rmd: a text reference is written where it is used, a chunk\'s caption included, and its own paragraph stands nowhere', true, () => {
    const tree = read('bookdown/forms.Rmd');
    const paras = nodes(tree, 'Para').map((p) => textOf(p.c));
    assert.ok(!paras.some((p) => p.startsWith('(ref:')), `the defining paragraph is gone: ${JSON.stringify(paras)}`);
    // (textOf leaves out emphasis: its words are checked just below.)
    assert.ok(paras.includes('As the figure shows, A cup that holds  coffee.'), `written in a sentence: ${JSON.stringify(paras)}`);
    assert.ok(nodes(tree, 'Emph').some((e) => textOf(e.c) === 'hot'), 'its emphasis is read');
    const options = codeBlocks(tree).map((b) => (b.attrs.find(([k]) => k === 'options') ?? [])[1]);
    assert.deepEqual(options, ['cupfig, fig.cap="A cup that holds *hot* coffee."', 'echo-me'], 'in a chunk\'s caption');
    assert.ok(codeBlocks(tree).some((b) => b.text.includes('(ref:cupcap)')), 'a chunk\'s lines are left as they are');
  });
  check('bookdown, in an .Rmd: a heading `(APPENDIX)` is read as LaTeX\'s \\appendix, which the LaTeX table reads', true, () => {
    const tree = read('bookdown/forms.Rmd');
    assert.deepEqual(nodes(tree, 'Header').map((h) => textOf(h.c[2])), ['Results', 'Notation', 'More'], 'the heading is not kept');
    assert.ok(nodes(tree, 'Span').some((s) => s.c[0][0] === 'enscribe:appendix'), 'in its place, the mark LaTeX\'s \\appendix leaves');
  });
  // The review of bookdown-forms: each form read on Pandoc's tree, as bookdown reads it, so tables and code stay as read.
  check('bookdown, in an .Rmd: a text reference reaches the metadata, a table\'s cells (one laid out by its columns too) and a `#|` caption, and leaves a code span; a definition may end in spaces', true, () => {
    const tree = read('bookdown/review.Rmd');
    assert.equal(textOf(tree.meta.title.c), 'Notes on cooling', 'the title');
    assert.ok(!nodes(tree, 'Para').some((p) => textOf(p.c).startsWith('(ref:')), 'no defining paragraph is kept, one that ends in spaces included');
    const tables = nodes(tree, 'Table');
    assert.equal(tables.length, 2, 'both tables are tables');
    assert.deepEqual(tables.map((t) => textOf(nodes(t.c[4], 'Plain').at(-1).c)), ['cooling', 'cooling'], 'each cell holds the text');
    assert.deepEqual(nodes(tree, 'Code').map((c) => c.c[1]), ['(ref:short)'], 'the code span stays as typed');
    const chart = codeBlocks(tree).find((b) => b.text.startsWith('#| fig.cap'));
    assert.equal(chart.text.split('\n')[0], '#| fig.cap: "A cup that holds \\"hot\\" coffee."', `the #| caption, its quotation marks escaped: ${JSON.stringify(chart.text)}`);
  });
  check('bookdown, in an .Rmd: a theorem chunk inside a list item stays in it; a block in Quarto\'s form keeps its id; one with another class keeps it', true, () => {
    const tree = read('bookdown/review.Rmd');
    const list = nodes(tree, 'BulletList')[0];
    assert.ok(list && nodes(list, 'Div').some((d) => d.c[0][0] === 'lem:inlist'), 'the lemma stands in the list item');
    assert.deepEqual(divs(tree).map(({ id, classes }) => ({ id, classes })), [
      { id: 'lem:inlist', classes: ['lemma'] }, { id: 'thm-quarto', classes: ['theorem'] }, { id: 'thm:margin', classes: ['theorem', 'column-margin'] }]);
  });
  check('bookdown\'s forms in a .qmd are kept as typed, as Quarto keeps them', true, () => {
    const tree = read('bookdown/forms.qmd');
    assert.deepEqual(divs(tree).filter((d) => d.classes.length).map((d) => d.id), ['pyth', 'half', ''], 'no id is changed');
    assert.ok(codeBlocks(tree).some((b) => b.classes.includes('theorem')), 'the theorem chunk stays a chunk');
    assert.equal(nodes(tree, 'Table')[0].c[0][0], '', 'the table has no id');
    assert.ok(nodes(tree, 'Para').some((p) => textOf(p.c).startsWith('(ref:cupcap)')), 'the text reference stays');
    assert.ok(nodes(tree, 'Header').some((h) => textOf(h.c[2]).startsWith('(APPENDIX)')), 'the appendix heading stays');
  });

  for (const name of passed) console.log(`PASS: quarto-reader — ${name}`);
  for (const name of skipped) console.log(`SKIP: quarto-reader — ${name} (no Pandoc on PATH)`);
  assert.equal(failures.length, 0, `quarto-reader: ${failures.length} case(s) failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
}
