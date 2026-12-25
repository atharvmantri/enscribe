# Escape rules

Enscribe uses `\` as the escape character for syntactically-significant characters. The user-facing rule is uniform: in prose content, `\X` produces literal `X` if `X` is a syntactically-significant character. The implementation cooperates with downstream parsers (remark, etc.) so authors do not have to think about which layer owns which character.

## The user-facing rule

In prose content, write `\X` to produce a literal `X` for any character `X` that has syntactic meaning. Significant characters include:

- **Enscribe constructs in content positions:** `<`, `|`, `\`, `^`, `_`, `{`, `}`
- **Markdown idioms enscribe accepts:** `*`, `_` (emphasis), `` ` `` (code spans), `#` (heading at start of line), `$` (math when bounded by `$...$`)
- **An address in text** (a link, `idioms.md`): the character that makes it an address, which is the `:` of `://`, the `.` after `www`, or the `@` of an email address. `https\://example.org`, `www\.example.org` and `jg\@gombe.example` are words. (A backslash before a letter is not an escape: `\https://example.org` prints the backslash, and the address is a link.)

The escape character itself is escaped as `\\`. The four additional content-position characters `^`, `_`, `{`, `}` are escapable so that `\^` and `\_` suppress the inline TeX shortcut interpretation (`^{...}` for superscript and `_{...}` for subscript — see `notes/specs/shorthand-syntax.md` §"Inline TeX shortcuts") even before a `{`, and `\{` and `\}` produce literal braces inside content. Each is read once, by the parse that reads the text as prose (§"How enscribe and remark cooperate").

