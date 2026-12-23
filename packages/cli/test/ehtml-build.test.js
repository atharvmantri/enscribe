// `enscribe build` reads a document written in HTML (notes/specs/ehtml-spelling.md, "Reading a document written in
// HTML"; first eHTML slice, test 3).
//
// - tea-typo.html is tea.html with one typo, a reference to `fig:cpu`. The build says so, and its message names the
//   line of the file where the typo stands, as a message about a `.emd` file names its line.
// - tea.html and tea.emd, the same document written twice by hand, build to the same page, byte for byte: the
//   command line reads the HTML into the shorthand's tree, and every step after the reading is the same.
//
// The example files are the engine's, in packages/enscribe/test/fixtures/ehtml.

import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';

const EHTML = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'enscribe', 'test', 'fixtures', 'ehtml');

function invoke(argv) {
  const chunks = { out: [], err: [] };
  const code = run(argv, { stdout: { write: (s) => chunks.out.push(s) }, stderr: { write: (s) => chunks.err.push(s) } });
  return { code, out: chunks.out.join(''), err: chunks.err.join('') };
}

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-ehtml-build-'));

  // Test 3: a typo's message names its line in the HTML file.
  const typo = join(EHTML, 'tea-typo.html');
  const typoLine = readFileSync(typo, 'utf8').split('\n').findIndex((line) => line.includes('fig:cpu')) + 1;
  const built = invoke(['build', typo, '-o', join(dir, 'typo.html')]);
  assert.equal(built.code, 0, `a build with a broken reference still exits 0:\n${built.err}`);
  const said = built.err.split('\n').filter((line) => line.includes('fig:cpu'));
  assert.ok(said.length > 0, `the build says that fig:cpu is not found:\n${built.err}`);
  assert.ok(said.some((line) => new RegExp(`^\\s*${typoLine}:\\d+`).test(line)), `the message names line ${typoLine} of tea-typo.html:\n${built.err}`);
  console.log(`PASS: enscribe build tea-typo.html names line ${typoLine}, where the typo stands`);

  // The two spellings of tea build to one page.
  const fromHtml = invoke(['build', join(EHTML, 'tea.html'), '-o', join(dir, 'from-html.html')]);
  const fromEmd = invoke(['build', join(EHTML, 'tea.emd'), '-o', join(dir, 'from-emd.html')]);
  assert.equal(fromHtml.code, 0, fromHtml.err);
  assert.equal(fromEmd.code, 0, fromEmd.err);
  assert.equal(fromHtml.err, '', `tea.html builds with no message:\n${fromHtml.err}`);
  assert.equal(readFileSync(join(dir, 'from-html.html'), 'utf8'), readFileSync(join(dir, 'from-emd.html'), 'utf8'),
    'tea.html and tea.emd build to different pages');
  console.log('PASS: enscribe build tea.html makes the page enscribe build tea.emd makes, byte for byte');
}
