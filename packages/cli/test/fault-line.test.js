// #918 — a refusal is one line, and a fault says it is one (principles.md, "A refusal is one line; a fault
// says it is one").
//
// A refusal (a Refusal, or one of its kinds) is what Enscribe will not do, so that the author can act: the
// command prints its message as one line and exits 1. Any other error is a fault inside Enscribe: the command
// prints its message (or its kind), then a second line that says it is a fault and where to report it, and
// exits 1. ENSCRIBE_STACK=1, and only that value, adds the error's stack.
//
// The fault is made through the command's own seam: the stream it writes its output to throws a plain Error,
// as no part of Enscribe ever should. Every refusal below is one a document or a command reaches.

import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { Refusal } from '@enscribejs/enscribe/core/refusal';
import { run } from '../src/cli.js';
import { CliError } from '../src/lib/cli-error.js';
import { ExportRefusal } from '../src/pandoc-export.js';
import { PandocError, PandocMissingError, PandocVersionError, hasPandoc } from '../src/pandoc-import.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BIN = join(__dirname, '..', 'bin', 'enscribe.js');

const FAULT_LINE = 'enscribe: this is a fault inside Enscribe, not in your document. Please report it at '
  + 'https://github.com/enscribejs/enscribe/issues with the command you ran; ENSCRIBE_STACK=1 shows where it happened.\n';

function sink() { const c = []; return { write: (s) => c.push(s), get text() { return c.join(''); } }; }
/** A stream that cannot be written: the fault. */
const broken = (error) => ({ write() { throw error; } });
/** The command run with its streams and its environment given, so the developer's own environment changes nothing. */
function invoke(argv, { stdout = sink(), env = {} } = {}) {
  const err = sink();
  const code = run(argv, { stdout, stderr: err, env });
  return { code, err: err.text };
}
const hasStack = (s) => / {4}at /.test(s);

