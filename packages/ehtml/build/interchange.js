// The compiler of the disposition tables (#491; notes/specs/interchange.md, "The disposition
// tables"). Build-time only: generate-data-module.js reads packages/ehtml/interchange/*.yaml,
// calls compileInterchange on the parsed files, and refuses to write src/interchange.js when it
// returns an error. Each error carries the number the spec gives its check, the file and the row.
//
// Nothing here runs at runtime: the compiled module holds every selector both as written and
// parsed, so no consumer parses one.

import yaml from 'js-yaml';

/**
 * A table's YAML, read. Check 15: a value YAML itself cuts, because a space and `#` in an unquoted
 * one starts a comment (#771), stops the build; YAML's own reader says where it stopped.
 */
export function readTable(text) {
  return yaml.load(text, { listener(event, at) {
    const line = at.input.slice(at.lineStart, at.position);
    if (event !== 'close' || at.kind !== 'scalar' || at.input[at.position] !== '#' || !line.trim()) return;
    throw new Error(`check 15: line ${at.line + 1} has a comment after its value ("…${line.slice(-40)}#"): quote a value that holds " #", and write a comment on a line of its own`);
  } });
}

// ─── selectors ────────────────────────────────────────────────────────────────
//
// Six forms, on every side: `name`, `.class`, `[attr]`, `[attr=value]`, `[attr^=value]`,
// `[attr>=number]`. This parser is the package's own rather than a general CSS parser: the package
// has no runtime dependency, and a general parser accepts far more than these forms, all of which
// would have to be refused. What each form tests is
// stated once, in src/selector.js (meetsSelector, excludeEachOther), which the compiled module exports.

// A name may carry a namespace prefix (`mml:math`), as an XML name does.
const NAME = /^[A-Za-z_][A-Za-z0-9_-]*(?::[A-Za-z_][A-Za-z0-9_-]*)?/;
const CLASS = /^[A-Za-z0-9_-]+/;
const ATTR = /^[A-Za-z_][A-Za-z0-9_:.-]*/;
const BARE_VALUE = /^[^\]\s"]+/;
// The value of a `>=` test: a whole number.
const WHOLE_NUMBER = /^[0-9]+$/;

/** Parse a selector into { name, classes, attrs: [{ name, op: 'present' | '=' | '^=' | '>=', value? }] }; throws otherwise. */
export function parseSelector(text) {
  if (typeof text !== 'string') throw new Error(`a selector is a string, not ${JSON.stringify(text)}`);
  let rest = text;
  const take = (re) => { const m = re.exec(rest); if (!m) return null; rest = rest.slice(m[0].length); return m[0]; };
  const fail = (why) => { throw new Error(`not a selector of the six forms: "${text}" (${why})`); };
  const name = take(NAME);
  if (!name) fail('it must start with a name');
  const classes = [];
  const attrs = [];
  while (rest.length > 0) {
    if (rest[0] === '.') {
      rest = rest.slice(1);
      const c = take(CLASS);
      if (!c) fail('a class name must follow "."');
      classes.push(c);
    } else if (rest[0] === '[') {
      rest = rest.slice(1);
      const a = take(ATTR);
      if (!a) fail('an attribute name must follow "["');
      if (rest[0] === ']') { rest = rest.slice(1); attrs.push({ name: a, op: 'present' }); continue; }
      let op;
      if (rest.startsWith('^=')) { op = '^='; rest = rest.slice(2); }
      else if (rest.startsWith('>=')) { op = '>='; rest = rest.slice(2); }
      else if (rest[0] === '=') { op = '='; rest = rest.slice(1); }
      else fail(`"${rest[0] ?? 'the end'}" after an attribute name: only "]", "=", "^=" and ">=" may follow`);
      let value;
      if (rest[0] === '"') {
        const end = rest.indexOf('"', 1);
        if (end === -1) fail('an unclosed quote');
        value = rest.slice(1, end);
        rest = rest.slice(end + 1);
      } else {
        value = take(BARE_VALUE);
        if (value === null) fail('a value must follow the operator');
      }
      if (rest[0] !== ']') fail('"]" must close an attribute test');
      rest = rest.slice(1);
      if (op === '>=' && !WHOLE_NUMBER.test(value)) fail(`">=" takes a whole number, not "${value}"`);
      attrs.push({ name: a, op, value });
    } else {
      fail(`"${rest[0]}" begins no form`);
    }
  }
  return { name, classes, attrs };
}

/**
 * A selector that says what is written (`to`, `back`, an option's `writes`): a class and `[attr=value]`
 * set a value, a presence test takes the node's own, and `[attr^=value]` says how the value written
 * begins. `[attr>=number]` says nothing a written value needs. Throws, naming the test, on one.
 */
function checkWrites(sel) {
  const bad = sel.attrs.find((a) => a.op === '>=');
  if (bad) throw new Error(`[${bad.name}>=${bad.value}] says nothing a written value needs: what is written tests with a class, "[attr]", "[attr=value]" or "[attr^=value]"`);
}

/** One spelling per selector, to compare two rows' keys. */
function canonicalSelector(s) {
  return s.name + s.classes.map((c) => `.${c}`).join('')
    + s.attrs.map((a) => (a.op === 'present' ? `[${a.name}]` : `[${a.name}${a.op}"${a.value}"]`)).join('');
}

