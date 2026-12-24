// The list (notes/specs/lists.md; #484, part 2). From the gate on, every list is a `<list>` tag that holds only
// `<li>` tags, whatever its spelling, and each item's paragraphs are already decided (the tight/loose state of
// notes/specs/shape-tokens.md): an item holds a run of words where its one paragraph stood, or its paragraphs. This
// handler writes the page's `<ul>` or `<ol>`, with an `<li>` for each item, laid out as Markdown's list has always
// been on the page (mdast-util-to-hast: a line break around each item, and around each block in an item), so a page
// whose items do not change keeps its bytes.

import { phrasing } from 'mdast-util-phrasing';
import { isEnscribeTag } from '../../core/tag.js';
import { INLINE_TAGNAMES } from '../lib/content-model.js';

const EOL = () => ({ type: 'text', value: '\n' });

/** The marker's values, from the list's entry (list.md, `marker`'s `values`). */
const markerValues = (vocab) => new Set(vocab?.enscribe_attributes?.kwargs?.marker?.values ?? []);

/** An id and classes, as an element's properties. */
function idAndClasses(node) {
  const properties = {};
  if (node.id) properties.id = node.id;
  if (node.classes?.length) properties.className = [...node.classes];
  return properties;
}

/**
 * Whether a node an item holds is words, which stand in the item as they would in a paragraph, or a block. Markdown's
 * own nodes take Markdown's own answer (mdast-util-phrasing); a tag is words when it stands in a line of text
 * (`source_position: inline`, INLINE_TAGNAMES); an error mark stands in words.
 */
function isWords(node) {
  switch (node?.type) {
    case 'enscribeTag':
      return INLINE_TAGNAMES.has(node.tagname);
    case 'enscribeTagError':
    case 'enscribeParseError':
      return true;
    default:
      return phrasing(node);
  }
}

/** One item: its run of words as they stand, and a line break before each block and after the last one. */
function itemHast(state, li) {
  const units = [];
  for (const child of Array.isArray(li.content) ? li.content : []) {
    const made = state.one(child, li);
    const nodes = made == null ? [] : Array.isArray(made) ? made : [made];
    const words = isWords(child);
    const last = units.at(-1);
    if (words && last?.words) last.nodes.push(...nodes);
    else units.push({ words, nodes });
  }
  const children = [];
  units.forEach((unit, at) => {
    if (at !== 0 || !unit.words) children.push(EOL());
    children.push(...unit.nodes);
  });
  if (units.length && !units.at(-1).words) children.push(EOL());
  const result = { type: 'element', tagName: 'li', properties: idAndClasses(li), children };
  state.patch(li, result);
  return result;
}

/**
 * Handler for the `<list>` tag.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - enscribeTag with tagname "list", holding `<li>` tags
 * @param {object} vocab - the list's vocabulary entry
 * @param {{ file?: import('vfile').VFile }} [opts]
 * @returns {import('hast').Element}
 */
export function listHandler(state, node, vocab, opts = {}) {
  const ordered = node.booleans?.ordered === true;
  const kwargs = node.kwargs ?? {};
  const properties = idAndClasses(node);
  // HTML's own attributes on <ol>: a start other than 1, and the downward count.
  const start = ordered && kwargs.start != null ? Number.parseInt(String(kwargs.start), 10) : null;
  if (Number.isFinite(start) && start !== 1) properties.start = start;
  if (kwargs.marker != null) {
    const marker = String(kwargs.marker);
    if (markerValues(vocab).has(marker)) properties.style = `list-style-type: ${marker}`;
    else opts.file?.message?.(`<list>: unknown marker "${marker}" — using the default list style`, node, 'enscribe:list-marker');
  }
  if (ordered && node.booleans?.reversed === true) properties.reversed = true;
  const items = (Array.isArray(node.content) ? node.content : []).filter((child) => isEnscribeTag(child, 'li'))
    .map((li) => itemHast(state, li));
  const result = { type: 'element', tagName: ordered ? 'ol' : 'ul', properties, children: state.wrap(items, true) };
  state.patch(node, result);
  return result;
}
