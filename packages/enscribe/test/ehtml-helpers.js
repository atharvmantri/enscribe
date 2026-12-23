// What the eHTML tests share (notes/specs/ehtml-spelling.md, "Reading a document written in HTML" and "How
// Enscribe finds each tag's parts"): the folder of hand-written example files, reading one of them, and making
// its page with the rendering stage alone, as the command line does for an `.html` file.
//
// No test types a tag's HTML name: each asks the vocabulary (`enscribeNames`, below). Only the example files in
// fixtures/ehtml spell names out.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VFile } from 'vfile';
import { VOCABULARY } from '@enscribejs/ehtml';
import { readHtmlDocument, buildRenderingPipeline, ENSCRIBE_PAGE_TREE } from '../src/interpreter/index.js';

export const EHTML = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'ehtml');

export const readFixture = (name) => readFileSync(join(EHTML, name), 'utf8');

/** Read an example file as the reader reads it: its tree and its numbered nodes. */
export function readHtmlFixture(name) {
  const path = join(EHTML, name);
  const file = new VFile({ path, value: readFixture(name) });
  return { ...readHtmlDocument(String(file.value), { file }), file };
}

/**
 * Make the page of an example file: read it, then run the rendering stage alone. Gives the page's HTML, the run's
 * file (its messages), the numbered nodes of the file, and the page's HTML tree with the links.
 */
export function renderHtmlFixture(name, options = {}) {
  const { tree, nodes, file } = readHtmlFixture(name);
  const proc = buildRenderingPipeline({ assetsDir: EHTML, ...options });
  const ran = proc.runSync(tree, file);
  const html = String(proc.stringify(ran, file));
  return { html, file, nodes, page: file.data[ENSCRIBE_PAGE_TREE] };
}

/** The HTML names of the tags Enscribe acts on (rule 3: those with a hyphen), a book part's kinds included. */
export function enscribeNames() {
  const names = new Set();
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;
    if (entry.html_name?.includes('-')) names.add(entry.html_name);
    for (const e of entry.shorthand_expansions ?? []) if (e.html_name?.includes('-')) names.add(e.html_name);
  }
  return names;
}

/** A tree with what records the shorthand's spelling or a place in a file left out (see ehtml-same-tree.test.js). */
export function withoutSpellingAndPlaces(tree) {
  const drop = new Set(['position', 'contentPlaces', 'valuePlaces', 'constructs', 'form', 'rawArgs', 'paragraphUnwrapped']);
  return JSON.parse(JSON.stringify(tree, (key, value) => {
    if (drop.has(key)) return undefined;
    if (key === 'data' && value && typeof value === 'object') {
      const kept = Object.fromEntries(Object.entries(value).filter(([k]) => !/^emd[A-Z]/.test(k)));
      return Object.keys(kept).length ? kept : undefined;
    }
    return value;
  }));
}
