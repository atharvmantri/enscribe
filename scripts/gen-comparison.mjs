// The comparison page's generated part, and its check (notes/specs/documentation.md, "The comparison page"; reply 14 to
// session 41).
//
// "Why not just use X?" (docs-source/compare/index.emd) compares Enscribe with the tools an author already has. Its words
// are written by hand. Its table of marks, the count of each tool's cells graded yes, the dates the tools' documentation was read and the
// reasons for each mark are made from one data file, docs-gen/comparison.yaml, and written between two marked lines,
// as scripts/gen-theme-tokens.mjs writes the theming page's table of tokens. No count and no date is typed by hand.
//
//   node scripts/gen-comparison.mjs               write the generated part of the page
//   node scripts/gen-comparison.mjs --check       on every commit, with no network: the file's shape, every Enscribe
//                                                 cell names a row of "What Works Today" that exists, and the page is
//                                                 what this script writes (non-zero, with each problem named)
//   node scripts/gen-comparison.mjs --stale       at release: the cells read more than 90 days ago (--days N to change
//     [--days N] [--today YYYY-MM-DD] [--links]   it); with --links, also each source that no longer loads (it fetches
//                                                 each address, so it needs the network). It never fails a test.
//
// The page is written in signs, as every docs page is (documentation.md, "Every page in signs", #772): the part is built
// as source, its tables in CSV, then written through `enscribe lower`'s own step (rewriteSource), as
// gen-theme-tokens.mjs does.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { VFile } from 'vfile';
import { fromHtml } from 'hast-util-from-html';
import { visit } from 'unist-util-visit';
import { rewriteSource } from '../packages/cli/src/cli.js';
import { buildEnscribePipeline, csvField } from '../packages/enscribe/src/interpreter/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'docs-gen/comparison.yaml');
const PAGE = join(ROOT, 'docs-source/compare/index.emd');
const WHAT_WORKS = join(ROOT, 'docs-source/what-works/index.emd');

export const BEGIN = '<!-- BEGIN generated: comparison (scripts/gen-comparison.mjs) -->';
export const END = '<!-- END generated: comparison -->';

const ENSCRIBE = 'Enscribe';
// The grades. Each one's mark, a word, stands in the data file (`marks:`; reply 20 to session 41): the one word the page
// shows for that grade, in the main table and in the tables of reasons alike.
const GRADES = ['yes', 'partly', 'no'];
// A character that would end or change the tag a mark stands in: its bar, an angle bracket, a backslash (`\>` is no
// tag's edge) or a backtick (shorthand-syntax.md). A comma or a quote is quoted as CSV quotes it (csvField).
const ENDS_A_TAG_IN_A_MARK = /[|<>\\`]/;
const ISSUES = 'https://github.com/enscribejs/enscribe/issues/';
// An Enscribe cell's words for what is not planned (documentation.md, "Enscribe's cells"; reply 19 to session 41).
const NOT_PLANNED = 'not-planned';
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IS_ID = /^[a-z0-9-]+$/;
const IS_WEB_ADDRESS = /^https?:\/\/[^\s|<>]+$/;
// A label in the table or a heading: it stands inside a tag, where these end the tag or the cell.
const ENDS_A_TAG = /[|<>]/;
/** A day of the calendar, written as 2026-12-22. */
const isDate = (d) => {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const time = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === d;
};

/**
 * The data file, read. The core schema keeps a date such as 2026-12-22 as its text, and `yes` and `no` as words.
 *
 * @param {string} text
 * @returns {{ needs: object[], tools: { name: string, version?: string, cells: Record<string, object> }[] }}
 */
export function readComparison(text) {
  const data = yaml.load(text, { schema: yaml.CORE_SCHEMA }) ?? {};
  return {
    marks: data.marks && typeof data.marks === 'object' ? data.marks : null,
    needs: Array.isArray(data.needs) ? data.needs : [],
    tools: (Array.isArray(data.tools) ? data.tools : []).map((t) => ({ ...t, cells: t.cells ?? {} })),
  };
}

/**
 * The rows of "What Works Today" as the page shows them: each row whose first cell opens with an empty link holding an
 * address (`<a #ww-… />`), with the words of that cell. The page is read by the engine, as a reader's browser gets it,
 * so a row inside a comment or a code listing is no row, and however the row is spelled, it is found.
 *
 * @param {string} source - the page's source
 * @returns {[string, string][]} address and the row's words, in the page's order (an address held twice is twice)
 */
export function whatWorksRows(source) {
  return readWhatWorks(source).map(({ id, words }) => [id, words]);
}

/**
 * The issues each row of "What Works Today" links, by the row's address (documentation.md, "What is planned, and
 * 'What Works Today'"): the check holds a cell's planned issues to them.
 * @param {string} source - the page's source
 * @returns {Map<string, Set<number>>}
 */
export function whatWorksIssues(source) {
  return new Map(readWhatWorks(source).map(({ id, issues }) => [id, issues]));
}

/** The rows of "What Works Today" as the engine renders the page: each row's address, words, and the issues it links. */
function readWhatWorks(source) {
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: WHAT_WORKS, value: source })));
  const words = (node) => (node.type === 'text' ? node.value : (node.children ?? []).map(words).join(''));
  const rows = [];
  visit(fromHtml(html), 'element', (row) => {
    if (row.tagName !== 'tr') return;
    const first = row.children.find((c) => c.type === 'element' && c.tagName === 'td');
    const anchor = first?.children.find((c) => c.type === 'element');
    const id = anchor?.tagName === 'a' && anchor.properties?.href == null ? anchor.properties?.id : null;
    if (typeof id !== 'string' || !id.startsWith('ww-')) return;
    const issues = new Set();
    visit(row, 'element', (a) => {
      const href = String(a.properties?.href ?? '');
      const n = a.tagName === 'a' && href.startsWith(ISSUES) ? Number(href.slice(ISSUES.length)) : NaN;
      if (Number.isInteger(n)) issues.add(n);
    });
    rows.push({ id, words: words(first).replace(/\s+/g, ' ').trim(), issues });
  });
  return rows;
}

