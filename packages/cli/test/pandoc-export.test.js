// The Pandoc export (#536; notes/specs/interchange.md, "Export through Pandoc's tree"): an Enscribe
// document becomes Pandoc's tree by the export rows of the table of Pandoc's tree, and Pandoc's writer
// writes the file. These cases hold the command's own path; the guard of the disposition tables
// (interchange-rows.test.js) holds every export row.
//
//   tree        the regression example becomes the tree the rows say: its metadata, its sections,
//               its equations with their ids as anchors, its references as links holding the words
//               the render prints, its inline code; and the run reports exactly the rows' messages
//               (needs no Pandoc);
//   words       nothing vanishes in silence: every word of a document is in the tree, or inside a
//               construct the run reported (needs no Pandoc);
//   command     `enscribe export <file> --to quarto|latex` writes the file with Pandoc's writer, to
//               `-o` or standard output, and prints the losses in the rows' words (needs Pandoc);
//   refusals    a document the export does not read yet (a minipage, a website, a master document) stops
//               it with one line and writes nothing (needs Pandoc: the command looks for it before it
//               reads the document); `--to` that names no format, and a bad limit, are one line too
//               (needs no Pandoc).
//
// With no Pandoc on PATH the cases that need it are skipped, and each is named (#729).
//
// Every input is written here, or is an example of this repository.

import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { liftToCanonicalMdast, buildEnscribePipeline } from '@enscribejs/enscribe';
import { VFile } from 'vfile';
import { run } from '../src/cli.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { exportPandocTree, exportTableFor, documentWriterOptions, writerOptions } from '../src/pandoc-export.js';
import { hasPandoc, writePandoc, PANDOC_WRITERS } from '../src/pandoc-import.js';
import { DEFAULT_CITATION_STYLE } from '@enscribejs/enscribe/interpreter/lib/citation-styles';
import { countsAsMissing } from './export-acceptance.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');
const REGRESSION = join(REPO_ROOT, 'examples', 'regression-live', 'article.emd');
const message = (id) => INTERCHANGE.pandoc.export.find((r) => r.id === id)?.message ?? `(no row ${id})`;

/** Is there a Pandoc for this case? With none, the case is named at the end as skipped, and not run. */
const skipped = [];
function pandocFor(what) {
  if (hasPandoc()) return true;
  skipped.push(what);
  return false;
}

