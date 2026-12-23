// The comparison page's generated part, and its check (notes/specs/documentation.md, "The comparison page"; reply 14 to
// session 41).
//
// "Why not just use X?" (docs-source/compare/index.emd) compares Enscribe with the tools an author already has. Its words
// are written by hand. Its table of marks, the count of ✓ marks, the dates the tools' documentation was read and the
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
// as Markdown, then written through `enscribe lower`'s own step (rewriteSource), as gen-theme-tokens.mjs does.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import yaml from 'js-yaml';
import { VFile } from 'vfile';
import { rewriteSource } from '../packages/cli/src/cli.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = join(ROOT, 'docs-gen/comparison.yaml');
const PAGE = join(ROOT, 'docs-source/compare/index.emd');
const WHAT_WORKS = join(ROOT, 'docs-source/what-works/index.emd');

export const BEGIN = '<!-- BEGIN generated: comparison (scripts/gen-comparison.mjs) -->';
export const END = '<!-- END generated: comparison -->';

const ENSCRIBE = 'Enscribe';
const GRADES = { yes: { mark: '✓', word: 'Yes' }, partly: { mark: '◐', word: 'Partly' }, no: { mark: '✗', word: 'No' } };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IS_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The data file, read. The core schema keeps a date such as 2026-12-22 as its text, and `yes` and `no` as words.
 *
 * @param {string} text
 * @returns {{ needs: object[], tools: { name: string, version?: string, cells: Record<string, object> }[] }}
 */
export function readComparison(text) {
  const data = yaml.load(text, { schema: yaml.CORE_SCHEMA }) ?? {};
  return {
    needs: Array.isArray(data.needs) ? data.needs : [],
    tools: (Array.isArray(data.tools) ? data.tools : []).map((t) => ({ ...t, cells: t.cells ?? {} })),
  };
}

/**
 * The rows of "What Works Today": each row's address (the empty link that starts it, `<a #ww-… />`) and the words of
 * its first cell.
 *
 * @param {string} source - the page's source
 * @returns {Map<string, string>} address → the row's words
 */
export function whatWorksAddresses(source) {
  const rows = new Map();
  for (const m of source.matchAll(/^\| <a #(ww-[a-z0-9-]+) \/>([^|]*?) \|/gm)) rows.set(m[1], m[2].trim());
  return rows;
}

/** Enscribe's column first, then the others in the order the file has them. */
const inOrder = (tools) => [...tools.filter((t) => t.name === ENSCRIBE), ...tools.filter((t) => t.name !== ENSCRIBE)];

/**
 * What is wrong with the file, each problem in words; none when it is complete.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {Map<string, string>|Set<string>} addresses - the rows of "What Works Today"
 * @returns {string[]}
 */
export function problemsOf(data, addresses) {
  const problems = [];
  for (const need of data.needs) {
    if (!need.id) { problems.push('a need has no id'); continue; }
    if (!need.row) problems.push(`the need "${need.id}" has no words for its row`);
    if (!need.heading) problems.push(`the need "${need.id}" has no heading`);
  }
  if (!data.tools.some((t) => t.name === ENSCRIBE)) problems.push(`the file has no column for ${ENSCRIBE}`);
  for (const tool of data.tools) {
    for (const need of data.needs.filter((n) => n.id)) {
      const cell = tool.cells[need.id];
      const at = `${tool.name}, "${need.id}"`;
      if (!cell) { problems.push(`${tool.name} has no cell for "${need.id}"`); continue; }
      if (!(cell.grade in GRADES)) problems.push(`${at}: the grade "${cell.grade}" is not yes, partly or no`);
      if (!cell.reason) problems.push(`${at}: the cell has no reason`);
      if (tool.name === ENSCRIBE) {
        if (!cell.works) problems.push(`${at}: the cell names no row of "What Works Today"`);
        else if (!addresses.has(cell.works)) problems.push(`${at}: "What Works Today" has no row with the address ${cell.works}`);
        continue;
      }
      if (!cell.source) problems.push(`${at}: the cell has no source`);
      else if (!/^https?:\/\/\S+$/.test(cell.source)) problems.push(`${at}: the source "${cell.source}" is not a web address`);
      if (!cell.read) problems.push(`${at}: the cell has no date it was read`);
      else if (!IS_DATE.test(cell.read)) problems.push(`${at}: the date "${cell.read}" is not a date such as 2026-12-22`);
    }
  }
  return problems;
}

/** The earliest and the latest date a tool's documentation was read. */
export function readDates(data) {
  const dates = data.tools.filter((t) => t.name !== ENSCRIBE)
    .flatMap((t) => Object.values(t.cells).map((c) => c.read)).filter((d) => IS_DATE.test(d ?? '')).sort();
  return { earliest: dates[0], latest: dates[dates.length - 1] };
}

const dayMonth = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]}`; };
const inWords = (iso) => `${dayMonth(iso)} ${iso.slice(0, 4)}`;
function datesSentence({ earliest, latest }) {
  if (earliest === latest) return `We read each tool's own documentation on ${inWords(latest)}.`;
  const sameYear = earliest.slice(0, 4) === latest.slice(0, 4);
  return `We read each tool's own documentation between ${sameYear ? dayMonth(earliest) : inWords(earliest)} and ${inWords(latest)}.`;
}

