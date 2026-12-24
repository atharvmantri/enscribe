// #413 (no-stack sweep) — the standing guard for "NO CLI PATH LEAKS A STACK".
//
// Two complementary nets:
//   (1) SOURCE-GREP (regression net): the swept CLI files never reintroduce a bare `throw new Error(`
//       (the command's own failures are CliErrors, which name the remedy) or a bare writeFileSync/cpSync (must route through the
//       shared guarded writer in lib/safe-write.js). Cheap, and it fires the moment a new write site
//       is added ungarded.
//   (2) BEHAVIORAL: every command that writes with `-o` is driven at an UNWRITABLE destination and must
//       exit 1 with a clean, named message and NO raw Node stack (no ` at ` frame, no `node:fs`).

import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SRC = join(__dirname, '..', 'src');

function sink() { const c = []; return { write: (s) => c.push(s), get text() { return c.join(''); } }; }
function invoke(argv) {
  const out = sink(), err = sink();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text };
}
// A frame of a stack is a line that begins with spaces and "at " (the fault line's "report it at https" is none).
const noStack = (s) => !/^\s+at |node:fs/m.test(s);

export function run_tests() {
  // ── (1) SOURCE-GREP — the swept files carry no plain-Error throw and no un-routed write ──
  {
    const swept = ['cli.js', 'build-live.js', 'static-website.js'];
    for (const f of swept) {
      const src = readFileSync(join(SRC, f), 'utf8');
      assert.equal((src.match(/throw new Error\(/g) || []).length, 0,
        `${f}: no bare 'throw new Error(' — every CLI throw is a CliError (one clean line, no stack)`);
      assert.equal((src.match(/[^.]writeFileSync\(/g) || []).length, 0,
        `${f}: no bare writeFileSync( — writes route through lib/safe-write.js (writeFileGuarded)`);
      assert.equal((src.match(/[^.]cpSync\(/g) || []).length, 0,
        `${f}: no bare cpSync( — folder copies route through lib/safe-write.js (copyFolderGuarded)`);
      assert.equal((src.match(/[^.]mkdirSync\(/g) || []).length, 0,
        `${f}: no bare mkdirSync( — the folders the command makes route through lib/safe-write.js (mkdirGuarded; #918)`);
    }
    // The only bare copyFileSync sites left are DELIBERATELY guarded degrade/remedy paths (each wrapped
    // in its own try/catch): cli.js's jats-package asset copy (try → console.warn, a degrade), and
    // build-live.js's copyShellAssets (try → CliError with the build:lib remedy, #413 C3). Assert they
    // stay bounded so a NEW un-routed copyFileSync is caught.
    const cliCopy = (readFileSync(join(SRC, 'cli.js'), 'utf8').match(/[^.]copyFileSync\(/g) || []).length;
    const liveCopy = (readFileSync(join(SRC, 'build-live.js'), 'utf8').match(/[^.]copyFileSync\(/g) || []).length;
    assert.ok(cliCopy <= 1, `cli.js: at most the one guarded degrade-copy (jats asset) remains bare (got ${cliCopy})`);
    assert.ok(liveCopy <= 1, `build-live.js: at most the one guarded copyShellAssets copy remains bare (got ${liveCopy})`);
    // #918: every throw of the JATS importer is one an author reaches (a file that is not XML, no article or
    // book, a book), so each is a Refusal: a plain Error there would be called a fault inside Enscribe.
    const jatsImport = readFileSync(join(SRC, 'jats-import', 'index.js'), 'utf8');
    assert.equal((jatsImport.match(/throw new Error\(/g) || []).length, 0,
      'jats-import/index.js: no plain \'throw new Error(\' — the importer\'s refusals are Refusals (#918)');
    // #918: the command never makes a refusal of any error by its message alone, which would call a fault the
    // author's mistake. A catch that adds words checks that it holds a Refusal first.
    for (const f of ['cli.js', 'build-live.js', 'static-website.js']) {
      assert.equal((readFileSync(join(SRC, f), 'utf8').match(/new CliError\(\s*(e|err|error)\.message\s*\)/g) || []).length, 0,
        `${f}: no CliError made of another error's message alone — an error that is not a refusal passes on as it is (#918)`);
    }
    // #918: the temporary files of a call to Pandoc are written through the guarded writer, so that a TMPDIR that is
    // not there, or a full disk, is a refusal and not called a fault.
    for (const f of ['pandoc-import.js', 'latex-source.js']) {
      const src = readFileSync(join(SRC, f), 'utf8');
      for (const call of ['writeFileSync', 'mkdirSync', 'mkdtempSync']) {
        assert.equal((src.match(new RegExp(`[^.]${call}\\(`, 'g')) || []).length, 0, `${f}: no bare ${call}( — it routes through lib/safe-write.js (#918)`);
      }
    }
    console.log('PASS: #413 no-stack (source-grep) — swept CLI files have no plain-Error throw and no un-routed write');
  }

  // ── (2) BEHAVIORAL — every -o write path fails cleanly (named message, no raw stack) ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-nostack-'));
    try {
      writeFileSync(join(dir, 'a.emd'), '<meta type=article>\n<title | A</title>\n</meta>\n\nBody.\n');
      writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | B</title>\n</meta>\n\n<chapter | One>\n\nBody.\n');
      writeFileSync(join(dir, 'blocker'), 'x');   // a FILE where a command will try to mkdir/write a dir
      const nested = join(dir, 'no-such-parent', 'out.html');   // a nonexistent parent → ENOENT on write
      const A = join(dir, 'a.emd'), B = join(dir, 'book.emd'), BLOCK = join(dir, 'blocker');

      const cases = [
        ['render → -o nonexistent parent', ['render', A, '-o', nested]],
        ['build --single-page → -o nonexistent parent', ['build', B, '--single-page', '-o', nested]],
        ['build --separate-pages → -o a file', ['build', B, '--separate-pages', '-o', BLOCK]],
        ['build --live → -o a file', ['build', B, '--live', '-o', BLOCK]],
        ['export-jats --package → -o a file', ['export-jats', A, '--package', '-o', BLOCK]],
      ];
      for (const [label, argv] of cases) {
        const r = invoke(argv);
        assert.equal(r.code, 1, `${label}: exits 1`);
        assert.ok(/cannot (write|create directory|copy)|could not/.test(r.err), `${label}: a clean, named write/dir error (got: ${r.err.trim().slice(0, 120)})`);
        assert.ok(noStack(r.err), `${label}: NO raw Node stack ( at / node:fs) leaks`);
      }
      console.log(`PASS: #413 no-stack (behavioral) — ${cases.length} -o write paths fail cleanly with no leaked stack`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── (3) #579: an error the command did not make itself is one line, and output cut short ends quietly ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-nostack-'));
    try {
      // An importer's own refusal (a JATS book, which import-jats does not read yet) reaches the command's catch
      // as a Refusal, not a CliError: the run says its message, once, and nothing else (#918).
      const book = join(dir, 'shelf.xml');
      writeFileSync(book, '<?xml version="1.0" encoding="UTF-8"?>\n<book><book-meta><book-title-group><book-title>Shelf</book-title>'
        + '</book-title-group></book-meta><book-body><book-part book-part-type="chapter"><body><p>Tea keeps in a dry tin.</p>'
        + '</body></book-part></book-body></book>\n');
      const r = invoke(['import-jats', book]);
      assert.equal(r.code, 1, 'import-jats of a book: exits 1');
      assert.equal(r.err, 'enscribe: JATS import: <book> (BITS) import is not yet supported (article only)\n',
        `import-jats of a book: one line, what happened, no stack (got: ${JSON.stringify(r.err.slice(0, 200))})`);

      // Whoever reads the output stops after its first line: the command stops writing, says nothing, exits 0.
      const doc = join(dir, 'tea.emd');
      writeFileSync(doc, '<meta title="Tea" />\n\n' + Array.from({ length: 4000 }, (_, i) => `Cup ${i} of green tea steeps for two minutes.`).join('\n\n') + '\n');
      const bin = join(__dirname, '..', 'bin', 'enscribe.js');
      // The page is far longer than a pipe holds (64 KB), so the reader's leaving makes a write fail with EPIPE.
      const whole = spawnSync(process.execPath, [bin, 'render', doc], { encoding: 'utf8', timeout: 120000, maxBuffer: 64 * 1024 * 1024 });
      assert.ok(whole.status === 0 && whole.stdout.length > 4 * 65536, `the whole page is longer than four pipe buffers (got ${whole.stdout.length} bytes)`);
      // The paths go in as the script's own arguments, so no character of a folder's name can change the command.
      const cut = spawnSync('bash', ['-c', 'set -o pipefail; "$1" "$2" render "$3" | head -c 10 > /dev/null', 'cut', process.execPath, bin, doc],
        { encoding: 'utf8', timeout: 120000 });
      assert.ok(noStack(cut.stderr) && !/EPIPE/.test(cut.stderr), `render | head: no stack and no EPIPE (got: ${JSON.stringify(cut.stderr.slice(0, 200))})`);
      assert.equal(cut.status, 0, `render | head: the command exits 0 (got ${cut.status})`);
      console.log('PASS: #579 no-stack — an importer\'s error is one line; output cut short by its reader ends quietly');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) run_tests();
