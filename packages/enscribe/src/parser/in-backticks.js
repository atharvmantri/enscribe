// Whether a `<` in a tag's words stands in backticks (#812; notes/specs/shorthand-syntax.md, "Closing rules — Short
// form", "A tag in backticks is words about the tag"). The one statement of the count, which both readers of a tag's
// words ask: the tag finder (syntax.js, LONG_FORM_IN_WORDS) and the grammar (grammar/enscribe.peggy, NestedLongForm).
// Each gives it the same text, so the two agree by construction, and neither looks past the `<`.

/**
 * Whether the `<` that follows `before` stands in backticks, as Markdown reads backticks: an odd number of backtick runs
 * stands before it on its line. A run is one or more backticks in a row; a backslash and the character after it are
 * one unit, so an escaped backtick is no run.
 *
 * @param {string} before - the tag's text from its own `<` up to (not including) the `<` in question
 * @returns {boolean}
 */
export function standsInBackticks(before) {
  const line = before.slice(Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1);
  const runs = line.replace(/\\[\s\S]/g, '').match(/`+/g);
  return (runs?.length ?? 0) % 2 === 1;
}