/** The rows of "What Works Today" by address (whatWorksRows). */
export const whatWorksAddresses = (source) => new Map(whatWorksRows(source));

/** Enscribe's column first, then the others in the order the file has them. */
const inOrder = (tools) => [...tools.filter((t) => t.name === ENSCRIBE), ...tools.filter((t) => t.name !== ENSCRIBE)];

/**
 * What is wrong with the file, each problem in words; none when it is complete.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {Map<string, string>|Set<string>} addresses - the rows of "What Works Today"
 * @returns {string[]}
 */
export function problemsOf(data, addresses, { issues = null, legend = null } = {}) {
  const problems = [];
  const grades = GRADES;
  if (!grades.every((g) => typeof data.marks?.[g] === 'string' && data.marks[g] !== '')) {
    problems.push('the file gives no mark for yes, partly or no (`marks:`)');
  } else {
    grades.forEach((g, i) => {
      const mark = data.marks[g];
      if (mark.trim() === '') problems.push(`the mark for ${g} is blank`);
      if (ENDS_A_TAG_IN_A_MARK.test(mark)) problems.push(`the mark for ${g} holds a character that would end or change its tag: ${mark}`);
      if (mark === '?') problems.push(`the mark for ${g} is ?, the sign for a grade the table does not know`);
      for (const other of grades.slice(i + 1)) if (data.marks[other] === mark) problems.push(`the marks for ${g} and ${other} are alike: ${mark}`);
      // The legend above the table, written by hand, begins each grade's line with its word: held to the file's.
      const begins = new RegExp(`^<li>\\s*${mark.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`, 'm');
      if (legend != null && !begins.test(legend)) problems.push(`the legend has no line that begins with the mark for ${g} and a colon: ${mark}:`);
    });
  }
  if (!data.needs.length) problems.push('the file lists no needs');
  const ids = new Set();
  for (const need of data.needs) {
    if (!need.id) { problems.push('a need has no id'); continue; }
    if (!IS_ID.test(need.id)) problems.push(`the need "${need.id}": an id is small letters, digits and hyphens`);
    if (ids.has(need.id)) problems.push(`the need "${need.id}" is listed twice`);
    ids.add(need.id);
    if (!need.row) problems.push(`the need "${need.id}" has no words for its row`);
    else if (ENDS_A_TAG.test(need.row)) problems.push(`the need "${need.id}": its row words hold |, < or >`);
    if (!need.heading) problems.push(`the need "${need.id}" has no heading`);
    else if (ENDS_A_TAG.test(need.heading)) problems.push(`the need "${need.id}": its heading holds |, < or >`);
  }
  if (!data.tools.some((t) => t.name === ENSCRIBE)) problems.push(`the file has no column for ${ENSCRIBE}`);
  if (!data.tools.some((t) => t.name && t.name !== ENSCRIBE)) problems.push(`the file has no tool beside ${ENSCRIBE}`);
  const names = new Set();
  for (const tool of data.tools) {
    if (!tool.name) { problems.push('a tool has no name'); continue; }
    if (names.has(tool.name)) problems.push(`the tool "${tool.name}" is listed twice`);
    names.add(tool.name);
    if (tool.name !== ENSCRIBE && !tool.version) problems.push(`the tool "${tool.name}" has no version`);
    for (const id of Object.keys(tool.cells)) {
      if (!ids.has(id)) problems.push(`${tool.name} has a cell for "${id}", which is no need of the file`);
    }
    for (const id of ids) {
      const cell = tool.cells[id];
      const at = `${tool.name}, "${id}"`;
      if (!cell) { problems.push(`${tool.name} has no cell for "${id}"`); continue; }
      if (!GRADES.includes(cell.grade)) problems.push(`${at}: the grade "${cell.grade}" is not yes, partly or no`);
      if (!cell.reason) problems.push(`${at}: the cell has no reason`);
      if (tool.name === ENSCRIBE) {
        if (!cell.works) problems.push(`${at}: the cell names no row of "What Works Today"`);
        else if (!addresses.has(cell.works)) problems.push(`${at}: "What Works Today" has no row with the address ${cell.works}`);
        const graded = cell.grade === 'partly' || cell.grade === 'no';
        const notPlanned = cell[NOT_PLANNED];
        const saysPlans = cell.planned !== undefined || notPlanned !== undefined;
        if (graded && !saysPlans) {
          problems.push(`${at}: a cell graded ${cell.grade} says what is planned (\`planned:\`, the issues by number), what is not (\`not-planned:\`, in words), or both`);
        }
        if (graded && cell.planned !== undefined) {
          if (!(Array.isArray(cell.planned) && cell.planned.length && cell.planned.every((n) => Number.isInteger(n) && n > 0))) {
            problems.push(`${at}: \`planned\` is one or more issue numbers: ${[].concat(cell.planned).join(', ')}`);
          } else {
            // Each planned issue is one "What Works Today" links in the row the cell names, so the pages agree (review 2).
            const seen = new Set();
            for (const n of cell.planned) {
              if (seen.has(n)) problems.push(`${at}: the issue #${n} is named twice`);
              seen.add(n);
              if (issues && cell.works && !issues.get(cell.works)?.has(n)) problems.push(`${at}: "What Works Today", row ${cell.works}, links no issue #${n}`);
            }
          }
        }
        // What is not planned, in words: the note writes them after "Not planned:" and ends them (reply 19).
        if (graded && notPlanned !== undefined) {
          if (typeof notPlanned !== 'string' || notPlanned.trim() === '') problems.push(`${at}: \`not-planned\` says in words what is not planned`);
          else if (/\.\s*$/.test(notPlanned)) problems.push(`${at}: \`not-planned\` ends with a full stop, which the note writes: ${notPlanned}`);
        }
        if (cell.grade === 'yes' && saysPlans) problems.push(`${at}: a cell graded yes says nothing of what is planned`);
        continue;
      }
      if (cell.planned !== undefined || cell[NOT_PLANNED] !== undefined) problems.push(`${at}: only an Enscribe cell says what is planned`);
      if (!cell.source) problems.push(`${at}: the cell has no source`);
      else if (!IS_WEB_ADDRESS.test(cell.source)) problems.push(`${at}: the source "${cell.source}" is not a web address`);
      if (!cell.read) problems.push(`${at}: the cell has no date it was read`);
      else if (!isDate(cell.read)) problems.push(`${at}: the date "${cell.read}" is not a date such as 2026-12-22`);
    }
  }
  return problems;
}