**Sigil characters (`#`, `$`, `` ` ``, `^`) are syntactically meaningful only at sigil-tag opening positions (`<#`, `<$`, `` <` ``, `<^` — #416), not in prose content.** In prose, `\#`, `\$`, `` \` `` are markdown pass-through sequences, not enscribe escapes — they pass through to remark, which processes them as CommonMark escapes. (`\^` differs only in what it protects: the `^` character's prose meaning is the inline TeX sup shortcut, which Enscribe's own tokenizer reads, so `\^` is what suppresses it — see the content-position characters above. It is read the same way as every other escape: once, by the prose parse.)

**`\<` and `\>` both print a bracket, in prose and in tag content** (ruled 2026-12-08 for `\<`, 2026-12-11 for `\>`, #482). Inside tag content an escaped bracket never opens, closes or balances a tag: the tag finder reads a backslash and the character after it as one unit (`shorthand-syntax.md`, "Closing rules — Short form"). `&gt;` and `&lt;` also still read. (The serializer writes `&lt;` and `&gt;` in tag content today; `text-escaping`, #479, replaces them with `\<` and `\>` once this rule is on `main`.)

The principle: any character that has syntactic meaning in some position can be escaped to produce its literal value. Authors who know enscribe's syntactic surface automatically know what to escape. There are no per-character special rules.

## Where escape rules apply

Enscribe content is one of two types:

- **Prose** is parsed as enscribe source with markdown idioms. Escape rules apply.
- **Opaque** is preserved verbatim with no parser interpretation; embedded languages handle their own conventions. Escape rules do not apply.

The construct determines which type applies:

| Region | Type | Escape behavior |
|--------|------|-----------------|
| Prose outside any construct | Prose | Escape rules apply (via remark/CommonMark) |
| Named-tag content (after `\|`) | Prose | Escape rules apply |
| Hash sigil-tag content (`<#...#>`) | Prose | Escape rules apply |
| Footnote sigil content (`<^ ...>`) | Prose | Escape rules apply (desugars to `<note \| …>` pipe content, #416) |
| Math sigil content (`<$...$>`, `<$$...$$>`) | Opaque | No escape processing |
| Code sigil content (`` <`...`> ``, `` <```...```> ``) | Opaque | No escape processing |
| DSL-tag content (`<csv>...</csv>`, `<math>...</math>`, etc.) | Opaque | No escape processing |
| Attribute section of named tag (before `\|`) | Prose-like | Escape rules apply (see "Escapes in attributes" below) |

**The content of a raw-text tag is kept as typed, in every form** (ruled 2026-12-11, #482 Q6; built with #488). A backslash in it is a backslash: `<code | C:\\dir>` shows two, as `<code>C:\\dir</code>` does, and `<inline-math | \frac{1}{2}>` is the mathematics it looks like. What the embedded language sees is what stands between the delimiters. One difference between the forms is left, and it is about where the tag ends: the pipe form ends at the first `>` that is not escaped and not inside an opaque span, a nested sigil, or the long form of a tag that keeps its words as written, closed on its own line (#812) (`shorthand-syntax.md`, "Closing rules — Short form"), and a `\>` that does not end it keeps its backslash in the content. Content that holds a bare `>` goes in the long form or in the tag's sigil (`shorthand-syntax.md`, "Opaque content with a bare `>` must use the long form"). A `minipage` is not raw text: its content is Enscribe source, read as prose in its own run, so its escapes are read there, once, as in any prose tag.

The rule is: if a region is parsed as prose by enscribe, escape rules apply. If a region is preserved verbatim for an embedded language, escape rules do not apply — the embedded language has its own conventions.

**Prose outside named-tag constructs** is handled entirely by remark (CommonMark). Enscribe adds no special escape processing there — remark already handles `\<`, `\>`, `\|`, `\*`, `\\`, and all other CommonMark escapes. The escape rules described in this document also apply to tag content: named-tag content and hash sigil-tag content. There the grammar finds the escapes (each `\X` is one unit of the tag's extent, and an `X` that is not punctuation is flagged), and the escape itself is read once, by the parse that reads the content as prose (§"How enscribe and remark cooperate").

## Opaque inline spans within prose content

Within **named-tag content** and a **heading sign's body** (`<# … #>`; #796) — prose that the Peggy grammar processes — two inline span forms are themselves opaque, even though the text around them is prose:

- **Inline and display math:** `$…$`, `$$…$$`
- **Inline code spans:** `` `…` ``, `` ``…`` ``

These spans embed notation that carries its own backslash conventions: LaTeX commands (`\in`, `\mathbb{R}`, `\sqrt`) and filesystem paths (`C:\new\folder`). Their interior is preserved verbatim — escape rules do not apply inside them — and the intact string is handed to remark-math / CommonMark downstream, which own the final rendering. This mirrors the always-opaque sigil forms (`<$…$>`, `` <`…`> ``) and the block form, so the same expression authored as a sigil tag, as a block tag, or inside pipe-form content renders identically. It is also why the code-span path example in "Unknown escape (in named-tag content)" below works: a bare `C:\new\folder` is an unknown-escape error, but `` `C:\new\folder` `` is opaque and its backslashes survive.

The opening delimiter must be balanced by a closing delimiter before the content's terminating `>`. An unbalanced delimiter is treated as a literal character — a lone `$` used as currency stays literal, and `$5 … $10` round-trips unchanged. To force a literal delimiter where a span would otherwise open, escape it: `\$` and `` \` `` pass through to remark as markdown literals and no span opens.

A `^{…}` / `_{…}` shortcut is no exception: the grammar keeps it as typed (#799), so a span inside its braces is read whole, as anywhere in the content.

A heading sign's body was excluded until #796, and a span holding a backslash there was read as escapes (`<# The $\alpha$ test #>` showed an unknown-escape error). It is now read by the named-tag content rule with the sign's closer (`shorthand-syntax.md`, "Closing rules — Short form"): spans and nested math or code signs are read whole, and a `>` outside them is a character of the title.

### How opaque-span recognition works

Recognition is a scan inside the named-tag content rule, not a separate pass. The order and the rules:

- **Backslash escapes are tried first.** The escape alternatives sit ahead of opaque-span recognition in the content rule, so `\$` and `` \` `` are consumed as markdown pass-through *before* any span can open — a literal currency `$` or backtick is always authorable.
- **Longest delimiter first:** `$$…$$` is tried before `$…$`, and `` ``…`` `` before `` `…` ``.
- **The interior matches any character except `>`**, up to the matching closing delimiter. So `{`, `}`, and line endings are allowed inside (needed for `\mathbb{Y}` and multi-line math), but a span can never swallow the named-tag closer `>`.
- **The matched span is emitted verbatim** — the exact source text, so escape processing never runs inside it and backslash sequences survive.
- **An unbalanced delimiter fails the rule.** If no closing delimiter appears before the content's terminating `>`, the opening character falls through to the regular-character rule and stays literal — which is why `$5 … $10` round-trips and a lone currency `$` is fine.

A span with no backslash emits a string byte-identical to what plain prose characters would produce; the only behavioral effect is that backslash-bearing spans are preserved rather than escape-processed.

## Strict mode

`\X` where `X` is not a recognized special character is an error. The parser produces an `enscribeParseError` node (subtype `unknown-escape-sequence`; the node shape is defined canonically in `notes/specs/recursive-content-spec.md` §"The `enscribeParseError` node shape") and continues. The error renders as visible warning text in the output document, making the mistake unmissable.

This is deliberate. Silent dropping of `\` would mask author mistakes; permissive interpretation (`\x` → `x`) would forgive errors but also confuse users who expect their escapes to mean something. Strict mode catches both intentional escapes (correct usage) and accidents (visible feedback).

A backslash just before the tag's `>` escapes it (`\>` is a literal `>`, #482), so it does not end the tag there: the tag runs on to its next unescaped `>`, or, if there is none, to the end of the document, like any unclosed tag (`DESIGN.md`, "unclosed tags terminate at EOF"). A backslash with nothing after it is the same error as an unknown escape: `unknown escape sequence: \`.

The precise rule: `\X` in tag content is processed as follows, in order:
1. If `X` is ASCII punctuation (CommonMark's escapable set, which includes the enscribe-significant `<`, `>`, `|`, `\`, `^`, `_`, `{`, `}`), `\X` is one unit: `X` does not open, close or balance anything. The grammar keeps `\X` as written, and the parse that reads the content as prose reads it once, giving literal `X` (#482, Q4).
2. Otherwise, enscribe emits an `enscribeParseError` node.

The content of a raw-text tag (`<code | …>`, `<table md | …>`) has no escapes in it and makes no such node (§"Where escape rules apply").

"ASCII punctuation" here is the CommonMark definition: characters in the ranges `!`–`/`, `:`–`@`, `[`–`` ` ``, `{`–`~`.

### Significance is region-dependent

Which characters are escape-significant — and what an escape produces — is decided by the grammar rule that processes the region, not by one global table:

- **Named-tag content:** the rule just above. Every ASCII punctuation escape, `\<` and `\>` included, is one unit for the tag's extent and is read once, by the prose parse of the content; anything else is an `enscribeParseError`.
- **Super/subscript interiors** (`^{…}` / `_{…}`): kept as typed by the grammar, as part of the content around them (#799); the prose reading of the content reads the shortcut and its interior, once.
- **Bracketed list items:** exactly one grammar-level escape, `\,`, producing a literal comma that does not split items.
- **Quoted attribute values:** a backslash escapes the value's own quote mark and a backslash, and nothing else ("Escapes in attributes"; #573).
- **Opaque bodies** (math / code sigils, DSL-tag content): stored verbatim — no escape processing, the escape rules do not apply.

Sigil characters (`#`, `$`, `` ` ``) are significant only at sigil-*opening* positions (`<#`, `<$`, `` <` ``); in prose they are markdown pass-through, handled by remark.

## How enscribe and remark cooperate

The user-facing rule says "escape any syntactically-significant character." The implementation respects the layer boundary between enscribe and remark.

**In prose outside any construct:** Remark (CommonMark) handles all escapes. Any `\X` where `X` is ASCII punctuation produces literal `X`. Enscribe adds no processing here.

**Inside named-tag content and hash sigil-tag content**, when the parser encounters `\X`:

- The tag finder and the grammar read `\X` as one unit, so an escaped `<`, `>` or `|` never opens, closes or balances a tag, and an escaped `$` or backtick opens no span.
- If `X` is ASCII punctuation, the grammar keeps `\X` as written. The content is then parsed as prose (the recursive-content pass), and that parse — remark with Enscribe's extension — reads the escape once: `\<` gives `<`, `\^{2}` gives `^{2}` and no superscript, `\\` gives one backslash.
- If `X` is not punctuation, enscribe emits an `enscribeParseError` node.

The user does not need to know which layer owns which character. They escape; the escape is read once, by the parse that reads the text as prose; the right thing happens.

An escape is never read twice. Before #482 (Q4, #553) the grammar removed the backslash from `\<`, `\|`, `\\`, `\^`, `\_`, `\{` and `\}` and the prose parse then read the bare character again, so `x\^{2}` in tag content became a superscript and `a\\*b*` lost its backslash.

## Escapes in attributes

**Quoted attribute values** (a setting's value, or an item of a bracketed list) are written in `"…"` or `'…'`. Inside a quoted value, a backslash before the value's own quote mark or before another backslash stands for that character; every other backslash is kept as typed (#573, ruled 2026-12-11 and 2026-12-13). So:

- inside `"…"` the escapes are `\"` and `\\`, and inside `'…'` they are `\'` and `\\`; nothing else is one;
- a value that holds both quote marks is written with one of them escaped: `<figure caption="Smith's \"big\" run">`;
- a Windows path (`"C:\path\to\file.png"`) and a TeX command (`"$\alpha$"`, and `\'e` inside double quotes) are kept as typed; TeX's `\\` is not: it is one backslash, and is written `\\\\`;
- `\\` is one backslash, so a value that ends in a backslash is written `"C:\dir\\"`. Written `"C:\dir\"`, the last two characters are a quote mark, and the value does not close.

A quoted value is read on one line: a value left open stops at the end of its line, and the tag is not read as a tag. The parse records where each character of the value stands in the file (`recursive-content-spec.md`, "Where a node stands"): an escaped character stands where the file has it, after its backslash. A line break in a value has no spelling. Pandoc and Quarto read one in a value as a space, so the gate (`normalize-to-canonical`) reads one as a space wherever a tree meets it, an imported tree's included, and the run says so once for each value, in one line naming the tag and the setting (`normalize-to-canonical:line-break-in-value`). Where the gate's messages do not yet reach the run, on `lift` and `lower` and in a cell of a data table, the value is still read as a space, unsaid (`delivery-modes.md`). The page an import shows and the file it saves then agree (`lift-lower-round-trip.md`, the read-back law). Text written before the gate, a table's cell that an importer writes as source, has its line break written as a space by the writer, unsaid, as a marker in a cell is (`delivery-modes.md`).

**Writing a value back** (the canonical writer). A value the grammar reads bare is written bare (a list's item only where it also reads bare as an item). Any other is quoted with `"`, or with `'` when it holds `"` and no `'`. Inside the quotes, that quote mark, and a backslash that stands before it, before another backslash or at the end, are written with a backslash before them; every other character as it is.

**An attribute that is content** (`caption=`, `title=`, `name=`; `recursive-content-spec.md`,
"Attributes that are content") passes two readings: the value's own (above), then the text's,
where a backslash before a sign of text keeps it a character (`\$`, `\*`). What an author
types, and what the page shows:

| Typed | The page shows |
|---|---|
| `caption="Costs $5 a cup"` | Costs $5 a cup (one `$` opens no mathematics) |
| `caption="From \$5 to \$6"` | From $5 to $6 (two need the backslash, as in text) |
| `caption="Rows $a \\\\ b$"` | the mathematics $a \\ b$ (TeX's `\\` is written `\\\\`, as in any quoted value) |
| `caption="The \"best\" cup"` or `caption='The "best" cup'` | The "best" cup |
| `caption="Smith's cup"` or `caption='Smith\'s cup'` | Smith's cup |
| `caption="a > b"` | a > b (inside quotes, a `>` ends no tag) |
| `caption="a \| b"` | a \| b (inside quotes, a bar parts nothing) |

The writer writes one back so that it reads back through both: its content as text, each sign of
text escaped, then that text as a quoted value. An imported caption of plain words that holds
`$5 to $6` or an asterisk is written `\$5 to \$6` and `\*`, and reads back as the same words.

**Bracketed list items** support one grammar-level escape: `\,` produces a literal `,` that does not act as a list item separator. This allows a single list item to contain a comma:

```
<cite [@smith2024\, jones2024]>
```

Produces one citation key `@smith2024, jones2024` (a single item with a comma in the middle). With `@` stripped by the cite resolver, the effective key is `smith2024, jones2024`.

**An unquoted item holds no space or line break at its edges.** `[ a , b ]` is the items `a` and `b`, and a list laid out over several lines is the same list:

```
<aside [a,
  b
] | …>
```

holds the items `a` and `b`, and nothing is said. Spaces inside an item are kept, as in `@smith2024, jones2024` above. A line break inside an item is a line break in a value, read as a space and said, as above. A quoted item keeps every character inside its quotes: `[" a ", b]` is the items ` a ` and `b`, and the writer quotes an item whose edges hold a space.

**The `@` prefix in attribute positions** is a grammar-level sigil (F1: `@key` is an AtRef attribute). To write a literal `@` in an attribute value (e.g., a Twitter handle), use a quoted value:

```
<a href=https://twitter.com/user caption="@user">
```

A bare `@user` in attribute position is always parsed as an AtRef, not a positional argument.

**An escaped pipe is never the separator.** In the arguments region, `\|` does not end the region: it is part of the word it stands in, kept as written, backslash included, like every other character of an unquoted value. An escaped backslash `\\` is one unit there too, so in `x\\|` the pipe is not escaped and separates. Only an unescaped `|` separates the arguments from the content. A sigil whose only pipes are escaped therefore has no arguments, and its whole body is its content: in `<# A title with a \| in it #>` the body is the title, and its `\|` is then an escape in hash-sigil content, read as `|`. A math sign has no arguments region at all, so no pipe in it separates: `<$ \|x\| $>` reaches KaTeX as `\|x\|`, and `<$ |x| $>` as `|x|`.

All other characters in attribute values are stored as-is. The interpreter and downstream processors see the stored strings.

## Examples

### Literal angle brackets in prose

```
The condition a \< b implies a \> 0.
```

Produces prose: `The condition a < b implies a > 0.`

### Literal pipe in named-tag content

```
<aside | The pipe character \| is the content separator.>
```

Produces an `<aside>` with content: `The pipe character | is the content separator.`

### Literal backslash

```
The escape character is \\.
```

Produces: `The escape character is \.`

### Markdown emphasis preservation (prose)

```
She wrote \*emphasis\* literally, not as italics.
```

In prose, remark (CommonMark) handles `\*` and produces literal `*` in the output.

Result: `She wrote *emphasis* literally, not as italics.`

### Markdown emphasis preservation (in named-tag content)

```
<aside | She wrote \*emphasis\* literally, not as italics.>
```

Enscribe passes `\*` through unchanged in the stored content string. Until recursive content parsing is implemented, the content contains the literal `\*`. After recursive parsing, remark will process `\*` → `*`.

### Mixing enscribe and markdown escapes (prose)

```
The tag \<aside\> contains \*emphasized\* text.
```

In prose, remark handles all of these. `\<`, `\>`, and `\*` all produce their literal characters via CommonMark escape processing.

Result: `The tag <aside> contains *emphasized* text.`

### Mixing enscribe and markdown escapes (in named-tag content)

```
<aside | The tag \<aside\> text.>
```

Both escaped brackets are one unit to the tag finder, so neither opens or closes a tag; the prose parse of the content reads each once. Result: the aside contains `The tag <aside> text.` (`&lt;` and `&gt;` read too.)

### Unknown escape (in named-tag content)

```
<aside | The path is C:\new\folder.>
```

`\n` and `\f` are not recognized special characters (neither enscribe-significant nor ASCII punctuation). The parser emits two `enscribeParseError` nodes for `\n` and `\f`. The output renders the errors visibly.

**Unknown escapes only produce error nodes inside named-tag content and hash sigil-tag content** — the regions the Peggy grammar processes. In prose outside constructs, remark applies CommonMark rules: `\n` → `\n` (backslash preserved, `n` literal), no error node.

For paths inside named-tag content, use a code span (opaque — no escape processing):

```
<aside | The path is `C:\new\folder`.>
```

### Opaque content unaffected

```
<math>
\frac{x}{y} = \alpha
</math>
```

Inside `<math>...</math>`, the content is opaque. `\frac` and `\alpha` are LaTeX commands, not enscribe escapes. The parser preserves them verbatim for KaTeX to process.

```
<csv>
name,price
"item with \"quotes\"",10
</csv>
```

Same here. Inside `<csv>`, the content is CSV source. The CSV parser handles its own quote-escaping conventions; enscribe does not interpret `\"`.

## Implementation note

Escapes are found in two places and read in one:

- **The tag finder** (`packages/enscribe/src/parser/syntax.js`) reads a backslash and the character after it as one unit while it scans a tag's content, so `\<` opens no nested tag, `\>` closes nothing, and `\$` opens no span. It shares this with the grammar's reading of the same content (`shorthand-syntax.md`, "Closing rules — Short form").
- **The grammar** (Peggy: `ContentItem`, which a heading sign's body reads too) recognises each `\X` as one unit, keeps it as written when `X` is ASCII punctuation, and emits `enscribeParseError` when it is not.
- **The prose parse of the content** (the recursive-content pass: remark with Enscribe's extension) reads each kept escape once, by CommonMark's rule.

A raw-text tag's pipe content has no prose parse afterwards, and is kept as typed: the grammar hands it over beside its reading of it (`typedContent`), and `from-markdown.js` takes it where the tag's content handler is not prose.

**Content model change.** Named-tag content and hash sigil-tag content have changed from a single opaque string to a `(string | enscribeParseError)[]` array. When there are no escape errors, `processContentItems()` collapses the array to a plain string (backward-compatible with existing code). When errors exist, the content is a mixed array with error nodes interleaved at the positions where the unknown escapes occurred.

The `isOpaqueContent` field describes the node's **relationship to its content**, not a pipeline stage. It is set at parse time to `contentHandler !== 'default'`: `true` for intentionally-opaque content (math / code sigils, DSL-tag bodies — content stays a verbatim string), `false` for prose-bearing content (which begins as a string or a `(string | enscribeParseError)[]` array and becomes a structured `Node[]` after the recursive-content pass). The canonical definition is in `notes/specs/recursive-content-spec.md` §"The `isOpaqueContent` flag".

Escape rules apply to:
- Named-tag content rules in `enscribe.peggy`: `ContentItem` (replaces `$ContentChar*`)
- Hash sigil-tag body rules: `HashSigilBodyItem1/2/3`, each `ContentItem` (or a `>` that closes nothing) up to the sign's closer (#796; they replaced `$SigilBody1/2/3`, and until #796 read the body character by character, by `HashSigilBodyChar1/2/3`)
- Bracketed list items: `EscapedListItem` (replaces `Identifier` inside `ListItem`)

Escape rules do not apply to:
- Dollar sigil bodies (`SigilBodyDollar1/2`): opaque, unchanged
- Backtick sigil bodies (`SigilBodyBt1/3`): opaque, unchanged
- DSL tag content: opaque, unchanged
- `QuotedStringValue`: `\"` (`\'` in single quotes) and `\\` are one character each; every other backslash is kept as typed ("Escapes in attributes"; #573)

## Writing text back

The rules above say how a written escape is read. `enscribe lift`, `enscribe lower` and `enscribe import --emd` go the other way: they write a text node so that every reader at its position reads it back as the same text. Prose is read by remark, with its CommonMark, GFM and math constructs and Enscribe's micromark extension. Tag content is read first by the tag finder and the grammar, which find its extent, and then by remark, which reads each escape once (see "How enscribe and remark cooperate").

What is escaped, and where the knowledge comes from:

| What is escaped | Where the knowledge comes from |
|---|---|
| A character that would form a Markdown construct at that position: emphasis, code, math, strikethrough, a character reference, an address (the `:`, `.` or `@` above); at the start of a line, a heading, list, quote, rule or fence marker; at the end of a heading, a closing `#` | The escape function of the Markdown writer (`mdast-util-to-markdown`, the engine of `remark-stringify`). It is configured with the writer extensions that the reader's own processor carries (remark-math's and remark-gfm's), and it is told which characters stand on either side of the text and whether the text starts a block. Tag content, an `<li>` line and a table cell each start a block, because each is parsed as a document. |
| A character that starts an Enscribe construct in text: `<`, `^`, `_` | The keys of the parser's construct table (`enscribeSyntax()` in `packages/enscribe/src/parser/syntax.js`), handed to the writer as characters to escape. |
| `\` | This document: the escape character is escaped as `\\`, in every region. |
| In tag content (pipe content, a title, the same-line long form `<b>…</b>`), `>` | Tag content ends at its `>` ("Closing rules" in `shorthand-syntax.md`), and an escaped `\>` is a literal bracket there (above), so every `>` is written `\>`. |
| In a sigil's title (`<## … ##>`), `\|` | The sigil form: the first `\|` of a sigil separates its attributes from its content (`shorthand-syntax.md`). |

The Markdown writer escapes conservatively in the middle of a line. It escapes every `*`, `_`, `` ` ``, `[`, `$` and `~`, whether or not that character would form anything there, so the source carries escapes a reader of it does not need (`snake\_case`; quieter escapes are #555). Every `$` is escaped, and `\$` is the spelling of money (ruled 2026-12-08). One rule holds in every strict mode. An escape a mode does not need still reads as the character, because character escapes are never switched off.

Tag content is written with the same escapes as prose, the spelling this document gives authors (`\_`, `\^`, `\\`, `\<`): an escape in tag content is read once, as in prose (above).

Pipe content can hold blocks: inside a paragraph, a note of two paragraphs, or of a paragraph and a list (#562; `shorthand-syntax.md`, "A tag holds its paragraph open"). Every block in it stands in tag content, a block nested in one of those blocks included, so a `>` in any of their texts is written `\>`; and each block's first text starts a line, because the content is parsed as a document. The serializer's block writers are told where the blocks they write stand, as its inline writer is; no character or rule is added for them. A code block is the one block whose text is not escaped: it is verbatim. It is written as its sign, whose closer is its own, so a code block holding a `>` stands in pipe content and a note in a paragraph holding one reads back. A raw-text tag written in its long form, as a math tag with settings is (below), does not: pipe content does not read a long form whole when it spans lines (`shorthand-syntax.md`, #812), so it is text written as it stands, and the tag around it is written in a form the reader reads back with it (#488, #624). A fence, which such a `>` would end there, is never written inside a tag's content (#480).

**Raw content is written between delimiters it does not hold** (#488, #641, #649). Code and mathematics are written verbatim, between an opening and a closing delimiter; if the content held the closing one, it would end there when the source is read again, and what followed would be read as something else. So the delimiters are chosen by the content:

- A code block's sign and long form write a line break after the opener wherever the text holds one, in a line as at block position: the reader drops that line break wherever the opener stands (`shorthand-syntax.md`, "Sigil-tag and DSL-tag verbatim content"), so the code stands on lines of its own and reads back as it was.
- A code block is written as a fence outside a tag's content only: there a `>` or a closing tag in its text ends nothing. `lower --markdown` writes it so as its idiom (`lift-lower-round-trip.md`); every target writes it so where neither the sign nor the long form holds the text (code that shows both ```` ```> ```` and a line `</code-block>`), if the document reads Markdown. The fence is one backtick longer than the longest run of backticks that starts a line of its text (after at most three spaces, as a closing fence may), and never shorter than three. A run of backticks inside a line ends nothing and is not counted. This is the rule of Pandoc's writer (measured with Pandoc 3.6.3).
- A raw-text tag that has a sigil (`<``` … ```>`, `<$ … $>`, `<$$ … $$>`, `` <` … `> ``) is written in its sigil when the sigil holds its content and its settings. A math sign takes no settings (`shorthand-syntax.md`; #482), so a math tag with a label, a class, a flag or an environment word is written in its long form. It does not where the content holds the sigil's closer (the sigil, then `>`), begins with the sigil's own character (beside the opener it makes another sigil: `` <``lead`> `` opens no `` <` ``), or is empty. With no attributes, its content follows the opener with no separator where the reader reads the sign so as that content and no attributes. Where the reader would take the words before a `|` of the content as the tag's attributes (`` <`python | x`> `` is code in the language `python`), an inline code sign's content is set off by a space at each side (`` <` a | b `> ``), since that sign takes settings only right after its back-tick and reads one space at each side as its own (`shorthand-syntax.md`, ruled 2026-12-24); a code block's sign is written with the separator, an empty attribute region (```` <``` | ````). The writer asks the grammar, whose rule for a sign's opener is stated once there; it does not look at the content for a `|`. So `` <`<note | … >`> `` is written as it reads.
- Otherwise it is written in its long form, whose content the parser reads raw (`shorthand-syntax.md`, "Sigil-tag and DSL-tag verbatim content"): `` <inline-code><`x`></inline-code> ``, `` <inline-code>`lead</inline-code> ``, and for a code block holding ```` ```> ````, `<code-block …>` … `</code-block>`. In a line the content follows the opener and the closer follows the content; at block position, content of several lines stands on lines of its own. Code that begins with a backtick has a shorter spelling that reads back, the sigil set off by a space (`` <` `lead `> ``); the long form is written all the same, so that every hard case has one rule (ruled 2026-12-16, #488). The sign is written only where the long form does not read back and it does: content that begins with the sigil's character and holds `</inline-code>` (`` <` `a</inline-code> `> ``).
- Which of these reads back where the tag stands is asked of the reader, not worked out here. **Content that none of them holds has no source form**: content that holds both the sigil's closer and the tag's own closing tag, but for a code block that a fence holds where it stands (above). A marker is written in its place, and the run says so and names the place (`delivery-modes.md`, "Commands that write source"). It is not written wrong.
- The tag **around** such a text is written so that the text stands in it (`lift-lower-round-trip.md`, "Pipe content or the long form").
- A document whose strict mode is `canonical` reads no sigils (`strict-mode.md`), so in it these tags are always written in the long form.
