// Each tag's compartment, worked out with no browser (notes/specs/ehtml-spelling.md, "How Enscribe finds each tag's
// parts").
//
// compartmentsOf reads the page Enscribe makes for a document written in HTML, whose HTML carries the links of the
// file's elements and texts (core/emd-from.js), together with the file's numbered nodes (elements/read-elements.js).
// For each Enscribe tag of the file it says what goes in the tag's compartment, and which of the tag's children each
// slot shows. The library calls it in a browser and puts the result into the page; a built file writes the same
// result into the file as `<template shadowrootmode="open">` (built-file.js), which is why each slot gets the name a
// built file uses.
//
// It changes neither tree. Its result is plain data: hast for the compartments and the lists, numbers for the
// children (the file's links), so a test can store it.

import { fromHtml } from 'hast-util-from-html';
import { toHtml } from 'hast-util-to-html';
import { VOCABULARY } from '@enscribejs/ehtml';
import { linkOf } from '../core/emd-from.js';
import { placeOfHref, spellingsOf } from '../interpreter/lib/places.js';
import { enscribeKeyOf } from './read-elements.js';

/** The list tags (`list_element`), by the element of today's page that holds each list. */
const LIST_TAGS = new Map(
  Object.entries(VOCABULARY)
    .filter(([key, entry]) => entry._sourceFile === `${key}.md` && entry.list_element)
    .map(([key, entry]) => [VOCABULARY[entry.list_element].html_output.element, key]),
);

// HTML's spaces (ASCII whitespace): a no-break space is a character.
const isBlank = (node) => node?.type === 'text' && /^[ \t\n\f\r]*$/.test(node.value);

/**
 * @typedef {object} Slot
 * @property {string} name - '' for the slot with no name, else `slot-1`, `slot-2`, …
 * @property {number[]} shows - the links of the tag's children the slot shows, in the file's order
 *
 * @typedef {object} Compartment
 * @property {object[]} compartment - the hast that goes in the tag's compartment, with a `<slot>` for each slot
 * @property {Slot[]} slots
 *
 * @typedef {object} Added - a child Enscribe adds to a tag, because a link leads into it (ehtml-spelling.md, "In the
 *   page, what a link leads to"): a list tag, for a list the author placed no tag for, or HTML a link leads to
 * @property {number} link - the number it goes by in `shows` (one past the file's own)
 * @property {number} into - the tag it is added to, as its last child
 * @property {object} node - the child, as hast, marked `data-emd-added`; a list tag holds its list, marked too
 */

/**
 * Work out each Enscribe tag's compartment.
 *
 * @param {object[]} nodes - the file's numbered elements and texts (readElements' `nodes`)
 * @param {object} page - the page's HTML tree, with the links (file.data[ENSCRIBE_PAGE_TREE])
 * @returns {{ tags: Map<number, Compartment>, lists: Map<number, object[]>, added: Added[], twoPlaces: number[],
 *   unwritable: Array<{ link: number, why: string }> }}
 */
