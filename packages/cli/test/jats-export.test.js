// JATS-export test suite — the `jats-export` module of @enscribejs/cli.
// (Self-contained monolith; chained after test/run.js in the package `test` script.)
//
// Phase 5 slice 5a (2026-05-29): minimal test suite covering:
//   - mapAttributes lift integration: jatsEmit produces correct
//     target-keyed attribute kv pairs for id / class / kwarg shapes.
//   - article-shaped fixture (doc-39): runs through the interpreter's
//     structural plugins to get the post-stage-3 mdast, then through
//     enscribeToJats, and compares against a snapshot.
//   - DTD validation: invokes xmllint on the produced XML against the
//     JATS Archiving and Interchange 1.3 DTD. Skipped with a console
//     note when xmllint isn't available; not a CI hard requirement
//     for slice 5a (the snapshot pins regression; DTD validation
//     pins correctness when the toolchain has it).

import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { strict as assert } from 'node:assert';
import { validateFile } from './xmllint.js';
// #144: the JATS integration tests build their tree via the real
// buildEnscribePipeline (not a hand-mirrored plugin chain), so they can't drift
// from the shipped pipeline. The structural-plugin / unified / remark imports the
// old hand-assembly needed are gone with it.
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { mapAttributes } from '@enscribejs/enscribe/core/map-attributes';
import { jatsEmit, aggregateJatsAttrs } from '../src/jats-export/lib/jats-emit.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { importJats } from '../src/jats-import/index.js';
import { run } from '../src/cli.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, 'fixtures');
const UPDATE_SNAPSHOTS = process.env.ENSCRIBE_UPDATE_SNAPSHOTS === '1';

// A multi-file master is read by the command line's own route (#576: `export-jats` assembles a
// master as `render` does), so a test of an assembled book runs the command instead of assembling
// the book by hand. Returns the XML the command writes.
function exportByCommand(path) {
  let out = '';
  let err = '';
  const code = run(['export-jats', path, '--quiet'], { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  if (code !== 0) throw new Error(`export-jats ${path} exited ${code}: ${err}`);
  return out;
}

let pass = 0;
let fail = 0;

function check(name, condition) {
  if (condition) {
    console.log('PASS:', name);
    pass++;
  } else {
    console.log('FAIL:', name);
    fail++;
  }
}

// ─── DTD validation (Phase 5 slice 5d) ────────────────────────────────────
//
// Detect xmllint availability ONCE; cache the result so the per-fixture
// validation call doesn't re-spawn xmllint to probe its presence each
// time. Validation invocation:
//
//   xmllint --noout --valid --nonet --path <DTD_DIR>:<DTD_DIR>/iso9573-13
//           <fixture.xml>
//
// Flags:
//   --noout   suppress reformatted XML output (we only want exit code)
//   --valid   enforce DTD validation (not just well-formedness)
//   --nonet   forbid network fetches — bundled DTDs are the only source
//   --path    where to look for SYSTEM-referenced files. Lists both the
//             dtd/ root and dtd/iso9573-13/ so MathML's bare-name ISO
//             entity references resolve.
//
// xmllint is provided by micromamba (`~/micromamba/bin/xmllint`) — it is NOT a
// system binary, and the ambient PATH is not guaranteed in every environment (a
// Claude Code session may not have micromamba active, and that is not the user's
// to control). So resolve the binary DETERMINISTICALLY — the micromamba path
// first, then a PATH fallback for environments that ship a system xmllint —
// rather than depending on prior activation.
//
// A DTD check that cannot run is a FAILURE, never a silent pass: if no xmllint
// can be found, fail loudly (exit non-zero) so a green run always means these
// checks actually executed. There is deliberately no skip-and-still-green path.
// xmllint is resolved, and a run with none fails loudly, in ./xmllint.js (shared with the guard of
// the disposition tables).

function validateWithXmllint(fixtureName, jatsXml) {
  const tmpPath = join(FIXTURES_DIR, `.tmp-validate-${fixtureName}.xml`);
  writeFileSync(tmpPath, jatsXml, 'utf8');
  try {
    const diagnostic = validateFile(tmpPath);
    check(`${fixtureName}: DTD-valid (xmllint --valid against bundled DTDs)`, diagnostic === null);
    // Print the first ~10 lines of xmllint's diagnostic so failures
    // are debuggable from the test output without re-running.
    if (diagnostic !== null) console.log('  xmllint:', diagnostic.split('\n').slice(0, 12).join('\n'));
  } finally {
    // Remove the temp validation file so test runs don't litter the
    // fixtures dir (now that xmllint is present, this path runs every
    // time — untracked turds would otherwise pollute the output-neutral
    // `git diff test/fixtures/` check).
    try { unlinkSync(tmpPath); } catch { /* already gone */ }
  }
}

// ─── Unit: mapAttributes + jatsEmit shape ─────────────────────────────────

{
  const node = {
    type: 'enscribeTag',
    tagname: 'fake',
    id: 'fig:elephant',
    classes: ['highlight', 'wide'],
    kwargs: { src: 'x.jpg', skipme: 'ignored' },
  };
  const vocab = {
    enscribe_attributes: {
      id:      { maps_to: { html: 'id', jats: 'id' } },
      classes: { maps_to: { html: 'class', jats: 'specific-use' } },
      kwargs: {
        src:    { maps_to: { html: 'src', jats: 'xlink:href' } },
        skipme: { maps_to: { html: 'skipme' } },  // no jats key
      },
    },
  };

  const results = mapAttributes(node, vocab, 'jats', jatsEmit);
  const attrStr = aggregateJatsAttrs(results);

  check(
    'mapAttributes + jatsEmit: id passes through',
    attrStr.includes('id="fig:elephant"'),
  );
  check(
    'mapAttributes + jatsEmit: classes → joined string on specific-use',
    attrStr.includes('specific-use="highlight wide"'),
  );
  check(
    'mapAttributes + jatsEmit: kwarg with jats name renames',
    attrStr.includes('xlink:href="x.jpg"'),
  );
  check(
    'mapAttributes + jatsEmit: kwarg without jats name is skipped',
    !attrStr.includes('skipme'),
  );
}

// ─── #246: enscribeToJats refuses a website at the LIBRARY layer ────────────
// The rule (a site has no JATS/BITS projection) holds for EVERY caller, not just the CLI's
// doExportJats guard — so a direct library consumer can't silently mis-emit an empty <article>.
{
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const tree = proc.runSync(proc.parse('<meta type=website />\n<nav>\n<item src="home.emd" | Home>\n</nav>'));
  let threw = false; let msg = '';
  try { enscribeToJats(tree); } catch (e) { threw = true; msg = (e && e.message) || String(e); }
  check('#246: enscribeToJats throws on a <meta type=website> tree (no JATS/BITS projection)',
    threw && /no JATS\/BITS projection/.test(msg));
}

// ─── #313 slice 1: a <dataset> does not BREAK JATS export ───────────────────
// A <dataset> has no JATS projection yet (the open question deferred to the JATS slice). It must be a
// CLEAN skip: the index pass strips the harvested declaration from <data> before JATS lowering, so the
// exporter never sees it — no crash, no <dataset> tag, no leaked payload, still a valid <article>/<body>.
{
  const src = [
    '<meta type=article>', '<title | Has a dataset>', '<author | A>', '</meta>', '',
    '<section | Intro>', '', 'Body prose.', '',
    '<data>',
    '<dataset #d1 csv>',
    'name,note',
    'alpha,*bold* #h1',
    'beta,2',
    '</dataset>',
    '</data>',
  ].join('\n');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  let jats = null; let threw = false;
  try { jats = enscribeToJats(proc.runSync(proc.parse(src))); } catch { threw = true; }
  check('#313: a <dataset> does not break JATS export (no throw)', !threw && typeof jats === 'string');
  check('#313: JATS has no <dataset> tag and no leaked payload (clean skip)',
    !!jats && !/<dataset/.test(jats) && !jats.includes('name,note'));
  check('#313: JATS export with a dataset is still a valid <article>/<body>',
    !!jats && /<article/.test(jats) && /<body>/.test(jats));
}

// ─── #313 piece 4: a CONSUMED <dataset> converges on the inline path BEFORE export ──
// The block above proves the UNUSED-dataset clean skip. This proves the other
// done-by-construction half: a <table src="@id"> fed by a stored <dataset> is resolved
// to the table's cells (the table's one read reads the dataset's bytes with the dataset's
// format hint, table-cell-parse.js) BEFORE the exporter runs — so it emits a <table-wrap> byte-identical
// to the same table authored inline. No <dataset> node and no src="@id" reach JATS, so
// piece 4 needs no dedicated dataset projection. If these diverge, piece 4 is a real gap.
{
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const head = [
    '<meta type=article>', '<title | Dataset-fed vs inline table>', '<author | A>', '</meta>', '',
    '<section | Data>', '',
  ];
  // Dataset-fed: a <table src="@id"> pulling a stored CSV <dataset>. The table names no
  // format word, so the dataset's `csv` hint applies (see resolveTableSrc in asset-load.js).
  const datasetFed = [
    ...head,
    '<table src="@sales" />', '',
    '<data>',
    '<dataset #sales csv>',
    'name,value',
    'alpha,1',
    'beta,2',
    '</dataset>',
    '</data>',
  ].join('\n');
  // Inline equivalent: the SAME csv bytes authored directly on the table.
  const inline = [
    ...head,
    '<table csv | name,value',
    'alpha,1',
    'beta,2>',
  ].join('\n');

  const jatsDataset = enscribeToJats(proc.runSync(proc.parse(datasetFed)));
  const jatsInline = enscribeToJats(proc.runSync(proc.parse(inline)));

  const tableWrap = (xml) => { const m = xml.match(/<table-wrap[\s\S]*?<\/table-wrap>/); return m ? m[0] : null; };
  const twDataset = tableWrap(jatsDataset);
  const twInline = tableWrap(jatsInline);

  check('#313 piece 4: dataset-fed <table src="@id"> emits a <table-wrap> (consumed, not skipped)', !!twDataset);
  check('#313 piece 4: inline <table> emits a <table-wrap>', !!twInline);
  const converges = !!twDataset && twDataset === twInline;
  check('#313 piece 4: dataset-fed <table-wrap> is byte-identical to the inline one (converges before export)', converges);
  if (twDataset && twInline && !converges) {
    console.log('  dataset-fed <table-wrap>:\n' + twDataset);
    console.log('  inline    <table-wrap>:\n' + twInline);
  }
  check('#313 piece 4: no <dataset> node and no src="@id" reach the exporter',
    !/<dataset/.test(jatsDataset) && !/@sales/.test(jatsDataset));
  validateWithXmllint('doc313-dataset-consumed', jatsDataset);
}

// ─── Integration: doc-39 minimal article through full pipeline ─────────────

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-39-jats-minimal-article.emd'), 'utf8');

  // The real pipeline assembly (#144) — this test can't drift from the shipped
  // pipeline the way a hand-mirrored stack can.
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  // Snapshot.
  const snapshotPath = join(FIXTURES_DIR, 'document-39-jats-minimal-article.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-39-jats-minimal-article.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc39: JATS snapshot matches', jats === expected);
  }

  // Spot-checks for the most distinctive surface features.
  check('doc39: <?xml declaration present', jats.startsWith('<?xml'));
  check('doc39: <!DOCTYPE article PUBLIC JATS 1.3 declaration', jats.includes('JATS-archivearticle1-3.dtd'));
  check('doc39: <article article-type="research-article"', jats.includes('article-type="research-article"'));
  check('doc39: <article xml:lang="en" dtd-version="1.3"',
    jats.includes('xml:lang="en"') && jats.includes('dtd-version="1.3"'));
  check('doc39: <title-group> wraps article-title + subtitle',
    jats.includes('<title-group>') && jats.includes('<article-title>'));
  check('doc39: article-subtitle lifted to JATS <subtitle>',
    jats.includes('<subtitle>'));
  check('doc39: <contrib-group> wraps author', jats.includes('<contrib-group>'));
  check('doc39: <contrib contrib-type="author">',
    jats.includes('<contrib contrib-type="author">'));
  check('doc39: <string-name> for the author', jats.includes('<string-name>'));
  check('doc39: <abstract> emitted', jats.includes('<abstract>'));
  check('doc39: <body> region', jats.includes('<body>'));
  check('doc39: <sec> with <title> for sections', /<sec>\s*<title>/.test(jats));
  check('doc39: inline <italic> from i', jats.includes('<italic>italic</italic>'));
  check('doc39: inline <bold> from b', jats.includes('<bold>bold</bold>'));
  check('doc39: inline <monospace> from inline-code',
    jats.includes('<monospace>inline code</monospace>'));

  // Phase 5 slice 5d: DTD validation against bundled JATS 1.3
  // Archiving DTD. Skip-with-log when xmllint isn't on PATH.
  validateWithXmllint('doc39', jats);
}

