// Shared replacement-walk helper — the mutating counterpart to discover().
//
// walkReplace(nodes, tagname, process) walks `nodes` in pre-order DFS, and for
// each enscribeTag whose tagname matches, calls process(node) and splices the
// returned replacement array in place of the original node. Handles 1-to-N
// replacement (process may return 1, 2, or more nodes — as cite-resolution
// does for a <cite> with mixed found/missing keys).
//
// For non-matching nodes: recurses into
//   - enscribeTag .content arrays, guarded by !node.isOpaqueContent
//     (math bodies, DSL payloads, and other opaque content are not node trees
//     and must not be descended into)
//   - mdast .children arrays (paragraphs, blockquotes, list items, etc.)
//
// This descent logic is identical to discover()'s, making the two walks
// consistent: discover() registers nodes read-only; walkReplace replaces them.
//
// Taken from the guarded copy in cite-resolution.js (the one walker that
// correctly skipped opaque content) and generalized over tagname. The
// xref-resolution.js copy previously lacked the !isOpaqueContent guard; the
// note-placement.js copy (walkAndSplice) used a slightly different signature
// (noteMap + createMarker instead of a single process callback). All three
// now delegate here.

import { isEnscribeTag } from '../tag.js';
import { descendCarried } from './cell-descent.js';
import { markMadeFrom } from '../emd-from.js';

/**
 * Walk a node array in-place, replacing enscribeTag nodes of a given tagname.
 *
 * @param {Array}    nodes    - node array to walk and mutate
 * @param {string}   tagname  - the enscribeTag tagname to match
 * @param {Function} process  - (node: object) => Array<object>
 *                              Called for each matching node. Must return an
 *                              array of replacement nodes (may be empty, 1, or
 *                              multiple). The splice advances by the returned
 *                              array's length.
 */
export function walkReplace(nodes, tagname, process) {
  globalThis.__enscribeWalkTally?.('walkReplace');   // walk-budget guard hook (once per walk, not per recursion)
  walkReplaceNodes(nodes, tagname, process);
}

function walkReplaceNodes(nodes, tagname, process) {
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    if (isEnscribeTag(node, tagname)) {
      // What stands in a node's place carries its link (ehtml-spelling.md, "The link"): a reference's link, a note's marker.
      const replacements = markMadeFrom(process(node), node);
      nodes.splice(i, 1, ...replacements);
      i += replacements.length;
    } else {
      // Recurse into non-opaque enscribeTag content.
      if (isEnscribeTag(node) && Array.isArray(node.content) && !node.isOpaqueContent) {
        walkReplaceNodes(node.content, tagname, process);
      }
      // Recurse into mdast children.
      if (node.children && Array.isArray(node.children)) {
        walkReplaceNodes(node.children, tagname, process);
      }
      // #21 / #106: recurse into parsed (`_parsedCells`) and complex-HTML
      // (`_htmlTable`) table cells so cross-reference / cite / note resolution reaches content
      // authored inside a table cell — the cell's inline array is mutated in place
      // and the handler reads the same array. Shared with discover.js (#170).
      // No-op without a stamp → byte-identical.
      descendCarried(node, (inline) => walkReplaceNodes(inline, tagname, process));
      // A box's resolved body stands where the box stands (minipage.md, "Citations"): a box's citations are the
      // document's, which the document resolves here, in its order (#763). By the time the document walks, the box's
      // own run has replaced its cross-references and notes, so the other walks find nothing there to replace.
      if (Array.isArray(node.minipageResolved)) walkReplaceNodes(node.minipageResolved, tagname, process);
      i++;
    }
  }
}
