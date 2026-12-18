// A code block's text, stated once (#480; notes/specs/shorthand-syntax.md, "Sigil-tag and DSL-tag verbatim
// content"; notes/specs/interpreter.md, "Fenced code: one node in three spellings").
//
// A code block is one node in three spellings, and every spelling holds one text: its code, each line of it
// ending with a line break. Two readers hand a code block's text over, each in its own shape, and each asks
// the rule here for it:
//   - the sign and the long form hold what stands between the opener and the closer, where the line break
//     after an opener that ends its line is the opener's (textAfterOpener; the parser asks it);
//   - a Markdown fence and Pandoc's CodeBlock give the code's lines with no line break after the last one
//     (textOfLines; the gate asks it for a fence, the importer for a CodeBlock).

/**
 * The text of a sign or a long form: what stands between its opener and its closer, but for the line break
 * (`\n`, or `\r\n` in a file whose lines end so) right after an opener that ends its line. Every other
 * character is kept: a blank first line the author wrote, and the spaces round a sign written on one line.
 * @param {string} content - what stands between the opener and the closer
 * @returns {string}
 */
export function textAfterOpener(content) {
  return content.replace(/^\r?\n/, '');
}

/**
 * The text of a code block given as its lines (a fence's value, a CodeBlock's string): each line ends with a
 * line break. No lines, no text.
 * @param {string} lines - the lines, joined, with no line break after the last
 * @returns {string}
 */
export function textOfLines(lines) {
  return lines ? `${lines}\n` : '';
}