// ─── Integration: doc-40 body content (Phase 5 slice 5b) ──────────────────

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-40-jats-body-content.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-40-jats-body-content.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-40-jats-body-content.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc40: JATS snapshot matches', jats === expected);
  }

  // Spot-checks per slice 5b's added surface.

  // #78: section sec-type emitted directly at the emit site (verbatim raw value,
  // not the html data-sec-type form; custom values like "lists" pass through).
  check('doc40: <sec sec-type="lists"> from <section sec-type=lists>',
    jats.includes('<sec sec-type="lists">'));

  // #55: the ~~…~~ strikethrough idiom lifts to <s> → JATS <strike>.
  check('doc40: <strike> from ~~…~~ (#55 strikethrough idiom)',
    jats.includes('<strike>a struck-out aside</strike>'));

  // #31: <aside> is frameable — type → content-type, title → <caption><title>,
  // bottom caption → trailing <p> inside the box.
  check('doc40: <boxed-text content-type="warning"> from <aside type=warning>',
    jats.includes('<boxed-text content-type="warning"'));
  check('doc40: aside title → <caption><title>Heads up</title></caption>',
    jats.includes('<caption><title>Heads up</title></caption>'));
  check('doc40: aside bottom caption → trailing <p>',
    jats.includes('<p>See the calibration log.</p>'));

  // Lists.
  check('doc40: <list list-type="bullet">', jats.includes('<list list-type="bullet">'));
  check('doc40: <list list-type="order">', jats.includes('<list list-type="order">'));
  check('doc40: <list-item> emitted', jats.includes('<list-item>'));
  check('doc40: <def-list> for <dl>', jats.includes('<def-list>'));
  check('doc40: <def-item> + <term> + <def>',
    jats.includes('<def-item>') && jats.includes('<term>') && jats.includes('<def>'));

  // Math.
  check('doc40: <inline-formula><tex-math>',
    /<inline-formula><tex-math><!\[CDATA\[E = mc\^2\]\]><\/tex-math><\/inline-formula>/.test(jats));
  check('doc40: <disp-formula> with <tex-math> CDATA',
    /<disp-formula[^>]*>[\s\S]*<tex-math><!\[CDATA\[/.test(jats));
  check('doc40: <disp-formula> has <label>',
    /<disp-formula[^>]*>\s*<label>/.test(jats));
  check('doc40: align env wrapped in \\begin{aligned}',
    jats.includes('\\begin{aligned}'));

  // Theorem family.
  check('doc40: <statement content-type="theorem">',
    jats.includes('<statement content-type="theorem"'));
  check('doc40: <statement content-type="proof">',
    jats.includes('<statement content-type="proof"'));
  check('doc40: theorem <label>',
    jats.includes('<label>Theorem 1.</label>'));
  check('doc40: theorem <title> from name kwarg',
    jats.includes('<title>Pythagoras</title>'));
  check('doc40: unnumbered <proof> <label>',
    jats.includes('<label>Proof.</label>'));

  // Frameables.
  check('doc40: <fig> emitted', jats.includes('<fig'));
  check('doc40: <fig> <graphic xlink:href>',
    /<graphic xlink:href="elephant\.jpg"/.test(jats));
  check('doc40: <fig> <caption><p>',
    /<fig[^>]*>[\s\S]*<caption>[\s\S]*<p>An elephant\.<\/p>/.test(jats));
  check('doc40: <table-wrap> emitted', jats.includes('<table-wrap'));
  check('doc40: <table-wrap> <caption>',
    /<table-wrap[^>]*>[\s\S]*<caption>[\s\S]*<p>A small CSV table\.<\/p>/.test(jats));

  // Abstract limitation fix (Q1).
  check('doc40: abstract prose text retained (slice 5b Q1 fix)',
    /<abstract>\s*<p>[\s\S]*This abstract has[\s\S]*<i>italic<\/i>[\s\S]*<b>bold<\/b>/.test(jats) ||
    /<abstract>\s*<p>[\s\S]*This abstract has[\s\S]*<italic>italic<\/italic>[\s\S]*<bold>bold<\/bold>/.test(jats));

  // Phase 5 slice 5d: DTD validation.
  validateWithXmllint('doc40', jats);
}

// ─── Integration: doc-41 cross-references + footnotes + table rows (slice 5c) ──
//
// Article-shaped fixture exercising the slice 5c added surface:
//   - <xref @id> resolves to <xref ref-type="..." rid="...">text</xref>
//   - <note> resolves to <xref ref-type="fn"> inline + collects into
//     a per-section / article-back <fn-group>
//   - <table csv | data> renders inner <thead>/<tbody> rows
//   - Theorem / equation / figure cross-references round-trip through their
//     respective ref-types.

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-41-jats-xrefs-notes-tables.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-41-jats-xrefs-notes-tables.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-41-jats-xrefs-notes-tables.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc41: JATS snapshot matches', jats === expected);
  }

  // Spot-checks per slice 5c's added surface.

  // Cross-references — one per discriminator type.
  check('doc41: <xref ref-type="fig"> for a cross-reference to a figure',
    /<xref ref-type="fig" rid="fig:elephant">/.test(jats));
  check('doc41: <xref ref-type="disp-formula"> for a cross-reference to an equation',
    /<xref ref-type="disp-formula" rid="eqn:euler">/.test(jats));
  check('doc41: <xref ref-type="table"> for a cross-reference to a table',
    /<xref ref-type="table" rid="tab:demo">/.test(jats));
  check('doc41: <xref ref-type="sec"> for a cross-reference to a section',
    /<xref ref-type="sec" rid="sec:intro">/.test(jats));
  check('doc41: <xref ref-type="statement"> for a cross-reference to a theorem',
    /<xref ref-type="statement" rid="thm:pyth">/.test(jats));
  check('doc41: xref text uses pre-computed display text (e.g. "figure 1")',
    /<xref[^>]*rid="fig:elephant">figure 1<\/xref>/.test(jats));

  // Footnotes.
  check('doc41: inline <xref ref-type="fn"> for note marker',
    /<xref ref-type="fn" id="noteref-\d+" rid="[^"]+">\d+<\/xref>/.test(jats));
  check('doc41: <fn-group> emitted', /<fn-group/.test(jats));
  check('doc41: <fn id="..."> with <label>',
    /<fn id="[^"]+">\s*<label>\d+<\/label>/.test(jats));

  // Table rows.
  check('doc41: <table> <thead> <tr> <th> for headers',
    /<thead>\s*<tr>\s*<th>a<\/th>\s*<th>b<\/th>\s*<th>c<\/th>/.test(jats));
  check('doc41: <table> <tbody> <tr> <td> for body rows',
    /<tbody>\s*<tr>\s*<td>1<\/td>\s*<td>2<\/td>\s*<td>3<\/td>/.test(jats));
  check('doc41: second body row present',
    /<td>4<\/td>\s*<td>5<\/td>\s*<td>6<\/td>/.test(jats));

  // Per-section footnote collection (foot-scope default for articles —
  // sections that contain foot-notes get a <fn-group> at section end).
  check('doc41: at least one <fn-group> sits inside a <sec>',
    /<sec[^>]*>[\s\S]*<fn-group[\s\S]*?<\/fn-group>[\s\S]*<\/sec>/.test(jats));

  // Phase 5 slice 5d: DTD validation.
  validateWithXmllint('doc41', jats);
}

