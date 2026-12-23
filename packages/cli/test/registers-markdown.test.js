// Every line of a generated page that names an element's Markdown form comes from the rows of Markdown forms
// (notes/specs/idioms.md, "The rows"; documentation.md, generation rule 10): the "Markdown:" line of the Enscribe
// vocabulary's Registers lists, the eHTML vocabulary's "Produced by" line, and the Authoring Guide's "Compiles to"
// line. An element's form is the "You type" words of the first row, in the table's order, that works, is written in
// Markdown, is not ruled to change, and whose examples the gate makes into that one tag. This test states that rule
// on its own, from the rows and the gate's lift, and holds the generated pages to it.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { VOCABULARY } from '@enscribejs/ehtml';
import { MARKDOWN_FORMS, plainWords } from '@enscribejs/enscribe/core/markdown-forms';

const DOCS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs-source');

/** The plain text of a node: its text, and the words of the codes in it. */
function textOf(node) {
  if (node.type === 'text') return node.value;
  if (node.type === 'enscribeTag' && typeof node.content === 'string') return node.content;
  const kids = node.type === 'enscribeTag' ? node.content : node.children;
  return (Array.isArray(kids) ? kids : []).map(textOf).join('');
}

/** Each element's expected row, by the rule above. */
function expectedRows() {
  const rows = new Map();
  for (const row of MARKDOWN_FORMS) {
    if (row.happens !== 'works' || row.from === 'HTML' || row.ruled) continue;
    const tags = new Set();
    for (const example of row.type) {
      (function walk(node) {
        if (node.type === 'enscribeTag' && VOCABULARY[node.tagname]) tags.add(node.tagname);
        for (const child of node.children ?? []) walk(child);
        if (Array.isArray(node.content)) for (const child of node.content) walk(child);
      })(liftToCanonicalMdast(example.endsWith('\n') ? example : `${example}\n`));
    }
    if (tags.size === 1) {
      const [tag] = tags;
      if (!rows.has(tag)) rows.set(tag, row);
    }
  }
  return rows;
}

/**
 * The "Markdown:" lines of each element's section on the vocabulary's pages: element → [line]. The gate's lift does
 * not nest a section's words under its heading, so the element is the last heading with an element's id
 * (`sec:sh-<element>`) before the line, in the order of the page.
 */
function linesOnPages(surface, prefix, starts, isLine) {
  const lines = new Map();
  for (const file of readdirSync(join(DOCS, surface)).filter((f) => f.endsWith('.emd'))) {
    let element = null;
    (function walk(node) {
      if (typeof node.id === 'string' && (node.id.startsWith('sec:') || node.id.startsWith(prefix))) {
        element = node.id.startsWith(prefix) ? node.id.slice(prefix.length) : null;
      }
      if (isLine(node) && element) {
        const text = textOf(node).replace(/\s+/g, ' ').trim();
        if (text.startsWith(starts)) lines.set(element, [...(lines.get(element) ?? []), text]);
      }
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    })(liftToCanonicalMdast(readFileSync(join(DOCS, surface, file), 'utf8')));
  }
  return lines;
}
const isItem = (node) => node.type === 'listItem' || (node.type === 'enscribeTag' && node.tagname === 'li');
const isParagraph = (node) => node.type === 'paragraph';

export function run_tests() {
  const expected = expectedRows();
  const found = linesOnPages('enscribe_vocabulary', 'sec:sh-', 'Markdown:', isItem);
  const faults = [];
  // The twelve elements the coverage counts as having a Markdown form each need a row of their own.
  for (const element of ['section', 'sub-section', 'sub-sub-section', 'i', 'b', 's', 'inline-code', 'inline-math', 'display-math', 'code-block', 'table', 'a']) {
    if (!expected.has(element)) faults.push(`<${element}>: no row of Markdown forms makes it alone`);
  }
  for (const [element, row] of expected) {
    const want = `Markdown: ${plainWords(row.shown)}`;
    const lines = found.get(element) ?? [];
    if (lines.length !== 1 || lines[0] !== want) faults.push(`<${element}>: the page says ${JSON.stringify(lines)}, its row ("${row.id}") ${JSON.stringify(want)}`);
  }
  for (const element of found.keys()) if (!expected.has(element)) faults.push(`<${element}> has a Markdown line, and no row gives it one`);
  // The eHTML vocabulary's "Produced by" line, and the Authoring Guide's "Compiles to" line, name the same form.
  const produced = linesOnPages('ehtml', 'eh-', 'Produced by:', isParagraph);
  const compiles = linesOnPages('authoring_guide', 'ag-', 'Compiles to eHTML', isParagraph);
  for (const [lines, what] of [[produced, '"Produced by"'], [compiles, '"Compiles to"']]) {
    for (const [element, said] of lines) {
      const row = expected.get(element);
      const tail = row ? `markdown ${plainWords(row.shown)}.` : null;
      if (said.length !== 1) faults.push(`<${element}>: ${said.length} ${what} lines`);
      else if (tail && !said[0].endsWith(tail)) faults.push(`<${element}>: the ${what} line says ${JSON.stringify(said[0])}, not ending ${JSON.stringify(tail)}`);
      else if (!tail && /markdown /.test(said[0])) faults.push(`<${element}>: the ${what} line names a Markdown form, and no row gives it one`);
    }
  }
  assert.ok(produced.size > 50 && compiles.size > 20, `the lines are found: ${produced.size} "Produced by", ${compiles.size} "Compiles to"`);
  assert.deepEqual(faults, []);
  console.log(`PASS: registers-markdown — the ${expected.size} elements a row of Markdown forms makes each have one "Markdown:" line, in the row's words, and the eHTML and guide lines name the same form; no other element has one`);
}
