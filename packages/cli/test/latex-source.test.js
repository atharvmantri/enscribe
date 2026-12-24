// The reading of a LaTeX file before Pandoc's (src/latex-source.js; notes/specs/interchange.md, "Restated
// forms"; #744, #745, #746, #747, #671). These cases hold that:
//
//   the list      each form of RESTATED has a probe here, measured with Pandoc below;
//   the text      each form is restated as the table says, and nothing else of the text changes; every
//                 line keeps its number, its end behind a `%`, so that no blank line ends a paragraph; mathematics, literal text, comments, the preamble, and a form
//                 whose arguments are not all there are left alone;
//   no form       every LaTeX file of this repository's tests comes back the same to the byte, but the one
//                 that is named here;
//   damage        a file cut or damaged anywhere never throws, and keeps its lines;
//   the facts     where \begin{document} is, the files read in and where they stand, the comments;
//   Pandoc        each form, as an author writes it, is misread by Pandoc, and restated is read right.
//                 THIS CASE FAILS WHEN PANDOC LEARNS A FORM: the form then leaves RESTATED and the spec's
//                 table (condition 1 of the rule);
//   read in       a file read in gets the same step, however it is named; Pandoc's words and log name the
//                 author's files, and nothing is written beside them;
//   rows          the rows of a table that stand in a file of their own are set where they are read in (#789);
//   a stop        when Pandoc stops, the line names the files read in, where the fault can stand too.
//
// The cases that need Pandoc are skipped with none, and each is named.
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { runPandoc, pandocVersion, pandocNodes, PandocError } from '../src/pandoc-import.js';
import { RESTATED, restateLatex, restatedFiles, latexSourceFacts, readInFiles, droppedNoteWords, usesOf, usesOfFile } from '../src/latex-source.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..');
const FORMS = [...Object.keys(RESTATED.boxes), ...Object.keys(RESTATED.rules), ...Object.keys(RESTATED.floats), ...RESTATED.long, ...RESTATED.names, ...RESTATED.rows.map((name) => `${name} among rows`), ...RESTATED.addresses, ...RESTATED.signs.map((name) => `${name} between two signs`), ...Object.keys(RESTATED.bold)];

const lines = (text) => text.split('\n').length;
const texFiles = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.name === 'node_modules' || e.name === 'site' || e.name.startsWith('.')) return [];
  return e.isDirectory() ? texFiles(join(dir, e.name)) : /\.(?:tex|latex)$/.test(e.name) ? [join(dir, e.name)] : [];
});

/** What a Pandoc tree holds, in order, as short lists: a table's id, caption and rows; a figure's; any other block's words. */
function held(tree) {
  const words = (nodes) => [...pandocNodes({ blocks: nodes })].map(({ node }) => (node.t === 'Str' ? node.c : node.t === 'Code' ? node.c[1] : /Space|SoftBreak/.test(node.t) ? ' ' : node.t === 'Image' ? `(${node.c[2][0]})` : '')).join('').replace(/\)image\b/g, ')').replace(/\s+/g, ' ').trim(); // `image` is Pandoc's own text for a picture outside a figure's first level
  const rows = (c) => [...c[3][1], ...c[4].flatMap((b) => [...b[2], ...b[3]]), ...c[5][1]].map((r) => r[1].map((cell) => words(cell[4])).join(' | '));
  const of = (block) => {
    if (block.t === 'Table') return [['table', block.c[0][0], words(block.c[1][1]), ...rows(block.c)]];
    if (block.t === 'Figure') return block.c[2].some((b) => b.t === 'Table') ? block.c[2].flatMap(of) : [['figure', block.c[0][0], words(block.c[1][1]), words(block.c[2])]];
    if (block.t === 'Div') return block.c[1].flatMap(of);
    const text = words([block]);
    return text ? [['words', text]] : [];
  };
  return tree.blocks.flatMap(of);
}

// Each form as an author writes it, and what it holds. A float form holds a caption and a label; a box and a
// rule stand in a table that has them.
const TABULAR = '\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n1 & 12 & 3 \\\\\n\\end{tabular}';
const PICTURE = '\\includegraphics{river.png}';
const OTTERS = ['table', 'tab:a', 'Otters', 'Night | a | b', '1 | 12 | 3'];
const RIVER = ['figure', 'fig:a', 'A river', '(river.png)'];
const inTable = (body) => `\\begin{table}\n\\caption{Otters}\\label{tab:a}\n${body}\n\\end{table}\n`;
const ruled = (rule) => inTable(`\\begin{tabular}{lrr}\nNight & a & b \\\\ ${rule}\n1 & 12 & 3 \\\\\n\\end{tabular}`);
// The files beside the probes: a table, and parts of one, as a program that makes them writes them.
const BESIDE = { 'otters.tex': inTable(TABULAR), 'rows.tex': '% made by a program\n1 & 12 & 3 \\\\ % first\n\n2 & 9 & 4 \\\\\n', 'cells.tex': '12 & 3\n', 'cell.tex': '12\n', 'rows.txt': '1 & 12 & 3 \\\\\n',
  'ref.tex': '[Ref] & 7 & 8 \\\\\n', 'amp.tex': '\\url{http://a.b/?x=1&y=2} & 9 & 4 \\\\\n', 'words.tex': '\ufeff1 & 12 & 3 \\\\\n\\url{http://a.b/%20c} & 9 & 4 \\\\\n\nSeal & It sleeps.\n\nIt eats. & 5 \\\\' };
