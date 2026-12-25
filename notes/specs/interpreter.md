# Interpreter Architecture

This document describes how the enscribe interpreter works. It covers what
the interpreter is, how its plugin chain is structured, how tags are dispatched
to hast output, and how assets are bundled. For the pipeline ordering
narrative — what runs when and why — see `notes/specs/pipeline.md`.

For the authoring syntax the interpreter consumes, see
`notes/specs/shorthand-syntax.md`. For the vocabulary elements it renders, see
`packages/ehtml/SPEC.md` and the individual entries in
`packages/ehtml/elements/`. For the recursive-content plugin
design, see `notes/specs/recursive-content-spec.md`.

---

## 1. What the interpreter is

The interpreter is the transformation layer between a parsed mdast tree and
HTML output. The parser (`@enscribejs/enscribe/parser`) produces an mdast tree in which
enscribe shorthand tags appear as `enscribeTag` nodes. The interpreter takes
that tree and produces a standalone HTML document.

The interpreter is implemented as a unified plugin, `enscribeInterpreter`,
in `packages/enscribe/src/interpreter/`. It is used with `unified` and `remark-parse`;
it registers the parser's registers itself (`enscribeParser()`, from
`@enscribejs/enscribe/parser`), in their one order, through `languageParser()`, which
hands the parser the set of tags that sit in a line of text (`pipeline.md`, "The
language's facts, handed in once"):

```js
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { enscribeInterpreter } from '@enscribejs/enscribe';

const result = await unified()
  .use(remarkParse)
  .use(enscribeInterpreter)
  .process(source);

console.log(String(result)); // HTML string
```

Internally, `enscribeInterpreter` registers — on the unified processor — the
recursive-content plugin, the normalization pass, the discovery and structural
plugins, the semantic-processing plugins (notes, numbering, apply-numbers,
xref-resolution, cite-resolution, note-placement, bibliography), and a custom
compiler. (It also registers the parser's registers on the outer processor
itself — `enscribeParser()`: remark-math, remark-gfm, then `remarkEnscribe`, in
that one order — so bare `$x$` math and bare GFM pipe tables are tokenized;
see §2 for the full plugin order and §3.1 for how the same statement is used by
the inner processor. A caller does not register `remarkEnscribe` as well: it would
be combined ahead of the Markdown extensions, so the interpreter refuses that setup,
with a message that says to remove it.) The compiler converts the final mdast tree to hast using
`mdast-util-to-hast` directly (not via `remark-rehype`, which is not
installed), then formats and serializes the hast to an HTML string.

The interpreter does not expose a streaming API or an AST object. Its output
is always a synchronously-computable HTML string (despite unified's `process`
returning a promise — the actual work is synchronous).

---

## 2. Architecture overview

The pipeline has three conceptual phases of mdast transformation, followed by
a compile step.

**Phase 1 — Discovery** (no tree mutation): Read document metadata from
`<config>` blocks; populate `file.data.enscribeConfig`.

**Phase 2 — Structural transformation**: Parse string content into mdast;
wrap the document in the eHTML article structure; nest sections.

**Phase 3 — Semantic processing**: Load citation libraries; number notes,
equations, figures, and tables; resolve cross-references and citations;
render the bibliography.

**Compile step**: Convert the final mdast to hast using `toHast()` with a
custom `enscribeTag` handler; inject CSS and JavaScript assets conditionally;
format the hast tree for readable indentation; serialize to HTML.

The plugin registration order in `enscribeInterpreter` — the full ordered
**plugin roster** (one row per wired plugin with its phase, source, purpose, and
`file.data` output) — is the single source in `notes/specs/pipeline-contract.md`,
verified against `index.js`. This section does not restate it; the ordering
rationale and the centralized-walker design property below are what it keeps.

Note that `remarkRecursiveContent` (step 1) runs before
`enscribeNormalizeToCanonical` (step 1.5). This is correct: normalization
rewrites nodes produced by the delegated parsers (`remark-math`,
`remark-gfm`), and those nodes are produced on *both* the outer surface and
the inner surface (via the inner processor inside `remarkRecursiveContent`).
Running normalize after recursive-content ensures every delegated-parser
node has surfaced before the rewrite walk. Configuration discovery (step 2)
then runs on a tree whose math and pipe-table nodes are already canonical
`enscribeTag` nodes — so it never has to know about two representations.

`languageParser` (step 0a) registers parser-level extensions — `enscribeParser`'s
remark-math, remark-gfm, then Enscribe's own syntax, in that one order, handed the
set of tags that sit in a line of text (#483) — not mdast transforms; they affect tokenization during the parse pass, and are listed here
so the wiring is visible in one place. The **fractional
step numbers** — `1.5` (`enscribeNormalizeToCanonical`), and likewise `0c`
(`resolveStrictMode`), `2.5` (`enscribeBookStructuring`), `4.5`
(`enscribeHeadingLevels`), `5.5` (`enscribeTableCellParse`), and `5.6`
(`enscribeHtmlTableCells`) — mark plugins inserted *between* the
originally-numbered steps, so the existing integer step-2 through step-12
references throughout §3 stay unchanged. `enscribeNormalizeToCanonical`'s `1.5`
matches the inline `1.5.` comment in the source
([src/index.js](../../packages/enscribe/src/interpreter/index.js)). Of the
inserted plugins, book-structuring has its own detail in §3.3.5, a list's one shape (made at the gate)
in `notes/specs/lists.md`, strict-mode in `notes/specs/strict-mode.md`, and the
opt-in table-cell passes `enscribeTableCellParse` / `enscribeHtmlTableCells`
(#21/#105, #108) in §3.5.5 / §3.5.6.

### Tree-walking is centralized in shared single-pass walkers (design property)

Enscribe tree traversal is centralized in a small set of shared
walker helpers. Plugins and output generators that walk the tree do not
write their own descent logic; they call the shared helper that matches
their walk shape (read-only discovery, in-place replacement, in-place
normalization). Each walk is **single-pass by design** — everything a
given traversal needs to accomplish is done in one pass over the tree.
Not every walk follows this yet: some plugins and output generators
still write their own descent, and #519 names the ones that miss the
content of a table's cells.

The rationale is maintainability and cohesion. Enscribe trees are not
plain mdast: an `enscribeTag` node's children live on `.content`, not
on `.children`, and opaque-content nodes (math bodies, code, DSL
payloads) must not be descended into. The standard `unist-util-visit`
does not encode either rule. Without centralized helpers, every plugin
would reinvent these descent decisions and they would drift apart over
time (as they did before consolidation — the audit history records
plugin walkers that variously skipped, descended through, or mishandled
opaque content). Routing every walk through one helper per shape keeps
the descent rules in one place and the per-plugin sites uniform.

The single-pass design has a known future pressure point: it may be
revisited if multithreading the interpreter for speed becomes
worthwhile. Multiple passes over disjoint subtrees can be parallelized
more cleanly than a single sequential pass that performs several
unrelated jobs at once. No such work is planned; this caveat is
recorded so the trade is explicit and the design is not mistaken for an
unconditional commitment to single-pass.

The shared walkers themselves live in
`packages/enscribe/src/core/walkers/` (`discover.js`,
`walk-replace.js`, `walk-normalize.js`); their per-plugin use sites are
called out in §3. The centralization originated as an
interpreter-internal property and broadened to span all consumers when
the `@enscribejs/enscribe/core` extraction made the walkers available to other
output generators (the JATS export and any future target);
the multithreading caveat above continues to apply. See
`notes/specs/core.md` for the architecture-decision record
covering this broadening and the package boundaries it sits within.

---

## 3. Plugin chain

### 3.1 remarkRecursiveContent

**Source:** `packages/enscribe/src/parser/recursive-content.js`
(imported directly by the interpreter; not re-exported by @enscribejs/enscribe/parser's
package exports).

**Purpose:** After the parser runs, each `enscribeTag` node's `content`
field holds a raw string — the text between `|` and `>` in the shorthand
syntax. This plugin feeds those strings through an inner parser pipeline
(`remarkParse` + `enscribeParser()`) to produce structured mdast arrays. After
this step, `node.content` is `Node[]` instead of a string.

**Inner processor:** An independent `unified` instance with `remarkParse` and
the parser's registers, `enscribeParser()` (remark-math, remark-gfm, then
`remarkEnscribe`), assembled through `languageParser()` like every parser the
interpreter makes, so a tag's content reads a line that holds only a tag that sits
in a line of text as a paragraph, as the document does — no structural or compile steps. It is created by `enscribeInterpreter` and
passed to this plugin via the `{ processor }` option. The inner processor
does not include `remarkRecursiveContent` itself; recursion into nested
tags is handled by the plugin's own tree walk. It also does not include
`enscribeNormalizeToCanonical` — normalization runs once on the outer tree
after this plugin has revealed every pipe-content subtree, so
delegated-parser nodes produced inside pipe content are normalized at the
same pass as those produced at the top level.

**What it touches:** Only `enscribeTag` nodes where `contentHandler ===
'default'`. Nodes where `contentHandler !== 'default'` (opaque content such
as math, code, and raw table data) are skipped entirely — but for the
attributes that are content, which it reads on every tag first: a caption, a
title or a name, read by the same inner pipeline as the tag's content and
placed as the child of its name, in the content or, beside a body kept as
written, in `parts` (`notes/specs/recursive-content-spec.md`, "Attributes
that are content"; #515, #850). The vocabulary names them (§6.1).

**Paragraph unwrapping:** The inner parser wraps prose in a paragraph node.
Whether that paragraph wrapper is kept or unwrapped is governed by the
element's **content model** — *not* by the paragraph count. "Has one
paragraph" and "is inline content" are different things: a single paragraph
inside `<abstract>` is still flow (block) content that happens to have one
paragraph, and it should wrap. The discriminator is whether a `<p>` is valid
inside the element (`notes/specs/shape-tokens.md` §"Content model and
single-paragraph wrapping"):

- **phrasing** (`contains: [inline]`, a `<p>` is invalid inside — e.g. `<em>`,
  `<section-title>`) → **unwrap** the single paragraph to its inline children.
  This is a correctness requirement.
- **flow** (`contains` includes `block`, e.g. `<abstract>`, `<blockquote>`,
  `<aside>`) → **keep the `<p>` wrapper**, so a single paragraph matches the
  multi-paragraph case (`<abstract><p>…</p></abstract>`).
- **tight/loose** (`contains: [inline, block]`, e.g. `<item>`) → a single
  paragraph stays **bare** (tight); multiple paragraphs **wrap** (loose).

So `<em | emphasized>` (phrasing) produces an inline children array containing
just the text node `"emphasized"` — not a paragraph wrapper — while
`<abstract | one sentence>` (flow) keeps `<p>one sentence</p>`.

> **Implementation status (#326) — landed.** The content model *is* read, at
> parse time: `extractFromRoot` / `applyContentModel` (in
> `parser/recursive-content.js`) gate the unwrap on the element's `contains`
> token via `FLOW_TAGNAMES`. A single-paragraph body is unwrapped only for
> **phrasing** elements; **flow** elements keep the `<p>`, so a single-paragraph
> `<abstract>` renders wrapped (`<abstract><p>text</p></abstract>`), matching the
> multi-paragraph case. The flow goldens were re-baselined to the wrapped render
> when the gate landed.

**Mixed content:** When the parser's escape processing has produced a
`(string | enscribeParseError)[]` array for `node.content`, each string
segment is parsed independently and error nodes are preserved in place.

**Recursion:** After each node's content is parsed, the plugin recursively
visits the newly revealed content to process any nested `enscribeTag` nodes.
Maximum depth is 10 (hard-coded constant `MAX_DEPTH`). Documents in practice
never approach this limit.

**Cross-reference:** `notes/specs/recursive-content-spec.md` for design rationale
and edge cases.

---

### 3.1.5 enscribeNormalizeToCanonical

**Source:** `packages/enscribe/src/interpreter/plugins/normalize-to-canonical.js`
(exported as `enscribeNormalizeToCanonical`; `enscribeNormalizeMarkdown` is kept
as a backward-compat alias of the same plugin).

**Purpose:** The single normalization gate — it coerces every *authored* form to
its canonical eHTML shape, so no downstream stage ever sees a non-canonical
node. Its work spans several rule groups (the full group structure is documented
in `notes/specs/pipeline.md` §4.0):

- **Delegated-parser nodes → canonical tags** (the mapping table below):
  `remark-math` / `remark-gfm` nodes become canonical `enscribeTag` math / table
  nodes.
- **Sigil tagnames → vocabulary names** via the tagname↔sigil cipher
  (`#`→`section`, `$`→`inline-math`, `` ` ``→`inline-code`, …).
- **Shorthand expansion** via the shared expansion map
  (`lib/shorthand-expansions.js`, `createShorthandRegistry`): the book-part family
  (`<chapter>`→`<book-part book-part-type="chapter">`, book-context-gated) and the
  DSL shorthand family (`<mermaid>`→`<diagram mermaid>`, `<csv>`→`<table csv>`,
  `<align>`→`<display-math align>`, …), with later-wins+warn clobber and
  reserved-name rejection.
- **A host's leading word in canonical form:** `<a>`'s URL positional becomes
  `href`; display math's environment word loses an explicit default (`equation`,
  when it is the one positional), and a starred word whose LaTeX form numbers is
  read as the word with `-numbered` (`align*` → `align -numbered`; with `+numbered`
  also written, a warning, and the flag decides). See `format-words.md`, "The math
  environments".
- **Kwarg → child-tag lifts** for structured-element tags (`<meta>` / `<author>`)
  and `<config>`: their data fields, as plain words. A caption, a title or a name
  is no longer lifted here: it was read as content by §3.1, already a child.
- **Markdown inline lifts** (`emphasis`→`<i>`, `strong`→`<b>`, …; see
  `notes/specs/idioms.md`).

After this pass every math, pipe-table, sigil, shorthand, and markdown-idiom
construct is one canonical node type, indistinguishable from the authored
long-form.

**Host format-word validation (#85):** as a final, observe-only step (after
canonicalization, so gate shorthands have already injected their format
positional), the gate validates each format-word host (`table`, `diagram`,
`library`, `display-math`) against `HOST_ACCEPT_SETS` (`lib/host-accept-sets.js`). A host whose
leading format word is outside its accept-set gets a located `file.message`
diagnostic and **still renders** — validation never mutates the tree or aborts.
See `notes/specs/format-words.md` §"The accept-set lives in the host" for the
mechanism and why `<data>` is excluded.

**Delegated-parser mapping:**

| input node type | from | replacement |
|----------------|------|-------------|
| `inlineMath`   | `remark-math` | `enscribeTag { tagname: '$',  isOpaqueContent: true, contentHandler: 'math' }` |
| `math`         | `remark-math` | `enscribeTag { tagname: '$$', isOpaqueContent: true, contentHandler: 'math-display' }` |
| `table`        | `remark-gfm`  | `enscribeTag { tagname: 'table', positional: ['md'], isOpaqueContent: true, contentHandler: 'table', content: <the pipe rows>, _parsedCells: <the cells> }` |
| `code`         | Markdown      | `enscribeTag { tagname: 'code-block', isOpaqueContent: true, contentHandler: 'code-block', content: <the lines between the fences>, <the attributes its first line is read with> }` |

**Markdown tables: one node, two spellings (#478).** A Markdown pipe table is
written bare, or inside `<table md>…</table>` when it needs an id, a caption
or a class. After the gate the two are the same node:

```
enscribeTag { tagname: 'table', positional: ['md'], isOpaqueContent: true, contentHandler: 'table',
              content:      '\n' + the pipe rows + '\n',
              _parsedCells: { headers, rows } }
```

- `content` is the rows as the author typed them. It is what the serializer
  behind `enscribe lift` / `lower` writes back (`<table md>` + rows +
  `</table>`); nothing after the gate parses it again.
- `_parsedCells` is the cells, read **once** by the Markdown library
  (`remark-gfm`). It is the carrier the data-format opt-in already uses
  (§3.5.5): the shared walkers descend it, and the HTML handler and the JATS
  emitter render from it. `headers` is the header row (`null` when the table
  has none) and `rows` the body rows. Both are rows of cells of one shape,
  `{ text }` or `{ inline }`, so the shared walkers (`discover`, `walkReplace`)
  reach a header cell as they reach a body cell (header row first, the order
  of the document), and a `<th>` is built the way a `<td>` is.

How each spelling gets there:

- **Bare.** `remark-gfm` read the cells at parse. It does not keep the table's
  text, so the Enscribe from-markdown extension keeps it on the mdast `table`
  node as `source` (`parser/from-markdown.js`), the way `remark-math` keeps
  `value`. The gate's rule copies it into `content`. A `table` node that
  reaches the gate without `source` came from a parser chain that reads pipe
  tables without the Enscribe extension; the gate throws.
- **Tagged.** The gate hands the content string to the document's inner parser
  (the `processor` that `remarkRecursiveContent` re-parses tag content with; the
  gate takes it as its `processor` option, and it always reads the Markdown
  register), lets `remarkRecursiveContent` parse the content of any tags in
  the cells, and stamps the cells through the same function as the bare
  table's. The gate does not run itself again on the cells: it normalizes them
  with its own in-module walk.

So pipe rows have **one reader**, the Markdown library, and what a row means
does not depend on the spelling:

- In a row every `|` is a column boundary unless it is escaped (`\|`). That
  includes a tag's own pipe: in a cell a tag is written `<b>x</b>`, as its
  idiom (`**x**`), or with the pipe escaped (`<b \| x>`). The from-markdown
  extension un-escapes a tag's source inside a table cell before the grammar
  reads it, as `mdast-util-gfm-table` does for a code span, so the escaped
  spelling is the same node as the tag written outside a table.
- A tagged table must be a GFM table: a header row and a delimiter row.
- Cells always read inline markup, header cells included. `+parse-text`, `-parse-text`,
  `parse-columns` and `<config parse-data-tables>` are accepted on
  `<table md>` and change nothing: §3.5.5 never sees a Markdown table.
- `-headers` is honoured where the cells are stamped: the first row becomes a
  body row.

A tagged Markdown table always leaves the gate with `_parsedCells`. When its
rows could not be read, the cells are empty and a flag says why, so no later
stage has to know that a table is a Markdown table, or guess why it has no
cells. The flags ride beside the cells (`_parsedCells.flags`, present only when
there is one); the HTML handler renders each as one more row, across the table,
in the shared error-marker look (`<td class="enscribe-table-error" role="alert">`).

Diagnostics, each on both channels (a flag in the document and a located
`file.message`):

| Condition | In the document | Rule id |
|---|---|---|
| A row's cell count differs from the header row's (an unescaped pipe is the usual cause). Every cell is still rendered: the library drops none | the table renders; a flag row names the row | `table:row-cell-count` |
| The tagged content holds something beside the one table (a prose paragraph, a second table, a `<caption>` below the rows; a `<caption>` that opens the body is the table's caption) | the table renders; a flag row says what was not rendered | `table:content-beside-rows` |
| The library reads no table from the tagged content (no delimiter row, empty content) | a table with no rows of its own and a flag row | `table:no-markdown-table` |
| `src=` on a Markdown table | a table with no rows of its own and a flag row naming `<include src=…>` | `table:markdown-src` |
| A `<dataset>` of Markdown rows pulled by `<table src="@id">` (the format word arrives with the dataset, after the gate) | asset resolution's own flag (`__asset-error`), naming `<include src=…>` | `table:markdown-src` |

A flag's words are shown as the run says them: its text is marked verbatim, so smart typography
leaves it (a data table's flags hold file names and readers' reasons; table.md, "Reading a data
table").

**Identity is stated for the long form.** `<table md>…</table>` and the bare
table give the same `content`, the same `_parsedCells`, the same attributes,
the same eHTML, the same JATS and the same lift output. `form`, `rawArgs` and
`position` record how the node was spelled and are not part of the comparison,
as for every other idiom (`*x*` and `<i>x</i>` differ in the same three
fields). The one-tag form `<table md | …>` is equal wherever it ends where its
author meant: its rows are kept as typed, and the tag ends at the first `>`
in them that closes nothing (`shorthand-syntax.md`, "Opaque content with a bare
`>` must use the long form"; `escape-rules-spec.md`). The serializer writes
the long form.

**A header cell is an ordinary cell.** The gate reads the header row with the
function that reads a body row, so a header cell holds whatever a body cell
can (emphasis, code, math, a tag, a link, a cross-reference, a footnote) and is
carried on the same test: `{ text }` when it holds only text, `{ inline }` when
it holds markup. Nothing is flattened and there is no warning. A footnote in a
header cell is numbered before one in the body, the order of the document.

**A column's alignment is each of its cells' (#514).** The alignment row gives
each column an alignment: `:---` left, `:---:` center, `---:` right, and
`---` none. The Markdown library reads it (`align` on the table node), and the
gate gives each cell of an aligned column, the header cell too, the field
`align` (`left`, `center` or `right`). That is the field a cell of a table
written in HTML carries (§3.5.6, `align`). A column with no colon gives its
cells none. A cell beyond the header row's columns has no column, so it has no
alignment. A cell written in HTML gives its `align` in lowercase, since HTML
reads the value in any case (`align="Right"` is `right`). Every writer of a
table writes a cell's `align`: the page and the JATS export as the cell's
`align` attribute, the Pandoc export as Pandoc's alignment (`interchange.md`,
"A table"). The page shows it wherever the table stands, in a reference's
hover preview too.

**Fenced code: one node in three spellings (#480).** A code block is written
as a Markdown fence (```` ```python ```` … ```` ``` ````, or the same with
`~~~`), as the sign (`` <``` python | … ```> ``) or in the long form
(`<code-block python>…</code-block>`). After the gate the three are one
`code-block` node, as the bare and the tagged table are one node. Each part
of a fence has one reader:

- **The text** is the lines between the fences as the Markdown library reads
  them, with the line break that ends the last one: what the sign and the long
  form hold when their code begins on the line after the opener
  (`shorthand-syntax.md`, "Sigil-tag and DSL-tag verbatim content"). A fence
  with no lines holds the empty text.
- **The first line**, after the backticks or tildes, is read as the sign's
  opener is. The gate hands the document's inner parser (its `processor`
  option, as for a tagged table's rows) the sign spelled with that line and an
  empty text, and takes the attributes the sign is read with: the fields
  `defaultEnscribeTagAttrs` names, its `@` words among them. So ```` ```python #code:a .wide ```` is
  `` <``` python #code:a .wide | ``, and can be referenced as the sign can.
  Words the page does not show (`title="demo.py" linenos`) are kept as the sign
  keeps them, and `lift` and `lower` write them back. A code block has no caption
  and no title (`frameable.md`): a `caption=` or a `title=` on a fence or a sign is
  kept, and the run says it is not shown, and how to write one (rule id
  `code-block:caption-not-shown`; #857).
- **A first line the sign's reader cannot read: the code loses nothing, and
  the words not read are dropped and named.** It was read
  when the sign built from it holds exactly the empty text it was given.
  Otherwise (a quotation mark never closed, a `>`, a second `|`) the line's
  first word alone is asked of the same reader: read, it gives the block its
  language; not read (`{r,`, `a>b`), the block has no language. The code shows
  either way, and the gate says which words it did not read (rule id
  `code-block:fence-words`, a located `file.message`); the words are not kept,
  so `lift` and `lower` do not write them, and say so as `render` does
  (`delivery-modes.md`, "Commands that write source"). Every attribute the
  block holds is one the sign's reader gave, and the sign that `lift` and
  `lower` write reads back as the same block.
- **Pandoc's braces** (```` ```{r} ````, ```` ```{.python #b} ````) are not
  Enscribe's syntax and are not read as Pandoc reads them: they are words of
  the first line like any other. The tip that belongs there is #817's.
- **Indented code** is the same node to the Markdown library, so it is the
  same code block, with no first line. Turning it off, as ruled, is #480's.

`form`, `rawArgs` and `position` record the spelling and are not part of the
identity, as for the table. In the strict modes Markdown is not read, so a
fence is its characters there (`strict-mode.md`).

**Drift guards at module load:** The normalize module asserts at load time
that `getContentHandler('$')`, `getContentHandler('$$')`, and
`getContentHandler('table')` return the expected handler strings
(`'math'`, `'math-display'`, `'table'`). If `dsl-registry.js` changes,
loading throws a clear error rather than producing silently wrong canonical
nodes.

**Pipeline position:** Step 1.5 — after `remarkRecursiveContent` (both outer
and inner parses have completed and all delegated-parser nodes are present)
and before `enscribeConfigDiscovery` (no structural plugin ever sees an
`inlineMath` / `math` / `table` node).

**Tree walk:** Uses `walkNormalize()` from `core/walkers/walk-normalize.js` — a
pre-order DFS that replaces matching nodes in place (the whole `table`
subtree is replaced before its inline children are visited, so the table rule
normalizes the cells it carries itself, with a sub-walk of the same walker).

**Cross-reference:** `notes/specs/pipeline.md` §4.0 for the pipeline-level
view; `packages/ehtml/elements/table.md` for the author-facing statement.
(AUD-20 in `notes/archive/audit-findings-2026-05.md` records the first design,
a re-serialized pipe string, which #280 replaced with carried cells and #478
completed with the source rows.)

---

### 3.2 enscribeConfigDiscovery

**Source:** `packages/enscribe/src/interpreter/plugins/config-discovery.js`

**Purpose:** Walk root-level `<config>` tags and extract their kwargs into a
`Map<string, string>` stored at `file.data.enscribeConfig`.

**What it does:** Descends the tree — both mdast `children` and
`enscribeTag` `content` — so deeply-nested `<config>` blocks are read, not
only root-level ones. For each `enscribeTag` with `tagname === 'config'`, it reads all
kwargs and adds them to the config map. Later `<config>` blocks override
earlier ones for the same key.

**What it does not do:** It does not modify the tree. Config nodes remain in
the tree (they will be collected into article-back by the structuring plugin,
where the hast handler renders them as null/hidden).

**Value validation (#401 — warned-default, family-wide):** as each kwarg is
copied into the map, its VALUE is validated against the spec carried by its own
allowlist entry (`apparatus-allowlists.js` — enum sets, integer minimums,
booleans' implicit true/false; one source for key-allowlisting and
value-validation, so no second table can drift). A word a key has **retired**
(the numbering keys' `labeled`, §3.7) is accepted, says nothing, and does not
enter the map, so it is no setting to every reader. A recognized key with an
unusable value (`strict-mode=tue`, `toc-depth=three`, `number-sections=yes`)
emits one `config:invalid-value` warning through the #402 diagnostics seam —
naming the key, the offending value, and the accepted values, anchored at the
authored position — and **does not enter the map** (#529, ruled 2026-12-18): like a
retired word, it is no setting, and like any later entry of the same key it replaces an
earlier one, so the key is unset. Every reader then applies its own default, which is
what the warning says ("the default applies"): a reader of a key this gate checks is only
ever given a value its key accepts. (`strict-mode` is the one setting read before the map
exists, from the `<config>` tag itself, since it chooses how the source is read. Its reader
follows the same rule: a word that is not a mode is no setting, so, like a later entry, it
puts the mode back to its default, `off`.) Nothing is marked in the page,
as for every bad setting (`principles.md`, "Always both channels"), and the build never
stops. (Before #529, the warned value stayed in the map, and the shared boolean read
took any word but `false` as `true`, against the warning.)
Free-valued keys (`toc-title`, `bibliography-heading`, the reserved keys) and the
`xref-prefix-*` wildcards are not value-checked at this gate. **`citation-style` is
checked at a different layer** (#436), so a wrong style does enter the map: its readers
(the bibliography's build, the export's choice of style) each check it against the styles
citation-js has. Enscribe keeps no list of styles of its own (Ariel, 2026-12-23: "that should
simply be a matter of tapping into the citation.js capability"; #492): whether a name is a style
is asked of citation-js's register of styles (`lib/citation-styles.js`); a path that ends in `.csl`, or a web
address, names a CSL file, which the library step reads and adds to that register (§3.5, "The citation style, and a
style given as a file"). A name it does not have
is caught there, emitting one `cite:unknown-style` warning that names the styles citation-js has,
read from that register (mirroring the theme's `KNOWN_THEMES` guard, `injectTheme`), while the
default style still applies. The warned-default guarantee holds; only the layer
differs, so no `<config>` value silently becomes a wrong default.

**Keys consumed by downstream plugins:**

| Key | Consumed by | Effect |
|-----|-------------|--------|
| `citation-style` | `buildCitationIndex` | CSL style for citation formatting: a style citation-js has, or a CSL file's path or web address (default: `apa`, the style citation-js shows when no style is named) |
| `number-equations`, `number-figures`, … (one key per numbered kind; `CONFIG_KEY` in `numbering.js`) | `enscribeNumbering` | Which elements of that kind are numbered: `true`, every one; `false`, none; with no setting, those with a label (§3.7, the one rule) |
| `number-sections` | `numberSections` | Turn section numbering on/off (#57; its default: `toc-and-numbering.md`, "Defaults") |
| `bibliography-heading` | `enscribeBibliography` | Override the bibliography heading text (default: `References`) |
| `xref-prefix-{prefix}` | `enscribeXrefResolution` | Custom display word for cross-reference labels (e.g., `xref-prefix-eqn=Eq.`) |

Deeply-nested `<config>` blocks (e.g., a `<config>` inside a
`<section>`) **are** read: `visitConfigs` recurses through both mdast
`children` and `enscribeTag` `content` (this closed the formerly-PG-9
"deeply-nested `<config>` not read" gap). A `<config>` inside a `<minipage>`
is not: the box's body is held opaque and read in the box's own run
(`minipage.md`, "The seal policy").

---

### 3.3 enscribeArticleStructuring

**Source:** `packages/enscribe/src/interpreter/plugins/article-structuring.js`

**Purpose:** Wrap the flat list of root children into the eHTML article
structure: `<article>` containing `<article-front>`, `<article-body>`, and
`<article-back>`.

**Document type detection:** Looks for `<meta type=...>`. If `type` is absent
or `article`, article structuring proceeds. If `type` is `book` or `book-part`,
a warning is emitted and the plugin returns early (no structural wrapping).

**Unknown `type` → warned, falls to `article` (always-renders).** The document
class is resolved upstream by `enscribeDocTypeResolve` (`doc-type.js`; pipeline
stage 1.4). A `<meta type=…>` whose value is not one of the recognized classes
(`article` / `book` / `book-part` / `website`) is not a hard error: the resolver
emits one `doc-type-resolve:unknown-type` warning through the #402 seam — naming
the value and the accepted set — and **falls to `article`**, so an unrecognized
type always renders as an article rather than failing. Nothing is marked in the
page. A document's type is not a setting: a mistyped one is a mistake in the
content (`principles.md`, "Always both channels"), so the page owes a mark: #586.

**Title promotion:** `<title>` and `<subtitle>` nodes found inside `<meta>`
content are renamed to `<article-title>` and `<article-subtitle>` in place
(the nodes stay inside `<meta>`).

**Title-after-pipe:** If a bare `<article | Title Text>` tag appears at root
level, its pipe content becomes `<article-title>` inside `<meta>`. If `<meta>`
already has a `<title>` or `<article-title>`, that value wins and a warning
is emitted; the pipe-supplied title is discarded.

**Region classification:** Each root child is assigned to one of four buckets:

| Bucket | Which nodes | Wrapping element |
|--------|-------------|-----------------|
| front | `<meta>` | `<article-front>` |
| back | `<note-list>`; a `<bibliography>` after the body (one written before the body's end stands in the body, `lib/back-matter.js` `listStandsInBody`, #521) | `<article-back>` |
| root siblings | `<data>`, `<config>` | (no wrapping; stay at root) |
| body | everything else | `<article-body>` |

`<data>` nodes hold citation data (read by `buildCitationIndex`). They
are not document content; in an article they stay at root level, outside
`<article>`. `buildCitationIndex` does not depend on that placement — it
deep-collects `<data>` wherever it lands (a book nests it inside
`<book-body>`) — but article-structuring keeps the article case flat.

`<config>` is in no region (#578; DESIGN.md "Apparatus-tag positioning"): it
holds options that never render, and `enscribeConfigDiscovery` has already
read every one into the run's settings (`file.data`), which is where every
later reader looks — nothing reads the node after this step. Both sorters
(this one and `enscribeBookStructuring`, §3.3.5) take each root-level `<config>`
out of the children first, wherever it was written, and set it at root after
the document element; the compiler writes nothing for it (it is suppressed
apparatus, `apparatus-allowlists.js`). So it is never back matter, and in a
book it does not end the chapter it is written in. A `<config>` written
inside another element (a misplaced apparatus tag) stays where it is and
renders nothing there.

Empty regions are suppressed. A document with no `<meta>` will have no
`<article-front>`; a document with no back-matter tags will have no
`<article-back>`.

**Tree shape after this step:**

```
root
  article
    article-front (optional)
      meta
        article-title
        ...
    article-body
      [body content]
    article-back (optional)
      config (if present)
      bibliography (if present)
  data (root sibling, not inside article)
```

**Document type detection update:** the warn-and-
skip for `book`/`book-part` types is now a defensive backstop. The
`enscribeBookStructuring` plugin (§3.3.5 below) runs before this one
and wraps book documents into a `<book>` root; article-structuring's
early check then detects the already-book-wrapped tree and skips
silently. The warn-and-skip code path remains as a safety net for the
case where book-structuring somehow didn't fire (e.g. a future test
that disables it).

---

### 3.3.5 enscribeBookStructuring

**Source:** `packages/enscribe/src/interpreter/plugins/book-structuring.js`

**Purpose:** Parallel to `enscribeArticleStructuring` for book
documents. Wraps the root children into the eHTML book structure
(`<book>` containing `<book-front>`, `<book-body>`, `<book-back>`)
per the BITS book DTD shape that the `book.md` / `book-part.md`
vocab entries declare.

**Pipeline position:** runs BEFORE `enscribeArticleStructuring`. For
`<meta type=article>` (or absent `type`) documents this plugin is a
no-op and article-structuring does its work. For `<meta type=book>`
or `<meta type=book-part>` documents this plugin transforms the tree;
the subsequent article-structuring detects the already-book-wrapped
tree and skips.

**Region routing by `book-part-type`:**

| book-part-type | Placement |
|---|---|
| chapter, part, introduction, conclusion, other | `<book-body>` |
| preface, foreword, dedication | `<book-front>` |
| appendix, glossary, colophon, afterword | `<book-back>` |

Per `book-part.md` §"Where book-parts appear".

**Unknown `book-part-type` → warned, kept as typed (always-renders).** A
`<meta type=book-part book-part-type=…>` whose value is outside the set above is
not a hard error: book-structuring emits one `book-structuring:unknown-book-part-type`
warning, and the part renders with the value as typed
(`<book-part book-part-type="apendix">`). Nothing is marked in the page. A book
part's type is not a setting: a mistyped one is a mistake in the content
(`principles.md`, "Always both channels"), so it is owed a mark in the page and a
fall to `chapter`: #586.

**Body absorption:** a book part's body is what follows its tag in the
source, up to the next book part or back-matter tag (a root-level
`<config>` is not one: it was taken out first, §3.3 "Region classification",
#578) — the authoring
pattern is `<chapter | Title>\nbody...\n<chapter | Next>`; the tag does
not enclose the chapter. The first-pass `assembleBookPartContents`
gathers those siblings into the part's content before partition. Before
it absorbs anything, it makes the part's title element from the tag's
own content (the title rule, §3.4), so the title and the body never
share one array.

**The book part's title and `<meta>`:** `restructureBookPart` gives
every book part a `<meta>` (the one written for it, or a synthesized
one) holding its `<book-part-title>` — except a glossary, which has a
title only when one is written for it (its `<meta>` is still made for an
`<author>` or a `<subtitle>` written for it), and whose long form
encloses its body unless it holds a phrase alone (§3.4). The title is the one made from
the tag's own content. When the tag has no own content, a title tag
written for the part — `<title>` or `<book-part-title>`, in its
`<meta>`, inside its long form, or anywhere at the top level of its
body — is its title; with neither, the
`<book-part-title>` is empty. The same `<meta>` gathers any `<author>`
at the top of the part (the edited-volume case where a chapter has its
own author distinct from the book-level author). A book part nested in
another's content (a chapter inside a single-file
`<meta type=book-part>` document) absorbs no body, so its whole content
is its own: its title is made from it before it is restructured.

**Book-part shorthand expansion:** the gate (normalize-to-canonical
§"Group A1.7") expands `<chapter>` / `<part>` / `<appendix>` /
`<preface>` / `<foreword>` / `<introduction>` / `<conclusion>` /
`<glossary>` / `<dedication>` to `<book-part book-part-type="...">`
before this plugin runs — but only when the document is a book
context (signaled by `<meta type=book>` / `<meta type=book-part>` at
root). The book-context flag disambiguates `<glossary>` (which has
two meanings: standalone vocab-glossary container in articles vs.
appendix-shaped book-part in books).

**Tree shape after this step (book document):**

```
root
  book
    book-front
      meta (with book-title, book-subtitle, author, etc.)
      book-part (preface)
        meta (with book-part-title)
        [body content]
    book-body
      book-part (chapter)
        meta (with book-part-title)
        [body content]
      book-part (chapter)
        ...
    book-back
      book-part (appendix)
        meta (with book-part-title)
        [body content]
      bibliography (if present)
  config (each root-level one; renders nothing, #578)
```

**Configurable knobs added in the same slice** (consumed by
downstream plugins; documented under each consumer):

- `<config counter-reset-scope>` — `none` / `chapter` / `section`.
  Default `chapter` for a book whose chapters are numbered (`number-sections`), `none` otherwise:
  in a book with unnumbered chapters a float's number has no chapter number to stand beside, so
  floats count through the book (#246). See §3.7
  `enscribeNumbering` for the visitor's scope-tracking walk and
  per-scope renumbering logic.
- `<config note-scope>` — `document` / `chapter` / `section`.
  Default `chapter` for books, `section` for articles. See §3.11
  `enscribeNotePlacement` for the collection-unit dispatch.

**Cross-reference rendering with chapter prefix:** numbered entries
in a book document carry an `entry.data.scope = { chapter, section }`
field stamped by the scope-tracking visitor. `xref-resolution.js`'s
`computeXrefText` consumes the scope to render "Figure 1.3" (chapter-
prefix) or "Figure 1.2.3" (chapter.section.figure) per the resolved
scope. Articles render "Figure 3" (no prefix) — current behavior
preserved.

**The chapter's number is the one its heading shows (#560).** A scope's
`chapter` is the number section numbering gives the book part the element
stands in: a chapter's arabic number, an appendix's letter. So in a book a
figure in appendix A is "Figure A.1", and a figure in the chapter headed
"2" is "Figure 2.1", whatever unnumbered parts stand before it. A part that gets
no number (front matter, a `-numbered` chapter, back matter other than an
appendix) leaves the scope as it was: before the first chapter there is no
number, and after a chapter it is that chapter's, as LaTeX's book class
counts. One rule (`bookPartNumbers`) numbers the part's heading and its
elements' scope, so the two cannot disagree. It numbers the parts whether
or not the book shows its headings' numbers (`number-sections` off with
`counter-reset-scope=chapter`, or `number-depth=0`): the elements carry the
number the heading would show. A document with no `<book>` around its parts
(an article, a chapter's file alone) gives its elements no chapter number.
Every counted kind counts this way: a figure, a table, an equation, every
statement (a theorem and the kinds that share its count, a definition, an
example, a remark, a proof), a box and a minipage. Where a count starts again
is one setting, `counter-reset-scope` (`none`, `chapter`, `section`), the
same for every kind; an author who wants one count through the whole book
writes `counter-reset-scope=none` (#560; Ariel, 2026-12-24: "Everything the
same. For the default numbering scheme. If an author wants a global
numbering scheme, that should be a thing they can request.").

**Section numbering (`numberSections`, #57).** Optional, gated by
`<config number-sections>` (its default: `toc-and-numbering.md`, "Defaults"). It
runs in `enscribeApplyNumbers` after `fillNumbering` (so section registry
entries exist) and before xref-resolution. A hierarchical counter-stack
walk over the **body** section tree computes each section's **canonical
dotted number** — `1` / `1.1` / `2` for articles, chapter-prefixed
(`3.1` / `3.1.2`) for books. **All book-part headings are numbered**:
body chapters get an arabic number, book-back appendices an alphabetic
letter (`A`, `B`), each prefixing the sections within it (`A.1`). The
number is stamped on the element's **title node** (`section-title` /
`sub-section-title` / `sub-sub-section-title` / `book-part-title`) and on
no other node. The title is the node that displays the number, and
`schemaDispatch` prints one for whichever node carries the stamp, so a
stamp on the section / book-part node itself would print a second copy
outside the title. Every reader of the number takes it from the title
node: the HTML emission, the JATS `<label>`, and the book scaffold's rail
and contents entries. The number is also written onto the element's
registry entry (`entry.number`), so that a cross-reference shows it. That
entry is the one the numbering visitor made for the element: every section
and every book-part has one (§3.7, #246). `numberSections` finds it by the
element's registry type (`section` or `book-part`) and its id, whatever the
id's form, and **registers nothing itself**. So an element's id is declared
once: a chapter or an appendix with a plain id such as `#intro` raises no
`registry:duplicate-id` warning (#505). Emission is one
mechanism: the number is real DOM content, a
`<section-number>` prepended in `schemaDispatch` (HTML), and
a `<label>` before `<title>` in JATS — `<sec><label>` for sections and
`<book-part-meta><title-group><label>` for book-parts. Presentation (the
words "Chapter"/"Appendix", separators) is the theme's / the cross-reference
prefix-word's job; the document carries the bare enumerator. When off,
`numberSections` is a no-op — unnumbered output is byte-identical.

---

### 3.4 enscribeSectionNesting

**Source:** `packages/enscribe/src/interpreter/plugins/section-nesting.js`

**Purpose:** Convert a flat sequence of `section` / `sub-section` /
`sub-sub-section` nodes into a properly nested tree where each section contains
the content that follows it until the next peer-level or parent-level section.

**When it runs:** After `enscribeArticleStructuring`. Sections are already
inside `<article-body>`.

**Algorithm:** Single-pass stack. For each node in a content array:

- If the node is a section (depth 1, 2, or 3): pop any open sections at the
  same depth or deeper; attach this section to the innermost remaining open
  parent (or to the top-level result if the stack is empty); push onto the
  stack.
- If the node is not a section: attach it to the innermost open section's
  content, or to the top-level result if no section is open.

**The title rule (sections and book parts).** Every section and every
book part has a title element. It is made from the tag's **own
content** — what follows the pipe, or what the long form encloses; the
two forms are equivalent, so `<section>Methods</section>` is
`<section | Methods>`. The body is what follows the tag. The step that
gathers the body — this plugin for a section, `assembleBookPartContents`
for a book part (§3.3.5) — makes the title element first, so title and
body never mix. A section's title is always made this way, even from
empty or absent content; a book part's may instead come from a title tag
written for it (§3.3.5). An **empty** title element is how an untitled
section or book part is recorded: it holds the number when the element
is numbered ("Section numbering", §3.3.5), and every surface that names
the element reads it — the heading, the contents listing and the book's
rails (`toc-and-numbering.md` §"Scope and links"), a separate-pages
chapter's file name and `<title>` (`render-quality.md` RQ-BOOK-M8), a
cross-reference, and JATS. Nothing names an untitled element from its
body text. For a book part, metadata written inside its own content — a
`<title>`, `<subtitle>` or `<author>`, or a whole `<meta>` — is not
title text: it is gathered into the part's `<meta>` (a written `<title>`
is its title, an `<author>` its author), so `<chapter>\n<title | Origins>\n</chapter>`
is titled "Origins", and the ASCII space that separated a metadata tag
from the rest goes with it (`<title | Origins> <author | Ann>` on one
line leaves nothing; ASCII space at a title's ends is not title text).
Only the rest of the own content is read by the rule above — except
where a glossary's long form asks whether it is a phrase, which the
parser records for the whole own content: metadata on a line of its own
beside a phrase makes that content two blocks, so it is the body, as on
`main`.

**Which tags' own content is a title, and when a glossary's is a body.**
The own content of the three section depths and of every book part is its
title — these tags are delimiters, LaTeX's heading commands — with one
exception, stated for an author: **between `<glossary>` and `</glossary>`,
a phrase alone is the glossary's title (`<glossary>Glossary</glossary>`, as
for a chapter); anything else written there — its entries, a definition
list, paragraphs, a figure — is its body** (Ariel's ruling 19-8). A phrase
is one paragraph of running text, formatting included:
`<glossary>*Terms*</glossary>` is titled *Terms*, as a chapter would be.
The parser reads a line that begins with a tag and goes on after its closer
as running text, whatever the tags are (`shorthand-syntax.md`, "A tag holds
its paragraph open"), so a glossary whose long form holds only tags written
several to a line —
`<dt | A> <dd | Alpha.>`, or two entries on one line — is titled by them
(`recursive-content-spec.md`, "One paragraph, as the parser reads it");
entries written one to a line, as usual, are its body.
A long form that holds a phrase and entries together is a body: the
phrase is a loose paragraph before the entries and the glossary has no
title; nothing marks this yet (#571, a tag given something it may not
hold). A glossary is an environment, not a heading: it works as in LaTeX
(the `theglossary` environment holds the entries), Quarto (one definition
list) and JATS (`<glossary>` contains its `title?` and its entries, or a
`<def-list>`) — Ariel's rulings of 2026-12-11. Which book parts enclose a
body is the vocabulary's fact: a book-part type that is also an element of
its own with a content model of child elements (`glossary.md`: a sequence
of `<glossary-entry>`), derived in `lib/section-kinds.js`
(`BODY_ENCLOSING_BOOK_PARTS`). Whether the own content is a phrase is the
parser's: recursive content records that it unwrapped one paragraph of
running text (`paragraphUnwrapped`, `recursive-content-spec.md`).
`ownContentIsTitle` reads the two, with the parser's recorded form; no tag
name is tested. A
glossary, in every form (`<glossary />` and `<glossary | >` included),
has a title element only when a title is written for it — its pipe
content (`<glossary | Glossary of Terms>`, followed by its entries), a
phrase alone in its long form, or a `<title>` written for it — as JATS's `<glossary>` has an optional
title and an article has a title only from its `<meta>`
(`alwaysHasTitleElement`); with neither, it has no title element (a
glossary is never numbered, so no number needs a home), and lists name
it "Untitled".

| tagname | title element |
|---------|---------------|
| `section` | `section-title` |
| `sub-section` | `sub-section-title` |
| `sub-sub-section` | `sub-sub-section-title` |
| `book-part` | `book-part-title` (inside the part's `<meta>`) |

The title content is the own content with paragraph wrappers removed: a
single paragraph's children are used directly, and several paragraphs'
children are run together. The title keeps exactly what the author
wrote, a no-break or ideographic space at its start or end included:
nothing is trimmed (Ariel's ruling on #511, "Don't override the author's
choice"). A structural tag marks where a part of the
document starts and carries its title; it does not enclose its body,
which is what follows up to the next tag of the same or a higher level
(Ariel, 2026-12-11: such tags "are delimiters as in latex, not
containers. The containers are implicit."). Text wrapped in a long form
is therefore title text. Not yet built: a part holding the chapters
that follow it, and a mark plus a warning for text wrapped in a
structural tag (#572). The title tagname of each structural tag,
the builder of a title element from own content, and the reader
(`findTitleNode`, used by numbering, the book scaffold, the cross-reference
registry) live in `lib/section-kinds.js`.

**Tree walk:** The plugin walks `enscribeTag.content` arrays manually (not
via `unist-util-visit`), because visit only recurses through `.children` and
these nodes use `.content`.

---

### 3.5 buildCitationIndex

**Source:** `packages/enscribe/src/interpreter/plugins/library-load.js`

**Purpose:** Parse BibTeX, CSL-JSON or RIS citation data from `<data>/<library>`
nodes, and store a citation-js `Cite` instance in `file.data.enscribeCitations`.

**Which citation-js.** One module loads it, `lib/citation-js.js`: citation-js's core and the
four plugins Enscribe reads and writes with, BibTeX (and BibLaTeX, which the LaTeX export
writes), RIS, BibJSON and CSL. Every module of Enscribe that asks citation-js imports it from
there: the library's reading, the styles' register (`lib/citation-styles.js`, which asks the
register `styles`), and the formatting of citations, which asks the CSL plugin for the engine of
its `citation` output (`plugins.config.get('@csl').engine`, "The citations are formatted
together", #763). The formatting formats with the `Cite` instance the reading made. A test holds that no other module names `@citation-js/`. Its auto-detect knows
BibTeX, BibLaTeX, BibTXT, RIS, BibJSON and CSL-JSON. A DOI or a Wikidata id written as a
library's text is not fetched from the web: no reader for it is loaded, so citation-js does not
recognize it, and the library is said as one that could not be read (`parse failed: This
format is not supported or recognized`; a web address written as the text says `No synchronous
parser found for @else/url`; reply 36 to session 39, question 2). citation-js fetches nothing,
because no reader that fetches is loaded; a library's `src` is read by Enscribe's own reader
(`lib/named-files.js`).
In `enscribeInterpreter`, `buildCitationIndex` is called directly at step 5 by the
anonymous `enscribeDataIndexes` plugin, which also runs `buildAssetIndex` from the same
`<data>` harvest — not through `this.use(enscribeLibraryLoad)`. The exported
`enscribeLibraryLoad` plugin wrapper is kept for external callers and the test suite.

**Input structure:** `<data>` nodes, deep-collected wherever they sit in the
tree — at root level in an article, nested inside `<book-body>` in a book.
Each `<data>` may contain one or more `<library>` nodes. A `<library>` anywhere
else (body level, inside `<config>`/`<meta>`) is not loaded and is flagged
(`library.md` §Placement).

**The citation style, and a style given as a file (#492, #923).** `buildCitationIndex` decides the style the page
shows, from `<config citation-style>`, when the document declares a library.

- **A name,** such as `vancouver`, is a style citation-js has: `lib/citation-styles.js` asks its register. A name it
  does not have gets one `cite:unknown-style` warning, and the default applies.
- **A path that ends in `.csl`, or a web address,** names a CSL file (reply 17 to session 41: one setting that holds
  a name or a path, as Typst has it; a web address too, since the one reader takes one). Quarto's `csl:` and Pandoc's
  take a CSL file the same way.
  - The file is read by the one reader of named files (`lib/named-files.js`), as a library's `src` is. A path starts
    from the folder of the `.emd`. A web address is fetched where a library's is: by every command that reads a
    document (`delivery-modes.md`, "Every command reads a file named by a web address"; a website's build too, #761)
    and by a run that fetches (`renderAsync`), before the run whose page they keep. The run's record holds the file, so a one-file page carries it and a
    moved document takes it (`delivery-modes.md`, "What travels with a document").
  - Its words are added to citation-js's register (`addStyleFile`, in `lib/citation-styles.js`), under a name made from
    its words: `csl-file-` and a hash of them. citation-js builds a style's engine once for each name and keeps it.
    A name made from the path would keep an edited file's first engine, and would give one page of a website another
    page's file at the same path. If the name already stands for other words (two files whose hashes meet), it is
    made longer, so two files never share one.
  - **citeproc is asked, once.** The words are not read a second time by Enscribe: citeproc, the one reader of CSL,
    formats one made-up work with them, a citation and a list, when the file is added. A style it cannot build, one
    that makes no list of references (no `<bibliography>`: a note style may lack one, and Enscribe always shows a
    list), and one whose citation prints nothing (citeproc writes `[NO_PRINTED_FORM]` or `[CSL STYLE ERROR …]` in its
    place) is refused, and taken out of the register again.
  - From then on the style is one citation-js has: the citations and the lists are formatted with it as with any
    other, and `citations.style` holds that name.
  - **Its form.** The file says its own form, in its `<category citation-format="…"/>`: `numeric`, `author-date`,
    `note`, `label` or `author`. citeproc's own reading of the file gives it (`engine.cslXml`, the category's
    `citation-format`), when the file is added; Enscribe reads the words no second time. `citations.styleForm` holds
    it for a style given as a file, and is unset for a style citation-js has by name and for a file that names no
    form. The LaTeX export follows it (`interchange.md`, "The citation style").
- **What is said.** Each of these gets one warning that names the path (`cite:style-file`), and the default applies,
  as for a name citation-js does not have:
  - a file that cannot be read (the one reader's words say why), or one a run cannot reach (a web address in a
    render that fetches nothing; a file a page was not given);
  - a file citeproc refuses, as above, with citeproc's own words where it gives any;
  - a dependent style, which only names its parent (`independent-parent`) and holds no `<citation>`: its warning asks
    for the parent's file.

  The words for a file a run cannot reach are the library's, from one home beside the one reader
  (`unreachedReason`, `lib/named-files.js`).
- **Its language.** Every style is written in English (`en-US`), as the three citation-js has are: citation-js builds
  its engine with that language forced, so a style's own `default-locale` is not read (#945).
- **citationStyles()** lists citation-js's own styles, not the names a file's style was added under: the settings
  gear's picker and the warning for an unknown name list those.

**Content sources (checked in order):**

1. `kwargs.src` is set → the node's own body is ignored, and:
   - if the async pre-load pass supplied this `src` on
     `file.data.enscribeLoadedSources` (the browser's `renderAsync`, and the command
     line's commands that read a document), its `{ content }` is used, and its
     `{ error }` is flagged;
   - otherwise a URL (`scheme://…`) is flagged: the run does not fetch it, and every
     command but `import` and `import-jats` does, as a live page does
     (`unreachedReason`, `lib/named-files.js`; #761);
   - otherwise the path is read synchronously at `resolve(assetsDir ?? '.', src)`,
     and a read error is flagged.
2. `node.content` is a string → use it as the inline payload.
3. One emptiness check for every path: a payload that is missing or only whitespace is
   flagged and skipped. A `src` source is "loaded source was empty"; an inline
   `<library>` "has no src= and no content".

**Reading a payload (#539).** `readLibrary(content, forceType)` gives citation-js the
payload in **one call**: `new Cite(content, opts)`, exactly as before #539. A library
with no bad entry never goes further, so its output is unchanged to the byte.

Only when that call throws, and only for BibTeX text, the **entry localizer** runs. "BibTeX
text" means citation-js's own `type()` says `@bibtex/text` or `@biblatex/text`, or the
format word forces it. It is a labelled stopgap, to be removed by #552 when citation-js
recovers per entry. It knows the one fact about BibTeX that `library.md` states (§"An entry
the reader cannot read"), which the code holds once as `ENTRY_START`. Its lines end at LF,
CRLF or a lone CR, and the same line ends are used to cut and to count (`countLines`).
1. It cuts the payload at each `ENTRY_START`.
2. citation-js reads each piece alone, with the same type.
3. Each piece citation-js rejects is replaced by spaces, keeping its newlines so that line
   numbers stay absolute. It is recorded as unread, with the line of its first non-blank
   character and the first line of the reader's message (minus moo's
   `at line L col C` suffix, which is relative to the piece).
4. citation-js reads the remaining payload in **one** call, so that `@string` definitions
   and crossref are resolved across entries as usual.

If that final read throws, the library fails as a whole. Any other format re-throws the
first error and fails as a whole. The localizer never produces an entry: every entry
comes from citation-js.

**Flags (always both channels).** Every flag `buildCitationIndex` raises goes through one
local helper. The helper pushes the page block (`libraryError` → `__library-error`,
injected at the top of the body) and makes a `file.message` with the same sentence, which
`libraryErrorText` (`handlers/cite.js`) composes for both channels. The flags are:

| Case | Page sentence | Rule |
|---|---|---|
| a source that yields nothing (read error, failed fetch, a URL in a sync render, empty, unparseable, or no entry read) | `could not load library source "<src>": <reason>` (inline: `the inline <library>: <reason>`); for a file that is not there, on the disk or on the web, the reason is `file not found`, with no code and no path (`principles.md`) | `library:load-failed` |
| some entries unread, some loaded | `library source "<src>": N entries could not be read and were skipped (lines …); M entries loaded` | `library:partial-load` |
| an accepted format with no citation-js parser (`endnote-xml`) | `<library> format "<f>" is accepted but not yet supported …` | `library:unwired-format` |
| a `<library>` outside a `<data>` block (in `<config>`/`<meta>`, or bare) | the #410 misplacement sentences | `library:misplaced` |
| a citation key defined more than once (last-wins) | `duplicate citation key "<k>" within "<src>"` (one source; inline: `within the inline <library>`) or `… across <library> sources` | `library:duplicate-key` |
| the merged entries cannot be built into one `Cite` | `could not merge the libraries' entries: <reason>` (the index is then set with no entries) | `library:load-failed` |

The partial block carries `partial: true`, so that its sentence does not say "could not
load". Each unread entry also gets one more descriptive stream message,
`"<src>" line L: an entry could not be read and was skipped (<reason>)` (for inline:
`the inline <library>, line L: …`), under `library:unread-entry`. For an inline
payload, L is the document's own line where the entry starts, as every other message
names a line: the `<library>` tag's record of where its words stand gives it
(`recursive-content-spec.md`, "Where a node stands"). A tag with no such record (one
built by code, not read from a file, as the JATS importer builds one) has its entries
named with no line: `the inline <library>: an entry could not be read and was skipped
(<reason>)`, and the page's block names no line either.

**Format selection:** The payload language is named by the leading format word —
the positional `<library bibtex | …>` (the canonical format-word form) or the
legacy `format=` kwarg.
- `bibtex` and `ris` are passed to citation-js as a `forceType` (`@bibtex/text`,
  `@ris/file`).
- `csl-json`, `other` and an omitted word leave the type to citation-js's
  auto-detect.
- `endnote-xml` is accepted but has no citation-js parser: the library is flagged and
  not loaded.

This is the storage-host form of the format-word convention
(`notes/specs/format-words.md`).

**Storage host, not a structured element (#24 reframe):** `<library>` (and the
`<data>` container that holds it) is a **storage host on the language axis** —
purpose `storage`, the format word naming the payload language, the body the
verbatim payload. It is deliberately *not* a `STRUCTURED_ELEMENTS` member (those
are enscribe-native named-field tags like `<meta>` / `<author>`). The
language/host model owns the payload; the container shape of `<data>` remains the
open #24 question. See `DESIGN.md` §"The two axes: host and language".

**Merging:** Multiple `<library>` nodes are parsed into separate `Cite`
instances, then their `.data` arrays are concatenated and a new merged `Cite`
instance is built from the combined CSL-JSON. A citation key defined more than once
is last-wins, with a visible flag per collided key.

**Output:** `file.data.enscribeCitations`:

```js
{
  cite: Cite,          // citation-js instance with all entries (possibly none)
  order: [],           // first-cited key order (filled by cite-resolution)
  style: string,       // CSL style from config, a style citation-js has; default 'apa'
  incomplete: boolean, // a declared source, or an entry of one, was not read (#539)
}
```

**No-library case:** The plugin does not return early: the misplacement check
runs whether or not any `<data>` exists. `file.data.enscribeCitations` is set
whenever at least one `<library>` is declared inside a `<data>` block, **whether or not
it loaded** (#539). So unset means exactly "none declared". A declared library that
loaded nothing sets it with no entries and `incomplete: true`, and its flags say why.
Downstream citation plugins check for its presence before proceeding.

---

### 3.5.5 enscribeTableCellParse — the one read of a data table

**Source:** `packages/enscribe/src/interpreter/plugins/table-cell-parse.js`
**Step:** 5.5 — after `buildCitationIndex` and `buildAssetIndex` (the data store exists), before
`enscribeNotes`.

**What it does:** it reads every data table's rows once (`table.md`, "Reading a data table"; #860,
#861, #862, #517, #871). A data table is one whose format is a data format (`csv`, `tsv`, `json`,
`yaml`): its own word, else the word of the dataset it uses, else the ending of the file it loads
(`.csv`, `.tsv`, `.json`, `.yaml`, `.yml`; the endings stand beside the format words in the table
host's format map, `TABLE_LANGUAGES`, and `formatOfFile` there is the one function that reads an
ending, for every tag that loads a data file). A Markdown table is not a data format: the gate read
its cells (§3.1.5). A table with no format word and no file is the HTML escape hatch (§3.5.6).

1. **The data:** the table's own words; or the file its `src=` names, through `readNamedFile`
   (`lib/named-files.js`, the run's given files, else the disk), which also records the file so that
   a live book or the browser's editor loads it before a chapter is compiled (#626); or the dataset
   its `src="@id"` names, from the store (`resolveAssetReference`), with the dataset's words or the
   file its `src=` names. A use of the store that is not a dataset (no such name, a picture, Markdown
   rows) becomes the store's asset warning (`notes/specs/data-store.md`, Piece 2) and is not read.
2. **The reader** of its format: `csv-parse` for CSV and TSV (its browser entry,
   `csv-parse/browser/esm/sync`, which runs in Node and in a browser alike: the Node entry needs
   Node's `Buffer`), the platform's JSON reader, js-yaml. A byte-order mark at the start of the data
   is removed first. `csv-parse` is asked with `ltrim`, `rtrim`, `relax_quotes`, `skip_empty_lines`,
   `relax_column_count`, and `skip_records_with_error` with `on_skip`: a quote after a space
   quotes (#271); a blank line or one of spaces is not a row; a row of empty values is. At a quote
   it cannot read it stops: `on_skip` is told once, with the count of records before it, and the
   rest of the text is not read. So a shown row's number is its place among the records (from 1, a
   skipped line not counted, a value holding a line break one row), and the row it stopped at is the
   next number. Every line end ends a row (`record_delimiter`: CRLF, LF and CR, in any mix). The
   engine names csv-parse 7.0.3 exactly: the words and the numbers rely on its stopping at that row,
   which the tests pin, so a newer version is taken with its tests.
3. **The rows**, carried as `node._parsedCells = { headers, rows, flags }`, the shape a Markdown table
   carries. A cell is `{ text }` (literal) or `{ inline }` (parsed: the opt-in, `+parse-text`,
   `parse-columns`, `<config parse-data-tables>`; precedence per-table attribute > config >
   literal). Header cells are parsed when every cell is (`+parse-text`, `<config parse-data-tables>`),
   and are `{ text }` otherwise: under `parse-columns` alone they stay as typed, since the author names
   each column there by the words of its heading (#516). Opted-in cells are parsed here, before the
   resolution passes, so a `<note>`, `<xref>` or `<cite>` in a cell resolves as in the body.
4. **The checks**, each said twice by one function (`reportTableProblem`): a flag in
   `_parsedCells.flags`, which the handler draws as a row across the table, and a `file.message` at
   the table's tag. A row whose length differs from the first row's is the rule a Markdown table
   has, in one shared function (`rowLengthFlags`, `lib/table-rows.js`): the row keeps its values,
   and rows are counted from 1, the header row first, blank lines not counted. Every error the
   reader reports (`csv-parse`'s quote errors, each saying that the rows before it are shown; a JSON
   or YAML text it cannot read, or of another shape), a file that cannot be had, data that holds
   nothing, and no format, are said in the words `table.md` lists. A row the reader could not read is
   not shown, so it is not counted for length (one fault, one message). When no rows could be had, `_parsedCells.unread` is true
   and the table carries only its flags.

**Nothing else reads a table's data.** The handler draws the carried cells (§7.3). The JATS export
writes them (`emitParsedCellsTable`); the Pandoc export runs this step on a copy of the rendered
table, to have the cells before the resolution passes turn their references into marks, and writes
those. Each output so draws from the one read.

**Data stays literal:** the read is a READ of the table's words, its file or its dataset; nothing is
written back. Both render channels read `_parsedCells`, so a parsed column parses in HTML and JATS.

**Output:** `node._parsedCells = { headers, rows, flags?, unread? }`. `headers` is the header row
(`null` under `-headers`), `rows` the body rows; every cell in either is `{ inline: Node[] }`
(parsed) or `{ text: string }` (literal).

---

### 3.5.6 enscribeHtmlTableCells

**Source:** `packages/enscribe/src/interpreter/plugins/html-table-cells.js`
**Step:** 5.6 — immediately after §3.5.5.

**What it does:** Re-resolves Enscribe inline inside a **no-format raw-HTML
`<table>`** (the escape-hatch table) by parsing its HTML grid and stamping
`node._htmlTable` (#108) — the same shape #106 defines. A no-op for any table
that is not a raw-HTML grid, so documents without one are byte-identical.

**The round-trip it closes:** the JATS importer serializes a complex
(HTML-layout) table to `.emd` as the no-format `<table>` escape hatch, whose
cells carry HTML-escaped Enscribe inline *source* (`<cite @k>` →
`&lt;cite @k&gt;`, #106's `htmlGridToSource`). On a fresh render of that `.emd`
the table arrives as an opaque string with **no** `_htmlTable` stamp (the
importer's in-memory stamp does not survive serialization), so the handler's raw
branch would emit literal source. This plugin re-parses the grid, decodes each
cell's source, parses it to canonical inline mdast (the same
`parseInlineCellToMdast` as §3.5.5, which reads a cell as the words of one
line, so a cell that begins like a heading, a list item or a quotation shows
as typed, #990), and stamps `_htmlTable` — so the shared
walkers descend it and both render channels emit it, with no handler changes. It
also makes a hand-authored raw-HTML `<table>` whose cells carry Enscribe inline
first-class (`<td>see <cite @k></td>` resolves).

**Scope guard:** only a no-format `<table>` (no positional format) whose content
looks like a grid (contains `<tr>`); other raw-HTML content is left as raw
passthrough; a data-format table is left to §3.5.5; a table already carrying
`_htmlTable` / `_parsedCells` (the importer's direct in-memory path, or §3.5.5)
is untouched.

**Output:** `node._htmlTable = { rows: [{ section: 'head' | 'body', cells:
[{ header, inline: Node[], colspan?, rowspan?, align? }] }] }`. `align` is the
cell's attribute in lowercase (§3.1.5, "A column's alignment is each of its
cells'").

**What it does not show, it says** (#865, #869; ruled 2026-12-21 as the step before Enscribe's own
reader of these tables, which is a design of its own and removes these messages). The grid reader
keeps rows and cells. Where it skips something that holds words, it says so, once, with a
`file.message` at the table's tag and a flag row in the grid: a `<caption>` it is given (one the
leading-child step did not take, §3.1); a cell written in Enscribe's own form (`<td | North>`, which
an HTML parser reads as a cell with attributes and no words); words outside a cell. The words are in
`table.md`, "Reading a data table".

---

### 3.5.7 enscribeContentModel

**Source:** `packages/enscribe/src/interpreter/plugins/content-model.js`; the
reading of the declarations in `lib/content-model.js`.

**Purpose:** Flag a tag that holds a kind its declaration does not allow, and
show a heading that stands where no section may stand as an ordinary line
(#571, #590). The rule, the marks and the wording are
`notes/specs/shape-tokens.md` §"What a tag may hold is checked".

**When it runs:** Step 5.6, after `enscribeTableCellParse` (a data table's cells
hold parsed nodes) and so after the gate (a list in any spelling is the one `<list>` tag holding `<li>`
tags, #484), and before numbering (a
heading shown as a line is never numbered or registered). Render pipeline only: `liftToCanonicalMdast` does not run it, so
`lift` and `lower` write back what the author wrote.

**Walk:** one walk of its own (counted by the walk budget as `contentModel`): every
tag's content, every Markdown node's children, every parsed table cell. A holder is
a tag whose own entry declares a list of the three kinds (`allowedKinds`), or a
Markdown paragraph (which may hold no heading). Each holder that holds
what it may not is recorded; the marks are applied after the walk, so the walk
never sees a tree it changed. Each recorded tag gets
one mark (an `enscribeTagError` node carrying `warnedAs`) and one
`file.message(…, 'content-model:not-allowed')`, both made by one function.

---

### 3.5.8 enscribeHeadingAddresses

**Source:** `packages/enscribe/src/interpreter/plugins/heading-addresses.js`; the
two rules for names made from words in `lib/slugs.js`.

**Purpose:** Give each heading its address on the page, and its title the sign that
links to it (#643). The rule is `notes/specs/toc-and-numbering.md` §"A heading's
address".

**When it runs:** Step 5.7, after the table cells are parsed (an id the author wrote
in a cell is given to no heading) and after the content model. Render pipeline only.

**Words:** a title's plain words (`plainWords`; `frameable.md`, "A caption's plain
words"), asked before references are resolved, so a reference in a title gives none.

**Output:** `computedAddress` on a section or book part without an `id`;
`computedSign = { href, label }` on its title, where `heading-links` is on. The
dispatch to HTML writes them (the `id`; an empty `<a class="enscribe-heading-link">`
after the native heading); every contents list reads the address (`addressOf`,
`lib/section-kinds.js`).

---

### 3.6 enscribeNotes

**Source:** `packages/enscribe/src/interpreter/plugins/notes.js`

**Purpose:** Register note elements (record-only). Walks the tree with `discover()`,
calls `registry.assign('note', id, { numbered: true })` for each `<note>` node
found, and stores `{ node, entry }` pairs in `file.data.enscribeNotesPending`.
`<note>` nodes **stay in the tree** at their authored positions through steps 9–10
so that any cross-references/cites inside note bodies are resolved before placement. Actual
marker splicing and note-list injection are done by `enscribeNotePlacement` (step 11).

**Placement modes:** Each note has a `placement` kwarg (also accepts `position`
as a legacy alias). The placement value is read here and stored in
`entry.data.placement` for use by `enscribeNotePlacement`. Valid values:

| Value | Class on `<note-list>` | `<li>` class |
|-------|------------------------|--------------|
| `end` (default) | `endnotes` | (none) |
| `foot` | `footnotes` | (none) |
| `side` | `notes` | `sidenote-fallback` |

All placement modes collect notes into a single `__note-list` in
`<article-back>`. Per-section footnote collection — placing `placement=foot`
notes at the bottom of each section rather than aggregating them in
`<article-back>` — is part of the design for the `foot` placement; the
single-list aggregation is the current behavior pending the per-section
walk.

When a document uses more than one placement mode, the class falls back to
`notes` (neutral). This fallback is applied by `enscribeNotePlacement`.

**Registry:** Uses `registry.assign('note', node.id || null, { numbered: true })`
to claim a numbered slot. Sequential numbers are assigned when
`registry.numberRegistry()` runs in `enscribeApplyNumbers` (step 8). The
registry is shared across plugins via `file.data.enscribeRegistry`.

**Tree walk:** Uses `discover()` from `core/walkers/discover.js` — a pre-order DFS
that recurses into `enscribeTag.content` arrays (skipping opaque-content nodes), mdast
`.children` arrays, and what a node carries beside its body: its `parts` and a table's
cells (`descendCarried`). The walk itself changes nothing; a visitor may change the
node it is given, in place.

---

### 3.7 enscribeNumbering

**Source:** `packages/enscribe/src/interpreter/plugins/numbering.js`

**Purpose:** Register the numbered kinds (`NUMBERED_TAGNAMES`: display math and
the math environments, figures, tables, the theorem family, boxes, minipages, …)
with the registry; register `section`, `sub-section`, and `sub-sub-section` nodes,
and every `book-part` (a chapter, an appendix, a preface, …; #246), for
cross-reference lookup; and register code-block sigil nodes (tagname
`` ``` ``) for cross-reference lookup. Stores `{ node, entry }` pairs for
numbered elements in `file.data.enscribeNumberingPending`. Display numbers
are assigned by `enscribeApplyNumbers` (step 8) after `numberRegistry()`
runs.

**Numbered kinds and their settings.** `NUMBERED_TAGNAMES` maps each numbered
tagname to its registry type, and `CONFIG_KEY` maps each registry type to its
document setting (`number-equations`, `number-figures`, …). Tagnames that share a
registry type share its counter and its setting: `lemma`, `corollary` and
`proposition` follow `number-theorems`. (Every display is `display-math`, whatever
its environment word, so all follow `number-equations`.) `remark` and `proof` have no
setting: the element's flag and its label decide them.

**Section registration (AUD-09 fix):** `section`, `sub-section`, and
`sub-sub-section` nodes are registered with `numbered: false`. This makes them
findable by label via `registry.findByLabel()` for cross-references (e.g.,
`<xref @sec:intro>`), without assigning sequential numbers.

**Duplicate authored ids (#403):** an authored id that registers twice — a colon
id colliding across types (the label index is cross-type), a plain id within its
type — is a **warned last-wins**: the render is deterministic (the last
declaration wins; references resolve to it, nothing is dropped) and the build
says so — one `registry:duplicate-id` warning per duplicate through the #402
diagnostics seam, about the later declaration's tree node and naming the first
origin's position when known. When the first declaration stands in another file
(a chapter's, an included file's, or the master's), the message names that file
before its line, as every message names a file (`delivery-modes.md`,
"Diagnostics"; #619), in the console's form: "first declared at
book/ch1.emd:7:1". Being about the node, the warning names the node's
line in the command line, and in a document written in HTML the library hands the
node's element to the browser's console (`ehtml-spelling.md`, "Messages"). The
detection lives in the shared registry's `assign()` (one sink wired by
`ensureRegistry`, so every registerable — sections, figures/tables/equations,
notes, code, book-parts, and any future `assign` caller — gets the one policy
with no per-plugin wiring). A page of a website does not yet: its read-through
registry has no sink ([#927](https://github.com/enscribejs/enscribe/issues/927)).
Registries that already carry their own **visible** collision flags exceed the warning
floor and keep them: duplicate citation keys (library-load) and duplicate
data-store ids (asset-load). The website site-registry merge (cross-page
anchors) and pinned page slugs have their own collision story in the website
assembly layer.

**Code-block sigil registration (G4 / AUD-09 closure):** `` ``` `` nodes
are registered under registry type `code` with `numbered: false`. A
colon-label id (e.g. `<``` python #code:newton | ... ```>`) lands in the
label index, so `<xref @code:newton>` resolves via the same
`registry.findByLabel()` path that sections use. A Markdown fence is the same node
(§"Fenced code: one node in three spellings", #480), so a fence whose first
line carries a colon-label id (```` ```python #code:newton ````) lands in the
label index as the sigil does. A code block with no id, in any spelling, is
not referenceable (AUD-09, `notes/archive/audit-findings-2026-05.md`). Switching to numbered listings later requires
flipping `numbered: false` to `numbered: true` here, adding `'code'` to
`NUMBERED_TAGNAMES`, and adding a `CONFIG_KEY` entry for `'code'`.

**Glossary entry registration (#794):** a `<glossary-entry>` with an id is
registered under registry type `glossary-entry` with `numbered: false`, so
`<xref @term:otter>` resolves into the entry by the same `registry.findByLabel()`
path a code block's label takes (`glossary-entry.md`, "Cross-referencing"). Its term
(`<dt>`) is its name, as a section's title is (reply 29-91), so the entry is registered
with the term's plain words as its title, and a reference on its page prints the term
(`Otter`), by the table of §3.9's rule for a target with a title. An empty term leaves
the label's tail (`otter`). An entry with no id is not registered, as an element with no
number and no label is not.

**The numbering decision** (#836; ruled 2026-12-17). This is the one statement of how
an element of a counted kind gets a number; every other page that speaks of numbering
points here. In Ariel's words: "Nothing gets numbered unless at least one of the
following is true: Numbering is turned on for it globally. It has a label. Numbering is
turned on for it locally. And, locally always wins. That way it has nothing to do with
what kind of object it is, or whether or not it has or doesn't have a caption."

It is decided once, in this plugin's visitor, by `readBoolKwarg()`
(`lib/bool-kwarg.js`), for every counted kind alike. Three steps, in order; the first
that answers decides:

1. **The element's own flag**: `+numbered` / `-numbered` (`node.booleans.numbered`), or
   the same written as a value, `numbered=true` / `numbered=false`.
2. **The document's setting for its kind**, `<config number-<kind>=…>`: `true` (or the
   bare flag) numbers every element of the kind; `false` numbers none.
3. **Its label**: an element that is labelled (below) is numbered; one that is not, is not.

So the order is the element, then the document, then the label. **Locally always
wins**, in both directions: `+numbered` numbers an element with no label in a document
whose setting is `false`, and `-numbered` leaves a labelled element unnumbered. A
document's `false` wins over a label (ruled 2026-12-17): an author who labels figures
only to link to them writes `<config number-figures=false />` once.

**No kind has a rule of its own**, and a caption plays no part. Whatever the kind, a
figure, a table, a display, a theorem, a box, a remark, a proof, a minipage: with no
flag and no setting, it is numbered exactly when it has a label.

```
<fig src=pot.png | A pot.>                →  A pot.                (no label: no number)
<fig #fig:cup src=cup.png | A cup.>       →  Figure 1.  A cup.     (a label)
<fig src=jug.png +numbered | A jug.>      →  Figure 2.  A jug.     (its own flag)
<proof #prf:x | Take two points.>         →  Proof 1.  Take two points.
<config number-theorems />                   every theorem, lemma, corollary and proposition is numbered
```

**Kinds that share a count** (`lemma`, `corollary` and `proposition` with `theorem`; the
drawings, diagrams and frames with `fig`) share it among the elements that are numbered:
each element decides for itself, and the count advances only for the numbered ones.
Where the count starts again (`counter-reset-scope`) is unchanged.

**The value `labeled`** (#499) named what the third step now does with no setting. It is
retired: still accepted, with its spelling `labelled`, and it means exactly what no
setting means, so a document that carries it keeps working and says nothing. The docs do
not teach it and no importer writes it. It is declared as a retired word of each numbering
key in `CONFIG_KWARGS` (`lib/apparatus-allowlists.js`), and config discovery, where config
enters the system (§3.2), leaves it out of the settings map: no reader, docs page or
settings gear sees it. Like any later setting of the same key it replaces an earlier one,
with no setting: `<config number-figures=false />` and then `<config number-figures=labeled />`
leave the figures to their labels. The author's source keeps it (`lift` and `lower` write
it back).

**What "labelled" means.** An element is labelled when it carries an id
(`node.id`) at the moment numbering runs. Any id counts, not only a colon label:
an `#id` the author wrote, an id an importer carried over from the source file,
and an asset id that `<fig src=@id>` adopts (asset resolution runs before
numbering, and the figure answers to that id). The ids the registry makes up for
its own entries (`equation-3`) are never written onto the node and do not count.

**A statement prints its word, with its number when it has one** (ruled 2026-12-17).
"Theorem 2." when numbered; "Theorem." when not, as LaTeX prints `theorem*`; the same for
every kind of statement. The head says what the element is; it is not a rule about
numbering, and no kind has a list of its own for it.

**Headings are another machine.** A heading is numbered only when the document asks
for numbered sections (`<config number-sections />`, to `number-depth`); `-numbered`
takes one heading out of the sequence and the count does not advance; `+numbered` does
not number one heading alone, since a heading's number is its place in the outline. **A
label does not number a heading**: `<section #sec:methods | Methods>` in an unnumbered
document is "Methods", and a reference to it prints "Methods". What the two machines
share: the one list of labels (a reference resolves either), the words a reference prints
(`xref-prefix-…`), and the chapter and section boundaries at which the counted kinds'
counts start again (`counter-reset-scope`). What each keeps: headings nest and number by
their place in the outline, for the whole document; the counted kinds count flat within
their chapter or section, each element deciding by the rule above.

**Not counted kinds**: footnotes (numbered by their own count, or marked, as the
document's note style says), an ordered list's items (the list's form), code listings
(registered for references by label, never numbered), lines of code, the numbers of a
citation style, and the pages of a print export.

**An invalid value** (`<config number-equations=label />`) gets one
`config:invalid-value` warning at config discovery (§3.2): `expected true or
false (or the bare flag form); the default applies`. It is no setting (§3.2, #529), so the
element's label decides, as the warning says.

A `<minipage>`'s contents are numbered by the box's own numbering settings, not
the document's (`minipage.md`, "The seal policy").

An element inside a table cell is registered under every scope, a scoped book's
chapter-prefixed numbers included: both of numbering's walks reach a table's cells
(`pipeline.md`, numbering; #475).

**Side effects per numbered element node:**

- `node.registryType` = the kind's registry type (`equation`, `figure`, … — set immediately)
- `file.data.enscribeNumberingPending.push({ node, entry })` (deferred;
  `node.computedNumber` is set by `enscribeApplyNumbers` in step 8)

An unnumbered element with an id is still registered (a reference by its label finds
it), with `number: null` and `numbered: false`. An unnumbered element with no id is
not registered at all, whatever its kind: nothing could refer to it.

Entries whose id contains `:` are indexed in the cross-type label index for
cross-reference lookup.

**Tree walk:** Uses `discover()` from `core/walkers/discover.js` (same shared walker as
`enscribeNotes`).

---

### 3.8 enscribeApplyNumbers

**Source:** `packages/enscribe/src/interpreter/index.js` (anonymous plugin defined inline).

**Purpose:** Assign display numbers to all registered numbered elements and write
them back onto the nodes.

**What it calls:**

1. `registry.numberRegistry()` — assigns sequential display numbers to all
   registered entries (equations, figures, tables, notes) in a single ordered pass.
   After this call, `entry.number` is a positive integer for numbered entries,
   `null` for unnumbered.
2. `fillNumbering(file)` (from `plugins/numbering.js`) — reads
   `file.data.enscribeNumberingPending` and sets `node.computedNumber = entry.number`
   on each node.

**Why two calls:** Steps 6–7 (`enscribeNotes`, `enscribeNumbering`) each claim
registry slots during their walks. `numberRegistry()` must run once after all
registration is complete so that numbers are assigned in a single ordered pass.
`fillNumbering` then writes the assigned numbers back to nodes.

**Must run after:** Steps 6 (`enscribeNotes`) and 7 (`enscribeNumbering`) — all
registration must be complete before numbering is computed.

**Must run before:** `enscribeXrefResolution` (step 9) — cross-reference resolution reads
`entry.number` when computing reference display text; nodes must have `computedNumber`
set before cross-reference text is built.

---

### 3.9 enscribeXrefResolution

**Source:** `packages/enscribe/src/interpreter/plugins/xref-resolution.js`

**Purpose:** Replace each `<xref>` node with either a `__xref-marker` (resolved)
or `__xref-error` (unresolved) internal node.

**When it runs:** After `enscribeApplyNumbers` (step 8). At this point all numbered
elements have `computedNumber` set and their colon-ids are in the label index.

**Target id extraction:**

- `node.atRefs[0]` (canonical: `<xref @eqn:newton>`)
- `node.kwargs.target` (legacy fallback: `<xref target=eqn:newton>`)
- Neither → `__xref-error` with `targetId: '(none)'` and a `file.message()` warning.

**Resolution:** Calls `registry.findByLabel(targetId)`. Only colon-ids (ids
containing `:`) are in the label index — the design intentionally uses the
colon-id convention as the cross-reference namespace (see DESIGN.md, "Design
tensions and accepted tradeoffs"). An `<xref>` targeting a non-colon id always
produces `__xref-error`.

**Reference text computation:**

The display text for a resolved reference is derived from the id prefix and
the entry's number:

| Condition | Display text |
|-----------|-------------|
| Known prefix + numbered | `"equation 3"`, `"figure 1"`, etc. |
| Unknown prefix + numbered | just `"3"` |
| `format=number` + numbered | just the number, whatever the prefix: `"3"`, `"2.1"`, `"A"` |
| Unnumbered target | its title (a section or book part), else the label-tail of id (e.g., `"newton"` from `eqn:newton`); the same under `format=number`, which also warns `xref:no-number` unless the reference has words of its own |

The built-in words are one dictionary, `DEFAULT_PREFIXES` in
`core/xref-prefixes.js` (id prefix → word); the reference pages publish it
under `<xref>`, generated from it.

Config key `xref-prefix-{prefix}` overrides a prefix word per-document.

**`format`** (#540) is read and checked in `processXref`, where the file is at
hand, as `cite-resolution` checks `style=`, before the target is looked up, so
a value that is not accepted is reported whether or not the target resolves. The accepted values are `xref.md`'s
declared `format` values, read from `VOCABULARY`; a load-time equality
assertion binds them to the values `computeXrefText` gives a meaning, so a value
declared and not built fails at load. An accepted value reaches
`computeXrefText` and the marker's `xrefFormat` (written as `data-xref-format`).
Any other value gets one `xref:invalid-format` warning (the kwarg, the value,
the accepted values, "the default applies"), the default text and no
`xrefFormat`; the node keeps the authored kwarg, so `lift` / `lower` write it
back. `format=number` on an unnumbered target gets one `xref:no-number`
warning, unless the reference has words of its own. Neither is flagged in the document (`principles.md`, "Always both
channels"). What each value prints is
stated in `xref.md`. The `type` kwarg flows through to `data-xref-type` and does
not change the text. The `+link` / `+preview` boolean
flags control the rendered output's anchor-vs-span shape and hover-preview
attachment respectively (both default true). The `+title` flag is reserved.
The marker's `content` is the words the reference prints, decided here and
nowhere else: the reference's own words (its content: `<xref @id | the first
part>`), their markup kept, else one text node holding the generated `text`
(`xref.md`, "Pipe content"; #502). The page's handler and the plain words
(`plain-words.js`) read that content as any content is read. With words, `format` changes no text, though its value is still
checked; `xref:no-number` is not said, since no number is printed. An empty
pipe gives no words. The JATS and Pandoc exports still write the generated
text (#961).

---

### 3.10 enscribeCiteResolution

**Source:** `packages/enscribe/src/interpreter/plugins/cite-resolution.js`

**Purpose:** Replace each `<cite>` node with `__cite-marker` (resolved keys)
and/or `__cite-error` (missing keys — or all authored keys when no library is in
scope, #395) internal nodes.

**When it runs:** After `buildCitationIndex` (step 5). If `file.data.enscribeCitations`
is not set, no `<library>` is declared in a `<data>` block (§3.5, #539). Every `<cite>`
still renders a visible `__cite-error` with its authored keys, never a silent empty
element (#395 always-renders), and the stream says `no <library> in scope for "<keys>"`,
which is then always true.

A key missing from a library that **did not load completely** (`incomplete`) is said
as `key not found in library: "<key>" (the library did not load completely — see the
library-load warnings)`. That sends the author to the library-load warnings, which name
the source and the line. Otherwise it is said as `key not found in library: "<key>"`.
The page marker is the same `??cite: key??` in every case.

**Reading the interior.** A parsed `<cite>` carries its arguments region verbatim
(`node.rawArgs`), and the resolver reads it under the citation item grammar
(`packages/ehtml/elements/cite.md`, "The citation item grammar"; the reader is
`lib/cite-items.js`): items of the form `prefix @key, locator suffix`, separated by `;`,
or by a `,` that stands before an `@`-key — `<cite @Smith2020>`,
`<cite @Smith2020, @Jones2019>`, `<cite see @Smith2020, pp. 33-35; @Jones2019, ch. 1>`.
Two `@`-keys with no separator between them (`<cite @Smith2020 @Jones2019>`) are one
malformed item: it renders a visible `__cite-error` that carries the item's text. An
interior with no `@` in it is a plain key list. The kwarg long form (`page=` …,
`prefix=`, `suffix=`) is merged onto a single-item cite by the same module.

**Key extraction for a node with no `rawArgs`** (a synthesized tree, such as an
importer's; tries four sources in order):

1. `node.atRefs` — the keys of the `@key` arguments. `@` is stripped by the grammar; `atRefs` contains bare keys.
2. `node.positional` — bracketed form: `<cite [@Smith2020, @Jones2019]>`. Each item is a string with `@` preserved; the resolver strips `@` from each item.
3. `node.content` as a string — pipe form: `<cite | Smith2020,Jones2019>`.
4. `node.content` as a parsed array — text extracted recursively. In practice
   this path cannot currently occur because `<cite>` is not in the DSL
   registry; implemented defensively.

**Dispatch per `<cite>`:**

- All keys found → one `__cite-marker` with `kwargs.html` = citation-js output.
- All keys missing → one `__cite-error` with `kwargs.keys`.
- Mixed → `[__cite-marker, __cite-error]` (both visible in output).

**The citations are recorded in citing order (#763).** The citing order is the order in which the citations stand
in the text. A citation in a note counts where the note is marked. A box's citations count where the box stands, in
the order they stand in the box. Each run's walk makes its citations' markers before its notes move (this step, 10,
runs before note placement, 11), so the walk's order is the citing order.

- **What the walk records.** Each citation as citeproc takes one (a cluster: one item per key, `{id, locator, label,
  prefix, suffix}`); the narrative form records two, its author part (`author-only`) and its year part
  (`suppress-author`, #418). The suffix is passed as the reader returned it, with its own leading comma or space;
  nothing is added to it here. Each record keeps its marker and the keys the library holds. The run's record, in
  citing order, stands on its file (`enscribeCiting`).
- **A box's citations.** The box's own run makes their markers and records them in its walk, before the box's notes
  move, and formats none. The deferred phase hands the box's record up with its resolved body
  (`node.minipageCitations`). The document's walk meets the box where it stands (it walks `cite` and `minipage`
  nodes in one pass) and takes the box's record there. A box in a box hands its record to the outer box's run in the
  same way. Like the box's other messages, a box's message about a citation stays with the box (`minipage.md`,
  "Citations").
- **The document's order.** When the walk is done, the step writes the document's first-cited `order` from the
  record. A box's own run writes none.
- **The words come later.** A marker's words are written by the bibliography step (§3.12, "The citations' words"),
  from the same record. That step runs after the notes move, so it knows which list holds each citation, and it makes
  each list and its citations' words from one group of the record.

**CSL-driven ordering.** Multi-key citations are sorted by the CSL processor
(usually alphabetically for author-date styles), not in the authored key
order. Preserving authored order would require post-processing
citation-js's output and is open work in the roadmap.

---

### 3.11 enscribeNotePlacement

**Source:** `packages/enscribe/src/interpreter/plugins/note-placement.js`

**Purpose:** Splice `__note-marker` nodes in place of `<note>` nodes, build
`__note-list-item` nodes from the now-resolved note content, and inject a
`__note-list` into `<article-back>`. This is the placement step that was separated
from `enscribeNotes` in the R3a refactor.

**When it runs:** After `enscribeCiteResolution` (step 10). At this point:
- `<note>` nodes are still in the tree (they stayed through steps 9–10 so their
  content arrays were resolved — cross-references/cites inside note bodies are now
  `__xref-marker`/`__cite-marker` nodes).
- `entry.number` is set for each note (from step 8).
- `file.data.enscribeNotesPending` holds `{ node, entry }` pairs in document order.

**What replaces an inline `<note>`:** A `__note-marker` internal node:

```js
{
  type: 'enscribeTag',
  tagname: '__note-marker',
  kwargs: {
    noteId: 'note-1',    // assigned id
    number: 1,           // sequential display number (from entry.number)
    refId: 'noteref-1',  // id of the superscript marker element
  },
  content: [],
}
```

**Note list items:** Collected into `__note-list-item` nodes with kwargs:

```js
{ number, refId, sidenote: true|false }
```

The `content` of each `__note-list-item` is the original `<note>` content
(the mdast array from `remarkRecursiveContent`, now containing resolved
`__xref-marker` / `__cite-marker` nodes).

**Note list injection:** A single `__note-list` is prepended (`unshift`) to
`article-back.content`. If no `<article-back>` exists, one is created.
When a document uses more than one placement mode, the class on `<note-list>`
falls back to `notes` (neutral).

**Tree walk:** Uses `walkReplace()` from `core/walkers/walk-replace.js` to splice
`__note-marker` nodes in place of the found `<note>` nodes.

**One free space before the marker (#613).** Ruled by Ariel, 2026-12-12: "You get one
free space." One space in front of a note is not shown: the note's number sits against the
word before it. A line break in front of a note reads as one space, as it does everywhere
in a paragraph, so it is the free one.

| The author writes | The page shows |
|---|---|
| `rivers<^ Mostly at night.>` | rivers¹ |
| `rivers <^ Mostly at night.>` | rivers¹ |
| `rivers.` and the note on the next line | rivers.¹ |
| `rivers  <^ Mostly at night.>` (two spaces) | rivers ¹ |

- The rule is built in one place: the splice above. Where the node before a `<note>` is text
  that ends in one space, one tab or one line break (CR LF counts as one), that one space or
  line break is left out as the marker takes the note's place. Only the node directly before
  the note is read: a space outside a tag the note opens (`rivers <b | <^ n> fast>`) stays.
- A no-break space (U+00A0, `&nbsp;`) is a character, as the HTML reader reads it, not a
  space: it stays, and the number shows after it on the same line.
- It holds for every spelling of a note (`<^ …>`, `<note | …>`, `<note>…</note>`) and every
  position (foot, end, margin), since each is a `<note>` here. It holds wherever a note
  stands: after a bracket or a quotation mark, after another note, in a table's cell, in a
  heading. A note at the start of its paragraph has no space before it, and nothing changes.
- It is about notes only. A citation or a cross-reference keeps the space before it: each
  is a word of the sentence.
- The source is not changed: `lift` and `lower` write back the spaces the author typed. The
  space is left out of what is rendered and of the JATS export, which is made from this tree.

  **What it does not do yet.** The export through Pandoc (LaTeX, Quarto, Word) is made from
  the source before this step, and still writes the space (`rivers \footnote{…}`). Whether
  this fix reaches it waits for Ariel (#613).
- A browser shows a run of spaces as one (CSS `white-space: normal`; measured in Chrome).
  So two or more spaces before a note show as one space: the author who wants a space
  writes two.

---

### 3.12 enscribeBibliography

**Source:** `packages/enscribe/src/interpreter/plugins/bibliography.js`

**Purpose:** Render the bibliography HTML where the list stands (in an article's body, #521) or inject it into the back-matter
region — `<article-back>` for an article, `<book-back>` for a book.

**When it runs:** After `enscribeCiteResolution` (`citations.order` and the record of citations are written) and after
`enscribeNotePlacement` (the notes stand where the page shows them).

**What a list holds:** the works cited where it stands, one rule for every list: the
document's list holds the keys of `citations.order`, a chapter's list the keys its
chapter cites, in a table's cell and a box too (a note the page collects at the book's end
is cited there, not in the chapter), in citing order, from its group of the record ("The citations' words"). A list whose author asks for every work (`<bibliography type=full>`)
holds the cited ones, then the rest of the registry, and carries
`data-bibliography-type="full"` on the page. `type=cited-only` is the default; any
other value (`hybrid`, which is planned) lists the cited works, with a message. A marker
the page does not fill (one inside a box) still says what the list the page adds holds.

**The citations' words (#763).** This step formats the citations of the run's record (`enscribeCiting`, written by
enscribeCiteResolution in citing order) and makes the lists from the same record, so a citation's number and its
work's place in a list cannot disagree.

- **The groups.** A chapter that keeps a list of its own (split_bib) is a group: the records whose markers stand in
  the chapter now, after the notes have moved, in citing order. Its numbering starts again with that chapter's list,
  its citations take their words from it, and its list holds the group's works in that order. A note the page
  collects at the book's end leaves the chapter, so its citation is in no chapter's group. The document's list holds
  every work the document cites, in `order`, so the document's group is every record, and a citation in no chapter's
  group takes its words from it. A list never walks the tree for its order.
- **Formatting.** Citation-js's own engine formats a group: `plugins.config.get('@csl').engine(data, style, 'en-US',
  'html')`, from `lib/citation-js.js`, the engine its `citation` output uses, over the data `Cite#format` gives every
  output, `plugins.input.util.clean(cite.data)`. One `rebuildProcessorState` formats a group (and a second, for a style
  that prints no names: the next item), and each marker takes
  its words (the narrative form's two, joined by a space). So a numbered style numbers each work where it is first
  cited, an author-date style tells two works of one author and year apart (2020a, 2020b) as the list does, and
  Enscribe keeps no counter beside citeproc's.
- **The narrative form's authors in a style with none (#863).** A numbered style prints no names in a citation,
  so citeproc prints `[NO_PRINTED_FORM]` for the narrative form's author part. The bibliography step asks citeproc
  once for each style whether the style prints the authors alone: citeproc formats a made-up work's authors with
  it, and the words must hold the made-up author's name (`printsAuthorsAlone`, `lib/citation-styles.js`). A style
  file is asked in the same way whether it prints a citation at all. For a style that does not print the authors,
  the default style, `apa`, formats the whole group in a second run, and the author parts take their words from
  it. So the names are those `apa`'s own narrative form prints in the same document, told apart as `apa` tells
  them apart ("J. Smith"). Every other citation, the narrative form's number part included, takes its words from
  the document style's run, which leaves the author parts out. So the number is the one a plain citation in that
  place takes: "Goodall (1)".
- **A format error.** If citeproc throws for a group, each citation of the group shows `??cite-error: …??`, and one
  message (`cite:format-error`) names the group's first citation. The step does not format each citation alone
  again: with the data cleaned as above, no citation is known that fails in a group and not in the list, and such a
  citation stops the list too.
- **Why the engine once,** not the `citation` output's `citationsPre`: called once for each citation, that formats
  every earlier citation again. Measured, 200 citations took 9.3 s that way and 1.1 s at once, with the same words
  (2026-12-23, citation-js 0.7.22; 0.9.0 keeps both the engine and the option).
- **A box's run** formats nothing: its citations are in the document's record, and the document's run formats them.

**Empty case:** a list that holds no work. Where the author placed the
`<bibliography>` tag, a visible placeholder stands under its heading, with a message.
Where none was placed, no bibliography is injected. A `type=full` list is empty only
when the libraries are: it needs no citation in the text.

**Placement:**

- **Where the author wrote it** (#521; ruled by Ariel, 2026-12-24: "if they choose it,
  that's where it goes"). A `<bibliography>` written before the end of the body stays in
  the body: article structuring keeps it there, and section nesting gives it a section
  of its own where it stands, at the level of the section it is written in: that
  section ends, the list stands beside it, and its heading is a heading of that level
  ("References" between two sections, as at the end). Text written after it, up to the
  next heading, goes on in the section around it. One written after the body (the usual
  place, after the last section, or among the back matter) is back matter, as before,
  and JATS keeps its `<ref-list>` in `<back>`. Either is found where it stands and
  replaced in place with a `__bibliography` internal node.
- Otherwise: the back-matter region is found or created — `<article-back>` for
  an article, `<book-back>` for a book — and `__bibliography` is appended
  (`push`) to its content, after notes (which used `unshift`).

**Book placement (design decision, 2026-05-29):** a book gets a **single
document-wide bibliography** placed at the end of `<book-back>`, mirroring the
article path. book-structuring creates `<book-back>` only when there is
back-matter (appendix/glossary); if none exists, bibliography creates one and
appends it to the `<book>`. A `<bibliography>` that stands inside a chapter of
a multi-file book — written in any file the master names, by any route — is that
chapter's list instead: the assembler marks it `chapter-scoped`, book structuring
keeps it in its book-part, and this plugin fills it with the references that
chapter cites (`master-document.md` §Citations).

**HTML generation:** citation-js `format('bibliography', ...)` with
`style`, `format: 'html'`, `lang: 'en-US'`. Each `.csl-entry` div
gets `id="ref-{KEY}"` injected alongside its existing `data-csl-entry-id`
attribute. This gives the hover-preview JavaScript something to look up via
`document.getElementById('ref-KEY')`.

**`__bibliography` kwargs:** `{ headingHtml, bibBodyHtml }`. The heading is
`<h2>{text}</h2>`, or, for an article's list in the body, a heading of the level it stands at, which the
heading-level step stamps on the marker (`listHeadingLevel`, #521), where `{text}` is the `bibliography-heading` config value when
set, else `References`. The author-supplied text is HTML-escaped (the heading is
emitted as a raw hast node).

---

## 4. The compile step

The compile step is registered as `this.compiler` in unified (the standard API
for the stringify step). It runs after all mdast-transform plugins complete.

### 4.1 mdast → hast

```js
const hast = toHast(tree, {
  handlers: { enscribeTag: tagHandler },
  allowDangerousHtml: true,
});
```

`toHast` from `mdast-util-to-hast` converts standard mdast nodes via built-in
rules. The `enscribeTag` handler is called for every `enscribeTag` node in
the tree. A custom `html` handler (`htmlNodeHandler`) processes author-written
raw HTML: a tag in the vocabulary passes through, a non-vocabulary tag is
escaped to literal text (no HTML passthrough), and an HTML comment
(`<!-- … -->`) is stripped entirely. `allowDangerousHtml: true` remains set so
the interpreter's own injected raw nodes (KaTeX output, citation HTML, table
raw mode) emit verbatim — it does not re-enable passthrough of author HTML,
which the `html` handler has already converted.

### 4.2 Asset injection

After `toHast` produces the hast tree, the compiler runs a fixed-order
post-compile injection phase of nine injectors — table-of-contents, margin
layout, strict-mode flag, book scripts, document fonts, theme, KaTeX CSS,
hover-preview, and external-DSL assets — each prepending to `hast.children` only
when its feature is in use. See section 10 for the full enumeration, trigger
conditions, and the load-bearing order.

### 4.3 Formatting and serialization

```js
rehypeFormat()(hast);
return toHtml(hast, { allowDangerousHtml: true });
```

`rehypeFormat` adds indentation and line breaks to block elements while leaving
inline content and `<style>` / `<script>` contents untouched.

`toHtml` with `allowDangerousHtml: true` emits raw-node values verbatim (used
for KaTeX output, citation HTML, inline CSS/JS blocks).

---

## 5. Handler dispatch

The custom `enscribeTag` handler is produced by `createEnscribeTagHandler(opts)`
in `packages/enscribe/src/interpreter/interpret-plugin.js`. It is called once
per `enscribeTag` node during `toHast`.

### 5.1 Dispatch order

For each node, the handler performs this sequence:

1. **INTERNAL_REGISTRY lookup** by `node.tagname`. If found, call the registered
   function and return the result (or `null` to suppress the node).

2. **Vocabulary lookup** by `node.tagname` directly. By this point in the
   pipeline, the normalize-to-canonical gate (`plugins/normalize-to-canonical.js`,
   pipeline step 1.5) has rewritten every sigil tagname to its canonical eHTML
   vocabulary name via the tagname↔sigil map's lift direction — sections
   (`#`/`##`/`###` → `section`/`sub-section`/`sub-sub-section`), math
   (`$`/`$$` → `inline-math`/`display-math`), and code (`` ` ``/` ``` ` →
   `inline-code`/`code-block`). The runtime sigil translation that previously
   lived here (`resolveVocabKey`) was removed when the gate consolidated this
   work; see `DESIGN.md` §"The single gate".

3. If the vocabulary lookup did not find an entry:
   - Emit `warnUnknownTag(tagname)` to console.
   - Return `makeUnknownElement()`, which renders the tag as **literal text**
     reconstructed from the node's parsed parts and emitted as text nodes, so
     the serializer escapes `<`/`>`. An unrecognized tag is not an error and is
     not passed through as HTML; the reader sees the angle brackets. The
     literal is reconstructed in the **same authoring form the author used**,
     read from the node's `form` field (plus `selfClosing` and content
     presence) — not canonicalized to one form:
     - `form: 'long'` → `<tag …>content</tag>`
     - `form: 'short'` with content (pipe form) → `<tag … | content>`
     - `form: 'short'`, `selfClosing` → `<tag … />`
     - `form: 'short'`, no content → `<tag …>` (bare opener)

     So `<glurp>hi</glurp>` displays as `<glurp>hi</glurp>` and `<glurp | hi>`
     as `<glurp | hi>`. When the content was re-parsed into child nodes (the
     default-handler case), the children are still rendered between the literal
     opener and closer, so a *recognized* tag nested inside an unrecognized one
     keeps rendering (e.g. the `<b>` in `<glurp>see <b>bold</b></glurp>`).
     Attribute order and quoting are canonicalized by `reconstructOpener` — the
     echo is form-faithful, not byte-exact. (Same-line long form is a
     recognized authoring spelling — see `shorthand-syntax.md` §"Long-form
     tags"; only the *tagname* is unknown here, not the syntax.)

4. **SUPPRESSED_APPARATUS check.** If the (now-confirmed) vocabulary tag is in
   `SUPPRESSED_APPARATUS` (`<data>` / `<library>`), return `null` — these are real
   vocabulary tags whose body renders to nothing (their content is consumed at
   build time by `library-load.js`). They are kept distinct from INTERNAL_REGISTRY,
   which holds only plugin-created nodes that have no vocabulary entry.

5. If `vocab.interpreter_strategy === 'handler'`:
   - Look up `vocab.handler_module` in HANDLER_REGISTRY.
   - If found, call `handlerFn(state, node, vocab, opts)`.
   - If the handler throws, emit `warnHandlerError()` and fall through to
     schema dispatch.
   - If the module is not in HANDLER_REGISTRY, emit a warning and fall
     through to schema dispatch.

6. **Schema dispatch** (fallback and default for `interpreter_strategy: schema`).

### 5.2 INTERNAL_REGISTRY

The `INTERNAL_REGISTRY` is a `Map<string, fn>` of nodes created by structural
plugins. These nodes do not have vocabulary entries and must be dispatched
before the vocabulary lookup.

The full internal-node registry — each `__*` type, its producing plugin, handler,
and rendered output — is the **internal node types** table in
`notes/specs/pipeline-contract.md`.

**SUPPRESSED_APPARATUS.** Separately, `<data>` and `<library>` are **real
vocabulary tags** (they have `data.md` / `library.md` entries) whose rendered body
output is suppressed — their content is consumed at build time by
`library-load.js`, so they emit nothing. They are listed in a small
`SUPPRESSED_APPARATUS` set and suppressed in dispatch step 4 (after the vocabulary
lookup confirms them), **not** in INTERNAL_REGISTRY — which is reserved for
plugin-created nodes that have no vocabulary entry, so each registry's name matches
its contract.

### 5.3 HANDLER_REGISTRY

The `HANDLER_REGISTRY` maps vocabulary `handler_module` strings to handler
functions. Elements with `interpreter_strategy: handler` go through this path.

| `handler_module` | handler function | vocabulary key |
|------------------|-----------------|---------------|
| `./handlers/figure.js` | `figureHandler` | `figure` |
| `./handlers/math.js` | `mathHandler` | `inline-math`, `display-math` |
| `./handlers/code.js` | `codeHandler` | `code` |
| `./handlers/code-block.js` | `codeBlockHandler` | `code-block` |
| `./handlers/inline-code.js` | `inlineCodeHandler` | `inline-code` |
| `./handlers/table.js` | `tableHandler` | `table` |
| `./handlers/diagram.js` | `diagramHandler` | `diagram` (engine read from `positional[0]`) |
| `./handlers/svg.js` | `svgHandler` | `svg` |
| `./handlers/frame.js` | `frameHandler` | `frame` |
| `./handlers/theorem.js` | `theoremFamilyHandler` | `theorem`, `lemma`, `corollary`, `proposition`, `definition`, `example`, `remark`, `proof` |
| `./handlers/aside.js` | `asideHandler` | `aside` (frameable boxed-prose member; #31) |

The retired `<mermaid>` / `<abc>` tags have no handler entries of their own:
the gate expands them to `<diagram mermaid>` / `<diagram abc>`, and
`diagramHandler` dispatches on the engine positional to the per-engine render
path. Likewise `<csv>` / `<tsv>` expand to `<table …>` and reach `tableHandler`.

### 5.4 Vocabulary loading

The vocabulary ships as a build-time-generated data module. The interpreter
imports `VOCABULARY` from the `ehtml` package and wraps it in a
`Map` at module load (preserving the `vocabulary.get(key)` read-pattern the
dispatch sites use):

```js
import { VOCABULARY } from '@enscribejs/ehtml';
const vocabulary = new Map(Object.entries(VOCABULARY));
```

The wrap happens once per Node.js process (at the top of
`interpret-plugin.js`) and is shared across all pipeline invocations in that
process; this is safe because `VOCABULARY` is `Object.freeze`d and
read-only.

The generated data module lives at
`packages/ehtml/src/data.js` and is committed to the repo. It
is regenerated by `packages/ehtml/build/generate-data-module.js`
(run via `npm run build` in `ehtml`) from the source `.md` files
under `packages/ehtml/elements/`. A `pretest` staleness guard
in `ehtml` regenerates into a temporary path and diffs against
the committed `data.js`, failing CI with a clear instruction if the
committed file has drifted from its source files.

The generator reproduces the loader behavior the runtime once owned: it
reads every `.md` file in `elements/`, parses YAML frontmatter, and keys
by `html_output.element`. Files without frontmatter are tolerated
(lets README/SPEC files live in `elements/` without breaking loading);
malformed YAML fails the build loudly (the developer can and should fix
the source file at build time); duplicate keys warn (later wins).

The generator performs the shorthand-alias post-pass that registers
aliases from each spec's `shorthand_expansions` list. For each
`{ shorthand, expands_to }` pair, the shorthand is added to `VOCABULARY`
as a transparent alias pointing at the same spec object as `expands_to`
(shared reference, matching the loader's prior identity behavior), but
only when three guards hold: `expands_to` is a bare key (contains no
spaces — i.e. it names a vocabulary entry without any attached attribute
clause), `expands_to` is already a primary entry, and `shorthand` is
not. This is what makes `<quote | text>` dispatch to the `<blockquote>`
vocabulary entry rather than falling through to the unknown-tag
fallback. Complex expansions whose `expands_to` carries attribute clauses
(e.g. `book-part book-part-type="chapter"`) are not registered as aliases
— they require attribute-injection at dispatch time and are not handled
by the generator. A shorthand whose name collides with an existing
primary key is reported by the generator and skipped.

---

## 6. Schema dispatch

For elements with `interpreter_strategy: schema`, `schemaDispatch(state, node,
vocab)` builds a hast element mechanically from the vocabulary entry:

```
tagName   = vocab.html_output?.element ?? node.tagname
properties = aggregateHtmlProps(mapAttributes(node, vocab, 'html', htmlEmit))
children   = convertContent(state, node, vocab)
```

### 6.1 Property mapping (`mapAttributes`)

`mapAttributes(node, vocab, target, emit)`
(`@enscribejs/enscribe/core/map-attributes.js`) is the shared attribute mapper for
both output targets: the HTML side calls it with `target: 'html'` and the
`htmlEmit` callback, aggregating the result via `aggregateHtmlProps`; the JATS
exporter calls the same function with `target: 'jats'`. (The former
`buildProperties` wrapper was removed when this shared lift landed.) For the HTML
target it maps:

1. `node.id` → `properties.id`
2. `node.classes` → `properties.className`
3. For each kwarg in `node.kwargs`:
   - Look up `vocab.enscribe_attributes.kwargs[key]`.
   - If the def has a `maps_to` for the target and does NOT have
     `handled_by: 'handler'`, emit the attribute named `def.maps_to[target]`.
   - Kwargs marked `handled_by: 'handler'` are for handler-strategy elements
     only; schema dispatch ignores them.
   - A kwarg declared `role: content` (with `lifts_to_child: <child>`) never
     reaches this step: §3.1 read it as the child of that name. It has no
     `maps_to`.
4. For each boolean in `node.booleans` (the `+flag` / `-flag` surface), apply
   the same rule as kwargs: look up its declaration — either
   `vocab.enscribe_attributes.booleans[key]` OR a **boolean-valued kwarg**
   (`vocab.enscribe_attributes.kwargs[key]` with `values: ['true', 'false']`,
   e.g. `<details>`'s `open`, which also accepts the `open=true` kwarg form via
   step 3). Skip those marked `handled_by: 'handler'` (handler-strategy flags
   such as `+numbered` and `+link`), and require a `maps_to`. A true boolean
   emits its mapped attribute; a false boolean is omitted (HTML boolean-attribute
   semantics) unless the vocab declares a false mapping (not yet a supported
   shape). `<details>`'s `open` is the first real consumer of this branch (#270):
   `+open`, the bare `open` (promoted to `node.booleans` at parse time by the
   #219 bare-known-boolean promotion, which also recognizes boolean-valued
   kwargs), and `open=true` all render `<details open>`; `-open` / absence render
   it collapsed.

### 6.2 Content conversion (`convertContent`)

1. If `node.isOpaqueContent` → return `[]` (content is raw data; not mdast).
2. If `node.content` is not an array → return `[]` (unparsed content; not
   expected after `remarkRecursiveContent` but guarded defensively).
3. Otherwise → convert `node.content` as-is via `convertChildren`
   (`content.flatMap(child => state.one(child, node))`, dropping any child that
   lowers to nothing).

`convertContent` does **not** decide single-paragraph unwrapping. That decision
was already made upstream, at parse time, by the content-model gate in
`parser/recursive-content.js` (`processNodes` computes
`keepParagraph = FLOW_TAGNAMES.has(tagname)`; `extractFromRoot` /
`applyContentModel` apply it). So by the time `convertContent` runs, **phrasing**
elements like `<em>`, `<strong>`, and `<section-title>` have already had their
single-paragraph wrapper removed — the content is inline-only, and the wrapper
would otherwise have produced invalid output (`<em><p>text</p></em>` instead of
`<em>text</em>`) — while **flow** elements already carry their `<p>`. Re-deciding
here would undo the flow wrap.

> **Content-model gate (#326) — landed.** The single-paragraph wrapping
> decision keys on the element's **content model**, not the paragraph count. It
> is made at parse time in `parser/recursive-content.js`: **phrasing** elements
> unwrap a single paragraph to inline children; **flow** elements (e.g.
> `<abstract>`, `<aside>`, `<blockquote>`) keep the `<p>` even for a single
> paragraph; **tight/loose** elements (`<item>`) unwrap a single paragraph
> (tight) but wrap multiple (loose). `FLOW_TAGNAMES` is derived from
> `content.shape.contains` (`src/interpreter/lib/content-model.js`); the former
> `content.type` field was dissolved. The rule and its rationale live in
> `notes/specs/shape-tokens.md` §"Content model and single-paragraph wrapping".

Multi-paragraph content (e.g., a `<blockquote>` with two paragraphs in its pipe
content) is never unwrapped: the paragraphs appear as block children of the
blockquote element.

---

## 7. Handler implementations

### 7.1 mathHandler

**Source:** `packages/enscribe/src/interpreter/handlers/math.js`

**Input:** `enscribeTag` with `tagname: 'inline-math'` or `'display-math'` (the
gate has rewritten the sigils `$` / `$$` and the `<math>` alias);
`content: string` (opaque LaTeX source); `isOpaqueContent: true`.

**Process:**
1. Extract and trim the LaTeX source from `node.content`. For display math, the
   leading word (`node.positional[0]`) is its LaTeX environment: a word in the
   table of `core/math-environments.js` wraps the source in the environment that
   table names (`displayMathTex`, the function the JATS exporter also calls: `align`
   → `\begin{aligned}…\end{aligned}`; no word, no wrap). A word outside the table
   renders, in place of KaTeX's output, the `enscribe-math-error` block
   (`format-words.md`, "The math environments"); the display keeps its id and
   number.
2. Call `katex.renderToString(latex, { displayMode, throwOnError: false, output: 'html' })`.
   `throwOnError: false` makes KaTeX produce a visible error span rather than
   throwing — documents always render to something.
3. Parse the KaTeX HTML string into hast fragments via `fromHtml(html, { fragment: true })`.
4. Strip position data (positions refer to KaTeX's internal string, not the source document).

**For numbered display-math:** If `node.computedNumber != null`, append a
`<equation-number>(N)</equation-number>` after the KaTeX children.

**Output:** `<inline-math>` or `<display-math>` element with KaTeX children.
These are custom HTML element names, valid in browsers as unregistered custom
elements.

### 7.2 figureHandler

**Source:** `packages/enscribe/src/interpreter/handlers/figure.js`

**Input:** `enscribeTag` with `tagname: 'fig'` (the gate rewrites an authored
`<figure>`); its content parsed into mdast, `caption=` and `title=` already read
as `<caption>` / `<title>` children (§3.1); optional kwargs `src`, `alt`,
`align`, `width`, `type`.

**Process:**
1. Build figure properties: `id`, `className`, and schema-mapped kwargs
   (`align` → `data-align`, `width` → `data-width`, `type` → `data-figure-type`).
   The `src` and `alt` kwargs are marked `handled_by: handler` in the vocabulary
   and are not schema-mapped.
2. Split the content (`extractFrameableChildren`): the `<caption>` child, the
   `<title>` child, and what the figure holds beside them. With a caption given
   apart, what it holds is the figure's body; with none, it is the caption
   (`frameable.md`, "What a frameable holds beside its caption"). The content is
   converted as the parse left it: a flow element keeps its one paragraph (#326).
3. If `src` kwarg: an `<img src="..." alt="...">` first. The `alt` value is
   `node.kwargs.alt`, else the caption's plain words (`frameable.md`, "A caption's
   plain words"). A `width` that is one
   (`pictureWidth`, `interpreter/lib/picture-width.js`) is written on the `<img>` as
   `style="--enscribe-picture-width: …"` (render-quality `RQ-FRM-M11`).
4. The body: the `<img>`, then what the figure holds when a caption was given apart.
5. `renderFrameable` builds the `<figure>`: the title, the body, then the
   `<figcaption>`, with `<figure-label>Figure N.</figure-label>` and a space before
   its text when numbered (`node.computedNumber != null`).

**Output:** `<figure>` element with optional `<img>`, the figure's body, and `<figcaption>`.

### 7.3 tableHandler

**Source:** `packages/enscribe/src/interpreter/handlers/table.js`

**Input:** `enscribeTag` with `tagname: 'table'`; `positional[0]` = format word.

**It draws; it reads no data.** A data table and a Markdown table arrive carrying their cells
(`_parsedCells`, §3.5.5 and §3.1.5); a table written in HTML carries its grid (`_htmlTable`, §3.5.6).
The handler builds `<table>` from what the node carries: the caption (and `Table N.` when numbered,
on the caption's line, #859), the head row, the body rows as they were read, and one flag row across
the table for each flag the node carries. A table written in HTML with no grid stays the raw HTML
pass-through.

The handler's format map (`TABLE_LANGUAGES`) is the table host's accept-set: each format word, the
kind of rows it names, its reader, and the file endings that name it. `parseCsv` and `parseTsv` read
with `csv-parse`, as the one read does; they are exported by the engine for its users.

### 7.4 codeBlockHandler

**Source:** `packages/enscribe/src/interpreter/handlers/code-block.js`

**Input:** `enscribeTag` with `` tagname: '```' ``; opaque content; optional
`positional[0]` = language.

**Output:** `<pre><code class="language-X" id="Y">content</code></pre>`.
Id and classes are on `<code>`, not `<pre>`. Language class is prepended to
any sigil-provided classes. Where the language names Enscribe (`enscribe`,
`emd`), the class is `language-enscribe` and the content is written in the
spans of its parts (`source-constructs.md`, "Enscribe's source on a page");
the text is the same.

### 7.5 inlineCodeHandler

**Source:** `packages/enscribe/src/interpreter/handlers/inline-code.js`

**Input:** `enscribeTag` with `` tagname: '`' ``; opaque content; optional
`positional[0]` = language.

**Output:** `<code class="language-X" id="Y">content</code>`. Enscribe's own
source is written as in 7.4; so is a `<code>` whose `language` setting names it.

### 7.6 Note handlers

**Source:** `packages/enscribe/src/interpreter/handlers/notes.js`

Three handlers for the three internal note node types:

**`noteMarkerHandler`** (`__note-marker` → inline superscript):
```html
<sup id="noteref-N" data-note-id="ID">
  <a href="#ID">N</a>
</sup>
```

**`noteListHandler`** (`__note-list` → back-matter list):
```html
<note-list class="endnotes|footnotes|notes">
  <ol>
    <!-- note-list-item children -->
  </ol>
</note-list>
```
The `<ol>` uses `list-style: none` from bundled CSS; the visible numbering
comes from the `<sup>` inside each `<li>`.

**`noteListItemHandler`** (`__note-list-item` → individual note):
```html
<li id="ID" [class="sidenote-fallback"]>
  <p><sup>N</sup> [the first paragraph] …</p>
  …
  <p>[the last paragraph] <a href="#noteref-N" class="note-backref" aria-label="back to text">↩</a></p>
</li>
```
The marker begins the first paragraph and the backref ends the last (#816; `RQ-NOTE-M3`): a body that begins
(or ends) with anything else has its marker before it (its backref after it), and a body with no paragraph is
one run of `<sup>N</sup> [content…] <a …>↩</a>`.

The `sidenote-fallback` class is present when the original note used
`placement=side`, so that future margin-positioning themes can identify and
reposition these items.

### 7.7 Cross-reference handlers

**Source:** `packages/enscribe/src/interpreter/handlers/xref.js`

**`xrefMarkerHandler`** (`__xref-marker` → resolved cross-reference):
```html
<a href="#targetId" class="xref">TEXT</a>
```

**`xrefErrorHandler`** (`__xref-error` → unresolved cross-reference):
```html
<a href="#targetId" class="xref-error">??xref: targetId??</a>
```
Visible in the rendered output. Authors see unresolved cross-references immediately.

### 7.8 Cite handlers

**Source:** `packages/enscribe/src/interpreter/handlers/cite.js`

**`citeMarkerHandler`** (`__cite-marker` → resolved citation):
```html
<cite class="cite" data-keys="Smith2020">(Smith, 2020)</cite>
```
The citation HTML from citation-js is emitted as a raw node to preserve any
markup citation-js produces (e.g., `<i>` for journal names). The typography step
(`smart-typography.js`) does not enter a raw node, so an item's prefix and suffix,
the author's words, are given the page's typography before the style engine is
handed them: the resolver (`cite-resolution.js`, where it builds each citeproc item)
applies the same rule to each, as one run of prose (`educateProse`), unless the
pipeline's `smartTypography` is `false` (`cite.md`, "A prefix and a suffix are words
of the sentence"; #492). The style engine keeps the curled quotes it is handed. The
reader (`cite-items.js`) keeps the prefix and the suffix as typed. `citeMarkerHandler`
marks the citation's raw node verbatim (`data.verbatim`), as an inline literal's text is
marked. To the typography step a marked node is a word of its line: a mark typed right
after the citation (`'s`, a closing quote) curls as it does after a word (#964).

**`citeErrorHandler`** (`__cite-error` → missing citation key):
```html
<cite class="cite-error" data-keys="Smith2020">??cite: Smith2020??</cite>
```

**`bibliographyHandler`** (`__bibliography` → bibliography block):
```html
<bibliography>
  <h2>References</h2>
  <div class="csl-bib-body">
    <div id="ref-KEY" data-csl-entry-id="KEY" class="csl-entry">...</div>
  </div>
</bibliography>
```

---

## 8. The registry

**Source:** `packages/enscribe/src/core/registry.js`

The registry is a per-document numbering and label-lookup service. It is
created per-document by `createRegistry()` and attached to the unified `VFile`
at `file.data.enscribeRegistry`. The convenience function `ensureRegistry(file)`
creates it on first call.

### 8.1 Structure

- **Type map:** Each numbered type (`note`, `equation`, `figure`, `table`) has
  its own independent counter, sequence, and id → entry map.
- **Label index:** A cross-type map of colon-ids to entries.
  Only ids containing `:` are indexed here.

### 8.2 Entry shape

```js
{
  type:     'equation',   // registry type
  id:       'eqn:newton', // author-provided or auto-generated
  number:   3,            // sequential among numbered entries, or null
  numbered: true,         // whether this entry has a visible number
  data:     {},           // caller-supplied payload
  position: { start, end }, // the position of the node it was registered with, or null
}
```

Auto-generated ids take the form `${type}-${sequence}` (e.g., `note-1`,
`equation-2`). These never contain `:` and are never in the label index.

### 8.3 Methods

- `assign(type, id, { numbered, data, node })` — register an entry, return it. `node` is the tree node the
  entry is about: the entry keeps its position, and the duplicate-id warning (above) is about it.
- `lookup(type, id)` — find by type + id.
- `findByLabel(id)` — find a colon-id across all types.
- `entries(type)` — get all entries of a type in assignment order.
- `numberRegistry()` — assign sequential display numbers to all registered
  entries. Iterates every registered type in insertion order; within each
  type, walks entries in insertion (document) order and assigns the next
  positive integer to entries with `numbered: true`; sets `number: null` for
  entries with `numbered: false`. Called once after all `assign()` calls are
  complete and before any consumer reads `entry.number`. (This is the call
  invoked by `enscribeApplyNumbers` in §3.8.)
- `reset()` — clear all state (used in tests).

### 8.4 Cross-reference resolution

`xrefResolution` calls `findByLabel(targetId)`. This returns the entry for any
colon-id regardless of type. This is why `<xref @eqn:newton>` works even though
xref-resolution does not know the target is an equation — the label index is
type-agnostic.

---

## 9. The `file.data` namespace

Plugins communicate via `file.data`. Fields set during a pipeline run:

The full `file.data` field table — type, set-by, read-by — is the
**`file.data` namespace** in `notes/specs/pipeline-contract.md`.

---

## 10. Asset injection

Asset injection happens post-hast, pre-serialize, inside the compiler — the
"post-compile injection phase" in `compileToHtml`. **Nine injectors** run in a
fixed order, each prepending to `hast.children` via `unshift`, so the call order
is the *reverse* of the final node order. Each is a no-op for a document that
does not use its feature, so a default document stays byte-identical.

1. **`injectToc`** — table-of-contents nav (the #218 config listing, or the
   legacy build-passed `toc`), plus the contents-listing CSS only when a config
   listing was rendered. Returns the `tocType` / `configTocShape` the book
   scripts gate on.
2. **`injectMarginLayout`** — the #33 / #333 margin column: `MARGIN_CSS` + margin
   layout when a note is relocated into the margin — the document `note-position=margin`
   relocating every numbered note, or a per-note `<note position=margin>`.
3. **`injectStrictFlag`** — the #36 strict-mode flag CSS, only on a non-`off` rung
   (`sigil`/`canonical`).
4. **`injectBookScripts`** — the book reading-interface scripts in their
   load-bearing order: chapter-nav (opt-in single-chapter paging, book ToC only),
   on-this-page (book right rail), scroll-spy (any ToC sidebar — book/article
   `tocType` or a #218 config sidebar).
5. **`injectFonts`** — document fonts (§10.0), every document unless `'skip'`.
6. **`injectTheme`** — theme `:root` overrides, injected after the fonts so they
   win the cascade; `default` injects nothing; an unknown theme warns and falls back to default (no injection).
7. **`injectKaTeX`** — KaTeX CSS (§10.1), when the document uses math.
8. **`injectHoverPreview`** — hover-preview JS+CSS (§10.2), when the document has
   note / cross-reference / cite markers.
9. **`injectDslAssets`** — external-DSL (mermaid, abc) assets per used DSL; a
   `static` DSL is collected and replaced *after* `formatHtml`.

The order is load-bearing and the compiler flags it "do NOT reorder": the ToC nav
+ its CSS land first (so the asset CSS/JS sit outside the layout wrapper, at the
top of the body); CSS is injected before JS; the three book scripts go chapter-nav
→ on-this-page → scroll-spy; `injectTheme` follows `injectFonts` so its `:root`
overrides win; the static-DSL replacement runs after `formatHtml` (running it
before would let the formatter reflow the inlined SVG).

The detailed subsections below cover the three core asset categories — document
fonts, KaTeX CSS, hover-preview — and the shared lazy-loading machinery; the other
six injectors are described inline above.

### 10.0 Document fonts (every document unless `'skip'`)

**Injected when:** on every rendered document unless `documentFontsCss: 'skip'`.

What is prepended to `hast.children` at the start of the compile step depends on
the `documentFontsCss` mode (default `embedResources ? 'inline' : 'link'`):

| mode | what is injected |
|------|-----------------|
| `'inline'` | a `<style>` from `getDocumentFontsCss()` — base64-embedded `@font-face` declarations for Inter (body/headings) and Source Code Pro (monospace), Latin-subsetted; self-contained, renders from `file://` and where the fonts aren't installed |
| `'link'` | a `<link rel="stylesheet">` to `DOCUMENT_FONTS_CDN_URL` (a Google Fonts `css2` request for the same families) — the external-by-default case |
| `'skip'` | nothing; the consumer supplies the fonts |

The `'inline'` path is the AUD-16 fix; before it, fixture rendering had the
fonts wired in via the render-fixtures shell but external consumers of the
package silently fell back to the system font stack. An earlier change made the
mode selectable and flipped the default to `'link'`; see
`notes/specs/pipeline.md` §9.1 for the option and migration note, and §12.3 for
the same description from the pipeline-stage perspective.

The font assets are read from disk and cached on first call; subsequent
documents reuse the cached string, same as the conditional asset categories
below.

### 10.1 KaTeX CSS

**Injected when:** `hasMathElements(hast)` returns `true` and `katexCss !== 'skip'`.

Detection: `hasMathElements` walks the hast tree looking for elements with
`tagName === 'inline-math'` or `'display-math'`.

| mode | what is injected |
|------|-----------------|
| `'inline'` | `<style>` containing patched KaTeX CSS |
| `'link'` | `<link rel="stylesheet" href="CDN_URL">` |
| `'skip'` | nothing |

The default is `embedResources ? 'inline' : 'link'` (external-by-default since an earlier change).

"Patched" means the font-relative URLs in the raw KaTeX CSS (e.g.,
`url(fonts/KaTeX_Main-Regular.woff2)`) are replaced with base64 data URIs
by `patchKatexFontUrls()` in `src/interpreter/assets/font-loader.js`. This makes the
CSS fully self-contained; documents render correctly from `file://` URLs and
in offline environments.

The CDN URL is pinned to the installed KaTeX version and exported as
`KATEX_CDN_URL`.

### 10.2 Hover preview assets

**Injected when:** `hasNoteMarkers(hast) || hasXrefLinks(hast) || hasCiteLinks(hast)`
returns `true` and `hoverPreviewMode !== 'skip'`.

Detection:
- `hasNoteMarkers`: walks for `tagName === 'sup'` with `properties.dataNoteId`.
- `hasXrefLinks`: walks for `tagName === 'a'` with `className.includes('xref')`.
- `hasCiteLinks`: walks for `tagName === 'cite'` with `className.includes('cite')`.

| mode | what is injected |
|------|-----------------|
| `'inline'` (default) | one `<style>` (Tippy CSS + light-border theme + `hover-preview.css`) + one `<script>` (Popper UMD + Tippy UMD + `hover-preview.js`) |
| `'link'` | two `<link>` CDN elements + local `hover-preview.css` inline `<style>` + two `<script src>` CDN elements + local `hover-preview.js` inline `<script>` |
| `'skip'` | nothing |

All three modes work in Node and in the browser bundle. The bytes of `'inline'` come from one module,
`assets/hover-preview-assets.js`, which the browser bundle swaps for a variant that holds them
(`core.md`). The browser's default is `'link'`; a page built with `--assets inlined` asks for `'inline'`
(`delivery-modes.md` §"Asset delivery").

Popper is included explicitly because Tippy's UMD bundle does not self-contain
Popper — it reads `window.Popper`. Popper must precede Tippy in the script
order.

Source maps are stripped from the Popper and Tippy UMD bundles (via a regex
replace) to avoid harmless 404 console warnings.

The CDN URLs are exported as constants: `POPPER_CDN_JS_URL`, `TIPPY_CDN_JS_URL`,
`TIPPY_CDN_CSS_URL`, `TIPPY_CDN_LIGHT_BORDER_URL`.

A preview shows its target as the target stands **when the preview is shown**: the script reads the note,
the figure, the equation or the bibliography entry then, not when the page starts. So a diagram in a
referenced figure or in a note appears drawn, whenever its library came (#717).

### 10.3 Lazy loading

All asset content is lazy-loaded: module-level cache variables (`_katexCss`,
`_tippyCss`, etc.) hold `null` until first access. On first access, the file
is read from disk and cached. Subsequent calls return the cached value.

Assets are prepended to `hast.children` (`unshift`), placing them before the
document body content. CSS elements come before JS elements.

---

## 11. Error handling and failure modes

The guiding principle is the always-renders guarantee defined in
`notes/specs/principles.md`: the document always renders to something, *and*
every mistake in the content renders visibly at the location where it occurred — both
halves are core, not deferrable. The interpreter currently honors this
guarantee for every error category enumerated in §11.2 below, including
the parser-stage error nodes described in §11.5 (rendered as visible
markers).

### 11.1 Console warnings (`lib/errors.js`)

All warnings use the prefix `[enscribe] warning:`.

| function | when |
|---------|------|
| `warnUnknownTag(tagname)` | A tag is not in the vocabulary |
| `warnHandlerError(tagname, err)` | A handler threw an exception |
| `warnValidation(tagname, msg)` | Vocabulary validation failure |
| `warnTitlePrecedence()` | Both `<meta>` title and pipe title found |
| `warnSkippedDocType(type)` | `book` / `book-part` doc type not handled |

### 11.2 Visible error markers currently emitted

The error categories that the interpreter currently renders as visible
markers in the document body. This is not a complete enumeration of every
error type the system can encounter — §11.5 covers the parser-stage error
nodes, which are also rendered as visible markers.

| condition | visible marker |
|-----------|---------------|
| Unresolved `<xref>` | `<a class="xref-error" href="#id">??xref: id??</a>` |
| Missing citation key | `<cite class="cite-error" data-keys="k">??cite: k??</cite>` |
| Table parse failure | `<table class="table-parse-error">??table-error: msg??</table>` |
| `<library src>` load failure (#133) | `<div class="enscribe-library-error" role="alert">⚠ could not load library source "src": msg</div>` |
| A tag holding a kind its declaration does not allow (#571, #590) | `<tag-error>??tag: <b> — holds 3 paragraphs, which it may not hold??</tag-error>`, at the first thing it may not hold (§3.5.7) |

An unknown / non-vocabulary tag is **not** in this table: it is no longer an
error marker. It renders as the literal source text the author typed, with
`<`/`>` escaped (see §5.1). Where its pipe content was re-parsed into mdast, a
recognized tag nested inside it still renders; everything else shows literally.

### 11.3 VFile messages (`file.message()`)

Some plugins use `file.message()` to attach diagnostics to the unified VFile:

- `buildCitationIndex` (step 5): file read failures, empty library, parse errors.
- `enscribeXrefResolution`: missing id, target not found.
- `enscribeCiteResolution`: empty `<cite>`, missing keys.
- `enscribeContentModel` (§3.5.7): a tag holding a kind its declaration does
  not allow (`content-model:not-allowed`), located at the tag's range.
- `enscribeNormalizeToCanonical` (the gate): a host's leading format word is
  outside its accept-set (`HOST_ACCEPT_SETS`) — e.g. `<table xml>`, `<diagram
  mermaidx>`, `<math bogus>`. Located on the offending node; the document
  still renders (#85). Also a starred environment word written with `+numbered`
  (`normalize-to-canonical:starred-environment-numbered`, #543).

These messages appear in the `file.messages` array after `process()` resolves.
They do not appear in the HTML output.

**`<config quiet>` clears the stream (per document).** A document carrying
`<config quiet />` (or `quiet=true`) has its own `file.messages` cleared by the final
`enscribeQuietSuppression` transform (#281), which runs **last** — after every producer
above has attached its diagnostics. The scope is the single document: a quiet page does
not silence a sibling's messages. The clear is **emission-gating only** — the rendered
tree and HTML are byte-identical with or without it — and it removes the *vfile*
diagnostic stream, **not** the inline always-renders markers (`__xref-error`,
`__asset-error`, the tag-error node, …), which are tree content and still render.

### 11.4 Recovery behavior

- Handler throws → fall through to `schemaDispatch` as best-effort recovery.
- Handler module not in HANDLER_REGISTRY → same fallback.
- Vocabulary YAML malformed → skip entry, continue loading others.
- Library parse failure → skip that library, continue with others.
- All citations missing → no bibliography injected; `__cite-error` markers
  appear inline.

### 11.5 Parser-stage error nodes — rendered as visible markers

The parser (`@enscribejs/enscribe/parser`) produces two error node types when source
constructs cannot be parsed: `enscribeTagError` (for example, an
unterminated long-form construct, or a long-form opening whose interior
the grammar rejects) and `enscribeParseError` (for example, an unknown
escape sequence, an empty or unterminated `^{}`/`_{}` shortcut, or a
named-tag content tree exceeding the recursion-depth limit). Their node shapes
are defined canonically elsewhere: `enscribeTagError` in
`notes/specs/shorthand-syntax.md` §"Error nodes", and `enscribeParseError` in
`notes/specs/recursive-content-spec.md` §"The `enscribeParseError` node shape".

The interpreter registers compile-step handlers for both node types
(`enscribeParseError` and `enscribeTagError` in the `toHast` handler
table; `packages/enscribe/src/interpreter/handlers/parser-errors.js`).
They render as house-style visible markers —
`<parse-error>??parse: …??</parse-error>` and
`<tag-error>??tag: …??</tag-error>` — each carrying its source
position.

These markers are the same family as the §11.2 markers above
(`??xref: id??`, `??cite: key??`, the inline table-parse-error marker), so
an authoring mistake the parser caught is visible in the rendered output
at its source position — honoring the core always-renders guarantee in
`notes/specs/principles.md`.

This closed the previously-tracked gap against the guarantee (alpha; commit `e17a892`); `principles.md` records it as closed,
and no gap remains open.

---

## 12. Interpreter options

`enscribeInterpreter(options)` accepts:

| option | type | default | effect |
|--------|------|---------|--------|
| `embedResources` | `boolean` | `false` | Master embed-vs-link switch for document fonts + KaTeX CSS; per-resource options override it. Does not affect `hoverPreviewMode`/`dslMode`. |
| `documentFontsCss` | `'inline' \| 'link' \| 'skip'` | `embedResources ? 'inline' : 'link'` | How document fonts (Inter, Source Code Pro) are delivered |
| `katexCss` | `'inline' \| 'link' \| 'skip'` | `embedResources ? 'inline' : 'link'` | How KaTeX CSS is delivered |
| `hoverPreviewMode` | `'inline' \| 'link' \| 'skip'` | `'inline'` | How hover preview JS/CSS is delivered |
| `assetsDir` | `string \| null` | `null` | Base directory for resolving `src=` paths in `<library src=...>` and `<table src=...>` |
| `dslMode` | `'skip' \| 'live-inline' \| 'live-link' \| 'static'` | `'skip'` | External-DSL (mermaid/abc) render mode for all DSLs (see `render-quality.md` §9) |
| `mermaidMode` / `abcMode` | same value space (`mermaidMode` excludes `'static'`) | falls back to `dslMode` | Per-DSL override of `dslMode` |
| `toc` | `boolean \| 'auto'` | `false` | Table-of-contents sidebar: `true` always, `'auto'` past three top-level sections, `false` none. Layout CSS in `default.css` (`.enscribe-layout--toc`) |
| `theme` | `'default' \| 'modern' \| 'compact' \| 'tufte'` | `'default'` | Inject a theme's `:root` token overrides inline; also settable via `<config theme=…>` (the option wins). `default`, which injects nothing, is a theme like the others, in the option and in `<config theme=default>` alike, so a later `<config theme=default />` puts back the default theme; the words `<config theme>` takes are `default` and the shipped themes, read from the one list (`KNOWN_THEMES`, `assets/theme-css.js`; #978) |
| `chapterNav` | `boolean` | off (opt-in) | Opt-in single-chapter PAGING view for a book with a ToC. The default book + ToC renders as one scrolling document with chapter-navigation chrome (the reading interface, `RQ-BOOK-M7`); `chapterNav: true` swaps in the paging script (one chapter at a time). Ignored for articles and books without a ToC |

`'inline'` modes produce self-contained HTML; `'link'` modes are leaner but
require network access to the relevant CDN; `'skip'` modes expect the consumer
to provide the assets. Since an earlier change the document-fonts and KaTeX
defaults are external (`'link'`) — set `embedResources: true` to restore
self-contained output (`pipeline.md` §9.1 carries the migration note). The
browser entry (`src/interpreter/browser.js`) ships these tuned for the client:
`embedResources:false`, `hoverPreviewMode:'link'`, `dslMode:'live-link'`.

---

## 13. Adding a new element

To add a new vocabulary element handled by schema dispatch:

1. Create `packages/ehtml/elements/new-element.md` with YAML
   frontmatter containing at minimum:
   ```yaml
   html_output:
     element: new-element
   interpreter_strategy: schema
   content:
     shape:
       contains: [inline]   # or [block]
     becomes: children
   ```
2. The element is immediately available in the next pipeline run. No code
   changes required.

To add a new vocabulary element with custom handler logic:

1. Create the vocabulary entry with `interpreter_strategy: handler` and
   `handler_module: ./handlers/new-element.js`.
2. Create `packages/enscribe/src/interpreter/handlers/new-element.js`
   exporting a handler function `(state, node, vocab, opts) => hastElement`.
3. Add the entry to `HANDLER_REGISTRY` in `interpret-plugin.js`:
   ```js
   ['./handlers/new-element.js', newElementHandler],
   ```

To add a new plugin-created internal node type (no vocabulary entry):

1. Add the internal node type to `INTERNAL_REGISTRY` in `interpret-plugin.js`:
   ```js
   ['__my-internal-type', myInternalHandler],
   ```
2. The handler receives `(state, node)` and returns a hast element (or `null`
   to suppress output).

---

## 14. Source file map

Files reachable from `enscribeInterpreter` at runtime. (The former
`schema/` validation subsystem — `schema/shape-tokens.js`, `schema/validate.js` —
was removed; the gate dispatches on tagname + `interpreter_strategy`, not on a
shape-token validator. See `notes/specs/shape-tokens.md`.)

```
packages/enscribe/src/interpreter/
  index.js                      Main entry; enscribeInterpreter plugin
  interpret-plugin.js           enscribeTag handler; dispatch logic; registries
  plugins/
    normalize-to-canonical.js   enscribeNormalizeToCanonical (step 1.5; alias enscribeNormalizeMarkdown)
    config-discovery.js         enscribeConfigDiscovery
    book-structuring.js         enscribeBookStructuring (books; runs before article-structuring)
    article-structuring.js      enscribeArticleStructuring
    section-nesting.js          enscribeSectionNesting
    library-load.js             buildCitationIndex; enscribeLibraryLoad (wrapper for external callers)
    table-cell-parse.js         enscribeTableCellParse (#21/#105; opt-in DATA-cell inline parse)
    html-table-cells.js         enscribeHtmlTableCells (#108; raw-HTML table cell re-resolution)
    notes.js                    enscribeNotes (register-only)
    note-placement.js           enscribeNotePlacement
    numbering.js                enscribeNumbering
    xref-resolution.js           enscribeXrefResolution
    cite-resolution.js          enscribeCiteResolution
    bibliography.js             enscribeBibliography
  handlers/
    math.js                     mathHandler (KaTeX rendering)
    figure.js                   figureHandler
    table.js                    tableHandler (CSV/TSV/JSON/YAML data; Markdown rows arrive already read)
    diagram.js                  diagramHandler (delegates to the engine by positional[0])
    svg.js                      svgHandler
    frame.js                    frameHandler
    code.js                     codeHandler
    code-block.js               codeBlockHandler
    inline-code.js              inlineCodeHandler
    theorem.js                  theoremFamilyHandler (theorem/lemma/…/proof)
    aside.js                    asideHandler (frameable boxed-prose member; #31)
    notes.js                    noteMarkerHandler, noteListHandler, noteListItemHandler
    xref.js                      xrefMarkerHandler, xrefErrorHandler
    cite.js                     citeMarkerHandler, citeErrorHandler, bibliographyHandler, libraryErrorHandler
  lib/
    host-accept-sets.js         HOST_ACCEPT_SETS; hostAcceptsLanguage(host, lang) — consulted by the gate as format-word validation (#85)
    shorthand-expansions.js     createShorthandRegistry() — the gate's shared expansion map
    ast-helpers.js              isEnscribeTag(), sectionDepth(), findTag(), extractPlainText()
    bool-kwarg.js               readBoolKwarg()
    strict-mode.js              resolveStrictMode (step 0c, #36); detectStrictMode, disableMarkdownIdioms, flagStrictText
    errors.js                   warnUnknownTag(), warnHandlerError(), ...
  assets/
    font-loader.js              patchKatexFontUrls(); getDocumentFontsCss()
    hover-preview.css           CSS for Tippy-based hover previews
    hover-preview.js            JS init for Tippy-based hover previews

packages/enscribe/src/core/                     (shared inward dependency; reached by the interpreter)
  registry.js                   createRegistry(); ensureRegistry()
  walkers/
    discover.js                 discover() — shared pre-order DFS walker (the walk changes nothing; a visitor may change its node)
    walk-replace.js             walkReplace() — shared in-place node replacement walker
    walk-normalize.js           walkNormalize() — pre-order DFS used by the gate

packages/enscribe/src/parser/
  recursive-content.js          remarkRecursiveContent (used by interpreter)

packages/ehtml/
  elements/                       one .md file per vocabulary element
  SPEC.md                         High-level vocabulary specification
```

---

## 15. Cross-references

- `notes/specs/pipeline.md` — pipeline ordering, plugin dependencies, data flow
  examples.
- `notes/specs/recursive-content-spec.md` — design of the content re-parsing step.
- `notes/specs/shorthand-syntax.md` — the authoring syntax the interpreter consumes.
- `notes/specs/ehtml-naming.md` — vocabulary element naming rules.
- `notes/specs/principles.md` — error-recovery philosophy ("documents always render
  to something").
- `ROADMAP.md` and [GitHub Issues](https://github.com/enscribejs/enscribe/issues) — the release plan and the open/future work (the build sequence lives here, not in a `BUILD.md`).
- `packages/ehtml/SPEC.md` — vocabulary element specification.
