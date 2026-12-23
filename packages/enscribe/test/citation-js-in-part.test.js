// citation-js in part (interpreter.md §3.5, "Which citation-js"; #738). Enscribe loads citation-js's core and the four
// plugins it reads and writes with, in one module, and no other module names citation-js. No reader of a DOI or a
// Wikidata id is loaded, so a library's text that is one is not fetched from the web: it is text citation-js does not
// recognize, and the library says so.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Cite, plugins } from '../src/interpreter/lib/citation-js.js';
import { readLibrary } from '../src/interpreter/plugins/library-load.js';

export function run() {
  const types = plugins.input.list();
  for (const reads of ['@bibtex/text', '@ris/file']) assert.ok(types.includes(reads), `${reads} is read (types: ${types.join(', ')})`);
  assert.deepEqual(types.filter((t) => /doi|wikidata/.test(t)), [], 'no reader of a DOI or a Wikidata id is loaded');
  assert.ok(plugins.config.get('@csl').styles.has('apa'), "the CSL plugin's register of styles is loaded");

  for (const text of ['10.1234/abc.5678', 'Q42']) {
    assert.throws(() => readLibrary(text), /This format is not supported or recognized/, `${text}: not recognized, so not fetched`);
  }
  assert.equal(new Cite('@misc{a, title={A}}').data.length, 1, 'BibTeX is read');
  // BibJSON keeps its names and its year (without its plugin, citation-js took it as CSL and lost both).
  const bibjson = new Cite('{"type": "article", "title": "Green tea", "author": [{"name": "Ito, Aya"}], "year": "2019", "id": "ito2019"}').data[0];
  assert.deepEqual([bibjson.author?.[0]?.family, bibjson.issued?.['date-parts']?.[0]?.[0]], ['Ito', 2019], `BibJSON is read: ${JSON.stringify(bibjson)}`);

  // One module loads citation-js: no other module of the engine or the command names it.
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const naming = [];
  for (const dir of ['enscribe/src', 'cli/src', 'cli/bin', 'ehtml/src']) {
    for (const name of readdirSync(join(root, dir), { recursive: true }).map(String).filter((n) => /\.(m?js|cjs)$/.test(n))) {
      const path = join(root, dir, name);
      if (/['"](@citation-js\/|citation-js['"])/.test(readFileSync(path, 'utf8'))) naming.push(relative(root, path));
    }
  }
  assert.deepEqual(naming, ['enscribe/src/interpreter/lib/citation-js.js'], `only lib/citation-js.js names citation-js: ${naming.join(', ')}`);
  assert.equal(new Cite('[{"id": "b", "type": "book", "title": "B"}]').data[0].id, 'b', 'CSL-JSON is read, by the core itself');
  console.log('PASS: citation-js in part — core + BibTeX, RIS, BibJSON and CSL, in one module that alone names citation-js; no DOI or Wikidata reader, so nothing is fetched (#738)');
}
