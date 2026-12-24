// #6 regression guard — the canonical serializer round-trips complex content.
//
// #6 reported two serialize -> re-parse losses: merged-cell raw-HTML tables lost
// their ids, and dense LaTeX math broke the `<$$ … $$>` sigil. Both now survive
// (the raw-HTML-table round-trip landed with #106/#108; wrapSigil's
// markdown-delimiter / attrs-pipe fallbacks hold delimiter-colliding math). These
// tests lock that in across the entry points the issue named: `lift`
// (liftToCanonicalMdast -> serializeCanonical -> re-parse) and `import-jats`
// (importJats -> serializeCanonical -> re-parse).
//
// Scope: the two #6 failure modes, plus the #141 dense-re-parse performance guard
// (added when #141 was fixed — the whole-PNAS re-parse slowdown the header used to
// defer; the grammar is now compiled with packrat memoization). A separate
// raw-HTML-cell whitespace drift (#142) is still tracked on its own, not here.
import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { liftToCanonicalMdast, buildEnscribePipeline } from '@enscribejs/enscribe';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { importJats } from '../src/jats-import/index.js';
import { run } from '../src/cli.js';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';

const __dirname = dirname(fileURLToPath(import.meta.url));

const lift = (src) => serializeCanonical(liftToCanonicalMdast(src));

function findTag(node, tag, out = []) {
  if (node && node.type === 'enscribeTag' && node.tagname === tag) out.push(node);
  for (const k of node?.children ?? []) findTag(k, tag, out);
  if (Array.isArray(node?.content)) for (const k of node.content) findTag(k, tag, out);
  return out;
}
function mathContent(tree, tag) {
  const m = findTag(tree, tag);
  return m[0]?.content ?? null;
}

