// Each tag's compartment, worked out with no browser (notes/specs/ehtml-spelling.md, "How Enscribe finds each
// tag's parts"; reply 5, condition b).
//
// One function, compartmentsOf, reads the page Enscribe makes for tea.html together with the file's numbered nodes,
// and says for each Enscribe tag what goes in its compartment and which of its children each slot shows. The
// library calls it in a browser; a built file writes its result into the file. Here it runs in Node:
//
//   - its whole result for tea.html is a stored tree, ehtml-examples/tea.compartments.json, written as HTML and
//     tag names so that a person can read it (`ENSCRIBE_UPDATE_SNAPSHOTS=1` writes it again);
//   - the facts the spec states are checked one by one: every compartment can be written in a built file; the
//     figure shows its caption through the slot with no name; the theorem's name and body go to two named slots;
//     a citation shows none of its words; a note shows only its marker, which Enscribe adds to the note's tag so
//     that the note's link back reaches it, through one named slot; the list of notes and the list of references,
//     whose tags the author did not place, each get a list tag that Enscribe adds to the root, and the root shows
//     them through a slot;
//   - two notes in one paragraph, written here, the second with an id of the author's: each gets its own marker,
//     added to its own tag and shown by its own slot, and each link back on the page leads to one of them;
//   - each tag's `html_words` in the vocabulary holds on the pages of tea.html and settings.html: a tag that declares
//     it has no slot for its words, and a tag whose words neither a slot nor its compartment shows declares it
//     (packages/ehtml/SPEC.md; the stylesheet hides those tags until the library defines them).
//
// Tags are named by their start tag as the file writes it, so this test types no tag's HTML name.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { toHtml } from 'hast-util-to-html';
import { VOCABULARY } from '@enscribejs/ehtml';
import { VFile } from 'vfile';
import { compartmentsOf, readHtmlDocument, buildRenderingPipeline, ENSCRIBE_PAGE_TREE } from '../src/interpreter/index.js';
import { renderHtmlFixture, EHTML } from './ehtml-helpers.js';

const STORED = join(EHTML, 'tea.compartments.json');

/** A tag as the file writes it: its start tag, and its place among tags of that name when there are several. */
function namer(nodes) {
  const startTag = (el) => `<${el.tagName}${Object.entries(el.properties ?? {}).map(([k, v]) => ` ${k === 'className' ? 'class' : k}="${[].concat(v).join(' ')}"`).join('')}>`;
  const count = new Map();
  const names = new Map();
  for (const [link, el] of nodes.entries()) {
    if (el?.type !== 'element') continue;
    const tag = startTag(el);
    const n = (count.get(tag) ?? 0) + 1;
    count.set(tag, n);
    names.set(link, n === 1 ? tag : `${tag} ${n}`);
  }
  return (link, nodes) => names.get(link) ?? (nodes[link]?.type === 'text' ? JSON.stringify(nodes[link].value) : `#${link}`);
}

function describe(result, nodes) {
  const name = namer(nodes);
  const added = new Map(result.added.map((a) => [a.link, a]));
  const shown = (link) => (added.has(link) ? `<${added.get(link).node.tagName} data-emd-added>` : name(link, nodes));
  const tags = {};
  for (const [link, c] of [...result.tags].sort(([a], [b]) => a - b)) {
    tags[name(link, nodes)] = {
      compartment: toHtml(c.compartment, { allowDangerousHtml: true }),
      slots: Object.fromEntries(c.slots.map((s) => [s.name || '(no name)', s.shows.map(shown)])),
    };
  }
  return {
    tags,
    lists: Object.fromEntries([...result.lists].map(([link, children]) => [name(link, nodes), toHtml(children, { allowDangerousHtml: true })])),
    added: result.added.map((a) => ({ into: name(a.into, nodes), added: toHtml(a.node, { allowDangerousHtml: true }) })),
    twoPlaces: result.twoPlaces.map((link) => name(link, nodes)),
    unwritable: result.unwritable.map(({ link, why }) => `${name(link, nodes)}: ${why}`),
  };
}

