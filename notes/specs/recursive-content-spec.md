# Recursive content parsing

The enscribe parser produces AST nodes whose content, for prose-bearing constructs, is initially a raw string. Recursive content parsing transforms those strings into structured child nodes by re-feeding them through the same parsing pipeline that produced the outer construct. After this stage, content is `Node[]` — an array of structured AST nodes — for parseable tags, and remains opaque for tags whose content is intended for embedded languages.

## What recursive parsing does

Before recursive parsing, a named-tag node looks like:

```
{
  type: "enscribeTag",
  tagname: "aside",
  contentHandler: "default",
  content: "Text with <xref fig:elephant> and *emphasis*."
  // ... attributes
}
```

The content is an opaque string. Nothing inside has been interpreted.

After recursive parsing, the same node's content is structured:

```
{
  type: "enscribeTag",
  tagname: "aside",
  contentHandler: "default",
  content: [
    { type: "text", value: "Text with " },
    { type: "enscribeTag", tagname: "xref", positional: ["fig:elephant"], ... },
    { type: "text", value: " and " },
    { type: "emphasis", children: [{ type: "text", value: "emphasis" }] },
    { type: "text", value: "." }
  ]
  // ... attributes unchanged
}
```

The string has been parsed; markdown idioms, nested enscribe constructs, and plain text are all represented as proper AST nodes.

## Which tags get recursively parsed

The discriminator is the `contentHandler` field. A tag whose handler is `"default"` gets recursively parsed **by this plugin** — its whole body string is re-fed through the pipeline into structured child nodes. A tag with a **named handler** is skipped here; the named handler owns the body. But "named" is not a single behavior, and it is **not** uniformly "opaque source that stays a string":

