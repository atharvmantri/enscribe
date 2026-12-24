// A link inside a link, written in pieces around it (#502; render-quality.md §0.5, "A link inside a link").
//
// HTML has no link inside a link: a browser's parser ends an open `<a>` where another `<a>` starts, so a link whose
// words hold a link — a note's mark, a cross-reference, a citation that links, a second link — comes apart on the
// page: the words after the inner link lead nowhere. Ariel (2026-12-24): "Try to follow the author's instructions,
// whatever they are", with "no fragile or local rules". So this pass, one rule for every kind of link, writes what
// the author asked for: the outer link is written in pieces around each link inside it.
//
//   <a href=X>the <sup><a href=#note-1>1</a></sup> site</a>
//   → <a href=X>the</a><sup><a href=#note-1>1</a></sup><a href=X> site</a>
//
// Each piece is a copy of the outer link (its attributes; an `id` only on the first piece). An element that holds an
// inner link (emphasis across the whole) is kept, and the outer link is pushed into it: it holds a piece on each side.
// The inner link is kept as it is, and is itself split if it holds a link. A run of only white space between two links
// is written without a link. A link whose words are only links stays, empty, where it began (with its id), as a
// browser makes of it: a limit, said in the spec, not an error. Byte-identical for a page with no link inside a link.
// It runs last, on the page's own HTML (index.js), so no tag's own code splits a link.

/** Does this node hold a link, at any depth? */
function holdsLink(node) {
  return (node.children ?? []).some((child) => child.type === 'element' && (child.tagName === 'a' || holdsLink(child)));
}

/** A copy of the link for one piece: its attributes, with lists and data of its own; an `id` only on the first. */
function pieceOf(link, children, first) {
  const properties = { ...link.properties };
  if (Array.isArray(properties.className)) properties.className = [...properties.className];
  if (!first) delete properties.id;
  return { ...link, properties, ...(link.data ? { data: { ...link.data } } : {}), children };
}

/** Only white space: written without a link, between two links. */
const blank = (nodes) => nodes.every((n) => n.type === 'text' && n.value.trim() === '');

/**
 * The outer link's children, written in pieces: each maximal run of children that holds no link becomes a copy of the
 * link around it; an inner link stands as it is; an element that holds a link is kept, with the link pushed into it.
 *
 * @param {import('hast').Element} link - the outer link
 * @param {import('hast').Nodes[]} children - what it holds (or what an element inside it holds)
 * @param {{ first: boolean }} at - whether the next piece is the first (it alone keeps the link's id)
 * @returns {import('hast').Nodes[]}
 */
function pieces(link, children, at) {
  const out = [];
  let run = [];
  const flush = () => {
    if (run.length === 0) return;
    if (blank(run)) out.push(...run);
    else {
      out.push(pieceOf(link, run, at.first));
      at.first = false;
    }
    run = [];
  };
  for (const child of children) {
    if (child.type === 'element' && child.tagName === 'a') {
      flush();
      out.push(child);   // the inner link, split in its turn by the walk below
    } else if (child.type === 'element' && holdsLink(child)) {
      flush();
      out.push({ ...child, children: pieces(link, child.children ?? [], at) });
    } else {
      run.push(child);
    }
  }
  flush();
  return out;
}

/**
 * Write every link inside a link in pieces around it, in place.
 *
 * @param {import('hast').Root|import('hast').Element} node
 */
export function splitNestedLinks(node) {
  const children = node.children;
  if (!Array.isArray(children)) return;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.type === 'element' && child.tagName === 'a' && holdsLink(child)) {
      const at = { first: true };
      const replaced = pieces(child, child.children ?? [], at);
      // Words that are only links: the outer link has none of its own, and stays, empty, where it began.
      if (at.first) replaced.unshift(pieceOf(child, [], true));
      children.splice(i, 1, ...replaced);
      i -= 1;   // the pieces are walked in their turn: an inner link may hold a link too
      continue;
    }
    splitNestedLinks(child);
  }
}
