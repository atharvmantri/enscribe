// A Quarto document takes its project's metadata, as Quarto merges it (#906; notes/specs/interchange.md, "The Quarto
// table", "A project's metadata"). Written for the slice quarto-project-file (reply 29-67, part B):
//   - the project is found, and its files are read in Quarto's order, without `project:`, a path read from its file;
//   - the files the import does not read are named;
//   - an import writes nothing into the author's folders.
// And for the slice quarto-project-passages (reply 29-73 §2): the reader merges what the project's files give and the
// document's own metadata, as Quarto merges them (maps by key; a list with none beside it kept; lists joined without
// repeats, the first kept; any other value the later one), in the one call that reads the document, before it decides
// the passages shown for a value of the metadata.
// And for the slice project-tree-hash (#943; reply 29-79 §3): a stored tree of a project's document holds the hash of the
// text the import gives the reader for the project, and is stale exactly when that text would change.
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as importer from '../src/pandoc-import.js';
import * as trees from './make-pandoc-trees.mjs';

const { staleBecause, sourceSha256 } = trees;

const failures = [];
const skipped = [];
const folders = [];
const check = (name, fn, needsPandoc = false) => {
  if (needsPandoc && !importer.pandocVersion?.()) { skipped.push(name); return; }
  try { fn(); console.log(`  ${name}`); } catch (err) { failures.push(name); console.log(`  FAILED: ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); }
};

/** A folder of files, made from a map of paths to texts. */
function folderOf(files) {
  const root = mkdtempSync(join(tmpdir(), 'enscribe-quarto-project-'));
  folders.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** Every file under a folder, its path from the folder, sorted. */
function listing(dir, at = '') {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? listing(dir, join(at, e.name)) : [join(at, e.name)])).sort();
}

const str = (w) => ({ t: 'Str', c: w });
const inl = (w) => ({ t: 'MetaInlines', c: [str(w)] });
const list = (...xs) => ({ t: 'MetaList', c: xs });
const map = (o) => ({ t: 'MetaMap', c: o });
/** Pandoc's tree of a document under `root`, as the import reads it. */
const runIn = (root, path) => importer.runPandoc(join(root, path), importer.detectFormat(join(root, path)), { table: 'quarto', onMessage: () => {} });

export function run_tests() {
  check('the project is found, its files read in Quarto\'s order, without `project:`, a path from its own file', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: default\ntitle: "The project\'s title"\nauthor: [Ada Quill]\nkeywords: [a, b]\nbibliography: refs.bib\nformat:\n  html:\n    toc: true\n',
      'chapters/_metadata.yml': 'keywords: [b, c]\nformat:\n  html:\n    number-sections: true\n',
      'chapters/one/paper.qmd': '# One\n',
      'refs.bib': '',
    });
    const project = importer.quartoProject(join(root, 'chapters/one/paper.qmd'));
    assert.deepEqual(project.files, [join(root, '_quarto.yml'), join(root, 'chapters/_metadata.yml')], 'the project\'s file, then each folder\'s down to the document\'s');
    assert.deepEqual(project.layers, [
      { file: '../../_quarto.yml', metadata: { title: "The project's title", author: ['Ada Quill'], keywords: ['a', 'b'], bibliography: '../../refs.bib', format: { html: { toc: true } } } },
      { file: '../_metadata.yml', metadata: { keywords: ['b', 'c'], format: { html: { 'number-sections': true } } } },
    ], 'each file\'s own, unmerged, `project:` left out, the bibliography read from the project\'s folder');
    assert.deepEqual(project.unread, [], 'nothing unread');
  });

  check('a document with no project file above it has no project', () => {
    const root = folderOf({ 'paper.qmd': '# One\n', 'sub/_metadata.yml': 'title: x\n' });
    assert.equal(importer.quartoProject(join(root, 'paper.qmd')), null);
  });

  check('the files of the project the import does not read are named, from the document\'s folder', () => {
    const root = folderOf({
      '_quarto.yml': 'title: T\nmetadata-files: [more.yml]\n',
      '_quarto.yml.local': 'title: Local\n',
      '_quarto-print.yml': 'title: Print\n',
      '_variables.yml': 'version: 1\n',
      'more.yml': 'subtitle: More\n',
      'paper.qmd': '# One\n',
    });
    const project = importer.quartoProject(join(root, 'paper.qmd'));
    assert.deepEqual(project.unread, ['_quarto-print.yml', '_quarto.yml.local', '_variables.yml', 'more.yml'], 'each, once');
    assert.deepEqual(project.layers, [{ file: '_quarto.yml', metadata: { title: 'T' } }], 'a `metadata-files:` entry is no metadata of the document');
  });

  check('Pandoc\'s metadata merged as Quarto merges: maps by key, lists joined without repeats, the document winning otherwise', () => {
    const root = folderOf({
      '_quarto.yml': 'title: Project\nkeywords: [a, b]\nformat:\n  html:\n    toc: true\nsubtitle: Kept\n',
      'paper.qmd': '---\ntitle: Document\nkeywords: [b, c]\nformat:\n  html:\n    number-sections: true\n---\n\nWords.\n',
    });
    const tree = importer.runPandoc(join(root, 'paper.qmd'), importer.detectFormat(join(root, 'paper.qmd')), { table: 'quarto', onMessage: () => {} });
    const { title, keywords, format, subtitle } = tree.meta;
    const yes = { t: 'MetaBool', c: true };
    assert.deepEqual({ title, keywords, format, subtitle }, {
      title: inl('Document'),
      keywords: list(inl('a'), inl('b'), inl('c')),
      format: map({ html: map({ toc: yes, 'number-sections': yes }) }),
      subtitle: inl('Kept'),
    });
  }, true);

  check('a project\'s value decides a passage shown or hidden for it; the document\'s own value wins', () => {
    const passages = '::: {.content-visible when-meta="draft"}\nSHOWN-IF-DRAFT\n:::\n\n::: {.content-hidden when-meta="draft"}\nHIDDEN-IF-DRAFT\n:::\n';
    const words = (tree) => JSON.stringify(tree.blocks);
    for (const [doc, shown, hidden, why] of [
      ['', 'SHOWN-IF-DRAFT', 'HIDDEN-IF-DRAFT', 'the project\'s `draft: true`'],
      ['---\ndraft: false\n---\n\n', 'HIDDEN-IF-DRAFT', 'SHOWN-IF-DRAFT', 'the document\'s `draft: false` over the project\'s'],
    ]) {
      const root = folderOf({ '_quarto.yml': 'draft: true\n', 'paper.qmd': doc + passages });
      const said = [];
      const tree = importer.runPandoc(join(root, 'paper.qmd'), importer.detectFormat(join(root, 'paper.qmd')), { table: 'quarto', onMessage: (m) => said.push(m.text) });
      assert.ok(words(tree).includes(shown), `${why}: ${shown} is kept`);
      assert.ok(!words(tree).includes(hidden), `${why}: ${hidden} is left out`);
      assert.deepEqual(tree.log.filter((e) => e.type === 'QuartoPassageLeftOut').length, 1, `${why}: one passage left out, and written as an entry`);
    }
  }, true);

  check('an import of a project\'s document takes its metadata, says what it does not read, and writes nothing into the author\'s folders', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: default\ntitle: "From the project"\nkeywords: [a, b]\nbibliography: refs.bib\n',
      '_quarto-print.yml': 'title: Print\n',
      'refs.bib': '@book{newton1701, title = {Scala graduum caloris}, author = {Newton, Isaac}, year = {1701}}\n',
      'paper/paper.qmd': '---\nkeywords: [b, c]\n---\n\nNewton described cooling [@newton1701].\n',
    });
    const before = listing(root);
    const said = [];
    const tree = importer.runPandoc(join(root, 'paper/paper.qmd'), importer.detectFormat(join(root, 'paper/paper.qmd')), { table: 'quarto', onMessage: (m) => said.push(m.text) });
    assert.deepEqual(listing(root), before, 'the author\'s folders hold what they held');
    const text = (v) => (v?.t === 'MetaInlines' ? v.c.map((x) => x.c ?? ' ').join('') : v?.t === 'MetaString' ? v.c : null);
    assert.equal(text(tree.meta.title), 'From the project', 'the project\'s title');
    assert.deepEqual(tree.meta.keywords?.c?.map(text), ['a', 'b', 'c'], 'the lists joined');
    assert.equal(text(tree.meta.bibliography), '../refs.bib', 'the bibliography, from the document\'s folder');
    assert.deepEqual(said, ['A file of the Quarto project is not read: `../_quarto-print.yml`. The document takes the metadata of the project\'s `_quarto.yml` and of the `_metadata.yml` Quarto reads for it only; Quarto reads a profile\'s file only while that profile is active.'],
      `the run says it once: ${JSON.stringify(said)}`);
  }, true);

  check('a single value joins a list as a list of one, between the project\'s files', () => {
    const root = folderOf({ '_quarto.yml': 'keywords: alpha\nauthor: Jane\n', 'sub/_metadata.yml': 'keywords: [beta]\nauthor: [Kim]\n', 'sub/paper.qmd': 'Words.\n' });
    const tree = runIn(root, 'sub/paper.qmd');
    assert.deepEqual([tree.meta.keywords, tree.meta.author], [list(inl('alpha'), inl('beta')), list(inl('Jane'), inl('Kim'))]);
  }, true);

  check('a list of maps (authors) is joined; the same author once; the first of two equal items kept', () => {
    const root = folderOf({ '_quarto.yml': 'author:\n  - name: Ada\n    affiliation: X\nkeywords: [a, b]\n', 'paper.qmd': '---\nauthor:\n  - name: Ben\n  - name: Ada\n    affiliation: X\nkeywords: [c, a]\n---\n\nWords.\n' });
    const tree = runIn(root, 'paper.qmd');
    assert.deepEqual(tree.meta.author, list(map({ name: inl('Ada'), affiliation: inl('X') }), map({ name: inl('Ben') })), 'Ada, then Ben, Ada once');
    assert.deepEqual(tree.meta.keywords, list(inl('a'), inl('b'), inl('c')), '[a, b] then [c, a]: a, b, c, the first a kept');
  }, true);

  check('a list with none beside it stays the list, as Quarto keeps it; a false from the project with nothing beside it stays', () => {
    const root = folderOf({ '_quarto.yml': 'keywords: [a]\nsubject: [s]\ntoc: false\n', 'paper.qmd': '---\nkeywords: false\nsubject:\n---\n\nWords.\n' });
    const tree = runIn(root, 'paper.qmd');
    assert.deepEqual([tree.meta.keywords, tree.meta.subject], [list(inl('a')), list(inl('s'))], 'false and null beside a list');
    assert.deepEqual(tree.meta.toc, { t: 'MetaBool', c: false }, 'the project\'s false');
  }, true);

  check('a project\'s list and the document\'s single value are joined, the project\'s first', () => {
    const root = folderOf({ '_quarto.yml': 'keywords: [a, b]\n', 'paper.qmd': '---\nkeywords: c\n---\n\nWords.\n' });
    assert.deepEqual(runIn(root, 'paper.qmd').meta.keywords, list(inl('a'), inl('b'), inl('c')));
  }, true);

  check('a dotted when-meta reads a map the project and the document both give', () => {
    const root = folderOf({ '_quarto.yml': 'book:\n  draft: true\n', 'paper.qmd': '---\nbook:\n  title: B\n---\n\n::: {.content-visible when-meta="book.draft"}\nSHOWN-IF-BOOK-DRAFT\n:::\n' });
    const tree = runIn(root, 'paper.qmd');
    assert.ok(JSON.stringify(tree.blocks).includes('SHOWN-IF-BOOK-DRAFT'), 'book.draft is true in the merged map');
    assert.deepEqual(tree.meta.book, map({ draft: { t: 'MetaBool', c: true }, title: inl('B') }));
  }, true);

  check('a document of no project takes nothing from a file named in the environment', () => {
    const root = folderOf({ 'paper.qmd': 'Words.\n', 'elsewhere.json': JSON.stringify([{ file: 'x.yml', text: '---\ntitle: Not mine\n---\n' }]) });
    process.env.ENSCRIBE_QUARTO_PROJECT = join(root, 'elsewhere.json');
    try { assert.equal(runIn(root, 'paper.qmd').meta.title, undefined, 'no title from the environment'); } finally { delete process.env.ENSCRIBE_QUARTO_PROJECT; }
  }, true);

  check('a single value joins a list as a list of one in Pandoc\'s metadata, as the reader merges it', () => {
    const root = folderOf({ '_quarto.yml': 'bibliography: refs.bib\n', 'refs.bib': '', 'chapter.bib': '', 'paper.qmd': '---\nbibliography: [chapter.bib]\n---\n\nWords.\n' });
    const tree = importer.runPandoc(join(root, 'paper.qmd'), importer.detectFormat(join(root, 'paper.qmd')), { table: 'quarto', onMessage: () => {} });
    assert.deepEqual(tree.meta.bibliography, list(inl('refs.bib'), inl('chapter.bib')), 'the project\'s bibliography and the document\'s list');
  }, true);

  check('YAML read as Quarto reads it: a date stays text, `!expr` is kept as typed; a file that is no YAML map is named', () => {
    const root = folderOf({ '_quarto.yml': 'date: 2026-03-14\nsubtitle: !expr Sys.Date()\nflag: yes\n', 'sub/_metadata.yml': 'title: [unclosed\n', 'sub/paper.qmd': '# One\n' });
    const project = importer.quartoProject(join(root, 'sub/paper.qmd'));
    assert.deepEqual(project.layers.map((l) => l.metadata), [{ date: '2026-03-14', subtitle: '!expr Sys.Date()', flag: 'yes' }], 'JSON\'s schema, with !expr');
    assert.deepEqual(project.unread, ['_metadata.yml'], 'the broken file is named');
  });

  check('`_metadata.yaml` is read; `metadata-file:` is named; `website:` and `about:` are left out, `format:` and `book:` kept', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: website\nwebsite:\n  title: Site\nabout:\n  template: jolla\nbook:\n  title: B\nformat:\n  html:\n    toc: true\nmetadata-file: extra.yml\n',
      'extra.yml': 'subtitle: Extra\n',
      'sub/_metadata.yaml': 'title: From the folder\n',
      'sub/paper.qmd': '# One\n',
    });
    const project = importer.quartoProject(join(root, 'sub/paper.qmd'));
    assert.deepEqual(project.layers.map((l) => l.metadata), [{ book: { title: 'B' }, format: { html: { toc: true } } }, { title: 'From the folder' }]);
    assert.deepEqual(project.files, [join(root, '_quarto.yml'), join(root, 'sub/_metadata.yaml')]);
    assert.deepEqual(project.unread, ['../extra.yml']);
  });

  // #955 (the rule from pull request #956): Quarto reads the _metadata.yml of a document's own folder and of each folder
  // between it and the project's, and the project folder's own only for a document in that folder. Measured with Quarto
  // 1.11.9 on this layout: doc0 takes the root's subtitle; a/doc1 takes a's author alone; a/b/doc2 takes a's and b's.
  check('a project folder\'s _metadata.yml reaches only the documents in it, as Quarto reads it (#955)', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: default\n',
      '_metadata.yml': 'subtitle: From the root folder\n',
      'a/_metadata.yml': 'author: From folder a\n',
      'a/b/_metadata.yml': 'abstract: From folder b\n',
      'doc0.qmd': '# Zero\n', 'a/doc1.qmd': '# One\n', 'a/b/doc2.qmd': '# Two\n',
    });
    const metadataOf = (path) => Object.assign({}, ...importer.quartoProject(join(root, path)).layers.map((l) => l.metadata));
    assert.deepEqual(metadataOf('doc0.qmd'), { subtitle: 'From the root folder' }, 'a document in the project folder takes its _metadata.yml');
    assert.deepEqual(metadataOf('a/doc1.qmd'), { author: 'From folder a' }, 'a document in a subfolder takes its folder\'s, not the project folder\'s');
    assert.deepEqual(metadataOf('a/b/doc2.qmd'), { author: 'From folder a', abstract: 'From folder b' }, 'a document two folders down takes both folders\', not the project folder\'s');
    assert.ok(!importer.quartoProject(join(root, 'a/doc1.qmd')).files.some((f) => f === join(root, '_metadata.yml')), 'the project folder\'s file is not among those a subfolder\'s document reads');
    assert.deepEqual(importer.quartoProject(join(root, 'a/b/doc2.qmd')).files, [join(root, '_quarto.yml'), join(root, 'a/_metadata.yml'), join(root, 'a/b/_metadata.yml')],
      'the files in the order Quarto merges them: the project\'s file, then each folder from the top down, so the deepest wins');
  });

  check('a path is read from the folder of the file that names it where that file is there; any other stays as written', () => {
    const root = folderOf({ '_quarto.yml': 'bibliography: [refs.bib, gone.bib, https://example.org/a.bib]\ncsl: style.csl\n', 'refs.bib': '', 'style.csl': '', 'paper/paper.qmd': '# One\n' });
    assert.deepEqual(importer.quartoProject(join(root, 'paper/paper.qmd')).layers[0].metadata, { bibliography: ['../refs.bib', 'gone.bib', 'https://example.org/a.bib'], csl: '../style.csl' });
  });

  // A stored tree of a project's document holds the hash of the text the import gives the reader for the project
  // (`project-sha256`), and is stale whenever the import would give the reader other metadata (#943). The test's record
  // holds only the source's hash and that one. The stale cases show that staleBecause compares the record's hash with
  // the one the import gives now; a fresh case holds that the two are the same, whatever else the record lacks.
  const QUARTO = 'quarto.lua-smart';
  const recordOf = (source) => {
    const hash = trees.projectSha256(QUARTO, source);
    return { from: QUARTO, 'source-sha256': sourceSha256(source), ...(hash ? { 'project-sha256': hash } : {}) };
  };
  const STALE = 'its tree was made with other metadata of its Quarto project than the import gives the reader now, or before its record held it';
  const assertFresh = (source, stored, what) => {
    assert.equal(trees.projectSha256(QUARTO, source), stored['project-sha256'] ?? null, what);
    assert.notEqual(staleBecause(source, stored), STALE, what);
  };

  check('a stored tree is stale when a file that a path of its project names is put there, or taken away (#943)', () => {
    const root = folderOf({ '_quarto.yml': 'bibliography: refs.bib\n', 'paper/paper.qmd': '# One\n' });
    const source = join(root, 'paper/paper.qmd');
    const stored = recordOf(source);
    assertFresh(source, stored, 'no refs.bib yet: the import writes the path as written');
    writeFileSync(join(root, 'refs.bib'), '');
    assert.equal(staleBecause(source, stored), STALE, 'refs.bib put there: the import now writes ../refs.bib');
    const again = recordOf(source);
    rmSync(join(root, 'refs.bib'));
    assert.equal(staleBecause(source, again), STALE, 'refs.bib taken away');
  });

  check('a stored tree is stale when a file of its project that gives metadata is added, or taken away', () => {
    const root = folderOf({ '_quarto.yml': 'title: T\n', 'paper.qmd': '# One\n' });
    const source = join(root, 'paper.qmd');
    const stored = recordOf(source);
    assertFresh(source, stored, 'nothing added yet');
    writeFileSync(join(root, '_metadata.yml'), 'subtitle: S\n');
    assert.equal(staleBecause(source, stored), STALE, '_metadata.yml added');
    const again = recordOf(source);
    rmSync(join(root, '_metadata.yml'));
    assert.equal(staleBecause(source, again), STALE, '_metadata.yml taken away');
  });

  check('a stored tree is stale when a file of its project gives other metadata', () => {
    const root = folderOf({ '_quarto.yml': 'title: T\n', 'paper.qmd': '# One\n' });
    const source = join(root, 'paper.qmd');
    const stored = recordOf(source);
    writeFileSync(join(root, '_quarto.yml'), 'title: U\n');
    assert.equal(staleBecause(source, stored), STALE);
  });

  check('a stored tree stays fresh after an edit to its project that gives the reader nothing new', () => {
    const root = folderOf({ '_quarto.yml': 'project:\n  type: default\ntitle: T\n', 'paper.qmd': '# One\n' });
    const source = join(root, 'paper.qmd');
    const stored = recordOf(source);
    writeFileSync(join(root, '_quarto.yml'), '# The project of one paper.\nproject:\n  type: website\ntitle: T\n');
    assertFresh(source, stored, 'a comment and the project: entry');
    writeFileSync(join(root, '_metadata.yml'), '# Nothing for this folder yet.\n');
    assertFresh(source, stored, 'a _metadata.yml that holds only a comment gives nothing');
  });

  check('a document that its project gives nothing, or of no project, or read otherwise, has no project hash', () => {
    const root = folderOf({ '_quarto.yml': 'project:\n  type: default\n', 'paper.qmd': '# One\n' });
    assert.equal(trees.projectSha256(QUARTO, join(root, 'paper.qmd')), null, 'a project that gives nothing');
    writeFileSync(join(root, '_quarto.yml'), 'title: T\n');
    assert.equal(trees.projectSha256('latex', join(root, 'paper.qmd')), null, 'a read that is not Quarto\'s');
    const lone = folderOf({ 'paper.qmd': '# Three\n' });
    assert.equal(trees.projectSha256(QUARTO, join(lone, 'paper.qmd')), null, 'no project');
  });

  for (const root of folders) rmSync(root, { recursive: true, force: true });
  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  if (failures.length) throw new assert.AssertionError({ message: `quarto-project: ${failures.length} case(s) failed` });
  console.log('PASS: quarto-project — a Quarto document takes its project\'s metadata as Quarto merges it, names what it does not read, and writes nothing into the author\'s folders');
}
