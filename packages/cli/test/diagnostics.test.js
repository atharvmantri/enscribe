// Tests for the diagnostics seam (#402 + #415) — the three channels.
//
//   1. terminal-as-they-occur (vfile-reporter per document, stderr)
//   2. end-of-run summary (grouped by file → kind, with counts; silent when clean)
//   3. the emitted recap script (<script data-enscribe-diagnostics>, provenance-carrying,
//      zero bytes when clean, absent from --fragment output)
//
// plus the quiet semantics: --quiet silences 1+2 only (the artifact keeps its record);
// <config quiet> clears the stream in-pipeline, so ALL channels are silent.
//
// Tier 2 (opportunistic, the delivery-browser.mjs pattern): a REAL headless browser opens
// the emitted page and the recap script's console.warn lines are captured via the driver's
// console hook. Skips with a notice when no driver is importable — never silently green.

import assert from 'node:assert';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, basename } from 'node:path';
import { writeFileSync, mkdtempSync, rmSync, readFileSync, mkdirSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { VFile } from 'vfile';
import { buildEnscribePipeline, canonicalizeTree } from '@enscribejs/enscribe';
import { run, COMMAND_TARGETS, writeImported, lossAccount } from '../src/cli.js';
import { convertPandoc } from '../src/pandoc-import.js';
import { createDiagnostics, diagnosticsScript, messageKind } from '../src/diagnostics.js';
import { importJats } from '../src/jats-import/index.js';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, 'fixtures');
const WARNS = join(FIXTURES, 'warns.emd');          // two no-library cites → two messages
const WARNS_QUIET = join(FIXTURES, 'warns-quiet.emd'); // same, with <config quiet />
const CLEAN = join(FIXTURES, 'sample.emd');

function sink() {
  const chunks = [];
  return { write: (s) => chunks.push(s), get text() { return chunks.join(''); } };
}
function invoke(argv) {
  const out = sink(), err = sink();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text };
}

// The commands that rewrite a document's source (#489), as argv: the command line's own
// table, so a command added there is run here.
const REWRITE_COMMANDS = Object.keys(COMMAND_TARGETS).map((typed) => typed.split(' '));

/**
 * Run a rewrite command on `path` four ways — plain, with --quiet, and to an -o file with and
 * without --quiet — and hold --quiet to its contract: it empties the terminal and changes
 * nothing that is written. Returns the plain run.
 */
function runBothWays(argv, path, dir) {
  const name = argv.join(' ');
  const plain = invoke([...argv, path]);
  const quiet = invoke([...argv, '--quiet', path]);
  assert.equal(plain.code, 0, `${name}: a run with a warning still exits 0`);
  assert.equal(quiet.code, 0, `${name} --quiet: exits 0`);
  assert.equal(quiet.err, '', `${name} --quiet: nothing on the terminal`);
  assert.equal(quiet.out, plain.out, `${name} --quiet: standard output is the same bytes`);
  // Two files of this run's own: a file left by another run must not stand in for a failed write.
  const stem = join(dir, `${argv.join('')}.${basename(path)}`);
  const toFile = `${stem}.plain.out`, toFileQuiet = `${stem}.quiet.out`;
  assert.equal(invoke([...argv, path, '-o', toFile]).code, 0, `${name} -o: exits 0`);
  assert.equal(invoke([...argv, '--quiet', path, '-o', toFileQuiet]).code, 0, `${name} --quiet -o: exits 0`);
  assert.equal(readFileSync(toFile, 'utf8'), plain.out, `${name}: the -o file holds what standard output would`);
  assert.equal(readFileSync(toFileQuiet, 'utf8'), plain.out, `${name} --quiet: the -o file is the same bytes`);
  return plain;
}

