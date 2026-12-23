// The one rule for the length of a table's rows (#861, #478; table.md, "Reading a data table").
//
// The first row sets the number of cells: the header row, or row 1 under -headers (the first row the read counts). A row
// of another length keeps every cell it has (no cell is added, none is cut), and is said, with its number. Rows are counted from 1, the
// header row first. A Markdown table (normalize-to-canonical.js) and a data table (table-cell-parse.js) both ask this
// function, so they count their rows alike; each says the words its own way.

/**
 * The rows whose length differs from the first counted row's.
 *
 * A row whose length is null is not counted: a row the read has already said something of (a `<caption>` that is a row
 * of data; table.md, "One fault, one message"). It is neither checked nor the row the others are checked against.
 *
 * @param {Array<number|null>} lengths - the number of cells in each row, the first row first; null for a row not counted
 * @param {{ hasHeaders: boolean }} opts - whether the first row is the header
 * @returns {{ index: number, words: string }[]} for each such row, its place in `lengths` and what is said of it,
 *   e.g. "row 3 has 2 cells; the header (row 1) has 3" (no closing stop: the caller ends the sentence)
 */
export function rowLengthFlags(lengths, { hasHeaders }) {
  const base = lengths.findIndex((count) => count !== null);
  if (base === -1) return [];
  const columns = lengths[base];
  const first = base === 0 && hasHeaders ? 'the header (row 1)' : `row ${base + 1}`;
  const out = [];
  lengths.forEach((count, index) => {
    if (index <= base || count === null || count === columns) return;
    out.push({ index, words: `row ${index + 1} has ${count} ${count === 1 ? 'cell' : 'cells'}; ${first} has ${columns}` });
  });
  return out;
}

/**
 * Does this text open with a `<caption>` tag, past blank lines and spaces? A table's caption is the first thing in its
 * body (table.md, "Captions"); a row of data that opens with one is said as that. A value in quotes
 * (`"<caption is a word",2`) does not open with one.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function opensWithCaption(text) {
  return /^\s*<caption[\s|>/]/.test(text);
}
