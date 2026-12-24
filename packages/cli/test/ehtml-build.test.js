// `enscribe build` reads a document written in HTML (notes/specs/ehtml-spelling.md, "Reading a document written in
// HTML"; first eHTML slice, test 3).
//
// - tea-typo.html is tea.html with one typo, a reference to `fig:cpu`. The build says so, and its message names the
//   line of the file where the typo stands, as a message about a `.emd` file names its line.
// - tea.html and tea.emd, the same document written twice by hand, make the same page, byte for byte (`--fragment`):
//   the command line reads the HTML into the shorthand's tree, and every step after the reading is the same.
// - tea.html builds to its built file (ehtml-spelling.md, "A built file"; reply 7, answer 1): the author's root with
//   its compartments written in, no script, Enscribe's stylesheet written beside it; built again, the same bytes.
//   That it shows the words the page of tea.emd shows is checked in a browser (ehtml-browser.test.js, e).
// - a page of plain HTML with one Enscribe tag and no root tag is a loose article whose root is its <body>
//   (ehtml-spelling.md, "A document"; #934): it builds, with no message, to its built file, in which the tag's
//   compartment is written and the page's own HTML stays as written.
//
// The example files are the engine's, in packages/enscribe/test/ehtml-examples.

import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOCABULARY } from '@enscribejs/ehtml';
import { run } from '../src/cli.js';

const DEFAULT_CSS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'enscribe', 'src', 'interpreter', 'assets', 'default.css');

