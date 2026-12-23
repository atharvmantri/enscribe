// The check that every code box on a docs page names its language, in `docs:check` (notes/specs/documentation.md,
// "Every code box names its language").
//
// A box names the language of what it holds by its language word: `enscribe` for an example of Enscribe, `text` for a
// box that holds no language, and any other language by its usual name. A box with no word fails, and the message
// names the page, the line and the box's first line.
//
// A page is read as the page itself reads it: with the reading stage (readSource), as the check of signs reads it,
// which reads a tag's words again with the engine's inner reader. The lift is not used: it reads a tag's words with a
// reader of its own, in which an indented line is code (#486), so it would find two boxes on the site's main file,
// whose `<meta>` and `<nav>` are indented, that the page does not have. Every spelling of a box counts: `<code-block>`
// and the code sign (<``` … ```>), whose language is asked as the gate reads it (`languageOf`: the argument the
// vocabulary marks `role: language`), and a Markdown fence and an indented code block, whose language is asked as the
// gate reads a fence's first line (`fenceLanguage`; an indented block has none). An example's box holds its body as
// text, so a box inside it is the example's, not the page's, and the walk does not reach it. A one-line code in a
// sentence is no box. The check keeps no list of languages: whether a word names the right language is for the
// person who writes or reviews the page.
//
// `node docs-gen/check-code-languages.mjs [<file>…]` checks the files named, as docs pages, in place of every page
// under docs-source/.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readSource, buildReadingPipeline, languageOf } from '@enscribejs/enscribe';
import { canonicalTagname, fenceLanguage } from '../packages/enscribe/src/interpreter/plugins/normalize-to-canonical.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs-source');

// The tag a code box is, in either of its spellings: `<code-block>` and the code sign.
const BOX = 'code-block';

/** A box's first line that holds anything, its spaces taken off, shortened to 60 characters. */
function firstLine(text) {
  const line = String(text ?? '').split('\n').map((l) => l.trim()).find(Boolean) ?? '';
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/**
 * Whether a node is a code box, and its language as the gate reads it: `{ language, text }`, or null for a node that is
 * no box. A tag's language is its argument the vocabulary marks `role: language`; a Markdown code block's is its first
 * line read as the code sign's opener, and an indented one has none.
 */
function boxOf(node, processor) {
  if (node.type === 'enscribeTag' && canonicalTagname(node.tagname) === BOX) return { language: languageOf(node), text: node.content };
  if (node.type === 'code') return { language: fenceLanguage(node, processor.data('enscribeInnerReader')), text: node.value };
  return null;
}

/**
 * The code boxes of one page that name no language: one message for each, naming the page, the line and the box's
 * first line.
 *
 * @param {string} page - the page's path, from the folder docs-source/
 * @param {string} text - the page
 * @param {import('unified').Processor} [processor] - a reading pipeline already built
 * @returns {string[]}
 */
export function boxesWithoutLanguage(page, text, processor = buildReadingPipeline()) {
  const messages = [];
  (function walk(node) {
    const box = boxOf(node, processor);
    if (box && !box.language) {
      messages.push(`docs-source/${page}, line ${node.position?.start?.line ?? '?'}: a code box with no language, ${firstLine(box.text)}`);
    }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  })(readSource(text, {}, processor).tree);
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
    const messages = boxesWithoutLanguage(relative(DOCS, path).split(sep).join('/'), readFileSync(path, 'utf8'), processor);
    if (messages.length) found.push(messages);
  }
  if (found.length) {
    const boxes = found.reduce((n, messages) => n + messages.length, 0);
    console.error(`check-code-languages: every code box on a docs page names its language (notes/specs/documentation.md, "Every code box names its language"), and ${boxes} box(es) on ${found.length} page(s) name none:`);
    for (const messages of found) {
      for (const message of messages.slice(0, 3)) console.error(`  - ${message}`);
      if (messages.length > 3) console.error(`    … and ${messages.length - 3} more box(es) on that page`);
    }
    console.error('Write the language after the sign, <``` enscribe | … ```>: `enscribe` for an example of Enscribe, `text` for');
    console.error('a box that holds no language, and any other language by its usual name (Pandoc\'s, where Pandoc has one).');
    process.exit(1);
  }
  console.log(`check-code-languages: every code box on ${paths.length} docs pages names its language.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCheck(process.argv.slice(2));
