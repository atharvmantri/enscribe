// The built file of a document written in HTML (notes/specs/ehtml-spelling.md, "Where Enscribe's added parts go": a
// built file; built-file design note 1, section 2).
//
// It is the author's file as written, with:
//   - each compartment written into its tag as <template shadowrootmode="open">, the tag's first child, linking
//     Enscribe's stylesheet, and KaTeX's when the compartment holds mathematics;
//   - each child a named slot shows carrying slot="slot-1" and so on (compartments.js names the slots);
//   - the two lists as children marked data-emd-added, inside the list tags Enscribe adds, which are marked too, and a
//     note's marker as a marked child of the note (ehtml-spelling.md, "In the page, what a link leads to");
//   - in the head, the stylesheets the library links there (Enscribe's, KaTeX's, the document fonts'), marked
//     data-emd-added, so the library adds none to a built file.
// It holds no script. A browser builds the compartments while it reads the file, with no JavaScript.
//
// The writer starts from the author's own tags: it leaves out what an earlier build added (the written compartments,
// the marked children, the slot attributes), as the reader does, so a built file built again gives the same bytes.

import { find, html as htmlSchema } from 'property-information';
import { toHtml } from 'hast-util-to-html';
import { compartmentsOf, compartmentStylesheets } from './compartments.js';
import { enscribeNames } from './read-elements.js';

const MODE = find(htmlSchema, 'shadowrootmode').property;
const ADDED = find(htmlSchema, 'data-emd-added').property;
const SLOT = find(htmlSchema, 'slot').property;
const NOTE_ID = find(htmlSchema, 'data-emd-note-id').property;

/** A stylesheet link, as a compartment and the head of a built file carry it. */
const stylesheetLink = (href) => ({ type: 'element', tagName: 'link', properties: { rel: ['stylesheet'], href }, children: [] });

/** Whether an HTML node is one an earlier build added: a written compartment, a list, a head link, each marked as Enscribe's. */
const addedByABuild = (node) => node.type === 'element' && Object.hasOwn(node.properties ?? {}, ADDED);

/**
 * Write the built file of a document written in HTML.
 *
 * @param {{ hast: object, nodes: object[], page: object }} read - the author's file as HTML and its numbered nodes
 *   (readHtmlDocument), and the page Enscribe makes of it, with the links (ENSCRIBE_PAGE_TREE)
 * @param {{ stylesheet: string, katexCss?: string, fontsCss?: string }} links - the addresses of Enscribe's stylesheet,
 *   KaTeX's and the document fonts'
 * @param {{ unwritable?: (element: object, why: string) => void }} [say] - told of each compartment that is written,
 *   but that a browser reading the file will not build as Enscribe made it (compartmentsOf, `unwritable`), with the
 *   author's element and the reason
 * @returns {string} the built file
 */
export function writeBuiltFile({ hast, nodes, page }, links, { unwritable } = {}) {
  const result = compartmentsOf(nodes, page);
  for (const { link, why } of result.unwritable) unwritable?.(nodes[link], why);
  // A copy of the author's file, node for node, so that each numbered node has its copy.
  const copyOf = new Map();
  const enscribe = enscribeNames();
  const copy = (node, parent) => {
    const made = { ...node };
    if (node.properties) {
      made.properties = { ...node.properties };
      // An authored note id belongs to its list entry, where the note's number leads. Keep it on the host as
      // Enscribe metadata so reading the built file still recovers the author's note id.
      if (node.tagName === 'emd-note' && made.properties.id) {
        made.properties[NOTE_ID] = made.properties.id;
        delete made.properties.id;
      }
      // A slot attribute on a child of an Enscribe tag is an earlier build's; one elsewhere is the author's, and stays.
      if (parent && enscribe.has(parent.tagName)) delete made.properties[SLOT];
    }
    if (node.children) made.children = node.children.filter((c) => !addedByABuild(c)).map((c) => copy(c, node));
    delete made.position;
    copyOf.set(node, made);
    return made;
  };
  const root = copy(hast, null);
  const element = (link) => copyOf.get(nodes[link]);

  for (const [link, { compartment, slots }] of result.tags) {
    const host = element(link);
    const styles = compartmentStylesheets(compartment, links).map(stylesheetLink);
    host.children.unshift({ type: 'element', tagName: 'template', properties: { [MODE]: 'open', [ADDED]: '' }, children: [], content: { type: 'root', children: [...styles, ...compartment] } });
    for (const slot of slots) {
      if (!slot.name) continue;
      for (const shown of slot.shows) if (shown < nodes.length && element(shown).type === 'element') element(shown).properties[SLOT] = slot.name;
    }
  }
  for (const [link, children] of result.lists) element(link).children.push(...children);
  for (const added of result.added) {
    const child = { ...added.node, properties: { ...added.node.properties } };
    for (const slot of result.tags.get(added.into)?.slots ?? []) if (slot.name && slot.shows.includes(added.link)) child.properties[SLOT] = slot.name;
    element(added.into).children.push(child);
  }

  // The head links what the library links there (library.js, linkInHead): Enscribe's stylesheet, whose tokens reach
  // every compartment, KaTeX's, whose fonts are the document's, and the document fonts'. They are marked as Enscribe's
  // even when the author's head links them too: the mark is how Enscribe's stylesheet knows the file is built, and
  // shows its written compartments with no library (default.css, "A document written in HTML").
  const head = findElement(root, 'head');
  head?.children.push(...[links.stylesheet, links.katexCss, links.fontsCss].filter(Boolean)
    .map((href) => { const l = stylesheetLink(href); l.properties[ADDED] = ''; return l; }));
  return toHtml(root, { allowDangerousHtml: true });
}

function findElement(node, name) {
  if (node.type === 'element' && node.tagName === name) return node;
  for (const child of node.children ?? []) {
    const found = findElement(child, name);
    if (found) return found;
  }
  return null;
}
