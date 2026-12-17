// LaTeX written in a Quarto, R Markdown or Markdown file (notes/specs/interchange.md, "LaTeX written in Markdown";
// #741). Each case imports a file of its own with Pandoc, as an author does, so it holds whatever the steps inside do.
//
//   bookdown      R Markdown's own equation numbers: a display's `(\#eq:…)` is its id, and `\@ref(eq:…)` prints its
//                 number in parentheses. Held as they are before LaTeX in Markdown is read (reply 39): they must not
//                 get worse.
//
// The cases that need Pandoc are skipped with none, and each is named.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** Import `name` of `files` to `.emd`, as an author does: `{ code, emd, said }`. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-latex-in-markdown-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write(s) { this.text += s; return true; } };
    const code = run(['import', join(dir, name), '--emd'], { stdout: out, stderr: said });
    return { code, emd: out.text, said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const skipped = [];
  const check = (name, needsPandoc, body) => {
    if (needsPandoc && !version) { skipped.push(name); return; }
    try { const note = body(); passed.push(note ? `${name} (${note})` : name); } catch (e) { failures.push(`${name}: ${e?.message ?? e}`); }
  };

  check('R Markdown: a display\'s (\\#eq:…) is its id, and \\@ref(eq:…) prints its number in parentheses', true, () => {
    const { code, emd, said } = imported({
      'eq.Rmd': [
        '---', 'title: "Cooling"', 'output: bookdown::pdf_document2', '---', '', '# Model', '',
        '\\begin{equation}', 'T(t) = T_0 e^{-kt}', '(\\#eq:cooling)', '\\end{equation}', '',
        'Inline \\begin{equation}a = b (\\#eq:mid)\\end{equation} here.', '',
        'By Equation \\@ref(eq:cooling), and (\\@ref(eq:mid)).', '',
      ].join('\n'),
    }, 'eq.Rmd');
    assert.equal(code, 0, said);
    const displays = [...emd.matchAll(/<\$\$([^|]*)\|([^]*?)\$\$>/g)].map((m) => [m[1].trim(), m[2].trim()]);
    assert.deepEqual(displays, [['#eqn:cooling', 'T(t) = T_0 e^{-kt}'], ['#eqn:mid', 'a = b']], emd);
    assert.match(emd, /By Equation \(<ref @eqn:cooling format=number>\), and \(\(<ref @eqn:mid format=number>\)\)\./);
    assert.ok(!/\?\?import|\(\\#eq/.test(emd), `no mark and no label left as typed:\n${emd}`);
    assert.ok(!/[Rr]aw|LaTeX/.test(said), `the run says nothing of the LaTeX: ${said}`);
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`latex-in-markdown: ${passed.length} cases hold${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}\n  ${passed.join('\n  ')}`);
  assert.equal(failures.length, 0, `latex-in-markdown: ${failures.length} case(s) failed`);
}
