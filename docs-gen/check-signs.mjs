// The check that keeps Markdown off the docs pages, in `docs:check` (#772; notes/specs/documentation.md,
// "Every page in signs").
//
// Every docs page is written in Enscribe's signs and tags: `<# … #>`, `<b | …>`, `` <`…`> ``, `<list>`. Markdown
// stays only where it is part of what a page shows or holds:
//
//   1. the cells of a table written with bars, inside `<table md>` (#518);
//   2. an example's box, `<minipage #mp:<name>>`: it shows what the example's source makes, so it holds the same
//      text as the source (check-example-pairs.mjs);
//   3. code: a code block or a one-line code shows its text as typed, so a `*` or a `#` in it is no Markdown;
//   4. the section of "Try It!" that is Markdown on purpose (check-try-it-page.mjs says where it is).
//
// Without this check, Markdown comes back one edit at a time.
//
// A page is read with the parser's own walk of a source (readSourceConstructs, the one the editor's colours come
// from): every mark of Markdown is a part the walk calls `md-mark`, and Markdown's words are the parts it calls
// `md-heading`, `md-strong` and so on. The check keeps no list of characters. The places 1 to 3 are found in the tree
// the same reading makes: the words of a table whose format word is Markdown's (handlers/table.js), of a box whose
// label is an example's (check-example-pairs.mjs), and of a tag the vocabulary calls code (`category: code`), each
// tag's name taken as the gate takes it. Code is found in the tree, not left to the walk: the walk gives the parts of
// an example of Enscribe inside code, for its colours (#17), and the Markdown that example shows stays. Only the tag's
// words count, not its settings: a caption is no cell. For each line that holds Markdown the check names the first thing
// written in Markdown and shows what `enscribe lower` writes for it, through the command's own step (rewriteSource),
// when that thing is on one line; otherwise it shows the line.
//
// What the walk does not mark, the check does not see: a hard break and an indented code block (the rulings of
// 2026-12-08 take both out of the notation, #481, #480).
//
// `node docs-gen/check-signs.mjs [<file>…]` checks the files named, as docs pages, in place of every page under
// docs-source/.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { readSource, readSourceConstructs, buildReadingPipeline } from '@enscribejs/enscribe';
import { MARKDOWN_TABLE_FORMAT } from '@enscribejs/enscribe/interpreter/handlers/table';
import { canonicalTagname, writtenFormatWord } from '../packages/enscribe/src/interpreter/plugins/normalize-to-canonical.js';
import { rewriteSource } from '../packages/cli/src/cli.js';
import { markdownSectionOf, TRY_IT_PAGE } from './check-try-it-page.mjs';
import { BOX_TAG, BOX_LABEL } from './check-example-pairs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs-source');

// What the walk calls Markdown's words, in a reader's words.
const WORDS = {
  'md-heading': 'a heading', 'md-strong': 'bold', 'md-emphasis': 'italics', 'md-code': 'code',
  'md-math': 'mathematics', 'md-strikethrough': 'a strikethrough',
};

/** Whether a tag's words are where Markdown stays: a Markdown table's rows, an example's box, or code. */
function holdsMarkdown(node) {
  const name = canonicalTagname(node.tagname);
  if (name === 'table') return writtenFormatWord(node) === MARKDOWN_TABLE_FORMAT;
  if (VOCABULARY[name]?.category === 'code') return true;
  return name === BOX_TAG && typeof node.id === 'string' && node.id.startsWith(BOX_LABEL);
}

/** Where a page may hold Markdown: each place as [from, to), offsets in the page. */
function placesForMarkdown(page, text, tree) {
  const places = [];
  (function walk(node) {
    if (node.type === 'enscribeTag' && holdsMarkdown(node)) {
      const words = (node.constructs ?? []).find((part) => part.kind === 'words');   // 1 to 3: the tag's words
      if (words) places.push([words.start.offset, words.end.offset]);
    }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  })(tree);
  if (page === TRY_IT_PAGE) {   // 4. Try It!'s Markdown section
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
  const written = rewriteSource(piece, { command: 'lower', file: new VFile({ value: piece }) }).trim();
  return written && !written.includes('\n') ? written : null;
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
  const places = placesForMarkdown(page, text, readSource(text, {}, processor).tree);
  const outside = (part) => !places.some(([from, to]) => part.from >= from && part.to <= to);
  const markdown = parts.filter((part) => part.kind.startsWith('md-') && outside(part));
  const lineOf = (offset) => text.slice(0, offset).split('\n').length;
  const messages = [];
  const seen = new Set();
  markdown.forEach((part, i) => {
    const line = lineOf(part.from);
    if (seen.has(line)) return;
    seen.add(line);
    // The thing written in Markdown: its opening mark, then its words and marks that follow on the same line with
    // nothing but spaces between them. A line whose Markdown begins with words, not a mark (a heading underlined
    // with `=` on the next line), gets no hint: its piece would leave its mark out.
    let end = part.to;
    for (let j = i + 1; j < markdown.length && /^[ \t]*$/.test(text.slice(end, markdown[j].from)); j++) end = Math.max(end, markdown[j].to);
    const words = part.kind === 'md-mark' ? markdown.slice(i).find((p) => p.from < end && WORDS[p.kind]) : null;
    const piece = text.slice(part.from, end);
    const lower = words ? lowered(piece) : null;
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
    console.error('of a `<table md>`, in an example\'s box (`<minipage #mp:…>`), in code, and in the Markdown section of "Try It!".');
    process.exit(1);
  }
  console.log(`check-signs: ${paths.length} docs pages hold Markdown only in a table's cells, an example's box, code, and the Markdown section of "Try It!".`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCheck(process.argv.slice(2));
