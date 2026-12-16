// Heading-level stamping (#397) — the structural half of the heading-semantics rule
// (notes/specs/render-quality.md RQ-DOC-M4; packages/ehtml/SPEC.md convention 10).
//
// A title element's outline level is a STRUCTURAL fact: one plus the number of outline
// containers (the section ladder + <book-part>, i.e. NAV_ITEM_TAGNAMES) enclosing it.
// <article-title> and <book-title> sit outside every outline container, so the same
// rule yields their anchor level 1 with no special case. Subtitles are deliberately
// NOT stamped — they render with their title's heading group and carry no level.
//
// This plugin stamps `computedHeadingLevel` on outline TITLE nodes at mdast time
// (the same derived-display pattern as numbering's `computedSectionNumber`); the
// render stage (interpret-plugin.js schemaDispatch) materializes the native heading
// wrap from the stamp. The `heading-tags` config gate (DEFAULT ON) is applied HERE,
// not at render: when the kwarg is off, nothing is stamped, so the rendered output
// is byte-identical to the pre-#397 bare-element form by construction.
//
// Runs after the structuring plugins (book/article structuring + section nesting),
// so nesting is physical; independent of numbering (levels stamp whether or not
// sections are numbered).
//
// The same walk gives each heading its address (#643; toc-and-numbering.md, "A heading's address"): it
// records the headings and every id it passes, and at its end each section and book part without an id of
// its own gets `computedAddress`, each title its sign. Computed facts too: the render shows them, no export
// and no written source reads them. This is the one place that makes an address; every list, rail and page
// of a book reads it (addressOf).

import { NAV_ITEM_TAGNAMES, SECTION_TITLE_MAP, addressOf, findTitleNode, isSectionTagname, titleTextOf } from '../lib/section-kinds.js';
import { headingAddress, uniqueId } from '../lib/slugs.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_MINIPAGE_SUBRUN } from '../../core/file-data-keys.js';
import { readConfigBool } from '../lib/config-helpers.js';
import { isEnscribeTag } from '../../core/tag.js';
import { isFrameableLiftable } from '../../core/frameable-elements.js';
import { bookPartType } from './book-structuring.js';
import { lowerList } from './list-structuring.js';

// The outline containers that deepen the level, single-sourced from section-kinds.
const OUTLINE_CONTAINERS = new Set(NAV_ITEM_TAGNAMES);

// The outline TITLE set (RQ-DOC-M4): the anchors + the per-container titles.
// Derived from SECTION_TITLE_MAP so a section-ladder change cannot fork this set.
export const OUTLINE_TITLE_TAGNAMES = Object.freeze([
  'article-title',
  'book-title',
  'book-part-title',
  ...SECTION_TITLE_MAP.values(),
]);
const OUTLINE_TITLES = new Set(OUTLINE_TITLE_TAGNAMES);

function stamp(nodes, outlineDepth) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    const tag = node.tagname;
    if (tag && OUTLINE_TITLES.has(tag)) {
      node.computedHeadingLevel = 1 + outlineDepth;
    }
    const deeper = tag && OUTLINE_CONTAINERS.has(tag) ? outlineDepth + 1 : outlineDepth;
    stamp(node.content, deeper);
    stamp(node.children, deeper);
  }
}

// ── Addresses (#643) ─────────────────────────────────────────────────────────────────

/** What the walk gathers for the addresses: every id the author wrote, and the headings in document order. */
const gathered = () => ({ ids: new Set(), headings: [] });

/** Record one node. A heading in a box is an example or a document of its own: it has no address, as no list names it. */
function gather(found, node, boxed) {
  if (typeof node.id === 'string') found.ids.add(node.id);
  if (!boxed && OUTLINE_CONTAINERS.has(node.tagname)) found.headings.push(node);
}

function gatherAll(found, nodes, boxed) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue;
    gather(found, node, boxed);
    const inside = boxed || isFrameableLiftable(node.tagname);
    gatherAll(found, node.content, inside);
    gatherAll(found, node.children, inside);
  }
}

