// A picture's width (#832; notes/specs/render-quality.md, RQ-FRM-M11 and RQ-FRM-S9): what a `width` on <fig> may
// say, and the CSS length it becomes. The one statement of it: the step that reads a tag asks it to say what is not
// a width, and the figure's handler asks it for the length it writes on the picture.

// A share (`50%`), a length (`5cm`, `50mm`, `2in`, `144pt`, `12pc`, `300px`, `12em`) or a bare number: the widths a
// page and every file Pandoc writes both carry. Pandoc 3.10 drops the other CSS lengths (`rem`, `ex`, `ch`, `vw`,
// `q`), and a width written `.5cm` or `5CM`; so these are the units, and the length is written with its leading zero
// and its unit in small letters. A width of zero is none: it would hide the picture.
const WIDTH = /^(\d+(?:\.\d+)?|\.\d+)(%|px|cm|mm|in|pt|pc|em)?$/i;

/**
 * The length a picture's `width` says, as a page and Pandoc both read it, or null when it says none. A bare number
 * is pixels, as HTML's own `width` and Pandoc read it.
 * @param {unknown} value - the `width` as written
 * @returns {string|null}
 */
export function pictureWidth(value) {
  if (value == null) return null;
  const m = String(value).trim().match(WIDTH);
  if (!m || Number(m[1]) === 0) return null;
  return `${m[1].startsWith('.') ? `0${m[1]}` : m[1]}${m[2] ? m[2].toLowerCase() : 'px'}`;
}
