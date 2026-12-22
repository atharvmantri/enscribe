// Shared normalization-walk helper — the type-predicate counterpart to walkReplace().
//
// walkNormalize(nodes, predicate, process) walks `nodes` in pre-order DFS.
// For each node where predicate(node) returns true, calls process(node) and
// replaces the node in place with the returned replacement node.
//
// Unlike walkReplace(), which matches by enscribeTag tagname, this walker
// matches by an arbitrary predicate — designed for normalizing standard mdast
// nodes (e.g. inlineMath, math, heading, table) produced by delegated parsers
// like remark-math and remark-gfm, which are not enscribeTag nodes.
//
// Descent rules are identical to walkReplace()'s:
//   - Recurse into enscribeTag .content arrays, guarded by !node.isOpaqueContent
//     (math bodies, DSL payloads, and other opaque content are raw strings or
//     DSL payloads — not node trees — and must not be descended into)
//   - Recurse into a node's .parts (what it carries beside a body kept as
//     written: a caption, a title read from an attribute; #515)
//   - Recurse into mdast .children arrays (paragraphs, blockquotes, list
//     items, etc.)
//
// The replacement node is descended into after replacement. Rationale: a
// normalized enscribeTag with non-opaque content (e.g. a heading normalized
// to a section node, whose content is inline mdast) may itself contain further
// normalizable nodes. For math nodes the content is opaque (isOpaqueContent:
// true) so descent into the replacement never recurses — the guard prevents it.
// This matches walkReplace()'s behavior, which advances past the replacement
// and then recurses into its children if the replacement is a non-opaque tag.
//
// NOTE: process() returns EITHER one node (the 1-to-1 case) OR an array of nodes
// (a 1-to-N fragment splice). 1-to-1 is the norm — most normalizers replace one
// mdast node with one canonical node. The 1-to-N form exists for the literal print of
// a GFM footnote definition (`liftFootnoteDefinition`), which splices its `[^1]: `
// prefix into the body's first paragraph and the body's other blocks after it (no
// wrapper element). Each returned node is descended into (it may carry further
// normalizable content). A `null`/empty-array return deletes the node.

import { isEnscribeTag } from '../tag.js';

/**
 * Walk a node array in-place, replacing nodes that match `predicate`.
 *
 * @param {Array}    nodes     - node array to walk and mutate
 * @param {Function} predicate - (node: object) => boolean
 *                               Returns true for nodes that should be replaced.
 * @param {Function} process   - (node: object) => (object | object[])
 *                               Called for each matching node. Returns the single
 *                               replacement node (1-to-1), or an array of nodes
 *                               spliced in its place (1-to-N).
 */
export function walkNormalize(nodes, predicate, process) {
  globalThis.__enscribeWalkTally?.('walkNormalize');   // walk-budget guard hook (once per walk, not per recursion)
  walkNormalizeNodes(nodes, predicate, process);
}

function walkNormalizeNodes(nodes, predicate, process) {
  let i = 0;
  while (i < nodes.length) {
    const node = nodes[i];
    if (predicate(node)) {
      const result = process(node);
      if (Array.isArray(result)) {
        // 1-to-N: splice the fragment in place and DO NOT advance — the while loop
        // re-visits each spliced node from `i`, so any raw mdast among them (e.g. a
        // footnote body's strong/emphasis) is itself normalized, and its children are
        // descended into by the normal loop. The 1-to-N producer must not return a node
        // that re-matches `predicate` (else re-visiting loops); liftFootnoteDefinition
        // returns only paragraphs and the body's blocks, so it terminates.
        nodes.splice(i, 1, ...result);
      } else {
        nodes.splice(i, 1, result);
        // Descend into the replacement — it may itself carry normalizable content.
        // For opaque replacements (isOpaqueContent: true, e.g. math), the guards
        // below prevent any descent, so this is a no-op in the math case.
        if (isEnscribeTag(result) && Array.isArray(result.content) && !result.isOpaqueContent) {
          walkNormalizeNodes(result.content, predicate, process);
        }
        if (result.children && Array.isArray(result.children)) {
          walkNormalizeNodes(result.children, predicate, process);
        }
        // What a node carries beside a body kept as written: its parts (a caption, a title read from an attribute).
        if (Array.isArray(result.parts)) walkNormalizeNodes(result.parts, predicate, process);
        i++;
      }
    } else {
      // Recurse into non-opaque enscribeTag content.
      if (isEnscribeTag(node) && Array.isArray(node.content) && !node.isOpaqueContent) {
        walkNormalizeNodes(node.content, predicate, process);
      }
      // Recurse into mdast children.
      if (node.children && Array.isArray(node.children)) {
        walkNormalizeNodes(node.children, predicate, process);
      }
      // What a node carries beside a body kept as written: its parts (a caption, a title read from an attribute).
      if (Array.isArray(node.parts)) walkNormalizeNodes(node.parts, predicate, process);
      i++;
    }
  }
}
