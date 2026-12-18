// A picture's width (#832; notes/specs/render-quality.md, RQ-FRM-M11 and RQ-FRM-S9): what a `width` on <fig> may
// say, and the CSS length it becomes. The one statement of it: the step that reads a tag asks it to say what is not
// a width, and the figure's handler asks it for the length it writes on the picture.

// A share (`50%`) or a CSS length (`5cm`, `2in`, `300px`, `12em`, …), or a bare number.
const WIDTH = /^(\d+(?:\.\d+)?|\.\d+)(%|px|cm|mm|q|in|pt|pc|em|rem|ex|ch|vw|vh|vmin|vmax)?$/i;

/**
 * The CSS length a picture's `width` says, or null when it says none. A bare number is pixels, as HTML's own
 * `width` and Pandoc read it.
 * @param {unknown} value - the `width` as written
 * @returns {string|null}
 */
export function pictureWidth(value) {
  if (value == null) return null;
  const m = String(value).trim().match(WIDTH);
  if (!m) return null;
  return `${m[1]}${m[2] ? m[2].toLowerCase() : 'px'}`;
}
