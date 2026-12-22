// The pipeline-roster guard (wave-1 walk merges) — the guard pipeline-contract.md
// proposed for itself ("a future guard could assert the roster against index.js's
// registration order") and the pass-map audit found was never built, which is exactly
// how the roster drifted three passes behind the code.
//
// Asserts that the contract's plugin-roster table and enscribeInterpreter's actual
// `this.use(...)` registration sequence (the passes of its two stages, in the order it
// registers the stages) are the SAME NAMES IN THE SAME ORDER. A new
// pass therefore fails CI until the spec names it — pairing with the engine-side
// walk-budget test (packages/enscribe/test/walk-budget.test.js, which counts
// shared-walker traversals), so adding a pipeline pass is always a deliberate act
// recorded in the contract, with its walk cost justified under the co-travel rule
// (pipeline-contract.md §"The walk budget").
//
// Lives at the REPO ROOT, not in packages/enscribe/test: the check reads both the
// engine source AND the notes/ prose surface, and the one-way language/engine boundary
// (check-boundary.mjs Rule 2b) forbids engine code from path-reading the prose surface.
// Root scripts/ is the established seam for cross-surface guards (docs:check,
// check:theme-tokens, examples:check).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = join(ROOT, 'packages', 'enscribe', 'src', 'interpreter', 'index.js');
const CONTRACT = join(ROOT, 'notes', 'specs', 'pipeline-contract.md');

/** Every `this.use(<name>)` / `this.use(function <name>()` in `text`, in order. `this.use(` is
 *  unique to the interpreter's attachers (the lift path and inner processors chain bare `.use(`). */
