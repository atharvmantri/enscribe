// jats-export-silent — the export to JATS writes no empty or refused file in silence (#576, #578,
// #591, and three items of #496), through the command line.
//
// Class A (#576, #496 gap 1): `export-jats` reads its document by the route `render` takes
// (runArticleFile, packages/cli/src/render-document.js), and its file goes to the diagnostics seam
// (notes/specs/delivery-modes.md §Diagnostics, "The JATS export"). So a master's children are
// assembled, the document's strict mode is applied, and every warning the run makes is printed. (A
// warning only the page's writer makes, after the run — an unknown tag — is the page's: #615.)
//
// #578: a settings block is in no region (interpreter.md §3.3, "Region classification"): it renders
// nothing, so a book or an article whose only back matter it was has no back region, on the page or in
// the export, and in a book it does not end the chapter it is written in.
//
// #591: a footnote, a definition, a list item and a statement hold only some blocks directly in JATS;
// every other block they hold is written inside a <p> of its own, and one that holds none gets an empty
// <p/> (pipeline.md, Stage 4′).
//
// #496 (`untitled-book-part`'s item): a chapter kept as its own file exports as BITS's
// <book-part-wrapper>; what the exporter cannot export it refuses in one line (pipeline.md, Stage 4′,
// "the root").
//
// #496 GAP-J2: every root declares the xlink namespace the output uses, so the file is
// namespace-well-formed without its DTD (validXml's second run, xmllint.js).
//
// Every input is written here, into a fresh temporary folder.

import assert from 'node:assert';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../src/cli.js';
import { validateFile } from './xmllint.js';
import * as exporter from '../src/jats-export/index.js';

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

