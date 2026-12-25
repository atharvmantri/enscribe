// The call to Pandoc (#538): notes/specs/interchange.md, "The call to Pandoc".
//
// One function in src/pandoc-import.js starts Pandoc, always under a time and a memory limit, in
// the input's folder, and Pandoc's warnings reach the run's report. These cases hold that:
//
//   one place     no other line in the repository starts Pandoc; that one passes the memory limit on
//                 Pandoc's command line and the time limit to Node, and refuses a limit that is not
//                 one (needs no Pandoc);
//   flags         --pandoc-time and --pandoc-memory refuse a bad value with one line (needs no Pandoc);
//   memory        a looping input under small limits ends inside them with one line: the memory
//                 limit on a Pandoc that hits it, Pandoc's own report on one that catches the loop;
//   time          an input that loops slowly ends at the time limit, with one line;
//   unreadable    a document Pandoc cannot read: one line, Pandoc's reason in it once (also when
//                 Pandoc's error points at a blank line);
//   folder        `\input{sections/intro}` resolves against the input's folder, not this process's;
//   reader        a custom reader named by a relative path is read from the caller's folder, and
//                 Pandoc is given it relative to the input's folder (Pandoc's words name it by that
//                 path); it is read wherever the input is and wherever Pandoc finds it; a reader that
//                 is a symlink keeps its name;
//   warning       Pandoc's warning about a missing include is in the run's report and its summary.
//   warning, then stopped   a warning Pandoc gave before it stopped is reported, then the one line;
//   repeated      a warning Pandoc repeats without end is one message with a count, and the run ends
//                 at its limit (or Pandoc's own report of the loop) with the one line;
//   bounded       a run that did not finish lists the first 20 different warnings, then how many
//                 more; a run that finished lists every different warning;
//   cut line      a line a kill cut in the middle is not reported as a warning (a stand-in Pandoc,
//                 which cuts a line every time; it needs no Pandoc);
//   continued     a warning of several lines stays one message, on a run that failed as on one
//                 that finished, and the one line holds only the error;
//   write         the same call turned round (#536): writePandoc refuses an unbounded limit (needs
//                 no Pandoc), returns the writer's text, runs in the folder it is given, hands out
//                 Pandoc's warnings, and a tree Pandoc refuses is one line naming the output.
//   log           the call asks for Pandoc's log and returns it beside the tree; it gives the reading
//                 table's macro file before the input, from a folder of its own that it removes; a
//                 warning that is an entry of a type the table has rows for is not handed out, and
//                 the row says it (a stand-in Pandoc, which needs no Pandoc; and log/doc.tex, read).
//
// Each case drives `enscribe import` in process (run(), as cli.test.js does). The inputs are under
// test/pandoc-call/, not test/fixtures/: the import guard asks every importable file under
// fixtures/ for a stored Pandoc tree, and a looping input cannot have one.
//
// Every case runs, and the failures are reported together, so a red run shows each case's state.
// With no Pandoc on PATH the cases that need it are skipped, and each is named.
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { delimiter, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { run } from '../src/cli.js';
import * as pandocImport from '../src/pandoc-import.js';
import { boxGroup, chart, commentAt, deleted, diagram, emoji, equation, field, inserted, managerCitation, markChanged, newerChart, numbered, numberings, oldPicture, oldTextBox, paragraph, paragraphStyle, picture, picturedChart, picturedTextBox, pictureGroup, placedTextBox, svgPicture, textBox, wordDocument, wordFile, words } from './word-file.js';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INPUTS = join(__dirname, 'pandoc-call');
const REPO_ROOT = join(__dirname, '..', '..', '..');

function sink() {
  return { text: '', write(s) { this.text += s; return true; } };
}

/** `enscribe <argv>` in process: exit code, stdout, stderr's non-empty lines, seconds taken. */
function invoke(argv) {
  const out = sink(), err = sink();
  const t0 = Date.now();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text, lines: err.text.split('\n').filter((l) => l.trim() !== ''), secs: (Date.now() - t0) / 1000 };
}

// The two failures' lines, as interchange.md states them.
const LIMIT_TAIL = 'and was stopped. Pandoc reads some inputs without end; in LaTeX, a macro that names itself after \\@ifnextchar is one. Simplify such a definition, or raise the limit.';
const memoryLine = (input, size) => `enscribe: Pandoc did not finish reading ${input}: it reached its memory limit (--pandoc-memory ${size}) ${LIMIT_TAIL}`;
const timeLine = (input, seconds) => `enscribe: Pandoc did not finish reading ${input}: it ran for its time limit (--pandoc-time ${seconds}) ${LIMIT_TAIL}`;
const STOPPED_TAIL = '. Change the source there, or try a newer Pandoc.';
const stoppedPrefix = (input) => `enscribe: Pandoc could not read ${input}: `;

/**
 * One line, and it is a limit's line or Pandoc's own report of the loop. Returns which. Pandoc's
 * reason names the file, so the inputs' names hold no "loop": only Pandoc's own report can match.
 */
function endedInsideLimits(r, input, limitLine) {
  assert.equal(r.code, 1, `exits 1 (got ${r.code}); stderr:\n${r.err}`);
  assert.equal(r.out, '', 'writes nothing to stdout');
  assert.equal(r.lines.length, 1, `exactly one line on stderr (got ${r.lines.length}):\n${r.err}`);
  const [line] = r.lines;
  if (line === limitLine) return 'the limit';
  const reason = line.startsWith(stoppedPrefix(input)) && line.endsWith(STOPPED_TAIL)
    ? line.slice(stoppedPrefix(input).length, -STOPPED_TAIL.length) : '';
  assert.ok(/loop/i.test(reason), `the line is the limit's, or Pandoc reporting the loop itself; got:\n${line}`);
  return 'Pandoc reporting the loop';
}

// Not searched: dependencies, git and editor folders, the notes' archived bundles, and build output.
const NOT_SOURCE = new Set(['node_modules', 'notes', 'site', 'dist']);

/** Every JavaScript source file under `dir`, except bundles and the folders above. */
function sourceFiles(dir) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (NOT_SOURCE.has(e.name) || e.name.startsWith('.')) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...sourceFiles(p));
    else if (/\.(c|m)?js$/.test(e.name) && !e.name.endsWith('.global.js')) out.push(p);
  }
  return out;
}

/**
 * The stand-ins under `dir` that a clean checkout could not start: each must be in git's index, and
 * 100755 there (`git ls-files -s`), not only on disk. `{ skipped, problems }`: where `dir` is not in a git
 * work tree (a plain copy of the tree) there is no index to read, and `skipped` says so in one line.
 */
export function standInModeProblems(dir) {
  const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { cwd: dir, encoding: 'utf8' });
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') {
    return { skipped: 'the stand-ins\' modes in git\'s index were not checked: the folder is not a git work tree', problems: [] };
  }
  const git = spawnSync('git', ['ls-files', '-s', '--', '.'], { cwd: dir, encoding: 'utf8' });
  if (git.status !== 0) return { skipped: null, problems: [`git ls-files must run here, to read the stand-ins' modes in the index: ${git.error?.message ?? git.stderr}`] };
  const indexed = new Map(git.stdout.split('\n').filter(Boolean).map((l) => { const [meta, path] = l.split('\t'); return [path, meta.split(' ')[0]]; }));
  const onDisk = readdirSync(dir).map((d) => `${d}/pandoc`).filter((f) => existsSync(join(dir, f)));
  const problems = onDisk.length ? [] : ['there are no stand-ins'];
  for (const f of onDisk) {
    if (!indexed.has(f)) problems.push(`the stand-in ${f} is not in git's index`);
    else if (indexed.get(f) !== '100755') problems.push(`the stand-in ${f} is ${indexed.get(f)} in git's index, not executable: git update-index --chmod=+x it`);
  }
  return { skipped: null, problems };
}

