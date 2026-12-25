// The built file of a document written in HTML (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go":
// a built file, and reading a built file; built-file design note 1, sections 2 and 3).
//
// For each example written by hand, tea.html and settings.html:
//   - its built file is stored beside it (`<name>.built.html`), and the writer gives it byte for byte (made again
//     with ENSCRIBE_UPDATE_SNAPSHOTS=1);
//   - every compartment the function works out is written into its tag, first, as <template shadowrootmode>, with
//     Enscribe's stylesheet linked inside it; the file holds no script, and no compartment holds a <style>;
//   - each link to a place in the page leads to an element outside every compartment, where a browser finds it;
//   - the built file reads back to the tree the author's file reads to;
//   - built again, it gives the same bytes;
//   - a slot attribute the author wrote outside an Enscribe tag stays, in the built file and when it is read back;
//   - a compartment an HTML parser would not keep as it stands is written all the same, and the writer says so, with
//     the author's element (here, tea's figure, whose page is given a paragraph that holds a block).
//
// No test types a tag's HTML name: the example files spell them; the test asks the vocabulary.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { VFile } from 'vfile';
import { fromHtml } from 'hast-util-from-html';
import { readHtmlDocument, buildRenderingPipeline, canonicalizeTree, ENSCRIBE_PAGE_TREE } from '../src/interpreter/index.js';
import { compartmentsOf } from '../src/elements/compartments.js';
import { writeBuiltFile } from '../src/elements/built-file.js';
import { placeOfHref, spellingsOf } from '../src/interpreter/lib/places.js';
import { EHTML, readFixture, withoutSpellingAndPlaces } from './ehtml-helpers.js';

const STYLESHEET = 'default.css';
const KATEX = 'katex.min.css';

/** Read a file written in HTML, make its page, and write its built file. */
function build(text, path) {
  const file = new VFile({ path, value: text });
  const { tree, nodes, hast } = readHtmlDocument(text, { file });
  const proc = buildRenderingPipeline({ assetsDir: EHTML });
  proc.stringify(proc.runSync(tree, file), file);
  const page = file.data[ENSCRIBE_PAGE_TREE];
  return { built: writeBuiltFile({ hast, nodes, page }, { stylesheet: STYLESHEET, katexCss: KATEX }), result: compartmentsOf(nodes, page) };
}

/** The tree a file reads to, without what records a place in the file. */
const treeOf = (text) => withoutSpellingAndPlaces(canonicalizeTree(readHtmlDocument(text).tree));

const all = (node, test, out = []) => {
  if (test(node)) out.push(node);
  for (const c of node.children ?? []) all(c, test, out);
  if (node.content) all(node.content, test, out);
  return out;
};

