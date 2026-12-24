// Shared descent for the tree walkers into what a node carries beside its body (#170; #515).
//
// What a node carries: the parts read from its attributes where its body is kept as written (`parts`: a caption, a
// title; notes/specs/recursive-content-spec.md, "Attributes that are content"), and a table's cells. The walkers reach
// them through descendCarried, so a note, a reference or a citation there is found where the document's are; the parts
// first, since a table shows its caption above its rows.
//
// A table's content is an opaque string (the walkers skip opaque content), but
// two carriers hold per-cell inline node arrays on the table node:
// `_parsedCells` (the gate, for a Markdown table, #478; table-cell-parse, for a
// data table that opted in, #21 — `headers[].inline` and `rows[][].inline`) and
// `_htmlTable` (#106, the JATS importer — `rows[].cells[].inline`). Every walk that must see cell content
// (cross-references / cites / notes / math) as body content descends those inline arrays here: discover.js,
// walk-replace.js, numbering's scoped walk (#475) and the plugins that keep a walk of their own; walk-normalize.js
// deliberately does not. This is the one descent they share, kept here so the two stamps live in a single place — a
// prior copy of this logic drifted (see walk-replace.js's header). No-op for any node without a stamp → byte-identical.

/**
 * Descend a (table) node's parsed / complex-HTML cell inline arrays.
 *
 * @param {object} node - checked for `_parsedCells` and `_htmlTable` stamps
 * @param {(inline: Array) => void} recurse - process a single cell's inline array
 */
export function descendCellArrays(node, recurse) {
  if (node._parsedCells && Array.isArray(node._parsedCells.rows)) {
    // The header row is a row of cells like the others and comes first in the
    // document, so it is descended first (a note in a header cell is numbered
    // before one in the body).
    const { headers, rows } = node._parsedCells;
    for (const row of Array.isArray(headers) ? [headers, ...rows] : rows) {
      for (const cell of row) {
        if (cell && Array.isArray(cell.inline)) recurse(cell.inline);
      }
    }
  }
  if (node._htmlTable && Array.isArray(node._htmlTable.rows)) {
    for (const row of node._htmlTable.rows) {
      for (const cell of row.cells ?? []) {
        if (cell && Array.isArray(cell.inline)) recurse(cell.inline);
      }
    }
  }
}

/**
 * Descend what a node carries beside its body: its `parts` (each a child tag read from an attribute), then its cells.
 *
 * @param {object} node
 * @param {(nodes: Array) => void} recurse - process an array of nodes
 */
export function descendCarried(node, recurse) {
  if (Array.isArray(node?.parts) && node.parts.length) recurse(node.parts);
  descendCellArrays(node, recurse);
}