// ─── the table ────────────────────────────────────────────────────────────────

const LISTS = ['export', 'import'];

/**
 * Compile the parsed table files ({ <file name>: <parsed YAML> }) against the vocabulary (the
 * generated VOCABULARY's shape: every element and alias, an alias sharing its target's entry).
 * Returns { tables, errors }: `tables` holds, per file, its rows with their selectors parsed, and
 * with `extends`, the rows of the file it extends that it does not override.
 */
export function compileInterchange(files, vocabulary) {
  const errors = [];
  const tables = {};
  const parsed = {};
  for (const [file, src] of Object.entries(files)) {
    parsed[file] = {};
    for (const list of LISTS) {
      parsed[file][list] = (Array.isArray(src?.[list]) ? src[list] : []).map((row) => {
        const selectors = {};
        for (const field of ['from', 'to', 'back']) {
          if (typeof row?.[field] !== 'string' || row[field] === 'text') continue;
          try { selectors[field] = parseSelector(row[field]); } catch { /* reported by the checks */ }
        }
        return { ...row, frame: row?.frame ?? 'body', selectors };
      });
    }
  }
  // A table compiled with what it inherits along its chain ("`extends`"): the rows of the file it extends, as that
  // file holds them with its own inheritance, and its choices likewise. A loop is not followed (check 12 refuses it).
  const full = {};
  const compileFile = (file, seen) => {
    if (full[file]) return full[file];
    const src = files[file];
    const named = typeof src?.extends === 'string' ? src.extends : null;
    const base = named && parsed[named] && files[named] && !seen.includes(named) && named !== file ? named : null;
    const from = base ? compileFile(base, [...seen, file]) : null;
    // What the file holds (`lists`), and what it passes on to a file that extends it (`through`): its lists, each row
    // naming the file it comes from, or, for a list it does not have, the one it would inherit, so that a list passes
    // through a file without it ("`extends`").
    const lists = {};
    const through = {};
    const passed = (rows) => rows.map((r) => (r.inherited ? r : { ...r, inherited: file }));
    for (const list of LISTS) {
      const own = parsed[file][list];
      const has = Array.isArray(src?.[list]);
      // A file inherits a list's rows only when it has that list ("`extends`"): one read and not written has no export.
      if (!from || !has) {
        lists[list] = own;
        through[list] = from && !has ? from.through[list] : passed(own);
        continue;
      }
      const key = (r) => `${r.selectors.from ? canonicalSelector(r.selectors.from) : r.from}\u0000${r.variant ?? ''}`;
      const overridden = new Map(own.map((r) => [key(r), r]));
      lists[list] = [
        // A row keeps the name of the file it comes from, however far up the chain.
        ...from.through[list].filter((r) => !overridden.has(key(r))),
        ...own,
      ];
      through[list] = passed(lists[list]);
    }
    // The kinds of the format's text: the base file's, inherited along the chain ("`extends`").
    const text = from ? from.text : Array.isArray(src?.text) ? [...src.text] : undefined;
    // A choice comes with a row that names it ("`extends`"): one no row of this table names is not inherited, but is
    // passed on, with the rest of the chain's choices, to a file that extends this one.
    const ownChoices = isObject(src?.choices) ? src.choices : {};
    const choiceNamed = new Set(LISTS.flatMap((list) => lists[list].map((r) => r.choice).filter(Boolean)));
    const inherited = from ? Object.fromEntries(Object.entries(from.allChoices).filter(([key]) => choiceNamed.has(key))) : {};
    full[file] = {
      base, lists, through, text, chain: [file, ...(from ? from.chain : [])],
      choices: { ...inherited, ...ownChoices }, allChoices: { ...(from ? from.allChoices : {}), ...ownChoices },
    };
    return full[file];
  };
  for (const [file, src] of Object.entries(files)) {
    const { base, lists, choices, text, chain } = compileFile(file, []);
    const table = { format: src?.format, name: src?.name };
    if (base) table.extends = base;
    // The file and every file up its chain, so that a reader asks once whether a table reads Pandoc's tree.
    table.chain = chain;
    // A file's own, never inherited ("reader", "labels"; check 13 keeps them to a file that extends).
    if (typeof src?.reader === 'string') table.reader = src.reader;
    // Its reader names a starred environment's block with a `*` ("Selectors").
    if (src?.starred === true) table.starred = true;
    // Its reader prints at a statement's head the word the author's `\newtheorem` gives it ("Selectors", #905).
    if (src?.['statement-words'] === true) table['statement-words'] = true;
    // What the export writes as typed and the format's tools decide, said once on the page ("`export-note`").
    if (typeof src?.['export-note'] === 'string') table['export-note'] = src['export-note'];
    // What no import row can say, being about the reading of the file, said once on the page ("`import-note`").
    if (typeof src?.['import-note'] === 'string') table['import-note'] = src['import-note'];
    if (isObject(src?.labels)) table.labels = { ...src.labels };
    else if (src?.labels === 'target') table.labels = 'target'; // a label renamed by the element it names ("`labels: target`")
    // A map, then `target` (#838): the map of the table it names, which the file extends, then `target`; a reader reads
    // it by labelRules (src/labels.js). Check 13 refuses any other list.
    else if (Array.isArray(src?.labels) && isObject(files[src.labels[0]]?.labels)) table.labels = [{ ...files[src.labels[0]].labels }, 'target'];
    // The output formats that number the sections unless told not to (R Markdown's; "The R Markdown table").
    if (Array.isArray(src?.['numbered-outputs'])) table['numbered-outputs'] = [...src['numbered-outputs']];
    // The packages each output format uses, whose lines of the macro file its LaTeX is read with (#908; "The R Markdown
    // table", "The macro file", condition 3).
    if (isObject(src?.['output-packages'])) table['output-packages'] = Object.fromEntries(Object.entries(src['output-packages']).map(([k, v]) => [k, [...v]]));
    // The kinds of its text, which need no row (check 6): its base file's.
    if (text) table.text = text;
    // A row's example sits in a frame of its own file: an inherited row (`inherited: <file>`)
    // keeps the frames of the file it comes from.
    table.frames = src?.frames;
    table.choices = compileChoices(choices);
    for (const list of LISTS) table[list] = lists[list];
    tables[file] = table;
  }
  for (const [file, src] of Object.entries(files)) checkFile(file, src, files, tables, vocabulary, errors);
  return { tables, errors };
}