export async function run_tests() {
  // ── unit: messageKind ────────────────────────────────────────────────────────
  {
    assert.equal(messageKind({ source: 'doc-type-resolve', ruleId: 'unknown-type' }), 'doc-type-resolve:unknown-type');
    assert.equal(messageKind({ source: 'nav' }), 'nav');
    assert.equal(messageKind({ reason: 'cite-resolution: no <library> in scope' }), 'cite-resolution');
    assert.equal(messageKind({ reason: 'A bare sentence with no prefix' }), 'message');
    console.log('PASS: diagnostics — messageKind (source:ruleId / producer-prefix / fallback)');
  }

  // ── #427 sweep: NO producer falls to the `message` fallback bucket ────────────────
  // The §8-spirit inventory: every diagnostic names its rule (source:ruleId) or carries a
  // producer prefix. A document exercising the known error producers — cross-reference (no-id / target-
  // not-found, newly named #427), cite (no keys / no library), misplaced-apparatus,
  // raw-html-passthrough — must emit ZERO messages that bucket under the fallback `message`.
  // Pre-#427 the two cross-reference classes fell here (the `5 × message` line in the #426 build summary).
  {
    const src = [
      '<meta title="Sweep" />',
      '',
      '<xref />',                        // xref:no-id
      'See <xref @fig:ghost>.',          // xref:target-not-found
      '<cite />',                       // cite-resolution (no keys)
      'Cited <cite @unknownkey>.',      // cite-resolution (no library)
      '<config><library bibtex | @book{a,title={x}}></library></config>',  // misplaced <library>
    ].join('\n');
    const file = new VFile({ path: 'sweep.emd' });
    const proc = buildEnscribePipeline({});
    proc.runSync(proc.parse(src), file);
    const fallback = file.messages.filter((m) => messageKind(m) === 'message');
    assert.ok(file.messages.length >= 5, 'the sweep document actually produced diagnostics');
    assert.deepEqual(fallback.map((m) => m.reason), [],
      'no producer falls to the fallback `message` bucket — every message names its class (#427 §8-spirit)');
    // and the two cross-reference classes are now specifically named
    const kinds = file.messages.map((m) => messageKind(m));
    assert.ok(kinds.includes('xref:no-id'), 'a cross-reference with no id buckets as xref:no-id');
    assert.ok(kinds.includes('xref:target-not-found'), 'a cross-reference to a missing target buckets as xref:target-not-found');
    console.log('PASS: #427 — the sweep: no message falls to the fallback bucket; cross-reference classes named (xref:no-id / xref:target-not-found)');
  }

  // ── unit: createDiagnostics (channels 1+2, quiet, silence-when-clean) ───────
  {
    const err = sink();
    const diag = createDiagnostics({ err });
    const file = new VFile({ path: 'doc.emd' });
    file.message('cite-resolution: no <library> in scope for "x"');
    file.message('cite-resolution: no <library> in scope for "y"');
    diag.report(file);
    assert.ok(err.text.includes('doc.emd'), 'channel 1 names the file');
    assert.ok(err.text.includes('no <library> in scope'), 'channel 1 carries the message');
    diag.summary();
    assert.ok(err.text.includes('diagnostics summary — 2 messages in 1 file'), 'channel 2 totals');
    assert.ok(err.text.includes('2 × cite-resolution'), 'channel 2 groups by kind with counts');

    const quietErr = sink();
    const quietDiag = createDiagnostics({ quiet: true, err: quietErr });
    quietDiag.report(file);
    quietDiag.summary();
    assert.equal(quietErr.text, '', '--quiet silences channels 1+2');

    const cleanErr = sink();
    const cleanDiag = createDiagnostics({ err: cleanErr });
    cleanDiag.report(new VFile({ path: 'clean.emd' }));
    cleanDiag.summary();
    assert.equal(cleanErr.text, '', 'a clean run writes nothing (silent when nothing to say)');
    console.log('PASS: diagnostics — createDiagnostics channels 1+2, quiet, clean-run silence');
  }

  // ── unit: diagnosticsScript (channel 3) ──────────────────────────────────────
  {
    assert.equal(diagnosticsScript([]), '', 'zero messages ⇒ zero bytes');
    assert.equal(diagnosticsScript(undefined), '', 'no stream ⇒ zero bytes');

    const file = new VFile({ path: 'doc.emd' });
    const m = file.message('cite-resolution: key not found', { line: 5, column: 12 });
    m.source = 'cite-resolution'; m.ruleId = 'missing-key';
    const script = diagnosticsScript(file.messages);
    assert.ok(script.startsWith('<script data-enscribe-diagnostics>'), 'the recap block is marked');
    assert.ok(script.includes('"file":"doc.emd"') && script.includes('"line":5') && script.includes('"column":12'),
      'provenance fields carried (file, line, column)');
    assert.ok(script.includes('"kind":"cite-resolution:missing-key"'), 'kind carried (source:ruleId)');

    // escape safety: a hostile message cannot break out of the script block.
    const evil = diagnosticsScript([{ reason: 'bad </script><script>alert(1)</script> content' }]);
    const closeAt = evil.indexOf('</script>');
    assert.equal(closeAt, evil.trimEnd().length - '</script>'.length, 'the ONLY </script> is the block terminator');
    assert.ok(evil.includes('\\u003c/script'), 'every < in the payload is \\u003c-escaped');
    console.log('PASS: diagnostics — diagnosticsScript provenance, zero-bytes rule, escape safety');
  }

  // ── CLI: render — all three channels ─────────────────────────────────────────
  {
    const { code, out, err } = invoke(['render', WARNS]);
    assert.equal(code, 0, 'a warning-bearing render still exits 0 (always-renders)');
    assert.ok(err.includes('warning') && err.includes('no <library> in scope for "ghost2020"'),
      'channel 1: the reporter block reaches stderr');
    assert.ok(err.includes('diagnostics summary — 2 messages in 1 file') && err.includes('2 × cite-resolution'),
      'channel 2: the grouped summary reaches stderr');
    assert.ok(out.includes('<script data-enscribe-diagnostics>'), 'channel 3: the recap script rides the page');
    assert.ok(out.includes('"line":5') && out.includes('warns.emd'), 'channel 3 carries provenance');

    const frag = invoke(['render', WARNS, '--fragment']);
    assert.ok(!frag.out.includes('data-enscribe-diagnostics'), '--fragment carries no recap script');
    assert.ok(frag.err.includes('no <library> in scope'), '--fragment still reports to the terminal');

    const quiet = invoke(['render', WARNS, '--quiet']);
    assert.equal(quiet.err, '', '--quiet: channels 1+2 silent');
    assert.ok(quiet.out.includes('<script data-enscribe-diagnostics>'),
      '--quiet: channel 3 unaffected — the artifact keeps its record');

    const configQuiet = invoke(['render', WARNS_QUIET]);
    assert.equal(configQuiet.err, '', '<config quiet>: terminal silent (stream cleared in-pipeline)');
    assert.ok(!configQuiet.out.includes('data-enscribe-diagnostics'),
      '<config quiet>: no recap script either — the document opted out entirely');

    const clean = invoke(['render', CLEAN]);
    assert.equal(clean.err, '', 'a clean document: stderr empty');
    assert.ok(!clean.out.includes('data-enscribe-diagnostics'), 'a clean document: no script block');
    console.log('PASS: diagnostics — render: three channels; --fragment/--quiet/<config quiet>/clean matrix');
  }

  // ── CLI: build (separate-pages book) — assembler warn joins the stream; every page recaps ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-diag-'));
    try {
      writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | Diag Book</title>\n</meta>\n\n<chapter src="one.emd" | One>\n<chapter src="missing.emd" | Gone>\n');
      writeFileSync(join(dir, 'one.emd'), '# One\n\nSee <cite @ghost2020>.\n');
      const outDir = join(dir, 'out');
      const { code, err } = invoke(['build', join(dir, 'book.emd'), '-o', outDir]);
      assert.equal(code, 0, 'build exits 0 (always-renders)');
      assert.ok(err.includes('missing.emd'), 'channel 1: the assembler missing-child diagnostic reaches stderr (rerouted from console.warn)');
      assert.ok(err.includes('diagnostics summary'), 'channel 2: summary present');
      const pages = readdirSync(outDir).filter((f) => f.endsWith('.html'));
      assert.ok(pages.length >= 2, 'separate pages written');
      for (const p of pages) {
        assert.ok(readFileSync(join(outDir, p), 'utf8').includes('data-enscribe-diagnostics'),
          `every page carries the document stream (${p})`);
      }
      console.log('PASS: diagnostics — build separate-pages: assembler warn in-stream; recap on every page');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // #1002: page writing can add diagnostics after the initial report. Single-page builds must
  // print those messages and include them once in the summary, as render and separate-page builds do.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-1002-'));
    try {
      const article = join(dir, 'article.emd');
      writeFileSync(article, 'Herons <heronish | wade> in the shallows <cite @nokey>.\n');
      const built = invoke(['build', article, '-o', join(dir, 'article.html')]);
      assert.equal(built.code, 0, 'article build exits 0 (always-renders)');
      assert.ok(built.err.includes('unknown tag <heronish>'), 'article build prints the warning made while writing');
      assert.ok(built.err.includes('diagnostics summary — 2 messages in 1 file'),
        'the summary counts the early and late messages once each');
      assert.ok(readFileSync(join(dir, 'article.html'), 'utf8').includes('data-enscribe-diagnostics'),
        'the page record includes the late message');
      console.log('PASS: diagnostics (#1002) — single-page article build reports messages made while writing');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #619: a message about a chapter's file names that file, on every channel. The terminal lists each file's
  //    messages under its name, the summary counts each file on its own line, and each page's record names the file.
  //    The name is the chapter's path joined to the folder of the main file, as the command was given it. ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-619-'));
    const cwd = process.cwd();
    try {
      mkdirSync(join(dir, 'book', 'parts'), { recursive: true });
      writeFileSync(join(dir, 'book', 'master.emd'), '<meta type=book>\n<title | Files>\n</meta>\n\n<chapter src=ch1.emd />\n\n<chapter src=parts/ch2.emd />\n');
      writeFileSync(join(dir, 'book', 'ch1.emd'), '<meta title="One" />\n\nA missing reference <xref @fig:nowhere>.\n');
      writeFileSync(join(dir, 'book', 'parts', 'ch2.emd'), '<meta title="Two" />\n\nWords.\n\nAnother <xref @eq:missing>.\n');
      const given = join(dir, 'book', 'master.emd');
      const one = join(dir, 'book', 'ch1.emd');
      const two = join(dir, 'book', 'parts', 'ch2.emd');
      const outDir = join(dir, 'out');
      const { code, err } = invoke(['build', given, '-o', outDir]);
      assert.equal(code, 0, '#619: the build exits 0');
      const lines = err.split('\n');
      const under = (name) => lines[lines.indexOf(name) + 1] ?? '';
      assert.ok(lines.includes(one) && under(one).startsWith('3:21'), `#619: the terminal lists the first chapter's message under its file:\n${err}`);
      assert.ok(lines.includes(two) && under(two).startsWith('5:9'), `#619: the terminal lists the second chapter's message under its file:\n${err}`);
      assert.ok(!lines.includes(given), `#619: no message is listed under the main file:\n${err}`);
      assert.ok(err.includes('2 messages in 2 files') && lines.includes(`  ${one}: 1`) && lines.includes(`  ${two}: 1`),
        `#619: the summary counts each file on its own line:\n${err}`);
      for (const page of readdirSync(outDir).filter((f) => f.endsWith('.html'))) {
        const html = readFileSync(join(outDir, page), 'utf8');
        assert.ok(html.includes(`"file":${JSON.stringify(one)},"line":3`) && html.includes(`"file":${JSON.stringify(two)},"line":5`),
          `#619: the page's record names each chapter's file (${page})`);
      }
      // The name follows the path as the command was given it.
      process.chdir(dir);
      const typed = invoke(['build', 'book/master.emd', '-o', 'out-typed']);
      assert.ok(typed.err.split('\n').includes('book/ch1.emd') && typed.err.split('\n').includes('book/parts/ch2.emd'),
        `#619: a path given from the folder above names book/ch1.emd and book/parts/ch2.emd:\n${typed.err}`);
      // A website: a page put together from its file and a file it includes runs on the page's own file, and the
      // summary counts on one line a file that two pages include.
      const site = join(dir, 'site');
      mkdirSync(join(site, 'pages'), { recursive: true });
      writeFileSync(join(site, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="pages/one.emd" +homepage | One>\n<item src="pages/two.emd" | Two>\n</nav>\n');
      writeFileSync(join(site, 'pages', 'one.emd'), '<meta type=article>\n<title|One>\n</meta>\n\nOwn <xref @fig:own>.\n\n<include src=shared.emd />\n');
      writeFileSync(join(site, 'pages', 'two.emd'), '<meta type=article>\n<title|Two>\n</meta>\n\n<include src=shared.emd />\n');
      writeFileSync(join(site, 'pages', 'shared.emd'), 'Shared <xref @fig:shared>.\n');
      const built = invoke(['build', join(site, 'index.emd'), '-o', join(dir, 'site-out')]);
      const siteLines = built.err.split('\n');
      const pageOne = join(site, 'pages', 'one.emd');
      const shared = join(site, 'pages', 'shared.emd');
      assert.ok(siteLines.includes(pageOne) && siteLines.includes(shared) && !siteLines.includes('<stdin>'),
        `#619: a website page's own message names the page, and an included file's names that file:\n${built.err}`);
      assert.ok(built.err.includes('3 messages in 2 files') && siteLines.includes(`  ${shared}: 2`),
        `#619: the summary counts on one line a file two pages include:\n${built.err}`);
      console.log('PASS: diagnostics (#619) — a message about a chapter names its file: terminal, summary and record');
    } finally {
      process.chdir(cwd);
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #465: a LATE producer (publishBookPages → resolveBookNavConfig split-by warning) reaches ALL
  //    THREE channels. Before the seam fix it reached NONE — the warning is produced after diag.report
  //    + diagnosticsScript already ran. Uses split-by=none as the SOLE diagnostic (unlike the block
  //    above, whose missing-child warning is produced BEFORE the seam, so it always routed). ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-465-'));
    try {
      writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | Late</title>\n</meta>\n\n<config split-by=none />\n\n<chapter | One>\n\nBody one.\n\n<chapter | Two>\n\nBody two.\n');
      const outDir = join(dir, 'out');
      const { code, err } = invoke(['build', join(dir, 'book.emd'), '--separate-pages', '-o', outDir]);
      assert.equal(code, 0, '#465: the build still completes (always-renders)');
      // Channel 1 + 2: the late split-by warning reaches stderr AND the summary (was swallowed).
      assert.ok(/split-by=none renders the whole book on one scroll/.test(err), '#465: the late split-by warning reaches stderr (channel 1)');
      assert.ok(/book-navigation:split-by-deferred/.test(err), '#465: the late warning is counted in the end-of-run summary (channel 2)');
      // Channel 3: it rides the per-page recap script too.
      const pages = readdirSync(outDir).filter((f) => f.endsWith('.html') && f !== 'index.html');
      assert.ok(pages.length >= 1 && readFileSync(join(outDir, pages[0]), 'utf8').includes('split-by=none renders the whole book'),
        '#465: the late warning also rides the in-page recap script (channel 3)');
      console.log('PASS: diagnostics (#465) — a late book-nav producer (split-by) now reaches all three channels');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── CLI: lift / lower — the commands that write source report through the seam (#489) ──
  // The serializer hands out two events as facts; cli.js puts each on the run's file as a
  // message (delivery-modes.md §Diagnostics, "Commands that write source"). No page is
  // emitted, so channels 1 + 2 are the whole of it. What is written — to standard output or
  // to -o — is the serializer's bytes, the same with and without --quiet.
  //
  // Event 1 — a node the serializer has no case for where it stands. A rule in a section's title is
  // one (a block where only inline content is written). (A reference-style link was the example until
  // Markdown's link syntax stopped being read: shorthand-syntax.md, "Markdown links and images are
  // not read"; then a list, until every list became the `<list>` tag, which is written there and reads
  // back, #484.)
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-rewrite-'));
    try {
      const listTitle = join(dir, 'rule-title.emd');
      writeFileSync(listTitle, 'Alpha.\n\n<section | ---\n>\n', 'utf8');
      // The section is written in each command's register; the marker stands in its title.
      const MARKER = '??serializer: no source form for a "thematicBreak" node??';
      const WRITTEN = {
        'lift': `Alpha.\n\n<section | ${MARKER}>\n`,
        'lower': `Alpha.\n\n<# ${MARKER} #>\n`,
        'lower --markdown': `Alpha.\n\n# ${MARKER}\n`,
      };
      for (const argv of REWRITE_COMMANDS) {
        const name = argv.join(' ');
        const { out, err } = runBothWays(argv, listTitle, dir);
        assert.equal(out, WRITTEN[name], `${name}: standard output is what the serializer writes, marker included`);
        const named = err.indexOf('rule-title.emd');
        assert.ok(named !== -1 && named < err.indexOf('no source form'), `${name}: channel 1 names the file, ahead of its messages: ${err}`);
        assert.ok(err.includes('no source form for a "thematicBreak" node'), `${name}: channel 1 names the node type: ${err}`);
        // The node's own position, in the file: the rule in the section's words begins at 3:12 (#524).
        assert.ok(/3:12-3:15 warning no source form for a "thematicBreak" node/.test(err), `${name}: channel 1 carries the node's own position: ${err}`);
        assert.ok(err.includes('diagnostics summary — 1 message in 1 file') && err.includes('1 × serializer:no-source-form'),
          `${name}: channel 2 counts the one message under its rule: ${err}`);
        assert.equal(invoke([...argv, CLEAN]).err, '', `${name}: a run with nothing to report is silent`);
      }
      console.log('PASS: diagnostics — lift / lower: a node with no source form reaches channels 1+2; --quiet changes the terminal only');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // …and code that no spelling of inline code holds: it has the code sign's closer and the long form's own (#488).
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-rewrite-'));
    try {
      const both = join(dir, 'both-closers.emd');
      writeFileSync(both, 'One.\n\nWords `` a `> </inline-code> b `` after.\n\nMore.\n', 'utf8');
      for (const argv of REWRITE_COMMANDS) {
        const name = argv.join(' ');
        const { out, err } = runBothWays(argv, both, dir);
        assert.equal(out, 'One.\n\nWords ??serializer: no source form for a "inline-code" tag?? after.\n\nMore.\n', `${name}: a marker stands where the code stood, and the rest is written`);
        assert.ok(/both-closers\.emd/.test(err) && /3:7-3:34 warning no source form for a "inline-code" tag: a marker was written in its place, and its text is not in the output/.test(err),
          `${name}: the line names the file, the place and the tag: ${err}`);
      }
      console.log('PASS: diagnostics — lift / lower: code that no form holds is named with its place (#488)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // Event 2 — the document's strict mode does not read the register that was asked for.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-rewrite-'));
    try {
      const strictDoc = (mode) => {
        const path = join(dir, `strict-${mode}.emd`);
        writeFileSync(path, `<config strict-mode=${mode} />\n\n<section | Title>\n\nSome <b | bold> text.\n`, 'utf8');
        return path;
      };
      const canonical = strictDoc('canonical'), sigil = strictDoc('sigil');
      const swaps = [ // [command, document, the facts the message names, the command that writes the same bytes]
        [['lower', '--markdown'], canonical, 'strict-mode=canonical: this document does not read the "markdown" register, so the output is written in the "canonical" register', ['lift']],
        [['lower'], canonical, 'strict-mode=canonical: this document does not read the "shorthand" register, so the output is written in the "canonical" register', ['lift']],
        [['lower', '--markdown'], sigil, 'strict-mode=sigil: this document does not read the "markdown" register, so the output is written in the "shorthand" register', ['lower']],
      ];
      for (const [argv, path, text, sameAs] of swaps) {
        const name = `${argv.join(' ')} on ${basename(path)}`;
        const { out, err } = runBothWays(argv, path, dir);
        assert.equal(out, invoke([...sameAs, '--quiet', path]).out, `${name}: writes what '${sameAs.join(' ')}' writes`);
        assert.ok(err.includes(text), `${name}: channel 1 says which register was not read and which was written: ${err}`);
        assert.ok(err.includes('diagnostics summary — 1 message in 1 file') && err.includes('1 × serializer:register-not-read'),
          `${name}: channel 2 counts the one message under its rule: ${err}`);
      }
      // Nothing to say ⇒ nothing said: the register asked for is one the document reads.
      for (const [argv, path] of [[['lift'], canonical], [['lift'], sigil], [['lower'], sigil]]) {
        assert.equal(invoke([...argv, path]).err, '', `${argv.join(' ')} on ${basename(path)}: the register asked for is read, so the run is silent`);
      }
      console.log('PASS: diagnostics — lower: a register the document does not read is reported with what was written in its place');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // What the gate says while the command reads the document reaches the seam too (#480): the commands that
  // write the document again are where words the gate drops are lost for good (delivery-modes.md, "Commands that
  // write source"). A fence whose first line the reader of the sign's opener cannot read: the code is kept, the
  // words after its language are dropped, and each command names them, as render does.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-rewrite-'));
    try {
      const fence = join(dir, 'fence-words.emd');
      writeFileSync(fence, 'Alpha.\n\n```python title="demo\nx = 1\n```\n', 'utf8');
      const rendered = invoke(['render', fence, '--fragment', '--no-embed']).err;
      assert.ok(rendered.includes('title="demo') && rendered.includes('1 × code-block:fence-words'), `render names the words it did not read: ${rendered}`);
      for (const argv of REWRITE_COMMANDS) {
        const name = argv.join(' ');
        const { out, err } = runBothWays(argv, fence, dir);
        assert.ok(out.includes('x = 1') && !out.includes('demo'), `${name}: the code is written, the words are not: ${out}`);
        assert.ok(err.includes('title="demo'), `${name}: channel 1 names the words it did not read: ${err}`);
        assert.ok(err.includes('diagnostics summary — 1 message in 1 file') && err.includes('1 × code-block:fence-words'),
          `${name}: channel 2 counts the one message under the gate's rule: ${err}`);
      }
      console.log('PASS: diagnostics — lift / lower: what the gate says while the command reads the document is reported (a fence\'s words not read)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── CLI: the importers' --emd — the same writer, the same file (#489) ────────────────
  // Their report now follows the write, so a serializer event would land on the file that
  // already holds the importer's own messages. No importer input yields a serializer event
  // today (each builds only node types the serializer has a case for), so what can be shown
  // from the command line is that the importer's messages still arrive and the bytes are
  // the serializer's. That all four commands go through ONE writer is the source guard below.
  {
    const PNAS = join(FIXTURES, 'pnas_sample.xml');
    const { code, out, err } = invoke(['import-jats', '--emd', PNAS]);
    assert.equal(code, 0, 'import-jats --emd exits 0');
    const gated = canonicalizeTree(importJats(readFileSync(PNAS, 'utf8'), { onDropped: () => {} }), new VFile({ path: PNAS }));
    assert.equal(out, serializeCanonical(gated),
      'import-jats --emd: standard output is the serializer\'s bytes, written from the gate\'s tree');
    assert.ok(err.includes('jats-import: dropped') && err.includes('× jats-import:dropped'),
      `import-jats --emd: the importer's dropped-element messages reach channels 1+2: ${err}`);
    const quiet = invoke(['import-jats', '--emd', '--quiet', PNAS]);
    assert.equal(quiet.err, '', 'import-jats --emd --quiet: nothing on the terminal');
    assert.equal(quiet.out, out, 'import-jats --emd --quiet: standard output is the same bytes');

    // SOURCE GUARD (the no-stack.test.js pattern): cli.js calls the serializer in one place —
    // the writer that turns its events into messages. A second call site would write source
    // that can report nothing.
    const cliSource = readFileSync(join(__dirname, '..', 'src', 'cli.js'), 'utf8');
    assert.equal((cliSource.match(/serializeCanonical\(/g) || []).length, 1,
      'cli.js: one call to serializeCanonical( — every command that writes source goes through the one writer');
    console.log('PASS: diagnostics — import-jats --emd: the importer\'s messages still arrive; one writer for every source-writing command');
  }

  // ── import: each loss in the table's words, said once with its count (#187, slice 3) ──
  // notes/specs/interchange.md, "Import loss accounting": the same message said again is printed
  // once with its count, as Pandoc's own warnings are; a row reported once a run (`summary`) is
  // said once. The tree is built by hand, so no Pandoc runs.
  {
    const lines = (n) => ({ t: 'LineBlock', c: Array.from({ length: n }, (_, i) => [{ t: 'Str', c: `line${i}` }]) });
    const ast = { meta: {}, blocks: [lines(2), lines(2), lines(2),
      { t: 'Para', c: [{ t: 'Str', c: 'a' }, { t: 'LineBreak' }, { t: 'Str', c: 'b' }, { t: 'LineBreak' }, { t: 'Str', c: 'c' }] }] };
    const account = lossAccount();
    convertPandoc(ast, { onDropped: account.onDropped });
    const file = new VFile({ path: 'losses.md' });
    account.report(file);
    assert.deepEqual(file.messages.map((m) => `${m.source}:${m.ruleId} ${m.reason}`), [
      "pandoc-import:noted pandoc-import: A line block's line breaks are not kept; its lines join into one paragraph. (3 times)",
      'pandoc-import:noted pandoc-import: A hard line break is not kept; the two lines join with a space.',
    ], 'import: each loss said once, in its row\'s words, with its count, under the word `noted`, true of every line (reply 29-26)');
    const exported = lossAccount('pandoc-export');
    exported.onDropped('A probe line.');
    const out = new VFile({ path: 'probe.emd' });
    exported.report(out);
    assert.deepEqual(out.messages.map((m) => `${m.source}:${m.ruleId}`), ['pandoc-export:noted'], 'export: the same word');
    console.log('PASS: diagnostics — import: each loss is said once in the table\'s words, with its count');
  }

  // ── writeImported: the gate runs before the writer, on the same file (#187, slice 3) ──
  // No corpus input makes the gate speak on an import, so these trees are built by hand. What
  // the gate reports lands on the file that holds the importer's messages, and the file goes
  // to the seam once. When the gate throws (a malformed tree: an importer's bug), the file
  // still goes to the seam, as when the write throws (delivery-modes.md, "Commands that write
  // source"): the importer's messages on it are not lost.
  {
    const reported = [];
    const diag = { report: (file) => reported.push(file) };
    const deep = new VFile({ path: 'deep.emd' });
    deep.message('pandoc-import: A probe line.', undefined, 'pandoc-import:noted');
    writeImported({ type: 'root', children: [{ type: 'heading', depth: 5, children: [{ type: 'text', value: 'Deep' }] }] }, deep, diag);
    assert.deepEqual(reported, [deep], 'writeImported: the file goes to the seam once');
    assert.deepEqual(deep.messages.map((m) => `${m.source}:${m.ruleId}`),
      ['pandoc-import:noted', 'normalize-to-canonical:heading-depth-out-of-range'],
      'writeImported: the gate\'s message lands on the file that holds the importer\'s');

    reported.length = 0;
    const broken = new VFile({ path: 'broken.emd' });
    broken.message('pandoc-import: A probe line.', undefined, 'pandoc-import:noted');
    assert.throws(() => writeImported({ type: 'root', children: [null] }, broken, diag), 'writeImported: a malformed tree throws');
    assert.deepEqual(reported, [broken], 'writeImported: when the gate throws, the file still goes to the seam, once');
    console.log('PASS: diagnostics — writeImported: the gate\'s messages join the importer\'s on one file; a throw in the gate loses none');
  }

  // ── Tier 2 (opportunistic): the recap script in a REAL browser console ───────
  {
    const driver = await detectDriver();
    const chromium = findChromium();
    if (!driver) {
      console.log('SKIP: diagnostics browser recap — no playwright/puppeteer driver importable.');
      console.log('      Human check: open a warns.emd render in a browser; the console must show');
      console.log('      "[enscribe] …warns.emd:5:12 — cite-resolution: no <library> in scope…".');
    } else {
      const dir = mkdtempSync(join(tmpdir(), 'enscribe-recap-'));
      let browser = null;
      try {
        const { out } = invoke(['render', WARNS]);
        const htmlPath = join(dir, 'warns.html');
        writeFileSync(htmlPath, out, 'utf8');
        browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
        const page = await browser.page(false);
        const seen = [];
        page.onConsole((type, text) => seen.push({ type, text }));
        await page.goto(pathToFileURL(htmlPath).href);
        const recaps = seen.filter((c) => c.text.startsWith('[enscribe]'));
        assert.equal(recaps.length, 2, 'both messages recap to the real browser console');
        assert.ok(recaps.every((c) => c.type === 'warning' || c.type === 'warn'), 'as console.warn');
        assert.ok(recaps[0].text.includes('warns.emd:5:12') && recaps[0].text.includes('no <library> in scope for "ghost2020"'),
          'the recap carries file:line:col provenance and the message');
        console.log('PASS: diagnostics — the emitted recap script prints to a REAL browser console (Tier 2)');
      } finally {
        if (browser) await browser.close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
}
