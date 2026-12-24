// #919 — a file that is not there is "file not found", from the disk as from the web (principles.md, "A file that is
// not there is `file not found`, wherever it is said"). One document names a library, a table's data and a chapter,
// and none of the three is there. Read from a folder that holds none of them, and given a fetch answered "not found"
// for each, the run says the same sentences.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { assembleMasterDocument } from '../src/master-document/assemble.js';
import { preloadSources } from '../src/interpreter/lib/preload-library-sources.js';
import { ENSCRIBE_LOADED_SOURCES } from '../src/core/file-data-keys.js';

const TEA = '<meta title="Tea" />\n\nGreen tea steeps for two minutes <cite @Leaf2021>.\n\n<table src=cups.csv caption="Cups" />\n\n'
  + '<bibliography></bibliography>\n\n<data>\n<library src=teas.bib />\n</data>\n';
const SHELF = '<meta type=book title="Shelf" />\n\n<chapter src=leaves.emd | Leaves>\n';
/** A fetch the server answered "not found", as the browser's and the command line's fetches throw it. */
const answeredNotFound = async () => { throw Object.assign(new Error('HTTP 404 Not Found'), { status: 404 }); };

export async function run() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-file-not-found-'));
  try {
    // ── A library and a table: from the disk, and from the web ──
    const disk = buildEnscribePipeline({ assetsDir: dir }).processSync(new VFile({ value: TEA, path: join(dir, 'tea.emd') }));
    const loaded = await preloadSources(['teas.bib', 'cups.csv'], answeredNotFound);
    const web = buildEnscribePipeline({}).processSync(new VFile({ value: TEA, data: { [ENSCRIBE_LOADED_SOURCES]: loaded } }));
    const words = (file) => file.messages.map((m) => String(m.reason));
    for (const [where, file] of [['from the disk', disk], ['from the web', web]]) {
      assert.ok(words(file).includes('library-load: could not load library source "teas.bib": file not found'),
        `${where}: the library's sentence (got ${JSON.stringify(words(file))})`);
      assert.ok(words(file).includes('Table: could not load cups.csv: file not found.'),
        `${where}: the table's sentence (got ${JSON.stringify(words(file))})`);
    }
    assert.deepEqual(words(web).filter((w) => /teas\.bib|cups\.csv/.test(w)), words(disk).filter((w) => /teas\.bib|cups\.csv/.test(w)),
      'the disk and the web say the same sentences');

    // ── A reason that ends in a full stop (a browser's network failure) gets no second one ──
    const odd = buildEnscribePipeline({}).processSync(new VFile({ value: TEA,
      data: { [ENSCRIBE_LOADED_SOURCES]: { 'cups.csv': { error: 'NetworkError when attempting to fetch resource.' }, 'teas.bib': loaded['teas.bib'] } } }));
    assert.ok(words(odd).includes('Table: could not load cups.csv: NetworkError when attempting to fetch resource.'),
      `one full stop (got ${JSON.stringify(words(odd))})`);

    // ── A chapter: the assembler, reading from the disk, and from a fetch (a live page throws the fetch's reason) ──
    const chapter = (readFile) => {
      const proc = buildEnscribePipeline({});
      const warnings = [];
      assembleMasterDocument({ source: SHELF, readFile, resolve: (name) => name, parse: (s) => proc.parse(s), warn: (m) => warnings.push(m), selfSrc: 'shelf.emd' });
      return warnings;
    };
    const fromDisk = chapter((name) => readFileSync(join(dir, name), 'utf8'));
    const fetched = await preloadSources(['leaves.emd'], answeredNotFound);
    const fromWeb = chapter((name) => { throw new Error(fetched[name].error); });
    assert.ok(fromDisk.includes('include: could not load <chapter src=leaves.emd>: file not found'), `the chapter, from the disk (got ${JSON.stringify(fromDisk)})`);
    assert.deepEqual(fromWeb, fromDisk, 'the chapter: the disk and the web say the same sentence');
    console.log('PASS: #919 — a library, a table and a chapter that are not there are "file not found", from the disk as from the web');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