/** The problems of "What Works Today" itself: an address held by two rows. */
export function whatWorksProblems(rows) {
  const seen = new Set();
  const twice = new Set(rows.map(([id]) => id).filter((id) => (seen.has(id) ? true : (seen.add(id), false))));
  return [...twice].map((id) => `"What Works Today" holds the address ${id} on two rows`);
}

/** The earliest and the latest date a tool's documentation was read. */
export function readDates(data) {
  const dates = data.tools.filter((t) => t.name !== ENSCRIBE)
    .flatMap((t) => data.needs.map((n) => t.cells[n.id]?.read)).filter(isDate).sort();
  return { earliest: dates[0], latest: dates[dates.length - 1] };
}

const dayMonth = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const inWords = (iso) => `${dayMonth(iso)} ${iso.slice(0, 4)}`;
function datesSentence({ earliest, latest }) {
  if (!earliest) return '';
  if (earliest === latest) return `We read each tool's own documentation on ${inWords(latest)}.`;
  const sameYear = earliest.slice(0, 4) === latest.slice(0, 4);
  return `We read each tool's own documentation between ${sameYear ? dayMonth(earliest) : inWords(earliest)} and ${inWords(latest)}.`;
}

/**
 * What is planned for an Enscribe cell graded partly or no, and what is not, in words (documentation.md, "The
 * comparison page"): the one source of the cell's note and of its reason's words, so the two cannot disagree. null
 * for any other cell.
 * @param {object} cell
 */
