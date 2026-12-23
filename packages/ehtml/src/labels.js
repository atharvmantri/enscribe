// How a table's `labels` reads (notes/specs/interchange.md, "`labels`"): a map of the format's prefixes to
// Enscribe's; the word `target`, each label renamed by the element it names; or both, as a list, a map then
// `target` (the R Markdown table's, #838). Every reader of a compiled table's `labels` reads it here, so a reader
// never takes the list for a map.

/**
 * A table's labels as its two rules: the map of prefixes (null for none), and whether a label the map does not
 * rename is renamed by the element it names (`target`). The map's rule comes first.
 *
 * @param {object|string|Array|undefined} labels - a compiled table's `labels`
 * @returns {{ map: object|null, target: boolean }}
 */
export function labelRules(labels) {
  if (Array.isArray(labels)) return { map: labels.find((rule) => rule !== null && typeof rule === 'object') ?? null, target: labels.includes('target') };
  if (labels === 'target') return { map: null, target: true };
  if (labels !== null && typeof labels === 'object') return { map: labels, target: false };
  return { map: null, target: false };
}