const squash = (s) => s.replace(/>[ \t\r\n]+</g, '><').replace(/[ \t\r\n]+/g, ' ');
// The text of a run of inline markup: tags dropped (an inline tag is not a word break), space squashed.
const words = (s) => s.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
// A one-pixel PNG, for an external figure that exists.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-jats-silent-'));
  const write = (name, src) => { const p = join(dir, name); writeFileSync(p, src); return p; };
  const failures = [];
  const block = (name, fn) => {
    try { fn(); } catch (e) { failures.push(`${name}: ${e.message}`); console.log(`FAIL: ${name}\n  ${e.message.split('\n').join('\n  ')}`); }
  };
  try {
    // ── Class A: the export reads a document the way `render` does ──

    block('#576: a book split across files exports each chapter with its title and its text', () => {
      const master = write('two-file-book.emd',
        '<meta type=book title="Two-File Book" />\n\n<chapter src=otters.emd />\n<chapter src=herons.emd />\n');
      write('otters.emd', '<meta title="Otter Chapter" />\n\nThe first chapter speaks of otters.\n');
      write('herons.emd', '<meta title="Heron Chapter" />\n\nThe second chapter speaks of herons.\n');
      const j = invoke(['export-jats', master]);
      assert.equal(j.code, 0, `export-jats exits 0 — stderr:\n${j.err}`);
      const x = squash(j.out);
      for (const [title, text] of [['Otter Chapter', 'The first chapter speaks of otters.'], ['Heron Chapter', 'The second chapter speaks of herons.']]) {
        assert.ok(x.includes(`<title>${title}</title>`), `the chapter "${title}" keeps its title:\n${x.slice(0, 1500)}`);
        assert.ok(x.includes(`<p>${text}</p>`), `the chapter "${title}" keeps its text`);
      }
      console.log('PASS: #576 — a book split across files exports each chapter with its title and its text');
    });

    block('#576: a multi-file article exports its sections and an included file, and reports a missing one', () => {
      const master = write('split-article.emd',
        '<meta type=article title="Split Article" />\n\n<section src=kestrel.emd />\n\n<include src=voles.emd />\n\n<section src=absent.emd />\n');
      write('kestrel.emd', '<meta title="Kestrel Section" />\n\nKestrels hover.\n');
      write('voles.emd', 'Included words about voles.\n');
      const j = invoke(['export-jats', master]);
      assert.equal(j.code, 0, `export-jats exits 0 — stderr:\n${j.err}`);
      const x = squash(j.out);
      assert.ok(x.includes('<title>Kestrel Section</title>') && x.includes('<p>Kestrels hover.</p>'), `the section from its own file:\n${x.slice(0, 1500)}`);
      assert.ok(x.includes('Included words about voles.'), 'the included file\'s text');
      assert.ok(/absent\.emd/.test(j.err) && /warning/.test(j.err), `the missing file is reported:\n${j.err}`);
      console.log('PASS: #576 — a multi-file article exports its sections and an included file, and reports a missing one');
    });

    block('#496 gap 1: export-jats prints the warnings the run makes, as render does, through the same seam', () => {
      const p = write('two-warnings.emd', 'A <cite @nokey> and <xref @fig:none>.\n');
      const r = invoke(['render', p, '--fragment', '--no-embed']);
      const j = invoke(['export-jats', p]);
      assert.equal(j.code, 0);
      assert.ok(/cite-resolution/.test(j.err) && /target-not-found/.test(j.err), `both warnings are printed:\n${j.err}`);
      assert.equal(j.err, r.err, 'the export prints exactly what render prints for the same document');
      const q = invoke(['export-jats', p, '--quiet']);
      assert.equal(q.code, 0);
      assert.equal(q.err, '', '--quiet silences them, as for render');
      assert.equal(q.out, j.out, '--quiet changes nothing in the XML');
      const pkg = join(dir, 'two-warnings-pkg');
      const k = invoke(['export-jats', p, '--package', '-o', pkg]);
      assert.equal(k.code, 0);
      assert.ok(existsSync(join(pkg, 'two-warnings.xml')), '--package writes its XML');
      assert.equal(k.err, r.err, '--package prints the same warnings');
      console.log('PASS: #496 gap 1 — export-jats prints the warnings the run makes, as render does (lone file and --package); --quiet silences them');
    });

    block('#576: a document that sets strict mode exports the text its page shows', () => {
      const p = write('strict.emd', '<config strict-mode=sigil />\n\n<# Kestrels #>\n\nKestrels **hover** over fields.\n');
      const r = invoke(['render', p, '--fragment', '--no-embed', '--quiet']);
      const j = invoke(['export-jats', p, '--quiet']);
      assert.equal(j.code, 0);
      const page = words((squash(r.out).match(/<section-title>.*?<\/section-title>\s*<p>(.*?)<\/p>/) ?? [])[1] ?? '');
      const xml = words((squash(j.out).match(/<sec>.*?<\/title>\s*<p>(.*?)<\/p>/) ?? [])[1] ?? '');
      assert.equal(page, 'Kestrels **hover** over fields.', `the page shows the markdown as written:\n${squash(r.out).slice(0, 800)}`);
      assert.equal(xml, page, `the export holds the same text:\n${squash(j.out)}`);
      assert.ok(!/<bold>/.test(j.out), 'no <bold>: the export reads the document in its register');
      console.log('PASS: #576 — a document that sets strict mode exports the text its page shows');
    });

    block('export-jats refuses a website in one line, writes nothing, exits 1', () => {
      // The site's own <config> carries a value the run warns about: no such warning may print.
      const site = write('site.emd', '<meta type=website>\n<title | Probe Site>\n</meta>\n\n<config theme=nonesuch />\n\n<nav>\n<item src="home.emd" | Home>\n</nav>\n');
      write('home.emd', '<section | Welcome>\n\nWelcome.\n');
      const out = join(dir, 'site.xml');
      const j = invoke(['export-jats', site, '-o', out]);
      assert.equal(j.code, 1, 'exit 1');
      assert.equal(j.err, 'enscribe: export-jats: websites have no JATS/BITS projection (HTML render only)\n', `one line and nothing else:\n${j.err}`);
      assert.equal(j.out, '', 'nothing on standard output');
      assert.ok(!existsSync(out), 'no file written');
      const pkg = join(dir, 'site-pkg');
      const k = invoke(['export-jats', site, '--package', '-o', pkg]);
      assert.equal(k.code, 1);
      assert.equal(k.err, j.err, '--package: the same one line');
      assert.ok(!existsSync(pkg), '--package: no folder written');
      console.log('PASS: export-jats refuses a website in one line, writes nothing, exits 1 (lone file and --package)');
    });

    block('the export\'s own warnings go on the file: dangling asset, asset not copied', () => {
      writeFileSync(join(dir, 'tern.png'), PNG);
      const p = write('figures.emd', 'Words.\n\n<fig #fig:tern src=tern.png | A tern.>\n\n<fig #fig:gull src=gull.png | A gull.>\n');
      const j = invoke(['export-jats', p]);
      assert.equal(j.code, 0);
      assert.ok(/jats-export:dangling-asset|dangling-asset/.test(j.err), `the lone file's dangling references are reported through the seam:\n${j.err}`);
      assert.ok(/tern\.png/.test(j.err) && /gull\.png/.test(j.err), 'naming every such file');
      assert.ok(/diagnostics summary/.test(j.err), 'and counted in the summary');
      assert.equal(invoke(['export-jats', p, '--quiet']).err, '', '--quiet silences it');
      const pkg = join(dir, 'figures-pkg');
      const k = invoke(['export-jats', p, '--package', '-o', pkg]);
      assert.equal(k.code, 0);
      assert.ok(existsSync(join(pkg, 'assets', 'tern.png')), 'the file that exists is copied');
      assert.ok(/asset-not-copied/.test(k.err) && /gull\.png/.test(k.err), `the file that could not be copied is reported through the seam:\n${k.err}`);
      assert.ok(!/dangling-asset/.test(k.err), 'a package reports no dangling reference');
      assert.equal(invoke(['export-jats', p, '--package', '-o', join(dir, 'figures-pkg-q'), '--quiet']).err, '', '--quiet silences it');
      // A document that opts out of its own messages (<config quiet />) opts out of these too: the export
      // phase ends with the same clear the run's and the compiler's phases end with.
      const quietDoc = write('figures-quiet.emd', '<config quiet />\n\nWords.\n\n<fig #fig:tern src=tern.png | A tern.>\n\n<fig #fig:gull src=gull.png | A gull.>\n');
      assert.equal(invoke(['export-jats', quietDoc]).err, '', '<config quiet />: the lone file prints nothing');
      assert.equal(invoke(['export-jats', quietDoc, '--package', '-o', join(dir, 'figures-pkg-cq')]).err, '', '<config quiet />: --package prints nothing');
      console.log('PASS: the export\'s own warnings go on the file (jats-export:dangling-asset, jats-export:asset-not-copied); --quiet and <config quiet /> silence them');
    });

    // ── #578: a settings block is in no region ──

    // Validate an export's XML against the bundled DTDs (the guard's and the export tests' check).
    const validXml = (name, xml) => {
      const p = write(`${name}.xml`, xml);
      const d = validateFile(p);
      assert.equal(d, null, `${name}: the export is valid:\n${d}`);
    };

    block('#1015: front prose and document notes survive BITS export', () => {
      const p = write('front-notes.emd', `<meta type=book>
<title | Field book>
</meta>

<config note-scope=document />

A word before the chapters.<note | A front note.>

<endnotes />

<chapter | Wells>

The wells rise in spring.<note | Measured at dawn.>

<chapter | Rain>

Rain falls in autumn.<note | Counted by hand.> It stops in winter.<note | Mostly.>`);
      const j = invoke(['export-jats', p]);
      assert.equal(j.code, 0, j.err);
      assert.match(j.out, /A word before the chapters/);
      assert.equal(j.out.match(/<fn /g)?.length, 4);
      validXml('front-notes', j.out);
    });

    block('#578: a book whose only back matter is a settings block exports valid BITS, with no back region', () => {
      const p = write('settings-book.emd', '<meta type=book title="Settings Book" />\n\n<config number-sections />\n\n<chapter | Otters>\n\nOtters swim.\n');
      const r = invoke(['render', p, '--fragment', '--no-embed', '--quiet']);
      const j = invoke(['export-jats', p, '--quiet']);
      assert.equal(j.code, 0);
      assert.ok(!/<book-back/.test(j.out), `no <book-back>:\n${squash(j.out)}`);
      validXml('settings-book', j.out);
      assert.ok(!/<config\b/.test(r.out) && !/<book-back/.test(r.out), `the page writes nothing for it:\n${squash(r.out).slice(-400)}`);
      assert.ok(/<section-number>1<\/section-number>Otters/.test(squash(r.out)), 'its setting still acts: the chapter is numbered');
      console.log('PASS: #578 — a book whose only back matter is a settings block: valid BITS, no back region, nothing on the page, the setting acts');
    });

    block('#578: an article whose only back matter is a settings block has no back region', () => {
      const p = write('settings-article.emd', '<meta type=article title="Settings Article" />\n\n<config number-sections />\n\n# Herons\n\nHerons wade.\n');
      const r = invoke(['render', p, '--fragment', '--no-embed', '--quiet']);
      const j = invoke(['export-jats', p, '--quiet']);
      assert.ok(!/<back>/.test(j.out), `no <back>:\n${squash(j.out)}`);
      validXml('settings-article', j.out);
      assert.ok(!/<config\b/.test(r.out) && !/<article-back/.test(r.out), 'the page has no <config> and no <article-back>');
      assert.ok(/<label>1<\/label>/.test(j.out), 'its setting still acts: the section is numbered');
      console.log('PASS: #578 — an article whose only back matter is a settings block: no back region on the page or in the export');
    });

    block('#578: a settings block written inside a book chapter does not end the chapter', () => {
      const p = write('settings-mid.emd',
        '<meta type=book title="Probe Book" />\n\n<chapter | Otters>\n\nOtters swim.\n\n<config number-sections />\n\nOtters also dive.\n\n<chapter | Voles>\n\nVoles dig.\n');
      const r = squash(invoke(['render', p, '--fragment', '--no-embed', '--quiet']).out);
      const j = invoke(['export-jats', p, '--quiet']);
      const chapter1 = (r.match(/<book-part book-part-type="chapter" id="sec:otters">.*?<\/book-part>/) ?? [''])[0];
      assert.ok(chapter1.includes('Otters swim.') && chapter1.includes('Otters also dive.'), `the text after it stays in its chapter:\n${r.slice(r.indexOf('<book-body>'), r.indexOf('<book-body>') + 700)}`);
      assert.ok(!/<\/book-part>\s*<p>/.test(r), 'no paragraph outside every chapter');
      assert.ok(/<section-number>2<\/section-number>Voles/.test(r), 'and its setting acts on the whole book');
      const x = squash(j.out);
      const part1 = (x.match(/<book-part book-part-type="chapter">.*?<\/book-part>/) ?? [''])[0];
      assert.ok(part1.includes('Otters also dive.'), 'in the export too');
      validXml('settings-mid', j.out);
      console.log('PASS: #578 — a settings block inside a book chapter ends nothing: its text stays in the chapter, page and export (valid BITS)');
    });

    // ── #591: a block inside a footnote, a definition or a list item ──

    block('#591: every block a footnote, a definition, a list item or a statement holds exports valid JATS, inside a <p> of its own', () => {
      // A footnote stands in a sentence: the pipe form, opened in the sentence, its closer on a
      // line of its own, the sentence going on after it (how the multi-line long form on lines of
      // its own reads is #596's).
      const note = (block) => `Alpha, with a claim<note | First words.\n\n${block}\n> and more words.\n\nOmega.\n`;
      const CASES = [
        // [name, source, the narrow element, the element of the block it holds]
        ['note-list', note('- one\n- two'), 'fn', 'list'],
        ['note-ordered-list', note('1. one\n2. two'), 'fn', 'list'],
        ['note-display-math', note('<$$ x^2 + y^2 $$>'), 'fn', 'disp-formula'],
        ['note-table', note('| a | b |\n|---|---|\n| 1 | 2 |'), 'fn', 'table-wrap'],
        ['note-figure', note('<fig src=a.png | A caption.>'), 'fn', 'fig'],
        ['note-blockquote', note('<blockquote | Quoted words.>'), 'fn', 'disp-quote'],
        ['note-aside', note('<aside | Boxed words.>'), 'fn', 'boxed-text'],
        ['note-theorem', note('<theorem | Stated words.>'), 'fn', 'statement'],
        ['note-dl', note('<dl>\n<dt | Term>\n<dd | Meaning.>\n</dl>'), 'fn', 'def-list'],
        ['dd-list', '<dl>\n<dt | Term>\n<dd>\nMeaning words.\n\n- one\n- two\n</dd>\n</dl>\n', 'def', 'list'],
        ['dd-display-math', '<dl>\n<dt | Term>\n<dd>\nMeaning words.\n\n<$$ x^2 $$>\n</dd>\n</dl>\n', 'def', 'disp-formula'],
        ['li-display-math', '<list>\n<li> Item words.\n\n<$$ x^2 $$>\n<li> Second item.\n</list>\n', 'list-item', 'disp-formula'],
        ['li-figure', '<list>\n<-> Item words.\n\n<fig src=a.png | Cap.>\n<-> Second item.\n</list>\n', 'list-item', 'fig'],
        ['md-li-display-math', '- one\n\n  <$$ x^2 $$>\n- two\n', 'list-item', 'disp-formula'],
        ['theorem-list', '<theorem>\nStated words.\n\n- one\n- two\n</theorem>\n', 'statement', 'list'],
        ['proof-display-math', '<proof>\nProof words.\n\n<$$ x^2 $$>\n</proof>\n', 'statement', 'disp-formula'],
      ];
      for (const [name, src, parent, element] of CASES) {
        const j = invoke(['export-jats', write(`${name}.emd`, src), '--quiet']);
        assert.equal(j.code, 0, `${name}: exit 0`);
        validXml(name, j.out);
        const x = squash(j.out);
        const inParent = (x.match(new RegExp(`<${parent}\\b[^>]*>.*?</${parent}>`)) ?? [''])[0];
        assert.ok(new RegExp(`<p><${element}\\b`).test(inParent), `${name}: the <${element}> is inside a <p> of the <${parent}>:\n${inParent}`);
      }
      // Each of the four needs at least one block: one that holds none gets an empty <p/>.
      for (const [name, src, parent] of [
        ['empty-note', 'Kestrels<note | >.\n', 'fn'],
        ['empty-dd', '<dl>\n<dt | Term>\n<dd | >\n</dl>\n', 'def'],
        ['empty-li', '- \n- filled\n', 'list-item'],
      ]) {
        const j = invoke(['export-jats', write(`${name}.emd`, src), '--quiet']);
        validXml(name, j.out);
        assert.ok(new RegExp(`<${parent}\\b[^>]*>(<label>[^<]*</label>)?<p/></${parent}>`).test(squash(j.out)), `${name}: the empty <${parent}> holds one empty <p/>:\n${squash(j.out)}`);
      }
      // What each already admits is written as before: a footnote of paragraphs, a list item holding a list.
      const plain = squash(invoke(['export-jats', write('note-plain.emd', note('Second words.')), '--quiet']).out);
      assert.ok(plain.includes('<fn id="note-1"><label>1</label><p>First words.</p><p>Second words.</p></fn>'), `a footnote of paragraphs is unchanged:\n${plain}`);
      const nested = squash(invoke(['export-jats', write('li-list.emd', '- one\n  - inner\n- two\n'), '--quiet']).out);
      assert.ok(/<list-item><p>one<\/p><list list-type="bullet">/.test(nested), `a list item holding a list is unchanged:\n${nested}`);
      console.log(`PASS: #591 — ${CASES.length} blocks in a footnote, a definition, a list item or a statement export valid JATS, each inside a <p> of its own; an empty one holds an empty <p/>; what the element admits is unchanged`);
    });

    // ── #496: a chapter kept as its own file ──

    block('#496: a chapter kept as its own file exports as a BITS <book-part-wrapper>, with its title and its text', () => {
      const CASES = [
        // [name, source, the element the part is written as, its title, its text]
        ['chapter-file', '<meta type=book-part title="First Chapter" />\n\nSome words of the chapter.\n', '<book-part book-part-type="chapter"', 'First Chapter', 'Some words of the chapter.'],
        ['appendix-file', '<meta type=book-part book-part-type=appendix title="Notation" />\n\nSymbols used.\n', '<book-part book-part-type="appendix"', 'Notation', 'Symbols used.'],
        ['preface-file', '<meta type=book-part book-part-type=preface title="A Preface" />\n\nWhy this book.\n', '<preface', 'A Preface', 'Why this book.'],
        ['untitled-file', '<meta type=book-part />\n\nWords with no title.\n', '<book-part book-part-type="chapter"', '', 'Words with no title.'],
      ];
      for (const [name, src, part, title, text] of CASES) {
        const j = invoke(['export-jats', write(`${name}.emd`, src)]);
        assert.equal(j.code, 0, `${name}: exit 0 — stderr:\n${j.err}`);
        const x = squash(j.out);
        assert.ok(/<!DOCTYPE book-part-wrapper PUBLIC "-\/\/NLM\/\/DTD BITS Book Interchange DTD v2\.0 20151225\/\/EN"/.test(x), `${name}: the BITS doctype for a part on its own:\n${x.slice(0, 400)}`);
        assert.ok(/<book-part-wrapper [^>]*><book-meta\/>/.test(x), `${name}: an empty <book-meta/> first`);
        assert.ok(x.includes(part), `${name}: the part as the book path writes it (${part})`);
        assert.ok(x.includes(`<title>${title}</title>`), `${name}: its title`);
        assert.ok(x.includes(`<p>${text}</p>`), `${name}: its text`);
        validXml(name, j.out);
      }
      console.log(`PASS: #496 — a chapter kept as its own file (${CASES.length} kinds, titled and not) exports as a valid BITS <book-part-wrapper> with its title and text`);
    });

    block('#496: a root the exporter has none of the three for is refused in one line, by the one function the command reads', () => {
      assert.equal(typeof exporter.jatsRefusal, 'function', 'the exporter states what it cannot export in one function');
      const empty = { type: 'root', children: [] };
      const line = exporter.jatsRefusal(empty);
      assert.ok(typeof line === 'string' && line.length > 0 && !line.includes('\n'), `one line: ${line}`);
      assert.throws(() => exporter.enscribeToJats(empty), (e) => e.message === line, 'the library throws the same line, and writes no empty article');
      assert.equal(exporter.jatsRefusal({ type: 'root', children: [{ type: 'enscribeTag', tagname: 'article', content: [] }] }), null, 'an article is exported');
      console.log('PASS: #496 — a root that is none of article, book, book part is refused in one line (jatsRefusal; the library throws it)');
    });

    block('#496: a chapter kept as its own file keeps its notes, in its part\'s <back>', () => {
      const p = write('chapter-notes.emd', '<meta type=book-part title="Heron Chapter" />\n\nHerons wade<note | A heron note.> and herons fish<note | A second note.>.\n');
      const j = invoke(['export-jats', p, '--quiet']);
      assert.equal(j.code, 0);
      const x = squash(j.out);
      assert.ok(/<book-part book-part-type="chapter">.*<\/body><back><fn-group[^>]*><fn id="note-1"><label>1<\/label><p>A heron note\.<\/p><\/fn><fn id="note-2">.*<\/fn-group><\/back><\/book-part>/.test(x), `the notes are in the part's <back>:\n${x}`);
      validXml('chapter-notes', j.out);
      console.log('PASS: #496 — a chapter kept as its own file keeps its notes, in its part\'s <back> (valid BITS)');
    });

    block('#496: a document whose text is not all inside its article, book or book part is refused in one line, not exported in part', () => {
      for (const [name, src] of [
        ['book-in-article', 'Intro words.\n\n<book>\nInner words.\n</book>\n\nOutro words.\n'],
        ['book-part-in-article', 'Opening words.\n\n<book-part type=chapter | Kept Part>\n\nWords after the part tag.\n'],
      ]) {
        const out = join(dir, `${name}.xml`);
        const j = invoke(['export-jats', write(`${name}.emd`, src), '-o', out]);
        assert.equal(j.code, 1, `${name}: exit 1`);
        assert.ok(/^enscribe: export-jats: [^\n]+\n$/.test(j.err), `${name}: one line and nothing else:\n${j.err}`);
        assert.ok(!existsSync(out), `${name}: nothing written`);
        assert.equal(j.out, '', `${name}: nothing on standard output`);
      }
      console.log('PASS: #496 — a document whose text is not all inside its article, book or book part is refused in one line, nothing written');
    });

    // ── #496 GAP-J2: the namespace ──

    block('#496 GAP-J2: every root declares xlink, so the file is namespace-well-formed without its DTD', () => {
      const body = '<fig src=a.png | A caption.>\n\nA link to <a href="https://example.org" | a site>.\n';
      const CASES = [
        ['ns-article', body, '<article '],
        ['ns-book', '<meta type=book title="B" />\n\n<chapter | One>\n\n' + body, '<book '],
        ['ns-chapter-file', '<meta type=book-part title="One" />\n\n' + body, '<book-part-wrapper '],
      ];
      for (const [name, src, root] of CASES) {
        const j = invoke(['export-jats', write(`${name}.emd`, src), '--quiet']);
        assert.ok(/xlink:href=/.test(j.out), `${name}: the output uses the xlink prefix`);
        const tag = (j.out.match(new RegExp(`${root}[^>]*>`)) ?? [''])[0];
        assert.ok(tag.includes(' xmlns:xlink="http://www.w3.org/1999/xlink"'), `${name}: the root declares it: ${tag}`);
        validXml(name, j.out);
      }
      console.log('PASS: #496 GAP-J2 — an article, a book and a chapter file each declare xlink on the root, and are namespace-well-formed without the DTD');
    });

    assert.equal(failures.length, 0, `jats-export-silent: ${failures.length} block(s) failed:\n  ${failures.join('\n  ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