// ─── Integration: doc-42 BITS book export (slice 5c) ──────────────────────

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-42-jats-bits-book.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-42-jats-bits-book.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-42-jats-bits-book.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc42: JATS snapshot matches', jats === expected);
  }

  // Spot-checks for the BITS book path.

  check('doc42: BITS doctype declaration',
    jats.includes('BITS-book2.dtd'));
  check('doc42: <book book-type="book" xml:lang="en" dtd-version="2.0" xmlns:xlink=…>',
    /<book book-type="book" xml:lang="en" dtd-version="2\.0" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink">/.test(jats));
  check('doc42: <book-meta> with <book-title-group>',
    jats.includes('<book-meta>') && jats.includes('<book-title-group>'));
  check('doc42: <book-title> emitted',
    /<book-title>A BITS Book for JATS Export<\/book-title>/.test(jats));
  check('doc42: <book-subtitle subtitle> emitted',
    jats.includes('<subtitle>Demonstrating Phase 5 slice 5c book path</subtitle>'));
  check('doc42: <front-matter> region for preface', jats.includes('<front-matter>'));
  check('doc42: <preface> named front-matter element (#4)',
    /<preface[ >]/.test(jats));
  check('doc42: <book-body> region for chapters (#4)',
    jats.includes('<book-body>'));
  check('doc42: <book-part book-part-type="chapter">',
    /<book-part book-part-type="chapter"/.test(jats));
  check('doc42: per-book-part <book-part-meta>',
    jats.includes('<book-part-meta>'));
  check('doc42: <book-back> region for appendix',
    jats.includes('<book-back>'));
  check('doc42: <book-part book-part-type="appendix">',
    /<book-part book-part-type="appendix"/.test(jats));
  check('doc42: edited-volume — per-book-part <contrib-group> for Methods',
    /<book-part book-part-type="chapter"[\s\S]*<book-part-meta>[\s\S]*<contrib-group>[\s\S]*<string-name>Guest Author/.test(jats));
  check('doc42: chapter-scope footnotes collected per book-part (in <back>)',
    /<book-part[\s\S]*?<back>\s*<fn-group/.test(jats));
  // Chapter-prefixed cross-reference text. The exact chapter number depends
  // on how the numbering registry counts book-parts (current behavior
  // counts preface as chapter 1 — see drift finding noted in the
  // slice commit message). Pattern-match the chapter-prefixed shape
  // rather than the specific number.
  check('doc42: chapter-prefixed cross-reference text (figure N.M)',
    /<xref[^>]*rid="fig:intro">figure \d+\.\d+<\/xref>/.test(jats));

  // Book-part titles lifted from pipe content.
  check('doc42: <book-part-title> from <chapter | Introduction> pipe content',
    jats.includes('<title>Introduction</title>'));
  check('doc42: <book-part-title> from <preface | About this Book>',
    jats.includes('<title>About this Book</title>'));
  check('doc42: <book-part-title> from <appendix | Notation>',
    jats.includes('<title>Notation</title>'));

  // Phase 5 slice 5d: DTD validation (BITS 2.0 path).
  validateWithXmllint('doc42', jats);
}

// ─── Integration: multi-file BOOK master → DTD-valid BITS (Slice B / #190) ──
//
// doc42 proves a SINGLE-FILE book exports valid BITS. This proves an ASSEMBLED
// multi-file book master does too: the children (a `<preface src>`, two
// `<chapter src>`, an `<appendix src>`) are stitched into one tree by the
// assembler, and the SAME enscribeToJats book path emits BITS — no separate
// multi-file export route: the command reads the master by render's route (#576). The master-book fixture is shared with render-fixtures
// and the browser/CLI master tests (packages/enscribe/test/fixtures/master-book).

{
  const BOOK_DIR = join(__dirname, '..', '..', 'enscribe', 'test', 'fixtures', 'master-book');
  const jats = exportByCommand(join(BOOK_DIR, 'master-book.emd'));

  const snapshotPath = join(FIXTURES_DIR, 'master-book-bits.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: master-book-bits.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration master-book: BITS snapshot matches', jats === expected);
  }

  // The assembled multi-file book emits the same BITS shape as a single-file book.
  check('master-book: BITS doctype declaration', jats.includes('BITS-book2.dtd'));
  check('master-book: <book book-type="book" …>',
    /<book book-type="book" xml:lang="en" dtd-version="2\.0" xmlns:xlink="http:\/\/www\.w3\.org\/1999\/xlink">/.test(jats));
  check('master-book: <book-title> from the master <meta>',
    jats.includes('<book-title>Field Methods in Savanna Ecology</book-title>'));
  check('master-book: <front-matter> with <preface> (the <preface src> child)',
    jats.includes('<front-matter>') && /<preface[ >]/.test(jats));
  check('master-book: two chapter book-parts in <book-body>',
    jats.includes('<book-body>') &&
    (jats.match(/<book-part book-part-type="chapter"/g) || []).length === 2);
  check('master-book: <book-back> with appendix book-part',
    jats.includes('<book-back>') && /<book-part book-part-type="appendix"/.test(jats));
  check('master-book: per-chapter cross-reference text (figure N.M)',
    /<xref[^>]*rid="fig:transect">figure \d+\.\d+<\/xref>/.test(jats));

  // DTD validation: the assembled book is valid BITS 2.0.
  validateWithXmllint('master-book', jats);
}

// ─── Integration: doc-43 bibliography + external DSLs (slice 5d) ─────────
//
// Article fixture exercising the slice 5d added surface:
//   - <library> with BibTeX content → structured CSL-JSON intermediate
//   - <cite @key> → <xref ref-type="bibr" rid="ref-key">
//   - __bibliography → <ref-list><ref><element-citation> per-field
//     structured citation (author/title/source/year/volume/page/doi)
//   - <mermaid> / <abc> → <fig specific-use="enscribe-dsl-*"> with
//     <alt-text> + <preformat> source preservation
//   - cross-references to mermaid/abc figures resolve through the figure
//     numbering counter shared with other frameables.

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-43-jats-bibliography-dsls.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-43-jats-bibliography-dsls.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-43-jats-bibliography-dsls.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc43: JATS snapshot matches', jats === expected);
  }

  // Bibliography: <ref-list> + per-entry <element-citation>.
  check('doc43: <ref-list> emitted in <back>',
    /<back>[\s\S]*<ref-list>[\s\S]*<\/ref-list>[\s\S]*<\/back>/.test(jats));
  check('doc43: <ref-list> has <title>References</title>',
    /<ref-list>\s*<title>References<\/title>/.test(jats));
  check('doc43: <ref id="ref-Smith2020"> emitted',
    /<ref id="ref-Smith2020">/.test(jats));
  check('doc43: <element-citation publication-type="journal"> for article-journal',
    /<element-citation publication-type="journal">/.test(jats));
  check('doc43: <element-citation publication-type="book"> for book',
    /<element-citation publication-type="book">/.test(jats));
  check('doc43: <element-citation publication-type="confproc"> for paper-conference',
    /<element-citation publication-type="confproc">/.test(jats));

  // Person groups + name structure.
  check('doc43: <person-group person-group-type="author"> for authors',
    /<person-group person-group-type="author">/.test(jats));
  check('doc43: <name><surname>Smith</surname><given-names>Jane</given-names>',
    /<name>\s*<surname>Smith<\/surname>\s*<given-names>Jane<\/given-names>\s*<\/name>/.test(jats));
  check('doc43: second author <name>Doe</name>',
    /<surname>Doe<\/surname>\s*<given-names>John<\/given-names>/.test(jats));

  // Title + source.
  check('doc43: <article-title> for journal article',
    /<article-title>On the Behavior of Elephants<\/article-title>/.test(jats));
  check('doc43: <source> for journal name',
    /<source>Journal of Pachyderm Studies<\/source>/.test(jats));
  check('doc43: book title as <source>',
    /<source>Methods in Field Research<\/source>/.test(jats));

  // Year + volume + issue + pages + DOI + publisher.
  check('doc43: <year> emitted', /<year>2020<\/year>/.test(jats));
  check('doc43: <volume> emitted', /<volume>12<\/volume>/.test(jats));
  check('doc43: <issue> emitted', /<issue>3<\/issue>/.test(jats));
  check('doc43: <fpage> + <lpage> from "45-67"',
    /<fpage>45<\/fpage>\s*<lpage>67<\/lpage>/.test(jats));
  check('doc43: <pub-id pub-id-type="doi"> emitted',
    /<pub-id pub-id-type="doi">10\.1234\/jps\.2020\.45<\/pub-id>/.test(jats));
  check('doc43: <publisher-name> emitted',
    /<publisher-name>Academic Press<\/publisher-name>/.test(jats));
  check('doc43: <publisher-loc> emitted',
    /<publisher-loc>New York<\/publisher-loc>/.test(jats));

  // Citations from the body resolve to bibliography entry ids.
  check('doc43: <xref ref-type="bibr" rid="ref-Smith2020"> in body',
    /<xref ref-type="bibr" rid="ref-Smith2020">/.test(jats));
  check('doc43: <xref ref-type="bibr" rid="ref-Brown2021"> in body',
    /<xref ref-type="bibr" rid="ref-Brown2021">/.test(jats));

  // External DSL emission (mermaid).
  check('doc43: <fig specific-use="enscribe-dsl-mermaid"> for mermaid',
    /<fig[^>]*specific-use="enscribe-dsl-mermaid"/.test(jats));
  check('doc43: mermaid <preformat preformat-type="mermaid-source"> (#4)',
    /<preformat preformat-type="mermaid-source">[\s\S]*graph TD[\s\S]*<\/preformat>/.test(jats));
  check('doc43: mermaid <alt-text> emitted',
    /<alt-text>Mermaid diagram source/.test(jats));
  check('doc43: mermaid <caption> emitted',
    /<fig[^>]*specific-use="enscribe-dsl-mermaid"[\s\S]*<caption>[\s\S]*<p>A simple Mermaid flowchart/.test(jats));

  // External DSL emission (abc).
  check('doc43: <fig specific-use="enscribe-dsl-abc"> for abc',
    /<fig[^>]*specific-use="enscribe-dsl-abc"/.test(jats));
  check('doc43: abc <preformat preformat-type="abc-source"> (#4)',
    /<preformat preformat-type="abc-source">[\s\S]*Twinkle[\s\S]*<\/preformat>/.test(jats));

  // Cross-references to DSL figures resolve through the figure counter.
  check('doc43: <xref ref-type="fig" rid="fig:flow"> resolves',
    /<xref ref-type="fig" rid="fig:flow">/.test(jats));
  check('doc43: <xref ref-type="fig" rid="fig:tune"> resolves',
    /<xref ref-type="fig" rid="fig:tune">/.test(jats));

  // Phase 5 slice 5d: DTD validation against bundled JATS 1.3 DTD.
  validateWithXmllint('doc43', jats);
}

