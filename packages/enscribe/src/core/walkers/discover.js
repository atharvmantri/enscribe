// Shared document-order discovery walk.
//
// discover(tree, visitors) performs a pre-order DFS over the mdast tree,
// calling registered visitor callbacks for each matched enscribeTag node.
//
// visitors — Map<string, (node: object) => void>
//   Keyed by tagname. When a matching enscribeTag is encountered, its visitor
//   is called with the node. Visitors do any recording they need (e.g.
//   registry.assign(), pushing to a pending array); the walk itself never
//   mutates the tree and never writes to the registry.
//   A visitor may change the node it is given, in place: table-cell-parse
//   stamps a table's cells on it, and asset resolution gives a reference its
//   asset. The walk then descends what the node holds after the visitor. A
//   visitor never replaces a node in its parent's array: that is walkReplace's
//   job.
//
// Descent rules:
//   - Recurse into enscribeTag .content arrays, guarded by !node.isOpaqueContent
//     (matches the pattern in cite-resolution.js — the one walker that correctly
//     skips opaque content such as math bodies and DSL payloads)
//   - Recurse into mdast .children arrays (paragraphs, blockquotes, lists, etc.)
//
// Pre-order (visit before descend) guarantees visitor call order matches
// document order, which is required for numbering to be sequential.

import { isEnscribeTag } from '../tag.js';
import { descendCarried } from './cell-descent.js';

/**
 * Recursively walk a node array in document order (pre-order DFS).
 * For each enscribeTag node whose tagname is in `visitors`, call the visitor.
 *
 * @param {Array} nodes
 * @param {Map<string, (node: object) => void>} visitors
 */
function walkDiscover(nodes, visitors) {
  if (!Array.isArray(nodes)) return;
  for (const node of nodes) {
    if (isEnscribeTag(node)) {
      const visitor = visitors.get(node.tagname);
      if (visitor) visitor(node);
      // Recurse into enscribeTag content. Skip opaque content — math bodies,
      // DSL payloads, etc. are not node trees and must not be descended into.
      if (Array.isArray(node.content) && !node.isOpaqueContent) {
        walkDiscover(node.content, visitors);
      }
    }
    // Recurse into mdast children (paragraphs, blockquotes, list items, etc.)
    if (node.children && Array.isArray(node.children)) {
      walkDiscover(node.children, visitors);
    }
    // #21 / #106: descend parsed (`_parsedCells`) and complex-HTML (`_htmlTable`)
    // table cells so discover-based passes (numbering) see their inline content.
    // Shared with walk-replace.js (#170). No-op without a stamp → byte-identical.
    descendCarried(node, (inline) => walkDiscover(inline, visitors));
  }
}

/**
 * Walk the document tree in pre-order DFS, calling registered visitor
 * callbacks for each matching enscribeTag node.
 *
 * The walk itself does not mutate the tree or write to the registry; a visitor
 * may change the node it is given, in place (see the header).
 *
 * @param {{ children: Array }} tree - mdast root node
 * @param {Map<string, (node: object) => void>} visitors - keyed by tagname
 */
export function discover(tree, visitors) {
  globalThis.__enscribeWalkTally?.('discover');   // walk-budget guard hook (inert unless a test sets it)
  walkDiscover(tree.children ?? [], visitors);
}