export function run() {
  for (const name of ['tea.html', 'settings.html']) {
    const text = readFixture(name);
    const { built, result } = build(text, join(EHTML, name));

    // The stored built file, byte for byte.
    const stored = join(EHTML, name.replace(/\.html$/, '.built.html'));
    if (!existsSync(stored) || process.env.ENSCRIBE_UPDATE_SNAPSHOTS === '1') writeFileSync(stored, built, 'utf8');
    assert.equal(built, readFileSync(stored, 'utf8'), `${name}: the built file is the stored one`);

    // Every compartment is written into its tag, first, with the stylesheet; no script; no <style> in a compartment.
    const read = fromHtml(built);
    const templates = all(read, (n) => n.type === 'element' && n.tagName === 'template' && n.properties?.shadowRootMode === 'open');
    assert.equal(templates.length, result.tags.size, `${name}: one written compartment for each of the ${result.tags.size} tags`);
    for (const t of templates) {
      const links = (t.content?.children ?? []).filter((n) => n.type === 'element' && n.tagName === 'link');
      assert.ok(links.some((l) => l.properties.href === STYLESHEET), `${name}: each compartment links Enscribe's stylesheet`);
      assert.equal(all(t.content, (n) => n.type === 'element' && n.tagName === 'style').length, 0, `${name}: no compartment holds a <style>`);
    }
    assert.equal(all(read, (n) => n.type === 'element' && n.tagName === 'script').length, 0, `${name}: a built file holds no script`);

    // Each link to a place in the page, in a compartment or not, leads to an element outside every compartment, where
    // a browser finds it (ehtml-spelling.md, "In the page, what a link leads to"): a note's link back to its marker too.
    const outside = (node, out = new Set()) => {
      if (node.type === 'element' && node.properties?.id) out.add(String(node.properties.id));
      for (const c of node.children ?? []) outside(c, out);
      return out;
    };
    const ids = outside(read);
    const hrefs = all(read, (n) => n.type === 'element' && n.tagName === 'a' && String(n.properties?.href ?? '').startsWith('#')).map((a) => a.properties.href);
    const missed = hrefs.filter((href) => !spellingsOf(placeOfHref(href)).some((place) => ids.has(place)));
    assert.deepEqual(missed, [], `${name}: links that lead to no element outside the compartments`);

    // Read back: the author's file's tree.
    assert.deepEqual(treeOf(built), treeOf(text), `${name}: the built file reads back to the tree the author's file reads to`);

    // Built again: the same bytes.
    assert.equal(build(built, stored).built, built, `${name}: a built file built again gives the same bytes`);

    console.log(`PASS: the built file of ${name} — ${templates.length} compartments written, no script; each of its ${hrefs.length} links leads to an element outside the compartments; it reads back to the author's tree, and built again gives the same bytes`);
  }

  // An author's own slot attribute, outside Enscribe's tags (a web component of the author's), stays.
  const own = readFixture('tea.html').replace('<emd-article>', '<my-panel><span slot="summary">Tea</span></my-panel>\n<emd-article>');
  const { built: withOwn } = build(own, join(EHTML, 'tea.html'));
  assert.ok(withOwn.includes('<span slot="summary">Tea</span>'), 'an author\'s own slot attribute stays in the built file');
  assert.equal(build(withOwn, join(EHTML, 'tea.html')).built, withOwn, 'and the built file built again keeps it, with the same bytes');
  console.log('PASS: an author\'s own slot attribute, outside Enscribe\'s tags, stays in the built file, built again too');

  // A note's authored id belongs on the list entry it names, not on the zero-box note host. The reader recovers the
  // authored id from Enscribe's marked metadata so building the file does not change its tree.
  const noteIdSource = readFixture('tea.html').replace('<emd-note>', '<emd-note id="probe">');
  const { built: noteIdBuilt } = build(noteIdSource, join(EHTML, 'tea.html'));
  const noteIdTree = fromHtml(noteIdBuilt);
  const probeIds = all(noteIdTree, (n) => n.type === 'element' && n.properties?.id === 'probe');
  assert.equal(probeIds.length, 1, 'an authored note id occurs once in the built file');
  assert.equal(probeIds[0].tagName, 'li', 'the authored note id is on the note list entry');
  assert.ok(all(noteIdTree, (n) => n.type === 'element' && n.tagName === 'a' && n.properties?.href === '#probe').length > 0, 'the note number links to the list entry id');
  assert.deepEqual(treeOf(noteIdBuilt), treeOf(noteIdSource), 'the built file reads back to the author\'s note id');
  console.log('PASS: an authored note id appears once on its list entry, and the built file reads it back');

  // A compartment a parser would not keep as it stands: written, and said.
  const file = new VFile({ path: join(EHTML, 'tea.html'), value: readFixture('tea.html') });
  const { tree, nodes, hast } = readHtmlDocument(String(file.value), { file });
  const proc = buildRenderingPipeline({ assetsDir: EHTML });
  proc.stringify(proc.runSync(tree, file), file);
  const page = file.data[ENSCRIBE_PAGE_TREE];
  const [figure] = all(page, (n) => n.type === 'element' && n.tagName === 'figure');
  figure.children.push({ type: 'element', tagName: 'p', properties: {}, children: [{ type: 'element', tagName: 'div', properties: {}, children: [] }] });
  const said = [];
  writeBuiltFile({ hast, nodes, page }, { stylesheet: STYLESHEET }, { unwritable: (el, why) => said.push(`<${el.tagName}>: ${why}`) });
  const fig = nodes.find((n) => n.type === 'element' && n.properties?.id === 'fig:cup');
  assert.deepEqual(said, [`<${fig.tagName}>: an HTML parser would not keep it as it stands, written as text inside <template>`], 'the writer says which compartment a parser would not keep');
  console.log(`PASS: a compartment a parser would not keep is written, and the writer says so: ${said[0]}`);
}
