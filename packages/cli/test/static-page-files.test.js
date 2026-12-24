// #626 — a page built into another folder takes the files it shows with it (delivery-modes.md §"What
// travels with a document", §Mode: Static): the build copies each file the page shows beside the page,
// says what it copied, and names once each file the document names that is not there and each file the
// page links to that is not beside it. A page built in the document's own folder needs nothing copied.
//
// Through the command line a reader types: `enscribe render … -o`, and `enscribe build … -o` for a book
// built as separate pages.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, openSync, closeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';

const CLI = join(import.meta.dirname, '..', 'bin', 'enscribe.js');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

function writeTree(dir, files) {
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), bytes);
  }
}
function enscribe(cwd, args) {
  const r = spawnSync('node', [CLI, ...args], { cwd, encoding: 'utf8' });
  return { code: r.status, said: `${r.stdout}${r.stderr}` };
}
const count = (hay, needle) => hay.split(needle).length - 1;

const PAPER = [
  '<meta type=article>', '<title | T>', '</meta>', '',
  'See <a href=supp.pdf | the supplement>.', '',
  '<fig #fig:p src=pics/pic.png | A picture.>', '',
  '<fig #fig:gone src=missing.png | A picture that is not there.>', '',
].join('\n');

export async function run_tests() {
  let passed = 0;
  const failures = [];
  const cases = [];
  const kase = (name, fn) => cases.push([name, fn]);

  kase('a page rendered into another folder takes the pictures it shows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(dir, { 'paper.emd': PAPER, 'pics/pic.png': PNG, 'supp.pdf': '%PDF-1.4\n' });
    mkdirSync(join(dir, 'out'));   // `render -o` writes into a folder that exists, as a reader makes it
    const { code, said } = enscribe(dir, ['render', 'paper.emd', '-o', 'out/paper.html']);
    assert.equal(code, 0, said);
    assert.ok(existsSync(join(dir, 'out', 'pics', 'pic.png')), 'the picture is copied beside the page, at its name');
    assert.match(said, /pics\/pic\.png/, `the run says what it copied:\n${said}`);
    assert.equal(count(said, 'missing.png'), 1, `the run names the picture that is not there, once:\n${said}`);
    assert.equal(count(said, 'supp.pdf'), 1, `the run names the linked file that is not beside the page, once:\n${said}`);
    assert.ok(!existsSync(join(dir, 'out', 'supp.pdf')), 'a linked file is not copied');
  });

  kase('a page rendered in the document\'s own folder copies nothing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(dir, { 'paper.emd': PAPER, 'pics/pic.png': PNG, 'supp.pdf': '%PDF-1.4\n' });
    const { code, said } = enscribe(dir, ['render', 'paper.emd', '-o', 'paper.html']);
    assert.equal(code, 0, said);
    assert.doesNotMatch(said, /[Cc]opied/, `nothing is copied:\n${said}`);
    assert.equal(count(said, 'supp.pdf'), 0, `the link works where it is:\n${said}`);
    assert.equal(count(said, 'missing.png'), 1, `the picture that is not there is still named, once:\n${said}`);
    // #919: the line says it in the one wording for a file that is not there.
    assert.match(said, /paper\.emd names missing\.png: file not found; the page shows it missing/, `the line's words:\n${said}`);
  });

  kase('#919: a link to a file that is not there is "file not found"', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(dir, { 'paper.emd': '<meta type=article>\n<title | T>\n</meta>\n\nSee <a href=notes.pdf | the notes>.\n' });
    mkdirSync(join(dir, 'out'));
    const { code, said } = enscribe(dir, ['render', 'paper.emd', '-o', 'out/paper.html']);
    assert.equal(code, 0, said);
    assert.match(said, /the page links to notes\.pdf: file not found/, `the line's words:\n${said}`);
  });

  kase('a book built as separate pages into a folder takes the pictures its chapters show', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(dir, {
      'book.emd': '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src=ch/one.emd | One>\n',
      'ch/one.emd': 'Chapter one.\n\n<fig #fig:o src=fig.png | A figure.>\n',
      'ch/fig.png': PNG,
    });
    const { code, said } = enscribe(dir, ['build', 'book.emd', '-o', 'site']);
    assert.equal(code, 0, said);
    assert.ok(existsSync(join(dir, 'site', 'ch', 'fig.png')), 'the chapter\'s picture is copied beside its page, at its name');
    assert.match(said, /ch\/fig\.png/, `the run says what it copied:\n${said}`);
  });

  kase('written to stdout, as a fragment, or with its own stylesheet, a page copies and says nothing extra', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(dir, { 'paper.emd': PAPER, 'pics/pic.png': PNG, 'supp.pdf': '%PDF-1.4\n' });
    mkdirSync(join(dir, 'out'));
    // `-o /dev/stdout` with standard output sent to a file, as a shell's `> page.html` does (a pipe from
    // this harness cannot be opened by that name at all, on main as here).
    const fd = openSync(join(dir, 'piped.html'), 'w');
    const r = spawnSync('node', [CLI, 'render', 'paper.emd', '-o', '/dev/stdout'], { cwd: dir, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8' });
    closeSync(fd);
    assert.equal(r.status, 0, `-o /dev/stdout still works:\n${r.stderr}`);
    assert.ok(!existsSync(join(dir, 'pics', 'pics')) && !/[Cc]opied/.test(r.stderr), 'nothing is copied for a page written to stdout');
    const css = enscribe(dir, ['render', 'paper.emd', '--css', 'house.css', '-o', 'out/p.html']);
    assert.equal(css.code, 0, css.said);
    assert.doesNotMatch(css.said, /house\.css/, `the page's own stylesheet link is not the document's:\n${css.said}`);
    const frag = enscribe(dir, ['render', 'paper.emd', '--fragment', '-o', 'out/f.html']);
    assert.equal(frag.code, 0, frag.said);
    assert.doesNotMatch(frag.said, /[Cc]opied/, 'a fragment is not a page: nothing is copied');
  });

  kase('a picture outside the document\'s folder is said and not copied', () => {
    const root = mkdtempSync(join(tmpdir(), 'enscribe-static-'));
    writeTree(root, { 'shared/a.png': PNG, 'doc/paper.emd': '<meta type=article>\n<title | O>\n</meta>\n\n<fig #fig:a src=../shared/a.png | Above.>\n' });
    mkdirSync(join(root, 'doc', 'out'));
    const { code, said } = enscribe(join(root, 'doc'), ['render', 'paper.emd', '-o', 'out/p.html']);
    assert.equal(code, 0, said);
    assert.ok(!existsSync(join(root, 'doc', 'shared')), 'nothing is written outside the page\'s folder');
    assert.match(said, /names \.\.\/shared\/a\.png, which is outside its folder/, `the run says it:\n${said}`);
  });

  for (const [name, fn] of cases) {
    try { await fn(); passed++; console.log(`PASS: #626 — ${name}`); } catch (err) { failures.push(`${name}: ${(err && err.message ? err.message : String(err)).split('\n')[0]}`); }
  }
  console.log(`static-page-files (#626): ${passed}/${cases.length} passed`);
  if (failures.length) throw new Error(`static-page-files (#626): ${failures.length} failed:\n  ${failures.join('\n  ')}`);
}
