// The list (notes/specs/lists.md; #484, part 2). From the gate on, every list is a `<list>` tag that holds only
// `<li>` tags, whatever its spelling, and each item holds its blocks, its paragraphs as written. This handler writes the
// page's `<ul>` or `<ol>`, with an `<li>` for each item, laid out as Markdown's list has always been on the page
// (mdast-util-to-hast's list item: a line break around each item, and around each block in an item), so a page whose
// items do not change keeps its bytes. An item that holds exactly one paragraph shows it bare (the tight/loose state,
// notes/specs/shape-tokens.md): the one function that decides it, showsParagraphBare, is asked here.

import { isEnscribeTag } from '../../core/tag.js';
import { showsParagraphBare } from '../lib/content-model.js';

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

const isParagraph = (h) => h?.type === 'element' && h.tagName === 'p';

/**
 * One item, as mdast-util-to-hast lays out a list item: a line break before each block, except a bare paragraph that
 * opens the item, and after the last one unless it is a bare paragraph; a bare paragraph's words stand in the item.
 */
function itemHast(state, li) {
  const results = (Array.isArray(li.content) ? li.content : []).flatMap((child) => {
    const made = state.one(child, li);
    return made == null ? [] : Array.isArray(made) ? made : [made];
  });
  const loose = !showsParagraphBare(li);
  const children = [];
  results.forEach((child, at) => {
    if (loose || at !== 0 || !isParagraph(child)) children.push(EOL());
    if (isParagraph(child) && !loose) children.push(...child.children);
    else children.push(child);
  });
  const tail = results.at(-1);
  if (tail && (loose || !isParagraph(tail))) children.push(EOL());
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
