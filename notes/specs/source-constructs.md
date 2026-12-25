# The source's constructs, and how they look

The editor colours the source by what each part of it is: a tag's name, its settings, Markdown's own marks, a tag's words, an error. A page colours an example of Enscribe source the same way (#17; "Enscribe's source on a page", below). Both take the parts from the parse, and their look from one stylesheet. This document says which parts there are, who records each, and how a theme gives each a look. It does not say how the editor draws them (`delivery-modes.md`, §"One control").

## The constructs

A construct is a kind of part of the source. Each has one name, used as the key of the theme and as the class the editor puts on the part (`enscribe-source-<name>`). The names match names that editors and highlighters share, so a theme for another editor is one small table.

| Construct | Example | Who records it | TextMate scope | tree-sitter capture | CodeMirror tag |
|---|---|---|---|---|---|
| `tag` | a whole tag, from its `<` to its `>` | the parse (the tag's place) | `meta.tag` | `@tag` (region) | `special(content)` |
| `bracket` | `<`, `>`, `</`, `/>` (and `/ >`, with spaces or tabs between, #482) | the grammar | `punctuation.definition.tag` | `@tag.delimiter` | `angleBracket` |
| `tag-name` | `fig` in `<fig …>` and in `</fig>` | the grammar | `entity.name.tag` | `@tag` | `tagName` |
| `sign` | `<#`, `#>`, `<$$`, `$$>`, `` <` ``, `<^`, `<->`, `<*>`, `<li>`, `^{`, `}` \| the grammar; the parse for a shortcut and an item marker \| `punctuation.definition.tag` \| `@punctuation.special` \| `processingInstruction` \|
| `id` | `#fig:cup` | the grammar | `entity.other.attribute-name.id` | `@label` | `labelName` |
| `class` | `.wide` | the grammar | `entity.other.attribute-name.class` | `@attribute` | `className` |
| `flag` | `-numbered`, `+download` | the grammar | `entity.other.attribute-name` | `@attribute` | `attributeName` |
| `setting-name` | `width` in `width=50%` | the grammar | `entity.other.attribute-name` | `@property` | `attributeName` |
| `setting-value` | `=50%`, `="A cup \| of tea"`: a setting's `=` and value; for a setting that is content, its `=` and its quotes | the grammar | `string` | `@string` | `attributeValue` |
| `reference-key` | `@fig:cup` | the grammar | `constant.other.reference` | `@label` | `labelName` |
| `format-word` | `csv` in `<table csv>`, `align` in `<math align>` | the grammar, the vocabulary deciding | `support.constant` | `@keyword` | `keyword` |
| `address` | `https://x.org` in `<a https://x.org \| …>` | the grammar, the vocabulary deciding | `markup.underline.link` | `@string.special.url` | `url` |
| `bar` | `\|`, and `\\|` in a table's cell | the grammar | `punctuation.separator` | `@punctuation.delimiter` | `separator` |
| `tag-words` | the words of `<aside \| …>` | the parse (the tag's record) | `meta.embedded` | (none) | `content` |
| `tag-code` | the code of `` <` … `> ``, `<code-block>…` | the parse, by the tag's content handler | `markup.raw` | `@markup.raw` | `monospace` |
| `tag-math` | the TeX of `<$ … $>` | the parse, by the tag's content handler | `markup.math` | `@markup.math` | `special(content)` |
| `tag-data` | the rows of `<table csv \| …>` | the parse, by the tag's content handler | `meta.embedded` | (none) | `content` |
| `tag-language` | the words of `<diagram mermaid \| …>` | the parse, by the tag's content handler | `meta.embedded.block` | (injection) | `content` |
| `md-mark` | `*`, `**`, `_`, `~~`, a heading's `#`, a list's `-`, a quotation's `>`, a table's bars and rule, a fence, `$`, backticks, a footnote's `[^` | micromark's token for it | `punctuation.definition` | `@punctuation.special` | `processingInstruction` |
| `md-heading` | a heading's words | the parse (the heading's place) | `markup.heading` | `@markup.heading` | `heading` |
| `md-emphasis` | `*words*` | the parse | `markup.italic` | `@markup.italic` | `emphasis` |
| `md-strong` | `**words**` | the parse | `markup.bold` | `@markup.strong` | `strong` |
| `md-strikethrough` | `~~words~~` | the parse | `markup.strikethrough` | `@markup.strikethrough` | `strikethrough` |
| `md-code` | `` `code` ``, a fenced block's code: its body, from its first line after the opening fence, where the parse records it (`contentPlaces`), to where its closing fence begins, or to its end when it has none yet. The words after the opening fence name the code's language and settings and are no code (#881); the body's line endings and blank lines are, so the editor's help that closes a tag stays out of all of it. A fence with no line after its opening has no code | the parse | `markup.inline.raw` | `@markup.raw` | `monospace` |
| `md-math` | `$x$`, `$$…$$` | the parse | `markup.math` | `@markup.math` | `special(content)` |
| `escape` | `\*`, `\<`; `\"` in a quoted value | micromark's token for its `\`; the grammar, for an escape in a setting's quoted value | `constant.character.escape` | `@string.escape` | `escape` |
| `comment` | `<!-- … -->` | the parse | `comment.block` | `@comment` | `comment` |
| `raw-html` | HTML that Enscribe passes through | the parse | `meta.embedded.html` | (injection) | `meta` |
| `error` | an unclosed tag's opening; a tag the grammar cannot read; an escape the grammar refuses | the parse | `invalid.illegal` | `@error` | `invalid` |
| `warning` | the name of a tag the vocabulary does not know | the vocabulary | `invalid.deprecated` | `@warning` | `invalid` |
| `shown-as-typed` | `[text](url)`, Markdown that Enscribe shows as typed | nothing yet (#817) | `invalid.deprecated` | `@warning` | `invalid` |

A construct can hold others. A tag holds its brackets, its name and its words; its words hold other tags. Where two meet on a character, the one inside wins: a `<` of a tag inside an aside's words is a bracket, not the aside's words.

## Who records them, and where the record is kept

**One record per node, made by the reader that knows each place.** A node keeps its constructs as a list, `constructs`, each entry `{ kind, start, end }`, where `start` and `end` are places like the node's `position`. Nothing reads the source a second time to find them.

- **The grammar records a tag's parts** when it reads the tag: its brackets, its name or sign, each argument (an id, a class, a flag, a setting's name, its `=` and value, and the value's words between its quotes, a reference key, a positional word), each escape in a quoted value (`\"`, `\\`: Enscribe reads that backslash as an escape, so it has the escape's look), its bar, and its closer. Each comes from Peggy's `location()`. `from-markdown.js` turns each into places in the file with the tag's record of where its text stands (`recordOf`), so an opening over several lines in a quotation is placed right. A long form's opening is read by the grammar too: where each of its later lines begins, after a quotation's `>` or a list item's indent, the finder notes on the line ending before it, since micromark knows it only when the line's first character comes. Its closer `</name>` is placed from its own token.
- **micromark records Markdown's marks.** It has a token for each: `emphasisSequence`, `strongSequence`, `strikethroughSequence`, `atxHeadingSequence`, `setextHeadingLineSequence`, `listItemMarker`, `blockQuoteMarker`, `tableCellDivider`, `tableDelimiterMarker`, `tableDelimiterFiller`, `codeFencedFenceSequence`, `codeTextSequence`, `mathTextSequence`, `mathFlowFenceSequence`, `thematicBreakSequence`, a footnote call's markers, and `escapeMarker` for an escape. `from-markdown.js` records each, when its token opens, on the node that is open then: the emphasis node for its `*`, the heading for its `#`, the list item for its marker, the paragraph or text around an escape, and a tag for a quotation's `>` on its later lines. A tag's own parts join the marks recorded on it; they do not replace them. (A token's opening is used, not its closing, because the tree builder handles the closing of some of them itself, a heading's `#` among them.)
- **The one mover moves them.** `placeIn` (`core/content-places.js`) moves a node's `constructs` as it moves its `position`, and the grammar counts a piece's constructs in the tag's words as it counts the piece's place (`recursive-content-spec.md`, "Where a node stands"). So a construct three tags deep stands in the file.

## The list the editor gets

**`sourceConstructs(tree)`** (an engine function) walks a tree that the reading stage made (`pipeline.md`, "Stages 1 and 2: the reading") and gives one list, `{ kind, from, to }`, where `from` and `to` are offsets in the file, in the order of the file. It gives:

- each node's recorded constructs;
- `tag` for each tag's whole place, and the words of each tag by its content handler (`tag-words`, `tag-code`, `tag-math`, `tag-data`, `tag-language`), from where its opening ends to where its closer begins. Where a tag's words are the author's own writing that a run of its own reads (a minipage's box, a `<table md>`'s rows, as the registry and the host's format table say), they are `tag-words`, and the walk reads them as that run does (the box as the render reads it, the rows as the gate reads them, with no indented code), places what it read in the file, and walks that too;
- Markdown's words by the node that holds them (`md-heading`, `md-emphasis`, …), `comment` and `raw-html` for an `html` node by what it holds. A fence or a `$$` with no closer yet holds code or mathematics to its node's end, the end of what holds it, as the page reads it;
- `error` for an error node's place, with the Markdown marks recorded on it, and `warning` for the name of a tag the vocabulary does not know;
- for a setting that is content (the vocabulary marks it `role: content`; `recursive-content-spec.md`, "Attributes that are content"): its `=` and its quotes as `setting-value`, the words between the quotes (the grammar's own part for them, placed as every part is, so the quotes are found as the file spells them: `=\"` inside another value, a quote before a table's `\|`) as `tag-words`, and the parts of what was read from them, walked as a tag's words are (a mark is a mark, a tag inside is a tag). What a tag whose body is kept as written carries beside its body (`parts`: a caption read from a setting, or the `<caption>` that opens a table written in HTML) is walked too;
- for a code box or a one-line code whose language is Enscribe ("Enscribe's source on a page"): its words are the author's own Enscribe, `tag-words`, and inside them stand the example's parts as the page has them: the one function that reads an example for the page (`readExampleConstructs`, the example read as a document of its own, with the reading's defaults) gives them, counted in the example, and the walk places each in the file by the box's record. So the editor shows an example inside such a box as the page will, whatever the strict mode of the document around it. A Markdown fence whose language is Enscribe is read the same way: its marks stay `md-mark`, and its code is not `md-code` but the example's parts, placed by the record the parse keeps of where the fence's lines stand (`contentPlaces`; `recursive-content-spec.md`, "Where a node stands"). A fence's language is the one the gate reads: its first line, read as the opener of the code sign, in any order (`fenceLanguage`), not Markdown's first word alone.

**The vocabulary decides three things.** Whether a positional word is a `format-word` or an `address` is the vocabulary's: each positional entry in `packages/ehtml/elements/*.md` says `kind: word` or `kind: address`. A positional word of a tag whose entry says neither is a `format-word`. A word the gate makes a flag is a `flag`: the gate says which, by its own rule on the tag as written (`isBareFlag`: the tag lists it as a flag under the name it is written with, and a link's first word never is one). Whether a tag is known, the walk asks one function (`isKnownTag`): a tag is known if the vocabulary has it, or if a step reads it before the vocabulary is asked. It asks by the name the gate gives the tag in this kind of document (`canonicalTagnameIn`): a book part's name, such as `chapter`, is a shorthand for a book's part only in a book or a book part (`isBookDocType`), as the gate expands it (`shorthandExpandsIn`, which asks the gate's own rule, `shorthandRegistry.matches`), so in an article `<chapter>` keeps its own name, which the vocabulary does not know, and its name is a warning, as the page says (#875). The kind of document is the file's own `<meta type>`, read as the gate reads it (`classifyDocType`), or the one the page gives (a book's chapter is read as part of a book). A minipage's box is a document of its own, read in its own kind, as the page's run of the box reads it: in a book, `<chapter>` in a box with no `<meta type=book>` of its own is a tag Enscribe does not know. A table's rows are read in the kind of the document around them, as the gate reads them in that document's run. Asked with no kind, the walk reads a tag as in an article. One tag authors write is read so, and has no entry yet: `<include>`, which assembly replaces with another file's text. `<list>`, which the list step turns into Markdown's list, has its entry (#873). Assembly names its own tag, and the function asks it; the walk names it nowhere. A setting a known tag does not list is not coloured in this version. Which of a tag's arguments is its language is the vocabulary's too: its entry marks it `role: language`, and the gate reads it (`languageOf`).

**The registry of content handlers decides what a tag's words are.** Each handler's entry (`core/dsl-registry.js`, `HANDLER_WORDS`) says whether its words are the author's own Enscribe and Markdown, code, mathematics, data, or another language, and, where they are the author's writing that a run of its own reads, which run (a minipage's box). Every handler has an entry. A host's format word may change what its words are, and the host says so from its own format table (`host-accept-sets.js`, `HOST_FORMAT_WORDS`): a table whose format reads Markdown rows holds the author's own rows, which the gate reads in a run of its own. The format word is the one the gate reads, after it has made the bare flags flags (`writtenFormatWord`): `<table numbered md>`'s is `md`. A tag's language decides too ("Enscribe's source on a page"). The walk asks these and names no tag.

The walk reads the tree the reading stage leaves, so a document's strictness is applied (a sign that a strict document shows as typed is words), and an unclosed tag is read as the page reads it: its opening is an `error`, and what follows it is read as flow. A long form that sits in a line of text, opened alone on its line with arguments and no closer, is the tag with no content (`shorthand-syntax.md`): the recovery makes it, and it keeps the parts its opening was read with.

## The look

**One stylesheet.** The look of each construct is a CSS rule on its class, in `default.css`. The editor and a page's examples of Enscribe use the same classes and the same rules, so a look changed once changes in both. No colour is written in the editor's code or in a page's render.

**The colours are theme tokens**, `--enscribe-source-*`, with a role each (`scripts/lib/theme-token-roles.mjs`). A theme sets the light value; the dark value is derived by the role's rule, as for every other colour, and both pass the same checks (`check:theme-tokens`, `check:dark`). The contract table in the theming page lists them with their values.

**The first theme** follows Ariel's words of 18 December, and his choice of 21 December among the pictures of five themes ("E": the tag name bold and the settings italic):

- a grey behind each whole tag, from `<` to `>`;
- the brackets darker than the text, and bold;
- signs, tag names, ids, classes, flags, settings, reference keys, format words and the bar in one colour;
- a tag's name bold, and a setting's name, `=` and value italic;
- the inside of a setting that is content looks as a tag's words do, because that is what it is (Ariel, 21 December): its name, its `=` and its quotes keep the settings' look; the words inside are in the text colour, upright; a mark inside has the marks' look, and a tag inside is drawn as a tag, with the grey behind it. A setting that is not content keeps one look for its whole value;
- Markdown's own marks and an escape in that colour too, inside a tag or not: `$` looks as `<$` does;
- a tag's words in the text's colour, of every kind: code is no different from mathematics or emphasis;
- Markdown's words as the page shows them: a heading's bold, emphasis italic, strong bold, struck-through words with a line through;
- an address underlined, in the link colour; a comment in a muted colour, italic; an error with a wavy underline; a warning with a dotted one.

## Enscribe's source on a page (#17)

Ariel's ruling (18 December): "the first language to colour in code boxes is Enscribe itself. An example of Enscribe source on a docs page gets the same colours as the editor, taken from the parser's own marks, not from an outside highlighter."

**Which examples.** A code box (`<code-block>`, the code sign, a Markdown fence) or a one-line code (`<code>`, the inline code sign) whose language word names Enscribe: `enscribe`, or `emd`, the file's extension, which means the same (Ariel's rule: accept standard spellings). The vocabulary says which argument holds a tag's language (`role: language`): a box's first word, a `<code>`'s `language` setting. A box with no word, or with another language's, stays plain: in an author's own document it may hold Python. The docs generator writes `enscribe` on every example it writes; an author marks an example the same way. An example is a document of its own, so an example that shows a book's parts (`<chapter>`, `<part>`, `<preface>`) is written as the book it belongs in: it begins with `<meta type=book>`, which is what a reader should copy (#875).

**Where the colours are made.** When a page is built, and when a live page is drawn, by the render of the code box or the one-line code: it asks the walk the editor asks (`readSourceConstructs`, then `sourceConstructs`) about the example's text, read as a document of its own, and writes each part as a `<span>` with its construct's class (`enscribe-source-<construct>`), nested as the editor nests its marks, so that each character looks as it does in the editor. A part inside another is inside its span. Where two parts overlap and neither holds the other, the editor puts the one that ends later outside and cuts the other where they part; the page does the same. Parts over exactly the same characters (a tag's name and the warning on it; a tag that is the whole of another tag's words) are one span with each one's class: the editor's order for them is not fixed (CodeMirror takes them from a heap of layers), and in the theme no two parts that can hold the same characters set the same look. The stylesheet's order does not decide which of two parts' looks a character takes: the inner part's does. The text is the same, character for character: a reader who copies it gets what was written. The page carries one class for both words, `language-enscribe`. The colours are only in the page: an export writes the example from the tree, as before.

**A piece of a document.** An example is read as a document of its own, as the rendered example beside a generated one is, so the two agree. A mistake shown on purpose (a tag left open) is marked as the editor marks it.

**The look** (Ariel, 22 December). An example of Enscribe is drawn on the page's own background, with its border, as the editor is, not on the code background, which is the grey behind a tag. The grey behind a tag is the background of the tag's pieces. Every other look is the editor's, by the same rules.

## Not coloured in this version

- `shown-as-typed`: the parser does not recognise Markdown it shows as typed; the entry stays in the theme with nothing feeding it (#817).
- A setting a known tag does not list.
