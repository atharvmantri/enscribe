// A LaTeX file, read before Pandoc reads it (notes/specs/interchange.md, "Restated forms"): the few forms
// Pandoc misreads, restated as forms it reads, and what the importer needs of the source itself (where
// `\begin{document}` is, the files read in, the comments). The reading is an outside parser's, unified-latex's
// grammar, whose tree says where each piece of the source stands; nothing here finds LaTeX by patterns of its
// own, but for the two kinds of literal text that parser does not know (asKnown).

import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { LatexPegParser } from '@unified-latex/unified-latex-util-pegjs';

/**
 * The forms Pandoc misreads, each with how it takes its arguments, in order: `*` a star, `[` and `(` an option
 * in those brackets, `{` a group, which must be there. The list is the spec's ("Restated forms"), and a form is
 * on it under three conditions: the fault is measured in Pandoc, the case is on the list for Pandoc (#654), and
 * the restated form loses nothing but typesetting. LIFESPAN: a form leaves when Pandoc reads it; the test
 * "Pandoc misreads each form as an author writes it" (test/latex-source.test.js) fails then.
 */
export const RESTATED = Object.freeze({
  // A box that scales what it holds: what it holds (#744).
  boxes: { resizebox: '*{{{', scalebox: '{[{' },
  // A rule under some columns: a rule (#745).
  rules: { cline: '{', cmidrule: '[({' },
  // A table or a figure across the columns, turned, or with the text round it: its plain kind (#746).
  floats: {
    'table*': ['table', ''], sidewaystable: ['table', ''], 'sidewaystable*': ['table', ''], wraptable: ['table', '[{[{'],
    sidewaysfigure: ['figure', ''], 'sidewaysfigure*': ['figure', ''], wrapfigure: ['figure', '[{[{'],
  },
  // A table over several pages, with a heading or a foot for each: the first heading, the rows, the last foot (#747).
  long: ['longtable'],
});
/** The marks that end a long table's parts, each part before its mark. */
const PART_MARKS = ['endfirsthead', 'endhead', 'endfoot', 'endlastfoot'];
/** The rules of a table, which are no part of a row, each with its arguments, as RESTATED writes them. */
const RULES = { hline: '', toprule: '[', midrule: '[', bottomrule: '[', noalign: '{', ...RESTATED.rules };

const has = (map, name) => Object.hasOwn(map, name);
const start = (node) => node.position.start.offset;
const stop = (node) => node.position.end.offset;

// ─── The parser ─────────────────────────────────────────────────────────────

/**
 * A text as it is given to the parser, of the same length: its literal text made literal to a grammar that knows
 * `verbatim`, `lstlisting`, `minted` and `\verb`, but not fancyvrb's `Verbatim`, nor that a `%` in a web address
 * begins no comment. LIFESPAN: until unified-latex reads these two itself.
 */