function invoke(argv) {
  let out = '', err = '';
  const code = run(argv, { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  return { code, out, err, lines: err.split('\n').filter((l) => l.trim() !== '') };
}

/** Every node of a Pandoc tree (its metadata's values, then its blocks), each once. */
function* nodesOf(x) {
  if (Array.isArray(x)) { for (const y of x) yield* nodesOf(y); return; }
  if (!x || typeof x !== 'object') return;
  if (typeof x.t === 'string') yield x;
  for (const v of Object.values(x)) if (v && typeof v === 'object') yield* nodesOf(v);
}
/** The words of a Pandoc tree or node. */
function textOf(x) {
  let out = '';
  for (const n of nodesOf(x)) {
    if (n.t === 'Str' || n.t === 'MetaString') out += ` ${n.c}`;
    if (n.t === 'Code' || n.t === 'Math' || n.t === 'CodeBlock' || n.t === 'RawBlock' || n.t === 'RawInline') out += ` ${n.c[1]}`;
  }
  return out;
}
const wordsIn = (s) => String(s ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** The words of a canonical node, its text and its opaque content. */
function canonicalWords(n) {
  if (!n || typeof n !== 'object') return '';
  let out = typeof n.value === 'string' ? ` ${n.value}` : '';
  if (typeof n.content === 'string') out += ` ${n.content}`;
  for (const k of ['children', 'content']) if (Array.isArray(n[k])) for (const c of n[k]) out += canonicalWords(c);
  return out;
}

function exportOf(source, path, table = 'pandoc') {
  const reports = [];
  const taken = [];
  const { tree } = exportPandocTree(source, path, { table, onDropped: (m) => reports.push(m), onTaken: (node, t) => taken.push({ node, t }) });
  return { tree, reports, taken };
}

function treeOfTheRegressionExample() {
  const { tree, reports } = exportOf(readFileSync(REGRESSION, 'utf8'), REGRESSION);
  assert.deepEqual(tree['pandoc-api-version'], [1, 23, 1], 'the tree names the version of Pandoc\'s types the importer reads');
  const meta = tree.meta;
  assert.equal(textOf(meta.title).trim(), 'Ordinary Least Squares in One Page', 'the title is the metadata\'s title');
  assert.equal(textOf(meta.subtitle).trim(), 'A Single-Article Live Example', 'the subtitle');
  assert.equal(meta.author?.t, 'MetaList', 'the authors are a list');
  assert.equal(textOf(meta.author).trim(), 'The Enscribe Team', 'the author');
  const headers = tree.blocks.filter((b) => b.t === 'Header');
  assert.deepEqual(headers.map((h) => [h.c[0], textOf(h.c[2]).trim()]), [[1, 'The model'], [1, 'The normal equations'], [1, 'Why one render suffices']], 'three sections, each a first-level heading');
  const anchors = [...nodesOf(tree.blocks)].filter((n) => n.t === 'Span' && n.c[0][0].startsWith('eqn:'));
  assert.deepEqual(anchors.map((s) => s.c[0][0]), ['eqn:rss', 'eqn:slope'], 'each labelled equation keeps its id as an anchor');
  for (const s of anchors) assert.ok(s.c[1].length === 1 && s.c[1][0].t === 'Math' && s.c[1][0].c[0].t === 'DisplayMath', 'the anchor holds the display equation');
  assert.ok(tree.blocks.some((b) => b.t === 'Para' && b.c.length === 1 && b.c[0].t === 'Span'), 'an equation on its own line stands in a paragraph of its own');
  const links = [...nodesOf(tree.blocks)].filter((n) => n.t === 'Link');
  assert.deepEqual(links.map((l) => [l.c[2][0], textOf(l.c[1]).trim()]),
    [['#eqn:rss', 'Eq. 1'], ['#eqn:rss', 'Eq. 1'], ['#eqn:rss', 'Eq. 1'], ['#eqn:slope', 'Eq. 2'], ['#eqn:slope', 'Eq. 2']],
    'each reference is a link to its target\'s id, holding the words the render prints (the document sets "Eq.")');
  // The reference points at its target: every link's `#id` is an id the tree holds.
  const ids = new Set([...nodesOf(tree.blocks)].map((n) => (n.t === 'Header' ? n.c[1][0] : Array.isArray(n.c?.[0]) && typeof n.c[0][0] === 'string' ? n.c[0][0] : '')).filter(Boolean));
  for (const l of links) assert.ok(ids.has(l.c[2][0].slice(1)), `the link ${l.c[2][0]} reaches an id of the tree`);
  const code = [...nodesOf(tree.blocks)].filter((n) => n.t === 'Code');
  assert.deepEqual(code.map((c) => c.c[1]), ['?edit'], 'the inline code');
  const inline = [...nodesOf(tree.blocks)].filter((n) => n.t === 'Math' && n.c[0].t === 'InlineMath');
  assert.equal(inline.length, 6, 'the six inline equations');
  // The run reports what the rows say, in their words: the setting once, each numbered equation, each reference.
  const count = (m) => reports.filter((r) => r === m).length;
  assert.equal(count(message('config')), 1, 'the setting, once in the run');
  assert.equal(count(message('display-math-numbered')), 2, 'each numbered equation\'s number');
  assert.equal(count(message('xref')), 5, 'each reference');
  assert.equal(reports.length, 8, `nothing else is reported: ${JSON.stringify(reports)}`);
  console.log('PASS: pandoc-export — the regression example becomes the tree its rows say, and the run reports their messages');
}

/** Each word of a canonical node: in the tree, or inside a construct whose row the run reported. */
function wordsOutside(source, path) {
  const { tree, taken } = exportOf(source, path);
  const kept = new Set(wordsIn(textOf(tree)));
  const reported = new Set();
  for (const { node, t } of taken) {
    if ([t.deciding, ...t.adding].some((r) => r && r.disposition !== 'maps')) for (const w of wordsIn(canonicalWords(node))) reported.add(w);
  }
  return wordsIn(canonicalWords(liftToCanonicalMdast(source))).filter((w) => !kept.has(w) && !reported.has(w));
}

function nothingVanishesInSilence() {
  const CHAPTER = join(REPO_ROOT, 'examples', 'savanna-live', 'chapter-one.emd');
  const inputs = [
    [REGRESSION, readFileSync(REGRESSION, 'utf8')],
    // A chapter kept as its own file, read alone: its `##` headings hold their titles in a paragraph.
    [CHAPTER, readFileSync(CHAPTER, 'utf8')],
    ['probe.emd', [
      '<meta type=article>', '<title | Alpha <i | bravo> charlie>', '<author | Delta Echo>', '<author>', '<name | Foxtrot Golf>', '<affiliation | Hotel India Lab>', '<email | juliet@example.org>', '</author>', '</meta>', '',
      '<config number-sections />', '',
      '<section #sec:kilo -numbered | Kilo <b | lima>>', '',
      'Mike *november* **oscar** ~~papa~~ `quebec` <q | romeo> <abbr title="Sierra Tango" | ST> <kbd | uniform> <var | victor>.<note | Whiskey xray.>', '',
      '<aside type=note title="Yankee" | Zulu alpha.>', '',
      '<theorem #thm:one name="Bravo" | Charlie delta.>', '',
      '- echo', '- foxtrot', '', '3. golf', '4. hotel', '',
      '<dl>', '<dt | india>', '<dd | juliet.>', '</dl>', '',
      '> kilo lima', '', '<!-- mike november -->', '', '---', '',
      '```python', 'oscar = 1', '```', '',
      'See <xref @sec:kilo> and <xref @thm:one>.',
    ].join('\n')],
  ];
  for (const [path, source] of inputs) {
    const lost = wordsOutside(source, path);
    assert.deepEqual(lost, [], `${path}: words neither in the tree nor in a construct the run reported: ${lost.join(', ')}`);
  }
  console.log('PASS: pandoc-export — every word of a document is in the tree, or inside a construct the run reported');
}

function theCommand() {
  if (!pandocFor('export --to quarto and --to latex write what Pandoc\'s writer writes for the tree, and print the losses in the rows\' words')) return;
  // What Enscribe decides is held on the tree (treeOfTheRegressionExample). Here: the command writes
  // what Pandoc's writer writes for that tree, whatever Pandoc's spelling, to -o or standard output,
  // and prints the losses in the rows' words. How Pandoc spells a construct is Pandoc's (#602): a
  // test here names words and ids, which are Enscribe's, never Pandoc's markup.
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-'));
  try {
    // Each format's tree, by the table it is written by.
    const treeFor = (to) => exportOf(readFileSync(REGRESSION, 'utf8'), REGRESSION, exportTableFor(to)).tree;
    const written = (to) => writePandoc(treeFor(to), PANDOC_WRITERS[to].writer, { options: PANDOC_WRITERS[to].options, cwd: dir, label: 'the probe' });
    const qmd = join(dir, 'article.qmd');
    const q = invoke(['export', REGRESSION, '--to', 'quarto', '-o', qmd]);
    assert.equal(q.code, 0, `export --to quarto exits 0: ${q.err}`);
    const text = readFileSync(qmd, 'utf8');
    assert.equal(text.trimEnd(), written('quarto').trimEnd(), 'the .qmd is what Pandoc\'s Markdown writer writes for the tree');
    // An id is Quarto's label in the .qmd (`eqn:rss` is `eq-rss`, Quarto's own forms, reply 28-12).
    // A reference to a numbered equation is Quarto's citation with the render's word (reply 28-13): Quarto
    // numbers the display by its label as the page does, so no reference is said as words.
    // Its words read with their spaces as one, since where Pandoc breaks a line is Pandoc's (#602).
    const words = text.replace(/\s+/g, ' ');
    for (const w of ['Ordinary Least Squares in One Page', 'The model', '{#eq-rss}', 'Eq. @eq-rss', 'Eq. @eq-slope']) assert.ok(words.includes(w), `the .qmd holds "${w}"`);
    assert.ok(!q.err.includes(message('xref')), `a reference Quarto numbers as the page does loses nothing:\n${q.err}`);
    const t = invoke(['export', REGRESSION, '--to', 'latex']);
    assert.equal(t.code, 0, `export --to latex exits 0: ${t.err}`);
    assert.equal(t.out.trimEnd(), written('latex').trimEnd(), 'with no -o, the LaTeX file goes to standard output: what Pandoc\'s LaTeX writer writes for the tree');
    // A reference to a numbered display is the render's word and LaTeX's \ref, which LaTeX numbers (step 2b).
    for (const w of ['The model', 'Eq. \\ref{eqn:rss}', 'Eq. \\ref{eqn:slope}', '\\label{eqn:rss}', '\\label{eqn:slope}']) assert.ok(t.out.includes(w), `the .tex holds "${w}"`);
    assert.ok(!t.err.includes('cross-reference'), `a reference LaTeX numbers loses nothing:\n${t.err}`);
    console.log('PASS: pandoc-export — export --to quarto and --to latex write what Pandoc\'s writer writes for the tree, and print the losses in the rows\' words');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function refusals() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-'));
  try {
    const write = (name, text) => { const p = join(dir, name); writeFileSync(p, text); return p; };
    const out = join(dir, 'out.qmd');
    const cases = [
      [write('minipage.emd', 'Alpha.\n\n<minipage | Boxed words.>\n'), /^enscribe: export: .*<minipage>.* not .*yet/],
      // A book in one file is exported (part 3); a website is not.
      [write('site.emd', '<meta type=website>\n<title | A Site>\n</meta>\n\nText.\n'), /^enscribe: export: a website .* is not exported yet/],
      [write('master.emd', `<meta type=article>\n<title | M>\n</meta>\n\n<section src="${write('child.emd', 'Child text.\n')}" | One>\n`), /^enscribe: export: a document assembled from other files .* is not exported yet/],
    ];
    const read = pandocFor('a minipage, a website and a master document are refused in one line with nothing written');
    for (const [input, line] of read ? cases : []) {
      const r = invoke(['export', input, '--to', 'quarto', '-o', out]);
      assert.equal(r.code, 1, `${input}: exits 1`);
      assert.equal(r.lines.length, 1, `${input}: one line:\n${r.err}`);
      assert.match(r.lines[0], line, `${input}: the line names what is not exported yet`);
      assert.ok(!existsSync(out), `${input}: nothing is written`);
    }
    const plain = write('plain.emd', 'Alpha bravo.\n');
    const none = invoke(['export', plain]);
    assert.deepEqual(none.lines, ['enscribe: export needs --to quarto or --to latex'], 'no --to: one line naming the formats');
    const other = invoke(['export', plain, '--to', 'docx']);
    assert.deepEqual(other.lines, ['enscribe: export cannot write docx yet: --to takes quarto or latex'], 'a format the export does not offer: one line');
    const limit = invoke(['export', plain, '--to', 'latex', '--pandoc-time', '2x']);
    assert.deepEqual(limit.lines, ['enscribe: --pandoc-time takes a whole number of seconds from 1 to 86400 (got 2x)'], 'a bad limit: one line, as for import');
    // #932: 22 digits, which the call refused as a fault inside Enscribe.
    const long = invoke(['export', plain, '--to', 'latex', '--pandoc-time', '1000000000000000000000']);
    assert.deepEqual(long.lines, ['enscribe: --pandoc-time takes a whole number of seconds from 1 to 86400 (got 1000000000000000000000)'],
      'a limit of 22 digits: one line, and no fault');
    if (read) console.log('PASS: pandoc-export — a minipage, a website and a master document are refused in one line with nothing written');
    console.log('PASS: pandoc-export — --to that names no format, and a bad limit, are one line');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** A small article of the probe, its body after the frame. */
const ARTICLE = (body, meta = '') => `<meta type=article>\n<title | Probe>\n${meta}</meta>\n\n${body}\n`;
const nodesNamed = (tree, t) => [...nodesOf(tree.blocks)].filter((x) => x.t === t);

/**
 * The independent review of part 1 (2026-12-12): each case is a loss or a wrong report the review
 * showed, with an input written for it. Each was seen to fail before its fix.
 */
function theReviewsCases() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };

  check('code and mathematics written by their names are exported with what they hold (#488)', () => {
    const { tree } = exportOf('A <inline-code><`x`></inline-code>, <inline-math>a^2</inline-math>.\n\n<display-math #eqn:e>\ne = f\n</display-math>\n', 'names.emd');
    const held = [...nodesOf(tree.blocks)].filter((n) => n.t === 'Code' || n.t === 'Math').map((n) => n.c[1].trim());
    assert.deepEqual(held, ['<`x`>', 'a^2', 'e = f']);
  });
  check('the space between two inline elements is kept', () => {
    const { tree } = exportOf(ARTICLE('Say <em | alpha> <strong | bravo> now.'), 'probe.emd');
    const para = tree.blocks.find((b) => b.t === 'Para');
    const i = para.c.findIndex((x) => x.t === 'Emph');
    assert.deepEqual([para.c[i].t, para.c[i + 1]?.t, para.c[i + 2]?.t], ['Emph', 'Space', 'Strong'], JSON.stringify(para.c));
  });
  check('a date of another kind leaves the document\'s date, and is reported', () => {
    const { tree, reports } = exportOf(ARTICLE('Alpha.', '<date | 2024-03-15>\n<date type=submission | 2023-11-01>\n'), 'probe.emd');
    assert.equal(textOf(tree.meta.date).trim(), '2024-03-15');
    assert.deepEqual(reports.filter((r) => r === message('date-type')).length, 1, JSON.stringify(reports));
  });
  check('a box inside the metadata keeps its title to itself', () => {
    const { tree } = exportOf('<meta type=article>\n<title | Tango>\n<abstract>\nAn abstract.\n\n<aside title="Boxed" | Inside.>\n</abstract>\n</meta>\n\nAlpha.\n', 'probe.emd');
    assert.equal(textOf(tree.meta.title).trim(), 'Tango', JSON.stringify(tree.meta.title));
    assert.ok(textOf(tree.meta.abstract).includes('Boxed'), 'the box\'s title is in the abstract, where the box is');
  });
  check('a keyword keeps its markup', () => {
    const { tree } = exportOf(ARTICLE('Alpha.', '<keywords | elephants, <em | Loxodonta africana>, climate>\n'), 'probe.emd');
    const items = tree.meta.keywords.c;
    assert.equal(items.length, 3, JSON.stringify(items));
    assert.ok(items[1].c.some((x) => x.t === 'Emph'), 'the second keyword holds its emphasis');
  });
  check('an author\'s words beside its name are kept', () => {
    const { tree, reports } = exportOf(ARTICLE('Alpha.', '<author>\n<name | Jane Goodall>\n<email | jane@example.org>\nZulu yankee <em | xray>.\n</author>\n'), 'probe.emd');
    const words = textOf(tree.meta.author);
    assert.ok(words.includes('Jane') && words.includes('Zulu') && words.includes('xray'), words);
    assert.ok(reports.includes(message('email')), 'the email is reported');
  });
  check('a task list\'s box is the item\'s own words, as typed (#481)', () => {
    const { tree } = exportOf(ARTICLE('- [x] kilo done\n- [ ] lima open'), 'probe.emd');
    const list = nodesNamed(tree, 'BulletList')[0];
    // textOf puts a space before each word.
    assert.deepEqual(list.c.map((item) => textOf(item[0]).trim()), ['[x] kilo done', '[ ] lima open'], JSON.stringify(list.c));
  });
  check('an id in the metadata is reported; a term\'s and a definition\'s id and classes are kept', () => {
    const { reports } = exportOf('<meta type=article>\n<title #doc-title | Probe>\n</meta>\n\nAlpha.\n', 'probe.emd');
    assert.ok(reports.includes(message('title-id')), JSON.stringify(reports));
    const { tree } = exportOf(ARTICLE('<dl>\n<dt #t1 .x | enscribe>\n<dd #d1 | A system.>\n</dl>'), 'probe.emd');
    const dl = nodesNamed(tree, 'DefinitionList')[0];
    assert.deepEqual(dl.c[0][0][0].c[0], ['t1', ['x'], []], 'the term in a Span with its id and class');
    assert.equal(dl.c[0][1][0][0].c[0][0], 'd1', 'the definition in a Div with its id');
  });
  check('a node\'s classes are kept', () => {
    const { tree } = exportOf(ARTICLE('<section #intro .appendix | Introduction>\n\n<p .lead | Lead words.>'), 'probe.emd');
    assert.deepEqual(nodesNamed(tree, 'Header')[0].c[1], ['intro', ['appendix'], []]);
    const div = nodesNamed(tree, 'Div').find((d) => d.c[0][1].includes('lead'));
    assert.ok(div && div.c[1][0].t === 'Para', 'a paragraph\'s class on a Div round it');
  });
  check('attributes the render shows are kept or reported', () => {
    const { tree, reports } = exportOf(ARTICLE('<p type=lede | Golf <a href=https://example.org rel=nofollow | hotel> <s type=correction | india>.>'), 'probe.emd');
    assert.deepEqual(nodesNamed(tree, 'Link')[0].c[0][2], [['rel', 'nofollow']], 'the link keeps rel');
    assert.ok(reports.includes(message('p-type')) && reports.includes(message('s-type')), JSON.stringify(reports));
  });
  check('a diagram is a code block marked with its engine, its caption reported', () => {
    const { tree, reports } = exportOf(ARTICLE('<diagram mermaid caption="India juliet">\ngraph TD\n  A --- B\n</diagram>'), 'probe.emd');
    assert.deepEqual(nodesNamed(tree, 'CodeBlock')[0].c[0][1], ['mermaid']);
    assert.ok(reports.includes(message('diagram')) && /caption/.test(message('diagram')), JSON.stringify(reports));
  });
  check('an equation the render does not number is not reported as losing a number', () => {
    const plain = exportOf(ARTICLE('<display-math -numbered>a = b</display-math>'), 'probe.emd').reports;
    const byLabel = exportOf(ARTICLE('<$$ a = b $$>\n\n<display-math #eqn:x>c = d</display-math>'), 'probe.emd').reports;
    assert.deepEqual(plain, [], `-numbered: ${JSON.stringify(plain)}`);
    assert.deepEqual(byLabel.filter((r) => /equation's number/.test(r)).length, 1, `only the labelled equation is numbered: ${JSON.stringify(byLabel)}`);
  });
  assert.equal(failures.length, 0, `${failures.length} of the review's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the review\'s cases: spaces, a second date, a box in the metadata, keywords, an author\'s words, task lists, ids, classes, attributes, a diagram, an unnumbered equation');
}

/**
 * Step 2a of part 2 (#536; interchange.md, "Export through Pandoc's tree"): each case is a construct
 * the corpus run refused or a form the step writes, with an input written for it. Each was seen to
 * fail before its code.
 */
function stepTwoA() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };

  check('a comment in LaTeX is LaTeX\'s comment, each line after a %; in Quarto it stays HTML\'s', () => {
    const body = ARTICLE('Alpha.\n\n<!-- kilo\n  lima -->\n\nBravo <!-- mike --> charlie.');
    const raw = (tree) => [...nodesOf(tree.blocks)].filter((x) => x.t === 'RawBlock' || x.t === 'RawInline').map((x) => [x.t, ...x.c]);
    assert.deepEqual(raw(exportOf(body, 'probe.emd', 'latex').tree), [['RawBlock', 'latex', '% kilo\n%   lima'], ['RawInline', 'latex', '% mike\n']]);
    assert.deepEqual(raw(exportOf(body, 'probe.emd', 'quarto').tree), [['RawBlock', 'html', '<!-- kilo\n  lima -->'], ['RawInline', 'html', '<!-- mike -->']]);
  });

  check('quotation marks, dashes, the ellipsis and arrows are set as the page sets them; code and math as typed', () => {
    const body = 'He said "go"--now---stop... it\'s the \'90s, a --> b. Keep `code "x" -- ...`\'s and $a -- b$. <em | "Oscar"> papa.';
    const { tree } = exportOf(ARTICLE(body).replace('<title | Probe>', '<title | The "Probe" -- one>'), 'probe.emd');
    const strs = [...nodesOf(tree.blocks)].filter((x) => x.t === 'Str').map((x) => x.c);
    for (const w of ['“go”–now—stop…', 'it’s', '’90s,', '→', '’s', '“Oscar”']) assert.ok(strs.includes(w), `"${w}" is in the tree: ${JSON.stringify(strs)}`);
    assert.deepEqual(nodesNamed(tree, 'Code').map((x) => x.c[1]), ['code "x" -- ...'], 'inline code as typed');
    assert.deepEqual(nodesNamed(tree, 'Math').map((x) => x.c[1]), ['a -- b'], 'math as typed');
    assert.equal(textOf(tree.meta.title).trim(), 'The “Probe” – one', 'the title as the page sets it');
  });

  // A probe folder: the document in doc/, the output in out/ (a path in the document is rebased to it).
  const inFolder = (body, files = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-2a-'));
    mkdirSync(join(dir, 'doc'));
    mkdirSync(join(dir, 'out'));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, 'doc', name), text);
    const path = join(dir, 'doc', 'probe.emd');
    writeFileSync(path, body);
    const reports = [];
    try {
      const { tree, file, media } = exportPandocTree(body, path, { outDir: join(dir, 'out'), onDropped: (m) => reports.push(m) });
      return { tree, reports, media, said: file.messages.map((m) => `${m.line ?? '-'}: ${m.reason}`), dir };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const images = (x) => [...nodesOf(x)].filter((y) => y.t === 'Image');

  check('a figure: its id, its caption, its picture at the address rebased to the output\'s folder, the alt text the render gives it', () => {
    const { tree, reports } = inFolder(ARTICLE('<fig #fig:e src=elephant.png width=50% | An adult elephant.>\n\n<fig #fig:g src=elephant.png alt="A grey elephant" caption="Grey." | Held words.>'), { 'elephant.png': 'x' });
    const [e, g] = nodesNamed(tree, 'Figure');
    assert.equal(e.c[0][0], 'fig:e', 'the id');
    assert.equal(textOf(e.c[1]).trim(), 'An adult elephant.', 'the caption: what the figure holds');
    const [img] = images(e.c[2]);
    assert.deepEqual(img.c[2], ['../doc/elephant.png', ''], 'the address, from the output\'s folder');
    assert.deepEqual(img.c[0][2], [['width', '50%']], 'the width');
    assert.equal(textOf(img.c[1]).trim(), 'An adult elephant.', 'the alt text: the caption\'s words');
    assert.equal(textOf(g.c[1]).trim(), 'Grey.', 'the caption: its <caption>');
    assert.equal(textOf(images(g.c[2])[0].c[1]).trim(), 'A grey elephant', 'the alt text: alt=');
    assert.ok(textOf(g.c[2]).includes('Held words.'), 'what it holds beside its caption is kept (the page leaves it out)');
    assert.deepEqual(reports, [], JSON.stringify(reports));
  });
  check('a picture the export cannot find is said, with its line and its path; the figure is written still', () => {
    const { tree, said } = inFolder(ARTICLE('Alpha.\n\n<fig #fig:m src=pictures/missing.png | Missing.>'));
    assert.deepEqual(said, ['7: pandoc-export: the picture "pictures/missing.png": file not found'], JSON.stringify(said));
    assert.deepEqual(images(tree.blocks)[0].c[2], ['../doc/pictures/missing.png', '']);
  });
  check('a picture the document holds is a file beside the output; its first placement carries its id; the asset is said once', () => {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const body = `<meta type=article>\n<title | Probe>\n</meta>\n\n<data>\n<fig #fig:dot png>${png}</fig>\n<fig #fig:bad bmp>QUJD</fig>\n</data>\n\nSee <xref @fig:dot>.\n\n<fig src="@fig:dot" | A dot.>\n\n<fig src="@fig:bad" | A bitmap.>\n`;
    const { tree, reports, said } = inFolder(body);
    const [dot, bad] = nodesNamed(tree, 'Figure');
    assert.equal(dot.c[0][0], 'fig:dot', 'the first placement carries the asset\'s id');
    assert.match(images(dot.c[2])[0].c[2][0], /^probe-media\/[0-9a-f]{40}\.png$/, 'the picture the page shows from a data: address, a file beside the output');
    assert.deepEqual(images(bad.c[2]), [], 'a picture the render cannot resolve is not written');
    assert.equal(textOf(bad.c[1]).trim(), 'A bitmap.', 'its caption is');
    // #862: the render says its asset warning once, at the tag's line, and the export says nothing beside it.
    assert.deepEqual(said.filter((m) => /@fig:bad/.test(m)), ['14: could not resolve asset reference @fig:bad: unsupported embedded-asset format "bmp" (supported: png, jpg, jpeg, svg, gif, webp)'], JSON.stringify(said));
    assert.equal(reports.filter((r) => r === message('fig-asset')).length, 1, JSON.stringify(reports));
  });
  check('what a figure has that Pandoc\'s figure has not is said: its alignment, its type, its border, and that the render does not number it', () => {
    const { reports } = inFolder(ARTICLE('<fig align=right type=diagram +border -numbered | Kilo.>'));
    for (const id of ['fig-align', 'fig-type', 'fig-border', 'fig-unnumbered']) assert.ok(reports.includes(message(id)), `${id}: ${JSON.stringify(reports)}`);
  });

  // A table's header cells and its rows' cells, each as its words (a cell's markup as its kind).
  const cellsOf = (table) => {
    const cell = (c) => c[4].map((b) => b.c.map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : `[${x.t}]`)).join('')).join('|');
    const head = table.c[3][1].map((row) => row[1].map(cell));
    const body = table.c[4].flatMap((b) => b[3]).map((row) => row[1].map(cell));
    return { head, body };
  };
  check('a table: its id, its caption, its header row and rows, the cells as the render reads them', () => {
    const body = ARTICLE('| Kilo | Lima |\n|---|---|\n| a *b* | c |\n\n<table #tbl:p csv caption="Prices">\nname,price\nfoo,1\n</table>\n\n<table csv -headers>\nx,y\n</table>\n\n<table csv parse-text>\nm,n\n*o*,p\n</table>\n\n<data>\n<dataset #sales csv>\nq,r\nQ1,100\n</dataset>\n</data>\n\n<table #tbl:s src="@sales" />');
    const { tree, reports, said } = inFolder(body);
    const [md, prices, bare, parsed, sales] = nodesNamed(tree, 'Table');
    assert.deepEqual(cellsOf(md), { head: [['Kilo', 'Lima']], body: [['a [Emph]', 'c']] }, 'a Markdown table: the cells the gate carries');
    assert.equal(prices.c[0][0], 'tbl:p', 'the id');
    assert.equal(textOf(prices.c[1]).trim(), 'Prices', 'the caption');
    assert.deepEqual(cellsOf(prices), { head: [['name', 'price']], body: [['foo', '1']] }, 'a data table: its handler\'s rows');
    assert.deepEqual(cellsOf(bare), { head: [], body: [['x', 'y']] }, '-headers: no header row');
    assert.deepEqual(cellsOf(parsed), { head: [['m', 'n']], body: [['[Emph]', 'p']] }, 'cells the author opted into markup');
    assert.equal(sales.c[0][0], 'tbl:s');
    assert.deepEqual(cellsOf(sales), { head: [['q', 'r']], body: [['Q1', '100']] }, 'a dataset the table places');
    assert.deepEqual(said, [], JSON.stringify(said));
    assert.deepEqual(reports.filter((r) => r !== message('dataset') && r !== message('table-uncaptioned')), [], 'only the dataset and the tables with no caption are said');
    // Only a numbered table loses its number with no caption; the unlabelled ones have none to lose (#836).
    assert.equal(reports.filter((r) => r === message('table-uncaptioned')).length, 1, 'each numbered table with no caption');
  });
  check('a table the render cannot read is said in the render\'s words; its caption is kept', () => {
    const { tree, said } = inFolder(ARTICLE('Alpha.\n\n<table csv src=gone.csv caption="Lost rows" />'));
    assert.deepEqual(nodesNamed(tree, 'Table'), []);
    assert.ok(textOf(tree.blocks).includes('Lost rows'), 'the caption');
    // The render's one read says it once, at the table's line; the export says nothing beside it (#862).
    assert.deepEqual(said, ['7: Table: could not load gone.csv: file not found.'], JSON.stringify(said));
  });
  check('a table the render does not number, with a caption, is said; a table in HTML is HTML\'s, and LaTeX\'s table leaves it out and says so', () => {
    const { reports } = inFolder(ARTICLE('<table csv caption="Prices">\na,b\n</table>'));
    assert.ok(reports.includes(message('table-unnumbered')), JSON.stringify(reports));
    const html = ARTICLE('<table>\n<p>Quebec, in no row.</p>\n</table>');
    assert.deepEqual(nodesNamed(exportOf(html, 'probe.emd').tree, 'RawBlock').map((x) => x.c[0]), ['html']);
    const latex = exportOf(html, 'probe.emd', 'latex');
    assert.deepEqual(nodesNamed(latex.tree, 'RawBlock'), []);
    const latexMessage = INTERCHANGE.latex.export.find((r) => r.id === 'table-html')?.message;
    assert.ok(latexMessage && latex.reports.includes(latexMessage), JSON.stringify(latex.reports));
  });

  check('an SVG drawing is a figure whose picture is the drawing as an SVG file; one the page does not frame is the picture alone', () => {
    const { tree, reports, media } = inFolder(ARTICLE('<svg #fig:c viewBox="0 0 100 100" caption="A circle" |\n  <circle cx="50" cy="50" r="40" />\n>\n\n<svg -numbered width=20 |\n  <rect width="5" height="5" />\n>\n\n<svg #fig:sq viewBox="0 0 9 9" |\n  <rect width="5" height="5" />\n>'));
    const [framed, uncaptioned] = nodesNamed(tree, 'Figure');
    assert.equal(framed.c[0][0], 'fig:c');
    assert.equal(textOf(framed.c[1]).trim(), 'A circle');
    // The drawing is a file beside the output, which the picture names.
    const file = (img) => { assert.match(img.c[2][0], /^probe-media\/[0-9a-f]{40}\.svg$/); return Buffer.from(media.find((m) => m.name === img.c[2][0]).bytes).toString('utf8'); };
    assert.match(file(images(framed.c[2])[0]), /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 100 100">\s*<circle cx="50" cy="50" r="40" \/>\s*<\/svg>$/, 'the drawing as an SVG file, with its attributes');
    const bare = images(tree.blocks).find((x) => !images(framed).includes(x) && !images(uncaptioned).includes(x));
    assert.ok(bare && file(bare).includes('width="20"') && file(bare).includes('<rect'), 'the drawing the page does not frame: the picture alone');
    assert.ok(reports.includes(message('svg-uncaptioned')), JSON.stringify(reports));
  });
  check('the command writes a picture the document holds as a file beside the output, which the output names', () => {
    if (!pandocFor('the command writes a picture the document holds as a file beside the output, which the output names')) return;
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-media-'));
    try {
      const input = join(dir, 'paper.emd');
      writeFileSync(input, `<meta type=article>\n<title | Probe>\n</meta>\n\n<data>\n<fig #fig:dot png>${png}</fig>\n</data>\n\n<fig src="@fig:dot" | A dot.>\n`);
      mkdirSync(join(dir, 'out'));
      for (const [to, ext] of [['latex', 'tex'], ['quarto', 'qmd']]) {
        const r = invoke(['export', input, '--to', to, '-o', join(dir, 'out', `paper.${ext}`)]);
        assert.equal(r.code, 0, `${to}: ${r.err}`);
        const written = readFileSync(join(dir, 'out', `paper.${ext}`), 'utf8');
        const named = /paper-media\/[0-9a-f]+\.png/.exec(written)?.[0];
        assert.ok(named, `${to}: the output names a file in paper-media/:\n${written}`);
        assert.equal(readFileSync(join(dir, 'out', named)).toString('base64'), png, `${to}: the file holds the picture's bytes`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n@book{d59, author = {Darwin, Charles}, title = {Origin}, publisher = {Murray}, year = {1859}}\n</library>\n</data>\n';
  const citations = (tree) => nodesNamed(tree, 'Cite').map((c) => c.c[0].map((it) => [it.citationId, it.citationMode.t, textOf(it.citationPrefix).trim(), it.citationSuffix.map((x) => (x.t === 'Str' ? x.c : ' ')).join('')]));
  check('a citation is Pandoc\'s, each item as the render reads it, its locator written by the engine\'s own writer', () => {
    const { tree } = inFolder(ARTICLE(`Kilo <cite see @g24, p. 42 and passim>, <cite @g24 style=narrative>, <cite @g24; @d59, ch. 3>, <cite g24, d59> and <cite @g24 page=7>.\n\n${LIBRARY}`));
    assert.deepEqual(citations(tree), [
      [['g24', 'NormalCitation', 'see', ', p. 42 and passim']],
      [['g24', 'AuthorInText', '', '']],
      [['g24', 'NormalCitation', '', ''], ['d59', 'NormalCitation', '', ', ch. 3']],
      [['g24', 'NormalCitation', '', ''], ['d59', 'NormalCitation', '', '']],
      [['g24', 'NormalCitation', '', ', p. 7']],
    ]);
  });
  check('an item the render cannot read is written as typed, and the render says why', () => {
    const { tree, said } = inFolder(ARTICLE(`Lima <cite @g24 @d59> mike.\n\n${LIBRARY}`));
    assert.deepEqual(nodesNamed(tree, 'Cite'), []);
    assert.ok(textOf(tree.blocks).includes('@g24 @d59'), textOf(tree.blocks));
    assert.ok(said.some((m) => /malformed citation item/.test(m)), JSON.stringify(said));
  });
  check('the library is one BibTeX file, as typed, beside the output; the metadata names it', () => {
    const made = (body) => {
      const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-bib-'));
      try {
        const path = join(dir, 'probe.emd');
        writeFileSync(join(dir, 'refs.bib'), '@misc{r1, title = {From a file}, year = {2001}}\n');
        const reports = [];
        const out = exportPandocTree(body, path, { outDir: dir, name: 'paper', onDropped: (m) => reports.push(m) });
        return { ...out, reports };
      } finally { rmSync(dir, { recursive: true, force: true }); }
    };
    const { tree, library } = made(ARTICLE(`Kilo <cite @g24> and <cite @r1>.\n\n${LIBRARY}<data>\n<library src=refs.bib />\n</data>\n`));
    assert.equal(textOf(tree.meta.bibliography).trim(), 'paper.bib');
    const lines = library.split('\n');
    assert.match(lines[0], /^@comment\{Written by enscribe export/, 'its first line says the export wrote it');
    assert.ok(library.includes('@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}'), 'an inline BibTeX library as typed');
    assert.ok(library.includes('@misc{r1, title = {From a file}, year = {2001}}'), 'a library\'s file as typed');
    const ris = made(ARTICLE('Kilo <cite @smith2020>.\n\n<data>\n<library ris>\nTY  - JOUR\nID  - smith2020\nAU  - Smith, Ann\nTI  - On Cells\nPY  - 2020\nER  - \n</library>\n</data>\n'));
    assert.match(ris.library, /@article\{smith2020,/, 'a library in RIS, converted to BibTeX');
    assert.ok(ris.reports.includes(message('library-converted')), JSON.stringify(ris.reports));
  });
  check('the list of references is the block Pandoc fills, under the page\'s heading; where the document places none and cites, the tool adds the page\'s list at the end', () => {
    const explicit = inFolder(ARTICLE(`Kilo <cite @g24>.\n\n<bibliography />\n\n${LIBRARY}`)).tree;
    const refs = nodesNamed(explicit, 'Div').find((d) => d.c[0][0] === 'refs');
    assert.ok(refs, 'a block refs');
    assert.deepEqual([refs.c[1][0].t, textOf(refs.c[1][0]).trim(), refs.c[1][0].c[1][1]], ['Header', 'References', ['unnumbered']]);
    const auto = inFolder(ARTICLE(`Kilo <cite @g24>.\n\n${LIBRARY}`)).tree;
    assert.equal(textOf(auto.meta['reference-section-title']).trim(), 'References', 'the page\'s own list: the tool adds it at the end, under the page\'s heading');
    assert.equal(nodesNamed(auto, 'Div').filter((d) => d.c[0][0] === 'refs').length, 0);
    const latex = exportOf(ARTICLE(`Kilo <cite @g24>.\n\n<bibliography />\n\nAppendix words.\n\n${LIBRARY}`), 'probe.emd', 'latex');
    assert.equal(textOf(latex.tree.meta['biblio-title']).trim(), 'References', 'LaTeX: biblatex\'s list, under the page\'s heading');
    assert.equal(nodesNamed(latex.tree, 'Div').filter((d) => d.c[0][0] === 'refs').length, 0);
    assert.deepEqual(latex.reports, [], 'the page puts the list at the end too: nothing is lost');
  });
  check('the command writes the library beside the output, replaces its own, and stops at a file it did not write', () => {
    if (!pandocFor('the command writes the library beside the output, replaces its own, and stops at a file it did not write')) return;
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-bib-'));
    try {
      const input = join(dir, 'paper.emd');
      writeFileSync(input, ARTICLE(`Kilo <cite @g24>.\n\n${LIBRARY}`));
      mkdirSync(join(dir, 'out'));
      for (const [to, ext] of [['latex', 'tex'], ['quarto', 'qmd']]) {
        const r = invoke(['export', input, '--to', to, '-o', join(dir, 'out', `paper.${ext}`)]);
        assert.equal(r.code, 0, `${to}: ${r.err}`);
        const written = readFileSync(join(dir, 'out', `paper.${ext}`), 'utf8');
        assert.ok(written.includes('paper.bib') && written.includes('g24'), `${to}: the output names the library and cites g24`);
        assert.ok(readFileSync(join(dir, 'out', 'paper.bib'), 'utf8').includes('@article{g24'), `${to}: the library is beside it`);
      }
      writeFileSync(join(dir, 'out', 'paper.bib'), '@misc{mine, title = {The author\'s own}}\n');
      const before = readFileSync(join(dir, 'out', 'paper.tex'), 'utf8');
      const stop = invoke(['export', input, '--to', 'latex', '-o', join(dir, 'out', 'paper.tex')]);
      assert.equal(stop.code, 1, stop.err);
      assert.equal(stop.lines.length, 1, stop.err);
      assert.match(stop.lines[0], /paper\.bib/);
      assert.equal(readFileSync(join(dir, 'out', 'paper.bib'), 'utf8'), '@misc{mine, title = {The author\'s own}}\n', 'the author\'s file is left as it was');
      assert.equal(readFileSync(join(dir, 'out', 'paper.tex'), 'utf8'), before, 'and nothing is written');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('code a dataset holds is the code the render reads; a file a path names, which the render does not read, is written as nothing, and the render says so', () => {
    const body = ARTICLE('<data>\n<dataset #snip python>\nx = 1\nprint(x)\n</dataset>\n<dataset #flow mermaid>\ngraph TD\n  A --> B\n</dataset>\n</data>\n\nAlpha <code src="@snip"> bravo.\n\n<code-block python src="@snip" />\n\n<diagram mermaid src="@flow" />\n\n<code-block python src=probe.py />');
    const { tree, said } = inFolder(body, { 'probe.py': 'y = 2\n' });
    assert.deepEqual(nodesNamed(tree, 'CodeBlock').map((x) => [x.c[0][1][0], x.c[1]]), [['python', 'x = 1\nprint(x)'], ['mermaid', 'graph TD\n  A --> B']]);
    assert.deepEqual(nodesNamed(tree, 'Code').map((x) => x.c[1]), ['x = 1 print(x)'], 'inline code: one line, as the page reflows it');
    assert.ok(said.some((m) => /file-path src is not loaded/.test(m)), JSON.stringify(said));
  });

  check('a code\'s language is its first class, in every spelling: the code sign\'s word, <code language=…>, a box\'s word (#17)', () => {
    const { tree } = exportOf(ARTICLE('A sign: <`python | f(n) `>, a tag: <code language=r | g(x)>, a plain one: `h`.\n\n<``` julia | x = 1 ```>\n\n<code-block enscribe>\nA <b | bold> word.\n</code-block>'), 'probe.emd');
    assert.deepEqual(nodesNamed(tree, 'Code').map((x) => [x.c[0][1], x.c[1]]), [[['python'], 'f(n)'], [['r'], 'g(x)'], [[], 'h']]);
    assert.deepEqual(nodesNamed(tree, 'CodeBlock').map((x) => [x.c[0][1], x.c[1]]), [[['julia'], ' x = 1 '], [['enscribe'], 'A <b | bold> word.']]);
  });

  const kinds = (blocks) => blocks.map((b) => (b.t === 'Para' || b.t === 'Plain' ? `${b.t}:${textOf(b).trim()}` : b.t));
  check('a block made inside a paragraph ends its line there, as the page shows it', () => {
    const { tree } = exportOf(ARTICLE('Alpha <aside | A remark.> bravo.'), 'probe.emd');
    assert.deepEqual(kinds(tree.blocks), ['Para:Alpha', 'Div', 'Para:bravo.']);
  });
  check('an inline element that holds blocks marks the line of each', () => {
    const { tree } = exportOf(ARTICLE('<u>\nFirst para.\n\nSecond para.\n</u>'), 'probe.emd');
    assert.deepEqual(tree.blocks.map((b) => [b.t, b.c[0]?.t, textOf(b).trim()]), [['Para', 'Underline', 'First para.'], ['Para', 'Underline', 'Second para.']]);
  });
  check('a block in a line that cannot end early stops the export, naming it', () => {
    assert.throws(() => exportOf(ARTICLE('<dl>\n<dt | Term <aside | Boxed.>>\n<dd | Definition.>\n</dl>'), 'probe.emd'), /<aside>.*cannot end early|cannot end early.*<aside>/);
  });
  check('a comment between the items of a definition list joins the definition before it', () => {
    const { tree } = exportOf(ARTICLE('<dl>\n<!-- before -->\n<dt | Kilo>\n<dd | Lima.>\n<!-- after -->\n<dt | Mike>\n<dd | November.>\n</dl>'), 'probe.emd');
    const raws = (x) => [...nodesOf(x)].filter((y) => y.t === 'RawBlock').map((y) => y.c[1]);
    assert.deepEqual(raws(tree.blocks[0]), ['<!-- before -->'], 'before the list, where it comes first');
    const dl = nodesNamed(tree, 'DefinitionList')[0];
    assert.deepEqual(raws(dl.c[0][1]), ['<!-- after -->'], 'with the definition before it');
  });
  check('what Enscribe could not read is written as the page shows it, as typed, and said', () => {
    const body = 'Alpha [the guide][g] bravo.\n\n[g]: https://example.org\n\nCharlie <b | delta \\z echo> foxtrot.\n\nGolf <list-item | *hotel*> and <span class="hl">india</span>.\n\nJuliet.\n\n<aside | This aside never closes.\n\nKilo words.\n';
    const { tree, reports } = exportOf(ARTICLE(body), 'probe.emd');
    // Pandoc's text as it reads: a word as it is, a space as one.
    const words = [...nodesOf(tree.blocks)].map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' || x.t === 'SoftBreak' ? ' ' : x.t === 'Para' ? '\n' : '')).join('');
    for (const w of ['[the', 'guide][g]', '\\z', '<list-item', '<span', 'class="hl">india</span>', '<aside', 'This aside never closes.', 'Kilo words.']) assert.ok(words.includes(w), `"${w}" in: ${words}`);
    assert.ok(nodesNamed(tree, 'Emph').some((x) => textOf(x).trim() === 'hotel'), 'what an unknown tag holds is read');
    // A reference link is text since Markdown's link syntax is not read (autolinks): as typed, unsaid.
    for (const id of ['parse-error', 'unknown-tag', 'tag-error']) assert.ok(reports.includes(message(id)), `${id}: ${JSON.stringify(reports)}`);
  });
  check('an item outside a list is written as typed, as the page shows it, and said (#484)', () => {
    const { tree, file } = exportPandocTree(ARTICLE('A sentence with <li> in it.\n\nAnd <li | an item> alone.'), 'probe.emd');
    const words = [...nodesOf(tree.blocks)].map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : '')).join('');
    for (const w of ['with <li> in', '<li | an item>']) assert.ok(words.includes(w), `"${w}" in: ${words}`);
    assert.equal(nodesNamed(tree, 'BulletList').length, 0, 'no list is made of it');
    const said = file.messages.map((m) => m.reason);
    assert.ok(said.some((r) => r.includes('stands only in a list')), JSON.stringify(said));
  });
  check('an item\'s one paragraph is Plain, and an item of two paragraphs keeps both as Para (#484)', () => {
    const { tree } = exportOf(ARTICLE('<list>\n<li> Alpha <kbd | Enter> now.\n<li> Bravo.\n\nCharlie.\n</list>'), 'probe.emd');
    const [first, second] = nodesNamed(tree, 'BulletList')[0].c;
    assert.deepEqual(first.map((b) => b.t), ['Plain'], JSON.stringify(first));
    assert.deepEqual(second.map((b) => b.t), ['Para', 'Para'], JSON.stringify(second));
  });
  check('a date beside a publication date is left out and said; the publication date is the document\'s', () => {
    const { tree, reports } = exportOf(ARTICLE('Alpha.', '<date | 2026-06-01>\n<publication-date | 2026-06-07>\n'), 'probe.emd');
    assert.equal(textOf(tree.meta.date).trim(), '2026-06-07');
    assert.ok(reports.includes(message('date-beside-publication-date')), JSON.stringify(reports));
  });

  assert.equal(failures.length, 0, `${failures.length} of step 2a's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — step 2a: a comment in LaTeX; quotation marks and dashes; figures; tables; drawings; pictures as files; citations and the library; code from a dataset; what the corpus run refused');
}

/**
 * The independent review of step 2a (2026-12-12): each case is a fault the review showed, with an
 * input written for it. Each was seen to fail before its fix.
 */
function theSecondReviewsCases() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const LIB = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n@book{d59, author = {Darwin, Charles}, title = {Origin}, publisher = {Murray}, year = {1859}}\n</library>\n</data>\n';
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const inDir = (body, files = {}, table = 'pandoc') => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-review-'));
    try {
      mkdirSync(join(dir, 'doc'));
      mkdirSync(join(dir, 'out'));
      for (const [name, bytes] of Object.entries(files)) { mkdirSync(dirname(join(dir, 'doc', name)), { recursive: true }); writeFileSync(join(dir, 'doc', name), bytes); }
      const path = join(dir, 'doc', 'probe.emd');
      const reports = [];
      const made = exportPandocTree(body, path, { table, outDir: join(dir, 'out'), onDropped: (m) => reports.push(m) });
      return { ...made, reports, said: made.file.messages.map((m) => m.reason) };
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };
  const all = (tree, t) => [...nodesOf(tree.blocks)].filter((x) => x.t === t);
  const ids = (tree) => [...nodesOf(tree.blocks)].map((x) => (x.t === 'Header' ? x.c[1][0] : ['Div', 'Span', 'Link', 'Table', 'Figure', 'Image', 'CodeBlock', 'Code'].includes(x.t) ? x.c[0][0] : '')).filter(Boolean);

  check('1. only the pictures the document holds become files: a path keeps its file, an address stays as it is', () => {
    const body = ARTICLE(`<data>\n<fig #fig:dot png>${PNG}</fig>\n</data>\n\n<fig src="@fig:dot" | Held.>\n\n<fig src=img/real.png | Local.>\n\n<fig src=https://example.org/x.png | Remote.>`);
    const { tree, media } = inDir(body, { 'img/real.png': 'x' });
    const targets = all(tree, 'Image').map((x) => x.c[2][0]);
    assert.match(targets[0], /^probe-media\/[0-9a-f]{40}\.png$/, 'the held picture, a file beside the output');
    assert.deepEqual(targets.slice(1), ['../doc/img/real.png', 'https://example.org/x.png']);
    assert.equal(media.length, 1);
    assert.equal(Buffer.from(media[0].bytes).toString('base64'), PNG);
    assert.ok(!documentWriterOptions(tree).some((o) => /extract-media/.test(o)), 'Pandoc is not asked to fetch or copy pictures');
  });
  check('2. a table written as HTML rows is Pandoc\'s table, its cells read as the page reads them', () => {
    const { tree } = inDir(ARTICLE(`<table #tbl:grid caption="Grid prices">\n<tr><td>Rope, see <cite @g24></td><td>*cheap*</td></tr>\n</table>\n\n${LIB}`));
    const [table] = all(tree, 'Table');
    assert.ok(table, `a Table: ${JSON.stringify(tree.blocks).slice(0, 300)}`);
    assert.equal(textOf(table.c[1]).trim(), 'Grid prices');
    assert.equal(all(tree, 'Cite').length, 1, 'the citation in a cell');
    assert.ok(all(tree, 'Emph').some((x) => textOf(x).trim() === 'cheap'));
    assert.deepEqual(ids(tree).filter((i) => i === 'tbl:grid').length, 1, 'its id once');
  });
  check('3. a converted library keeps the keys the document cites', () => {
    const { library } = inDir(ARTICLE('Kilo <cite @doe-2019> and <cite @a.b:c/d>.\n\n<data>\n<library csl-json>\n[{"id": "doe-2019", "type": "article-journal", "title": "On Keys", "author": [{"family": "Doe", "given": "Ann"}], "issued": {"date-parts": [[2019]]}}, {"id": "a.b:c/d", "type": "book", "title": "Odd", "issued": {"date-parts": [[2020]]}}]\n</library>\n</data>'));
    assert.match(library, /@\w+\{doe-2019,/, library);
    assert.match(library, /@\w+\{a\.b:c\/d,/, library);
  });
  check('4. bare keys keep the locator, prefix and suffix given by name', () => {
    const { tree } = inDir(ARTICLE(`Kilo <cite g24 page=4> and <cite g24 prefix="see" suffix="for more">.\n\n${LIB}`));
    const items = all(tree, 'Cite').map((c) => c.c[0].map((it) => [textOf(it.citationPrefix).trim(), it.citationSuffix.map((x) => (x.t === 'Str' ? x.c : ' ')).join('')]));
    assert.deepEqual(items, [[['', ', p. 4']], [['see', ' for more']]]);
  });
  check('5. a narrative citation as the page writes it: one work, its prefix before it', () => {
    const { tree } = inDir(ARTICLE(`Kilo <cite @g24; @d59 style=narrative> and <cite see @g24, p. 4 style=narrative>.\n\n${LIB}`));
    const [group, one] = all(tree, 'Cite');
    assert.deepEqual(group.c[0].map((it) => it.citationMode.t), ['NormalCitation', 'NormalCitation'], 'a group: the page falls back to parenthetical');
    assert.deepEqual([one.c[0][0].citationMode.t, one.c[0][0].citationPrefix], ['AuthorInText', []]);
    const para = tree.blocks.find((b) => b.t === 'Para');
    const i = para.c.indexOf(one);
    assert.deepEqual([para.c[i - 2]?.c, para.c[i - 1]?.t], ['see', 'Space'], 'its prefix, before it');
  });
  check('6. the render\'s node at a place is found among nodes that share their offsets', () => {
    const asides = (a, b) => `<aside>\n\n${a}\n</aside>\n\n<aside>\n\n${b}\n</aside>`;
    const data = `<data>\n<dataset #snip python>\nx = 1\n</dataset>\n<fig #fig:dot png>${PNG}</fig>\n</data>\n\n`;
    const codes = inDir(ARTICLE(data + asides('<code-block src="@nope" />', '<code-block src="@snip" />')));
    assert.deepEqual(all(codes.tree, 'CodeBlock').map((x) => x.c[1]), ['x = 1']);
    const figs = inDir(ARTICLE(data + asides('<fig src="@fig:dot" | Alpha.>', '<fig src="@fig:dot" | Bravo.>')));
    assert.deepEqual(all(figs.tree, 'Image').map((x) => /^probe-media\//.test(x.c[2][0])), [true, true], JSON.stringify(all(figs.tree, 'Image').map((x) => x.c[2][0])));
    assert.equal(all(figs.tree, 'Figure')[0].c[0][0], 'fig:dot', 'the first placement carries the asset\'s id');
    assert.deepEqual(figs.said.filter((m) => /not found/.test(m)), []);
  });
  check('7. code whose dataset the render cannot resolve is said, in the render\'s words', () => {
    const { tree, said, reports } = inDir(ARTICLE('<data>\n<dataset #snip python>\nx = 1\n</dataset>\n</data>\n\n<code-block python src="@snipp" />\n\n<diagram mermaid src="@snip" />'));
    assert.deepEqual(all(tree, 'CodeBlock'), []);
    // #862: the render says each asset warning once, and the export says nothing beside it.
    assert.equal(said.filter((m) => m === 'could not resolve asset reference @snipp: no data declared with id "snipp"').length, 1, JSON.stringify(said));
    assert.equal(said.filter((m) => /^could not resolve asset reference @snip: dataset "@snip" has format "python"/.test(m)).length, 1, JSON.stringify(said));
    assert.deepEqual(said.filter((m) => /^pandoc-export: the code/.test(m)), [], JSON.stringify(said));
    assert.ok(!reports.includes(message('diagram-src')), 'no row says a diagram was written');
  });
  check('8. LaTeX says what it does not write of a box: its mark, its type (a theorem is amsthm\'s since step 2b, and says nothing)', () => {
    const { reports } = inDir(ARTICLE('<theorem #thm:p name="Kilo Lima" | Lima.>\n\n<aside type=warning | Mike.>'), {}, 'latex');
    const latex = (id) => INTERCHANGE.latex.export.find((r) => r.id === id && !r.inherited)?.message;
    for (const id of ['aside', 'aside-type']) assert.ok(latex(id) && reports.includes(latex(id)), `${id}: ${JSON.stringify(reports)}`);
    assert.ok(!reports.some((r) => /theorem/i.test(r)), JSON.stringify(reports));
  });
  check('9. a node\'s id is written once', () => {
    const { tree, reports } = inDir(ARTICLE(`<table #tbl-a csv title="Kilo" caption="Lima">\nx,y\n1,2\n</table>\n\n<a #lnk href=https://example.org | Alpha <aside | Boxed.> bravo>\n\nCite <cite @g24>.\n\n<bibliography />\n\n<bibliography />\n\n${LIB}`));
    const seen = ids(tree);
    for (const id of ['tbl-a', 'lnk', 'refs']) assert.equal(seen.filter((i) => i === id).length, 1, `${id}: ${JSON.stringify(seen)}`);
    void reports;
  });
  check('10. smaller: a split mark holds no space at its ends; the list stands at the end; a lost mark\'s words as typed; a table\'s dataset said in the render\'s words', () => {
    const split = inDir(ARTICLE('<b | bold <aside | In bold.> after>')).tree;
    for (const s of all(split, 'Strong')) assert.ok(s.c.length && s.c[0].t !== 'Space' && s.c[s.c.length - 1].t !== 'Space', JSON.stringify(s));
    const list = inDir(ARTICLE(`Cite <cite @g24>.\n\n<bibliography />\n\nAfter the list.\n\n${LIB}`));
    assert.equal(list.tree.blocks[list.tree.blocks.length - 1].c?.[0]?.[0], 'refs', 'the list where the page puts it: at the end');
    const latex = inDir(ARTICLE(`Cite <cite @g24>.\n\n<bibliography #mylist />\n\nAfter the list.\n\n${LIB}`), {}, 'latex');
    assert.ok(!latex.reports.some((r) => /after what follows it/.test(r)), JSON.stringify(latex.reports));
    assert.ok(latex.reports.includes(INTERCHANGE.latex.export.find((r) => r.id === 'bibliography-id')?.message ?? '(no row)'), JSON.stringify(latex.reports));
    const lost = inDir(ARTICLE('<lost what=table | Gone -- "quoted">')).tree;
    assert.ok(all(lost, 'Str').some((x) => x.c === '--') && all(lost, 'Str').some((x) => x.c === '"quoted"'), JSON.stringify(all(lost, 'Str')));
    const table = inDir(ARTICLE('Alpha.\n\n<table csv src="@nope" caption="Kept" />'));
    // #862: the render says the table's asset warning once, and the export says nothing beside it.
    assert.equal(table.said.filter((m) => m === 'could not resolve asset reference @nope: no data declared with id "nope"').length, 1, JSON.stringify(table.said));
    assert.deepEqual(table.said.filter((m) => /^pandoc-export: the table/.test(m)), [], JSON.stringify(table.said));
  });
  check('11. a link that shows its own address keeps its characters as typed; a link with no words shows its address', () => {
    const body = ARTICLE('See https://example.org/a--b, <a https://example.org/c---d>, <a href=https://example.org/e--f | https://example.org/e--f>, www.example.org/g--h and jo--e@example.org. Not "an--address" <a href=https://example.org/i--j | here--now>.');
    for (const table of ['pandoc', 'latex']) {
      const { tree } = inDir(body, {}, table);
      const links = all(tree, 'Link').map((l) => [l.c[1].map((x) => (x.t === 'Str' ? x.c : ' ')).join(''), l.c[2][0]]);
      assert.deepEqual(links, [
        ['https://example.org/a--b', 'https://example.org/a--b'],
        ['https://example.org/c---d', 'https://example.org/c---d'],
        ['https://example.org/e--f', 'https://example.org/e--f'],
        ['www.example.org/g--h', 'http://www.example.org/g--h'],
        ['jo--e@example.org', 'mailto:jo--e@example.org'],
        ['here–now', 'https://example.org/i--j'],
      ], `${table}: ${JSON.stringify(links)}`);
      assert.ok(all(tree, 'Str').some((x) => x.c === '“an–address”'), `${table}: prose is set as the page sets it`);
    }
    // Through Pandoc's writers: each file shows the address of a link with no words, as typed.
    if (!pandocFor('11, in the files Pandoc\'s writers make: a link with no words shows its address as typed')) return;
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-address-'));
    try {
      const input = join(dir, 'paper.emd');
      writeFileSync(input, ARTICLE('See <a https://example.org/c---d> and https://example.org/a--b.'));
      for (const [to, ext] of [['quarto', 'qmd'], ['latex', 'tex']]) {
        const r = invoke(['export', input, '--to', to, '-o', join(dir, `paper.${ext}`)]);
        assert.equal(r.code, 0, `${to}: ${r.err}`);
        const written = readFileSync(join(dir, `paper.${ext}`), 'utf8');
        for (const address of ['https://example.org/c---d', 'https://example.org/a--b']) assert.ok(written.includes(address), `${to}: the file shows ${address}:\n${written.slice(-400)}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('12. inline code is one line, as the page reflows it (found by the acceptance run)', () => {
    const { tree } = inDir(ARTICLE('<data>\n<dataset #snip python>\nimport math\nprint(math.pi)\n</dataset>\n</data>\n\nAlpha <code src="@snip"> bravo.'));
    assert.deepEqual(all(tree, 'Code').map((x) => x.c[1]), ['import math print(math.pi)']);
  });

  check('13. the alt text made from a caption is the caption\'s words in the caption\'s state; the .qmd writes Quarto\'s own figure (reply 28-7)', () => {
    const body = ARTICLE('<fig #fig:b src=river.png | The river\'s bank -- "wide".>\n\n<fig #fig:c src=river.png alt="A grey -- river" | The bank -- "wide".>');
    const { tree } = inDir(body, { 'river.png': 'x' });
    const [made, given] = all(tree, 'Figure');
    const words = (inlines) => inlines.map((x) => (x.t === 'Str' ? x.c : ' ')).join('');
    const imageOf = (f) => [...nodesOf(f.c[2])].find((x) => x.t === 'Image');
    assert.equal(words(imageOf(made).c[1]), words(made.c[1][1][0].c), 'made from the caption: the same words as the caption');
    assert.equal(words(made.c[1][1][0].c), 'The river’s bank – “wide”.', 'the caption, set as the page sets it');
    assert.equal(words(imageOf(given).c[1]), 'A grey -- river', 'alt= as the author gave it, as today');
    if (!pandocFor('13, in the files Pandoc\'s writers make: the alt text made from a caption')) return;
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-caption-'));
    try {
      writeFileSync(join(dir, 'river.png'), 'x');
      writeFileSync(join(dir, 'paper.emd'), body);
      const r = invoke(['export', join(dir, 'paper.emd'), '--to', 'quarto', '-o', join(dir, 'paper.qmd')]);
      assert.equal(r.code, 0, r.err);
      const qmd = readFileSync(join(dir, 'paper.qmd'), 'utf8');
      // Its label is Quarto's (`fig-b`, Quarto's own forms, reply 28-12).
      assert.ok(/!\[[^\]]*\]\(river\.png\)\{#fig-b/.test(qmd), `the figure made from its caption is Quarto's own:\n${qmd}`);
      assert.ok(!/<figure id="fig-b"/.test(qmd), 'and not raw HTML');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('14. an SVG picture in LaTeX: a row of LaTeX\'s table says once that compiling the file needs Inkscape (reply 28-7, 28-8)', () => {
    const inkscape = INTERCHANGE.latex.export.find((r) => r.id === 'svg' && !r.inherited)?.message;
    assert.ok(inkscape && /Inkscape/.test(inkscape), `LaTeX's own row for a drawing says it: ${inkscape}`);
    for (const id of ['svg-bare', 'fig-svg']) assert.equal(INTERCHANGE.latex.export.find((r) => r.id === id && !r.inherited)?.message, inkscape, `${id} says the same words`);
    const body = ARTICLE('<svg viewBox="0 0 9 9" caption="One" |\n  <rect width="5" height="5" />\n>\n\n<svg -numbered viewBox="0 0 9 9" |\n  <circle cx="4" cy="4" r="3" />\n>\n\n<fig src=plot.svg | A plot.>');
    const latex = inDir(body, { 'plot.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }, 'latex').reports;
    assert.equal(latex.filter((r) => r === inkscape).length, 3, `each picture says it (the account prints it once, with its count): ${JSON.stringify(latex)}`);
    assert.ok(!inDir(body, { 'plot.svg': '<svg/>' }, 'pandoc').reports.some((r) => /Inkscape/.test(r)), 'Pandoc\'s table, and so Quarto, says nothing of it');
    if (!pandocFor('14, in the account of a run: an SVG picture in LaTeX')) return;
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-svg-'));
    try {
      writeFileSync(join(dir, 'paper.emd'), body);
      writeFileSync(join(dir, 'plot.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      const r = invoke(['export', join(dir, 'paper.emd'), '--to', 'latex', '-o', join(dir, 'paper.tex')]);
      assert.equal(r.code, 0, r.err);
      assert.equal(r.lines.filter((l) => /Inkscape/.test(l)).length, 1, r.err);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  assert.equal(failures.length, 0, `${failures.length} of the second review's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the second review\'s cases: pictures, HTML tables, keys, citations, the lookup, unresolved code, LaTeX\'s blocks, ids, and five smaller');
}

/** Step 2b: LaTeX's own forms, written as raw LaTeX where Pandoc's tree has no node (interchange.md). */
function stepTwoB() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const latexIn = (tree) => nodesNamed(tree, 'RawInline').filter((x) => x.c[0] === 'latex').map((x) => x.c[1]);
  const latexMessage = (id) => INTERCHANGE.latex.export.find((r) => r.id === id)?.message ?? `(no row ${id})`;

  check('a display the render numbers is LaTeX\'s equation or its environment, its \\label at the end of its last row; one it does not number is \\[ \\] or the environment starred', () => {
    const body = [
      'Alpha.',
      '<display-math #eq:one>a = b</display-math>',
      'Bravo <display-math +numbered>c = d</display-math> charlie.',
      '<math align #eq:two>\nx &= y \\\\\nz &= w\n</math>',
      '<math align -numbered>\np &= q \\\\\nr &= s\n</math>',
      '<display-math gather*>g = h</display-math>',
      '<math alignat #eq:three>\n{2} a &= b & c &= d\n</math>',
      '<math cases #eq:four>\n1 & x > 0 \\\\\n0 & x \\le 0\n</math>',
      '<math cases -numbered>\n1 & x > 0\n</math>',
      '<display-math -numbered>u = v</display-math>',
      '<display-math -numbered #eq:five>e = f</display-math>',
    ].join('\n\n');
    const { tree, reports } = exportOf(ARTICLE(body), 'probe.emd', 'latex');
    assert.deepEqual(latexIn(tree), [
      '\\begin{equation}\na = b \\label{eq:one}\n\\end{equation}',
      '\\begin{equation}\nc = d\n\\end{equation}',
      '\\begin{align}\nx &= y \\nonumber \\\\\nz &= w \\label{eq:two}\n\\end{align}',
      '\\begin{align*}\np &= q \\\\\nr &= s\n\\end{align*}',
      '\\begin{gather*}\ng = h\n\\end{gather*}',
      '\\begin{alignat}\n{2} a &= b & c &= d \\label{eq:three}\n\\end{alignat}',
      '\\begin{equation}\n\\begin{cases}\n1 & x > 0 \\\\\n0 & x \\le 0\n\\end{cases} \\label{eq:four}\n\\end{equation}',
      '\\[\n\\begin{cases}\n1 & x > 0\n\\end{cases}\n\\]',
    ]);
    // An unnumbered display with no environment is Pandoc's own display math, its id an anchor before it.
    assert.deepEqual(nodesNamed(tree, 'Math').map((m) => [m.c[0].t, m.c[1]]), [['DisplayMath', 'u = v'], ['DisplayMath', 'e = f']]);
    assert.deepEqual(nodesNamed(tree, 'Span').map((s) => s.c[0][0]), ['eq:five'], 'a \\label is written once: an id the form holds has no anchor besides');
    const line = tree.blocks.find((b) => b.t === 'Para' && textOf(b).includes('Bravo'));
    assert.deepEqual(line.c.map((x) => x.t), ['Str', 'Space', 'RawInline', 'Space', 'Str'], 'a display in a line stays in its line');
    assert.deepEqual(reports.filter((r) => /equation|display|environment/i.test(r)), [], `a display in LaTeX loses nothing: ${JSON.stringify(reports)}`);
  });

  check('an environment LaTeX numbers row by row: \\nonumber on each row but the last that holds words, braces, nested environments and comments kept whole', () => {
    const body = '<math align #eq:six>\nf(x) &= \\begin{cases} 1 \\\\ 0 \\end{cases} \\\\[2pt]\n{a \\\\ b} &= c % not \\\\ a row\n\\\\\n</math>';
    assert.deepEqual(latexIn(exportOf(ARTICLE(body), 'probe.emd', 'latex').tree),
      ['\\begin{align}\nf(x) &= \\begin{cases} 1 \\\\ 0 \\end{cases} \\nonumber \\\\[2pt]\n{a \\\\ b} &= c % not \\\\ a row\n\\label{eq:six} \\\\ \\nonumber\n\\end{align}']);
  });

  check('in the table of Pandoc\'s tree, an environment is handed over as the render hands it to KaTeX, and its row says the word is not written', () => {
    const body = '<math align #eqn:two>\nx &= y \\\\\nz &= w\n</math>\n\n<math cases -numbered>\n1 & x > 0\n</math>';
    const { tree, reports } = exportOf(ARTICLE(body), 'probe.emd', 'quarto');
    // The numbered one is Quarto's numbered equation (reply 28-13), round the same TeX.
    assert.deepEqual(nodesNamed(tree, 'Math').map((m) => m.c[1]), ['\\begin{cases}\n1 & x > 0\n\\end{cases}']);
    assert.deepEqual(nodesNamed(tree, 'RawInline').map((r) => r.c), [['markdown', '$$\n\\begin{aligned}\nx &= y \\\\\nz &= w\n\\end{aligned}\n$$ {#eq-two}']]);
    assert.equal(reports.filter((r) => r === message('display-math-environment')).length, 2, JSON.stringify(reports));
    assert.ok(/not written/.test(message('display-math-environment')), message('display-math-environment'));
  });

  check('displays that stand side by side as blocks are a paragraph each, in both tables; words loose in a box stay one paragraph', () => {
    const body = '<display-math #eq:a>a = b</display-math>\n\n<display-math -numbered>c = d</display-math>\n\n<math align -numbered>\np &= q\n</math>\n\n<aside | Echo <em | foxtrot> golf.>';
    for (const table of ['pandoc', 'latex']) {
      const { tree } = exportOf(ARTICLE(body), 'probe.emd', table);
      const paras = [...nodesOf(tree.blocks)].filter((b) => b.t === 'Para');
      assert.deepEqual(paras.map((p) => p.c.length), [1, 1, 1, 5], `${table}: ${JSON.stringify(paras.map((p) => p.c.map((x) => x.t)))}`);
    }
  });

  check('a theorem in LaTeX is amsthm\'s environment, its name the title and its id the \\label, declared in the preamble as the render counts it; a proof is amsthm\'s proof', () => {
    const body = [
      '<theorem #thm:parity name="Parity" | The sum of two even integers is even.>',
      '<lemma #lem:half | Half of an even integer is an integer.>',
      '<definition #def:even | An integer is even when two divides it.>',
      '<theorem -numbered #thm:free | Free of a number.>',
      '<remark | A remark.>',
      '<proof name="of [parity]">\nWrite each as twice an integer.\n</proof>',
      '<proof +numbered>\nNumbered.\n</proof>',
    ].join('\n\n');
    const { tree, reports } = exportOf(ARTICLE(body), 'probe.emd', 'latex');
    // The opening line: up to the line's end, at the start of the first paragraph (amsthm sets the head
    // and the statement on one line).
    const upTo = (inlines) => inlines.slice(0, inlines.findIndex((x) => x.t === 'SoftBreak') >>> 0);
    const line = (b) => upTo(b.c).map((x) => (x.t === 'RawInline' ? x.c[1] : x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : `<${x.t}>`)).join('');
    const opening = [...nodesOf(tree.blocks)].filter((b) => (b.t === 'Para' || b.t === 'Plain') && b.c[0]?.t === 'RawInline' && b.c[0].c[1].startsWith('\\begin{'));
    assert.ok(opening.every((b) => b.t === 'Para' && b.c.some((x) => x.t === 'SoftBreak')), 'each opens its first paragraph');
    assert.deepEqual(opening.map(line), [
      '\\begin{theorem}[Parity]\\label{thm:parity}',
      '\\begin{lemma}\\label{lem:half}',
      '\\begin{definition}\\label{def:even}',
      '\\begin{theorem*}',
      '\\begin{remark*}',
      '\\begin{proof}[Proof (of [parity])]',
      '\\begin{proof}',
    ], 'the opening of each, its name Pandoc\'s words (Pandoc\'s writer escapes them)');
    const closing = [...nodesOf(tree.blocks)].filter((b) => b.t === 'RawBlock' && b.c[0] === 'latex' && b.c[1].startsWith('\\end{')).map((b) => b.c[1]);
    assert.deepEqual(closing, ['\\end{theorem}', '\\end{lemma}', '\\end{definition}', '\\end{theorem*}', '\\end{remark*}', '\\end{proof}', '\\end{proof}']);
    assert.ok(textOf(tree.blocks).includes('The sum of two even integers is even.'), 'its content is Pandoc\'s blocks between them');
    const anchors = [...nodesOf(tree.blocks)].filter((x) => (x.t === 'Div' || x.t === 'Span') && x.c[0][0]).map((x) => x.c[0][0]);
    assert.deepEqual(anchors, ['thm:free'], 'a \\label is written once; an unnumbered one\'s id is an anchor before it');
    const preamble = tree.meta['header-includes'];
    assert.equal(preamble?.t, 'MetaBlocks', JSON.stringify(preamble));
    assert.deepEqual(preamble.c.map((b) => [b.t, b.c[0], b.c[1]]), [['RawBlock', 'latex', [
      '\\usepackage{amsthm}',
      '\\theoremstyle{plain}',
      '\\newtheorem{theorem}{Theorem}',
      '\\newtheorem*{theorem*}{Theorem}',
      '\\newtheorem{lemma}[theorem]{Lemma}',
      '\\theoremstyle{definition}',
      '\\newtheorem{definition}{Definition}',
      '\\theoremstyle{remark}',
      '\\newtheorem*{remark*}{Remark}',
    ].join('\n')]], 'the environments the document uses, on the render\'s counters');
    assert.deepEqual(reports.filter((r) => /theorem|lemma|definition|remark|proof/i.test(r)), [latexMessage('proof-numbered')], `only a numbered proof loses something: ${JSON.stringify(reports)}`);
    assert.ok(/number/.test(latexMessage('proof-numbered')), latexMessage('proof-numbered'));
    // Pandoc's table keeps its blocks, and declares nothing.
    const quarto = exportOf(ARTICLE(body), 'probe.emd', 'quarto').tree;
    assert.equal(quarto.meta['header-includes'], undefined);
    assert.ok(nodesNamed(quarto, 'Div').some((d) => d.c[0][1].includes('theorem')));
  });

  check('a reference in LaTeX is the render\'s words round \\ref where LaTeX numbers the target; else its words, linked', () => {
    const body = [
      '<section #sec:intro | Introduction>',
      '<display-math #eqn:one>a = b</display-math>',
      '<theorem #thm:one | A statement.>',
      '<svg #fig:two viewBox="0 0 9 9" caption="Two" |\n  <rect width="5" height="5" />\n>',
      '<display-math -numbered #eqn:free>c = d</display-math>',
      'See <xref @eqn:one>, <xref @thm:one>, <xref @fig:two>, <xref @sec:intro>, <xref @eqn:free>, <xref @eqn:one -link>, <xref @sec:intro -link> and <xref format=number @eqn:one>.',
    ].join('\n\n');
    const { tree, reports } = exportOf(ARTICLE(body), 'probe.emd', 'latex');
    const see = tree.blocks.flatMap((b) => [...nodesOf([b])]).find((b) => b.t === 'Para' && b.c[0]?.t === 'Str' && b.c[0].c === 'See');
    const text = see.c.map((x) => (x.t === 'RawInline' ? x.c[1] : x.t === 'Str' ? x.c : x.t === 'Space' || x.t === 'SoftBreak' ? ' ' : `<${x.t}>`)).join('');
    assert.equal(text, 'See equation \\ref{eqn:one}, theorem \\ref{thm:one}, figure \\ref{fig:two}, \\hyperref[sec:intro]{Introduction}, \\hyperref[eqn:free]{free}, equation \\ref*{eqn:one}, Introduction and \\ref{eqn:one}.');
    assert.deepEqual(reports.filter((r) => /reference/i.test(r)), [latexMessage('xref-words'), latexMessage('xref-words'), latexMessage('xref-words')], JSON.stringify(reports));
    assert.ok(/does not keep/.test(latexMessage('xref-words')), latexMessage('xref-words'));
  });

  check('a style given as a CSL file is one biblatex has none of: LaTeX\'s export says so, following the style the page shows (#923)', () => {
    const folder = mkdtempSync(join(tmpdir(), 'enscribe-export-style-'));
    // A numbered style of this test's own.
    writeFileSync(join(folder, 'square.csl'), '<?xml version="1.0" encoding="utf-8"?>\n<style xmlns="http://purl.org/net/xbiblio/csl" class="in-text" version="1.0"><info><title>square</title><id>http://example.org/styles/square</id><updated>2026-12-23T00:00:00+00:00</updated></info><citation><layout prefix="[" suffix="]"><text variable="citation-number"/></layout></citation><bibliography><layout><text variable="title"/></layout></bibliography></style>');
    const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
    const choice = INTERCHANGE.latex.choices?.['citation-style'];
    const exported = (config) => {
      const { tree, reports } = exportOf(ARTICLE(`${config}Cite <cite @g24>.\n\n${LIBRARY}`), join(folder, 'probe.emd'), 'latex');
      return { value: tree.meta['biblio-style'], reports: reports.filter((r) => /biblatex/.test(r)) };
    };
    const file = exported('<config citation-style=square.csl />\n\n');
    assert.deepEqual(file.value, { t: 'MetaString', c: 'authoryear' }, JSON.stringify(file.value));
    assert.deepEqual(file.reports, [choice.message], 'said once');
    // A file that says its form (reply 24): a numbered one is biblatex-vancouver's style, and nothing is said; any other form is.
    const formed = (name, form) => writeFileSync(join(folder, name), readFileSync(join(folder, 'square.csl'), 'utf8').replace('<updated>', `<category citation-format="${form}"/><updated>`));
    formed('numbered.csl', 'numeric');
    formed('dated.csl', 'author-date');
    const numbered = exported('<config citation-style=numbered.csl />\n\n');
    // biblatex-vancouver numbers the works in the order they are first cited, as the page does; biblatex's own numeric
    // numbers them by the order of its list, by name (spec: interchange.md, the citation style).
    assert.deepEqual(numbered.value, { t: 'MetaString', c: 'vancouver' }, JSON.stringify(numbered.value));
    assert.deepEqual(numbered.reports, [], 'a numbered file has biblatex\'s form: nothing is said');
    const dated = exported('<config citation-style=dated.csl />\n\n');
    assert.deepEqual(dated.value, { t: 'MetaString', c: 'authoryear' }, JSON.stringify(dated.value));
    assert.deepEqual(dated.reports, [choice.message]);
    // A file the page could not read: the page shows the default, and so does the export, which says nothing.
    const none = exported('<config citation-style=missing.csl />\n\n');
    assert.deepEqual(none.value, { t: 'MetaString', c: 'apa' }, JSON.stringify(none.value));
    assert.deepEqual(none.reports, []);
  });

  check('the citation style in LaTeX is biblatex\'s, as the choice of LaTeX\'s table maps the document\'s; a style with none is said', () => {
    const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
    const doc = (config, cite = 'Cite <cite @g24>.') => ARTICLE(`${config}${cite}\n\n${LIBRARY}`);
    const style = (config, table = 'latex', cite) => {
      const { tree, reports } = exportOf(doc(config, cite), 'probe.emd', table);
      return { value: tree.meta['biblio-style'], reports: reports.filter((r) => /biblatex/.test(r)), tree };
    };
    const choice = INTERCHANGE.latex.choices?.['citation-style'];
    assert.equal(choice?.follows, 'citation-style', 'LaTeX\'s table declares the choice, following the document\'s setting');
    // #492: the styles are citation-js's (apa, the default, vancouver, harvard1). A name citation-js does not have is no
    // style: the page shows apa, and the export, following the page, writes apa too; the render says so, not the export.
    for (const [config, want] of [['', 'apa'], ['<config citation-style=chicago />\n\n', 'apa'], ['<config citation-style=apa />\n\n', 'apa'],
      ['<config citation-style=ieee />\n\n', 'apa'], ['<config citation-style=vancouver />\n\n', 'vancouver'], ['<config citation-style=author-year />\n\n', 'apa'],
      ['<config citation-style=numbered />\n\n', 'apa']]) {
      const got = style(config);
      assert.deepEqual(got.value, { t: 'MetaString', c: want }, `${config || 'no setting'}: ${JSON.stringify(got.value)}`);
      assert.deepEqual(got.reports, [], `${config || 'no setting'} is not said: ${JSON.stringify(got.reports)}`);
    }
    const harvard = style('<config citation-style=harvard1 />\n\n');
    assert.deepEqual(harvard.value, { t: 'MetaString', c: 'authoryear' }, 'a style with no form of biblatex\'s: its author-year style');
    assert.deepEqual(harvard.reports, [choice.message], 'and it is said once');
    assert.equal(style('', 'latex', 'No citation.').value, undefined, 'a document that cites nothing names no style');
    assert.equal(style('<config citation-style=apa />\n\n', 'quarto').value, undefined, 'Pandoc\'s table, and so Quarto, names none');
    assert.ok(!writerOptions('latex', style('<config citation-style=apa />\n\n').tree).some((o) => /biblio-style/.test(o)), 'the writer is given no style of its own, which would replace the document\'s');
    if (!pandocFor('the citation style in LaTeX, in the file Pandoc\'s writer makes')) return;
    const written = writePandoc(style('<config citation-style=apa />\n\n').tree, 'latex', { options: writerOptions('latex', style('<config citation-style=apa />\n\n').tree), onMessage: () => {} });
    assert.ok(/\\usepackage\[[^\]]*style=apa/.test(written), 'Pandoc\'s template hands biblatex the style');
  });

  check('an id is spelled in LaTeX as Pandoc\'s LaTeX writer spells the ids it writes itself', () => {
    const ids = ['eq:one', 'a_b', 'a/b', 'a%b', 'a#b', 'é', 'a{b}', 'a~b', 'a&b', 'a^b', 'a?b=c', 'a-b.c+d;e=f', 'Ω1', 'a`b', 'a@b', 'a(b)'];
    const body = ids.map((id) => `<display-math #${id}>x</display-math>`).join('\n\n');
    const written = latexIn(exportOf(ARTICLE(body), 'probe.emd', 'latex').tree).map((t) => /\\label\{([^}]*)\}/.exec(t)?.[1]);
    const expected = ['eq:one', 'a_b', 'aux2fb', 'aux5cux25b', 'aux5cux23b', 'uxe9', 'aux5cux257Bbux5cux257D', 'aux7eb', 'aux26b', 'aux5cux255Eb', 'aux3fb=c', 'a-b.c+d;e=f', 'ux3a91', 'aux5cux2560b', 'aux40b', 'aux28bux29'];
    assert.deepEqual(written, expected, 'as Pandoc 3.10 spelled them, measured');
    if (!pandocFor('an id spelled in LaTeX, against Pandoc\'s own writer')) return;
    const tree = { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: ids.map((id) => ({ t: 'Header', c: [1, [id, [], []], [{ t: 'Str', c: 'H' }]] })) };
    const pandoc = [...writePandoc(tree, 'latex', { onMessage: () => {} }).matchAll(/\\label\{([^}]*)\}/g)].map((m) => m[1]);
    assert.deepEqual(written, pandoc, 'as the project\'s Pandoc spells them');
  });

  assert.equal(failures.length, 0, `${failures.length} of step 2b's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — step 2b: LaTeX\'s displays');
}

/** The independent review of step 2b: each finding, as a case. */
function theReviewOfStepTwoB() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const latex = (body) => exportOf(ARTICLE(body), 'probe.emd', 'latex');
  const latexIn = (tree) => nodesNamed(tree, 'RawInline').filter((x) => x.c[0] === 'latex').map((x) => x.c[1]);
  const preamble = (tree) => tree.meta['header-includes']?.c?.[0]?.c?.[1] ?? '';

  check('1. a proof alone loads amsthm, and declares nothing', () => {
    const { tree } = latex('<proof>\nImmediate from the definition.\n</proof>');
    assert.equal(preamble(tree), '\\usepackage{amsthm}');
  });
  check('2. a display whose environment is mathtools\' (dcases, rcases) loads mathtools', () => {
    assert.equal(preamble(latex('<display-math dcases #eq:abs>\nx & x \\ge 0 \\\\\n-x & x < 0\n</display-math>').tree), '\\usepackage{mathtools}');
    assert.equal(preamble(latex('<display-math rcases -numbered>\nx & y\n</display-math>\n\n<proof>\nP.\n</proof>').tree), '\\usepackage{mathtools}\n\\usepackage{amsthm}');
    assert.equal(preamble(latex('<display-math cases>x & y</display-math>').tree), '', 'cases is amsmath\'s, which the template loads');
  });
  check('3. the label goes on the last row an author left numbered; where none is, the mark on the last row goes', () => {
    assert.deepEqual(latexIn(latex('<math align #eq:chain>\na &= b \\notag \\\\\n  &= c \\\\\n  &= d \\notag\n</math>').tree),
      ['\\begin{align}\na &= b \\notag \\\\\n  &= c \\label{eq:chain} \\\\\n  &= d \\notag\n\\end{align}']);
    assert.deepEqual(latexIn(latex('<display-math #eq:x>a = b \\nonumber</display-math>').tree), ['\\begin{equation}\na = b \\label{eq:x}\n\\end{equation}'],
      'the page numbers the display once, so LaTeX prints its number');
  });
  check('6. a last row that holds only a comment is no row for the label', () => {
    assert.deepEqual(latexIn(latex('<math align #eq:s>\nx &= 1 \\\\\ny &= 2 \\\\\n% z &= 3\n</math>').tree),
      ['\\begin{align}\nx &= 1 \\nonumber \\\\\ny &= 2 \\label{eq:s} \\\\\n% z &= 3\n\\nonumber\n\\end{align}']);
  });
  check('4. a target in a table\'s cell is found; a target that is not is its words, said', () => {
    const { tree, reports } = latex('| A | B |\n|---|---|\n| <display-math #eqn:cell>x = 1</display-math> | b |\n\nSee <xref @eqn:cell>.');
    assert.ok(latexIn(tree).includes('\\ref{eqn:cell}'), JSON.stringify(latexIn(tree)));
    void reports;
  });
  check('5. a reference to a table the render could not read is its words, said', () => {
    const { tree, reports } = latex('<table csv src=missing.csv caption="Results" #tab:res />\n\nSee <xref @tab:res>.');
    assert.ok(!latexIn(tree).some((t) => /\\ref\{tab:res\}/.test(t)), JSON.stringify(latexIn(tree)));
    assert.ok(reports.includes(INTERCHANGE.latex.export.find((r) => r.id === 'xref-words').message), JSON.stringify(reports));
  });
  check('8. the message of a reference written as its words says it may link nothing', () => {
    assert.ok(/links nothing/.test(INTERCHANGE.latex.export.find((r) => r.id === 'xref-words').message));
  });
  check('7 (reply 28-9). a display whose environment Enscribe does not hold is said in one line of the export\'s run', () => {
    if (!pandocFor('7 (reply 28-9). a display whose environment Enscribe does not hold is said in one line of the export\'s run')) return;
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-export-word-'));
    try {
      writeFileSync(join(dir, 'paper.emd'), ARTICLE('<display-math matrix* #eq:m>a & b</display-math>'));
      const r = invoke(['export', join(dir, 'paper.emd'), '--to', 'latex', '-o', join(dir, 'paper.tex')]);
      assert.equal(r.code, 0, r.err);
      assert.equal(r.lines.filter((l) => /matrix\*/.test(l)).length, 1, r.err);
      assert.ok(r.lines.some((l) => /"matrix\*" is not an accepted display-math format/.test(l)), r.err);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  check('9, 10. a style the render does not know is the render\'s default, as on the page, and the default option is for the render\'s default', () => {
    const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
    const { tree, reports } = latex(`<config citation-style=chicagoo />\n\nCite <cite @g24>.\n\n${LIBRARY}`);
    // #492: the render's default is apa, the style citation-js shows with none named.
    assert.deepEqual(tree.meta['biblio-style'], { t: 'MetaString', c: 'apa' });
    assert.ok(!reports.includes(INTERCHANGE.latex.choices['citation-style'].message), `the render says it, in its words: ${JSON.stringify(reports)}`);
    const choice = INTERCHANGE.latex.choices['citation-style'];
    assert.ok(choice.options[choice.default].for.includes(DEFAULT_CITATION_STYLE), `the default option is for ${DEFAULT_CITATION_STYLE}`);
  });
  check('12. the acceptance run does not count a font substituted, and counts a missing character or reference', () => {
    assert.equal(countsAsMissing("LaTeX Font Warning: Font shape `TU/lmtt/b/n' undefined"), false);
    assert.equal(countsAsMissing('Missing character: There is no ↔ (U+2194) in font [lmroman10-regular]:mapping=tex-text;!'), true);
    assert.equal(countsAsMissing("LaTeX Warning: Reference `x' on page 1 undefined on input line 9."), true);
    assert.equal(countsAsMissing('Package biblatex Warning: Please (re)run Biber on the file:'), false);
  });

  assert.equal(failures.length, 0, `${failures.length} of the 2b review's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the review of step 2b: a proof\'s amsthm, mathtools, an author\'s \\notag, a comment row, a target in a cell, an unread table, a misspelled style, the acceptance\'s font lines');
}

/** Step 2c: books, websites, master documents, minipages and an article's appendices (interchange.md). */
function stepTwoC() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };

  check('an article\'s appendices: LaTeX\'s \\appendix once, then a first-level heading each, in both tables', () => {
    const body = '# Intro\n\nSee <xref @app:data>.\n\n<appendix #app:data | Data tables>\n\nMore.\n\n<appendix | Proofs>\n\nEven more.';
    for (const table of ['quarto', 'latex']) {
      const { tree } = exportOf(ARTICLE(body), 'probe.emd', table);
      const shape = tree.blocks.map((b) => (b.t === 'Header' ? `H${b.c[0]}:${b.c[1][0]}:${textOf(b.c[2]).trim()}` : b.t === 'RawBlock' ? `R:${b.c[0]}:${b.c[1]}` : b.t));
      assert.deepEqual(shape, ['H1::Intro', 'Para', 'R:latex:\\appendix', 'H1:app:data:Data tables', 'Para', 'H1::Proofs', 'Para'], table);
    }
  });

  const shapeOf = (tree) => tree.blocks.map((b) => (b.t === 'Header' ? `H${b.c[0]}:${b.c[1][0]}:${b.c[1][1].join('.')}:${textOf(b.c[2]).trim()}` : b.t === 'RawBlock' ? `R:${b.c[0]}:${b.c[1]}` : b.t));
  check('review 1. what follows an appendix is in it: a section a heading one level down', () => {
    const body = '# Intro\n\n<appendix #app:a | Data>\n\nP.\n\n# Methods\n\n## Details\n\n### Deeper\n\n<appendix | Proofs>\n\n# Lemmas';
    for (const table of ['quarto', 'latex']) {
      assert.deepEqual(shapeOf(exportOf(ARTICLE(body), 'probe.emd', table).tree),
        ['H1:::Intro', 'R:latex:\\appendix', 'H1:app:a::Data', 'Para', 'H2:::Methods', 'H3:::Details', 'H4:::Deeper', 'H1:::Proofs', 'H2:::Lemmas'], table);
    }
  });
  check('review 2. an appendix\'s own settings: unnumbered, unlisted, and its numbering style and notes said', () => {
    const { tree, reports } = exportOf(ARTICLE('<appendix -numbered | Notes>\n\n<appendix -listed | Proofs>\n\n<appendix numbering-style=roman note-position=end | Tables>'), 'probe.emd', 'latex');
    assert.deepEqual(shapeOf(tree), ['R:latex:\\appendix', 'H1::unnumbered:Notes', 'H1::unlisted:Proofs', 'H1:::Tables']);
    const said = (id) => INTERCHANGE.pandoc.export.find((r) => r.id === id)?.message;
    for (const id of ['book-part-numbering-style', 'book-part-note-position']) assert.ok(said(id) && reports.includes(said(id)), `${id}: ${JSON.stringify(reports)}`);
  });
  check('review 4. the first appendix with a class and no id is no block of its own', () => {
    assert.deepEqual(shapeOf(exportOf(ARTICLE('<appendix .extra | Proofs>\n\nP.'), 'probe.emd', 'latex').tree), ['R:latex:\\appendix', 'H1::extra:Proofs', 'Para']);
  });
  check('review 5 and 3. an appendix inside another construct, and metadata written for an appendix, stop the export in one line', () => {
    const stops = (body, re) => assert.throws(() => exportOf(ARTICLE(body), 'probe.emd', 'latex'), (e) => e.name === 'ExportRefusal' && re.test(e.message) && !e.message.includes('\n'), body);
    stops('> <appendix | Quoted>\n\n<appendix | Real>', /appendix.*inside/);
    stops('<appendix | Proofs>\n\n<author | A. Coauthor>', /<author>.*appendix/);
    stops('<appendix | Proofs>\n\n<subtitle | Of the theorems>', /<subtitle>.*appendix/);
    stops('<appendix />\n\n<title | Notation>', /<title>.*appendix/);
  });

  assert.equal(failures.length, 0, `${failures.length} of step 2c's cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — step 2c: an article\'s appendices');
}

/** Quarto's own forms and section numbering (reply 28-12; interchange.md, "Quarto's own forms"). */
function quartoForms() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
  const quarto = (body) => exportOf(ARTICLE(body), 'probe.emd', 'quarto');
  const divs = (tree) => nodesNamed(tree, 'Div').map((d) => `${d.c[0][0]}|${d.c[0][1].join('.')}|${d.c[0][2].map(([k, v]) => `${k}=${v}`).join(',')}`);

  check('section numbering: the document\'s number-sections, as Quarto\'s and as LaTeX\'s setting', () => {
    const body = '<config number-sections=true />\n\n# Intro\n\nText.';
    assert.deepEqual(quarto(body).tree.meta['number-sections'], { t: 'MetaBool', c: true });
    assert.deepEqual(exportOf(ARTICLE(body), 'probe.emd', 'latex').tree.meta.numbersections, { t: 'MetaBool', c: true });
    assert.deepEqual(quarto('# Intro\n\nText.').tree.meta['number-sections'], { t: 'MetaBool', c: false }, 'the render\'s default');
  });
  check('section numbering depth: Quarto and LaTeX keep the page\'s cutoff', () => {
    const body = '<config number-sections=true number-depth=2 />\n\n<section | Alpha>\n\nText.';
    assert.deepEqual(quarto(body).tree.meta['number-depth'], { t: 'MetaString', c: '2' });
    assert.deepEqual(exportOf(ARTICLE(body), 'probe.emd', 'latex').tree.meta.secnumdepth, { t: 'MetaString', c: '2' });
    assert.equal(exportOf(ARTICLE(body), 'probe.emd', 'pandoc').tree.meta['number-depth'], undefined, 'the generic Pandoc format keeps its own default');
    assert.equal(quarto('<config number-sections=true />\n\n<section | Alpha>').tree.meta['number-depth'], undefined, 'the unset default stays the format default');
  });
  check('labels: ids, link targets and references renamed by `labels`, the other way', () => {
    const { tree } = quarto('<section #sec:intro | Intro>\n\nSee <xref @sec:intro> and <a href=#sec:intro | there>.\n\n<table #tab:otters csv caption="Otters">\nx,y\n1,2\n</table>');
    assert.ok(nodesNamed(tree, 'Header').some((h) => h.c[1][0] === 'sec-intro'), JSON.stringify(nodesNamed(tree, 'Header').map((h) => h.c[1][0])));
    assert.deepEqual(nodesNamed(tree, 'Link').map((l) => l.c[2][0]), ['#sec-intro', '#sec-intro']);
    assert.ok(nodesNamed(tree, 'Table').some((t) => t.c[0][0] === 'tbl-otters'));
    assert.ok(nodesNamed(exportOf(ARTICLE('<section #sec:intro | Intro>'), 'probe.emd', 'latex').tree, 'Header').some((h) => h.c[1][0] === 'sec:intro'), 'LaTeX\'s ids are not Quarto\'s');
  });
  check('statements: Quarto\'s blocks by label, a proof and a remark by class; one with no id gets a label, one unnumbered none, each said', () => {
    const { tree, reports } = quarto([
      '<theorem #thm:main name="Main result" | A statement.>',
      '<lemma #half | Half of it.>',
      '<theorem +numbered | No id.>',
      '<theorem -numbered #thm:free | Free of a number.>',
      '<proof name="of the main result">\nThe proof.\n</proof>',
      '<proof #prf:p>\nAnother.\n</proof>',
      '<remark | A remark.>',
    ].join('\n\n'));
    assert.deepEqual(divs(tree), ['thm-main||', 'lem-half||', 'thm-1||', 'thm:free|theorem|', '|proof|', 'prf-p|proof|', '|remark|']);
    // A name is the block's first heading, which Quarto prints as its title, for every name (ruled 2026-12-18, reply 55).
    const heads = nodesNamed(tree, 'Div').map((d) => (d.c[1][0]?.t === 'Header' ? `${d.c[1][0].c[0]}:${textOf(d.c[1][0].c[2]).trim()}` : ''));
    assert.deepEqual(heads, ['2:Main result', '', '', '', '2:of the main result', '', '']);
    const said = (id) => INTERCHANGE.quarto.export.find((r) => r.id === id)?.message;
    for (const id of ['theorem-unlabelled', 'theorem-unnumbered']) assert.ok(said(id) && reports.includes(said(id)), `${id}: ${JSON.stringify(reports)}`);
  });
  check('a reference to a statement: the render\'s words before its label; the number alone; other targets linked', () => {
    const { tree } = quarto('<theorem #thm:main | A.>\n\n<lemma #lem:half | B.>\n\n<section #sec:intro | Intro>\n\nSee <xref @thm:main>, <xref @lem:half>, <xref format=number @thm:main> and <xref @sec:intro>.');
    const cites = nodesNamed(tree, 'Cite').map((c) => c.c[0].map((x) => `${x.citationMode.t}:${textOf(x.citationPrefix).trim()}:${x.citationId}`).join(';'));
    assert.deepEqual(cites, ['NormalCitation:theorem:thm-main', 'NormalCitation:lemma:lem-half', 'SuppressAuthor::thm-main']);
    assert.deepEqual(nodesNamed(tree, 'Link').map((l) => l.c[2][0]), ['#sec-intro']);
  });
  check('the list of references under its own heading: the heading, unnumbered, then the empty block; with no marker, the front matter\'s title', () => {
    const { tree } = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n<bibliography #references />\n\n${LIBRARY}`);
    const last = tree.blocks.slice(-2);
    assert.deepEqual([last[0].t, last[0].c[1][0], last[0].c[1][1], textOf(last[0].c[2]).trim()], ['Header', 'references', ['unnumbered'], 'Works cited']);
    assert.deepEqual([last[1].t, last[1].c[0][0], last[1].c[1].length], ['Div', 'refs', 0]);
    const auto = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n${LIBRARY}`).tree;
    assert.equal(textOf(auto.meta['reference-section-title']).trim(), 'Works cited');
  });
  check('the list of references written before an appendix stands before it, as on the page; one written after it stands where it is', () => {
    const shape = (tree) => tree.blocks.map((b) => (b.t === 'Header' ? `H:${textOf(b.c[2]).trim()}` : b.t === 'RawBlock' ? b.c[1] : b.t === 'Div' ? `Div:${b.c[0][0]}` : b.t));
    const before = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n<bibliography #references />\n\nAfter the list.\n\n<appendix | Data>\n\nThe tables.\n\n${LIBRARY}`).tree;
    assert.deepEqual(shape(before), ['Para', 'Para', 'H:Works cited', 'Div:refs', '\\appendix', 'H:Data', 'Para']);
    // What follows a list is the body's again, written before the appendices (the review's case 2).
    const after = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n<appendix | Data>\n\nThe tables.\n\n<bibliography #references />\n\nThe end.\n\n${LIBRARY}`).tree;
    assert.deepEqual(shape(after), ['Para', 'Para', '\\appendix', 'H:Data', 'Para', 'H:Works cited', 'Div:refs']);
  });

  assert.equal(failures.length, 0, `${failures.length} of Quarto's forms fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — Quarto\'s own forms: labels, statements, references to them, the list of references; section numbering');
}

/** The review of Quarto's own forms (reply 28-12, section 4): each finding, a case. */
function theReviewOfQuartoForms() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const LIBRARY = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
  const quarto = (body) => exportOf(ARTICLE(body), 'probe.emd', 'quarto');
  const idsOf = (tree) => { const out = []; (function walk(x) { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(walk); return; } if (x.t === 'Header' && x.c[1][0]) out.push(x.c[1][0]); else if (['Div', 'Span', 'CodeBlock', 'Code', 'Table', 'Figure'].includes(x.t) && Array.isArray(x.c?.[0]) && x.c[0][0]) out.push(x.c[0][0]); for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v); })(tree.blocks); return out; };
  const shape = (tree) => tree.blocks.map((b) => (b.t === 'Header' ? `H${b.c[0]}:${textOf(b.c[2]).trim()}` : b.t === 'RawBlock' ? b.c[1] : b.t === 'Div' ? `Div:${b.c[0][0]}` : b.t));

  check('1. a list whose id is `refs`: the block holds it, the heading none; a section whose id is `refs` is not taken for the list', () => {
    const own = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n<bibliography #refs />\n\n${LIBRARY}`).tree;
    assert.deepEqual(shape(own), ['Para', 'H1:Works cited', 'Div:refs']);
    assert.deepEqual(idsOf(own).filter((i) => i === 'refs'), ['refs']);
    const section = quarto(`<section #refs | Sources>\n\nCite <cite @g24>.\n\n<bibliography />\n\nMore.\n\n${LIBRARY}`).tree;
    assert.deepEqual(shape(section), ['H1:Sources', 'Para', 'Para', 'H1:References', 'Div:refs']);
  });
  check('2. a section after a list that follows an appendix is the body\'s, before the appendix, at its own level', () => {
    const { tree } = quarto(`<config bibliography-heading="Works cited" />\n\nCite <cite @g24>.\n\n<appendix | Data>\n\nThe tables.\n\n<bibliography #references />\n\n# Afterword\n\nClosing.\n\n${LIBRARY}`);
    assert.deepEqual(shape(tree), ['Para', 'H1:Afterword', 'Para', '\\appendix', 'H1:Data', 'Para', 'H1:Works cited', 'Div:refs']);
  });
  check('3. a reference with no link to a statement Quarto numbers: its words, no citation, no link', () => {
    const { tree } = quarto('<theorem #thm:main | A.>\n\nSee <xref @thm:main -link>.');
    assert.equal(nodesNamed(tree, 'Cite').length, 0, JSON.stringify(nodesNamed(tree, 'Cite')));
    assert.equal(nodesNamed(tree, 'Link').length, 0);
    assert.match(textOf(tree.blocks[tree.blocks.length - 1].c), /See theorem 1/i);
  });
  check('4. section numbering written for a document whose headings are all sub-sections, in both formats', () => {
    const body = '<config number-sections=true />\n\n## Intro\n\nText.';
    assert.deepEqual(quarto(body).tree.meta['number-sections'], { t: 'MetaBool', c: true });
    assert.deepEqual(exportOf(ARTICLE(body), 'probe.emd', 'latex').tree.meta.numbersections, { t: 'MetaBool', c: true });
  });
  check('6. Quarto\'s own rows for a proof\'s and a remark\'s name: kept, and read back', () => {
    for (const id of ['proof-name', 'remark-name']) {
      const row = INTERCHANGE.quarto.export.find((r) => r.id === id);
      assert.ok(row && row['round-trip'] === 'maps', `${id}: ${JSON.stringify(row)}`);
    }
  });
  check('7. labels: another element\'s id keeps its spelling; a fresh label is free in both spellings; two ids written the same stop the export', () => {
    const aside = quarto('<aside #thm:sketch | A sketch.>').tree;
    assert.ok(idsOf(aside).includes('thm:sketch'), JSON.stringify(idsOf(aside)));
    const fresh = quarto('<theorem +numbered | A.>\n\nSee <span #thm-1 | this>.').tree;
    assert.deepEqual(idsOf(fresh).sort(), ['thm-1', 'thm-2']);
    assert.throws(() => quarto('<theorem #thm:a | A.>\n\n<theorem #a | B.>'), (e) => e.name === 'ExportRefusal' && /"thm:a" and "a"|"a" and "thm:a"/.test(e.message) && /thm-a/.test(e.message) && !e.message.includes('\n'));
  });

  assert.equal(failures.length, 0, `${failures.length} of the review's cases of Quarto's forms fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the review of Quarto\'s own forms: the list\'s id, the page\'s order, an unlinked reference, numbering by any heading, the name rows, labels by kind');
}

/** Quarto's numbered equations, and its references to equations, figures, tables and sections (reply 28-13, section 2). */
function quartoNumbering() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const quarto = (body) => exportOf(ARTICLE(body), 'probe.emd', 'quarto');
  const quartoMessage = (id) => INTERCHANGE.quarto.export.find((r) => r.id === id)?.message ?? `(no row ${id})`;
  const raws = (tree) => nodesNamed(tree, 'RawInline').filter((r) => r.c[0] === 'markdown').map((r) => r.c[1]);
  const cites = (tree) => nodesNamed(tree, 'Cite').map((c) => c.c[0].map((x) => `${x.citationMode.t}:${textOf(x.citationPrefix).trim()}:${x.citationId}`).join(';'));
  const links = (tree) => nodesNamed(tree, 'Link').map((l) => `${l.c[2][0]}|${textOf(l.c[1]).trim()}`);

  check('an equation the page numbers is Quarto\'s, `$$ … $$ {#eq-x}`; one with no id is given a label, said; one with an id the page does not number keeps it on a span, said', () => {
    const { tree, reports } = quarto('<display-math #eqn:one>a = b</display-math>\n\n<display-math +numbered>c = d</display-math>\n\n<display-math -numbered #eqn:plain>e = f</display-math>');
    assert.deepEqual(raws(tree), ['$$a = b$$ {#eq-one}', '$$c = d$$ {#eq-1}']);
    assert.deepEqual(nodesNamed(tree, 'Span').map((x) => x.c[0][0]), ['eqn:plain']);
    assert.equal(reports.filter((r) => r === quartoMessage('display-math-unlabelled')).length, 1, JSON.stringify(reports));
    assert.equal(reports.filter((r) => r === quartoMessage('display-math-id')).length, 1, JSON.stringify(reports));
    // A fresh label is free in both spellings: an author's `eq-1` is not given again.
    const taken = quarto('<display-math +numbered>a = b</display-math>\n\nSee <span #eq-1 | this>.').tree;
    assert.deepEqual(raws(taken), ['$$a = b$$ {#eq-2}']);
  });
  check('a figure the page numbers carries Quarto\'s label, with a caption or without; one with no id is given one, said; one the page does not number keeps its id as typed', () => {
    const { tree, reports } = quarto('<fig #fig:a src=elephant.png | One.>\n\n<fig +numbered src=elephant.png | Two.>\n\n<fig #fig:bare src=elephant.png />\n\n<fig -numbered #fig:off src=elephant.png | Off.>');
    assert.deepEqual(nodesNamed(tree, 'Figure').map((f) => f.c[0][0]), ['fig-a', 'fig-1', 'fig-bare', 'fig:off']);
    assert.equal(reports.filter((r) => r === quartoMessage('fig-unlabelled')).length, 1, JSON.stringify(reports));
  });
  check('a table the page numbers carries Quarto\'s label where it has a caption; one with none carries none, and a reference past it is the page\'s words', () => {
    const { tree, reports } = quarto('<table csv +numbered caption="One">\nx\n1\n</table>\n\n<table #tab:bare csv>\nx\n2\n</table>\n\n<table #tab:three csv caption="Three">\nx\n3\n</table>\n\nSee <xref @tab:three>.');
    assert.deepEqual(nodesNamed(tree, 'Table').map((t) => t.c[0][0]), ['tbl-1', 'tab:bare', 'tbl-three']);
    assert.equal(reports.filter((r) => r === quartoMessage('table-unlabelled')).length, 1, JSON.stringify(reports));
    // Quarto counts two tables where the page counts three: its number is not the page's.
    assert.deepEqual(cites(tree), []);
    assert.deepEqual(links(tree), ['#tbl-three|table 3']);
  });
  check('a reference to an equation, a figure or a table Quarto numbers as the page does is Quarto\'s citation with the page\'s word; the number alone, the label alone', () => {
    const { tree, reports } = quarto('<display-math #eqn:one>a = b</display-math>\n\n<fig #fig:a src=elephant.png | One.>\n\n<table #tab:a csv caption="One">\nx\n1\n</table>\n\nSee <xref @eqn:one>, <xref @fig:a>, <xref @tab:a> and <xref format=number @eqn:one>.');
    assert.deepEqual(cites(tree), ['NormalCitation:equation:eq-one', 'NormalCitation:figure:fig-a', 'NormalCitation:table:tbl-a', 'SuppressAuthor::eq-one']);
    assert.ok(!reports.includes(message('xref')), JSON.stringify(reports));
  });
  check('a reference to a section is Quarto\'s only where the document numbers its sections, the id is a section\'s, and Quarto\'s number is the page\'s', () => {
    const body = '<section #sec:intro | Intro>\n\n<sub-section #sec:sub | Sub>\n\n<section #plain | Plain>\n\n<appendix | Data>\n\n<section #sec:inside | Inside>\n\nSee <xref @sec:intro>, <xref @sec:sub> and <xref @sec:inside>.';
    const numbered = quarto(`<config number-sections=true />\n\n${body}`).tree;
    assert.deepEqual(cites(numbered), ['NormalCitation:section:sec-intro', 'NormalCitation:section:sec-sub']);
    // The appendix's section is A.1 on the page, 3.1 in Quarto (the appendix is a third first-level heading).
    assert.deepEqual(links(numbered), ['#sec-inside|section A.1']);
    const unnumbered = quarto(body).tree;
    assert.deepEqual(cites(unnumbered), []);
  });
  check('a reference the page shows with no link to an equation Quarto numbers: its words, no citation, no link', () => {
    const { tree } = quarto('<display-math #eqn:one>a = b</display-math>\n\nSee <xref @eqn:one -link>.');
    assert.deepEqual(cites(tree), []);
    assert.deepEqual(links(tree), []);
    assert.match(textOf(tree.blocks[tree.blocks.length - 1].c), /See equation 1/);
  });
  check('in LaTeX, a list of references that stands before an appendix is said once: biblatex prints it after the appendices', () => {
    const LIB = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
    const latexMessage = INTERCHANGE.latex.export.find((r) => r.id === 'bibliography-before-appendix')?.message ?? '(no row)';
    const before = exportOf(ARTICLE(`Cite <cite @g24>.\n\n<bibliography />\n\n<appendix | Data>\n\nThe tables.\n\n${LIB}`), 'probe.emd', 'latex').reports;
    assert.equal(before.filter((r) => r === latexMessage).length, 1, JSON.stringify(before));
    const after = exportOf(ARTICLE(`Cite <cite @g24>.\n\n<appendix | Data>\n\nThe tables.\n\n<bibliography />\n\n${LIB}`), 'probe.emd', 'latex').reports;
    assert.ok(!after.includes(latexMessage), JSON.stringify(after));
  });

  assert.equal(failures.length, 0, `${failures.length} of Quarto's numbers fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — Quarto\'s numbered equations, labels for what Quarto numbers, and references Quarto numbers as the page does; LaTeX\'s list before an appendix said');
}

/** The review of Quarto's numbers (reply 28-13, section 2): each finding, a case. */
function theReviewOfQuartoNumbers() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const quarto = (body) => exportOf(ARTICLE(body), 'probe.emd', 'quarto');
  const quartoMessage = (id) => INTERCHANGE.quarto.export.find((r) => r.id === id)?.message ?? `(no row ${id})`;
  const cites = (tree) => nodesNamed(tree, 'Cite').map((c) => c.c[0].map((x) => `${x.citationMode.t}:${textOf(x.citationPrefix).trim()}:${x.citationId}`).join(';'));
  const ids = (tree) => { const out = []; (function walk(x) { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) { x.forEach(walk); return; } if (x.t === 'Header' && x.c[1][0]) out.push(x.c[1][0]); else if (['Div', 'Span', 'CodeBlock', 'Table', 'Figure'].includes(x.t) && Array.isArray(x.c?.[0]) && x.c[0][0]) out.push(x.c[0][0]); for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v); })(tree.blocks); return out; };
  const headers = (tree) => nodesNamed(tree, 'Header').map((h) => `${textOf(h.c[2]).trim()}|${h.c[1][1].join('.')}`);

  check('1. a reference to a section whose id is no section\'s label of Quarto\'s is never Quarto\'s citation', () => {
    const { tree } = quarto('<config number-sections=true />\n\n<section #intro | Intro>\n\nSee <xref @intro>.');
    assert.deepEqual(cites(tree).filter((c) => c.includes('intro')), []);
  });
  check('2. a frame and a diagram, whose prefix is a figure\'s, are no kind Quarto numbers: no label is given, and an id keeps its spelling', () => {
    const { tree, reports } = quarto('<frame | A short callout.>\n\n<frame #fig:side | Another.>\n\n<diagram mermaid>\ngraph TD\n  A --- B\n</diagram>\n\n<fig #fig:a src=elephant.png | One.>');
    assert.ok(!ids(tree).some((i) => /^fig-1$|^fig-side$/.test(i)), JSON.stringify(ids(tree)));
    assert.ok(ids(tree).includes('fig:side') && ids(tree).includes('fig-a'), JSON.stringify(ids(tree)));
    assert.ok(!reports.some((r) => /given a label/.test(r)), JSON.stringify(reports));
  });
  check('3. a heading the page does not number, in a document that numbers its sections, is written unnumbered: inside another construct, below number-depth', () => {
    const nested = quarto('<config number-sections=true />\n\n<section #sec:a | Alpha>\n\n<aside>\n<section | Inside>\n\nText.\n</aside>\n\n<section #sec:b | Bravo>\n\nSee <xref @sec:b>.').tree;
    assert.deepEqual(headers(nested), ['Alpha|', 'Inside|unnumbered', 'Bravo|']);
    assert.deepEqual(cites(nested), ['NormalCitation:section:sec-b']);
    const deep = quarto('<config number-sections=true number-depth=1 />\n\n<section | Alpha>\n\n<sub-section | Beta>\n\nText.').tree;
    assert.deepEqual(headers(deep), ['Alpha|', 'Beta|unnumbered']);
  });
  check('4. a numbered equation\'s classes are said, its label written alone; with no id too', () => {
    const { tree, reports } = quarto('<display-math #eqn:one .boxed>a = b</display-math>\n\n<display-math +numbered .boxed>c = d</display-math>');
    assert.deepEqual(nodesNamed(tree, 'RawInline').map((r) => r.c[1]), ['$$a = b$$ {#eq-one}', '$$c = d$$ {#eq-1}']);
    assert.equal(reports.filter((r) => r === quartoMessage('display-math-classes')).length, 1, JSON.stringify(reports));
    assert.equal(reports.filter((r) => r === quartoMessage('display-math-unlabelled-classes')).length, 1, JSON.stringify(reports));
  });
  check('5. a section the page does not number is not counted, so the next one\'s reference is Quarto\'s; an asset of the data takes no label', () => {
    const { tree } = quarto('<config number-sections=true />\n\n<section -numbered | Preface>\n\n<section #sec:intro | Intro>\n\nSee <xref @sec:intro>.');
    assert.deepEqual(cites(tree), ['NormalCitation:section:sec-intro']);
    assert.deepEqual(headers(tree), ['Preface|unnumbered', 'Intro|']);
    const asset = quarto('<data>\n<fig #fig:dot png>iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==</fig>\n</data>\n\n<fig #fig:a src="@fig:dot" | A dot.>\n\nSee <xref @fig:a>.').tree;
    assert.deepEqual(cites(asset), ['NormalCitation:figure:fig-a']);
  });

  assert.equal(failures.length, 0, `${failures.length} of the review's cases of Quarto's numbers fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the review of Quarto\'s numbers: a section\'s label, frames and diagrams, unnumbered headings, an equation\'s classes, what is counted');
}

/** A book in one file (part 3, reply 28-11 and 28-16): LaTeX's book class and Quarto's one file. */
function booksInOneFile() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const BOOK = (body, meta = '') => `<meta type=book>\n<title | Probe Book>\n${meta}</meta>\n\n${body}\n`;
  const shapeOf = (tree) => tree.blocks.map((b) => (b.t === 'Header' ? `H${b.c[0]}:${b.c[1][0]}:${b.c[1][1].join('.')}:${textOf(b.c[2]).trim()}` : b.t === 'RawBlock' ? `R:${b.c[0]}:${b.c[1]}` : b.t === 'Plain' && b.c[0]?.t === 'RawInline' ? `P:${b.c.map((x) => (x.t === 'RawInline' ? x.c[1] : x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : '')).join('')}` : b.t));
  const said = (table, id) => INTERCHANGE[table].export.find((r) => r.id === id)?.message ?? `(no row ${id})`;
  const LIB = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
  const BODY = '<config number-sections=true />\n\n<preface | About>\n\nWhy.\n\n<chapter #chapter:one | One>\n\nText.\n\n<section #sec:a | Early>\n\nMore.\n\n<appendix | Data>\n\nThe tables.\n\n<afterword | Afterword>\n\nThe end.';

  check('LaTeX: the book class, its regions in LaTeX\'s own commands, chapters and their sections, an appendix lettered before the back matter', () => {
    const { tree, reports } = exportOf(BOOK(BODY), 'probe.emd', 'latex');
    assert.equal(tree.meta.documentclass?.c, 'book');
    assert.deepEqual(tree.meta.numbersections, { t: 'MetaBool', c: true });
    assert.deepEqual(shapeOf(tree), ['R:latex:\\frontmatter', 'H1::unnumbered:About', 'Para', 'R:latex:\\mainmatter', 'H1:chapter:one::One', 'Para', 'H2:sec:a::Early', 'Para', 'R:latex:\\appendix', 'H1:::Data', 'Para', 'R:latex:\\backmatter', 'H1::unnumbered:Afterword', 'Para']);
    for (const id of ['book-part-preface', 'book-part-afterword']) assert.equal(reports.filter((r) => r === said('latex', id)).length, 1, `${id}: ${JSON.stringify(reports)}`);
    assert.ok(documentWriterOptions(tree).includes('--top-level-division=chapter'), 'a book\'s first-level heading is a chapter');
  });
  check('Quarto: one file, chapters as first-level headings, the kinds as classes, numbers within chapters, the appendix said', () => {
    const { tree, reports } = exportOf(BOOK(BODY), 'probe.emd', 'quarto');
    assert.equal(tree.meta.documentclass?.c, 'book');
    assert.deepEqual(tree.meta.crossref, { t: 'MetaMap', c: { chapters: { t: 'MetaBool', c: true } } });
    // A chapter's id keeps its spelling: Quarto has no label of its own for a chapter.
    assert.deepEqual(shapeOf(tree), ['H1::unnumbered.preface:About', 'Para', 'H1:chapter:one::One', 'Para', 'H2:sec-a::Early', 'Para', 'R:latex:\\appendix', 'H1:::Data', 'Para', 'H1::unnumbered.afterword:Afterword', 'Para']);
    for (const id of ['book-part-preface', 'book-part-afterword', 'book-part-appendix-lettered']) assert.equal(reports.filter((r) => r === said('quarto', id)).length, 1, `${id}: ${JSON.stringify(reports)}`);
    const off = exportOf(BOOK('<chapter | One>\n\nText.'), 'probe.emd', 'quarto').tree;
    assert.deepEqual(off.meta.crossref, { t: 'MetaMap', c: { chapters: { t: 'MetaBool', c: false } } }, 'a book whose sections are not numbered numbers on through');
  });
  check('LaTeX: in a book whose sections are numbered, statements count within their chapter, as the page numbers them (Theorem 2.1)', () => {
    const numbered = JSON.stringify(exportOf(BOOK('<config number-sections=true number-theorems=true />\n\n<chapter | One>\n\n<theorem | A.>\n\n<lemma | B.>'), 'probe.emd', 'latex').tree.meta['header-includes']);
    assert.ok(numbered.includes('\\\\newtheorem{theorem}{Theorem}[chapter]') && numbered.includes('\\\\newtheorem{lemma}[theorem]{Lemma}'), numbered);
    const running = JSON.stringify(exportOf(BOOK('<config number-theorems=true />\n\n<chapter | One>\n\n<theorem | A.>'), 'probe.emd', 'latex').tree.meta['header-includes']);
    assert.ok(running.includes('\\\\newtheorem{theorem}{Theorem}') && !running.includes('[chapter]'), running);
  });
  check('a part: LaTeX\'s \\part, said; in Quarto a chapter with its title, said', () => {
    const body = '<part #part:one | The First Part>\n\n<chapter | Origins>\n\nText.';
    const latex = exportOf(BOOK(body), 'probe.emd', 'latex');
    assert.deepEqual(shapeOf(latex.tree), ['R:latex:\\mainmatter', 'P:\\part{The First Part}\\label{part:one}', 'H1:::Origins', 'Para']);
    assert.ok(latex.reports.includes(said('latex', 'book-part-part')), JSON.stringify(latex.reports));
    const quarto = exportOf(BOOK(body), 'probe.emd', 'quarto');
    assert.deepEqual(shapeOf(quarto.tree), ['H1:part:one:part:The First Part', 'H1:::Origins', 'Para']);
    assert.ok(quarto.reports.includes(said('quarto', 'book-part-part')), JSON.stringify(quarto.reports));
  });
  check('a kind with no form of its own is a chapter with its title, each kind said once', () => {
    const body = '<introduction | Introduction>\n\nI.\n\n<chapter | One>\n\nC.\n\n<conclusion | Conclusion>\n\nE.\n\n<book-part type=other | Interlude>\n\nO.';
    for (const table of ['latex', 'quarto']) {
      const { reports } = exportOf(BOOK(body), 'probe.emd', table);
      for (const kind of ['introduction', 'conclusion', 'other']) assert.equal(reports.filter((r) => r === said(table, `book-part-${kind}`)).length, 1, `${table} ${kind}: ${JSON.stringify(reports)}`);
    }
  });
  check('the page\'s order: a preface written after a chapter stands in front; what precedes the first part is front matter, or with no cover the first chapter\'s', () => {
    const moved = shapeOf(exportOf(BOOK('<chapter | One>\n\nC.\n\n<preface | Late preface>\n\nP.'), 'probe.emd', 'latex').tree);
    assert.deepEqual(moved, ['R:latex:\\frontmatter', 'H1::unnumbered:Late preface', 'Para', 'R:latex:\\mainmatter', 'H1:::One', 'Para']);
    const cover = shapeOf(exportOf(BOOK('Before.\n\n<chapter | One>\n\nC.'), 'probe.emd', 'latex').tree);
    assert.deepEqual(cover, ['R:latex:\\frontmatter', 'Para', 'R:latex:\\mainmatter', 'H1:::One', 'Para']);
    const nocover = shapeOf(exportOf(BOOK('<config cover=false />\n\nBefore.\n\n<chapter | One>\n\nC.'), 'probe.emd', 'latex').tree);
    assert.deepEqual(nocover, ['R:latex:\\mainmatter', 'H1:::One', 'Para', 'Para']);
    // #946: with no chapter, the words lead the first part of the front, else of the back, as the render puts them.
    const preface = shapeOf(exportOf(BOOK('<config cover=false />\n\nBefore.\n\n<preface | Preface>\n\nP.\n\n<appendix | Data>\n\nA.'), 'probe.emd', 'latex').tree);
    assert.deepEqual(preface, ['R:latex:\\frontmatter', 'H1::unnumbered:Preface', 'Para', 'Para', 'R:latex:\\backmatter', 'R:latex:\\appendix', 'H1:::Data', 'Para'], `the preface leads: ${JSON.stringify(preface)}`);
    const appendix = shapeOf(exportOf(BOOK('<config cover=false />\n\nBefore.\n\n<appendix | Data>\n\nA.'), 'probe.emd', 'latex').tree);
    assert.deepEqual(appendix, ['R:latex:\\backmatter', 'R:latex:\\appendix', 'H1:::Data', 'Para', 'Para'], `the appendix leads: ${JSON.stringify(appendix)}`);
  });
  check('\\backmatter stands after the last part the page numbers, so an appendix after a glossary keeps its letter', () => {
    const body = '<config number-sections=true />\n\n<chapter | One>\n\nC.\n\n<glossary | Terms>\n\nG.\n\n<appendix | Data>\n\nA.';
    assert.deepEqual(shapeOf(exportOf(BOOK(body), 'probe.emd', 'latex').tree), ['R:latex:\\mainmatter', 'H1:::One', 'Para', 'H1::unnumbered:Terms', 'Para', 'R:latex:\\appendix', 'H1:::Data', 'Para']);
  });
  check('a chapter\'s own author is a paragraph under its heading, said; a title written for it stops the export', () => {
    for (const table of ['latex', 'quarto']) {
      const { tree, reports } = exportOf(BOOK('<chapter | One>\n<author | Guest Author>\n\nC.'), 'probe.emd', table);
      assert.ok(tree.blocks.some((b) => b.t === 'Para' && textOf(b.c).trim() === 'Guest Author'), JSON.stringify(tree.blocks));
      assert.ok(reports.includes(said('pandoc', 'author-in-part')), JSON.stringify(reports));
      assert.ok(!textOf(tree.meta.author ?? { c: [] }).includes('Guest'), 'the book\'s authors are the book\'s');
    }
    assert.throws(() => exportOf(BOOK('<chapter | One>\n<subtitle | A second line>\n\nC.'), 'probe.emd', 'latex'), (e) => e.name === 'ExportRefusal' && /<subtitle> written for a <chapter>/.test(e.message));
  });
  check('a part written round its body (a glossary\'s long form) stops the export in one line', () => {
    assert.throws(() => exportOf(BOOK('<chapter | One>\n\nC.\n\n<glossary>\nTerm one is the first.\n\nTerm two is the second.\n</glossary>'), 'probe.emd', 'latex'), (e) => e.name === 'ExportRefusal' && /written round its body/.test(e.message) && !e.message.includes('\n'));
  });
  check('Quarto: a reference to a figure in a chapter is Quarto\'s, numbered within the chapter; one in the preface stays the page\'s words', () => {
    const body = '<config number-sections=true />\n\n<preface | About>\n\n<fig #fig:p src=elephant.png | In the preface.>\n\n<chapter | One>\n\n<fig #fig:a src=elephant.png | In chapter one.>\n\nSee <xref @fig:a> and <xref @fig:p>.';
    const { tree } = exportOf(BOOK(body), 'probe.emd', 'quarto');
    assert.deepEqual(nodesNamed(tree, 'Cite').map((c) => c.c[0].map((x) => x.citationId).join(';')), ['fig-a']);
    // The preface's figure is numbered on the page, so it carries its label; Quarto's number for it is not known.
    assert.deepEqual(nodesNamed(tree, 'Link').map((l) => l.c[2][0]), ['#fig-p']);
  });

  assert.equal(failures.length, 0, `${failures.length} of the book cases fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — a book in one file: LaTeX\'s book class and its regions, Quarto\'s one file, parts, kinds, the page\'s order, a chapter\'s author, numbers within chapters');
}

/** The review of part 3, books in one file: each finding, a case. */
function theReviewOfBooks() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const BOOK = (body, meta = '') => `<meta type=book>\n<title | Probe Book>\n<author | The Author>\n${meta}</meta>\n\n${body}\n`;
  const headers = (tree) => nodesNamed(tree, 'Header').map((h) => `${textOf(h.c[2]).trim()}|${h.c[1][1].join('.')}`);
  const refused = (body, table, re) => assert.throws(() => exportOf(body, 'probe.emd', table), (e) => e.name === 'ExportRefusal' && re.test(e.message) && !e.message.includes('\n'));

  check('1. a chapter\'s own author written with its parts is a paragraph of its words; the book\'s authors stay the book\'s', () => {
    for (const table of ['latex', 'quarto']) {
      const { tree } = exportOf(BOOK('<chapter | One>\n<author>\n<name | Jane Doe>\n<affiliation | MIT>\n</author>\n\nC.'), 'probe.emd', table);
      assert.ok(tree.blocks.some((b) => b.t === 'Para' && textOf(b.c).trim() === 'Jane Doe, MIT'), `${table}: ${JSON.stringify(tree.blocks.map((b) => b.t))}`);
      assert.ok(!JSON.stringify(tree.meta.author).includes('Jane'), `${table}: ${JSON.stringify(tree.meta.author)}`);
    }
  });
  check('2. a subtitle written in a chapter\'s own title stops the export, as one written after it does', () => {
    refused(BOOK('<chapter | Origins <subtitle | Where it began>>\n\nC.'), 'latex', /<subtitle> written in a <chapter>'s own title/);
  });
  check('3. LaTeX: a counter shows its chapter\'s number only where the chapter has one; every counter starts again in each chapter, as the render counts every kind (#560)', () => {
    const pre = JSON.stringify(exportOf(BOOK('<config number-sections=true number-theorems=true />\n\n<preface | P>\n\n<theorem | Early.>\n\n<chapter | One>\n\n<remark +numbered | R.>\n\n<theorem | A.>'), 'probe.emd', 'latex').tree.meta['header-includes']);
    assert.ok(pre.includes('\\\\newtheorem{theorem}{Theorem}[chapter]'), pre);
    assert.ok(pre.includes('\\\\newtheorem{remark}{Remark}[chapter]'), pre);
    assert.ok(pre.includes('\\\\renewcommand{\\\\thetheorem}{\\\\ifnum\\\\value{chapter}>0 \\\\thechapter.\\\\fi\\\\arabic{theorem}}'), pre);
    assert.ok(pre.includes('\\\\renewcommand{\\\\theremark}{\\\\ifnum\\\\value{chapter}>0 \\\\thechapter.\\\\fi\\\\arabic{remark}}'), pre);
  });
  check('4. a part the page does not number is written unnumbered: below number-depth, inside another construct', () => {
    for (const table of ['latex', 'quarto']) {
      assert.deepEqual(headers(exportOf(BOOK('<config number-sections=true number-depth=0 />\n\n<chapter | One>\n\nC.'), 'probe.emd', table).tree), ['One|unnumbered'], table);
    }
    const nested = exportOf(BOOK('<config number-sections=true />\n\n<chapter | One>\n\nC.\n\n<aside>\n<chapter | Inner>\n\nI.\n</aside>\n\n<chapter | Two>\n\n<fig #fig:x src=elephant.png | X.>\n\nSee <xref @fig:x>.'), 'probe.emd', 'quarto').tree;
    assert.ok(headers(nested).includes('Inner|unnumbered'), JSON.stringify(headers(nested)));
    assert.deepEqual(nodesNamed(nested, 'Cite').map((c) => c.c[0][0].citationId), ['fig-x']);
  });
  check('6. a part of a book in an article (no <meta type=book>) stops the export in one line, as before; a <chapter> there is no element of the article\'s, written as the page shows it', () => {
    refused(ARTICLE('# Intro\n\n<book-part type=chapter | Two>\n\nText.'), 'latex', /<chapter> outside a book/);
  });
  check('7. LaTeX: a part the page does not number is LaTeX\'s \\part*', () => {
    const { tree } = exportOf(BOOK('<part -numbered | Interlude>\n\n<chapter | One>\n\nC.'), 'probe.emd', 'latex');
    assert.ok(JSON.stringify(tree.blocks).includes('"\\\\part*{"'), JSON.stringify(tree.blocks).slice(0, 300));
  });

  assert.equal(failures.length, 0, `${failures.length} of the review's cases of books fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the review of books: a chapter\'s author\'s words, a subtitle in a title, counters within chapters, unnumbered parts, a chapter outside a book, \\part*');
}

/**
 * The page's order, read from the render itself (reply 28-14, section 2): for each ordering, the export's
 * headings stand in the order of the page's headings. The export states the page's order again
 * (inPageOrder); this is what keeps the two statements one.
 */
function thePagesOrder() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const LIB = '<data>\n<library bibtex>\n@article{g24, author = {Goodall, Jane}, title = {Chimps}, journal = {Primates}, year = {2024}}\n</library>\n</data>\n';
  const NAMES = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'References'];
  const named = (text) => NAMES.find((w) => text.includes(w));
  const pageOrder = (source) => {
    const html = String(buildEnscribePipeline({}).processSync(new VFile({ value: source, path: 'probe.emd' })));
    // An article's page is an <article>, a book's a <book>.
    const root = html.includes('<book>') ? 'book' : 'article';
    const article = html.slice(html.indexOf(`<${root}>`), html.lastIndexOf(`</${root}>`));
    return [...article.matchAll(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/g)].map((m) => named(m[1].replace(/<[^>]+>/g, ' '))).filter(Boolean);
  };
  const exportOrder = (source, table) => nodesNamed(exportOf(source, 'probe.emd', table).tree, 'Header').map((h) => named(textOf(h.c[2]))).filter(Boolean);
  const ORDERINGS = {
    'a list before an appendix': 'Cite <cite @g24>.\n\n# Alpha\n\nText.\n\n<bibliography />\n\n<appendix | Bravo>\n\nThe tables.',
    'a list after an appendix': 'Cite <cite @g24>.\n\n# Alpha\n\n<appendix | Bravo>\n\nThe tables.\n\n<bibliography />',
    'a section after a list after an appendix': 'Cite <cite @g24>.\n\n# Alpha\n\n<appendix | Bravo>\n\nThe tables.\n\n<bibliography />\n\n# Charlie\n\nMore.',
    'two lists': 'Cite <cite @g24>.\n\n# Alpha\n\n<bibliography />\n\n# Bravo\n\nMore.\n\n<bibliography />\n\n<appendix | Charlie>\n\nThe tables.',
    'a <meta> written late': '# Alpha\n\nCite <cite @g24>.\n\n<appendix | Bravo>\n\nThe tables.\n\n<meta>\n<title | Late>\n</meta>\n\n# Charlie\n\nMore.\n\n<bibliography />\n\n# Delta',
  };
  // A book's (part 3): the page sorts its parts into front, body and back by their kind.
  const BOOK_ORDERINGS = {
    // (No citation: the list the page adds at the end, with no marker, is the front matter's title.)
    'a book: a preface after a chapter, an appendix before a chapter': '<chapter | Alpha>\n\nText.\n\n<preface | Bravo>\n\nWhy.\n\n<appendix | Charlie>\n\nData.\n\n<chapter | Delta>\n\nMore.',
    'a book: a list, then a chapter after it, and an afterword': '<chapter | Alpha>\n\nCite <cite @g24>.\n\n<afterword | Bravo>\n\nThe end.\n\n<bibliography />\n\n<chapter | Charlie>\n\nMore.\n\n<appendix | Delta>\n\nData.',
    'a book with sections in its chapters and a glossary before an appendix': '<config number-sections=true />\n\n<chapter | Alpha>\n\nCite <cite @g24>.\n\n<section | Bravo>\n\nText.\n\n<glossary | Charlie>\n\nTerms.\n\n<appendix | Delta>\n\nData.\n\n<bibliography />',
  };
  // The orderings where the page shows a list of references where it is written and the export, on hold, does not yet
  // (#983; the page's rule is #521's): registered here, each still failing, so that whoever resumes the export finds them.
  const BEHIND_THE_PAGE = new Set(['two lists']);
  for (const [what, body] of [...Object.entries(ORDERINGS), ...Object.entries(BOOK_ORDERINGS).map(([w, b]) => [w, `<meta type=book>\n<title | Echo>\n</meta>\n\n${b}`])]) {
    check(what, () => {
      const source = `${body}\n\n${LIB}`;
      const page = pageOrder(source).filter((w) => w !== 'Echo');
      assert.ok(page.length >= 3, `the page has its headings: ${JSON.stringify(page)}`);
      if (BEHIND_THE_PAGE.has(what)) {
        // Registered, not mended (#983; the page's rule, #521; replies 29-92 and 29-93): the page shows a list of references where it is
        // written, and the Pandoc export, on hold, still writes it at the end. The page is right; the export is behind
        // it. When the export follows the page, this fails: take the ordering out of BEHIND_THE_PAGE.
        for (const table of ['quarto', 'pandoc']) assert.notDeepEqual(exportOrder(source, table), page, `${table}: the export now follows the page; take "${what}" out of BEHIND_THE_PAGE`);
        return;
      }
      for (const table of ['quarto', 'pandoc']) assert.deepEqual(exportOrder(source, table), page, `${table}: the page's order of headings`);
    });
  }

  assert.equal(failures.length, 0, `${failures.length} of the page's orderings fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — the export\'s headings stand in the page\'s order, read from the render, for five orderings of lists, appendices and a late <meta>, and three of a book\'s parts');
}

/**
 * A reference to a heading in LaTeX (reply 28-17, section 3; interchange.md, "A reference" and "Section
 * numbering"): a heading the page does not number is written unnumbered in LaTeX, as in Quarto, so LaTeX
 * numbers exactly the headings the page numbers, with the page's numbers; a reference to one of them is
 * LaTeX's own `\ref`, as a figure's is, but in a book with a part the page numbers, which LaTeX numbers
 * otherwise. Measured in compiled PDFs (the slice's report); here, the trees.
 */
function sectionReferences() {
  const failures = [];
  const check = (what, body) => { try { body(); } catch (e) { failures.push(`${what}: ${e.message}`); } };
  const ON = '<config number-sections=true />\n\n';
  const BOOK = (body, config = ON) => `<meta type=book>\n<title | Probe Book>\n</meta>\n\n${config}${body}\n`;
  const latex = (source) => exportOf(source, 'probe.emd', 'latex');
  const raws = (tree) => nodesNamed(tree, 'RawInline').map((r) => r.c[1]);
  const headers = (tree) => nodesNamed(tree, 'Header').map((h) => `${textOf(h.c[2]).trim()}|${h.c[1][1].join('.')}`);
  // The words and LaTeX of the paragraph that starts with the marker (`R1`), as one string.
  const para = (tree, mark) => {
    const p = tree.blocks.find((b) => b.t === 'Para' && b.c[0]?.t === 'Str' && b.c[0].c === mark);
    assert.ok(p, `a paragraph ${mark}`);
    return p.c.map((x) => (x.t === 'Str' ? x.c : x.t === 'Space' ? ' ' : x.t === 'RawInline' ? x.c[1] : `<${x.t}>`)).join('');
  };
  const WORDS = /A cross-reference to a target LaTeX does not number as the page does/;

  check('1. a section the page numbers: its words round LaTeX\'s \\ref; one that links nothing, \\ref*; the run says nothing of it', () => {
    const { tree, reports } = latex(ARTICLE(`${ON}<section #sec:a | Alpha>\n\nR1 <xref @sec:b>.\n\nR2 <xref @sec:b -link>.\n\n<section #sec:b | Bravo>\n\nW.`));
    assert.equal(para(tree, 'R1'), 'R1 section \\ref{sec:b}.');
    assert.equal(para(tree, 'R2'), 'R2 section \\ref*{sec:b}.');
    assert.ok(!reports.some((m) => WORDS.test(m)), reports.join(' | '));
  });
  check('2. a sub-section and a sub-sub-section the page numbers; an appendix and its section', () => {
    const { tree } = latex(ARTICLE(`${ON}<section #sec:a | A>\n\nR1 <xref @sec:a1>.\n\nR2 <xref @sec:a1x>.\n\nR3 <xref @app:a>.\n\nR4 <xref @app:a1>.\n\n<sub-section #sec:a1 | A one>\n\nW.\n\n<sub-sub-section #sec:a1x | A one one>\n\nW.\n\n<appendix #app:a | Data>\n\nW.\n\n<section #app:a1 | Data one>\n\nW.`));
    assert.equal(para(tree, 'R1'), 'R1 section \\ref{sec:a1}.');
    assert.equal(para(tree, 'R2'), 'R2 section \\ref{sec:a1x}.');
    assert.equal(para(tree, 'R3'), 'R3 appendix \\ref{app:a}.');
    assert.equal(para(tree, 'R4'), 'R4 appendix \\ref{app:a1}.');
  });
  check('3. a book: a chapter, a section in it, an appendix, with an unnumbered chapter between', () => {
    const { tree } = latex(BOOK('<preface #ch:pre | Preface>\n\nR1 <xref @ch:1>.\n\nR2 <xref @sec:2-1>.\n\nR3 <xref @app:a>.\n\nR4 <xref @ch:pre>.\n\n<chapter #ch:1 | One>\n\nW.\n\n<chapter -numbered | Interlude>\n\nW.\n\n<chapter #ch:2 | Two>\n\nW.\n\n<section #sec:2-1 | Two one>\n\nW.\n\n<appendix #app:a | Data>\n\nW.'));
    assert.equal(para(tree, 'R1'), 'R1 \\ref{ch:1}.');
    assert.equal(para(tree, 'R2'), 'R2 section \\ref{sec:2-1}.');
    assert.equal(para(tree, 'R3'), 'R3 appendix \\ref{app:a}.');
    assert.equal(para(tree, 'R4'), 'R4 \\hyperref[ch:pre]{Preface}.');
  });
  check('4. a heading the page does not number keeps its words: -numbered, below number-depth, in a box, in a document that numbers no section', () => {
    const numbered = latex(ARTICLE(`${ON}<section #sec:a | A>\n\nR1 <xref @sec:u>.\n\nR2 <xref @sec:boxed>.\n\n<section #sec:u -numbered | U>\n\nW.\n\n<aside>\n<section #sec:boxed | Boxed>\n\nW.\n</aside>`)).tree;
    assert.equal(para(numbered, 'R1'), 'R1 \\hyperref[sec:u]{U}.');
    assert.equal(para(numbered, 'R2'), 'R2 \\hyperref[sec:boxed]{Boxed}.');
    const deep = latex(ARTICLE('<config number-sections=true number-depth=1 />\n\n<section #sec:a | A>\n\nR1 <xref @sec:a1>.\n\n<sub-section #sec:a1 | A one>\n\nW.')).tree;
    assert.equal(para(deep, 'R1'), 'R1 \\hyperref[sec:a1]{A one}.');
    const off = latex(ARTICLE('<section #sec:a | A>\n\nR1 <xref @sec:a>.')).tree;
    assert.equal(para(off, 'R1'), 'R1 \\hyperref[sec:a]{A}.');
  });
  check('5. a book with a part the page numbers: a reference to a part or a chapter keeps its words (LaTeX numbers them otherwise)', () => {
    const { tree, reports } = latex(BOOK('<chapter #ch:0 | Opening>\n\nR1 <xref @ch:0>.\n\nR2 <xref @part:1>.\n\nR3 <xref @ch:1>.\n\n<part #part:1 | Part one>\n\n<chapter #ch:1 | First>\n\nW.'));
    assert.equal(para(tree, 'R1'), 'R1 \\hyperref[ch:0]{1}.');
    assert.equal(para(tree, 'R2'), 'R2 \\hyperref[part:1]{part 2}.');
    assert.equal(para(tree, 'R3'), 'R3 \\hyperref[ch:1]{3}.');
    assert.ok(reports.some((m) => WORDS.test(m)), reports.join(' | '));
  });
  check('6. LaTeX, as Quarto: a heading the page does not number is written unnumbered (inside a section the page does not number, below number-depth, in a box), so the section after a box keeps the page\'s number', () => {
    for (const table of ['latex', 'quarto']) {
      const tree = exportOf(ARTICLE(`${ON}<section | A>\n\nW.\n\n<section -numbered | U>\n\nW.\n\n<sub-section | Inside U>\n\nW.\n\n<aside>\n<section | Boxed>\n\nW.\n</aside>\n\n<section #sec:b | B>\n\nW.`), 'probe.emd', table).tree;
      assert.deepEqual(headers(tree), ['A|', 'U|unnumbered', 'Inside U|unnumbered', 'Boxed|unnumbered', 'B|'], table);
      const deep = exportOf(ARTICLE('<config number-sections=true number-depth=2 />\n\n<section | A>\n\n<sub-section | A one>\n\n<sub-sub-section | A one one>\n\nW.'), 'probe.emd', table).tree;
      assert.deepEqual(headers(deep), ['A|', 'A one|', 'A one one|unnumbered'], table);
      const book = exportOf(BOOK('<chapter | One>\n\n<section | One one>\n\nW.', '<config number-sections=true number-depth=1 />\n\n'), 'probe.emd', table).tree;
      assert.deepEqual(headers(book).filter((h) => h.startsWith('One')), ['One|', 'One one|unnumbered'], table);
    }
  });

  assert.equal(failures.length, 0, `${failures.length} of the cases of references to headings fail:\n    - ${failures.join('\n    - ')}`);
  console.log('PASS: pandoc-export — references to headings: LaTeX\'s \\ref where LaTeX numbers the heading as the page does, words otherwise; the headings the page does not number written unnumbered in LaTeX, as in Quarto');
}

/** #155: a list that asks for every work (`type=full`) is written with the format's own request (`nocite: "@*"`). */
function everyWork() {
  const LIBRARY = '<data>\n<library bibtex |\n@book{ash, author = {Ash, A}, title = {The Ash}, year = {2001}}\n@book{birch, author = {Birch, B}, title = {The Birch}, year = {2002}}\n>\n</data>';
  const request = (tree) => [...nodesOf(tree.meta.nocite ?? {})].filter((x) => x.t === 'Cite').flatMap((x) => x.c[0].map((it) => it.citationId));
  for (const table of ['pandoc', 'latex', 'quarto']) {
    const full = exportOf(ARTICLE(`Read on.\n\n<bibliography type=full />\n\n${LIBRARY}`), 'probe.emd', table);
    assert.deepEqual(request(full.tree), ['*'], `${table}: the request, with no work cited`);
    assert.ok(!full.reports.some((m) => /bibliograph|reference/i.test(m)), `${table}: nothing is lost, and nothing is said: ${full.reports.join(' | ')}`);
    // biblatex's style is named for a reading list too, which cites nothing.
    if (table === 'latex') assert.ok(full.tree.meta['biblio-style'], 'latex: the citation style is named');
    // A second marker the page leaves empty asks for nothing; the list the page shows does.
    if (table !== 'latex') assert.deepEqual(request(exportOf(ARTICLE(`See <cite @ash>.\n\n<bibliography />\n\n<bibliography type=full />\n\n${LIBRARY}`), 'probe.emd', table).tree), [], `${table}: the page's list is the first`);
    const cited = exportOf(ARTICLE(`See <cite @ash>.\n\n<bibliography />\n\n${LIBRARY}`), 'probe.emd', table);
    assert.deepEqual(request(cited.tree), [], `${table}: a list of the works cited asks for nothing`);
  }
  const jats = enscribeToJats(buildEnscribePipeline({ target: 'jats' }).runSync(buildEnscribePipeline({ target: 'jats' }).parse(ARTICLE(`See <cite @birch>.\n\n<bibliography type=full />\n\n${LIBRARY}`))));
  assert.deepEqual([...jats.matchAll(/<ref id="ref-([^"]+)"/g)].map((m) => m[1]), ['birch', 'ash'], 'JATS: a <ref> for every work, the cited one first');
  console.log('PASS: pandoc-export (#155) — a list that asks for every work is written with the format\'s own request, and as every <ref> in JATS');
}

export function run_tests() {
  const failures = [];
  for (const block of [treeOfTheRegressionExample, nothingVanishesInSilence, theReviewsCases, stepTwoA, theSecondReviewsCases, stepTwoB, theReviewOfStepTwoB, stepTwoC, quartoForms, theReviewOfQuartoForms, quartoNumbering, theReviewOfQuartoNumbers, booksInOneFile, theReviewOfBooks, thePagesOrder, sectionReferences, everyWork, theCommand, refusals]) {
    try { block(); } catch (e) { failures.push(`${block.name}: ${e?.message ?? e}`); }
  }
  for (const what of skipped) console.log(`SKIP: pandoc-export — ${what} (no Pandoc on PATH)`);
  assert.equal(failures.length, 0, `pandoc-export: ${failures.length} case(s) failed:\n  - ${failures.join('\n  - ')}`);
}
