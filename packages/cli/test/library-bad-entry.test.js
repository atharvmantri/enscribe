// #539 — a .bib holding an entry the reader cannot read, through the command line:
//   - `enscribe render`: the good entries resolve; the stream (stderr, through the diagnostics
//     seam) names the bad entry by file and line, and the end-of-run summary counts it;
//   - `enscribe export-jats`: the <ref-list> holds the entries that loaded;
//   - `enscribe import`: the document names its .bib, and the import names the file
//     (`<library src>`, no entry copied: notes/specs/interchange.md, "Paths an import writes");
//     rendering keeps the good entries and names the bad one at the .bib's own line —
//     directly, and through the `--emd` source it writes.
// The inputs are written here; no Pandoc runs (the Pandoc tree is built by hand).

import assert from 'node:assert';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { run } from '../src/cli.js';
import { convertPandoc } from '../src/pandoc-import.js';
import { serializeCanonical } from '../src/serialize-canonical.js';

// knuth1984 is lines 1-5, a blank line 6, the bad entry (no key) starts on LINE 7, then lamport1986.
const BIB = [
  '@book{knuth1984,\n  author = {Knuth, Donald E.},\n  title = {The TeXbook},\n  year = {1984}\n}\n',
  '@Manual{,\n  title = {A manual},\n  year = {2016},\n}\n',
  '@article{lamport1986,\n  author = {Lamport, Leslie},\n  title = {A Paper},\n  journal = {A Journal},\n  year = {1986}\n}\n',
].join('\n');
const DOC = 'A <cite @knuth1984> and <cite @lamport1986>.\n\n<data>\n<library src=refs.bib />\n</data>\n';

function sink() {
  let text = '';
  return { write(s) { text += s; }, get text() { return text; } };
}
const invoke = (argv) => {
  const out = sink();
  const err = sink();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text };
};

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-539-cli-'));
  try {
    writeFileSync(join(dir, 'refs.bib'), BIB);
    writeFileSync(join(dir, 't.emd'), DOC);

    // ── render: the page keeps the good entries; stderr names the bad one ──
    {
      const { code, out, err } = invoke(['render', join(dir, 't.emd'), '--fragment']);
      assert.equal(code, 0, 'render exits 0 (always-renders)');
      assert.ok(out.includes('data-keys="knuth1984">(Knuth, 1984)') && out.includes('data-keys="lamport1986">(Lamport, 1986)'),
        'render: both good entries resolve');
      assert.ok(err.includes('library-load: "refs.bib" line 7: an entry could not be read and was skipped (expected "label", got "comma")'),
        `render: stderr names the bad entry by file and line — got:\n${err}`);
      assert.ok(err.includes('library-load: library source "refs.bib": 1 entry could not be read and was skipped (line 7); 2 entries loaded'),
        'render: stderr carries the library block\'s sentence');
      assert.ok(/1 × library:unread-entry/.test(err) && /1 × library:partial-load/.test(err), 'render: the end-of-run summary counts them');
      assert.ok(!err.includes('no <library> in scope'), 'render: no false "no <library> in scope"');
      console.log('PASS: #539 — CLI render: good entries resolve; stderr names the bad entry at refs.bib line 7, and the summary counts it');
    }

    // ── #539's own report: a library that loads nothing must not be called missing ──
    {
      writeFileSync(join(dir, 'only-bad.bib'), '@Manual{,\n  title = {A manual},\n  year = {2016},\n}\n');
      writeFileSync(join(dir, 'u.emd'), 'A <cite @knuth1984>.\n\n<data>\n<library src=only-bad.bib />\n</data>\n');
      const { code, err } = invoke(['render', join(dir, 'u.emd'), '--fragment']);
      assert.equal(code, 0, 'render exits 0');
      assert.ok(!err.includes('no <library> in scope'), `the false "no <library> in scope" is gone — got:\n${err}`);
      assert.ok(err.includes('cite-resolution: key not found in library: "knuth1984" (the library did not load completely — see the library-load warnings)'),
        'the citation points to the library-load warnings');
      assert.ok(err.includes('library-load: "only-bad.bib" line 1: an entry could not be read and was skipped'), 'which name the entry');
      console.log('PASS: #539 — CLI render: a library that loads nothing is never called missing; the citation points to the warning that names the entry');
    }

    // ── export-jats: the <ref-list> holds what loaded ──
    {
      const { code, out } = invoke(['export-jats', join(dir, 't.emd')]);
      assert.equal(code, 0, 'export-jats exits 0');
      assert.ok(out.includes('<ref id="ref-knuth1984">') && out.includes('<ref id="ref-lamport1986">'),
        'export-jats: both loaded entries are in the <ref-list>');
      assert.ok(!out.includes('cite-error'), 'export-jats: no citation fails');
      console.log('PASS: #539 — export-jats: the <ref-list> holds the entries that loaded');
    }

    // ── import: the import names the .bib the document names; the render keeps the good entries ──
    {
      const S = (s) => ({ t: 'Str', c: s });
      const cite = (key) => ({ t: 'Cite', c: [[{ citationId: key, citationMode: { t: 'NormalCitation' }, citationPrefix: [], citationSuffix: [] }], [S(`[@${key}]`)]] });
      const ast = {
        'pandoc-api-version': [1, 23, 1],
        meta: { bibliography: { t: 'MetaInlines', c: [S('paper.bib')] } },
        blocks: [{ t: 'Para', c: [S('A'), { t: 'Space' }, cite('knuth1984'), { t: 'Space' }, cite('lamport1986')] }],
      };
      writeFileSync(join(dir, 'paper.bib'), BIB);
      const tree = convertPandoc(ast);
      const emd = serializeCanonical(tree); // what `import --emd` writes beside the source (read before runSync mutates the tree)
      assert.ok(emd.includes('<library src=paper.bib />') && !emd.includes('@Manual'), `import --emd: names the file, and copies no entry — got ${emd}`);
      // The HTML path reads the file from the source's folder, as `enscribe import` does.
      const proc = buildEnscribePipeline({ assetsDir: dir });
      const file = new VFile({ path: join(dir, 'paper.qmd') });
      const html = String(proc.stringify(proc.runSync(tree, file), file));
      assert.ok(html.includes('data-keys="knuth1984">(Knuth, 1984)') && html.includes('data-keys="lamport1986">(Lamport, 1986)'),
        'import: both good entries resolve');
      // The library names paper.bib, so the bad entry is named at paper.bib's own line 7 (#188's
      // comment from #539). A library written in a document file names an entry by its line in that file instead.
      assert.ok(file.messages.some((m) => String(m.reason) ===
        'library-load: "paper.bib" line 7: an entry could not be read and was skipped (expected "label", got "comma")'),
        `import: the bad entry is named on the stream, at paper.bib's line — got ${JSON.stringify(file.messages.map((m) => String(m.reason)))}`);
      const again = String(buildEnscribePipeline({ assetsDir: dir }).processSync(emd));
      assert.ok(again.includes('data-keys="knuth1984">(Knuth, 1984)') && again.includes('data-keys="lamport1986">(Lamport, 1986)'),
        'import --emd: rendering the written source keeps the good entries');
      console.log('PASS: #539 — import: the .bib is named, not copied; the render (direct and via --emd) keeps the good entries and names the bad one at its own line');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
