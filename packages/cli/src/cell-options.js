// A code cell's option lines (notes/specs/interchange.md, "The Quarto table", "Code cells"; #740): its first lines that
// begin with its language's comment mark and `|`, as Quarto finds them (`partitionCellOptionsText` and its table of
// marks, `kLangCommentChars`, Quarto 1.11.9), read as YAML. The header's options, in knitr's form, are the importer's
// (`chunkOptions`, pandoc-import.js), which merges the two, the option line's winning, as knitr reads them.
import yaml from 'js-yaml';

/** Quarto's comment mark of each language for its option lines: a mark, or a mark and what ends the line. A language it does not name takes `#`. */
const COMMENT_MARKS = {
  r: '#', python: '#', julia: '#', scala: '//', matlab: '%', csharp: '//', fsharp: '//', c: ['/*', '*/'], css: ['/*', '*/'],
  sas: ['*', ';'], powershell: '#', bash: '#', sql: '--', mysql: '--', psql: '--', lua: '--', cpp: '//', cc: '//', stan: '#',
  octave: '#', fortran: '!', fortran95: '!', awk: '#', gawk: '#', stata: '*', java: '//', groovy: '//', kotlin: '//', sed: '#',
  perl: '#', prql: '#', ruby: '#', tikz: '%', js: '//', d3: '//', node: '//', sass: '//', scss: '//', coffee: '#', go: '//',
  asy: '//', haskell: '--', dot: '//', ojs: '//', apl: '⍝', ocaml: ['(*', '*)'], q: '/', rust: '//',
};

const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * YAML as knitr and Quarto read a cell's option lines: with the tag `!expr`, an option given as R code (`fig.cap: !expr
 * paste("A", "b")`), which Quarto's schema defines too. Its value is the code, kept apart from words: it gives no words,
 * as R code in a header does.
 */
const CELL_OPTIONS_SCHEMA = yaml.DEFAULT_SCHEMA.extend([new yaml.Type('!expr', { kind: 'scalar', construct: (code) => ({ expr: code }) })]);

/** An option's name as knitr reads it: a dash is a dot (`fig-cap` is `fig.cap`; knitr 1.44, "for compatibility with Quarto"). */
export const optionName = (name) => String(name).replace(/-/g, '.');

/**
 * A cell's option lines, read: `values`, what their YAML gives, by each option's name as knitr reads it (optionName);
 * nothing where the YAML is not a map or does not read, and then no line is any option's, so they all stay its code;
 * where YAML cannot read them, `unread` says what it said and where, the index of the code's line, for
 * the run to say ("Code cells": "Why be clever. Just report what actually happened."). And
 * `linesOf`, for each option, the indices of the code's lines it stands on: the line its name begins (at the left of the
 * lines' common indentation), and each after it that is indented further, begins a list item there (`- `), or is blank. A
 * YAML comment line is no option's. An option line begins with the language's comment mark, spaces and `|`, and one space
 * after it is not the option's; it ends with the mark's end where the language has one; the lines end at the first that is
 * not one.
 */
export function cellLineOptions(language, code) {
  const [mark, end = ''] = [COMMENT_MARKS[String(language).toLowerCase()] ?? '#'].flat();
  const opens = new RegExp(`^${escaped(mark)}\\s*\\| ?`);
  const at = [];
  const texts = [];
  for (const [i, line] of String(code).split('\n').entries()) {
    const m = opens.exec(line);
    if (!m || (end && !line.trimEnd().endsWith(end))) break;
    let text = line.slice(m[0].length);
    if (end) text = text.trimEnd().slice(0, -end.length).trimEnd();
    at.push(i);
    texts.push(text);
  }
  let read = null;
  let unread = null;
  try { read = yaml.load(texts.join('\n'), { schema: CELL_OPTIONS_SCHEMA }); } catch (e) {
    // The line YAML names, as the code's: its option line (the last where it names the end of the lines).
    const k = Math.min(e.mark?.line ?? 0, at.length - 1);
    unread = { reason: e.reason ?? String(e.message ?? e), line: at[k] ?? 0 };
  }
  if (!read || typeof read !== 'object' || Array.isArray(read)) return { values: {}, linesOf: new Map(), ...(unread ? { unread } : {}) };
  const values = Object.fromEntries(Object.entries(read).map(([k, v]) => [optionName(k), v]));
  const indents = texts.filter((t) => t.trim() !== '').map((t) => t.length - t.trimStart().length);
  const left = indents.length ? Math.min(...indents) : 0;
  const linesOf = new Map();
  let name = null;
  texts.forEach((text, k) => {
    const body = text.slice(left);
    const begins = /^([^\s#'"-][^:]*?):(?:\s|$)/.exec(body);
    if (begins) name = optionName(begins[1].trim());
    else if (body.startsWith('#')) { name = null; return; }
    else if (!(text.trim() === '' || /^\s/.test(body) || body.startsWith('- '))) name = null;
    if (name === null) return;
    if (!linesOf.has(name)) linesOf.set(name, []);
    linesOf.get(name).push(at[k]);
  });
  return { values, linesOf };
}
