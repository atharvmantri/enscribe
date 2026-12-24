// A LaTeX file, read before Pandoc reads it (notes/specs/interchange.md, "Restated forms"): the few forms
// Pandoc misreads, restated as forms it reads, and what the importer needs of the source itself (where
// `\begin{document}` is, the files read in, the comments). The reading is an outside parser's, unified-latex's
// grammar, whose tree says where each piece of the source stands; nothing here finds LaTeX by patterns of its
// own, but for the two kinds of literal text that parser does not know (asKnown).

import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { writeFileGuarded, mkdirGuarded } from './lib/safe-write.js';
import { LatexPegParser } from '@unified-latex/unified-latex-util-pegjs';
import { isMathEnvironment, starredMathEnvironment } from '@enscribejs/enscribe/core/math-environments';

/**
 * The forms Pandoc misreads, each with how it takes its arguments, in order: `*` a star, `[` and `(` an option
 * in those brackets, `{` a group, which must be there. The list is the spec's ("Restated forms"), and a form is
 * on it under three conditions: the fault is measured in Pandoc, the case is on the list for Pandoc (#654), and
 * the restated form loses nothing but typesetting. LIFESPAN: a form leaves when Pandoc reads it; the test
 * "Pandoc misreads each form as an author writes it" (test/latex-source.test.js) fails then.
 */
export const RESTATED = Object.freeze({
  // A box that scales or turns what it holds: what it holds, in its braces (#744).
  boxes: { resizebox: '*{{{', scalebox: '{[{', rotatebox: '[{{', adjustbox: '{{' },
  // A rule under some columns (#745), and the space or the dashed rule between two rows, after which Pandoc begins a
  // cell and loses a heading across the columns (#803): a rule.
  rules: { cline: '{', cmidrule: '[({', addlinespace: '[', hdashline: '[' },
  // A table or a figure across the columns, turned, or with the text round it: its plain kind (#746).
  floats: {
    'table*': ['table', ''], sidewaystable: ['table', ''], 'sidewaystable*': ['table', ''], wraptable: ['table', '[{[{'],
    sidewaysfigure: ['figure', ''], 'sidewaysfigure*': ['figure', ''], wrapfigure: ['figure', '[{[{'],
  },
  // A table over several pages, with a heading or a foot for each: the first heading, the rows, the last foot (#747).
  long: ['longtable'],
  // A file read in by its name with no braces, which Pandoc does not read, and stops at in the body: the name in braces (#778).
  names: ['input'],
  // A file read in among the rows of a table: of rows Pandoc reads the first, in one cell, and by LaTeX's own `\@@input`
  // nothing. The rows; and for an `\@@input` of a file that holds none, an `\input` (#789).
  rows: ['input', '@@input'],
  // A `%` or an `&` in a web address in a table, where Pandoc takes them for a comment and for the end of a cell: `\%`
  // and `\&` (#797, #800).
  addresses: ['url', 'href', 'nolinkurl', 'path'],
  // A web address between two signs, `\url|…|`, which Pandoc does not read: in the text it stops, in a table it loses
  // the address. The address in braces (#814). `\path` is not on the list: Pandoc reads it in neither spelling.
  signs: ['url', 'nolinkurl'],
  // bm's bold in the text, outside mathematics, which Pandoc leaves out with all it holds: what it holds in `\textbf`, each
  // piece of mathematics in it `$\bm{…}$` (#908). A source that defines `\bm` itself is left alone: Pandoc reads its definition.
  bold: { bm: '{' },
});
/** The marks that end a long table's parts, each part before its mark. */
const PART_MARKS = ['endfirsthead', 'endhead', 'endfoot', 'endlastfoot'];
/** The environments Pandoc reads as the table of a `table`, and gives its caption. */
const TABLES = new Set(['tabular', 'tabular*', 'tabularx']);
/** The environments whose rows Pandoc reads as a table's. */
const HAVE_ROWS = new Set([...TABLES, ...RESTATED.long]);
/**
 * The environments a box may hold: Pandoc reads each of them in the braces of the box. A box with any other (a
 * drawing, whose commands and numbers would come in as words) is left as it stands, and said as a command left out.
 */
const READ_IN_A_BOX = new Set([...TABLES, 'longtable', 'minipage', 'center', 'threeparttable', 'tablenotes', 'itemize', 'enumerate']);
/** The keys of `\adjustbox` that are typesetting alone. A box with any other (`caption`, `tabular`, `precode`) is left as it stands: its words would go with it. */
const ADJUSTMENTS = new Set(['width', 'height', 'totalheight', 'min width', 'max width', 'min height', 'max height', 'min totalheight', 'max totalheight',
  'keepaspectratio', 'scale', 'angle', 'rotate', 'origin', 'trim', 'clip', 'margin', 'padding', 'frame', 'fbox', 'bgcolor', 'center', 'left', 'right', 'valign', 'raise', 'vspace', 'minipage', 'varwidth']);
/** A text longer than this is the data of a drawing, not a document: its tree would take gigabytes, and it is read as none. */
const LONGEST = 1_000_000;

const has = (map, name) => Object.hasOwn(map, name);
const start = (node) => node.position.start.offset;
const stop = (node) => node.position.end.offset;

// ─── The parser ─────────────────────────────────────────────────────────────

/** A web address, by the command that sets it: in braces, or between two signs of one kind. */
const address = (flag) => new RegExp(`\\\\(?:${RESTATED.addresses.join('|')})\\s*(?:\\{(?:[^{}\\n]|\\{[^{}\\n]*\\})*\\}|([^\\w\\s{([%\\\\])[^\\n]*?\\1)`, flag);
/** The address that the command at `at` of a text sets, with the command; empty for one that sets none. */
function addressAt(text, at) {
  const here = address('y');
  here.lastIndex = at;
  return here.exec(text)?.[0] ?? '';
}

/**
 * A text as it is given to the parser, of the same length: its literal text made literal to a grammar that knows
 * `verbatim`, `lstlisting`, `minted` and `\verb`, but not fancyvrb's `Verbatim` and `\Verb`, nor that a `%` in a web
 * address begins no comment; and a line's end in two characters as one, which it reads as a blank line. LIFESPAN: until
 * unified-latex reads these three itself.
 */