function plannedWords(cell) {
  if (cell?.grade !== 'partly' && cell?.grade !== 'no') return null;
  const words = [];
  if (Array.isArray(cell.planned) && cell.planned.length) words.push(`Planned: ${cell.planned.map((n) => `<a ${ISSUES}${n} | #${n}>`).join(', ')}.`);
  if (typeof cell[NOT_PLANNED] === 'string') words.push(`Not planned: ${cell[NOT_PLANNED]}.`);
  return words.join(' ') || null;
}

/** A table in CSV, each field written by the engine's one CSV writer: the one form of every table of the part (reply 19). */
const csvTable = (rows) => ['<table csv +parse-text>', ...rows.map((r) => r.map(csvField).join(',')), '</table>'].join('\n');

/**
 * The generated part, before `enscribe lower` writes it in signs.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {Map<string, string>} [rows] - the rows of "What Works Today", whose words an Enscribe reason names
 * @returns {string}
 */
export function regionOf(data, rows = new Map()) {
  const tools = inOrder(data.tools);
  const out = [datesSentence(readDates(data))].filter(Boolean);
  const versions = tools.filter((t) => t.version).map((t) => t.version);
  if (versions.length) out.push(`The versions we read: ${versions.join('; ')}.`);

  // A grade's word, from the data file; ? for a grade the table does not know. The main table and the tables of
  // reasons both ask it, so each grade has one word on the page (reply 20).
  const mark = (grade) => (GRADES.includes(grade) ? data.marks?.[grade] ?? '?' : '?');
  // The main table, in CSV, in a minipage, which collects the notes of Enscribe's cells at its own foot (reply 17).
  const link = (need, words, title) => `<a href=#cmp-${need.id}${title ? ` title="${title}"` : ''} | ${words}>`;
  const tableRows = [
    ['What you need', ...tools.map((t) => t.name)],
    ...data.needs.map((need) => [link(need, need.row), ...tools.map((t) => {
      // The mark is a word; its title says, to a reader who hears the page, whose mark it is.
      const cell = t.cells[need.id];
      const grade = GRADES.includes(cell?.grade) ? cell.grade : null;
      const planned = t.name === ENSCRIBE ? plannedWords(cell) : null;
      return link(need, mark(grade), grade ? `${t.name}: ${grade}` : null) + (planned ? `<note | ${planned}>` : '');
    })]),
    [`Number of ${mark('yes')}`, ...tools.map((t) => String(data.needs.filter((n) => t.cells[n.id]?.grade === 'yes').length))],
  ];
  out.push(['<minipage #mp:comparison -numbered -border>', csvTable(tableRows), '</minipage>'].join('\n'));

  out.push('<# Why each tool has its mark #>');
  for (const need of data.needs) {
    out.push(`<## #cmp-${need.id} | ${need.heading} ##>`);
    out.push(csvTable([['Tool', 'Grade', 'Why, and where we read it'], ...tools.map((tool) => {
      const cell = tool.cells[need.id] ?? {};
      const where = tool.name === ENSCRIBE
        ? `See <a what-works#${cell.works} | What Works Today>, row “${rows.get(cell.works) ?? cell.works}”.`
        : `<a ${cell.source} | Its documentation>, read ${inWords(cell.read)}.`;
      // An Enscribe cell graded partly or no: the words of its note, from the same fields (plannedWords).
      const planned = tool.name === ENSCRIBE ? plannedWords(cell) : null;
      return [tool.name, mark(cell.grade), [cell.reason, planned, where].filter(Boolean).join(' ')];
    })]));
  }
  return out.join('\n\n') + '\n';
}

/** The part as `enscribe lower` writes it. What lower says about it stops the script: the part is never mended by hand. */
function inSigns(markdown) {
  const file = new VFile({ path: PAGE, value: markdown });
  const written = rewriteSource(markdown, { command: 'lower', file });
  if (file.messages.length) throw new Error(`gen-comparison: \`enscribe lower\` reports on the generated part:\n${file.messages.map((m) => `  ${m.reason}`).join('\n')}`);
  return written.replace(/\s+$/, '') + '\n';
}

/**
 * The page with the generated part between its marked lines; the page outside them is kept as written.
 *
 * @param {string} page
 * @param {string} region
 * @returns {string}
 */
export function withRegion(page, region) {
  const b = page.indexOf(BEGIN);
  const e = page.indexOf(END);
  if (b === -1 || e === -1 || e < b) throw new Error(`gen-comparison: the page has no marked lines (${BEGIN} … ${END}).`);
  // A blank line after the opening line: what `enscribe lower` writes between a comment and a paragraph.
  return page.slice(0, b + BEGIN.length) + '\n\n' + region + '\n' + page.slice(e);
}

/**
 * Where two texts first differ, in words, or null when they are the same.
 *
 * @param {string} expected - what the script writes
 * @param {string} actual - what the page holds
 * @returns {string|null}
 */
export function firstDifference(expected, actual) {
  const a = expected.split('\n');
  const b = actual.split('\n');
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] !== b[i]) return `line ${i + 1}: the script writes "${a[i] ?? ''}", and the page holds "${b[i] ?? ''}"`;
  }
  return null;
}

