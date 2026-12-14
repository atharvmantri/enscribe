// Structure check of the generated page "What translates" (docs-source/interchange/index.emd), beside the
// freshness check in `docs:check` (notes/specs/documentation.md, the page table). The freshness check holds
// the committed page to the generator; this one holds the page to the rule the generator is meant to
// follow, read against the tables themselves and the guard's registry of known failures:
//
//   1. In each part of a direction, the rows stand in one table for each disposition, under its label,
//      in the legend's order (disposition-labels.mjs); a label is followed by its table.
//   2. No table on the page has a column empty for all its rows.
//   3. Each format and direction lists as many rows of each disposition as its table holds (its own rows:
//      a row a table inherits is listed with the table it comes from).
//   4. Each row the registry marks stands with its mark: on an export, as many rows hold an issue in
//      "Not working yet" as the registry marks in the export's checks, and as many hold "not working yet"
//      beside "After a round trip" as it marks in the round trip's; on an import, as many hold an issue in
//      "Not working yet" as it marks in any check.
//
// The page is read by its lines, which the generator writes in a few fixed forms: `<section | …>`,
// `<sub-section | …>`, `<sub-sub-section | …>`, a bold line, a table. A cell is split from the next at a
// pipe that is not escaped (an issue link in a cell writes its own pipe `\|`).

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { CHECKS, ROUND_TRIP_CHECKS, KNOWN_FAILURES } from '../packages/cli/test/interchange-rows.known-failures.js';
import { DISPOSITIONS, labelOf } from './disposition-labels.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = join(ROOT, 'docs-source', 'interchange', 'index.emd');

const LABELS = new Map(DISPOSITIONS.map((d, i) => [`**${labelOf(d.key)}**`, { key: d.key, rank: i }]));
const cellsOf = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(/(?<!\\)\|/).map((c) => c.trim());

/** The page as tables, each with where it stands: format, direction, part, label. */
function readPage(text) {
  const formatOf = new Map(Object.entries(INTERCHANGE).map(([f, t]) => [t.name, f]));
  const tables = [];
  const labelsInPart = [];
  let format = null, direction = null, part = null, label = null, current = null;
  for (const line of text.split('\n')) {
    let m;
    if ((m = /^<section \| (.*)>$/.exec(line))) { format = formatOf.get(m[1]) ?? null; direction = null; part = null; label = null; current = null; continue; }
    if ((m = /^<sub-section \| (.*)>$/.exec(line))) {
      direction = /^From Enscribe to /.test(m[1]) ? 'export' : / to Enscribe$/.test(m[1]) ? 'import' : null;
      part = null; label = null; current = null; continue;
    }
    if ((m = /^<sub-sub-section \| (.*)>$/.exec(line))) {
      part = m[1]; label = null; current = null;
      if (direction) labelsInPart.push({ format, direction, part, labels: [] });
      continue;
    }
    if (LABELS.has(line.trim())) {
      label = LABELS.get(line.trim());
      if (direction && part) labelsInPart[labelsInPart.length - 1].labels.push({ ...label, followed: false });
      current = null; continue;
    }
    if (line.startsWith('|')) {
      if (!current) {
        current = { format, direction, part, label, headers: cellsOf(line), rows: [] };
        tables.push(current);
        if (direction && part && label) labelsInPart[labelsInPart.length - 1].labels.at(-1).followed = true;
      } else if (!/^\|(\s*-+\s*\|)+\s*$/.test(line)) current.rows.push(cellsOf(line));
      continue;
    }
    if (line.trim() !== '') current = null;
  }
  return { tables, labelsInPart };
}

const problems = [];
const { tables, labelsInPart } = readPage(readFileSync(PAGE, 'utf8'));

// 1. Each part's tables, one for each disposition, in the legend's order, each label followed by its table.
for (const p of labelsInPart) {
  if (!p.labels.length) problems.push(`${p.format} ${p.direction}, "${p.part}": no label of a disposition (its rows stand in no labelled table)`);
  for (let i = 1; i < p.labels.length; i++) {
    if (p.labels[i].rank <= p.labels[i - 1].rank) problems.push(`${p.format} ${p.direction}, "${p.part}": "${labelOf(p.labels[i].key)}" stands after "${labelOf(p.labels[i - 1].key)}", against the legend's order`);
  }
  for (const l of p.labels) if (!l.followed) problems.push(`${p.format} ${p.direction}, "${p.part}": "${labelOf(l.key)}" has no table under it`);
}

// 2. No table with a column empty for all its rows.
for (const t of tables) {
  t.headers.forEach((h, i) => {
    if (t.rows.length && t.rows.every((r) => (r[i] ?? '') === '')) problems.push(`${t.format ?? 'the page'} ${t.direction ?? ''} "${t.part ?? ''}": the column "${h}" is empty in every row`);
  });
}

// 3 and 4. Rows of each disposition, and marks, for each format and direction, against the tables and the registry.
const OUT = CHECKS.filter((c) => !ROUND_TRIP_CHECKS.includes(c));
const marked = (format, list, r, checks) => checks.some((c) => (KNOWN_FAILURES[`${format} ${list} ${r.id}`]?.[c] ?? []).length > 0);
for (const [format, t] of Object.entries(INTERCHANGE)) {
  for (const direction of ['export', 'import']) {
    const own = (t[direction] ?? []).filter((r) => !r.inherited);
    const onPage = tables.filter((x) => x.format === format && x.direction === direction && x.label);
    for (const d of DISPOSITIONS) {
      const want = own.filter((r) => r.disposition === d.key).length;
      const have = onPage.filter((x) => x.label.key === d.key).reduce((n, x) => n + x.rows.length, 0);
      if (want !== have) problems.push(`${format} ${direction}: the table holds ${want} row(s) that ${d.word}, the page lists ${have} under "${labelOf(d.key)}"`);
    }
    const column = (x, name) => x.headers.indexOf(name);
    const inNotYet = onPage.reduce((n, x) => n + (column(x, 'Not working yet') < 0 ? 0 : x.rows.filter((r) => r[column(x, 'Not working yet')] !== '').length), 0);
    const wantOut = own.filter((r) => marked(format, direction, r, direction === 'export' ? OUT : CHECKS)).length;
    if (inNotYet !== wantOut) problems.push(`${format} ${direction}: the registry marks ${wantOut} row(s), the page shows ${inNotYet} in "Not working yet"`);
    if (direction === 'export') {
      const inBack = onPage.reduce((n, x) => n + (column(x, 'After a round trip') < 0 ? 0 : x.rows.filter((r) => /not working yet/.test(r[column(x, 'After a round trip')])).length), 0);
      const wantBack = own.filter((r) => marked(format, direction, r, ROUND_TRIP_CHECKS)).length;
      if (inBack !== wantBack) problems.push(`${format} export: the registry marks ${wantBack} round trip(s), the page shows ${inBack} beside "After a round trip"`);
    }
  }
}

if (problems.length) {
  console.error('');
  console.error(`[docs] the page "What translates" does not follow its rule (notes/specs/documentation.md, the page table): ${problems.length} problem(s)`);
  for (const p of problems.slice(0, 40)) console.error(`  ${p}`);
  if (problems.length > 40) console.error(`  … and ${problems.length - 40} more`);
  console.error('');
  process.exit(1);
}
// Quiet success, as the freshness check.
