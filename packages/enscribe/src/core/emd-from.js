// The link from a node to the element or text it was read from (notes/specs/ehtml-spelling.md, "The link").
//
// The reader of HTML documents numbers each element and each piece of text it reads, in the order of the file, and
// gives each tree node it makes from one that number as `data.emdFrom`. Every step keeps the numbers of the nodes
// it keeps. A step that puts new nodes in a node's place gives them the node's number (`carryLink`). The page's
// writer gives each HTML node it makes from a tree node that node's number (`marking`, around every handler of the
// HTML conversion). `hast-util-to-html` never writes `data`, so the page Enscribe makes today does not change; a
// tree read from the shorthand has no numbers at all. The library reads the numbers to find each tag's parts
// (elements/compartments.js).

/**
 * The link a node carries, or undefined.
 *
 * @param {object|null|undefined} node
 * @returns {number|undefined}
 */
export const linkOf = (node) => node?.data?.emdFrom;

/**
 * Give the nodes made from `from` the link `from` carries, when it carries one. A node that already carries a link
 * keeps it: it was made from something deeper, such as a child a handler gives back as it is.
 *
 * @template T
 * @param {T} made - the node, or the nodes, made from `from`
 * @param {object|null|undefined} from - the node they were made from
 * @returns {T} `made`, unchanged but for the links
 */
export function markMadeFrom(made, from) {
  const link = linkOf(from);
  if (link === undefined) return made;
  for (const node of Array.isArray(made) ? made : [made]) {
    if (node && typeof node === 'object' && linkOf(node) === undefined) node.data = { ...node.data, emdFrom: link };
  }
  return made;
}

/**
 * A handler of the HTML conversion whose output carries the link of the node it was given.
 *
 * @param {Function} handler - (state, node, parent) => hast
 * @returns {Function}
 */
export const marking = (handler) => (state, node, parent) => markMadeFrom(handler(state, node, parent), node);

/**
 * A step that puts new nodes in a node's place gives them its link: a reference's link, a note's marker, the list
 * that stands where the author placed its tag.
 *
 * @param {object} from - the node replaced
 * @param {object[]} replacements - the nodes that stand in its place
 * @returns {object[]} `replacements`
 */
export const carryLink = (from, replacements) => markMadeFrom(replacements, from);
