// The four dispositions as the page "What translates" names them, in the legend's order
// (notes/specs/documentation.md, the page table; notes/specs/interchange.md, "The four dispositions"):
// the tables' word, the plain words a part's label says first, and what the disposition means. The one
// statement of them: the generator writes the legend and the labels from it, and the page's structure
// check (check-interchange-page.mjs) reads the labels from it.

export const DISPOSITIONS = Object.freeze([
  { key: 'maps', word: 'maps', plain: 'Comes across whole', means: 'One construct here, one there.' },
  { key: 'choice', word: 'maps with a choice', plain: 'Comes across whole, in one of several forms', means: 'Several targets are reasonable. The row names the one Enscribe writes today.' },
  { key: 'degrades', word: 'degrades', plain: 'Comes across changed', means: 'It comes through in a weaker form. "What is lost" says how.' },
  { key: 'none', word: 'does not translate', plain: 'Not brought over', means: 'It is left out.' },
]);

/** A part's label for a disposition: the plain words, then the tables' word in parentheses. */
export function labelOf(key) {
  const d = DISPOSITIONS.find((x) => x.key === key);
  if (!d) throw new Error(`[docs-gen] no disposition "${key}"`);
  return `${d.plain} (${d.word})`;
}
