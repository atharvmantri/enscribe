// Reading written HTML as text.
//
// The serializer escapes only the quote and `&` in an attribute, so the value of one can hold `<pre>` or `</book-part>`
// as they are: the description of a picture, the label of a heading's sign. Whoever looks for a tag in written HTML goes
// from tag to tag, by this one pattern: each is taken with its attributes, so the words in them are never a tag.

/** Every tag in order: the whole tag, a group not to be used, `/` for a closing tag, the name. A stylesheet, a script
 *  and a comment are each one match, without a name. */
export const TAGS = /<(style|script)\b[\s\S]*?<\/\1>|<!--[\s\S]*?-->|<(\/?)([a-z][\w-]*)(?:"[^"]*"|'[^']*'|[^>"'])*>/gi;