/** Give each heading its address: in document order, those whose title has no letter last, so none takes another's. */
function giveAddresses({ ids, headings }, signs) {
  const nameless = [];
  for (const heading of headings) {
    if (heading.id != null) continue;
    const address = headingAddress(titleTextOf(heading));
    if (address) heading.computedAddress = uniqueId(address, ids); else nameless.push(heading);
  }
  for (const heading of nameless) {
    heading.computedAddress = uniqueId(`sec:${isSectionTagname(heading.tagname) ? 'section' : bookPartType(heading)}`, ids);
  }
  if (!signs) return;
  for (const heading of headings) {
    const title = findTitleNode(heading);
    if (!title) continue;
    const words = titleTextOf(heading);
    title.computedSign = { href: `#${addressOf(heading)}`, label: words ? `Link to this heading: ${words}` : 'Link to this heading' };
  }
}

/**
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeHeadingLevels() {
  return (tree, file) => {
    const config = file?.data?.[ENSCRIBE_CONFIG];
    if (!readConfigBool(config, 'heading-tags', true)) return; // host-level opt-out: no stamps, no wraps
    stamp(tree.children ?? [], 0);
  };
}

// ─── Wave-1 walk merge (S9+S10): heading stamps + list lowering in ONE walk ──────────
//
// The main pipeline registers this merged transformer in place of the two standalone
// plugins above/in list-structuring.js — the two were adjacent full walks doing
// per-node-independent work. Per-node hook order is load-bearing in exactly one place:
// an outline title CAN sit inside a `<list>` body (section-nesting descends list
// content and mints section-titles there; collectItems later absorbs the section as
// item flow). The pre-merge pass order stamped those titles BEFORE lowering, and a
// lowered list is never re-walked — so the merged walk must stamp-descend a `<list>`
// subtree (stamp([n], depth), heading-levels' exact descent) before lowering it.
// The heading-tags gate applies to STAMPING ONLY — lists lower regardless (the
// standalone list-structuring plugin was unconditional; gating the whole walk would
// leave `<list>` unlowered when heading-tags is off). `list` is not an outline
// container, so lowering never changes any stamp's depth. enscribeListStructuring
// stays exported and registered on the lift path (its own walk) — public API.
export function enscribeHeadingLevelsAndLists() {
  return (tree, file) => {
    const config = file?.data?.[ENSCRIBE_CONFIG];
    const stampOn = readConfigBool(config, 'heading-tags', true);
    const found = gathered();
    mergedWalk(tree.children ?? [], 0, stampOn, file, found, false);
    // A minipage is read in a run of its own; its headings are in a box.
    if (!file?.data?.[ENSCRIBE_MINIPAGE_SUBRUN]) giveAddresses(found, readConfigBool(config, 'heading-links', true));
  };
}

function mergedWalk(nodes, outlineDepth, stampOn, file, found, boxed) {
  if (!Array.isArray(nodes)) return;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || typeof n !== 'object') continue;
    const tag = n.tagname;
    if (isEnscribeTag(n, 'list')) {
      // Stamp any outline titles resident in the list subtree first (see header note),
      // then lower in place; S10 semantics: the lowered result is not re-walked.
      if (stampOn) stamp([n], outlineDepth);
      gatherAll(found, [n], boxed);
      nodes[i] = lowerList(n, file);
      continue;
    }
    gather(found, n, boxed);
    if (stampOn && tag && OUTLINE_TITLES.has(tag)) {
      n.computedHeadingLevel = 1 + outlineDepth;
    }
    const deeper = tag && OUTLINE_CONTAINERS.has(tag) ? outlineDepth + 1 : outlineDepth;
    const inside = boxed || isFrameableLiftable(tag);
    mergedWalk(n.content, deeper, stampOn, file, found, inside);
    mergedWalk(n.children, deeper, stampOn, file, found, inside);
  }
}