// ─── Integration: doc-44 alpha cross-feature stress monograph (Phase 6) ───
//
// The alpha integration check's cross-feature artifact, exported via the BITS
// book path. In one book it combines the surface no other fixture exercises
// together: BITS book structure (preface / chapters / appendix + edited-volume
// per-book-part author), a <library> bibliography with citations (`<cite>`)
// resolving INSIDE a book (Phase 6 book-bibliography fix — buildCitationIndex
// finds <data> nested in book-body, and the <ref-list> is emitted in
// <book-back>), external DSLs (mermaid + abc), the theorem family, math,
// frameables (fig + CSV table), and per-chapter footnotes (note-scope=chapter
// → per-book-part <fn-group>).

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-44-cross-feature-monograph.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-44-cross-feature-monograph.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-44-cross-feature-monograph.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc44: JATS snapshot matches', jats === expected);
  }

  // BITS book structure (same surface as doc-42).
  check('doc44: BITS doctype declaration', jats.includes('BITS-book2.dtd'));
  check('doc44: <book ... dtd-version="2.0">',
    /<book book-type="book"[^>]*dtd-version="2\.0"[^>]*>/.test(jats));
  check('doc44: <front-matter> region for preface', jats.includes('<front-matter>'));
  check('doc44: <preface> named front-matter element (#4)',
    /<preface[ >]/.test(jats));
  check('doc44: <book-part book-part-type="chapter">',
    /<book-part book-part-type="chapter"/.test(jats));
  check('doc44: <book-back> region for appendix', jats.includes('<book-back>'));
  check('doc44: <book-part book-part-type="appendix">',
    /<book-part book-part-type="appendix"/.test(jats));
  check('doc44: edited-volume per-book-part <contrib-group> (Guest Author)',
    /<contrib-group>[\s\S]*<string-name>Guest Author/.test(jats));
  check('doc44: <book-part-title> from <chapter | Foundations>',
    jats.includes('<title>Foundations</title>'));

  // Bibliography INSIDE a book (Phase 6 fix): <ref-list> emitted in <book-back>.
  check('doc44: <ref-list> emitted', jats.includes('<ref-list>'));
  check('doc44: <ref-list> sits inside <book-back>',
    /<book-back>[\s\S]*<ref-list>[\s\S]*<\/ref-list>[\s\S]*<\/book-back>/.test(jats));
  check('doc44: <ref id="ref-Benson2007"> emitted', /<ref id="ref-Benson2007">/.test(jats));
  check('doc44: <element-citation publication-type="book"> for Benson2007',
    /<element-citation publication-type="book">/.test(jats));
  check('doc44: <element-citation publication-type="journal"> for Sethares1993',
    /<element-citation publication-type="journal">/.test(jats));
  check('doc44: <xref ref-type="bibr" rid="ref-Benson2007"> in body',
    /<xref ref-type="bibr" rid="ref-Benson2007">/.test(jats));
  check('doc44: <xref ref-type="bibr" rid="ref-Sethares1993"> in body',
    /<xref ref-type="bibr" rid="ref-Sethares1993">/.test(jats));

  // Theorem family: definition (own counter) + theorem + proof (unnumbered).
  check('doc44: theorem → <statement content-type="theorem">',
    /<statement content-type="theorem"/.test(jats));
  check('doc44: definition → <statement content-type="definition">',
    /<statement content-type="definition"/.test(jats));
  check('doc44: proof → <statement content-type="proof">',
    /<statement content-type="proof"/.test(jats));

  // Frameable CSV table → <table-wrap><table>.
  check('doc44: CSV table → <table-wrap>', /<table-wrap/.test(jats));
  check('doc44: CSV table → <table> with rows', /<table>[\s\S]*?<tr>/.test(jats));

  // External DSLs (same surface as doc-43).
  check('doc44: <fig specific-use="enscribe-dsl-mermaid">',
    /<fig[^>]*specific-use="enscribe-dsl-mermaid"/.test(jats));
  check('doc44: <fig specific-use="enscribe-dsl-abc">',
    /<fig[^>]*specific-use="enscribe-dsl-abc"/.test(jats));
  check('doc44: mermaid <preformat preformat-type="mermaid-source"> (#4)',
    /<preformat preformat-type="mermaid-source">/.test(jats));
  check('doc44: abc <preformat preformat-type="abc-source"> (#4)',
    /<preformat preformat-type="abc-source">/.test(jats));

  // Chapter-prefixed cross-references (per-chapter counter resets).
  check('doc44: chapter-prefixed figure cross-reference (figure N.M)',
    /<xref[^>]*rid="fig:circle">figure \d+\.\d+<\/xref>/.test(jats));
  check('doc44: chapter-prefixed table cross-reference (table N.M)',
    /<xref[^>]*rid="tab:ratios">table \d+\.\d+<\/xref>/.test(jats));

  // Per-chapter footnotes: chapter-scope notes collected per book-part.
  check('doc44: per-book-part footnotes (<book-part> ... <back> <fn-group>)',
    /<book-part[\s\S]*?<back>\s*<fn-group/.test(jats));

  // DTD validation (BITS 2.0 path).
  validateWithXmllint('doc44', jats);
}

// ─── Integration: doc-45 inline SVG figure → JATS <graphic> data URI (#86) ──

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-45-jats-svg-figure.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-45-jats-svg-figure.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-45-jats-svg-figure.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc45: JATS snapshot matches', jats === expected);
  }

  // #86: a captioned/numbered inline <svg> exports as <fig> with a <label>, a
  // <caption>, and a self-contained <graphic> whose xlink:href is a base64 SVG
  // data URI — valid (was a DTD-invalid placeholder) and lossless (was dropped).
  check('doc45: <fig id="fig:circle">', jats.includes('<fig id="fig:circle">'));
  check('doc45: numbered <label>', jats.includes('<label>1</label>'));
  check('doc45: <caption> carries the caption text', jats.includes('<p>A blue circle.</p>'));
  check('doc45: no DTD-invalid placeholder <graphic specific-use="inline-svg">',
    !jats.includes('specific-use="inline-svg"'));
  const gm = jats.match(/<graphic xlink:href="data:image\/svg\+xml;base64,([^"]+)"\/>/);
  check('doc45: <graphic> carries an SVG base64 data-URI xlink:href', !!gm);
  if (gm) {
    const decoded = Buffer.from(gm[1], 'base64').toString('utf8');
    check('doc45: data URI is lossless (full <svg> + the <circle> survive)',
      decoded.includes('<svg ') && decoded.includes('<circle') && decoded.includes('fill="blue"'));
  }

  // DTD validation — the gate this whole fix exists to clear (#86 / #31).
  validateWithXmllint('doc45', jats);
}

// ─── Integration: doc-46 book section/appendix numbering → JATS labels (#57) ─

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-46-jats-section-numbering.emd'), 'utf8');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-46-jats-section-numbering.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-46-jats-section-numbering.xml)');
  } else {
    const expected = readFileSync(snapshotPath, 'utf8');
    check('integration doc46: JATS snapshot matches', jats === expected);
  }

  // #57: book defaults on. Chapter/appendix headings get a <label> in their
  // <book-part-meta><title-group> (before <title>); sections get a <sec><label>.
  check('doc46: chapter book-part numbered (<label>1</label>)', jats.includes('<label>1</label>'));
  check('doc46: appendix book-part lettered (<label>A</label>)', jats.includes('<label>A</label>'));
  check('doc46: chapter section <sec> label 1.1', jats.includes('<label>1.1</label>'));
  check('doc46: appendix section <sec> label A.1', jats.includes('<label>A.1</label>'));
  // The <label> lives inside <title-group> before <title> (BITS-valid placement).
  check('doc46: <title-group> carries label before title',
    /<title-group>\s*<label>[^<]+<\/label>\s*<title>/.test(jats));

  validateWithXmllint('doc46', jats);
}

// ─── Integration: doc-55 data-table cell parsing → JATS (#21) ───────────────

