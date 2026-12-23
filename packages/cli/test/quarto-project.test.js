// A Quarto document takes its project's metadata, as Quarto merges it (#906; notes/specs/interchange.md, "The Quarto
// table", "A project's metadata"). Written for the slice quarto-project-file (reply 29-67, part B):
//   - the project is found, and its files are read in Quarto's order, without `project:`, a path read from its file;
//   - the files the import does not read are named;
//   - what Pandoc gives of the merged files is merged into the document's metadata as Quarto merges: maps by key,
//     lists joined without repeats, any other value the later one;
//   - an import writes nothing into the author's folders.
import assert from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as importer from '../src/pandoc-import.js';

const failures = [];
const check = (name, fn) => {
  try { fn(); console.log(`  ${name}`); } catch (err) { failures.push(name); console.log(`  FAILED: ${name}\n    ${String(err.message).split('\n').join('\n    ')}`); }
};

/** A folder of files, made from a map of paths to texts. */
function folderOf(files) {
  const root = mkdtempSync(join(tmpdir(), 'enscribe-quarto-project-'));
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

export function run_tests() {
  check('the importer gives the finder and the merge', () => {
    assert.equal(typeof importer.quartoProject, 'function', 'quartoProject');
    assert.equal(typeof importer.mergeQuartoMeta, 'function', 'mergeQuartoMeta');
  });

  check('the project is found, its files read in Quarto\'s order, without `project:`, a path from its own file', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: default\ntitle: "The project\'s title"\nauthor: [Ada Quill]\nkeywords: [a, b]\nbibliography: refs.bib\nformat:\n  html:\n    toc: true\n',
      'chapters/_metadata.yml': 'keywords: [b, c]\nformat:\n  html:\n    number-sections: true\n',
      'chapters/one/paper.qmd': '# One\n',
    });
    const project = importer.quartoProject(join(root, 'chapters/one/paper.qmd'));
    assert.deepEqual(project.files, [join(root, '_quarto.yml'), join(root, 'chapters/_metadata.yml')], 'the project\'s file, then each folder\'s down to the document\'s');
    assert.deepEqual(project.metadata, {
      title: "The project's title",
      author: ['Ada Quill'],
      keywords: ['a', 'b', 'c'],
      bibliography: '../../refs.bib',
      format: { html: { toc: true, 'number-sections': true } },
    }, 'merged as Quarto merges, `project:` left out, the bibliography read from the project\'s folder');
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
    assert.deepEqual(project.metadata, { title: 'T' }, 'a `metadata-files:` entry is no metadata of the document');
  });

  check('Pandoc\'s metadata merged as Quarto merges: maps by key, lists joined without repeats, the document winning otherwise', () => {
    const merged = importer.mergeQuartoMeta(
      { title: inl('Project'), keywords: list(inl('a'), inl('b')), format: map({ html: map({ toc: { t: 'MetaBool', c: true } }) }), subtitle: inl('Kept') },
      { title: inl('Document'), keywords: list(inl('b'), inl('c')), format: map({ html: map({ 'number-sections': { t: 'MetaBool', c: true } }) }) },
    );
    assert.deepEqual(merged, {
      title: inl('Document'),
      keywords: list(inl('a'), inl('b'), inl('c')),
      format: map({ html: map({ toc: { t: 'MetaBool', c: true }, 'number-sections': { t: 'MetaBool', c: true } }) }),
      subtitle: inl('Kept'),
    });
  });

  check('an import of a project\'s document takes its metadata and writes nothing into the author\'s folders', () => {
    const root = folderOf({
      '_quarto.yml': 'project:\n  type: default\ntitle: "From the project"\nkeywords: [a, b]\nbibliography: refs.bib\n',
      'refs.bib': '@book{newton1701, title = {Scala graduum caloris}, author = {Newton, Isaac}, year = {1701}}\n',
      'paper/paper.qmd': '---\nkeywords: [b, c]\n---\n\nNewton described cooling [@newton1701].\n',
    });
    const before = listing(root);
    const tree = importer.runPandoc(join(root, 'paper/paper.qmd'), importer.detectFormat(join(root, 'paper/paper.qmd')), { table: 'quarto', onMessage: () => {} });
    assert.deepEqual(listing(root), before, 'the author\'s folders hold what they held');
    const text = (v) => (v?.t === 'MetaInlines' ? v.c.map((x) => x.c ?? ' ').join('') : v?.t === 'MetaString' ? v.c : null);
    assert.equal(text(tree.meta.title), 'From the project', 'the project\'s title');
    assert.deepEqual(tree.meta.keywords?.c?.map(text), ['a', 'b', 'c'], 'the lists joined');
    assert.equal(text(tree.meta.bibliography), '../refs.bib', 'the bibliography, from the document\'s folder');
  });

  if (failures.length) throw new assert.AssertionError({ message: `quarto-project: ${failures.length} case(s) failed` });
  console.log('PASS: quarto-project — a Quarto document takes its project\'s metadata as Quarto merges it, names what it does not read, and writes nothing into the author\'s folders');
}