export function run_tests() {
  const version = pandocImport.pandocVersion?.() ?? (pandocImport.hasPandoc() ? 'unknown version' : null);
  const failures = [];
  const passed = [];
  const skipped = [];
  const skippedOnWindows = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try {
      const note = body();
      passed.push(note ? `${name} (${note})` : name);
    } catch (e) {
      failures.push(`${name}: ${e?.message ?? e}`);
    }
  };

  // A stand-in Pandoc is a shell script: it needs a POSIX shell, and no Pandoc.
  const checkWithStandIn = (name, body) => {
    if (process.platform === 'win32') skippedOnWindows.push(name);
    else check(name, false, body);
  };

  check('one place starts Pandoc, with the memory limit on its command line', false, () => {
    const starts = [];
    for (const file of sourceFiles(REPO_ROOT)) {
      const src = readFileSync(file, 'utf8');
      for (const m of src.matchAll(/\b(?:spawnSync|spawn|execFileSync|execFile|execSync|exec)\(\s*(['"`])pandoc\b[^\n]*/g)) {
        starts.push({ file: relative(REPO_ROOT, file).split(sep).join('/'), call: m[0] });
      }
    }
    assert.equal(starts.length, 1, `exactly one line starts Pandoc; found ${starts.length}:\n${starts.map((s) => `  ${s.file}: ${s.call}`).join('\n')}`);
    assert.equal(starts[0].file, 'packages/cli/src/pandoc-import.js', `the one start is in pandoc-import.js (got ${starts[0].file})`);
    assert.match(starts[0].call, /\[\s*'\+RTS',\s*`-M\$\{/, `the one start passes +RTS -M<memory> first: ${starts[0].call}`);
    const src = readFileSync(join(REPO_ROOT, starts[0].file), 'utf8');
    const start = src.slice(src.indexOf('function startPandoc('), src.indexOf('\n}\n', src.indexOf('function startPandoc(')));
    assert.ok(start.includes('timeout: limits.seconds * 1000') && start.includes("killSignal: 'SIGKILL'"), `the one start passes the time limit and SIGKILL:\n${start}`);
  });

  check('the one place refuses a limit that would leave Pandoc unbounded', false, () => {
    const input = join(INPUTS, 'unreadable.tex');
    for (const limits of [{ seconds: 0, memory: '2g' }, { seconds: null, memory: '2g' }, { seconds: '', memory: '2g' }, { memory: '2g' },
      { seconds: 1.5, memory: '2g' }, { seconds: 120, memory: '' }, { seconds: 120, memory: 'undefined' }, { seconds: 120 },
      { seconds: 86401, memory: '2g' }, { seconds: 2 ** 53, memory: '2g' }]) {   // #932: longer than a day (main's call took both)
      // A TypeError, before any start: not a tree, not PandocMissingError, not PandocError.
      assert.throws(() => pandocImport.runPandoc(input, 'latex', { limits }), TypeError, `runPandoc refuses ${JSON.stringify(limits)}`);
      assert.throws(() => pandocImport.pandocVersion(limits), TypeError, `pandocVersion refuses ${JSON.stringify(limits)}`);
    }
  });

  // Writing (#536): the same call turned round — Pandoc's tree on stdin, a writer, the folder the
  // output goes to, the same limits and the same handling of what Pandoc says.
  const TREE = { 'pandoc-api-version': [1, 23, 1], meta: {}, blocks: [
    { t: 'Header', c: [1, ['sec:one', [], []], [{ t: 'Str', c: 'One' }]] },
    { t: 'Para', c: [{ t: 'Str', c: 'Alpha' }, { t: 'Space' }, { t: 'Str', c: 'bravo.' }] },
  ] };
  check('the write refuses a limit that would leave Pandoc unbounded', false, () => {
    assert.equal(typeof pandocImport.writePandoc, 'function', 'the call has a writer, writePandoc');
    for (const limits of [{ seconds: 0, memory: '2g' }, { memory: '2g' }, { seconds: 120, memory: '' }]) {
      assert.throws(() => pandocImport.writePandoc(TREE, 'markdown', { limits, label: 'out.qmd' }), TypeError, `writePandoc refuses ${JSON.stringify(limits)}`);
    }
  });

  check('a tree is written by Pandoc\'s writer, in the folder given, its warnings handed out', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-write-'));
    try {
      const said = [];
      const md = pandocImport.writePandoc(TREE, 'markdown', { cwd: dir, label: 'out.qmd', onMessage: (m) => said.push(m) });
      assert.equal(md, '# One {#sec:one}\n\nAlpha bravo.\n', `the Markdown writer's text: ${JSON.stringify(md)}`);
      // A file the options name is read from the folder given, as a read reads from the input's folder.
      writeFileSync(join(dir, 'head.tex'), '% a header of the probe\n');
      const tex = pandocImport.writePandoc(TREE, 'latex', { cwd: dir, label: 'out.tex', options: ['-s', '-H', 'head.tex'] });
      assert.ok(tex.includes('% a header of the probe') && tex.includes('\\section{One}\\label{sec:one}'), 'the LaTeX writer, with a file named relative to the folder given');
      // A warning Pandoc gives while writing reaches the sink: a citation it cannot resolve.
      const cited = { ...TREE, blocks: [{ t: 'Para', c: [{ t: 'Cite', c: [[{ citationId: 'nobody', citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 }], [{ t: 'Str', c: '@nobody' }]] }] }] };
      pandocImport.writePandoc(cited, 'latex', { cwd: dir, label: 'out.tex', options: ['--citeproc'], onMessage: (m) => said.push(m) });
      assert.ok(said.some((m) => /nobody/.test(m.text)), `Pandoc's warning reaches the sink: ${JSON.stringify(said)}`);
      return `Pandoc ${version}`;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a tree Pandoc refuses: one line naming the output, Pandoc\'s reason in it', true, () => {
    let error = null;
    try { pandocImport.writePandoc({ meta: {}, blocks: [] }, 'markdown', { label: 'out.qmd' }); } catch (e) { error = e; }
    assert.ok(error instanceof pandocImport.PandocError && error.ending === 'stopped', `a PandocError that stopped: ${error}`);
    assert.ok(error.message.startsWith('Pandoc could not write out.qmd: '), `names the output: ${error.message}`);
    assert.ok(!error.message.includes('\n'), `one line: ${error.message}`);
  });

  check('a bad limit is refused with one line', false, () => {
    const time = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-time', '2x']);
    assert.equal(time.code, 1);
    assert.deepEqual(time.lines, ['enscribe: --pandoc-time takes a whole number of seconds from 1 to 86400 (got 2x)']);
    // #932: the flag is read with the call's own check, so a value it takes is one the call takes. A day
    // and one second is too long; 9007199254740993 (16 digits, above 2**53) Node would hold as another
    // number; these 21 and 22 digits it writes as 1e+21, which the call refused as a fault inside Enscribe.
    for (const v of ['86401', '9007199254740993', '999999999999999999999', '1000000000000000000000']) {
      const big = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-time', v]);
      assert.equal(big.code, 1, `--pandoc-time ${v}: the command stops`);
      assert.deepEqual(big.lines, [`enscribe: --pandoc-time takes a whole number of seconds from 1 to 86400 (got ${v})`],
        `--pandoc-time ${v}: one line, and no fault`);
    }
    const joined = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-time=86401']);
    assert.deepEqual(joined.lines, ['enscribe: --pandoc-time takes a whole number of seconds from 1 to 86400 (got 86401)'],
      '--pandoc-time=86401: the same line');
    // The top of the range is taken: by the one check, and by the flag. With Pandoc, the run goes on to
    // Pandoc's own complaint about the file; without it, to the line that Pandoc is missing. Neither is
    // the flag's line or a fault.
    for (const v of [1, 86400, '1', '86400']) assert.ok(pandocImport.isTimeLimit(v), `isTimeLimit takes ${JSON.stringify(v)}`);
    for (const v of [0, 86401, 2 ** 53, 1e21, '0', '86401', '0120', '1.5']) assert.ok(!pandocImport.isTimeLimit(v), `isTimeLimit refuses ${JSON.stringify(v)}`);
    const day = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-time', '86400']);
    assert.ok(!day.lines.some((l) => /--pandoc-time takes|fault inside Enscribe/.test(l)), `--pandoc-time 86400 is taken: ${JSON.stringify(day.lines)}`);
    const memory = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-memory', '4GB']);
    assert.equal(memory.code, 1);
    assert.deepEqual(memory.lines, ['enscribe: --pandoc-memory takes a size such as 512m or 4g (got 4GB)']);
    const none = invoke(['import', join(INPUTS, 'unreadable.tex'), '--pandoc-time']);
    assert.deepEqual(none.lines, ['enscribe: --pandoc-time needs a number of seconds']);
  });

  check('a looping input ends inside its memory limit, with one line', true, () => {
    const input = join(INPUTS, 'endless-macro.tex');
    const r = invoke(['import', input, '--emd', '--pandoc-memory', '64m', '--pandoc-time', '20']);
    const how = endedInsideLimits(r, input, memoryLine(input, '64m'));
    assert.ok(r.secs < 20, `ends before the time limit (took ${r.secs} s)`);
    return `Pandoc ${version}: ${how}, ${r.secs.toFixed(1)} s`;
  });

  check('an input that loops slowly ends at its time limit, with one line', true, () => {
    const input = join(INPUTS, 'endless-macro-slow.tex');
    const r = invoke(['import', input, '--emd', '--pandoc-time', '2', '--pandoc-memory', '256m']);
    const how = endedInsideLimits(r, input, timeLine(input, '2'));
    assert.ok(r.secs < 10, `ends soon after the 2 s limit (took ${r.secs} s)`);
    return `Pandoc ${version}: ${how}, ${r.secs.toFixed(1)} s`;
  });

  check('a document Pandoc cannot read: one line, its reason once', true, () => {
    const input = join(INPUTS, 'unreadable.tex');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.code, 1, `exits 1 (got ${r.code})`);
    assert.equal(r.lines.length, 1, `exactly one line on stderr (got ${r.lines.length}):\n${r.err}`);
    const [line] = r.lines;
    assert.ok(line.startsWith(stoppedPrefix(input)), `names the input: ${line}`);
    assert.ok(line.endsWith(STOPPED_TAIL), `says what the author can do: ${line}`);
    assert.match(line, /\(line 3, column \d+\)/, `carries Pandoc's line and column: ${line}`);
    assert.ok(!line.includes('^') && !line.includes('Command failed'), `no caret, no Node wrapper: ${line}`);
  });

  check('an error at a blank line keeps Pandoc\'s reason', true, () => {
    const input = join(INPUTS, 'unreadable-at-blank.tex');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.lines.length, 1, `exactly one line on stderr (got ${r.lines.length}):\n${r.err}`);
    const [line] = r.lines;
    assert.ok(line.startsWith(stoppedPrefix(input)) && line.endsWith(STOPPED_TAIL), `Pandoc's stop: ${line}`);
    assert.match(line, /\(line 4, column 1\): \S/, `the reason follows the line and column: ${line}`);
  });

  check('\\input resolves against the input\'s folder', true, () => {
    const input = join(INPUTS, 'include', 'main.tex');
    assert.notEqual(process.cwd(), dirname(input), 'this test runs from another folder than the input\'s');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    assert.equal(r.err, '', `nothing on stderr:\n${r.err}`);
    assert.ok(r.out.includes('Opening') && r.out.includes('A line of opening text.'), `the included section is in the output:\n${r.out}`);
  });

  check('a custom reader named by a relative path is read from the caller\'s folder', true, () => {
    const reader = relative(process.cwd(), join(INPUTS, 'reader', 'lines-reader.lua'));
    const input = join(INPUTS, 'reader', 'text', 'two-lines.txt');
    assert.ok(!isAbsolute(reader) && !existsSync(join(dirname(input), reader)), `the reader's path means nothing from the input's folder: ${reader}`);
    const r = invoke(['import', input, '--emd', '--from', reader]);
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    // Pandoc's Markdown reader would make the two lines one paragraph; this reader makes each its own.
    assert.match(r.out, /first line\n\nsecond line/, `the custom reader read the input, two paragraphs:\n${r.out}`);
  });

  check('a custom reader is read through a symlinked input folder, and named by the path Pandoc opened', true, () => {
    const reader = relative(process.cwd(), join(INPUTS, 'reader', 'warn-then-read.lua'));
    const named = (r) => r.lines.filter((l) => /^\s*warning\s/.test(l)).map((w) => /Scripting warning at (\S+) line/.exec(w)?.[1]);
    const r = invoke(['import', join(INPUTS, 'reader', 'text', 'two-lines.txt'), '--emd', '--from', reader]);
    assert.equal(r.code, 0, `exits 0:\n${r.err}`);
    assert.deepEqual([...new Set(named(r))], ['../warn-then-read.lua'], `the reader as Pandoc's words name it:\n${r.err}`);
    // Through a symlinked folder: the path is computed between real folders, so Pandoc, which runs in
    // the folder's real path, still finds the reader.
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pandoc-call-'));
    try {
      symlinkSync(join(INPUTS, 'reader', 'text'), join(dir, 'linked'));
      const viaLink = invoke(['import', join(dir, 'linked', 'two-lines.txt'), '--emd', '--from', reader]);
      assert.equal(viaLink.code, 0, `through a symlinked folder, exits 0:\n${viaLink.err}`);
      assert.deepEqual([...new Set(named(viaLink))], ['../warn-then-read.lua'], `the same name:\n${viaLink.err}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a custom reader is read wherever the input is and wherever Pandoc finds it', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pandoc-call-'));
    const savedHome = process.env.HOME, savedData = process.env.XDG_DATA_HOME;
    try {
      // An input outside the reader's folders: the path Pandoc is given climbs to the top and back down.
      copyFileSync(join(INPUTS, 'reader', 'text', 'two-lines.txt'), join(dir, 'doc.txt'));
      const typed = relative(process.cwd(), join(INPUTS, 'reader', 'warn-then-read.lua'));
      const page = join(dir, 'page.html');
      const r = invoke(['import', join(dir, 'doc.txt'), '--from', typed, '-o', page]);
      assert.equal(r.code, 0, `exits 0:\n${r.err}`);
      assert.match(readFileSync(page, 'utf8'), /<p>first line<\/p>\s*<p>second line<\/p>/, 'the reader read the input into the page');
      // A reader Pandoc finds in its data folder (custom/), named by a bare name.
      mkdirSync(join(dir, 'data', 'pandoc', 'custom'), { recursive: true });
      copyFileSync(join(INPUTS, 'reader', 'warn-then-read.lua'), join(dir, 'data', 'pandoc', 'custom', 'installed-reader.lua'));
      process.env.HOME = dir;
      process.env.XDG_DATA_HOME = join(dir, 'data');
      const d = invoke(['import', join(dir, 'doc.txt'), '--emd', '--from', 'installed-reader.lua']);
      assert.equal(d.code, 0, `the data folder's reader is read:\n${d.err}`);
      assert.match(d.out, /first line\n\nsecond line/, `two paragraphs:\n${d.out}`);
    } finally {
      if (savedHome === undefined) delete process.env.HOME; else process.env.HOME = savedHome;
      if (savedData === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = savedData;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a custom reader that is a symlink keeps the name it was given', true, () => {
    // Pandoc's rule reads the `.lua` of the name; a link named `x.lua` to a file without it still names a reader.
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pandoc-call-'));
    try {
      copyFileSync(join(INPUTS, 'reader', 'lines-reader.lua'), join(dir, 'reader-without-suffix'));
      symlinkSync(join(dir, 'reader-without-suffix'), join(dir, 'linked-reader.lua'));
      const r = invoke(['import', join(INPUTS, 'reader', 'text', 'two-lines.txt'), '--emd', '--from', relative(process.cwd(), join(dir, 'linked-reader.lua'))]);
      assert.equal(r.code, 0, `exits 0:\n${r.err}`);
      assert.match(r.out, /first line\n\nsecond line/, `the reader read the input:\n${r.out}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /** Import a reStructuredText file that reads in some files that are not there: a format read by Pandoc's own table, which reads no log. */
  const importRst = (...missing) => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-rst-'));
    try {
      writeFileSync(join(dir, 'main.rst'), `Before the part.\n\n${missing.map((name) => `.. include:: ${name}\n\n`).join('')}After the part.\n`);
      return invoke(['import', join(dir, 'main.rst'), '--emd']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  // Read by Pandoc's own table: the LaTeX table reads Pandoc's log, and says a missing file in its own words (the case after the next).
  check('Pandoc\'s warning is in the run\'s report and its summary', true, () => {
    const r = importRst('missing-part.tex');
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    assert.ok(r.out.includes('Before the part.') && r.out.includes('After the part.'), 'the rest of the document is written');
    assert.ok(!r.err.includes('[WARNING]'), `Pandoc's raw stderr does not reach the terminal:\n${r.err}`);
    assert.equal(r.err.split('Could not load include file missing-part.tex').length - 1, 1, `the warning is reported once:\n${r.err}`);
    assert.match(r.err, /pandoc-warning\s+pandoc-import/, `under its rule id, as the reporter prints it:\n${r.err}`);
    assert.match(r.err, /1 × pandoc-import:pandoc-warning/, `and counted in the summary:\n${r.err}`);
  });

  // The LaTeX table takes Pandoc's entry for a missing file from its log: one line in its own words,
  // with the line that reads the file in, and Pandoc's own words are not said too.
  check('a missing file in a LaTeX file is said once, in the LaTeX table\'s words', true, () => {
    const input = join(INPUTS, 'warning', 'main.tex');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    const message = INTERCHANGE.latex.import.find((x) => x.id === 'latex-file-missing').message.replace(/\.$/, '');
    assert.ok(r.err.includes(`${message}: \`missing-part.tex\` (line 5).`), `the row's line, with the file and its line:\n${r.err}`);
    assert.ok(!r.err.includes('Could not load include file'), `and not Pandoc's words too:\n${r.err}`);
    assert.match(r.err, /1 × pandoc-import:noted/, `counted as the import's own account:\n${r.err}`);
  });

  // The pictures a file holds inside it (#677; interchange.md, "The call to Pandoc", "Paths an import writes"): the import
  // writes each beside its output, into `<output>-media/`, under its bytes' name, and says so in one line, as the render
  // says what it copied. By the one list of readers whose file holds its pictures inside: Word, OpenDocument, EPUB, RTF and
  // a notebook (what its cells printed and what is attached to them). Every input is my own: the office files and the
  // notebook and RTF file hold the PNG of the office fixtures; two.docx holds two PNGs of mine (Pandoc 3.10 wrote it from
  // three lines of Markdown).
  const sha1 = (bytes) => createHash('sha1').update(bytes).digest('hex');
  const wrote = (n, from, folder) => (n === 1 ? `Wrote the picture from ${from} into ${folder}/.` : `Wrote the ${n} pictures from ${from} into ${folder}/.`);
  /** The files of a folder, each with its name and whether that name is its bytes' (`<sha1>.<ext>`). */
  const pictures = (folder) => (existsSync(folder) ? readdirSync(folder).sort().map((f) => ({ f, named: f.startsWith(`${sha1(readFileSync(join(folder, f)))}.`) })) : []);
  check('the pictures a file holds inside are written beside the output, under their bytes\' names, by every reader that holds them', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    try {
      const office = join(__dirname, 'fixtures', 'import-readback', 'office');
      const cases = [
        ['heron.docx', join(office, 'heron.docx'), [], 1],
        ['heron.odt', join(office, 'heron.odt'), [], 1],
        ['heron.epub', join(office, 'heron.epub'), [], 1],
        ['heron.rtf', join(INPUTS, 'pictures', 'heron.rtf'), [], 1],
        // Its attachment and what its cell printed are the same PNG: one file, as the same picture is one file.
        ['heron.ipynb', join(INPUTS, 'pictures', 'heron.ipynb'), [], 1],
        ['report.bin', join(office, 'heron.docx'), ['--from', 'docx'], 1],
      ];
      for (const [name, from, flags, n] of cases) {
        const at = join(dir, name.replace('.', '-'));
        mkdirSync(join(at, 'in'), { recursive: true });
        mkdirSync(join(at, 'out'));
        copyFileSync(from, join(at, 'in', name));
        const r = invoke(['import', join(at, 'in', name), '--emd', '-o', join(at, 'out', 'paper.emd'), ...flags]);
        assert.equal(r.code, 0, `${name}: exits 0; stderr:\n${r.err}`);
        const files = pictures(join(at, 'out', 'paper-media'));
        assert.equal(files.length, n, `${name}: ${n} picture(s) in paper-media/: ${JSON.stringify(files)}`);
        assert.ok(files.every((x) => x.named), `${name}: each named by its bytes: ${JSON.stringify(files)}`);
        const emd = readFileSync(join(at, 'out', 'paper.emd'), 'utf8');
        for (const { f } of files) assert.ok(emd.includes(`paper-media/${f}`), `${name}: the .emd names paper-media/${f}:\n${emd}`);
        assert.ok(!/media\/rId|Pictures\/|media\/file|attachment:|[^-]heron\.png/.test(emd), `${name}: no picture is named by its path in the file:\n${emd}`);
        assert.ok(!r.err.includes('was not brought over') && !r.err.includes('The picture `'), `${name}: no picture is said to be missing:\n${r.err}`);
        assert.equal(r.out.trim(), wrote(n, name, 'paper-media'), `${name}: one line says what it wrote, where the render says what it copied:\n${r.out}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a page made by import, and an import to standard output, name the pictures they write beside them', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    const here = process.cwd();
    try {
      mkdirSync(join(dir, 'in'));
      mkdirSync(join(dir, 'site'));
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      const page = invoke(['import', join(dir, 'in', 'two.docx'), '-o', join(dir, 'site', 'page.html')]);
      assert.equal(page.code, 0, `the page: exits 0; stderr:\n${page.err}`);
      const shown = pictures(join(dir, 'site', 'page-media'));
      assert.equal(shown.length, 2, `the page: two pictures in page-media/: ${JSON.stringify(shown)}`);
      const html = readFileSync(join(dir, 'site', 'page.html'), 'utf8');
      for (const { f } of shown) assert.ok(html.includes(`src="page-media/${f}"`), `the page shows page-media/${f}`);
      assert.equal(page.out.trim(), wrote(2, 'two.docx', 'page-media'), `the page: its line:\n${page.out}`);
      // To standard output: the folder is named after the source, in the current folder; the line goes to standard error.
      mkdirSync(join(dir, 'here'));
      process.chdir(join(dir, 'here'));
      const piped = invoke(['import', join(dir, 'in', 'two.docx'), '--emd']);
      process.chdir(here);
      assert.equal(piped.code, 0, `standard output: exits 0; stderr:\n${piped.err}`);
      const files = pictures(join(dir, 'here', 'two-media'));
      assert.equal(files.length, 2, `standard output: two pictures in two-media/ in the current folder: ${JSON.stringify(files)}`);
      for (const { f } of files) assert.ok(piped.out.includes(`two-media/${f}`), `standard output names two-media/${f}`);
      assert.ok(!piped.out.includes('Wrote the') && piped.err.includes(wrote(2, 'two.docx', 'two-media')), `standard output: the line is on standard error, not in the document:\n${piped.err}`);
    } finally {
      process.chdir(here);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a picture whose name holds other bytes stops the import before anything is written', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    try {
      mkdirSync(join(dir, 'in'));
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      // The names the import gives the two pictures, in the document's order.
      mkdirSync(join(dir, 'a'));
      const first = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'a', 'a.emd')]);
      assert.equal(first.code, 0, `the first run: exits 0; stderr:\n${first.err}`);
      const named = [...readFileSync(join(dir, 'a', 'a.emd'), 'utf8').matchAll(/a-media\/([0-9a-f]{40}\.png)/g)].map((m) => m[1]);
      assert.equal(named.length, 2, `two pictures named: ${JSON.stringify(named)}`);
      // The second collides, after a first that does not.
      mkdirSync(join(dir, 'b', 'b-media'), { recursive: true });
      writeFileSync(join(dir, 'b', 'b-media', named[1]), 'other bytes');
      const r = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'b', 'b.emd')]);
      assert.equal(r.code, 1, `exits 1; stderr:\n${r.err}`);
      const line = r.lines.filter((l) => l.startsWith('enscribe: '));
      assert.equal(line.length, 1, `one line:\n${r.err}`);
      assert.ok(line[0].includes(join('b-media', named[1])) && /another picture/.test(line[0]), `naming the file:\n${line[0]}`);
      assert.deepEqual(readdirSync(join(dir, 'b')).sort(), ['b-media'], 'no output file');
      assert.deepEqual(readdirSync(join(dir, 'b', 'b-media')), [named[1]], 'the first picture is not written, and the other file is left as it was');
      assert.equal(readFileSync(join(dir, 'b', 'b-media', named[1]), 'utf8'), 'other bytes');
      // A file of the name that holds those bytes is left, and the import goes on.
      const again = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'a', 'a.emd')]);
      assert.equal(again.code, 0, `the same pictures again: exits 0; stderr:\n${again.err}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a folder or a file in the way stops the import with one line, before anything is written; a link as -o is standard output; --quiet hides the line', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    const here = process.cwd();
    try {
      mkdirSync(join(dir, 'in'));
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      const noStack = (r) => !/^\s+at /m.test(r.err);
      // A file where the folder goes.
      mkdirSync(join(dir, 'c'));
      writeFileSync(join(dir, 'c', 'c-media'), 'a file, not a folder');
      const blocked = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'c', 'c.emd')]);
      assert.equal(blocked.code, 1, `a file where the folder goes: exits 1; stderr:\n${blocked.err}`);
      assert.deepEqual(readdirSync(join(dir, 'c')), ['c-media'], `a file where the folder goes: no output:\n${blocked.err}`);
      assert.ok(noStack(blocked) && blocked.lines.filter((l) => l.startsWith('enscribe: ')).length === 1 && blocked.err.includes(join('c', 'c-media')), `one line naming it:\n${blocked.err}`);
      // A folder of a picture's name.
      mkdirSync(join(dir, 'a'));
      invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'a', 'a.emd')]);
      const [name] = readdirSync(join(dir, 'a', 'a-media')).sort();
      mkdirSync(join(dir, 'd', 'd-media', name), { recursive: true });
      const folder = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'd', 'd.emd')]);
      assert.equal(folder.code, 1, `a folder of a picture's name: exits 1; stderr:\n${folder.err}`);
      assert.ok(noStack(folder) && folder.lines.filter((l) => l.startsWith('enscribe: ')).length === 1, `one line, no stack:\n${folder.err}`);
      assert.deepEqual([readdirSync(join(dir, 'd')), readdirSync(join(dir, 'd', 'd-media'))], [['d-media'], [name]], 'no output, nothing written');
      // -o naming a link is standard output, as for the render: the pictures in the current folder, named after the source.
      mkdirSync(join(dir, 'e'));
      writeFileSync(join(dir, 'e', 'real.emd'), '');
      symlinkSync(join(dir, 'e', 'real.emd'), join(dir, 'e', 'link.emd'));
      mkdirSync(join(dir, 'cwd'));
      process.chdir(join(dir, 'cwd'));
      const linked = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'e', 'link.emd')]);
      const page = invoke(['import', join(dir, 'in', 'two.docx')]);
      const quiet = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'a', 'a.emd'), '--quiet']);
      process.chdir(here);
      assert.equal(linked.code, 0, `a link as -o: exits 0; stderr:\n${linked.err}`);
      assert.equal(readdirSync(join(dir, 'cwd', 'two-media')).length, 2, 'a link as -o: the pictures in the current folder, named after the source');
      assert.ok(readFileSync(join(dir, 'e', 'real.emd'), 'utf8').includes('two-media/') && !existsSync(join(dir, 'e', 'link-media')), 'and named from there');
      assert.ok(!linked.out.includes('Wrote the') && linked.err.includes(wrote(2, 'two.docx', 'two-media')), `the line on standard error:\n${linked.err}`);
      // A page to standard output names them from the current folder.
      assert.equal(page.code, 0, `a page to standard output: exits 0; stderr:\n${page.err}`);
      assert.equal((page.out.match(/src="two-media\/[0-9a-f]{40}\.png"/g) ?? []).length, 2, 'a page to standard output shows two-media/…');
      // --quiet: the line is not said.
      assert.ok(quiet.code === 0 && !quiet.out.includes('Wrote the') && !quiet.err.includes('Wrote the'), `--quiet hides the line:\n${quiet.out}${quiet.err}`);
    } finally {
      process.chdir(here);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a write that fails after the pictures are written takes them back, with the folder the run made', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    const here = process.cwd();
    try {
      mkdirSync(join(dir, 'in'));
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      // -o names a folder: it names no plain file, so the pictures go in the current folder, and the write of the output fails.
      mkdirSync(join(dir, 'out', 'p.emd'), { recursive: true });
      mkdirSync(join(dir, 'cwd'));
      process.chdir(join(dir, 'cwd'));
      const failed = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'out', 'p.emd')]);
      const left = readdirSync(join(dir, 'cwd'));
      // A folder already there is kept, and a picture already in it; only what this run wrote is taken back.
      mkdirSync(join(dir, 'cwd', 'two-media'));
      writeFileSync(join(dir, 'cwd', 'two-media', 'mine.txt'), 'kept');
      const again = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'out', 'p.emd')]);
      process.chdir(here);
      assert.equal(failed.code, 1, `a folder as -o: exits 1; stderr:\n${failed.err}`);
      assert.ok(!/^\s+at /m.test(failed.err) && failed.lines.filter((l) => l.startsWith('enscribe: ')).length === 1, `one line, no stack:\n${failed.err}`);
      assert.deepEqual(left, [], `no picture and no folder left:\n${failed.err}`);
      assert.ok(!failed.out.includes('Wrote the') && !failed.err.includes('Wrote the'), 'and nothing said written');
      assert.equal(again.code, 1, `again, with a folder there: exits 1; stderr:\n${again.err}`);
      assert.deepEqual(readdirSync(join(dir, 'cwd', 'two-media')), ['mine.txt'], 'the folder already there is kept, with what it held');
    } finally {
      process.chdir(here);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a link at a picture\'s name stops the import, and is kept', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    const here = process.cwd();
    try {
      mkdirSync(join(dir, 'in', 'figs'), { recursive: true });
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      // A link at a picture's name, pointing at nothing: the run does not write through it, and leaves it.
      mkdirSync(join(dir, 'a'));
      invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'a', 'a.emd')]);
      const [name] = readdirSync(join(dir, 'a', 'a-media')).sort();
      mkdirSync(join(dir, 'l', 'l-media'), { recursive: true });
      symlinkSync(join(dir, 'nowhere.png'), join(dir, 'l', 'l-media', name));
      const linked = invoke(['import', join(dir, 'in', 'two.docx'), '--emd', '-o', join(dir, 'l', 'l.emd')]);
      assert.equal(linked.code, 1, `a link at a picture's name: exits 1; stderr:\n${linked.err}`);
      assert.ok(!/^\s+at /m.test(linked.err) && linked.lines.filter((l) => l.startsWith('enscribe: ')).length === 1 && linked.err.includes(name), `one line naming it:\n${linked.err}`);
      assert.deepEqual([readdirSync(join(dir, 'l')), readdirSync(join(dir, 'l', 'l-media')), existsSync(join(dir, 'nowhere.png'))], [['l-media'], [name], false], 'the link kept, nothing written through it, no output');
    } finally {
      process.chdir(here);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // A page written into another folder takes the pictures it shows with it, as a rendered one does (#756).
  check('a page imported into another folder takes its pictures; beside its source, nothing is copied', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    try {
      mkdirSync(join(dir, 'in', 'figs'), { recursive: true });
      writeFileSync(join(dir, 'in', 'figs', 'a.png'), 'a picture');
      writeFileSync(join(dir, 'up.png'), 'outside');
      const input = join(dir, 'in', 'notes.md');
      writeFileSync(input, '# Notes\n\n![A picture.](figs/a.png)\n\n![Gone.](figs/gone.png)\n\n![Outside.](../up.png)\n');
      mkdirSync(join(dir, 'site'));
      const warned = [];
      const { warn } = console;
      console.warn = (m) => warned.push(m);
      let away;
      try { away = invoke(['import', input, '-o', join(dir, 'site', 'notes.html')]); } finally { console.warn = warn; }
      assert.equal(away.code, 0, away.err);
      assert.equal(readFileSync(join(dir, 'site', 'figs', 'a.png'), 'utf8'), 'a picture', 'the picture stands where the page looks for it');
      assert.equal(away.out, 'Copied the file the page shows beside it: figs/a.png.\n', 'and the run says so');
      assert.deepEqual(readdirSync(join(dir, 'site')).sort(), ['figs', 'notes.html']);
      assert.equal(away.err.split('figs/gone.png').length - 1, 1, `one that is not there is said once:\n${away.err}`);
      assert.deepEqual(warned, ['notes.md names ../up.png, which is outside its folder: it is not copied beside the page'], 'nor is one outside the folder copied, and it is said');
      // A name with a space, which the page writes as `my%20plot.png`, in a figure and in a line's link to its picture.
      writeFileSync(join(dir, 'in', 'figs', 'my plot.png'), 'a plot');
      writeFileSync(join(dir, 'in', 'space.md'), '# S\n\n![A plot.](<figs/my plot.png>)\n\nSee ![a plot](figs/my%20plot.png) and ![gone](figs/no.png) here.\n');
      const spaced = [];
      console.warn = (m) => spaced.push(m);
      let space;
      try { space = invoke(['import', join(dir, 'in', 'space.md'), '-o', join(dir, 'site', 'space.html')]); } finally { console.warn = warn; }
      assert.deepEqual([space.out, readFileSync(join(dir, 'site', 'figs', 'my plot.png'), 'utf8'), spaced], ['Copied the file the page shows beside it: figs/my plot.png.\n', 'a plot', []], space.err);
      assert.equal(space.err.split('figs/no.png').length - 1, 1, `a picture in a line that is not there is said once:\n${space.err}`);
      const quiet = invoke(['import', input, '-o', join(dir, 'site', 'q.html'), '--quiet']);
      assert.deepEqual([quiet.code, quiet.out], [0, ''], 'in silence with --quiet');
      const here = invoke(['import', input, '-o', join(dir, 'in', 'notes.html')]);
      assert.deepEqual([here.code, here.out, readdirSync(join(dir, 'in')).sort()], [0, '', ['figs', 'notes.html', 'notes.md', 'space.md']], 'beside its source: nothing is copied');
      const fragment = invoke(['import', input, '--fragment', '-o', join(dir, 'in', 'f.html')]);
      assert.deepEqual([fragment.code, fragment.out], [0, '']);
      // The pictures a Word file holds are written beside the page by the import itself, and are not missing.
      copyFileSync(join(INPUTS, 'pictures', 'two.docx'), join(dir, 'in', 'two.docx'));
      const word = invoke(['import', join(dir, 'in', 'two.docx'), '-o', join(dir, 'site', 'two.html')]);
      assert.ok(word.code === 0 && /^Wrote the 2 pictures from two\.docx into two-media\/\.\n$/.test(word.out) && !/not there|two-media\//.test(word.err), `${word.out}${word.err}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('-o naming a link is standard output for every path the .emd names', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    const here = process.cwd();
    try {
      mkdirSync(join(dir, 'in', 'figs'), { recursive: true });
      // -o naming a link two folders down, from a current folder one down: a picture the document names beside it is
      // named from the current folder, as for standard output, not from the link's folder.
      writeFileSync(join(dir, 'in', 'figs', 'a.png'), 'not really a picture');
      writeFileSync(join(dir, 'in', 'notes.md'), '# Notes\n\n![A picture.](figs/a.png)\n');
      mkdirSync(join(dir, 'e', 'deep'), { recursive: true });
      writeFileSync(join(dir, 'e', 'deep', 'real.emd'), '');
      symlinkSync(join(dir, 'e', 'deep', 'real.emd'), join(dir, 'e', 'deep', 'link.emd'));
      mkdirSync(join(dir, 'cwd'));
      process.chdir(join(dir, 'cwd'));
      const viaLink = invoke(['import', join(dir, 'in', 'notes.md'), '--emd', '-o', join(dir, 'e', 'deep', 'link.emd')]);
      process.chdir(here);
      assert.equal(viaLink.code, 0, `a link as -o: exits 0; stderr:\n${viaLink.err}`);
      const written = readFileSync(join(dir, 'e', 'deep', 'real.emd'), 'utf8');
      assert.ok(written.includes('../in/figs/a.png') && !written.includes('../../in/figs/a.png'), `named from the current folder:\n${written}`);
    } finally {
      process.chdir(here);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // What a Word file holds and Pandoc's reader of it leaves out without a word (#677, #706; interchange.md, "The Word
  // table"): said once each, by the Word table's rows. Every Word file here is written in this test, in Word's markup.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
  const MARKUP = 'Tracked changes are read as accepted, and comments are left out';
  const LINKED = 'A picture the Word file links to, and does not hold, is not brought over';
  const UNREAD = "A citation whose work cannot be read from the file (Word's own, Mendeley's, some of EndNote's) is not imported as a citation; its words are kept";
  const UNSHOWN = 'Browsers do not show pictures in the EMF, WMF, PDF, EPS and PS formats';
  /** Import a Word file made of a body (and its parts): the .emd, and each line of the account that begins with `start`. */
  const importWord = (body, parts, flags = []) => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-word-'));
    try {
      writeFileSync(join(dir, 'paper.docx'), wordFile(wordDocument(body, parts)));
      const r = invoke(['import', join(dir, 'paper.docx'), '--emd', '-o', join(dir, 'paper.emd'), ...flags]);
      assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
      const said = (start) => r.lines.map((l) => l.replace(/^\s*(?:\d+:\d+\S*\s+)?warning\s+pandoc-import:\s*/, '').replace(/\s+noted\s+pandoc-import\s*$/, '').trim()).filter((l) => l.startsWith(start));
      const page = invoke(['render', join(dir, 'paper.emd'), '--fragment']);
      return { emd: readFileSync(join(dir, 'paper.emd'), 'utf8'), said, err: r.err, page: page.out };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  check('a Word file: tracked changes are read as accepted and comments left out, said in one line with the count of each kind', true, () => {
    const r = importWord([
      paragraph(`${words('A heron waits ')}${inserted('very ')}${words('still ')}${deleted('and quiet ')}${words('here.')}`),
      // A paragraph whose mark was deleted joins the next; an inserted paragraph, its words and its mark, is one insertion.
      markChanged('del', words('First half')), paragraph(words(' and second half.')), markChanged('ins', inserted('A new paragraph.')),
      // Moved text: left out where it was, kept where it went.
      paragraph(`${words('From: ')}${deleted('x').replace(/w:del\b/g, 'w:moveFrom').replace(/w:delText/g, 'w:t')}`), paragraph(`${words('To: ')}${inserted('the otter.').replace(/w:ins\b/g, 'w:moveTo')}`),
      // Two insertions that touch are one. A comment on a range, and one that stands at a point.
      paragraph(`${words('Two ')}${inserted('touching ')}${inserted('insertions')}${words('.')}`),
      paragraph(`<w:commentRangeStart w:id="0"/>${words('Count these.')}<w:commentRangeEnd w:id="0"/>${commentAt(0)}${commentAt(1)}`),
    ].join(''), { links: { rC: { type: 'comments', target: 'comments.xml' } },
      parts: { 'comments.xml': { root: 'comments', xml: `<w:comment w:id="0" w:author="Rae Quist">${paragraph(words('Which count?'))}</w:comment><w:comment w:id="1" w:author="Rae Quist">${paragraph(words('A point.'))}</w:comment>` } } });
    assert.deepEqual(r.said(MARKUP), [`${MARKUP}: 4 insertions, 3 deletions, 2 comments.`], `one line, each kind counted:\n${r.err}`);
    for (const kept of ['A heron waits very still here.', 'First half and second half.', 'A new paragraph.', 'To: the otter.', 'Two touching insertions.', 'Count these.']) assert.ok(r.emd.includes(kept), `kept: ${kept}\n${r.emd}`);
    assert.ok(!/and quiet|Which count|A point/.test(r.emd), `left out:\n${r.emd}`);
    const one = importWord(paragraph(`${words('One ')}${inserted('word.')}`));
    assert.deepEqual(one.said(MARKUP), [`${MARKUP}: 1 insertion.`], `only the kinds there are, in the singular where one:\n${one.err}`);
    // Text moved, and nothing else changed; a comment that holds a table, of which Pandoc's second reading warns.
    const moved = importWord([paragraph(`${words('From: ')}${deleted('x').replace(/w:del\b/g, 'w:moveFrom').replace(/w:delText/g, 'w:t')}`), paragraph(`${words('To: ')}${inserted('the otter.').replace(/w:ins\b/g, 'w:moveTo')}${'<w:commentRangeStart w:id="0"/>'}${words(' So.')}<w:commentRangeEnd w:id="0"/>${commentAt(0)}`)].join(''),
      { links: { rC: { type: 'comments', target: 'comments.xml' } }, parts: { 'comments.xml': { root: 'comments', xml: `<w:comment w:id="0" w:author="Rae Quist">${paragraph(words('One.'))}<w:tbl><w:tr><w:tc>${paragraph(words('Two.'))}</w:tc></w:tr></w:tbl></w:comment>` } } });
    assert.deepEqual(moved.said(MARKUP), [`${MARKUP}: 1 insertion, 1 deletion, 1 comment.`], `moved text is one of each:\n${moved.err}`);
    assert.ok(!/Docx|retain/.test(moved.err), `the second reading's messages are not said:\n${moved.err}`);
    const none = importWord(paragraph(words('Plain words.')));
    assert.ok(!/pandoc-import/.test(none.err), `a file with none of these says nothing:\n${none.err}`);
  });

  check('a Word file: the pictures it links to and does not hold are said in one line, with their addresses, wherever they stand', true, () => {
    const image = (target, external = true) => ({ type: 'image', target, external });
    const r = importWord([
      paragraph(picture('r:embed="rId1"', 'Held.')), paragraph(picture('r:link="rId2"', 'By address.')), paragraph(picture('r:link="rId3"', 'By path.')),
      // Held and linked too (Word's Insert and Link): it is held. The same address again: one picture.
      paragraph(picture('r:embed="rId1" r:link="rId4"', 'Both.')), paragraph(picture('r:link="rId2"', 'Again.')),
      paragraph(oldPicture('r:id="rId5"')), paragraph(picture('r:embed="rId6"', 'Its path leads out of the file.')),
      paragraph(`${words('A note.')}<w:r><w:footnoteReference w:id="2"/></w:r>`), '<w:sectPr><w:headerReference w:type="default" r:id="rH"/></w:sectPr>',
    ].join(''), {
      links: { rId1: image('media/image1.png', false), rId2: image('https://example.org/a.png?w=1&h=2'), rId3: image('file:///C:\\Users\\Rae\\b.png'), rId4: image('https://example.org/held-too.png'),
        rId5: image('https://example.org/old.png'), rId6: image('../../up.png', false), rH: { type: 'header', target: 'header1.xml' }, rF: { type: 'footnotes', target: 'footnotes.xml' } },
      parts: { 'header1.xml': { root: 'hdr', xml: paragraph(picture('r:link="rId1"', 'Logo.')), links: { rId1: image('https://example.org/logo.png') } },
        'footnotes.xml': { root: 'footnotes', xml: `<w:footnote w:id="2">${paragraph(`${words('See ')}${picture('r:link="rId1"', 'Note.')}`)}</w:footnote>`, links: { rId1: image('https://example.org/note.png') } } },
      media: { 'word/media/image1.png': png } });
    const said = r.said(LINKED);
    assert.equal(said.length, 1, `one line:\n${r.err}`);
    for (const address of ['https://example.org/a.png?w=1&h=2', 'file:///C:\\Users\\Rae\\b.png', 'https://example.org/old.png', '../../up.png', 'https://example.org/logo.png', 'https://example.org/note.png']) assert.ok(said[0].includes(`\`${address}\``), `names ${address} as the file gives it: ${said[0]}`);
    assert.ok(said[0].endsWith('(6 in all).') && !said[0].includes('held-too') && !said[0].includes('image1'), `six, and no picture the file holds: ${said[0]}`);
    assert.equal((r.emd.match(/<fig /g) ?? []).length, 2, `the line adds no picture: the two held ones stand:\n${r.emd}`);
    // An address is said as it reads, its escapes read; one that begins with a backslash is no command. A picture the file
    // names from its root is held. One in deleted text, or where moved text was, is not in the document as it is read.
    const more = importWord([
      paragraph(picture('r:link="rId1"', 'On a share.')), paragraph(picture('r:link="rId2"', 'An apostrophe.')), paragraph(picture('r:embed="rId3"', 'From the root.')),
      paragraph(`${words('Kept.')}${deleted('x').replace(/<w:r>.*<\/w:r>/, picture('r:link="rId4"', 'Deleted.'))}`),
    ].join(''), { links: { rId1: image('\\\\server\\share\\a.png'), rId2: { ...image("https://example.org/O'Brien.png") }, rId3: image('/word/media/image1.png', false), rId4: image('https://example.org/deleted.png') }, media: { 'word/media/image1.png': png } });
    assert.deepEqual(more.said(LINKED), [`${LINKED}: \`\\\\server\\share\\a.png\`, \`https://example.org/O'Brien.png\` (2 in all).`], `as they read, and no other:\n${more.err}`);
  });

  const DRAWN = 'Drawings that cannot be read from the Word file are left out, with all they hold';
  check('a Word file: the drawings Pandoc leaves out are said in one line, each kind counted; one that comes across is not', true, () => {
    const box = (s) => paragraph(words(s));
    const held = (name) => ({ type: 'image', target: `media/${name}` });
    const links = { rId1: held('image1.png'), rId2: held('image2.png'), rId3: held('image3.png'), rId4: held('image4.svg'), rId5: { type: 'image', target: '/word/media/image1.png' } };
    const media = { ...Object.fromEntries([1, 2, 3].map((n) => [`word/media/image${n}.png`, Buffer.concat([png, Buffer.from([n])])])), 'word/media/image4.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>') };
    // What Pandoc reads: the usual text box, by the drawing Word adds for older versions; one in the older drawing; two in one paragraph;
    // a caption in one, whose number Pandoc takes out; a picture; a chart Word keeps a picture of. A text box the author deleted is not in the document.
    const read = importWord([paragraph(`${words('Before. ')}${textBox(box('In the box.'))}${words(' Between. ')}${textBox(box('In another.'))}`), paragraph(oldTextBox(box('In the old box.'))),
      paragraph(textBox(`<w:p><w:bookmarkStart w:id="9" w:name="_Ref1"/>${words('Figure ')}${field('SEQ Figure', '1')}<w:bookmarkEnd w:id="9"/>${words(': An otter.')}</w:p>`)),
      paragraph(picture('r:embed="rId1"', 'Held.')), paragraph(picturedChart('rId2')), paragraph(picturedTextBox(box('In its picture.'), 'rId2')),
      // A box placed as Word's cover pages place it, one drawing inside another; an SVG, which Pandoc reads and not its PNG; the same picture
      // again, by its path from the root; a group of one picture, whose second drawing names a copy; a box with no words.
      paragraph(placedTextBox(`${box('On the cover.')}${paragraph(commentAt(0))}`)), paragraph(svgPicture('rId1', 'rId4')), paragraph(picture('r:embed="rId5"', 'Again.')),
      paragraph(pictureGroup('rId1').replace('v:imagedata r:id="rId1"', 'v:imagedata r:id="rId3"')), paragraph(textBox('<w:p/>', 'oval')),
      // A drawing Word draws twice, in a text box it draws twice: a group of one picture, and a chart with its picture.
      paragraph(textBox(`${paragraph(pictureGroup('rId1'))}${paragraph(picturedChart('rId2'))}`)),
      // Deleted, with a deletion inside it.
      paragraph(`${words('Kept.')}${deleted('x').replace(/<w:r>.*<\/w:r>/, textBox(paragraph(`${words('Deleted.')}${deleted('Before.')}`)))}`)].join(''), { links, media });
    for (const kept of ['Before.', 'In the box.', 'Between.', 'In another.', 'In the old box.', 'An otter.', 'On the cover.', 'Kept.']) assert.ok(read.emd.includes(kept), `${kept} comes across:\n${read.emd}`);
    assert.ok(!read.said(DRAWN).length, `and nothing is said to be left out:\n${read.err}`);
    assert.deepEqual(read.said(MARKUP), [`${MARKUP}: 1 deletion, 1 comment.`], `what Word draws twice is read once:\n${read.err}`);
    // What it does not: a box in a group, an oval, a table's cell or a note; a chart of each kind and a diagram; of a group's pictures, all but the first.
    const lost = importWord([paragraph(`${words('Before. ')}${boxGroup(box('One.'), box('Two.'))}`), paragraph(textBox(box('In an oval.'), 'oval')), paragraph(textBox(box('In the box.'))),
      `<w:tbl><w:tr><w:tc>${paragraph(textBox(box('In a cell.')))}</w:tc></w:tr></w:tbl>`, paragraph(chart()), paragraph(newerChart()), paragraph(diagram()), paragraph(pictureGroup('rId1', 'rId2', 'rId3')), paragraph(picture('r:embed="rId2"', 'Shown elsewhere too.')),
      paragraph(`${words('A note.')}<w:r><w:footnoteReference w:id="2"/></w:r><w:r><w:endnoteReference w:id="2"/></w:r>`)].join(''), { links: { ...links, rF: { type: 'footnotes', target: 'footnotes.xml' }, rE: { type: 'endnotes', target: 'endnotes.xml' } }, media,
      parts: { 'footnotes.xml': { root: 'footnotes', xml: `<w:footnote w:id="2">${paragraph(textBox(box('In a note.')))}</w:footnote>` }, 'endnotes.xml': { root: 'endnotes', xml: `<w:endnote w:id="2">${paragraph(chart())}</w:endnote>` } } });
    assert.deepEqual(lost.said(DRAWN), [`${DRAWN}: 3 charts, 1 diagram, 2 pictures, 5 text boxes.`], `one line, each kind counted once:\n${lost.err}`);
    assert.ok(lost.emd.includes('In the box.') && !/One\.|Two\.|oval|In a cell|enscribe/.test(lost.emd), `the line adds nothing to the document:\n${lost.emd}`);
  });

  // Word's numbers on headings (#754): Pandoc gives none and logs none; one line says so where a heading shows one.
  const NUMBERS = 'The numbers Word gives the headings are not brought over.';
  check('a Word file: a number on a heading is said, by its style or its own; none where no heading shows one', true, () => {
    const heading = (style, numbering = '') => `<w:p><w:pPr><w:pStyle w:val="${style}"/>${numbering}</w:pPr>${words('Cooling')}</w:p>`;
    const LISTS = { 1: ['%1', '%1.%2', ''], 2: ['•'], 3: ['Chapter %1:'] };
    // Lists that change a level of their own (4, 5), whose format is none (6), with a level of no text before one with a number (7), and
    // whose levels a style holds (8).
    const own = (id, level) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id === 4 ? 10 : 20}"/><w:lvlOverride w:ilvl="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="${level}"/></w:lvl></w:lvlOverride></w:num>`;
    const more = ['<w:abstractNum w:abstractNumId="60"><w:lvl w:ilvl="0"><w:numFmt w:val="none"/><w:lvlText w:val="%1"/></w:lvl></w:abstractNum>', '<w:abstractNum w:abstractNumId="70"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl><w:lvl w:ilvl="1"><w:numFmt w:val="decimal"/><w:lvlText w:val="%2"/></w:lvl></w:abstractNum>',
      '<w:abstractNum w:abstractNumId="80"><w:numStyleLink w:val="ListStyle"/></w:abstractNum>', own(4, ''), own(5, '%1'), ...[6, 7, 8].map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="${id}0"/></w:num>`)].join('');
    const numbering = { root: 'numbering', xml: numberings(LISTS).xml + more };
    const said = (body, styles) => importWord(body, { links: { rNum: { type: 'numbering', target: 'numbering.xml' } }, parts: { 'numbering.xml': numbering },
      styles: [paragraphStyle('Heading1', 'heading 1', styles?.one), paragraphStyle('Heading2', 'heading 2', styles?.two), paragraphStyle('Heading3', 'heading 3', styles?.three), paragraphStyle('Mine', 'My Chapter', { basedOn: 'Heading1' }), paragraphStyle('Body', 'Body', styles?.body), paragraphStyle('ListStyle', 'List style', { numbering: numbered(1) }), paragraphStyle('Titel', 'Überschrift')].join('') }).said('The numbers Word');
    const byStyle = { one: { numbering: numbered(1) }, two: { numbering: numbered(1, 1) }, three: { numbering: numbered(1, 2) }, body: { numbering: numbered(1) } };
    // As Word numbers headings: in their styles; on the paragraph; a style based on a heading's; words before the number.
    for (const [what, body, styles] of [
      ['by its style', heading('Heading1'), byStyle], ['a second level', heading('Heading2'), byStyle], ['by hand', heading('Heading1', numbered(1, 0))],
      ['a style based on it', heading('Mine'), byStyle], ['words and a number', heading('Heading1', numbered(3))], ['two of them, one line', heading('Heading1') + heading('Heading2'), byStyle],
      ['a number the list gives', heading('Heading1', numbered(5))], ['a list whose levels are a style\'s', heading('Heading1', numbered(8))],
    ]) assert.deepEqual(said(body, styles), [NUMBERS], what);
    // No number shown: none given, turned off for the paragraph, a level with no text, a bullet, a paragraph that is no heading.
    for (const [what, body, styles] of [
      ['none', heading('Heading1')], ['turned off', heading('Heading1', numbered(0)), byStyle], ['a level with no text', heading('Heading3'), byStyle],
      ['a bullet', heading('Heading1', numbered(2))], ['a list item', `<w:p><w:pPr>${numbered(1)}</w:pPr>${words('An item.')}</w:p>`], ['a numbered body style, and a style no heading uses', heading('Body'), byStyle],
      // What a tracked change of formatting replaced: a paragraph that was a heading, and a heading that was numbered.
      ['was a heading', `<w:p><w:pPr><w:pPrChange w:id="1" w:author="Rae Quist"><w:pPr><w:pStyle w:val="Heading1"/>${numbered(1)}</w:pPr></w:pPrChange></w:pPr>${words('A paragraph.')}</w:p>`, byStyle],
      ['was numbered', `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:pPrChange w:id="1" w:author="Rae Quist"><w:pPr>${numbered(1)}</w:pPr></w:pPrChange></w:pPr>${words('Cooling')}</w:p>`],
      ['a list that takes its number away', heading('Heading1', numbered(4))], ['a format that is none', heading('Heading1', numbered(6))], ['a level with no text of its own', heading('Heading1', numbered(7))],
      ['only a space', `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>${words(' ')}</w:p>`, byStyle],
      ['deleted', `<w:p><w:pPr><w:pStyle w:val="Heading1"/><w:rPr><w:del w:id="1" w:author="Rae Quist"/></w:rPr></w:pPr>${deleted('Cooling')}</w:p>${paragraph(words('Kept.'))}`, byStyle],
    ]) assert.deepEqual(said(body, styles), [], what);
  });

  // A format named by hand is read as the file's ending would have it read (interchange.md, "Which table reads a file"; ruled 2026-12-15).
  check('--from names the format: a file gives what its ending gives, whatever its name; with extensions it keeps its table', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-from-'));
    try {
      const work = { id: 7, itemData: { id: 7, type: 'book', title: 'Cups', author: [{ family: 'Quist', given: 'Ada' }], issued: { 'date-parts': [[2020]] } } };
      const inputs = {
        'cups.docx': wordFile(wordDocument([paragraph(`${words('Small cups cool ')}${managerCitation([work], '(Quist, 2020)')}${inserted(' fast')}${words('.')}`), paragraph(chart())].join(''))),
        'cups.tex': '\\documentclass{article}\n\\newtheorem{lemma}{Lemma}\n\\begin{document}\n\\section{Cooling}\\label{cooling}\nCups \\vspace{1em} cool. % a comment\n\\begin{lemma}\\label{small} A small cup cools first. \\end{lemma}\nSee Lemma~\\ref{small} in Section~\\ref{cooling}.\n\\end{document}\n',
        'cups.qmd': '---\ntitle: Cups\n---\n\n## Cooling {#sec-cooling}\n\nSee @sec-cooling.\n\n```{r}\n#| label: fit\nlm(t ~ m)\n```\n',
        'cups.Rmd': '---\ntitle: Cups\n---\n\n## Cooling {#cooling}\n\nSee \\@ref(cooling).\n\n```{r fit}\nlm(t ~ m)\n```\n',
      };
      const run = (file, ...flags) => {
        const r = invoke(['import', join(dir, file), '--emd', ...flags]);
        assert.equal(r.code, 0, `${file} ${flags.join(' ')}: exits 0; stderr:\n${r.err}`);
        return { emd: r.out, said: r.lines.filter((l) => /pandoc-import/.test(l) && !/ × /.test(l)).map((l) => l.trim().replace(/ +/g, ' ')) };
      };
      for (const [file, names] of [['cups.docx', ['docx', 'word']], ['cups.tex', ['latex']], ['cups.qmd', ['quarto']], ['cups.Rmd', ['rmarkdown']]]) {
        writeFileSync(join(dir, file), inputs[file]);
        writeFileSync(join(dir, 'cups.txt'), inputs[file]);
        const plain = run(file);
        assert.ok(plain.said.length > 0, `${file}: its own table says something`);
        for (const name of names) {
          assert.deepEqual(run(file, '--from', name), plain, `${file} --from ${name}: what the file's ending gives`);
          assert.deepEqual(run('cups.txt', '--from', name), plain, `a .txt --from ${name}: the same`);
        }
      }
      // In capitals or not, as a file's ending is.
      for (const [file, name] of [['cups.docx', 'DOCX'], ['cups.tex', 'LaTeX'], ['cups.qmd', 'Quarto']]) assert.deepEqual(run(file, '--from', name), run(file), `${file} --from ${name}: what the file's ending gives`);
      // Read exactly as typed: no citation without `citations`; by the Word table still, which says the change and the chart.
      const styled = run('cups.docx', '--from', 'docx+styles');
      assert.deepEqual(run('cups.docx', '--from', 'DOCX+styles'), styled, 'in capitals too');
      assert.ok(styled.emd.includes('(Quist, 2020)') && !styled.emd.includes('<cite'), `docx+styles is read as typed:\n${styled.emd}`);
      assert.ok(styled.said.some((l) => l.includes(MARKUP)) && styled.said.some((l) => l.includes(DRAWN)), `and by the Word table:\n${styled.said.join('\n')}`);
      // A .qmd as plain Markdown, on purpose: a reference stays a citation, and the general table reads it.
      const plainly = run('cups.qmd', '--from', 'markdown');
      assert.ok(plainly.emd.includes('@sec-cooling>') && !plainly.emd.includes('<xref'), `--from markdown reads a .qmd as plain Markdown:\n${plainly.emd}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const BESIDE = "The words of a paragraph in a table's cell or a note are left out with the text box attached to it";
  check('a Word file: the words Pandoc leaves out with a text box, in a table\'s cell or a note, are named; words that stay are not', true, () => {
    const box = textBox(paragraph(words('Boxed.')));
    const cells = (...each) => `<w:tbl><w:tr>${each.map((x) => `<w:tc>${x}</w:tc>`).join('')}</w:tr></w:tbl>`;
    const note = (xml) => ({ links: { rF: { type: 'footnotes', target: 'footnotes.xml' } }, parts: { 'footnotes.xml': { root: 'footnotes', xml: `<w:footnote w:id="2">${xml}</w:footnote>` } } });
    const r = importWord([cells(
      // Its own words, before and after the box, as they stand: across a tab and a line's end, without what was deleted. A cell's other paragraph stays.
      `${paragraph(`${words('Cell & words')}<w:r><w:tab/></w:r>${words('here.')}${box}${deleted('Gone.')}${words(' And after.')}`)}${paragraph(words('A second paragraph.'))}`,
      // A text box with no words takes the paragraph's with it too; one in a paragraph of its own takes none.
      paragraph(`${words('Beside an empty box.')}${textBox('<w:p/>')}`), `${paragraph(words('Above its box.'))}${paragraph(box)}`),
      paragraph(`${words('A note.')}<w:r><w:footnoteReference w:id="2"/></w:r>`)].join(''), note(`${paragraph(words('First.'))}${paragraph(`${words('Noted.')}${oldTextBox(paragraph(words('Boxed.')))}`)}`));
    assert.deepEqual(r.said(BESIDE), [`${BESIDE}: \`Cell & words here. And after.\`, \`Beside an empty box.\`, \`Noted.\` (3 in all).`], `one line, naming the words of each:\n${r.err}`);
    for (const kept of ['A second paragraph.', 'Above its box.', 'First.']) assert.ok(r.emd.includes(kept), `${kept} stays:\n${r.emd}`);
    assert.ok(!/Cell & words|Noted\.|Beside an empty|enscribe/.test(r.emd), `the line adds nothing to the document:\n${r.emd}`);
    // A file whose one text box has no words in it: nothing is left out of the box, and the words beside it are.
    const empty = importWord(cells(paragraph(`${words('Alone.')}${textBox('<w:p/>')}`)));
    assert.deepEqual([empty.said(BESIDE), empty.said(DRAWN)], [[`${BESIDE}: \`Alone.\`.`], []], `an empty text box alone:\n${empty.err}`);
    // Whatever the words are: an equation's, an emoji, a line's end, a word that begins as a LaTeX command does; two paragraphs with the same words
    // are two; a box that holds a picture takes the words with it too. Marks with no words are none.
    const more = importWord(cells(paragraph(`${words('Rate')}<w:r><w:br/></w:r>${equation('k = 2')}${emoji('😀')}${box}`), paragraph(`${words('\\alpha is the rate.')}${box}`), paragraph(`${words('Yes.')}${box}`), paragraph(`${words('Yes.')}${box}`),
      paragraph(`${words('Beside a picture.')}${textBox(paragraph(picture('r:embed="rId1"', 'x')))}`), paragraph(`${words(' – ')}${box}`)), { links: { rId1: { type: 'image', target: 'media/image1.png' } }, media: { 'word/media/image1.png': png } });
    assert.deepEqual(more.said(BESIDE), [`${BESIDE}: \`Rate k = 2😀\`, \`\\alpha is the rate.\`, \`Yes.\`, \`Beside a picture.\` (5 in all).`], `the words as they stand, each paragraph counted:\n${more.err}`);
    // In the body, and beside an oval or a chart in a cell, the words come across: no line.
    const stays = importWord([paragraph(`${words('In the body.')}${box}${words('After it.')}`), cells(paragraph(`${words('Beside an oval.')}${textBox(paragraph(words('Boxed.')), 'oval')}`), paragraph(`${words('Beside a chart.')}${chart()}`))].join(''));
    for (const kept of ['In the body.', 'After it.', 'Beside an oval.', 'Beside a chart.']) assert.ok(stays.emd.includes(kept), `${kept} comes across:\n${stays.emd}`);
    assert.ok(!stays.said(BESIDE).length, `and no words are said to be lost:\n${stays.err}`);
  });

  const RUNNING = 'The words of a running header or footer are not brought over';
  check('a Word file: the words of a running header or footer are said; a page number alone is not', true, () => {
    const number = (name) => field(`${name} \\* MERGEFORMAT`, '3');
    const running = (...each) => {
      const parts = Object.fromEntries(each.map((xml, i) => [`${i % 2 ? 'footer' : 'header'}${i + 1}.xml`, { root: i % 2 ? 'ftr' : 'hdr', xml }]));
      const links = Object.fromEntries(Object.keys(parts).map((name, i) => [`rIdRun${i}`, { type: i % 2 ? 'footer' : 'header', target: name }]));
      return importWord(`${paragraph(words('Body.'))}<w:sectPr>${Object.keys(links).map((id, i) => `<w:${i % 2 ? 'footer' : 'header'}Reference w:type="default" r:id="${id}"/>`).join('')}</w:sectPr>`, { parts, links });
    };
    const tab = '<w:r><w:tab/></w:r>';
    const ofTotal = `${number('PAGE')}${words(' / ')}${number('NUMPAGES')}`;
    const r = running(paragraph(`${words('Cooling of small')}${words(' cups')}${tab}${number('PAGE')}`), paragraph(words('Draft – do not cite')), paragraph(`${words('Cooling of small cups')}${tab}${number('PAGE')}`),
      paragraph(placedTextBox(paragraph(words('In a box.')))), paragraph(`${words('Smith ')}${number('PAGE')}`),
      // Parts of one header stand apart: across a tab, a place on the line, a line's end, a paragraph. Words beside a total are said without it.
      `${paragraph(`${words('Quist & Otter')}<w:r><w:ptab w:relativeTo="margin" w:alignment="right"/></w:r>${words('Smith')}<w:r><w:noBreakHyphen/></w:r>${words('Jones')}`)}${paragraph(`${words('Confidential')}${tab}${ofTotal}`)}`,
      paragraph(words('小さな茶碗')), paragraph(words('2026-12-15')));
    assert.deepEqual(r.said(RUNNING), [`${RUNNING}: \`Cooling of small cups\`, \`Draft – do not cite\`, \`In a box.\`, \`Smith\`, \`Quist & Otter, Smith-Jones, Confidential\`, \`小さな茶碗\`, \`2026-12-15\` (7 in all).`], `the words of each, once:\n${r.err}`);
    assert.ok(!r.said(DRAWN).length, `a text box of a header is its words, said once:\n${r.err}`);
    const simple = `<w:fldSimple w:instr=" PAGE ">${words('iv')}</w:fldSimple>`;
    const quiet = running(paragraph(number('PAGE')), paragraph(`${words('– ')}${simple}${words('\u00a0–')}`), paragraph(`${words('Page ')}${number('PAGE')}${words(' of ')}${number('NUMPAGES')}`), paragraph(''),
      paragraph(ofTotal), paragraph(`${words('第')}${number('PAGE')}${words('页 共')}${number('SECTIONPAGES')}${words('页')}`));
    assert.ok(!quiet.err.includes('pandoc-import'), `a page number, a number out of a total, and an empty footer say nothing:\n${quiet.err}`);
  });

  check('a Word file: Word\'s store of building blocks is no part of the document', true, () => {
    const r = importWord(paragraph(words('Body.')), { links: { rG: { type: 'glossaryDocument', target: 'glossary/document.xml' } },
      parts: { 'glossary/document.xml': { root: 'glossaryDocument', xml: `<w:docParts>${paragraph(`${textBox(paragraph(words('A cover page.')))}${picture('r:link="rId1"', 'x')}`)}</w:docParts>`, links: { rId1: { type: 'image', target: 'https://example.org/a.png', external: true } } },
        'glossary/footer1.xml': { root: 'ftr', xml: paragraph(words('Type here')) } } });
    assert.ok(!r.err.includes('pandoc-import'), `nothing is said of it:\n${r.err}`);
  });

  check('a Word file: the citations a reference manager wrote print from the works they carry; the list it typed gives way to Enscribe\'s', true, () => {
    const work = (id, family, title, more) => ({ id, itemData: { id, type: 'article-journal', title, 'container-title': 'Journal of Herons', volume: '4', page: '1-9', author: [{ family, given: 'Ada' }], ...more } });
    const quist = work(7, 'Quist', 'Cooling of <i>small</i> cups', { issued: { 'date-parts': [['2020', 5]] } });
    const otter = work('yZ3cLd0B/AbCdE', 'Otter', 'Rivers & banks', { issued: { 'date-parts': [[2021]] } });
    const r = importWord([
      paragraph(`${words('One work ')}${managerCitation([quist], '(Quist, 2020)')}${words('.')}`),
      paragraph(`${words('Two ')}${managerCitation([{ ...quist, prefix: 'see ', locator: '12', label: 'page' }, otter], '(see Quist, 2020, p. 12; Otter, 2021)', '')}${words('.')}`),
      paragraph(words('Works cited'), 'Heading1'), paragraph(field('ADDIN ZOTERO_BIBL {"uncited":[]} CSL_BIBLIOGRAPHY', 'Quist, A. (2020). The list as typed.')),
    ].join(''));
    assert.ok(/<library csl-json>/.test(r.emd) && !r.emd.includes('The list as typed'), `the works are the document's library, and the typed list is left out:\n${r.emd}`);
    assert.ok(!r.err.includes('pandoc-import'), `nothing is lost, and nothing said:\n${r.err}`);
    const text = r.page.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<(?!\/?i>)[^>]*>/g, '').replace(/&(?:#38|amp);/g, '&');
    // Enscribe's citation style sorts the works of one citation by author, as its list.
    for (const printed of ['One work (Quist, 2020).', 'Two (Otter, 2021; see Quist, 2020, p. 12).', 'Works cited', 'Cooling of <i>small</i> cups', 'Rivers & banks', 'Journal of Herons']) assert.ok(text.replace(/\s+/g, ' ').includes(printed), `the page prints ${printed}:\n${text.trim().slice(-1200)}`);
    assert.ok(!/n\.d\.|\?\?/.test(text), `every work has its year, and no citation is missing:\n${text.trim().slice(-1200)}`);
  });

  check('a Word file: two works under one number are never taken for one: the citations keep their words, and the run says how many', true, () => {
    // Mendeley's older plugin numbers the works of each field afresh: ITEM-1 is another work in each.
    const work = (id, family, title) => ({ id, itemData: { id, type: 'book', title, author: [{ family, given: 'Ada' }], issued: { 'date-parts': [['2020']] } } });
    const body = (a, b) => [paragraph(`${words('First ')}${managerCitation([a], '(Quist, 2020)', '')}${words('.')}`), paragraph(`${words('Second ')}${managerCitation([b], '(Otter, 2020)', '')}${words('.')}`)].join('');
    const r = importWord(body(work('ITEM-1', 'Quist', 'Cups'), work('ITEM-1', 'Otter', 'Rivers')));
    assert.ok(r.emd.includes('First (Quist, 2020).') && r.emd.includes('Second (Otter, 2020).') && !/<cite|<library/.test(r.emd), `each keeps its own words:\n${r.emd}`);
    assert.deepEqual(r.said(UNREAD), [`${UNREAD} (2 times).`], `and the run says so:\n${r.err}`);
    // EndNote numbers the works of each library: a file two authors wrote can hold one number twice.
    const record = (n, name, title) => `<EndNote><Cite><RecNum>${n}</RecNum><record><rec-number>${n}</rec-number><ref-type name="Book">6</ref-type><contributors><authors><author>${name}, A</author></authors></contributors><titles><title>${title}</title></titles><dates><year>2020</year></dates></record></Cite></EndNote>`;
    const endnote = importWord([paragraph(`${words('First ')}${field(`ADDIN EN.CITE ${record(7, 'Quist', 'Cups')}`, '(Quist, 2020)')}`), paragraph(`${words('Second ')}${field(`ADDIN EN.CITE ${record(7, 'Otter', 'Rivers')}`, '(Otter, 2020)')}`)].join(''));
    assert.ok(endnote.emd.includes('First (Quist, 2020)') && endnote.emd.includes('Second (Otter, 2020)') && !/<cite|<library/.test(endnote.emd), `EndNote's too:\n${endnote.emd}`);
    assert.deepEqual(endnote.said(UNREAD), [`${UNREAD} (2 times).`], `and said:\n${endnote.err}`);
    // Read again without its citations, the file keeps the other extensions asked for; and a file read without them is not read again.
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-word-'));
    try {
      writeFileSync(join(dir, 'two.docx'), wordFile(wordDocument(`${body(work('ITEM-1', 'Quist', 'Cups'), work('ITEM-1', 'Otter', 'Rivers'))}<w:p/>${paragraph(words('Last.'))}`)));
      for (const reader of ['docx+citations+empty_paragraphs', 'docx+empty_paragraphs']) {
        const tree = pandocImport.runPandoc(join(dir, 'two.docx'), reader, { onMessage: () => {} });
        assert.ok(tree.blocks.some((b) => b.c?.length === 0) && !JSON.stringify(tree.blocks).includes('"Cite"'), `${reader}: the empty paragraph is there, and no citation`);
        assert.equal(tree.log.filter((e) => e.type === 'UnreadCitation').length, reader.includes('citations') ? 1 : 0, `${reader}: citations are said to be unread where they were asked for`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    const apart = importWord(body(work('ITEM-1', 'Quist', 'Cups'), work('ITEM-2', 'Otter', 'Rivers')));
    assert.ok((apart.emd.match(/<cite /g) ?? []).length === 2 && !apart.err.includes('pandoc-import'), `works under their own numbers are citations:\n${apart.emd}${apart.err}`);
  });

  check('a Word file: an EndNote citation is a citation, with its work', true, () => {
    const note = '<EndNote><Cite><Author>Quist</Author><Year>2020</Year><RecNum>7</RecNum><record><rec-number>7</rec-number><ref-type name="Journal Article">17</ref-type><contributors><authors><author>Quist, Ada</author></authors></contributors><titles><title>Cooling of cups</title><secondary-title>Journal of Tea</secondary-title></titles><volume>4</volume><dates><year>2020</year></dates></record></Cite></EndNote>';
    const r = importWord([paragraph(`${words('One ')}${field(`ADDIN EN.CITE ${note}`, '(Quist, 2020)')}${words('.')}`), paragraph(words('References'), 'Heading1'), paragraph(field('ADDIN EN.REFLIST', 'Quist, A. As typed.'))].join(''));
    const text = r.page.replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]*>/g, '');
    assert.ok(text.includes('(Quist, 2020)') && /Quist, A\. \(2020\)\. Cooling of cups\. Journal of Tea/.test(text) && !text.includes('As typed'), `the page prints it and its work:\n${text.trim().slice(-500)}`);
  });

  check('a Word file: a citation in a form Pandoc does not read keeps its words, and the run says how many', true, () => {
    const control = (properties, content) => `<w:sdt><w:sdtPr>${properties}</w:sdtPr><w:sdtContent>${content}</w:sdtContent></w:sdt>`;
    const r = importWord([
      paragraph(`${words('Word: ')}${control('<w:citation/>', field('CITATION Qui20 \\l 1033', '(Quist, 2020)'))}${words('.')}`),
      paragraph(`${words('Mendeley Cite: ')}${control('<w:tag w:val="MENDELEY_CITATION_v3_eyJ9"/>', words('(Otter, 2021)'))}${words('.')}`),
      // EndNote's longer form: the works are in the field's data, encoded, and the field only points to them.
      paragraph(`${words('EndNote: ')}${field('ADDIN EN.CITE', '').replace('<w:r><w:fldChar w:fldCharType="separate"/></w:r>', `${field('ADDIN EN.CITE.DATA', '').replace(/<w:r><w:fldChar w:fldCharType="separate"\/><\/w:r><w:r>.*?<\/w:r>/, '')}$&${words('(Reed, 2020)')}`)}${words('.')}`),
      // Word writes what newer Words draw twice, for older ones (`mc:Fallback`): the second is the first again.
      paragraph(`<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice Requires="wps"/><mc:Fallback>${field('CITATION Qui20', 'x')}</mc:Fallback></mc:AlternateContent>${words('Last.')}`),
    ].join(''));
    assert.deepEqual(r.said(UNREAD), [`${UNREAD} (3 times).`], `one line, counted:\n${r.err}`);
    assert.ok(r.emd.includes('EndNote: (Reed, 2020).') && r.emd.includes('Word: (Quist, 2020).') && r.emd.includes('Mendeley Cite: (Otter, 2021).'), `their words are kept:\n${r.emd}`);
  });

  check('a picture browsers do not show (EMF, WMF) is written, and named in one line, from a Word file and from any other', true, () => {
    const held = (target) => ({ type: 'image', target });
    const r = importWord([paragraph(picture('r:embed="rId1"', 'A chart.')), paragraph(picture('r:embed="rId2"', 'A photograph.')), paragraph(oldPicture('r:id="rId3"'))].join(''),
      { links: { rId1: held('media/image1.emf'), rId2: held('media/image2.png'), rId3: held('media/image3.WMF') }, media: { 'word/media/image1.emf': Buffer.from('an EMF'), 'word/media/image2.png': png, 'word/media/image3.WMF': Buffer.from('a WMF') } });
    const name = (bytes, ext) => `paper-media/${sha1(Buffer.from(bytes))}.${ext}`;
    assert.deepEqual(r.said(UNSHOWN), [`${UNSHOWN}: \`${name('an EMF', 'emf')}\`, \`${name('a WMF', 'wmf')}\` (2 in all). To show one, save it as SVG or PNG too, and name that file in its place.`], `one line, naming each as the output does:\n${r.err}`);
    assert.ok(r.emd.includes(name('an EMF', 'emf')), `the output names it, as any picture:\n${r.emd}`);
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-emf-'));
    try {
      writeFileSync(join(dir, 'chart.emf'), 'an EMF');
      writeFileSync(join(dir, 'sum.wmf'), 'a WMF');
      writeFileSync(join(dir, 'notes.md'), '# Notes\n\n![A chart.](chart.emf)\n\n![The same.](chart.emf)\n\nThe sum ![s](sum.wmf) is small.\n');
      const md = invoke(['import', join(dir, 'notes.md'), '--emd', '-o', join(dir, 'notes.emd')]);
      assert.ok(md.err.includes(`${UNSHOWN}: \`chart.emf\`, \`sum.wmf\` (2 in all).`), `those a Markdown file names, once each, one inside a sentence too:\n${md.err}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a Word file read again to ask about its text boxes keeps its pictures whole', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-word-'));
    try {
      writeFileSync(join(dir, 'paper.docx'), wordFile(wordDocument(`${paragraph(picture('r:embed="rId1"', 'Held.'))}${paragraph(`${words('Words.')}${textBox(paragraph(words('Boxed.')))}`)}`,
        { links: { rId1: { type: 'image', target: 'media/image1.png' } }, media: { 'word/media/image1.png': png } })));
      const tree = pandocImport.runPandoc(join(dir, 'paper.docx'), 'docx', { onMessage: () => {} });
      assert.deepEqual(tree.media.map((m) => [m.path, m.bytes.equals(png)]), [['media/image1.png', true]], 'the picture, with its own bytes');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a reader whose file holds no pictures inside gets no filter and gives no media', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pictures-'));
    try {
      writeFileSync(join(dir, 'notes.md'), '# Notes\n\n![A picture.](a.png)\n');
      const tree = pandocImport.runPandoc(join(dir, 'notes.md'), 'markdown', { onMessage: () => {} });
      assert.equal(tree.media, undefined, 'no media beside the tree');
      const held = pandocImport.runPandoc(join(INPUTS, 'pictures', 'two.docx'), 'docx', { onMessage: () => {} });
      assert.deepEqual(held.media.map((m) => m.path), ['media/rId12.png', 'media/rId9.png'], 'a Word file: its two pictures, by their paths in the file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a warning Pandoc gave before it stopped is reported, then the one line', true, () => {
    const input = join(INPUTS, 'warning', 'stopped-after.tex');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.code, 1, `exits 1 (got ${r.code}); stderr:\n${r.err}`);
    const warning = r.err.indexOf('Could not load include file absent-part.tex');
    const line = r.lines.filter((l) => l.startsWith('enscribe: '));
    assert.ok(warning >= 0 && /pandoc-warning\s+pandoc-import/.test(r.err), `the warning is reported, under its rule id:\n${r.err}`);
    assert.equal(line.length, 1, `one enscribe line:\n${r.err}`);
    assert.ok(line[0].startsWith(stoppedPrefix(input)) && line[0].endsWith(STOPPED_TAIL), `it is Pandoc's stop:\n${line[0]}`);
    assert.ok(warning < r.err.indexOf(line[0]), `the warning comes first:\n${r.err}`);
  });

  check('a warning Pandoc repeats without end is one message with a count', true, () => {
    const input = join(INPUTS, 'endless-include.tex');
    const r = invoke(['import', input, '--emd', '--pandoc-time', '2', '--pandoc-memory', '256m']);
    const head = `${r.lines.length} lines on stderr, the first:\n${r.lines.slice(0, 6).join('\n')}`;
    assert.equal(r.code, 1, `exits 1 (got ${r.code}); ${head}`);
    const said = r.lines.filter((l) => l.includes('Could not load include file'));
    assert.equal(said.length, 1, `one message, the cut last line dropped; ${head}`);
    const count = /nowhere-to-be-found\.tex .*\((\d[\d,]*) times\)/.exec(said[0]);
    assert.ok(count && Number(count[1].replace(/,/g, '')) > 1, `with a count above one: ${said[0]}`);
    const end = r.lines.filter((l) => l.startsWith('enscribe: '));
    assert.equal(end.length, 1, `then one line; ${head}`);
    const how = end[0] === timeLine(input, '2') ? 'the limit' : 'Pandoc reporting the loop';
    if (how !== 'the limit') {
      assert.ok(end[0].startsWith(stoppedPrefix(input)) && /loop/i.test(end[0].slice(stoppedPrefix(input).length)), `the time limit's line, or Pandoc's own report of the loop: ${end[0]}`);
    }
    return `Pandoc ${version}: ${how}, ${count[1]} times`;
  });

  check('a run that did not finish lists the first 20 different warnings, then how many more', true, () => {
    const input = join(INPUTS, 'growing-include.tex');
    const r = invoke(['import', input, '--emd', '--pandoc-time', '2', '--pandoc-memory', '256m']);
    const head = `${r.lines.length} lines on stderr, the first:\n${r.lines.slice(0, 4).join('\n').slice(0, 600)}`;
    assert.equal(r.code, 1, `exits 1 (got ${r.code}); ${head}`);
    // 20 is the spec's number for a run that did not finish (interchange.md, "What Pandoc says").
    assert.equal(r.lines.filter((l) => l.includes('Could not load include file')).length, 20, `20 different warnings listed; ${head}`);
    const more = r.lines.filter((l) => /Pandoc: \d[\d,]* more different warnings?, not listed/.test(l));
    assert.equal(more.length, 1, `then one message saying how many more; ${head}`);
    const last = r.lines[r.lines.length - 1];
    assert.ok(last === timeLine(input, '2') || (last.startsWith(stoppedPrefix(input)) && /loop/i.test(last.slice(stoppedPrefix(input).length))),
      `and the one line last: ${last.slice(0, 300)}`);
    return `Pandoc ${version}: ${/(\d[\d,]*) more/.exec(more[0])[1]} more`;
  });

  check('a run that finished lists every different warning', true, () => {
    const r = importRst(...Array.from({ length: 25 }, (_, i) => `missing-part-${String(i + 1).padStart(2, '0')}.tex`));
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    assert.equal(r.lines.filter((l) => /Could not load include file missing-part-\d\d\.tex/.test(l)).length, 25, `all 25 listed:\n${r.err}`);
    assert.ok(!/more different warning/.test(r.err), `none left out:\n${r.err}`);
    assert.match(r.err, /25 × pandoc-import:pandoc-warning/, `and counted in the summary:\n${r.err}`);
  });

  // A stand-in Pandoc (a few lines of shell in test/pandoc-call/stand-in/) prints what Pandoc prints
  // when a kill cuts a line, every time. The real Pandoc does it only when the kill lands mid-line,
  // which depends on the machine's load (at +RTS -M16m: 4 runs of 12 on a quiet machine, none on a busy
  // one). The stand-ins need a POSIX shell, and no Pandoc.
  const withStandIn = (dir, argv) => {
    const saved = process.env.PATH;
    process.env.PATH = `${join(INPUTS, 'stand-in', dir)}${delimiter}${saved}`;
    try { return invoke(argv); } finally { process.env.PATH = saved; }
  };
  const warningsOf = (r) => r.lines.filter((l) => /^\s*warning\s/.test(l));

  // Every stand-in is executable in git's index, not only on disk: a checkout makes a file executable from
  // the index, and a repository with core.fileMode off records a new file as 100644 whatever the disk says,
  // so a stand-in that runs here would not run in a clean checkout. Every stand-in on disk is in the index.
  // Outside a git work tree (a plain copy of the tree, made for read-only work) there is no index to read:
  // the check says in one line that it was skipped. Inside one it is as strict as below (reply 32-6).
  check('the stand-ins\' check is skipped, with one line, where the folder is not a git work tree', false, () => {
    const plain = mkdtempSync(join(tmpdir(), 'enscribe-plain-copy-'));
    try {
      for (const d of readdirSync(join(INPUTS, 'stand-in'))) {
        mkdirSync(join(plain, d));
        copyFileSync(join(INPUTS, 'stand-in', d, 'pandoc'), join(plain, d, 'pandoc'));
      }
      const r = standInModeProblems(plain);
      assert.ok(r.skipped && /not a git work tree/.test(r.skipped), `a plain copy is skipped, and says why: ${JSON.stringify(r)}`);
      assert.deepEqual(r.problems, [], 'and holds no problem');
      const here = standInModeProblems(join(INPUTS, 'stand-in'));
      assert.equal(here.skipped, null, 'inside the work tree it is not skipped');
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  });
  check('every stand-in Pandoc is executable in git\'s index (a clean checkout can start it)', false, () => {
    const r = standInModeProblems(join(INPUTS, 'stand-in'));
    if (r.skipped) { console.log(`SKIP: pandoc-call — ${r.skipped}`); return; }
    assert.deepEqual(r.problems, [], r.problems.join('; '));
  });
  checkWithStandIn('a line a kill cut in the middle is not reported (a stand-in Pandoc)', () => {
    const input = join(INPUTS, 'include', 'main.tex');
    // At the memory limit, the runtime's own text lands on the cut line, which then ends with a line ending.
    const heap = withStandIn('heap-cut', ['import', input, '--emd', '--pandoc-memory', '16m']);
    assert.equal(heap.code, 1, `exits 1:\n${heap.err}`);
    const hw = warningsOf(heap);
    assert.ok(hw.length === 1 && /part\.tex at doc\.tex line 4 column 1 \(2 times\)/.test(hw[0]), `only the whole warning, counted:\n${hw.join('\n')}`);
    assert.equal(heap.lines[heap.lines.length - 1], `${memoryLine(input, '16m')} The fault can also stand in a file that is read in: sections/intro.tex.`, 'then the memory limit\'s line, and the file main.tex reads in');
    // A last line with no line ending is dropped whatever the ending: here a run that finished.
    const finished = withStandIn('cut-at-end', ['import', input, '--emd']);
    assert.equal(finished.code, 0, `exits 0:\n${finished.err}`);
    const fw = warningsOf(finished);
    assert.ok(fw.length === 1 && /part\.tex at doc\.tex line 4 column 1/.test(fw[0]) && !/Could not lo\b/.test(fw[0]), `only the whole warning:\n${fw.join('\n')}`);
  });

  // The Pandoc it needs (interchange.md, "The Pandoc it needs"): one minimum for every format, import and
  // export, read through the one place before the first read or write; an older Pandoc stops the run
  // with one line, and nothing is read or written.
  assert.equal(pandocImport.PANDOC_MINIMUM, '3.10', 'the project needs Pandoc 3.10');
  assert.ok(pandocImport.olderPandoc('3.6.3', '3.10') && pandocImport.olderPandoc('3.9.0.1', '3.10')
    && !pandocImport.olderPandoc('3.10', '3.10') && !pandocImport.olderPandoc('3.10.1', '3.10') && !pandocImport.olderPandoc('4.0', '3.10'),
    'versions compare part by part, as numbers (3.9.0.1 is older than 3.10, and 3.10.1 is not)');
  checkWithStandIn('an older Pandoc stops an import and an export with one line (a stand-in Pandoc 3.6.3)', () => {
    const line = 'enscribe: Pandoc 3.6.3 was found; Enscribe needs Pandoc 3.10 or later. Install it from https://pandoc.org/installing.html';
    const input = join(INPUTS, 'include', 'main.tex');
    const read = withStandIn('old', ['import', input, '--emd']);
    assert.equal(read.code, 1, `an import exits 1:\n${read.err}`);
    assert.deepEqual(read.lines, [line], `and says one line:\n${read.err}`);
    assert.equal(read.out, '', 'and writes nothing');
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-old-pandoc-'));
    try {
      const emd = join(dir, 'a.emd');
      // A document whose export loses something: the line comes before anything is mapped or reported.
      writeFileSync(emd, 'Alpha <kbd | Ctrl> bravo <abbr title="as soon as possible" | ASAP>.\n');
      const write = withStandIn('old', ['export', emd, '--to', 'latex']);
      assert.equal(write.code, 1, `an export exits 1:\n${write.err}`);
      assert.deepEqual(write.lines, [line], `and says the same one line, and nothing before it:\n${write.err}`);
      assert.equal(write.out, '', 'and writes nothing');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Pandoc's log ("The call to Pandoc"), with a stand-in that writes one: what the call asks for, what it
  // gives first, what it returns, and which warnings it hands out. Needs a POSIX shell, and no Pandoc.
  checkWithStandIn('the call asks for Pandoc\'s log, gives the macro file first, and hands out no warning a row says (a stand-in Pandoc)', () => {
    const input = join(INPUTS, 'log', 'doc.tex');
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-log-stand-in-'));
    const record = join(dir, 'record.txt');
    const saved = { path: process.env.PATH, record: process.env.ENSCRIBE_STAND_IN_RECORD };
    process.env.PATH = `${join(INPUTS, 'stand-in', 'logs')}${delimiter}${saved.path}`;
    process.env.ENSCRIBE_STAND_IN_RECORD = record;
    const read = (table) => {
      const said = [];
      const tree = pandocImport.runPandoc(input, table === 'latex' ? INTERCHANGE.latex.reader : 'latex', { table, onMessage: (m) => said.push(m.text) });
      const lines = readFileSync(record, 'utf8').split('\n');
      const at = lines.indexOf('-- the first file --');
      const args = lines.slice(0, at);
      return { tree, said, args, files: args.slice(args.indexOf('--') + 1), first: lines.slice(at + 1).join('\n').trim() };
    };
    try {
      const before = readdirSync(dirname(input)).sort();
      const latex = read('latex');
      assert.deepEqual(latex.tree.log.map((e) => e.type), ['MacroAlreadyDefined', 'SkippedContent', 'CouldNotFetchResource'], `the log, beside the tree: ${JSON.stringify(latex.tree.log)}`);
      const logArg = latex.args.find((a) => a.startsWith('--log='));
      assert.ok(logArg && isAbsolute(logArg.slice('--log='.length)), `the call asks for the log, into a file of its own: ${latex.args.join(' ')}`);
      assert.equal(latex.files.length, 2, `two files after --, the macro file then the input: ${latex.args.join(' ')}`);
      assert.equal(latex.files[1], 'doc.tex', 'the input, by its name, in its folder');
      assert.ok(isAbsolute(latex.files[0]) && dirname(latex.files[0]) !== dirname(input), `the macro file, outside the input's folder: ${latex.files[0]}`);
      // The lines given to every document: those of no package or class, since this one uses none (#908; condition 3).
      const lines = INTERCHANGE.latex.import.filter((x) => x.macro && x['macro-for'] === undefined).map((x) => x.macro);
      assert.ok(lines.length > 0 && latex.first === lines.join('\n'), `the macro file is the table's lines for a document that uses no package of its, in the order of its rows:\n${latex.first}`);
      assert.ok(!existsSync(latex.files[0]) && !existsSync(logArg.slice('--log='.length)), 'the macro file and the log are removed when Pandoc ends');
      assert.deepEqual(readdirSync(dirname(input)).sort(), before, 'and nothing is written in the input\'s folder');
      assert.deepEqual(latex.said, ['Could not fetch resource elephant.png'], `a warning a row of the table takes is not handed out; the other is: ${JSON.stringify(latex.said)}`);
      // Read by Pandoc's own table: no macro file, and every warning handed out; the log is read all the same.
      const own = read('pandoc');
      assert.deepEqual(own.files, ['doc.tex'], `no macro file for a table that has none: ${own.args.join(' ')}`);
      assert.equal(own.said.length, 2, `every warning handed out: ${JSON.stringify(own.said)}`);
      assert.equal(own.tree.log.length, 3, 'and the log returned');
    } finally {
      process.env.PATH = saved.path;
      if (saved.record === undefined) delete process.env.ENSCRIBE_STAND_IN_RECORD; else process.env.ENSCRIBE_STAND_IN_RECORD = saved.record;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The same input, read by Pandoc: the LaTeX table says what its log holds, in its rows' words.
  check('what Pandoc\'s LaTeX reader leaves out is said in the LaTeX table\'s words, once (log/doc.tex)', true, () => {
    const input = join(INPUTS, 'log', 'doc.tex');
    const r = invoke(['import', input, '--emd']);
    assert.equal(r.code, 0, `exits 0; stderr:\n${r.err}`);
    assert.match(r.out, /Words set close together\./, `the words are written:\n${r.out}`);
    const msg = (id) => INTERCHANGE.latex.import.find((x) => x.id === id).message.replace(/\.$/, '');
    assert.ok(r.err.includes(`${msg('latex-macro-ours')}: \`\\appendix\` (line 2).`), `the author's definition the macro file's wins over, with its line:\n${r.err}`);
    assert.ok(r.err.includes(`${msg('latex-skipped')}: \`\\vspace{1em}\` (line 4).`), `the command left out, with its line:\n${r.err}`);
    assert.ok(!r.err.includes('already defined'), `and not in Pandoc's words too:\n${r.err}`);
  });

  // A picture with no size, exported to LaTeX and imported back (#661): Pandoc's LaTeX writer puts it in the
  // template's `\\pandocbounded`, whose definition its reader expands and loses the picture by; the macro file's
  // line for that command keeps it ("The macro file"). A PNG and an SVG, each a document written here.
  check('a picture exported to LaTeX and imported back keeps its picture, a PNG and an SVG', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-picture-trip-'));
    try {
      copyFileSync(join(__dirname, 'fixtures', 'import-readback', 'latex', 'pictures', 'kettle.png'), join(dir, 'kettle.png'));
      const docs = {
        png: '<meta type=article>\n<title | A Kettle>\n</meta>\n\nBefore.\n\n<fig -numbered src=kettle.png | A kettle.>\n\nAfter.\n',
        svg: '<meta type=article>\n<title | A Circle>\n</meta>\n\nBefore.\n\n<svg -numbered viewBox="0 0 100 100" |\n  <circle cx="50" cy="50" r="40" />\n>\n\nAfter.\n',
      };
      for (const [kind, text] of Object.entries(docs)) {
        writeFileSync(join(dir, `${kind}.emd`), text);
        const out = invoke(['export', join(dir, `${kind}.emd`), '--to', 'latex', '-o', join(dir, `${kind}.tex`)]);
        assert.equal(out.code, 0, `${kind}: the export exits 0:\n${out.err}`);
        assert.match(readFileSync(join(dir, `${kind}.tex`), 'utf8'), /\\pandocbounded\{/, `${kind}: Pandoc's writer puts the picture in \\pandocbounded`);
        const back = invoke(['import', join(dir, `${kind}.tex`), '--emd']);
        assert.equal(back.code, 0, `${kind}: the import exits 0:\n${back.err}`);
        assert.match(back.out, /<fig\b[^>]*src=/, `${kind}: the picture comes back:\n${back.out}`);
        assert.ok(!/pandoc@box|Gscale|ifdim/.test(back.out + back.err), `${kind}: nothing of the template's definition is left or said:\n${back.err}`);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  check('a warning of several lines stays one message, on a run that failed as on one that finished', true, () => {
    const input = join(INPUTS, 'reader', 'text', 'two-lines.txt');
    // Each reader warns twenty times, `first line` then an indented `second A` or `second B`.
    const twoKinds = (r) => {
      const warnings = r.lines.filter((l) => /^\s*warning\s/.test(l));
      assert.equal(warnings.length, 2, `two different warnings:\n${warnings.join('\n')}`);
      for (const kind of ['A', 'B']) {
        assert.ok(warnings.some((w) => new RegExp(`first line second ${kind} \\(10 times\\)`).test(w)), `"second ${kind}" ten times:\n${warnings.join('\n')}`);
      }
    };
    const failed = invoke(['import', input, '--emd', '--pandoc-time', '20', '--pandoc-memory', '256m',
      '--from', relative(process.cwd(), join(INPUTS, 'reader', 'warn-then-fail.lua'))]);
    assert.equal(failed.code, 1, `the failing reader exits 1:\n${failed.err}`);
    twoKinds(failed);
    const [line] = failed.lines.filter((l) => l.startsWith('enscribe: '));
    assert.ok(line.startsWith(stoppedPrefix(input)) && line.includes('the reader stops here') && !line.includes('second'), `the one line holds only the error: ${line}`);
    const finished = invoke(['import', input, '--emd', '--pandoc-time', '20', '--pandoc-memory', '256m',
      '--from', relative(process.cwd(), join(INPUTS, 'reader', 'warn-then-read.lua'))]);
    assert.equal(finished.code, 0, `the reading reader exits 0:\n${finished.err}`);
    twoKinds(finished);
  });

  check('a Quarto project warning is not attributed to Pandoc', true, () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-project-warning-'));
    try {
      writeFileSync(join(dir, '_quarto.yml'), 'project:\n  type: default\n');
      writeFileSync(join(dir, '_quarto-pdf.yml'), 'format: pdf\n');
      writeFileSync(join(dir, 'doc.qmd'), '# A\n');
      const r = invoke(['import', join(dir, 'doc.qmd'), '--emd']);
      assert.equal(r.code, 0, `the import exits 0:\n${r.err}`);
      assert.match(r.err, /A file of the Quarto project is not read/);
      assert.doesNotMatch(r.err, /Pandoc: A file of the Quarto project is not read/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  for (const name of passed) console.log(`PASS: pandoc-call — ${name}`);
  for (const name of skipped) console.log(`SKIP: pandoc-call — ${name} (no Pandoc on PATH)`);
  for (const name of skippedOnWindows) console.log(`SKIP: pandoc-call — ${name} (needs a POSIX shell)`);
  assert.equal(failures.length, 0, `pandoc-call: ${failures.length} case(s) failed:\n${failures.map((f) => `  - ${f}`).join('\n')}`);
}