// A bar in a cell's words would end the cell: it is written `\|`, as in every Markdown table.
const inCell = (words) => String(words).replace(/\|/g, '\\|');

/**
 * The generated part, as Markdown, before `enscribe lower` writes it in signs.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {Map<string, string>} [rows] - the rows of "What Works Today", whose words an Enscribe reason names
 * @returns {string}
 */
export function regionOf(data, rows = new Map()) {
  const tools = inOrder(data.tools);
  const out = [datesSentence(readDates(data))];
  const versions = tools.filter((t) => t.version).map((t) => t.version);
  if (versions.length) out.push(`The versions we read: ${versions.join('; ')}.`);

  const link = (need, words) => `<a href=#cmp-${need.id} \\| ${words}>`;
  const table = [
    `| What you need | ${tools.map((t) => t.name).join(' | ')} |`,
    `|---|${tools.map(() => '---').join('|')}|`,
    ...data.needs.map((need) => `| ${link(need, need.row)} | ${tools.map((t) => link(need, GRADES[t.cells[need.id]?.grade]?.mark ?? '?')).join(' | ')} |`),
    `| Number of ✓ | ${tools.map((t) => data.needs.filter((n) => t.cells[n.id]?.grade === 'yes').length).join(' | ')} |`,
  ];
  out.push(table.join('\n'));

  out.push('<# Why each tool has its mark #>');
  for (const need of data.needs) {
    out.push(`<## #cmp-${need.id} | ${need.heading} ##>`);
    const lines = ['| Tool | Grade | Why, and where we read it |', '|---|---|---|'];
    for (const tool of tools) {
      const cell = tool.cells[need.id] ?? {};
      const where = tool.name === ENSCRIBE
        ? `See <a what-works \\| What Works Today>, row “${inCell(rows.get(cell.works) ?? cell.works)}”.`
        : `<a ${cell.source} \\| Its documentation>, read ${inWords(cell.read)}.`;
      lines.push(`| ${tool.name} | ${GRADES[cell.grade]?.word ?? '?'} | ${inCell(cell.reason)} ${where} |`);
    }
    out.push(lines.join('\n'));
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
 * The cells read more than `days` days before `today`.
 *
 * @param {ReturnType<typeof readComparison>} data
 * @param {string} today - YYYY-MM-DD
 * @param {number} [days]
 * @returns {{ tool: string, need: string, read: string, source: string }[]}
 */
export function staleCells(data, today, days = 90) {
  const limit = Date.parse(`${today}T00:00:00Z`) - days * 86400000;
  return data.tools.filter((t) => t.name !== ENSCRIBE).flatMap((t) => data.needs
    .filter((n) => t.cells[n.id] && Date.parse(`${t.cells[n.id].read}T00:00:00Z`) < limit)
    .map((n) => ({ tool: t.name, need: n.id, read: t.cells[n.id].read, source: t.cells[n.id].source })));
}

// ── The command ──────────────────────────────────────────────────────────────────────────────────

async function main(argv) {
  const rel = (p) => relative(ROOT, p);
  const data = readComparison(readFileSync(DATA, 'utf8'));
  const rows = whatWorksAddresses(readFileSync(WHAT_WORKS, 'utf8'));

  if (argv.includes('--stale')) {
    const days = Number(argv[argv.indexOf('--days') + 1]) || 90;
    const today = argv.includes('--today') ? argv[argv.indexOf('--today') + 1] : new Date().toISOString().slice(0, 10);
    const old = staleCells(data, today, days);
    console.log(`[comparison] ${old.length} cell(s) read more than ${days} days before ${today}:`);
    for (const c of old) console.log(`  ${c.tool}, "${c.need}": read ${c.read}, ${c.source}`);
    if (argv.includes('--links')) {
      const sources = [...new Set(data.tools.flatMap((t) => Object.values(t.cells).map((c) => c.source)).filter(Boolean))];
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

  const problems = problemsOf(data, rows);
  if (problems.length) {
    console.error(`[comparison] ${rel(DATA)} has ${problems.length} problem(s):\n${problems.map((p) => `  ${p}`).join('\n')}`);
    return 1;
  }
  const existing = readFileSync(PAGE, 'utf8');
  const next = withRegion(existing, inSigns(regionOf(data, rows)));
  if (argv.includes('--check')) {
    if (next !== existing) {
      console.error(`[comparison] the generated part of ${rel(PAGE)} is STALE. Run: node scripts/gen-comparison.mjs`);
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