/**
 * The cells read more than `days` days before `today`.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {string} today - YYYY-MM-DD
 * @param {number} [days]
 * @returns {{ tool: string, need: string, read: string, source: string }[]}
 */
export function staleCells(data, today, days = 90) {
  const limit = Date.parse(`${today}T00:00:00Z`) - days * 86400000;
  // Only the cells of needs the file lists are on the page.
  return data.tools.filter((t) => t.name !== ENSCRIBE).flatMap((t) => data.needs
    .filter((n) => t.cells[n.id] && Date.parse(`${t.cells[n.id].read}T00:00:00Z`) < limit)
    .map((n) => ({ tool: t.name, need: n.id, read: t.cells[n.id].read, source: t.cells[n.id].source })));
}

// ── The command ──────────────────────────────────────────────────────────────────────────────────

async function main(argv) {
  const rel = (p) => relative(ROOT, p);
  const data = readComparison(readFileSync(DATA, 'utf8'));
  const rowList = whatWorksRows(readFileSync(WHAT_WORKS, 'utf8'));
  const rows = new Map(rowList);

  if (argv.includes('--stale')) {
    const asked = Number(argv[argv.indexOf('--days') + 1]);
    const days = argv.includes('--days') && Number.isFinite(asked) ? asked : 90;
    const today = argv.includes('--today') ? argv[argv.indexOf('--today') + 1] : new Date().toISOString().slice(0, 10);
    const old = staleCells(data, today, days);
    console.log(`[comparison] ${old.length} cell(s) read more than ${days} days before ${today}:`);
    for (const c of old) console.log(`  ${c.tool}, "${c.need}": read ${c.read}, ${c.source}`);
    if (argv.includes('--links')) {
      const sources = [...new Set(data.tools.flatMap((t) => data.needs.map((n) => t.cells[n.id]?.source)).filter(Boolean))];
      let dead = 0;
      for (const url of sources) {
        let status;
        try { status = (await fetch(url, { redirect: 'follow' })).status; } catch (err) { status = err.message; }
        if (status !== 200) { dead++; console.log(`  does not load (${status}): ${url}`); }
      }
      console.log(`[comparison] ${dead} of ${sources.length} source(s) do not load.`);
    }
    return 0;
  }

  const whatWorks = readFileSync(WHAT_WORKS, 'utf8');
  const page = readFileSync(PAGE, 'utf8');
  const legend = page.slice(0, page.indexOf(BEGIN));   // the page's words above the marked lines
  const problems = [...problemsOf(data, rows, { issues: whatWorksIssues(whatWorks), legend }), ...whatWorksProblems(rowList)];
  if (problems.length) {
    console.error(`[comparison] ${rel(DATA)} has ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return 1;
  }
  const existing = readFileSync(PAGE, 'utf8');
  const next = withRegion(existing, inSigns(regionOf(data, rows)));
  if (argv.includes('--check')) {
    if (next !== existing) {
      console.error(`[comparison] the generated part of ${rel(PAGE)} is STALE, at ${firstDifference(next, existing)}. Run: node scripts/gen-comparison.mjs`);
      return 1;
    }
    return 0;
  }
  if (next !== existing) {
    writeFileSync(PAGE, next, 'utf8');
    console.log(`[comparison] wrote the generated part of ${rel(PAGE)}`);
  } else console.log(`[comparison] ${rel(PAGE)} is up to date`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