{
  const src = readFileSync(join(FIXTURES_DIR, 'document-55-table-cell-parse.emd'), 'utf8');

  // The real pipeline assembly, so the table-cell-parse plugin + cite/xref
  // resolution run in their proper order — the test can't drift from the shipped
  // pipeline (#144).
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-55-table-cell-parse.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-55-table-cell-parse.xml)');
  } else {
    check('integration doc55: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // #21: a parsed column parses in JATS as well as HTML — the archival channel
  // carries the semantics (a link is an <ext-link>, a cross-reference an <xref>, a cite
  // an <xref ref-type="bibr">, inline code <monospace>, inline math <inline-formula>).
  check('doc55: parsed cell link → <ext-link>', /<ext-link[^>]*>the site<\/ext-link>/.test(jats));
  check('doc55: cross-reference in cell → <xref ref-type="fig">',
    jats.includes('<xref ref-type="fig" rid="fig:plot">figure 1</xref>'));
  check('doc55: cite in cell → <xref ref-type="bibr">',
    /<xref ref-type="bibr"[^>]*>smith2020<\/xref>/.test(jats));
  check('doc55: inline code in cell → <monospace>', jats.includes('<monospace>inline code</monospace>'));
  check('doc55: inline math in cell → <inline-formula>',
    jats.includes('<inline-formula><tex-math><![CDATA[x^2]]></tex-math></inline-formula>'));
  // Literal columns stay literal (escaped) in JATS — data payload untouched.
  check('doc55: literal value cell unchanged', jats.includes('<td>3.14</td>'));
  check('doc55: -parse-text cell stays literal in JATS',
    jats.includes('&lt;a https://example.org | this&gt; is not a link'));

  validateWithXmllint('doc55', jats);
}

// ─── Integration: doc-74 a Markdown table in two spellings → JATS (#478) ─────

{
  // ONE fixture, in the enscribe package (its HTML golden lives there); the JATS golden is here.
  const src = readFileSync(
    join(FIXTURES_DIR, '..', '..', '..', 'enscribe', 'test', 'fixtures', 'document-74-markdown-table-two-spellings.emd'),
    'utf8',
  );
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-74-markdown-table-two-spellings.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-74-markdown-table-two-spellings.xml)');
  } else {
    check('integration doc74: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // The bare table and <table md>…</table> export the same inner <table>: one reader read
  // both, and the emitter is handed the same cells. (Before #478 the tagged one exported as
  // `<!-- unsupported table format for JATS export: md -->` in an empty, DTD-invalid <table>.)
  const inner = (jats.match(/<table>[\s\S]*?<\/table>/g) ?? [])
    // the two tables' footnotes are fn 1 and fn 2; nothing else may differ
    .map((t) => t.replace(/note(ref)?-\d+/g, 'note$1-N').replace(/>\d+<\/xref>/g, '>N</xref>'));
  check('doc74: four tables exported', inner.length === 4);
  check('doc74: the tagged table exports the same <table> as the bare one', inner[1] === inner[0]);
  check('doc74: no "unsupported table format" placeholder', !jats.includes('unsupported table format'));
  check('doc74: a tagged cell\'s emphasis → <italic>/<bold>',
    (jats.match(/<td><italic>stressed<\/italic> and <bold>strong<\/bold><\/td>/g) ?? []).length === 2);
  check('doc74: a tagged cell\'s math → <inline-formula>',
    (jats.match(/<td><inline-formula><tex-math><!\[CDATA\[E = mc\^2\]\]><\/tex-math><\/inline-formula><\/td>/g) ?? []).length === 2);
  check('doc74: the parse flags change nothing in JATS',
    (jats.match(/<td><italic>italic<\/italic><\/td>/g) ?? []).length === 4);

  validateWithXmllint('doc74', jats);
}

// ─── Integration: doc-75 number only what is labelled → JATS (#499) ──────────

{
  // ONE fixture, in the enscribe package (its HTML golden lives there); the JATS golden is here.
  const src = readFileSync(
    join(FIXTURES_DIR, '..', '..', '..', 'enscribe', 'test', 'fixtures', 'document-75-number-labeled.emd'),
    'utf8',
  );
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-75-number-labeled.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-75-number-labeled.xml)');
  } else {
    check('integration doc75: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // The exporter writes <label> exactly when the element was numbered, so the labels show
  // the one decision: the labelled element of each kind, plus the +numbered equation.
  const labelsOf = (open, close) => (jats.match(new RegExp(`<${open}[\\s\\S]*?</${close}>`, 'g')) ?? [])
    .map((el) => (el.match(/^<[^>]*>\s*<label>([^<]*)<\/label>/) ?? [])[1] ?? null);
  check('doc75: equations — (1) on the labelled one, none on the unlabelled one, (2) on the +numbered one',
    JSON.stringify(labelsOf('disp-formula', 'disp-formula')) === JSON.stringify(['(1)', null, '(2)']));
  check('doc75: figures — a label on the labelled one only; -numbered wins on fig:sketch',
    JSON.stringify(labelsOf('fig[ >]', 'fig')) === JSON.stringify(['1', null, null]));
  check('doc75: tables — a label on the labelled one only',
    JSON.stringify(labelsOf('table-wrap', 'table-wrap')) === JSON.stringify(['1', null]));
  check('doc75: theorems — "Theorem 1." on the labelled one only',
    (jats.match(/<label>Theorem \d+\.<\/label>/g) ?? []).join() === '<label>Theorem 1.</label>');
  check('doc75: boxes — "Box 1." on the labelled one only (the kind is off by default)',
    (jats.match(/<label>Box \d+\.<\/label>/g) ?? []).join() === '<label>Box 1.</label>');
  check('doc75: an unnumbered labelled figure keeps its id', jats.includes('<fig id="fig:sketch">'));

  validateWithXmllint('doc75', jats);
}

// ─── Integration: doc-79 the names the code and math signs stand for → JATS (#488) ──
{
  const src = readFileSync(join(FIXTURES_DIR, '..', '..', '..', 'enscribe', 'test', 'fixtures', 'document-79-code-and-math-names.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));
  check('doc79: no formula and no code is empty', !/CDATA\[\s*\]\]>|<monospace>\s*<\/monospace>/.test(jats));
  check('doc79: <display-math> exports its mathematics', /<disp-formula id="eqn:named">\s*<label>\(1\)<\/label>\s*<tex-math><!\[CDATA\[e = m c\^2\]\]>/.test(jats));
  check('doc79: the code sign, as code', jats.includes('<monospace>&lt;`x`&gt;</monospace>'));
  validateWithXmllint('doc79', jats);
}

// ─── Integration: doc-77 the number alone, <xref format=number> → JATS (#540) ──

{
  // ONE fixture, in the enscribe package (its HTML golden lives there); the JATS golden is here.
  const src = readFileSync(
    join(FIXTURES_DIR, '..', '..', '..', 'enscribe', 'test', 'fixtures', 'document-77-xref-format-number.emd'),
    'utf8',
  );
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-77-xref-format-number.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-77-xref-format-number.xml)');
  } else {
    check('integration doc77: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // The exporter writes the reference's text into the <xref>, so the text the resolver made is
  // what JATS carries: the word and the number by default, the number alone with format=number.
  check('doc77: a reference without format exports its word and number',
    jats.includes('<xref ref-type="disp-formula" rid="eqn:model">equation 1</xref>'));
  check('doc77: Equation <xref format=number> exports as Equation <xref>1</xref>',
    jats.includes('Equation <xref ref-type="disp-formula" rid="eqn:model">1</xref>'));
  check('doc77: Figure <xref format=number> exports as Figure <xref>1</xref>',
    jats.includes('Figure <xref ref-type="fig" rid="fig:scatter">1</xref>'));

  validateWithXmllint('doc77', jats);

  // On import, each <xref> comes back as an Enscribe <xref> to the same target. The importer does not read
  // an <xref>'s text, so `format` does not come back: that loss is recorded on #513, and is not
  // pinned here.
  const exported = [...jats.matchAll(/<xref ref-type="[^"]*" rid="([^"]+)">/g)].map((m) => m[1]);
  const imported = [];
  (function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.tagname === 'xref') imported.push(n.atRefs?.[0] ?? null);
    for (const c of n.children ?? []) walk(c);
    for (const c of Array.isArray(n.content) ? n.content : []) walk(c);
  })(importJats(jats));
  check('doc77 import: every <xref> comes back as an Enscribe <xref> to the same target, in order',
    exported.length === 14 && JSON.stringify(imported) === JSON.stringify(exported));
}

// ─── A Markdown table's header cells → JATS (#478) ───────────────────────────

{
  // A header cell is an ordinary cell: the emitter writes a <th> the way it writes a <td>,
  // so header markup exports as inline JATS, in both spellings alike. (It was flattened to
  // text; a header cell that was only a tag exported as an empty <th>.)
  const head = ['<meta type=article>', '  <title | Header cells>', '  <author | Test Author>', '</meta>', ''];
  const rows = ['| *stressed* | $Z_{I,1}$ | <b>bold</b> | Plain |', '|---|---|---|---|', '| 1 | 2 | 3 | 4 |'];
  const exported = (lines) => {
    const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
    return enscribeToJats(proc.runSync(proc.parse([...head, ...lines, ''].join('\n'))));
  };
  const bare = exported(rows);
  const tagged = exported(['<table md>', ...rows, '</table>']);
  const table = (xml) => (xml.match(/<table>[\s\S]*?<\/table>/) ?? [null])[0];

  check('header cells: emphasis → <th><italic>', bare.includes('<th><italic>stressed</italic></th>'));
  check('header cells: math → <th><inline-formula>',
    bare.includes('<th><inline-formula><tex-math><![CDATA[Z_{I,1}]]></tex-math></inline-formula></th>'));
  check('header cells: a tag → <th><bold>', bare.includes('<th><bold>bold</bold></th>'));
  check('header cells: a plain header cell is escaped text', bare.includes('<th>Plain</th>'));
  check('header cells: the tagged table exports the same <table> as the bare one',
    table(bare) !== null && table(tagged) === table(bare));
  validateWithXmllint('header-cells', bare);
}

// ─── Integration: doc-56 import → re-export, cell content survives + DTD-valid (#105) ─

{
  const xml = readFileSync(join(FIXTURES_DIR, 'document-56-jats-cell-content.xml'), 'utf8');
  // Import JATS → run the real pipeline (cell-parse + resolution) → re-export.
  const tree = buildEnscribePipeline({ assetsDir: FIXTURES_DIR }).runSync(importJats(xml));
  const jats = enscribeToJats(tree);

  // A formula / citation / footnote authored inside a <table-wrap> cell survives
  // the import → re-export round-trip into the archival channel.
  check('doc56: cell formula → <inline-formula> in re-export', jats.includes('<inline-formula>'));
  check('doc56: cell citation → <xref ref-type="bibr"> in re-export', /<xref ref-type="bibr"/.test(jats));
  check('doc56: cell footnote → <xref ref-type="fn"> in re-export', /<xref ref-type="fn"/.test(jats));
  validateWithXmllint('doc56', jats);
}

// ─── Integration: doc-57 complex (HTML-layout) table re-export, DTD-valid (#106) ─

{
  const xml = readFileSync(join(FIXTURES_DIR, 'document-57-jats-complex-table.xml'), 'utf8');
  const tree = buildEnscribePipeline({ assetsDir: FIXTURES_DIR }).runSync(importJats(xml));
  const jats = enscribeToJats(tree);

  // The complex table re-exports as a real grid (replacing the old comment
  // placeholder) — spans preserved, cell content converted, no raw verbatim JATS.
  check('doc57: complex table → real <table-wrap>/<table> grid (not placeholder)',
    jats.includes('<table-wrap') && !/<!-- table data; format=raw -->/.test(jats));
  check('doc57: header spans preserved in re-export',
    /<th[^>]*rowspan="2"/.test(jats) && /<th[^>]*colspan="2"/.test(jats));
  check('doc57: cell formula → <inline-formula> in re-export', jats.includes('<inline-formula>'));
  check('doc57: cell cross-reference → <xref ref-type="table"> in re-export', /<xref ref-type="table"/.test(jats));
  check('doc57: cell citation → <xref ref-type="bibr"> in re-export', /<xref ref-type="bibr"/.test(jats));
  validateWithXmllint('doc57', jats);
}

// ─── #107: imported <date> re-exports as a valid <pub-date> ─────────────────

{
  const mk = (dateXml) => `<article article-type="research-article" xml:lang="en" dtd-version="1.3">
<front><article-meta>
<title-group><article-title>Date round-trip</article-title></title-group>
<contrib-group><contrib contrib-type="author"><string-name>A. Author</string-name></contrib></contrib-group>
${dateXml}
<abstract><p>An abstract.</p></abstract>
</article-meta></front>
<body><sec id="s"><title>S</title><p>Body.</p></sec></body>
</article>`;
  const toJats = (xml) => enscribeToJats(buildEnscribePipeline({}).runSync(importJats(xml)));

  // Full date → <year>/<month>/<day> child elements (month/day zero-padded by the
  // importer), positioned before <abstract>; the broken path emitted an invalid
  // `<pub-date or date (in history)>` with the bare date string as text.
  const full = toJats(mk('<pub-date pub-type="epub"><year>2020</year><month>3</month><day>1</day></pub-date>'));
  check('doc107: full date → <pub-date><year><month><day>',
    /<pub-date><year>2020<\/year><month>03<\/month><day>01<\/day><\/pub-date>/.test(full));
  check('doc107: <pub-date> emitted before <abstract>', full.indexOf('<pub-date>') < full.indexOf('<abstract>') && full.includes('<pub-date>'));
  check('doc107: no malformed "pub-date or date" tag', !/pub-date or date/.test(full));
  validateWithXmllint('doc107-full', full);

  // Year-only → <year> only, still valid.
  const yearOnly = toJats(mk('<pub-date><year>1999</year></pub-date>'));
  check('doc107: year-only → <pub-date><year> only',
    /<pub-date><year>1999<\/year><\/pub-date>/.test(yearOnly));
  validateWithXmllint('doc107-year', yearOnly);
}

// ─── heading-is-a-section + title-from-<meta>; JATS "Untitled" default ──────
// A document with no <meta> title is a valid authoring choice: the article title
// comes only from <meta>. It renders with no title and does not error; its JATS
// export fills the required <article-title> with the "Untitled" placeholder so
// the output stays DTD-valid. (See idioms.md + pipeline.md "Stage 5'".)
{
  const src = [
    '<meta type=article>',
    '  <author | A. Author>',
    '</meta>',
    '',
    '# A Section',
    '',
    'Body text with no document title.',
    '',
  ].join('\n');

  // Display: renders with no <article-title>, and does not throw.
  let html = '';
  let threw = false;
  try {
    html = String(buildEnscribePipeline({}).processSync(src));
  } catch {
    threw = true;
  }
  check('no-title: HTML render does not error', !threw);
  check('no-title: HTML has no <article-title> (blank title is a valid choice)',
    !/<article-title\b/.test(html));
  check('no-title: the heading became a <section-title>, not the title',
    /<section-title>\s*<h2>A Section<\/h2>/.test(html));

  // JATS export via the real pipeline (#144).
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  check('no-title: JATS fills <article-title>Untitled</article-title>',
    jats.includes('<article-title>Untitled</article-title>'));
  check('no-title: the heading is a <sec> <title>, not the article title',
    jats.includes('<title>A Section</title>'));
  validateWithXmllint('no-title-untitled', jats);
}

// ─── #136: a meta-LESS article still emits a valid <front> ──────────────────
// JATS `article-full-model` is `(processing-meta?, front, body?, …)` — `front`
// is REQUIRED (no `?`). A document with no <meta> at all has no `article-front`
// node, so the export used to emit no <front> and produced DTD-INVALID output
// (an <article> opening straight onto <body>). The fix emits a minimal valid
// front unconditionally: <front><article-meta><title-group><article-title> with
// the UNTITLED_TITLE placeholder. (The title-less-but-meta-PRESENT case is the
// "no-title" block above; this is the stronger no-meta-at-all case.)
{
  const src = [
    '# A Section',
    '',
    'Body text with no <meta> at all.',
    '',
  ].join('\n');

  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  check('no-meta: <front> emitted (it is required by article-full-model)',
    /<front>/.test(jats));
  check('no-meta: <front> precedes <body> (DTD order)',
    jats.indexOf('<front>') >= 0 && jats.indexOf('<front>') < jats.indexOf('<body>'));
  check('no-meta: <article-meta> with a real <title-group>, not a bare <article-meta/>',
    jats.includes('<title-group>') && !jats.includes('<article-meta/>'));
  check('no-meta: <article-title> filled with the Untitled placeholder',
    jats.includes('<article-title>Untitled</article-title>'));
  check('no-meta: the heading is a <sec> <title>, not the article title',
    jats.includes('<title>A Section</title>'));
  validateWithXmllint('no-meta-front', jats);
}

// ─── #137: <list> construct → JATS <list> ─────────────────────────────────
//
// Built through buildEnscribePipeline (the canonical assembly the real CLI export
// path runs), so the gate makes every list the `<list>` tag holding `<li>` tags
// (#484), which the exporter emits as <list list-type="bullet|order">.
{
  const src = [
    '<meta type=article>',
    '<title | Lists>',
    '</meta>',
    '',
    '<list>',
    '<li> first item',
    '<li> second item',
    '</list>',
    '',
    '<list ordered>',
    '<li> step one',
    '<li> step two',
    '</list>',
  ].join('\n');
  const proc = buildEnscribePipeline();
  const tree = proc.runSync(proc.parse(src));
  const jats = enscribeToJats(tree);

  check('doc137: <list> → <list list-type="bullet">',
    jats.includes('<list list-type="bullet">'));
  check('doc137: <list ordered> → <list list-type="order">',
    jats.includes('<list list-type="order">'));
  check('doc137: item lowers to <list-item><p>…</p>',
    /<list-item>\s*<p>first item<\/p>\s*<\/list-item>/.test(jats));
  check('doc137: no <ul>/<ol> leak into JATS',
    !jats.includes('<ul>') && !jats.includes('<ol>'));
  validateWithXmllint('doc137-lists', jats);
}

// ─── #616: a heading in a list's item → a line in the <list-item>, valid JATS ─────
//
// The gate groups a list's items before section nesting (#484), so a heading in an item stays in its item, and the
// content check shows it as an ordinary line; the next item stays an item. JATS writes the line as a paragraph of
// the item, where the format allows it, and the export is valid.
{
  const src = [
    '<meta type=article>',
    '<title | A heading in an item>',
    '</meta>',
    '',
    '<list>',
    '<li> ## A heading',
    '<li> the second item',
    '</list>',
  ].join('\n');
  const proc = buildEnscribePipeline();
  const tree = proc.runSync(proc.parse(src));
  const jats = enscribeToJats(tree);
  const items = jats.match(/<list-item>[\s\S]*?<\/list-item>/g) ?? [];
  check('doc616: the list keeps its two items', items.length === 2 && items[1].includes('the second item'));
  check('doc616: the heading is a line of its item, no section', items[0]?.includes('A heading') && !jats.includes('<sec'));
  validateWithXmllint('doc616-heading-in-item', jats);
}

// ─── #484: a tight item's words, a tag among them, are one <p> of its <list-item>; its id is the item's ───────────
{
  const src = ['<meta type=article>', '<title | Items>', '</meta>', '', '<list>', '<li #first | Press <kbd | Enter> now.>', '<li> Write to <email | me@example.org> today.', '</list>'].join('\n');
  const proc = buildEnscribePipeline();
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));
  const items = jats.match(/<list-item[^>]*>[\s\S]*?<\/list-item>/g) ?? [];
  check('doc484: each tight item is one <p>, its tags inside it', items.length === 2 && items.every((it) => (it.match(/<p>/g) ?? []).length === 1));
  check('doc484: an item keeps its id', /<list-item id="first">/.test(jats));
  validateWithXmllint('doc484-tight-items', jats);
}

