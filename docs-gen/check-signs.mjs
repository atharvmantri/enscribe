// The check that keeps Markdown off the docs pages, in `docs:check` (#772; notes/specs/documentation.md,
// "Every page in signs").
//
// Every docs page is written in Enscribe's signs and tags: `<# … #>`, `<b | …>`, `` <`…`> ``, `<list>`. Markdown
// stays only where it is part of what a page shows or holds:
//
//   1. the cells of a table written with bars, inside `<table md>` (#518);
//   2. an example's box, `<minipage #mp:<name>>`: it shows what the example's source makes, so it holds the same
//      text as the source (check-example-pairs.mjs);
//   3. the section of "Try It!" that is Markdown on purpose (check-try-it-page.mjs says where it is).
//
// Code shows its text as typed, so a `*` or a `#` in code is no Markdown, and the walk below reads it as code. Without
// this check, Markdown comes back one edit at a time.
//
// A page is read with the parser's own walk of a source (readSourceConstructs, the one the editor's colours come
// from): every mark of Markdown is a part the walk calls `md-mark`, and Markdown's words are the parts it calls
// `md-heading`, `md-strong` and so on. The check keeps no list of characters. For each line that holds Markdown it
// names the first thing written in Markdown and shows what `enscribe lower` writes for it, through the command's own
// step (rewriteSource), when that is one line; otherwise it shows the line.
//
// `node docs-gen/check-signs.mjs [<file>…]` checks the files named, as docs pages, in place of every page under
// docs-source/.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VFile } from 'vfile';
import { readSourceConstructs, buildReadingPipeline } from '@enscribejs/enscribe';
import { rewriteSource } from '../packages/cli/src/cli.js';
import { markdownSectionOf, TRY_IT_PAGE } from './check-try-it-page.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs-source');

// What the walk calls Markdown's words, in a reader's words.
const WORDS = {
  'md-heading': 'a heading', 'md-strong': 'bold', 'md-emphasis': 'italics', 'md-code': 'code',
  'md-math': 'mathematics', 'md-strikethrough': 'a strikethrough',
};

/** The parts of a tag's opening, up to its bar or the bracket that closes it: its name, its id, its format words. */
function openingOf(text, parts, i) {
  const tag = parts[i];
  const opening = { name: null, id: null, words: [] };
  for (let j = i + 1; j < parts.length && parts[j].from < tag.to; j++) {
    const part = parts[j];
    const written = text.slice(part.from, part.to);
    if (part.kind === 'bar' || (part.kind === 'bracket' && !written.startsWith('<'))) break;
    if (part.kind === 'tag-name' && opening.name === null) opening.name = written;
    else if (part.kind === 'id' && opening.id === null) opening.id = written;
    else if (part.kind === 'format-word') opening.words.push(written);
  }
  return opening;
}

/** Where a page may hold Markdown: each place as [from, to), offsets in the page. */
function placesForMarkdown(page, text, parts) {
  const places = [];
  parts.forEach((part, i) => {
    if (part.kind !== 'tag') return;
    const { name, id, words } = openingOf(text, parts, i);
    if (name === 'table' && words.includes('md')) places.push([part.from, part.to]);   // 1. a table's cells
    if (name === 'minipage' && id?.startsWith('#mp:')) places.push([part.from, part.to]);   // 2. an example's box
  });
  if (page === TRY_IT_PAGE) {   // 3. Try It!'s Markdown section
    const section = markdownSectionOf(text);
    if (section) places.push([section.from, section.to]);
  }
  return places;
}

/** The line an offset is on, its spaces taken off, shortened to 80 characters. */
function lineAt(text, offset) {
  const start = text.lastIndexOf('\n', offset - 1) + 1;
  const end = text.indexOf('\n', offset);
  const line = text.slice(start, end === -1 ? text.length : end).trim();
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** What `enscribe lower` writes for a piece of Markdown, when it is one line; otherwise null. */
function lowered(piece) {
  try {
    const written = rewriteSource(piece, { command: 'lower', file: new VFile({ value: piece }) }).trim();
    return written && !written.includes('\n') ? written : null;
  } catch {
    return null;
  }
}

/**
 * The lines of one page that hold Markdown outside its places for it: one message for each line, naming the page,
 * the line and the first thing on it written in Markdown.
 *
 * @param {string} page - the page's path, from the folder docs-source/
 * @param {string} text - the page
 * @param {import('unified').Processor} [processor] - a reading pipeline already built
 */
export function markdownOnPage(page, text, processor = buildReadingPipeline()) {
  const parts = readSourceConstructs(text, {}, processor);
  const places = placesForMarkdown(page, text, parts);
  const outside = (part) => !places.some(([from, to]) => part.from >= from && part.to <= to);
  const markdown = parts.filter((part) => part.kind.startsWith('md-') && outside(part));
  const lineOf = (offset) => text.slice(0, offset).split('\n').length;
  const messages = [];
  const seen = new Set();
  markdown.forEach((part, i) => {
    const line = lineOf(part.from);
    if (seen.has(line)) return;
    seen.add(line);
    // The thing written in Markdown: a mark, its words, and the mark that closes them, as far as they go on.
    const words = WORDS[part.kind] ? part : markdown[i + 1] && WORDS[markdown[i + 1].kind] ? markdown[i + 1] : null;
    const close = words && markdown[markdown.indexOf(words) + 1];
    const end = close && close.kind === 'md-mark' && close.from === words.to ? close.to : words ? words.to : part.to;
    const piece = text.slice(part.from, end);
    const lower = words && !piece.includes('\n') ? lowered(piece) : null;
    if (lower) messages.push(`docs-source/${page}, line ${line}: ${WORDS[words.kind]} in Markdown, ${piece}  Write: ${lower}`);
    else messages.push(`docs-source/${page}, line ${line}: Markdown, ${lineAt(text, part.from)}`);
  });
  return messages;
}

function pagesUnder(dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...pagesUnder(path));
    else if (entry.name.endsWith('.emd')) out.push(path);
  }
  return out.sort();
}

function runCheck(files) {
  const processor = buildReadingPipeline();
  const paths = files.length ? files : pagesUnder(DOCS);
  const found = [];
  for (const path of paths) {
    const page = relative(DOCS, path).split(sep).join('/');
    const messages = markdownOnPage(page, readFileSync(path, 'utf8'), processor);
    if (messages.length) found.push({ page, messages });
  }
  if (found.length) {
    const lines = found.reduce((n, f) => n + f.messages.length, 0);
    console.error(`check-signs: the docs pages are written in signs (notes/specs/documentation.md, "Every page in signs"), and ${found.length} page(s) hold Markdown, on ${lines} line(s):`);
    for (const { messages } of found) {
      for (const message of messages.slice(0, 3)) console.error(`  - ${message}`);
      if (messages.length > 3) console.error(`    … and ${messages.length - 3} more line(s) on that page`);
    }
    console.error('Run `enscribe lower <page> -o <page>` on the page, or write the signs yourself. Markdown stays only in the cells');
    console.error('of a `<table md>`, in an example\'s box (`<minipage #mp:…>`), and in the Markdown section of "Try It!".');
    process.exit(1);
  }
  console.log(`check-signs: ${paths.length} docs pages hold Markdown only in a table's cells, an example's box, and the Markdown section of "Try It!".`);
}

if (import.meta.url === `file://${process.argv[1]}`) runCheck(process.argv.slice(2));
