// The check of example pairs, in `docs:check` (#808; notes/specs/documentation.md, "Preserved
// hand-authored chapters").
//
// A docs page shows an example twice: its source in a code block labelled `#code:<name>`, then what
// the source makes, in a box labelled `#mp:<name>`. The generator writes both from one string, but in a
// hand-written chapter both are typed by hand, and they can drift apart: the page then shows one
// source and the result of another. This check pairs each code block with the box of the same name
// and fails when their texts differ, naming the page and the name. Leading and closing line breaks
// do not count.
//
// A box that shows something other than its source (a multi-file example drawn as the one file it
// stands for) has a name of its own, so it pairs with nothing and the check needs no list of
// exceptions. A code block with no box, and a box with no code block, are no pairs.
//
// A page is read with the engine's own lift (`liftToCanonicalMdast`, as the register round-trip guard
// reads it), so every spelling of a code block counts: `<code-block>`, the code sign (<``` … ```>) and a
// Markdown fence become one `code-block` node, and the generator's `<code>` block is the other source
// shape. A box's body is held as its text, so a box or a code block inside an example is part of that
// example, not a pair of the page.
//
// `node docs-gen/check-example-pairs.mjs` checks every page under docs-source/.

import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs-source');

// The tags that show an example's source, and the tag that shows what it makes, with the label that names its
// example (`#mp:<name>`). The check that keeps Markdown off the docs pages (check-signs.mjs) reads the last two here.
const SOURCE_TAGS = new Set(['code-block', 'code']);
export const BOX_TAG = 'minipage';
export const BOX_LABEL = 'mp:';

/** The text of a node's body, its leading and closing line breaks taken off. */
function body(node) {
  return typeof node.content === 'string' ? node.content.replace(/^\n+|\n+$/g, '') : null;
}

/**
 * The examples of one page whose source block and box differ: one message for each, naming the page
 * and the example's name.
 */
export function unlikePairs(page, text) {
  const sources = new Map();
  const boxes = new Map();
  (function walk(node) {
    if (node.type === 'enscribeTag' && typeof node.id === 'string') {
      if (SOURCE_TAGS.has(node.tagname) && node.id.startsWith('code:')) sources.set(node.id.slice(5), node);
      else if (node.tagname === BOX_TAG && node.id.startsWith(BOX_LABEL)) boxes.set(node.id.slice(BOX_LABEL.length), node);
    }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  })(liftToCanonicalMdast(text));
  const messages = [];
  for (const [name, box] of boxes) {
    const source = sources.get(name);
    if (source && body(source) !== body(box)) {
      messages.push(`${page}: the example "${name}" shows one text as its source (#code:${name}) and another in its box (#mp:${name})`);
    }
  }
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

function runCheck() {
  const messages = [];
  let pages = 0;
  for (const path of pagesUnder(DOCS)) {
    pages++;
    messages.push(...unlikePairs(relative(DOCS, path).split(sep).join('/'), readFileSync(path, 'utf8')));
  }
  if (messages.length > 0) {
    console.error('check-example-pairs: an example\'s source and its box must be the same text (notes/specs/documentation.md, "Preserved hand-authored chapters"):');
    for (const message of messages) console.error(`  - ${message}`);
    console.error('Make the two alike. A box that shows something other than its source takes a name of its own.');
    process.exit(1);
  }
  console.log(`check-example-pairs: in ${pages} docs pages, every example's source and its box are the same text.`);
}

if (import.meta.url === `file://${process.argv[1]}`) runCheck();
