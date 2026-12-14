// A quoted value, as the grammar reads one (notes/specs/escape-rules-spec.md, "Escapes in attributes"; #573): in
// `"…"` or `'…'`, a backslash before the value's own quote mark or before another backslash is one unit with it, and
// every other backslash is kept as typed; it is read on one line. The grammar (`QuotedStringValue`) and the tag
// scanner (src/parser/syntax.js, `scanQuoted`) state the rule in their own forms; a pattern that picks a quoted value
// out of source text takes it from here, so that every such pattern reads a value where the grammar does.
export const QUOTED_VALUE = String.raw`"(?:\\["\\]|[^"\\\n]|\\(?!["\\]))*"|'(?:\\['\\]|[^'\\\n]|\\(?!['\\]))*'`;
