# Pipeline

This document describes the enscribe processing pipeline: what stages run,
in what order, what each stage produces, and how they depend on each other.
For the implementation details of individual plugins and handlers, see
`notes/specs/interpreter.md`. For the authoring syntax at the source end of the
pipeline, see `notes/specs/shorthand-syntax.md`.

---

## 0. Mental model

Three ideas underlie the pipeline. Names that recur throughout the rest of
this document.

1. **A document is a tree, not a string.** Source text is parsed into a
   tree; transformations rewrite the tree; the tree is serialized back to
   text at the end. Tree transformations compose; regex on strings doesn't.

2. **Two tree dialects.** *mdast* is the markdown AST. *hast* is the HTML
   AST. Markdown parses to mdast; mdast converts to hast; hast serializes
   to HTML. Enscribe plugins live on one or both dialects.

3. **Named pieces of the ecosystem.** *remark* handles markdown ↔ mdast.
   *rehype* handles HTML ↔ hast. *unified* chains them together.
   *micromark* is the lower-level tokenizer used only when inventing
   genuinely new syntax (the enscribe shorthand). The enscribe
   interpreter does not use `remark-rehype` — it converts mdast to hast
   directly via `mdast-util-to-hast`, registered as the unified compiler.

---

## 1. Overview

Conceptually, the interpreter does four things — it **shapes** the tree
(recursive content parsing, normalization, article wrapping, section
nesting), it **indexes** the document's content into the registry
(configuration, citation library, notes, numbered elements,
cross-reference labels), it **numbers** what needs numbering
(equations, figures, tables, notes — one ordered pass per type), and it
**resolves** references and citations against the now-numbered registry.
The structural plugins below (Stage 3) realize that split even though
their phase boundaries are drawn for ordering rather than for conceptual
grouping. Reading the plugins in their pipeline order shows the
implementation; reading them as shape-index-number-resolve shows what
each is doing for the document.

An enscribe document goes through six stages to produce HTML output.
The JATS export pipeline branches off after Stage 3:

```
source text
    │
    ▼  Stage 1: Source → mdast
    │  remarkParse + enscribeParser() (remark-math, remark-gfm, remarkEnscribe)
    │
    ▼  Stage 2: Strict-mode resolution, then recursive content parsing
    │  resolveStrictMode (#36) → remarkRecursiveContent
    │
    ▼  Stage 3: mdast transforms
    │  doc-type resolve → normalize to canonical → config discovery →
    │  book structure → article structure → section nesting →
    │  list structuring → citation index → table-cell parse →
    │  html-table cells → asset index → asset resolution → notes → numbering →
    │  apply numbers → cross-reference resolution → cite resolution →
    │  note placement → bibliography
    │
    ├──────────────────────────────────┐
    │                                  │
    ▼  Stage 4 (HTML)                  ▼  Stage 4' (JATS)
    │  mdast → hast                    │  mdast → JATS XML
    │  toHast() with enscribeTag      │  enscribeToJats() — consumes the
    │  custom handler                  │  post-stage-3 mdast directly
    │                                  │
    ▼  Stage 5: Asset injection        ▼  Stage 5' (JATS): metadata defaults
    │  Conditional CSS/JS prepended    │  supplies required JATS attrs
    │  to hast tree                    │  (xml:lang, dtd-version, etc.)
    │                                  │
    ▼  Stage 6: Serialization          ▼  Stage 6' (JATS): XML string
    │  rehypeFormat() → toHtml()       │
    │                                  │
HTML string                       JATS XML string
```

The JATS branch (`@enscribejs/cli` package, landed in `98f2d7f`) consumes the post-stage-3 mdast — the tree is
already JATS-shaped at that point (the structural plugins produced
`<article>`/`<book>` with the appropriate region wrappers; citations
and cross-references are resolved; numbering is in). The package
re-imports the structural plugins from `enscribe/interpreter` to
build the post-stage-3 tree; HTML rendering stays in
`enscribe/interpreter`.

**Stage 5′ (JATS): metadata defaults.** The JATS branch supplies fields the
enscribe document may leave blank, so the output stays DTD-valid. JATS requires
`<article-title>`; when the document has no `<meta>` title (a valid authoring
choice — the title comes only from `<meta>`, per the structural phase above),
the exporter fills the required title with an `Untitled` placeholder. The
placeholder lives in one place — `UNTITLED_TITLE` in
`packages/cli/src/jats-export/index.js`. Other required values (`xml:lang`,
`dtd-version`, the `article-type` default) are supplied the same way.

