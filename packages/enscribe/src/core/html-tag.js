// Reading written HTML as text: where a tag ends.
//
// The serializer escapes only the quote and `&` in an attribute, so the value of one can hold `<pre>` or `</book-part>`
// as they are: the description of a picture, the label of a heading's sign. A pattern that looks for tags must step over
// quoted values, or it takes those words for tags.

/** The rest of a tag after its name, up to and with its `>`: a part of a RegExp's source. */
export const TAG_REST = String.raw`(?:"[^"]*"|'[^']*'|[^>"'])*>`;