// ─── #100: article appendices → <app-group> / <app> in <back> ───────────────
//
// Built through the full pipeline (buildEnscribePipeline → enscribeToJats), so
// numbering letters the appendices (#57).
{
  const src = [
    '<meta type=article>', '<title | Appendix Test>', '</meta>', '',
    '<config number-sections=true />', '',
    '# Intro', '', 'See <xref @app:a>.', '',
    '<appendix #app:a | Notation>', '', 'Body of A.', '', '## Symbols', '', 'Sub content.', '',
    '<appendix #app:b | Sources>', '', 'Body of B.',
  ].join('\n');
  const proc = buildEnscribePipeline();
  const tree = proc.runSync(proc.parse(src));
  const jats = enscribeToJats(tree);

  check('doc100-appendices: <app-group> present in <back>', jats.includes('<app-group>'));
  check('doc100-appendices: both appendices in ONE <app-group>',
    (jats.match(/<app-group>/g) || []).length === 1 && (jats.match(/<app id=/g) || []).length === 2);
  check('doc100-appendices: <app id="app:a"> with <label>A</label> + <title>',
    /<app id="app:a">\s*<label>A<\/label>\s*<title>Notation<\/title>/.test(jats));
  check('doc100-appendices: <app id="app:b"> lettered B',
    /<app id="app:b">\s*<label>B<\/label>\s*<title>Sources<\/title>/.test(jats));
  check('doc100-appendices: appendix sub-section → <sec> labelled A.1',
    /<sec>\s*<label>A\.1<\/label>\s*<title>Symbols<\/title>/.test(jats));
  check('doc100-appendices: no <book-part> leaks into article JATS', !jats.includes('<book-part'));
  validateWithXmllint('doc100-appendices', jats);
}

// ─── #333: position drives the JATS element — a footnote → <fn>, a margin note ─
//          → <boxed-text content-type="marginnote">; both round-trip (element →
//          position, NOT numbering — numbering is independent).
{
  const src = [
    '<meta type=article>', '<title | Margin note Test>', '</meta>', '',
    '# Intro', '',
    'A claim<note | A footnote body.>. A remark.<note #m1 position=margin | An aside set in the margin.> It holds.',
  ].join('\n');
  const proc = buildEnscribePipeline();
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  check('doc-margin-note: position=margin → <boxed-text content-type="marginnote"> (number rides as a label)',
    /<boxed-text id="m1" content-type="marginnote"><label>2<\/label><p>An aside set in the margin\.<\/p><\/boxed-text>/.test(jats));
  check('doc-margin-note: the margin note is emitted at the authored position, not in the fn-group',
    /A remark\.<boxed-text/.test(jats) && !/<fn-group[\s\S]*content-type="marginnote"/.test(jats));
  check('doc-margin-note: a foot/end note is still a <fn>',
    /<fn id="note-1">\s*<label>1<\/label>\s*<p>A footnote body\.<\/p>\s*<\/fn>/.test(jats));
  validateWithXmllint('doc-margin-note', jats);

  // Round-trip JATS → enscribe: the footnote reads back as <note>; the margin note
  // as <note position=margin>. Element → position; numbering is NOT inferred.
  const back = importJats(jats);
  const notes = [];
  (function walk(n){ if(!n||typeof n!=='object')return; if(n.tagname==='note')notes.push(n); for(const c of n.children??[])walk(c); for(const c of n.content??[])walk(c); })(back);
  check('doc-margin-note round-trip: two notes recovered', notes.length === 2);
  check('doc-margin-note round-trip: the footnote → <note> (default position)',
    notes.some((n) => !n.kwargs?.position && !n.kwargs?.placement));
  check('doc-margin-note round-trip: the margin note → <note position=margin>',
    notes.some((n) => n.kwargs?.position === 'margin'));
}

