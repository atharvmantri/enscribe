// A page reads back as it was written (notes/specs/render-quality.md §0.5; #909, point 3).
//
// A browser reads every page Enscribe writes as the page was written: the same elements, nested the same way. Each
// page is read twice and the two readings are compared by the elements' names and nesting:
//   - as written: each start tag opens an element and its own closing tag ends it; an element whose closing tag does
//     not come before its parent's holds nothing (so a void element the writer leaves unclosed holds nothing, and one
//     it closed holds what it wrote inside it). The words of <script> and <style> are text, as the writer writes them;
//   - as a browser reads it: hast-util-from-html, whose parser repairs a tree as a browser does.
// The pages: the page of each example in the vocabulary, and each stored page of the fixtures. No list of HTML's
// elements is typed here: the parser knows which it repairs.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromHtml } from 'hast-util-from-html';
import { VOCABULARY } from '@enscribejs/ehtml';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** The elements of a page as its tags are written (see above). */
export function asWritten(html) {
  const root = { tagName: '#root', children: [] };
  const open = [root];
  // An element whose closing tag did not come: it holds nothing, and what stood after it is its parent's.
  const unclosed = (el) => {
    const parent = open[open.length - 1];
    parent.children.splice(parent.children.indexOf(el) + 1, 0, ...el.children);
    el.children = [];
  };
  const tag = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-zA-Z][^\s/>]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/gi;
  let m;
  while ((m = tag.exec(html))) {
    if (!m[2]) continue;
    const name = m[2].toLowerCase();
    if (m[1]) {
      const at = open.findLastIndex((el) => el.tagName === name);
      if (at < 1) continue;
      while (open.length - 1 > at) { const el = open.pop(); unclosed(el); }
      open.pop();
      continue;
    }
    const el = { tagName: name, children: [] };
    open[open.length - 1].children.push(el);
    if (name === 'script' || name === 'style') {   // their words are text: on to their closing tag
      const end = html.toLowerCase().indexOf(`</${name}`, tag.lastIndex);
      tag.lastIndex = end < 0 ? html.length : end;
      open.push(el);
      continue;
    }
    if (!m[4]) open.push(el);
  }
  while (open.length > 1) { const el = open.pop(); unclosed(el); }
  return root.children;
}

/** The elements of a page as a browser reads them. */
export function asRead(html, { fragment }) {
  const kids = (n) => (n.type === 'element' && n.tagName === 'template' ? n.content?.children ?? [] : n.children ?? []);
  const plain = (n) => ({ tagName: n.tagName.toLowerCase(), children: kids(n).filter((c) => c.type === 'element').map(plain) });
  return fromHtml(html, { fragment }).children.filter((c) => c.type === 'element').map(plain);
}

const outline = (els) => els.map((el) => `<${el.tagName}>${outline(el.children)}</${el.tagName}>`).join('');

/** Where two outlines part: a few elements before and after, in each. */
function where(written, read) {
  let at = 0;
  while (at < written.length && written[at] === read[at]) at++;
  const around = (s) => s.slice(Math.max(0, at - 80), at + 60);
  return `\n    written: …${around(written)}…\n    read:    …${around(read)}…`;
}

function storedPages(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) { if (name !== 'archive') out.push(...storedPages(path)); }
    else if (name.endsWith('.html')) out.push(path);
  }
  return out;
}

export function run() {
  const repaired = [];

  // The page of each example in the vocabulary.
  let examples = 0;
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;
    for (const [i, example] of (entry.shorthand_examples ?? []).entries()) {
      if (!example?.source) continue;
      const page = String(buildEnscribePipeline({ embedResources: false }).processSync(example.source));
      examples++;
      const written = outline(asWritten(page));
      const read = outline(asRead(page, { fragment: true }));
      if (written !== read) repaired.push(`the page of ${key}.md's example ${i + 1}:${where(written, read)}`);
    }
  }

  // Each stored page of the fixtures.
  const pages = storedPages(FIXTURES);
  for (const path of pages) {
    const page = readFileSync(path, 'utf8');
    // A stored page that is a part of a page (no doctype, no <html>) is read as a part, as a browser reads it in one.
    const fragment = !/^\s*(<!doctype|<html)/i.test(page);
    const written = outline(asWritten(page));
    const read = outline(asRead(page, { fragment }));
    if (written !== read) repaired.push(`${relative(FIXTURES, path)}:${where(written, read)}`);
  }

  assert.equal(repaired.length, 0, `a browser repairs ${repaired.length} page(s) as it reads them:\n  ${repaired.join('\n  ')}`);
  console.log(`PASS: every page reads back as it was written: the pages of ${examples} examples of the vocabulary, and ${pages.length} stored pages`);
}
