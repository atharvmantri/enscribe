---
semantic_role: table
html_name: emd-table
category: frameables
id_prefix: tab
semantic_family: exhibit
html_output:
  element: table
  is_html_native: true
  default_attributes: {}
interpreter_strategy: handler
handler_module: ./handlers/table.js
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  positional:
    - name: format
      kind: word
      values: [csv, tsv, json, yaml, md]
      notes: |
        The format word names the language the rows are written in. `md` is a
        Markdown pipe table: `<table md>…</table>` is the tagged spelling of the
        bare pipe table, and the two are one node. `csv`, `tsv`, `json` and
        `yaml` are data formats. When absent, content is treated as raw HTML
        pass-through (escape-hatch form), except that a table whose `src=` names
        a file takes the format its file's ending names (`.csv`, `.tsv`, `.json`,
        `.yaml`, `.yml`; "Reading a data table" below). The endings each format
        word owns stand beside it in the table host's format map, the one place
        that says which format words a table takes.
  booleans:
    headers:
      handled_by: handler
      default: true
      notes: |
        Whether the first row of the data is a header row. Default true.
        Use -headers to suppress thead generation; rows render as tbody only.
    numbered:
      handled_by: handler
      notes: |
        Whether this table is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-tables />`, or
        `number-tables=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It counts in the table sequence,
        and a numbered table carries "Table N." in its caption.
    parse-text:
      handled_by: plugin
      default: false
      notes: |
        #21: whether ALL cells of a DATA-format table parse as Enscribe inline
        markup. Default false (data-format cells are literal — the safe baseline).
        +parse-text parses every cell, the header row's too (#516);
        -parse-text forces literal, overriding a
        document-wide <config parse-data-tables=true /> default. A Markdown table
        (a bare pipe table, or <table md>) always parses its cells and ignores
        this, +parse-text and -parse-text alike. Resolved by the one read of a
        data table (precedence: this attribute > config default > literal
        baseline), whether its rows are written in the table, loaded from a file
        or taken from a dataset (#517).
  kwargs:
    parse-columns:
      notes: |
        #21: comma-separated list of column names (by header) whose cells parse
        as Enscribe inline markup, leaving the other columns literal — the common
        mixed case (a prose column among data columns). Adds the named columns on
        top of the parse-text / config decision. Headerless tables can't match by
        name, so use +parse-text there. A parsed column parses in HTML AND JATS;
        the stored data payload is never mutated (a display directive on the table).
        It applies to a table that loads a file or uses a dataset as to one whose
        rows are written in it (#517).
    caption:
      role: content
      lifts_to_child: caption
      notes: |
        The table's caption; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#515).
        `caption="Cost in $\alpha$ units"` sets α (notes/specs/recursive-content-spec.md, "Attributes that are content"). It renders as <caption> inside the table element; when
        numbered, a "Table N." label span is prepended. Every table also takes its
        caption from a <caption> that opens its body, read the same way: a table
        written in HTML, a table of data (CSV, TSV, JSON, YAML) and a Markdown table
        (ruled 2026-12-22, #676). A table has one caption: with this attribute
        written too, a <caption> that opens the body is not shown, and is flagged.
    title:
      role: content
      lifts_to_child: title
      notes: |
        The table's title, at its head; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#515).
        `title="…"` is read as the same words in a `<title>` child are
        (notes/specs/recursive-content-spec.md, "Attributes that are content").
    src:
      notes: |
        Where the table's data comes from. Either a path to a data file,
        relative to the file that names it, read through the engine's one reader
        of named files (the run's given files, else the disk), so that a table
        loads its file the same way on the command line, in a built page and in
        the browser's editor; OR an @id reference (#313 slice 2) to a stored
        <dataset> declared in <data> — e.g. <table src="@sales"> shows the
        <dataset #sales csv>…</dataset> as a grid. The format is the table's
        word, else the dataset's word, else the file's ending (`.csv`, `.tsv`,
        `.json`, `.yaml`, `.yml`); with none of them, the table is flagged and
        warned about. The rows are read once, before anything is built
        ("Reading a data table" below). An unresolved/wrong-kind @id is a
        visible asset-error (never a silently-empty table). `src` takes a data
        format. A Markdown table's rows are written in the document, so
        `<table md src=…>` and a `<dataset>` of Markdown rows are flagged in the
        document and warned about; to keep Markdown rows in a file, use
        `<include src=…>`.
    type:
      maps_to: data-table-type
      values: [data, layout, comparison, schedule, results, other]
      notes: |
        Optional semantic classification. It is meant for styling and for
        the JATS export, and neither writes it yet (#601).
content:
  notes: |
    When the format is a data format (csv, tsv, json, yaml), the content is an
    opaque data string parsed by that format's parser, in the one read of a
    data table ("Reading a data table" below); a blank line in it is not a row.
    When the format is `md`,
    the content is Markdown pipe rows, read by the same Markdown library that
    reads a bare pipe table: after normalization the bare table and
    `<table md>…</table>` are one node, holding the rows as its content and
    the cells as that library read them.
    When no format is present, content is treated as raw HTML (escape-hatch):
    an HTML parser reads its rows and cells, and says what it does not show
    (a `<caption>` it is not given, a cell written in Enscribe's own form,
    words outside a cell). Reading these tables with Enscribe's own reader is
    a design of its own (#865).
    The JATS importer reuses this no-format path for complex (colspan / rowspan /
    multi-row-header) tables it can't express as a flat enscribe table (#106): it
    keeps the grid as an HTML layout but stamps `_htmlTable` with each cell's
    converted, resolvable inline (formula → math, xref → xref/cite, fn → note), so
    the handler renders the grid with resolved cells rather than the raw passthrough.
jats_counterpart:
  element: table-wrap
  attributes:
    table-type: from type
  notes: |
    JATS uses <table-wrap> as the container, with <table> nested inside.
    The enscribe <table> maps to JATS's nested <table>; the wrapping
    <table-wrap> is generated at export to provide JATS's expected structure.
shorthand_examples:
  - source: |
      | Name | Price |
      |------|-------|
      | foo  | 1     |
      | bar  | 2     |
    ehtml: '<table><thead><tr><th>Name</th><th>Price</th></tr></thead><tbody><tr><td>foo</td><td>1</td></tr><tr><td>bar</td><td>2</td></tr></tbody></table>'
    notes: |
      Plain markdown table syntax (via remark-gfm). The most common
      authoring path for simple tables. No explicit enscribe tags needed.
      Every cell reads inline markup, and a header cell is a cell like any
      other: a column heading can hold emphasis, code or math.
  - source: |
      <table #prices md caption="Prices">
      | Name | Price |
      |------|-------|
      | foo  | *1*   |
      | bar  | `2`   |
      </table>
    ehtml: '<table id="prices"><caption><table-label>Table 1.</table-label> Prices</caption><thead><tr><th>Name</th><th>Price</th></tr></thead><tbody><tr><td>foo</td><td><i>1</i></td></tr><tr><td>bar</td><td><code>2</code></td></tr></tbody></table>'
    notes: |
      A Markdown table that needs an id or a caption: the same pipe rows inside
      `<table md>…</table>`. It is the same node as the bare table above, so the
      cells, header cells included, read inline markup the same way. Write the
      long form shown here.
  - source: |
      <csv | name,price
      foo,1
      bar,2
      >
    ehtml: '<table><thead><tr><th>name</th><th>price</th></tr></thead><tbody><tr><td>foo</td><td>1</td></tr><tr><td>bar</td><td>2</td></tr></tbody></table>'
    notes: |
      The `<csv>` shorthand lowers to `<table csv>` (the standalone `<csv>` /
      `<tsv>` tags were retired to these gate shorthands) and renders today —
      the table above is its output, parsed from the CSV source by the table
      handler's csv engine. `<csv | ... >` and the qualifying form
      `<table csv | ... >` converge to the same parsed table; only the authoring
      shorthand differs. JSON data uses the qualifying `<table json | ... >` form
      — there is no standalone `<json>` shorthand.
  - source: |
      <table csv #tab:yields>
      <caption | Yields by crop>
      crop,yield
      Wheat,3.1
      </table>
    ehtml: '<table id="tab:yields"><caption><table-label>Table 1.</table-label> Yields by crop</caption><thead><tr><th>crop</th><th>yield</th></tr></thead><tbody><tr><td>Wheat</td><td>3.1</td></tr></tbody></table>'
    notes: |
      A table of data takes its caption from a <caption> written first in
      its body, the rows after it; so does a Markdown table (ruled
      2026-12-22, #676). The caption is content, as every caption is.
      `caption=` works too, and a table has one caption.
  - source: |
      <table #revenue type=results>
        <caption | Quarterly revenue>
        <tr><th>Quarter</th><th>Revenue</th></tr>
        <tr><td>Q1</td><td>$100M</td></tr>
        <tr><td>Q2</td><td>$120M</td></tr>
      </table>
    ehtml: '<table id="revenue"><caption><table-label>Table 1.</table-label> Quarterly revenue</caption><tbody><tr><th>Quarter</th><th>Revenue</th></tr><tr><td>Q1</td><td>$100M</td></tr><tr><td>Q2</td><td>$120M</td></tr></tbody></table>'
    notes: |
      Explicit table with cells, used when fine control over structure
      or attributes is needed. Its body is content, so the <caption> that
      opens it is its caption, read as content (#515).
  - source: |
      <table md #tab:cost caption="Cost in $\alpha$ *units*">
      | Item | Cost |
      |------|------|
      | Tea  | 3    |
      </table>
    ehtml: |
      <table id="tab:cost"><caption><table-label>Table 1.</table-label> Cost in (KaTeX-rendered α) <i>units</i></caption><thead><tr><th>Item</th><th>Cost</th></tr></thead><tbody><tr><td>Tea</td><td>3</td></tr></tbody></table>
    notes: |
      A caption holds what text holds (#515): `caption=` is read as the
      same words in the text are, so its mathematics is set and its
      emphasis kept. The same words in a <caption> written first in the
      body give the same caption.
---

# `<table>`

A table represents tabular data — rows and columns of values, headers, and possibly captions and structural groupings. The HTML-native element for tabular content.

## Semantic intent

Tables in enscribe are reached through three authoring paths, each appropriate for different cases:

**Plain markdown** for simple tables in flowing prose. Standard pipe-and-dash syntax (via remark-gfm) produces `<table>` output without any explicit enscribe tags.

**DSL engine tags** like `<csv>` and `<tsv>` (and the qualifying `<table json>` for JSON) for tabular data that exists in a structured file format. The engine parses the data and generates the appropriate `<table>` structure. This is the primary path for data-driven tables.

**Explicit `<table>` with cells** for cases requiring fine control: complex cell content (paragraphs, lists, nested elements), specific cell attributes, manual structural control. Authors reach for this when the simpler paths don't fit.

The element is HTML-native and matches HTML5's semantic intent. Most authors will rarely write `<table>` directly; the markdown and DSL paths handle most needs.

## When to use each path

**Plain markdown.**

```
| Name | Price |
|------|-------|
| foo  | 1     |
| bar  | 2     |
```

Simple, readable in source, handles most tables in academic writing. The pipe-and-dash syntax produces a complete table including header row.

**Aligning a column.** A colon in the line under the header row aligns that column's cells, its header cell too. `:---` aligns them to the left, `:---:` centers them, and `---:` aligns them to the right. A column with no colon is aligned as every other table cell is.

```
| Item  | Origin | Price |
|:------|:------:|------:|
| pear  | Oregon |  2.50 |
| fig   | Smyrna | 11.00 |
```

**A Markdown table with an id or a caption.** A bare table cannot carry attributes. Put the same rows inside `<table md>…</table>`:

```
<table #tab:prices md caption="Prices">
| Name | Price |
|------|-------|
| foo  | 1     |
| bar  | 2     |
</table>
```

The rows read exactly as they do bare: the same Markdown library reads them, and after normalization the two spellings are one node. So the cells read inline markup (header cells too), the header row and the delimiter row are required, and `enscribe lift` writes a bare table in this form. Write the long form shown here. The one-tag form `<table md | …>` reads the same rows the same way, but the tag ends at the first `>` in a cell that closes nothing. This is the boundary of the short form for every tag whose content is not prose (see `notes/specs/shorthand-syntax.md`, "Opaque content with a bare `>` must use the long form").

**CSV (or TSV).** The `<csv>` / `<tsv>` shorthands lower to `<table csv>` / `<table tsv>` and render today:

```
<csv | name,price
foo,1
bar,2
>
```

This is the path used when the data exists as CSV or TSV; the engine handles the conversion to a table. The standalone `<csv>` shortcut and the qualifying form `<table csv | name,price\n...>` (see the "Explicit `<table>`" subsection below) converge to the same parsed table — `<csv>` lowers to `<table csv>` — so only the authoring shorthand differs. JSON data uses the qualifying `<table json | ...>` form; there is no standalone `<json>` shorthand.

**Explicit `<table>`.**

```
<table #revenue>
  <caption | Quarterly revenue>
  <tr><th>Quarter</th><th>Revenue</th></tr>
  <tr><td>Q1</td><td>$100M</td></tr>
</table>
```

Use when you need a specific id, custom classes, particular cell attributes, or complex cell content that markdown can't express.

## Future: richer table tooling

Tables are an area where enscribe deliberately stays minimal in the current iteration. Rich table support — multi-row headers, complex column groupings, cell merging, conditional formatting — is best handled by purpose-built tools rather than by extending enscribe's table vocabulary.

When enscribe gains executable code blocks (`<python>`, `<r>`, `<julia>`), tools like R's `gt`, Python's `tabulate`, and Quarto's table generation become available through the engine pattern. Authors who need rich tables will use code to generate them rather than hand-writing complex `<table>` markup.

LaTeX's `tabular` environment and similar table packages are valuable references for the design space but enscribe doesn't aim to reproduce them. The combination of "simple cases via markdown/CSV" and "rich cases via executable engines" covers the practical authoring needs without requiring enscribe to grow a complex table grammar.

## Structural elements

A `<table>` can contain these structural elements:

- `<caption>` — optional table caption (distinct from `<figcaption>` which wraps figures).
- `<thead>` — optional header row group.
- `<tbody>` — optional body row group (often the entire table content).
- `<tfoot>` — optional footer row group.
- `<tr>` — table row, containing cells.
- `<th>` — header cell.
- `<td>` — data cell.
- `<colgroup>`, `<col>` — column groupings for styling (rarely used).

These cell-level elements are HTML-native. They follow standard HTML behavior. Authors writing explicit tables use them as in regular HTML; markdown and DSL paths generate them automatically.

For most use cases, authors don't need to think about these — markdown produces a table with `<thead>` for the header row and `<tbody>` for the data rows automatically. CSV produces similar structure. Explicit authors who want to write a table with header rows can write `<tr>` with `<th>` cells directly without wrapping in `<thead>`; the structure is still valid HTML.

## Captions

A table's caption is written in `caption=` (the `caption` keyword above), or as a `<caption>` that
opens its body. Either way it is content, as the words of the text are: mathematics, emphasis, a
reference, a citation or a note work in it (#515). The child form works in every table: one written
in HTML, one of data, and a Markdown table (ruled 2026-12-22; `notes/specs/ehtml-spelling.md`,
"Tables"; #676).

```
<table>
  <caption | Quarterly revenue>
  <tr>...</tr>
</table>

<table csv #tab:a>
<caption | Yields from a file>
A,B,C
1,2,3
</table>
```

The `<caption>` is the table's own caption, rendered with the table. The rows follow it, as they
would without it.

**The first thing in the body.** Only the first thing in the body, past blank lines, is the
caption, when it is a whole caption tag. What follows it on its line is the first of the rows
(ruled 2026-12-22, #676): `<caption | Yields>crop,yield` is the caption "Yields" and the header row
`crop,yield`, as an exhibit of any kind takes its caption (`notes/specs/frameable.md`). In a table of data, a first
row that begins with `<caption` is written with that cell in quotes: `"<caption is a word",2` is a
row. JSON and YAML write their rows as a list, which does not begin with `<`.

**One caption.** A table has one caption. With `caption=` written too, the attribute's is its
caption. The `<caption>` that opens the body is then taken out of the body all the same, so the
rows stay rows, but it is not shown. It is flagged on both channels: a mark after the caption, and
a warning, both saying "the <caption> in its body is not shown: caption= already gives its caption"
(`frameable:two-captions`), as for every exhibit (`notes/specs/frameable.md`). `lift` and `lower` keep it, first in the body, as its author wrote it.
A table that holds two captions, one after the other, keeps the first in its body when it is written back, so that
the second is still a row of data.

**A caption below the first thing** is not the caption. What it is depends on the format:

- In CSV and TSV it is a row of data, kept as written. It is said twice, in the same words, as every
  problem of the read is ("Reading a data table", below): "Table: the `<caption>` in row 2 is a row
  of data. A caption comes first." The words name its row, as the read's other
  words do, so that the page does not change when the source's lines do; the message in the run
  stands at the caption's line and column. The row-length rule does not count that row.
- In a Markdown table it is content beside the rows, which is not rendered and is flagged, as any
  such content is: "content beside the rows is not rendered — a <table md> holds one Markdown table
  (a caption comes first)".
- In JSON and YAML it is read as JSON or YAML. Mostly that makes the data unreadable: the reader's
  message is the one message ("Table: Enscribe cannot read the JSON: …"), and no row is shown. Inside a
  YAML block of text (`|`) it is a cell's words, as any words there are.

A table's data in a file or a dataset holds rows only. No tag is read in a file: a line of a file
that begins with `<caption` is data like any other. A `<caption>` in a dataset is a row of data, and
the table that shows the dataset says so (`dataset.md`, "A dataset holds no caption").

A table needs no `<figure>` around it to be captioned or numbered. It is a frameable element of its
own: a numbered table counts in the table sequence and carries "Table N." in its caption. The
earlier form that wrapped a table in a figure, `<figure type=table | <table>…</table> …>`, was
replaced when the frameable class was built (`DESIGN.md`, "What this supersedes").

## Attributes

`type` classifies the table's role:

- `data` — a table presenting data (default; usually omitted).
- `layout` — a table used for visual layout (deprecated practice; HTML5 discourages this, but the option exists for legacy content).
- `comparison` — a table comparing alternatives.
- `schedule` — a schedule, timetable, or sequence.
- `results` — experimental or analytical results.
- `other` — anything not covered above.

The classification mostly affects styling and JATS export.

## Cell content: literal data, opt-in markup (#21)

Whether a cell parses as Enscribe inline markup is keyed to the table's **kind**,
with explicit opt-in to override:

- **Markdown tables** — a bare pipe table (`| a | b |`) or the same rows in
  `<table md>…</table>` — cells **always parse** as inline markup, in both
  spellings. A header cell is an ordinary cell and parses the same way, so a
  column heading can hold emphasis, code or math (`| $Z_{I,1}$ |`).
  `+parse-text`, `-parse-text`, `parse-columns` and the
  document-wide default below are accepted on `<table md>` and change nothing.
- **Data-format tables** (`<table csv>`, `<table json>`, …) — cells are
  **literal by default**, because data-format tables usually hold data that
  markup interpretation would mangle. Parsing is opt-in:
  - `+parse-text` — parse every cell, the header row's too (#516).
  - `parse-columns="notes, summary"` — parse only the named columns (by header),
    leaving the data columns literal. The common mixed case. With no `+parse-text`
    and no document-wide default, the header row stays as typed: the author names
    each column in `parse-columns` by the words of its heading.
  - `-parse-text` — force all cells literal (overrides a document-wide default).
- **Document-wide default** — `<config parse-data-tables=true />` makes data-format
  tables parse by default for a document with many similar tables. Baseline
  **off**, so literal data is the safe default; data parses only when the author
  opted in somewhere deliberate. Per-table attributes override it.

**Precedence:** per-table attribute (`+`/`-parse-text`, `parse-columns`) > the
global `<config>` default > the kind baseline (markdown = parse, data = literal).

**Pipes in a Markdown table row.** In a row, every `|` is a column boundary
unless it is escaped as `\|`. This is Markdown's own rule and it holds in both
spellings; it already binds a code span (`` `p|q` `` is two cells, `` `p\|q` ``
is one). It binds an Enscribe tag too: a tag that carries its own pipe is
written in a cell as `<b>x</b>`, as its Markdown idiom (`**x**`), or with the
pipe escaped (`<b \| x>`). An unescaped `<b | x>` in a cell is split into two
cells. A row whose cell count differs from the header row's is flagged in the
table and warned about, so a split of this kind is never silent.

**What "parse" means.** A cell is **phrasing content** — emphasis, strong,
`<a URL | text>` links, cross-references, citations, footnotes (`<note>`), inline
code, inline math — not a block container (no headings, lists, or nested tables,
the same as GFM). A cell is read as the words of one line, as a Markdown table's
cell is: one that begins like a heading (`# of plots`), a list item (`- none`,
`1. first`) or a quotation (`>65 years`) shows as typed (#990). This holds for a
data table's cells, its header row included when it is read (#516), and for a cell
of a table written in HTML; the reader of a
tag's own words in a cell (a note's) stays whole, so a note keeps its paragraphs.
Opted-in cells route through the *same* inline pipeline the rest
of the document uses; a cross-reference, citation, or footnote in a cell resolves
exactly like one in body prose. (Footnotes-in-cells were out of scope at #21,
because the cell-parse pass then ran *after* the notes pass; #105 moved it
*before* the notes pass — the shared walkers already descend the parsed cells — so
a `<note>` in a cell now collects, numbers, and hoists like any body footnote.)

**Both channels; payload stays literal.** A parsed column parses in **HTML and
JATS both** (a link is an `<a>` / `<ext-link>`, a cross-reference an `<xref>`), and a
literal column stays literal in both. The opt-in is a display/semantic directive
on the *table* — the stored data payload (the inline content, or the `src=` file)
is never rewritten. The asset three-layer model holds: format/identity untouched,
display interpreted.

## Reading a data table (#860, #861, #862, #517, #871)

**One read, before anything is built.** A data table's rows are read once, in the table step that
runs before notes, numbering and references (`interpreter.md` §3.5.5), and carried on the table as
its cells, the shape a Markdown table already carries. The page, the JATS export and the Pandoc
export draw from those cells; nothing else reads a table's data.

**Where the data comes from.** The table's own words; or the file its `src=` names, read through the
engine's one reader of named files (the run's given files, else the disk), so a file loads the same
way on the command line, in a built page and in the browser's editor; or the `<dataset>` its
`src="@id"` names, taken from the document's store, with the dataset's own words or the file its
`src=` names (`dataset.md`).

**Its format.** The table's format word; else the dataset's; else the ending of the file's name:
`.csv`, `.tsv`, `.json`, `.yaml`, `.yml`, read without regard to case (`.CSV` is `.csv`), in the
name's path: the part of a web address after `?` or `#` is not the name. The endings stand beside
their format words in the table host's format map. With none of them, the table is flagged and warned about, with the words "Table:
Enscribe cannot tell the format of yields.dat. Write it on the table: `<table csv src="yields.dat" />`."
(The value is written in quotes, so that the form works for any name: one with a space, or an `@id`.)

A table that has a `src=` and words of its own shows the rows `src=` names, and says so: "Table: the
table has a src= and words of its own: Enscribe shows the rows src= names, not the words. To give
the table a caption, write `<caption | …>` first in its words, or `caption="…"`." The words after
the bar are a table's data, as in any data table (Ariel, 2026-12-22). A `<caption>` that opens them
is the table's caption ("Captions", above), so a table that loads a file may hold its caption and
nothing else, and says nothing:

```
<table #tab:a src=yields.csv>
<caption | Yields from a file>
</table>
```

**Its readers.** CSV and TSV are read by `csv-parse` (the delegation principle,
`notes/specs/idioms.md`; ruled 2026-12-22, reply 7): a value in double quotes may hold the delimiter, a
line break, or a doubled quote. JSON is read by the platform's JSON reader and YAML by js-yaml: a list
with one record or one list for each row. A byte-order mark at the start of the data is removed before
any format is read.

What the author expects decides how a value is read, not what a CSV standard says (Ariel's rule for
such choices). So:

- **A quote after a space quotes.** In `Smith, "Portland, OR"` the row has two values, `Smith` and
  `Portland, OR`, as an author who puts a space after a comma means (#271). So does an indented line
  that starts with a quoted value, and the first value after a pipe form's `|`.
- **The spaces around a value are not part of it**, and a quoted value keeps the spaces inside its
  quotes. (`csv-parse`'s `ltrim` and `rtrim`.)
- **A quote inside a value that does not start with one is text:** `5" pipe` is one value
  (`relax_quotes`).
- **A blank line is not a row**, nor is a line of spaces (`skip_empty_lines`). **A row of empty
  values is a row:** `,,`, a TSV line of tabs, and `""`, which is how a one-column table writes an
  empty cell (the Pandoc importer writes it so).
- **Every line end ends a row:** CRLF, LF and CR, in any mix in one file (`record_delimiter`).
- **A row of another length is kept as written** (`relax_column_count`; the rule below).

`csv-parse` stops at a quote it cannot read: a quote that is never closed, or text after a closing
quote (`"x" y,2`). The rows before it are shown, and the message says that the rest is not:
nothing after that row vanishes without a message.

**Rows are counted from 1, the header row first** (the first row, under `-headers`). A blank line
is not counted. Where no value holds a line break and no line is blank, a row's number is its line
in the data. A row the reader stops at has the next number after the rows before it.

**A row of the wrong length** keeps every value it has: the page shows it as written, with no cell
added and none cut, which is the rule a Markdown table already has. The one function that applies
that rule to every table flags such a row and says it: "Table: row 3 has 2 cells; the header (row 1)
has 3." Under `-headers`, "the header (row 1)" reads "row 1".

**Every problem the read meets is said twice, in the same words:** a flag row at the end of the
table (`⚠` and the words), and a message in the run, placed at the table's tag in the document. The
table keeps its caption, its label and its number. The words:

- a quote that is never closed: "Table: a quote opened in row 2 is never closed. Enscribe shows the rows before it."
- a quoted value with more text after its closing quote: "Table: in row 2, a quoted value has more text after its closing quote. Enscribe shows the rows before it."
- any other error `csv-parse` reports (none can, with these options): "Table: Enscribe cannot read row 2: " and its reason, then ". Enscribe shows the rows before it."
- a JSON or YAML text Enscribe cannot read: "Table: Enscribe cannot read the JSON: " and the reader's reason.
- JSON or YAML of another shape: "Table: the JSON is not a list of rows."
- a file that cannot be read: "Table: could not load data/yields.csv: " and the reason, then ".". For a file that is not there (not on the disk; a fetch answered "not found"; a one-file page does not carry it), the reason is "file not found" (`principles.md`, #919).
- a file the run was given no copy of and has no folder to read from (a render in the browser that does not fetch; an editor's rebuild after a new file is named): "Table: Enscribe was given no copy of the file data/yields.csv, and has no folder to read it from."
- a web address the run does not fetch (a run that fetches nothing, such as `enscribe import` or the engine's own `render()`): "Table: Enscribe did not fetch https://example.org/yields.csv: this run does not fetch a web address (every enscribe command but import and import-jats fetches it, and so do a live page and the engine's renderAsync)."
- data that holds nothing at all, no header and no rows (JSON's `[[]]` and `[{}]` too): "Table: the file data/yields.csv holds no rows." (or "the dataset harvest", or "the table"). A header with no rows shows the header and is not flagged: nothing is lost.
- no format: the words under "Its format" above.
- a `src=` and words of the table's own: the words above.
- a `<caption>` below the first thing in a CSV or TSV table's own words: "Table: the `<caption>` in row 2 is a row of data. A caption comes first.", the message at its line ("Captions", above).
- a `<caption>` in a CSV or TSV dataset the table shows: "Table: the dataset harvest holds a `<caption>` in row 1, which is a row of data. Write the caption on the table." (`dataset.md`.)

**One fault, one message.** A row the reader cannot read is not shown, so its cells are not
counted: the row-length rule speaks only of rows that are shown. A row that is a `<caption>` (below
the first thing in the table's words, or anywhere in a dataset's) is said as that, and its cells are
not counted either. Each different message is said
once. A flag's words are shown on the page as the run says them: smart typography leaves them (they
hold file names and readers' reasons).

A table that names an `@id` that is not a dataset (no such name, a picture, Markdown rows) is the
asset warning every consumer of the store gets (`notes/specs/data-store.md`, Piece 2), which says it
on the page and in the run. A picture is an embedded one, or an external one (`<fig #id src=…>` in
`<data>`) whose file's ending names no data format; an external one whose ending names a data format
(`<fig #rows src=rows.csv />`) is read as the table's file, as before. To keep a table's data in a
file, declare it as a dataset: `<dataset #rows src=rows.csv />`.

**A table written in HTML** (no format word) is read by an HTML parser, which keeps its rows and
cells. What it does not show, it says, in the place it skips it: a `<caption>` it is given when the
table took no caption first (its words start on the `<caption>` line and hold a blank line, so
Markdown took them for raw HTML; a `<caption>` in a table that took one from `caption=` is the
gate's to flag): "Table: the words of its `<caption>` are not shown."; a cell written in
Enscribe's own form, which an HTML parser reads as a cell with attributes and no words: "Table:
Enscribe does not read a cell written as `<td | North>`. Write `<td>North</td>`."; words outside a
cell: "Table: words outside a cell are not shown: " and the words. These messages go when such a
table is read by Enscribe's own reader (#865's design).

## JATS mapping

JATS uses `<table-wrap>` as the container with `<table>` nested inside, plus optional `<caption>` and `<table-wrap-foot>` for table footnotes.

| enscribe | JATS |
|-----------|------|
| `<table>` | `<table-wrap><table>...</table></table-wrap>` |
| `<caption>` | `<caption>` (inside `<table-wrap>`, not inside `<table>`) |
| `<tr>`, `<th>`, `<td>` | `<tr>`, `<th>`, `<td>` (preserved exactly) |
| a cell's alignment (a column's colon in a Markdown table; `align` on a cell written in HTML) | the cell's `align` attribute |
| `type` kwarg | `<table-wrap>` content-type attribute |

The exporter handles the wrapping mechanically.

## Render-mode lowering

`<table>` and its child elements (`<tr>`, `<th>`, `<td>`, `<caption>`, etc.) are HTML-native and don't need lowering. Attributes are preserved.

## Design context

The kwarg-vs-child-tag decision for captions follows two `DESIGN.md`
directions (§"Design directions (discovered through implementation)"):

- **"Content gets parsed; arguments don't"** — the trap is content-
  shaped values that happen to be written as keyword arguments. A
  `caption="..."` containing rich content (citations, math) is
  content wearing an argument's clothing and must be parsed as
  such.
- **"Caption-bearing elements support two equivalent forms"** — both
  the compact form (`caption="..."` kwarg) and the explicit form
  (`<caption>...</caption>` child) produce identical output: the
  attribute is read as the child of its name, as content, where the
  content of tags is read (notes/specs/recursive-content-spec.md,
  "Attributes that are content"; #515). A table whose body is kept as
  written (`csv`, `tsv`, `md`, its rows stored) carries that child
  beside its body (`parts`), and the handler reads it there
  (`extractFrameableChildren`), as it reads a child in a body of
  content.

## See also

- `<table csv>` / `<table tsv>` — CSV / TSV data parsed into this table (the format word rides on `<table>` itself; the standalone `<csv>` / `<tsv>` tags were retired to these shorthands).
- Plain markdown tables (via remark-gfm) — the natural authoring path for simple tables.