// ─── Integration: doc-59 structured contributors (#349) ───────────────────
// A casual + a structured author, and a casual + a structured editor. Structured
// contributors emit a NAME-ONLY <string-name> plus <contrib-id>/<aff> (not a
// concatenation of all descendant text); casual ones are unchanged. Both roles
// round-trip back to the child-tag form.
{
  const src = readFileSync(join(FIXTURES_DIR, 'document-59-jats-structured-contributors.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-59-jats-structured-contributors.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-59-jats-structured-contributors.xml)');
  } else {
    check('integration doc59: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // Casual contributors — <string-name> only, unchanged.
  check('doc59: casual author → name-only <string-name>',
    jats.includes('<string-name>Ada Lovelace</string-name>'));
  check('doc59: casual editor → <contrib contrib-type="editor"> name-only',
    /<contrib contrib-type="editor">\s*<string-name>Grace Hopper<\/string-name>\s*<\/contrib>/.test(jats));
  // Structured author — NAME-ONLY string-name (not "Jane GoodallCambridge…"), + contrib-id + aff.
  check('doc59: structured author <string-name> is the NAME ONLY',
    jats.includes('<string-name>Jane Goodall</string-name>') && !jats.includes('Jane GoodallCambridge'));
  check('doc59: structured author orcid → <contrib-id contrib-id-type="orcid">',
    jats.includes('<contrib-id contrib-id-type="orcid">0000-0001-2345-6789</contrib-id>'));
  check('doc59: structured author affiliation → <aff>',
    jats.includes('<aff>Cambridge University</aff>'));
  // Structured editor — role → contrib-type, name-only, aff.
  check('doc59: structured editor → contrib-type="series-editor" + name-only + <aff>',
    /<contrib contrib-type="series-editor">\s*<string-name>Alan Turing<\/string-name>\s*<aff>Manchester<\/aff>\s*<\/contrib>/.test(jats));

  validateWithXmllint('doc59', jats);

  // Round-trip — structured contributors reconstruct to the child-tag form; casual stay text.
  const back = importJats(jats);
  const contribs = [];
  (function walk(n){ if(!n||typeof n!=='object')return; if(n.tagname==='author'||n.tagname==='editor')contribs.push(n); for(const c of n.children??[])walk(c); for(const c of n.content??[])walk(c); })(back);
  const kidTags = (n) => (n.content ?? n.children ?? []).filter((c)=>c&&c.tagname).map((c)=>c.tagname);
  check('doc59 round-trip: 2 authors + 2 editors recovered',
    contribs.filter((c)=>c.tagname==='author').length===2 && contribs.filter((c)=>c.tagname==='editor').length===2);
  check('doc59 round-trip: structured author → <name>/<affiliation>/<orcid> children',
    contribs.some((c)=>c.tagname==='author' && ['name','affiliation','orcid'].every((t)=>kidTags(c).includes(t))));
  check('doc59 round-trip: structured editor → role=series-editor + <name>/<affiliation>',
    contribs.some((c)=>c.tagname==='editor' && c.kwargs?.role==='series-editor' && ['name','affiliation'].every((t)=>kidTags(c).includes(t))));
  check('doc59 round-trip: casual author stays text (no child tags)',
    contribs.some((c)=>c.tagname==='author' && kidTags(c).length===0));
}

// ─── Integration: doc-58 <data> asset export (#190 slice 4) ───────────────
// The JATS exporter consumes the same shared canonical tree that
// enscribeAssetResolution already rewrote (interpreter step 5.8), so a body
// <fig src="@id"> arrives with its src already resolved — embedded to a data:
// URI, external to the (rebased) path — and emitFigureJats emits the right
// <graphic xlink:href> with no asset-specific code. This pins that, the DTD
// validity of an embedded-asset data: URI (the inline-SVG precedent), and that
// an unresolved @id does not leak into the export.
{
  const src = readFileSync(join(FIXTURES_DIR, 'document-58-jats-assets-article.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));

  const snapshotPath = join(FIXTURES_DIR, 'document-58-jats-assets-article.xml');
  if (UPDATE_SNAPSHOTS || !existsSync(snapshotPath)) {
    writeFileSync(snapshotPath, jats, 'utf8');
    console.log('  (wrote snapshot: document-58-jats-assets-article.xml)');
  } else {
    check('integration doc58: JATS snapshot matches', jats === readFileSync(snapshotPath, 'utf8'));
  }

  // Embedded raster → a png data: URI on <graphic xlink:href>.
  check('doc58: embedded png → <graphic xlink:href="data:image/png;base64,…">',
    /<fig id="fig:photo">[\s\S]*?<graphic xlink:href="data:image\/png;base64,iVBORw0KGgo[^"]*"\/>/.test(jats));
  // Embedded vector → a svg+xml data: URI (the <fig> src branch, NOT the inline-<svg> branch).
  check('doc58: embedded svg → <graphic xlink:href="data:image/svg+xml;base64,…">',
    /<fig id="fig:vector">[\s\S]*?<graphic xlink:href="data:image\/svg\+xml;base64,PHN2Zy8\+"\/>/.test(jats));
  // External → the declared path on <graphic xlink:href> (a plain path, not data:).
  check('doc58: external → <graphic xlink:href="figures/chart.png">',
    /<fig id="fig:chart">[\s\S]*?<graphic xlink:href="figures\/chart\.png"\/>/.test(jats));
  // Duplicate placement: the asset is placed twice → two <graphic>s, exactly one id="fig:photo".
  check('doc58: re-placed asset → exactly one id="fig:photo"',
    (jats.match(/\bid="fig:photo"/g) || []).length === 1);   // \b excludes <xref rid="…">; DTD-valid confirms no duplicate ID
  check('doc58: re-placed asset → its data: URI appears twice (both placements export)',
    (jats.match(/data:image\/png;base64,iVBORw0KGgo/g) || []).length === 2);
  // Enscribe's <xref>s resolve to JATS's <xref> against the placed figures (id present → DTD-valid IDREFS).
  check('doc58: <xref @fig:photo> → <xref rid="fig:photo">', /<xref [^>]*rid="fig:photo"/.test(jats));
  // An unresolved @id does not leak a broken <graphic> or an error element into the export.
  check('doc58: unresolved @undeclared does not leak into JATS',
    !/undeclared|asset-error|could not resolve/i.test(jats) && !/xlink:href="@/.test(jats));
  validateWithXmllint('doc58', jats);
}

// ─── Integration: cross-file external asset → BITS (#190 slice 4) ─────────
// An external <fig #id src=…> declared in a SUBDIRECTORY chapter is rebased
// master-relative on assembly; exporting the assembled book to BITS carries that
// rebased path straight onto <graphic xlink:href>, and the book is BITS DTD-valid.
{
  const EXT_DIR = join(FIXTURES_DIR, 'master-asset-ext');
  const bits = exportByCommand(join(EXT_DIR, 'master.emd'));

  check('book-asset-ext: BITS doctype', bits.includes('BITS-book2.dtd'));
  check('book-asset-ext: cross-file external → <graphic xlink:href="parts/diagram.svg">',
    /<fig id="fig:diagram">[\s\S]*?<graphic xlink:href="parts\/diagram\.svg"\/>/.test(bits));
  check('book-asset-ext: no <data> and no raw @-src leaked into BITS',
    !/<data\b/.test(bits) && !/xlink:href="@/.test(bits));
  validateWithXmllint('book-asset-ext', bits);
}

// ─── Integration: cross-file EMBEDDED asset → BITS (#190 slice 4) ──────────
// The embedded cross-chapter happy path in BITS: an asset declared in chapter 1's
// <data> exports as a data: URI <graphic> at its placement in chapter 2, with a
// chapter-prefixed <label> (2.1). NOTE (slice-4 critic finding, surfaced not fixed):
// this fixture also declares the same id in both chapters, whose duplicate-
// DECLARATION collision flag IS visible in the HTML projection
// (master-document.test.js) but is currently NOT surfaced in JATS/BITS — the same
// omission as an unresolved @id (doc58 above). Whether the canonical archival
// format should carry that integrity warning is an open #190 design question; this
// slice leaves the behavior unchanged and asserts nothing on the flag either way.
{
  const BOOK_DIR = join(FIXTURES_DIR, 'master-asset-book');
  const bits = exportByCommand(join(BOOK_DIR, 'master.emd'));

  check('book-asset-emb: BITS doctype', bits.includes('BITS-book2.dtd'));
  check('book-asset-emb: embedded cross-chapter asset → <graphic xlink:href="data:image/png;base64,…">',
    /<fig id="fig:scatter">[\s\S]*?<graphic xlink:href="data:image\/png;base64,iVBORw0KGgo[^"]*"\/>/.test(bits));
  check('book-asset-emb: flat BITS <label> (1) — the book is unnumbered, so floats number flat',
    /<fig id="fig:scatter">\s*<label>1<\/label>/.test(bits));
  check('book-asset-emb: no <data> and no raw @-src leaked into BITS',
    !/<data\b/.test(bits) && !/xlink:href="@/.test(bits));
  validateWithXmllint('book-asset-emb', bits);
}

// ─── Integration: #313 JATS asset packaging — external <fig src> → assets/ + href rewrite ──
//
// PACKAGE mode (opts.assetPackage) rewrites every EXTERNAL file figure href to assets/<name> and
// records the src so the CLI can copy it into the package; inline cases (inline SVG base64,
// embedded base64, DSL <preformat>) have no external file and are emitted unchanged. The CLI's
// file-copy + directory layout is covered in cli.test.js; here we pin the emit-side rewrite +
// collection + DTD-validity (xlink:href is CDATA, so a package-relative path is valid).
{
  const PKG_DIR = join(FIXTURES_DIR, 'jats-package');
  const extSrc = readFileSync(join(PKG_DIR, 'article.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: PKG_DIR });

  // rewrite mode (the package deliverable): href → assets/<name>, collector maps name → src.
  const pkg = { byName: new Map(), bySrc: new Map(), rewrite: true };
  const jats = enscribeToJats(proc.runSync(proc.parse(extSrc)), { assetPackage: pkg });
  check('pkg: external <fig src> href rewritten to assets/<name>',
    jats.includes('<graphic xlink:href="assets/logo.png"/>'));
  check('pkg: no as-authored external href survives in package mode',
    !jats.includes('xlink:href="logo.png"'));
  check('pkg: collector maps the package name → the source path',
    pkg.byName.get('logo.png') === 'logo.png' && pkg.bySrc.get('logo.png') === 'logo.png');
  validateWithXmllint('jats-package-external', jats);

  // collect-only mode (lone-file export): the ref is recorded but the href is left as-authored.
  const pkg2 = { byName: new Map(), bySrc: new Map(), rewrite: false };
  const jats2 = enscribeToJats(proc.runSync(proc.parse(extSrc)), { assetPackage: pkg2 });
  check('pkg: collect-only leaves the href as authored (the pre-#313 dangling reference)',
    jats2.includes('<graphic xlink:href="logo.png"/>'));
  check('pkg: collect-only still records the external ref (for the CLI dangling warning)',
    pkg2.byName.size === 1);

  // library default (no assetPackage): unchanged — every non-CLI caller is byte-identical.
  const jats3 = enscribeToJats(proc.runSync(proc.parse(extSrc)));
  check('pkg: no assetPackage → href unchanged (all library callers, back-compat)',
    jats3.includes('<graphic xlink:href="logo.png"/>'));
}

// #313: inline assets are NOT packaged — inline SVG stays a base64 data URI, collector empty.
{
  const svgSrc = readFileSync(join(FIXTURES_DIR, 'document-45-jats-svg-figure.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const pkg = { byName: new Map(), bySrc: new Map(), rewrite: true };
  const jats = enscribeToJats(proc.runSync(proc.parse(svgSrc)), { assetPackage: pkg });
  check('pkg: inline SVG stays a base64 data URI even in package mode',
    /<graphic xlink:href="data:image\/svg\+xml;base64,/.test(jats));
  check('pkg: inline SVG contributes NO external asset to the package', pkg.byName.size === 0);
}

// #313: a remote (http/https) figure src is portable/self-contained — not packaged.
{
  const remote = '<meta type=article title="R">\n<author | A>\n</meta>\n\n<section | S>\n\n<fig #f:r src="https://example.com/i.png" | Remote.>';
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const pkg = { byName: new Map(), bySrc: new Map(), rewrite: true };
  const jats = enscribeToJats(proc.runSync(proc.parse(remote)), { assetPackage: pkg });
  check('pkg: an http(s) figure src is left as-is (remote, portable) — not packaged',
    jats.includes('xlink:href="https://example.com/i.png"') && pkg.byName.size === 0);
}

// #313: package mode is document-type-agnostic — a BITS BOOK's external figures package too
// (graphicHref is called from the shared emitBlock dispatch, so article + book behave alike).
{
  const bookSrc = readFileSync(join(FIXTURES_DIR, 'document-42-jats-bits-book.emd'), 'utf8');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const pkg = { byName: new Map(), bySrc: new Map(), rewrite: true };
  const bits = enscribeToJats(proc.runSync(proc.parse(bookSrc)), { assetPackage: pkg });
  check('pkg (book): BITS doctype (the book path packages too)', bits.includes('BITS-book2.dtd'));
  check('pkg (book): both external chapter figs rewritten to assets/<name>',
    bits.includes('<graphic xlink:href="assets/intro.png"/>') && bits.includes('<graphic xlink:href="assets/method.png"/>'));
  check('pkg (book): the collector holds both book assets',
    pkg.byName.size === 2 && pkg.byName.get('intro.png') === 'intro.png' && pkg.byName.get('method.png') === 'method.png');
  validateWithXmllint('jats-package-book', bits);
}

// ─── #506 / #510: an untitled book part exports DTD-valid BITS ────────────
// Every book part has a title element (the title rule, notes/specs/interpreter.md §3.4): an untitled
// numbered chapter exports its <label> and an empty <title>, and an empty chapter exports an empty
// <body> (both valid in BITS 2.0). Its only back matter is a <config>, which is in no region (#578).
{
  const src = [
    '<meta type=book title="Probe Book" />', '',
    '<config number-sections />', '',
    '<chapter #ch:a />', '', 'Opening words.', '',
    '<part #part:p />', '',
    '<chapter #ch:b />', '',
  ].join('\n');
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));
  check('#506: an untitled numbered chapter exports its <label> and an empty <title>',
    /<book-part book-part-type="chapter" id="ch:a">\s*<book-part-meta>\s*<title-group>\s*<label>1<\/label>\s*<title><\/title>/.test(jats));
  check('#510: an empty chapter exports, with an empty <body>',
    /<book-part book-part-type="chapter" id="ch:b">[\s\S]*?<body>\s*<\/body>/.test(jats));
  validateWithXmllint('untitled-book-part', jats);
}

// ─── #543: a display's environment word reaches JATS through the one table ───────────────
// The exporter writes the TeX the math handler sets (displayMathTex, core/math-environments.js):
// the word's environment around the body, nothing for no word or `equation`, the body as
// written for a word outside the set. A starred word is -numbered, so it has no <label>.
{
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jatsOf = (body) => enscribeToJats(proc.runSync(proc.parse(
    `<meta type=article>\n<title | Environments>\n</meta>\n\n${body}\n`)));
  const texOf = (jats) => [...jats.matchAll(/<tex-math><!\[CDATA\[([^]*?)\]\]><\/tex-math>/g)].map((m) => m[1]);
  const al = jatsOf('<display-math #eqn:a align>x &= a \\\\ &= c</display-math>');
  check('#543 JATS: align is a numbered <disp-formula> with its id',
    al.includes('<disp-formula id="eqn:a">') && al.includes('<label>(1)</label>'));
  check('#543 JATS: align writes \\begin{aligned}', texOf(al)[0] === '\\begin{aligned}\nx &= a \\\\ &= c\n\\end{aligned}');
  const ga = jatsOf('<display-math gather*>a \\\\ b</display-math>');
  check('#543 JATS: gather* is gathered, with no <label>',
    texOf(ga)[0] === '\\begin{gathered}\na \\\\ b\n\\end{gathered}' && !ga.includes('<label>'));
  check('#543 JATS: pmatrix writes its own name',
    texOf(jatsOf('<display-math pmatrix>1 & 2</display-math>'))[0] === '\\begin{pmatrix}\n1 & 2\n\\end{pmatrix}');
  check('#543 JATS: equation writes the body alone', texOf(jatsOf('<display-math equation>E = mc^2</display-math>'))[0] === 'E = mc^2');
  check('#543 JATS: a word outside the set writes the body as written', texOf(jatsOf('<display-math bogus>x = y</display-math>'))[0] === 'x = y');
  // #482 (reply 32): a display sits in a line of text and shows as a block. Alone between blank lines it is a
  // <disp-formula> of its own, in the sign and in the named tag; inside a paragraph it is a <disp-formula> in the <p>.
  const bodyOf = (jats) => jats.replace(/\s+/g, ' ').match(/<body>(.*)<\/body>/)?.[1].replace(/<tex-math>.*?<\/tex-math>/g, 'TEX') ?? '';
  for (const dm of ['<$$ a = b $$>', '<display-math>\na = b\n</display-math>']) {
    check(`#482 JATS: a display alone is a <disp-formula> of its own (${dm})`,
      / <p>Alpha\.<\/p> <disp-formula> TEX <\/disp-formula> <p>Bravo\.<\/p> /.test(bodyOf(jatsOf(`Alpha.\n\n${dm}\n\nBravo.`))));
    check(`#482 JATS: a display in a paragraph is a <disp-formula> in the <p> (${dm})`,
      /<p>Words before <disp-formula> TEX <\/disp-formula> and after\.<\/p>/.test(bodyOf(jatsOf(`Words before ${dm} and after.`))));
  }
  const two = jatsOf('A.\n\n<$$ a $$>\n<$$ b $$>\n\nB.');
  check('#482 JATS: two displays one under the other are two <disp-formula>, as the page shows them',
    / <p>A\.<\/p> <disp-formula> TEX <\/disp-formula> <disp-formula> TEX <\/disp-formula> <p>B\.<\/p> /.test(bodyOf(two)));
  // JATS takes no <disp-formula> in a <title> or a <bold>: there the display's words are written, as before.
  const elsewhere = jatsOf('# Head <$$ a $$> tail\n\nWords <b | bold <$$ a $$> more> end.');
  check('#482 JATS: a display in a heading or a bold is written as its words', !/<disp-formula>/.test(elsewhere)
    && /<title>Head a tail<\/title>/.test(bodyOf(elsewhere)) && /<bold>bold a more<\/bold>/.test(bodyOf(elsewhere)));
  for (const [name, jats] of [['482-display-in-a-paragraph', jatsOf('Words before <display-math #eqn:p>\na = b\n</display-math> and after.')],
    ['482-two-displays', two], ['482-display-in-a-heading', elsewhere]]) {
    validateWithXmllint(name, jats);
  }
}

// ─── #483: a tag that sits in a line of text, alone on a line, exports inside a paragraph ─────
// A line that holds only such a tag is a paragraph (notes/specs/shorthand-syntax.md, "A tag that
// sits in a line of text"), so each of these reaches the exporter in a <p> and exports as it does in
// a sentence. Before #483 each was a block of its own: inline code lost its <monospace>, inline math
// was printed as its TeX, and the cross-reference, the citation and the note's marker were missing.
{
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const src = [
    '<meta type=article>', '<title | Alone on a line>', '</meta>', '',
    '<data>', '<library |',
    '@book{knuth84, author = {Knuth, Donald E.}, title = {The TeXbook}, publisher = {Addison-Wesley}, year = 1984}',
    '>', '</data>', '',
    '<section #sec:one | One>', '',
    'Before.', '',
    '<`x = 1`>', '',
    '<$ x^2 $>', '',
    '<xref @sec:one />', '',
    '<cite @knuth84 />', '',
    '<note | A note.>', '',
    'After.', '',
  ].join('\n');
  const jats = enscribeToJats(proc.runSync(proc.parse(src)));
  const body = (jats.match(/<body>[\s\S]*<\/body>/)?.[0] ?? '').replace(/\s*\n\s*/g, '');
  check('#483 JATS: lone inline code exports as <monospace> in a <p>', body.includes('<p><monospace>x = 1</monospace></p>'));
  check('#483 JATS: lone inline math exports as <inline-formula> in a <p>', /<p><inline-formula><tex-math><!\[CDATA\[x\^2\]\]><\/tex-math><\/inline-formula><\/p>/.test(body));
  check('#483 JATS: a lone cross-reference exports as <xref> in a <p>', body.includes('<p><xref ref-type="sec" rid="sec:one">One</xref></p>'));
  check('#483 JATS: a lone citation exports as <xref> in a <p>', body.includes('<p><xref ref-type="bibr" rid="ref-knuth84">knuth84</xref></p>'));
  check('#483 JATS: a lone note exports its marker in a <p>', /<p><xref ref-type="fn" id="noteref-1" rid="note-1">1<\/xref><\/p>/.test(body));
  validateWithXmllint('483-lone-inline-tags', jats);
}

// ─── #613: one free space before a note's marker, in the export too ─────────────────────────────
// The space is left where the marker takes the note's place (interpreter.md, enscribeNotePlacement),
// so the JATS made from that tree has none: the <xref> sits against the word, as on the page.
{
  const proc = buildEnscribePipeline({ assetsDir: FIXTURES_DIR });
  const jatsOf = (src) => enscribeToJats(proc.runSync(proc.parse(src)));
  check('#613 JATS: one space before a note is left out', /rivers<xref ref-type="fn"/.test(jatsOf('Its source rivers <^ Mostly at night.> end.')));
  check('#613 JATS: a line break before a note is left out', /rivers\.<xref ref-type="fn"/.test(jatsOf('Its source rivers.\n<^ Mostly at night.>')));
  check('#613 JATS: of two spaces, one stays', /rivers <xref ref-type="fn"/.test(jatsOf('Its source rivers  <^ Mostly at night.> end.')));
}

// ─── Summary ──────────────────────────────────────────────────────────────

console.log('');
if (fail === 0) {
  console.log(`OK: ${pass}/${pass + fail} checks passed`);
  process.exit(0);
} else {
  console.log(`FAILED: ${pass}/${pass + fail} checks passed (${fail} failed)`);
  process.exit(1);
}