const panel = (rule) => [inTable(`\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n1 & 12 & 3 \\\\\n${rule}\n\\multicolumn{3}{l}{Panel} \\\\\n${rule}\n2019 & 9 & 4 \\\\\n${rule.includes('[') ? rule : `${rule}[1pt]`}\n[0,10] & 5 & 6\n\\end{tabular}`), [[...OTTERS, 'Panel', '2019 | 9 | 4', '[0,10] | 5 | 6']]];
const PROBES = {
  resizebox: [[inTable(`\\resizebox{\\textwidth}{!}{%\n${TABULAR}}`), [OTTERS]], [inTable(`\\resizebox*{5cm}{!}{${TABULAR}}`), [OTTERS]]],
  scalebox: [[inTable(`\\scalebox{0.8}{${TABULAR}}`), [OTTERS]], [inTable(`\\scalebox{0.8}[1]{${TABULAR}}`), [OTTERS]]],
  rotatebox: [[inTable(`\\rotatebox{90}{${TABULAR}}`), [OTTERS]], [`\\begin{figure}\n\\rotatebox[origin=c]{90}{${PICTURE}}\n\\caption{A river}\\label{fig:a}\n\\end{figure}\n`, [RIVER]]],
  adjustbox: [[inTable(`\\adjustbox{max width=\\textwidth}{%\n${TABULAR}}`), [OTTERS]]],
  input: [['\\input otters\n', [OTTERS]], ['\\input otters.tex % why\n\nWords.\n', [OTTERS, ['words', 'Words.']]]],
  'input among rows': [
    ...['tabular}{lrr}', 'tabular*}{5cm}{lrr}', 'tabularx}{5cm}{lrr}'].map((table) => [inTable(`\\begin{${table}\nNight & a & b \\\\ \\hline\n\\input{rows}\n\\end{${table.split('}')[0]}}`), [[...OTTERS, '2 | 9 | 4']]]),
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n\\input rows\n\\end{tabular}'), [[...OTTERS, '2 | 9 | 4']]],
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n\\input{rows.txt}\n\\end{tabular}'), [OTTERS]],
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n1 & \\input{cells} \\\\\n2 & 9 & 4\n\\end{tabular}'), [[...OTTERS, '2 | 9 | 4']]],
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n\\input{words}\n\\end{tabular}'), [[...OTTERS.slice(0, 4), '1 | 12 | 3', 'http://a.b/%20c | 9 | 4', 'Seal | It sleeps.It eats. | 5']]],
    // Rows that hold a web address with an `&`: before the rows were set in, the first of them came in, in one cell, under the caption (#800).
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n\\input{amp}\n\\end{tabular}'), [[...OTTERS.slice(0, 4), 'http://a.b/?x=1&y=2 | 9 | 4']]],
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\\input{rows}\n\\input{ref}\n\\addlinespace\n\\input{rows.txt}\n\\end{tabular}'), [[...OTTERS, '2 | 9 | 4', '[Ref] | 7 | 8', '1 | 12 | 3']]],
    ['\\begin{longtable}{lrr}\n\\caption{Otters}\\label{tab:a}\\\\\nNight & a & b \\\\ \\hline\n\\endhead\n\\hline Sum & 21 & 7 \\\\\n\\endlastfoot\n\\input{rows}\n\\end{longtable}\n', [[...OTTERS, '2 | 9 | 4', 'Sum | 21 | 7']]],
  ],
  '@@input among rows': [
    ...['\\@@input rows', '\\@@input{rows}', '\\@@input rows.tex'].map((reads) => [inTable(`\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n${reads}\n\\hline\n\\end{tabular}`), [[...OTTERS, '2 | 9 | 4']]]),
    [inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n1 & \\@@input cell & 3 \\\\\n\\end{tabular}'), [OTTERS]], // one cell's words, which Pandoc reads right by an \\input
  ],
  // Each command of a web address, with each sign that Pandoc misreads in one, in a row's first cell and in a later one.
  ...Object.fromEntries(Object.entries({
    url: [['\\url{http://a.b/%20c}', 'http://a.b/%20c'], ['\\url{http://a.b/?x=1&y=2}', 'http://a.b/?x=1&y=2']],
    href: [['\\href{http://a.b/%20c}{Data}', 'Data'], ['\\href{http://a.b/?x=1&y=2}{Data}', 'Data']],
    nolinkurl: [['\\nolinkurl{a.b/%20c}', 'a.b/%20c'], ['\\nolinkurl{a.b/?x=1&y=2}', 'a.b/?x=1&y=2']],
    path: [['\\path{a%b}', ''], ['\\path{a&b}', '']],
  }).map(([name, signs]) => [name, signs.map(([address, words]) => [inTable(`\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n${address} & 9 & 4 \\\\\n1 & 12 & ${address} \\\\\n5 & 6 & 7\n\\end{tabular}`), [[...OTTERS.slice(0, 4), `${words} | 9 | 4`, `1 | 12 | ${words}`, '5 | 6 | 7']]])])),
  // A web address between two signs, which Pandoc does not read: in the text it stops, in a table the address is lost
  // with no word (#814). Restated in braces; in a table with a `%` escaped as one in braces is (#797).
  ...Object.fromEntries(['url', 'nolinkurl'].map((name) => [`${name} between two signs`, [
    [`Data at \\${name}|http://a.b/c| here.\n`, [['words', 'Data at http://a.b/c here.']]],
    [inTable(`\\begin{tabular}{lrr}\nNight & a & b \\\\ \\hline\n\\${name}|http://a.b/c| & 9 & 4 \\\\\n1 & 12 & \\${name}+http://a.b/%20d+ \\\\\n\\end{tabular}`),
      [[...OTTERS.slice(0, 4), 'http://a.b/c | 9 | 4', '1 | 12 | http://a.b/%20d']]],
  ]])),
  cline: [[ruled('\\cline{2-3}'), [OTTERS]], [ruled('\\cline{1-1} \\cline{3-3}'), [OTTERS]]],
  // bm's bold in the text, outside mathematics: Pandoc leaves it out with all it holds (#908).
  bm: [['A \\bm{cup} here.\n', [['words', 'A cup here.']]], ['A \\bm{bold cup} and \\bm{tea}.\n', [['words', 'A bold cup and tea.']]]],
  // A heading across the columns, and a number a row begins with, after the space or the dashed rule.
  addlinespace: ['\\addlinespace', '\\addlinespace[4pt]'].map(panel),
  hdashline: ['\\hdashline', '\\hdashline[1pt/2pt]'].map(panel),
  cmidrule: [[ruled('\\cmidrule{2-3}'), [OTTERS]], [ruled('\\cmidrule(lr){1-1}\\cmidrule[1pt](l{2pt}r{2pt}){2-3}'), [OTTERS]]],
  ...Object.fromEntries(Object.entries({ 'table*': '[t]', sidewaystable: '', 'sidewaystable*': '[p]', wraptable: '[12]{r}[1pt]{0.4\\textwidth}' })
    .map(([name, args]) => [name, [[`\\begin{${name}}${args}\n\\caption{Otters}\\label{tab:a}\n${TABULAR}\n\\end{${name}}\n`, [OTTERS]]]])),
  ...Object.fromEntries(Object.entries({ sidewaysfigure: '', 'sidewaysfigure*': '[p]', wrapfigure: '{r}{0.4\\textwidth}' })
    .map(([name, args]) => [name, [[`\\begin{${name}}${args}\n${PICTURE}\n\\caption{A river}\\label{fig:a}\n\\end{${name}}\n`, [RIVER]]]])),
  longtable: [
    ['\\begin{longtable}{lrr}\n\\caption{Otters}\\label{tab:a}\\\\\n\\hline Night & a & b \\\\ \\hline\n\\endfirsthead\n\\hline Night & a & b \\\\ \\hline\n\\endhead\n1 & 12 & 3 \\\\\n\\end{longtable}\n', [OTTERS]],
    ['\\begin{longtable}{lrr}\n\\caption{Otters}\\label{tab:a}\\\\\nNight & a & b \\\\ \\hline\n\\endhead\n\\hline \\multicolumn{3}{r}{more} \\\\\n\\endfoot\n\\hline\n\\endlastfoot\n1 & 12 & 3 \\\\\n\\end{longtable}\n', [OTTERS]],
    ['\\begin{longtable}{lrr}\n\\caption{Otters}\\label{tab:a}\\\\\nNight & a & b \\\\ \\hline\n\\endhead\n\\hline Sum & 12 & 3 \\\\\n\\endfoot\n1 & 12 & 3\n\\end{longtable}\n', [[...OTTERS, 'Sum | 12 | 3']]],
    ['\\begin{longtable}{lrr}\nNight & a & b \\\\ \\hline\n\\endhead\n\\hline \\multicolumn{3}{l}{Note} \\\\\n\\endlastfoot\n1 & 12 & 3 \\\\[2pt]\n\\caption{Otters}\\label{tab:a}\n\\end{longtable}\n', [[...OTTERS, 'Note', ' |  | ']]], // the empty row is Pandoc's, for a closing caption
    // As Pandoc's own writer sets one.
    ['\\begin{longtable}{lrr}\n\\caption{Otters}\\label{tab:a}\\tabularnewline\n\\toprule\\noalign{}\nNight & a & b \\\\\n\\midrule\\noalign{}\n\\endfirsthead\n\\toprule\\noalign{}\nNight & a & b \\\\\n\\midrule\\noalign{}\n\\endhead\n\\bottomrule\\noalign{}\n\\endlastfoot\n1 & 12 & 3 \\\\\n\\end{longtable}\n', [OTTERS]],
  ],
};
const documentOf = (body) => `\\documentclass{article}\n\\usepackage{graphicx,booktabs,longtable,rotating,wrapfig}\n\\begin{document}\n${body}\\end{document}\n`;

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { const note = body(); passed.push(note ? `${name} (${note})` : name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };
  const inFolder = (files, body) => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-latex-source-'));
    try {
      for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); }
      return body(dir);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  };

  check('each form on the list has its probe in this file, and each probe its form', false, () => {
    assert.deepEqual(Object.keys(PROBES).sort(), [...FORMS].sort());
  });

  check('each form is restated as the table says, and nothing else of the text changes', false, () => {
    const cases = [
      // A box: what it holds, in its braces. A comment in it, and the brace in the comment, stay.
      ['\\resizebox{0.9\\textwidth}{!}{%\n\\begin{tabular}{l}a\\end{tabular} % }\n}', '\\mbox{}{%\n\\begin{tabular}{l}a\\end{tabular} % }\n}'],
      ['\\resizebox{a}% one }\n  {!}%\n  {x \\textbf{y}} z', '%\n%\n\\mbox{}{x \\textbf{y}} z'],
      ['\\scalebox{0.5}[2]{\\scalebox{2}{x}}', '\\mbox{}{\\mbox{}{x}}'],
      ['\\scalebox{.5}{\\url{http://a.b/c%20d}} x', '\\mbox{}{\\url{http://a.b/c%20d}} x'],
      ['\\rotatebox[origin=c]{90}{x}', '\\mbox{}{x}'],
      ['\\adjustbox{max width=\\textwidth, trim={0 0 1 1}, center}%\n{x}', '%\n\\mbox{}{x}'],
      ['\\resizebox{\\labelwidth}{!}{x}', '\\mbox{}{x}'],
      // The name of a file read in: in braces, to a space or a line's end.
      ['a \\input part.tex b', 'a \\input{part.tex} b'],
      ['\\input\n  ../sub/a_b-1\n\nb', '%\n\\input{../sub/a_b-1}\n\nb'],
      ['\\input "part" % why', '\\input{"part"} % why'],
      // A `%` in a web address in a table, which Pandoc takes for a comment there; one that is written already, in literal text or in a comment stays.
      ['\\begin{tabular}{l}\n\\url{a%b%%c} \\href {a%b}{50\\% x}\\footnote{\\nolinkurl{a%b}} \\path|a%b| % \\url{a%b}\n\\end{tabular}', '\\begin{tabular}{l}\n\\url{a\\%b\\%\\%c} \\href {a\\%b}{50\\% x}\\footnote{\\nolinkurl{a\\%b}} \\path|a\\%b| % \\url{a%b}\n\\end{tabular}'],
      ['\\begin{tabular}{l}\\href\\site{Data} & 9 \\\\ \\end{tabular}', '\\begin{tabular}{l}\\href\\site{Data} & 9 \\\\ \\end{tabular}'],
      ['\\begin{tabular}{l}\n\\url{a?x=1&y=2\\&z} \\href{a&b}{c} & \\path|a&b| % \\url{a&b}\n\\end{tabular} \\url{a&b}', '\\begin{tabular}{l}\n\\url{a?x=1\\&y=2\\&z} \\href{a\\&b}{c} & \\path|a\\&b| % \\url{a&b}\n\\end{tabular} \\url{a&b}'],
      ['\\begin{longtable}{l}\\url{a\\%b} \\verb|\\url{a%b}| $x % y\n$\\end{longtable} \\url{a%b}', '\\begin{longtable}{l}\\url{a\\%b} \\verb|\\url{a%b}| $x % y\n$\\end{longtable} \\url{a%b}'],
      // A web address between two signs: in braces, in the text and in a table; in a table its `%` and `&` escaped too.
      ['see \\url|http://a.b/c| and \\nolinkurl +a b+, \\url\n!a%20b!', 'see \\url{http://a.b/c} and \\nolinkurl {a b}, \\url\n{a%20b}'],
      ['\\begin{tabular}{l}\n\\url|a%b&c| & \\nolinkurl!x%y! \\\\\n\\end{tabular}', '\\begin{tabular}{l}\n\\url{a\\%b\\&c} & \\nolinkurl{x\\%y} \\\\\n\\end{tabular}'],
      // bm's bold in the text: what it holds in bold, each piece of mathematics in it bold as mathematics (#908).
      ['\\bm{$r\\in\\{25,26\\}$}', '\\textbf{$\\bm{r\\in\\{25,26\\}}$}'],
      ['a \\bm{cup $x$ and \\(y\\)} b', 'a \\textbf{cup $\\bm{x}$ and \\(\\bm{y}\\)} b'],
      ['a \\bm {two\nlines} b', 'a \\textbf {two\nlines} b'],
      // A short rule: a rule.
      ['\\begin{tabular}{l}a \\\\ \\cline{1-2} \\cmidrule[1pt](l{2pt}r){3-4}\nb\\end{tabular}', '\\begin{tabular}{l}a \\\\ \\hline  \\hline \nb\\end{tabular}'],
      ['\\begin{tabular}{l}a \\\\ \\cmidrule %\n (lr) {1-2} b\\end{tabular}', '\\begin{tabular}{l}a \\\\ %\n\\hline  b\\end{tabular}'],
      ['\\begin{tabular}{l}a \\\\ \\addlinespace\n\\multicolumn{2}{l}{B} \\\\ \\addlinespace[4pt] 1 \\\\ \\hdashline \\hdashline[1pt/2pt]\n2\\end{tabular}', '\\begin{tabular}{l}a \\\\ \\hline \n\\multicolumn{2}{l}{B} \\\\ \\hline  1 \\\\ \\hline  \\hline \n2\\end{tabular}'],
      // A row that begins with a bracket after a rule: Pandoc takes it for the rule's option, but behind a `\\/`.
      ['\\begin{tabular}{l}a \\\\ \\addlinespace[2pt] % why\n[0,10) \\\\ \\cline{1-1}[A] \\\\ \\hdashline\\relax[B]\\end{tabular}', '\\begin{tabular}{l}a \\\\ \\hline \\/ % why\n[0,10) \\\\ \\hline \\/[A] \\\\ \\hline \\relax[B]\\end{tabular}'],
      // A float: its plain kind, its placement kept.
      ['\\begin{table*}[t]% why\n\\begin{tabular}{l}a\\end{tabular}\\end{table*}', '\\begin{table}[t]% why\n\\begin{tabular}{l}a\\end{tabular}\\end{table}'],
      ['\\begin{wrapfigure}[10]{r}[5pt]{0.4\\textwidth}\nx\n\\end{wrapfigure}', '\\begin{figure}\nx\n\\end{figure}'],
      ['\\begin{table*}\\resizebox{1cm}{!}{\\begin{tabular}{l}a\\\\\\cline{1-1}\\end{tabular}}\\end{table*}', '\\begin{table}\\mbox{}{\\begin{tabular}{l}a\\\\\\hline \\end{tabular}}\\end{table}'],
      // A long table: the second heading and the page's foot go, the last foot's row moves to the end, on its line.
      ['\\begin{longtable}{l}\nH \\\\\n\\endfirsthead\nH2 \\\\\n\\endhead\np \\\\\n\\endfoot\n\\hline % why\nF, \\emph{f}\\itshape%\ng \\\\\n\\endlastfoot\n1 \\\\\n2\n\\end{longtable}',
        '\\begin{longtable}{l}\nH \\\\\n\\endfirsthead%\n%\n%\n%\n%\n%\n%\n%\n\n1 \\\\\n2\n\\\\ \\hline  F, \\emph{f}\\itshape g \\\\ \\end{longtable}'],
      // A foot that holds no row stands, but for its mark.
      ['\\begin{longtable}{l}\nH \\\\\n\\endfirsthead\nH2 \\\\\n\\endhead\n\\specialrule{1pt}{0pt}{0pt}\\addlinespace[2pt]\n\\endlastfoot\n1 \\\\[2pt] \\midrule[1pt]\n\\end{longtable}',
        '\\begin{longtable}{l}\nH \\\\\n\\endfirsthead%\n%\n\n\\specialrule{1pt}{0pt}{0pt}\\hline \n{}\n1 \\\\[2pt] \\midrule[1pt]\n\\end{longtable}'],
    ];
    for (const [before, after] of cases) {
      const body = (x) => documentOf(`${x}\n`);
      assert.equal(restateLatex(body(before)).text, body(after), `in a document: ${before}`);
      assert.equal(restateLatex(before).text, after, `in a file that another reads in: ${before}`);
      assert.equal(lines(after), lines(before), 'the case itself keeps its lines');
    }
  });

  check('what is no such form is left alone', false, () => {
    const alone = [
      '$\\begin{array}{cc} a & b \\\\ \\cline{1-2} \\end{array}$', '\\[ \\resizebox{1cm}{!}{x} \\]', '\\begin{align}\\begin{array}{c}a\\\\\\cline{1-1}\\end{array}\\end{align}',
      '\\begin{eqnarray}\\begin{array}{c}a\\\\\\cline{1-1}\\end{array}\\end{eqnarray}', '\\begin{alignat*}{2} x &= \\resizebox{1cm}{!}{$y$} \\end{alignat*}',
      '\\begin{verbatim}\n\\cline{1-2}\n\\end{verbatim}', '\\begin{Verbatim}[fontsize=\\small]\necho $H { \\cline{1-2}\n\\end{Verbatim}', '\\begin{lstlisting}\n\\begin{table*}\n\\end{lstlisting}', '\\verb|\\cline{1-2}|',
      '% \\begin{table*} \\cline{1-2}', '\\url{http://a.b/%7Ec\\cline}',
      // A web address between two signs that Pandoc would not read in braces either: by `\\path`, or with a brace in it; and one never closed.
      '\\path|a/b|', '\\url|a{b|', '\\url|a}b|', '\\url|a b', '\\verb|\\url!a!|',
      // Not all there, or not in braces.
      '\\resizebox{a}{b}', '\\resizebox{a}{b}\\foo', '\\resizebox ab{c}', '\\let\\old\\cline', '\\renewcommand{\\cline}[1]{x}', '\\cmidrule 2', '\\scalebox{2}\n\n{x}',
      '\\begin{wrapfigure}{r} x \\end{wrapfigure}', '\\begin{table*} x', 'x \\end{table*}', '\\newenvironment{wide}{\\begin{table*}}{\\end{table*}}',
      // An \input whose name ends where no one can say.
      '\\input\\jobname-x b', '\\input part\\relax', '\\input a#1 b', '\\input "a b" c', '\\input a%\nb', '\\input~part', '\\input $x$', '\\include part', '\\input{part} b', '{\\input part}', '\\newcommand{\\chap}{\\input chapters/}', '% \\input part\n',
      // What fancyvrb sets as typed.
      '\\Verb|\\input part | \\Verb*!\\rotatebox{90}{x}!', '\\begin{BVerbatim}\n\\input part\n\\end{BVerbatim}',
      // A box whose options hold more than typesetting.
      '\\adjustbox{tabular=ll}{A & 1 \\\\ B & 2 \\\\}', '\\adjustbox{max width=3cm, precode={Extra words }}{x}',
      '\\adjustbox{caption={A wide table},label={tab:w},float=table}{\\begin{tabular}{l}a\\end{tabular}}',
      // What Pandoc would misread restated: a drawing, whose commands would come in as words; a float with two captions,
      // of which it keeps one; a table's caption with no table it reads; a file that is not known.
      '\\scalebox{0.7}{\\begin{picture}(100,50)\\put(10,20){\\line(1,0){30}}\\end{picture}}', '\\resizebox{1cm}{!}{\\input{fig.pdf_tex}}', '\\scalebox{0.6}{\\tikz \\draw (0,0) -- (1,1);}',
      '\\begin{table*}\\caption{A}\\begin{tabular}{l}a\\end{tabular}\\caption{B}\\begin{tabular}{l}b\\end{tabular}\\end{table*}',
      '\\begin{table*}\\caption{A}\\includegraphics{a.png}\\end{table*}',
      // Pandoc reads these long tables right: one heading.
      '\\begin{longtable}{l}\nH \\\\\n\\endhead\n1 \\\\\n\\end{longtable}', '\\begin{longtable}{l}\nH \\\\\n\\endfirsthead\n1 \\\\\n\\end{longtable}',
      '\\begin{table}x\\end{table}', '\\begin{figure*}x\\end{figure*}',
      // A rule outside a table, where LaTeX itself stops.
      'a \\addlinespace b', 'a \\hdashline[1pt/1pt] b', 'a \\cline{1-2} b',
      // bm's bold inside mathematics, which Pandoc keeps and the page's mathematics reads; and one not all there.
      '$\\bm{\\beta} = 1$', '\\[ \\bm{x} \\]', '\\begin{equation}\\bm{x}\\end{equation}', '\\(\\bm{x}\\)', 'a \\bm b', 'a \\bm',
    ];
    for (const text of alone) assert.deepEqual(restateLatex(`${text}\n`), { text: `${text}\n`, entries: [] }, text);
    // A wide table whose file holds no table Pandoc reads: its caption would go without a word.
    const reads = '\\begin{table*}\\caption{A}\\input{t}\\end{table*}';
    assert.equal(restateLatex(reads, [{ name: 't.tex', text: '\\begin{tblr}{l} a \\end{tblr}' }]).text, reads);
    assert.notEqual(restateLatex(reads, [{ name: 't.tex', text: '\\begin{tabular}{l} a \\end{tabular}' }]).text, reads);
    // The preamble holds settings and the author's own commands.
    const own = '\\documentclass{article}\n\\newcommand{\\wide}[1]{\\resizebox{\\textwidth}{!}{#1}}\n\\begin{document}\n\\wide{x}\n\\end{document}\n';
    assert.equal(restateLatex(own).text, own, 'a command of the author\'s own, in the preamble');
    // A document that defines \bm itself: Pandoc reads the author's definition, so it is left as it stands.
    for (const def of ['\\newcommand{\\bm}[1]{\\mathbf{#1}}', '\\renewcommand\\bm[1]{\\textbf{#1}}', '\\def\\bm#1{\\textbf{#1}}', '\\let\\bm\\boldsymbol', '\\DeclareRobustCommand{\\bm}[1]{#1}']) {
      const doc = `\\documentclass{article}\n${def}\n\\begin{document}\nA \\bm{cup} here.\n\\end{document}\n`;
      assert.equal(restateLatex(doc).text, doc, `\\bm the document defines itself: ${def}`);
    }
    // But for an \input with no braces, which Pandoc does not read there; and in a file that the preamble reads in.
    assert.equal(restateLatex(`\\input defs\n${own}`).text, `\\input{defs}\n${own}`, 'an \\input in the preamble');
    assert.equal(restateLatex('\\input more\n\\newcommand{\\x}{\\cline{1-2}}\n', [], 'preamble').text, '\\input{more}\n\\newcommand{\\x}{\\cline{1-2}}\n', 'a file of the preamble');
  });

  check('the rows of a table that stand in a file of their own are set where they are read in, on that line', false, () => {
    const files = Object.entries({
      ...BESIDE, 'cell.tex': '12.5\n', 'rule.tex': '\\hline\n', 'tab.tex': TABULAR, 'sum.tex': '\\input{rows}\n\\midrule\nSum & 21 & 7 \\\\\n', 'only.tex': '  \\input{rows}\n',
      'old.tex': '1 & 2 & 3 \\\\ \\endinput no\n9 & 9 & 9 \\\\\n', 'names.tex': 'Age & 1 \\\\ \\midrule% why\nName & \\itshape%\nx%\n\\textbf{y} \\\\\n', 'ref.tex': '[Ref] & 5 \\\\\n', 'brace.tex': '{(1)} & {(2)} \\\\\n', 'star.tex': '* & 5 \\\\\n',
      'own.tex': 'x & y \\\\\n\\@@input rows\n', 'cr.tex': 'a & b \\cr\nc & d \\cr\n', 'round.tex': '\\begin{tabular}{l}\\input{round}\\end{tabular} & 1 \\\\\n', 'self.tex': 'a & b \\\\\n\\input{self}\n', 'ruled.tex': 'a & \\scalebox{.5}{b} \\\\ \\cmidrule(lr){1-2}\n',
      'words.tex': '\ufeffa & One. % why\n\n\n  Two \\parbox{1cm}{x\n\ny}.\n\n\\\\\r\n\r\n\\url{http://a.b/%20c%\\%d} & \\verb|%| 5\\%$x % no\n$ \\\\ % last',
    }).map(([name, text]) => ({ name, text }));
    const ROWS = '\\/1 & 12 & 3 \\\\ 2 & 9 & 4 \\\\';
    const cases = [
      ['\\input{rows}', `${ROWS} `], ['\\input rows', `${ROWS} `], ['\\input{rows.tex}% why', `${ROWS} % why`], ['\\input{rows.txt}', '\\/1 & 12 & 3 \\\\ '],
      ['\\input\n  {rows} 3 & 4 & 5', `%\n${ROWS}  3 & 4 & 5`], ['1 & \\input{cells} \\\\', '1 & \\/12 & 3  \\\\'],
      ['\\input{sum}', `${ROWS} \\midrule Sum & 21 & 7 \\\\ `], ['\\input{only}', `${ROWS} `],
      // A command before the rows, or before a comment in them, does not run into a word; a bracket is no option of it, and a number not its argument.
      ['\\midrule\\input{cells} \\\\', '\\midrule \\/12 & 3  \\\\'], ['\\input{names}', 'Age & 1 \\\\ \\midrule Name & \\itshape x\\textbf{y} \\\\ '],
      ['\\midrule \\input{ref}', '\\midrule \\/[Ref] & 5 \\\\ '], ['\\input{star}', '\\/* & 5 \\\\ '],
      ['\\addlinespace\\input{brace}', '\\hline  \\/{(1)} & {(2)} \\\\ '],
      // LaTeX's own \\@@input: the rows, and an \\input where the file holds none.
      ['\\@@input rows', `${ROWS} `], ['\\@@input{rows}\\hline', `${ROWS} \\hline`], ['\\input{own}', `x & y \\\\ ${ROWS} `], ['1 & \\@@input cell & 3 \\\\', '1 & \\input{cell} & 3 \\\\'],
      ['\\input{self}', 'a & b \\\\ \\input{self} '], // once, and Pandoc says the loop
      ['\\input{old}', '\\/1 & 2 & 3 \\\\  no '], ['\\input{ruled}', 'a & \\mbox{}{b} \\\\ \\hline  '],
      // A paragraph that ends within a cell ends there still, and a `%` in a web address, which would hide the rest of the line from Pandoc, is `\%`.
      ['\\input{words}', 'a & One.  \\par Two \\parbox{1cm}{x \\par y}. \\par \\\\ \\url{http://a.b/\\%20c\\%\\%d} & \\verb|%| 5\\%$x $ \\\\ '],
    ];
    const alone = ['1 & \\input{cell} & 3 \\\\', '\\input{rule}', '\\input{tab}', '\\input{nowhere}', '\\input{cr}', '\\@@input\\jobname', '\\@@input rows% why', '\\@@input nowhere', '\\textbf{\\@@input cell }', '\\path %% why', '1 & \\textbf{\\input{cell}} \\\\', '% \\input{rows}', '\\verb|\\input{rows}|'];
    for (const table of ['tabular}{lrr}', 'tabular*}[t]{5cm}{lrr}', 'tabularx}{5cm}{lrr}', 'longtable}{lrr}']) {
      const body = (x) => documentOf(`\\begin{${table}\nNight & a & b \\\\\n${x}\n\\end{${table.split('}')[0]}}\n`);
      for (const [before, after] of cases) {
        assert.deepEqual(restateLatex(body(before), files), { text: body(after), entries: [] }, before);
        assert.equal(lines(after), lines(before), 'the case itself keeps its lines');
      }
      for (const text of alone) assert.equal(restateLatex(body(text), files).text, body(text), text);
    }
    // A file that reads itself in is no loop here, through a table of its own neither.
    assert.ok(restateLatex(documentOf('\\begin{tabular}{l}\\input{round}\\end{tabular}\n'), files).text.length < 300);
    // A table of the author's own making, whose file is not known where it is defined; and a box round a table that reads one in that is not there.
    const own = `\\newcommand{\\stats}[1]{\\begin{tabular}{l}\\@@input{#1}\\end{tabular}}\n`;
    assert.equal(restateLatex(documentOf(own), files).text, documentOf(own));
    assert.match(restateLatex(documentOf('\\resizebox{1cm}{!}{\\begin{tabular}{l}\\@@input nowhere \\end{tabular}}\n'), files).text, /\\mbox\{\}\{\\begin\{tabular\}\{l\}\\@@input nowhere /);
    // Outside a table, and in the preamble, a file is read in as it stands.
    for (const text of [documentOf('\\@@input rows\n'), documentOf('\\input{rows}\n'), documentOf('\\begin{center}\\input{rows}\\end{center}\n'), `\\newcommand{\\t}{\\begin{tabular}{l}\\input{rows}\\@@input rows \\end{tabular}}\n${documentOf('x\n')}`]) assert.equal(restateLatex(text, files).text, text);
  });

  check('each form restated is an entry, named as the author wrote it, at its line; a short rule is none', false, () => {
    const { entries } = restateLatex(documentOf('\\begin{table*}\n\\resizebox{1cm}{!}{\\begin{tabular}{l}x\\end{tabular}}\n\\cline{1-2}\n\\end{table*}\n\\begin{longtable}{l}\nH\\\\\n\\endhead\nF\\\\\n\\endfoot\n1\\\\\n\\end{longtable}\n'));
    assert.deepEqual(entries, [{ type: 'Restated', name: '\\begin{table*}', line: 4 }, { type: 'Restated', name: '\\resizebox', line: 5 }, { type: 'Restated', name: '\\begin{longtable}', line: 8 }]);
  });

  // The review of latex-known-commands (#908): bm's bold restated is no entry, since its bold is kept; where it is left as
  // it stands: a definition's body, `\ensuremath`, a definition in the main file or another file, or one that names
  // `\bm` with more after it (`\bm@saved`, another command).
  check('bm\'s bold: no entry; left alone in a definition, in \\ensuremath, and where the source defines it, in any of its files', false, () => {
    assert.deepEqual(restateLatex(documentOf('A \\bm{cup} here.\n')).entries, [], 'its bold is kept: nothing to say');
    for (const body of ['\\newcommand{\\bbeta}{\\bm{\\beta}}', '\\def\\bvec#1{\\bm{#1}}', 'A \\ensuremath{\\bm{x}} here.', '\\NewDocumentCommand{\\bx}{m}{\\bm{#1}}']) {
      assert.equal(restateLatex(documentOf(`${body}\n`)).text, documentOf(`${body}\n`), `in a definition or \\ensuremath: ${body}`);
    }
    for (const def of ['\\NewDocumentCommand{\\bm}{m}{\\boldsymbol{#1}}', '\\xdef\\bm{x}', '\\providecommand*{\\bm}[1]{#1}']) {
      const doc = `\\documentclass{article}\n${def}\n\\begin{document}\nA \\bm{cup} here.\n\\end{document}\n`;
      assert.equal(restateLatex(doc).text, doc, `the source defines \\bm: ${def}`);
    }
    const saved = '\\documentclass{article}\n\\let\\bm@saved\\bm\n\\begin{document}\nA \\bm{cup} here.\n\\end{document}\n';
    assert.notEqual(restateLatex(saved).text, saved, '`\\let\\bm@saved\\bm` defines another command');
    inFolder({ 'main.tex': '\\documentclass{article}\n\\newcommand{\\bm}[1]{\\boldsymbol{#1}}\n\\begin{document}\n\\input{body}\n\\end{document}\n', 'body.tex': 'The \\bm{x} vector.\n' }, (dir) => {
      const { readIn } = restatedFiles(join(dir, 'main.tex'));
      assert.deepEqual(readIn, [], 'a file read in, where the main file defines \\bm: no copy');
    });
  });

  check('what a source uses: each package, by its file, a comment and a commented line left out; the class; a file read in', false, () => {
    const uses = (text, files = []) => [...usesOf(text, files)].sort();
    assert.deepEqual(uses('\\documentclass[a4paper]{article}\n\\usepackage[utf8]{inputenc}\n\\usepackage{RJournal, amsmath}\n% \\usepackage{nope}\n\\RequirePackage{url}\n'),
      ['RJournal.sty', 'amsmath.sty', 'article.cls', 'inputenc.sty', 'url.sty']);
    assert.deepEqual(uses('\\usepackage{amsmath, % maths\n RJournal}\n'), ['RJournal.sty', 'amsmath.sty'], 'a comment among the names');
    assert.deepEqual(uses('\\usepackage\n  [opt]\n  {RJournal}\n'), ['RJournal.sty'], 'options and line breaks');
    assert.deepEqual(uses('\\documentclass{article}\n\\input{preamble}\n', [{ name: 'preamble.tex', text: '\\usepackage{RJournal}\n' }]), ['RJournal.sty', 'article.cls'], 'a file read in');
    assert.deepEqual(uses('\\begin{verbatim}\n\\usepackage{RJournal}\n\\end{verbatim}\n'), [], 'literal text');
    inFolder({ 'paper.tex': '\\documentclass{article}\n\\input{pre}\n', 'pre.tex': '\\usepackage{RJournal}\n' }, (dir) => {
      assert.deepEqual([...usesOfFile(join(dir, 'paper.tex'))].sort(), ['RJournal.sty', 'article.cls'], 'a file on disk, with what it reads in');
    });
  });

  check('a LaTeX file with none of the forms goes to Pandoc the same to the byte', false, () => {
    const files = texFiles(join(ROOT, 'packages')).concat(texFiles(join(ROOT, 'docs-source')), texFiles(join(ROOT, 'examples')));
    assert.ok(files.length >= 28, `the LaTeX files of the tests are found: ${files.length}`);
    const changed = files.filter((f) => { const text = readFileSync(f, 'utf8'); const r = restateLatex(text); return r.text !== text || r.entries.length; });
    assert.deepEqual(changed.map((f) => relative(ROOT, f)), [], 'none of them holds a form');
    return `${files.length} files`;
  });

  check('a damaged file never throws, and keeps its lines', false, () => {
    const whole = documentOf(Object.values(PROBES).flat().map(([x]) => x).join('\nSee \\url{http://a.b/%20} and $x$ % why {\n'));
    let seed = 7;
    const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    for (let i = 0; i < 400; i++) {
      let text = whole;
      for (let k = 0; k <= random(3); k++) { const at = random(text.length); text = text.slice(0, at) + ['', '{', '}', '$', '\\', '%', '\\end{table*}', '\\begin{longtable}'][random(8)] + text.slice(at + random(40)); }
      const r = restateLatex(text);
      assert.equal(lines(r.text), lines(text), `every line keeps its number (damage ${i})`);
      latexSourceFacts(text);
    }
  });

  check('what the source says: \\begin{document}, the files read in and where they stand, the comments, the notes Pandoc drops', false, () => {
    const at = (text, files) => latexSourceFacts(text, files);
    assert.deepEqual(at('A\n').begin, null);
    assert.deepEqual(at('\\documentclass{a}\n% \\begin{document}\n  \\begin{document}\n\\end{document}\n').begin, { line: 3, column: 3 });
    assert.deepEqual(at('\\documentclass{a}\n\\begin{document}\nno end\n').begin, { line: 2, column: 1 }, 'one that is never closed');
    assert.deepEqual(at('\\documentclass{a}\r\n\\begin{document}\r\n% in it\r\n\\end{document}\r\n% after it\r\n'), { begin: { line: 2, column: 1 }, stands: new Map(), comments: [{ line: 3 }], notes: [], theorems: { lines: [], aliases: new Map() } }, 'lines that end in two characters');
    assert.deepEqual(at('\\documentclass{a}\n\\begin {document}\n').begin, { line: 2, column: 1 }, 'one with a space');
    const main = '\\input{defs}\n\\begin{document}\n\\include{sections/one} % why\n\\input{"a b"}\n% \\input{not}\n\\verb|\\input{nor}|\n\\subfile{two.tex}\n\\end{document}\n';
    const files = [{ name: 'defs.tex', text: '\\input{more}\n% in the preamble\n' }, { name: 'more.tex', text: '% too\n' }, { name: 'sections/one.tex', text: 'x\n% here\n\\input{deep}\n' }, { name: 'deep.tex', text: '% deep\n' }];
    const facts = at(main, files);
    assert.deepEqual(Object.fromEntries(facts.stands), { 'defs.tex': 'preamble', 'more.tex': 'preamble', 'sections/one.tex': 'body', 'deep.tex': 'body', 'a b.tex': 'body', 'two.tex': 'body' });
    assert.deepEqual(facts.comments, [{ line: 3 }, { line: 5 }, { source: 'sections/one.tex', line: 2 }, { source: 'deep.tex', line: 1 }]);
    assert.deepEqual(at('\\documentclass{a}\n\\input defs\n\\begin{document}\n\\input "one.tex"\n\\input\\x\n').stands, new Map([['defs.tex', 'preamble'], ['one.tex', 'body']]), 'names with no braces');
    const commented = (text) => at(text).comments.map((c) => c.line);
    assert.deepEqual(commented('a % one\n% two\n\n  % four\nFifty \\% of it.\n\\href{http://a.b/%20}{x} \\url|a%b| \\url{a{b}%c} % six\n\\path{a%b}\n\\mintinline{c}|%d| \\lstinline{%}\n\\begin{Verbatim}\n% no\n\\end{Verbatim} % eleven\n\\\\% twelve\n'), [1, 2, 4, 6, 11, 12]);
    // The `\newtheorem` lines (#905): a starred one, one in another's series, one again in each section, with blanks and a
    // comment between its parts; not one in a comment or in literal text; aliascnt's aliases; a file read in's, named.
    const declared = at('\\newtheorem{thm}{Theorem}[section]\n\\newtheorem*{rem}{Remark}\n\\newtheorem {lem} [thm] % why\n  {Lemma}\n% \\newtheorem{no}{No}\n\\newaliascnt{cor}{thm}\n\\begin{document}\n\\verb|\\newtheorem{nor}{Nor}|\n\\end{document}\n',
      [{ name: 'defs.tex', text: '\\newtheorem{defn}{Definition}\n' }]).theorems;
    assert.deepEqual(declared.lines.map(({ env, word, shared, within, starred, line, source }) => [env, word, shared, within, starred, line, source ?? null]), [
      ['thm', 'Theorem', null, 'section', false, 1, null],
      ['rem', 'Remark', null, null, true, 2, null],
      ['lem', 'Lemma', 'thm', null, false, 3, null],
      ['defn', 'Definition', null, null, false, 1, 'defs.tex'],
    ], 'each line, its parts as written');
    assert.equal(declared.lines[2].written, '\\newtheorem {lem} [thm] % why\n  {Lemma}', 'the line as written, to its last group');
    assert.deepEqual([...declared.aliases], [['cor', 'thm']], "aliascnt's alias");
  });

  check('Pandoc misreads each form as an author writes it, and reads it right restated', true, () => inFolder(BESIDE, (dir) => {
    const learnt = [];
    for (const [name, probes] of Object.entries(PROBES)) {
      let misread = 0;
      for (const [i, [body, expected]] of probes.entries()) {
        const file = join(dir, `${i}.tex`);
        writeFileSync(file, documentOf(body));
        const read = (restate) => held(runPandoc(file, 'latex', { table: 'latex', restate, onMessage: () => {} }));
        assert.deepEqual(read(true), expected, `${name}, restated: ${body}`);
        try { assert.deepEqual(read(false), expected); } catch { misread += 1; }
      }
      if (misread < probes.length) learnt.push(name);
    }
    assert.deepEqual(learnt, [], 'Pandoc now reads these as an author writes them: each leaves RESTATED, the table of "Restated forms", and the list of #654');
  }));

  check('a box restated leaves the words round it as they are', true, () => inFolder({ 'table.tex': TABULAR }, (dir) => {
    const read = (body, name = 'doc.tex') => { writeFileSync(join(dir, name), body); return held(runPandoc(join(dir, name), 'latex', { onMessage: () => {} })); };
    for (const [body, expected] of [
      ['\\centering\\scalebox{0.8}{Some text here.}', [['words', 'Some text here.']]],
      ['\\begin{itemize}\\item\\scalebox{.9}{Tiny item.}\\end{itemize}', [['words', 'Tiny item.']]],
      ['One \\scalebox{1.5}{\\LaTeX}ing and more.', [['words', 'One LaTeXing and more.']]],
      ['The bound\n\\resizebox{3cm}{!}{%\nholds\n}\nfor all.', [['words', 'The bound holds for all.']]],
      ['A\n\\scalebox{0.5}\n{\nfoo} b', [['words', 'A foo b']]],
      [`\\begin{table}\\centering\\resizebox{5cm}{!}{${TABULAR}}\\caption{Otters}\\label{tab:a}\\end{table}`, [OTTERS]],
      [`\\begin{table}\\caption{Otters}\\label{tab:a}\\resizebox{5cm}{!}{\\input{table}}\\end{table}`, [OTTERS]],
      [`\\begin{table*}\\caption{Otters}\\label{tab:a}\\input{table}\\end{table*}`, [OTTERS]],
    ]) assert.deepEqual(read(documentOf(`${body}\n`)), expected, body);
    const bold = JSON.stringify(runPandoc((writeFileSync(join(dir, 'b.tex'), 'A \\scalebox{0.8}{\\bf b} c.\n'), join(dir, 'b.tex')), 'latex', { onMessage: () => {} }).blocks);
    assert.match(bold, /\{"t":"Strong","c":\[\{"t":"Str","c":"b"\}\]\}/, `the box's bold stays in it: ${bold}`);
    // Lines that end in two characters, with the arguments on lines of their own.
    const crlf = documentOf(inTable(`\\resizebox{5cm}\n{!}%\n{%\n${TABULAR}}`)).replace(/\n/g, '\r\n');
    assert.deepEqual(read(crlf), [OTTERS]);
  }));

  check('a file read in that cannot be opened stops nothing', true, () => inFolder({}, (dir) => {
    symlinkSync('loop.tex', join(dir, 'loop.tex'));
    mkdirSync(join(dir, 'folder.tex'));
    const file = join(dir, 'doc.tex');
    writeFileSync(file, documentOf(`\\input{loop}\n\\input{folder}\n\\input{${'n'.repeat(300)}}\n${PROBES.cline[0][0]}`));
    assert.deepEqual(held(runPandoc(file, 'latex', { onMessage: () => {} })), [OTTERS]);
  }));

  // A document in its folder: a file it reads in, one that file reads in, one above the folder.
  const PROJECT = {
    'paper/doc.tex': '\\documentclass{article}\n\\input{defs}\n\\begin{document}\nMain. % one\n\\input{sections/one}\n\\input{../shared/two.tex}\n\\end{document}\n',
    'paper/defs.tex': '\\newcommand{\\half}[1]{\\scalebox{.5}{#1}}\n',
    'paper/sections/one.tex': `One. % two\n${PROBES['table*'][0][0]}\\vspace{2em}\n\\input{sections/deep}\n`,
    'paper/sections/deep.tex': PROBES.wrapfigure[0][0],
    'shared/two.tex': PROBES.cline[0][0].replaceAll('tab:a', 'tab:b'),
  };
  check('a file read in gets the same step, and is named as the author names it', true, () => inFolder(PROJECT, (dir) => {
    const said = [];
    const before = texFiles(dir).map((f) => [f, readFileSync(f, 'utf8')]);
    const tree = runPandoc(join(dir, 'paper/doc.tex'), 'latex', { table: 'latex', onMessage: (m) => said.push(m.text) });
    assert.deepEqual(held(tree), [['words', 'Main. One.'], OTTERS, RIVER, ['table', 'tab:b', ...OTTERS.slice(2)]]);
    assert.deepEqual(tree.log.filter((e) => e.type === 'Restated').map(({ source, name, line }) => [source, name, line]), [['sections/one.tex', '\\begin{table*}', 2], ['sections/deep.tex', '\\begin{wrapfigure}', 1]]);
    assert.deepEqual(tree.log.filter((e) => /vspace/.test(e.contents)).map((e) => [e.source, e.line]), [['sections/one.tex', 9]]);
    assert.ok(!JSON.stringify(tree).includes('enscribe-pandoc-') && !said.join('\n').includes('enscribe-pandoc-'), 'no path of the call\'s own folder is in the tree, its log or its words');
    assert.deepEqual(texFiles(dir).map((f) => [f, readFileSync(f, 'utf8')]), before, 'the author\'s files are as they were, and none is beside them');
    assert.deepEqual(readInFiles(join(dir, 'paper/doc.tex')).map((f) => f.name), ['defs.tex', 'sections/one.tex', 'sections/deep.tex', '../shared/two.tex']);
  }));

  check('an \\input with no braces is read wherever it stands, and a file that is not there is said', true, () => inFolder({
    'doc.tex': '\\documentclass{article}\n\\input defs\n\\begin{document}\nMain \\half{words}.\n\n\\input one\n\\input nowhere\n\\end{document}\n',
    'defs.tex': '\\input more.tex\n', 'more.tex': '\\newcommand{\\half}[1]{half #1}\n', 'one.tex': `${PROBES.rotatebox[0][0]}\\input two\n`, 'two.tex': PROBES.rotatebox[1][0],
  }, (dir) => {
    const said = [];
    const tree = runPandoc(join(dir, 'doc.tex'), 'latex', { onMessage: (m) => said.push(m.text) });
    assert.deepEqual(held(tree), [['words', 'Main half words.'], OTTERS, RIVER]);
    assert.deepEqual(said, ['Could not load include file nowhere.tex at doc.tex line 7 column 16']);
    assert.deepEqual(tree.log.filter((e) => e.type === 'Restated').map(({ source, name, line }) => [source, name, line]), [['one.tex', '\\rotatebox', 3], ['two.tex', '\\rotatebox', 2]], 'the \\input is no entry');
  }));

  check('rows in a file of their own: every line the run names is in the author\'s files', true, () => inFolder({
    'paper/doc.tex': `\\documentclass{article}\n\\begin{document}\n${inTable('\\begin{tabular}{lrr}\nNight & a & b \\\\\n\\input{made/rows}\n\\vspace{1em} 5 & 5 & 5\n\\end{tabular}')}\n\\vspace{2em}\n\\end{document}\n`,
    'paper/made/rows.tex': '% made by a program\n\\url{http://a.b/%7E} & \\@@input made/cell & 0 \\\\\n1 & \\resizebox{1cm}{!}{12} & 3 \\\\\n2 & \\vspace{3em} 9 & 4 \\\\ % last\n\\@@input made/sum.out\n', 'paper/made/cell.tex': '6.5 % why\n', 'paper/made/sum.out': 'Sum & 21 & 7 \\\\\n',
  }, (dir) => {
    const before = texFiles(dir).map((f) => [f, readFileSync(f, 'utf8')]);
    const file = join(dir, 'paper/doc.tex');
    const tree = runPandoc(file, 'latex', { table: 'latex', onMessage: () => {} });
    assert.deepEqual(held(tree), [['table', 'tab:a', 'Otters', 'Night | a | b', 'http://a.b/%7E | 6.5 | 0', '1 | 12 | 3', '2 | 9 | 4', 'Sum | 21 | 7', '5 | 5 | 5']]);
    assert.deepEqual(tree.log.filter((e) => e.type === 'Restated').map(({ source, name, line }) => [source, name, line]), [['made/rows.tex', '\\resizebox', 3]], 'a form in the rows is named in their own file, once');
    assert.deepEqual(tree.log.filter((e) => /vspace/.test(e.contents)).map((e) => [e.source, e.line, e.contents]), [['doc.tex', 7, '\\vspace{3em}'], ['doc.tex', 8, '\\vspace{1em}'], ['doc.tex', 12, '\\vspace{2em}']], 'a command among the rows is named at the line that reads them in');
    const files = readInFiles(file);
    assert.deepEqual(files.map((f) => f.name), ['made/rows.tex', 'made/cell.tex', 'made/sum.out']);
    assert.deepEqual(latexSourceFacts(readFileSync(file, 'utf8'), files).comments, [{ source: 'made/rows.tex', line: 1 }, { source: 'made/rows.tex', line: 4 }, { source: 'made/cell.tex', line: 1 }]);
    assert.deepEqual(texFiles(dir).map((f) => [f, readFileSync(f, 'utf8')]), before, 'the author\'s files are as they were');
  }));

  check('a file of rows is found however often, and in what order, it is read in; a drawing in a box in a cell is not read', false, () => inFolder({
    'rows.txt': '1 & 2 \\\\\n', 'more.out': '3 & 4 \\\\\n', 'outer.tex': '\\input{more.out}\n', 'plot.pgf': 'a & b \\\\\n',
  }, (dir) => {
    const file = join(dir, 'doc.tex');
    const table = (x) => `\\begin{tabular}{lr}\n${x}\n\\end{tabular}\n`;
    const elsewhere = '\\begin{tabulary}{5cm}{lr}\\input{rows.txt}\\input{outer}\\end{tabulary}\n';
    for (const body of [`${table('\\input{rows.txt}\\input{outer}')}${elsewhere}`, `${elsewhere}${table('\\input{rows.txt}\\input{outer}')}`]) {
      writeFileSync(file, documentOf(`${body}${table('\\resizebox{3cm}{!}{\\input{plot.pgf}} & x')}`));
      assert.deepEqual(readInFiles(file).map((f) => f.name), ['rows.txt', 'outer.tex', 'more.out'], body);
    }
  }));

  check('rows and a paper that are written in two encodings keep their letters', true, () => inFolder({ 'rows.tex': 'Caf\u00e9 \u2013 \u03b1 & 2 & 3 \\\\\n' }, (dir) => {
    const file = join(dir, 'latin.tex');
    writeFileSync(file, Buffer.from(documentOf('\\begin{tabular}{lrr}\nCaf\u00e9 & a & b \\\\ \\hline\n\\input{rows}\n\\end{tabular}\n'), 'latin1'));
    assert.deepEqual(held(runPandoc(file, 'latex', { onMessage: () => {} })), [['table', '', '', 'Caf\u00e9 | a | b', 'Caf\u00e9 \u2013 \u03b1 | 2 | 3']]);
  }));

  // A fault in a file read in, which Pandoc notices at the end of the paper, or in the file itself.
  const reads = (more) => ({ 'paper.tex': '\\documentclass{article}\n\\input macros\n\\begin{document}\nWe are.\n\n\\input{ch}\n\\end{document}\n', 'macros.tex': '\\newcommand{\\lab}{Seal Lab}\n', 'ch.tex': 'A chapter.\n\n\\input{deep}\n', 'deep.tex': 'Deep.\n', ...more });
  for (const [what, more, expected] of [
    ['a brace left open in the preamble', { 'macros.tex': '\\newcommand{\\x}[1]{#1\n' }, /^Pandoc could not read .*paper\.tex: Error at "paper\.tex" \(line \d+, column \d+\): unexpected end of input\. Change the source there, or try a newer Pandoc\. The fault can also stand in a file that is read in: macros\.tex, ch\.tex, deep\.tex\.$/],
    ['a fault Pandoc finds in the file itself', { 'deep.tex': 'Words.\n\n\\section{A {b}\n\nMore.\n' }, /^Pandoc could not read .*paper\.tex: Error at "deep\.tex" \(line 5, column 1\): unexpected \(\)\. Change the source there, or try a newer Pandoc\.$/],
  ]) {
    check(`when Pandoc stops, the line names the files read in: ${what}`, true, () => inFolder(reads(more), (dir) => {
      assert.throws(() => runPandoc(join(dir, 'paper.tex'), 'latex', { onMessage: () => {} }), (e) => { assert.match(e.message, expected); return e instanceof PandocError; });
    }));
  }

  check('when Pandoc does not finish, the line names the files read in', true, () => inFolder(reads({ 'macros.tex': '\\def\\lab{a \\lab}\n', 'ch.tex': '\\lab\n' }), (dir) => {
    assert.throws(() => runPandoc(join(dir, 'paper.tex'), 'latex', { onMessage: () => {}, limits: { seconds: 60, memory: '100m' } }), (e) => { assert.match(e.message, /^Pandoc did not finish reading .*paper\.tex: .* Simplify such a definition, or raise the limit\. The fault can also stand in a file that is read in: macros\.tex, ch\.tex\.$/); return e.ending === 'limit'; });
  }));

  check('a folder TEXINPUTS names is looked in, and the author\'s own value kept', true, () => inFolder({ ...PROJECT, 'paper/doc.tex': documentOf('\\input{two}\n') }, (dir) => {
    const saved = process.env.TEXINPUTS;
    process.env.TEXINPUTS = `.:${join(dir, 'shared')}:`;
    try { assert.deepEqual(held(runPandoc(join(dir, 'paper/doc.tex'), 'latex', { onMessage: () => {} })), [['table', 'tab:b', ...OTTERS.slice(2)]]); } finally {
      if (saved === undefined) delete process.env.TEXINPUTS; else process.env.TEXINPUTS = saved;
    }
  }));

  check('where Pandoc names the copy of the main file, the run names the author\'s', true, () => inFolder({
    'doc.tex': documentOf(`${PROBES['table*'][0][0]}\\vspace{1em}\n\\input{nowhere}\n`), 'stops.tex': documentOf(`${PROBES['table*'][0][0]}\\input part\\relax\n`),
  }, (dir) => {
    const said = [];
    const tree = runPandoc(join(dir, 'doc.tex'), 'latex', { onMessage: (m) => said.push(m.text) });
    assert.deepEqual([...new Set(tree.log.map((e) => e.source ?? 'doc.tex'))], ['doc.tex']);
    assert.deepEqual(said, ['Could not load include file nowhere.tex at doc.tex line 12 column 16']);
    assert.throws(() => runPandoc(join(dir, 'stops.tex'), 'latex', { onMessage: () => {} }), (e) => e instanceof PandocError && /Error at "stops.tex" \(line 11, /.test(e.message) && !e.message.includes('enscribe-pandoc-'));
  }));

  check('a file that is no UTF-8 is handed on byte for byte but for the form', true, () => inFolder({}, (dir) => {
    const file = join(dir, 'latin.tex');
    writeFileSync(file, Buffer.from(documentOf(`Caf\u00e9.\n\n${PROBES.cline[0][0]}`), 'latin1'));
    assert.deepEqual(held(runPandoc(file, 'latex', { onMessage: () => {} })), [['words', 'Caf\u00e9.'], OTTERS]);
  }));

  check('the command: the table, its caption and its reference, and one line for how LaTeX set it', true, () => inFolder(PROJECT, (dir) => {
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    assert.equal(run(['import', join(dir, 'paper/doc.tex'), '--emd'], { stdout: out, stderr: said }), 0, said.text);
    assert.match(out.text, /Otters/);
    const print = said.text.replace(/\s+/g, ' ');
    assert.match(print, /is not kept; what it holds is imported as it stands: `\\begin\{table\*\}`, `\\begin\{wrapfigure\}` \(2 in all\)\./);
    assert.match(print, /A comment is not kept \(2 times, line 4; sections\/one\.tex, line 1\)\./);
    assert.ok(!/An environment Enscribe does not read/.test(print), 'and no line that says a caption may be lost');
  }));

  // A note's words written apart from its mark (#766; interchange.md, "The LaTeX table"): the words Pandoc drops, found by
  // Pandoc's own count, measured with Pandoc 3.10 on files of my own. Each case: the body, and the lines of the
  // `\footnotetext`s whose words are dropped.
  const NOTES = {
    'two marks, then the words of both': ['A\\footnotemark{} b\\footnotemark.\n\\footnotetext{Words one.}\n\\footnotetext{Words two.}', [5]],
    'the same with the counter set back': ['A\\footnotemark{} b\\footnotemark.\n\\addtocounter{footnote}{-1}\\footnotetext{Words one.}\n\\stepcounter{footnote}\\footnotetext{Words two.}', [5]],
    'each mark and its words': ['A\\footnotemark{} b.\n\\footnotetext{Words one.}\nC\\footnotemark.\n\\footnotetext{Words two.}', []],
    'numbered marks and words': ['A\\footnotemark[2]{} b\\footnotemark[3].\n\\footnotetext[2]{Words one.}\n\\footnotetext[03]{Words two.}', []],
    // Pandoc reads digits with spaces before them as the number, and any other text as a key of its own (measured).
    'a number with spaces after it is a key of its own': ['A\\footnotemark[2]{} b\\footnotemark[3].\n\\footnotetext[ 2]{Words one.}\n\\footnotetext[ 3 ]{Words two.}', [6]],
    'a mark and words with the same key': ['A\\footnotemark[ 3 ]{} b.\n\\footnotetext[ 3 ]{Words one.}', []],
    'words with no mark': ['A title.\\footnotetext{Words one.}\n\nWords\\footnote{Words two.}.', [4]],
    'words after a footnote': ['A\\footnotemark{} b\\footnote{Words two.} c.\n\\footnotetext{Words one.}', [5]],
    'words under a number no mark gives': ['A\\footnotemark{} b.\n\\footnotetext[5]{Words one.}\n\\footnotetext{Words two.}', [5]],
    'numbered words twice': ['A\\footnotemark[3]{} b.\n\\footnotetext[3]{Words one.}\n\\footnotetext[3]{Words two.}', [5]],
    'a number and the count': ['A\\footnotemark{} b\\footnotemark{} c.\n\\footnotetext[1]{Words one.}\n\\footnotetext{Words two.}', []],
    'in mathematics no mark counts': ['$x\\footnotemark$ b.\n\\footnotetext{Words one.}', [5]],
    // Found by the review, measured: Pandoc expands the author's own commands, counts nothing where one is defined, and
    // reads nothing of what it skips (a `tikzpicture`; its log's entry is the third part of the case).
    'a footnote in the author\'s own command': ['\\newcommand{\\fnurl}[1]{\\footnote{\\url{#1}}}\nA\\footnotemark{} rests on\\fnurl{http://a.b}.\n\\footnotetext{Words one.}', [6]],
    'a mark in the author\'s own command': ['\\newcommand{\\mymark}{\\footnotemark}\nA\\mymark{} b.\n\\footnotetext{Words one.}', []],
    'a definition counts nothing where it stands': ['\\newcommand{\\fn}{\\footnote{x}}\nA\\footnotemark{} b.\n\\footnotetext{Words one.}', []],
    'a mark in a drawing Pandoc skips': ['\\begin{tikzpicture}\\node{A\\footnotemark};\\end{tikzpicture}\n\\footnotetext{Words one.}', [5],
      [{ type: 'SkippedContent', line: 4, column: 20, contents: '\\begin{tikzpicture}\\node{A\\footnotemark};\\end{tikzpicture}' }]],
  };
  check('a note\'s words that Pandoc drops are found by its own count, at their lines', false, () => {
    for (const [name, [body, lines, skipped = []]] of Object.entries(NOTES)) {
      // The body starts on the document's fourth line (documentOf).
      assert.deepEqual(droppedNoteWords(documentOf(`${body}\n`), [], skipped).map((w) => w.line), lines, name);
    }
    // In a file read in, where it is read in: the marks in the file, the words after it.
    const files = [{ name: 'marks.tex', text: 'A\\footnotemark{} b\\footnotemark.\n' }];
    assert.deepEqual(droppedNoteWords(documentOf('\\input{marks}\n\\footnotetext{Words one.}\n'), files), [], 'the file\'s two marks count before the words');
    assert.deepEqual(droppedNoteWords(documentOf('\\input{marks}\n\\footnotetext{Words one.}\n\\footnotetext{Words two.}\n'), files).map((w) => w.line), [5], 'and the first of two words is dropped');
    const inFile = [{ name: 'words.tex', text: 'A\\footnotemark.\n\\footnotetext{Words one.}\n\\footnotetext{Words two.}\n' }];
    assert.deepEqual(droppedNoteWords(documentOf('\\input{words}\n'), inFile), [{ source: 'words.tex', line: 2 }], 'a file read in is named, with its line');
  });
  check('the count agrees with Pandoc: the words it names are not in Pandoc\'s tree, and the others are', true, () => inFolder({}, (dir) => {
    for (const [name, [body]] of Object.entries(NOTES)) {
      const file = join(dir, 'notes.tex');
      writeFileSync(file, documentOf(`${body}\n`));
      const tree = runPandoc(file, 'latex', { onMessage: () => {} });
      const kept = JSON.stringify(tree.blocks);
      // What Pandoc's log says it skipped, as the importer hands it on (the main file's with no source).
      const skipped = (tree.log ?? []).filter((e) => e.type === 'SkippedContent').map((e) => ({ ...e, source: !e.source || /notes\.tex$/.test(e.source) ? null : e.source }));
      const said = new Set(droppedNoteWords(documentOf(`${body}\n`), [], skipped).map((w) => w.line));
      documentOf(`${body}\n`).split('\n').forEach((line, k) => {
        const words = /\\footnotetext(?:\[[^\]]*\])?\{(Words [a-z]+)\.\}/.exec(line)?.[1];
        if (!words) return;
        const [w1, w2] = words.split(' ');
        const inTree = kept.includes(`"${w1}"},{"t":"Space"},{"t":"Str","c":"${w2}."`);
        assert.equal(inTree, !said.has(k + 1), `${name}: the words at line ${k + 1}, "${words}", are ${inTree ? '' : 'not '}in Pandoc's tree`);
      });
    }
  }));
  check('the command: one line for the words of a note Pandoc drops, with their lines', true, () => inFolder({
    'doc.tex': documentOf('\\begin{tabular}{lr}\nSmall\\footnotemark & 1 \\\\\nLarge\\footnotemark & 2 \\\\\n\\end{tabular}\n\\footnotetext{Words one.}\n\\footnotetext{Words two.}\n'),
  }, (dir) => {
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    assert.equal(run(['import', join(dir, 'doc.tex'), '--emd'], { stdout: out, stderr: said }), 0, said.text);
    const print = said.text.replace(/\s+/g, ' ');
    assert.match(print, /The words of a note written apart from its mark \(`\\footnotetext`\) are not kept, where Pandoc gives them no mark or gives their mark later words \(line 8\)\./, print);
  }));

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`latex-source: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `latex-source: ${failures.length} case(s) failed`);
}
