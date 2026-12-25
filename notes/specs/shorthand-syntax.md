# Enscribe Shorthand Syntax Specification

This document specifies the enscribe shorthand syntax precisely enough for a parser implementation. It defines what valid source looks like, how the parser tokenizes and structures it, and what the parser does *not* do (which is the interpreter's job).

This is the syntactic ground truth. Other notes in this directory are illustrative — they show *what* tags are useful and *how* they should be interpreted, but this document defines the underlying syntax those tags are written in.

## Scope

This document specifies:

- The lexical structure of the shorthand (what characters mean what).
- How tags, attributes, and content are recognized.
- How sigil tags and DSL tags are closed.
- The shape of the structured nodes the parser produces.

This document does *not* specify:

- What individual tag names mean (that's the interpreter's job).
- How positional arguments map to attributes for specific tags.
- How tags become HTML.
- Render-mode lowering, citation resolution, numbering, cross-references.

These belong to downstream plugins.

## Design principles

**The parser knows nothing about meaning.** It recognizes the syntax of tags and produces uniform structured nodes. Whether `<cite @jones2001>` means "lookup citation" or "format a reference" is the interpreter's call, not the parser's. Adding a new tag never requires modifying the parser.

**Every `<` matches a `>`.** The matching `>` ends the construct. Block-level vs. inline tags differ only in whether their content spans multiple lines — there is one closing rule.

**Attributes and content are separated by `|`.** No `|` means no content. This makes the boundary explicit and removes any need for the parser to guess.

**Sigil tags use mirrored closers.** `<$...$>`, `<#...#>`, `` <`...`> `` etc. The mirroring resolves verbatim-content ambiguity for math, code, and headings. The one exception is the footnote sigil `<^ … >` (#416), which closes with a bare `>` (a footnote body is a single leaf with no closer ambiguity); see §Sigils.

**Named DSL tags use HTML long form.** `<csv>...</csv>`, `<theorem>...</theorem>`, `<matrix>...</matrix>`. This is just standard HTML, and it aligns with LaTeX's environment model.

## Parser architecture

The parser is implemented as a hybrid: a small **micromark extension** locates tag boundaries in the source stream, and a **Peggy grammar** parses the attribute string inside each tag.

The split is chosen for what we call the *freeze property*. micromark's tokenizer is a hand-written state machine — fast, but expensive to extend, and easy to break in subtle ways when modified. Peggy, by contrast, is a declarative PEG grammar where each rule is local and readable, and incremental additions are bounded in scope. By restricting micromark to the narrow job of "find where a tag starts and ends" — and pushing everything *inside* the tag (attribute strings, identifiers, ids, classes, keywords, positionals, flags) into the Peggy grammar — the part of the parser that is hard to change is also the part that should rarely need to change. Future grammar evolution lives in Peggy, where it is visible and bounded.

**The Peggy parser is compiled with packrat memoization** (`cache: true` in
`build/compile-grammar.js`). The content rules `ContentItem` / `ContentChar` parse
a named tag's pipe content character by character, and their nested-tag
alternative overlaps the literal-character fallback (`[^>]` also matches `<`), so a
`<` inside content can begin a nested tag *or* be a literal — an ambiguity the
parser resolves by backtracking. Without memoization that backtracking is
exponential on a dense, multi-line tag carrying several nested inline tags (e.g. a
serialized `<sub | \n<i | i>,<i | j>,<i | k>\n>`), which hung the re-parse of
round-tripped dense documents (#141). Memoizing rule results by (rule, position)
makes parsing linear; it is purely a performance property — the parse result is
identical with or without it.

**The order of the parser's registers.** Enscribe's syntax extension is combined after the Markdown extensions (remark-math, remark-gfm). micromark tries the constructs of an extension combined later first, so wherever Enscribe and a Markdown extension register a construct for the same character, Enscribe's is tried first. That is how the tokenizer claims `<tag …>` constructs before any other parser sees them (`idioms.md`), and how a paragraph's first line is read before GFM's table reads it (§"A tag holds its paragraph open"). The order is stated once, `enscribeParser()` in `packages/enscribe/src/parser/index.js`, and every parser Enscribe assembles uses it.

## Grammar (EBNF)

```ebnf
construct       ::= sigil_tag | footnote_tag | named_tag

sigil_tag       ::= "<" sigil [ws+ attributes] ["|" content] sigil ">"
                    (* A math sign, "$" or "$$", takes no attributes and no "|": its whole
                       body is content, and a bar is a character of the formula. A label, a
                       class, a flag or an environment word is written on the named tag
                       (<display-math #eq:x> … </display-math>). Ruled 2026-12-24 (#482).
                       An inline code sign, "`", takes attributes only right after its
                       back-tick, with no ws: "<`python | f(n) `>". With ws after the back-tick
                       it takes none, and its whole body is content, a bar included. One
                       space at each side of its content is the sign's own. Ruled 2026-12-24. *)
sigil           ::= "#" | "##" | "###" | "$" | "$$" | "`" | "```"
                    (* currently registered levels; extensible, but only these
                       lengths are accepted — the `+` form is not open-ended *)

footnote_tag    ::= "<" "^" content ">"
                    (* #416: the footnote sigil. Unlike sigil_tag it does NOT
                       use a mirrored closer — the whole span after `<^` up to a
                       `>` at nesting depth 0 is content, closed by that bare `>`
                       (the same `>`-close / depth-aware content model named_tag
                       uses). v1 is content-only: no attributes, id, or `|` — an
                       `#id` / `|` inside the body is literal content. It is SUGAR
                       whose canonical expansion is `<note | content>` — a thin
                       parse-time rewrite (`<^` → `<note |`), so it reuses the
                       note machinery entirely and is byte-identical to the
                       longhand by construction. *)

named_tag       ::= short_form | long_form
short_form      ::= "<" tag_name [ws+ attributes] ["|" content] ">"
long_form       ::= multiline_long_form | sameline_long_form
multiline_long_form ::= "<" tag_name [ws+ attributes] ">" line_ending content "</" tag_name ">"
                    (* opener ends at a line boundary; content may span
                       multiple lines; line endings inside content are preserved.
                       Flow (block) position only. *)
sameline_long_form  ::= "<" tag_name [ws+ attributes] ">" line_content "</" tag_name ">"
                    (* opener and matching closer on one line; line_content
                       contains no line ending. Recognized in both flow and
                       text (inline) position. *)

tag_name         ::= [a-zA-Z] [a-zA-Z0-9_-]*
                     (* strict: for the word immediately after `<` and keyword keys *)
identifier       ::= identifier_start identifier_cont*
identifier_start ::= "\\" | "\|" | [^ \t\r\n<>|+\-#.@="'\[\],]
                     (* excludes structural delimiters AND syntactic prefixes
                        (+, -, #, ., @, =); these may appear mid-identifier only.
                        An escaped pipe `\|` is one unit of the word, kept as
                        written: it is never the separator (#482). An escaped
                        backslash `\\` is one unit too, so in `x\\|` the pipe
                        separates *)
identifier_cont  ::= "\\" | "\|" | [^ \t\r\n<>|"'\[\],]
                     (* excludes structural delimiters; `=` is allowed so that
                        URLs with query strings work as bare identifiers. A line
                        ending ends an identifier whichever way its file was
                        saved: `\r` is excluded as `\n` is *)

attributes      ::= attribute (ws+ attribute)*
attribute       ::= positional | bracketed_list | flag | id | class | keyword | atref

positional      ::= identifier
bracketed_list  ::= "[" ws* list_item (ws* "," ws* list_item)* ws* "]"
list_item       ::= quoted_string | item_char (ws* item_char)*
                    (* an unquoted item holds no ws at its edges: `[ a , b ]` is
                       `a` and `b`, and a list laid out over several lines is
                       the same list. Spaces inside an item are kept. A quoted
                       item keeps every character inside its quotes *)
item_char       ::= "\," | [^,\[\] \t\r\n]
                    (* `\,` is a comma that does not separate items *)
flag            ::= ("+" | "-") tag_name
id              ::= "#" identifier
atref           ::= "@" identifier
                    (* F1: @ in attribute position is a reference; grammar strips @,
                       stores the key in node.atRefs. Multiple atref attrs are
                       accumulated: <cite @a @b> → atRefs: ['a', 'b'] *)
class           ::= "." tag_name
keyword         ::= tag_name "=" value
value           ::= quoted_string | unquoted_value
unquoted_value  ::= (identifier_start | "#" | "." | "-" | "+" | "@") identifier_cont*
                    (* #291, #849: a keyword value may begin with "#", ".",
                       "-", "+" or "@" — href=#anchor, href=.foo,
                       href=-notes.pdf, n=+5, data=@x — matching the quoted
                       form. Scoped to value position: id and positional still
                       use identifier and may not start with them *)

quoted_string   ::= '"' ( '\' ( '"' | '\' ) | [^"\n] )* '"'
                  | "'" ( '\' ( "'" | '\' ) | [^'\n] )* "'"
                  (* a backslash escapes the value's own quote mark and a backslash; every other
                     backslash is kept as typed: escape-rules-spec.md, "Escapes in attributes" *)

content         ::= (text | construct)*
                    (* content is parsed normally for non-DSL tags *)
                    (* content is opaque text for sigil tags and DSL tags *)

ws              ::= " " | "\t" | "\r" | "\n"
                    (* a Windows line ending, `\r\n`, is read as a Unix one, `\n`, is *)
```

This grammar is intentionally informal in places — the precise behavior of `identifier`, content scanning, and DSL recognition is described in prose below where the formal grammar would be cumbersome.

## Lexical rules

### Tag names and identifiers

The grammar uses two distinct character-class rules for names:

A *tag name* (`tag_name`) is strict: starts with an ASCII letter, continues with letters, digits, underscores, or hyphens (`[a-zA-Z][a-zA-Z0-9_-]*`). Tag names appear as the word immediately after `<` and as the key in `key=value` attributes. Tag names are case-sensitive at the parser level (the interpreter may normalize).

An *identifier* uses a start-and-continue split: the first character must not be a syntactic prefix (`+`, `-`, `#`, `.`, `@`, `=`) or structural delimiter; subsequent characters may include those prefix characters as literal data, including `=`. This is encoded in two sub-rules (`identifier_start`, `identifier_cont`) that mirror the EBNF directly. Examples: `fig:body-cross-section` (starts with `f`; `:` and `-` are valid `identifier_cont` chars), `my-cool-id`, `v1.2.3`, `https://example.com`, `https://example.com?q=value` (`:`, `/`, `?`, `=` all valid `identifier_cont`). Whitespace and the structural delimiters (`<`, `>`, `|`, `"`, `'`, `[`, `]`, `,`) are never allowed in identifiers.

The asymmetric treatment of `=` is intentional: `=` excluded from `identifier_start` keeps keyword syntax (`key=value`) unambiguous — a `=` can never begin an identifier, so the first `=` after a tag-name token always signals a keyword. `=` allowed in `identifier_cont` lets URLs with query strings (`https://example.com?q=value`) appear as bare positionals or keyword values without quoting. Keyword parsing is unaffected because the attribute rule tries `Keyword` (`tag_name "=" value`) before `Positional`, and `tag_name` uses its own strict character class that stops at `=`.

A cross-reference is `<xref>`; `ehtml-naming.md`, "A cross-reference is `xref`", gives every name it has. The distinction matters for cross-references and ids: `<xref @fig:body-cross-section>` must produce `atRefs: ["fig:body-cross-section"]` with the `:` intact. Using `tag_name` for ref-key values would reject this. The start-and-continue split also makes disambiguation self-contained: `#elephant` is unambiguously an id form, `@fig:priority` is unambiguously an atref form (the `#` and `@` are syntactic prefixes, not identifier characters), while `section-one` is unambiguously a valid positional identifier.

### Sigils

A *sigil* is one or more occurrences of a registered sigil character. The current registered sigils are `#`, `$`, and `` ` `` (mirrored-closer tags, above), plus `^` — the footnote sigil (#416). The set is extensible; new sigils are registered alongside their tag-name expansion.

Sigil tags and named tags are distinguished by their first non-`<` character: if it's a sigil character, it's a sigil tag; otherwise, it's a named tag.

**The `^` footnote sigil (#416).** `<^ content>` is the ergonomic native footnote — the sugar that makes the disable of GFM's `[^1]` (#407) costless. It is a sigil (bannable in strict mode's `canonical` rung, like `<# … #>`; the canonical longhand `<note>` is its always-available fallback, so turning the sigil register off loses nothing), but it is **not** a mirrored-closer sigil: `<^ …>` closes with a bare `>`, not `^>`, because a footnote's content is a single leaf body with no ambiguity about where it ends. Its **canonical expansion is `<note | content>`** — everything after `<^ ` becomes the note's pipe content, so `<^ x>` and `<note | x>` produce byte-identical output (the expansion is a thin parse-time source rewrite, `<^` → `<note |`; it reuses the note machinery entirely, so numbering, placement via `note-position`, cross-references, and JATS `<fn>` export are exactly a note's). The note's rendered position follows the document's `note-position` config just as a longhand `<note>`'s does (bottom-of-document footnote by default; a margin sidenote under `note-position=margin`). **v1 is content-only:** there is no attribute/id/pipe form — an `#id` or `|` inside the body is literal content, not an attribute (`<note>` longhand remains the way to id or otherwise attribute a footnote). The `^{…}` / `_{…}` TeX sup/sub shortcuts are unrelated: they are text-position shortcuts (a `^` **not** after `<`), live in every mode, and never collide with the tag-position `<^`.

### Attribute forms

| Form              | Example                       | Parsed as                                                  |
|-------------------|-------------------------------|------------------------------------------------------------|
| Positional        | `jones2001`                   | Append to `positional` array                               |
| Bracketed list    | `[@smith2017, @jones2023]`    | Append to `positional` array as a single list (@ preserved)|
| Boolean flag (true)  | `+wrap`                    | `booleans.wrap = true`                                     |
| Boolean flag (false) | `-preview`                 | `booleans.preview = false`                                 |
| Id                | `#elephant`                   | `id = "elephant"`                                          |
| AtRef             | `@fig:priority`               | Append `"fig:priority"` to `atRefs` array (@ stripped)     |
| Class             | `.numbered`                   | Append `"numbered"` to `classes` array                     |
| Keyword (unquoted)| `align=right`                 | `kwargs.align = "right"`                                   |
| Keyword (quoted)  | `caption="An elephant"`       | `kwargs.caption = "An elephant"`                           |

Attributes can appear in any order. Multiple positional, multiple flags, multiple classes are all allowed. Multiple `id` attributes or multiple of the same keyword is an error (parser may report or take last value, implementation choice).

### Boolean argument naming (one rule)

A boolean argument is always **named for its positive (on) sense**, and toggled with the sign: `+name` sets it true, `-name` sets it false, and a bare `name` is the canonical `true` spelling. **Never name a boolean for its off/exception state** (no `unlisted`, no `nohover`), and never an ad-hoc on/off spelling — one uniform rule across the whole vocabulary. Examples: `+numbered`/`-numbered`, `+listed`/`-listed`, `+border`/`-border`, `+open`/`-open`.

**One reading on every tag, `<config>` included** (#977). A flag is a name the tag lists as a flag; the bare form
and the sign ask the same question (`isKnownBoolean`). A flag written with its sign wins over the same flag written
bare, and a flag in either form wins over the same name written with `=`: `<details +open open=false>` is open, and
`<config +toc toc=false />` has its contents list. So on `<config>` the three forms are one setting: `<config toc />`,
`<config +toc />` and `<config toc=true />` turn the contents list on, and `<config -toc />` is `<config toc=false />`.
A `<config>` keeps every setting as a named value (the gate's one rule for where a flag lives, `booleanHome` in
`normalize-to-canonical.js`), so the gate writes its flags there as `true` or `false`; an element keeps its flags as
flags. A name that is not one of the tag's flags stays as it was written, bare or signed, and sets nothing, so a typo
never becomes a setting: `<config +flooble />` and `<config +toc-title />` set nothing. The settings panel rewrites a
setting in whichever of these forms the `<config>` holds (`settings.md`).

The **default is chosen independently of the name** (naming ≠ default). A positively-named boolean may default *on* — `listed`, `numbered` on a `<section>` (opt out with `-listed`/`-numbered`) — or *off* — `numbered` on a `<proof>`, `open` on `<details>` (opt in with `+numbered`/`+open`). The name records the axis; the vocabulary entry's `default` records the resting value. In the archival eHTML, a boolean attribute records the value only when it **deviates from that default**: a deviating `true` is the bare presence form (`<details open>`), a deviating `false` is the transparent valued form (`<section listed="false">`) — so what the author types corresponds to what the eHTML carries.

### Identifiers

Identifiers are the values of `#id` attributes, `@ref` attributes, `key=value` keyword values (when unquoted), and positional arguments. An identifier is a sequence of non-delimiter characters where the first character is not a syntactic prefix (`+`, `-`, `#`, `.`, `@`, `=`). Mid-identifier, prefix characters including `=` are allowed as literal data — so `fig:body-cross-section`, `my-cool-id`, `v1.2.3`, and `https://example.com?q=value` are all valid identifiers. Whitespace and the structural delimiters (`<`, `>`, `|`, `"`, `'`, `[`, `]`, `,`) are never allowed in identifiers; values containing those characters must be quoted. A line ending is whitespace whichever way the file was saved: an identifier ends at a Windows line ending (`\r\n`) exactly as at a Unix one (`\n`), and no value holds a carriage return because of how its file was saved.

The one exception is the **unquoted value in keyword position** (after `=`): it follows the identifier rule but may *additionally* begin with `#`, `.`, `-`, `+` or `@`, so `<a href=#section-2>`, `<a href=.foo>` and `<a href=-notes.pdf>` parse as `href="#section-2"` / `href=".foo"` / `href="-notes.pdf"` without quoting — matching the quoted form. A value begins straight after the `=` and ends at the first space, and `title = x`, with spaces round the `=`, is no setting at all, so a sign straight after `=` can only begin the value (#291; #849, ruled 2026-12-18). This relaxation is scoped to value position; a bare `#id`, `.class`, `-flag`, `+flag` or `@ref` (no `=`) is still what it was, never a value.

An unquoted item of a bracketed list is read by its own rule (`list_item` above; `escape-rules-spec.md`, "Bracketed list items"): any characters but `,`, `[` and `]`, with the spaces and line breaks inside it kept and none at its edges.

### Quoted strings

Either single (`'`) or double (`"`) quotes. Inside a quoted value, a backslash before the value's own quote mark or before another backslash stands for that character, and every other backslash is kept as typed: `escape-rules-spec.md`, "Escapes in attributes", states the rule (#573), and how a value is written back.

```
<figure caption="Smith's \"big\" run">
```

### Whitespace

Whitespace separates attributes from each other. Between attributes, any amount of whitespace (including newlines) is equivalent to a single space. This means attributes can be laid out across multiple lines for readability:

```
<figure
    src=elephant.jpg
    #adult-elephant
    align=right
    +wrap
    | An adult African elephant.>
```

### The `|` separator

`|` separates the attribute section from the content section. Exactly zero or one `|` per construct.

- No `|` and no closing tag: the tag has no content. Example: `<cite @jones2001>`.
- `|` followed by content, then `>`: short-form content. Example: `<a https://example.com | Click here>`.
- No `|` but a closing tag (`</tagname>`): long-form content. Example: `<csv>1,2,3\n4,5,6</csv>`.

A `|` cannot appear in long form. A construct uses one form or the other, not both.

**An escaped pipe is never the separator** (#482). In the arguments region, `\|` is part of the word it stands in, kept as written (see `escape-rules-spec.md`, "Escapes in attributes"); so is an escaped backslash `\\`, so in `x\\|` the pipe is not escaped and separates. So a sigil whose only pipes are escaped has no arguments, and its whole body is its content: `<# A title with a \| in it #>` is a heading titled "A title with a | in it". A math sign has no arguments, so no pipe in it separates, escaped or not: `<$ \|x\| $>` is the math `\|x\|`.

### Per-tag argument interiors (`rawArgs`)

Commas between attributes are optional separators (whitespace-equivalent), and the
generic attribute parse does not preserve them. Some tags give their **arguments
region** its own scoped mini-language where commas and semicolons carry meaning —
the same per-tag-interior move as opaque DSL content, applied to the args region.
To support this, the parser captures the arguments region's raw text verbatim on
every node (`rawArgs`, below); the tag's semantic layer re-reads it under the
tag's own grammar. The parser itself stays meaning-free — it captures, never
interprets. First consumer: `<cite>`'s citation item grammar (#409, Pandoc's
`prefix @key, locator suffix; …` — specified in `cite.md`).

## Closing rules

### Short form

A short-form construct ends at the first `>` that closes no nested construct. Its content is read by one rule, the same in the finder (`packages/enscribe/src/parser/syntax.js`) and in the grammar (`ContentItem` / `ContentChar` in `packages/enscribe/grammar/enscribe.peggy`), so the two agree on where every tag ends (#482):

- **A backslash and the character after it are one unit.** That character never opens, closes or balances anything: `\<` and `\>` are a bracket, not a tag's edge (see `escape-rules-spec.md`).
- **An opaque span is read whole**: `$…$`, `$$…$$`, `` `…` ``, ``` ``…`` ``` (§"Opaque inline spans inside prose content"). A span never crosses a `>`; a delimiter with no closer before the next `>` is literal. A `^{…}` / `_{…}` shortcut is no construct here: the finder and the grammar keep it as typed, so a span inside its braces is read whole as anywhere (#799).
- **A nested math or code sigil is read to its mirrored closer** (`<$ … $>`, `<$$ … $$>`, `` <` … `> ``, `` <``` … ```> ``). Its content is opaque: a `<` or `>` inside it means nothing to the outer tag. The longer sigil is tried first; when its closer is missing the shorter one is (`<$$ a $>` is a `<$` sigil whose body begins with `$`). A `<$` or `` <` `` with no mirrored closer at all opens a nested construct like any other, its `$` or backtick part of the opener.
- **The long form of a tag that keeps its words as written is read to its own closer, when that closer is on the same line** (#812). `<note | see <code>a > b</code> here>` is one footnote, and the code in it is `a > b`. These are the tags whose words are code, mathematics, data or another language: a diagram, a picture in SVG. The registry of content handlers says so once (`HANDLER_WORDS` in `core/dsl-registry.js`, `keepsWordsAsWritten`); a box (`<minipage>`) is not one, since its words are the author's own writing. The opener is read as a long form's opener is (§"Long-form tags"): the tag's name, then its settings up to its `>`, where a quoted value is one unit and so is `\\`. A `|` makes it no long form, escaped or not (in a table's cell `\|` is the bar), and so does a `/` just before the `>`, spaces or tabs between allowed (that is the self-closing form). The content runs to the first closer of the tag's name, `</code>`, on the opener's line. Where the line ends first, the `<` is read as any other nested construct (the last point), and a `>` in the code ends the outer tag, as it does in any construct that a `>` closes.
- **A tag in backticks is words about the tag.** Prose about tags writes a tag in backticks: `` The <b | `<code>`> tag is closed by `</code>`. `` In a tag's words such backticks are often no span, because a span never crosses a `>` (above). So the long form is not read whole where its `<` stands in backticks, as Markdown reads backticks: where an odd number of backtick runs stands before it on its line, counted from the tag's own `<` (or from the start of the line, if the tag began on an earlier one). A run is one or more backticks in a row; a backslash and the character after it are one unit, so `` \` `` is no run. So `` Text<note | Use `<em>` or `<code>`.> more<note | Close with `</code>`.> end. `` is two footnotes, as are `` `<pre><code>` ``, `` `the <code> tag` `` and ``` ``<code>`` ``` written the same way. Both readers count with one function (`parser/in-backticks.js`) over the same text, and neither looks past the `<`.
- **Any other `<` followed by a letter, `#`, `^` or `/` opens a nested construct**, which a `>` closes. A `<` followed by anything else is a literal character.

```
<figure src=elephant.jpg | An <em>adult</em> elephant.>
                                                       ↑ this > closes figure
```

**A heading sign's body is read by the same rule, with the sign's closer in place of the `>`** (#796). A title means the same in every notation: `# The $\alpha$ test`, `<section | The <$\alpha$> test>` and `<# The <$\alpha$> test #>` are one title. So the finder and the grammar read the body of `<# … #>`, `<## … ##>` and `<### … ###>` by the points above, and it ends at the first closer of its own (`#>`, `##>`, `###>`) that is not escaped and sits in no opaque span, nested sign or nested construct. Two things differ from a named tag's content, and both come from the closer. A `>` that closes no nested construct is a character of the title (`<# Why a > b #>`), inside a `^{…}` or `_{…}` shortcut as outside it (`<# Bound 2^{n > 3} #>`); and the closer ends the title inside an open `^{` too, which is then an unterminated shortcut in the title, as a `>` ends a named tag's content there. And a nested math or code sign may hold the closer (`` <# Use <`#>`> now #> ``). A span cannot: as in a named tag, a span never crosses a `>`, so mathematics that holds one is written in its sign (`<# When <$a > \beta$> #>`).

Everything else is as in a named tag's content, the nested construct included. A `<` followed by a letter, `/`, `#` or `^`, or a `<$` or `` <` `` with no closer of its own, opens one, which a `>` closes; so `<# Why a<b holds #>` and `<# Price <$5 #>` do not close at their `#>`. The title runs on, across blank lines, to the next closer outside a nested construct or to the end of the document, as `<section | Why a<b holds>` does. Such a `<` is written `\<`, or with a space after it; `lower` writes `\<`.

The words before a heading sign's `|` are its settings where they read as settings (§"Sigil tags without `|`"), as a code block's sign's are (an inline code sign's only where they stand right after its back-tick, below); a math sign has none, and a bar in it is a character of the formula (#482, ruled 2026-12-24: "sigil math doesn't take arguments so "|" means "|""). The grammar decides by reading them as `Attributes`. The finder, which must know where a heading's title begins, reads them as it reads a named tag's settings: a quoted value is one unit, as is an escaped `|` or `\`; and it takes them for settings only if no `<` or `>` stands before the bar outside a quoted value, as none stands in `Attributes`. Otherwise the body begins at the sign. The two readings part only where a quote mark the grammar does not read as a value, an apostrophe, is closed by another on the same line before a bar, with the closer between them (`<# Bob's #> and Al's | notes #>`): a sign with words after it on its line, which is an error either way, here a tag error over both.

**Opaque content with a bare `>` must use the long form.** Because the short form ends at the first depth-0 `>` (above), it cannot carry an *opaque-content* tag — a DSL/host tag whose body is preserved verbatim (`<diagram>`, `<math>`, `<mermaid>`, `<csv>`, …) — when that body contains an unbalanced (bare) `>`: a mermaid arrow `-->`, a math comparison `a > b`. In `<diagram mermaid | graph TD; A-->B>` the `>` in `-->` sits at depth 0 (no preceding tag-like `<` opened a pair), so it closes the construct early and the body truncates to `graph TD; A--`. Such content uses the **long form** `<diagram mermaid>…</diagram>` instead — its `</tagname>` closer is a distinct token that cannot be mistaken for a content `>`. The **sigil forms** (`<$ … $>` and `` <` … `> ``) are unambiguous for the same reason: their mirrored closer is a distinct sequence, not a bare `>`. This is a permanent boundary of the short form — an opaque body cannot distinguish a content `>` from the closer, and redefining the closer would only trade one breakage for another (#269). Inside pipe content the long form of such a tag is read whole when its closer is on its opener's line (§"Closing rules — Short form", #812): `<note | see <code>a > b</code> here>` is one footnote. Over more than one line it is not: there the code is written in its sigil, which is read whole anywhere, or the outer tag takes the long form too: `<note>see <code>a > b</code> here</note>`.

### Sigil tags (mirrored closers)

Sigil tags close with the sigil sequence repeated immediately before `>`.

| Open       | Close      | Notes                            |
|------------|------------|----------------------------------|
| `<#`       | `#>`       | Section heading or similar       |
| `<##`      | `##>`      | Sub-section heading              |
| `<###`     | `###>`     | Sub-sub-section heading          |
| `<$`       | `$>`       | Inline math                      |
| `<$$`      | `$$>`      | Display math                     |
| `` <` ``   | `` `> ``   | Inline code                      |
| `` <``` `` | `` ```> `` | Code block                       |

The closing sigil must match the opening sigil exactly (same character, same count). Inside the content, the sigil character may appear freely except as a contiguous run matching the opener immediately before `>`. Content that holds that run, or begins with the sigil's own character, is written in the tag's long form: `` <inline-code><`x`></inline-code> `` (#488).

Sigil tag content is **opaque** — no nested-tag parsing happens inside. The whole content from after `|` to before the closing sigil is a literal string. The heading signs are the exception: their body is prose, read by the short form's rule (§"Closing rules — Short form"; §"Hash sigils are not opaque"). This is what makes sigil tags suitable for math (which contains `<`, `>`, `\`, etc.) and code (which contains anything).

A math sign has no `|` separator: the entire body is opaque content, a bar included. `<$ \frac{x}{2} $>` produces `content: " \\frac{x}{2} "` with `isOpaqueContent: true`, and `<$ |x| < 1 $>` is the formula `|x| < 1`. A label or another setting is written on the named tag: `<inline-math #myeq>\frac{x}{2}</inline-math>` (#482). **A code sign in a line of text takes settings only where they stand right after its back-tick** (Ariel, 2026-12-24: "Follow markdown in that the languaage name has no space after back-tic"): `` <`python | factorial(n) `> `` is Python, and `` <`python #code:fact .wide | factorial(n) `> `` has an id and a class too. With a space after the back-tick it takes none: everything up to its closer is code, and a bar in it is a character, as in a Markdown code span: `` <` ls | wc `> `` is the code `ls | wc`. At least one setting stands right after the back-tick, so `` <`|x|`> `` is the code `|x|`; and a `{` there is no setting (`` <`{js} 1 + 1`> `` is code, shown as written), since `` <`{js} `` is kept for code that runs (#353). The words before the bar are settings only where they read as settings, as before, so tight code that begins with `<` keeps its bar (`` <`<b | bold>`> `` is the code `<b | bold>`). **One space at each side of the code is the sign's own**, as Markdown reads a code span: where the code both begins and ends with a space and is not all spaces, one is dropped from each side, so `` <` ls | wc `> `` shows `ls | wc`, and code that begins or ends with a space is written with two. The rule lives in the grammar's rule for the sign (`SigilTagBt1`). A code block's sign is as before: its settings may follow a space (`` <``` #code:x enscribe | ``), as a Markdown fence's info string may, and its code begins on the next line.

When a math or code sigil appears nested inside the content of a named tag, it is read to its mirrored closer and its content is opaque (§"Short form" above). In `<figure | nested <$ x $>>` the inner `$>` does not close `figure`, and in `<aside | Let <$p > 0$> be prime.>` neither does the `>` inside the math (#482). A nested hash sigil (`<# … #>`) or footnote sigil (`<^ … >`) opens a nested construct that a `>` closes, like a named tag.

### Long-form tags

Long-form tags use HTML-shaped syntax for multi-line content:

```
<tagname attrs>
content line 1
content line 2
</tagname>
```

The same tag may also be written **same-line** — opener and matching closer on one line:

```
<tagname attrs>content</tagname>
```

This is the natural inline spelling: `<b>bold</b>`, `<q>a short quote</q>`, `<a href="...">link text</a>`. It produces the same node as the multi-line form (same `tagname`, attributes, and `content`), so the two spellings render identically. Same-line is the only long-form spelling recognized inside paragraphs; multi-line long-form is block-position only.

The opening tag follows the same attribute syntax as short-form named tags (positionals, ids, classes, kwargs, flags all permitted). The closing tag is `</tagname>` with the tag name matching the opener exactly; no whitespace is permitted inside the angle brackets of the closer, though the closer may carry **leading indentation** (whitespace before `</`), so an indented closer inside an indented block is recognized rather than mistaken for content (#276). Content between the opening and closing tags is preserved verbatim, including newlines, indentation, and any characters that look like enscribe constructs. Nodes with `contentHandler: "default"` have their content re-fed through remark by the recursive-content plugin (so `<b>$x$</b>` renders the math, `<blockquote>see <xref @fig>.</blockquote>` resolves the reference). In that inner re-parse the `codeIndented` micromark construct is **disabled**, so an indented container body — a tab-indented `<nav>`, an indented `<aside>` — re-parses its inner constructs instead of being swallowed whole as an indented code block; fenced code and the `<code>` tag still apply, and a literal indented (4-space / tab) code block is the one form that no longer works inside a container body. (This is the accepted narrowing that replaced the earlier source-dedent approach; the top-level document parse is unaffected — indented code still works there.) DSL-handler nodes (`contentHandler` other than `"default"`) keep their content permanently opaque.

**Position.** Same-line long-form is recognized in **both** flow and text (inline) position: as a block on its own line (`<blockquote>…</blockquote>`) and inline within a paragraph (`text with <b>bold</b> here`). A long form whose closer is not on its opener's line is read where its opener starts a line: at block position as a block (§"A long form whose closer starts a later line", below), and, for a tag that sits in a line of text, as part of a paragraph.

**A long form whose closer starts a later line** (#596). A long form holds everything from its opener to its closer, and the closer stands on the opener's line, at the start of a later line (after any indentation), or, for an opener in a line, anywhere later in its own paragraph; words may follow the closer. Beyond the opener's paragraph the closer is never looked for in the middle of a later line, because a tag written with no closer on purpose — `<cite @key>`, `<a https://example.org>` — would otherwise take everything up to some unrelated closer further on. Where the opener stands decides the rest:

- **At block position**, a tag that does not sit in a line of text holds everything up to its closer at the start of a later line, blank lines included, whether its opener's `>` ends its line or text follows the opener: `<details><summary>Click</summary>`, a blank line, `Hidden text.`, a blank line, `</details>` is one collapsible section holding its summary and its text. With no such closer it is unclosed: flagged at its opener, the rest read again (§"Error nodes"). Words may follow the closer on its line: they are read as if they began the next line, and the lines after them go on with them (#811): `<aside>`, `A side note.`, `</aside><b | Next> sentence.` is the box and then the paragraph `<b | Next> sentence.`, as it is with a space after the closer; `</aside># Heading` is the box and a heading, and a table, a thematic break, a sign, a comment or another block begins there as on a line of its own. A list item or a quotation only begins a line (it is a container of lines), so there its marker is a word of a paragraph. Spaces or tabs between the closer and the words are not part of either.
- **A tag that sits in a line of text** is never a block, in this form either (§"A tag that sits in a line of text"). Its opener alone on its line — wherever that line stands, at the start of a paragraph or within one — holds the paragraph open (§"A tag holds its paragraph open") up to its closer at the start of a later line, blank lines included, and the paragraph goes on after the closer: `<b>`, `Warning.`, `</b>` on lines of their own is a paragraph holding the bold, and a footnote written so between two paragraphs is a paragraph holding its marker. With no such closer, what was written after the tag's name decides. If anything was (`<cite @key>`, `<a https://example.org>`), its arguments say what it means: it is the tag with no content, as it is in a line of text, so `<cite @key>` alone on a line is a paragraph holding the citation. A tag whose content is a language of its own (a formula, code: `<display-math #eq:x>`, `<inline-math .k>`) is unfinished even so: its words are its content, and no argument stands for them (#482). If nothing was (`<note>`, `<b>`), it is unfinished: it is flagged where it opens, and its flag and the words after it, up to a blank line, are one paragraph, as for a tag in its pipe form left unclosed (§"A tag that sits in a line of text"). Either way, what it held open is read again after it.
- **In a line**, a line break inside the paragraph means nothing: an opener with words after it holds everything up to its closer anywhere later in its paragraph, as a tag in its pipe form does (reply 35-1); so does an opener with words before it and none after, which ends its line in the middle of a paragraph (#810): `Four<note>`, then `long form`, then `</note> here.` is one footnote. `before <b>some bold words`, then `that wrap to the next line</b> and after.`, is one bold across the line break. The closer is the first one of the tag's name, as on one line (first-closer-wins, §"Nested same-name tags"; which closer an opener should take is #672). The opener does not hold its paragraph open: the paragraph ends where it would without it, so a closer after a blank line is not reached (#669). With no closer in its paragraph, the opener is a tag with no content (`<b>some text` is an empty bold), as before.

**Three-form grammar; local disambiguation.** Updated 2026-05-27 by the DSL/long-form parser bug fix. An opening tag `<tagname attrs>` at the end of a line was previously syntactically identical to a long-form opener, and the finder used registry membership as a gate: registered tags became long-form openers, unregistered tags fell through to short-form. That conflated long-form-authoring with handler-dispatch eligibility, forced regular eHTML vocabulary tags like `<aside>` into the DSL registry as a workaround, and is now removed. The grammar has three locally-unambiguous syntactic forms:

| Form        | Shape                              | Disambiguator                                |
|-------------|------------------------------------|----------------------------------------------|
| Pipe form   | `<tag attrs | content>`            | The `|` rejects long-form at `scanOpenAttrs` |
| Slash form  | `<tag attrs />`, and `<tag attrs / >` with spaces or tabs between the `/` and the `>` (#482) | The `/` before `>` (via `prevWasSlash`, which spaces and tabs keep) rejects long-form; the grammar reads the same |
| Long form (multi-line) | `<tag attrs>`⏎`content`⏎`</tag>` | Opener `>` followed by a line ending; at block position, or followed by content with no `</tag>` on the line (the closer at the start of a later line) |
| Long form (same-line)  | `<tag attrs>content</tag>`        | Opener `>` followed by same-line content, with a matching `</tag>` later on the line (in a line: later in its paragraph) |

The finder decides locally — no registry consultation, no vocabulary lookup. A tag with neither `|` nor `/` before `>` is a long-form opener, regardless of tag name — with ONE exception: a **void element** (one that renders to a native HTML void element — `<hr>` today; the hardcoded `VOID_ELEMENTS` set in `packages/enscribe/src/parser/syntax.js`) has no closing-tag form, so its bare form is rejected here too and the named-tag tokenizer claims it as a self-closing short form (#275). Without that, a bare `<hr>` would be read as a long-form opener and greedily scan to end-of-document for a `</hr>` that cannot exist, erroring and swallowing the rest of the document. (This is the *only* place the finder is tag-name-aware, and it is a small fixed set of native HTML voids, not a vocabulary lookup — `<config>` is `content: none` too but is a non-native apparatus element authored in long form, so it is deliberately NOT in the set.) What the finder does next for a non-void long-form opener depends on the character after the opening `>`:

- **Multi-line** (opener `>` followed by a line ending; spaces or tabs before that line ending are not part of the construct, as at every closer — #482). The finder commits and consumes content until it encounters a matching `</tagname>` at a line start. If end-of-document is reached without a closer, the node is emitted as `enscribeTagError` — there is no fallback to short-form at the finder level (unbounded lookahead — scanning forward across the whole document before committing — would be expensive in micromark's streaming model, and the error flags the mistake clearly; a `<csv>` opened on its own line with no `</csv>` is almost certainly an authoring mistake). But that error must NOT swallow the rest of the document: the always-render invariant requires malformed input to flag inline *and* the rest of the document to still render. So a post-parse recovery (`plugins/recover-unclosed-tags.js`, run after strict-mode resolution and before recursive-content) splits each such error into the **flagged opener marker** plus the swallowed content **re-parsed as document flow** and spliced in as siblings, carrying their places in the document — so the tag flags inline and everything after it renders. General to every unclosed tag, long form and short form (§"A tag holds its paragraph open"); recurses for nested unclosed tags. Multi-line long-form is recognized in flow (block) position, and, for a tag that sits in a line of text, in a paragraph where its opener stands alone on its line (§"A long form whose closer starts a later line").

- **Same-line** (opener `>` followed by non-line-ending content). The finder scans the **remainder of the current line** for a matching `</tagname>`. If a matching closer is found on the line, the construct is same-line long-form. If the line ends first: at block position the content goes on to a closer at the start of a later line, as the multi-line form's does (§"A long form whose closer starts a later line"); in a line the scan reads on past the line ending, through the rest of its paragraph's words — the reading of the paragraph's words, which holds exactly the paragraph, so the scan is bounded by it. The line-by-line reading that decides where the paragraph ends (`held-paragraph.js`) does not wait on this scan: for it the opener is a tag with no content, so the paragraph's extent is what it would be without the long form. If the paragraph's words end first, the finder rejects (`nok`) and the named-tag tokenizer claims `<tag attrs>` as an **empty short-form** tag — `<b>` with no `</b>` in its paragraph is a bare empty tag, not an error. Same-line long-form is recognized in both flow and text (inline) position; in flow position a same-line tag followed by non-whitespace trailing content on the line is rejected so the paragraph forms and the inline (text-position) tokenizer claims it, keeping `<b>bold</b> and more` a single paragraph. That paragraph is Enscribe's, whatever the tag's name: Markdown's HTML block never takes the line (§"A tag holds its paragraph open"). The same-line long form of a tag that sits in a line of text is rejected in flow position whatever follows it, so `<b>Warning.</b>` alone on a line is a paragraph (§"A tag that sits in a line of text").

**Flow-position rejection applies to sigils too, and tolerates trailing whitespace.** The same flow-vs-text rule governs the sigil tokenizers: in flow (block) position a same-line sigil (`<# Heading #>`, `<$ … $>`) followed by **non-whitespace** trailing content on the line is rejected (`nok`), so the paragraph forms and the text-position tokenizer claims the sigil inline. Trailing *whitespace* (spaces or tabs) before the line ending is tolerated and does **not** disqualify flow recognition (PG-11) — without that tolerance, `<# Heading #> ` with a trailing space would be silently reclaimed as inline, which is rarely the author's intent. **The whitespace is not part of the construct: a construct's source ends at its closer** (#482). So `<b | x> ` reads exactly as `<b | x>`, and a title that is one lone tag (`<# <b | x> #>`, whose content ` <b | x> ` is re-parsed with a space at each edge) reads as that tag. The named-tag, sigil, footnote-sigil and same-line long-form tokenizers share this one close rule (`packages/enscribe/src/parser/syntax.js`). A tag that sits in a line of text never reaches it in flow position: each of these tokenizers declines it there once its name is read (§"A tag that sits in a line of text").

Authors who want a short-form empty tag (the slash form) write `<tag />` — covers void tags (`<hr />`, `<br />`) and attribute-only tags (`<cite @ref />`, `<xref @key />`, `<config attrs />`). A **void element** additionally accepts the BARE form `<hr>` / `<hr type=scene-break>` (no slash), which self-closes identically (#275) — the slash is optional for void elements, which have no closing-tag form. (Non-void tags still need the `/` to short-close; a bare non-void `<tag>` is a long-form opener.)

**Nested same-name tags.** By default the finder uses first-closer-wins: the first `</tagname>` encountered closes the outer `<tagname>`. Depth is not tracked inside long-form content — same-line, across a paragraph's line breaks, or multi-line. Which closer an opener should take is #672. For example, `<b>a<b>b</b>c</b>` produces one `<b>` with content `a<b>b`; the trailing `c</b>` is not consumed and falls through as literal text. Re-parsing the captured content does **not** recover the nesting: `a<b>b` re-parses to `a` plus an empty `<b>` (the inner opener has no same-line closer of its own), so the inner tag is lost rather than nested. Different-name nesting is unaffected — `<b>x<i>i</i>y</b>` captures `x<i>i</i>y` verbatim and re-parses the inner `<i>` correctly, because the scan only matches the outer tag's own name. **The self-nestable containers `<list>` and `<nav-group>` are the exception:** for these the multi-line finder depth-counts same-name nesting, so a nested `<tag>…</tag>` balances and the inner `</tag>` binds to the inner open — a `<list>` nested inside a `<list>`, and a `<nav-group>` nested inside a `<nav-group>` (the two-level nav the website document type needs, e.g. `references/eHTML/export/`, #292). The depth-count starts at the opener's first content line, so a nested opener that immediately follows the outer opener (group-in-group, no item between) balances too. For every other tag, an author who needs a same-name tag nested should rename one level.

**Defensive error.** If the finder encounters a long-form opener but reaches end-of-document without finding a matching `</tagname>`, it emits `enscribeTagError` rather than producing a partial node. The long-form error node retains the `enscribeTag` fields populated from the opener (`tagname`, `form`, `content`, `kwargs`, etc.) and adds an `error` field — see the **Long-form error node** shape under "What the parser produces". This is a distinct shape from the grammar error node (which is sparse, with `source` instead of `tagname`/`content`); the two error paths reach their failure points at different stages and carry different information.

### A tag that sits in a line of text

**Only a blank line starts a new paragraph.** Whatever is on a line — words, bold, a citation, a footnote — a line directly under another belongs to the same paragraph. To set something apart, leave a blank line. (Ruled 2026-12-11, #483, widening the ruling of 2026-12-08 on formatting tags.) The reason is the author's, and consistency: where an author pressed Enter inside a sentence never changes the page. So

```
This was first shown by
<cite @knuth84 />
and later confirmed by two other groups.
```

is one sentence in one paragraph, and a footnote on the line under its sentence belongs to that sentence. Between blank lines such a tag is a paragraph of its own, because the words in it would be: `<b | Warning.>` alone there is a paragraph holding the bold, and a footnote alone there is a paragraph holding only its marker.

**Which tags.** A tag sits in a line of text when its vocabulary entry declares `source_position: inline` (`packages/ehtml/SPEC.md`, `shape-tokens.md`): the formatting tags (`<a>`, `<abbr>`, `<b>`, `<em>`, `<i>`, `<kbd>`, `<output>`, `<q>`, `<s>`, `<samp>`, `<strong>`, `<sub>`, `<sup>`, `<term>`, `<u>`, `<var>`), inline code, inline math and display math in their sigil and named spellings (`` <`…`> `` and `<inline-code>`, `<$ … $>` and `<inline-math>`, `<$$ … $$>`, `<display-math>` and `<math>`, and the environment tags `<align>`, `<cases>`, `<matrix>` and `<eqnarray>`), `<xref>`, `<cite>`, and a note (`<note | …>`, `<^ …>`). A display equation sits in a line of text and shows as a block (`shows_as: block`, `shape-tokens.md`): the words after it go on with its paragraph, as in LaTeX (ruled 2026-12-24: "Just as it would in Latex"), and a paragraph that holds nothing but a display is shown as the display alone. Every other tag that fills its line is a block, as before: a box, a figure, a heading. `<code>` declares no position (it is also the tag that renders a listing from `src=`), so `<code | x>` alone on a line stays a block.

**Where it is decided: in one place.** Every whole-line flow construct — the named tag, the long form in each of its shapes, the math and code sigils, the footnote sigil — declines a tag that sits in a line as soon as it has read the tag's name. A tag's name is compared as written (the vocabulary's names are lowercase, and `<B>` is no tag the interpreter knows). A sigil's name is the one the tagname↔sigil map gives it (`core/tagname-sigil-map.js`), for the sigil the grammar reads: the longest registered sigil its run of characters begins with, so `` <``x``> `` is the one-backtick sigil holding `` `x` ``, inline code. The footnote sigil's is the one its desugar states (`<^` is `<note |`, `parser/from-markdown.js`, #416), read from that one statement. The line is then paragraph text: the paragraph construct takes it (§"A tag holds its paragraph open") and the text step reads the tag. The paragraph asks the same constructs whether its next line ends it, so a line that holds only such a tag never ends a paragraph. Nothing rewrites the tree afterwards. Every position is decided the same way: a document, a block quote, a list item, a tag's content (read as a document by recursive content, each fragment of a mixed content array included), a table cell, the strict modes, the recovery of an unclosed tag, and `lift`.

**The parser is told which tags.** It knows none of them by name. The interpreter derives the set from the vocabulary and hands it in, through one function that every parser it assembles uses (`enscribeSyntax({ inlineTags })` via `enscribeParser`; `principles.md`). Without the set — `enscribeParser()` alone — every tag that fills its line is a block, as before #483.

What follows from the rule, each as a line of words would do:

- On the line under a paragraph's line, or over one, such a tag continues that paragraph. In a block quote or a list item it continues the quote's or the item's paragraph.
- Over a line `---` it is a heading's title, as a line of words is, until Setext headings are turned off (#480).
- Unclosed and starting a line (`<b | Warning.` with no `>`), it is unclosed inside a paragraph: its flag and the words it took are one paragraph (§"A tag holds its paragraph open", "A `>` left out").
- Holding blocks (`<b | One.⏎⏎Two.>` on a line of its own), it is inside a paragraph in the tree. How a tag that holds blocks renders is the interpreter's.
- Directly under a table's rows, it is part of the table, as a line of words is: a table holds its lines as a paragraph does, and a row is cut at its pipes before any tag in it is read (#478). So a table followed on the next line by `<note | Source: field survey.>` gets a row of two cells, `<note` and `Source: field survey.>`, and no note (ruled 2026-12-11, #483). This is the rule, not an oversight: to set something apart from a table, the author leaves a blank line first, as after a paragraph. (A row that cuts a tag open is not yet flagged: #612.)

**The multi-line long form too.** `<b>`, then `Warning.`, then `</b>`, on lines of their own, is a paragraph holding the bold, as `<b | Warning.>` alone on a line is (#596; §"Long-form tags", "A long form whose closer starts a later line").

### A tag holds its paragraph open

Enscribe decides where a paragraph ends (#562). While a tag in the paragraph is open — its content has begun (after `|`, after a sigil's opener, after `<^`, after a long form's opener that stands alone on its line) and its closer has not been read — the paragraph continues onto the next line, whatever that line begins with: a blank line, `$$`, `>`, `#`, a list marker, a code fence, `***`, an HTML tag, a table row. Those lines are the tag's content, read as its content is read: a tag whose content is parsed reads them as a document (a fence, a display equation or a heading inside `<note | …>` is the note's), and an opaque tag keeps them verbatim. Where no tag is open at the end of a line, the paragraph ends where a Markdown paragraph ends. This is `DESIGN.md`'s rule ("a tag terminates only on its explicit closing `>` or at EOF"), the same in every position.

- **A line that begins with an Enscribe opener is Enscribe's.** A line whose first character after its indentation is `<` followed by a letter, `#`, `$`, `` ` `` or `^` (no sigil character in `canonical` strict mode) is a block tag when the tag fills the line and does not sit in a line of text (§"A tag that sits in a line of text"), a table's head row when a table takes it (a table is asked first, below), and otherwise paragraph text: the start of a paragraph, or the continuation of the one before it. Markdown's HTML block never takes such a line. `<aside | x> more` is a paragraph holding the aside, as `<b | x> more` is a paragraph holding the bold; how a block-level element inside a paragraph renders is the interpreter's.
- **A container ends first.** A paragraph does not outlive the block quote or list item that holds it. A line that does not continue the container — a new list item (in a `<list>`, a line that begins with an item marker: `lists.md`, "Where an item ends"), a blank line without the quote's `>` (a line of nothing but spaces or tabs is blank, as in Markdown), or, after a blank line the tag held, a line without the quote's `>` or the item's indentation — ends the container, and a tag still open in it is unclosed there. (A line without them continues a container only as a paragraph's next line, and a blank line has ended that paragraph for Markdown.)
- **An attribute section holds nothing.** Until a tag's content begins its paragraph is not held: `x<y` in prose, or `<figure src=a` at the end of a line, does not keep a block-starting next line in the paragraph.
- **A table is asked first.** A row is cut at its pipes before any tag in it is read (#478), so a line that may head a table is asked whether it does even where it ends inside a tag (`| T<Tc | phase |` heads a table), and the body rows of a table that continues are the table's, a row that begins with a tag included. While the table decides, the next line's block quotes and list items are held, so its answer cannot cut an open tag. A line that heads no table and ends inside a tag is held in the paragraph.
- **A link definition line is paragraph text.** Markdown's link definitions are not read (§"Markdown links and images are not read"), so `[x]: https://e.com "Price <$5"` is a line of words like any other, and its `<$` opens a tag as `<` does everywhere.
- **A `>` left out** is not seen as missing: the tag ends at the next `>` that closes no nested construct, anywhere later in the document, and everything before that `>` is its content. A tag that never closes is unclosed at the end of the document, or of its container: it is flagged at its opener, and what it took is read again after the flag as the document would read it had the tag's `<` been plain text (§"What the parser produces", "Error nodes"; `plugins/recover-unclosed-tags.js`). The rest of the opener's line continues that line: a `#`, a `-`, an indent or three backticks right after `<b |` start nothing, and inside a paragraph those words join the flag's paragraph. The lines after it are read as the document's lines.

The mechanism is the Markdown library's own (`packages/enscribe/src/parser/held-paragraph.js`): the paragraph construct emits the library's paragraph tokens and uses its resolver; where no tag is open it asks the library's question of the next line, and where one is open it asks nothing and is `concrete`, so no block quote or list item starts there. Whether a tag is open is asked of the library's own steps, written one line at a time: its content step (which would take link definitions off the paragraph's start; they are not read), and its inline step, written the text that step leaves; so a paragraph that holds a `<` is read twice (#582). GFM's table reads a line and waits for the next before it answers; where the line it is asked about ends inside a tag — a paragraph's first line, or the line the paragraph asks about — it is asked under a `concrete` construct, which holds the next line's containers while it decides.

## Sigil-tag and DSL-tag verbatim content

Two groups of sigil tags, the names they stand for and the registered DSL tags treat their content as opaque text:

- The **math sigils** `<$ … $>` and `<$$ … $$>`.
- The **code sigils** `` <` … `> `` and `` <``` … ``` > ``.
- **The names those four sigils stand for**, `<inline-math>`, `<display-math>`, `<inline-code>` and `<code-block>`. A sigil and its name spell one tag, so their content is read alike (#488).
- **Registered DSL tags** whose `contentHandler` is not `"default"` (e.g. `<csv>`, `<math>`, `<mermaid>`, `<library>`).

Inside opaque content:

- `<` and `>` are not special.
- `|` is not special.
- The closer is the only escape from opaque mode.
- Whitespace is preserved exactly, but for one line break: **a code block's text begins on the line after its opener.** Where the opener of a code block ends its line (`` <``` python | ``, `<code-block python>`), the line break after it (`\n`, or `\r\n` in a file whose lines end so) is not part of the text, in the sign as in the long form. It is one rule, asked by both (#480). Every other character is kept: a blank first line the author wrote, and the spaces around the text of a sign written on one line (#327). So the sign, the long form and a Markdown fence hold one text.

This is what allows enscribe to embed CSV, TSV, LaTeX, code, mermaid, and other DSLs without any escaping mechanism.

**Hash sigils are not opaque.** The `<#`, `<##`, `<###` heading sigils carry prose-bearing content (`contentHandler: "default"`, `isOpaqueContent: false`). Their content is recursively parsed via the same path as named-tag default content, so markdown idioms and nested enscribe constructs inside a heading body are processed normally. `<# *bold* heading #>` has its emphasis parsed; the result is the same as if the body appeared in any other prose-bearing context. The body is read by the rule a named tag's content is read by (§"Closing rules — Short form", #796), so a nested math or code sign and a bare `$…$` or `` `…` `` span in a title are read whole, their backslashes kept: `<# The <$\alpha$> test #>` and `<# The $\alpha$ test #>` are the title `# The $\alpha$ test` is. The mirrored closer (`#>` / `##>` / `###>`) ends the sigil at the source level; opacity is a separate property and hash sigils do not have it.

### Opaque inline spans inside prose content

Opacity above is a *tag-level* property — a whole sigil or DSL tag is opaque or not. There is also a finer-grained, *span-level* opacity inside prose-bearing (`contentHandler: "default"`) content. When the recursive content of a named tag or a heading sign is re-parsed, bare inline **math and code spans** are matched as opaque runs by the grammar's `OpaqueSpan` rule (`packages/enscribe/grammar/enscribe.peggy`):

- `$$ … $$` (display math), `$ … $` (inline math), `` `` … `` `` and `` ` … ` `` (code spans).

Their interior is returned **verbatim** (via Peggy's `text()`), so the grammar's escape processing is skipped and backslash sequences survive intact — `<b>$\mathbb{R}$</b>` and a code span containing `C:\new\folder` are preserved, then handed to remark-math / CommonMark to render downstream. This mirrors the always-opaque sigil forms (`<$ … $>`, `` <` … `> ``) for the bare-markdown spelling. Three mechanics matter:

- **Longest delimiter first** (`$$` before `$`, `` `` `` before `` ` ``).
- **A span stops at `>`** so it can never swallow the named-tag closer; a delimiter with no matching closer before `>` is not a span — the opening character falls through to a literal (a lone currency `$` stays literal).
- **The tag finder reads the same spans** (§"Short form"), so a `<` inside one (`<abstract | a $x<y$ b>`) opens nothing, and the finder and the grammar agree on where the tag ends (#482).
- **An escaped delimiter opens nothing.** The backslash pass-through (`\$`, `` \` ``) sits ahead of `OpaqueSpan` in the grammar, so an escaped delimiter is consumed as literal markdown before a span can begin.

This span-level opacity holds inside a super/subscript brace shortcut too (`^{…}` / `_{…}`): the finder and the grammar keep the shortcut as typed, and the prose reading of the content reads it (#799). It applies in a heading sign's body as in a named tag's content (#796; until then headings were left out, "deferred" and tracked by no issue): the span stops at a `>` there too, and a `>` outside a span is a character of the title (§"Closing rules — Short form").

## DSL handler-dispatch registry

The DSL registry (`packages/enscribe/src/core/dsl-registry.js`) assigns a **content handler** to every DSL tag — a tag whose content is a foreign language interpreted by an external processor (LaTeX math via KaTeX, Mermaid source via Mermaid renderer, CSV via the table data parser, BibTeX via citation-js, etc.). The registry's role is **handler dispatch** for these foreign-language tags. It does not gate long-form parsing — every named tag is long-form-eligible at the parser level, regardless of registry membership (see the three-form grammar above).

The `contentHandler` field on a node names which handler the interpreter should dispatch to. DSL-handler entries (`csv → "csv"`, `math → "math"`, `library → "library"`, etc.) name a specific embedded-language handler. The math and code sigils (`$ → "math"`, `$$ → "math-display"`, `` ` `` → `"code"`, ``` ``` ``` → `"code-block"`) are in the registry for the same content-handler lookup, even though sigils don't go through the long-form tokenizer. The name each sigil stands for has its sigil's handler; those rows are derived from the sigil ↔ name map (`core/tagname-sigil-map.js`), not typed beside it, so a name cannot be left out (#488).

For any tag *not* in the registry, `getContentHandler()` returns `"default"` (the fallback). The default handler means "recursively parse as enscribe" — content is re-fed through the regular remark pipeline by the recursive-content plugin. This is what regular eHTML vocabulary tags (`<aside>`, `<note>`, `<dl>`, the theorem family, etc.) use; they don't need to be in the registry because their default-handler value matches the fallback.

`from-markdown.js` derives `isOpaqueContent` from `contentHandler`: `isOpaqueContent = contentHandler !== "default"`. Non-default handlers receive verbatim content strings; default-handler tags have their content recursively parsed.

Current registry contents (all are DSLs):

| Entry            | `contentHandler` value | Role                                             |
|------------------|------------------------|--------------------------------------------------|
| `$`              | `"math"`               | Inline math sigil (KaTeX)                        |
| `$$`             | `"math-display"`       | Display math sigil (KaTeX)                       |
| `` ` ``          | `"code"`               | Inline code sigil (highlighter)                  |
| `` ``` ``        | `"code-block"`         | Code-block sigil (highlighter)                   |
| `inline-math`, `display-math`, `inline-code`, `code-block` | its sigil's | The four names those sigils stand for; rows derived from `core/tagname-sigil-map.js` |
| `csv`            | `"csv"`                | Comma-separated values (table.js)                |
| `tsv`            | `"tsv"`                | Tab-separated values (table.js)                  |
| `math`           | `"math"`               | LaTeX math (KaTeX)                               |
| `code`           | `"code"`               | Source code (highlighter)                        |
| `mermaid`        | `"mermaid"`            | Mermaid engine of `<diagram>` (`<mermaid>` is a gate shorthand → `<diagram mermaid>`) |
| `abc`            | `"abc"`                | ABC engine of `<diagram>` (`<abc>` is a gate shorthand → `<diagram abc>`)             |
| `diagram`        | `"diagram"`            | Diagram host — engine named by the format-word positional (`mermaid`, `abc`)          |
| `matrix`, `cases`, `align`, `eqnarray` | `"math-display"` | Shorthands of display math (`<align>` is a gate shorthand → `<display-math align>`); rows derived from `core/math-environments.js` |
| `table`          | `"table"`              | Table (a data string in CSV/TSV/JSON/YAML, or Markdown pipe rows) |
| `library`        | `"library"`            | BibTeX/CSL-JSON source (citation-js)             |
| `svg`            | `"svg"`                | Inline SVG — first-class frameable element; opaque XML source (passthrough) |

Regular eHTML vocabulary tags (`<section>`, `<aside>`, `<note>`, `<blockquote>`, `<ul>`/`<ol>`/`<li>`, `<dl>`/`<dt>`/`<dd>`, `<glossary>`, `<details>`, the theorem family, `<meta>`, `<author>`, `<data>`, every other tag) are **not** in this registry — they don't need handler dispatch, their content is regular enscribe (recursively parsed via the default handler), and they reach the parser through the language's regular three-form grammar.

The map currently uses identity keys (tag name = handler name) for the DSL entries. A future `<equation>` tag could map to `"math"` without changing the handler implementation.

**Historical note.** The registry previously also held regular-vocabulary tags (sections, `<aside>`, `<note>`, lists, definition lists, theorem family, `<meta>`, `<data>`) as a workaround for the parser's pre-2026-05-27 long-form gate, which required registry membership for `<tag>…</tag>` parsing. That conflation forced regular vocabulary into the DSL registry to be authorable in their natural long-form. The DSL/long-form parser bug fix (2026-05-27) removed the gate; the registry shrank to genuine DSLs only.

The qualifying-tag pattern (`<category language | content>`) means a generic host tag declares its content's language as the first positional. `<table csv | ...>` and `<table tsv | ...>` are valid because the **host tagname** `table` is itself a registered opaque language (the table above); the positional `csv` / `tsv` only names which engine the host's handler dispatches to — it does not decide opacity.

## Qualifying-tag pattern

The general form `<category language | content>` lets a structural tag declare its content's input format. Examples:

```
<table csv | A,B,C
1,2,3>

<code python | print("hello")>

<math align>x &= a \\ &= c</math>

<diagram mermaid | graph TD; A-->B >
```

**Content opacity is tagname-keyed, not positional-conditional.** The parser sets `node.contentHandler = getContentHandler(node.tagname)` and derives `isOpaqueContent = (contentHandler !== "default")` — it consults only the **opener's tag name**, never a positional (`packages/enscribe/src/parser/from-markdown.js`). The host tags `table` and `diagram` are themselves registered opaque languages (entries in the table above), so `<table csv | …>` and `<diagram mermaid | …>` keep their content opaque by virtue of the host tagname; the format-word positional (`csv`, `mermaid`) names the engine the host's handler dispatches to *after* parsing and plays no part in the opacity decision.

There is **no** "check whether the first positional matches a registered DSL identifier" mechanism. It was specified once but never built, and nothing needs it: every host that carries opaque content is itself a registered opaque language, and `<svg>` — the one tag that might have wanted a `<fig svg>` positional form — is instead a first-class frameable element (the `<fig svg>` route was retired, #81; see `format-words.md`).

## Nested tags inside content

For non-DSL, non-sigil tags, content can contain nested constructs:

```
<figure src=elephant.jpg | An adult elephant. <figure-caption | Photographed in Tanzania.> >
```

The parser tracks balanced `<...>` so that the inner `>` doesn't false-close the outer figure. It then recurses into the nested tag.

Markdown can also appear in content:

```
<aside | This is a *footnote* with **emphasis** and `inline code`.>
```

Markdown parsing is not the shorthand parser's job — it's done by remark, which the shorthand parser is built as an extension to. The shorthand parser produces nodes that remark then continues to process.

## What the parser produces

For each parsed construct, the parser produces a structured node with the following shape:

```
{
  type: "enscribeTag",
  form: "short",               // "short" | "long" — distinguishes short-form from long-form
  tagname: "figure",
  positional: ["csv"],         // array of strings or arrays
  booleans: { wrap: true },    // map of name → true/false
  kwargs: { align: "right" },  // map of name → string
  id: "elephant",              // string or null
  classes: ["numbered"],       // array of strings
  atRefs: ["smith2023"],       // array of strings — @-references (e.g. <xref @fig:x>)
  rawArgs: " csv align=right",  // the arguments region's raw text, verbatim (#409 —
                               // consumed by per-tag interior grammars, e.g. <cite>)
  content: <child nodes or opaque string>,
  isOpaqueContent: false,      // false for prose-bearing tags; true for DSL/math/code
  selfClosing: false           // true for `<tag />` self-closing form, else false
}
```

For sigil tags, `tagname` is the literal sigil string: `<#` → `"#"`, `<##` → `"##"`, `<###` → `"###"`, `<$` → `"$"`, `<$$` → `"$$"`, `` <` `` → `` "`" ``, etc. The `positional`, `booleans`, etc. fields all behave the same way as for named tags; a math sign's are always empty, as it takes no settings (#482). Sigil tags have `form: "short"`.

Defaults — when an attribute is absent from the source, the field is present on the node with its empty default:
`positional: []`, `booleans: {}`, `kwargs: {}`, `id: null`, `classes: []`, `atRefs: []`, `isOpaqueContent: false`, `selfClosing: false`.
`content` is `null` when there is no content (e.g. `<tag attr />`), the verbatim string for opaque-content tags, or the parsed `Node[]` after recursive-content parsing for prose tags. This matches the parser's grammar `makeNode` factory verbatim (`packages/enscribe/grammar/enscribe.peggy`), which is the ground-truth origin of the shape; downstream consumers should expect every field present on every parser-produced node.

For tags with opaque content, `content` is the raw string. For tags with parsed content, `content` is an array of child nodes (which may themselves be `enscribeTag` nodes, or markdown nodes, or plain text).

**Long-form nodes** have `form: "long"` and one additional field:

```
{
  type: "enscribeTag",
  form: "long",
  tagname: "theorem",
  contentHandler: "theorem",  // names the content handler; "default" for regular long-form
  isOpaqueContent: true,      // true for DSL/math/code; false for prose-bearing (default handler)
  content: "...",             // verbatim multi-line string until recursive-content plugin runs
  positional: [],
  booleans: {},
  kwargs: {},
  id: null,
  classes: [],
  atRefs: [],          // @-references (e.g. <xref @fig:x>), carried from the opener (#171)
  selfClosing: false,  // long-form is never self-closing
}
```

`contentHandler` names which handler the interpreter should dispatch to for this node's content. `"default"` is the fallback (returned by `getContentHandler()` for any tag not in the DSL registry) — it applies to every regular eHTML vocabulary tag (`<aside>`, `<note>`, `<blockquote>`, the theorem family, lists, sections, etc.) and means the content is recursively re-parsed through the regular remark pipeline by the recursive-content plugin. DSL-handler entries like `"math"` or `"csv"` name a specific embedded-language handler; non-default handlers keep content opaque. Every named tag is long-form-eligible at the parser level; the field is never absent on long-form nodes.

`isOpaqueContent` is set at parse time by `from-markdown.js`. Prose-bearing nodes (`contentHandler: "default"`) get `false`; their `content` starts as a string and becomes `Node[]` after the recursive-content plugin runs. DSL-handler nodes remain `isOpaqueContent: true` permanently.

`contentPlaces` is added by the parse to every tag that holds words (a string `content`, or the mixed array the grammar leaves; a long form too; `from-markdown.js`): a list of entries `{ at, line, column, offset }`, each saying where the character at index `at` of the words stands, the characters after it following one by one on its line. It is how a node read from the words gets its place in the file, at any depth (`recursive-content-spec.md`, "Where a node stands"; #524). The recursive-content plugin takes it off when it reads the words in place of them; a tag whose words are not read so (code, mathematics, data) keeps it. It is not part of the grammar's `makeNode` shape, so it is absent on a tag with no content (an item marker holds none) and on one an importer built, and the serializer does not write it. A piece the grammar builds inside a tag's words (a `^{…}`, an escape error) carries places counted in those words until they are read.

`valuePlaces` is added by the parse to every tag that has a setting written with `=`: for each setting's name, a record of the same form as `contentPlaces`, saying where each character of its value stands, the value counted as the grammar reads it (without its quotes, and with each escape's backslash taken off; `recursive-content-spec.md`, "Where a node stands"). The recursive-content plugin reads a setting that is content with it, and takes it off with the setting; a setting that is not content keeps its record. It is not part of the grammar's `makeNode` shape, and the serializer does not write it.

`constructs` is added by the parse to a node whose parts it records (`source-constructs.md`): a list of entries `{ kind, start, end }`, each a part of the source by its kind (a bracket, the tag's name or sign, an id, a class, a flag, a setting's name, a setting's `=` and value and the value's words between its quotes, a reference key, a positional word, the bar; Markdown's marks, on the Markdown node they belong to), with places like the node's `position`. The grammar records a tag's parts; the from-markdown extension places them in the file and records Markdown's marks from micromark's tokens. It is not part of the grammar's `makeNode` shape, and the serializer does not write it.

`paragraphUnwrapped: true` is added by the recursive-content plugin, and only there, to a prose-bearing tag whose content was one paragraph of running text — one paragraph, as the parser reads it — which it unwrapped to that paragraph's inline children (`recursive-content-spec.md`, "Single-paragraph unwrap"; that section says what the parser reads as one paragraph today). It records what happened to the content, not what the tag is: it is set on any tag alike, in either form, and is absent (never `false`) when nothing was unwrapped — a flow tag that keeps its one `<p>`, content of several blocks, a block alone, or no content. It is not part of the grammar's `makeNode` shape, so, like `marker` on a list item, it is not present on every node, and the serializer does not write it: `lift` and `lower` give the same source with or without it. Its one reader is the title rule of a glossary's long form, where it is what "a phrase alone" means (`interpreter.md` §3.4).

**Error nodes.** Three error-node shapes are produced, depending on what failed.

**Grammar error node.** When the finder found a construct's closer but the Peggy grammar rejects its interior, the node is an `enscribeTagError` with no `enscribeTag` fields populated, so the shape is sparse:

```
{
  type: "enscribeTagError",
  source: "<cite @k, p. 42,>",  // the raw span as the finder extracted it
  error: "...",                 // the Peggy parse-error message
  position: { ... }             // standard mdast position (added automatically)
}
```

**Unclosed short-form error node.** When the finder recognizes a short-form opener — a named tag's `|`, a sigil (`<#`, `<$`, `` <` `` etc.), the footnote sigil `<^` — and reaches the end of its input without the closer, it commits the span from the opener to that end as a token (rather than falling through to remark's tokenizer, which can produce runaway fenced-code-block parsing for backtick sigils). It marks the token as unclosed, so `from-markdown.js` makes the error without running the grammar, which could only fail on it:

```
{
  type: "enscribeTagError",
  source: "<b | …",       // the whole span, opener and content: an error writes back as typed
  form: "short",
  content: " …",          // what followed the opener: the always-render recovery reads it as flow
  contentPlaces: [{ at: 0, line, column, offset }, …],  // where `content` stands in the document
  error: "tag has no closing `>`",         // a sigil names its own closer: "sigil has no closing `$$>`"
  position: { ... }
}
```

Multi-line sigil tags themselves parse cleanly: a sigil opener with a matching closer is handled across line endings in both flow and text positions (`<# heading\n   spans lines #>`, `<$$\n...\n$$>`, etc.). The error arises only when no closer is found at all. The recovery (`plugins/recover-unclosed-tags.js`) then splits it into the flagged opener — its marker shows the opener alone — and the content read again as document flow after it, so the error covers only the unterminated opener (#562).

One unclosed tag is not flagged: the long form of a tag that sits in a line of text, opened alone on its line with something written after its name (§"Long-form tags", "A long form whose closer starts a later line"). Its arguments say what it means, so it is the tag with no content, as it is in a line of text, where `<cite @key>` and `<a https://example.org>` are written with no closer on purpose. The recovery puts that tag in the marker's place, with the arguments it was written with, and reads the rest again as it reads it after a flag (#596). Such an opener with nothing after its name (`<note>`, `<b>`) is unfinished, and is flagged like any unclosed tag.

**Long-form error node.** When the micromark finder recognizes a long-form opener but reaches end-of-document without finding the matching `</tagname>` closer, the long-form node has already had its opener parsed (so its `enscribeTag` fields are populated) before the missing closer is detected. The node's `type` is flipped from `enscribeTag` to `enscribeTagError` and an `error` field is added, but the rest of the node's fields are retained:

```
{
  type: "enscribeTagError",
  form: "long",
  tagname: "csv",
  positional: [],
  booleans: {},
  kwargs: {},
  id: null,
  classes: [],
  content: "...",          // the verbatim content captured before EOF
  isOpaqueContent: true,   // or false, per the tag's content handler
  contentHandler: "csv",   // the resolved handler for the opener's tag name
  error: "long-form tag has no closing tag",
  contentPlaces: [{ at: 0, line, column, offset }, …],  // where `content` stands in the document (#562, #524)
  position: { ... }
}
```

There is no `source` field on the long-form error node — the long-form path does not go through the catch block that sets it. Downstream consumers should branch on `form` (`"long"` or `"short"`, an unclosed tag) and on `tagname` versus `source` when they need to read shape-specific fields.

## Worked examples

The examples below are paired with their parsed structure. The structure is shown as the relevant fields of the produced node. Fields not shown are at their default (empty array, empty object, or null).

### Example 1: Simple inline tag with positional and content

```
<a https://google.com | Google>
```

```
{
  tagname: "a",
  positional: ["https://google.com"],
  content: ["Google"]
}
```

### Example 2: Tag with no content

```
<cite @jones2001>
```

```
{
  tagname: "cite",
  atRefs: ["jones2001"],
  positional: []
}
```

### Example 3: Bracketed list as atref keys

```
<cite [@smith2017, @jones2023]>
```

```
{
  tagname: "cite",
  atRefs: [],
  positional: [["@smith2017", "@jones2023"]]
}
```

Note: `@` is preserved in bracketed-list items — the grammar parses `[@smith2017, @jones2023]`
as a bracketed list (each item is a string including the `@`). It is stripped from
free-standing atref attributes only (`<cite @smith2017>` → `atRefs: ["smith2017"]`).
The cite resolver handles both forms.

### Example 4: Mixed attributes

```
<figure src=elephant.jpg #adult-elephant align=right +wrap | An elephant.>
```

```
{
  tagname: "figure",
  id: "adult-elephant",
  kwargs: { src: "elephant.jpg", align: "right" },
  booleans: { wrap: true },
  content: ["An elephant."]
}
```

### Example 5: Multiple classes

```
<div .container .featured .dark-mode | Hello>
```

```
{
  tagname: "div",
  classes: ["container", "featured", "dark-mode"],
  content: ["Hello"]
}
```

### Example 6: Quoted keyword value

```
<figure caption="An adult African elephant, photographed in Tanzania.">
```

```
{
  tagname: "figure",
  kwargs: { caption: "An adult African elephant, photographed in Tanzania." }
}
```

### Example 7: Multi-line attributes

```
<figure
    src=elephant.jpg
    #adult-elephant
    align=right
    +wrap
    | An adult elephant.>
```

```
{
  tagname: "figure",
  id: "adult-elephant",
  kwargs: { src: "elephant.jpg", align: "right" },
  booleans: { wrap: true },
  content: ["An adult elephant."]
}
```

### Example 8: Nested tag in content

```
<figure src=elephant.jpg | An <em | adult> elephant.>
```

```
{
  tagname: "figure",
  kwargs: { src: "elephant.jpg" },
  content: [
    "An ",
    { tagname: "em", content: ["adult"] },
    " elephant."
  ]
}
```

### Example 9: Sigil tag (heading)

```
<# Introduction #>
```

```
{
  tagname: "#",
  isOpaqueContent: false,
  contentHandler: "default",
  content: " Introduction "
}
```

(Note: hash sigils are prose-bearing — `contentHandler: "default"`, `isOpaqueContent: false`. Their content is recursively parsed. Math and code sigils are opaque — `contentHandler: "math"` / `"code"`, `isOpaqueContent: true`. The body between opener and mirrored closer is the raw content string; no `|` separator is used for sigil tags. See the Resolved Decisions section for the settled rule.)

### Example 10: Sigil tag with id

```
<# #intro | Introduction #>
```

```
{
  tagname: "#",
  id: "intro",
  isOpaqueContent: false,
  contentHandler: "default",
  content: " Introduction "
}
```

### Example 11: Inline math

```
<$ \frac{1}{\sqrt{2}} $>
```

```
{
  tagname: "$",
  isOpaqueContent: true,
  content: " \\frac{1}{\\sqrt{2}} "
}
```

### Example 12: Display math

```
<$$ \int_0^1 x^2 \, dx $$>
```

```
{
  tagname: "$$",
  isOpaqueContent: true,
  content: " \\int_0^1 x^2 \\, dx "
}
```

### Example 13: Inline code

```
<` const x = 1 `>
```

```
{
  tagname: "`",
  isOpaqueContent: true,
  content: "const x = 1"
}
```

With its language right after the back-tick:

```
<`js | const x = 1 `>
```

```
{
  tagname: "`",
  positional: ["js"],
  isOpaqueContent: true,
  content: "const x = 1"
}
```

### Example 14: Long-form DSL tag (CSV)

```
<csv>
A, B, C
1, 2, 3
4, 5, 6
</csv>
```

```
{
  tagname: "csv",
  isOpaqueContent: true,
  content: "\nA, B, C\n1, 2, 3\n4, 5, 6\n"
}
```

### Example 15: Qualifying-tag pattern (table with CSV)

```
<table csv>
A, B, C
1, 2, 3
</table>
```

```
{
  tagname: "table",
  positional: ["csv"],
  isOpaqueContent: true,
  content: "\nA, B, C\n1, 2, 3\n"
}
```

(The parser knows `table` with `csv` as first positional is opaque-content. The DSL registry handles this dispatch.)

### Example 16: Long-form theorem environment

```
<theorem>
For every prime $p$, there are infinitely many primes congruent to $1 \pmod{p}$.
</theorem>
```

```
{
  tagname: "theorem",
  isOpaqueContent: true,
  content: "\nFor every prime $p$, there are infinitely many primes congruent to $1 \\pmod{p}$.\n"
}
```

### Example 17: Long-form matrix

```
<matrix>
1 & 0 \\
0 & 1
</matrix>
```

```
{
  tagname: "matrix",
  isOpaqueContent: true,
  content: "\n1 & 0 \\\\\n0 & 1\n"
}
```

(The gate then reads it as the shorthand it is: `<display-math matrix>`.)

### Example 18: Cite with flags

```
<cite [@perez1975, @Noori1992] +link +preview>
```

```
{
  tagname: "cite",
  atRefs: [],
  positional: [["@perez1975", "@Noori1992"]],
  booleans: { link: true, preview: true }
}
```

### Example 19: Reference with flags

```
<xref @fig:body-cross-section +link +preview +title>
```

```
{
  tagname: "xref",
  id: null,
  atRefs: ["fig:body-cross-section"],
  booleans: { link: true, preview: true, title: true }
}
```

### Example 20: List with the ordered positional and item markers

```
<list ordered>
<li> First item
<li> Second item
<li> Third item
</list>
```

```
{
  tagname: "list",
  positional: ["ordered"],
  content: [ /* parsed children: the <li> marker nodes and the flow that follows each */ ]
}
```

(Items are **bare markers** — `<li>` here, or the `<->` / `<*>` sigils, or `-` / `*` in markdown. An item's content is the flow that follows its marker, peer-closed by the next marker, a nested `<list>`, or `</list>`; there is no pipe and no per-item wrapper. The marker is only the marker: `First item` is read as a line of its own would be, so it is the item's first paragraph, which a line directly under it would continue. In the parser's output each marker is an empty `list-item` node (`content: ''`) followed by its item's blocks. The `ordered` positional selects `<ol>` (a bare `<list>` is `<ul>`). See `notes/specs/lists.md`.)

### Example 21: Anchor with positional URL and class

```
<a https://example.com .normal-link | Example>
```

```
{
  tagname: "a",
  positional: ["https://example.com"],
  classes: ["normal-link"],
  content: ["Example"]
}
```

### Example 22: Image with positional and dimensions

```
<img puppy.jpg width=240 height=240>
```

```
{
  tagname: "img",
  positional: ["puppy.jpg"],
  kwargs: { width: "240", height: "240" }
}
```

### Example 23: Note with positional placement and content

```
<note margin +preview .footnote | text of the note>
```

```
{
  tagname: "note",
  positional: ["margin"],
  booleans: { preview: true },
  classes: ["footnote"],
  content: ["text of the note"]
}
```

### Example 24: Empty tag with id and classes only

```
<div #spacer .clear .tall>
```

```
{
  tagname: "div",
  id: "spacer",
  classes: ["clear", "tall"]
}
```

### Example 25: Nested figure with caption

```
<figure src=elephant.jpg #elephant |
    An adult African elephant.
    <figure-caption | Photographed in Tanzania, 2019.>
>
```

```
{
  tagname: "figure",
  id: "elephant",
  kwargs: { src: "elephant.jpg" },
  content: [
    "\n    An adult African elephant.\n    ",
    {
      tagname: "figure-caption",
      content: ["Photographed in Tanzania, 2019."]
    },
    "\n"
  ]
}
```

## Resolved decisions

These were open questions that were settled during implementation.

- **Sigil tags without `|`: no attribute parsing; body type follows the sigil family.** When no `|` is present, the entire body between the opening sigil and the mirrored closer becomes the node's `content` and no attribute parsing occurs. Attributes on a heading or code sign always require `|`; a math sign takes none, and every `|` in it is the formula's (#482). Whether that body is opaque depends on the sigil family — math (`$`, `$$`) and code (`` ` ``, `` ``` ``) sigils carry opaque content (`isOpaqueContent: true`); hash sigils (`#`, `##`, `###`) carry prose-bearing content that is recursively parsed (`isOpaqueContent: false`). Examples: `<# Introduction #>` → `content: " Introduction "`, `isOpaqueContent: false`, content recursively parsed (no attributes). `<# #intro | Introduction #>` → `id: "intro"`, `content: " Introduction "`, same opacity rule. `<$ x + y $>` → `content: " x + y "`, `isOpaqueContent: true` (no attributes).

- **Unquoted keyword values: any character of a value may begin it** (#849, ruled 2026-12-18). After `=`, an unquoted value may begin with, and contain, `-`, `+` or `@` as literal data, as it may `#` and `.` (#291): `href=-notes.pdf`, `n=+5`, `data=@x`, `src=my-file.jpg`, `key=a+b`. The value begins straight after the `=` and ends at the first space; with spaces round the `=` (`title = x`) there is no setting. Until #849 a value beginning with `-`, `+` or `@` was not admitted: the `key=value` fell through and was misread as one positional (`<a href=-5>` → `href="href=-5"`), and on a tag that takes no positional it vanished (a figure's `src=-pic.png` lost its picture), with no message. A value still may not begin with `[` (a bracketed list), `=`, or a quote mark (a quoted value).

- **`[` terminates a value; `key=[…]` is not a bracketed-value form (by design).** `[` is a structural delimiter, so after `=` it ends the value — `<a href=[#x]>` does **not** bind `[#x]` to `href` (the value comes out empty: `href="href="`). A literal value containing `[` must be **quoted**: `href="[#x]"`. There is deliberately no `key=[…]` list-value syntax: multi-value attributes use comma/space-separated tokens (e.g. `<cite smith2024, jones2024>`), and the bracketed-list form `<cite [a, b]>` is a **positional**, not a keyword value. Closed by design (#303): bracket-as-list-value is a data-format idiom (YAML/TOML), not an attribute-syntax one, no use case drove it, and enscribe already has the comma/space multi-value convention — no grammar change.

- **Long-form restricted to DSL-registry tags.** *Superseded 2026-05-27 by the DSL/long-form parser bug fix (see "Three-form grammar; local disambiguation" above). The registry gate described here was removed: every named tag is long-form-eligible at the parser level, regardless of registry membership, and the registry no longer gates long-form admission — see "DSL registry purpose" below. The original (now-historical) decision read: long-form (`<name>...</name>`) is only valid for tags listed in the DSL registry; the parser checked the registry immediately after reading the tag name and fell through to short-form for non-registry names. This conflated long-form authoring with handler dispatch and is no longer how the parser works.*

- **Multi-word positionals: comma or space separated.** Multiple naked tokens in the attribute section each become separate entries in the `positional` array. Both spaces and commas (with optional surrounding whitespace) are valid separators. `<cite jones2001 smith2022>`, `<cite jones2001,smith2022>`, and `<cite jones2001, smith2022>` all produce `positional: ["jones2001", "smith2022"]`. Commas are never part of identifier values; they act purely as separators. The comma separator applies universally between all attribute types, not just positionals — `<fig #id, caption="...">` also works.

- **Positional tokens and id/keyword values use the permissive `identifier` rule.** Once a positional is detected (i.e., the token does not start with `#`, `.`, `+`, `-`, or `[`, and is not followed by `=`), reading continues until a structural delimiter (whitespace, `|`, `>`, `<`, `[`, `]`, `,`, `"`, `'`). The same character class applies to id values (after `#`) and unquoted keyword values (after `=`), except that an unquoted keyword value may *additionally* begin with `#` or `.` (e.g. `href=#section-2`, `href=.foo`) to match the quoted form, whereas id values and positionals may not (#291). This allows file paths (`puppy.jpg`), URLs with query strings (`https://example.com?q=value`), hyphenated identifiers (`my-file.jpg`), colon-prefixed ids (`fig:body-cross-section`), and numbers without quoting. The asymmetric `=` rule — excluded from `identifier_start`, allowed in `identifier_cont` — keeps keyword syntax (`key=value`) unambiguous while letting `=` appear freely inside identifier tokens. `src=my-photo.jpg` correctly parses as keyword `src` with value `my-photo.jpg`; `https://example.com?q=value` correctly parses as a single positional identifier.

- **`>` in content: rule B (tag-looking openers only).** The content scanner increments depth when it encounters `<` only if the immediately following character is an ASCII letter, a registered sigil character, or `/` (for `</closing>` tags). A `<` followed by anything else — space, digit, punctuation — is treated as literal and does **not** affect depth. This means `<figure | a < b>` works correctly (the `< ` does not increment depth, so the `>` closes the figure with content `a < b`). Bare `>` without a preceding tag-like `<` still closes the construct early — `<figure | 1 > 0>` gives content `1 ` — authors write `\>` (or `&gt;`) for a literal `>` in tag content. The whole content rule, with escapes, opaque spans and nested sigils, is stated under §"Closing rules — Short form".

- **Whitespace inside attribute brackets.** Allowed and ignored. Confirmed.

- **Attribute order.** Free, but if conflicting attributes are present (e.g., two `#id` attributes), the parser takes the last and may report a warning.

- **DSL registry purpose.** The registry is the handler-dispatch list for DSL tags (foreign-language tags interpreted by external processors). The default registry is listed above; users or downstream packages can extend it to add new DSL handlers. The registry does **not** gate parser-time long-form admission — every named tag is long-form-eligible at the parser level — so adding or removing a registry entry does not affect what authoring forms a tag supports; it only affects what handler the interpreter dispatches the tag's content to.

- **Tag name normalization.** The parser preserves case as written. Whether the interpreter normalizes is a downstream decision.

- **Content shape: homogeneous `Node[]` with text as a node type.** Named-tag content is always an array of child nodes after the recursive-content pass, never a bare string. Plain text in content becomes `{ type: 'text', value: '...' }`. This matches mdast and hast conventions and means downstream consumers (interpreter, JATS exporter, any future plugin) treat content uniformly without type-checking. (At the @enscribejs/enscribe/parser parser layer, `content` is still a raw string; the homogeneous array shape is produced by the recursive-content plugin, which runs in the interpreter pipeline.)

- **`|` in short-form content: subsequent `|` characters are literal.** The "exactly one `|` per construct" rule means only the first `|` separates attributes from content. Any further `|` characters in the content section are stored as literal content; no escaping is needed. Example: `<aside | first | second>` produces `content: " first | second"`. A sign whose body is all content has no separating `|`: in a math sign, and in an inline code sign with a space after its back-tick, every `|` is literal (§"Short form").

## Open questions

Remaining open questions flagged for resolution as implementation proceeds.

- **Registered sigil characters in `identifier_start` position.** `$` and `` ` `` are registered sigil characters but are not currently excluded from `identifier_start` (the exclusion list covers `#` and `.` and `+`/`-` but not all registered sigils). This means `<figure $weird>` parses `$weird` as a positional. The behavior is consistent between spec and grammar; the design intent is unsettled. Revisit when identifier rules are next touched or when another sigil family is added.

- **No-`|` examples for `$` and `` ` `` sigils.** Examples 11–13 show only the `|` form for dollar and backtick sigils. The no-`|` form is supported and documented in prose; worked examples for it should be added to the Examples section when it is next touched.

(The earlier open question about `|` in short-form content — *"after the first `|` separator, subsequent `|` characters in content are treated as literal content"* — is settled and now appears as a Resolved Decision above.)

## Inline TeX shortcuts: `^{...}` and `_{...}`

Two short-form constructs sit alongside the tag shorthand, both for the common case of superscript and subscript in academic prose:

- `^{X}` is a superscript: `1^{st}`, `x^{2}`, `^{12}C`. The parser produces a `<sup>` element containing the brace contents (recursively parsed).
- `_{X}` is a subscript: `H_{2}O`, `x_{i}`. The parser produces a `<sub>` element containing the brace contents (recursively parsed).

**Braced form only.** Bare `^` or `_` not immediately followed by `{` is **ordinary literal text** — not a parse error. `snake_case`, `a^b`, URLs containing `^` or `_`, and similar everyday cases pass through untouched. Only `^{` and `_{` trigger a shortcut. This rule is the difference between a useful shortcut and an authoring hazard.

**Edge cases.** `^{}` (empty braces) and `^{abc` (unmatched opener with no closer) are parse errors — the syntax is well-defined only when the braces are matched and non-empty.

**Escapes.** `\^` and `\_` produce literal `^` and `_` (suppressing the shortcut even before a `{`); `\{` and `\}` produce literal braces. The four characters are in the enscribe-significant escape class, and each escape is read once, by the parse that reads the text as prose (see `escape-rules-spec.md`).

**One reading, where prose is read** (#799). A shortcut is read where the words around it are read as prose: in a paragraph by the parser's own tokenizer, and in a tag's pipe content or a heading sign's title by the same tokenizer, when that content is read as prose (the recursive-content pass, `recursive-content-spec.md`). The grammar keeps a shortcut there as typed, as it keeps an escape (#482, Q4), so the words on both sides of it are read together: `<note | see <i>H_{2}O</i>>` holds its italic, as `<note>see <i>H_{2}O</i></note>` does. The same shortcut works whether the author writes `<aside | H_{2}O>`, `<# H_{2}O #>` or `H_{2}O` in a bare paragraph. A `>` still ends a tag's pipe content inside an open `^{` (§"Closing rules — Short form"), and a sign's closer ends its title there; what is left open is an unterminated shortcut where the prose is read.

**One line.** A shortcut's braces close on the line they open, in a paragraph as in a tag's content or a sign's title: one whose `}` is on a later line is an unterminated shortcut (`syntax.js`, the shortcut tokenizer). Until #799 the grammar read a shortcut in pipe content across a line break; it is now read by the one rule.

## Coexistence with raw HTML

Enscribe's text-position (inline) tokenizers — for both named tags and sigil tags — run before remark-parse's built-in HTML inline tokenizer. This means `<tagname ...>` and `<$...$>`, `` <`...`> ``, `<#...#>` constructs appearing inside paragraphs are consumed by enscribe, not treated as raw HTML.

**What works:** Most common HTML inline tags happen to round-trip correctly. `<em | text>`, `<strong | text>`, `<a href="url" | link>` all parse correctly with enscribe syntax. For HTML-style `<a href="url">link</a>`, enscribe parses `<a href="url">` as an enscribe tag with no content (kwarg `href`, no `|`), and `link</a>` becomes trailing text including a raw closing tag. This is imperfect but usually harmless if authors use enscribe idioms.

**What doesn't work:**

- **Bare HTML boolean attributes.** `<input type="checkbox" disabled>` — enscribe parses `disabled` as a positional, not as a boolean attribute flag. Use `+disabled` for enscribe boolean flags instead.
- **Self-closing syntax.** `<br />`, `<img src="x" />` — the trailing `/>` is recognized as a self-closing marker. The parser emits a `selfClosing: true` flag on the AST node. The content field is `null`; no pipe content is allowed in self-closing form. Self-closing is valid for any named tag. Example: `<library src="refs.bib" />` → `{ tagname: 'library', selfClosing: true, kwargs: { src: 'refs.bib' } }`. The slash must be the last character before `>`, but for spaces or tabs on the same line (`<br / >`, #482), with no pipe. Technically, `<br/>` (no space before `/`) is also valid. The lookahead that recognizes self-closing is precise: a bare `/` positional is still accepted when it is not in the `/ >` position — e.g., `<tag /path>` parses `positional: ['/path']` without `selfClosing: true`.
- **Closing tags as standalone constructs.** `</em>` starts with `</`. The enscribe tokenizer rejects this (requires an alpha char after `<`, not `/`), so the built-in HTML tokenizer handles it, producing a raw `html` node. What that node becomes is decided by the interpreter (next paragraph): a closing tag for a vocabulary element (`</em>`) passes through; a closing tag for a non-vocabulary tag (`</glurp>`) is escaped to literal text.

**Interpreter-level resolution of raw HTML.** The notes above describe what the
*parser* claims; the *interpreter* then decides what each author-written raw
`html` node becomes (the `html` handler in `interpret-plugin.js`; see
`interpreter.md` §4.1). A tag **in the vocabulary** passes through as HTML; a
**non-vocabulary** tag (`<div>`, `<glurp>`, a stray `</glurp>`) is **escaped to
literal text** — there is no HTML passthrough for tags enscribe does not
recognize; and an **HTML comment** (`<!-- … -->`) is **stripped** from the
output entirely. An unrecognized opening tag that enscribe *did* tokenize
(e.g. `<glurp>`) is likewise escaped to literal text by the unknown-tag
fallback, rather than rendering an error or a placeholder span.

**Guidance for authors:** Use enscribe shorthand for semantic markup. Because
non-vocabulary tags now display literally rather than passing through, an
author who types unsupported raw HTML simply sees it as text; raw HTML for a
*vocabulary* element still works.

## Markdown links and images are not read

Enscribe does not read Markdown's link syntax, in any register. A bracket link
`[text](url)`, an image `![alt](url)`, a reference link `[text][label]` and a
definition line `[label]: url` are ordinary text: their characters show as
typed, and what stands in them is read as any text is. Emphasis in them is
emphasis, an address in them is a link (`idioms.md`, "An address in text is a
link"), and a `<` in them starts a tag (ruled 2026-12-08). The link form is the
`<a>` tag, whose target is its first positional argument —
`<a https://example.com | text>` — or the `href=` kwarg; images are `<fig>` /
`<figure>`. The reader's constructs for this syntax (micromark's
`labelStartLink`, `labelStartImage`, `labelEnd` and `definition`) are switched
off, so a bracket never changes how the text around it is read: an address
inside `[…]` is a link like an address anywhere. (GFM footnotes, `[^1]` and
`[^1]: body`, are read, and the gate prints them as typed: `idioms.md`.)

## What this enables

The parser has a clear target: a micromark extension recognizes the syntax above and produces the structured nodes described; a remark plugin wraps it and emits mdast nodes. The interpreter consumes those nodes against a per-tag vocabulary schema, turning generic `enscribeTag` nodes into specific HTML. New tags are added by registering vocabulary entries, never by modifying the parser.