/** Each option of each choice, with its `writes` selector parsed beside it (`selectors.writes`). */
function compileChoices(choices) {
  const out = {};
  for (const [key, c] of Object.entries(choices ?? {})) {
    if (!isObject(c) || !isObject(c.options)) { out[key] = c; continue; }
    const options = {};
    for (const [name, o] of Object.entries(c.options)) {
      let writes = null;
      try { writes = parseSelector(o?.writes); } catch { /* reported by check 1 */ }
      options[name] = isObject(o) ? { ...o, selectors: { writes } } : o;
    }
    out[key] = { ...c, options };
  }
  return out;
}

/**
 * A file's chain ("`extends`"): the file, the file it extends, the one that extends, and so on, to a file that extends
 * none or names one that does not exist. `loop` is the first file met twice, where the chain comes back.
 */
function chainOf(file, files) {
  const chain = [file];
  let at = files[file];
  while (typeof at?.extends === 'string' && files[at.extends]) {
    if (chain.includes(at.extends)) return { chain, loop: at.extends };
    chain.push(at.extends);
    at = files[at.extends];
  }
  return { chain, loop: null };
}

// ─── the checks, numbered as notes/specs/interchange.md numbers them ──────────

/** A Pandoc reader as `-f` takes it: a name (a word, or a path to a custom reader), then extensions. */
const READER_FORM = /^[A-Za-z0-9_./-]+(?:[+-][A-Za-z0-9_]+)*$/;
const FILE_KEYS = new Set(['format', 'name', 'extends', 'reader', 'labels', 'starred', 'statement-words', 'numbered-outputs', 'output-packages', 'text', 'frames', 'choices', 'export-note', 'import-note', 'export', 'import']);
const ROW_FIELDS = {
  export: new Set(['id', 'from', 'variant', 'example', 'frame', 'disposition', 'to', 'choice', 'message', 'report', 'limit', 'note', 'back', 'round-trip', 'vocabulary']),
  import: new Set(['id', 'from', 'variant', 'example', 'frame', 'disposition', 'to', 'choice', 'message', 'report', 'limit', 'note', 'word', 'macro', 'macro-for']),
};
/**
 * A line of the macro file ("The macro file", interchange.md): the definition of one command whose body
 * sets one reserved label. The command's name, and the body, are read from it.
 */
