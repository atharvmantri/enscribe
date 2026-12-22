// The one rule for the length of a table's rows (#861, #478; table.md, "Reading a data table").
//
// The first row sets the number of cells: the header row, or row 1 under -headers. A row of another length keeps
// every cell it has (no cell is added, none is cut), and is said, with its number. Rows are counted from 1, the
// header row first. A Markdown table (normalize-to-canonical.js) and a data table (table-cell-parse.js) both ask this
// function, so they count their rows alike; each says the words its own way.

/**
 * The rows whose length differs from the first row's.
 *
 * @param {number[]} lengths - the number of cells in each row, the first row first
 * @param {{ hasHeaders: boolean }} opts - whether the first row is the header
 * @returns {{ index: number, words: string }[]} for each such row, its place in `lengths` and what is said of it,
 *   e.g. "row 3 has 2 cells; the header (row 1) has 3" (no closing stop: the caller ends the sentence)
 */
export function rowLengthFlags(lengths, { hasHeaders }) {
  if (lengths.length === 0) return [];
  const columns = lengths[0];
  const first = hasHeaders ? 'the header (row 1)' : 'row 1';
  const out = [];
  lengths.forEach((count, index) => {
    if (index === 0 || count === columns) return;
    out.push({ index, words: `row ${index + 1} has ${count} ${count === 1 ? 'cell' : 'cells'}; ${first} has ${columns}` });
  });
  return out;
}