export function compartmentsOf(nodes, page) {
  const file = fileRelations(nodes);
  const pieces = piecesOf(page);
  const reached = linkTargets(page);
  const result = { tags: new Map(), lists: new Map(), added: [], twoPlaces: [], unwritable: [] };
  let nextLink = nodes.length;

  /** The tag's own HTML: its outermost pieces, in their first place; a later place is a copy. */
  const own = new Map();
  for (const [link, found] of pieces) {
    const places = [...new Set(found.map((p) => p.parent))];
    if (places.length > 1 && enscribeKeyOf(nodes[link])) result.twoPlaces.push(link);
    own.set(link, found.filter((p) => p.parent === places[0]).map((p) => p.node));
  }
  const hasHtml = (link) => own.has(link) || file.descendants(link).some((d) => own.has(d));

  for (const [link, el] of nodes.entries()) {
    const key = enscribeKeyOf(el);
    // The root of a page with no root tag is its <body>, HTML's own element (ehtml-spelling.md, "A document"): it gets
    // no compartment, but what Enscribe adds to a document's root, the lists, is added to it as marked children.
    const plainRoot = !key && link === 0 && el?.type === 'element';
    if (!key && !plainRoot) continue;
    const mine = own.get(link) ?? [];
    const list = key && mine.length === 1 && LIST_TAGS.get(mine[0].tagName) === key ? mine[0] : null;
    if (list) {
      // A list tag the author placed: the list goes in as its ordinary children.
      result.lists.set(link, [addedCopy(list)]);
      continue;
    }
    let compartment;
    if (mine.length === 0) {
      // No HTML of its own: one slot, which shows each child that has HTML on the page.
      const shown = file.children(link).filter(hasHtml);
      compartment = shown.length ? [slotMark(shown)] : [];
    } else {
      const added = (node) => {
        const made = { link: nextLink++, into: link, node };
        result.added.push(made);
        return made.link;
      };
      const ownId = el.properties?.id === undefined ? undefined : String(el.properties.id);
      compartment = mine.map((piece) => copyOf(piece, link, { file, own, added, reached, ownId }));
    }
    if (plainRoot) continue;
    result.tags.set(link, slotsOf(link, compartment, file, result));
  }
  return result;
}

// ─── The two trees ────────────────────────────────────────────────────────────────────────────────────────────────

/** The file's own relations, by link: each node's parent, its children, and what is inside it. */
function fileRelations(nodes) {
  const index = new Map(nodes.map((node, link) => [node, link]));
  const parent = new Map();
  const kids = new Map();
  for (const [link, node] of nodes.entries()) {
    const children = (node.children ?? []).filter((c) => index.has(c)).map((c) => index.get(c));
    kids.set(link, children);
    for (const c of children) parent.set(c, link);
  }
  const inside = (m, n) => {
    for (let at = parent.get(m); at !== undefined; at = parent.get(at)) if (at === n) return true;
    return false;
  };
  const childOf = (n, m) => {
    let at = m;
    while (at !== undefined && parent.get(at) !== n) at = parent.get(at);
    return at;
  };
  const descendants = (n) => (kids.get(n) ?? []).flatMap((c) => [c, ...descendants(c)]);
  return { children: (n) => kids.get(n) ?? [], inside, childOf, descendants, node: (n) => nodes[n] };
}

/**
 * For each link, the outermost HTML nodes of the page that carry it, with their parents, in the page's order. The
 * page's own root is the whole page, which no tag stands for (the root tag's HTML is the element structuring built
 * for it), so the walk starts at its children.
 */
function piecesOf(page) {
  const pieces = new Map();
  const walk = (node, parent, carried) => {
    const link = linkOf(node);
    const outer = link !== undefined && !carried.has(link);
    if (outer) pieces.set(link, [...(pieces.get(link) ?? []), { node, parent }]);
    const within = outer ? new Set([...carried, link]) : carried;
    for (const child of node.children ?? []) walk(child, node, within);
  };
  for (const child of page.children ?? []) walk(child, page, new Set());
  return pieces;
}

// ─── A compartment ────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A copy of the tag's HTML, for its compartment. HTML that carries the link of one of the tag's children, where that
 * child's own HTML stands, becomes a slot that shows the child; so does HTML that carries the link of something inside
 * a child that has no HTML of its own. HTML for something written elsewhere, or for something inside a child away from
 * the child's own HTML, is a copy, and stays as Enscribe made it. A list the author placed no tag for becomes a slot
 * that shows the list tag Enscribe adds. HTML that a link leads to, by an id the author's tag does not carry, and that
 * holds only what Enscribe made, becomes a slot that shows it, added to the tag: a link reaches nothing inside a
 * compartment (a note's marker, which the note's link back leads to).
 */
