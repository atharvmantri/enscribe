// Each element's section in the eHTML Vocabulary says how the element is written in HTML (notes/specs/
// documentation.md, rule 10; #933): one paragraph "In HTML", which names the element's HTML tag (`html_name`); says,
// when it has flags or settings, that they are attributes of the same names; names the attribute a bare word is (the
// `name` in `positional`) and the attribute a reference's key is (`html_key`); and, for `html_words: arguments`, says
// that the words after the tag's name are the tag's words. An element the page makes (`authoring: generated` or
// `output-only`) says it is not written. The facts are read from the vocabulary here too, and each is looked for in
// the paragraph the page shows.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
import { VOCABULARY } from '@enscribejs/ehtml';

const PAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs-source', 'ehtml');

/** The plain text of a node: its text, and the words of the codes in it. */
function textOf(node) {
  if (node.type === 'text') return node.value;
  if (node.type === 'enscribeTag' && typeof node.content === 'string') return node.content;
  const kids = node.type === 'enscribeTag' ? node.content : node.children;
  return (Array.isArray(kids) ? kids : []).map(textOf).join('');
}

/** Each element's section on the eHTML pages, with its paragraphs that start "In HTML": element → [line]. */
function inHtmlLines() {
  const sections = new Map();
  for (const file of readdirSync(PAGES).filter((f) => f.endsWith('.emd'))) {
    let element = null;
    (function walk(node) {
      if (typeof node.id === 'string' && (node.id.startsWith('sec:') || node.id.startsWith('eh-'))) {
        element = node.id.startsWith('eh-') ? node.id.slice(3) : null;
        if (element && !sections.has(element)) sections.set(element, []);
      }
      if (node.type === 'paragraph' && element) {
        const text = textOf(node).replace(/\s+/g, ' ').trim();
        if (text.startsWith('In HTML')) sections.get(element).push(text);
      }
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    })(liftToCanonicalMdast(readFileSync(join(PAGES, file), 'utf8')));
  }
  return sections;
}

export function run_tests() {
  const sections = inHtmlLines();
  const faults = [];
  let named = 0;
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    // An element is a name that is its own file's name; a second name for it (`quote`, `figure`) has no section.
    if (basename(entry._sourceFile ?? '', '.md') !== name) continue;
    const lines = sections.get(name);
    if (!lines) { faults.push(`<${name}> has no section in the eHTML Vocabulary`); continue; }
    if (lines.length !== 1) { faults.push(`<${name}>: ${lines.length} "In HTML" lines`); continue; }
    const [line] = lines;
    if (entry.authoring === 'generated' || entry.authoring === 'output-only') {
      if (!/not written/.test(line)) faults.push(`<${name}> (the page makes it) does not say it is not written: ${JSON.stringify(line)}`);
      continue;
    }
    if (!entry.html_name) { faults.push(`<${name}> is authored and has no html_name in the vocabulary`); continue; }
    const want = [`<${entry.html_name}>`];
    const attrs = entry.enscribe_attributes ?? {};
    const hasSettings = Object.keys(attrs.booleans ?? {}).length + Object.keys(attrs.kwargs ?? {}).length > 0;
    if (hasSettings) want.push('attributes of the same names');
    else if (line.includes('flags and settings')) {
      faults.push(`<${name}> has no flags or settings, and its line names them: ${JSON.stringify(line)}`);
    }
    for (const p of attrs.positional ?? []) if (p?.name) want.push(`attribute ${p.name}`);
    if (entry.html_key) want.push(`attribute ${entry.html_key}`);
    if (entry.html_words === 'arguments') want.push("the tag's words");
    const missing = want.filter((w) => !line.includes(w));
    if (missing.length) faults.push(`<${name}>: the line ${JSON.stringify(line)} does not say ${missing.map((m) => JSON.stringify(m)).join(', ')}`);
    else named++;
  }
  assert.ok(sections.size > 50, `the eHTML pages' element sections are found: ${sections.size}`);
  assert.deepEqual(faults, []);
  console.log(`PASS: ehtml-book-names — each of the ${named} elements an author writes says, in the eHTML Vocabulary, its HTML tag and the attributes its bare word and its reference's key are, from its vocabulary entry; each element the page makes says it is not written`);
}