const asKnown = (text) => text
  .replace(/(\\(?:begin|end)\{)V(?=erbatim\*?\})/g, '$1v')
  .replace(/\\(?:url|href|path|nolinkurl)\s*(?:\{(?:[^{}\n]|\{[^{}\n]*\})*\}|([^\w\s{([])[^\n]*?\1)/g, (address) => address.replace(/%/g, '.'));

/** The trees of the texts of this run, each parsed once: a source is read for its forms and for its facts. */
const _trees = new Map();
/** The parser's tree of a text: its nodes. A text the parser cannot read has none, so nothing of it is restated. */
function nodesOf(text) {
  if (!_trees.has(text)) {
    if (_trees.size > 50) _trees.clear();
    try { _trees.set(text, LatexPegParser.parse(asKnown(text)).content); } catch { _trees.set(text, []); }
  }
  return _trees.get(text);
}

const MATHEMATICS = new Set(['inlinemath', 'displaymath', 'mathenv']);
/** Every node under `list`, in order, with the list it stands in, its place there, and whether it is mathematics. A listing's text has no position, and is none. */
function* walk(list, math = false) {
  for (const [i, node] of list.entries()) {
    if (!node.position) continue;
    yield { node, list, i, math };
    if (Array.isArray(node.content)) yield* walk(node.content, math || MATHEMATICS.has(node.type) || node.env === 'array');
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

/** Where `\begin{document}` is: its position, or null with none. One that is never closed is a command to the parser. */
function beginOf(nodes) {
  const found = nodes.find((node, i) => node.env === 'document'
    || (node.type === 'macro' && node.content === 'begin' && nodes[i + 1]?.type === 'group' && nodes[i + 1].content.length === 1 && isWord(nodes[i + 1].content[0], 'document')));
  return found ? found.position.start : null;
}

// ─── The forms, restated ────────────────────────────────────────────────────

/**
 * A LaTeX text with the forms Pandoc misreads restated, and an entry for each but a short rule, as Pandoc's log has
 * entries: `{ type: 'Restated', name, line }`, the form as the author wrote it. A text with none is the same text.
 * The preamble is left alone, and so is mathematics.
 */
export function restateLatex(text) {
  const nodes = nodesOf(text);
  const body = beginOf(nodes)?.offset ?? 0;
  const pieces = []; // [start, stop, the words in its place]
  const entries = [];
  const long = [];
  const say = (name, node) => entries.push({ type: 'Restated', name, line: node.position.start.line });
  for (const { node, list, i, math } of walk(nodes)) {
    if (math || start(node) < body) continue;
    if (isMacro(node, RESTATED.rules)) {
      const its = argumentsAfter(list, i, RESTATED.rules[node.content]);
      if (its) pieces.push([start(node), stop(its.group), '\\hline ']);
    } else if (isMacro(node, RESTATED.boxes)) {
      const its = argumentsAfter(list, i, RESTATED.boxes[node.content]);
      if (!its) continue;
      pieces.push([start(node), start(its.group) + 1, ''], [stop(its.group) - 1, stop(its.group), '']);
      say(`\\${node.content}`, node);
    } else if (node.type === 'environment' && has(RESTATED.floats, node.env)) {
      const [plain, signature] = RESTATED.floats[node.env];
      const its = argumentsAfter(node.content, -1, signature);
      if (!its) continue;
      const opening = its.at < 0 ? start(node) + `\\begin{${node.env}}`.length : stop(node.content[its.at]);
      pieces.push([start(node), opening, `\\begin{${plain}}`], [stop(node) - `\\end{${node.env}}`.length, stop(node), `\\end{${plain}}`]);
      say(`\\begin{${node.env}}`, node);
    } else if (node.type === 'environment' && RESTATED.long.includes(node.env)) long.push(node);
  }
  // A long table last: the foot it moves is moved with the forms in it restated.
  for (const node of long) if (longTable(text, node, pieces)) say(`\\begin{${node.env}}`, node);
  return { text: pieces.length ? changed(text, pieces) : text, entries: entries.sort((a, b) => a.line - b.line) };
}

/** What the nodes of a table's part hold: whether any row, and whether the last one is not ended by a `\\`. */
function rowsOf(list) {
  let any = false;
  let open = false;
  for (let i = 0; i < list.length; i++) {
    const node = list[i];
    if (['whitespace', 'comment', 'parbreak'].includes(node.type)) continue;
    if (isMacro(node, RULES)) i = argumentsAfter(list, i, RULES[node.content])?.at ?? i;
    else if (isMacro(node, { '\\': '', tabularnewline: '' })) { i = argumentsAfter(list, i, '*[').at; open = false; } else any = open = true;
  }
  return { any, open };
}

/**
 * The pieces of a long table that holds a second heading, or a row in a foot: the first heading stands, its mark
 * with it, and the other parts go; the last foot's row is set before the table's end, on its line. A table with
 * neither is read right by Pandoc, and gets none. Whether it got any.
 */
function longTable(text, node, pieces) {
  let at = argumentsAfter(node.content, -1, '[{')?.at;
  if (at === undefined) return false;
  const parts = {};
  for (const [i, mark] of node.content.entries()) {
    if (mark.type !== 'macro' || !PART_MARKS.includes(mark.content)) continue;
    const nodes = node.content.slice(at + 1, i);
    parts[mark.content] = { from: stop(node.content[at]), to: start(mark), end: stop(mark), nodes, holdsRow: rowsOf(nodes).any };
    at = i;
  }
  const feet = [parts.endfoot, parts.endlastfoot].filter(Boolean);
  if (!(parts.endfirsthead && parts.endhead) && !feet.some((foot) => foot.holdsRow)) return false;
  const last = feet.at(-1);
  if (last?.holdsRow) {
    // On one line, a comment would hide what follows it: it goes, with its line's end, as LaTeX reads it.
    const comments = [...walk(last.nodes)].filter((x) => x.node.type === 'comment')
      .map((x) => { const from = text.indexOf('%', start(x.node)); return [from, text.indexOf('\n', from) + 1, '']; });
    const row = changed(text, [...pieces, ...comments], last.from, last.to, '').replace(/\s*\n\s*/g, ' ').trim();
    const end = stop(node) - `\\end{${node.env}}`.length;
    pieces.push([end, end, `${rowsOf(node.content.slice(at + 1)).open ? '\\\\ ' : ''}${row} `]);
  }
  const heading = parts.endfirsthead ?? parts.endhead;
  for (const part of Object.values(parts)) if (part !== heading) pieces.push([part.from, part.end, '']);
  return true;
}

/**
 * A text, from `a` to `b`, with its pieces changed. The line ends of a piece stay, each behind a `%`, which LaTeX
 * reads as nothing: every other line keeps its number, and no blank line ends a paragraph.
 */
function changed(text, pieces, a = 0, b = text.length, lineEnd = '%\n') {
  let out = '';
  let at = a;
  for (const [from, to, words] of pieces.filter((p) => p[0] >= a && p[1] <= b).sort((p, q) => p[0] - q[0] || q[1] - p[1])) {
    if (from < at) continue; // inside a piece that goes whole
    out += text.slice(at, from) + words + lineEnd.repeat(text.slice(from, to).split('\n').length - 1);
    at = to;
  }
  return out + text.slice(at, b);
}

// ─── What the importer needs of the source ("The LaTeX table") ──────────────

/** The files a text reads in, each as Pandoc names it (with `.tex` when it has no ending), and the line that does. */
function inputsOf(text) {
  const inputs = new Map();
  for (const { node, list, i } of walk(nodesOf(text))) {
    const group = isMacro(node, { input: '', include: '', subfile: '' }) ? argumentsAfter(list, i, '{')?.group : null;
    if (!group) continue;
    const name = text.slice(start(group) + 1, stop(group) - 1).trim().replace(/^"(.*)"$/, '$1');
    inputs.set(/\.[A-Za-z0-9]+$/.test(name) ? name : `${name}.tex`, node.position.start.line);
  }
  return inputs;
}

/** The lines of a text's comments in its body, all of a text with no `\begin{document}`. */
function commentsOf(text) {
  const nodes = nodesOf(text);
  const body = beginOf(nodes)?.offset ?? 0;
  // A comment on a line of its own begins, to the parser, at the end of the line before.
  return [...walk(nodes)].filter(({ node }) => node.type === 'comment' && start(node) >= body)
    .map(({ node }) => node.position.start.line + text.slice(start(node), text.indexOf('%', start(node))).split('\n').length - 1);
}

/**
 * What the importer reads of a LaTeX source, beside what Pandoc does: where `\begin{document}` is in the main file
 * (`{ line, column }`, or null); where each file read in stands, 'preamble' or 'body' (one that such a file reads in
 * stands where that file does); and the comments of the body, as entries: `{ line }` in the main file, with its
 * `source` in a file read in. `files`: the files read in, where they are known (readInFiles).
 */
export function latexSourceFacts(text, files = []) {
  const at = beginOf(nodesOf(text));
  const stands = new Map();
  const follow = (inputs, where) => {
    for (const [name, line] of inputs) {
      if (stands.has(name)) continue;
      stands.set(name, where ?? (at && line < at.line ? 'preamble' : 'body'));
      const file = files.find((f) => f.name === name);
      if (file) follow(inputsOf(file.text), stands.get(name));
    }
  };
  follow(inputsOf(text), null);
  return {
    begin: at ? { line: at.line, column: at.column } : null,
    stands,
    comments: [...commentsOf(text).map((line) => ({ line })),
      ...files.filter((f) => stands.get(f.name) === 'body').flatMap((f) => commentsOf(f.text).map((line) => ({ source: f.name, line })))],
  };
}

// ─── The files ──────────────────────────────────────────────────────────────

const isFile = (path) => statSync(path, { throwIfNoEntry: false })?.isFile() === true;
/** A file's text, and the encoding that gives its bytes back: one that is no UTF-8 is read byte for byte, as Pandoc reads it. */
function textOf(path) {
  const bytes = readFileSync(path);
  try { return { text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes), encoding: 'utf8' }; } catch { return { text: bytes.toString('latin1'), encoding: 'latin1' }; }
}

/**
 * The files a LaTeX file reads in, and those they read in, in order: each `{ name, text, encoding }`, named as
 * Pandoc names it. Each is looked for where Pandoc looks: in the folders of TEXINPUTS, else in the main file's.
 */
export function readInFiles(path) {
  const folder = dirname(resolve(path));
  const folders = (process.env.TEXINPUTS ?? '.').split(':').map((f) => resolve(folder, f || '.'));
  const files = [];
  const follow = (text) => {
    for (const name of inputsOf(text).keys()) {
      const found = files.some((f) => f.name === name) ? undefined : folders.map((f) => resolve(f, name)).find(isFile);
      if (!found) continue;
      files.push({ name, ...textOf(found) });
      follow(files.at(-1).text);
    }
  };
  if (isFile(path)) follow(textOf(path).text);
  return files;
}

/**
 * The copies Pandoc is to be given in place of a LaTeX file and of the files it reads in, with the forms it
 * misreads restated: `{ main, readIn, entries }`, where `main` and each of `readIn` is `{ name, text, encoding }`.
 * Only a file that holds a form has a copy (`main` is null without one). A file read in the preamble is the
 * preamble's, and one named by a path from the root of the disk is found by no folder (the spec says so).
 */
export function restatedFiles(path) {
  if (!isFile(path)) return { main: null, readIn: [], entries: [] };
  const main = { name: basename(path), ...textOf(path) };
  const files = readInFiles(path);
  const { stands } = latexSourceFacts(main.text, files);
  const entries = [];
  const copyOf = (file) => {
    const restated = restateLatex(file.text);
    entries.push(...restated.entries.map((entry) => ({ ...entry, source: file.name })));
    return restated.text === file.text ? null : { ...file, text: restated.text };
  };
  return {
    main: copyOf(main),
    readIn: files.filter((f) => stands.get(f.name) === 'body' && !isAbsolute(f.name)).map(copyOf).filter(Boolean),
    entries,
  };
}

/**
 * Write the copies into `own`, a folder of the call's, and say how Pandoc is to meet them: `main`, the path of the
 * main file's copy, or null; and `env`, where a file read in has one: TEXINPUTS with the copies' folder first, then
 * the author's own folders, or `.`, the input's `folder`, where Pandoc runs. The copies' folder is named from there
 * (a path with a colon in it would be two folders), and stands as deep as a name climbs (`../x.tex` stays in `own`).
 */
export function writeCopies({ main, readIn }, own, folder) {
  const write = (path, file) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, file.text, file.encoding); return path; };
  const climbs = Math.max(0, ...readIn.map((file) => file.name.split(/[\\/]/).filter((part) => part === '..').length));
  const copies = join(own, ...Array(climbs + 1).fill('read-in'));
  for (const file of readIn) write(join(copies, file.name), file);
  return {
    main: main ? write(join(own, 'main', main.name), main) : null,
    env: readIn.length ? { TEXINPUTS: `${relative(realpathSync(folder), realpathSync(copies))}:${process.env.TEXINPUTS ?? '.'}` } : {},
  };
}