function copyOf(node, tag, at) {
  const link = linkOf(node);
  if (link !== undefined && link !== tag) {
    if (!at.file.inside(link, tag)) return plain(node);
    const child = at.file.childOf(tag, link);
    const childsOwn = at.own.get(child);
    if (childsOwn ? childsOwn.includes(node) : true) return slotMark([child]);
    return plain(node);
  }
  if (link === undefined && node.type === 'element' && LIST_TAGS.has(node.tagName)) return slotMark([at.added(listTag(node))]);
  if (leadsHere(node, at) && onlyEnscribes(node, tag)) return slotMark([at.added(addedCopy(node))]);
  if (node.type !== 'element' && node.type !== 'root') return plain(node);
  return { ...plainShell(node), children: (node.children ?? []).map((c) => copyOf(c, tag, at)) };
}

/** Whether a link on the page leads to this element, by an id the author's tag does not carry. */
function leadsHere(node, at) {
  const id = node.type === 'element' ? node.properties?.id : undefined;
  return id !== undefined && at.reached.has(String(id)) && String(id) !== at.ownId;
}

/** Whether HTML holds only what Enscribe made for the tag: nothing of a child's, and no list. */
function onlyEnscribes(node, tag) {
  const link = linkOf(node);
  if (link !== undefined && link !== tag) return false;
  if (node.type === 'element' && LIST_TAGS.has(node.tagName)) return false;
  return (node.children ?? []).every((c) => onlyEnscribes(c, tag));
}

/** The ids the page's links lead to (`href="#…"`), each as the link writes it and with its `%` escapes read. */
function linkTargets(page) {
  const ids = new Set();
  const walk = (node) => {
    const place = node.type === 'element' && node.tagName === 'a' ? placeOfHref(node.properties?.href) : null;
    if (place !== null) for (const spelling of spellingsOf(place)) ids.add(spelling);
    for (const c of node.children ?? []) walk(c);
  };
  walk(page);
  return ids;
}

/** A copy of HTML as Enscribe made it, without the links. */
function plain(node) {
  if (node.type === 'element' || node.type === 'root') return { ...plainShell(node), children: (node.children ?? []).map(plain) };
  const { data, position, ...rest } = node;
  return rest;
}
function plainShell(node) {
  const { data, position, children, ...rest } = node;
  return node.type === 'element' ? { ...rest, properties: { ...node.properties } } : rest;
}

/** Whether some HTML holds mathematics: KaTeX's output, which KaTeX's stylesheet styles. */
function holdsMath(nodes) {
  return nodes.some((n) => (n.properties?.className ?? []).includes('katex') || holdsMath(n.children ?? []));
}

/**
 * The stylesheets a compartment links: Enscribe's, and KaTeX's when the compartment holds mathematics (ehtml-spelling.md,
 * "One stylesheet for every compartment"). The library and a built file link the same ones.
 *
 * @param {object[]} compartment - the compartment's HTML nodes (compartmentsOf)
 * @param {{ stylesheet: string, katexCss?: string }} links - their addresses
 * @returns {string[]}
 */
export function compartmentStylesheets(compartment, { stylesheet, katexCss }) {
  return [stylesheet, ...(katexCss && holdsMath(compartment) ? [katexCss] : [])];
}

/** A copy of HTML Enscribe adds as a child, marked as Enscribe's (`data-emd-added`), so a second reading skips it. */
function addedCopy(node) {
  const copy = plain(node);
  copy.properties = { ...copy.properties, dataEmdAdded: '' };
  return copy;
}

/** The list tag Enscribe adds for a list the author placed no tag for, marked, holding the list. */
function listTag(list) {
  return { type: 'element', tagName: VOCABULARY[LIST_TAGS.get(list.tagName)].html_name, properties: { dataEmdAdded: '' }, children: [addedCopy(list)] };
}

/** A place in a compartment where a slot stands, showing these children; neighbours become one slot (slotsOf). */
function slotMark(shows) {
  return { type: 'element', tagName: 'slot', properties: {}, children: [], data: { emdSlot: shows } };
}

const isMark = (node) => node?.data?.emdSlot !== undefined;

/**
 * The compartment's slots. Marks that stand side by side under one parent, with only spaces between them, become one
 * slot. Each slot then gets the name a built file gives it (ehtml-spelling.md, "A built file names the same slots"):
 * the slot that shows the tag's words has no name, and so has the one slot of a tag whose slot shows every child;
 * every other is named in order, `slot-1`, `slot-2`. A compartment that cannot be written so is said in `unwritable`.
 */