const EHTML = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'enscribe', 'test', 'ehtml-examples');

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

  // The two spellings of tea make one page.
  const fromHtml = invoke(['build', join(EHTML, 'tea.html'), '--fragment', '-o', join(dir, 'from-html.html')]);
  const fromEmd = invoke(['build', join(EHTML, 'tea.emd'), '--fragment', '-o', join(dir, 'from-emd.html')]);
  assert.equal(fromHtml.code, 0, fromHtml.err);
  assert.equal(fromEmd.code, 0, fromEmd.err);
  assert.equal(fromHtml.err, '', `tea.html builds with no message:\n${fromHtml.err}`);
  assert.equal(readFileSync(join(dir, 'from-html.html'), 'utf8'), readFileSync(join(dir, 'from-emd.html'), 'utf8'),
    'tea.html and tea.emd make different pages');
  console.log('PASS: tea.html and tea.emd make the same page, byte for byte');

  // tea.html builds to its built file.
  const builtDir = mkdtempSync(join(tmpdir(), 'enscribe-ehtml-built-'));
  const builtFile = invoke(['build', join(EHTML, 'tea.html'), '-o', join(builtDir, 'tea.html')]);
  assert.equal(builtFile.code, 0, builtFile.err);
  assert.equal(builtFile.err, '', `tea.html builds with no message:\n${builtFile.err}`);
  const file = readFileSync(join(builtDir, 'tea.html'), 'utf8');
  assert.ok(file.includes(`<${VOCABULARY.article.html_name}>`), 'the built file holds the author\'s root');
  assert.ok(file.includes('<template shadowrootmode="open"'), 'the built file holds written compartments');
  assert.ok(!/<script[\s>]/.test(file), 'the built file holds no script');
  assert.ok(existsSync(join(builtDir, 'default.css')), 'Enscribe\'s stylesheet is written beside the built file');
  assert.equal(readFileSync(join(builtDir, 'default.css'), 'utf8'), readFileSync(DEFAULT_CSS, 'utf8'), 'the stylesheet beside it is Enscribe\'s');
  const again = invoke(['build', join(builtDir, 'tea.html'), '-o', join(builtDir, 'again.html')]);
  assert.equal(again.code, 0, again.err);
  assert.equal(readFileSync(join(builtDir, 'again.html'), 'utf8'), file, 'a built file built again gives the same bytes');
  console.log('PASS: enscribe build tea.html writes its built file, with Enscribe\'s stylesheet beside it; built again, the same bytes');

  // The flags that shape today's page do not reach a built file: refused, not ignored.
  const flagged = invoke(['build', join(EHTML, 'tea.html'), '--theme', 'tufte', '-o', join(builtDir, 'themed.html')]);
  assert.notEqual(flagged.code, 0, 'a flag the built file cannot honour is refused');
  assert.match(flagged.err, /--theme does not apply to the built file of an article written in HTML/, flagged.err);
  // A default.css beside the output that is not Enscribe's is the author's, and stays.
  const theirs = mkdtempSync(join(tmpdir(), 'enscribe-ehtml-theirs-'));
  writeFileSync(join(theirs, 'default.css'), '/* the author\'s own */\n');
  const kept = invoke(['build', join(EHTML, 'tea.html'), '-o', join(theirs, 'tea.html')]);
  assert.equal(kept.code, 0, kept.err);
  assert.equal(readFileSync(join(theirs, 'default.css'), 'utf8'), '/* the author\'s own */\n', 'an author\'s own default.css is left as it is');
  console.log('PASS: a flag the built file cannot honour is refused, and an author\'s own default.css beside it is left as it is');

  // A page of plain HTML with one Enscribe tag and no root tag (#934).
  const code = VOCABULARY['code-block'].html_name;
  const plainDir = mkdtempSync(join(tmpdir(), 'enscribe-ehtml-plain-'));
  writeFileSync(join(plainDir, 'kettle.html'), ['<!doctype html>', '<html><head><meta charset="utf-8"><title>Kettle</title></head><body>',
    '<h1>Kettle</h1>', '<p>Set the timer:</p>', `<${code} language="js">const minutes = 3;</${code}>`, '</body></html>', ''].join('\n'));
  const plain = invoke(['build', join(plainDir, 'kettle.html'), '-o', join(plainDir, 'kettle.built.html')]);
  assert.equal(plain.code, 0, `a plain page with one Enscribe tag and no root tag builds:\n${plain.err}`);
  assert.doesNotMatch(plain.err, /warning|error/i, `it builds with no message:\n${plain.err}`);
  const kettle = readFileSync(join(plainDir, 'kettle.built.html'), 'utf8');
  assert.match(kettle, new RegExp(`<${code} language="js"><template shadowrootmode="open"[^>]*>[\\s\\S]*?class="language-js"`), 'the code block\'s compartment is written into it');
  assert.ok(kettle.includes('<h1>Kettle</h1>') && kettle.includes('<p>Set the timer:</p>'), 'the page\'s own HTML stays as written');
  console.log('PASS: a page of plain HTML with one Enscribe tag and no root tag builds, with no message, to its built file: the tag\'s compartment written in, the page\'s own HTML as written');
  // The same page with a note: the list of notes is added at the end of the <body>, and the note's links reach.
  const noteName = VOCABULARY.note.html_name;
  const endnotes = VOCABULARY.endnotes.html_name;
  writeFileSync(join(plainDir, 'notes.html'), ['<!doctype html>', '<html><head><meta charset="utf-8"><title>Kettle</title></head><body>',
    '<h1>Kettle</h1>', `<p>Set the timer.<${noteName}>Three minutes for green tea.</${noteName}> Then pour.</p>`, '</body></html>', ''].join('\n'));
  const noted = invoke(['build', join(plainDir, 'notes.html'), '-o', join(plainDir, 'notes.built.html')]);
  assert.equal(noted.code, 0, noted.err);
  const notesFile = readFileSync(join(plainDir, 'notes.built.html'), 'utf8');
  assert.match(notesFile, new RegExp(`<${endnotes} data-emd-added="">[\\s\\S]*id="note-1"[\\s\\S]*</${endnotes}></body>`), 'the list of notes is added at the end of the <body>');
  for (const id of ['note-1', 'noteref-1']) {
    assert.ok(notesFile.replace(/<template[\s\S]*?<\/template>/g, '').includes(`id="${id}"`), `#${id} stands outside every compartment, where its link reaches`);
  }
  console.log('PASS: on such a page with a note, the list of notes is added at the end of the <body>, and the note\'s two links reach');
}