export async function run_tests() {
  // ── The kinds that were refusals before #918 are refusals ──
  for (const [name, made] of [
    ['CliError', new CliError('a flag with no value')],
    ['ExportRefusal', new ExportRefusal('nothing to export')],
    ['PandocError', new PandocError('Pandoc stopped', { ending: 'stopped' })],
    ['PandocMissingError', new PandocMissingError()],
    ['PandocVersionError', new PandocVersionError('2.0')],
  ]) {
    assert.ok(made instanceof Refusal, `${name} is a Refusal`);
  }
  console.log('PASS: #918 — CliError, ExportRefusal and the three Pandoc errors are refusals');

  // ── A fault: two lines, no stack; the stack only with ENSCRIBE_STACK=1 ──
  {
    const r = invoke(['render', '--emit-css'], { stdout: broken(new Error('the sink broke')) });
    assert.equal(r.code, 1, 'a fault: the command exits 1');
    assert.equal(r.err, 'enscribe: the sink broke\n' + FAULT_LINE, `a fault: its message, then the fault line, and no stack (got ${JSON.stringify(r.err)})`);

    const bare = invoke(['render', '--emit-css'], { stdout: broken(new TypeError()) });
    assert.equal(bare.err, 'enscribe: TypeError\n' + FAULT_LINE, `a fault with no message says its kind (got ${JSON.stringify(bare.err)})`);

    const shown = invoke(['render', '--emit-css'], { stdout: broken(new Error('the sink broke')), env: { ENSCRIBE_STACK: '1' } });
    assert.ok(shown.err.startsWith('enscribe: the sink broke\n' + FAULT_LINE), 'ENSCRIBE_STACK=1: the two lines come first');
    assert.ok(hasStack(shown.err.slice(('enscribe: the sink broke\n' + FAULT_LINE).length)), `ENSCRIBE_STACK=1: the stack follows them (got ${JSON.stringify(shown.err.slice(0, 400))})`);

    for (const value of ['true', 'yes', '0', '']) {
      const off = invoke(['render', '--emit-css'], { stdout: broken(new Error('the sink broke')), env: { ENSCRIBE_STACK: value } });
      assert.equal(off.err, 'enscribe: the sink broke\n' + FAULT_LINE, `ENSCRIBE_STACK=${JSON.stringify(value)} is off: no stack`);
    }
    console.log('PASS: #918 — a fault is two lines, its kind when it has no message; ENSCRIBE_STACK=1 alone adds the stack');
  }

  const dir = mkdtempSync(join(tmpdir(), 'enscribe-fault-line-'));
  try {
    // ── A fault on the path that fetches first (a library named by its address) is said the same way ──
    {
      const doc = join(dir, 'kettle-notes.emd');
      writeFileSync(doc, '<meta title="Kettle notes" />\n\nThe kettle boils <cite @Leaf2021>.\n\n<bibliography></bibliography>\n\n'
        + '<data>\n<library src="https://example.com/teas.bib" />\n</data>\n');
      const origFetch = global.fetch;
      global.fetch = async () => ({ ok: true, status: 200, statusText: 'OK', text: async () => '@book{Leaf2021, title={Steeping}, author={Ada Leaf}, year={2021}}' });
      try {
        const err = sink();
        const result = run(['render', doc], { stdout: broken(new Error('the sink broke')), stderr: err, env: {} });
        assert.ok(result && typeof result.then === 'function', 'a render that fetches a library answers later');
        const code = await result;
        assert.equal(code, 1, 'a fault after the fetch: the command exits 1');
        // The two lines come last. Before them stands only the run's note that it fetched the library (#944,
        // delivery-modes.md, "Every command reads a file named by a web address").
        const lines = 'enscribe: the sink broke\n' + FAULT_LINE;
        assert.ok(err.text.endsWith(lines), `a fault after the fetch: the same two lines, last (got ${JSON.stringify(err.text)})`);
        const before = err.text.slice(0, -lines.length);
        assert.match(before, /info fetched from the web: https:\/\/example\.com\/teas\.bib/, `the run notes its fetch (got ${JSON.stringify(before)})`);
        assert.doesNotMatch(before, /warning|error/, `nothing else is said before the fault (got ${JSON.stringify(before)})`);
      } finally {
        global.fetch = origFetch;
      }
      console.log('PASS: #918 — a fault after a library is fetched is the same two lines');
    }

    // ── Every throw an author reaches is a refusal: one line, and no fault line ──
    {
      const at = (name, text) => { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); return join(dir, name); };
      const cases = [
        ['import-jats: a file that is not XML', ['import-jats', at('broken.xml', 'Tea leaves, not XML <\n')], /^enscribe: JATS parse error: /],
        ['import-jats: XML with no article or book', ['import-jats', at('note.xml', '<?xml version="1.0"?>\n<note>Tea</note>\n')],
          /^enscribe: JATS import: no <article> or <book> root element found$/],
        ['import-jats: a book in BITS', ['import-jats', at('shelf.xml', '<?xml version="1.0"?>\n<book><book-meta><book-title-group><book-title>Shelf</book-title>'
          + '</book-title-group></book-meta><book-body><book-part book-part-type="chapter"><body><p>Tea keeps in a dry tin.</p></body></book-part></book-body></book>\n')],
          /^enscribe: JATS import: <book> \(BITS\) import is not yet supported \(article only\)$/],
        ['import: an ending that names no format', ['import', at('leaves.xyz', 'Tea leaves\n')], /^enscribe: cannot detect the input format from extension '\.xyz'\. /],
        ['render --dsl-mode static: a diagram with no static drawing', ['render', at('kettle.emd', '<meta title="Kettle" />\n\nThe kettle boils.\n\n'
          + '<mermaid #fig:kettle caption="From cold water to tea.">\ngraph LR\n  A[Cold water] --> B[Kettle]\n</mermaid>\n'), '--dsl-mode', 'static', '-o', join(dir, 'kettle.html')],
          /^enscribe: dslMode 'static' is not available for 'mermaid': it has no static renderer\. /],
        // A refusal from inside a book's separate pages is said with what could not be built.
        ['build --separate-pages --dsl-mode static: a diagram with no static drawing', ['build', at('kettle-book.emd', '<meta type=book title="Kettle Book" />\n\n'
          + '<chapter | Boiling>\n\nThe kettle boils.\n\n<mermaid #fig:kettle caption="From cold water to tea.">\ngraph LR\n  A[Cold water] --> B[Kettle]\n</mermaid>\n'),
          '--separate-pages', '--dsl-mode', 'static', '-o', join(dir, 'kettle-pages')],
          /^enscribe: could not build the separate-pages book: dslMode 'static' is not available for 'mermaid': it has no static renderer\. /],
        // The command's own reader reads the document every build reads, so a name that is not there is said as it is
        // for every other command (review of #918).
        ['build --single-file: a document that is not there', ['build', join(dir, 'kettel.emd'), '--single-file'], /^enscribe: input file not found: /],
        ['build --single-file: no document', ['build', '--single-file'], /^enscribe: no input file given/],
        ['build --live: a document that is not there', ['build', join(dir, 'kettel.emd'), '--live', '-o', join(dir, 'kettle-live')], /^enscribe: input file not found: /],
        // A folder the command makes is made through the guarded writer: here a file stands where the pictures' folder goes.
        ['export-jats --package: a file where the pictures\' folder goes', ['export-jats', at('pot.emd', '<meta title="Pot" />\n\nThe pot.\n\n<fig src=pot.png | A teapot>\n'),
          '--package', '-o', join(at('package/assets', 'not a folder'), '..')], /^enscribe: (cannot|could not) create directory .*assets/],
      ];
      for (const [label, argv, said] of cases) {
        const r = invoke([...argv, '--quiet']);
        const lines = r.err.split('\n').filter((l) => l !== '');
        assert.equal(r.code, 1, `${label}: exits 1`);
        assert.equal(lines.length, 1, `${label}: one line (got ${JSON.stringify(r.err)})`);
        assert.match(lines[0], said, `${label}: says what it will not do`);
      }
      assert.ok(!existsSync(join(dir, 'kettle-live')), 'build --live of a document that is not there makes no folder');
      console.log(`PASS: #918 — ${cases.length} refusals an author reaches are one line each, with no fault line`);
    }

    // ── The temporary folder of a call to Pandoc is made through the guarded writer: a TMPDIR that is not there is a refusal ──
    if (hasPandoc()) {
      const tea = join(dir, 'tea.md');
      writeFileSync(tea, '# Tea\n\nGreen tea steeps for two minutes.\n');
      const r = spawnSync(process.execPath, [BIN, 'import', tea, '-o', join(dir, 'tea.html')],
        { encoding: 'utf8', timeout: 120000, env: { ...process.env, TMPDIR: join(dir, 'no-such-folder'), ENSCRIBE_STACK: '' } });
      const lines = r.stderr.split('\n').filter((l) => l !== '');
      assert.equal(r.status, 1, 'import with a TMPDIR that is not there: exits 1');
      assert.equal(lines.length, 1, `import with a TMPDIR that is not there: one line (got ${JSON.stringify(r.stderr)})`);
      assert.match(lines[0], /^enscribe: cannot create directory .*no-such-folder.*enscribe-pandoc-/, 'it names the folder it could not make');
      console.log('PASS: #918 — a temporary folder for Pandoc that cannot be made is a refusal, one line');
    } else {
      console.log('SKIP: #918 — the temporary folder for Pandoc (no Pandoc on PATH)');
    }

    // ── The command itself reads ENSCRIBE_STACK from its environment ──
    {
      const shelf = join(dir, 'shelf.xml');
      const spawn = (env) => spawnSync(process.execPath, [BIN, 'import-jats', shelf], { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...env } });
      const plain = spawn({ ENSCRIBE_STACK: '' });
      assert.equal(plain.status, 1, 'the command: exits 1');
      assert.equal(plain.stderr, 'enscribe: JATS import: <book> (BITS) import is not yet supported (article only)\n', `the command: one line (got ${JSON.stringify(plain.stderr)})`);
      const shown = spawn({ ENSCRIBE_STACK: '1' });
      assert.equal(shown.status, 1, 'ENSCRIBE_STACK=1: still exits 1');
      assert.ok(shown.stderr.startsWith('enscribe: JATS import: <book> (BITS) import is not yet supported (article only)\n'), 'ENSCRIBE_STACK=1: the refusal\'s line first');
      assert.ok(!shown.stderr.includes('fault inside Enscribe'), 'ENSCRIBE_STACK=1: a refusal is not called a fault');
      assert.ok(hasStack(shown.stderr), `ENSCRIBE_STACK=1: the stack follows (got ${JSON.stringify(shown.stderr.slice(0, 300))})`);
      console.log('PASS: #918 — the command reads ENSCRIBE_STACK from its environment, and shows a refusal\'s stack too');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await run_tests();