function slotsOf(tag, compartment, file, result) {
  const runs = [];
  const runOf = new Map();
  const group = (nodes) => {
    let run = null;
    for (const node of nodes) {
      if (isMark(node)) {
        if (!run) { run = { marks: [] }; runs.push(run); }
        run.marks.push(node);
        runOf.set(node, run);
      } else if (!isBlank(node)) {
        run = null;
        group(node.children ?? []);
      }
    }
  };
  group(compartment);

  const order = new Map(file.children(tag).map((c, i) => [c, i]));
  const slots = runs.map((run) => {
    const shows = [...new Set(run.marks.flatMap((mark) => mark.data.emdSlot))];
    shows.sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    return { name: '', shows };
  });
  const showsWords = (slot) => slot.shows.some((c) => file.node(c)?.type === 'text' && !isBlank(file.node(c)));
  const shown = new Set(slots.flatMap((slot) => slot.shows));
  const hidden = file.children(tag).filter((c) => !shown.has(c) && !isBlank(file.node(c)));
  const withWords = slots.filter(showsWords);
  if (withWords.length > 1) result.unwritable.push({ link: tag, why: 'its words go to two slots' });
  const unnamed = withWords[0] ?? (slots.length === 1 && hidden.length === 0 ? slots[0] : null);
  if (unnamed && hidden.some((c) => file.node(c)?.type === 'element')) {
    result.unwritable.push({ link: tag, why: 'a child no slot shows stands beside the slot with no name' });
  }
  let n = 0;
  for (const slot of slots) slot.name = slot === unnamed ? '' : `slot-${++n}`;
  if (!survivesAsText(compartment)) {
    result.unwritable.push({ link: tag, why: 'an HTML parser would not keep it as it stands, written as text inside <template>' });
  }

  // Each run becomes one <slot>: its first mark gives way to it, and its other marks and the spaces between go.
  const slotOf = new Map(runs.map((run, i) => [run, slots[i]]));
  const rebuild = (nodes) => {
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const node = nodes[i];
      const run = runOf.get(node);
      if (run) {
        if (run.marks[0] === node) out.push({ type: 'element', tagName: 'slot', properties: slotOf.get(run).name ? { name: slotOf.get(run).name } : {}, children: [] });
        continue;
      }
      if (isBlank(node) && runOf.get(prevNonBlank(nodes, i)) !== undefined && runOf.get(prevNonBlank(nodes, i)) === runOf.get(nextNonBlank(nodes, i))) continue;
      out.push(node.children ? { ...node, children: rebuild(node.children) } : node);
    }
    return out;
  };
  return { compartment: rebuild(compartment), slots };
}

const prevNonBlank = (nodes, i) => { for (let j = i - 1; j >= 0; j--) if (!isBlank(nodes[j])) return nodes[j]; return undefined; };
const nextNonBlank = (nodes, i) => { for (let j = i + 1; j < nodes.length; j++) if (!isBlank(nodes[j])) return nodes[j]; return undefined; };

/**
 * Whether a compartment, written as HTML text inside `<template>` and read back by an HTML parser, is the compartment
 * Enscribe made: the same elements, nested the same way. A built file writes compartments so; a parser closes some
 * elements at once (`<meta>`) and moves others, and the library, which builds each element itself, is not hit.
 */
function survivesAsText(compartment) {
  const read = fromHtml(`<template>${toHtml(compartment, { allowDangerousHtml: true })}</template>`, { fragment: true });
  const template = read.children.find((n) => n.type === 'element' && n.tagName === 'template');
  return outline(compartment) === outline(template?.content?.children ?? []);
}

/** The elements of some hast, by name and nesting, for comparing two readings of one compartment. */
function outline(nodes) {
  return nodes.map((n) => {
    if (n.type === 'root') return outline(n.children ?? []);
    if (n.type !== 'element') return '';
    return `<${n.tagName}>${outline(n.children ?? [])}</${n.tagName}>`;
  }).join('');
}