const MACRO_HEAD = /^\\(?:re)?newcommand\{\\([A-Za-z@]+)\}(?:\[([1-9])\](\[[^\]%]*\])?)?\{/;
/** A package's or a class's file, as LaTeX loads it (`RJournal.sty`, `<name>.cls`): what `macro-for` names (#908). */
const LATEX_FILE = /^[^\s/\\]+\.(?:sty|cls)$/;
// A package's command that links its words holds its mark inside the package's own link, which holds the mark alone
// (#908; "The macro file", condition 2): `{}\href{https://CRAN.R-project.org/package=#1}{\hypertarget{enscribe:…}{#1}}`.
const LINKED_MARK = /^\{\}\\href\{[^{}%\s\\]+\}\{\\hypertarget\{enscribe:[^{}]+\}\{#1\}\}$/;
/**
 * A package's or a class's line holds nothing but its mark after the empty group: the mark carrying its argument, as typed
 * where the package sets it with ligatures off (`\texttt{#1}`: `\code`, `\samp`), or the words the command prints
 * (`\R`), or the mark inside the package's own link (LINKED_MARK).
 */
const PACKAGE_MARK = /^\{\}\\hypertarget\{enscribe:[^{}]+\}\{(?:#1|\\texttt\{#1\}|[^{}\\%#]+)\}$/;
// A reserved mark: a label, or an anchor that carries text (`\hypertarget{enscribe:…}{…}`).
const RESERVED_MARK = /\\(?:label|hypertarget)\{(enscribe:[^{}]+)\}/g;
/** Where the group opened at `open` closes: the index of its `}`, or -1 when its braces do not balance. */
function groupEnd(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '\\') { i++; continue; }
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}
/**
 * The command a macro line defines and what kind of line it is, or why it is not one ("The macro file"):
 * one line, with no space round it and no `%`, defining one command (its arguments, and a default for the
 * first) whose body is one balanced group, with nothing after it, that either sets one reserved mark
 * (`{ kind: 'mark', label }`), or, with one argument, is `#1` alone (`{ kind: 'template' }`: a command
 * of Pandoc's template, read as its argument).
 */
export function macroLineOf(line) {
  if (typeof line !== 'string' || /[\r\n]/.test(line)) return { problem: 'is not one line' };
  if (line !== line.trim()) return { problem: 'has space round it' };
  if (line.includes('%')) return { problem: 'holds a %, which comments out the rest of its line' };
  const m = MACRO_HEAD.exec(line);
  if (!m) return { problem: 'is not the definition of one command (\\newcommand or \\renewcommand)' };
  const close = groupEnd(line, m[0].length - 1);
  if (close === -1) return { problem: 'has a body whose braces do not balance' };
  if (close !== line.length - 1) return { problem: 'has something after its body (one line defines one command)' };
  const body = line.slice(m[0].length, close);
  const command = `\\${m[1]}`;
  // A command of Pandoc's template is read as its argument: one argument, with no default (with one, `#1`
  // would be the default).
  if (body === '#1' && m[2] === '1' && m[3] === undefined) return { command, kind: 'template' };
  const marks = [...body.matchAll(RESERVED_MARK)].map((x) => x[1]);
  if (marks.length !== 1) return { problem: `sets ${marks.length} marks beginning "enscribe:", not one` };
  if (!/\\(?:href|hyperlink)\b/.test(body)) return { command, kind: 'mark', label: marks[0], body };
  if (!LINKED_MARK.test(body)) return { problem: 'holds a link that holds more than its mark (`\\href{…}{\\hypertarget{enscribe:…}{#1}}`, the whole body)' };
  return { command, kind: 'mark', label: marks[0], linked: true, body };
}
const REQUIRED = ['id', 'from', 'example', 'disposition'];
const VALUES = {
  disposition: ['maps', 'choice', 'degrades', 'none'],
  report: ['each', 'summary', 'page'],
  limit: ['format', 'reader', 'language'],
  'round-trip': ['maps', 'degrades', 'none'],
};
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * The issue a message names (`#521`, after a space, a bracket or the start), or null. A `#` after anything else
 * is no issue: a macro's parameter (`{#1}`), an entity (`&#38;`).
 */
const namesIssue = (s) => (typeof s === 'string' ? /(?:^|[\s(\[])(#\d+)/.exec(s)?.[1] ?? null : null);

function checkFile(file, src, files, tables, vocabulary, errors) {
  const err = (check, message, row = null) => errors.push({ file, row, check, message });
  const rowName = (r, i) => (typeof r?.id === 'string' ? r.id : `#${i + 1}`);

  // 1 — shape.
  if (!isObject(src)) { err(1, 'the file is not a map'); return; }
  for (const k of Object.keys(src)) if (!FILE_KEYS.has(k)) err(1, `"${k}" is not a key of a table file`);
  if (src.format !== file) err(1, `"format" must be the file's name, "${file}"`);
  if (typeof src.name !== 'string' || !src.name) err(1, '"name" is missing');
  if (!isObject(src.frames)) err(1, '"frames" is missing');
  else for (const [dir, frames] of Object.entries(src.frames)) {
    if (!LISTS.includes(dir)) err(1, `"frames" has "${dir}", which is not a direction`);
    else if (!isObject(frames) || Object.values(frames).some((f) => typeof f !== 'string')) err(1, `"frames.${dir}" must map names to strings`);
  }
  if (src.choices !== undefined) {
    if (!isObject(src.choices)) err(1, '"choices" must be a map');
    else for (const [key, c] of Object.entries(src.choices)) {
      // A choice that follows a setting of the document also names the setting, says a value no option
      // is for, and names the option written then; each of its options lists the values it is for.
      const follows = isObject(c) && c.follows !== undefined;
      const fields = follows ? ['default', 'options', 'follows', 'message', 'unmatched'] : ['default', 'options'];
      if (!isObject(c) || Object.keys(c).some((k) => !fields.includes(k)) || typeof c.default !== 'string' || !isObject(c.options)
        || (follows && ['follows', 'message', 'unmatched'].some((k) => c[k] !== undefined && typeof c[k] !== 'string'))) {
        err(1, `the choice "${key}" must have a "default" and "options", and, where it follows a setting, "follows", "message" and "unmatched", and nothing else`);
        continue;
      }
      for (const [name, o] of Object.entries(c.options)) {
        const own = follows ? ['description', 'writes', 'for'] : ['description', 'writes'];
        if (!isObject(o) || Object.keys(o).some((k) => !own.includes(k))
          || typeof o.description !== 'string' || typeof o.writes !== 'string'
          || (o.for !== undefined && (!Array.isArray(o.for) || o.for.some((v) => typeof v !== 'string')))) {
          err(1, `the option "${name}" of the choice "${key}" must have a "description" (a sentence) and "writes" (a selector), and, in a choice that follows a setting, "for" (the values it is for), and nothing else`);
          continue;
        }
        try { checkWrites(parseSelector(o.writes)); } catch (e) { err(1, `the option "${name}" of the choice "${key}": writes: ${e.message}`); }
      }
    }
  }
  if (src.extends !== undefined && typeof src.extends !== 'string') err(1, '"extends" must name a file');
  for (const list of LISTS) {
    const note = src[`${list}-note`];
    if (note !== undefined && (typeof note !== 'string' || /\n\s*\n/.test(note) || !Array.isArray(src[list]))) {
      err(1, `"${list}-note" must be one paragraph of text, in a file with an ${list} list`);
    }
  }
  for (const list of LISTS) {
    if (src[list] === undefined) continue;
    if (!Array.isArray(src[list])) { err(1, `"${list}" must be a list of rows`); continue; }
    src[list].forEach((r, i) => {
      const name = rowName(r, i);
      if (!isObject(r)) { err(1, 'a row must be a map', name); return; }
      for (const k of Object.keys(r)) if (!ROW_FIELDS[list].has(k)) err(1, `"${k}" is not a field of an ${list} row`, name);
      for (const k of REQUIRED) if (r[k] === undefined) err(1, `"${k}" is missing`, name);
      for (const [k, v] of Object.entries(r)) if (typeof v !== 'string') err(1, `"${k}" must be a string`, name);
      for (const [k, allowed] of Object.entries(VALUES)) {
        if (r[k] !== undefined && !allowed.includes(r[k])) err(1, `"${k}: ${r[k]}" is not one of ${allowed.join(', ')}`, name);
      }
      for (const k of ['from', 'to', 'back']) {
        if (typeof r[k] !== 'string' || (k !== 'from' && r[k] === 'text')) continue;
        try {
          const sel = parseSelector(r[k]);
          if (k !== 'from') checkWrites(sel);
        } catch (e) { err(1, `${k}: ${e.message}`, name); }
      }
    });
  }

  // 2 — ids unique in their list (the two lists are keyed from opposite sides; each consumer
  // reads one of them).
  for (const list of LISTS) {
    const seenIds = new Set();
    for (const r of (Array.isArray(src[list]) ? src[list] : [])) {
      if (typeof r?.id !== 'string') continue;
      if (seenIds.has(r.id)) err(2, `two rows of the ${list} list have the id "${r.id}"`, r.id);
      seenIds.add(r.id);
    }
  }

  // 12 — extends: the chain from this file ends at a file that extends none, and meets no file twice.
  const { chain, loop } = chainOf(file, files);
  const extendedBy = Object.keys(files).filter((n) => n !== file && chainOf(n, files).chain.includes(file));
  if (typeof src.extends === 'string') {
    if (!files[src.extends]) err(12, `"extends" names "${src.extends}", and there is no such table`);
    else if (loop) err(12, `"extends" comes back to "${loop}": ${[...chain, loop].join(' → ')}`);
  }
  const hasOutsideReader = Boolean(src.extends) || extendedBy.length > 0;

  // 13 — reader and labels: a file's own, only in a file that extends another. `labels` is one to
  // one, so that it reads in both directions ("labels"): no empty prefix, no two Enscribe prefixes
  // the same, no prefix that begins with another of its side, and each Enscribe prefix a label's
  // form, ending with ":". (A map's keys are different by construction.)
  for (const key of ['reader', 'labels', 'starred', 'statement-words', 'numbered-outputs', 'output-packages']) {
    if (src[key] !== undefined && typeof src.extends !== 'string') err(13, `"${key}" is in a file that extends no other`);
  }
  const outputs = src['numbered-outputs'];
  if (outputs !== undefined && (!Array.isArray(outputs) || outputs.some((o) => typeof o !== 'string' || !/^\S+$/.test(o)))) {
    err(13, `"numbered-outputs" must be a list of output formats, each one word, not ${JSON.stringify(outputs)}`);
  }
  const packages = src['output-packages'];
  const word = (w) => typeof w === 'string' && /^\S+$/.test(w);
  if (packages !== undefined && (!isObject(packages) || Object.entries(packages).some(([k, v]) => !word(k) || !Array.isArray(v) || !v.every((f) => typeof f === 'string' && LATEX_FILE.test(f))))) {
    err(13, `"output-packages" must map each output format to a list of packages' or classes' files (\`RJournal.sty\`), not ${JSON.stringify(packages)}`);
  }
  // Each file it names is some table's package or class (a row's `macro-for`): else its lines would never be given.
  const given = new Set(Object.values(files).flatMap((f) => (Array.isArray(f?.import) ? f.import : [])).map((r) => r?.['macro-for']).filter((f) => typeof f === 'string'));
  if (isObject(packages)) {
    for (const f of new Set(Object.values(packages).flat())) if (typeof f === 'string' && LATEX_FILE.test(f) && !given.has(f)) err(13, `"output-packages" names ${f}, which no row's "macro-for" names: no line of it would be given`);
  }
  if (src.starred !== undefined && src.starred !== true) err(13, `"starred" is \`true\` or absent, not ${JSON.stringify(src.starred)}`);
  if (src['statement-words'] !== undefined && src['statement-words'] !== true) err(13, `"statement-words" is \`true\` or absent, not ${JSON.stringify(src['statement-words'])}`);
  if (src.reader !== undefined && (typeof src.reader !== 'string' || !READER_FORM.test(src.reader))) {
    err(13, `"reader" must be a reader as Pandoc's -f takes it (a name, then +ext or -ext), not ${JSON.stringify(src.reader)}`);
  }
  // A map, then `target` (#838): a list of two, the name of a table up the file's chain whose labels are a map, then
  // `target`; each part read as it is read alone.
  if (Array.isArray(src.labels)) {
    const [named, rest] = src.labels;
    if (src.labels.length !== 2 || rest !== 'target' || typeof named !== 'string' || named === file || !chain.includes(named) || !isObject(files[named]?.labels)) {
      err(13, `"labels" as a list names a table this file extends, whose labels are a map, then \`target\`: not ${JSON.stringify(src.labels)}`);
    }
  // `labels: target` renames a label by the element it names, so it is no map and reads one way.
  } else if (src.labels !== undefined && src.labels !== 'target') {
    // A prefix that maps to nothing (`~`) is a kind Enscribe has no element for: a reference to it is a
    // `<xref>` whose id stands as written, and nothing maps back ("`labels`").
    if (!isObject(src.labels) || Object.values(src.labels).some((v) => typeof v !== 'string' && v !== null)) {
      err(13, '"labels" must be the word `target`, or map each of the format\'s prefixes to Enscribe\'s, or to nothing (~), or name such a map, then `target`');
    } else {
      const pairs = Object.entries(src.labels);
      for (const [theirs, ours] of pairs) {
        if (!theirs || ours === '') err(13, `"labels" has an empty prefix ("${theirs}": "${ours}")`);
        else if (ours !== null && !ours.endsWith(':')) err(13, `"labels": Enscribe's prefix "${ours}" does not end with ":", the form of an Enscribe label`);
      }
      for (const [side, values] of [['the format\'s', pairs.map(([t]) => t)], ['Enscribe\'s', pairs.map(([, o]) => o).filter((o) => o !== null)]]) {
        values.forEach((a, i) => values.forEach((b, j) => {
          if (i >= j || !a || !b) return;
          // Two of the format's prefixes may give one of Enscribe's, where Enscribe has one kind for both: it is written
          // back as the last ("`labels`", ruled 2026-12-17, #820). A YAML map holds no prefix of the format's twice.
          if (a === b) return;
          if (a.startsWith(b) || b.startsWith(a)) err(13, `"labels": ${side} prefixes "${a}" and "${b}" begin alike, so which one an id has is not one answer`);
        }));
      }
    }
  }

  // 14 — the macro file: each line one row's, beside it; only in a file with a reader; the label the
  // line sets is the id its row's `from` tests; no command defined by two lines.
  const defined = new Map();
  for (const r of (Array.isArray(src.import) ? src.import : [])) {
    if (isObject(r) && r['macro-for'] !== undefined) {
      if (r.macro === undefined) err(14, '"macro-for" is on a row with no "macro": it says to which documents a line is given', rowName(r, 0));
      else if (typeof r['macro-for'] !== 'string' || !LATEX_FILE.test(r['macro-for'])) err(14, `"macro-for" must be the file of one package or one class (\`RJournal.sty\`, \`<name>.cls\`), not ${JSON.stringify(r['macro-for'])}`, rowName(r, 0));
    }
    if (!isObject(r) || r.macro === undefined) continue;
    const name = rowName(r, 0);
    if (src.reader === undefined) { err(14, '"macro" is in a file with no "reader": no Pandoc reader reads it before the document', name); continue; }
    const line = macroLineOf(r.macro);
    if (line.problem) { err(14, `"macro" ${line.problem}`, name); continue; }
    let sel = null;
    try { sel = parseSelector(r.from); } catch { /* check 1 says it */ }
    const test = (attr) => sel?.attrs.find((a) => a.name === attr && a.op === '=')?.value ?? null;
    if (r['macro-for'] !== undefined && !line.linked && line.kind === 'mark' && !PACKAGE_MARK.test(line.body)) err(14, '"macro" is a package\'s or a class\'s line, and holds more than its mark after the empty group (`{}\\hypertarget{enscribe:…}{#1}`)', name);
    if (line.linked && r['macro-for'] === undefined) err(14, '"macro" holds its mark inside a link, which only a package\'s or a class\'s line ("macro-for") may', name);
    if (line.kind === 'mark') {
      if (sel?.name !== 'Span' || test('id') !== line.label) err(14, `"macro" sets the mark ${line.label}, and the row's "from" is not the span of that id (Span[id=${line.label}])`, name);
    } else {
      // A command of Pandoc's template, read as its argument: its row is keyed by the log's entry for that
      // command, and names the Pandoc version it was measured with and the upstream report.
      if (sel?.name !== 'MacroAlreadyDefined' || test('command') !== line.command) err(14, `"macro" reads ${line.command} as its argument, and the row's "from" is not that command's entry (MacroAlreadyDefined[command=${line.command}])`, name);
      if (!/\bPandoc \d+\.\d+/.test(r.note ?? '') || !/#654\b/.test(r.note ?? '')) err(14, `"macro" reads ${line.command} as its argument, and the row's "note" does not name the Pandoc version it was measured with and the upstream report (#654)`, name);
    }
    // Two packages may each define a command of one name (`\code`): no document is given both lines unless it uses both.
    const clash = (defined.get(line.command) ?? []).find((other) => other.for === undefined || r['macro-for'] === undefined || other.for === r['macro-for']);
    if (clash) err(14, `"macro" defines ${line.command}, which the row ${clash.name} defines too`, name);
    defined.set(line.command, [...(defined.get(line.command) ?? []), { name, for: r['macro-for'] }]);
  }

  // 11 — frames.
  for (const [dir, frames] of Object.entries(isObject(src.frames) ? src.frames : {})) {
    for (const [name, f] of Object.entries(isObject(frames) ? frames : {})) {
      if (typeof f !== 'string') continue;
      if (f.split('{example}').length !== 2) err(11, `the frame "${dir}.${name}" must hold {example} exactly once`);
    }
  }
  const table = tables[file];
  for (const list of LISTS) {
    for (const r of (Array.isArray(src[list]) ? src[list] : [])) {
      if (!isObject(r)) continue;
      const frame = r.frame ?? 'body';
      if (!isObject(table.frames?.[list]) || typeof table.frames[list][frame] !== 'string') {
        err(11, `the frame "${frame}" is not a frame of the ${list} direction`, r.id);
      }
    }
  }

  // 7 — choices: declared once, named by a row, two options or more, a default among them.
  const declared = isObject(src.choices) ? src.choices : {};
  // Every file up the chain: a choice key is declared in one of them ("`extends`").
  const above = chain.slice(1);
  const readers = [file, ...extendedBy];
  for (const [key, c] of Object.entries(declared)) {
    const twice = above.find((f) => isObject(files[f]?.choices) && key in files[f].choices);
    if (twice) err(7, `the choice "${key}" is declared here and in "${twice}"`);
    const named = readers.some((f) => LISTS.some((l) => (Array.isArray(files[f]?.[l]) ? files[f][l] : []).some((r) => r?.choice === key)));
    if (!named) err(7, `the choice "${key}" is named by no row`);
    if (namesIssue(c?.message)) err(8, `the choice "${key}": its "message" names an issue (${namesIssue(c.message)}): an author reading the run does not know one`);
    if (!isObject(c?.options)) continue;
    if (Object.keys(c.options).length < 2) err(7, `the choice "${key}" has fewer than two options`);
    if (!(c.default in c.options)) err(7, `the choice "${key}" has the default "${c.default}", which is not one of its options`);
    const own = c.options[c.default]?.writes;
    for (const [name, o] of Object.entries(c.options)) {
      if (name !== c.default && typeof own === 'string' && o?.writes === own) err(7, `the choice "${key}": the option "${name}" writes "${own}", as the default does, so the guard cannot tell them apart`);
    }
    if (c.follows === undefined) continue;
    // A choice that follows a setting: each value picks one option, and a value none is for is said.
    const forValue = new Map();
    for (const [name, o] of Object.entries(c.options)) {
      if (!Array.isArray(o?.for)) { err(7, `the choice "${key}" follows "${c.follows}", and its option "${name}" lists no value it is for ("for")`); continue; }
      for (const v of o.for) {
        if (forValue.has(v)) err(7, `the choice "${key}": the value "${v}" is for two options, "${forValue.get(v)}" and "${name}"`);
        else forValue.set(v, name);
      }
    }
    if (typeof c.message !== 'string') err(7, `the choice "${key}" follows "${c.follows}" and has no "message", which says a value no option is for`);
    if (!(c.unmatched in c.options)) err(7, `the choice "${key}" has "unmatched: ${c.unmatched}", which is not one of its options`);
  }

  // Row by row: 3, 4, 7, 8, 9, 10.
  const importRows = table.import ?? [];
  for (const list of LISTS) {
    for (const r of (Array.isArray(src[list]) ? src[list] : [])) {
      if (!isObject(r)) continue;
      const id = r.id;
      const sel = (() => { try { return parseSelector(r.from); } catch { return null; } })();

      if (list === 'export' && sel) {
        // 3 — `vocabulary` exactly when `from` names no vocabulary element.
        const inVocabulary = Object.hasOwn(vocabulary, sel.name);
        if (!inVocabulary && r.vocabulary === undefined) err(3, `"${sel.name}" is not a vocabulary element, and the row has no "vocabulary"`, id);
        if (inVocabulary && r.vocabulary !== undefined) err(3, `"${sel.name}" is a vocabulary element, and the row has "vocabulary"`, id);

        // 4 — the attributes tested are declared, with a value the element lists.
        if (inVocabulary) {
          const a = vocabulary[sel.name]?.enscribe_attributes ?? {};
          for (const t of sel.attrs) {
            if (t.name === 'id') continue;
            const kw = a.kwargs?.[t.name];
            const flag = a.booleans?.[t.name];
            const pos = (a.positional ?? []).find((p) => p?.name === t.name);
            const spec = kw ?? flag ?? pos;
            if (!spec) { err(4, `"${sel.name}" declares no attribute "${t.name}"`, id); continue; }
            if (t.op !== '=') continue;
            const listed = flag ? ['true', 'false'] : (Array.isArray(spec.values) ? spec.values.map(String) : null);
            if (listed && !listed.includes(t.value)) err(4, `"${sel.name}" lists no value "${t.value}" for "${t.name}" (${listed.join(', ')})`, id);
          }
        }
      }

      // 7 — a row's choice.
      if (r.choice !== undefined && !(r.choice in declared) && !above.some((f) => isObject(files[f]?.choices) && r.choice in files[f].choices)) err(7, `the choice "${r.choice}" is not declared`, id);
      if ((r.choice !== undefined) !== (r.disposition === 'choice')) err(7, '"choice" and "disposition: choice" go together', id);

      // 8 — the disposition against the fields.
      if (r.disposition === 'none' && r.to !== undefined) err(8, 'a "none" row has a "to"', id);
      if (r.disposition !== undefined && r.disposition !== 'none' && r.to === undefined) err(8, `a "${r.disposition}" row has no "to"`, id);
      // A reserved mark's span is the macro file's, not the author's: where its row keeps its words, they are all the
      // command printed, and nothing is lost (#908: `\R`, `\email`).
      const fromMark = /^Span\[id=enscribe:[^\]]+\]$/.test(r.from ?? '') && r.macro !== undefined;
      if (r.to === 'text' && r.disposition === 'choice') err(8, '"to: text" keeps only the words, so the row cannot be "choice"', id);
      if (r.to === 'text' && r.disposition === 'maps' && !fromMark) err(8, '"to: text" keeps only the words, so the row cannot be "maps", but where its "from" is the reserved mark its own "macro" line sets', id);
      if ((r.disposition === 'degrades' || r.disposition === 'none') && r.message === undefined) err(8, `a "${r.disposition}" row has no "message"`, id);
      // A message is read by an author, who does not know an issue: the issue goes in the row's note.
      if (namesIssue(r.message)) err(8, `the "message" names an issue (${namesIssue(r.message)}): an author reading the run does not know one; put it in the "note"`, id);
      if (r.report !== undefined && r.disposition !== 'none') err(8, '"report" is only on a "none" row', id);
      // Said on the page alone: what an outside reader hands over no trace of ("The four dispositions").
      if (r.report === 'page' && (list === 'export' || !hasOutsideReader)) err(8, '"report: page" is only on an import row of a format with an outside reader', id);
      if (r.limit !== undefined && r.disposition !== 'degrades' && r.disposition !== 'none') err(8, '"limit" is only on a "degrades" or "none" row', id);
      if (r.limit === 'reader' && !hasOutsideReader) err(8, '"limit: reader", and this format has no outside reader', id);

      if (list === 'export') {
        // 9 — export against round trip.
        const rt = r['round-trip'];
        if (importRows.length > 0 && rt === undefined) err(9, 'the format has an import list, and the row has no "round-trip"', id);
        if (importRows.length === 0 && rt !== undefined) err(9, 'the format has no import list, so nothing comes back', id);
        if (r.disposition === 'none' && rt !== undefined && rt !== 'none') err(9, 'a "none" export cannot come back', id);
        if ((rt === 'maps' || rt === 'degrades') && r.back === undefined) err(9, 'something comes back, and the row has no "back"', id);
        if ((rt === 'none' || rt === undefined) && r.back !== undefined) err(9, 'nothing comes back, and the row has a "back"', id);

        // 10 — maps both ways: the same element comes back (an alias is its target).
        if (rt === 'maps' && sel && typeof r.back === 'string') {
          let backName = null;
          try { backName = r.back === 'text' ? 'text' : parseSelector(r.back).name; } catch { /* reported by 1 */ }
          const same = backName === sel.name
            || (backName && vocabulary[backName] !== undefined && vocabulary[backName] === vocabulary[sel.name]);
          if (backName !== null && !same) err(10, `"round-trip: maps", and "${r.back}" comes back for "${sel.name}"`, id);
        }
      }
    }
  }

  // 5 — coverage: with an export list, every vocabulary key has an export row.
  const exportRows = table.export ?? [];
  if (exportRows.length > 0) {
    const named = new Set(exportRows.map((r) => r.selectors.from?.name).filter(Boolean));
    for (const key of Object.keys(vocabulary)) if (!named.has(key)) err(5, `"${key}" is in the vocabulary and has no export row`);
  }

  // 6 — one main row per element, but a kind of the format's text (`text`, the base file's); rows with one `from`
  // differ in `variant`.
  if (src.text !== undefined) {
    if (typeof src.extends === 'string') err(6, '"text" is in a file that extends another: the kinds of the text are the base file\'s');
    if (!Array.isArray(src.text) || src.text.some((k) => typeof k !== 'string' || !/^\S+$/.test(k))) err(6, `"text" must be a list of kinds, each one word, not ${JSON.stringify(src.text)}`);
  }
  const textKinds = new Set(Array.isArray(table.text) ? table.text : []);
  for (const list of LISTS) {
    const rows = table[list] ?? [];
    const main = new Map();
    const keys = new Map();
    for (const r of rows) {
      const s = r.selectors.from;
      if (!s) continue;
      if (!main.has(s.name)) main.set(s.name, []);
      if (s.classes.length === 0 && s.attrs.length === 0 && r.variant === undefined) main.get(s.name).push(r.id);
      const k = `${canonicalSelector(s)}\u0000${r.variant ?? ''}`;
      if (keys.has(k)) err(6, `"${r.id}" and "${keys.get(k)}" have the same "from" and "variant"`, r.id);
      else keys.set(k, r.id);
    }
    for (const [name, ids] of main) {
      if (ids.length === 0 && !textKinds.has(name)) err(6, `"${name}" has no main row (a row with no attribute tests and no "variant") in the ${list} list`);
      if (ids.length > 1) err(6, `"${name}" has ${ids.length} main rows in the ${list} list: ${ids.join(', ')}`);
    }
  }
}
