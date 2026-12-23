// citation-js in part (interpreter.md §3.5, "Which citation-js"; principles.md, "What Enscribe takes, it takes in
// part"; #738). Enscribe loads citation-js's core and the three plugins it reads and writes with, in one module. No
// reader of a DOI or a Wikidata id is loaded, so a library's text that is one is not fetched from the web: it is
// text citation-js does not recognize, and the library says so.

import assert from 'node:assert/strict';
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
  assert.equal(new Cite('[{"id": "b", "type": "book", "title": "B"}]').data[0].id, 'b', 'CSL-JSON is read, by the core itself');
  console.log('PASS: citation-js in part — core + BibTeX, RIS and CSL; no DOI or Wikidata reader, so nothing is fetched (#738)');
}