export function run() {
  const { nodes, page } = renderHtmlFixture('tea.html');
  const result = compartmentsOf(nodes, page);
  const tagOf = (wanted) => [...result.tags].filter(([link]) => nodes[link]?.tagName === wanted);
  const childOf = (link) => nodes[link];

  // Since the page writes its title block in <title-block> (#878), every compartment of tea.html can be written.
  assert.deepEqual(result.unwritable.map(({ link, why }) => `<${nodes[link]?.tagName}>: ${why}`), [], 'every compartment of tea.html can be written in a built file');
  assert.deepEqual(result.twoPlaces, [], 'no tag of tea.html stands in two places');

  // Each tag's html_words holds on the pages of both examples (packages/ehtml/SPEC.md, html_words): a tag that declares
  // it has no slot for its words; and a tag whose words no slot shows, and whose compartment does not hold them as
  // written (as a code block's <pre> does), declares it.
  const entryOf = (el) => Object.entries(VOCABULARY).find(([key, e]) => e._sourceFile === `${key}.md` && e.html_name === el.tagName)?.[1];
  const textOf = (n) => (n.type === 'text' ? n.value : (n.children ?? []).map(textOf).join(''));
  const squash = (t) => t.replace(/\s+/g, ' ').trim();
  const kinds = new Map();
  for (const name of ['tea.html', 'settings.html']) {
    const { nodes: own, page: made } = renderHtmlFixture(name);
    for (const [link, { compartment, slots }] of compartmentsOf(own, made).tags) {
      const el = own[link];
      const words = (el.children ?? []).filter((c) => c.type === 'text' && c.value.trim());
      if (!words.length) continue;
      const slotted = words.some((w) => slots.some((slot) => slot.shows.includes(own.indexOf(w))));
      const asWritten = squash(compartment.map(textOf).join('')).includes(squash(words.map((w) => w.value).join('')));
      const declares = entryOf(el)?.html_words !== undefined;
      if (declares) assert.ok(!slotted, `${name}: <${el.tagName}> declares html_words, and a slot shows its words`);
      if (!slotted && !asWritten) assert.ok(declares, `${name}: no slot shows the words of <${el.tagName}>, nor its compartment, and its entry does not declare html_words`);
      kinds.set(el.tagName, declares ? 'declares' : slotted ? 'slot' : 'as written');
    }
  }
  const by = (what) => [...kinds].filter(([, how]) => how === what).map(([name]) => `<${name}>`).join(', ');
  console.log(`PASS: html_words holds on the pages of tea.html and settings.html, for ${kinds.size} kinds of tag with words: declared by ${by('declares')}; shown by a slot: ${by('slot')}; shown as written: ${by('as written') || 'none'}`);

  const [[, fig]] = tagOf(VOCABULARY.fig.html_name);
  assert.equal(fig.slots.length, 1, 'the figure has one slot');
  assert.equal(fig.slots[0].name, '', 'the figure\'s slot has no name');
  assert.deepEqual(fig.slots[0].shows.map((l) => childOf(l)?.tagName), [VOCABULARY.caption.html_name], 'the figure\'s slot shows its caption');

  const [[, theorem]] = tagOf(VOCABULARY.theorem.html_name);
  assert.deepEqual(theorem.slots.map((s) => s.name), ['slot-1', 'slot-2'], 'the theorem has two named slots');
  assert.deepEqual(theorem.slots.map((s) => s.shows.map((l) => childOf(l)?.tagName)), [[VOCABULARY.name.html_name], [VOCABULARY.p.html_name]],
    'the theorem\'s first slot shows its name, its second its paragraph');

  for (const [, c] of tagOf(VOCABULARY.cite.html_name)) assert.equal(c.slots.length, 0, `<${VOCABULARY.cite.html_name}> shows none of its words`);

  // A note's marker stands in the page, where the note's link back reaches it (ehtml-spelling.md, "In the page, what a
  // link leads to"): Enscribe adds it to the note's tag, marked, and one named slot shows it; no slot shows the words.
  const notes = tagOf(VOCABULARY.note.html_name);
  assert.ok(notes.length > 0, 'tea.html holds a note');
  for (const [link, c] of notes) {
    const marker = result.added.find((a) => a.into === link);
    assert.ok(marker, 'Enscribe adds the note\'s marker to the note\'s tag');
    assert.equal(marker.node.properties.id, `noteref-1`, 'the added child is the marker the note\'s link back leads to');
    assert.ok(Object.hasOwn(marker.node.properties, 'dataEmdAdded'), 'the marker is marked as Enscribe\'s');
    assert.deepEqual(c.slots.map((s) => [s.name, s.shows]), [['slot-1', [marker.link]]], 'one named slot shows the marker, and none of the note\'s words');
  }

  // tea.html places neither list tag: Enscribe adds both, the notes' and the references', in the page's order.
  const root = nodes.findIndex((el) => el?.tagName === VOCABULARY.article.html_name);
  const lists = result.added.filter((a) => a.into === root);
  assert.deepEqual(lists.map((a) => a.node.tagName), [VOCABULARY.endnotes.html_name, VOCABULARY.bibliography.html_name], 'Enscribe adds a tag for the list of notes and one for the list of references');
  for (const list of lists) {
    assert.equal(list.into, root, `the ${list.node.tagName} tag is added to the root`);
    assert.ok(result.tags.get(root).slots.some((s) => s.shows.includes(list.link)), `the root shows the added ${list.node.tagName} tag through a slot`);
  }
  console.log('PASS: compartmentsOf — tea.html\'s compartments can all be written; figure, theorem, note, citation and the two lists as the spec says');

  const described = describe(result, nodes);
  if (process.env.ENSCRIBE_UPDATE_SNAPSHOTS === '1' || !existsSync(STORED)) {
    if (process.env.ENSCRIBE_UPDATE_SNAPSHOTS !== '1') throw new Error(`no stored compartments at ${STORED}: run with ENSCRIBE_UPDATE_SNAPSHOTS=1 and read the file`);
    writeFileSync(STORED, `${JSON.stringify(described, null, 2)}\n`);
    console.log(`WROTE: ${STORED}`);
  }
  assert.deepEqual(described, JSON.parse(readFileSync(STORED, 'utf8')), 'tea.html\'s compartments differ from the stored tree');
  console.log('PASS: compartmentsOf — tea.html\'s compartments are the stored tree');

  // Two notes in one paragraph, the second with an id of the author's: each note's marker is added to its own tag and
  // shown by its own slot, and each link back on the page leads to one of the added markers.
  const [article, meta, title, note] = ['article', 'meta', 'title', 'note'].map((key) => VOCABULARY[key].html_name);
  const two = `<!DOCTYPE html><html><head><title>Two notes</title></head><body><${article}>
<${meta}><${title}>Two notes</${title}></${meta}>
<p>We waited.<${note}>Ten minutes.</${note}> Then we poured.<${note} id="probe">Measured.</${note}></p>
</${article}></body></html>`;
  const file = new VFile({ path: join(EHTML, 'two-notes.html'), value: two });
  const read = readHtmlDocument(two, { file });
  const proc = buildRenderingPipeline({ assetsDir: EHTML });
  proc.stringify(proc.runSync(read.tree, file), file);
  const twoPage = file.data[ENSCRIBE_PAGE_TREE];
  const twoNotes = compartmentsOf(read.nodes, twoPage);
  const noteLinks = [...twoNotes.tags.keys()].filter((link) => read.nodes[link]?.tagName === note);
  assert.equal(noteLinks.length, 2, 'the document holds two notes');
  const markers = noteLinks.map((link) => {
    const added = twoNotes.added.filter((a) => a.into === link);
    assert.equal(added.length, 1, 'each note gets one added marker');
    assert.deepEqual(twoNotes.tags.get(link).slots.map((s) => [s.name, s.shows]), [['slot-1', [added[0].link]]], 'each note\'s one named slot shows its own marker');
    return String(added[0].node.properties.id);
  });
  const backs = [];
  const walk = (node) => {
    if (node.type === 'element' && node.tagName === 'a' && String(node.properties?.href ?? '').startsWith('#noteref-')) backs.push(node.properties.href.slice(1));
    for (const c of node.children ?? []) walk(c);
  };
  walk(twoPage);
  assert.deepEqual(backs.sort(), [...markers].sort(), 'each link back on the page leads to one of the added markers');
  console.log(`PASS: compartmentsOf — two notes in one paragraph, one with an id of the author's: each marker (${markers.join(', ')}) is added to its own note and shown by its own slot, and the links back lead to them`);
}