- **Embedded-language DSLs** (`"math"`, `"mermaid"`, `"abc"`, code) keep the body as a **verbatim source string** for an external renderer (KaTeX, mermaid, syntax highlighting); nothing inside is parsed into the document tree.
- The **table family** (the named `"table"` handler, plus the shorthands that lower to `<table>`, which `table.md` lists) parses the body into tabular structure (headers / rows). Its **cells are text-bearing**: an opted-in cell carries **parsed inline enscribe markup** (#21, via `table-cell-parse.js`). So a table's cell content *is* recursively parsed — by the table handler's own path, not by this plugin.

This means:

- `<aside>`, `<theorem>`, `<note>` (and any other tag with `contentHandler: "default"`): content is recursively parsed by this plugin.
- `<math>`, `<mermaid>` (embedded-language DSLs): content is preserved verbatim as renderer source.
- `<table>` — the named `'table'` handler — and the shorthands that lower to it (`table.md`): `contentHandler` is `'table'` / `'csv'` / … (NOT `'default'`) and `isOpaqueContent` is `true`, so this plugin skips the body — but the table handler parses it into headers / rows whose text-bearing cells can carry parsed inline enscribe markup (#21). A **third category**: neither the generic recursive-content path of a `"default"` tag nor the stays-a-string verbatim of an embedded-language DSL.
- Sigil tags: hash sigils (`<#...#>`) are recursively parsed; math and code sigils are opaque, and so are the names they stand for (`<inline-code>`, `<code-block>`, `<inline-math>`, `<display-math>`).
- `<aside | text>` short-form: content is recursively parsed (named-tag content always is, when the handler is default).

The `contentHandler` field already encodes this policy. Recursive parsing reads it; it doesn't introduce a new flag.

## Attributes that are content

A caption, a title and a name are content, read as any text is read, whichever of two spellings
an author uses: the attribute (`caption="…"`, `title="…"`, `name="…"`), for a short one on one
line, or the child tag of the same name (`<caption | …>`, `<title | …>`, `<name | …>`), where the
element's body is content (ruled 2026-12-18 on #515 and #850; `DESIGN.md`, "Content gets parsed;
arguments don't"). This plugin is the one place an attribute becomes content, for every element.

- **Which attributes.** The vocabulary says it: an attribute whose entry declares `role: content`
  is content, and its `lifts_to_child` names the child it is (`caption`, `title`, `name`). A tag
  written under a name the gate later rewrites (`<csv>` and `<tsv>` to `<table>`, `<mermaid>` and
  `<abc>` to `<diagram>`) is read by its host's entry. No handler and no list in code names one.
- **The reading.** The value is parsed by the inner pipeline that parses a tag's content, so it
  reads as the same words read in the document's text: with the strict mode's register off when
  the document's is (in a `sigil` document, `caption="Cost in $\alpha$ units"` shows the signs,
  as the same words do in its text, and `caption="Cost in <$\alpha$> units"` sets the symbol),
  and an unclosed tag in it recovered as in any content. The child's own content model shapes the
  result: a caption is flow (a single paragraph keeps its `<p>`), a title and a name are phrasing.
  A tag inside it is parsed in turn, as in any content. The attribute then leaves the tag.
  A tag's attributes that are content are read in the order they were written, as children
  written in that order are, so a note in each is numbered in that order.
- **Where the child goes.** In a tag whose body is content, the child stands first in its
  content, before what the author wrote there: the attribute and the child give one tree. In a
  tag whose body is kept as written (a table's data or rows, a drawing, a diagram's source, a
  minipage's own document), the child is carried on the tag, in `parts`, as a data table carries
  its parsed cells: the shared walkers descend it, so a note, a reference or a citation in it is
  found where the document's are, and in its order. Being beside the body, it stays when what
  the body is changes: a table whose rows are stored data (`src="@id"`) keeps its caption when
  the rows are put in its body (#859).
- **A body kept as written.** A `<caption>` that opens the body of an exhibit kept as written is
  its caption: it is taken out of the body and read the same way, into `parts`. This holds for a
  table written in HTML, whose body is content (its cells are read as text; #515), a table of data
  (CSV, TSV, JSON, YAML) or a Markdown table, whose rows follow the caption as text, a drawing
  (`<svg>`), whose SVG follows it, a diagram, whose source follows it, and a minipage, whose own
  document follows it (ruled 2026-12-22, #676; `frameable.md`, "What a frameable holds beside its
  caption"). What is left of the body is the body, and what reads the body reads it: the table's
  one read or the gate for Markdown rows, the browser, the diagram's engine, the minipage's own
  run. A minipage's caption is read here, with the document around it, as its `caption=` is: it
  is not a part of the minipage's document. Which tag's body may open with which child, the caller
  says (`leadingChildOf`, handed in beside `contentAttributesOf` and kept beside it in the gate's
  module): a frameable element whose body the parser keeps as written opens with its `<caption>`.
  A shorthand the gate rewrites later (`<csv>`, `<mermaid>`) is such an element under its own
  name, so the reading, which runs before the gate, needs no rewrite to see it. This plugin names
  no tag. The child is taken only when it is the first thing in the body, past blank lines, and a
  whole tag; what follows it on its line is the body's (ruled 2026-12-22, #676):
  `<svg | <caption | A dot><circle r="4" />>` is the caption "A dot" and a drawing of the circle.
- **One of each.** An element has one child of each name. Where one was read from its attribute,
  the child that opens its body is taken out of the body all the same, so that the body holds only
  what the body is, but it is set aside: it goes on the tag in `setAside`, not in `parts`, so no
  walker finds a note or a citation in it and the page does not show it. The gate flags it
  (`frameable.md`, "What a frameable holds beside its caption"), and `lower` writes it back where
  it was, first in the body, in its author's words (`writtenAs`): the gate does not read a child no
  page shows.
- **Places.** A node read from an attribute stands where the file has it ("Where a node stands",
  below): the parse records where each setting's value stands (`valuePlaces`), and this plugin
  moves what it reads from a value into that record, as it does for a tag's words. A message
  about it names its line and column. A `<caption>` that opens a body kept as written is read
  from the tag's words, and stands where the file has it; the tag's record then holds the rest
  of its words.

## The inner parse pipeline

When the recursive-content plugin encounters a node with string content and `contentHandler: "default"`, it re-parses the content string through a unified pipeline passed in as the `{ processor }` option:

```js
use(remarkRecursiveContent, { processor: innerProcessor })
```

The caller constructs `innerProcessor` with the appropriate plugins (e.g., `remarkParse`, `@enscribejs/enscribe/parser`, `remark-math`, `remark-gfm`) and passes it in. This keeps the plugin agnostic about which plugins the outer pipeline uses, and makes the plugin independently testable.

The inner processor should NOT include `remarkRecursiveContent` itself — recursion into nested content is handled by the plugin's own tree walk, not by nesting plugin instances.

The inner parse produces an mdast subtree. The plugin replaces the original string content with the array of child nodes from that subtree, after the shaping rules below.

## Content shape after parsing

The replacement array is not always the inner parse's raw `root.children`. Two shaping rules apply.

### Single-paragraph unwrap

When the inner parse produces a root with exactly one child and that child is a `paragraph`, the plugin returns the **paragraph's inline children**, not the `paragraph` node itself — unless the tag's content model is flow (a `<p>` is valid inside it and a bare phrase is not: `FLOW_TAGNAMES`, read from each element's `content.shape.contains`, #326), which keeps its one `paragraph`. So `<em | some text>` yields inline content (text, emphasis, nested tags) directly — matching the structured example above, which has no `paragraph` wrapper — while `<aside | some text>` keeps its `<p>`. When the root has multiple children, or a single non-paragraph child, the plugin returns the **root's children unchanged**, preserving block-level structure: `<aside | para one\n\npara two>` yields two `paragraph` nodes. (This is the same single-paragraph unwrap the frameable handlers apply when extracting caption / title text.) Both content paths — a string, and the mixed array below — take this one decision.

**The record of an unwrap.** When the plugin unwraps a paragraph, it sets `paragraphUnwrapped: true` on the tag (#506): the tag's content was one paragraph of running text, which it unwrapped. It is the parser's own fact about what happened to the content — set on every tag alike, in either form, and absent when nothing was unwrapped (a flow tag keeping its `<p>`, several blocks, a block alone, no content). It is what "a phrase alone" means in the title rule of a glossary's long form (`interpreter.md` §3.4): `<glossary>Glossary</glossary>` is unwrapped, so the phrase is its title; a `<glossary>` holding a definition list, or two paragraphs, is not, so that is its body. The serializer does not write it (`shorthand-syntax.md`, "What the parser produces").

**One paragraph, as the parser reads it.** The parser is told which tags sit in a line of text (`source_position: inline`, #483), and nothing about which are blocks (#597). A line that holds only a tag that sits in a line is a paragraph, and is recorded: `<glossary>` holding `<i | Terms>` alone on its line is titled by it, as by `*Terms*`. A line that begins with any tag and goes on after its closer is running text too (`shorthand-syntax.md`, "A tag holds its paragraph open"), so `<dt | A> <dd | Alpha.>` on one line, or two `<glossary-entry | …>` on one line, is one paragraph of running text to it, and is recorded. A block tag alone on its line is a block, and is not. The field means one paragraph in exactly this sense.

### Mixed string-and-error content

The outer parse can leave a node's `content` as a **`(string | Node)[]` array** rather than a single string: string segments interleaved with already-resolved inline nodes the parse tokenized out of the body — the escape-error markers (`enscribeParseError`; `notes/specs/escape-rules-spec.md`) of failed escapes. (A `^{…}` / `_{…}` is kept as typed and read with the words around it, #799.) The plugin parses **each string segment independently** through the inner pipeline, **splices the resolved nodes in place** (terminal — never re-tokenized), and assembles the fragments and nodes into one inline run per paragraph. Prose between markers parses correctly and errors do not cascade: one bad escape does not corrupt the parse of the surrounding text.

**Seam whitespace is content.** A string segment is parsed through markdown, which drops the segment's leading and trailing whitespace (a markdown paragraph carries no edge whitespace). That trim is correct at a paragraph or body **edge**, but a space where a segment abuts a resolved inline node is meaningful: in `<p | x \q y>` the spaces on both sides of the escape's error mark stay. The reassembly therefore restores one collapsed space at a string-segment ↔ inline-node **seam** (on either side), while a paragraph or body edge stays trimmed and a mark glued to its neighbour (`x\qy`, no space) stays glued. The rule keys on the seam, not on the node, so it holds uniformly for every resolved-node kind (escape markers today; any future pre-tokenized inline fragment). (Until #799 a `^{…}` / `_{…}` was such a node; it is now read with the words around it.)

**A block that is already built ends the run.** A content array can also arrive already built, as an importer's tree gives it (`enscribe import` without `--emd` renders that tree), with blocks among its nodes: a footnote's two paragraphs, a figure's paragraph, a theorem's paragraphs. A resolved node that is a block stands as a block: it closes the run of words before it and is never put inside a paragraph. Whether a node is a block is Markdown's own answer, the one the content-model check reads (`shape-tokens.md`, §"What a tag may hold is checked"): anything that is not phrasing content is a block; an error mark and raw HTML get no answer from Markdown and join the run, and so does a tag, except where the next rule places it. So a footnote an importer built with two paragraphs holds two paragraphs, not one paragraph holding two (#609).

**A tag that is already built stands where the parser would put it.** A content array that is all built and holds no bare words (every node in it a block, a tag, an error mark or raw HTML) is the container's list of blocks, as an importer builds it or a parse left it. There a tag stands where the parser puts a tag that fills its line (`shorthand-syntax.md`, §"A tag that sits in a line of text"): a tag that sits in a line of text joins a run of words, which becomes a paragraph, and any other tag stands as a block. Which tags sit in a line is the one set the parser is handed (`inlineTags`, derived from the vocabulary's `source_position`); recursive content is handed that same set and names no tag. Where built words stand in the array (text, emphasis, inline code, …), it is a run of words, and every tag in it joins the run, as a tag the outer parse resolved does: an italic holding words, a display and words stays one run. So a theorem an importer built with a paragraph and a display holds the paragraph and a paragraph that holds the display, as its saved source reads (#666): a display sits in a line of text, and a paragraph that holds nothing but one is shown as the display alone (`shape-tokens.md`, "How an element shows"; #482).

**A segment that is one tag is read as the document reads it.** Each string segment is parsed as a document, so a segment that holds only a tag which sits in a line of text is a paragraph and joins the run (`Text <u | \z<b | x>> more.` stays one paragraph); a segment that holds only a block tag is a block, as anywhere else (`shorthand-syntax.md`, §"A tag that sits in a line of text").

## Where a node stands

Every node read from a tag's words stands where its characters stand in the file. Its `position` gives the line, the column and the offset that one reading of the whole file would give, at any depth (#524). An editor, a message and the writer all take places from the tree. A place counted from the tag instead of the file sends each of them to the wrong line.

**The finder records where each line of the words begins.** A tag's words are not always one piece of the file. When they run onto a new line inside a block quotation or a list item, the parser cuts that line's `>` or indentation out of them; a line indented in running text keeps its spaces. So the finder starts each new line's piece of the tag at that line's first character, once the parser has stepped over the container's marks. The parse turns those pieces into a record, on the tag, of where its words stand.

**`contentPlaces`: where the words stand.** Each tag the parse makes that holds words carries `contentPlaces`, a list of entries `{ at, line, column, offset }`, with `at` rising from 0. A tag holds words when its `content` is a string, or the mixed array the grammar leaves (below). A tag the gate makes from a Markdown idiom (a bare table, a fence) is not read from words of its own, and has none: what is in it was placed by the parse that read the idiom. A Markdown fence's code carries the same record (#17): the parse records each of its lines, and each line ending between them, as the tree builder reads them, so the editor can read an example of Enscribe in it where it stands. The line ending after the opening fence is not in the code, and has no entry. The entry says that the character at index `at` of the words stands at that line, column and offset. Each character after it, up to the next entry, stands one column and one offset further on, on the same line. There is an entry where the words begin, one at each line ending, and one where each new line's characters begin. Two kinds of character have entries of their own. A character the parser put in the words that is not in the file stands where the file has the character it came from: the part of a tab that a list item or quotation did not take, which the parser keeps as spaces, stands where the tab stands, each space with an entry, and the next real character has an entry of its own. And a character the parser took out of the words leaves the next one an entry: in a table cell a tag is read without the table's escape `\|`, so the character after each backslash taken off has one. An unclosed tag's error carries the same record, starting where its content begins; the record replaces the error's former `contentStart` (`shorthand-syntax.md`, "Error nodes").

**`valuePlaces`: where a setting's values stand.** Each tag the parse makes carries `valuePlaces` for the settings written in it with `=`: for each setting's name, a record of where the characters of its value stand, of the same form as `contentPlaces`, its `at` counted in the value as the grammar reads it. A value is read on one line. The grammar reads a quoted value without its quotes, and takes off the backslash before the value's own quote mark or before another backslash (`escape-rules-spec.md`, "Escapes in attributes"); the character after each backslash taken off stands where the file has it, so it has an entry of its own. The grammar says where it read each character of a value, so the escape rule is said there once.

The record is counted in the frame the tag was read in. A tag read from the file has its words' places in the file. A tag read from another tag's words has them in those words, until the reading moves it. A tag's record ends with its words: moved into its parent's frame, it takes the parent's entries that fall inside its words, and none after.

**A step that changes a tag's words changes its record with them.** The parse is not the only step that writes a tag's words: assembly writes a library's `src=` in a child file's `<data>` from the master's folder, and a code block keeps its text after its opener's line. Each such step changes the record in the same step (`core/content-places.js`), so the record always describes the words the tag holds. What a step puts in stands where what it replaces stood; every other character stands where it stood.

**The record goes with the words.** This plugin reads a tag's words in place of them, and takes the record off with them: what it read stands in the file. It does the same for a setting that is content: it reads the value into the child of its name, and takes the value's record off with the setting. A setting that is not content keeps its record. So a tree that is read again (a website's page body is a copy of nodes already read, and the pipeline runs on it once more) has no words left to place a second time, and is read as it stands. A tag whose words are not read in place keeps its record: code, mathematics, data, another language, a minipage's box and a `<table md>`'s rows, which are read in a run of their own each time.

**One function moves the places, wherever a tag's words are read again.** A reading of words gives places counted in those words: line 1, column 1, offset 0 is their first character. Right after each such reading, one function (`core/content-places.js`) moves every place in what the reading made into the frame of the tag whose words were read. That means the `position` of each node, and the `contentPlaces` and `valuePlaces` of each tag (and the `contentPlaces` of each fence) among them. It reads only a place's offset, which is an index into the words, and takes the line and the column from the tag's entries. A start stands where its character stands. An end stands just after the last character it closes, so it never takes in what the parser took out after that character: the backslash of a value's escape or of a table's `\|`, a quotation's `>` on the next line. After a line ending, an end stands at the start of the next line. The readings that call it:

- this plugin, for each string of words, and for each string of a mixed array, from the index where that string stands in the words; and for each setting that is content, by the setting's own record ("Attributes that are content");
- the always-render recovery, when it reads an unclosed tag's content again as flow. The escaped opener it reads ahead of the content stands where the opener does: each of its characters, and the backslash put before one, where that character of the opener stands;
- a minipage's box, read in a run of its own;
- a `<table md>`'s rows (`normalize-to-canonical.js`).

Each reading moves what it made into the frame of the words it read, and those words are already in the frame of the tag that holds them. So each level maps into its parent, and a node three tags deep stands in the file.

**A place says its file (#619).** A book or an article may be written over several files (`master-document.md`,
"Transclusion"). Assembly reads each file the master names and writes that file's one name into every place of what it
read: into each point of each node's `position` and `constructs`, and into each entry of each tag's `contentPlaces` and
`valuePlaces`, as `file` (`master-document.md`, "The files assembly reads"). A place in the master's own text carries
no `file`: it stands in the file the run was given. The one function that moves places takes the file with the rest of
the place, so a node read from a tag's words, at any depth, says the file its words stand in. A message made with the
node names that file (`delivery-modes.md`, "Diagnostics").

**A point made from another keeps everything the first says about where it is.** A step that makes a point from
another changes its line, its column and its offset, and copies the rest: the file too. The one function that moves
places does so in each point it makes. So do the always-render recovery, for each character of the escaped opener it
reads ahead of the content, and the finder of Markdown forms, for each character of a run of words it says a tip
about. The parse makes its points before assembly writes a file into any of them, so there is no file for it to keep;
the tree builder's points made from another follow the rule all the same (`parser/from-markdown.js`). No step that runs
on the assembled tree writes a point field by field from another point.

**A node's constructs are places too.** A node keeps its parts as a list, `constructs` (`source-constructs.md`): a tag's brackets, name, settings and bar, recorded by the grammar; Markdown's marks, recorded from micromark's tokens. Each entry's `start` and `end` are places, and the one function moves them with the node's `position`. A piece the grammar builds counts its constructs in the tag's words, as it counts its place.

**What the grammar builds is placed in the words.** Before the words are read, the grammar builds one kind of piece out of them: an escape error, which carries places counted in the tag's words. (A `^{…}` or `_{…}` it keeps as typed, #799.) The reading moves them with the rest. In a mixed array, a string of words begins where the piece before it ends.

**Held by a check on every stored document.** For each tag that this plugin's reading reaches in each stored document, at every depth, its words, sliced at the places its record gives in the text it was read from, are exactly the words the parser kept; after the reading every tag stands on its signs in the file, and a tag that keeps its record slices its words from the file. Each node read from a setting that is content stands where the file has it. A minipage's box and a `<table md>`'s rows are read in a run of their own, and are held by cases of their own.

**What is not placed.** A place is the file's, or there is none. A setting an importer put on a tag (the Pandoc importer copies a block's attributes into its tag's settings) was not read from a file and has no record: what is read from it has no place. A cell of a data table is read by the table's own reader (CSV, TSV, JSON, HTML), from its words or from another file, and that reader does not say where a cell stands: what is read from a cell (`interpreter/lib/parse-inline.js`) has no place, and a message about it names none. A tag an importer built has no `contentPlaces`, and nothing read from it is moved.

## Recursion bottom-out

The plugin walks the tree depth-first. For each node with string content and `contentHandler: "default"`, it re-parses. The result may contain new nested `enscribeTag` nodes, which themselves have string content. The plugin recurses into these.

Eventually, content strings contain only plain text (no nested enscribe constructs and no markdown idioms with their own substructure), and the recursion bottoms out.

A maximum recursion depth of 10 is enforced as a sanity check. When a node would be parsed beyond that depth, the plugin **converts the node in place to a sparse `enscribeParseError`**: it sets `subtype: "max-recursion-depth"` and `source: "<tagname>"`, clears every other `enscribeTag` field (keeping only `position`), and stops descending. This should never trigger in practice; it guards against infinite loops from malformed input or future bugs.

## The `enscribeParseError` node shape

`enscribeParseError` is the node enscribe emits for a malformed construct caught by the grammar or the recursive-content pass — a bad escape, an empty or unterminated inline-TeX shortcut, or content nested past the recursion limit. It is the parse-side sibling of `enscribeTagError` (the finder-caught error, whose two variants are defined in `notes/specs/shorthand-syntax.md` §"Error nodes"). It renders visibly as a `??parse: …??` marker per the always-renders guarantee (`notes/specs/principles.md`). The shape is defined canonically here; the other parser-cluster specs reference this definition rather than restating it.

**Canonical (dominant) shape — sparse:**

```
{
  type: "enscribeParseError",
  subtype: "unknown-escape-sequence",   // see the enum below
  source: "\\n",                         // the verbatim source fragment that failed
  position: { ... }                      // standard mdast position (added automatically)
}
```

- `subtype` is one of: `unknown-escape-sequence` (a `\X` whose `X` is neither enscribe-significant nor ASCII punctuation), `empty-shortcut` (`^{}` / `_{}` with no body), `unterminated-shortcut` (`^{…` / `_{…` with no closer), `max-recursion-depth` (content nested past depth 10).
- `source` is the verbatim fragment.
- `position` is added by mdast tooling.

**Construction.** Fresh nodes use `makeParseError(subtype, source)` (`@enscribejs/enscribe/core/error-nodes.js`); the grammar (`enscribe.peggy`) emits the sparse shape directly. The recursion-limit case produces it by **in-place mutation** of the offending `enscribeTag` node — stamping `type` / `subtype` / `source` and clearing every other tag field, so it ends in the same sparse shape (with `position` preserved). Every `enscribeParseError`, whatever its construction site, is therefore uniformly sparse.

## The `isOpaqueContent` flag

The flag is set at parse time by `from-markdown.js`, not after recursive parsing:

- `isOpaqueContent: true` — the node's content is intentionally opaque (DSL tags, math sigils, code sigils). Content is a string and stays a string permanently.
- `isOpaqueContent: false` — the node is prose-bearing (default handler). Content begins as a string and is replaced by `Node[]` after the recursive-content plugin runs.

The flag now describes the node's relationship to its content, not the parser's processing stage. A consumer that wants to know "is this content a string or an array?" can check the flag (or check the type of the content field directly).

This may evolve. There may come a time when a finer distinction is useful — "intentionally opaque versus not yet processed versus processed and structured." If that arises, the flag can be replaced with a more expressive enum. For now, the boolean reflects the relevant distinction.

## Error recovery: EOF-only termination

Recursive parsing introduces a content model where paragraphs and blank lines carry meaning. The settled rule — Option A, decided 2026-05-26, recorded in `DESIGN.md` §"Multi-paragraph tag content; unclosed tags terminate at EOF" — is **EOF-only termination**:

- A **blank line inside an open tag is a paragraph break, not a terminator.** Multi-paragraph tag content is allowed: `<aside | First paragraph.\n\nSecond paragraph.>` produces an aside with two paragraph children.
- A tag terminates only on its **explicit closing `>`** or at **EOF**.
- An **unclosed tag** — one whose stream ends without its closer — produces a visible `enscribeTagError` at the tag's opening position; the always-render recovery (`plugins/recover-unclosed-tags.js`) keeps that flag at the opener, showing the opener alone, and reads what the tag took again as document flow after it, so the rest of the document renders (#562).

This holds for both the outer parser (top-level constructs, at block position or inside a paragraph, which is held while a tag in it is open: `shorthand-syntax.md`, "A tag holds its paragraph open") and the inner recursive parser (nested constructs inside a content string: the render pipeline passes the same recovery to this plugin as its `recover` option, which runs on each content it parses, so an unclosed tag inside `<aside>…</aside>` flags at its opener and the rest of the aside renders; the lift path passes none, and there the flag keeps the tag's whole source, as it is written back). The recovery splits an error only where blocks may stand — the document, a block quote, a list item, a footnote definition; in a heading or a table cell the tag can only run to the end of its line, and the flag keeps its whole source.

**Blank-line termination was considered and rejected.** An earlier design had a blank line terminate any still-open construct, to bound the error before EOF. It was rejected because detecting "blank line, then resume" reintroduces the blank-line-as-signal heuristic that conflicts directly with multi-paragraph content — the feature EOF-only termination exists to enable. What EOF-only termination once cost — an unclosed tag near the top of a long document swallowing the rest — is gone: the finder still takes the rest as the tag's content, and the recovery reads it back as flow, so the error is flagged where it opens and the rest renders (`principles.md`). Integration fixtures `document-23-multi-paragraph-tag-content.emd` and `document-24-unclosed-tag-at-eof.emd` pin both halves against regression.

## Implementation note

The recursive-content plugin is a remark plugin (mdast-level transform). It runs after `@enscribejs/enscribe/parser` produces the initial AST and before any rehype plugins.

The plugin walks the tree using `unist-util-visit`. For each `enscribeTag` node with string content and `contentHandler: "default"`:

1. The content string is fed through the unified pipeline passed as the `{ processor }` option (constructed once by the caller, reused for all inner parses).
2. The resulting mdast subtree's children become the node's new content.
3. The walk continues, finding any newly-revealed string-content nodes inside the parsed subtree.

The pipeline construction needs to be careful not to introduce circular references. The recursive-content plugin itself does not appear in the inner pipeline; recursion is handled by the outer walk, not by an inner application of the plugin.

The micromark finder scans a multi-line construct to its closer or, failing that, to EOF; it does **not** terminate at blank lines. Blank lines inside an open construct pass through as ordinary content and become paragraph breaks when the content is recursively parsed (the multi-paragraph content model above). An unterminated construct therefore yields a single `enscribeTagError` spanning the opener to EOF — the EOF-only termination design described in the *Error recovery* section above and in `notes/specs/multiline-spec.md`.

## What's not changed

- Sigil tags' opacity policy is unchanged. Math and code sigils remain opaque regardless of `contentHandler`. Hash sigils are recursively parsed because their semantic role is prose-bearing.
- DSL tags' opacity policy is unchanged. Their content is the source for an embedded language; the recursive-content plugin skips them based on `contentHandler` not being `"default"`.
- The escape rules from the previous slice apply uniformly. Escape sequences inside content are processed by the inner parser when the content is recursively parsed, and only there: the outer grammar recognises each `\X` as one unit (to find where the tag ends) and keeps it as written, so an escape is read exactly once (#482, Q4; `escape-rules-spec.md` §"How enscribe and remark cooperate"). Opaque content is not affected by escape rules at the outer level.
- Multi-line construct support from the previous slice is unchanged; recursive parsing operates on the AST that multi-line parsing produces.
