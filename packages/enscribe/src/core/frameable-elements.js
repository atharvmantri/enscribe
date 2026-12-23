// The frameable elements (notes/specs/frameable.md): the members of the class, by tagname.
//
// Frameable elements (`<fig>`, `<table>`, `<csv>`, `<tsv>`, `<mermaid>`, `<abc>`, `<diagram>`, `<svg>`, `<frame>`,
// `<aside>`, `<minipage>`) are body-content tags that may carry a title and a caption. Their `caption=` and `title=`
// are content, read as the children of their names where the content of tags is read (parser/recursive-content.js,
// "Attributes that are content"; the vocabulary says which attributes are, #515): this module says only which elements
// are members. A member whose body the parser keeps as written takes a <caption> that opens its body as its caption
// (leadingChildOf, plugins/normalize-to-canonical.js; #676), the gate's frameable step flags a second caption, and a
// heading in a member's box has no address (heading-addresses.js).

/** The members of the frameable class, by tagname (a shorthand the gate rewrites, `<csv>` or `<mermaid>`, included). */
export const FRAMEABLE_ELEMENTS = new Set([
  'fig', 'table', 'csv', 'tsv', 'mermaid', 'abc',
  'diagram',   // #22 slice 3: the diagram host
  'svg', 'frame',
  'aside',     // #31: aside joins the frameable class
  'minipage',  // #115: its body is a sealed sub-document; its caption and title are carried beside it
]);

/**
 * Is the given tagname a frameable element?
 *
 * @param {string} tagname
 * @returns {boolean}
 */
export function isFrameable(tagname) {
  return FRAMEABLE_ELEMENTS.has(tagname);
}