The same principle reaches the enclosing shell: the article content model makes
`<front>` (and the `<article-meta>` inside it) *required*, so a document with no
`<meta>` at all — which has no front region to draw from — still gets a minimal
valid `<front><article-meta><title-group><article-title>Untitled` synthesized on
export, rather than an `<article>` that opens straight onto `<body>` and fails
DTD validation (#136). The book (BITS) branch needs no equivalent: BITS makes
`<book-meta>` *optional*, and a book is only ever a book because it carries a
`<meta type=book>`, so its metadata region is never absent the way an article's
can be.

**Stage 4′ (JATS): the root.** The exporter writes one of three roots, by the root
the structural plugins made: an `<article>` → JATS 1.3 `<article>`; a `<book>` →
BITS 2.0 `<book>`; a `<book-part>` (a chapter kept as its own file, `<meta
type=book-part>`, #496) → BITS 2.0's root for a part exchanged alone,
`<book-part-wrapper>` (`BITS-book-part-wrap2.ent`: `(collection-meta*, book-meta,
<a book part>)`). Its required `<book-meta>` is written empty: a chapter file holds
none of the book's metadata, and every child of `<book-meta>` is optional. The part
follows as the book path writes it (`<book-part>`, or `<preface>` / `<foreword>` /
`<dedication>` for a front-matter part), so its title and text are exported as in a
book. Note placement puts such a file's notes at the document's end, beside the part
(#406); for a part exchanged alone that end is the part's own `<back>`, where they
are written. Every root declares the one namespace the output uses besides the predefined
`xml:` — `xmlns:xlink="http://www.w3.org/1999/xlink"` — so the file is
namespace-well-formed without its DTD (#496 GAP-J2). What the exporter cannot export it refuses, in one function
(`jatsRefusal`) the command line and the library both read: a website (no JATS
projection, `master-document.md` §Outputs), a tree whose root is none of the
three, and a tree whose text is not all inside its one document element. Beside
that element the run sets only an article's `<data>`, a `<config>` (#578) and a
chapter file's end notes (#406); anything else at the root (the paragraphs of an
article in which a `<book>` or a `<book-part>` was written, which structuring then
leaves unwrapped) would not be exported, so it is refused. The command prints the refusal in one line, exits 1, writes nothing and
reports nothing of the run; the library throws it.

**Stage 4′ (JATS): a block inside an element that admits only some (#591).** Four
JATS elements hold a narrow set of blocks directly: `<fn>` and `<def>` hold only
`<p>`, `<list-item>` holds `<p>`, `<list>` and `<def-list>`, and `<statement>` (a
theorem, a lemma, a proof, …) holds `<p>` and `<statement>` (the same in the JATS
1.3 and the BITS 2.0 DTDs). A `<p>` holds the lists, formulas, figures, tables,
quotations, boxes, statements and code the exporter writes. So a footnote, a
definition, a list item or a statement that holds any other block writes that
block inside a `<p>` of its own, the form JATS gives it:
`<fn><label>1</label><p>First words.</p><p><list>…</list></p></fn>`. Each of the
four requires at least one block, so one that holds nothing (an empty note, an
empty list item) is written with an empty `<p/>`. The exporter states the four in
one table, each entry beside the line of the bundled DTD it comes from. A footnote and a definition can hold no heading: the
content-model check makes one an ordinary line before the exporter sees it
(#590).

The pipeline is wired by the `enscribeInterpreter` unified plugin, which
registers all stages (2–6) on a single unified processor, together with the
parser's registers. The consumer provides `remarkParse`:

```js
const result = await unified()
  .use(remarkParse)
  .use(enscribeInterpreter, options)
  .process(source);
```

**The parser's registers, in one order.** `enscribeInterpreter` registers
`enscribeParser()` (`src/parser/index.js`) on the outer processor, and every
other parser Enscribe assembles — the inner processor passed to
`remarkRecursiveContent`, the recovery processor, the lift parse, the
table-cell parser, the strict modes' processors — uses the same statement. It
lists remark-math, remark-gfm, then Enscribe's own syntax. micromark tries the
constructs of an extension combined later first, so Enscribe's syntax, combined
last, is tried first wherever it and a Markdown extension register a construct
for the same character (`shorthand-syntax.md`, "Parser architecture"). A
consumer that adds `remarkEnscribe` itself, ahead of the interpreter or after
it, would get Enscribe's syntax combined before the Markdown extensions, and a
different page with no message; the interpreter refuses that setup with a
message that says to remove it (ruled 2026-12-11, #562).

**The language's facts, handed in once.** The interpreter does not call
`enscribeParser` directly: every parser it assembles goes through one function,
`languageParser()` (`src/interpreter/lib/content-model.js`), which states the
parser with the facts the vocabulary gives it — today the set of tags that sit in
a line of text, derived from `source_position` (`INLINE_TAGNAMES`), so that a line
holding only such a tag is a paragraph (`shorthand-syntax.md`, §"A tag that sits
in a line of text"). `enscribeParser()` alone is the parser without the
vocabulary; a consumer that parses without rendering uses `languageParser()`,
exported from the package root, to read as the interpreter reads.

The Markdown extensions let the parser tokenize
bare `$x$` / `$$x$$` math and bare GFM pipe tables anywhere in the source —
both at the top level and inside named-tag content. The resulting
`inlineMath` / `math` / `table` nodes are then rewritten to canonical
`enscribeTag` nodes by `enscribeNormalizeToCanonical` (Stage 3's first
plugin), so the rest of the pipeline only sees one node type. (For a pipe
table the Enscribe from-markdown extension also keeps the table's source rows
on the mdast node, because the canonical `<table md>` node holds them as its
content; see §4.0.)

### Stages 1 and 2: the reading

Stages 1 and 2 are one named stage, **the reading**: the parse, then the
document's strictness, the always-render recovery of an unclosed tag, and the
reading of each tag's words (recursive content). It is a plugin of its own,
`enscribeReading`; the rest of the pipeline is `enscribeRendering`, and the
interpreter is the two, one after the other. The reading runs alone where only
the source's shape is wanted: the editor's colours, after each pause
(`delivery-modes.md`, §"One control"; `source-constructs.md`), through
`readSource`. It reads the text it is given and nothing else: it follows no
include and fetches nothing.

---

## 2. Stage 1: Source → mdast

**Plugins:** `remarkParse` (consumer-provided), and the parser's registers, `enscribeParser()` — remark-math, remark-gfm, then `remarkEnscribe` — which `enscribeInterpreter` registers through `languageParser()`, handed the set of tags that sit in a line of text (#483).

**Input:** UTF-8 source text.

**Output:** mdast tree where:
- Standard Markdown constructs (paragraphs, emphasis, headings, fenced code,
  etc.) are represented as normal mdast node types.
- Enscribe shorthand tags (`<tag #id .class kwarg=value | content>` and sigil
  forms) are represented as `enscribeTag` nodes with `content` as a raw string.

An `enscribeTag` node after parsing looks like:

```js
{
  type: 'enscribeTag',
  tagname: 'em',           // tag name or sigil ('$', '$$', '```', '`')
  id: 'my-id',             // from #my-id, or null
  classes: ['highlight'],  // from .highlight, or []
  kwargs: { lang: 'en' },  // from lang=en
  positional: ['Smith2020'], // positional arguments (before pipe in cite, etc.)
  booleans: { numbered: true }, // from +numbered or -numbered
  content: 'emphasized text',  // raw string between | and >
  contentHandler: 'default',   // 'default' | 'math' | 'math-display' | 'dsl' | 'table'
  isOpaqueContent: false,       // true for math, code, table data
}
```

For sigil tags (`<$ ... $>`, `<$$ ... $$>`, `` <``` ... ``` > ```, `` <` ... `> ``),
`isOpaqueContent` is `true` and `contentHandler` is set to the sigil-specific
handler name. The content string is the raw body (LaTeX source, code text,
table data).

For a named tag with pipe content whose handler is the **default** (prose tags
like `<aside>` / `<note>`), `contentHandler` is `'default'` and `isOpaqueContent`
is `false` — the content is a raw string to be re-parsed. A named tag with a
**DSL / table handler** (`<math | …>`, `<csv | …>`, `<table … | …>`) instead
carries that handler (`'math'` / `'csv'` / `'table'`) with `isOpaqueContent: true`:
its pipe body is opaque source / data owned by the handler, not generic prose. (A
table's cells are still text-bearing and can carry parsed inline markup — see
`recursive-content-spec.md`.)

**What Stage 1 does not do:** Named-tag content is left as a raw string in
this stage. Stage 2 re-parses it into a structured mdast subtree.

---

## 3. Stage 2: Recursive content parsing

**Plugin:** `remarkRecursiveContent`
**Source:** `packages/enscribe/src/parser/recursive-content.js`

**Input:** mdast tree with `enscribeTag` nodes having string `content` fields.

**Output:** mdast tree with `enscribeTag` nodes having `content: Node[]`
(parsed mdast arrays). Opaque-content nodes are unchanged.

**What it does:** For each `enscribeTag` node with `contentHandler === 'default'`,
the raw `content` string is fed through an inner processor (`remarkParse +
enscribeParser()`) and the resulting mdast is stored back onto the node. After
this step, `node.content` is a proper array of mdast nodes (possibly containing
nested `enscribeTag` nodes).

**Inner processor:** Created by `enscribeInterpreter` and passed as the
`{ processor }` option. It runs the same parser plugins as the outer
processor — `remarkParse` and `enscribeParser()` (remark-math, remark-gfm,
then `remarkEnscribe`) — but does NOT include `remarkRecursiveContent` (this plugin), the
normalization pass, or any structural plugins. Recursion into nested tags
is handled by the plugin's own tree walk. (The structural plugins all run
on the outer tree, after normalization has rewritten any delegated-parser
nodes produced on either surface.)

**Paragraph unwrapping:** Pipe text that resolves to a single paragraph is
unwrapped to its inline children for **phrasing** elements (a `<p>` is invalid
inside, e.g. `<em>`) — the node's content becomes `[text("emphasized text")]`,
not `[paragraph([text("emphasized text")])]`. Whether the wrapper is kept is
governed by the element's **content model** (flow / phrasing / tight-loose),
*not* by the paragraph count: **flow** elements (a `<p>` is valid inside, e.g.
`<abstract>`) keep the wrapper so a single paragraph matches the multi-paragraph
case; **tight/loose** elements (`<item>`) keep a single paragraph bare but wrap
multiple. The content-model property and the wrapping rule are defined in
`notes/specs/shape-tokens.md` §"Content model and single-paragraph wrapping";
the interpreter consumer is `notes/specs/interpreter.md` §6.2.

> **Status (#326) — landed.** The unwrap is gated on the element's content model
> (via `FLOW_TAGNAMES`, derived from `content.shape.contains`), not the paragraph
> count: phrasing unwraps a single paragraph, flow keeps the `<p>` (so a
> single-paragraph `<abstract>` renders wrapped). The flow goldens were
> re-baselined to the wrapped render when the gate landed.

**Depth limit:** Maximum recursion depth is 10. Nodes that would exceed this
are converted to `enscribeParseError` nodes with `subtype: 'max-recursion-depth'`.

**Parser-stage error nodes.** Max-recursion-depth is one source of
`enscribeParseError`; the parser also produces `enscribeParseError` for
unknown escape sequences and for empty / unterminated `^{}` and `_{}`
shortcuts, and produces `enscribeTagError` for unterminated long-form
constructs and for long-form openings the grammar rejects. Those nodes
are rendered as visible markers by the interpreter's compile-step
handlers (`notes/specs/interpreter.md` §11.5), honoring the
always-renders guarantee.

**Cross-reference:** `notes/specs/recursive-content-spec.md` for the full design,
including the mixed-content (escape-errors) path.

---

## 4. Stage 3: mdast transforms

A sequence of mdast-transform plugins runs in order: document-type resolution
(`enscribeDocTypeResolve`, #200 — resolves the document class and stamps `<meta
type>` so the structural plugins can branch on it), then the normalization pass,
then configuration discovery, then the structural plugins (website structuring, book structuring,
article structuring, section nesting, and list structuring), then the minipage
guard (#115; a no-op except on a sealed minipage sub-run), then the semantic
plugins (citation index, the opt-in table-cell passes — table-cell-parse and
html-table-cells, the `<data>` asset index and asset resolution (#190), notes,
numbering, apply-numbers, xref-resolution, cite-resolution, note-placement,
bibliography). (Strict-mode resolution runs
earlier still, before recursive-content — see §0/Stage 2.) Each is registered on
the unified processor in this order and runs as a unified transform during the
`processor.run()` step. The per-plugin detail follows in §4.0–§4.10; book-structuring is in §4.2.5, the
opt-in table-cell passes in §4.4.5 / §4.4.6 (#21/#105, #108; full detail in
`interpreter.md` §3.5.5 / §3.5.6), and a list's one shape, made at the gate, is in `lists.md`.

### Phase 0 — Normalization

#### 4.0 enscribeNormalizeToCanonical

(Exported as `enscribeNormalizeToCanonical`; `enscribeNormalizeMarkdown` is a
backward-compat alias of the same plugin.)

**When:** Early in Stage 3 — `enscribeDocTypeResolve` (#200) runs first, immediately
after `remarkRecursiveContent`: it resolves the document class and stamps `<meta
type>` on the tree so the structural plugins below can branch on it; this
normalization gate runs next. By this point both the outer `remarkParse` run and
the inner one (inside `remarkRecursiveContent`) have completed, so every
delegated-parser node and every pipe-content subtree is present on both surfaces.

**What it does:** The single normalization gate. It coerces *every* authored form
to its canonical eHTML shape, so downstream structural and semantic plugins see
exactly one representation per construct. Settled principle: *delegate the lexer,
own the node identity*.

It is **not** a fixed-size pass: it is an **ordered array of
`{ predicate, normalize }` rule groups**, walked per node with **first-match**
semantics (`.find()` — at most one group fires per node, so group order is
load-bearing). The groups — not a number to memorize — fall into these families:

- **Delegated-parser nodes → canonical tags** (the mapping table below):
  `remark-math` / `remark-gfm` nodes become canonical math / table `enscribeTag`
  nodes.
- **Sigil tagnames → vocabulary names** via the tagname↔sigil cipher
  (`#`→`section`, `$`→`inline-math`, `` ` ``→`inline-code`, …).
- **Shorthand expansion** via the shared expansion map
  (`lib/shorthand-expansions.js`, `createShorthandRegistry`): the book-part family
  (`<chapter>`→`<book-part book-part-type="chapter">`, gated on book context) and
  the DSL shorthand family (`<mermaid>`→`<diagram mermaid>`, `<csv>`→`<table csv>`,
  `<align>`→`<display-math align>`),
  with later-wins+warn clobber and reserved-name rejection (conditional shorthands
  — the book-context `<glossary>` — exempt).
- **A host's leading word in canonical form:** `<a>`'s URL positional becomes
  `href`; display math's environment word drops an explicit default and reads a
  starred word as the word with `-numbered` (`format-words.md`, "The math
  environments").
- **Kwarg → child-tag lifts** for structured-element tags (`<meta>` / `<author>`),
  `<config>`, and frameable tags (the shared `caption` / `title` lift).
- **Markdown inline lifts** (`emphasis`→`<i>`, `strong`→`<b>`, …; see
  `notes/specs/idioms.md`).

The delegated-parser group's mapping:

| input node type | from | replacement |
|----------------|------|-------------|
| `inlineMath`   | `remark-math` | `enscribeTag { tagname: '$',  isOpaqueContent: true,  contentHandler: 'math' }` |
| `math`         | `remark-math` | `enscribeTag { tagname: '$$', isOpaqueContent: true,  contentHandler: 'math-display' }` |
| `table`        | `remark-gfm`  | `enscribeTag { tagname: 'table', positional: ['md'], isOpaqueContent: true, contentHandler: 'table', content: <the pipe rows>, _parsedCells: <the cells> }` |
| `code`         | Markdown      | `enscribeTag { tagname: 'code-block', isOpaqueContent: true, contentHandler: 'code-block', content: <the lines between the fences>, <the attributes its first line is read with> }` |

A Markdown table is one node in two spellings. The bare table and
`<table md>…</table>` both leave the gate holding the pipe rows as `content`
(what the serializer writes back) and the cells in `_parsedCells`, read once by
`remark-gfm` (what the walkers, the HTML handler and the JATS emitter read).
The bare table's rows come from the parser (the from-markdown extension keeps
them on the mdast node); the tagged table's cells come from the gate handing
its content to the same parser, which is the gate's `processor` option. Full
detail, the pipe rule and the diagnostics: `interpreter.md` §3.1.5.

A Markdown fence is the code block the sign and the long form give, in the same
way: its text is the lines between the fences, and its first line is read by the
reader of the sign's opener (`interpreter.md`, "Fenced code: one node in three
spellings", #480).

**Dependencies:** `remarkRecursiveContent` (both outer and inner parses must
have completed).

**Must precede:** every structural plugin (Phase 1 onwards) — they all
assume one node type.

**Cross-reference:** `packages/enscribe/src/interpreter/plugins/normalize-to-canonical.js`
for the implementation; `notes/specs/interpreter.md` §3.1.5 for the
interpreter-level view.

---

### Phase 1 — Discovery

#### 4.1 enscribeConfigDiscovery

**When:** First after recursive-content parsing. The tree is still flat (not
yet wrapped in article structure).

**What it does:** Reads `<config>` blocks at root level and populates
`file.data.enscribeConfig` with their kwargs. No tree modification.

**Output:** `file.data.enscribeConfig = Map<string, string>`.

**Dependencies:** None (reads tree as-is after recursive-content).

**What must run before:** `remarkRecursiveContent` (so `<config>` node content
is parsed — config kwargs come from the tag's own kwargs, not its content, but
the tree must be stable).

---

### Phase 2 — Structural transformation

#### 4.2 enscribeArticleStructuring

**What it does:** Wraps the document in the eHTML article structure.
Partitions root children into front / body / back / root-siblings buckets
and builds `<article>`, `<article-front>`, `<article-body>`, `<article-back>`.

After this step:
```
root
  article          (always present)
    article-front  (optional; contains <meta>)
    article-body   (optional; contains all body content)
    article-back   (optional; contains <bibliography>, <note-list>)
  data             (root sibling; outside <article>)
  config           (root sibling; outside <article>; renders nothing, #578)
```

A root-level `<config>` is in no region: config discovery has read it, it renders
nothing, and both sorters set it beside the document element (`interpreter.md`
§3.3, "Region classification"). `enscribeBookStructuring` does the same for a
book or a book-part document, so a `<config>` written inside a chapter does not
end the chapter.

**Title.** The article title is promoted from the `<title>` inside `<meta>` to
`<article-title>`. A markdown heading is a *section*, never the title (see
`idioms.md`), so a document with no `<meta>` title has **no** article title —
left blank, a valid authoring choice, not an error. (`index.emd`, a `#`-headed
page with no `<meta>` title, is a live example.) On JATS export a missing title
is filled with a placeholder — see Stage 5′ below.

**Dependencies:** `remarkRecursiveContent` (needs parsed content to read
`<meta>` internals). `enscribeConfigDiscovery` has already run (no dependency
between them — ordering is arbitrary).

**Book and book-part documents:** handled by `enscribeBookStructuring`
(`c7b2b75`), which runs immediately before this
plugin in the pipeline. When `<meta type=book>` or `<meta type=book-part>`
is at root, the book-structuring plugin wraps the tree first; this
article-structuring plugin then detects the already-book-wrapped tree
via its early no-op check and skips silently.

#### 4.2.5 enscribeBookStructuring

**Source:** `packages/enscribe/src/interpreter/plugins/book-structuring.js`

**Purpose:** Wrap the root children of a book document into the eHTML
book structure: `<book>` containing `<book-front>`, `<book-body>`, and
`<book-back>`. Parallel to `enscribeArticleStructuring` for the BITS
book DTD shape.

**When it runs:** before `enscribeArticleStructuring`. For
`<meta type=article>` (or absent `type`) documents it returns silently;
for `<meta type=book>` / `<meta type=book-part>` it transforms the tree.

**Region routing by `book-part-type`:**

| book-part-type | Placement |
|---|---|
| chapter, part, introduction, conclusion, other | book-body |
| preface, foreword, dedication | book-front |
| appendix, glossary, colophon, afterword | book-back |

See `book-part.md` §"Where book-parts appear" for the full table.

**Body absorption:** the parser produces `<chapter | Title>` as a tag
with title content; subsequent paragraphs sit as root-level siblings.
The plugin gathers those siblings into the chapter's content (the
`<chapter | Title>\nbody...\n<chapter | Next>` authoring pattern),
after making the chapter's title element from the tag's own content.
Every book part leaves this step with a `<meta>` holding its
`<book-part-title>` — empty when the part has no title (the title rule,
`interpreter.md` §3.4).

**Per-chapter authorship:** an `<author>` child inside a book-part is
synthesized into a per-book-part `<meta>` wrapper (the edited-volume
case).

**Companion configurable knobs** (added in the same slice; documented
under the consuming plugins below):
- `<config counter-reset-scope>` — controls per-chapter numbering
  resets. See §4.6 `enscribeNumbering`.
- `<config note-scope>` — controls per-book-part footnote collection.
  See §4.9 `enscribeNotePlacement`.

#### 4.3 enscribeSectionNesting

**What it does:** Converts the flat body content into a nested section tree.
Each `section` / `sub-section` / `sub-sub-section` tag becomes a parent that
contains the content following it until the next peer or parent section.
Section titles (the tag's own content, pipe or long form) are promoted to
`section-title` / `sub-section-title` / `sub-sub-section-title` child
elements — always, an empty one for an untitled section (the title rule,
`interpreter.md` §3.4).

**Dependencies:** `enscribeArticleStructuring` (sections must be inside
`article-body` for the walk to operate on the right content array).

**Tree shape after this step (example):**
```
article-body
  section
    section-title
      text("Introduction")
    paragraph(...)
    sub-section
      sub-section-title
        text("Background")
      paragraph(...)
  section
    section-title
      text("Methods")
    ...
```

---

### Phase 3 — Semantic processing

#### 4.4 enscribeDataIndexes (buildCitationIndex + buildAssetIndex)

**What it does:** ONE `collectDataNodes` harvest (wave-1 walk merge) collects the
`<data>` nodes wherever they sit in the tree — at root level in an article, nested
inside `<book-body>` in a book — and feeds BOTH index builders in order:
`buildCitationIndex` walks the harvested nodes' `<library>` children, reads
citation data (BibTeX or CSL-JSON) from inline content or `src=` files, and stores
a citation-js `Cite` instance in `file.data.enscribeCitations`; then
`buildAssetIndex` (#190, formerly its own identical re-walk at step 4.4.7)
harvests embedded `<fig>` / `<dataset>` declarations from the same live node
references into `file.data.enscribeAssets` and STRIPS each declaration from its
`<data>` (an un-stripped declaration would consume a figure number). Called as one
index-build step in `index.js` via the anonymous wrapper `enscribeDataIndexes`.
The exported `enscribeLibraryLoad` plugin wrapper is kept for external callers.

**Order rules the fused step keeps** (stated at the registration site): citation
before asset — both builders unshift visible error nodes at the same body target,
so consumer order is the rendered error-block order and the `file.messages`
order; the harvest hands LIVE node references (the strip mutates them in place);
the harvest runs after the minipage guard, which blanks boxed `<data>`/`<library>`
in sealed sub-runs (#411). The misplaced-library classifier walk stays separate —
it descends INTO `<data>`, a different traversal than the harvest.

**Format word.** A `<library>`'s payload language is named by the leading format
word — the positional (`<library bibtex | …>`) or the legacy `format=` kwarg. A
named, known format becomes a citation-js `forceType`; omitted → citation-js
auto-detects (the default). This is the storage-host form of the format-word
convention (`notes/specs/format-words.md`).

**Storage host (#24 reframe).** `<library>` (and its `<data>` container) is a
**storage host on the language axis** — purpose `storage`, the format word naming
the payload language, the body the verbatim payload — *not* a `STRUCTURED_ELEMENTS`
member. The language/host model owns the payload; the container shape of `<data>`
stays the open #24 question. See `DESIGN.md` §"The two axes: host and language".

**Output:**
```js
file.data.enscribeCitations = {
  cite: Cite,          // citation-js instance; all entries (possibly none)
  order: [],           // filled by enscribeCiteResolution
  style: string,       // CSL style (from config or default)
  incomplete: boolean, // a declared source, or an entry, was not read (#539)
}
```

**Dependencies:** `enscribeConfigDiscovery` (reads `citation-style` from
config). It does **not** require a structuring step to have relocated `<data>`:
the deep-collect finds `<data>` at root (article) or in `<book-body>` (book).

**No-library case:** If no `<library>` is declared inside a `<data>` block,
`file.data.enscribeCitations` is not set — unset means exactly that (#539). A declared
library that loaded nothing still sets it (with no entries, and `incomplete: true`).
Bibliography is then a no-op; cite resolution is **not** (#395) — every authored `<cite>`
renders a visible `__cite-error` marker (always-renders: an authored citation never
silently renders empty).

#### 4.4.5 enscribeTableCellParse

**Source:** `packages/enscribe/src/interpreter/plugins/table-cell-parse.js`

**What it does:** Opt-in parsing of DATA-format table cells (`<table csv|tsv|json|yaml>`; a
Markdown table is not one, its cells were read at the gate) as
Enscribe inline markup — `+parse-text` / `-parse-text` / `parse-columns="…"`, or a
doc-wide `<config parse-data-tables=true />` (per-table wins). Parsed cells are
stamped on `node._parsedCells`; a no-op otherwise (byte-identical). Runs here —
after the citation index, **before** notes / numbering / cross-references — so a cell
`<note>` / `<xref>` / `<cite>` is tree-resident for the resolution passes (the
shared walkers descend `_parsedCells`). Full detail: `interpreter.md` §3.5.5.

**Dependencies:** a stable post-structuring tree; reads `<config
parse-data-tables>`. Must precede the registration walk (steps 4.5+4.6).

#### 4.4.6 the #108 raw-HTML-grid branch (rides 4.4.5's walk)

Since the wave-1 walk merge, `enscribeHtmlTableCells`' stamp (`stampHtmlTable`,
still homed in `html-table-cells.js`) is the SECOND branch of 4.4.5's one `table`
walk: it re-resolves Enscribe inline inside a no-format raw-HTML `<table>` (the
escape-hatch grid) by parsing it and stamping `node._htmlTable` (the #106 shape) —
closing the JATS-import → render round-trip for complex tables, and making a
hand-authored raw-HTML grid's cells first-class. The two branches are mutually
exclusive on the format positional (data-format vs no-format), and the cell-parse
branch runs first (its `_parsedCells` stamp is read by this branch's guard). A
no-op for any table that is not a raw-HTML grid. Full detail: `interpreter.md`
§3.5.6.

#### 4.4.6.5 enscribeContentModel

**What it does:** Checks every tag's content against the kinds its entry
declares (`notes/specs/shape-tokens.md` §"What a tag may hold is checked"). A
tag holding a kind it may not hold gets one mark in the page and one warning; a
heading that stands where no section may stand becomes an ordinary line (a
paragraph), giving back any blocks section nesting put in it.

**Dependencies:** after `enscribeTableCellParse` (a data table's cells are parsed)
and so after the gate (a `<list>` and a `- item` list are one tag, #484); before numbering (a heading shown as a line is
never numbered). Render pipeline only.

#### 4.4.6.7 enscribeHeadingAddresses

**What it does:** Gives each heading its address on the page, and each title the
target and name of the sign that shows it (`toc-and-numbering.md`, "A heading's
address"). The one step that makes an address; every contents list, rail and page
of a book reads it.

**Dependencies:** after `enscribeTableCellParse` (an id the author wrote in a cell
is given to no heading) and `enscribeContentModel`. Render pipeline only.

#### 4.4.7 enscribeAssetResolution

**Source:** `packages/enscribe/src/interpreter/plugins/asset-load.js`.

**What it does:** Resolves each reference to a stored asset, `src="@id"`, against
the asset the 4.4 index stored, and gives it to the tag that names it (#190, #313):
- a `<fig>` gets the picture, a `data:` URI (embedded) or the (assembly-rebased)
  path (external), and keeps the figure's caption, numbering and cross-reference
  behavior;
- a `<diagram>` gets the dataset's text as its source;
- a `<code>` gets the dataset's text as its code, and a `<code-block>` gets it as a
  block of code that keeps its lines.

A reference it cannot resolve becomes an error box (`__asset-error`) and a message.
A `<table src="@id">` is not read here: the table's own step reads it (4.4.5).

It walks the tree with the shared walker (`discover`, `core/walkers/discover.js`), so a
reference written in a table's cell, or in a caption a table carries (a `<code src="@id">`
in a pipe table's cell, say), is resolved, or shown as an error, as one in a paragraph
is (#476). It writes no descent of its own.

**Dependencies:** runs after the asset index (in `enscribeDataIndexes`, 4.4) and
after `enscribeTableCellParse` (4.4.5), because a data table's cells exist only once
that step has read them; must precede numbering, so a resolved asset numbers as a
figure.

#### 4.5 note registration (rides 4.6's walk — the merged step)

**What it does:** Registers note elements (record-only): `registry.assign('note',
id, { numbered: true })` for each `<note>` node, storing `{ node, entry }` pairs
in `file.data.enscribeNotesPending`. `<note>` nodes **stay in the tree** through
steps 4.7–4.9 so that any cross-references/cites inside note bodies are resolved before
placement. Actual marker splicing and note-list injection happen in
`enscribeNotePlacement` (step 4.10).

Since the wave-1 walk merge there is no standalone registration walk in the main
pipeline: the note visitors (built by `buildNoteRegistration`, notes.js) ride
`enscribeNumbering`'s ONE discover walk — disjoint visitor keys, both
register-only, per-type registry sequences. DISCOVER-BRANCH ONLY: a scoped
document (`counter-reset-scope` chapter/section) keeps notes' own discover walk
beside `walkWithScope`, which stamps `_scope` on the nodes it visits, and note
registration must not acquire that stamp. Both of numbering's walks reach a table's cells by
the shared descent (`descendCarried`, `core/walkers/cell-descent.js`): a float in a
cell is numbered under a scoped counter as under none (#475). `enscribeNotes`
remains a standalone public plugin composing the same visitor builder.

**Output:** `file.data.enscribeNotesPending` (array of `{ node, entry }` pairs);
registry note entries with slots claimed (numbers assigned later by step 4.6.5).

**Registry:** `registry.assign('note', id, { numbered: true })` per note node.
Sequential numbers are assigned in `enscribeApplyNumbers` (step 4.6.5).

**Dependencies:** `remarkRecursiveContent` (note content must be parsed mdast),
`enscribeSectionNesting` (tree structure stable).

#### 4.6 enscribeNumbering

**What it does:** Registers `$$` (display-math), `figure`, and `table` nodes
with the registry (record-only); registers `section`, `sub-section`, and
`sub-sub-section` nodes for cross-reference lookup; and registers code-block
sigil nodes (tagname `` ``` ``) under registry type `code` for cross-reference
lookup. Stores `{ node, entry }` pairs for numbered elements in
`file.data.enscribeNumberingPending`.

**Registered types:**

| visitor tagname | registry type | numbered? | purpose |
|-----------------|---------------|-----------|---------|
| `$$`            | `equation`    | yes (config-overridable) | sequential equation numbering |
| `figure`        | `figure`      | yes (config-overridable) | sequential figure numbering |
| `table`         | `table`       | yes (config-overridable) | sequential table numbering |
| `section`, `sub-section`, `sub-sub-section` | `section` | no | label-index entry for `<xref @sec:...>` (AUD-09) |
| `` ``` ``       | `code`        | no | label-index entry for `<xref @code:...>` (G4 / AUD-09) |

Section and code-block entries are `numbered: false` — they land in the
registry's label index (when their `id` contains `:`) so `findByLabel()` can
resolve them, but they do not get a sequential display number.

**Output:** `file.data.enscribeNumberingPending`; registry entries for numbered
elements (numbers not yet assigned); `node.registryType` set on each numbered node.

**Dependencies:** hosts step 4.5's note registration in the same walk (wave-1
merge; on the unscoped branch note and element visitors interleave in document
order — immaterial, since each registry type numbers in its own insertion
order, which is document order under either shape).

**Numbering decision:** specified once, in `interpreter.md` §3.7 (the tag's own
flag wins over the document's `number-*` setting).

---

#### 4.6.5 enscribeApplyNumbers

**What it does:** Assigns sequential display numbers to all registered numbered
elements in a single ordered pass, then writes them back to nodes.

**Calls:**
1. `registry.numberRegistry()` — assigns `entry.number` for all registered entries.
2. `fillNumbering(file)` — sets `node.computedNumber = entry.number` for each entry
   in `file.data.enscribeNumberingPending`.

**Output:** `node.computedNumber` set on all registered numbered elements.

**Dependencies:** the merged registration walk (steps 4.5+4.6, one traversal)
— all registration must be complete before numbering is computed.

**Must precede:** `enscribeXrefResolution` (step 4.7) — cross-reference resolution reads
`entry.number` when building reference display text.

#### 4.7 enscribeXrefResolution

**What it does:** Replaces every `<xref>` node with a `__xref-marker` (target
found in label index) or `__xref-error` (target not found) internal node.

**Dependency on numbering:** Must run after `enscribeApplyNumbers` (step 4.6.5)
so that all numbered elements have `computedNumber` set and their colon-ids are
in the label index.

**Reference text:** Computed from the id prefix and the entry number. Known
prefixes (`eqn`, `fig`, `note`, `tab`, `sec`, etc.) produce labeled text
("equation 3", "figure 1"). Unknown prefixes produce just the number. Unnumbered
targets produce their title (a section or book part) or the label-tail. Config
key `xref-prefix-{prefix}` overrides. `format=number` produces the number alone
(interpreter.md §3.9).

**Known limitation:** Only colon-ids are referenceable. Non-colon ids produce
`__xref-error`.

#### 4.8 enscribeCiteResolution

**What it does:** Replaces every `<cite>` node with `__cite-marker` and/or
`__cite-error` internal nodes. Builds `citations.order` (first-cited key order).

**Dependency:** `buildCitationIndex` (step 4.4; needs `file.data.enscribeCitations`).
If citations were not loaded (no `<library>`, or every source failed), every `<cite>`
is replaced with `__cite-error` carrying its authored keys (#395 always-renders) —
never a no-op pass-through to an empty element.

**Citation items:** Read from `node.rawArgs`, the arguments region kept verbatim, under the citation item grammar of `cite.md` (`<cite @Smith2020>`, `<cite @Smith2020, @Jones2019>`, `<cite see @Smith2020, pp. 33-35; @Jones2019, ch. 1>`). A node with no `rawArgs` (a synthesized tree) gives its keys through `node.atRefs`, `node.positional` (bracketed form: `<cite [@Smith2020, @Jones2019]>`, `@` stripped per item), `node.content` as string (pipe form), or parsed content text (defensive path).

**Mixed case:** When some keys are found and some missing, the replacement is
`[__cite-marker, __cite-error]` — both nodes appear inline in the output.

---

#### 4.9 enscribeNotePlacement

**What it does:** Splices `__note-marker` nodes in place of `<note>` nodes,
builds `__note-list-item` nodes from the now-resolved note content, and injects
a `__note-list` into `<article-back>`.

**Why after cite-resolution:** `<note>` nodes were left in the tree through
steps 4.7–4.8 so that any cross-references/cites inside note bodies were resolved. By
step 4.9, note content arrays contain `__xref-marker`/`__cite-marker` nodes
instead of raw `<xref>`/`<cite>` tags.

**Output:** `<note>` nodes replaced by `__note-marker` nodes; a `__note-list`
node containing `__note-list-item` nodes prepended to `article-back.content`.

**Tree walk:** Uses `walkReplace()` from `core/walkers/walk-replace.js`.

**Dependencies:** `enscribeCiteResolution` (step 4.8; note content must be
resolved), `enscribeApplyNumbers` (step 4.6.5; `entry.number` must be set).

---

#### 4.10 enscribeBibliography

**What it does:** Renders the list of the works the document cites (every work of its
libraries for an authored `<bibliography type=full>`) via citation-js and injects
a `__bibliography` node into the back-matter region — `<article-back>` for an
article, `<book-back>` for a book. If the author placed an explicit
`<bibliography>` tag, it is replaced in-place. Otherwise, the bibliography is
appended (pushed) to the back-matter region. A book gets a single
document-wide bibliography in `<book-back>`; per-chapter bibliographies are a
deferred post-alpha option (see GitHub Issues). The heading text is `References`
by default, overridable with the `bibliography-heading` config key (HTML-escaped,
since the heading is emitted as a raw node).

**Dependency:** `enscribeCiteResolution` (needs `citations.order` to be
populated with the first-cited key list).

**Empty case:** If a list holds no work, an author-placed `<bibliography>` tag shows a
placeholder under its heading; nothing is injected where none was placed.

**id injection:** Each `.csl-entry` div in the bibliography HTML gets
`id="ref-{KEY}"` injected, enabling hover-preview JavaScript to locate
entries by key.

---

## 5. Stage 4: mdast → hast

**Function:** `toHast(tree, { handlers: { enscribeTag: tagHandler }, allowDangerousHtml: true })`
from `mdast-util-to-hast`.

**Not remark-rehype:** The interpreter uses `mdast-util-to-hast` directly.
`remark-rehype` is not installed. The compile step is registered as
`this.compiler` (the standard unified stringify API), not as a rehype plugin.

**What `toHast` does:**

- Standard mdast node types (paragraph, emphasis, heading, etc.) are converted
  by built-in mdast-util-to-hast rules.
- `enscribeTag` nodes call the custom handler registered in `handlers.enscribeTag`.
- Parser-stage error nodes (`enscribeTagError`, `enscribeParseError`) are
  rendered by dedicated compile-step handlers as visible markers
  (`<parse-error>` / `<tag-error>`), honoring
  the always-renders guarantee — see `notes/specs/interpreter.md` §11.5.

**The custom handler** dispatches through:

1. INTERNAL_REGISTRY (plugin-created nodes like `__note-marker`)
2. Vocabulary lookup (via sigil translation + `vocabulary.get(key)`)
3. HANDLER_REGISTRY (for `interpreter_strategy: handler` entries)
4. Schema dispatch (for `interpreter_strategy: schema` entries)

For schema elements, hast properties are built from vocabulary attribute
mappings; children are converted from the node's content array.

For handler elements (math, figure, table, code), dedicated handler functions
build the hast tree directly.

`allowDangerousHtml: true` is required for:
- KaTeX HTML output (emitted as raw hast nodes)
- Citation HTML from citation-js (may contain markup like `<i>`)
- Table raw HTML escape-hatch mode
- Bibliography HTML

**See also:** `notes/specs/interpreter.md`, section 5 (Handler dispatch) and
section 6 (Schema dispatch) for full dispatch details.

---

## 6. Stage 5: Asset injection

**When:** After `toHast()` produces the hast tree, before formatting/serialization.

**What:** CSS and JavaScript nodes prepended to `hast.children` by **nine
injectors** in a fixed order. Each `unshift`s, so the call order is the *reverse*
of the final node order, and each is a no-op when its feature is unused (default
document → byte-identical). In call order:

1. **ToC** — table-of-contents nav (#218 config listing or the legacy `toc`
   option) + the contents-listing CSS when a config listing rendered; yields the
   `tocType` / `configTocShape` the book scripts gate on.
2. **Margin layout** — `MARGIN_CSS` + margin column (#33 / #333) when a note is
   relocated into the margin: `note-position=margin` (every note) or a per-note
   `<note position=margin>`.
3. **Strict-mode flag** — the #36 flag CSS, only on a non-`off` rung
   (`sigil`/`canonical`).
4. **Book scripts** — chapter-nav (opt-in, book ToC) → on-this-page (book right
   rail) → scroll-spy (any ToC sidebar).
5. **Document fonts** — see below.
6. **Theme** — theme `:root` overrides, after the fonts so they win the cascade;
   unknown theme warns and falls back (no injection).
7. **KaTeX CSS** — see below.
8. **Hover preview** — see below.
9. **External-DSL assets** — mermaid / abc per used DSL; a `static` DSL is
   collected and replaced *after* formatting.

The order is load-bearing (the compiler flags it "do NOT reorder"): ToC nav + its
CSS first (asset CSS/JS sit outside the layout wrapper), CSS before JS, the book
scripts in the order above, theme after fonts, and the static-DSL replacement
after `rehypeFormat` (so the formatter cannot reflow the inlined SVG). The four
core categories below give the per-mode detail.

**Document fonts:** Prepended on every document unless `documentFontsCss:
'skip'`. In `'inline'` mode: a `<style>` of base64 `@font-face` rules (Inter +
Source Code Pro; self-contained, ~190 KB). In `'link'` mode: a `<link>` to the
document-fonts CDN (`DOCUMENT_FONTS_CDN_URL`, a Google Fonts `css2` request).
Default `'inline'` when `embedResources: true`, else `'link'`.

**KaTeX CSS:** Prepended if the hast tree contains `inline-math` or
`display-math` elements. In `'inline'` mode: a `<style>` block with the full
KaTeX CSS (font URLs replaced with base64 data URIs). In `'link'` mode: a
`<link>` to the CDN. In `'skip'` mode: nothing. Default `'inline'` when
`embedResources: true`, else `'link'`.

**Hover preview assets:** Prepended if the hast tree contains any of:
- `<sup>` elements with `data-note-id` (note markers)
- `<a>` elements with `class="xref"` (resolved cross-references)
- `<cite>` elements with `class="cite"` (resolved citations)

In `'inline'` mode: one `<style>` (Tippy.js CSS + hover-preview.css) and one
`<script>` (Popper.js + Tippy.js + hover-preview.js init script). In `'link'`
mode: CDN `<link>` and `<script src>` elements plus local files inline.

**Lazy loading:** All asset content is read from disk on first use and cached
in module-level variables. The assets are not read at all when not needed
(no math → no KaTeX CSS read; no notes/cross-references/cites → no hover assets read).

---

## 7. Stage 6: Serialization

**Functions:** `rehypeFormat()(hast)` then `toHtml(hast, { allowDangerousHtml: true })`.

**`rehypeFormat`:** Adds indentation and newlines to block-level elements.
Leaves inline content, `<style>` bodies, and `<script>` bodies unchanged.
Result is human-readable HTML.

**`toHtml`:** Serializes the hast tree to a string. `allowDangerousHtml: true`
is required to emit raw-node values verbatim (KaTeX output, citation HTML).

**Output:** A UTF-8 HTML string. Not a full HTML document (no `<html>`,
`<head>`, `<body>` wrappers). The output is a fragment intended to be embedded
in a host page, or used as a standalone body content block.

---

## 8. Plugin ordering and dependencies

The full plugin roster — each plugin's dependency ("must run after") and what it
produces — is the **plugin roster** in `notes/specs/pipeline-contract.md` (the
single source, verified against `index.js`). The load-bearing ordering
constraints are called out below.

**Critical ordering constraints:**

- `remarkRecursiveContent` must precede all structural plugins. Structural
  plugins read node content (e.g., `<meta>` internals, note content) as parsed
  mdast arrays; they cannot work with raw strings.
- `enscribeNormalizeToCanonical` must precede every Phase 1+ plugin. After
  normalization, the structural and semantic plugins only ever see
  `enscribeTag` nodes — never raw `inlineMath`, `math`, or GFM `table` nodes.
  Running any structural plugin first would mean some code paths see two node
  representations for the same construct.
- `enscribeApplyNumbers` must precede `enscribeXrefResolution`. Cross-references
  look up by label; labels are only in the registry after `numberRegistry()` has
  assigned numbers and `fillNumbering` has written them to nodes.
- `enscribeCiteResolution` must precede `enscribeBibliography`. The bibliography
  assembles from `citations.order`, which is populated during cite resolution.
- `enscribeCiteResolution` must precede `enscribeNotePlacement`. Note bodies
  may contain `<cite>` tags; those must be resolved before note content is moved
  to article-back.
- `buildCitationIndex` must precede `enscribeCiteResolution`. Cite resolution
  needs the citation-js instance.
- `enscribeContentModel` must follow `enscribeTableCellParse` and precede `enscribeNumbering`.
  A list is one tag from the gate on (#484); before the cell parse a data
  table's cells are a string; after numbering a heading it shows as a line would
  already carry a number.

---

## 9. Configuration

### 9.1 Plugin options

`enscribeInterpreter(options)` accepts:

| option | type | default | description |
|--------|------|---------|-------------|
| `embedResources` | `boolean` | `false` | Master switch for the two resources enscribe would otherwise inline (document fonts, KaTeX CSS). `false` links them externally (lean); `true` inlines them (self-contained). The per-resource options below override it. Does **not** affect `hoverPreviewMode` or `dslMode`. |
| `documentFontsCss` | `'inline' \| 'link' \| 'skip'` | `embedResources ? 'inline' : 'link'` | Document-fonts (Inter, Source Code Pro) delivery |
| `katexCss` | `'inline' \| 'link' \| 'skip'` | `embedResources ? 'inline' : 'link'` | KaTeX CSS delivery mode |
| `hoverPreviewMode` | `'inline' \| 'link' \| 'skip'` | `'inline'` | Hover preview asset delivery |
| `assetsDir` | `string \| null` | `null` | Base directory for `src=` file paths |

`assetsDir` is required when using `<library src="...">` or `<table src="...">`.
Without it, those elements produce warnings and skip the external file.

**Migration (an earlier change).** The defaults for document fonts and KaTeX CSS
flipped from inline (self-contained) to external `'link'` — output is leaner but
now references the font and KaTeX CDNs. Set `embedResources: true` to restore the
prior self-contained output, or set `documentFontsCss`/`katexCss` individually
(they override `embedResources`). DSL libraries (`dslMode`) and hover-preview
(`hoverPreviewMode`) are *not* driven by `embedResources` and keep their prior
defaults (`'skip'` and `'inline'`); the browser entry (`src/interpreter/browser.js`) sets
them to `'live-link'` and `'link'` independently.

### 9.2 Document-level config

Authors can override pipeline behavior with `<config>` tags in the document.
These are processed by `enscribeConfigDiscovery` and stored in
`file.data.enscribeConfig`.

| key | type | consumed by | effect |
|-----|------|-------------|--------|
| `citation-style` | CSL style name, a style citation-js has, or a CSL file's path or web address | `buildCitationIndex` | Citation format (default: `apa`) |
| `number-equations`, `number-figures`, … (one per numbered kind) | `'true'` \| `'false'` | `enscribeNumbering` | Which elements of that kind are numbered: every one, or none; with no setting, those with a label (`interpreter.md` §3.7, the one rule) |
| `bibliography-heading` | string | `enscribeBibliography` | Override the bibliography heading text (default: `References`) |
| `xref-prefix-eqn` | string | `enscribeXrefResolution` | Override "equation" word in cross-reference labels |
| `xref-prefix-fig` | string | `enscribeXrefResolution` | Override "figure" word in cross-reference labels |
| *(other `xref-prefix-*` keys)* | string | `enscribeXrefResolution` | Override any prefix word |

Config values are strings; a bare boolean flag (`<config toc />`) is stored as
`'true'`. How the `number-*` values are read is specified in `interpreter.md` §3.7.

---

## 10. Data flow examples

### 10.1 A plain paragraph

**Source:**
```
Some prose text.
```

**Stage 1 (remarkParse):**
```js
{ type: 'paragraph', children: [{ type: 'text', value: 'Some prose text.' }] }
```

**Stages 2–3:** No `enscribeTag` nodes involved; no transformation.

**Stage 4 (toHast):** Built-in mdast-util-to-hast rule:
```js
{ type: 'element', tagName: 'p', properties: {}, children: [{ type: 'text', value: 'Some prose text.' }] }
```

**Output:**
```html
<p>Some prose text.</p>
```

---

### 10.2 An emphasized span

**Source:**
```
<em | emphasized>
```

**Stage 1:** `enscribeTag { tagname: 'em', content: 'emphasized', contentHandler: 'default' }`

**Stage 2 (remarkRecursiveContent):**
```
inner parse "emphasized" → paragraph([text("emphasized")])
→ extractFromRoot: single paragraph → return paragraph.children
→ node.content = [text("emphasized")]
```

**Stage 4 (toHast, schema dispatch for `em`):**
```
vocab.html_output.element = 'em'
convertContent: content is [text("emphasized")] (already inline, no para unwrap needed)
→ { type: 'element', tagName: 'em', properties: {}, children: [text("emphasized")] }
```

**Output:** `<em>emphasized</em>`

---

### 10.3 A numbered equation with a cross-reference

**Source:**
```
<display-math #eqn:newton>
F = ma
</display-math>

See <xref @eqn:newton>.
```

**Stage 1:**
- `enscribeTag { tagname: '$$', id: 'eqn:newton', content: ' F = ma ', isOpaqueContent: true }`
- `enscribeTag { tagname: 'xref', atRefs: ['eqn:newton'], id: null }`

**Stage 2:** `$$` is opaque; skipped. `xref` has no default content to parse.

**Stage 3 — enscribeNumbering:**
- `$$` node: `registryType = 'equation'`, `registry.assign('equation', 'eqn:newton', { numbered: true })` → `entry.number = 1`
- `node.computedNumber = 1`. id `'eqn:newton'` (contains `:`) → added to label index.

**Stage 3 — enscribeXrefResolution:**
- `registry.findByLabel('eqn:newton')` → found, `entry.number = 1`
- `computeXrefText('eqn:newton', entry, config)` → prefix `eqn` → `DEFAULT_PREFIXES['eqn'] = 'equation'` → text `"equation 1"`
- `<xref>` replaced with `__xref-marker { targetId: 'eqn:newton', text: 'equation 1' }`

**Stage 4 — toHast:**
- `$$` → `mathHandler`: KaTeX renders `F = ma` in display mode; wraps in `<display-math>` with `<equation-number>(1)</equation-number>`.
- `__xref-marker` → `xrefMarkerHandler`: `<a href="#eqn:newton" class="xref">equation 1</a>`

**Output (simplified):**
```html
<display-math id="eqn:newton">
  ...katex output...
  <equation-number>(1)</equation-number>
</display-math>
<p>See <a href="#eqn:newton" class="xref">equation 1</a>.</p>
```

---

### 10.4 A citation

**Source (assuming `<data><library>` at root with Smith2020 entry):**
```
See <cite @Smith2020>.
```

**Stage 1:** `enscribeTag { tagname: 'cite', atRefs: ['Smith2020'], positional: [] }`

**Stage 3 — buildCitationIndex:**
- `file.data.enscribeCitations = { cite: Cite([Smith2020]), order: [], style: 'apa' }`

**Stage 3 — enscribeCiteResolution:**
- `extractCiteKeys(node)` → `['Smith2020']` from `node.atRefs`
- `cite.data.find(e => e.id === 'Smith2020')` → found
- `order.push('Smith2020')` → `citations.order = ['Smith2020']`
- the citation `{ citationItems: [{ id: 'Smith2020' }] }` is recorded, in citing order (`file.data.enscribeCiting`); after the notes move, the bibliography step formats the record's citations at once with citation-js's engine (`engine.rebuildProcessorState(...)`) → `'(Smith, 2020)'`
- `<cite>` replaced with `__cite-marker { keys: 'Smith2020', html: '(Smith, 2020)' }`

**Stage 3 — enscribeBibliography:**
- `citations.order.length === 1` → bibliography is rendered
- bibliography HTML formatted, `id="ref-Smith2020"` injected
- `__bibliography` node injected into article-back

**Stage 4 — toHast:**
- `__cite-marker` → `citeMarkerHandler`: `<cite class="cite" data-keys="Smith2020">(Smith, 2020)</cite>` (raw HTML child)
- `__bibliography` → `bibliographyHandler`: `<bibliography>...</bibliography>`

**Stage 5 — asset injection:**
- `hasCiteLinks(hast)` returns true (found a `<cite>` with class `cite`)
- hover preview assets injected

---

### 10.5 A note

**Source:**
```
Here is some text.<note | This is an endnote.> More text.
```

**Stage 1:** `enscribeTag { tagname: 'note', content: 'This is an endnote.' }`

**Stage 2 (remarkRecursiveContent):**
- `'This is an endnote.'` → parsed → `[text("This is an endnote.")]` (single inline node)
- `node.content = [text("This is an endnote.")]`

**Stage 3 — note registration (register-only; rides the 4.5+4.6 merged walk):**
- `registry.assign('note', null, { numbered: true })` → `entry = { id: 'note-1' }` (number not yet assigned)
- `file.data.enscribeNotesPending = [{ node: <note>, entry }]`
- `<note>` node **stays in the tree**

**Stage 3 — enscribeApplyNumbers:**
- `registry.numberRegistry()` → `entry.number = 1`
- `fillNumbering(file)` → (no-op for notes; `enscribeNumberingPending` has equations/figures/tables)

**Stage 3 — enscribeNumbering, enscribeXrefResolution, enscribeCiteResolution:**
- The `<note>` node is still in the tree at its authored position, so any
  `<xref>` or `<cite>` tags inside `node.content` are resolved here in
  document order — by the time `enscribeNotePlacement` runs, the note's
  content array contains `__xref-marker` / `__cite-marker` nodes rather than
  raw `<xref>` / `<cite>` tags. (This single-note example has no inner
  cross-references/cites, so these steps are no-ops, but they are the reason
  `enscribeNotePlacement` runs as late as step 4.9.)

**Stage 3 — enscribeNotePlacement:**
- Splices `<note>` → `__note-marker { noteId: 'note-1', number: 1, refId: 'noteref-1' }`
- Builds `__note-list-item` with `content: [text("This is an endnote.")]`
- Prepends `__note-list` with one `__note-list-item` to article-back

**Stage 4 — toHast:**
- `__note-marker` → `noteMarkerHandler`:
  `<sup id="noteref-1" data-note-id="note-1"><a href="#note-1">1</a></sup>`
- `__note-list` → `noteListHandler`: `<note-list class="endnotes"><ol>...</ol></note-list>`
- `__note-list-item` → `noteListItemHandler`:
  `<li id="note-1"><p><sup>1</sup> This is an endnote. <a href="#noteref-1" class="note-backref" ...>↩</a></p></li>`

**Stage 5 — asset injection:**
- `hasNoteMarkers(hast)` returns true → hover preview assets injected.

---

## 11. The `file.data` namespace

The unified `VFile` is the shared data bus between plugins. The full `file.data`
field table — type, set-by, read-by — is the **`file.data` namespace** in
`notes/specs/pipeline-contract.md`.

All three are initialized as needed:
- `enscribeConfig` is set to a new `Map` even if the document has no `<config>`
  blocks (the map is just empty).
- `enscribeRegistry` is created on first `ensureRegistry(file)` call;
  the merged registration walk (4.5+4.6) is typically first.
- `enscribeCitations` is set whenever at least one `<library>` is declared inside a
  `<data>` block, whether or not it loaded (#539); unset means none is declared.

---

## 12. Asset bundling

By default (`embedResources: false`) the interpreter links document fonts and
KaTeX CSS externally — leaner output that references the font and KaTeX CDNs.
Set `embedResources: true` (or `documentFontsCss`/`katexCss` to `'inline'`
individually) for self-contained HTML that needs no network to render. See
§9.1 for the full precedence and the browser-bundle migration note.

### 12.1 KaTeX

- CSS is read from the installed `katex` npm package.
- Font `url()` references in the CSS are replaced with base64 data URIs via
  `patchKatexFontUrls()`. This makes the CSS work from `file://` URLs and
  offline environments.
- The CDN URL is pinned to the installed KaTeX version and exported as
  `KATEX_CDN_URL`.

### 12.2 Hover previews (Tippy.js + Popper.js)

- UMD bundles are read from the installed npm packages.
- Source map comments (`//# sourceMappingURL=...`) are stripped to avoid
  console warnings about missing `.map` files.
- Custom `hover-preview.css` and `hover-preview.js` in
  `packages/enscribe/src/interpreter/assets/` handle enscribe-specific
  tooltip behavior.

### 12.3 Body fonts

`patchKatexFontUrls()` is in `src/interpreter/assets/font-loader.js`. The same file also
exports `getDocumentFontsCss()` (Inter + Source Code Pro as base64-encoded
`@font-face` declarations) and `DOCUMENT_FONTS_CDN_URL` (a Google Fonts `css2`
request for the same families). `index.js` prepends one of them to the document
body per the `documentFontsCss` mode: `'inline'` emits the base64 `<style>`
(self-contained), `'link'` emits a `<link>` to the CDN (the external-by-default
case), `'skip'` emits nothing. Fonts are emitted on every document (body text is
universal) unless `'skip'`.

### 12.4 Lazy loading

All asset reads are deferred until first use. Module-level cache variables
hold `null` until the first document that needs the asset is processed. This
means:
- Processes that produce no math never read `katex.min.css`.
- Processes that produce no notes/cross-references/cites never read the Tippy/Popper bundles.

For long-running servers processing many documents, the first document in each
asset category pays the disk read cost; subsequent documents use the cached
content.

---

## 13. Internal node types

Several internal node types (`__*` tagnames) are created by structural plugins
and rendered by INTERNAL_REGISTRY handlers. They are not vocabulary elements
and cannot be authored directly.

The full internal-node table — each `__*` type, its producing plugin, and rendered
output — is the **internal node types** table in `notes/specs/pipeline-contract.md`.

The `data` and `library` tagnames (author-written) render as `null` (suppressed):
their content has been consumed by `buildCitationIndex`. As real vocabulary tags
(unlike the `__`-prefixed plugin nodes above), they are suppressed via the
`SUPPRESSED_APPARATUS` set in `interpret-plugin.js` — after the vocabulary lookup
confirms them — not via INTERNAL_REGISTRY (see `interpreter.md` §5.1–5.2).

---

## 14. Client-side rendering (browser library)

eHTML documents render in the browser with no build step, via the browser
entry `src/interpreter/browser.js`. It exports `render(source, options)`
— source string to HTML string — and `renderInto(target, source, options)`,
which assigns that HTML to an element. Both wrap `buildEnscribePipeline` with
browser-safe defaults (external fonts / KaTeX CSS, linked third-party
hover-preview libraries, live-link DSL); a caller can override any of them.

A pair of async variants handle documents that must fetch external sources
before the synchronous render. `renderAsync(source, options)` runs the global
pass, fetches each file the run asked for and did not have (a library, a table's
data; `delivery-modes.md` §What travels with a document), and runs again until
nothing is missing (#133, #195); `renderMasterAsync(source,
options)` fetches every file a multi-file master document's assembly reads, at
any depth, each by its one spelling (`master-document.md` §Path resolution) — it
assembles with the files fetched so far, fetches each file assembly asked for
that is not there yet, and assembles again until nothing is missing, through the
shared `assembleMasterDocument`, the same assembler the CLI `build` command uses
(§The files assembly reads; #194, #620, #633), then reads the libraries and the
tables' data the same way `renderAsync` does. Both
resolve relative `src` paths against `document.baseURI`, then run the same
synchronous pipeline over the loaded content; a source that fails to fetch
renders a visible inline error (always-renders), and each has a `…IntoAsync`
element-writing counterpart. The master's own file name (`options.masterName`;
the live shell passes the name it fetched, the editors and each website page
master theirs) heads the include chain exactly as the command line's does, so a
cycle through the master is caught at the same step live and built.
`renderMasterAsync` falls back to `renderAsync`/`render` for a source that
names no file.

For the live-editor case (#48), the built pipeline is **memoized on the resolved
options**: the build depends only on those options, not on the per-call source
(which arrives via `processSync`), so a live editor re-rendering on each
keystroke reuses one pipeline instead of rebuilding it per render. A changed
option keys a distinct cached pipeline, so a stale one is never served.
Relatedly, the shared compiler detects content assets (math, note markers, cross-reference /
cite links, DSL contract markers) in a **single tree walk** rather than one walk
per asset — both are output-neutral perf changes. tsup bundles the entry into an
ESM module and an IIFE global (`window.enscribe`); see `tsup.config.js`.

The Node-only asset paths (font / KaTeX inlining, `.bib` / CSV / DSL `fs` reads)
are dead code under the browser defaults, but their `fs` / `path` / `url` /
`module` imports must still resolve for the bundle to build and load. esbuild's
`alias` redirects each to a throwing stub (`src/interpreter/assets/node-builtin-stub.js`):
the import resolves to a harmless binding, and a violated "never called in the
browser" invariant surfaces as a loud, specific error rather than silent
corruption. The alias is keyed in **both** specifier forms — `fs` and `node:fs`,
etc. — so `src/` may import a built-in either way (modern `node:` is preferred);
this also catches bundled dependencies that import built-ins in bare form. Making
the `node:` form reach the alias requires `removeNodeProtocol: false` in the tsup
config, because tsup otherwise externalizes `node:`-prefixed specifiers before
esbuild consults `alias` (an earlier change made the aliasing symmetric and
retired the earlier bare-only convention; the mechanism is documented in
`tsup.config.js` and `src/interpreter/assets/node-builtin-stub.js`). The
`test/bundle-load.test.js` smoke test is the runtime backstop: it builds the IIFE
bundle and loads it in a browser-like context (jsdom), failing if the bundle
throws at evaluation — the exact class of defect (a top-level `__require("fs")`)
that left the bundle unable to load in a browser.

**Live-mode assets under `renderInto`.** `renderInto` sets
the HTML via `el.innerHTML`, and the HTML spec deliberately leaves
`innerHTML`-injected `<script>` elements inert. The interactive layer enscribe
emits — Tippy/Popper hover-previews and live-link DSL bundles (mermaid / abc) —
is a set of `<script>`s, so under `renderInto` they do not run. The decided
answer is an **opt-in two-step**: `render` (or `renderInto`) produces the markup,
then `executeAssets(target)` walks the inserted subtree and re-creates each
script so the browser executes it — in document order, awaiting each external
load (the scripts carry load-order dependencies: a DSL library before its init,
Popper before Tippy before the hover init), deduplicating externals already
loaded into `<head>`, carrying on past a script that did not load, and finishing with a `mermaid.run()` kick for diagrams
injected after initial load. The library deliberately does **not** auto-execute
injected scripts: running markup-derived JS is the consumer's explicit call, not
a side effect of rendering. The in-browser editor demo (`demo/`) is the worked
example of the `render → executeAssets` pattern.

---

## 15. Cross-references

- `notes/specs/interpreter.md` — handler dispatch, schema dispatch, handler
  implementations, error handling.
- `notes/specs/recursive-content-spec.md` — recursive content parsing design.
- `notes/specs/shorthand-syntax.md` — the authoring syntax at the pipeline input.
- `notes/specs/ehtml-naming.md` — vocabulary element naming rules.
- `ROADMAP.md` and [GitHub Issues](https://github.com/enscribejs/enscribe/issues) — the release plan and future pipeline work (there is no `BUILD.md`; the build sequence lives in the roadmap and Issues).
