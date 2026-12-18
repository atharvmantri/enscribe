// Structure check of the "Try It!" page (docs-source/try-it/index.emd), beside the freshness check in
// `docs:check` (notes/specs/documentation.md, the page table). The page is written in Enscribe's own
// notation, except one section that is bare Markdown on purpose (#806): it shows a newcomer that the
// Markdown they already type works. `lower` rewrites Markdown into tags, as it should on any other page,
// so a sweep of the docs pages with `lower` (#772) would turn that section into tags without a word. This
// check holds it: between the section's heading and the next heading of its level, the section holds
//
//   1. a Markdown heading (`#` … `######` at the start of a line, outside a fenced code block);
//   2. a fenced code block (a line that opens with three backticks, and the line that closes it);
//   3. a table written with bars: a row between bars, then a row of dashes, not inside a `<table>` tag.
//
// The page is read by its lines, as an author types it. `node docs-gen/check-try-it-page.mjs [<file>]`
// reads another file in its place (the page as `lower` writes it must fail).

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGE = process.argv[2] ?? join(ROOT, 'docs-source', 'try-it', 'index.emd');
const SECTION = '<# If you would rather write Markdown #>';

const lines = readFileSync(PAGE, 'utf8').split(/\r?\n/);
const start = lines.findIndex((line) => line.trim() === SECTION);
if (start === -1) {
  console.error(`check-try-it-page: ${PAGE} has no section headed ${SECTION}.`);
  process.exit(1);
}
let end = lines.findIndex((line, i) => i > start && /^<# .* #>\s*$/.test(line));
if (end === -1) end = lines.length;
const section = lines.slice(start + 1, end);

let heading = false;
let fence = false;
let table = false;
let inFence = false;
section.forEach((line, i) => {
  if (!inFence && /^```[\w-]*\s*$/.test(line)) { inFence = true; return; }
  if (inFence && /^```\s*$/.test(line)) { inFence = false; fence = true; return; }
  if (inFence) return;
  if (/^#{1,6} \S/.test(line)) heading = true;
  const next = section[i + 1] ?? '';
  const before = section[i - 1] ?? '';
  if (/^\|.*\|\s*$/.test(line) && /^\|?\s*:?-{3,}/.test(next) && !/^<table\b/.test(before.trim())) table = true;
});

const missing = [
  heading ? null : 'a Markdown heading (a line that begins with `#`)',
  fence ? null : 'a fenced code block (between two lines of three backticks)',
  table ? null : 'a table written with bars, not inside a `<table>` tag',
].filter(Boolean);

if (missing.length > 0) {
  console.error(`check-try-it-page: the section "${SECTION}" of ${PAGE} is to stay in Markdown (notes/specs/documentation.md, the Try It row), and it no longer holds:`);
  for (const what of missing) console.error(`  - ${what}`);
  console.error('Write it back in Markdown by hand; `lower` turns it into tags, as it does on any other page.');
  process.exit(1);
}
console.log('check-try-it-page: the Markdown section of "Try It!" holds a Markdown heading, a fenced code block and a table written with bars.');
