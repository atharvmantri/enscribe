// Phase 2 — Section nesting plugin.
//
// Converts a flat sequence of section/sub-section/sub-sub-section nodes
// (mixed with body paragraphs, figures, asides, etc.) into a properly nested
// tree where each section contains the content that follows it until the next
// peer-level or parent-level section.
//
// The plugin runs AFTER enscribeArticleStructuring, so sections are already
// inside <article-body> (or equivalent). It walks the tree looking for any
// enscribeTag node whose content array contains section-family nodes, then
// applies the nesting algorithm to that array.
//
// Algorithm: single-pass stack. For each node in a content array:
//   - Section node (depth D): pop the stack down to depth < D; add this
//     section to the current parent (or to result if stack empty); push.
//   - A list of references (`<bibliography>`, #521): a section of its own where it is
//     written, at the level of the section it is written in: pop that section, add the
//     list to its parent (or to result), and mark its level for its heading. Content
//     after it goes on in that parent.
//   - Non-section node: add to the innermost open section, or to result.
//
// Title extraction: the section's own content (pipe or long form, already parsed by
// remarkRecursiveContent) becomes its <section-title> (or <sub-section-title>,
// <sub-sub-section-title>) as the first child — the title rule shared with book parts,
// built by section-kinds.js titleFromOwnContent.

import { isEnscribeTag, sectionDepth } from '../lib/ast-helpers.js';
import { titleFromOwnContent } from '../lib/section-kinds.js';

/**
 * Restructure a flat array of siblings into a nested section tree.
 *
 * @param {Array} siblings - flat array of mdast / enscribeTag nodes
 * @param {boolean} [listsStand] - the array is an article's body, where a list of references stands where written (#521)
 * @returns {Array} nested array
 */
function nestSectionArray(siblings, listsStand = false) {
  const result = [];
  // stack entries: { depth: number, node: enscribeTag }
  const stack = [];

  for (const child of siblings) {
    const depth = sectionDepth(child);

    if (depth > 0) {
      // The title rule (#506, section-kinds.js): the section's own content becomes its title
      // element — an empty one when it has none — before any body is gathered.
      const titleNode = titleFromOwnContent(child);

      // Replace the section's content with just the title element; body
      // content will be appended as we encounter following siblings.
      child.content = [titleNode];

      // Pop the stack: close any open sections at this depth or deeper.
      while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
        stack.pop();
      }

      // Attach to the innermost open parent, or to the top-level result.
      if (stack.length > 0) {
        stack[stack.length - 1].node.content.push(child);
      } else {
        result.push(child);
      }

      stack.push({ depth, node: child });
    } else if (listsStand && isEnscribeTag(child, 'bibliography')) {
      // A list of references in an article's body (#521): a section of its own where it is written, at the level of
      // the section it is written in. That section ends, and the list stands in its parent. Its heading's level is the
      // heading-level step's (heading-levels.js). A chapter's list is not here: only an article's body asks this.
      const level = stack.length > 0 ? stack[stack.length - 1].depth : 1;
      while (stack.length > 0 && stack[stack.length - 1].depth >= level) stack.pop();
      if (stack.length > 0) stack[stack.length - 1].node.content.push(child); else result.push(child);
    } else {
      // Non-section content: goes into the innermost open section's body.
      if (stack.length > 0) {
        stack[stack.length - 1].node.content.push(child);
      } else {
        result.push(child);
      }
    }
  }

  return result;
}

/**
 * Recursively walk enscribeTag content trees and apply section nesting
 * wherever a content array contains section-family nodes.
 *
 * We must walk through node.content (not node.children) since
 * unist-util-visit only recurses through .children.
 *
 * @param {Array} nodes - array of sibling nodes to examine
 */
function walkAndNest(nodes) {
  for (const node of nodes) {
    if (!isEnscribeTag(node)) continue;
    const content = node.content;
    if (!content || !Array.isArray(content)) continue;

    // Recurse FIRST, into every member's content, so a container (<aside>,
    // <minipage>, <frame>, …) nested in this array nests its OWN inner sections
    // regardless of whether this array also has sibling sections (#449). Before,
    // a sibling section made this level nest-and-stop, silently leaving a
    // container's inner sections un-nested. Descending here is safe: sections are
    // still flat at this point, so a section member's content is only its parsed
    // pipe title — walkAndNest finds nothing to nest inside it.
    walkAndNest(content);

    // Then nest THIS array's direct sections. The stack algorithm handles all
    // depths of the flat run in one pass; the members it absorbs into section
    // bodies keep the inner nesting the recursion above just applied.
    if (content.some(n => sectionDepth(n) > 0)) {
      node.content = nestSectionArray(content, isEnscribeTag(node, 'article-body'));
    }
  }
}

/**
 * @returns {(tree: import('mdast').Root) => void}
 */
export function enscribeSectionNesting() {
  return (tree) => {
    // By this point the normalize-to-canonical gate has rewritten every
    // sigil tagname and every bare-markdown heading to its canonical
    // section / sub-section / sub-sub-section name, so the nesting
    // algorithm matches purely on canonical tagnames via sectionDepth().
    walkAndNest(tree.children ?? []);
  };
}