function usedNames(text) {
  const names = [];
  const re = /this\.use\(\s*(?:function\s+([A-Za-z0-9_]+)|([A-Za-z0-9_]+))/g;
  for (let m; (m = re.exec(text)); ) names.push(m[1] ?? m[2]);
  return names;
}

/** The body of the top-level `export function <name>(` in `source`, up to its closing `}` at the
 *  start of a line; null if the file has no such function. */
function bodyOf(source, name) {
  const start = source.indexOf(`\nexport function ${name}(`);
  if (start === -1) return null;
  const end = source.indexOf('\n}', start + 1);
  return source.slice(start, end === -1 ? undefined : end);
}

/** The registration sequence. enscribeInterpreter registers its two named stages, the reading and
 *  the rendering (pipeline.md, "Stages 1 and 2: the reading"), and each stage registers its passes:
 *  the sequence is the passes of each stage, in the order enscribeInterpreter registers the stages.
 *  A name enscribeInterpreter registers that registers nothing itself is a pass, and stands for itself. */
function registeredNames(source) {
  const top = bodyOf(source, 'enscribeInterpreter');
  if (top === null) return [];
  return usedNames(top).flatMap((name) => {
    const body = bodyOf(source, name);
    const passes = body === null ? [] : usedNames(body);
    return passes.length ? passes : [name];
  });
}

/** The contract roster: the plugin-name column of every table row in the
 *  "## Plugin roster" section whose Step cell is not '—' (the '—' rows describe the
 *  compiler, which is not a `.use()` registration). The name is the row's first
 *  identifier token, so annotations like "(anon fn wrapping …)" don't participate. */
function rosterNames(md) {
  const start = md.indexOf('## Plugin roster');
  const rest = md.slice(start + 1);
  const end = rest.indexOf('\n## ');
  const section = rest.slice(0, end === -1 ? undefined : end);
  const names = [];
  for (const line of section.split('\n')) {
    const m = line.match(/^\|\s*([^|]+?)\s*\|\s*`?([A-Za-z0-9_]+)[^|]*\|/);
    if (!m) continue;
    const step = m[1];
    if (step === 'Step' || /^-+$/.test(step.replace(/\s/g, '')) || step === '—') continue;
    names.push(m[2]);
  }
  return names;
}

// Mirror gen-spec-data's boundary constraint (check-boundary.mjs RULE2B_ALLOW): this is a
// check-time-only prose read that SKIPS when the notes/ surface is absent (an engine
// consumed outside the monorepo has no contract to compare — and no roster drift to guard).
let contractMd;
try {
  contractMd = readFileSync(CONTRACT, 'utf8');
} catch {
  console.log('[pipeline-roster] SKIP — notes/specs/pipeline-contract.md not present (engine consumed standalone)');
  process.exit(0);
}

const actual = registeredNames(readFileSync(INDEX, 'utf8'));
const roster = rosterNames(contractMd);

const fail = (msg) => { console.error(`[pipeline-roster] ${msg}`); process.exit(1); };

if (actual.length === 0) fail('found no this.use(...) registrations — the extraction regex broke');
if (roster.length === 0) fail('found no roster rows in pipeline-contract.md — the table parse broke');

if (actual.length !== roster.length || actual.some((n, i) => n !== roster[i])) {
  fail(
    'enscribeInterpreter\'s registration order and pipeline-contract.md\'s plugin roster disagree.\n' +
    '  A new/removed/reordered pass must update the contract roster in the same commit (and justify\n' +
    '  its walk cost under the co-travel rule — pipeline-contract.md §"The walk budget").\n' +
    `  Code:   [${actual.join(', ')}]\n` +
    `  Roster: [${roster.join(', ')}]`,
  );
}

// The contract's other columns that name plugins (#567). The `file.data` table says of its
// own columns: "'Set by' / 'Read by' name the plugins (see the roster for their sources)";
// the internal-node table's "Produced by" names them too; and in the roster's dependency
// column a plugin is named in an "after …" or "before …" clause (its "produces / writes /
// sets …" clauses name outputs, such as `enscribeTag` nodes, and are not checked). Every
// `enscribe…` name in those places is a registered step, so a step merged into another or
// renamed in the code fails here, not later in a reader's hands (the citation step was named
// `enscribeCitationIndex` in three tables and a paragraph long after the code fused it into
// `enscribeDataIndexes`). Other names in those cells (`buildCitationIndex`, "the compiler")
// are not plugin names and are not checked.
const dependencyClauses = (cell) => cell.split(';').filter((c) => /^\s*(after|before)\b/.test(c)).join(';');
const PLUGIN_COLUMNS = [
  { section: '## Plugin roster', columns: ['Key dependency / `file.data` output'], names: dependencyClauses },
  { section: '## The `file.data` namespace', columns: ['Set by', 'Read by'], names: (cell) => cell },
  { section: '## Internal node types', columns: ['Produced by'], names: (cell) => cell },
];

/** The cells of one table column, by its header text, in the section that starts `heading`. */
function columnCells(md, heading, header) {
  const start = md.indexOf(heading);
  if (start === -1) fail(`no section "${heading}" in pipeline-contract.md — the table parse broke`);
  const rest = md.slice(start + heading.length);
  const end = rest.indexOf('\n## ');
  const rows = rest.slice(0, end === -1 ? undefined : end).split('\n')
    .filter((l) => l.startsWith('|'))
    .map((l) => l.slice(1, l.trimEnd().endsWith('|') ? l.trimEnd().length - 1 : undefined).split(/(?<!\\)\|/).map((c) => c.trim()));
  const col = rows[0]?.indexOf(header) ?? -1;
  if (col === -1) fail(`no column "${header}" under "${heading}" in pipeline-contract.md — the table parse broke`);
  return rows.slice(2).map((r) => ({ row: r[0], cell: r[col] ?? '' }));
}

const registered = new Set(actual);
const stale = [];
for (const { section, columns, names } of PLUGIN_COLUMNS) {
  for (const header of columns) {
    for (const { row, cell } of columnCells(contractMd, section, header)) {
      for (const [, name] of names(cell).matchAll(/`(enscribe[A-Z][A-Za-z0-9]*)`/g)) {
        if (!registered.has(name)) stale.push(`${section.replace(/^## /, '')} / ${row} / "${header}": ${name}`);
      }
    }
  }
}
if (stale.length) {
  fail(
    'pipeline-contract.md names a plugin that enscribeInterpreter does not register:\n' +
    stale.map((s) => `  ${s}`).join('\n') + '\n' +
    '  Name the registered step that does the work (see the roster); a function it calls may follow in parentheses.',
  );
}

console.log(`[pipeline-roster] OK — ${actual.length} registrations match the contract roster, in order; every plugin the contract's tables name is registered`);