const asKnown = (text) => text
  .replace(/\r\n/g, ' \n')
  .replace(/(\\(?:begin|end)\{)V(?=erbatim\*?\})/g, '$1v').replace(/(\\(?:begin|end)\{)[BL]Verbatim(?=\})/g, '$1verbatim*').replace(/\\V(?=erb\*?[^A-Za-z*\s[{])/g, '\\v')
  .replace(address('g'), (its) => its.replace(/%/g, '.'));

/** The trees of the texts of this run, each parsed once: a source is read for its forms and for its facts. */
const _trees = new Map();
/** The parser's tree of a text: its nodes. A text the parser cannot read has none, so nothing of it is restated. */
function nodesOf(text) {
  if (text.length > LONGEST) return [];
  if (!_trees.has(text)) {
    if (_trees.size > 50) _trees.clear();
    try { _trees.set(text, LatexPegParser.parse(asKnown(text)).content); } catch { _trees.set(text, []); }
  }
  return _trees.get(text);
}

/** Whether a node is mathematics: the parser's kinds, and the environments of Enscribe's own table, which it takes for text. */
const isMathematics = (node) => ['inlinemath', 'displaymath', 'mathenv'].includes(node.type)
  || (node.type === 'environment' && (node.env === 'array' || isMathEnvironment(node.env) || starredMathEnvironment(node.env) !== null));
const hasRows = (node) => node.type === 'environment' && HAVE_ROWS.has(node.env);
/** Every node under `list`, in order, with the list it stands in, its place there, and whether it is in mathematics and in the rows of a table. A listing's text has no position, and is none. */
function* walk(list, math = false, rows = false) {
  for (const [i, node] of list.entries()) {
    if (!node.position) continue;
    yield { node, list, i, math, rows };
    if (Array.isArray(node.content)) yield* walk(node.content, math || isMathematics(node), rows || hasRows(node));
  }
}

const isWord = (node, word) => node?.type === 'string' && node.content === word;
const isMacro = (node, names) => node.type === 'macro' && has(names, node.content);
/**
 * The arguments that follow the node at `i` of `list`, as `signature` says (RESTATED): where the last of them
 * stands (`at`), and the last group. Null when a group that must be there is not. Blanks and comments may stand
 * between them.
 */
function argumentsAfter(list, i, signature) {
  let at = i;
  let group = null;
  for (const kind of signature) {
    let next = at + 1;
    while (['whitespace', 'comment'].includes(list[next]?.type)) next += 1;
    if (kind === '{') {
      if (list[next]?.type !== 'group') return null;
      group = list[next];
      at = next;
    } else if (isWord(list[next], kind)) {
      const close = kind === '*' ? next : list.findIndex((node, k) => k > next && isWord(node, kind === '[' ? ']' : ')'));
      if (close >= next) at = close;
    }
  }
  return { at, group };
}

/**
 * The body of a text: the nodes of its `document`, or all of a text with none (a file that another reads in); and
 * `at`, where its `\begin{document}` is, or null. One that is never closed is a command to the parser.
 */
function bodyOf(nodes) {
  const i = nodes.findIndex((node, k) => node.env === 'document'
    || (isMacro(node, { begin: '' }) && isWord(argumentsAfter(nodes, k, '{')?.group.content[0], 'document')));
  if (i < 0) return { at: null, list: nodes };
  return { at: nodes[i].position.start, list: nodes[i].env === 'document' ? nodes[i].content : nodes.slice(i + 1) };
}

// ─── The forms, restated ────────────────────────────────────────────────────

/**
 * A LaTeX text with the forms Pandoc misreads restated, and an entry for each that set something on the paper (a short
 * rule and the name of a file do not), as Pandoc's log has entries: `{ type: 'Restated', name, line }`, the form as the author wrote it. A text with none is the same text.
 * The preamble is left alone, but for the names of files read in, and so is mathematics; and a form is left alone
 * where Pandoc would misread what it is restated as, so that an import is never the worse for it. `files`: the files
 * read in, where they are known; `stands`: where the text does, 'body', or 'preamble' for a file read in there, or
 * 'rows' for the rows of a table.
 */
export function restateLatex(source, files = [], stands = 'body', ownBold = definesBold([source, ...files.map((f) => f.text)])) {
  // The rows of a table first: the other forms are then found in tables that hold their rows.
  const text = stands === 'preamble' ? source
    : changed(source, tablesUnder(bodyOf(nodesOf(source)).list).flatMap((rows) => rowsReadIn(source, rows, files)));
  const nodes = nodesOf(text);
  const pieces = []; // [start, stop, the words in its place]
  const entries = [];
  const long = [];
  const say = (name, node) => entries.push({ type: 'Restated', name, line: node.position.start.line });
  // What a definition's body or `\ensuremath` holds is no text: a `\bm` there is left as it is.
  const kept = ownBold ? [] : definitionRanges(nodes);
  for (const { node, list, i, math } of walk(nodes)) {
    const name = math ? null : fileNameAfter(text, list, i);
    if (name && RESTATED.names.includes(name.by) && !name.braces) pieces.push([start(node), name.end, `\\input{${text.slice(name.from, name.to)}}`]);
  }
  for (const { node, list, i, math, rows } of walk(stands === 'preamble' ? [] : bodyOf(nodes).list, false, stands === 'rows')) {
    if (math) continue;
    if (node.type === 'macro' && RESTATED.addresses.includes(node.content)) {
      const at = start(node);
      const whole = addressAt(text, at);
      // Between two signs, and with no brace that would end the braces early: the two signs, braces.
      const signs = RESTATED.signs.includes(node.content) && /^(\\[A-Za-z]+\s*)([^{}])([^{}\n]*)\2$/.exec(whole);
      if (signs) pieces.push([at + signs[1].length, at + signs[1].length + 1, '{'], [at + whole.length - 1, at + whole.length, '}']);
      if (rows) for (const sign of whole.matchAll(/(?<!\\)[%&]/g)) pieces.push([at + sign.index, at + sign.index, '\\']);
    } else if (rows && isMacro(node, RESTATED.rules)) {
      const its = argumentsAfter(list, i, RESTATED.rules[node.content]);
      // A row that begins with a bracket would be the option of an `\\hline`: `\/`, which sets nothing, ends it.
      if (!its) continue;
      const next = list.slice(its.at + 1).find((after) => !['whitespace', 'comment'].includes(after.type));
      pieces.push([start(node), stop(list[its.at]), isWord(next, '[') ? '\\hline \\/' : '\\hline ']);
    } else if (isMacro(node, RESTATED.boxes)) {
      const its = argumentsAfter(list, i, RESTATED.boxes[node.content]);
      if (!its || (node.content === 'adjustbox' && !isAdjustment(text, argumentsAfter(list, i, '{').group)) || !isReadInABox(text, its.group.content, files)) continue;
      // Its braces stay, so that nothing in them reaches the words round it; the empty box before them keeps them from
      // being an argument of the command that stands there (`\centering`).
      pieces.push([start(node), start(its.group), '\\mbox{}']);
      say(`\\${node.content}`, node);
    } else if (node.type === 'environment' && has(RESTATED.floats, node.env)) {
      const [plain, signature] = RESTATED.floats[node.env];
      const its = argumentsAfter(node.content, -1, signature);
      if (!its || !isReadPlain(text, node, plain, files)) continue;
      const opening = its.at < 0 ? start(node) + `\\begin{${node.env}}`.length : stop(node.content[its.at]);
      pieces.push([start(node), opening, `\\begin{${plain}}`], [stop(node) - `\\end{${node.env}}`.length, stop(node), `\\end{${plain}}`]);
      say(`\\begin{${node.env}}`, node);
    } else if (node.type === 'environment' && RESTATED.long.includes(node.env)) long.push(node);
    else if (isMacro(node, RESTATED.bold) && !ownBold && !isNamePart(list, i) && !kept.some(([from, to]) => start(node) > from && start(node) < to)) {
      // Its bold is kept, so nothing is lost and no entry is made, as for an address between two signs.
      const its = argumentsAfter(list, i, RESTATED.bold[node.content]);
      if (!its) continue;
      pieces.push([start(node), stop(node), '\\textbf']);
      for (const math of inlineMathUnder(its.group.content)) {
        const opens = text.startsWith('\\(', start(math)) ? 2 : 1;
        pieces.push([start(math) + opens, start(math) + opens, '\\bm{'], [stop(math) - opens, stop(math) - opens, '}']);
      }
    }
  }
  // A long table last: the foot it moves is moved with the forms in it restated.
  for (const node of long) if (longTable(text, node, pieces)) say(`\\begin{${node.env}}`, node);
  return { text: pieces.length ? changed(text, pieces) : text, entries: entries.sort((a, b) => a.line - b.line) };
}

/** The pieces of mathematics in a line of text under `list` (`$…$`, `\(…\)`), not what is inside one. */
function inlineMathUnder(list) {
  const out = [];
  for (const node of list) {
    if (node.type === 'inlinemath') out.push(node);
    else if (Array.isArray(node.content)) out.push(...inlineMathUnder(node.content));
  }
  return out;
}

/**
 * The commands that define a command, each with what follows it up to the body (argumentsAfter's signature): its name
 * (by itself or in braces), its arguments, and the body. This asks whether a command is defined at all, and where a body
 * stands; definitionAt reads the body of the three it expands.
 */
const DEFINE_COMMAND = { newcommand: '*{[[{', renewcommand: '*{[[{', providecommand: '*{[[{', DeclareRobustCommand: '*{[[{',
  NewDocumentCommand: '{{{', RenewDocumentCommand: '{{{', ProvideDocumentCommand: '{{{', DeclareDocumentCommand: '{{{',
  def: '{', gdef: '{', edef: '{', xdef: '{', let: '' };
/**
 * Whether a macro is only the start of a longer name: `\bm@saved` reads to this parser as `\bm`, then `@saved`, written
 * against it (an `@` is a letter in a package's names).
 */
const isNamePart = (list, i) => list[i + 1]?.type === 'string' && list[i + 1].content.startsWith('@') && start(list[i + 1]) === stop(list[i]);
/** Whether any of `texts` defines `\bm` (`\newcommand{\bm}…`, `\def\bm…`, `\let\bm…`): Pandoc then reads the author's definition. */
export function definesBold(texts) {
  for (const text of texts) {
    for (const { node, list, i } of walk(nodesOf(text))) {
      if (!isMacro(node, DEFINE_COMMAND)) continue;
      let k = i + 1;
      while (['whitespace', 'comment'].includes(list[k]?.type) || isWord(list[k], '*')) k += 1;
      const inner = list[k]?.type === 'group' ? list[k].content : list;
      const at = list[k]?.type === 'group' ? inner.findIndex((n) => !['whitespace', 'comment'].includes(n.type)) : k;
      if (isMacro(inner[at] ?? {}, RESTATED.bold) && !isNamePart(inner, at)) return true;
    }
  }
  return false;
}
/** Where a definition's body and what `\ensuremath` holds stand in `nodes`: `[from, to]`, each a definition or `\ensuremath` whole. */
function definitionRanges(nodes) {
  const out = [];
  for (const { node, list, i } of walk(nodes)) {
    const signature = isMacro(node, DEFINE_COMMAND) ? DEFINE_COMMAND[node.content] : isMacro(node, { ensuremath: '' }) ? '{' : null;
    if (!signature) continue;
    // `\def\name#1{…}` and `\let`: the name first, then, for `\def`, its body, the first group after it.
    const its = node.content === 'let' ? null : argumentsAfter(list, i, ['def', 'gdef', 'edef', 'xdef'].includes(node.content) ? '' : signature);
    const body = ['def', 'gdef', 'edef', 'xdef'].includes(node.content) ? list.findIndex((n, k) => k > i && n.type === 'group') : its?.at;
    if (body !== undefined && body !== null && body > i) out.push([start(node), stop(list[body])]);
  }
  return out;
}

/**
 * What a source uses (#908; "The macro file", condition 3): each package it loads and the class it is, as the file LaTeX
 * loads for each (`\usepackage[opt]{a,b}` as `a.sty`, `b.sty`; `\documentclass{c}` as `c.cls`), in the main file or a
 * file it reads in, read by the parser, so that one in a comment or in literal text is none.
 */
export function usesOf(text, files = []) {
  const out = new Set();
  for (const t of [text, ...files.map((f) => f.text)]) {
    for (const { node, list, i } of walk(nodesOf(t))) {
      const ending = isMacro(node, { usepackage: '', RequirePackage: '' }) ? 'sty' : isMacro(node, { documentclass: '' }) ? 'cls' : null;
      const its = ending && argumentsAfter(list, i, '[{');
      if (!its?.group) continue;
      // The names in the braces, a comment among them left out.
      const names = its.group.content.filter((n) => n.type !== 'comment').map((n) => t.slice(start(n), stop(n))).join('');
      for (const name of names.split(',')) if (name.trim()) out.add(`${name.trim()}.${ending}`);
    }
  }
  return out;
}

/** What the LaTeX file at `path` uses (usesOf), read as the rest of this step reads it, with the files it reads in. */
export function usesOfFile(path) {
  const read = textOf(path);
  return read ? usesOf(read.text, readInFiles(path, read.text)) : new Set();
}

/** What each table under `list` holds, its rows among it. */
const tablesUnder = (list) => [...walk(list)].filter(({ node, math }) => !math && hasRows(node)).map(({ node }) => node.content);

/**
 * The pieces that set the rows a file holds in place of what reads it in among the rows `list`: a space before them where
 * a command stands, whose name they would run into. A file that is not known is left to Pandoc, and so is one that
 * holds no rows, by an `\input`.
 */
const rowsReadIn = (text, list, files) => list.flatMap((node, i) => {
  const name = fileNameAfter(text, list, i);
  const file = RESTATED.rows.includes(name?.by) && files.find((known) => known.name === name.file);
  const rows = file ? rowsOf(file, files) : null;
  if (rows !== null) return [[start(node), name.end, `${list[i - 1]?.type === 'macro' ? ' ' : ''}${rows}`]];
  return file && name.by === '@@input' ? [[start(node), name.end, `\\input{${text.slice(name.from, name.to)}}`]] : [];
});

/**
 * The rows that a file holds, or cells of one, on one line: with the files it reads in among them, to the end of the line
 * of an `\endinput`, and with the forms in them restated (each is an entry of the file's own). Null for a file that
 * holds none (one cell's words, a rule, a whole table), which Pandoc reads right, and for one with a `\cr`, at which
 * Pandoc takes the table for words. To the file itself it is not known: none reads itself in.
 */
function rowsOf(file, files) {
  const others = files.filter((other) => other !== file);
  const end = nodesOf(file.text).find((node) => isMacro(node, { endinput: '' }));
  const text = end ? file.text.slice(0, start(end)) + file.text.slice(stop(end)).split('\n')[0] : file.text;
  const nodes = nodesOf(text);
  const rows = onOneLine(text, nodes, rowsReadIn(text, nodes, others), 0, text.length);
  if (!holdsRow(nodesOf(rows)) || nodes.some((node) => isMacro(node, { cr: '' }))) return null;
  // At the start, a bracket or a star would be an option of the `\\` before the rows, and to Pandoc a number or a group the
  // argument of a command it does not know: `\/`, which sets nothing, ends either.
  return `${/^[[*=.\d{-]/.test(rows) ? '\\/' : ''}${restateLatex(rows, others, 'rows').text} `;
}

/** Whether the options of an `\adjustbox` are typesetting alone: each key before its `=`, between commas, a value in braces left out. */
const isAdjustment = (text, options) => options.content.map((node) => (['group', 'comment'].includes(node.type) ? '' : text.slice(start(node), stop(node)))).join('')
  .split(',').map((option) => option.split('=')[0].trim()).every((key) => key === '' || ADJUSTMENTS.has(key));

/** Every node under `list`, and under the files read in there; a file that is not known, or that reads itself in, is a node of the type 'unread', but for one that only an `\@@input` names, which Pandoc skips. */
function* walkThrough(text, list, files, within = []) {
  yield* walk(list);
  for (const [name, { own }] of inputsOf(text, list)) {
    const file = within.includes(name) ? undefined : files.find((f) => f.name === name);
    if (file) yield* walkThrough(file.text, nodesOf(file.text), files, [...within, name]); else if (!own) yield { node: { type: 'unread' } };
  }
}

/** Whether Pandoc reads what a box holds: no environment but those of READ_IN_A_BOX and mathematics, and no drawing by a command. */
const isReadInABox = (text, list, files) => [...walkThrough(text, list, files)].every(({ node, math }) => node.type !== 'unread'
  && !isMacro(node, { tikz: '', put: '' }) && (node.type !== 'environment' || math || isMathematics(node) || READ_IN_A_BOX.has(node.env)));

/**
 * Whether Pandoc reads a float right as its plain kind: it gives every table and picture in it the last of its
 * captions (a `subfigure`'s is its own), and a `table`'s caption to a table alone.
 */
function isReadPlain(text, node, plain, files) {
  const captions = (list) => list.reduce((n, x) => n + (isMacro(x, { caption: '' }) ? 1 : 0) + (Array.isArray(x.content) && x.env !== 'subfigure' ? captions(x.content) : 0), 0);
  return captions(node.content) <= 1 && (plain !== 'table' || [...walkThrough(text, node.content, files)].some((x) => TABLES.has(x.node.env)));
}

const ROW_ENDS = { '\\': '', tabularnewline: '' };
/** Whether a part of a table holds a row: the end of one, an `&` or a `\multicolumn`. Rules, space and a caption are none. */
const holdsRow = (list) => list.some((node) => isMacro(node, ROW_ENDS) || isMacro(node, { multicolumn: '' }) || isWord(node, '&'));
/**
 * Where a table's last row ends: the place in `list` of the last node of its `\\`, or -1 with none; and `open`,
 * whether another row stands after it, not ended: words, mathematics or a cell, but for a command's option in brackets.
 */
function lastRowOf(list) {
  const mark = list.findLastIndex((node) => isMacro(node, ROW_ENDS));
  const at = mark < 0 ? -1 : argumentsAfter(list, mark, '*[').at;
  let option = false;
  for (const node of list.slice(at + 1)) {
    if (isWord(node, '[') || isWord(node, '(')) option = true;
    else if (isWord(node, ']') || isWord(node, ')')) option = false;
    else if (!option && (node.type === 'string' || isMathematics(node) || holdsRow([node]))) return { at, open: true };
  }
  return { at, open: false };
}

/**
 * The pieces of a long table that holds a second heading or a foot: the second heading goes, and a page's foot that
 * holds a row; the last foot's row is set after the table's last, on its line. A foot that holds none stands, but for
 * its mark, after which Pandoc, which does not know it, leaves out a number: an empty group. A table with neither is
 * read right by Pandoc, and gets none. Whether anything went or moved.
 */
function longTable(text, node, pieces) {
  let at = argumentsAfter(node.content, -1, '[{')?.at;
  if (at === undefined) return false;
  const parts = {};
  for (const [i, mark] of node.content.entries()) {
    if (mark.type !== 'macro' || !PART_MARKS.includes(mark.content)) continue;
    parts[mark.content] = { from: stop(node.content[at]), to: start(mark), end: stop(mark), nodes: node.content.slice(at + 1, i) };
    at = i;
  }
  const all = [parts.endfoot, parts.endlastfoot].filter(Boolean);
  const feet = all.filter((foot) => holdsRow(foot.nodes));
  const gone = [...(parts.endfirsthead && parts.endhead ? [parts.endhead] : []), ...feet];
  const last = feet.find((foot) => foot === all.at(-1));
  if (last) {
    const row = onOneLine(text, last.nodes, pieces, last.from, last.to);
    // After the last row: before a caption that stands there, which would take it in.
    const body = node.content.slice(at + 1);
    const rows = lastRowOf(body);
    const end = rows.open || rows.at < 0 ? stop(node) - `\\end{${node.env}}`.length : stop(body[rows.at]);
    pieces.push([end, end, `${rows.open ? '\\\\ ' : ' '}${row} `]);
  }
  for (const part of gone) pieces.push([part.from, part.end, '']);
  for (const foot of all) if (!feet.includes(foot)) pieces.push([foot.to, foot.end, '{}']);
  return gone.length > 0;
}

/**
 * What a part of a table holds (`nodes`), from `a` to `b` of the text, with its pieces changed, on one line. A comment
 * goes, with its line's end, as LaTeX reads it, and is a space after a command, whose name the next word would run into.
 * A blank line after words of a cell, which ends a paragraph there, is a `\par`.
 */
function onOneLine(text, nodes, pieces, a, b) {
  const its = [...walk(nodes)].flatMap(({ node, list, i }) => {
    if (node.type === 'comment') {
      const from = text.indexOf('%', start(node));
      return [[from, list[i + 1]?.type === 'parbreak' ? start(list[i + 1]) : text.indexOf('\n', from) + 1 || text.length, list[i - 1]?.type === 'macro' ? ' ' : '']];
    }
    const within = node.type === 'parbreak' && lastRowOf(list.slice(0, i)).open && list.slice(i + 1).some((next) => !['whitespace', 'comment', 'parbreak'].includes(next.type));
    return within ? [[start(node), stop(node), ' \\par ']] : [];
  });
  return changed(text, [...pieces, ...its], a, b, '').replace(/\s*\n\s*/g, ' ').trim();
}

/**
 * A text, from `a` to `b`, with its pieces changed. The line ends of a piece stay before its words, each behind a
 * `%`, which LaTeX reads as nothing: every other line keeps its number, and no blank line ends a paragraph.
 */
function changed(text, pieces, a = 0, b = text.length, lineEnd = '%\n') {
  let out = '';
  let at = a;
  for (const [from, to, words] of pieces.filter((p) => p[0] >= a && p[1] <= b).sort((p, q) => p[0] - q[0] || q[1] - p[1])) {
    if (from < at) continue; // inside a piece that goes whole
    out += text.slice(at, from) + lineEnd.repeat(text.slice(from, to).split('\n').length - 1) + words;
    at = to;
  }
  return out + text.slice(at, b);
}

// ─── What the importer needs of the source ("The LaTeX table") ──────────────

/**
 * The name of the file that the command at `i` of `list` reads in, `by` an `input`, `@@input`, `include` or `subfile`: where
 * it stands in the text (`from`, `to`), whether in braces, where the command with it ends (`end`), and the `file` as
 * Pandoc names it (with `.tex` when it has no ending). Only the first two take one without, which ends at a space, a
 * line's end or the text's. Null for any other node, with no name, and where its end cannot be told: at a command, a
 * comment or a brace, or with a `#1`, a `~` or one quotation mark in it.
 */
function fileNameAfter(text, list, command) {
  // To the parser, `\@@input` is the command `\@` and a word.
  const own = isMacro(list[command], { '@': '' }) && isWord(list[command + 1], '@input');
  if (!own && !isMacro(list[command], { input: '', include: '', subfile: '' })) return null;
  const by = own ? '@@input' : list[command].content;
  const i = own ? command + 1 : command;
  const named = (from, to, braces) => {
    const name = text.slice(from, to).trim().replace(/^"(.*)"$/, '$1');
    return { by, from, to, braces, end: to + (braces ? 1 : 0), file: /\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.tex` };
  };
  const group = argumentsAfter(list, i, '{')?.group;
  if (group) return named(start(group) + 1, stop(group) - 1, true);
  let end = i + 2;
  while (list[end]?.type === 'string') end += 1;
  if (!RESTATED.rows.includes(by) || list[i + 1]?.type !== 'whitespace' || end === i + 2) return null;
  const [from, to] = [start(list[i + 2]), stop(list[end - 1])];
  const name = text.slice(from, to);
  return (to === text.length || /\s/.test(text[to])) && !/[#~]/.test(name) && name.split('"').length % 2 === 1 ? named(from, to, false) : null;
}

/**
 * The files a text reads in, in all of it or under `nodes`, each as Pandoc names it: the `line` that does, last; whether
 * one that does stands among the `rows` of a table, as the text itself does when `among` is true; and whether all that do
 * are LaTeX's `own` `\@@input`, which is followed among rows alone.
 */
function inputsOf(text, nodes = nodesOf(text), among = false) {
  const tables = [...tablesUnder(nodes), ...(among ? [nodes] : [])];
  const inputs = new Map();
  for (const { node, list, i } of walk(nodes)) {
    const found = fileNameAfter(text, list, i);
    const [own, rows] = [found?.by === '@@input', tables.includes(list)];
    if (!found || (own && !rows)) continue;
    const before = inputs.get(found.file);
    inputs.set(found.file, { line: node.position.start.line, rows: rows || before?.rows === true, own: own && before?.own !== false });
  }
  return inputs;
}

/** The lines of a text's comments in its body, all of a text with no `\begin{document}`. */
function commentsOf(text) {
  // A comment on a line of its own begins, to the parser, at the end of the line before.
  return [...walk(bodyOf(nodesOf(text)).list)].filter(({ node }) => node.type === 'comment')
    .map(({ node }) => node.position.start.line + text.slice(start(node), text.indexOf('%', start(node))).split('\n').length - 1);
}

/** Where each file that a text reads in stands, 'preamble' or 'body': one that such a file (of `files`) reads in stands where that file does. */
function standsOf(text, files) {
  const at = bodyOf(nodesOf(text)).at;
  const stands = new Map();
  const follow = (inputs, where) => {
    for (const [name, { line, rows }] of inputs) {
      if (stands.has(name)) continue;
      stands.set(name, where ?? (at && line < at.line ? 'preamble' : 'body'));
      const file = files.find((f) => f.name === name);
      if (file) follow(inputsOf(file.text, undefined, rows), stands.get(name));
    }
  };
  follow(inputsOf(text), null);
  return stands;
}

/**
 * What the importer reads of a LaTeX source, beside what Pandoc does: where `\begin{document}` is in the main file
 * (`{ line, column }`, or null); where each file read in stands (standsOf); the comments of the body, as entries:
 * `{ line }` in the main file, with its `source` in a file read in; and the `\newtheorem` lines of every file
 * (theoremLines), with their `source` in a file read in. `files`: the files read in, where they are known (readInFiles).
 */
export function latexSourceFacts(text, files = [], skipped = []) {
  const { at } = bodyOf(nodesOf(text));
  const stands = standsOf(text, files);
  return {
    begin: at ? { line: at.line, column: at.column } : null,
    stands,
    comments: [...commentsOf(text).map((line) => ({ line })),
      ...files.filter((f) => stands.get(f.name) === 'body').flatMap((f) => commentsOf(f.text).map((line) => ({ source: f.name, line })))],
    notes: droppedNoteWords(text, files, skipped),
    theorems: theoremLines(text, files),
  };
}

/**
 * The `\newtheorem` lines of a source (#905), as `{ lines, aliases }`: `lines`, those of the main file, then those of each
 * file it reads in, with that file's `source` (theoremsOf); `aliases`, aliascnt's (`\newaliascnt{lemma}{theorem}`: `lemma`
 * counts as `theorem`), a map. A package of the author's own (`\usepackage{mymacros}`) is not read, as no package is.
 */
export function theoremLines(text, files = []) {
  return {
    lines: [...theoremsOf(text), ...files.flatMap((f) => theoremsOf(f.text).map((d) => ({ source: f.name, ...d })))],
    aliases: new Map([text, ...files.map((f) => f.text)].flatMap((t) => aliasesOf(t))),
  };
}

/** aliascnt's `\newaliascnt{a}{b}` lines of a text, read by the parser: each as `[a, b]`, the alias and the counter it counts as. */
function aliasesOf(text) {
  const out = [];
  for (const { node, list, i } of walk(nodesOf(text))) {
    if (!isMacro(node, { newaliascnt: '' })) continue;
    let k = i + 1;
    const groups = [];
    while (groups.length < 2) {
      while (['whitespace', 'comment'].includes(list[k]?.type)) k += 1;
      if (list[k]?.type !== 'group') break;
      groups.push(text.slice(start(list[k]) + 1, stop(list[k]) - 1).trim());
      k += 1;
    }
    if (groups.length === 2) out.push(groups);
  }
  return out;
}

/**
 * The `\newtheorem` lines of a text ("The LaTeX table", #905), read by the parser, so that one in a comment or in literal
 * text is none: each as `{ env, word, shared, within, starred, line, written }`: the environment it declares, the word
 * it prints, the environment whose series it counts in (`\newtheorem{thm}[prop]{Theorem}`, `prop`) or null, the counter
 * it starts again within (`\newtheorem{thm}{Theorem}[section]`, `section`) or null, whether it is starred (it counts
 * nothing), its line, and the line as written. A line whose groups are not there is none.
 */
function theoremsOf(text) {
  const out = [];
  for (const { node, list, i } of walk(nodesOf(text))) {
    if (!isMacro(node, { newtheorem: '' })) continue;
    let k = i + 1;
    const blanks = () => { while (['whitespace', 'comment'].includes(list[k]?.type)) k += 1; };
    // What a group holds, as written; what an optional argument holds, as written, or null where none follows.
    const held = (group) => text.slice(start(group) + 1, stop(group) - 1).trim();
    const optional = () => {
      blanks();
      if (!isWord(list[k], '[')) return null;
      const close = list.findIndex((n, j) => j > k && isWord(n, ']'));
      if (close < 0) return null;
      const inside = text.slice(stop(list[k]), start(list[close])).trim();
      k = close + 1;
      return inside;
    };
    blanks();
    const starred = isWord(list[k], '*');
    if (starred) k += 1;
    blanks();
    if (list[k]?.type !== 'group') continue;
    const env = held(list[k]);
    k += 1;
    const shared = optional();
    blanks();
    if (list[k]?.type !== 'group') continue;
    const word = held(list[k]);
    let end = stop(list[k]);
    k += 1;
    const within = optional();
    if (within !== null) end = stop(list[k - 1]);
    out.push({ env, word, shared, within, starred, line: node.position.start.line, written: text.slice(start(node), end) });
  }
  return out;
}

/**
 * The key of the number in brackets after the command at `i` of `list` (`\footnotetext[3]`), as Pandoc reads it
 * (measured): digits, with spaces before them or none, are that number (`[03]` and `[ 3]` are 3); any other text of
 * the text (`[3 ]`) a key of its own. Null for none.
 */
function noteNumberAfter(text, list, i) {
  let k = i + 1;
  while (['whitespace', 'comment'].includes(list[k]?.type)) k += 1;
  if (!isWord(list[k], '[')) return null;
  const close = list.findIndex((node, j) => j > k && isWord(node, ']'));
  if (close < 0) return null;
  const written = text.slice(stop(list[k]), start(list[close]));
  return /^\s*\d+$/.test(written) ? Number(written) : `[${written}]`;
}

/** An offset of a text at a line and a column of Pandoc's log, which counts both from 1. */
function offsetAt(text, line, column) {
  let at = 0;
  for (let l = 1; l < line; l++) {
    const next = text.indexOf('\n', at);
    if (next < 0) return text.length;
    at = next + 1;
  }
  return at + Math.max(0, (column ?? 1) - 1);
}
/** The stretches of a text that Pandoc skipped, by its log's `SkippedContent` entries for it: what it skipped, as written, round the place the entry names. */
function skippedIn(text, entries) {
  return entries.flatMap(({ line, column, contents }) => {
    if (typeof contents !== 'string' || contents === '' || typeof line !== 'number') return [];
    const at = offsetAt(text, line, column);
    const from = text.lastIndexOf(contents, at);
    return from >= 0 && from + contents.length >= at ? [[from, from + contents.length]] : [];
  });
}
/**
 * The definition at `i` of `list` (`\newcommand{\fnurl}[1]{…}`, `\newcommand\fnurl{…}`, `\renewcommand`,
 * `\providecommand`): the command's name, its body, and the index of the body's group; null for any other node.
 */
function definitionAt(list, i) {
  if (!isMacro(list[i], { newcommand: '', renewcommand: '', providecommand: '' })) return null;
  const skip = (k) => { while (['whitespace', 'comment'].includes(list[k]?.type) || isWord(list[k], '*')) k += 1; return k; };
  let k = skip(i + 1);
  const named = list[k]?.type === 'group' ? list[k].content.find((n) => n.type === 'macro') : list[k]?.type === 'macro' ? list[k] : null;
  if (!named) return null;
  k = skip(k + 1);
  for (let options = 0; options < 2 && isWord(list[k], '['); options++) {
    const close = list.findIndex((node, j) => j > k && isWord(node, ']'));
    if (close < 0) return null;
    k = skip(close + 1);
  }
  return list[k]?.type === 'group' ? { name: named.content, body: list[k].content, at: k } : null;
}

/**
 * The words of each `\footnotetext` Pandoc drops (#766; "The LaTeX table"), by its own count, measured with Pandoc 3.10:
 * each `\footnote` and each `\footnotemark` with no number adds one; a `\footnotetext` is filed under its number, or
 * under the count where it stands; each mark takes the last words filed under its number (`\footnotemark` the count's,
 * `\footnotemark[3]` its own). Words filed under a number no mark has, or that later words under the same number
 * replace, are dropped. The count reads what Pandoc reads (found by the review of #766, measured): the body, and each
 * file read in there, where it is read in; the author's own commands (`\newcommand` and its kin, in the text or a
 * file of it) where they are used, as Pandoc expands them, and not where they are defined; not mathematics, where
 * Pandoc keeps the TeX, nor what Pandoc's log says it skipped (`skipped`: its `SkippedContent` entries, `source` null
 * for the main text). Each `{ line }`, or `{ source, line }` in a file read in, in the order read; words in an
 * author's command are at the line it is used on.
 */
export function droppedNoteWords(text, files = [], skipped = []) {
  let count = 0;
  const marks = new Set();
  const filed = [];
  // The author's own commands, and where each text defines them.
  const commands = new Map();
  const definitions = new Map();
  for (const t of [text, ...files.map((f) => f.text)]) {
    const spans = [];
    for (const { list, i } of walk(nodesOf(t))) {
      const definition = definitionAt(list, i);
      if (!definition) continue;
      commands.set(definition.name, { text: t, body: definition.body });
      spans.push([start(list[i]), stop(list[definition.at])]);
    }
    definitions.set(t, spans);
  }
  const read = (fileText, nodes, source, within, used, line) => {
    // In a command's body, its own text; elsewhere, not a definition, nor what Pandoc skipped.
    const gaps = line === null ? [...definitions.get(fileText) ?? [], ...skippedIn(fileText, skipped.filter((e) => (e.source ?? null) === source))] : [];
    for (const { node, list, i, math } of walk(nodes)) {
      if (math || gaps.some(([a, b]) => start(node) >= a && start(node) < b)) continue;
      const at = line ?? node.position.start.line;
      if (isMacro(node, { footnote: '' })) count += 1;
      else if (isMacro(node, { footnotemark: '', footnotetext: '' })) {
        const number = noteNumberAfter(fileText, list, i);
        if (node.content === 'footnotemark') {
          if (number === null) count += 1;
          marks.add(number ?? count);
        } else filed.push({ key: number ?? count, line: at, ...(source ? { source } : {}) });
      } else if (node.type === 'macro' && commands.has(node.content) && !used.includes(node.content)) {
        const command = commands.get(node.content);
        read(command.text, command.body, source, within, [...used, node.content], at);
      }
      const found = line === null ? fileNameAfter(fileText, list, i) : null;
      const file = found && !within.includes(found.file) ? files.find((f) => f.name === found.file) : null;
      if (file) read(file.text, bodyOf(nodesOf(file.text)).list, file.name, [...within, file.name], used, null);
    }
  };
  read(text, bodyOf(nodesOf(text)).list, null, [], [], null);
  const last = new Map(filed.map((words, k) => [words.key, k]));
  return filed.filter((words, k) => last.get(words.key) !== k || !marks.has(words.key))
    .map(({ source, line }) => (source ? { source, line } : { line }));
}

// ─── The files ──────────────────────────────────────────────────────────────

/**
 * A file's text, and the encoding that gives its bytes back: one that is no UTF-8 is read byte for byte, as Pandoc
 * reads it. Null for what is no plain file or cannot be read: Pandoc says what is so of it.
 */
function textOf(path) {
  let bytes;
  try { if (!statSync(path).isFile()) return null; bytes = readFileSync(path); } catch { return null; }
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), encoding: 'utf8' }; } catch { return { text: bytes.toString('latin1'), encoding: 'latin1' }; }
}

/**
 * The `.tex` files a LaTeX file reads in, and those they read in, in order: each `{ name, text, encoding }`, named as
 * Pandoc names it. Each is looked for where Pandoc looks: in the folders of TEXINPUTS, else in the main file's. A
 * file of another ending (`.pgf`, `.pdf_tex`) is a drawing or its data, and is not read here, unless it is read in
 * among the rows of a table and holds rows. `by`: the text to begin at, the main file's or that of a file it reads in.
 */
export function readInFiles(path, by = textOf(path)?.text ?? '') {
  const folder = dirname(resolve(path));
  const folders = (process.env.TEXINPUTS ?? '.').split(':').map((f) => resolve(folder, f || '.'));
  const files = [];
  const follow = (inputs) => {
    for (const [name, { rows }] of inputs) {
      if (!(name.endsWith('.tex') || rows) || files.some((f) => f.name === name)) continue;
      const found = folders.map((f) => textOf(resolve(f, name))).find(Boolean);
      if (!found || !(name.endsWith('.tex') || holdsRow(nodesOf(found.text)))) continue;
      files.push({ name, ...found });
      follow(inputsOf(found.text, undefined, rows));
    }
  };
  follow(inputsOf(by));
  return files;
}

/**
 * The copies Pandoc is to be given in place of a LaTeX file and of the files it reads in, with the forms it
 * misreads restated: `{ main, readIn, entries }`, where `main` and each of `readIn` is `{ name, text, encoding }`.
 * Only a file that holds a form has a copy (`main` is null without one). A file read in by a path from the root of
 * the disk is found by no folder, and has none (the spec says so).
 */
export function restatedFiles(path, pieces = null, header = []) {
  // The LaTeX written in a file of another format ("LaTeX written in Markdown"): what its pieces read in is looked for
  // from the file's folder, and given as it would be from a `.tex`; the file itself has no copy.
  const read = pieces === null ? textOf(path) : { text: pieces, encoding: 'utf8' };
  if (!read) return { main: null, readIn: [], entries: [] };
  const files = readInFiles(path, read.text);
  const stands = standsOf(read.text, files);
  const entries = [];
  // A `\bm` the source defines, in any of its files or in a header of the document's (`header`, its TeX), is the author's.
  const ownBold = definesBold([read.text, ...files.map((f) => f.text), ...header]);
  const copyOf = (file, where) => {
    const restated = restateLatex(file.text, files, where, ownBold);
    entries.push(...restated.entries.map((entry) => ({ ...entry, source: file.name })));
    // Rows from a file in another encoding can bring a letter that this file's own cannot hold.
    const encoding = /[^\0-\xff]/.test(restated.text) ? 'utf8' : file.encoding;
    return restated.text === file.text ? null : { ...file, text: restated.text, encoding };
  };
  return {
    main: pieces === null ? copyOf({ name: basename(path), ...read }, 'body') : null,
    readIn: files.filter((f) => !isAbsolute(f.name)).map((f) => copyOf(f, stands.get(f.name))).filter(Boolean),
    entries,
  };
}

/** The commands that define, which a header holds for the body after it: commands, environments, theorem kinds, operators. */
const DEFINES = { newcommand: '*{[[{', renewcommand: '*{[[{', providecommand: '*{[[{', newenvironment: '*{[[{{', renewenvironment: '*{[[{{',
  newtheorem: '*{[{[', theoremstyle: '{', DeclareMathOperator: '*{{' };
/**
 * What a document's header defines for its body, read by the parser ("LaTeX written in Markdown"): each definition (a
 * command, an environment, a kind of theorem, an operator) as written, one to a line; not its settings and packages,
 * which set nothing a piece holds.
 */
export function definitionsOf(text) {
  const nodes = nodesOf(text);
  return [...nodes.entries()].flatMap(([i, node]) => {
    const its = isMacro(node, DEFINES) ? argumentsAfter(nodes, i, DEFINES[node.content]) : null;
    return its ? [`${text.slice(start(node), stop(nodes[its.at]))}\n`] : [];
  }).join('');
}

/**
 * Write the copies into `own`, a folder of the call's, and say how Pandoc is to meet them: `main`, the path of the
 * main file's copy, or null; and `env`, where a file read in has one: TEXINPUTS with the copies' folder first, then
 * the author's own folders, or `.`, the input's `folder`, where Pandoc runs. The copies' folder is named from there
 * (a path with a colon in it would be two folders), and stands as deep as a name climbs (`../x.tex` stays in `own`).
 */
export function writeCopies({ main, readIn }, own, folder, bindings = []) {
  const write = (path, file) => { mkdirGuarded(dirname(path)); writeFileGuarded(path, file.text, file.encoding); return path; };
  const climbs = Math.max(0, ...readIn.map((file) => file.name.split(/[\\/]/).filter((part) => part === '..').length));
  const copies = join(own, ...Array(climbs + 1).fill('read-in'));
  for (const file of readIn) write(join(copies, file.name), file);
  // A package or a class whose lines of the macro file the document is given (`bindings`: `RJournal.sty`): an empty file
  // of its name, met before the author's own copy of it, so that Pandoc reads the macro file's lines in its place, as
  // LaTeXML reads its binding of a package in place of the package's file (#908; "The macro file", condition 3).
  for (const name of bindings) write(join(copies, name), { text: '', encoding: 'utf8' });
  return {
    main: main ? write(join(own, 'main', main.name), main) : null,
    env: readIn.length || bindings.length ? { TEXINPUTS: `${relative(realpathSync(folder), realpathSync(copies))}:${process.env.TEXINPUTS ?? '.'}` } : {},
  };
}