export function run_tests() {
  // ── Tables: merged cells (colspan/rowspan) + id survive (lift path) ──────────
  {
    const src = [
      '<table #tab:merged caption="Merged cells">',
      '<tbody>',
      '<tr><th colspan="2">Header span</th></tr>',
      '<tr><td>a</td><td rowspan="2">b</td></tr>',
      '<tr><td>c</td></tr>',
      '</tbody>',
      '</table>',
    ].join('\n');
    const emd = lift(src);
    const tree = liftToCanonicalMdast(emd);
    const tables = findTag(tree, 'table');
    assert.strictEqual(tables.length, 1, 'merged-cell table survives as one <table>');
    assert.strictEqual(tables[0].id, 'tab:merged', 'merged-cell table keeps its id on re-parse');
    assert.ok(/colspan="2"/.test(emd), 'colspan preserved in serialized .emd');
    assert.ok(/rowspan="2"/.test(emd), 'rowspan preserved in serialized .emd');
    // Idempotence: a second lift is a fixed point.
    assert.strictEqual(lift(emd), emd, 'merged-cell table round-trip is idempotent');
    console.log('PASS: #6 — merged-cell table (colspan/rowspan + id) survives lift round-trip');
  }

  // ── Tables: ids survive the import-jats entry point (the complex fixture) ─────
  {
    const xml = readFileSync(join(__dirname, 'fixtures', 'document-57-jats-complex-table.xml'), 'utf8');
    const emd = serializeCanonical(importJats(xml));
    const ids0 = findTag(importJats(xml), 'table').map((t) => t.id);
    const ids1 = findTag(liftToCanonicalMdast(emd), 'table').map((t) => t.id);
    assert.ok(ids0.length >= 1 && ids0.every(Boolean), 'imported complex tables have ids');
    assert.deepStrictEqual(ids1, ids0, 'import-jats --emd table ids survive re-parse');
    assert.ok(/colspan|rowspan/i.test(emd), 'import-jats --emd preserves merged-cell spans');
    console.log('PASS: #6 — import-jats --emd merged-cell table ids survive re-parse');
  }

  // ── Math: dense display math survives the sigil (lift path) ───────────────────
  {
    const samples = [
      ['lone >',     '\\sum_{i>0} a_i'],
      ['& and >',    '\\begin{cases} x & x > 0 \\\\ -x & x \\le 0 \\end{cases}'],
      ['mid bar',    'P(A \\mid B) = \\frac{P(A|B)}{1}'],
      ['frac > c',   '\\frac{a}{b} > c'],
      ['literal $$', 'a $$ b'],
    ];
    for (const [name, X] of samples) {
      const tree0 = liftToCanonicalMdast(`$$\n${X}\n$$`);
      const c0 = mathContent(tree0, 'display-math');
      assert.ok(c0 != null, `display math parses (${name})`);
      const emd = serializeCanonical(tree0);
      const c1 = mathContent(liftToCanonicalMdast(emd), 'display-math');
      assert.strictEqual((c1 ?? '').trim(), c0.trim(), `dense display math survives re-parse (${name})`);
      assert.strictEqual(lift(emd), emd, `dense display math round-trip is idempotent (${name})`);
    }
    console.log('PASS: #6 — dense display math survives the <$$ … $$> round-trip');
  }

  // ── Math: an id-bearing math node keeps its id + content through the named tag ─
  // (a math sign takes no settings, #482: a display with a label is written in the tag)
  {
    const X = 'E > mc^2 \\mid \\alpha';
    const src = `<display-math #eqn:dense>${X}</display-math>`;
    const tree0 = liftToCanonicalMdast(src);
    const m0 = findTag(tree0, 'display-math')[0];
    assert.ok(m0 && m0.id === 'eqn:dense', 'id-bearing dense math parses with its id');
    const emd = serializeCanonical(tree0);
    const m1 = findTag(liftToCanonicalMdast(emd), 'display-math')[0];
    assert.ok(m1 && m1.id === 'eqn:dense', 'dense math keeps its id on re-parse');
    assert.strictEqual((m1.content ?? '').trim(), (m0.content ?? '').trim(), 'dense math keeps its content on re-parse');
    console.log('PASS: #6 — id-bearing dense math survives the <display-math> round-trip');
  }

  // ── #141: a dense serialized document re-parses in BOUNDED time ──────────────
  // Importing the PNAS sample, serializing to .emd, then re-parsing the result
  // used to backtrack exponentially in the Peggy content rules — ~51s at block 33
  // of 131, then a hang — on the dense multi-line nested math tags
  // (`<sub | \n<i | i>,<i | j>,<i | k>\n>`). The grammar is now compiled with
  // packrat memoization (`cache: true`), making parsing linear; the parse RESULT
  // is unchanged (proven byte-identical). This guard re-hangs the suite if the
  // exponential returns. A generous 10s ceiling (the fix parses in ~0.3s; the bug
  // was tens of seconds then a hang) keeps it robust to machine speed.
  {
    const xml = readFileSync(join(__dirname, 'fixtures', 'pnas_sample.xml'), 'utf8');
    const emd = serializeCanonical(importJats(xml));
    const t0 = Date.now();
    buildEnscribePipeline({}).parse(emd);
    const dt = Date.now() - t0;
    assert.ok(dt < 10000,
      `#141: re-parsing the dense serialized PNAS sample must be bounded — took ${dt}ms ` +
      `(was ~51s at block 33/131 then a hang, before the grammar's packrat memoization).`);
    console.log(`PASS: #141 — dense serialized document re-parses in bounded time (${dt}ms; was minutes/hang)`);
  }

  // ── #596: a footnote written in the multi-line long form, on lines of its own between two paragraphs,
  //    exported to JATS and imported back, renders the same page (the input recorded on #596, retyped).
  //    Its marker is in a paragraph of its own, as the one-line spellings put it, so the <xref> the export
  //    writes inside a <p> comes back as the same paragraph.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-596-jats-'));
    try {
      const src = ['<meta type=article>', '<title | Probe>', '</meta>', '', 'Alpha.', '', '<note>', 'First words.', '', '<$$ x^2 + y^2 $$>', '</note>', '', 'Omega.', ''].join('\n');
      writeFileSync(join(dir, 'note.emd'), src);
      const sink = () => { let text = ''; return { write(s) { text += s; }, get text() { return text; } }; };
      const invoke = (argv) => { const out = sink(); const code = run(argv, { stdout: out, stderr: sink() }); return { code, out: out.text }; };
      assert.equal(invoke(['export-jats', join(dir, 'note.emd'), '-o', join(dir, 'note.xml')]).code, 0, '#596: export-jats exits 0');
      assert.equal(invoke(['import-jats', join(dir, 'note.xml'), '--emd', '-o', join(dir, 'back.emd')]).code, 0, '#596: import-jats --emd exits 0');
      const page = (file) => {
        const html = invoke(['render', join(dir, file), '--fragment', '--no-embed']).out;
        return (html.match(/<article-body>([\s\S]*?)<\/article-body>/)?.[1] ?? '').replace(/>\s+</g, '><').trim();
      };
      assert.ok(page('note.emd').includes('<p>Alpha.</p><p><sup'), `#596: the footnote's marker is in a paragraph of its own: ${page('note.emd')}`);
      assert.equal(page('back.emd'), page('note.emd'), '#596: the footnote through JATS and back renders the same page');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log('PASS: #596 — a footnote in the multi-line long form, through JATS and back, renders the same page');
  }
}
