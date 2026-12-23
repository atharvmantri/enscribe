// Structure check of the "Try It!" page (docs-source/try-it/index.emd), beside the freshness check in
// `docs:check` (notes/specs/documentation.md, the page table). The page is written in Enscribe's own
// notation, except one section that is bare Markdown on purpose (#806): it shows a newcomer that the
// Markdown they already type works. `lower` rewrites Markdown into tags, as it should on any other page,
// so a sweep of the docs pages with `lower` (#772) would turn that section into tags without a word. This
// check holds it: between the section's heading and the next heading of its level, the section holds
//
//   1. a Markdown heading (`#` … `######` and a space at the start of a line, outside a fence or code sign);
//   2. a fenced code block (three or more backticks or tildes, and the line that closes them);
//   3. a table written with bars: a row between bars, then a row of dashes, not inside a `<table>` tag.
//
// Lines inside a fence, a code block sign (<``` … ```>) or a `<table>` … `</table>` count for none of these.
//
// The page is read by its lines, as an author types it. `node docs-gen/check-try-it-page.mjs [<file>]`
// reads another file in its place (the page as `lower` writes it must fail).
//
// Where the section is, is said here once: the check that keeps Markdown off the docs pages
// (check-signs.mjs) asks markdownSectionOf for the part of the page it leaves alone.

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The page, from the folder docs-source/. */
export const TRY_IT_PAGE = 'try-it/index.emd';
const SECTION = '<# If you would rather write Markdown #>';
// The section's heading, with or without settings before a bar (an id, say).
const SECTION_LINE = /^<# (?:[^|]*\| *)?If you would rather write Markdown #>\s*$/;

/**
 * The lines of the Markdown section: from the line after its heading to the line before the next heading of its
 * level (or the page's end), as indexes into the page's lines, and where those lines start and end in the text.
 * Null when the page has no such section.
 */
export function markdownSectionOf(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => SECTION_LINE.test(line));
  if (start === -1) return null;
  let end = lines.findIndex((line, i) => i > start && /^<# .* #>\s*$/.test(line));
  if (end === -1) end = lines.length;
  const offsetOf = (n) => lines.slice(0, n).reduce((at, line) => at + line.length + 1, 0);
  return { lines: lines.slice(start + 1, end), from: offsetOf(start + 1), to: Math.min(offsetOf(end), text.length) };
}

function runCheck(PAGE) {
  const found = markdownSectionOf(readFileSync(PAGE, 'utf8'));
  if (!found) {
    console.error(`check-try-it-page: ${PAGE} has no section headed ${SECTION}.`);
    process.exit(1);
  }
  const section = found.lines;

  let heading = false;
  let fence = false;
  let table = false;
  let fenceRun = null; // the backticks or tildes that opened the fence the line is in
  let inSign = false; // inside a code block sign, <``` … ```>
  let inTableTag = false; // inside <table …> … </table>
  section.forEach((line, i) => {
    if (fenceRun) {
      if (new RegExp(`^${fenceRun[0] === '~' ? '~' : '`'}{${fenceRun.length},}\\s*$`).test(line)) { fenceRun = null; fence = true; }
      return;
    }
    if (inSign) { if (/```>\s*$/.test(line)) inSign = false; return; }
    const opener = /^(`{3,}|~{3,})(.*)$/.exec(line);
    if (opener && !(opener[1][0] === '`' && opener[2].includes('`'))) { fenceRun = opener[1]; return; }
    if (/^<```/.test(line)) { inSign = !/```>\s*$/.test(line.slice(4)); return; }
    if (/^<table\b/.test(line)) { inTableTag = true; return; }
    if (inTableTag) { if (/^<\/table>/.test(line)) inTableTag = false; return; }
    if (/^#{1,6}(?: |$)/.test(line)) heading = true;
    if (/^\|.*\|\s*$/.test(line) && /^\|?\s*:?-{3,}/.test(section[i + 1] ?? '')) table = true;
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
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCheck(process.argv[2] ?? join(ROOT, 'docs-source', TRY_IT_PAGE));
