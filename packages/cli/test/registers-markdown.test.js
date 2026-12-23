// Every line of a generated page that names an element's Markdown form comes from the rows of Markdown forms
// (notes/specs/idioms.md, "The rows"; documentation.md, generation rule 10): the "Markdown:" line of the Enscribe
// vocabulary's Registers lists, the eHTML vocabulary's "Produced by" line, and the Authoring Guide's "Compiles to"
// line. Which element has a form, and which row it is, is said once, by markdownFormOf, which the generator asks too;
// the engine's guard holds the rows true, and holds that every tag read from Markdown has a row of its own. This test
// holds the generated pages to it: in each element's section on each page, exactly one line names its form, in its
// row's words, and no other section names one.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { markdownFormOf, plainWords } from '@enscribejs/enscribe/core/markdown-forms';

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs-source');

/** The plain text of a node: its text, and the words of the codes in it. */
function textOf(node) {
  if (node.type === 'text') return node.value;
  if (node.type === 'enscribeTag' && typeof node.content === 'string') return node.content;
  const kids = node.type === 'enscribeTag' ? node.content : node.children;
  return (Array.isArray(kids) ? kids : []).map(textOf).join('');
}

/**
 * The elements' sections on a surface's pages, each with its lines that start with `starts`: element → [line]. The
 * gate's lift does not nest a section's words under its heading, so a line belongs to the last heading before it, in
 * the order of the page; a heading whose id starts with `prefix` is an element's section.
 */
function sectionsOn(surface, prefix, starts, isLine) {
  const sections = new Map();
  for (const file of readdirSync(join(DOCS, surface)).filter((f) => f.endsWith('.emd'))) {
    let element = null;
    (function walk(node) {
      if (typeof node.id === 'string' && (node.id.startsWith('sec:') || node.id.startsWith(prefix))) {
        element = node.id.startsWith(prefix) ? node.id.slice(prefix.length) : null;
        if (element && !sections.has(element)) sections.set(element, []);
      }
      if (isLine(node) && element) {
        const text = textOf(node).replace(/\s+/g, ' ').trim();
        if (text.startsWith(starts)) sections.get(element).push(text);
      }
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    })(liftToCanonicalMdast(readFileSync(join(DOCS, surface, file), 'utf8')));
  }
  return sections;
}
const isItem = (node) => node.type === 'listItem' || (node.type === 'enscribeTag' && node.tagname === 'li');
const isParagraph = (node) => node.type === 'paragraph';

// The three surfaces. The two vocabularies have a section for every element; the Authoring Guide has the common ones.
const SURFACES = [
  { name: 'the Registers lists', surface: 'enscribe_vocabulary', prefix: 'sec:sh-', starts: 'Markdown:', isLine: isItem,
    every: true, line: (shown) => `Markdown: ${shown}`, names: () => true },
  { name: '"Produced by"', surface: 'ehtml', prefix: 'eh-', starts: 'Produced by:', isLine: isParagraph,
    every: true, line: (shown, tag) => `Produced by: canonical <${tag}>; markdown ${shown}.`, names: (l) => /; markdown /.test(l) },
  { name: '"Compiles to"', surface: 'authoring_guide', prefix: 'ag-', starts: 'Compiles to eHTML', isLine: isParagraph,
    every: false, line: (shown) => `; markdown ${shown}.`, names: (l) => /; markdown /.test(l), endsWith: true },
];

export function run_tests() {
  const form = markdownFormOf(liftToCanonicalMdast);
  assert.ok(form.size > 0, 'no element has a Markdown form');
  const faults = [];
  for (const { name, surface, prefix, starts, isLine, every, line, names, endsWith } of SURFACES) {
    const sections = sectionsOn(surface, prefix, starts, isLine);
    for (const [tag, row] of form) {
      const lines = sections.get(tag);
      if (!lines) { if (every) faults.push(`${name}: <${tag}> has no section`); continue; }
      const want = line(plainWords(row.shown), tag);
      const named = lines.filter(names);
      const ok = named.length === 1 && (endsWith ? named[0].endsWith(want) : named[0] === want);
      if (!ok) faults.push(`${name}: <${tag}> says ${JSON.stringify(lines)}, its row ("${row.id}") ${JSON.stringify(want)}`);
    }
    for (const [tag, lines] of sections) {
      if (!form.has(tag) && lines.some(names)) faults.push(`${name}: <${tag}> names a Markdown form, and no row gives it one`);
    }
  }
  assert.deepEqual(faults, []);
  console.log(`PASS: registers-markdown — in each of the ${form.size} elements' sections that a row of Markdown forms names, the Registers list, "Produced by" and "Compiles to" each name its form once, in the row's words; no other section names one`);
}
