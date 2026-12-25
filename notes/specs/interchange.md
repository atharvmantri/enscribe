# Interchange — import/export with external authoring formats

Interchange is enscribe's import/export bridge to the **external authoring
formats** people already write in — **Quarto**, **LaTeX**, and **DOCX**. Its
purpose is adoption: an academic or technical author has existing documents, and
"get mine in, get mine back out" is the on-ramp to trying enscribe and the
no-lock-in guarantee that earns commitment. This document describes the intended
mechanism. (Whether it is built is a STATUS question; the open work is tracked in
GitHub Issues.)

Interchange is **not** JATS. JATS is the archival/semantic channel and is handled
natively (enscribe reads and writes JATS XML directly; what each construct becomes
is the JATS disposition table, "The disposition tables" below) because archival
fidelity demands full control. Interchange is a *feature* — a set
of conveniences for moving between enscribe and the tools authors already use — not
the mission. The mission is rich documents that render as HTML.

## Pandoc, for every format but JATS

JATS is read and written natively (above). Every other format is read and written
through Pandoc, Quarto included:

- **Pandoc bridge** — for formats enscribe cannot parse natively. Pandoc is the
  universal document converter, with mature readers and writers for LaTeX and
  DOCX. enscribe maps between **pandoc's AST** and its own eHTML model; pandoc
  does the format parsing. Writing a LaTeX or DOCX parser from scratch would be
  wasted effort — pandoc already did it. enscribe ships both halves of this:
  `enscribe import` reads through Pandoc's readers, and `enscribe export` writes
  through Pandoc's writers ("Export through Pandoc's tree", below).
- **Quarto and R Markdown are read through Pandoc too,** with a table of their own
  (ruled on #187, 2026-12-10). Quarto itself reads a `.qmd` with Pandoc's Markdown
  reader and lays its conventions on the tree Pandoc returns: `@fig-x` reaches Quarto
  as a citation whose key starts with `fig-`, an equation's label as the text
  `{#eq-x}` after it. So what a `.qmd` means is what Pandoc's reader returns for it,
  and Quarto's conventions are rows of the Quarto table (`quarto.yaml`, which
  `extends` the table of Pandoc's tree). Enscribe's own Markdown register is not
  Pandoc's Markdown, so it is not used to read a `.qmd`.

**Round trip is promised for Quarto only, and is judged by the document.** Pandoc is a
*converter*: it normalizes and reflows source on output, and no import keeps the
author's characters either (the canonical tree does not hold them; `lift` writes
Enscribe's normal form). So the `.qmd` that comes back is one Quarto renders as the
same document, row by row, where the row maps in both directions ("The four
dispositions"); its text is Pandoc's normal form of the author's file. So:

| Format | Import | Export | Round-trip | Engine |
|---|---|---|---|---|
| Quarto | yes | yes | **yes (the target)** | pandoc, with the Quarto table |
| LaTeX | yes (lossy) | yes (lossy) | no | pandoc |
| DOCX | yes (content) | yes (content) | no | pandoc; read with the Word table |

## Pandoc's tree (every format Pandoc reads)

Pandoc reads the file into its tree (its JSON AST: blocks, inlines and metadata), and
the importer maps that tree to Enscribe nodes. What each kind of node becomes is the
table of Pandoc's tree, `packages/ehtml/interchange/pandoc.yaml` ("The table of
Pandoc's tree", below): a row for each kind, and for each case of a kind that the
selector cannot say. The table holds what is true of Pandoc's tree for every format
Pandoc reads. A format that lays conventions of its own on the tree (Quarto's callouts
and cross-reference prefixes, LaTeX's theorem environments, R Markdown's labels), or
whose reader leaves things out that Pandoc does not say (Word's tracked changes), states them in a table of its own, which names this one with `extends: pandoc`.

**Which table reads a file.** A file of a format with a table of its own is read by
that table, with the reader the table names (`reader`, "A file"): a `.qmd` by the
Quarto table, an `.Rmd` by the R Markdown table, a `.tex` and a `.latex` by the LaTeX table, a `.docx` by the Word table (`EXT_TO_TABLE`, the
importer's one map of them, which the page "What translates" reads). Any other file is read by the table of Pandoc's tree, with
the reader its extension names (`EXT_TO_FORMAT`, beside the call to Pandoc).

**A format named by hand** (`--from`; ruled 2026-12-15) decides how the file is read, as the
file's ending does: a flag never costs a file what its format's table reads or says. One
rule, looked up in the tables, so a new table needs no new code:

- **A format with a table of its own**, in capitals or not, by the table's name (`quarto`, `rmarkdown`, `latex`,
  `word`) or by Pandoc's name for what it reads (`docx`, `latex`), is read by that table, with
  its reader, whatever the file's name ends in.
- **With extensions** (`docx+styles`, `latex+smart`), it is still that table's, and Pandoc reads
  it exactly as typed. A table's own name that is not Pandoc's (`quarto`) stands for the table's
  reader, and the extensions are added to it.
- **Any other name** is a reader of Pandoc's (`markdown`, `rst`), or one of the author's own
  (`./mine.lua`), read by the table of Pandoc's tree. So a `.qmd` is read as plain Markdown with
  `--from markdown`.

The importer reads its rules from the table: its code states no mapping. Where a case
depends on what a node holds or where it sits, the code decides it and names the row
by its `id` ("How rows combine on one node", below). It builds the node shapes the
parser builds, before the gate (inline code as a Markdown code span, not the gate's
`inline-code` tag): the render pipeline takes those as its input. With `--emd`, both
import commands then run the gate's steps over the tree and write it with the
serializer, in one place (`writeImported`); the read-back law holds the two paths
together (`notes/specs/lift-lower-round-trip.md`, "Imported trees: the read-back law").

The LaTeX reader's `Div.keyword` block is Elsevier's `keyword` environment. The importer
collects plain paragraphs of comma-separated words as `<keywords>` metadata and removes the block from the
article body (`\sep` is a comma in Pandoc's tree). Blocks with other content stay in the body.

## Export through Pandoc's tree

`enscribe export <file> --to <format>` turns an Enscribe document into Pandoc's tree,
by rows, and hands the tree to Pandoc's writer for the format, through the one call
("The call to Pandoc"). How the file spells a construct is Pandoc's writer's business
(#602).

**The rule for what an export writes** (Ariel, 2026-12-12: "Enscribe should export
proper latex that will render the document as the author intended. And also proper
latex that would be most likely to import back to the original."), for every format:

1. The exported file is what an author of that format would write, so that it renders
   the document as the author intended. Where the format has a standard form for a
   construct, the export writes that form: a numbered equation is LaTeX's equation
   environment with its `\label`, a reference LaTeX's `\ref`, a theorem LaTeX's
   theorem environment; in Quarto, Quarto's ids, references, callouts and theorem
   blocks.
2. Among the proper forms, the export writes the one most likely to import back as
   the original: the forms the import reads, with the same ids. A format's export rows
   and its import rows state one fact each, so that an exported file imports back.

"Left out and named" is for a construct the format has no standard form for (an aside
or a box with its frame, in LaTeX), and for what Pandoc's writer cannot be made to
write without a workaround, which is reported upstream. It is not for a construct that
is only more work. The rows of the table of Pandoc's tree are what every writer shares;
a format's standard forms are rows of its own table.

```
paper.emd
  1. the canonical tree   what `lift` reads: the gate's steps      (canonicalizeTree)
  2. the export rows      one rule per row of the table           →  Pandoc's tree (JSON)
  3. Pandoc               -f json -t <writer> -s                  →  paper.qmd / paper.tex
```

- **The formats.** A format the export offers has a writer and rows: `quarto`
  (Pandoc's Markdown writer, a `.qmd`: Quarto reads a `.qmd` with Pandoc's Markdown
  reader) and `latex` (its LaTeX writer, a `.tex`). Each is written standalone
  (`-s`), so the metadata becomes the front matter or the title block. Which writer,
  with which options and which extension, is the call's arguments, stated once beside
  the call (`PANDOC_WRITERS`), as the reader for each extension is (`EXT_TO_FORMAT`).
  A format's rows are the export rows of the table of Pandoc's tree, and those of its
  own table where it has one (`extends: pandoc`): a fact about one writer, or a
  convention of the format, is a row of that table for the construct it changes. The
  exporter loads the rows of the format it writes, as the importer loads the table that
  reads a file. LaTeX's table (`latex.yaml`) holds LaTeX's forms: a comment is LaTeX's
  comment, each of its lines after a `%` (Pandoc's LaTeX writer leaves an HTML comment
  out, #644). A document that holds a library is written to LaTeX with Pandoc's
  `--biblatex`: a citation is biblatex's (`\autocite`, `\textcite`), which Pandoc's
  LaTeX reader reads back, in the biblatex style that follows the
  document's (below, "The citation style"); a style the document sets is a setting, and is
  not written (the row of `<config>`).
- **What is read.** The canonical tree, as `lift` reads it: the gate's steps over the
  parsed document (`canonicalizeTree`), so the rows' `from` selectors see the tree the
  guard reads them in. The render's own run of the same document (the route `render`
  takes, as `export-jats` reads its document, #576) gives what only the pipeline
  computes: the words each `<xref>` prints, from the one function that makes them
  (`computeXrefText`); whether it numbered each construct (`computedNumber`, the one
  decision of numbering.js, read by the node's place in the source, which both trees
  are parsed from, and where a node at any depth stands in the file
  (`recursive-content-spec.md`, "Where a node stands"); an error node the run
  made in place of a node keeps its span and its arguments; a node it cannot be
  matched to counts as numbered, so a loss is
  said rather than missed); a table's cells, as its handler reads them (the cells the
  gate or the cell parser carries, or the data its format word names, read by the
  handler's own function); a picture's address, as the run resolves it (an asset of the
  document, `src=@id`, becomes the `data:` address the page uses); the libraries its
  loader read; and the run's own messages, which reach the seam with the export's.
- **The rows.** The exporter reads its rules from the table, as the importer does: its
  code states no mapping. A node's view is what a selector sees of a canonical node
  (`enscribeView`): a tag by its name, its classes and its attributes; any tag the
  vocabulary does not hold as one construct, `unknown-tag`; and by a name of its own
  each node of the parser's that is no tag (`parse-error`,
  `tag-error`, beside `comment`). The node takes rows as "How rows combine on one
  node" says, the case of a row with a `variant` decided in code that names the row by
  its `id`. A
  builder makes a node of one Pandoc kind (the kind the deciding row's `to` names), with
  the values the `to` tests set and the values its presence tests read from the node;
  it knows how that kind is built, not which construct becomes it. What a builder is
  built from takes no row of its own; what the node holds as children takes rows of its
  own. The exporter refuses to load when a row's `to` names a kind no builder makes, or
  a case names no row, or a row with a `variant` has no case.
- **Where a node stands.** A node of Pandoc's inline family made where a block stands
  (display math on its own line) is wrapped in a `Para`. Text becomes Pandoc's text
  (`Str`, `Space`, `SoftBreak`), as the importer reads it. An element of the metadata
  becomes an entry of the tree's metadata (`Meta[key=…]`), not a block. A block made
  inside a paragraph (an `<aside>`, a diagram, in a line) ends the paragraph's line
  there: the paragraph's words before it, the block, then its words after it, as the
  page shows them (the HTML parser closes a paragraph at a block). An inline element
  that holds blocks (an `<u>` holding paragraphs) marks the line of each block it holds,
  and leaves any other block as it is (a link and a span too, their id on the first
  piece). A line that cannot end early (a heading, a term of a definition list, a value
  of the metadata) stops the export with one line naming what stands in it. A comment between the items of a definition list joins the
  definition before it (before the list, where it comes first).
- **A node's id and classes are kept**, whatever row decides, as the importer keeps an
  id: on the node it becomes, where that kind holds them (an `Attr`: `Header`, `Div`,
  `Span`, `CodeBlock`, `Code`, `Link`, `Image`, `Table`, `Figure`), after the classes
  the rows set; else by an anchor round it, a `Span` in a line or a `Div` as a block,
  with the id and the classes, holding what the node becomes (an equation, a
  paragraph, a note, a term of a definition list). An id on an element of the
  metadata has no place in Pandoc's metadata: its row reports it. No row names an anchor, so an id
  never ties with another row of its kind. A reference to the construct then reaches
  it in every writer (Pandoc's LaTeX writer writes the id as a `\label`). A node that
  becomes its words (`text`) keeps its id the same way, round them; a node that becomes
  nothing (a `none` row) keeps none, and its row reports it.
- **A code's language is its first class** (`CodeBlock`, `Code`), as Pandoc's readers
  give it. The exporter reads it by the vocabulary's rule, the one the page reads it by
  (`languageOf`): the argument a code's entry marks `role: language`, which is a code
  box's first word, the code sign's first word, or `<code>`'s `language=`. A diagram's
  is its engine's word.
- **A reference.** Pandoc's tree has no cross-reference. An `<xref>` becomes a link to
  its target's id, holding the words the render prints for it, and its row says that
  the format does not keep it up to date. A format with references of its own states
  them in its table.
- **Quotation marks and dashes** are written as the page shows them. The render's own
  rule (`smart-typography.js`, #54) runs over Pandoc's tree, as it runs over the page:
  curly quotation marks, the dashes, the ellipsis and the arrows, in text, with the
  same exemptions (code, math, raw content, and the words of a link that shows its
  own address, which the `<a>` handler's own test names: `keepAddressAsTyped`) and the
  same reading of where a quotation opens, with one exception today: right after a
  citation, the page reads a mark as after a word (#964), and the export does not yet
  (#988). When reading the shorthand makes these
  characters (`ehtml-spelling.md`, "Quotes and dashes"), the tree holds them and this
  step finds nothing left to change. The module holds the rule once; what a node of each tree is to it (text, a
  line, a block, a verbatim span) is said beside each tree. Each writer then writes the
  marks in its format's way (`"…"` and `--` in a `.qmd`, which Quarto sets again;
  ` ``…'' ` and `--` in a `.tex`). The page's rule has no switch a document can set
  (the render's `smartTypography: false` is an option of the pipeline), so the export
  has none.
- **A figure** becomes Pandoc's figure: its id, its caption (its `<caption>`, or what
  it holds, as the render reads it), and its picture where it names one, with the alt
  text the render gives it (`alt=`, or the caption's words). Alt text made from the
  caption is the caption's words in the caption's own state, so the two stay equal,
  and a writer writes the format's own figure (Quarto's `![caption](picture)`); an
  author's `alt=` is its own words. A picture's address is
  the page's: a path is written relative to the folder the output is written to (the
  current folder for standard output), so that it names the same file; an address
  (`https:`, `data:`) is written as it is. A picture the export cannot find is said,
  with its path as the document names it, `file not found`, at its line. It is still
  written, so the format's tool says so too. A picture the
  render cannot resolve (an asset in a format it does not show) is said in the render's
  words, and its caption is written. A picture the document holds (an asset, which the
  page shows from a `data:` address) is written as a file: the export writes it into a
  folder beside the output named after it (`paper-media/`), under a name made from its
  bytes, which the output names; a picture named by a path or an address is left as it
  is (Pandoc's `--extract-media` would copy, fetch or drop those too). A file of that
  name holds those bytes, so the export replaces no file with another; one that holds
  other bytes stops the export with one line.
- **An SVG drawing** (`<svg>`) is a figure whose picture is the drawing, written as an
  SVG file the same way (its `viewBox`, `width` and `height` on it, as the page's), with
  its caption and number as a figure's. A drawing the page does not frame (no caption,
  no title, no number) is the picture alone.
- **Code a dataset holds** (`<code-block src="@id">`, `<diagram src="@id">`) is the code
  the render reads, from the render's own run. The render reads no file a path names
  (by design: it says so and shows a mark), and the export writes nothing for it.
  Inline code is one line, as the page reflows it (the render says so of code that
  holds lines): its line breaks are spaces, as CommonMark reads a code span.
- **An appendix** of an article (`<appendix>`, `book-part[type=appendix]` in the
  canonical tree) is a first-level heading, with its id and classes, and before the
  first of them LaTeX's `\appendix`, once, as raw LaTeX (step 2c). It is the form
  LaTeX's own appendices take, and the line the import reads (as LaTeX, "LaTeX written
  in Markdown"; `header-appendix`), so in Quarto too it is written as that raw line, which
  Quarto hands to LaTeX and leaves out of HTML. What the page puts in an appendix is
  written in it: everything after it up to the next appendix, list of references or of
  notes, or the document's `<meta>` (what follows a list and is no appendix is the
  body's, and is written before the appendices, as the page sets it: "A citation"), so a
  section after an appendix is a heading one level down (a `<section>` second-level, as the page numbers
  it A.1), which LaTeX letters as the appendix's, where the document numbers its
  sections (section numbering, below). The Quarto import reads a heading under an
  appendix a level up, so the section comes back the appendix's `<section>` (#187,
  part 5b); Pandoc's LaTeX reader keeps no `\appendix`, so a LaTeX import loses the
  appendices until #188 reads them. An appendix
  the page does not number (`-numbered`) is an unnumbered heading, one it does not list
  (`-listed`) an unlisted one; its numbering style and the place of its notes are said.
  An appendix inside another construct, and a title, a subtitle or an author written
  for an appendix, stop the export in one line: `\appendix` stands only in the flow of
  the document, and an appendix's own metadata has no form yet. A book's appendices are
  a book's ("A book").
- **A book** in one file (`<meta type=book>`; part 3) is written as the page sets it: the
  export makes the page's three regions as nodes of its own, as the render's book
  structuring makes them (each part, chosen by its kind, `book-regions.js`, holding what
  follows it up to the next part, list or the document's `<meta>`; what stands before the
  first part is front matter, or, with `cover=false`, leads the first chapter, else the
  first part of the front, else of the back, in the one order of `book-regions.js`,
  `COVER_OFF_LEAD_REGIONS`, #946), and each region
  and each part is written by its row; no kind of part is named in the exporter.
  - **The class.** LaTeX's book class, and Quarto's `documentclass: book` for a format it
    makes with LaTeX, written as the entry a row of the metadata names with its value
    (`meta-book`, `Meta[key=documentclass][documentclass=book]`). LaTeX's writer is told
    that a first-level heading is a chapter (`--top-level-division=chapter`).
  - **A part** of any kind is a first-level heading, a chapter, and what follows it is in
    it: a section is a heading one level down (1.1), as after an appendix. Its numbering
    is the document's section numbering, which the part's row names as a section's does;
    a part the page does not number in a document that numbers its sections (inside
    another construct, or below `number-depth`) is written unnumbered, as a heading of a
    section is (`book-part-not-numbered`). A part of a book in an article (no
    `<meta type=book>`) stops the export in one line, as before part 3: the page does not
    read such a document as an article. A `<chapter>` there is no element of the article's,
    and is written as the page shows a tag it does not hold.
  - **The regions** in LaTeX are LaTeX's own commands, written raw: `\frontmatter` before
    the front parts (LaTeX numbers no chapter there), `\mainmatter` before the body, and
    `\backmatter` after the last part of the back the page numbers, so that an appendix
    before it keeps its letter. In Pandoc's tree and in Quarto a region is what it holds.
  - **The kinds.** A part of a kind LaTeX has a form for is written in it: a part is LaTeX's
    `\part` (`\part*` where the page does not number it), numbered apart from the chapters, so the chapters after it are numbered
    otherwise than on the page, where a part takes a number of the chapters' count; the
    run says so in one line, and a reference to a heading of such a book is its words
    ("A reference", in LaTeX's table). A kind with no form of its own (an introduction, a
    conclusion, a part of another kind; a preface, a foreword, a dedication, a glossary,
    an afterword, a colophon) is a chapter with its title, unnumbered where the page does
    not number it, and the run says which kinds, once each. Quarto, which has no part in
    one file, writes a part as a chapter with its title, said. Quarto marks each such
    chapter with its kind as a class (`{.unnumbered .preface}`), so an import can read
    it back; LaTeX has no such mark.
  - **Numbers.** Where the book numbers its sections, LaTeX's book class numbers figures,
    tables and equations within each chapter (1.1), as the page does, and the export
    declares each statement's counter as the page counts it: every counter shows its
    chapter's number before its own, where the chapter has one (none before the first
    chapter: Theorem 1), and every counter starts again in each chapter, as the render
    counts every kind (`\newtheorem{theorem}{Theorem}[chapter]`, Theorem 2.1;
    `\newtheorem{remark}{Remark}[chapter]`, Remark 2.1);
    Quarto does so with `crossref: chapters: true`, the choice `chapter-numbers`, written as
    an entry of a map in the metadata (`crossref:chapters`). An appendix Quarto numbers on
    from the chapters (3 where the page has A) is said in one line ("An appendix" in
    Quarto: the same line for an article whose sections are numbered).
  - **What stops the export.** A part written round its body (a glossary's long form), and
    a title, a subtitle or a `<meta>` written for a part, after it or in its own title, stop
    the export in one line, as for an appendix. A part's own author written after it is
    written as a paragraph under its heading, its words with each of its elements' apart
    (`Jane Doe, MIT`), none of it in the document's metadata, and the run says so. A book assembled from other files (a master document) and a website
    stay refused.
  - **What comes back.** Neither import reads a book yet: a book comes back as an
    article, its parts as sections and appendices (the rows' round trips say so).
- **A table** becomes Pandoc's table: its id, its caption, its header row and its
  rows, the cells as the render reads them (a cell the author opted into markup keeps
  it; a table written as HTML rows is read as the render reads its grid, spans and
  markup included). A cell's alignment (`align`, which a Markdown table's alignment
  row gives each cell of its column and a cell written in HTML gives itself;
  `interpreter.md`, "A column's alignment is each of its cells'") is the cell's
  alignment in Pandoc's table. A column whose cells all carry one alignment has it as
  the column's too, which is the one a writer of a pipe table or of LaTeX reads (#514).
  A table the render cannot read is said in the render's words, and
  its caption is written. A table written in HTML (no format word) is written as HTML, which only a
  writer of HTML keeps: LaTeX's table says so. A table or a figure the render numbers
  and that has no caption is written with none, and LaTeX numbers only a captioned
  one: its row says so.
- **A citation** becomes Pandoc's citation, each item as the render reads it (its
  prefix, its key, its locator and its suffix; `style=narrative` is Pandoc's
  author-in-text, `suppress-author` its suppress-author, where the render writes that
  form: a narrative citation names one work, and its prefix stands before it, as on the
  page), written back with the engine's own writer of an item (`writeCiteInterior`), so
  that the locator reads as Pandoc reads one. **The library** is written as one BibTeX file beside the output,
  named after it (`paper.bib` beside `paper.qmd`; for standard output, after the
  document, in the current folder), and the metadata names it (`bibliography:`). Each
  library the render's loader read is in it, in the document's order: a BibTeX
  library as the author typed it, and a library in another format converted to
  BibTeX by the engine's reader (citation-js), which its row says. A library the
  loader could not read is not in it: the render says why. The export writes the
  file only where none is, or where the one there is the export's own (its first line
  says so); otherwise it stops with one line naming the file, and writes nothing. A
  library in another format is converted, and keeps the keys the document cites. **The
  list of references** stands where the page puts it: the export writes an article's
  top-level content in the order the page sets it, the body first, then the back
  matter (each list of references or of notes, wherever the author placed it, and each
  appendix, in the order the author wrote them), so a list written before an appendix
  stands before it. It is the block Pandoc fills (`refs`), known by what made it, not by
  its id, which an author's element may carry too,
  holding the heading the page gives it; the importer keeps no such block, so the
  heading comes back as a section (a gap of the import, #637). The list the page adds
  to a document that cites and places none is left to the format's tool, which adds it
  at the end under the heading the metadata names (`reference-section-title`), so it
  comes back as the page's own. In LaTeX, biblatex prints the list at the end under the
  page's heading (`biblio-title`), where Pandoc's template puts `\printbibliography`,
  after the appendices: a list that stands before an appendix on the page is printed
  after it, and the run says so in one line. Pandoc's LaTeX reader reads no list back. A list
  after the first is one the page leaves empty, and it is written as nothing. **A list that
  asks for every work** (`type=full`) is written with the format's own request for that:
  the entry `nocite: "@*"` of the metadata, which Quarto reads, and from which Pandoc's
  LaTeX writer writes `\nocite{*}`. It comes back as the same setting.
- **LaTeX's own forms** (step 2b). Where LaTeX has a form for what a construct is and
  Pandoc's tree has no node for it, LaTeX's table writes the form as raw LaTeX, which
  Pandoc's writer writes as it stands: the row names the raw node (`RawInline[format=latex]`),
  and how LaTeX spells the construct is the exporter's, keyed by the format and the
  element (`FORM_OF`), as how a kind of node is built is a builder's. They are the forms LaTeX's import rows read
  ("The LaTeX table"), so what goes out comes back. The export writes what a thing is,
  never commands that imitate the page's look ("LaTeX mixes semantics and typesetting.
  Enscribe does not.", Ariel, 2026-12-12).
  - **A display** the render numbers is LaTeX's `equation`, or the environment it
    names (`align`, `gather`, `alignat`, `eqnarray`), with its id as the `\label` at
    the end of its last row; one the render does not number is Pandoc's `\[ … \]`, or
    its environment starred (`align*`), and its id, if it has one, is an anchor before
    it, as for any node whose form holds no id. An environment LaTeX numbers row by
    row, which the page numbers once (#541), has `\nonumber` on each row but the one that
    carries the number and the label: the last row with words (a comment is none) that
    its author left numbered; where the author marked every row (`\notag`), the mark
    leaves the last, since the page prints a number. LaTeX prints the page's one number,
    and LaTeX's import reads one numbered display back ("The LaTeX table"). A word whose
    environment is mathtools' (`dcases`, `rcases`) loads mathtools in the preamble. A word that is no display of LaTeX's (`cases`, a matrix)
    is written inside `equation`, or inside `\[ … \]`, and comes back as display math
    that holds it, without its word. In the table of Pandoc's tree, a display's
    environment is handed over as the render hands it to KaTeX, in the form that
    prints no number of its own (`align` as `aligned`: `displayMathTex`), and its row
    says the word is not written.
  - **A theorem, lemma, corollary, proposition, definition, example or remark** is
    amsthm's environment of its name, its `name` the environment's title and its id its
    `\label`; a proof is amsthm's `proof`, whose title replaces the word "Proof", so its
    title is the head the vocabulary gives a named proof, "Proof (name)" (the render shows
    the name on a numbered proof only, #637), which LaTeX's import reads back as the name.
    The preamble loads amsthm where the document has one of them, a proof alone
    included. The environments the
    document uses are declared in its preamble (`header-includes`, which loads amsthm)
    as the render counts them (its counters and its words, read from the engine):
    theorem, lemma, corollary and proposition on one counter, definition, example and
    remark each on its own, in their amsthm styles. They count through the whole
    document: where the render resets its counters is a setting
    (`counter-reset-scope`), and a setting is not written. One the render does not
    number is its starred twin, its id an anchor before it. amsthm's proof has no
    number: a proof the render numbers (`+numbered`) says so. A box (aside, frame, a
    disclosure, a glossary) has no form in LaTeX: its content is written, with its id,
    and its row says what is not.
  - **A reference** to a target whose form in LaTeX carries a number of LaTeX's own,
    the render's (a numbered display or theorem, which LaTeX's rows write; a numbered
    figure or table with a caption, whose `\caption` and `\label` Pandoc's writer
    writes; a section, a chapter or an appendix the page numbers, which LaTeX numbers
    as the page does, since the export writes unnumbered every heading the page does
    not number, "Section numbering"), is the words the render prints round the number,
    by the render's own composer (`FORMAT_TEXT`, through `referenceAroundNumber`), and
    LaTeX's `\ref{id}` for the number, so LaTeX keeps it right. A reference to any other
    target (one the render does not number; a part, and every heading of a book with a
    part the page numbers, which LaTeX numbers otherwise than the page, "A book", #684;
    a figure with no caption; a table the render could not read; a box; a target the
    export cannot find) is its words linked to the id (`\hyperref`), which its row says
    LaTeX does not keep up to date. A reference that
    links nothing (`-link`) is `\ref*`, which prints the number and links nothing, or
    its words alone. An id is written
    as the `\label` of the form that takes one, spelled as Pandoc's LaTeX writer
    spells the ids it writes itself: unchanged where it holds only ASCII letters,
    digits and `_-+=:;.`, and each other character as `ux` and its code, so that a
    `\label` and a `\ref` the export writes meet those Pandoc writes.
  - **The citation style** is a choice of LaTeX's table, `citation-style`, which
    follows the style the page shows (`<config citation-style>`, a style citation-js has or a
    CSL file; Enscribe's default `apa`, #492, #923), as the render chose it (`citations.style`): biblatex's style where TeX Live has one Pandoc's LaTeX
    can load (`apa` and `vancouver`), written in the metadata (`biblio-style`), which
    Pandoc's template hands biblatex, where the document cites. A style with none
    (`harvard1`) is said, and biblatex's own `authoryear` is written, the closest form of an
    author-date style. A name citation-js does not have is no style: the page shows the
    default, and so does the export.
    A style given as a CSL file has no name a table could list, and biblatex cannot read the file. So the value the
    choice follows for it is the file's form, as the render read it (`citations.styleForm`: `numeric`,
    `author-date`, `note`, …; reply 24 to session 41: "the file says its own form"). A numbered file is written as
    biblatex-vancouver's style, the table's numbered style, which numbers the works in the order the document first
    cites them, as the page does: so the page's [1] is a [1] in the PDF too. biblatex's own `numeric` would not do
    it: it numbers the works in the order of its list, by the authors' names, so the page's [1] became [2] in the PDF
    (measured 2026-12-23, `latexmk -xelatex`, "First [2], then [1]"). Every other form, and a file that names none,
    is said, and `authoryear` is written.
  - **An SVG picture** is LaTeX's `\includesvg`, which needs Inkscape where the file is
    compiled: its row says so, once a run.
  - **A character** is written as typed; whether it prints depends on the LaTeX
    engine and its font, which "What translates" says once (LaTeX's `export-note`;
    #663, reply 28-10).
- **Section numbering** is a choice of each format's table that follows the
  document's `number-sections` (the render's: false unless the document sets it), named
  by the row of each level of heading (`section`, `sub-section`, `sub-sub-section`, and
  a book's part), so
  that a document whose headings are all of one lower level writes it too: Quarto's
  `number-sections` and Pandoc's `numbersections` for LaTeX, in the metadata, so the
  format numbers the sections the page numbers, and a LaTeX appendix is lettered. The
  import reads Quarto's back as the setting. How deep the page numbers
  (`number-depth`) is not written: the run says so with Enscribe's other settings. Each
  format numbers every heading of a document that numbers its sections, inside another
  block too (LaTeX to the depth Pandoc's template sets, 5, below every level the page
  has), so a heading the page does not number (inside another construct, below
  `number-depth`, or inside a section the page does not number) is written unnumbered
  (`.unnumbered`, a row `<kind>-not-numbered` of Pandoc's table, which both extend), and
  each format numbers exactly the headings the page numbers, in the page's order, with
  the page's numbers, but a part's ("A book"). A section's number is read where the
  render stamps it, on its title.
- **Quarto's own forms** (Quarto's table; the forms session 29's Quarto import reads,
  "The Quarto table").
  - **Labels.** Every id the export writes, the target of every reference and the
    address of every link to an id are renamed by `labels`, read the other way
    (`tab:otters` is `tbl-otters`), so Quarto knows a figure's, a table's or a
    statement's kind by its label, and the import renames it back. An id is renamed
    where Quarto knows the element's kind by its label: an element of a kind Quarto
    numbers by its label (below) that the page numbers, and a heading whose id has its
    kind's prefix (`<section #sec:a>`, the vocabulary's `id_prefix`). Any other
    element's id keeps its spelling (`<aside #thm:sketch>`, a frame's or a diagram's
    `fig:side`), since Quarto takes an element whose label has a kind's prefix for one
    of that kind. Two ids that would be written the same (`thm:a` and a
    theorem's `a`, both `thm-a`) stop the export in one line naming them.
  - **What Quarto numbers by its label.** Quarto numbers a statement, an equation, a
    figure (a drawing is one) and a table only where it has a label of its kind, and
    counts each kind on its own, in the order of the file (in a book that numbers its
    sections, within each chapter: 1.2, its chapter's number and its own; in a part Quarto
    does not number, Quarto's number is not known, so a reference to it is the page's
    words). These are the kinds the table
    gives a label where they have none (a row `<kind>-unlabelled`); a frame and a
    diagram, whose prefix is a figure's, are none, and an asset of the document's data
    is no figure. So an element of such a kind that the page numbers is written with
    its label, its id with Quarto's prefix: an id
    that does not begin with its kind's prefix takes it (`<lemma #half>` is
    `lem-half`, `<display-math #one>` is `eq-one`), and comes back with Enscribe's. One with no
    id is given a label of its kind (`thm-1`, `eq-1`, `fig-1`, `tbl-1`), free in both
    spellings (an author's `eq-1` is not given again), and the run says so once for each
    kind. One the page does not number keeps its id as typed, so that Quarto does not
    number it either, as the page does not. A table with no caption carries no label,
    since Pandoc's Markdown writer drops the id of a table with no caption: it is
    unnumbered in Quarto, and its row says its number is not written. A figure with no
    caption carries its label, which Quarto numbers; a figure that holds no single picture
    (a caption alone) is written by Pandoc's Markdown writer in HTML, which Quarto does
    not number, so it carries none.
  - **An equation** the page numbers is Quarto's own, `$$ … $$ {#eq-x}`, round the TeX
    Pandoc's display math would hold (an environment as the form that prints no number
    of its own, its row says so). One with an id the page does not number is Pandoc's
    span round the display, which Quarto leaves unnumbered and a link to the id reaches;
    the Quarto import keeps no span's id, so the run says in one line that a round trip
    loses it. A numbered equation's classes are not written, and the run says so: Quarto
    keeps nothing but the label there, and a class beside the label (`{#eq-x .boxed}`)
    hides the label from the import, while a span round the display stops Quarto
    numbering it.
  - **A theorem, lemma, corollary, proposition, definition or example** is Quarto's
    block marked by its label, `::: {#thm-x}`, then its content, its label as above
    ("What Quarto numbers by its label"). Its name is the block's first heading
    (`## T`), for every name: Quarto prints it as the statement's title, with its
    markup (mathematics set), and the import reads it back as the name (ruled
    2026-12-18, reply 55: Quarto's own way to name a theorem, one form for every name,
    which Pandoc writes with no second call; checked with Quarto 1.11.9 for every
    kind). The rows say where a name goes: a statement row whose `from` tests `name` and
    whose `to` writes no `name` attribute puts the name first in the block, as its
    heading (the `Div` builder); Pandoc's tree keeps it as the block's attribute
    (`Div.theorem[name]`), and LaTeX's own form writes it in the environment's
    brackets. One the page does not number is written with no label, so Quarto shows
    its content alone, as the page shows it, since Quarto has no theorem without a
    number, and the run says so. **A proof** is `::: {.proof}`, **a remark**
    `::: {.remark}`, each with its label where it has an id (`{#prf-x .proof}`,
    `{#rem-x .remark}`) and its name as the block's first heading.
  - **A reference** to a statement Quarto numbers is a citation of its label holding
    the words the render prints before the number (`[theorem @thm-x]`, "theorem 1"), or
    the label alone where the render prints the number alone (`-@thm-x`): Quarto prints
    the number, by its own count (each kind on its own, #528), and the import reads the
    words back as the reference's word. A reference to an equation, a figure, a table or
    a section is the same citation (`[equation @eq-x]`, `-@fig-x`) where Quarto numbers
    the target as the page does: the export counts what Quarto numbers in the order it
    writes the document (each kind by its labels; the headings, as Pandoc numbers them,
    `1`, `1.1`, where the document numbers its sections, a heading after an article's
    appendix a level down), and compares that number with the one in the page's words
    for the reference. A section's reference is Quarto's only where the document
    numbers its sections and the section's id is one Quarto reads as a section's
    (`sec-`). Where Quarto's number is not the page's (a table with no caption before
    the target, an appendix's section, which the page letters), and for any other
    target, the reference is its words linked to the renamed id, as in Pandoc's table,
    which the run says. A reference the page shows with no link (`-link`) is its words
    alone, as there (`xref-unlinked`), since Quarto's citation is a link.
  - **The list of references** under a heading is that heading, `.unnumbered`, with the
    list's id, then the empty block Quarto fills, `::: {#refs}`, where the marker stands
    (`# Works cited {#references .unnumbered}`); an id `refs` is the block's alone, and
    the heading has none, so the file holds it once. The list the page adds at the end, with
    no marker, is the front matter's `reference-section-title`. The heading is never
    written inside the block, which reads back as two headings.
- **What Enscribe could not read** is written as the page shows it, as the author
  typed it, and its row says so: a tag the vocabulary does not hold (its opener, what
  it holds, its closer: the page's echo), what the parser could not read in a tag
  (`??parse: …??` on the page), and the opener of a tag that is never closed, after
  which what it would have held is read as the render reads it (the render's
  recovery, which the export's reading of the document runs: `lift` does not, since it
  writes the source back as typed).
- **What the run says.** Each `degrades` and `none` row a node takes prints its
  `message`, for each node (`report: each`) or once in the run (`summary`), through the
  same account as the import's ("Import loss accounting"): the same message said again
  is printed once, with its count (`pandoc-export:noted`). What Pandoc says while
  writing reaches the seam in Pandoc's words (`pandoc-export:pandoc-warning`).
- **The metadata.** An element of `<meta>` becomes an entry of Pandoc's metadata, built
  from what it holds: an author from its `<name>` (what else it holds takes rows of its
  own, and a line of it follows the name), the keywords one item for each, split at the
  commas between them, an abstract its blocks. A key Pandoc holds once (`title`,
  `date`, …) given by two elements stops the export with one line, since the second
  would replace the first in silence; a date of another kind (`type=submission`) is
  not the document's date, and its row leaves it out and says so. A `<date>` beside a
  `<publication-date>` is left out the same way: the publication date is the
  document's date.
- **Where it goes.** To standard output, or to the file `-o` names; the library's
  BibTeX file and the folder of the pictures the document holds beside it.
- **Accepted.** The acceptance run (`packages/cli/test/export-acceptance.mjs`) exports
  each document of the corpus (the register guard's: every `.emd` under its roots) to
  both formats and has the format's tool make it (`quarto render`, `latexmk -xelatex`),
  one command at a time. A pair is accepted when every step exits 0 and nothing warns
  that something is missing or unresolved (a layout warning does not count), and, for
  Quarto, when each reference Quarto prints as its own prints the number it should: paired
  by its label, read through Quarto's `labels`, with the page's references to the same
  target, a reference to an equation, a figure, a table or a section prints the page's
  number, and a reference to a statement prints the number Quarto prints on the statement
  itself, since Quarto counts each kind of statement on its own and the page counts
  theorem, lemma, corollary and proposition together. The export's count of what Quarto
  numbers ("Quarto's own forms") is a second statement of Quarto's rules, and this is
  what checks it against Quarto each run. The page's number for a target is read from
  each of its references there that ends in one (a reference the author gave words of
  their own ends in none). A pair
  that is not is in the registry beside the run (`export-acceptance.known-failures.js`),
  judged by `judgeRegistry` as the guards' registries are: classes with owners, a list
  that only shrinks. It runs before a merge, where Quarto and LaTeX are; CI has
  neither. Given documents, it runs those only (the documents a merge changed), and
  judges the registry's entries for them.

## Import loss accounting (#412 — placeholders + the complete account)

Import is where the author cannot eyeball the source for what got lost, so a
drop is never console-only:

- **Every drop reaches the diagnostics seam** (#402) on the imported document's
  vfile — a complete, per-occurrence account (`jats-import:dropped` /
  `pandoc-import:noted`), with the source XML line where the parser supplies
  one (pandoc's AST carries no positions; the node kind is the provenance the
  model allows). The Pandoc importer's account is in its table's words: each
  `degrades` or `none` row a node takes prints the row's `message`, for each node
  (`report: each`) or once in the run (`summary`), and the same message said again is
  printed once with its count, as Pandoc's own warnings are (Pandoc's tree gives no
  position that would tell two apart). The one line of the main row of the metadata,
  which takes every entry with no row of its own, names those entries after its message,
  in the order they stand (`… is not imported: `toc`, `crossref`.`): its words say what
  kind of thing was left out, and only the names say which (Ariel, 2026-12-12: "just
  report what actually happened"). Every other row of the metadata is about one entry,
  which its selector names. The rows of Pandoc's log and of comments ("The LaTeX
  table") say lines of the same form, with where each thing stood: one line for each
  command or file, with its count and its lines (``… is left out, with all it holds:
  `\framebox{these words}` (line 14).``), or one line for the row, counted (``A comment
  is not kept (3 times, lines 6, 7, 12).``). What a Word file holds and Pandoc's reader leaves
  out is said the same way ("The Word table"), with no line, since a Word file has none. A `bibliography:` file the document names that
  cannot be read is reported as any library that cannot be read is, once, in the
  engine's words ("Paths an import writes").
  What Pandoc itself warns about reaches the seam too, in Pandoc's words
  (`pandoc-import:pandoc-warning`; see "The call to Pandoc"), unless a row of the
  reading table takes it from Pandoc's log: then it is said once, in the row's words
  (a LaTeX file Pandoc could not find, for one). Pandoc's tree carries no positions, so no placeholder
  stands where such content was lost; whether the document should show it is
  open (#546). Each line of this account, a row's message, ends with the word `noted`
  (`pandoc-import:noted`, `pandoc-export:noted`): the sentence says what happened, so the
  word need only be true of every such line (ruled 2026-12-14; before, `dropped`, which a
  line that something was kept made untrue). Pandoc's own warnings, and the lines the
  export says of a file it cannot read, keep rule names of their own.
- **Content genuinely lost in the reading flow leaves a loss mark** at the loss
  point: `<lost what=… | words>`, a tag of the vocabulary
  (`packages/ehtml/elements/lost.md`), rendered in the `??…??` marker family
  (`??import: what — words (source line N)??`, error-styled). Its `what` names
  what was lost and its content says why, in the row's words. Because it is a real
  tag, the `.emd` an import writes keeps it where it stood, it reads back as
  itself, and it does not end a tag it stands inside; at block position it is a
  line holding only the mark, so a paragraph, as for any tag that sits in a line.
  The author sees it on opening the file and deletes it once the loss is dealt
  with. It stands for raw content written for another format (a raw block or a
  raw inline), a node of a kind no row names (a block or an inline), a node that meets
  two rows the rule cannot tell apart ("A tie at run time"), and, from
  the JATS importer, an
  unresolvable or circular footnote body, an empty `table-wrap`, an unknown JATS
  block. Degrades that keep the content
  visible warn WITHOUT a placeholder: math falling back to literal code text, an
  unknown statement rendering as a `<theorem>`, an unknown xref keeping its link
  text, a graphic-less `fig` keeping its caption — the reader already sees the
  content; the warning says it arrived degraded.

An author auditing an import finds every loss point in the document AND in the
end-of-run summary; the recap script carries the account to the viewer's console.

## The disposition tables (#491)

Import and export do not aim at complete fidelity. They aim at a practical level of
function and an honest list of what does not translate. That list is data: **one
table per format**, JATS included, which states for every construct and each
direction what it becomes. The table is the one statement of what translates. No
other file states it: not the vocabulary files, not a converter's own lists, not a
hand-written page.

### The four dispositions

For each format and each direction, every construct has one of four dispositions:

1. **Maps** (`maps`). One construct here, one there.
2. **Maps with a choice** (`choice`). Several targets are reasonable, and the user
   decides (see "Choices" below).
3. **Degrades** (`degrades`). It comes through in a weaker form.
4. **Does not translate** (`none`). It is left out.

A degrade or a loss is reported to the user, on the stream and, where content is
lost in the reading flow, by a marker in the document (the "Import loss accounting"
section above). A setting or a piece of publishing metadata that is left out is
listed once per run, in one line that names it, not once per occurrence. Nothing is left out with
no report, so no row can say "never report". One kind of loss is said on the page "What
translates" and not in the run (ruled 2026-12-14): typesetting that the outside reader hands
over no trace of (a font, a size or a colour set by hand in Word), which the run would
otherwise say of nearly every file. Its row says so (`report: page`), and the guard holds that the
reader hands nothing over ("The guard").

A round trip is the composition of the two conversions: what running the export and
then the import gives. It is not decided separately, and it cannot be read off the two
rows' labels (an equation's number is not in the exported file and still comes back;
two steps that each work can fail together if the export writes a form the import does
not read). So what a row says of its round trip is produced, or checked, by running
both steps on its example. (Ariel, 2026-12-12.)

**A round trip** (export, then import, for a format that has both) **maps** when the
same construct comes back and the two documents render byte for byte the same. **A
round trip is judged by the construct that comes back, with what the author typed on
it, and by the page.** For a row whose `from` tests an attribute or a class, "the same
construct" is the same element, with that attribute or class, rendering the same: a
`<note type=editorial>` that comes back as a `<note>` is poorer, though the page never
showed the type, so its round trip degrades. An attribute that says only how the source
is written, not what the construct is, may stay behind: a `<table md>` comes back as a
`<table>` written in another form, and renders the same. Then the round trip still
maps, and the row's `note` says that the attribute does not come back. What the author
never typed, and the import computes again as the render does, is not lost by the
round trip: an equation's number is not in the exported file (the export degrades),
and the import numbers the equation again (the round trip maps). Both are said where
the guard, running the row, sees the same construct and the same page come back. The
round trip is promised only where the mapping is one to one. A many-to-one mapping
maps on export and degrades on the round trip: `<em>` and `<i>` both export as JATS
`<italic>`, and `<i>` comes back, a different element. Export reports nothing for it.

### What a row records

A row states what the two formats allow: what a converter that used every form both
of them have would do. It does not record what one converter does today. A loss is
in a row only where the other side has no form for it: no element and no attribute
with that meaning in its schema (for JATS, the JATS and BITS DTDs; on the Enscribe
side, the vocabulary). A hook that any element carries, such as JATS's
`specific-use`, is not a form for one of Enscribe's meanings. `limit` says whose the
loss is.

Where today's converter does otherwise (it leaves out something that has a form,
writes it as something else, or writes what the schema refuses), the guard fails on
the row, and the failure is listed in the guard's registry of known failures under
the issue that removes it ("The guard", below). So the table says what translates,
and the registry says what Enscribe does not do yet. A row is written so that the
difference fails a check: its `to` names the attribute the converter leaves out
(`author[corresponding=true]`), or its round trip maps where both formats have the
form, so that comparing the two renders shows the loss.

### Where the tables live, and who reads them

The tables are under `packages/ehtml/interchange/`, one YAML file per format
(`jats.yaml`; `pandoc.yaml`, the table of Pandoc's tree; `quarto.yaml`, which extends
it). The table states what the language has a home for in another format,
so it belongs to the language package. The `ehtml` generator compiles every file
into one module of its own, `packages/ehtml/src/interchange.js`, beside `data.js`,
under the same freshness check (`check-data-fresh`). The package exports it as
`@enscribejs/ehtml/interchange`. The browser entry does not import it: the browser
never reads the tables, and they grow with every format.

Three things read the tables:

- **the guard** (`packages/cli/test/interchange-rows.test.js`), which runs every row
  through its converter and holds the result to the row (below);
- **the generated page "What translates"** (`docs-source/interchange/`), which lists
  every row of every format. It groups a table's import rows by the part of the
  document their frame stands for (front matter, body, …); a frame the page has no
  part for makes the generator fail, naming the table and the frame, so that no row
  is left off the page in silence. Each format's section opens with the files
  `enscribe import` reads by its table, from the importer's map of them ("Which table
  reads a file"; a table that extends Pandoc's and reads no file makes the generator
  fail), and with a short table, "At a glance" (#646): one row for each construct both
  sides name, the rows a table inherits included, and four columns, what an import, an
  export and the round trip from Enscribe do, each the plain case's disposition with how
  many of the construct's cases do less, and the round trip from the other format. A
  round trip is the composition of the two conversions ("The four dispositions"), and
  the tables hold it only for the one that starts in Enscribe (an export row's
  `round-trip`); until import rows hold the other, its column says "not measured yet". Below
  it, each part's rows stand in a table for each disposition, in the legend's order, under a label
  that names it in plain words and in the legend's word (`notes/specs/documentation.md`, the page
  table);
- **the eHTML vocabulary pages**, which show each element's JATS target from its
  main export row.

The converters read them too, each when its own slice makes it read the table:
the JATS exporter (#496), the JATS importer (#513), the Pandoc importer
(`pandoc-mapper`, #187), the Pandoc exporter (`pandoc-export`, #536). Until then the
guard holds each converter to the table.

### A file

```yaml
format: jats                 # the file's name, once; the prefix of its config keys (jats-<key>)
name: JATS 1.3 and BITS 2.0  # how the page names it
extends: pandoc              # optional; see "extends" below
reader: markdown-smart                    # optional, with extends; see "reader" below
labels: { 'fig-': 'fig:', … }             # optional, with extends; see "labels" below
starred: true                             # optional, with extends; see "Selectors" below
statement-words: true                     # optional, with extends; see "Selectors" below
numbered-outputs: [ … ]                   # optional, with extends; see "The R Markdown table" below
output-packages: { … }                    # optional, with extends; see "The R Markdown table" below
text: [Str, Space, SoftBreak]             # optional, without extends: the kinds of the format's text, which need no row
frames:                      # where an example sits, per direction; {example} occurs once
  export: { body: "<meta type=article>\n<title | Probe>\n</meta>\n\n{example}\n", … }
  import: { body: "<?xml …?><article>…<body>\n{example}\n</body></article>\n", … }
choices:                     # each key declared once
  margin-notes:
    default: boxed-text
    options:                 # each option: what it does, and what it writes (a selector)
      boxed-text: { description: "…", writes: "boxed-text[content-type=marginnote]" }
      fn: { description: "…", writes: fn }
export-note: "…"            # optional, with export: one paragraph the page shows under the export
import-note: "…"            # optional, with import: one paragraph the page shows under the import
export: [ … ]                # rows keyed by the Enscribe construct
import: [ … ]                # rows keyed by the other format's shape
```

**`export-note`** says, once, what the export writes as typed and the format's own
tools decide, which no row can: a row is about a construct, and this is about the file
(LaTeX's: whether a character prints depends on the LaTeX engine and its font, #663).
"What translates" shows it under the format's export, before its rows. **`import-note`**
is the same for the import: what is so of the reading of a file, and of no one construct
(LaTeX's: the forms read before Pandoc, and that an author's own name for one is not
seen, "Restated forms").

**Two lists.** Export rows are keyed by the Enscribe construct (`from` is an
Enscribe selector, `to` the other format's). Import rows are keyed by the other
format's shape (`from` is its selector, `to` an Enscribe one): a JATS element, or a
node of Pandoc's tree, which is how Quarto, R Markdown, LaTeX and DOCX rows are all
keyed.

**A row:**

```yaml
- id: b-keyword                  # unique in the file
  from: b[type=keyword]          # what the row is about
  example: The keyword <b type=keyword | recursion> is fundamental.
  disposition: degrades
  to: bold                       # what it becomes
  message: The `type` of `<b>` is not written.
  back: b                        # export rows: what an import of the output gives back
  round-trip: degrades
```

| Field | Lists | Holds | Required |
|---|---|---|---|
| `id` | both | a name unique in its list | always |
| `from` | both | a selector: export, an Enscribe construct; import, a shape of the format | always |
| `variant` | both | words for a case the selector cannot say (what the element holds, where it sits, what it refers to) | when another row has the same `from` |
| `example` | both | the input, in the source format | always |
| `frame` | both | a key of `frames.<direction>` | no; `body` |
| `disposition` | both | `maps`, `choice`, `degrades`, `none` | always |
| `to` | both | a selector on the other side, or `text` (only its words are kept) | unless `none` |
| `choice` | both | a key of `choices` | exactly when `disposition` is `choice` |
| `message` | both | one sentence: what is lost, in the words a user will read, naming no issue (an issue the loss belongs to goes in the `note`) | when `degrades` or `none` |
| `report` | both | `each`, `summary` (once per run, in one line) or `page` (on "What translates" alone: "The four dispositions") | no; `each`; only with `none`; `page` only on an import row of a format with an outside reader |
| `macro` | import | one line Pandoc reads before the document, which marks a construct Pandoc's reader skips ("The macro file") | no; only in a file with a `reader` |
| `macro-for` | import | the file of the package or class whose command the row's `macro` line marks (`RJournal.sty`, `<name>.cls`): the line is given only to a document that uses it ("The macro file", condition 3) | no; only on a row with a `macro` |
| `limit` | both | whose limit the loss is: `format` (the other format has no form for it), `reader` (the outside reader or writer, Pandoc, does not hand it over; `note` names the upstream issue when one is known), `language` (Enscribe has no form for it) | no; only with `degrades` or `none` |
| `back` | export | a selector on the Enscribe side, or `text` | when the format has an import list and something comes back |
| `round-trip` | export | `maps`, `degrades`, `none` | when the format has an import list |
| `vocabulary` | export | why `from` names no vocabulary element, or the issue that adds one | exactly when `from` names none |
| `note` | both | anything a reader of the table should know | no |
| `word` | import | the word a reader knows a kind by, in the format's own language (`Conjecture`), where the format's tree holds no head that prints it | no; only on a row whose kind has no Enscribe element (`to: text`): the loader refuses it on a row that maps to an element, whose word is the engine's |

A field not in this list is refused, so no format grows a field of its own. A row with
a `word` names it in the line the run says for its kind (`statementOfNoKindLine`), and
"What translates" shows it in the row's own sentence: after the row's message, "It
comes in as a paragraph headed *word*, without a number." No column is added for it.

"Today's converter loses it" is not a `limit`. A loss that a converter could avoid
is an unkept promise (below), not a limit of anyone's format.

**The main row.** For each element named in a `from`, one row has no attribute
selectors and no `variant`: the main row. It is what a converter does when no more
specific row applies, and what the vocabulary page shows. A case that a selector
cannot express is its own row with the same `from`, a `variant`, and its own
example; a converter that reads the table names that row by its `id` where its code
decides the case.

### Selectors

A selector names a node and tests its attributes. It has six forms, on every side:

| Form | Tests | Example |
|---|---|---|
| `name` | the node's kind; it may carry a namespace prefix | `note`, `boxed-text`, `Div`, `mml:math` |
| `.class` | a class | `Div.callout-note` |
| `[attr]` | the attribute is present | `fig[alt]` |
| `[attr=value]` | it has this value | `note[position=margin]`, `fig[numbered=false]` |
| `[attr^=value]` | its value starts with this | `a[href^=#]` |
| `[attr>=number]` | the value is a whole number, and at least this | `Header[level>=4]` |

On the Enscribe side the attributes are an element's kwargs, its boolean flags
(`true` or `false`), its named positionals (`table[format=csv]`) and `id`; its
classes are its classes. On the JATS side they are XML attributes. On Pandoc's side
they are a node's id, classes and key-value attributes, and the fields the node
carries with no attribute syntax: `level` (`Header`), `type` (`Math`, `Quoted`),
`format` (`RawBlock`, `RawInline`), `start`, `style` and `delim` (`OrderedList`),
`mode` (`Cite`, when every item of the citation has the same one), and `target` and
`title` (`Link`, `Image`; a title that is empty is absent). A field wins over a
key-value attribute of the same name: `## Methods {level=5}` is seen with `level` 2.
A table whose reader gives a starred environment's block the environment's name as its
class (Pandoc's LaTeX reader: `remark*`) declares it, `starred: true` (the LaTeX table),
as a table declares its `labels`. Read by such a table, a class that ends in `*` is seen
without it, with the attribute `starred` (`true`); from any other reader a class ending
in `*` stays as it is. A selector names no class with a `*` in it, which would read as a
wildcard. So `Div.remark` meets a starred `remark` too, and `starred` says it is one:
the attribute is a fact, and each row gives it its meaning (`numbered=false`).
A table whose reader gives a theorem-like environment's block the environment's name as its
class, and prints at its head the word the author's `\newtheorem` line gives it, declares
it, `statement-words: true` (the LaTeX table; Pandoc's LaTeX reader prints the word and a
number in bold). Read by such a table, a block of one class that is no statement of
Enscribe's (seen without its star) is seen with a statement's name as its class where the
source declares that environment with that statement's word (the engine's statement words:
`Theorem`, `Lemma`, `Corollary`, `Proposition`, `Definition`, `Example`, `Remark`), and with
`starred` where its `\newtheorem` line is starred, as LaTeX numbers no such statement:
`\newtheorem{thm}[prop]{Theorem}` gives a block of class `thm`, seen as `Div.theorem`, so
the statement's rows read it as they read an environment of that name (#905). The view reads
the declaration, not the head: a box an author opens with `\textbf{Example.}` is the box it
is. The source's lines are those of the main file and the files it reads in ("The LaTeX
table"); an environment declared in a package of the author's own (`\usepackage{mymacros}`),
which the importer does not read, is not seen so (#922). A block of a statement's own name is seen
by its name, whatever it prints: a proof's title takes the place of its word (amsthm prints
"*Of the claim.*"), and an author may print a word of another language under Enscribe's
names. Only Enscribe's English words are read (reply 29-67). Such a block is seen with
`starred` where the source's `\newtheorem*` line declares its name (`\newtheorem*{remark}{Remark}`),
as LaTeX numbers no such statement: Pandoc gives it the tree of an environment with no star
(measured, Pandoc 3.10), so only its line says it, and the statement's rows read it as they
read `\begin{remark*}` (reply 29-70). A name declared twice keeps its first line, as LaTeX
refuses the second: the main file's lines first, then those of each file it reads in. A
statement declared otherwise than by `\newtheorem` (Springer's `\spnewtheorem*`, thmtools'
`\declaretheorem[numbered=no]`, ntheorem's `nonumberplain` style) is not read so, and keeps
the number Pandoc prints. So the rows that know a kind by
its environment's name stay, and the word is a second way to see a kind, not the only one.
An entry of the document's metadata is a node named `Meta` whose attribute `key` is
the entry's key (`Meta[key=title]`), and whose value, where it is one word or one
line, is the attribute of the entry's own name (`Meta[key=biblio-style][biblio-style=apa]`),
as the importer reads an entry's value; the document itself is a node named `Pandoc`
(the name of the type of the whole tree), with no attributes: a row keyed by it says
what every document of a format sets ("The Quarto table"), and an export row names it
for a construct that is the document (`article`). An entry of Pandoc's log ("The call
to Pandoc") is a node named by its type, as the log names it (`SkippedContent`,
`CouldNotLoadIncludeFile`, `MacroAlreadyDefined`); a `SkippedContent` that holds a
command alone (`\maketitle`, and nothing after it: Pandoc logs an unknown command with
the brace groups that follow it) has one attribute, `command`, that command. One that
holds more has none, so a row keyed by a command never takes words of the author's
with it. A `SkippedContent` also has `contents`, the whole of what it holds, trimmed: a row
keyed by it matches one exact line (`\setcounter{secnumdepth}{-\maxdimen}`, Pandoc's
template's). A `MacroAlreadyDefined` has `command` too, the command it names. A comment of a
source, which Pandoc's reader drops before its tree and the importer counts, is a node
named `Comment`, the words of a `\footnotetext` Pandoc drops, which the importer finds by
Pandoc's own count, a node named `NoteWordsDropped`, and each `\newtheorem` line whose series
is not Enscribe's, which the importer reads from the source, a node named `StatementCounters`
(its `contents` the line as written; "The LaTeX table"). What Pandoc's reader of Word files leaves out and does not
log is an entry beside its log, of a type of Enscribe's own (`ReviewMarkup`, `LinkedPicture`,
`UnreadDrawing`, `LostParagraph`, `RunningWords`, `UnreadCitation`: "The Word table"). Like an entry of the metadata, each stands outside
the reading flow; they are mapped after it. The importer exports the one function that gives
this view of a node (`pandocView`), and the guard imports it, so it is stated once. A value is written bare, or in double quotes when it holds a space or
`]`. No value holds a double quote: a quoted value ends at the next one, and no row
needs one.

The sixth form is for a field that is a number, where a rule holds from one value on:
a heading below the third level is one fact, so it is one row, `Header[level>=4]`,
whatever depth a reader goes to. Its value is a whole number (`0`, `1`, `2`, …), and a
node whose value is not one does not match it. There is no other comparison: no `<=`,
`>`, `<` and no range.

A `to`, a `back` and an option's `writes` say what is written. A class and
`[attr=value]` set a value; a presence test (`fig[width]`) takes the node's own; and
`[attr^=value]` says how the value written begins, which the guard checks (an internal
link's `#`, `a[href^=#]`). `[attr>=number]` says nothing a written value needs, and
check 1 refuses it there.

A selector does not test what a node holds or where it sits. Those cases are
variants.

The selector is not Enscribe's own tag-opener syntax (`<note #id .class
position=margin>`), although that also writes an element with classes and
attributes, for three reasons. The tag opener has no prefix test (`a[href^=#]`
says that an internal link's address begins with `#`) and no presence test: a bare word in the
opener is a positional or a flag. And it would give foreign names Enscribe's
meaning: `Div.callout-note` and `boxed-text[content-type=marginnote]` are not
Enscribe tags, and a JATS attribute such as `xlink:href` is not a kwarg.

The parser is the language package's own, in its generator. The package has no
runtime dependency, and a general CSS parser accepts far more than these six forms,
all of which would have to be refused. Selectors are parsed when the table is
compiled. The compiled module holds each one both as written and parsed, so nothing
parses a selector at runtime. It also exports what the forms test, once: whether a
node meets a parsed selector (`meetsSelector`), and whether two selectors exclude each
other ("How rows combine on one node"; `excludeEachOther`). Every converter that reads
a table, and the guard, use these two, so a node is tested the same way everywhere.

### How rows combine on one node

A converter that reads a table finds, for each node, every row the node meets: a row
whose `from` matches the node, and, for a row with a `variant`, whose case holds. The
case is decided in the converter's code, which names the row by its `id` there, and
holds no case that names no row. From the rows a node meets, it *takes* some:

- **An element and its aliases** (one vocabulary entry under several names: `fig` and
  `figure`) are one kind. Each name has its main row, every main row decides, and a node
  takes the main row of the name it is written under; the element's other rows meet it
  under any of its names.
- **Rank.** A row with a `variant` ranks above every row without one. Between two rows
  that both have a variant, or both have none, the one whose `from` tests more classes
  and attributes (each `.class` and each `[…]` counts one) ranks higher.
- **Adding and deciding.** A row *adds* when its `to` names the element its *base*
  names, with every test of a value (`[attr=value]`, `.class`) of the base's `to`, and
  perhaps more (`section[numbered=false]` against `section`). A row's base is its
  kind's main row, except that a row with a case whose own `from` has a row with no
  case, and that row decides, has that row as its base: `math-display-alone` (a display
  alone in its paragraph) is compared with `math-display` (`Math[type=DisplayMath]`, a
  display), not with `Math`'s main row (inline mathematics), so a display's other rows
  (its environment, its label, its numbering) add to it and combine. A presence test
  (`code[language]`, `fig[width]`) is not compared: it says that the value is the
  node's, where the node has one. Every other row *decides*: it names another element,
  or another value, or `text`, or nothing (a `none` row). The main row decides.
- **The node takes** the deciding rows of highest rank it meets, and every adding row
  it meets. When it meets several deciding rows of that rank, it takes all of them: the
  loader lets two such rows stand together only when they *agree*, that is, when they do
  not decide differently (the tie check below: the same element, the same values, both
  `text` or both nothing, and the same disposition). A deciding row it meets but that is
  outranked is not taken: neither its element nor its report applies, nor what it takes
  in. So a main row is taken only when no more specific deciding row is met, as "The main
  row" says; and the `Block`, `Inline` and `Meta` defaults of Pandoc's tree only for a
  node no row of its own takes. Which rows a node takes is a set, read from the rows
  alone: it never depends on their order (#645 was a warning lost to the order).
- **The deciding rows it takes all apply.** They agree, so the element is the one any of
  them decides. Its attributes are read from every one of their `to` selectors (a
  presence test in one of them is read from the node as in any other), with those of the
  adding rows below. Every one of them that `degrades` or does not translate is reported,
  and every one that takes something in takes it in ("What a row takes in").
- **The element** is the one the deciding rows it takes decide. Each adding row it
  takes adds its tests to that element when the element takes them: when it is the
  element the adding row names, or when the vocabulary gives it every attribute the
  adding row tests. A test with a value sets that value; a presence test takes the value
  from the node, as the converter reads that kind. Otherwise the adding row adds
  nothing. So a level-2 heading that becomes a `<sub-section>` takes `numbered=false`,
  since the vocabulary gives `sub-section` the flag; a heading that becomes a paragraph
  takes none, since `p` has no such attribute. A node's id is the id of the element it
  becomes, whatever row decides, when the vocabulary gives that element an id: a
  paragraph that keeps one is the `<p>` tag. The id of a node that becomes `text` is
  lost, and its row says so.
- **Every `degrades` and `none` row the node takes is reported**, by its `report`; two
  rows of one node that say the same line say it once.
- **A tie fails when the converter loads the table.** Two deciding rows decide
  differently when they decide another element, another value, `text` or nothing, or
  give another disposition. Two deciding rows of one kind with the same rank that decide
  differently, or two adding rows that set one attribute to different values, are
  refused, naming both rows, unless their `from` selectors exclude each other: both test
  one attribute with `=` for different values (`Header[level=2]`, `Header[level=3]`), or
  one tests it with `>=` and the other with `=` for a value that is not a whole number of
  at least that one (`Header[level>=4]`, `Header[level=3]`). A `>=` test does not exclude
  an `=` test at or above its number (`Header[level=5]`), nor another `>=` test. Two
  "starts with" tests (`^=`) of one attribute exclude each other when neither value starts
  with the other (`Div[id^=thm-]`, `Div[id^=lem-]`), and a `^=` test excludes an `=` test
  whose value does not start with its own (`Div[id^=thm-]`, `Div[id=refs]`): computed from
  the two values, a fact about strings (ruled 2026-12-13, reply 29-11); where one value
  starts with the other (`[id^=thm-]`, `[id^=thm-x]`), the two still tie. A
  case cannot be shown to exclude another, so two variants of one kind that decide
  differently must have `from` selectors that exclude each other, whatever their ranks.
  Classes cannot be shown to exclude each other, since a node can carry both, nor can a
  class and an attribute, or two attributes. Two deciding rows with no case whose `from`
  each makes one test and nothing else (one class, or one attribute), not of the same
  class or attribute (`Div.theorem` and `Div.lemma`; `Div.theorem` and `Div[id=refs]`),
  still do not tie at load: a reader that gives such a block one class (Pandoc's LaTeX
  reader gives a theorem's block the name of its environment) makes no node that meets
  both, and a block that both a class and its id mark is the author's to correct. Two
  tests of one attribute are judged here, as above.
- **A tie at run time.** A node that does meet both such tests meets two rows of one
  rank that disagree. It takes neither: its kind's main row maps it, and a loss mark at
  its place and a line in the run say what happened in the document, for an author:
  the block is marked as both of two kinds (its two marks, named as written: a class
  by its name, an id as `#id`, a prefix of an id as `#thm-…`), Enscribe cannot
  tell which it is, and it is imported as plain content. The two rows' ids follow in
  brackets, for whoever debugs; the export's line says the same of what it writes. No
  other pair of rows is left to run time,
  so which rows a node takes never depends on the order of the rows: two deciding rows
  of one rank that it can meet together agree, and are taken together, or are told
  apart at run time, or are refused here; and two rows decided together (below) are
  never met together.
- **Cases decided together.** Two rows of one kind whose cases decide differently, and
  whose `from` selectors do not exclude each other, tie. Where the two cases cannot both
  hold, the converter may name the rows together in one *decider* instead: a function
  in its code, named by the ids of the rows it decides between
  (`meta-references-works meta-references-markup`), that says for a node which one of them
  holds, or none. It is those rows' case: a row a decider names has no case of its own
  (its test was moved into the decider, not copied), and a node meets at most one of
  them, the one the decider names, where that row's `from` matches the node. So rows
  decided together never tie, at load or at run time, and every other pair of rows is
  held to the rule above. The table still says everything about each row: each keeps
  its `variant`, its case in words, which "What translates" shows; the decider says
  only which case holds. The converter holds its deciders to the tables it loads: a
  table is given every decider that names a row of its own, and it refuses to load,
  naming the decider, one that names a row the table does not have (so every table
  that holds one of a decider's rows holds them all), rows of two kinds, a row with no
  `variant`, a row that also has a case of its own, or fewer than two rows; and a row
  that two deciders name. A decider that answers anything but
  one of its rows' ids, or none, is an error that names it: the node takes none of the
  decider's rows, its other rows map it (its kind's main row, where no other deciding
  row is met), and a loss mark at its place and a line in the run name the decider,
  its answer and its rows; a node that also meets a tie at run time is marked for both.
  It never takes one of them quietly. The table of Pandoc's
  tree has one decider for the works a document holds (`meta-references-works` with
  `meta-references-markup`), and one for `\appendix` ("The table of Pandoc's tree"):
  `header-nested` with `header-appendix`, the heading marked as an appendix
  (`header-appendix-marked`) and the rows of the headings under an appendix (`header-appendix-2`,
  `-3`, `-4`, `-deep`).
- **What a row takes in.** The element a row decides is built from some of what its
  node holds, and holds the rest as its children. What it is built from takes no row of
  its own, and what it loses there is the row's: a figure's image, a table's cells and
  caption, a citation's items, the content of a `none` row's node, an image a link holds
  when the link takes `link-image`. What it holds as children (a paragraph's inlines, a
  section's title, a list item's blocks, a figure's caption, the line a table's cell
  holds: "The table of Pandoc's tree") takes rows of its own. A node that
  takes a row to `text` makes no element: its content stands in its place, and it wraps
  nothing. A row whose case is that its node stands alone in a paragraph or a tight block
  (`math-display-alone`, `image-alone`) takes in that paragraph, which takes no row, and
  the node stands in its place; "alone" is read on the paragraph as its nodes stand once
  mapped, so a span round the node does not count. A row whose case is that a label is
  written as words after its node, where Pandoc leaves it as text (Quarto's
  `math-display-label`: `{#eq-x}` after display mathematics, with only space between),
  takes in that label and the space before it: they take no row, are not words of the
  paragraph, and do not count against "alone"; the label is the node's id. A row takes
  in what it takes in only when the node takes it. A paragraph that
  would hold nothing is not made, as the parser makes none. Which parts of a kind a
  builder takes in is stated once, beside the builder, in the converter.

So the order is computed from the rows alone. A level-2 heading written
`## Methods {.unnumbered key="value"}` meets four rows of the table of Pandoc's tree:
`header` (the main row; it decides `section`), `header-2` (it decides `sub-section`,
and ranks higher), `header-unnumbered` (it adds `numbered=false`) and
`header-attributes` (a variant whose `to` is the main row's: it adds nothing, and it
degrades). It takes the last three. The heading becomes a `<sub-section>` with
`numbered=false`, and the lost attribute is reported once; `header`, outranked, is
neither applied nor reported.

### Choices

A choice has one key, declared once per format under `choices`, with its options
and its default. Each option has a `description`, one sentence, and `writes`: a
selector on the other side naming an element that the option writes and the default
does not (for the default, one that no other option writes). Rows with
`disposition: choice` name the key. The guard holds the default: in the output of
every row that names the choice, the default's `writes` is there and no other
option's is.

A choice whose options no selector can tell apart is not declared. Two options may
differ only in the words written (the word "Untitled", or the first heading's words,
as an article's title) or in which entries are written (the cited ones, or the whole
library); a selector does not test words. Such a construct's rows are `maps`, with
the other options in `note`, until the slice that builds the flags can hold the
choice by running each option.

The value used comes from three places, in this order:

1. a command-line flag, generated from the table (`--margin-notes=fn`);
2. a pin in the document's `<config>`, `<format>-<key>` (`<config jats-margin-notes=fn />`);
   the family `<format>-*` is admitted as `xref-prefix-*` is, and a key in it that no
   table declares is rejected;
3. for a choice that follows a setting of the document (`follows`, the setting's
   name), the option whose `for` lists the setting's value in the document, or, where
   the document sets none or the render does not accept the one it sets (the render
   says so, and takes its default), the render's value;
4. the table's default.

A choice that follows a setting holds what the format makes of the author's own
choice (LaTeX's `citation-style`: the document's citation style as biblatex's style).
Each of its options lists the values it is for; the default is the option for the
render's default value. A value no option is for is said once a run, in the choice's
`message`, and the option `unmatched` names is written. The page shows such a choice
as its options and the values each is for, each of them in use.

An import writes every choice that was not the default into the `<config>` of the
`.emd` it produces, so the file says how it was made, and a later export reverses the
same choice.

The flags and the `<config>` family are built in one later slice (`quarto-choices`).
Until then only the default can be used. The page shows each choice as what Enscribe
writes today, and lists its other options under a heading that says they cannot be
selected yet.

### `extends`

A format that Pandoc reads (Quarto, R Markdown, LaTeX, DOCX) names the table it builds
on with `extends`: the table of Pandoc's tree (`extends: pandoc`), or a table that
itself builds on it, where the format is read by another's conventions and adds its
own (R Markdown's table extends Quarto's: an `.Rmd` is read as Quarto reads it, with
bookdown's forms on top; "The R Markdown table"). It holds only its own rows: the
conventions it lays on the tree, and its choices. A rule about Pandoc's tree is then
written once, and a convention of Quarto's once. The rules:

- the file it names must exist; following `extends` from file to file ends at a file
  that extends none, and meets no file twice;
- a row of the extending file overrides the row with the same `from` and `variant` of
  the file it extends, or of a file that one extends, and so on; every other row they
  hold applies as it is;
- a file inherits the rows of a list (`export`, `import`) only when it has that list,
  even an empty one: a format Enscribe reads and does not write (R Markdown) has no
  export list, and inherits no export row; a file without a list passes the rows of
  that list from further up the chain on to a file that extends it and has the list.
  It inherits a choice only with a row that names it, so R Markdown inherits none of
  Quarto's export choices;
- a choice key is declared in one file of the chain, never two;
- a row's example sits in a frame of its own file: a row inherited from the extended
  file keeps that file's frames, and the compiled row names the file it comes from;
- `limit: reader` is allowed only in a file that extends another or is extended:
  a format with a direct converter (JATS) has no outside reader;
- `reader`, `labels`, `starred`, `statement-words`, `numbered-outputs` and `output-packages` are a file's own: only a file
  that extends another has them, and none is inherited, from the file it extends or
  any further: a file that reads as another does names its reader again. `labels` is a
  map ("`labels`"), the word `target`, or a list of the two in that order, the map named
  by its table (`[quarto, target]`); `starred` and `statement-words` are `true` ("Selectors").
- `text`, the kinds of a format's text, is the base file's: it is inherited along the
  chain, since a format read through Pandoc's tree has Pandoc's text ("The table of
  Pandoc's tree").

The converter loads the extending file's rows with those it inherits along the chain,
and decides the cases of all of them: a case is named by a row of a table it loads, and every row with a
`variant` in a table it loads has its case ("How rows combine on one node"). The guard
runs an extending file's own rows, each example in a frame of that file and read with
its `reader`; a row it inherits is run in the file it comes from. The page lists an
extending file's own rows, with its reader and its labels, under the format's name,
after the file it extends.

### `reader`

`reader` names the Pandoc reader that reads the format, with its extensions, as Pandoc
takes it after `-f`. It reads the format's files, and the examples of the file's own
rows in every frame that is read as Markdown ("The table of Pandoc's tree"). Without it,
the format is read as the table it extends reads (Pandoc's Markdown for an example, the
extension's reader for a file: `markdown` for a `.qmd`). The Quarto table reads with
`quarto.lua-smart`: Enscribe's Quarto reader ("The Quarto reader"), which is Pandoc's
Markdown reader after a pre-pass for cells and shortcodes, given the extensions of
`markdown-smart` (ruled on #187, 2026-12-10): Pandoc does not turn quotation marks and
dashes into its own nodes, which Enscribe's typography sets on the page as Quarto's
does. It keeps the ids Pandoc gives headings the author wrote none for (the
`auto_identifiers` extension, which Quarto's own reading keeps): an author links to
them, by address (`[the methods](#methods)`) or by Pandoc's short form (`[Methods]`),
whose address Pandoc fills from the id, so a reader without them would leave such a
link pointing nowhere, and the short form with no address at all. (The 2026-12-10
ruling also turned the extension off; the review of this slice's part 2 found the
links it breaks, 2026-12-12.)

### The macro file

Pandoc's LaTeX reader skips some commands before its tree, and with them where they
stood: after `\appendix`, the sections would come through as ordinary sections. A file
of macro definitions that Pandoc reads before the document marks such a construct:
Pandoc expands each definition as it expands an author's own, and the mark reaches the
tree, where a row reads it. Ruled on #188 (Q2, 2026-12-11), on five conditions:

1. **It rewrites nothing in the author's file.** It is a second input, read first,
   through the same door as an author's own macro file. Nothing is written into the
   author's folder.
2. **Each line belongs to one row, and lives beside it, as data.** A row's `macro`
   holds one line: the definition of one command, whose body is one group that sets a
   reserved mark, a label (`\renewcommand{\appendix}{{}\label{enscribe:appendix}}`) or
   an anchor that carries text (`\hypertarget{enscribe:printbibliography}{#1}`). A
   package's command that links its words (condition 3) holds its mark inside the link
   the package's own definition makes, written as the package writes it
   (`\href{https://CRAN.R-project.org/package=#1}{\hypertarget{enscribe:rjournal-CRANpkg}{#1}}`,
   as `RJournal.sty` defines `\CRANpkg`): Pandoc reads the link as it reads an author's,
   and the row says what the words inside it are. A command whose words the package sets
   as typed, with LaTeX's ligatures off (`RJournal.sty`'s `\code`, `\samp`, `\kbd`), holds
   them in `\texttt` inside its mark (`{}\hypertarget{enscribe:rjournal-code}{\texttt{#1}}`),
   so that Pandoc reads them as typed: `--` two hyphens, not a dash (measured, Pandoc
   3.10: without it, `\code{R CMD check --as-cran}` gave "–as-cran"). The row's
   `from` is the span Pandoc gives that mark (`Span[id=enscribe:appendix]`). The body
   begins with an empty group because Pandoc's reader looks ahead after a heading for
   a `\label`, expanding macros as it goes: a mark that began with `\label` would become
   the id of a heading written just before the command (measured, Pandoc 3.10). The
   table's lines, in the order of its rows, are the file. A line no row holds cannot be
   written (check 14).
3. **A class's or a package's lines are given only when the document uses that class
   or package** (ruled 2026-12-23, reply 72, #908). A row says which in its field
   `macro-for`, the file LaTeX loads for it: `RJournal.sty` for a package, `<name>.cls`
   for a class. A line with no `macro-for` is given to every document the table reads. A LaTeX file uses each package it loads
   (`\usepackage{RJournal}`, or among others in one `\usepackage`, with options or
   not) and the class it is (`\documentclass{…}`), in the main file or a file it reads
   in, as the importer's reading of the source finds them (`latex-source.js`), a comment
   among the names in the braces left out, `\RequirePackage` counted with `\usepackage`
   (a package a local `.sty` of the author's loads is not followed). An R Markdown file
   uses the packages of the formats its `output:` names, by the R Markdown table's
   `output-packages` ("The R Markdown table"), and those its header loads
   (`header-includes`): its LaTeX pieces are read with those lines ("LaTeX written in
   Markdown"). In a document that uses neither, a command
   of the same name is the author's own or another package's, and is read as any command
   Pandoc does not know: left out, and said ("What the reader leaves out"). Where a
   package's or a class's lines are given, the call gives Pandoc an empty file of its
   name (`RJournal.sty`) first, in a folder of its own on `TEXINPUTS`, as for the files
   restated ("Restated forms"): Pandoc reads that in place of the author's copy beside
   the paper, as the R Journal's template keeps it, and the macro file's lines are the
   package. Beside the macro file, it is the second thing the import gives Pandoc, and
   only where the document uses a package or a class whose lines the table has
   (reply 77). Measured with Pandoc 3.10: reading the style's own file after the lines, its
   `\let\pkg=\strong` made `\pkg` the bold of importance, and the run said each of its
   definitions as the author's, not used. Each line
   still only sets a mark (condition 2), so nothing repairs an author's macro
   (condition 5). The model is LaTeXML's: a binding of its own for each package, used
   only where the document loads the package, which "avoids processing style files when
   a binding is unavailable"
   (<https://math.nist.gov/~BMiller/LaTeXML/manual/customization/latexml/packages.html>).
   The first such lines are `RJournal.sty`'s ("The LaTeX table", "A package's commands
   that print words"); the margin notes of tufte's classes (L2) would be a class's.
4. **Every case where the profile's definition wins over an author's own is reported,
   with its line.** Pandoc keeps the first definition of a command. So an author's
   `\newcommand` of a command the file defines is not used, and Pandoc logs that
   (`MacroAlreadyDefined`). A row of the table says it in an author's words ("The
   LaTeX table"). An author's `\renewcommand` wins over the profile's: the construct is
   then the author's own, and is read as the author defined it.
5. **It marks constructs Pandoc skips. It never repairs, simplifies or replaces an
   author's macro.** A document Pandoc cannot read is the author's to fix, with a macro
   file of their own (`--macros`, L2). A form of LaTeX's that Pandoc misreads is restated in
   the source ("Restated forms"), not here.

**One exception: a command of Pandoc's own template** (ruled 2026-12-13, #661). Pandoc's
reader reads `\pandocbounded{…}` correctly when the file holds no definition of it
(Pandoc's own test, `11140`), but a complete document Pandoc's LaTeX writer made holds
the template's definition, which the reader expands in place of its own reading, and the
picture is lost (measured, Pandoc 3.10). So a line may stand for a command that Pandoc's
LaTeX writer defines in the preamble of every complete document it writes, where Pandoc's
reader, measured, loses content by expanding that definition: the line reads the command
as its argument (`\newcommand{\pandocbounded}[1]{#1}`). It repairs no author's macro: it
lets Pandoc's reader keep its own reading of a command Pandoc's writer wrote, and the
command is typesetting only (it bounds a picture to the page, which Enscribe does not
keep). The rules of such a line:
- **Its row.** It lives beside one row, keyed by the log's entry for that command
  (`MacroAlreadyDefined[command=\pandocbounded]`), whose note names the command, the
  Pandoc version it was measured with and the upstream report (#654). The row says
  nothing in the run: nothing an author wrote goes unused, and nothing is lost. Every
  other `MacroAlreadyDefined` entry keeps its line.
- **Only what is measured.** A line only for a command of the template that the export's
  body uses in the stored round trips and whose reading loses content; none in case.
- **Never for anything else**: not for an author's macro, and for a package's only as
  condition 3 gives it; conditions 2 and 5 stand for every line. A second line of this
  kind needs a yes on #188.
- **How it leaves.** When Pandoc's reader reads the command in a complete document, the
  line and its row are deleted; the row's note says so.

The call writes the lines to a file of its own, in a new temporary folder, and gives it
to Pandoc before the document ("The call to Pandoc"): the lines given to that document
(condition 3). Pandoc names each file by the
path it opened, so every entry of its log still names the author's file and line. A
stored tree records the hash of the lines it was read with, and one read with other
lines is stale ("A reader the importer ships").

### `labels`

A format whose ids carry their kind in a prefix of their own states the pairs once, as
a map from the format's prefix to Enscribe's. Quarto writes `fig-river` where Enscribe
writes `fig:river`:

```yaml
labels:
  'fig-': 'fig:'
  'tbl-': 'tab:'
  'eq-': 'eqn:'
  'sec-': 'sec:'
```

It is the one statement of the renaming, and it reads both ways. Reading the format,
an id that begins with one of the format's prefixes is written with Enscribe's in its
place and the rest kept (`tbl-otters` becomes `tab:otters`); writing the format, an id
that begins with one of Enscribe's prefixes is written with the format's
(`tab:otters` becomes `tbl-otters`). Only the prefix is renamed, whatever element
carries the id: an `<appendix>` whose id is `sec:x` is reached by `<xref @sec:x>`, which
prints "Section A", as Quarto's PDF prints a reference to an appendix. The renaming holds for every id a converter
writes, every reference's target and the address of every link to an id (`#sec-x`), so
that a reference and a link still reach their target. An id that begins with no prefix
of the map is written as it stands, both ways. Reading, the renaming is made once the
whole document is mapped, by the one step `labels: target` takes (below), with the map
as its rule. So an id the map renames onto an id another element already has (Quarto's
`fig-a` beside a heading the author gave `fig:a`) is said in the same words, and the
second keeps its whole label after its element's prefix (`fig:fig-a`), as there (#638).
Every reference to each label and every link to it follow the id its element ends with,
in a table's cell too (a cell is written as text once the renaming is made); one to a
label no element carries is renamed by the map. A label two elements carry is said for
the second; a reference to it follows the last, as the engine resolves an id given
twice. An element with no prefix of its own keeps the renamed id with a number after it
(`fig:a-2`), so that a reference can still reach it. Which citations are references is a
row of the format's table, whose case reads this map ("The Quarto table").

So that each direction undoes the other, the format's prefixes are different from one
another; no prefix begins with another prefix of the same side; and each of Enscribe's
prefixes ends with `:`, the form of an Enscribe label (check 13). Two of the format's
prefixes may give one of Enscribe's where Enscribe has one kind for two of the format's
(Quarto's listing is a figure, `lst-` and `fig-` both `fig:`; its five callouts are boxes,
each `box:`; ruled 2026-12-17, #820): reading, each is renamed to it; writing, Enscribe's
prefix is written as the last of them the map lists (`fig:` as `fig-`, `box:` as `nte-`), as
the export has always read the map.
So Enscribe's ids read back as themselves, and a label of the format's second kind reads
back as the first's (`lst-a` as `fig-a`), its reference with it. The guard holds each of Enscribe's prefixes to the
prefixes an `<xref>` knows (`xref.md`), since the compiler does not read the engine.

A format's prefix may map to nothing (`'cnj-': ~`): a kind the format names and Enscribe
has no element for. A key with that prefix is a reference whose id is written as it
stands, and the prefix maps nothing back. Such a kind's block keeps no label, so the
reference shows Enscribe's missing-target mark, as LaTeX's does for a label no element
carries.

**`labels: target`.** A format whose labels say nothing of their kind (LaTeX's
`\label{newton}`, `\label{eq:newton}`, `\label{thm1}`) names no map, but the word
`target`: each label is renamed by the element it names. Its new id is that element's
prefix (`id_prefix` in the element's entry, the one statement of which prefix an
element's id takes, `packages/ehtml/SPEC.md`), a colon, and the label after its own
first colon, or the whole label when it has none, each character an Enscribe id cannot
hold (whitespace, `< > | " ' [ ] ,`) written `-` and said: `eq:newton` on a display is
`eqn:newton`, `thm1` on a theorem is `thm:thm1`, `fig:river` on a figure stays
`fig:river`. Every reference to the label and every link to it (`#eq:newton`) follow.
The renaming is made once the whole document is mapped, since a reference may stand
before its target. A label that names no element of the document (an `\item`'s, or a
label written nowhere) is left as it stands, so a reference to it is Enscribe's
missing-target mark. Two labels that would become one id are reported, and the second
keeps its whole label after the prefix (`eqn:eqn:one` beside `eqn:one`), with a number
after it when that id is given too (`eqn:q:x-2`); the report names the id given. It is not one
to one, and need not be: writing the format, Enscribe's ids are written as labels as
they stand, and an id that carries its element's own prefix reads back as itself. One
with another prefix (`#eq:sum` on a display, whose prefix is `eqn:`) reads back renamed
(`eqn:sum`), and a reference to it follows.

**A map, then `target`.** A format whose files carry two kinds of label names both, as a
list in that order: the table whose map it reads, then `target`. The R Markdown table says
`labels: [quarto, target]` (ruled 2026-12-22, #838): a label that begins with one of
Quarto's prefixes is read as Quarto reads it, and every other label is renamed by the
element it names, as bookdown's are. The first rule that names a label renames it. The map
is the named table's own, so its prefixes are written once, and the named table is one the
file extends. Which citations are references is the map's, as in the named table: a key
with one of its prefixes is a reference. An element may carry a label of each kind (a
chunk that both rows read; "The R Markdown table"): its id is the one the map gives, and a
reference to the other reaches it too, as a reference to a display's other labels does.

### Numbering on import

Enscribe numbers an element of a counted kind by one rule (`interpreter.md` §3.7,
ruled 2026-12-17 on #836): its own flag, then the document's setting for its kind,
then its label. Each format numbers by a convention of its own, so an import states the
source's numbering in Enscribe's terms, and no import loses a number its source shows,
nor adds one it does not, but one: a display whose TeX holds a `\label`, in a Markdown,
Quarto or R Markdown file, is numbered by it, though the format's own output may number
nothing there (ruled 2026-12-17 on #822: the author means to refer to it; "The table of
Pandoc's tree"):

- **LaTeX** numbers by environment and by caption: every `equation` and its kin, every
  figure and table with a `\caption`, every theorem-like environment that is not starred.
  The import says so with **one line for the document** (ruled 2026-12-17): the row keyed
  by the document sets `number-equations`, `number-figures`, `number-tables`,
  `number-theorems`, `number-definitions` and `number-examples` in its `<config>`, so an
  element the author adds later is numbered as it would have been in the LaTeX paper.
  What LaTeX leaves without a number carries `-numbered`: a display with no environment
  or a starred one, a row ending `\nonumber`, a starred statement, and a figure or a
  table with no `\caption`. A remark, which has no setting, carries `+numbered` where
  LaTeX numbers it. A proof LaTeX never numbers, and it never has a label of its own: a
  `\label` inside it stands at a point in its text, as Pandoc reads it, so the rule leaves
  it unnumbered ("The LaTeX table").
- **Quarto** numbers only what is labelled, which is the rule itself: the import writes
  no numbering setting. A proof or a remark Quarto does not number even with a label, in
  either form (`::: {#prf-x}`, or the class with any id, `::: {.proof #x}`, as bookdown
  writes `::: {.remark #my-remark}`): each prints "Proof.", so a labelled one carries
  `-numbered` ("The Quarto table"; R Markdown reads it through the same rows).
- **R Markdown** (bookdown) numbers a figure only when its chunk has a caption, labelled
  by the chunk's name, and an equation only when it has `(\#eq:…)`: labels both, so the
  rule gives bookdown's numbers (and numbers a display by a `\label` in its TeX, the one
  number added above), and the import writes no numbering setting. What an `.Rmd` writes
  in Quarto's forms is numbered as Quarto numbers it, by its label (#838), but for a chunk
  labelled `fig-…` with no caption, which stays a listing, as bookdown reads it (reply 60).
- **JATS** states an element's number in its `<label>` ("Figure 1", "(1)", "Table S1"). A
  label holds a number when one of its words is a number, and every word before it begins
  with a capital ("Extended Data Fig. 1"). A number is a word that holds a digit ("1",
  "S1", "A.1", "(2)"), a roman numeral or one letter in parentheses ("(i)", "(A)"), or,
  after another word, a lone capital or roman numeral ("Table A", "TABLE II"). A label of
  words only holds none: "Theorem.", as the JATS export writes a statement with no number,
  "Key points". Where a word that does not begin with a capital comes before the number
  ("Proof of Theorem 1"), the label is read as holding none: the number names something
  else, and an import that is unsure leaves an element unnumbered rather than print a
  number its source never printed. The import writes `+numbered` on an element with no id
  whose label holds a number, and `-numbered` on one with an id whose label holds none, or
  that has no label.
- **Word** writes a caption's number into the caption's own words, as a field it fills
  in ("Figure 1: A cup"); the import keeps the words, and a figure with no label has no
  number of Enscribe's, so the number shows once. Whether Word's number is read as the
  figure's own is #753's question.

### The table of Pandoc's tree

`pandoc.yaml` has an import list and an export list, as the JATS table has. Its
import rows are keyed by the kinds of node Pandoc returns (`Header`, `Cite`,
`RawBlock`, …) and by the entries of the document's metadata (`Meta[key=…]`); its
export rows by the Enscribe construct, and their `to` names a shape of Pandoc's tree.
Both hold for every format Pandoc reads and writes. It declares no choices: a choice
is a format's, in its own table.

An export row records what Pandoc's tree has a form for. A class on a `Div` or a
`Span` is a hook that any block or span carries, not a form for one of Enscribe's
meanings ("What a row records"), so a construct that Pandoc's tree holds only as a
class (an aside, a box, a theorem) `degrades`: its words, and its id as an anchor,
are kept.

- **Every kind has a row, or falls to its family's.** `Block` and `Inline` name
  Pandoc's two families of node. The row keyed by one of them is the default for a
  node of that family whose kind has no row of its own: such a kind appears only when
  Pandoc is newer than the table. An entry of the metadata with no row of its own falls
  to the main `Meta` row.
- **A display that is one whole environment.** A display whose TeX is one environment
  Enscribe has a word for (`core/math-environments.js`, #543) is that display with the
  word, and the environment's body is its content: `$$\begin{align} … \end{align}$$` in
  Markdown, and an `equation` or `align` as Pandoc's LaTeX reader keeps it inside the
  mathematics, become `<math align | … >`. The mathematics engine is then given the form
  that prints no number of its own, so the display has one number, Enscribe's. The word
  is written without its star: whether a display is numbered is each format's
  convention (LaTeX numbers by environment, "The LaTeX table"; Quarto by label, "The
  Quarto table"), not the word's. A star that is not LaTeX's numbering star (mathtools'
  `pmatrix*`, which the environment table does not name) is no word, and the display's
  TeX stays as written. `multline`,
  which the mathematics engine cannot draw, is written as `gather`, and that is reported
  (ruled 2026-12-12, #188).
- **A `\label` in a display's TeX** (ruled 2026-12-17 on #822). A display whose TeX holds
  a `\label{…}`, in whatever format it was written (`$$ a = b \label{eq:one} $$` in
  Markdown, Quarto or R Markdown; an `equation` as Pandoc's LaTeX reader keeps it), takes
  the label as its id, and the `\label` leaves the TeX with no trace: a line it stands
  alone on goes, and it leaves no space at a line's start or end; inside a line it is one
  space, which mathematics ignores, so no two commands are joined (`\alpha\label{x} b`
  is `\alpha b`). A comment holds no command, as TeX reads it: a `\label`, `\tag`,
  `\nonumber` or `\notag` after a `%` that no backslash escapes is no command of the
  display's, and stays in the comment. The author means to refer to the label,
  though LaTeX itself refuses a `\label` in a display it does not number. The label is
  one written in LaTeX, so it is renamed as one ("LaTeX written in Markdown", Labels):
  by what it stands on, `\label{eq:one}` as `eqn:one`, in every format; in Quarto,
  whose map knows the prefix `eq-`, `\label{eq-one}` as `eqn:one`, as `{#eq-one}` is.
  A reference to it reaches the display (`\ref{eq:one}`, a piece of LaTeX), and the
  display is numbered by its label, as the numbering rule numbers an element that has
  one, where its format numbers no other way (LaTeX numbers by environment, "The LaTeX
  table"). A labelled display whose TeX says it has no number of its own is not
  numbered, in every format, as LaTeX reads it: a `\tag`, which the display prints in
  place of a number (a reference to it prints the display's label, not the tag, which
  degrades), and `\nonumber` or `\notag` on each of its rows (which maps). A display holding
  more than one label (an aligned display, a label to each row) has one id, its first; a
  reference to another reaches that display, and no other element that has its first
  label, and prints its number, which degrades. A display that also has a label in its format's own markup
  (Quarto's `{#eq-x}` after it) has that one as its id, and each label in its TeX
  reaches it, which loses nothing. These are rows of this table, so every table that
  extends it has them, LaTeX's among them.
- **Pandoc's text has no row.** `Str`, `Space` and `SoftBreak` are the words, as
  character data is in XML; the importer makes them text, one node for each run of
  text, as the parser does. They are named, with that reason, on a list in the guard,
  which only shrinks, and the table names them in `text`: kinds that need no main row
  (check 6). A table that extends this one may give a word a row with a case, for a
  form of its own that Pandoc gives as a word (R Markdown's `\@ref(…)`, "The R Markdown
  table"): a word meets that row only where its case holds, and is the words everywhere
  else, as a word with no row is. `text` is inherited along a chain, as rows and
  choices are, and unlike `reader` and `labels`: Pandoc's text is the text of every
  table that extends it.
- **A brace group is opened.** A `Span` with no id, class or attribute (LaTeX's
  `{\small words}`) keeps nothing of its own, so what it holds stands in its place,
  everywhere, before any row is read, and nothing is said. A picture in braces is its
  figure's picture, and so is one that stands alone in LaTeX's `center` in the figure.
- **A node a `none` row takes leaves a marker** where it stood, in the reading flow
  ("Import loss accounting"), and nothing of what it holds. One kind holds nothing to
  mark: a line break (`LineBreak`, the row `line-break`) leaves the space between its two
  lines, as a `SoftBreak` is a space. An entry of the metadata stands outside the
  reading flow, so a `none` row of the metadata leaves no marker.
- **An example is written in Pandoc's Markdown,** and read by Pandoc's Markdown reader
  (`-f markdown`, the reader `enscribe import` uses for `.md`). The frame says which
  reader reads it: `html` is read by Pandoc's HTML reader, for a shape Markdown cannot
  make (a table's foot rows, a figure of several images); `tree` is Pandoc's tree
  itself, as JSON, read as it stands, for the two family rows, whose kinds no reader
  makes, and for a shape only a reader of another format makes (a short caption, which
  Pandoc's LaTeX reader gives); every other frame is read as Markdown, with the
  `reader` of the file the row is in, where it names one (`quarto.lua-smart`
  for the Quarto table's rows). `cited` is the body
  of a document that names its bibliography (`probe.bib`, which the guard writes beside
  the example), for the citations' rows: a citation prints from its library. A table whose
  reader reads Word files has its examples in Word's markup ("The Word table"). A `tree` frame is valid JSON with its
  example empty, so a `tree` example is a whole list of blocks.
- **Pandoc makes each example's tree once,** through the one call to Pandoc, and the
  tree is stored beside the guard (`packages/cli/test/interchange-pandoc-trees.json`)
  with the Pandoc that made it, the reader, the hash of the framed example and, for a
  reader the importer ships, the hash of the reader's file ("The call to Pandoc"), or, for a
  reader whose file holds its pictures, the filter's: the
  read-back guard's stored trees, keyed by the table and the row (a row of an extending
  file is keyed by that file, so that its tree, read with that file's reader, is not a
  tree of the file it extends). `make-pandoc-trees.mjs` makes and
  remakes them, so the guard runs with no Pandoc. When the trees are made again with a
  newer Pandoc, a changed tree shows in the stored file; a row whose example no longer
  holds its `from`, or whose output changed, fails its check; and a kind no row names
  fails the completeness check (below).
- **The importer's cases are held to the rows.** Each row with a `variant` has one case
  in the importer's code, named by the row's `id`, or is named by one decider ("Cases
  decided together"), and each case and each decider names such rows of a table the
  importer loads (the table of Pandoc's tree, and each table that extends it); the
  importer refuses to load otherwise. A table is
  loaded with the cases of its own rows and of those it inherits. A main row's example
  meets no variant row of its kind, so every case has an example on which it does not
  hold.
- **What a table's cells take.** A cell takes no row: it is part of its table, which is
  built from its rows by `table` and its variants. What a cell holds does take rows. A
  cell that holds one paragraph, or nothing, is a line: that paragraph's inlines take rows
  of their own, as a paragraph's do, except that nothing stands alone in a cell, which is
  not a place a block can stand (an image there is `image-inline`'s link, and a display
  equation stays in the line). The line is written into the cell as Enscribe source. A
  column whose body cells hold markup is named in `parse-columns`, and each of its cells
  is written as source, a plain one too, so that its text reads back as it is. A table
  with no head row, or with a head that cannot name its column (an empty one, one
  holding a comma or a quote, one another head shares), has no names for its columns,
  so it parses every cell (`+parse-text`), its head row too (#516); the head row is
  then written as source as well. Anything else a cell holds, a second block or a block that is not a
  paragraph, is the table's to take in (`table-cell-blocks`): the cell holds its words.
  A heading in a cell is such a block, so `header-nested` does not name a table cell. A
  table's caption is its caption, as content (#515): what Pandoc's caption holds takes rows
  of its own, as a paragraph's blocks do, and the table carries it beside its data (`parts`;
  `recursive-content-spec.md`, "Attributes that are content"), so its markup is kept and it
  is written back as the table's `caption=`.
- **`\appendix`.** LaTeX's `\appendix` in Markdown is a raw TeX block, which Pandoc
  hands over as it stands: written on a line of its own or in a `{=tex}` block, of
  format `tex`; in a `{=latex}` block, of format `latex`. It is read as LaTeX ("LaTeX
  written in Markdown"), where the LaTeX table's macro file marks it (`latex-appendix`).
  Standing in the flow of
  the document, the command makes each first-level heading after it an appendix, as
  LaTeX does. Its row maps it to the appendices; the command itself stands nowhere,
  since the headings after it build them.
  `header-appendix` makes such a heading an `<appendix>` (a `book-part` of type
  `appendix`) with the heading's id, and what follows it is the appendix's, up to the
  next first-level heading. **A heading marked as an appendix** (`{.appendix}`, the mark
  Quarto and R Markdown's distill give one) is one too, at whatever level it stands, with the
  result `\appendix` gives (`header-appendix-marked`, ruled 2026-12-22, reply 58, #758): an
  `<appendix>` with the heading's id, and the headings under it read one level up, as below.
  The mark is spent on the appendix, so the run does not say a heading's class was lost. Its
  appendix ends at the next heading of its level or above that is not marked, which is read
  at its own level again; after `\appendix` none ends, since every first-level heading is an
  appendix. The row is in the table of Pandoc's tree, so every format whose reader gives a
  heading's classes reads it, and it is decided together with the other heading rows below.
  **The headings under an appendix** are read one level up, as
  Enscribe's export writes them (an appendix's `<section>`, A.1, is written `##`): once a
  block has taken `header-appendix`, `##` is a `<section>` of the appendix
  (`header-appendix-2`), `###` a `<sub-section>` (`header-appendix-3`), `####` a
  `<sub-sub-section>` (`header-appendix-4`), and a deeper one a `<sub-sub-section>`,
  reported as `header-deep` reports a heading below the third level
  (`header-appendix-deep`). Read at their own level, they would render the same page but
  hold one level less, and each round trip would write them one level further down
  (measured 2026-12-13, #187). A document that uses `##` for its sections and starts no
  appendix is read as before. "Under an appendix" is part of where a node stands
  (`at.inAppendix`), set by the walk, as "after `\appendix`" is. With section numbers, the
  appendices are lettered A, B, … and their sections A.1, …; a reference to one prints
  its word and letter ("section A", for a Quarto `sec-` label). "After `\appendix`" is
  part of where a node stands (`at`, which the cases read): the importer's walk of the
  blocks, in the order of the document, sets it on every block it walks after a block
  that took a command's row, including the blocks inside a fenced block (`::: …`), which
  stays in the flow; a command inside one counts for every block after it, as in LaTeX.
  A `\appendix` inside a quotation starts them too, as LaTeX does, whose `\appendix` is
  global (measured with pdflatex, 2026-12-16; the rule of 2026-12-12, under which it was
  raw content in Markdown, went with #741). `header-appendix` is decided together
  with the row its case would otherwise tie with ("Cases decided together"): a heading
  inside a block quote, a list item, a definition, a note or an abstract is
  `header-nested`'s paragraph even after `\appendix`, since an appendix is made only from
  a heading in the flow of the document (#187, ruled 2026-12-12).
- **The list of references.** Pandoc places the list in the block whose id is `refs`
  (`::: {#refs}`), a convention of Pandoc's own that Quarto and R Markdown inherit.
  `div-refs` maps the block to Enscribe's marker, `<bibliography />`, where it stands; what
  the block holds (a note of the author's) stands before the marker, and its classes and
  attributes are not kept (`div-refs-attributes`). Enscribe's list brings its own heading
  (`bibliography-heading`, "References" by default), and a marker in the body stands where
  it is written, a section of its own (#521), except after the back matter has begun. So where the author wrote the list's heading, the import
  carries it to the list. Once the whole document is mapped, where `labels: target` runs,
  one step takes in **the heading of the section that holds only the list**: the block is
  one of the document's own blocks (not inside a fenced block, a quotation, a list or a
  note), it holds nothing, the heading stands right before it, its title is words (with
  or without emphasis, strong, small capitals and the like; not a note, a citation, a
  link, mathematics, code or raw content), and after the block comes a heading of its
  level or above, `\appendix`, or the end. That is read from the structure, never from
  the heading's words. The heading's words, read as the front matter's are, become the
  list's heading (`bibliography-heading`, in the document's `<config>`), its id the
  list's id, and no section is written for it. A heading with formatting keeps its words,
  and the run says once that its markup is not kept. The same step takes in **the last
  heading of a document that cites a work** (a citation of a work, not of a label, or
  `nocite`) **and names a bibliography**, with nothing under it and a title of words,
  where the document has no `refs` block (nor a list's mark, "The LaTeX table") and no `reference-section-title`: Pandoc puts
  the list under it. Whether a block heads the list is read once, while the blocks are
  walked, from the blocks beside it (the walk gives a block the blocks beside it,
  `at.siblings`, as it gives an inline its inlines, and says whether they are the
  document's own, `at.outermost`): by the cases of the rows below, and by `div-refs`'s
  builder, which marks the marker whose heading the step takes in. A second `refs`
  block's heading stays a section, and the page shows the list again there, which the
  run says in words that name no format (measured: the page shows the whole list at each
  place).
  - **The front matter's `reference-section-title`** heads the list too
    (`meta-reference-section-title`, to `bibliography-heading`; given as several
    paragraphs, other blocks or a map, `meta-reference-section-title-blocks` says so).
    As Quarto shows (measured with Quarto 1.11.9): a heading the step takes in before a
    `refs` block wins, the field is not used, and the run says so; a document that ends
    with a heading and has the field keeps that heading as a section, and the field
    heads the list.
  - **What the step does not cover is reported**, by rows of `div-refs` with cases, each
    saying what the author will see: `div-refs-moved`, a block after `\appendix` with
    anything after it (a paragraph that builds nothing, as `[]{#x}` or a `\label` alone, is
    not anything), whose list is placed at the end of the document: the page places a list
    where it is written, except after the back matter has begun (#521; the LaTeX rows
    `latex-printbibliography-moved` and `latex-bibliography-moved` read the same rule); and
    `div-refs-own-heading`, a block that is not the
    whole of a section of its own (a block of the author's between it and the heading
    before it, in it or after it, no heading before it, a heading whose title is more
    than words, or a block inside another block), whose heading stays a section, while
    the list has a heading of its own. They add to `div-refs`, which decides, so a block
    can take both.
  - **The list carries one id on the page**: the render gives the rendered list the id of
    the marker it replaces, so a link to it reaches it. Where the step takes in a
    heading, the heading's id is the list's, and `refs` is not kept: a link to `#refs`
    then finds no target, and the run says so, once. A reference (`@…`) to the list
    shows Enscribe's missing-target mark, as Quarto prints `?@…` (measured): the page's
    references do not reach a list.
  - **A heading that is not `.unnumbered`**, in a document whose sections are numbered,
    is numbered by Quarto; the list's heading has no number. The row's note says so.
  - **What the list holds.** The page lists the works the document cites, as Pandoc,
    Quarto and LaTeX do, so the import says nothing of it. **A request for every work**
    (`nocite: "@*"`, LaTeX's `\nocite{*}`) is Enscribe's own setting, `<bibliography
    type=full>` (ruled 2026-12-16; `meta-nocite-all`): every list the document places
    carries it, and where it places none, a list is written where the page would add
    one, at the end (none in a document with no library). A request that names works (`nocite: "@a, @b"`) has no form in
    Enscribe: the run says so, and such a work is in the list only when the text cites
    it. A request that holds both asks for every work.
- **What a figure takes in.** A figure is built from its picture, which gives it its
  `src`, its `width` and its description (as `alt`) and takes no row, and from its
  caption, whose blocks take rows of their own. **A figure of several pictures**
  (`figure-panels`; ruled 2026-12-22, reply 59, #743) has no picture of its own: it holds
  each as a figure of its own, in the order they stand, unnumbered and with its width and
  description, as a picture alone in a paragraph is (`image-alone`), so that the rows of a
  picture say what each one loses. Its id and its caption are its own, as a figure that
  holds panels has them, and a reference to it reaches it. The pictures stand one under
  the other, and the row's line says that they are not set side by side; a figure that
  sets its panels side by side, with their letters, is #116. A `center` that holds only
  pictures gives them up the same way. **Its other blocks are its body, inside it** (`figure-body`;
  ruled 2026-12-17, #826): a table, a code block, words, a figure it holds. The vocabulary's
  figure holds a body beside its caption (`fig.md`), so the caption is then a `<caption>`
  child, written after the body, and the body's blocks take rows of their own. A figure
  with a body and no caption has an empty caption, so its body is not read as one. A picture
  is the figure's nearest it: a figure's images are those of its body outside any figure it
  holds, so a panel's picture is its panel's, and a figure that holds only panels has none
  of its own and no `src`. This holds for every format: LaTeX's `figure` round a `tabular`
  or a `verbatim` is a figure holding the table or the code. A figure of no body and no
  caption is a figure alone, as before.
- **A citation** is built from its items, each written in Pandoc's own citation syntax
  inside `<cite>`: its prefix, its key, and its suffix as Pandoc gives it, whose leading
  comma and locator Enscribe reads as Pandoc does (`packages/ehtml/elements/cite.md`, the
  citation item grammar). A prefix and a suffix are their words; markup in either is
  `cite-markup`'s. A prefix that ends with a comma cannot stand before its key, where a
  comma starts a new item: a citation of one item writes it as `prefix=`, which `<cite>`
  reads onto its one item, written by the writer's rule for a value, whatever quote marks it
  holds (`escape-rules-spec.md`, "Writing a value back"); in a citation of several, the comma is dropped, and
  `cite-markup` says so. Where only words are kept (a table's caption), a citation's
  words are itself as Pandoc's syntax writes it (`see @key, p. 4`). The citation's second part, the citation as the reader saw it written,
  is not read: Enscribe prints the citation again from the library.
- **The metadata.** Each entry of the metadata is a node, `Meta[key=…]`, and an entry
  with no row of its own takes `meta`. An entry with no words (LaTeX's `\date{}`, which
  Pandoc's template writes for a document with no date; an empty string; a list whose
  items have none) makes no element, and an item with no words makes no item of a list:
  there is nothing to keep, and nothing is said. The element an entry's row decides stands in the
  document's `<meta>` when the language lets `<meta>` hold it (the gate's list of
  `<meta>`'s children: title, subtitle, author, date, keywords, lang, and the rest).
  `<abstract>` is not on that list: it stands at the head of the document's body, and
  its blocks take rows of their own, as a container's do, so a heading in it is
  `header-nested`'s paragraph. (An abstract may hold sections; sections an importer
  builds in one are folded into a paragraph when the page is rendered, #635.)
  `<library>` stands in `<data>`, the one element whose content the vocabulary lets hold
  it, at the end of the document, one `<library>` for each file named. Every setting the
  rows give (the document's row, `Pandoc`, and an entry whose row decides `<config>`)
  is written in one `<config>`, right after `<meta>` (first, when there is no `<meta>`),
  holding them all; an entry's setting wins over the document's for the same key. The works
  a document holds in itself (`references`: the works a Word file's citations carry, or those a
  Markdown author writes in the front matter) are one `<library csl-json>` with the works in it,
  as CSL-JSON, beside the libraries a `bibliography` names. Pandoc's records are CSL's, field for
  field: a text is its words, with the markup CSL-JSON has a form for (`<i>`, `<b>`, `<sup>`,
  `<sub>`, small capitals, words whose case stands) and any other as its words, which the run says
  (`meta-references-markup`); a date written as text (`2020-05`) is CSL's `raw` date, and a name
  alone is a list of one, as Pandoc reads it. No
  `<bibliography />` is written only where the document places the list ("The list of
  references"); a document that places none gets the list the pipeline places at the end.
  `<meta>` is written only when it holds something, as `<meta type=article>`. An entry
  whose element holds a line gives it its inlines, or a string's text; a list gives one
  `<author>` for each item, and one `<keywords>` holding the items, separated by
  commas, as the vocabulary writes keywords. Given as blocks, or as a map of fields, such
  an entry is still one line: a paragraph gives its inlines and any other block its
  words, joined by a space; a map gives its name (its `name`, or its `given` and
  `family`), or else its values' words; and its row `meta-<key>-blocks` says so (an
  author's map is `meta-author-map`'s). One paragraph given as blocks is no loss. An
  abstract given as a map holds each of its values.
- **Paths an import writes.** A file the document names for Enscribe to read (a
  bibliography, a figure's image) is written relative to the folder of the `.emd` the
  import writes, since the `.emd` reads it from there: as the document wrote it when the
  `.emd` is written beside the source; rebased when `-o` names another folder; and,
  when the `.emd` goes to standard output, relative to the current folder, where a
  redirect puts it. `-o` that names no plain file, a link or a device such as
  `/dev/stdout`, is standard output, as for the render. An absolute path, and an address with a scheme, are written as
  they stand. The HTML path renders with the source's folder as the base, so the same
  paths resolve there, and the document's citations with them. **A page written to a file
  in another folder takes the pictures it shows with it** (#756), as a rendered page does
  (`delivery-modes.md`, "What travels with a document"), by the same step: each is copied
  to the page's folder under its one name, over a file of that name, and the run says
  which; one whose path leads out of the source's folder is said, and not copied. A page `import-jats` writes does the
  same. What is not there is said by the import's own line (below), once. A link's address (an
  `<a>`, and an image in running text, which becomes a link) is the reader's to follow,
  not a file Enscribe reads, and is written as the document wrote it, but for a picture
  the file holds inside, which names the file the import writes (below). A bibliography
  file the document names is written as named, whether it is there or not: the saved
  file keeps which bibliography the document named. When it cannot be read, what happens
  is what happens for any document whose library cannot be read: on the HTML path the
  page shows the engine's box where the library stands and the run says it once; with
  `--emd` nothing is rendered, so the import says it once, in the engine's own words
  (`library-load: could not load library source "…": …`), and finishes. The import names
  only the files the document names: it does not look for a `.bib` the document does
  not name, as Pandoc does not. **A picture that is not there** (#639): each picture the
  page names, a figure's or one in running text, is looked for from the source's folder,
  where Pandoc read the document. Where no file is there, the run says so, one line for
  each, and once for a file however its path is written (`a.png`, `./a.png`). A picture the
  import does not write (one inside a link, a figure's panels after its first) is not
  looked for. A path is read as written, with its %-escapes read, and without a `?` or a
  `#` and what follows. The line is "The picture `kingfisher.png`: file not found." Not
  looked for: a picture the import writes out (below), one given as an address (a
  scheme, as `https:` or `data:`, or `//` and a host), and one with no path. The look
  needs the source's folder, so it is made where the import is given one (`enscribe
  import`), and not on a tree alone, as the guards run a row's example. **A picture the
  file holds inside** (the call's `media`, "The call to Pandoc"), and that the output
  names, is written out beside the output, as the export writes the pictures a document
  holds: into a folder named after the output (`paper-media/` beside `paper.emd`,
  `page-media/` beside `page.html`; for standard output, after the source, in the
  current folder), under a name made from its
  bytes (the hash of its bytes, then its own extension), and the output names it from
  the output's folder, where a reader of the `.emd` or of the page finds it; a picture
  in running text with no description of its own takes that name as its words. One the
  output does not name (inside a link, a figure's panels after its first) is not
  written. A file of that name holds those bytes, and is left; one that holds other
  bytes, anything there that is not a plain file (a folder, a link), or a file where
  the folder goes, stops the import with one line. The check comes before anything is
  written, and the pictures are written before the output; when a later write fails
  (the output's path is a folder, a disk is full), what the run made is taken back, its
  pictures, a picture cut short, its folder and an output it made: a run that stops
  leaves no picture, no folder it made and no output it made. An output already there
  that a full disk cuts short is not restored, as for every command: the CLI writes its
  output in place. The run says what it
  wrote, in one line, as the render says what it copied beside a page ("Copied the 2
  files the page shows beside it: …"), in plain words (ruled 2026-12-14): "Wrote the 2 pictures from
  heron.docx into heron-media/." (one: "Wrote the picture from heron.docx into
  heron-media/."). It goes where the render's goes, on standard output, when the
  output is a file, and on standard error when the import itself goes to standard
  output. It is no loss, so it is no line of the account. A picture the file names that
  its media do not hold (a picture it links from outside) is any other picture: kept as
  named, and looked for. **A picture browsers do not show** (ruled 2026-12-14): one in Windows'
  drawing formats (`.emf`, `.wmf`), which Word and RTF files hold for drawings, equations and
  charts pasted from older programs, or in a format for print (`.pdf`, `.eps`, `.ps`; ruled
  2026-12-16, #749), in which LaTeX's authors keep their plots. It is written, and the output names it, as any picture;
  it is not converted. The run says so in one line of the account, which names each as the
  output does, and says what helps (ruled 2026-12-22, reply 58): "Browsers do not show pictures
  in the EMF, WMF, PDF, EPS and PS formats: `figures/plot.pdf`. To show one, save it as SVG or PNG too, and name that file in its place."
  The line holds for every picture an import writes into its output, one the file holds or one
  the document names, whatever the format it is read from.

### The Quarto table

`quarto.yaml` extends the table of Pandoc's tree and reads with
`quarto.lua-smart` (`reader`; "The Quarto reader"). It holds Quarto's conventions, each as
Quarto's own filters find it in Pandoc's tree (Quarto 1.11.9); a `.qmd` is read by it,
and an `.Rmd` by the R Markdown table, which extends it ("The R Markdown table").

- **The document.** Quarto numbers an equation, a figure, a table or a callout only
  when it carries a label, which is Enscribe's own rule ("Numbering on import"), so the
  import sets no numbering. A reference prints Quarto's word, with its capital
  ("Figure 1"): the row keyed by the document, `Pandoc`, sets in the document's
  `<config>` `xref-prefix-fig=Figure` and the same for tables, equations and sections, and for the
  theorems and proofs Enscribe has an element for (`xref-prefix-thm=Theorem`, …, `Remark`), and
  `xref-prefix-box=Box` for a callout, which Enscribe numbers among its boxes. The words are
  the default of the choice of reference words (ruled on #187, 2026-12-10; its value
  `source` since 2026-12-11), which the `quarto-choices` slice turns into a flag and a pin.
- **Labels.** `labels` renames Quarto's prefixes `fig-`, `tbl-`, `eq-` and `sec-`, those
  of its theorems and proofs, a listing's `lst-` (to `fig:`, a listing being a figure) and
  a callout's `nte-`, `tip-`, `wrn-`, `cau-` and `imp-` (to `box:`, Enscribe's prefix for
  an aside), each with the rows that make its target (below).
- **Theorems and proofs.** Quarto marks a theorem-like block by its label's prefix
  (`::: {#thm-x}`) and a proof or a remark by its class (`.proof`, `.remark`) or its
  prefix (`prf-`, `rem-`), as Quarto 1.11.9's filter reads them. A row for each kind
  Enscribe has makes its element (`thm-` a theorem, `lem-` a lemma, `cor-` a corollary,
  `prp-` a proposition, `def-` a definition, `exm-` an example, `prf-` and `.proof` a
  proof, `rem-` and `.remark` a remark), with the builder every format shares
  (`buildStatement`): the label is its id, renamed by `labels` (`thm-` to `thm:`, `lem-`
  to `lem:`, `cor-` to `cor:`, `prp-` to `prop:`, `def-` to `def:`, `exm-` to `ex:`,
  `prf-` to `prf:`, `rem-` to `rem:`), and its title is its `name`. A proof or a remark
  labelled by its prefix (`prf-`, `rem-`) carries `-numbered`: Quarto prints no number
  for one, and its label would number it ("Numbering on import"). Quarto's own step
  finds the title (`STATEMENT_PARTS.quarto`): `name=`, read as Markdown ("Markdown written
  in an attribute"), or else a heading that is the block's first block, which is taken in
  and opens no section, its classes and attributes said as a callout's heading's are. With both, `name=` is the
  title and the heading stays in the statement, as Quarto shows (measured, Quarto
  1.11.9); there it is a paragraph, and `header-nested` says so in one line. A heading
  taken in as the title keeps no id, as in Quarto, where it is removed: a link or a
  reference to it finds no target, and the run says so, once. The title is the
  statement's name, as content (#850): a heading's mathematics or reference, or what
  `name=` reads as, is kept. A statement's classes and
  attributes other than `name=` are not kept, and its row says so (`quarto-…-attributes`).
  **A kind Enscribe
  has no element for** (`cnj-` a conjecture, `exr-` an exercise, `alg-` an algorithm,
  `sol-` and `.solution` a solution) keeps its text, headed by its kind's `word`
  (Quarto's English word) and its title in bold ("**Conjecture (A guess).**"), with no
  number; its blocks stand as a statement's do (a heading among them is a paragraph), and
  its title keeps the markup its `name=` reads as, in the bold head, as a heading's does. It loses its label: `labels` maps its prefix to nothing, so a reference to it
  shows as missing and a link to it finds no target. Its row says the line of every
  format for a statement of a kind with no element, naming the kind by its `word`. **A
  block marked as two kinds** (`::: {#thm-x .proof}`, where Quarto prints both heads) is a
  tie at run time: plain content, a mark, and a line naming both marks as the author
  wrote them (`#thm-…`, `proof`). **Numbering differs**: Quarto counts each kind on its
  own, and Enscribe one count across theorem, lemma, corollary and proposition (#528);
  the rows' notes say so (reply 29-7).
- **A labelled block is read by its label's prefix** (ruled 2026-12-17, #820), as Quarto
  reads it (`crossref.categories` in its filter `main.lua`, 1.11.9), which sorts the
  prefixes into two kinds. A theorem's, a proof's and a callout's block is the element
  itself (above and below). A **float's** block, `::: {#fig-…}`, `::: {#tbl-…}` or
  `::: {#lst-…}`, frames a float, and one row for each (`quarto-fig`, `quarto-tbl`,
  `quarto-lst`, with a table's two below and the callouts', decided together as Quarto's
  reading of its blocks) reads it
  as Quarto's filter does (`parse_float_div`): the block's last block is its caption when
  it is a paragraph and the block holds more than it; else the attribute `fig-cap=`
  (`tbl-cap=`, `lst-cap=`), whose text is read as Markdown, as Quarto reads it ("Markdown
  written in an attribute"); else, for a listing, the attribute `lst-cap=` of the code
  block it holds, read the same way; else, for a table, the
  caption of the table it holds. What remains is the float. A caption attribute beside a
  caption paragraph is not the caption, and stays one of the float's attributes, which its
  rows say. The row
  hands it, with the block's label, its other classes and attributes, and that caption,
  to the rows of its own kind, as Pandoc's tree gives that kind when it is written the
  other way (`![A cup](cup.png){#fig-cup}`, `: Stops by town {#tbl-towns}`): so a framed
  figure takes the figure rows, its body kept inside it ("What a figure takes in"), and a
  framed table the table rows, with what they say of an id that is not a label, of
  attributes and of cells. Nothing about a figure or a table is written a second time.
  The block's own classes and attributes are the float's, and its rows say what they keep.
  - **A figure** (`fig-`) is the figure the block frames: what it holds besides its
    caption. The commonest such block in a paper holds a code cell and its caption:
    it is a figure, labelled and captioned, that holds the cell's listing, and the line
    the run gives of every cell says that nothing was run. Figures framed inside it
    (`::: {#fig-a}` in `::: {#fig-pair}`) are figures of its body, each with its own
    picture; the figure round them has no picture of its own.
  - **A table** (`tbl-`) is the table the block holds, a Markdown table or a LaTeX
    `tabular` read as LaTeX ("LaTeX written in Markdown"). An Enscribe table holds
    nothing but its cells, so a block holding more than its table keeps the rest outside
    the table, in its order, and its row (`quarto-tbl-other-blocks`) says so; a table's own
    caption, where the block gives one too, is such a block, after the table, as the
    block's caption wins in Quarto. A block
    holding no table (a
    code cell whose output, a table, is not run) cannot be a table: its blocks and its
    caption stand as they are, its label is not kept, and its row (`quarto-tbl-no-table`)
    says so; a reference to it shows as missing.
  - **A listing** (`lst-`) is a figure that holds its code, `<fig type=code>`, numbered
    among the figures (ruled 2026-12-17): Enscribe has one series for figures of every
    type, where Quarto numbers listings on their own ("Listing 1"), and the row's note
    says so (#827).
  - **A block with nothing but its caption**, or with nothing, frames an empty float, as
    Quarto makes one.
- **A cell labelled by its own options** (#740; reply 45). Quarto names a figure or a
  table that a cell draws by the cell's options as often as by a labelled block round it,
  and one figure comes in as one thing, however it is written. A cell whose options give
  a figure's label (`label: fig-…`) is read as the labelled block Quarto would have round
  it: the block `::: {#fig-…}` holding the cell, its caption the option `fig-cap`
  (`quarto-cell-fig`, which maps to the figure the block's row makes: the figure holding
  the cell's listing, labelled, with that caption, numbered as such a block is). Its
  caption is read as an attribute's is, as Markdown ("Markdown written in an attribute"),
  whether it is written in the option lines or in the header. A cell
  whose options give a table's label (`label: tbl-…`) draws a table the import does not
  make, as a table's block that holds no table does: its listing stands as it is, with
  its caption among its options, its label is not kept, and its row
  (`quarto-cell-tbl`, which adds to `cell`) says so; a reference to it shows as missing
  (ruled 2026-12-17). The options read leave the listing: the label and the caption are
  the figure's now, as a chunk's header is not shown; every other option of the cell
  stays in it as written. A cell's options are its header's and its option lines'
  ("Code cells"). The row reads an `.Rmd` too, as Quarto renders one (ruled 2026-12-22,
  #838), with one more condition, a caption (ruled 2026-12-22, reply 60): a `fig-` label
  makes a chunk a figure there only where its options give a caption (`fig-cap`, or
  bookdown's `fig.cap`, as words or as R code), as every chunk with a caption is a figure
  there (`bookdown-figure-chunk`); one with no caption stays a listing, as bookdown reads
  it. bookdown numbers a chunk's figure only when it has a caption ("By default, figures have
  no captions"; with `fig.cap` they are "automatically labeled and numbered": bookdown's own
  book, "Figures"), so a bookdown paper keeps bookdown's figure numbers. A chunk with a
  caption and no such label is bookdown's figure, whatever its caption is written as ("The
  R Markdown table"). In both formats a cell whose options say that no picture is shown
  is no figure, and stays a listing, by one test that this row and bookdown's ask ("Whether
  a cell shows a picture", below; ruled 2026-12-22, reply 62, #888). A caption written as R
  code gives the figure its number and no caption, and the run says so ("A caption written
  as R code", below). A cell with a caption and no figure's label is not changed: Quarto shows it as
  a figure with no number, and the import keeps the listing with its options, as before.
- **Whether a cell shows a picture** (one test, which `quarto-cell-fig` and the R Markdown
  table's `bookdown-figure-chunk` ask; ruled 2026-12-22, Ariel's addition to reply 61, and
  reply 62, #883, #888). A cell's options say that no picture is shown when `eval` or
  `include` is false (`FALSE` or `F` in its header, `false` in its option lines),
  `fig.show` is `hide`, or `fig.keep` is `none`, read as every option is: a dash is a dot,
  and the option line's wins ("Code cells"). knitr shows no plot of such a cell. Quarto
  1.11.9 makes no figure of it: it shows the code (nothing at all for `include`), and a
  reference to it stays unresolved, `?@fig-…` (measured 2026-12-22, every option in the
  option lines and in the header). Such a cell is a listing in both formats, whatever its
  label and its caption, so every later figure keeps the number Quarto and bookdown print.
  Whether the code of any other cell draws a picture, or how many, cannot be known without
  running it, so such a cell is read as showing one. That holds for `eval` given as
  numbers (`eval=2:3`, which runs only some of the code) or as R code (`eval: !expr x`):
  only running the cell could tell.
- **A caption written as R code** (the row `quarto-cell-caption-code`, which the R Markdown
  table inherits; ruled 2026-12-22, reply 61 for an `.Rmd` and reply 62 for a `.qmd`,
  #883, #888). The import runs no code, so it cannot know the words such a caption gives.
  The figure has its number and no caption, and the code stays where it is written,
  among the cell's kept options, so that an export writes it back. The run says so once
  for each cell, and names the cell by its label and the line the caption is written on.
  That line is the cell's first line for a caption in its header (`fig.cap=paste(…)`),
  and the option's own line for a caption in its option lines (`#| fig-cap: !expr
  paste(…)`). A cell with no label is named by its line alone, and a cell whose line is
  not known (its code is not found in the file, or its option lines are one YAML map in
  braces) by its label alone. Pandoc's tree holds no lines, so the importer notes each
  such caption where it reads the file, as it notes option lines YAML cannot read ("Code
  cells"): an entry of the run's log, `CellCaptionCode`, for each cell that the row that
  makes a cell a figure in the table it reads by makes a figure of (`quarto-cell-fig` in a
  `.qmd`; `bookdown-figure-chunk` and `rmarkdown-cell-fig` in an `.Rmd`), whose caption is
  R code, the cell found in the file by its code. A caption is R code where the header's
  `fig.cap` is not one string (`paste(…)`, `c(…)`), or the option line's has the tag
  `!expr`; a list of captions in the option lines is words, one for each picture, and
  stays in the listing as written ("Code cells"). A cell that makes no figure has no such
  line. The importer makes the entry only for a table with a row that reads it. The row
  says it and makes nothing (`none`): the figure is the figure row's.
- **A callout** (`::: {.callout-note}`, labelled or not) is an `<aside>` with its kind and
  its title (ruled 2026-12-17, #820): two rows for each of Quarto's five kinds, one with
  its settings and one without, decided with the floats' rows (a callout by its class,
  then a float by its label),
  `callout-note`, `callout-tip`, `callout-warning` and `callout-caution` to the types of
  the same name, and `callout-important` to `callout`, Enscribe's type for emphasis, which
  its row's note says. Its **title** is `title=`, read as Markdown ("Markdown written in
  an attribute"), or else a heading that is its first block, taken in with its markup (an
  aside's title is a `<title>` child), as Quarto takes it; a heading taken in keeps no id,
  as for a statement, and where it has classes or attributes the run says they are not
  kept, in the words of a heading's (`header-attributes`; ruled 2026-12-17, #828). A callout with neither has
  no title: Quarto's word ("Note") is not put in as a title the author did not write. Its
  other blocks are its content, mapped where they stand in an aside, so a heading among
  them is a paragraph and opens no section of the document. A **labelled** callout
  (`#nte-…`, `#tip-…`, `#wrn-…`, `#cau-…`, `#imp-…`) is numbered, as every labelled
  element is (`interpreter.md` §3.7), in Enscribe's one series of boxes ("Box 1"), where Quarto counts
  each kind apart ("Note 1"), and the rows' notes say so; one with no label is not
  numbered, as in Quarto. (One whose id is no callout's label is numbered too, where
  Quarto leaves it.) Its **settings for its looks** (`collapse`, `icon`, `appearance`)
  are not kept, and its row says so, as the row of a statement's attributes does
  (`quarto-callout-…-settings`); its other classes and attributes are not kept either, in
  the same line.
- **A passage written for one output** (`::: {.content-visible when-format="html"}`,
  `[words]{.content-hidden unless-format="pdf"}`; #825) is read by the Quarto reader as
  Quarto's page reads it ("The Quarto reader"): the import keeps what Quarto's web page
  shows (ruled 2026-12-17). A passage the page shows is its content, and nothing is said
  of the block round it. A passage the page does not show is left out by the reader, and
  one row (`quarto-passage-left-out`), keyed by what the reader writes of it
  (`QuartoPassageLeftOut`), says so, with
  the passage's condition as the author wrote it and its line, in the file it is in:
  "A passage written for another output is left out: `.content-visible
  when-format="pdf"` (line 12)."
- **References.** A citation each of whose keys is a label (its prefix is one of the
  map's; a key written with a capital, `@Fig-x`, is read with a small letter, as Quarto
  looks it up) is a reference: one row (`xref`), one `<xref>` for each key, separated by
  commas, as Quarto prints several. Each reference is built from its key as Quarto builds
  it (its filter `resolveRefs`), one key at a time, whatever form the others have: a key
  written `-@x` prints the number alone (`format=number`); words written before a key are
  the reference's word, so they stand before it, their markup kept, and it prints its
  number alone (`[Fig. @x]` prints "Fig. 1", `[see @x]` "see 1", and `[Figs. @a; @b]`
  "Figs. 1, Figure 2"). Words written after a key (`[@x, p. 3]`), which Quarto does not
  print, stand after the reference, so nothing is lost. Pandoc's rows that say a
  citation loses its words' markup (`cite-markup`) or its keys' different forms
  (`cite-mixed`) are said in the Quarto table of a citation of works only, which loses
  them; a reference keeps them. A citation that mixes labels and works (#638) is both,
  in the order written: one row (`xref-and-cite`). Each run of labels written next to each
  other is a reference, as the row `xref` builds one (several separated by commas), and
  each run of works is one citation, taking the rows a citation takes (its form, and
  `cite-markup` and `cite-mixed` said of that run). `;` and a space stand between the
  runs, as typed (`[@fig-a; @smith2020]` is "Figure 1; (Smith 2020)"). Nothing else is
  lost: Quarto itself prints the references and drops the works without a word.
- **A picture with a figure's label and no caption** (`![](a.png){#fig-a}`) is a numbered
  figure, as Quarto numbers it by its label (#187): one row (`figure-bare`), a picture
  alone in its paragraph whose id starts `fig-`, taking the paragraph in as the row of
  Pandoc's tree for a picture alone does (`image-alone`), but numbered. Pandoc makes a
  `Figure` only of a picture with a caption, so this one reaches the table as a picture in
  a paragraph. A picture with another id, or none, is that row's: a figure not numbered,
  as Quarto leaves it. The two cases would tie ("Cases decided together"), and the row of
  Pandoc's tree keeps its own case there; so the Quarto table overrides `image-alone` with a
  row of its own of the same `from` and variant (`quarto-image-alone`, which says what
  `image-alone` says), and one decider decides it and `figure-bare` together. A table with a
  label and no caption (`: {#tbl-a}`) is already a numbered table: Pandoc gives it its id.
- **A figure or a table whose id is not its kind's label** (`![A heron.](a.png){#heron}`,
  `: Counts. {#counts}`) is not numbered, as Quarto numbers a figure or a table only by its
  label (measured, Quarto 1.11.9): two rows (`figure-other-id`, `table-other-id`), whose
  case reads the table's `labels` (the node has an id, and none of the format's prefixes
  that map to the prefix of the element the row makes begins it), so the code names no
  kind. The id is kept, so a link to it still reaches it. Without them, the numbering rule
  (a label numbers, `interpreter.md` §3.7) numbers any figure with an id, and every figure after it bears
  a number one higher than Quarto prints. (Quarto keeps `{#counts}` after a table's caption
  as words of the caption; the import reads it as the table's id, which loses nothing.)
- **A label written as words.** `{#eq-x}` after display mathematics, with only space
  between (Quarto reads only an id that starts `eq-` there), is the equation's id, taken
  in ("How rows combine on one node"), also where the display's TeX holds a `\label`,
  which then reaches it (the table of Pandoc's tree, "A `\label` in a display's TeX"). A table's label is not written as words: Pandoc's
  reader reads `{#tbl-x}` at the end of a table's caption as the table's own id (its
  `table_attributes` extension), and the table of Pandoc's tree keeps a table's id. Any
  other attribute written there (Quarto's `tbl-colwidths`) is the table's too, and
  `table-attributes` reports it as not kept.
- **Front matter.** `number-sections` and `toc` are the settings of the same name, with
  the author's value (`toc: false` is `toc=false`), in the document's `<config>`. A key
  with no row of its own is reported as the table of Pandoc's tree reports one.
- **Code cells** (IX-Q2). A cell reaches the importer as a code block with the class
  `cell` ("The Quarto reader") and becomes a listing: a `<code-block>` with its language,
  the class `cell`, and its header's label and options as written in `options`; its `#|`
  lines and its code are the block's text. So an export can write it back as the same
  cell. **A cell's options** are in two places, both read (#740): its header's, in knitr's
  form (`{r curve, fig.cap="…"}`), and its option lines, its first lines that begin with
  its language's comment mark and `|` (`#|` in R, Python and Julia, `//|` in JavaScript
  and Observable, `--|` in SQL; Quarto's table of the marks, `partitionCellOptionsText`,
  1.11.9; a language it does not name takes `#`), read as YAML, up to the first line
  that is not one, with the tag `!expr`, which knitr and Quarto's schema read as R code
  (`fig.cap: !expr paste("A", "b")`): such an option gives no words, as R code in a header
  does; lines that do not read as a YAML map give no option, and stay the cell's code. Where YAML cannot read them at all, the run says so at the line YAML names,
  with what YAML said and that the lines stay in the cell's code (reply 46; ruled
  2026-12-18, reply 51: "Why be clever. Just report what actually happened."). Quarto
  stops the whole render there, naming the line; an import always renders. An option's name
  is read as knitr reads it, a dash as a dot (`fig-cap` is `fig.cap`, knitr 1.44, "for
  compatibility with Quarto"). Where both places give an option, the option line's
  wins, as knitr reads them ("If the same option is provided in both the chunk body and
  in the chunk header, the former will override the latter", knitr's options page). A
  row that reads an option into an element takes it out of the place it came from, the
  option's lines (the line its name begins, and those after it indented further, or
  beginning a list item, or blank) or its part of the header; an option it does not
  read (a caption given as a list), the other place's, which lost, and every other
  option, a YAML comment line among them, stay as written. A cell's options are read
  once: the listing made from a cell inside the figure its options frame is not read
  as a labelled cell again, nor as a figure's chunk (`bookdown-figure-chunk`, where a
  caption written as R code stays among its options; #883), nor says the cell's lines
  again. Nothing runs: the run says once, with a count, that cells were kept as listings
  and not run, so what they would print is not on the page, and the page carries no mark
  for it (ruled on #187, 2026-12-12). A cell its author hid (`echo: false`,
  `include=FALSE`) is shown like every cell, until running code is designed (ruled the
  same day). The page shows the code, not `options`.
- **Inline expressions.** Inline code whose text starts with `r` and a space or `#`
  (knitr's form) or with a language of letters in braces and a space (`{python} `,
  Quarto's) is an expression a knitr or Jupyter run would replace with its value. It is
  kept as inline code, as typed, and the run says once, with a count, that it was not
  run. Pandoc reads it as ordinary inline code, so the case is the importer's, which
  reads the code's text.
- **Shortcodes.** A shortcode reaches the importer as a span with the class `shortcode`
  holding it as written ("The Quarto reader"). It is kept as written, as text, and the
  run says once, with a count, that shortcodes are not expanded. Which shortcodes have
  an Enscribe form (`include` read in place, `meta` and `var` as their values, `kbd` as
  `<kbd>`) is for rows of their own.

### The Quarto reader

A Quarto or R Markdown file holds two text patterns that Pandoc's Markdown reader cannot
read. A **code cell's opening fence** holds braces, a language and its options
(` ```{r setup, echo=FALSE} `), which is not Pandoc's fence syntax: Pandoc reads the cell
as inline code with its line breaks gone, or, at a blank line inside it, as words, a
heading and a stray fence that pairs with the next cell's. A **shortcode**
(`{{< meta title >}}`) is Quarto's, not Pandoc's. Quarto's own reader handles both in a
pre-pass and then calls Pandoc's Markdown reader (`readqmd.lua` in Quarto 1.8.27, which
Quarto gives Pandoc as its reader). Enscribe's Quarto reader does the same: a Pandoc
custom reader the importer ships (`packages/cli/src/readers/quarto.lua`), which the
Quarto table names (`reader: quarto.lua-smart`). It is the one statement of what a cell
fence and a shortcode are; what each becomes is a row of the Quarto table.

- **A cell** opens at a line of spaces, three or more backticks, spaces, then braces
  holding a language of letters and, after a space or a comma, the cell's label and
  options, with nothing after the braces but spaces. This is the rule Quarto's engines
  use to find a cell (`breakQuartoMd`, Quarto 1.8.27). Quarto's fallback reader has a
  narrower rule, which skips a header holding `=`; with no engine run, Quarto's own page
  damages ` ```{r setup, echo=FALSE} ` as Pandoc does, so that rule would leave every R
  Markdown cell with options broken. Not cells, as Quarto's engines read them: `{=html}`
  (raw content, which Pandoc reads), `{.python}` (Pandoc's attributes), `{{python}}`
  (Quarto's form for showing a cell as an example) and `{python3}` (a language is letters
  only). A line ends at a line break; a carriage return before it ends the line too.
- **A shortcode** is `{{< … >}}` on one line, holding no backtick: no shortcode holds one, and
  text between two code spans that only looks like a shortcode is left to Pandoc.
  `{{{< … >}}}` and `{{</* … */>}}` are Quarto's two ways to write a shortcode as text.
- **What Pandoc is handed.** The text with each pattern replaced by a placeholder made of
  characters of the two supplementary private-use planes (U+F0000 to U+10FFFD), which
  Pandoc reads as the letters of a word, one column wide, and leaves out of an id. Each
  character of a placeholder stands for one column of the text it hides, as Pandoc counts
  columns (a wide character takes two, a combining one none). So a placeholder is as wide as
  that text, Pandoc reads a table by its columns as it reads the text, and its lines and
  columns are the source's; and a piece of a placeholder that Pandoc cuts at a table's
  column is put back as the text Pandoc alone reads there, trimmed as Pandoc trims a cell.
  No character of a placeholder is one the source holds, so no placeholder is anything the
  author typed. The same text has the same placeholder, so a reference to a heading by its
  words (`[Intro {{< var n >}}]`) still names the heading. A document holding more cells
  and shortcodes than the two planes have characters for (about 131,000 columns of distinct
  text) stops the read, with one line saying so. A heading that holds a
  shortcode has the id Quarto gives it, the shortcode left out (`## Results for
  {{< meta title >}}` has `results-for`, measured with Quarto 1.8.27 and 1.11.9). A cell's placeholder
  stands where its braces stood, so Pandoc reads the fence as an ordinary fenced code block,
  which ends where Pandoc ends it. Pandoc's Markdown
  reader is given every extension of Pandoc's Markdown, on or off as the reader's name
  says (`-smart`), and the text under the input's name, so Pandoc's messages name the
  file and the line as they do for any input.
- **What is put back,** in the tree Pandoc returns, before the tree leaves Pandoc. A
  cell's placeholder, where it is a code block's first class, gives that block the cell's
  language as its first class, the class `cell`, and, when the header holds more than the
  language, the key-value attribute `options`: what follows the language and the spaces
  or comma after it, as written (`{r setup, echo=FALSE}` gives `setup, echo=FALSE`;
  `{r, include=FALSE}` gives `include=FALSE`). A shortcode's placeholder in running text
  is a span with the class `shortcode` holding the shortcode as written; an escaped
  shortcode's is its text, `{{< … >}}`. Every other placeholder, wherever a string stands
  (code, mathematics, raw content, an HTML comment, an id, a class, an attribute's value, a
  link's address or title, a citation's key, a value of the metadata), is the text it hid,
  as written: an escaped shortcode in code or mathematics keeps its escape.
- **What it leaves alone.** A file with no cell and no shortcode gives exactly the tree
  `markdown-smart` gives; the read-back guard's stored trees are made with the reader.
- **Included files** (#665). Before anything else reads the text, the reader pastes in
  each file a line `{{< include f >}}` names, as Quarto does: Quarto pastes the text before
  anything reads it. Measured with Quarto 1.11.9 (2026-12-13), and done the same way:
  1. **The line** starts with the shortcode and ends with `>}}`, with spaces around it
     allowed, one space after `{{<` and any number before `>}}` (`{{< include _part.qmd >}}`;
     the path may be quoted). With two spaces after `{{<` Quarto stops on an invalid
     shortcode; here the line stays a shortcode, kept as typed. The file is pasted flush
     left wherever the line stands: inside a fenced code block or a cell, and on a line of
     its own indented under a list item, where the pasted text ends the list. A line with a
     list marker or `>` before the shortcode is not such a line: it stays a shortcode, kept
     as typed, and the shortcode's row says it is not expanded. **What follows the
     shortcode on the line** (`{{< include _a.qmd >}} {{< include _b.qmd >}}`, or words) is
     not kept, as Quarto keeps none of it: the file is pasted, and the run says what was
     not kept: "include: the rest of the line after the include of `_a.qmd` is not kept:
     `{{< include _b.qmd >}}`".
  2. **A path** is read from the main file's folder, inside an included file too, and so
     is a path that starts with `/`; `.` and `..` in it are folded.
  3. **An included file may include another.** A file already in the chain of includes is
     a loop: the line stays as typed, and the run says, in `<include>`'s words (#630),
     "include: cycle detected — the include is skipped: `a.qmd → b.qmd → a.qmd`". (Quarto
     1.11.9 crashes there.)
  4. **A file that is not there, or cannot be read** (a folder, a file that is not UTF-8
     text): the line stays as typed, the rest of the document imports, and the run says
     why: "include: could not load `_gone.qmd`: file not found". (Quarto stops.) A byte-order
     mark at the start of a file is dropped, and a Windows line ending is read as a line
     ending, as Pandoc reads its own input.
  5. **A picture** in an included file keeps its path as written, read from the main
     file's folder, as Quarto reads it: found or not found as in Quarto, and a picture not
     found is said as any missing picture is.
  6. **Front matter** at the top of an included file is merged into the document's, as
     Pandoc merges a metadata block it meets in the text, which gives Quarto's result. The
     run says once, naming the file, that it was merged, when Pandoc reads it as one: a
     `---` line followed by a line that is not blank and closed by a `---` or `...` line,
     at the start of the document or after a blank line, and not inside a code block.

  The import gives **one document**: the run says once which files it came from and that
  the split is not kept. **The cap**: at most 64 includes are pasted into one document (a
  file pasted twice counts twice); past that, a line stays as typed and the run says once
  that the cap was reached. The reader reads the files, and writes only the entries of the
  passages it leaves out (below). It keeps where each pasted line came from for those
  entries alone: a warning of Pandoc's names a line of the joined text, not of the file
  the line came from. A stored tree (the read-back guard's) of a file that includes
  others holds the hash of each, so an edit to an included file makes it stale. Keeping
  the split (each file a `.emd` of its own, joined by `<include src>`) is an issue of its
  own (#673).
- **Child documents** (#674; ruled 2026-12-22, replies 58 and 59). A knitr chunk that
  names a child document (`child="part.Rmd"`) stands for that file: knitr knits it and
  puts its output where the chunk stood, in an `.Rmd` and in a `.qmd` whose chunks knitr
  runs, which Quarto renders the same way. In the pass that pastes included files, before
  anything reads the text, the reader pastes each child's text where its chunk stood.
  Measured with knitr 1.51 (rmarkdown 2.31) and Quarto 1.11.9 (2026-12-22), and done the
  same way:
  1. **Where the option is.** In the chunk's header (`{r, child="part.Rmd"}`, with a label
     or none, with spaces round `=` or none) or in its option lines (`#| child: part.Rmd`),
     the line's winning, as knitr reads them. Its value is a quoted string, or `c()` of
     quoted strings, in the header; a string, quoted or not, with a comment after it or
     none, or a list of them, in the lines. One string
     is split at its commas and semicolons, each part trimmed, as knitr splits it
     (`"a.Rmd, b.Rmd"` is two files); a list of several is not. The files are pasted in
     the order given.
  2. **`eval`.** A chunk whose `eval` is false (`FALSE` or `F` in the header, as knitr
     spells it; `false` in the lines) reads no child, as in knitr. It stays the chunk it
     is, an empty listing, and nothing is said.
  3. **A path** is read as the tool of the file's format reads it (ruled 2026-12-22, reply
     59): in an `.Rmd`, from the folder of the file the chunk stands in, as knitr reads it,
     so a child's own child is read from the child's folder; in a `.qmd`, from the main
     file's folder, as Quarto reads it. A path that starts with `/` is read as it stands,
     as knitr reads it, and so is the folder of such a child, for its own children.
  4. **The chunk's own code** (lines that are not option lines) is not kept, as knitr
     ignores it with a warning; the run says so: "child: the chunk that reads `part.Rmd`
     holds code, which knitr does not run; it is not kept."
  5. **The lines that open a child**: where its first line is `---` and a later line is
     too, the lines from the first to that one are not pasted, whatever they hold, as knitr
     leaves them out (measured: front matter, and words between two rules too). knitr says
     nothing of it; the run says so, one line for each child: "child: the lines that open
     `other.Rmd`, from its first `---` line to the next, are not pasted, as knitr leaves
     them out."

  6. **What is not read** keeps its chunk as typed, and the run says why, one line each
     (ruled 2026-12-22, reply 59: nothing vanishes without a word): a child named by R
     code, or one whose `eval` is R code ("child: the chunk names its child document by R
     code, `parts`, which is not run; the chunk is kept as typed."); a file that cannot be
     read ("child: could not load `part.Rmd`: file not found; the chunk is kept as
     typed."); a file already in the chain, and the cap, as for an include. A chunk
     whose `eval` is false keeps its chunk with no line (2).

  The import gives one document: the run says once which files it came from, "as knitr
  pastes them" ("as Quarto and knitr paste them" where a document has both), and that the
  split is not kept (#673). The reader reads `child` and `eval` itself (only these two,
  and only in these forms), a second reading of a chunk's options beside the importer's
  (`chunkOptions`, `cellLineOptions`). One list of chunk headers, each run through both,
  holds the two readings together (`quarto-reader.test.js`): a header the reader reads as
  a child and the importer reads otherwise fails it. A stored tree holds the hash of each
  child, as of each included file.
- **A project's metadata** (#906; ruled 2026-12-23, reply 67). A document of a Quarto
  project takes the metadata of the project's files, as Quarto does: a document "will
  automatically inherit the metadata defined at the project level", and "Document level
  options take priority, followed by directory options and finally project-level options"
  (<https://quarto.org/docs/projects/quarto-projects.html>). The import, before it maps the
  tree:
  1. **Finds the project:** the nearest folder, from the document's own up, that holds
     `_quarto.yml` (or `_quarto.yaml`), as Quarto looks for it, up to the top of the disk.
     With none, there is no project, and nothing more is read. It reads that file, then the
     `_metadata.yml` (or `_metadata.yaml`) of each folder from the one below the project's
     down to the document's own, and the project folder's own only for a document in that
     folder, as Quarto's `directoryMetadataForInputFile` reads them (measured with Quarto
     1.11.9: a document in a subfolder takes nothing from the project folder's
     `_metadata.yml`; #955, the rule from pull request #956). Each is read as Quarto reads YAML: JSON's schema, so a date stays the
     text it is, with Quarto's tag `!expr`, whose value is kept as typed.
  2. **Leaves out what Quarto keeps from Pandoc:** `project:`, `website:` and `about:`,
     which Quarto removes before Pandoc reads the metadata, and `metadata-files:` and
     `metadata-file:`, which name more files (below). It keeps `format:`, whose numbering
     the import reads as of the document's own (Quarto removes it too, and applies its
     options itself), and `book:`.
  3. **Merges them as Quarto does,** in that order, and then the document's own front
     matter (`mergeConfigs` and `mergeArrayCustomizer` in Quarto's `config.ts`, Quarto
     1.11.9): a map key by key; a list with none beside it (`false`, or an empty text,
     which YAML's null is) stays the list; a list with any other value is the two joined,
     a single value as a list of one, without repeats, the first of two equal items kept;
     any other value the later one. Pandoc's `--metadata-file` would let a document's list
     replace the file's (measured, Pandoc 3.10: a document's `keywords` replaced the
     file's), where Quarto joins the two. So the importer writes what each of the
     project's files gives the document (steps 2 and 4), unmerged, into a file in the
     call's own folder, never in the author's, and names it to the reader
     (`ENSCRIBE_QUARTO_PROJECT`, empty for a document of no project), in the one call that
     reads the document. The reader reads each as it reads the document's own front
     matter, with the same options, and merges them and then the document's metadata, as
     soon as it has read the document: before anything reads the metadata. The rule has
     that one place, in the reader. So a passage shown for a value of the metadata
     (`when-meta`; "A passage written for one output") and the second call's texts
     ("Markdown written in an attribute") read the merged metadata, as Quarto's filters
     read it. The file is YAML the importer wrote from YAML it had read, so Pandoc reads
     it as it reads any front matter.

     Two items are equal where Pandoc writes them the same, since the reader has Pandoc's
     reading of each and Quarto compares the YAML. So, where Quarto keeps both, the
     import keeps one of two author maps whose keys differ only in their order, and one
     of `*a*` and `_a_`; and a `0` beside a list is joined to it, where Quarto, for which
     0 is none, keeps the list.
  4. **Reads a path** (`bibliography`, `csl`) from the folder of the file that names it,
     where such a file is there, as Quarto does; any other stays as written.

  The run says once which files of the project it does not read, naming each, as the call
  to Pandoc says what it pasted: a `_quarto.yml.local`, a profile's `_quarto-<name>.yml`
  (which Quarto reads only while that profile is active), a `_variables.yml` (whose
  shortcodes it already says), each file a `metadata-files:` or `metadata-file:` entry
  names, and a project file that is no YAML map. It says nothing of the files it merges:
  they lose nothing. The line is the call's, so a stored tree does not hold it; a row of
  the Quarto table, which would, needs files beside a row's example, which the guard's
  frames do not write.

  A project's `draft: true` shows a block shown `when-meta="draft"`, and hides one hidden
  for it, as Quarto does (ruled 2026-12-23, reply 73; before, the reader decided the
  passages on the document's own metadata, and the importer merged the project's in
  afterwards, in a second call to Pandoc). A document's own `draft: false` wins over the
  project's, as any value of the document's does.

  **What it does not do yet.** A notebook of a project (`.ipynb`, read by Pandoc's own
  reader) takes no project metadata.

  A stored tree (the read-back guard's) of such a document holds the hash of the text the
  import gives the reader for the project (`project-sha256`), as a LaTeX file's holds the
  hash of what Pandoc was given in place of the author's files (`restated-sha256`). So the
  tree is stale whenever the import would give the reader other metadata: when a file of the
  project gives other metadata, when a file that gives metadata is added or taken away, and
  when a file that a path names is put there or taken away, where that changes the path the
  import writes (#943). An edit that changes nothing the reader is given, such as a comment
  or the `project:` entry, leaves the tree as it is. The acceptance set reads the markers of
  each of the project's files (`files`: its `_quarto.yml` and each folder's
  `_metadata.yml`), as of an included file.
- **A passage written for one output** (#825). Quarto shows a block, a span or a code
  block with the class `.content-visible` where its conditions hold, and one with
  `.content-hidden` where they do not; it drops a passage it does not show in its first
  filters, before any reads what the passage holds (`content-hidden.lua`, Quarto 1.11.9).
  The reader does the same for the page Quarto makes for the web, as it pastes
  an included file: the import keeps what that page shows (ruled 2026-12-17).
  1. **The conditions** are the attributes `when-format`, `unless-format`, `when-meta`,
     `unless-meta`, `when-profile` and `unless-profile`; each one given must hold. A
     format holds where Quarto's web page is that format: `html` and `html:js` do, and
     every other name does not (`html5`, `revealjs`, `pdf`, `latex`, `docx`), as
     `isFormat` reads it (measured with `quarto render --to html`). A key of the metadata
     holds where the document's metadata, its project's merged in ("A project's
     metadata"), gives it the value `true` (a dotted key, `a.b`, is a key inside a map); a
     key that is not there, or not `true`, does not. No profile is active: the import
     reads no profile's file ("A project's metadata"), so `when-profile` never holds and
     `unless-profile` always does.
  2. **A passage the page shows** is itself without its class and its conditions, as Quarto
     keeps a span or a code block, and nothing is said of it; a block with nothing else of
     its own is its blocks, in its place, as Quarto gives them. A block with an id, a class
     or an attribute besides is kept with them, and the rows say what they say of it (Quarto
     drops them with the block; the run says so).
  3. **A passage the page does not show** is left out, and the reader writes an entry,
     `QuartoPassageLeftOut`, into the file the call names (`ENSCRIBE_LEFT_OUT`, as the
     filter of Word files does): its condition as the author wrote it (its class and its
     conditions, in their order: `.content-visible when-format="pdf"`) and its line, in
     the file it is in. A row of the Quarto table says it ("The Quarto table").
  4. **The line.** Pandoc's tree gives a passage no line, and the text is not changed to
     carry one (a class cannot hold a placeholder). The reader finds each attribute block
     (`{…}`) that holds one of the two classes in the text, outside code (a fenced block's
     lines and a code span), and pairs the k-th of a condition with the k-th passage of that
     condition in the tree, in the order of the document, where the text holds as many as
     the tree; else it names none of them at a line, and the run names them without one, as
     a piece of LaTeX is placed ("LaTeX written in Markdown"). The pasting of included files
     keeps where each line came from, so a passage in an included file is named at its line
     in that file ("(`_part.qmd`, line 3)"). A condition said at several lines is said once,
     with them all ("(3 times, lines 22, 38, 40)").
  The rule is Quarto's, and it holds in an `.Rmd` too, since an `.Rmd` is read as Quarto
  reads it ("The R Markdown table").

It needs the Pandoc features Quarto's own reader needs (a custom reader that takes
extensions, and `pandoc.read` given text under a name), as the project's Pandoc, 3.10, has them. What the reader
does not keep is not Pandoc's and not a row's: the number of backticks of a cell's fence,
its indentation in a list item, the spaces around its braces, and the space or comma
after its language. Pandoc keeps none of these for any fence, and knitr and Quarto read
a cell the same whichever was written.

The reader hands on the options Pandoc gave it for the file (every one Pandoc's reader
options hold, the extensions on and off among them, as Pandoc lists them: the reader names
none, so one Pandoc adds is handed on too), in the metadata entry `enscribe-reader-options`
of the tree it returns, which the import takes out at once. Beside its `Reader` it has the
reading of a text (`ReadText`): the same pre-pass, Pandoc's reading and placeholders put
back, with none of the document's steps (no file pasted in, no options handed on), and its
passages decided by the metadata it is given: the second call reads the
Markdown written in an attribute with the same reader and those same options ("Markdown
written in an attribute"), so the options are stated once, in the reader's name the table
gives (`reader: quarto.lua-smart`).

### The R Markdown table

An `.Rmd` is read as Quarto reads it: Enscribe's Quarto reader reads knitr's chunks and
inline expressions ("The Quarto reader"), and every row of the Quarto table applies.
bookdown, the R package that numbers and cross-references most R Markdown documents,
adds forms of its own, which Quarto does not read and shows as typed. `rmarkdown.yaml`
extends the Quarto table and reads them (ruled on #187, 2026-12-13); in a `.qmd` they
stay as typed, as Quarto shows them.

- **`reader`** is `quarto.lua-smart`, the Quarto table's, named again: a file's reader
  is its own ("`extends`").
- **`labels`** is `[quarto, target]` ("`labels`"; ruled 2026-12-22, #838). An author may
  write an `.Rmd` in Quarto's forms, since Quarto renders it too, and in bookdown's. A label
  that begins with one of Quarto's prefixes is read as Quarto reads it: `fig-cup` is
  `fig:cup`, `@fig-cup` is a reference to it, and the figure is numbered. Every other label
  is renamed by the element it names, as LaTeX's are (`target`): bookdown labels a chunk's
  figure `fig:` and the chunk's label, writes an equation's label `(\#eq:…)`, and gives a
  section its id with no prefix, so no map of prefixes reaches every label (a section's
  has none, and a reference to a section reaches it only by `sec:`). `eq:cooling` on a
  display is `eqn:cooling`, a section's `methods` is `sec:methods`, a chunk's figure keeps
  `fig:curve`; every reference to it follows. A citation whose key has none of Quarto's
  prefixes is a citation, as in bookdown, whose references are `\@ref(…)`. An element's
  label is an id that begins with a prefix the map gives its element (`fig-heron`), or with
  its own prefix and a colon (`fig:heron`), as a renamed label does: a figure or a table
  whose id is neither (`{#heron}`) is not numbered, as the Quarto table's `figure-other-id`
  and `table-other-id` say, and as bookdown and Quarto leave it.
- **`\@ref(x)`** (the row `bookdown-ref`). Pandoc gives it as the word `@ref(x)`: the
  backslash keeps it from being a citation. It becomes `<xref @x format=number>`, its
  target renamed by `labels`: bookdown prints the number alone, and the author writes
  the word before it. What the same word holds before or after it (a closing
  parenthesis, a full stop) stays beside the reference. A word is Pandoc's text, which
  needs no main row: one that meets no row is the words ("The table of Pandoc's tree").
  A reference to an equation, a label a math display's `(\#…)` gives, is written in
  parentheses, wherever it stands (the row `bookdown-ref-equation`, decided with
  `bookdown-ref`, says so for a word that holds one), as bookdown prints it: its
  references print the number of an equation in parentheses, `(1)`, and the number of a
  figure, a table, a section or a theorem bare (bookdown 0.48.1's source: `ref_to_number`
  in `R/html.R`; in LaTeX it writes `\eqref`). LaTeX's `\eqref` is read the same way
  (`latex-eqref`). bookdown decides by the label's prefix, `eq:`, which it requires of an
  equation's label; the import decides by the display, so the two differ only on a
  reference to an equation label the document does not give, which bookdown prints
  `(??)` and the import as Enscribe's missing-target mark, bare. Parentheses the author
  typed round the reference stay, as bookdown keeps them: `(\@ref(eq:a))` prints
  `((1))`.
- **`(\#eq:x)` in a display.** Pandoc gives a math environment in Markdown as raw TeX,
  which is read as LaTeX ("LaTeX written in Markdown"). bookdown's label in it is given
  to the reader as `\label{eq:x}`, as bookdown writes it in LaTeX, so it is the display's
  id, renamed by `labels`, as a `.tex`'s is. A display that holds more than one (an
  aligned display, a label to each row) is read as every display with several labels is
  ("The table of Pandoc's tree"): one id, its first, and a reference to another label
  reaches the display and prints its number (#541).
- **A chunk that draws a figure** (the row `bookdown-figure-chunk`). A chunk whose
  options, its header's or its option lines' (`#| fig.cap: "…"`, `#| label: curve`;
  "Code cells", #740), give a caption, `fig.cap` (`fig-cap` is the same option), is a
  figure, whatever the caption is written as, words or R code, and whatever the chunk is
  named (ruled 2026-12-22, reply 61, #883), unless its options say that no picture is
  shown, by the test the Quarto table's row asks too ("Whether a cell shows a picture",
  "The Quarto table"; Ariel's addition to reply 61): such a chunk is no figure, whatever its
  caption, and stays a listing. bookdown numbers every other chunk with a caption, so a
  bookdown paper keeps bookdown's figure numbers; the import makes one figure of each,
  since whether its code draws a picture, or how many, cannot be known without running
  it. The figure is numbered, labelled
  `fig:` and the chunk's label, and holds the chunk's listing where the picture would be
  (ruled on #187, 2026-12-13), one element. A caption in words is its caption, its words
  as written. A caption written as R code gives no words, since the import runs no code:
  the figure has its number and no caption, and the code stays where it is written,
  among the chunk's kept options, so that an export writes it back. The run says so
  (`quarto-cell-caption-code`, "A caption written as R code", "The Quarto table"). The row maps: the chunk also takes the Quarto table's
  `cell`, which adds to the listing, and its line says what is lost (the code is not run,
  so what it draws is not on the page), once, as for every chunk. A chunk with no label is
  labelled as knitr labels it, `unnamed-chunk-` and its number among the document's chunks
  with no label, so that it is numbered as bookdown numbers it. The label and the caption
  read from its option lines leave the listing, as its header's are not shown. A chunk
  named as Quarto names a figure as well (`fig-flow, fig.cap="…"`) meets the R Markdown
  table's `rmarkdown-cell-fig` too: the two rows make one figure, and are taken together.
  The figure is Quarto's, `fig:flow` by Quarto's map, and bookdown's label for it,
  `fig:fig-flow`, is its other label, so that `\@ref(fig:fig-flow)` and `@fig-flow` reach
  the one figure (ruled 2026-12-22, reply 59: a bookdown paper that names its chunks
  `fig-…` keeps its references). `rmarkdown-cell-fig` states the Quarto table's
  `quarto-cell-fig` in R Markdown's words, and overrides it: a chunk labelled `fig-…` is a
  figure only where `bookdown-figure-chunk` makes it one, so a chunk with no caption stays
  a listing and takes no number bookdown does not print (ruled 2026-12-22, reply 60). Its
  case is `bookdown-figure-chunk`'s, and the label: one row decides whether a chunk is a
  figure (reply 61). It stays a row of its own because only a row with the `from` and the
  `variant` of Quarto's keeps Quarto's rule, that a figure's label alone makes a figure,
  out of an `.Rmd` ("`extends`"). bookdown's label reaches every figure a chunk makes in
  an `.Rmd`, whatever its caption is written as: it is the figure's id, or its other label
  where Quarto's map names the figure. A reference to it is to a label the document gives,
  not to what code makes.
- **A reference to what code makes** (the row `bookdown-ref-to-code`, decided with
  `bookdown-ref`). A table that code makes (`knitr::kable(…, caption = "…")`) has its
  rows and its caption in R code, out of reach without running it: no element carries
  its label. A reference whose target is no label the document gives (an id, a
  display's `(\#…)`, a chunk's figure's), and whose target after its first colon is the
  label of a chunk that stays a listing, shows Enscribe's missing-target mark, and the
  run says why.
- **Section numbering** (the row `output-number-sections`). `output:` names the format R
  Markdown renders with, the first where it names several; Pandoc's tree keeps the keys
  of a map in alphabetical order, not as written, so the first in that order is read.
  The sections are numbered
  when that format's `number_sections` is true (read as R reads its YAML: `yes`, `true`
  and `on` are true, `no`, `false` and `off` false, in any case; Pandoc reads `yes` as
  a word) or, where the author does not set it,
  when the format numbers them unless told not to: a format on the list
  `numbered-outputs`. The row writes `<config number-sections=true>` then, and nothing
  otherwise, since Enscribe numbers no section unless told. The rest of the format is not
  imported, and the run says so. The list holds bookdown's formats that number their
  sections, every one but its fragments, notebooks, vignettes, slides and `tufte_html2`
  (bookdown 0.48.1's source); R Markdown's own formats number none (rmarkdown 2.31).
- **The packages an output uses** (`output-packages`; #908, "The macro file", condition
  3). A format of R Markdown that defines a LaTeX package's commands for the author,
  whether it renders through LaTeX or not, is named with the packages it uses. An R
  Markdown file uses the packages of every format its `output:` names, and the LaTeX
  written in it is read with those packages' lines of the macro file. rjtools' three
  article formats define the R Journal's commands: `RJournal.sty` for the PDF, the same
  commands for the web page.
- **bookdown's own forms** (#700; ruled 2026-12-23, replies 66 and 69, the proposal's
  `bookdown-forms`). bookdown reads four forms of an `.Rmd` that Quarto shows as typed
  ("Markdown extensions by bookdown", "Tables":
  <https://pkg.yihui.org/bookdown/markdown-extensions-by-bookdown.html>,
  <https://pkg.yihui.org/bookdown/tables.html>). The reader reads them as bookdown does, for
  an `.Rmd` only (a `.qmd` keeps each as typed, as Quarto does), each at the step bookdown
  reads it at: a theorem chunk before Pandoc reads the text, as knitr writes it; the rest
  on Pandoc's tree, as bookdown reads them on what Pandoc made, so that a table laid out
  by its columns, a code span and a code block stay as Pandoc read them. Every line keeps
  its place.
  1. **A theorem written as a chunk**, ` ```{theorem, cool, name="Decay"} `, the form
     bookdown "still works, but we do not recommend": before Pandoc reads the text, its
     header becomes a block of the kind, ` ::: {.theorem #cool name="Decay"} `, at the
     chunk's own indentation, and its closing fence the block's, as bookdown's
     `fence_theorems()` writes it; its lines are then Markdown. The kinds are bookdown's:
     theorem, lemma, corollary, proposition, conjecture, definition, example, exercise,
     hypothesis, and proof, remark and solution.
  2. **A theorem's block, by its class** (`::: {.theorem #pyth name="Pythagoras"}`): its id
     is the label bookdown refers to it by, its kind's prefix and its own label
     (`thm:pyth`; `prp:` for a proposition, `exm:` for an example, as bookdown's table of
     kinds gives them); an id already in Quarto's form (`#thm-pyth`) is left for the
     Quarto table's rows. A reference `\@ref(thm:pyth)` then reaches it, and both are
     renamed by the element they name (`labels`), so `prp:x` comes back `prop:x`. The R
     Markdown table's rows read the block by its class, as the LaTeX table reads an
     environment's: theorem, lemma, corollary, proposition, definition and example make
     the statement, its `name=` the name, and a case of each says what else the block
     carries that is not kept, as the Quarto table's statements do; conjecture, exercise
     and hypothesis, which Enscribe has no element for, keep their text, headed by their
     word, and the line for a statement of a kind with no element says it (#655). proof,
     remark and solution are read by the Quarto table's rows, by their class, and bookdown
     numbers none of them; solution, which Enscribe has no element for either, keeps its
     text headed by its word and is said in the same way. bookdown numbers theorems by
     chapter or section; the page numbers them in Enscribe's one series (#528). Whether
     bookdown numbers a theorem with no label was not measured (bookdown cannot be run
     here); the import numbers what is labelled.
  3. **A table's label in its caption,** `Table: (\#tab:rates) Rates of cooling.`: the label
     at the start of the caption is the table's id and leaves the caption, unless the table
     has an id already. A caption that held only the label is none.
  4. **A text reference:** a paragraph of one line, `(ref:cupcap) A cup that holds *hot*
     coffee.`, defines one, and is not kept. `(ref:cupcap)` anywhere else in the words of
     the document, its metadata, a table's cells and a caption included, is that text,
     its markup kept; in a chunk's caption, in its header or its `#|` lines, it is that
     text as Markdown, which the caption is read as. A code span's and a code block's
     text, and a chunk's code, stay as they are. A text reference that no paragraph
     defines stays as typed.
  5. **The appendix:** after a first-level heading whose title starts `(APPENDIX)`, "all
     chapters after this header are appendices". The heading is read as LaTeX's
     `\appendix`, which an `.Rmd` may hold and the LaTeX table reads ("LaTeX written in
     Markdown"): it shows nothing, and each first-level heading after it is an appendix.
     That the heading's words are not shown follows `\appendix`, not bookdown: the page
     read, "Markdown extensions by bookdown"
     (<https://pkg.yihui.org/bookdown/markdown-extensions-by-bookdown.html>), says what
     the heading starts, and not whether bookdown's HTML shows its words. bookdown could
     not be run here to see; whoever can run it settles the question by building a book
     with such a heading.

  Not read: an aligned display with a label on each row (#700, which needs a ruling on
  the tie rule); a book's `# (PART) …`; and the forms in a file `--from rmarkdown` reads
  whose name does not end in `.Rmd`, since the reader knows an `.Rmd` by its name.

### The LaTeX table

`latex.yaml` extends the table of Pandoc's tree and reads with `latex-auto_identifiers`
(`reader`): in LaTeX, quotation marks and dashes are markup, so Pandoc's smart reading is
kept, and a heading has an id only where the author wrote a `\label` (a LaTeX author
cannot link to any other). Its labels are renamed by their target (`labels: target`). It
holds LaTeX's conventions as Pandoc's LaTeX reader hands them over (Pandoc 3.10), and
they are the forms the LaTeX export writes: an equation environment with its `\label`,
`\ref` after the word Enscribe prints, LaTeX's own theorem environments, ids unchanged.

**What a thing is, not how LaTeX set it.** LaTeX mixes the two: a theorem environment
says that a statement is a theorem, and `\vspace`, `\centering`, `\noindent`, a
figure's `[h]` placement or a column's `lrc` say how LaTeX is to set it on the page.
Enscribe does not mix them (`DESIGN.md`: the vocabulary holds what a document is; how
it is displayed is the display ladder's and the themes'). So the import carries what each thing is, and leaves
how LaTeX was told to set it. A typesetting command that is left is still reported,
as every loss is: by the row that takes its node (a figure's placement, a table's
alignment), or, for a command Pandoc skips before its tree, by the row that takes its
entry of Pandoc's log (below).

- **The document.** An article numbers its sections, and LaTeX numbers its displays,
  captioned figures and tables, and statements by their environments ("Numbering on
  import"): the row keyed by the document, `Pandoc`, sets `number-sections`, and
  `number-equations`, `number-figures`, `number-tables`, `number-theorems`,
  `number-definitions` and `number-examples`, in the document's `<config>`. A figure or a
  table with no `\caption`, which LaTeX does not number, carries `-numbered`
  (`latex-figure-uncaptioned`, `latex-table-uncaptioned`). Pandoc's LaTeX template
  says the document's own setting in its preamble, and the export writes it there
  (#536): `\setcounter{secnumdepth}{-\maxdimen}` for a document that numbers no sections,
  `\setcounter{secnumdepth}{5}` for one that numbers them. A row keyed by each exact line
  (`SkippedContent[contents=…]`) sets `number-sections` (`false`, `true`), which wins over
  the document's row, and says nothing: the preamble's line is read, not lost (ruled
  2026-12-13, item 9 of L4). Any other `\setcounter{secnumdepth}{…}` (an author's own) is a
  setting of the preamble, counted as any: a row of the preamble is said only for an
  entry no row of its own takes.
- **Displays.** LaTeX numbers a display by its environment. A display with no
  environment (`\[ … \]`, `$$ … $$`) or with a starred one (`equation*`, `align*`) has
  no number. A `\label` in the TeX is the
  display's id, and leaves the TeX, as in every format (the rows of Pandoc's tree, "A
  `\label` in a display's TeX"). Every row ending in `\nonumber` or `\notag` makes it
  unnumbered. These map. A `\tag` is printed by the display, which has no number of
  Enscribe's, and a reference to it prints its label; several labels give one id, the
  first, and a reference to another reaches the display; an environment LaTeX numbers
  row by row (`align`, `gather`), with more than one numbered row, has one number
  (#541). These degrade.
- **References.** Pandoc gives each reference link its command (`reference-type`) and
  its label (`reference`). `\ref` (and `\vref`) is `<xref format=number>`, after the
  word the author typed; `\eqref` is the same in parentheses, as it prints; `\autoref`
  and `\cref` are `<xref>`, which prints Enscribe's word; `\cref{a,b}` is one `<xref>`
  for each label, "and" before the last, as cleveref joins them. These map. `\Cref`'s
  capital is not kept (#558): it degrades. `link-attributes` does not count Pandoc's two
  reference attributes as lost. A reference the export writes (the word Enscribe
  prints, then `\ref`: `equation \ref{eqn:sum}`) comes back as that word, as text, and
  `<xref format=number>`: the page reads the same, but the link holds only the number, so
  the export row's round trip degrades. The reader does not take a word back into the
  reference (ruled 2026-12-13): an author's own `Equation~\ref{…}` keeps the word typed.
- **Theorems and proofs.** Pandoc gives a theorem environment as a block whose class is
  the environment's name and whose id is its label, and prints its name, number and
  title at its head (in bold, or in italics in amsthm's remark style). A row for each
  of Enscribe's statement elements (`theorem`, `lemma`, `corollary`, `proposition`,
  `definition`, `example`, `remark`) and for `proof`, which Enscribe's export writes and
  so its import reads back (ruled 2026-12-13), makes the element: the label its id, the
  title its name, as content (#850); what
  Pandoc printed is taken in, and the italics Pandoc gives a statement in amsthm's plain
  style. `proof` is `<proof>`, its title its name, and Pandoc's closing box taken in;
  a title holding a reference keeps it. An environment the author named otherwise is
  read by the word Pandoc printed at its head ("Selectors", `statement-words`; #905):
  `\newtheorem{thm}[prop]{Theorem}` makes a `<theorem>`, its label its id, and a
  reference to it reaches it. An environment of a name no
  row knows, whose head prints no statement's word (a theorem-like block: Pandoc prints a name and a number in bold at its
  head), keeps its printed text, as any block Pandoc's table does not keep, and loses its
  label; its row's line names the environment (`conjecture`), so a reference to it,
  which shows Enscribe's missing-target mark, is explained. A name Enscribe has no element
  for joins the table only where real papers use it (ruled 2026-12-12).
  An environment of a name with no star is numbered, as LaTeX numbers it and Pandoc
  prints it (ruled 2026-12-11: LaTeX's numbering comes from Pandoc), by the document's
  line; `remark`, which has no setting, says so on the element (`numbered=true`). A proof
  LaTeX never numbers, and Pandoc gives it no label of its own (a `\label` inside it is a
  point in its text), so the rule leaves it unnumbered. Pandoc prints
  a number for an author's `\newtheorem*{remark}` too, and gives the same tree as for
  `\newtheorem{remark}` (measured), so its line says which: the view sees such a block
  starred ("Selectors"), and it comes in unnumbered.
  Enscribe counts theorems, lemmas, corollaries and propositions in one series, and
  definitions, examples and remarks each in a series of its own, through the whole document
  (the engine's counters). An author's `\newtheorem` lines say how LaTeX counts them:
  `\newtheorem{thm}[prop]{Theorem}` in the series of `prop`, `\newtheorem{thm}{Theorem}`
  in a series of its own, `\newtheorem{thm}{Theorem}[section]` again in each section. The
  importer reads those lines from the source, with the parser of "Restated forms", and with
  them aliascnt's `\newaliascnt{lemma}{theorem}`, by which `\newtheorem{lemma}[lemma]{Lemma}`
  counts in the theorems' series. A line's kind is its environment's name, where that is a
  statement's, else its word's; a line of any other word is no kind, but it counts in its
  series all the same, and a starred line counts nothing. A series differs from Enscribe's
  when it starts again in each section, when it counts with a counter that is no line's
  (`[equation]`), when it holds a line of no kind (a claim in the theorems' series: LaTeX's
  next theorem is one higher), when its kinds are not all of one of Enscribe's series, or
  when a kind of it shares Enscribe's series with a kind of another. The run says so once,
  naming each line of a series that differs (`latex-statement-counters`): a statement's
  number on the page can then differ from the one LaTeX printed. How an author could choose
  the counters is #528.
  A starred environment (`theorem*`) is one LaTeX does not number; the export writes one
  for a statement the page does not number (a `remark`, by default). Its block is seen as
  its element's class with `starred` ("Selectors"), as is the block of an environment of
  a statement's own name that a `\newtheorem*` line declares; and its row, a case of its element's
  own (`Div.remark`, starred), adds `numbered=false` to the element that row makes. The
  starred rows and `latex-remark-numbered` are decided together ("Cases decided
  together"), by the block's class and its star: at most one holds for a block, and rows
  of different elements that set `numbered` apart would otherwise tie. Pandoc prints a number at its head all
  the same; it is taken in with the head. A proof's title `Proof (X)`, which the export
  writes for a proof named X (the head the render composes), is read back as the name X:
  the parentheses round the whole title after "Proof" are its, not the name's. A title
  with no "Proof" before it (`\begin{proof}[(sketch)]`) is kept as typed.
- **What the reader leaves out (#647).** Pandoc's LaTeX reader skips a command it does
  not know, and an environment it does not know with all it holds. It cannot load a
  package, and it does not use an author's second definition of a command. It says
  these things only in its log. Each entry is a node named by its type, and a row of
  this table takes it:
  - `SkippedContent`, in the body, is a loss: one line for each command, with its
    count and its lines. **The line shows what went** (ruled 2026-12-16, #744): the
    command with what it held (`\framebox{these words}`,
    ``\resizebox{\textwidth}{!}{% \begin{tabular}{lr} Apple & 1…``), since the name
    alone does not say that words or a table went with it. It is the text Pandoc hands
    over: as typed, but that the author's own commands in it are already replaced by what
    they stand for. It is set on one line, and cut after 80 characters (`…`); a backtick
    in it, LaTeX's opening quotation mark, is shown as that mark (`‘`), since the line
    sets the text in backticks. A command that held several things has one line still,
    which shows the first three, then how many more. Pandoc can log one command twice at
    one place, where it reads a stretch twice: one place of the source counts once. An
    environment Pandoc does not know is one of two things
    (measured, Pandoc 3.10). One whose content Pandoc keeps, as a block of the
    environment's class (`landscape`, `spacing`), gives an entry for its `\begin{…}` and
    one for its `\end{…}`. It is said by its own row, named by its `\begin{…}`, with its
    count and the lines of its `\begin{…}`: the environment is not kept, and what it
    holds is imported as it stands, but for a caption of its own. Pandoc drops a
    `\caption` written straight in such an environment, its label with it, and logs
    nothing of it (`algorithm`; #746, for Pandoc's tracker, #654), so the line says so of
    every such environment, whether it has one or not. (`table*` and its kind are no such
    environment: "Restated forms".) Its
    `\end{…}` is part of that line, not a command of its own. One Pandoc reads as
    verbatim (`tikzpicture`) gives one entry holding it whole: it is left out with all it
    holds, shown as any command is. In the preamble, an entry is a setting, how LaTeX was
    told to set the document: one line in the run, naming the commands, counted.
  - `CouldNotLoadIncludeFile` for a package or a class (`.sty`, `.cls`) is a setting:
    one line in the run, counted. A command of the package that Enscribe does not
    read is reported where the body uses it. For any other file (`\input`,
    `\include`), it is a loss: one line for each file, with its line.
  - `MacroAlreadyDefined` for a command the macro file defines is the case of
    condition 4 ("The macro file"). Any other is a command the document defines twice:
    the second definition is not used. One line for each command, with its line.
  - `Restated`, which is the importer's own entry, not Pandoc's, is a form Pandoc would
    misread and was given as another ("Restated forms"): one line in the run, naming the
    forms, counted.
  - A command whose meaning the document carries otherwise has a row of its own, keyed
    by the command (`SkippedContent[command=\maketitle]`), which takes it and says
    nothing; no list of commands is in code. `\maketitle` is the title, authors and date
    the page prints at its head, from `<meta>`. `\tableofcontents` sets `toc` in the
    document's `<config>`, as Quarto's `toc: true` does (ruled 2026-12-13: a typesetting
    command whose meaning Enscribe already carries is no loss). A row of the log that
    maps sets its setting where its `to` is the document's `<config>`, and builds nothing
    otherwise: its `to` names the element that carries the command's meaning.

  **Where an entry stands.** Pandoc's log places an entry where it finished reading the
  command (its line and column), and that is the line the run gives. An entry of the
  main file stands in the preamble when it is placed before `\begin{document}` (above
  its line, or on its line at or before its column), and in the body otherwise. A file
  with no `\begin{document}` (a chapter that another file reads in) is all body. An entry of
  a package or a class stands in the preamble. An entry of another file stands where
  the main file reads that file in (`\input`, `\include`, `\subfile`, by its name with or
  without `.tex`), and one of a file that such a file reads in stands where that file
  does; a file none of them names stands in the body. The line names the file
  (`part.tex, line 1`). What the importer reads of the source for this, where
  `\begin{document}` is and the lines that read files in, it reads with the parser of
  "Restated forms".

  A line names at most ten lines, or ten names, then says how many more. Pandoc's own
  warning for an entry a row takes (a missing file, a command defined twice) is not
  said again in Pandoc's words ("The call to Pandoc"). An entry of a type with no row
  is not read. A warning among those reaches the run in Pandoc's words, as before. The
  tree holds no positions, so a command that is left out leaves a line in the run,
  not a mark where it stood (#546).
- **Comments (#652).** Pandoc's reader drops a comment before its tree and logs
  nothing. The importer counts the comments of the document's body, in the main file (all
  of a file with no `\begin{document}`) and in each file read in there: a `%` to the end of
  its line, as the parser of "Restated forms" finds it, so `\%` and a `%` in literal text
  are none. The row keyed by `Comment` says one line, counted, with their lines, when there
  are some. The preamble's comments are not counted: the preamble is not carried, and its
  settings are said above. An author's own command that takes its text literally is not
  known for one, and a `%` in it counts as a comment.
- **A note's words written apart from its mark** (`\footnotetext`; #766, ruled 2026-12-22,
  reply 59). Pandoc keeps some and drops others, and logs nothing of it. Measured with
  Pandoc 3.10 on files of my own, it pairs them by a count of notes: each `\footnote` and
  each `\footnotemark` with no number adds one; a `\footnotetext` is filed under its number
  (`\footnotetext[3]{…}`), or under the count where it stands; and each mark (`\footnotemark`
  at the count, `\footnotemark[3]` at its number) takes the last words filed under its
  number. A number in brackets is read as Pandoc reads it (measured): digits, with spaces
  before them or none, are that number (`[03]` and `[ 3]` are 3); any other text (`[3 ]`)
  is a key of its own, which only a mark with the same text has. Words filed under a
  number no mark has (written before any mark, after a
  `\footnote`, or under a number no mark gives) are dropped, and so are words that later
  words under the same number replace (two sets of words after two marks: the first is
  dropped, though LaTeX prints both). Pandoc reads no `\addtocounter` or `\setcounter`,
  and neither does this count. The importer reads the same count, over what Pandoc reads
  (found by the review, measured): the body, in the main file and in each file read in
  there, where it is read in, and in each LaTeX piece of a Markdown file; the author's own
  commands (`\newcommand`, `\renewcommand`, `\providecommand`) where they are used, as
  Pandoc expands them, and not where they are defined; not mathematics, where Pandoc
  keeps the TeX, nor what Pandoc's log says it skipped (`SkippedContent`: a `tikzpicture`,
  and a mark in it). The row keyed by `NoteWordsDropped` says one line, counted, with the line
  of each `\footnotetext` whose words are dropped, when there are some. The words are not
  carried: that needs LaTeX's own count followed through the document, which waits (#766).
- **The list of references** (ruled 2026-12-13). A log row cannot keep the list's place:
  the tree holds none. So `\printbibliography` and `\bibliography{…}` each leave a mark,
  by a line of the macro file: `\printbibliography`'s a mark that carries its options'
  text (`\hypertarget{enscribe:printbibliography}{#1}`), `\bibliography`'s a mark that
  then hands its argument on to `\addbibresource`, so Pandoc reads its libraries as it
  reads `\bibliography`'s (measured: `{a,b.bib}` gives `a.bib` and `b.bib`). Each mark's
  row builds `<bibliography />` where the mark stands, and the rules of "The list of
  references" apply unchanged: the mark is the list's place, as a `refs` block is, judged
  by the blocks beside it ("A mark ends its paragraph", below); the heading before it heads it where
  it is the whole of a section of its own; a list placed elsewhere than where it stands
  says so; a second list is shown again, as a second `refs` block is. A list's own heading is Enscribe's, as
  `\printbibliography` prints its own, so no line says it. The options are not read: the
  run names them in one line (`title={Works cited}`), as the mark carries them.
- **The citation style does not come back.** The export writes it only as an option of a
  package (`\usepackage[style=…]{biblatex}`), which Pandoc's tree and log both drop, and
  the importer reads no option of a package (ruled 2026-12-13). The export's `cite` row
  says so; the line that names `biblatex.sty` already says the package is not read.
- **A mark ends its paragraph** (ruled 2026-12-13). A mark whose row makes a block stands for
  a place among the blocks (`\appendix`'s, the list's), as LaTeX starts what the command
  begins as a block wherever it stands, with a blank line before it or not. (A mark whose
  row makes words, or an element that sits in a line of text (`source_position: inline`,
  `shape-tokens.md`), as a package's command that prints words does, stays in its
  sentence: "A package's commands that print words".) So such a mark ends
  the paragraph it stands in: the words before it are a paragraph, the mark stands there
  as a block of its own, and words after it are another paragraph. One rule for every
  such mark: a list written on the line after a paragraph keeps its place, and no line is said
  where it stands where the author wrote it. Only a file read with a macro file has marks:
  in Markdown a span whose id begins `enscribe:` is the author's own, and its paragraph
  stays one. What the rule reads, measured with Pandoc 3.10:
  - **A mark in a brace group** (`{\small\printbibliography}`) stands in the paragraph, as
    the group is opened ("The table of Pandoc's tree").
  - **What stands between words goes with the mark**: a space, a line's end, and a line
    break (`\\` before the command ends no line, since the paragraph ends there).
  - **A mark inside an inline is no place among the blocks.** In emphasis or a link, or in
    a heading's title, the paragraph does not end there; the list is placed after the
    last section, and the mark's moved row says so.
  - **What builds nothing is not "anything after" a list**: a paragraph of spaces and
    spans that hold nothing (a `\label` on the line after the command). The list at the
    end with a `\label` after it stands where it was written, and nothing is said.
- **Appendices (#659).** `\appendix` is one line of the macro file ("The macro file"). It
  sets the reserved label `enscribe:appendix`. The row keyed by that span
  (`latex-appendix`) writes nothing where it stands. Each first-level heading after it
  is an `<appendix>`, by the table of Pandoc's tree's own row (`header-appendix`), as
  after a Markdown file's `\appendix`. An author's own `\renewcommand{\appendix}` is
  read as the author defined it, and the headings after it stay sections.
- **A package's commands that print words** (#908; ruled 2026-12-23, reply 72). Pandoc's
  reader does not load a package, so a command a package defines and Pandoc does not know
  is left out with all it holds, and said ("What the reader leaves out"). Where a package
  defines commands that print words in a sentence, the table has a group of rows for it,
  each with its line of the macro file ("The macro file", condition 3), given only to a
  document that uses the package. Each mark stays in its sentence (it makes no block:
  "A mark ends its paragraph"), and its row says what its words are, in the vocabulary's
  own terms: by what the command means, not by how the package sets it. LaTeX mixes
  meaning and typesetting; Enscribe does not (Ariel's rule). So where the package prints
  bold or italic only to set a name apart, the element says that (`<b>`, `<i>`), not
  importance or stress (`<strong>`, `<em>`), and a typeface, quotation marks or capitals
  the package adds are typesetting, which the row does not keep. A command that links its
  words holds its mark inside the package's own link (condition 2): the page has the link,
  and the element inside it.

  **The R Journal's style** (`RJournal.sty` v0.17, 2025/10/05, as rjtools ships it:
  <https://github.com/rjournal/rjtools/blob/main/inst/rmarkdown/templates/rjournal/skeleton/RJournal.sty>).
  A LaTeX file uses it with `\usepackage{RJournal}`; an R Markdown file with an output
  format of rjtools (`rjournal_article`, `rjournal_pdf_article`, `rjournal_web_article`;
  <https://rjournal.github.io/rjtools/reference/rjournal_article.html>), which the R
  Markdown table's `output-packages` names. Its rows, `rjournal-<command>`:

  | Command | What the style prints | What it is on the page |
  |---|---|---|
  | `\code`, `\env`, `\command` | the words in typewriter, ligatures off | `<inline-code>` (HTML's `<code>`), the words as typed |
  | `\kbd`, `\key` | typewriter (`\key` in capitals) | `<kbd>`, the words as typed |
  | `\samp` | typewriter, in quotation marks, ligatures off | `<samp>`, the words as typed |
  | `\option` | as `\samp` | `<kbd>`, the words as typed: an option is what a user types (reply 77) |
  | `\var` | slanted | `<var>` |
  | `\dfn` | slanted | `<term>`, the vocabulary's element for a term being introduced or defined |
  | `\strong` | bold | `<strong>`: the command itself says importance |
  | `\pkg` | bold | `<b>`, a name set apart |
  | `\CRANpkg`, `\cpkg` | bold, a link to `https://CRAN.R-project.org/package=` and the name | that link, holding the name in `<b>` |
  | `\BIOpkg` | bold, a link to Bioconductor's page of the package | that link, holding the name in `<b>` |
  | `\ctv` | italic, a link to `https://CRAN.R-project.org/view=` and the name | that link, holding the name in `<i>` |
  | `\email` | typewriter, a `mailto:` link | that link, holding the words |
  | `\file` | sans-serif, in quotation marks | `<inline-code>`, the words as typed |
  | `\acronym` | the words | the words |
  | `\R` | "R" | "R" |

  Each row maps: nothing the author meant is lost. `\address` sets a block of the front
  matter, and `\url` is the `url` package's, which Pandoc reads; neither is in the group.
  A document that does not use the style, and has a `\code` or a `\pkg` of its own, gets
  no line of the group: its command is the author's, read as the author defined it, or
  left out and said where the author did not define it.

### The Word table

`word.yaml` extends the table of Pandoc's tree. A `.docx` is read by it, with Pandoc's
reader `docx+citations`. Word mixes what a thing is with how it is set, as LaTeX does, and
Enscribe carries the first: every row of Pandoc's tree applies, and the table's own rows
say what Pandoc's reader of Word files leaves out (#677, #706; ruled 2026-12-14). Measured
with Pandoc 3.10.

- **What the reader leaves out, and does not log.** Pandoc's reader leaves these out of its
  tree and says nothing of them, in its log or to the terminal. A filter that the call gives
  Pandoc for a Word file ("The call to Pandoc") reads them from the file, beside the reader, and adds them to the tree's log as entries of Enscribe's own types. Each is
  taken by a row of this table, as an entry of Pandoc's log is taken by a row of the LaTeX
  table. An entry holds its `type`; a `path`, a `name` or its `words`, what its line names; and, where
  the filter counted, a `count`. The tree itself is Pandoc's: an entry reports, and adds nothing
  to the document. The filter reads each part of the file but Word's store of building blocks
  (`word/glossary/`), which is no part of the document.
- **Tracked changes** (the row `word-review-markup`, keyed by `ReviewMarkup`). The document is
  read as if every change were accepted, which is how Pandoc reads it: an insertion is kept,
  a deletion is left out, a paragraph whose mark was deleted joins the next one, and moved
  text stands where it was moved to. **Comments** are left out. One line in the run says both,
  with the count of each kind there is: "Tracked changes are read as accepted, and comments are
  left out: 5 insertions, 3 deletions, 2 comments." Insertions and deletions are counted in
  Pandoc's own reading of the file with its changes kept (`track_changes`), where changes that
  touch are one: an inserted paragraph's words and its mark are one insertion, as Word counts
  them, and moved text is one deletion and one insertion. Comments are counted in the file's
  comments, since Pandoc's reading leaves out a comment that stands at a point; a reply is a
  comment. A change of formatting is no change of the words, and is not counted.
- **A picture the file links to** (`word-linked-picture`, keyed by `LinkedPicture`). Word can
  show a picture it does not hold (Insert and Link; a field), by a web address or a path on
  the author's computer. Pandoc's reader leaves out such a picture, and one whose path leads
  out of the file. One line in the run says how many, with their addresses as the file gives
  them. The filter reads each part of the file that names pictures (the body, the notes, the
  headers, the comments), as its changes leave it, without what was deleted: a picture is linked
  when nothing it names is in the file (a picture held and linked too is held), and one address
  is one picture.
- **Drawings Pandoc's reader leaves out** (`word-unread-drawing`, keyed by `UnreadDrawing`; #724,
  ruled 2026-12-15): a chart, a SmartArt diagram, some text boxes, and some pictures, with all
  they hold. One line in the run says so, with the count of each kind there is: "Drawings that
  cannot be read from the Word file are left out, with all they hold: 2 charts, 1 text box." Which
  it leaves out is Pandoc's to say, and the filter asks it, so the line holds for what this
  Pandoc did with this file:
  - **A text box.** Word draws one twice, the second time for older versions (`mc:Fallback`), and
    Pandoc reads the second, so most text boxes come across, their words after their paragraph.
    It leaves out one in a group, one in some shapes (an oval, a rounded box), one in a table's
    cell or a note, and one with no second drawing (measured). One with no words in it is not
    counted. Where a file holds a text box with words,
    the filter has Pandoc read it once more with the words of each replaced by a number; a
    number the tree does not hold is a box left out.
  - **A picture the file holds:** as many as the body and the notes hold, less those in the tree.
    Of a group's pictures Pandoc reads the first.
  - **A chart or a diagram** is always left out, but for one whose second drawing is a picture,
    which comes across.
  Bringing their words across waits for a real file.
- **The words beside a text box** (`word-lost-paragraph`, keyed by `LostParagraph`; #733, ruled
  2026-12-15). A text box is attached to a paragraph. In a table's cell or a note, Pandoc's
  reader leaves out that whole paragraph, its own words with it, where the box is one it would
  read in the body, an empty one too (measured; in the body, and beside a chart or an oval, the
  words stay). One line in the run names the words of each: "The words of a paragraph in a
  table's cell or a note are left out with the text box attached to it: `Cell words.`" The same
  reading that finds the text boxes left out finds these: each paragraph with a text box and
  words of its own is given a number too, and a number the tree does not hold is a paragraph
  left out. Two paragraphs with the same words are named once and counted twice.
- **The words of a running header or footer** (`word-running-words`, keyed by `RunningWords`;
  ruled 2026-12-15). Pandoc's reader reads no header and no footer. One line in the run names
  the words of each that holds any: "The words of a running header or footer are not brought
  over: `Cooling of small cups`." One that holds a page number and no more says nothing: a
  number Word fills in (the fields `PAGE`, `NUMPAGES`, `SECTIONPAGES`) with no letter or digit
  beside it, or a number out of a total with at most a word before it, a word after it and two
  between ("Page 3 of 10", "第3页 共10页"). The pieces of a header that stand apart, across a tab, a
  line's end or a paragraph, are judged and said apart, so "Cooling of small cups" beside a page
  number is said without it. One word beside a page number alone is said: "Page 3" and an author's "Smith 3" are the same in the file, and
  the second is lost words.
- **The numbers of the headings** (`word-heading-numbers`, keyed by `HeadingNumbers`; #754,
  ruled 2026-12-16). Word can number headings (1, 1.1, 1.2), by their styles or by hand, and
  Pandoc's reader gives each heading with no number and no word of it. One line in the run:
  "The numbers Word gives the headings are not brought over." It is said when a heading of
  the body, with words, shows a number: a paragraph in a heading's style (`heading 1` to `heading 9`, or a
  style based on one) whose own numbering, or else its style's, names a level of a list whose
  text holds a number (`%1.`). Turned off for a paragraph, it shows none; nor does a level
  whose text is empty, a bullet, or a number a tracked change of formatting took away. Numbering the imported sections is not done here: only
  the saying is ruled.
- **Citations.** A citation placed by Zotero or EndNote, or by Mendeley's older plugin, is a
  field that carries the works it cites. With `+citations`, Pandoc's reader gives it as a
  citation (the row `word-citation`), with its locator, prefix and suffix, and gives the works as the document's
  `references` ("The metadata"), so the page prints it, and the list, in Enscribe's citation
  style. The list that the reference manager typed is left out by the reader, and the heading
  over it heads Enscribe's list ("The list of references"). **A citation never prints another
  work.** Pandoc's reader knows a work by the number its field gives it. Mendeley's older
  plugin numbers the works of each field afresh, and EndNote those of each library, so in a file
  one number can stand for two works, which the reader takes for one. Where one number in the file has two titles, the document is read
  without `citations`, its other extensions kept, and every citation keeps its words. A citation made with Word's own
  Insert Citation, with Mendeley Cite, or in EndNote's longer form (its works encoded in the
  field's data) carries its works in a form Pandoc's reader does not read, and stays as its
  words too. The run says how many there are (`word-unread-citation`,
  keyed by `UnreadCitation`). Another tool's citation comes as its words too, and nothing in the file
  says it was one.
- **Formatting set by hand** (`word-formatting`, keyed by Word's own element, `w:rPr`) and
  **the page's layout** (`word-layout`, `w:sectPr`: the paper, the margins, the columns, the
  page numbers) are typesetting. Pandoc's reader hands over no trace of them, so
  the rows are on "What translates" alone (`report: page`). Bold, italic, underline and the
  like are not among them: Pandoc's tree has nodes for them, with rows of their own.
- **An example** is written in Word's markup (the XML a `.docx` holds), in the form Word saves as
  "Word XML Document": one file that holds every part of the document. The guard's maker
  packs the parts into a `.docx`, and Pandoc reads that with the table's `reader`, so a row
  is run on a Word file, and its example can be read in the table.
- **What no row says yet:** Word's numbered captions and the cross-references to them, which
  Pandoc's reader takes apart (#677's third part); what it leaves out of a drawn shape with no
  words (an arrow, a line), of a text box that holds only an equation, of a header's or footer's
  pictures, of a watermark, and of a note cited from a paragraph that is left out with its text
  box.

### The checks, when the tables are compiled

The generator refuses to write the module, naming the file and the row, when:

1. a top-level key or a row field is not one of those above, a value is not one of
   its listed values, a selector is not made of the six forms (a `>=` test whose value
   is not a whole number is not), a `to`, `back` or option's `writes` tests with `>=`,
   a choice has anything but a `default` and `options`, and, where it follows a setting,
   `follows`, `message` and `unmatched`, or a choice's option has anything but a
   `description` and a `writes`, and, in a choice that follows a setting, `for`;
2. two rows of one list have the same `id` (the two lists are keyed from opposite
   sides, and each reader reads one of them);
3. an export row's `from` names no vocabulary element and has no `vocabulary`, or
   names one and has it;
4. an attribute in an export row's `from` is not one the element declares, or has
   a value the element does not list;
5. a format has an export list and some key of the vocabulary (each element, each
   alias) has no export row in it;
6. an element named in a `from` has no main row (a kind of the format's text, named in
   `text` by the file or by a file up its chain, needs none), or two rows with the same
   `from` have the same `variant`; `text` is in a file that extends another, or is not a
   list of words;
7. a choice key is declared twice (in one file, or in a file and the file it
   extends), is named by no row, has fewer than two options, or has a default that is
   not one of them, or the default's `writes` is another option's; a choice that
   follows a setting has an option with no `for`, a value two options are for, no
   `message`, or an `unmatched` that is not one of its options; or a row's `choice`
   names an undeclared key, or `choice` and `disposition: choice` do not go together;
8. a `none` row has a `to`, another row has none; `to: text` is `choice`, or `maps` on a
   row other than one read from the reserved mark its own `macro` line sets (a mark's span
   is the macro file's, not the author's, so where its row keeps its words they are all the
   command printed: `\R`, `\email`; #908); a
   `degrades` or `none` row has no `message`; a row's or a choice's `message` names an
   issue (`#521` after a space, a bracket or the start; an author reading the run does
   not know one; a `#` after anything else, `{#1}` or `&#38;`, names none); `report`
   is on a row that is not `none`; `report: page` is on an export row, or in a file with no
   outside reader; `limit` is on a row that is not `degrades` or
   `none`; or `limit: reader` is in a file with no outside reader;
9. on an export row: `round-trip` is missing where the format has an import list, or
   present where it has none; a `none` export does not round-trip `none`; something
   comes back and there is no `back`, or nothing does and there is one (a `degrades`
   export may round-trip `maps`, where what it loses the import computes again: the
   guard holds that by running the row, "The four dispositions");
10. a row with `round-trip: maps` has a `back` that is not its own `from` element;
11. a row's `frame` is not a frame of its direction, or a frame holds `{example}`
    other than once;
12. `extends` names a file that does not exist, or following it from file to file meets
    a file twice;
13. `reader`, `labels`, `starred`, `numbered-outputs` or `output-packages` is in a file that extends no other;
    `starred` is not `true`; `numbered-outputs` is not a list of words; `output-packages`
    is not a map from a word to a list of packages' or classes' files (`RJournal.sty`), or
    names one that no row's `macro-for` names; `reader` is not a word
    Pandoc's `-f` could take (a name, then `+` or `-` extensions); `labels` is neither
    the word `target`, nor a map of strings, nor a list of two whose first names a table
    the file extends, one whose `labels` is a map, and whose second is `target`; or, as a
    map, has an empty prefix, has two different prefixes of one side of which one begins
    with the other, or has an Enscribe prefix that does not end with `:` (two of the
    format's prefixes may give one of Enscribe's, "`labels`").
14. a `macro` is in a file with no `reader` (on an export row, check 1 refuses it); it is not one line,
    with no space round it and no `%`, that defines one command (`\newcommand` or
    `\renewcommand`, with its arguments and a default for the first) whose body is one
    balanced group, with nothing after it, that either sets one reserved mark
    (`\label{enscribe:…}`, or `\hypertarget{enscribe:…}{…}`, a mark that carries text)
    whose name is the `id` the row's `from` tests, or, for a command of Pandoc's template
    ("The macro file"), is `#1` alone, with one argument and no default, in a row keyed by `MacroAlreadyDefined` for that
    command whose note names the Pandoc version it was measured with and the upstream
    report (#654); or two rows' lines define one command, but where each is a different
    package's or class's (`macro-for`), since no document is given both unless it uses
    both. A line whose row has `macro-for` holds nothing but its mark after the empty
    group: `\hypertarget{enscribe:…}{…}` carrying `#1`, `\texttt{#1}` or the words the
    command prints, or that mark carrying `#1` inside one link,
    `\href{<address>}{\hypertarget{enscribe:…}{#1}}`, whose address holds no command; no
    other line holds a link. `macro-for` is on a row with no `macro`, or is not a
    package's or a class's file, one word ending `.sty` or `.cls`.
15. a value that is not quoted is followed, on its line, by a space and `#`: YAML reads a
    comment there, and the value ends in the middle of its sentence (#771). Such a value is
    quoted, and a comment in a table is on a line of its own.

The Quarto table extends the table of Pandoc's tree. A check that its file does not
provoke (a file that extends one that extends another) is provoked with test data.

### The guard

The guard runs every row of every table, on the command line's own path: the example
in its frame, through `export-jats` or `import-jats`. An import row of Pandoc's tree is
run from its stored tree, which takes the place of the call to Pandoc: through the
importer, and the one function that writes an imported tree as source (what `import
--emd` writes); the guard reads that source back as the JATS rows' output is read. A
row of a table that extends Pandoc's (the Quarto table) is run the same way, through
the importer reading by that table; the guard runs the table's own rows, and the rows
it inherits in the table they come from ("`extends`"). A row keyed by an entry of
Pandoc's log is run from the log stored with its tree. A row keyed by `Comment`,
`NoteWordsDropped` or `StatementCounters` is run on its framed example's text, which is the
file whose comments are counted, whose notes are read and whose `\newtheorem` lines are read, and the
log's rows read the same text for where an entry stands ("The LaTeX table"). An export row of Pandoc's tree
is run through the exporter's first two steps, which give the tree `enscribe export`
hands Pandoc's writer, and an export row of a table that extends Pandoc's (LaTeX's)
through the exporter loaded with that table's rows, so it too runs with no Pandoc: the
tree is the output, read by the view the import rows are read with (`pandocView`), and
its round trip is that tree through the importer and `writeImported`. An export row of
LaTeX's own or Quarto's own (a row it inherits is run in the table it comes from,
"`extends`") is run through the file Pandoc's writer makes of that tree, with the options
`enscribe export` gives it, and the tree Pandoc's reader reads back from the file, with
the reader `enscribe import` picks for a `.tex` or a `.qmd` (for a `.qmd`, Enscribe's
Quarto reader); so is the bare frame its example stands in. A raw node is read with its
text too, so that a row can name the exact line a form writes (`RawBlock[format=latex][text=\mainmatter]`),
and an entry of a map in the metadata is read as the export names it (`crossref:chapters`). A form of the format's own
written raw (Quarto's numbered equation, `$$ … $$ {#eq-x}`) is read back only so, as the
format's file holds it. Both are
stored beside the rows (`make-pandoc-trees.mjs --rows`, keyed by the row, with the hash
of the tree they were made from, made by the project's Pandoc), so the guard runs the
true round trip with no Pandoc: a construct's words must reach the file, unless its row
writes nothing of it or the word rule's list places its words elsewhere (W5, W6, W7),
and what comes back is read by the table `enscribe import` reads the file by. A stored
round trip made from another tree than the exporter gives now is stale, and fails the
guard as a stored tree made from another example does. A
table whose format has no converter in the guard fails the guard, because its rows
would be rows nothing runs. It fails, naming the row, when:

- the example, in its frame, does not hold the construct `from` names: for an export
  row, in the canonical tree it reads as, or, for an element the pipeline makes
  (`article-title`, `note-list`), in the eHTML it renders to; for an import row, in
  its XML, or in its stored tree for a row of Pandoc's tree. For a row of Pandoc's tree,
  a node holds it when the importer says the node takes the row (the importer reports
  the rows each node it maps takes, its cases decided) and the node's view meets the
  row's `from`. The frame counts, because some rows are about a construct of the frame
  itself (the title of an article). For an export row of Pandoc's tree, a row with a
  `variant` is held by a node the exporter says takes it, its case decided; a row with
  none by its selector alone, since what a builder is built from (a term of a definition
  list, an author's name) takes no row of its own;
- on a main row of Pandoc's tree: its example meets a row with a case of its kind, so
  no example shows that case not holding;
- the converter throws, or refuses a row that is not `none`;
- `to` is not in the output more often than in the output of the bare frame (or at
  all, where the bare frame holds the construct itself, or the frame is only the
  example: an empty document still exports a title, or `to` names the document itself,
  `Pandoc`, which every tree holds once), or
  `to: text` leaves an element round exactly the construct's words (but the link a row's
  macro line holds its mark in, which is the package's, not the row's: "The macro file",
  condition 2), or a `none` row's
  words are in the output (an output that is not XML holds nothing);
- on an export row: `round-trip: maps` and the two documents do not render the same;
  a `degrades` round trip gives back the row's own element, with every attribute and
  class its `from` tests, and the two documents render the same (where an attribute
  the author typed does not come back, the guard sees the loss); `back` is not in what the import gives back (more often than for
  the bare frame); or a `none` round trip gives the words back;
- the word rule does not hold for `to` or `back` (below);
- on an export row whose `from` tests an attribute or a class and whose round trip
  maps: an attribute or class that does not come back is not named in the row's
  `note`. This is checked only where the round trip is not a registered failure,
  because otherwise nothing came back to look at;
- on a row that names a choice: the default's `writes` is not in the output (more
  often than in the bare frame's, or at all where the bare frame holds the
  construct), or another option's is; and a declared choice that no row brings to
  this check fails, because nothing would hold its default;
- on an export row: the output is not valid against the format's schema (below);
- on a row of a table whose converter prints from the table (the Pandoc importer and
  exporter):
  the run reports something for a node that takes only `maps` rows; or a `degrades`
  or `none` row's `message` is not reported as its `report` says: once for each node
  of the example that takes a row saying it (`each`; an element's row and its alias's
  say the same words), or once in the run (`summary`). What the
  run puts on the imported document's file as it writes it (the serializer's account)
  counts as reported. The bare frame's own reports are set aside first. This is the
  `report` check;
- on a `report: page` row: its example, in the source's own markup, does not hold the
  construct `from` names; or the reader hands it over after all (a value the construct's
  markup holds is in the example's tree), and then the row must say it in the run; or the run
  reports anything for it.

Three checks of the Pandoc importer stand apart from the rows. The importer must refuse
a table with a tie, a row with a case it has no case for, or a case that names no row
("How rows combine on one node"), each shown it by a table changed to something false.
The spec's worked example of how rows combine, run through the importer, must take
the rows the spec says it takes, become the element it says, and report what it says.
And for every table loaded, its import rows and its export rows, for every two rows of
one kind, the rows a node takes when it meets both are the same whichever of the two is
listed first; and two deciding rows of one rank whose selectors do not exclude each
other agree, so a node that meets both takes both, or are two rows of one class each,
so a node that meets both meets a tie that names both. A future row cannot bring the
order back in.

**The word rule.** A construct's words are the runs of letters and digits in its
text, case ignored. Its own words are those every occurrence of which, in the framed
example, is inside the construct. They are read from the canonical tree the example
reads as, or, for a construct the pipeline makes, from its render; on an import row,
from the example's XML, text node by text node. The rule: at least one of the
construct's own words that reach the output stands inside an element that `to`
names; and, of the construct's own words inside that element, the lowest element
holding all of them is that element or one directly inside it. The second half is
what keeps `to` from naming an element round the target: `<article-meta>` holds
exactly the words of `<article-title>`, two levels down. The rule holds the same way
for `back`, on the canonical tree of what comes back, and for an import row's `to`, on
the canonical tree of the import; where either names an element only the pipeline
makes, its render is read, for the first half only. When the
example holds the construct more than once, the rule holds if it holds for one of
them. An element of the output holds the words of its text and of its attributes'
values: a path or an address the construct gives reaches the output there (a
bibliography's file, as its `<library>`'s `src`). It is not made for `to: text` or `back: text`, which have their own test, nor
for a `none` row or round trip. On a row of Pandoc's tree whose target holds no words
at all in the canonical tree (a citation, whose words the pipeline prints from the
library with its items' prefixes and locators), the rule's first half is read in the
render. A citation's own words are its items' prefixes and suffixes, not its keys.

A (row, `to` or `back`) pair the rule cannot hold is named on a list in the guard,
with the reason: the construct has no words of its own (a link, a citation, a
cross-reference); its words reach the output only further than one element inside
its target (a figure's caption, a book part's title); the target's words are
generated (the text of a cross-reference); or the Enscribe tree keeps a section flat,
so the section's body is not inside it. A listed pair is held by counting alone. The
list only shrinks: a listed pair that the rule holds fails ("delete it"), and so
does a listed pair whose row is gone. The first reason is a fact the guard sees, so it
is checked: a pair listed as having no words of its own, whose construct has some,
fails. The list is checked apart from the registry, which excuses a failing row, not
a wrong entry on the list.

**The attributes the export rows read.** For the export list of the table of Pandoc's
tree, every attribute the vocabulary declares for an element is tested by one of its
export rows (in `from`), read by one (a presence test of `to`), or named on a list in
the guard with the reason it is neither: the exporter reads it itself (a link's
address), the gate lifts it into a child with rows of its own (a box's `title=`), its
element's main row names it in its message, its element is left out whole, the
pipeline makes its element, the element waits for a later part of the exporter, it
has no effect on the page, or the render's own run decides it. A name a row now covers,
or one the vocabulary no longer declares, fails, so the list only shrinks and no
attribute an author writes is passed over in silence.

**Valid output.** Every export output is validated against the format's schema: for
JATS, the JATS 1.3 and BITS 2.0 DTDs in `packages/cli/dtd`, with `xmllint`, as the
JATS export tests do. A format allows a valid file for every row, `none` rows
included, so an output that is not valid is a converter's failure. The same check
(`packages/cli/test/xmllint.js`) parses the file a second time without the DTD, as a
reader that does not load it does, so an output must also be namespace-well-formed
on its own: the DTD supplies `xmlns:xlink` as a fixed attribute, which hides a prefix
the file uses and does not declare (#496 GAP-J2). For Pandoc's tree, the schema is
Pandoc's types as the importer states them (`PANDOC_CONTENT`): every node of the tree
is of a kind they name, and stands where its family stands (a block among blocks, an
inline among inlines); the tree names the version of those types the importer reads.

**The importer's own lists.** Until the JATS importer reads its table (#513), it
names elements in three lists of its own: the metadata it handles (`HANDLED_META`),
the back matter it handles (`HANDLED_BACK`) and the metadata it drops
(`DROPPED_METADATA`). The importer exports them, and the guard holds them to the
import rows: each name is the element of an import row's `from`, or is on a list in
the guard of names with no row of their own, which only shrinks. The lists, and this
check, go with #513.

**Pandoc's kinds and the stored trees.** For the table of Pandoc's tree, the guard
also fails when:

- a kind of node has no row of its own and is not on the list of Pandoc's text
  (`Str`, `Space`, `SoftBreak`; the list only shrinks): every kind the importer's
  schema of Pandoc's tree names, and every kind found in any stored tree (the read-back
  corpus's, and the rows' own). A kind found in a stored tree that the schema does not
  name also fails, since the importer would not read what it holds. The stored trees
  are Pandoc's own output, so a kind a newer Pandoc adds shows as soon as a tree that
  holds it is made;
- a row framed for a reader has no stored tree, or its stored tree was made from
  another framed example (its hash differs) or with another version of a reader the
  importer ships (its reader's hash differs), or a stored tree names no row; and,
  when this machine has the Pandoc that made the trees, that Pandoc gives another
  tree now. With another Pandoc, or none, one line says the trees were not compared;
- the stored trees, the read-back corpus's and the rows' own, were not all made by one
  Pandoc. A tree is compared with a fresh run only where this machine has the Pandoc
  that made it, so trees of two Pandocs would stand side by side, each holding its own
  Pandoc's reading. The guard names each tree made by a Pandoc other than the one that
  made the most of them, and the command that makes every stored tree again
  (`make-pandoc-trees.mjs` with no argument).

A row that the code does not yet keep ("What a row records", above) is listed in a
registry of known failures beside the guard (`interchange-rows.known-failures.js`),
by row and check, with the issue that removes it, or, once no open issue does, the line of
`docs-gen/known-problems.json` that records it (documentation.md, "What translates"), held to the rules of the two
round-trip guards' registries (`round-trip-law.js`): a listed row that holds fails,
an unlisted row that breaks fails, so the list only shrinks. The table itself never
says whether a row is built.

**The page's mark.** On "What translates", a row with a registered failure is marked
as not working yet, with the issue that owns it, or "a known problem": its disposition says what the
formats allow, and the mark says that Enscribe does not do it yet. The vocabulary
pages' JATS line carries the same mark. The page reads the registry, so `docs:check`
fails when the registry changes and the page is not regenerated.

**What running does not check.** `message` and `report` are what a converter prints.
The JATS converters do not print from the table yet, so the guard does not compare
their `message` and `report` with what they print. It does when the JATS exporter
prints from the table (#496) and the JATS importer does (#513). The Pandoc importer
prints from the table, and the guard holds both (the `report` check). Whether a construct maps or degrades on export, where its round
trip degrades, is a judgement about what the other format can carry; the guard checks
only the bounds of check 9. So is whether a row records what the formats allow, and
`limit`: nothing mechanical holds a judgement.

Nor does running check:

- a falsehood in a (row, check) pair that is a registered failure. The registry names
  the pair and not the way it fails, so the pair is expected to fail and a different
  failure there looks the same. The more rows Enscribe does not do yet, the wider this
  is;
- that the default's `writes` is an element no other option writes: the other
  options are not run, because nothing can select them yet;
- the reasons on the word rule's list other than the first, the reasons on the list
  of the importer's names other than "held in another row's example", and a registry
  entry's class (so the issue the page names beside a mark);
- a `from` that names an element of the frame: the frame counts, as above;
- the second half of the word rule where the target exists only in a render;
- a value no selector reads on the Enscribe side: a code block's language, which is a
  format word, not an attribute of `code-block`.

## Per-format fidelity contracts

Each format ships an explicit fidelity contract — what survives, what is lossy, what
is dropped and why. The contract is the format's disposition table (above), and its
published form is the generated page "What translates". A contract is honest by
construction: it states the boundary rather than implying completeness.

### Quarto — round-trip (the target)

Quarto and enscribe share the RMarkdown lineage, so the **document models align**:
sections, floats, cross-references, citations, code chunks, and frontmatter all
have natural enscribe counterparts. The contract is the Quarto table, which extends the
table of Pandoc's tree ("The Quarto table"), and its published form is the page "What
translates". As designed on #187 (2026-12-10), and built where the table has the row:

- **Prose** — Pandoc's reading of it, mapped by the rows of Pandoc's tree; not
  Enscribe's Markdown register.
- **Cross-references** — `@fig-x` and its kin become `<xref @fig:x>`, the prefixes
  renamed by `labels`. `#fig-x` is a label, not a reference.
- **Callouts** (`::: {.callout-note}` …) → `<aside type=note>`, with two choices
  (`callout-important`, `callout-collapse`).
- **Front matter** (YAML) → `<meta>`, `<config>` and `<library src>`. A key with no
  Enscribe setting is reported; carrying such keys in one data block, to be written
  back on export, is ruled (Q4 on #187) and not built. The structured data block of
  #134 is not needed.
- **Code cells** and their `#|` options → an inert listing that keeps the cell as
  written (IX-Q2): a `<code-block>` with its language, the class `cell` and its header's
  options (`options`), its `#|` lines in its text ("The Quarto table"). Nothing runs, and
  the run says so once. The vocabulary has no execution kwargs.
- **Shortcodes** → kept as written, and reported; those with an Enscribe form are rows
  of their own, later.
- **Project model** (`_quarto.yml`, multi-file) → a document of a project takes the
  project's metadata ("The Quarto table", "A project's metadata"; #906); the project's
  files as one document, the **master-document** system, in a later slice.

A round trip is lossless for the rows that map in both directions, not for arbitrary
Quarto (IX-Q1). Reading an article needs none of config-as-data, the master document
or runnable code; only a Quarto project needs the master document.

Writing, the same conventions are rows of the Quarto table, read the other way: the
export makes Pandoc's tree, and Pandoc's Markdown writer writes the `.qmd` ("Export
through Pandoc's tree").

### LaTeX — lossy both directions (pandoc)

LaTeX is a Turing-complete macro language, not a document model. **Import** captures
only the structural subset pandoc resolves — sections, math, figures, tables,
citations, common formatting — and loses custom macros, package behavior, and fine
typographic control. **Export** projects enscribe's structured model to LaTeX
through Pandoc's tree and Pandoc's LaTeX writer ("Export through Pandoc's tree"),
LaTeX's own conventions being rows of the LaTeX table, and loses HTML-display features with no
LaTeX equivalent (interactive previews, scroll-spy, theme styling). The contract
states the subset; the loss is inherent, not a defect. Its terms are the LaTeX table
("The LaTeX table") and the table of Pandoc's tree it extends, published on the page
"What translates".

### DOCX — content in, styling lost (pandoc)

DOCX content (paragraphs, headings, lists, tables, images, footnotes, the citations of a
reference manager) maps reasonably, and what does not is said ("The Word table"); Word's presentational styling (fonts, colors, exact layout) does not —
**and should not.** enscribe re-semanticizes; Word styling is presentational noise
the author re-expresses through enscribe themes. DOCX is primarily an *ingestion*
on-ramp (get a Word manuscript's content into enscribe), not a fidelity target.

## Commands and pipeline

The CLI surface (the existing `enscribe import` bridge is the foundation; export is
new):

- `enscribe import <file>` — Quarto / LaTeX / DOCX → HTML, or canonical `.emd`
  (`--emd`). Every format through Pandoc's readers; Quarto with the Quarto table, and
  R Markdown with the R Markdown table, which extends it ("Which table reads a file").
- `enscribe export <file> --to <quarto|latex>` — `.emd` → the target format, for
  every format through Pandoc's tree and Pandoc's writer ("Export through Pandoc's
  tree"). A format joins `--to` with a writer and rows of its own (DOCX: #189).

Both run on the same eHTML model as every other enscribe operation, so an
imported document is indistinguishable from a hand-authored one once it lands.

### The call to Pandoc

Every format read or written through Pandoc reaches it through **one call** in
`packages/cli/src/pandoc-import.js`: `runPandoc` reads, `writePandoc` writes. One
module-private function there is the only place in the repository that starts Pandoc:
reading a document, writing one and reading Pandoc's version all go through it, so a
check on the version has one place to read it from. Another runner (Pandoc's WebAssembly build, or the Pandoc a Quarto install
carries) goes behind the same call, with the same shape.

| | |
|---|---|
| Given | the input's path, Pandoc's reader (`-f`), the table that reads it, the limits, and a sink for what Pandoc says |
| Runs | `pandoc +RTS -M<memory> -RTS -f <reader> -t json --log=<file> -- [<macro file>] <file name>`, in the input's folder, with stdin closed; the macro file's lines given to that document, when there are any ("The macro file", condition 3); and, for a reader whose file holds its pictures inside it, with the filter that writes them out, and, for a Word file, a second that says what Pandoc's reader leaves out (below) |
| Returns | Pandoc's tree (its JSON AST), with Pandoc's log beside its blocks, as its `log` (the entries as Pandoc writes them, then, for a Word file, those of the second filter), and, beside it, the pictures the file holds inside, each its path in the file and its bytes, as its `media` |
| Hands out | each message Pandoc gives, as `{ level, text, count }` (the same message once, with its count), however the run ends; on a run that did not finish, the first 20 different messages, then how many more. A message that is an entry of the log of a type the table has rows for is not handed out: its row says it |

**The pictures a file holds inside it.** A Word, OpenDocument, EPUB or RTF file holds
the pictures it names inside it, and a notebook the pictures its cells printed and those
attached to its cells: one list of those readers, beside the call. For a file read by one of them, the call gives Pandoc a
filter of Enscribe's (`packages/cli/src/pandoc-media.lua`) that writes each picture of
Pandoc's media bag into a folder of the call's own, under its path in the file; the
reader fills the bag from the file alone, and the filter writes only an entry that holds
bytes (an OpenDocument file's entry for a picture it links from outside holds none). The
tree is the one Pandoc gives without the filter. The call does not use Pandoc's
`--extract-media`, which fetches a picture named by an address and copies one named by a
path outside the file (measured with Pandoc 3.10: an OpenDocument file and a notebook
fetch the address, a notebook copies the path, and an EPUB or OpenDocument file drops
what it cannot fetch): the call reads the file and nothing else, and a picture named by
an address or a path stays as the document names it.

**What Pandoc's reader of Word files leaves out.** For a Word file, the call gives Pandoc a
second filter, after the first (`packages/cli/src/word-left-out.lua`). It writes what the
reader leaves out and does not log ("The Word table"), as a list of entries in the form of
Pandoc's log, into a file of the call's own, and the call puts them after Pandoc's own
entries in the tree's `log`. The tree is the one Pandoc gives without the filter, but for a
file whose citations the reader cannot tell apart ("The Word table", "Citations"), which is
read again without them. The filter opens the file as the zip it is (Pandoc's Lua does, with
no package). Where the file holds a tracked change, it reads it once more with Pandoc's own
reader, its changes kept, to count them; where it holds a text box, once more with each
box's words replaced by a number, and a number beside the words of the paragraph it is attached
to, to see which are read. The messages of a reading after
the first are not said again.

**What the Quarto reader leaves out.** For a file read by the Quarto reader, the call names
a file of its own the same way, into which the reader writes an entry for each passage
written for another output that it leaves out ("The Quarto reader"), and the call puts them
after Pandoc's own entries in the tree's `log`, as it does a Word file's.

`writePandoc` is the same call turned round:

| | |
|---|---|
| Given | Pandoc's tree, Pandoc's writer (`-t`) and its options, the folder the output goes to, the limits, and a sink for what Pandoc says |
| Runs | `pandoc +RTS -M<memory> -RTS -f json -t <writer> <options>`, in that folder, the tree on stdin |
| Returns | the text Pandoc writes |
| Hands out | Pandoc's messages, as `runPandoc` does |

It ends as a read does: no Pandoc, Pandoc stopped (`enscribe: Pandoc could not write
<output>: <Pandoc's error>.`), or a limit, with the same messages and flags.

| How it ends | What the caller gets |
|---|---|
| done | the tree |
| no Pandoc | the "pandoc is required" error, known from the version read's failure to start |
| an older Pandoc | an error naming the Pandoc found and the one needed (below) |
| Pandoc stopped | an error (`ending: 'stopped'`) with Pandoc's own reason |
| a limit | an error (`ending: 'limit'`, `limit: 'time'` or `'memory'`) naming the limit |

**The Pandoc it needs.** The project needs Pandoc 3.10 or later, one minimum for every
format, import and export, stated once beside the one place that starts Pandoc
(`PANDOC_MINIMUM`): Pandoc 3.10 hands over what the tables read (a LaTeX display's
environment, from 3.8; a table's label on the table, from 3.10). Before its first read
or write in a run, the call reads Pandoc's version through the one place, once; an
older Pandoc stops the run before it reads or writes anything, with one line, the same
for every format: `enscribe: Pandoc 3.6.3 was found; Enscribe needs Pandoc 3.10 or
later. Install it from https://pandoc.org/installing.html`. The stored trees' maker
goes through the same call, so it makes no tree with an older Pandoc.

**The limits.** Some inputs make Pandoc read without end: in LaTeX, a macro that
names itself after `\@ifnextchar` makes Pandoc's macro expansion grow until memory
runs out. So every run of Pandoc is bounded twice:

- **time**, default 120 seconds. At the limit Node ends Pandoc with `SIGKILL`, and
  returns only once it has exited. Node ends the process it started and no other:
  if the `pandoc` on PATH is a wrapper that starts Pandoc as its child, the time
  limit ends the wrapper and Pandoc reads on, under its memory limit.
- **memory**, default `2g` of Pandoc's heap, given to Pandoc's own runtime
  (`+RTS -M`), so it holds wherever Pandoc runs, a wrapper included. Pandoc's process holds somewhat
  more than its heap limit when it stops (about 1.4 times); `2g` keeps that well
  inside an ordinary laptop's memory, and far above what real documents use.

An author changes either for one run: `enscribe import --pandoc-time <seconds>
--pandoc-memory <size>` (a size as Pandoc's runtime writes it: `512m`, `4g`), and the
same two flags on `enscribe export`. They
are flags, not `<config>` keys: they govern the run, not the document. The call
itself refuses a limit that is not of these forms (whole seconds from 1 to 86400, one
day; a size), before Pandoc starts: Node reads a timeout of 0 as none. The command
reads its flags with the call's own check, so a value the flag takes is one the call
takes, and a value it refuses is said in one line, `enscribe: --pandoc-time takes a
whole number of seconds from 1 to 86400 (got 2x)` (#932). The time has a largest value
because Node holds a whole number exactly only up to 9007199254740991 (16 digits): above
it, Node could read another limit than the author wrote, and from 10^21 on (22 digits,
and the 21-digit numbers that round up to it) it writes the number as `1e+21`, which the
call refused as a fault inside Enscribe. A day is far more than any document needs; a
run that long is reading without end.

The memory limit is always on Pandoc's command line, never in its `GHCRTS`
environment variable. A Pandoc built without runtime options refuses `+RTS -M` and
stops, but ignores `GHCRTS` with a warning and reads on with no limit; on the
command line the call fails closed.

**The folder.** Pandoc runs in the input's folder, as LaTeX does, so `\input`,
`\include`, `\lstinputlisting` and a local `.sty` resolve as the author's LaTeX
resolves them, wherever the command is typed. The file is named after `--`, so a
name that starts with `-` is never read as an option. The rule: **a path the caller
gives is read from the caller's folder; a path inside the document is read from the
input's folder.** The caller gives two: the input's own path, and a custom reader's
(by Pandoc's rule, a reader whose name, before any `+ext` / `-ext`, ends in `.lua`).
A custom reader found from the caller's folder is given to Pandoc by its path relative
to the input's folder, computed between real folders (so a symlinked folder still
resolves), with the file name it was given. Pandoc's words name files by the paths
Pandoc opened: a reader by that path, which can climb through the home folder, or by a
path in its data folder, and a file the reader loads by its path from the input's
folder. They reach the run's report, and a written page, as Pandoc wrote them; keeping a
path the author did not put in the document off a written page is the page boundary's
rule, for every message whoever produced it (#574), not the call's. One not found there is
passed as given, so Pandoc's own lookup still applies: from its working folder,
which is the input's, then in its data folder. In that case alone a reader beside the
input is found too.

**Pandoc's log.** The call asks Pandoc for its log (`--log`), written as JSON to a file
in a new temporary folder, which is read and removed when Pandoc ends. The log holds
every entry Pandoc made, those it does not print included (a command it skipped, a
package it could not load), each with its file and line. Which entries the import reads
is the reading table's: the types it has rows for ("Selectors"). Pandoc writes an entry's
text (`pretty`) and the message it prints the same, so the call leaves out of what it
hands out a message that is an entry the table reads, and the row says it once. A run
that did not finish imported nothing, and no log is read.

**A reader the importer ships.** A custom reader named by a file name alone
(`quarto.lua-smart`) that is one of the importer's own readers, in its folder of readers
(`packages/cli/src/readers/`), is that reader: the call gives Pandoc its path. Any other
custom reader keeps the caller's meaning (above); a reader of one's own with the same file
name is given with its folder (`./quarto.lua`). So a table names its reader by a name that
holds on every machine, and a stored tree records that name, with the hash of the
reader's file. The guards fail on a stored tree whose reader's file has changed since,
whether or not the machine has Pandoc, so a changed reader is not met by trees it no
longer makes. In the same way, a stored tree holds Pandoc's log as its `log`, and, where
the reading table has macro lines, their hash (`macros-sha256`), and, for a file that
holds pictures inside, its `media`: each picture's path in the file and the name the
import gives it, so that an import from the stored tree (the guards) names the same files
as the command and writes none, with the hash of the filter that wrote them out
(`media-filter-sha256`), and, for a Word file, the hash of the filter that says what is left
out (`left-out-filter-sha256`); one made by another version of either is stale. For a LaTeX file
that holds a restated form ("Restated forms"), it holds the hash of what Pandoc was given for it
(`restated-sha256`), and is stale when the importer would now give Pandoc something else. For a
document of a Quarto project whose files give it metadata ("A project's metadata"), it holds the
hash of the text the import gives the reader for the project (`project-sha256`), and is stale when
the import would now give the reader other metadata (#943). A stored
tree with no log, or one made with other lines, is stale.

**What Pandoc says.** Pandoc's warnings are read from its stderr and go through the
diagnostics seam on the run's file, in Pandoc's words (`pandoc-import:pandoc-warning`,
with no position: Pandoc's text holds it, and it may name an included file), except an
entry of its log that the reading table takes ("Pandoc's log", above). They are
printed with the run's other messages and, when the run completes, counted in the
end-of-run summary. Nothing Pandoc says goes straight to the terminal. A warning of
several lines stays one message: Pandoc indents its later lines, and until Pandoc's error
starts (at its first line that is neither a message nor indented) an indented line
continues the message above it, on a run that failed as on one that finished; the one
line then holds only the error. The same message said again is one message with a count (`… (N times)`), and the summary counts it once:
a looping input can repeat one warning without end. The run's file keeps the messages in
the order of their first appearance; the terminal's reporter sorts messages that have no
position by their text. Pandoc ends every line it writes, so a last line with no line
ending was cut by a kill, and is dropped, whatever the ending. On a memory ending,
Pandoc's runtime writes its own lines (`pandoc: Heap exhausted; …`), which can land on
the line Pandoc was cut in the middle of: what stands before them on that line is the
cut line, and is dropped. A run that finished imported a document, and its warnings
are the account of what did not translate: every different message is listed, each with
its count. A run that did not finish imported nothing: the author needs the one line that
says why, and enough of what Pandoc said before it to find the cause, so the first 20
different messages are listed (`UNFINISHED_MESSAGES_LISTED`, beside `PANDOC_LIMITS`),
then one message saying how many more different warnings Pandoc gave, not listed. An
input that makes Pandoc warn with a new text on every turn (an include whose file name
grows each turn) is the case this bounds.

**The two failures an author meets** are each one line, printed after the warnings
Pandoc gave before it stopped:

- Pandoc stopped: `enscribe: Pandoc could not read <input>: <Pandoc's error>. Change
  the source there, or try a newer Pandoc.` Pandoc's error is joined into one line,
  without the copy of the source line and the caret Pandoc prints under a parser
  error, since its first line already names the line and column. Pandoc often notices a
  fault far from where it stands: a brace that a file of macros leaves open is an
  `unexpected end of input` at the end of the paper.
- Pandoc did not finish: `enscribe: Pandoc did not finish reading <input>: it reached
  its memory limit (--pandoc-memory 2g) and was stopped. Pandoc reads some inputs
  without end; in LaTeX, a macro that names itself after \@ifnextchar is one.
  Simplify such a definition, or raise the limit.` For the time limit: "it ran for
  its time limit (--pandoc-time 120)". The flag shown carries the value in force.

When the LaTeX file that Pandoc names reads others in, either line ends with their names:
`The fault can also stand in a file that is read in: macros.tex, sections/one.tex.` When
Pandoc names no file (it did not finish), they are all the paper reads in. The line does
not say which of them it is, since Pandoc does not, and Enscribe does not try again to
find out.

What Pandoc cannot read is Pandoc's limit, not Enscribe's: Enscribe does not guess at
what an author meant, and does not try again, and a feature Pandoc lacks is fixed
upstream. A form that Pandoc misreads may be restated, under the rule below.

### Restated forms

**The rule** (ruled 2026-12-16). Enscribe may read a LaTeX file before Pandoc does, and
give Pandoc a form that Pandoc misreads as another form that it reads, when three
conditions hold together:

1. the fault is measured in Pandoc;
2. the case is on the list for Pandoc (#654);
3. the restated form loses nothing but typesetting.

It is the shape the Quarto import has ("The Quarto reader"): a step of Enscribe's reads
the source, then Pandoc does. It guesses at nothing, since LaTeX itself defines each form
and what it holds. These are the forms, all of them:

| Form | What Pandoc 3.10 gives | Restated as |
|---|---|---|
| `\resizebox`, `\scalebox`, `\rotatebox`, `\adjustbox` | nothing: the box and all it holds are skipped (#744) | what the box holds, in its braces |
| `\cline`, `\cmidrule` | a rule, and the numbers of its columns as words in the next cell (#745) | `\hline` |
| `\addlinespace`, `\hdashline` between the rows of a table | a cell that begins with the command, so a heading across the columns after it (`\multicolumn`) is lost, and a number the row begins with (#803) | `\hline` |
| `table*`, `sidewaystable`, `sidewaystable*`, `wraptable` | the table without its caption and label, and the width of a `wraptable` as words (#746) | `table` |
| `sidewaysfigure`, `sidewaysfigure*`, `wrapfigure` | the picture without its caption and label, and the width of a `wrapfigure` as words (#746) | `figure` |
| `longtable` with a second heading (`\endfirsthead` and `\endhead`) or a foot (`\endfoot`, `\endlastfoot`) | the second heading, and each row of a foot, as a row among the others, and a number after a foot's mark lost (#747) | a `longtable` that holds the first heading, the rows and the last foot, each once |
| `\input chapter1`, with no braces | in the body it stops there, and nothing is imported; in the preamble it does not read the file, and says nothing, so the words of each command the file defines are lost (#778) | `\input{chapter1}` |
| `\input{rows}` among the rows of a table, where the file holds rows or cells of it | the file's first row in one cell, each `&` a word, and none of the file's other rows (#789) | the rows themselves, in place of the `\input`, on its line |
| `\@@input rows` in a table, which an author writes where a rule follows the rows, since LaTeX stops at a rule after `\input{rows}` | nothing of the file, and its name as a word of the cell where no braces hold it (#789) | as for `\input{rows}`: the rows themselves; for a file that holds none, `\input{rows}` |
| a `%` in a web address in a table (`\url`, `\href`, `\nolinkurl`, `\path`) | a comment begins there. In a row's first cell, the rest of the row is words of that cell or lost, and so is the next row's first cell; in a later one the whole table is loose words, without its caption (#797) | `\%` |
| an `&` in a web address in a table, as in `?x=1&y=2` | a row with a cell too many: the whole table is loose words, without its caption (#800) | `\&` |
| a web address between two signs of one kind, as `\url\|…\|` or `\nolinkurl+…+`, in the text or in a table | in the text, the import stops at the first sign ("unexpected \|"); in a table, the address is lost and the run says nothing (#814) | the address in braces, `\url{…}`; in a table, its `%` and `&` escaped as above |
| `\bm{…}` in the text, outside mathematics (`bm`'s bold, as in `\bm{$r\in\{25,26\}$}`) | nothing: the command and all it holds are left out (#908, for Pandoc's tracker, #654). Inside mathematics Pandoc keeps `\bm`, which the page's mathematics reads | what it holds in bold, `\textbf{…}`, each piece of mathematics in it `$\bm{…}$`, so the mathematics stays bold (ruled 2026-12-23, reply 72). A source that defines `\bm` itself (in the main file, a file it reads in, or the header of a file of another format, `header-includes`) is left as it stands: Pandoc reads the author's definition. A `\bm` in a definition's body or in `\ensuremath` is mathematics or a definition, and is left as it stands. Its bold is kept, so nothing is lost, and, as for an address between two signs, the run says nothing of it |

**How a form leaves the list.** A form goes when Pandoc reads it. A test gives Pandoc each
form as an author writes it, and fails when Pandoc reads it right. The importer's list is
`RESTATED` (`packages/cli/src/latex-source.js`), and it names the forms of this table and no
other. A form joins by a ruling, not by a patch. Since the forms of #800 and #803 (ruled
2026-12-16), none joins one at a time: a new case is filed for Pandoc and waits on the
list of #654, unless something an author wrote is lost and the run says nothing.

- **The reading** is done by an outside parser, unified-latex, which knows where each piece
  of the source stands. The importer has no reading of LaTeX of its own. Two kinds of
  literal text are not known to that parser, and it is told of them: fancyvrb's (`Verbatim`,
  `\Verb`), and a web address (`\url`, `\href`, `\path`, `\nolinkurl`), where a `%` begins
  no comment.
- **An import is never the worse for it.** A form is left as it stands, and said as it was
  before the rule, where Pandoc would misread what it is restated as: an `\adjustbox` whose
  options hold more than typesetting (`caption`, `tabular`, `precode`), which would go with
  them; a box that holds an environment other than a table, a list, a `minipage` or
  mathematics, a drawing by a command (`\tikz`), or a file that holds one or is no `.tex`
  file (a drawing's commands and numbers would come in as words); a float with two captions,
  of which Pandoc keeps one; a `table*` or its kind that holds no table Pandoc reads, whose
  caption Pandoc would lose without a word; a web address between two signs that holds a
  brace, which would end the braces early, or that `\path` sets: Pandoc does not know
  `\path`, and in braces it stops at a `%` there (between two signs it keeps the address as
  words). One exception is measured: a file named by an
  `\input` with no braces is read as Pandoc reads one in braces, where it was not read
  before. So a file of the preamble that changes what a character means to TeX (a `%` that
  begins no comment) can stop Pandoc, one that defines `\section` anew with `\def` costs the
  headings, and one of a drawing's commands comes in as words.
- **What is left alone:** mathematics, which Pandoc hands on as it is typed; literal text (a
  `verbatim`, a listing, `\verb`; not what a package it does not know sets as typed, which
  the parser takes for text); the preamble, which holds settings and the author's own
  commands, but for the braces of an `\input`; an `\input` or `\@@input` whose name ends where the parser
  cannot say: not at a space or a line's end, or with a command, a `#1`, a `~` or one
  quotation mark in it; an `\input` in a table whose file holds no row and no `&` (one
  cell's words, a rule, a whole table), which Pandoc reads right, or rows that end in
  `\cr`, at which Pandoc takes the whole table for words; a form whose arguments are
  not all there in braces; a file the parser cannot read, and one of over a million
  characters, with the rows set in it, which is the data of a drawing.
  A file that holds none of the forms is given to Pandoc itself, never a copy of it, by the
  same call as before the rule.
- **Places stay.** Only the pieces of a form change, and each keeps its line ends, so every
  line keeps its number and the run's lines point into the author's file. A box keeps its
  braces, so that nothing in it reaches the words round it. The author's file is not
  touched: Pandoc is given a copy, from a folder of the call's own, and where Pandoc names
  that copy the call puts the author's file name back. One thing moves: the row of a long
  table's last foot, which stands before the rows in the source, is set after the last of
  them.
- **Rows that stand in a file of their own** are set on the one line of the `\input` that
  reads them in, without their comments and without the lines after an `\endinput`, as
  LaTeX reads them. What would change its meaning on one line is written so that it does
  not: a blank line after words of a cell, which ends a paragraph there, is a `\par`; a space
  stands after a command; and a `\/`, which sets nothing, before rows that begin with a
  bracket or a star, which would be an option of the `\\` before them, or with a number or a
  group, which Pandoc takes for the argument of a command it does not know
  (`\addlinespace`). A file that such a file reads in is set there too. The file can have any ending
  (`rows.txt`), if it holds a row. The run's lines stay the author's: a comment, and a form
  restated in the rows, is named in the rows' own file, at its line there; a command among
  the rows that Pandoc skips is named at the line of the `\input`. Only the tables Pandoc
  reads as tables have rows (`tabular`, `tabular*`, `tabularx`, `longtable`). A table of
  thousands of rows in a file of its own takes more than twice the memory of the same rows
  written in the paper, since the parser reads them more than once (#784).
- **A web address** outside a table, in a caption, a note or the text, is left as it is:
  Pandoc reads its `%` and its `&` right there. In a table, a `%` that does begin a comment
  stays one, and a sign the author wrote as `\%` or `\&` stays as it is.
- **A rule** (`\cline`, `\cmidrule`, `\addlinespace`, `\hdashline`) is restated between the
  rows of a table only, where LaTeX allows it. Before a row that begins with a bracket,
  which Pandoc would take for the option of `\hline`, stands a `\/`. Pandoc takes a table's
  first row for its heading when a rule follows it, so a table with no heading rule whose
  first row the space or the dashed rule follows has that row as its heading.
- **A file read in** (`\input`, `\include`, `\subfile`) gets the same step, and so does a file
  that one reads in. It is found as Pandoc finds it: in the folders `TEXINPUTS` names, else in
  the input's folder. The copies stand in a folder that the call puts first in `TEXINPUTS`, so
  Pandoc meets them first and names them as the author does. A file read in by a path from the
  root of the disk is found by no folder, and is read as it stands.
- **What the run says.** Each form that was restated, but a short rule, a foot that holds
  rules alone, the space or the dashed rule between rows, an `\input` (of a chapter or of
  rows) and a web address, is an entry of Pandoc's log, `Restated`, which the call adds as it adds the Word filter's. Its row
  (`latex-restated`) says one line for all of them: how LaTeX sets the table or the picture
  on the paper is not kept. A short rule is a rule, and Pandoc's tree holds no rule of a
  table, so nothing more is lost with it than with `\hline`; nor with the space between two
  rows, or with a rule's dashes.
- **What is not seen.** LaTeX lets an author name a form anew
  (`\newenvironment{wide}{\begin{table*}}{\end{table*}}`). Such a name of the author's own is
  not followed: Pandoc reads it as it did. The page "What translates" says so.
  An `\@@input` is not followed either outside a table, within a cell's own group, or where
  its file is not there: Pandoc skips it, and the run names it.

### LaTeX written in Markdown

**The rule** (ruled 2026-12-15 and 2026-12-16, #741). In a Quarto, R Markdown or Markdown
file an author can write LaTeX: an environment on lines of its own, a command in a
sentence, or a block marked `{=latex}` or `{=tex}`. Pandoc hands each over as it stands,
a raw node of the format `tex` or `latex`. The same holds for such a node in a file of any
format but LaTeX's (`.. raw:: latex` in reStructuredText, an export block in Org). The import reads each such piece as it reads
a LaTeX file, and the LaTeX table maps what it gives. What a piece holds comes in as it
would from a `.tex`: a table with its caption and number, bold words, a quotation, a
display with its label, `\appendix`, a reference. What the LaTeX table says of a `.tex`,
it says of a piece.

- **The second call.** Once Pandoc has read the file, each piece goes through the step
  that restates the forms Pandoc misreads ("Restated forms"), and one more call to
  Pandoc reads them all, with a filter of Enscribe's own
  (`packages/cli/src/latex-pieces.lua`): each piece by the LaTeX table's `reader`, with
  the lines of the LaTeX table's macro file the document is given before it (those of
  the packages its output formats use and its header loads: "The macro file", condition
  3), and what the document's header (`header-includes`) defines, as LaTeX reads the body
  after its preamble: its commands, environments, kinds of theorem (`\newtheorem`) and
  operators, read by the parser of "Restated forms"; not its settings, which set nothing
  a piece holds. The
  call runs only when the tree holds a piece, of LaTeX or of Markdown written in an
  attribute (the next section): **one second call for a file at most**, which reads both
  kinds. A file a piece reads in (`\input`) is found
  and restated as from a `.tex`. A piece that the reader cannot read stays the raw node it
  was, and the row `raw-block` or `raw-inline` says so: a marker stands in its place. So
  does a piece that holds an expression knitr or Jupyter runs first (`` `r n` ``, "Inline
  expressions"), whose text is LaTeX only once that run has replaced it. A second call
  that does not finish changes nothing: each piece stays a marker, and the run says why.
- **A piece is a tree of its own.** The filter puts what it read in a block, or in a span
  for a piece in a sentence, of the class `enscribe-latex`: the root of the piece's tree,
  as `Pandoc` is the root of a document's. The LaTeX table maps what it holds, by its
  rows, cases and builders, as it maps a LaTeX file, and the root itself is no element.
  The LaTeX table's row for the document (`latex-document`) is not taken: a piece is no
  document, and numbers no sections. What a piece builds stands where the piece stood,
  in the walk of the document, so `\appendix` in a piece makes each first-level heading
  after it an appendix, as Enscribe's own Quarto export writes it. What the reader makes
  metadata of (`\begin{abstract}`, `\nocite`, `\title`) joins the document's metadata,
  where the document has none of it; where it has, the piece stays a marker.
- **What the run says of a piece** is what the LaTeX table says of a `.tex`: each
  message Pandoc gave while reading it (a command it skipped), which the filter keeps
  on the piece's root (`log`), each form restated in it, and its comments, read by the
  LaTeX table's rows of the log. **The lines are the author's.** Each piece is found in
  the author's file by its text, where the file holds that text as often as the document
  has such pieces (the k-th of them at the k-th place), and a line the run names for what
  it holds is the line of the file, its column too. Where the file tells no place (a piece
  a file read in by `{{< include >}}` holds; a command also written as inline code), it is
  named with no line, never at another. What a file the piece reads in holds is named in
  that file. The header is said once, as before.
- **Labels.** A label written in LaTeX, a piece's or one in a display's TeX ("The table
  of Pandoc's tree"), is renamed as the LaTeX table renames one, by what
  it stands on (`labels: target`), unless the map of the document's own table knows its
  prefix: in Quarto, a table's `\label{tbl-stops}` is renamed as `{#tbl-stops}` is, so
  `@tbl-stops` and `\ref{tbl-stops}` reach the one table, and `\label{tab:stops}` on it is
  `tab:stops` for `\ref{tab:stops}`. R Markdown's labels are renamed by what they stand on
  already, and Markdown's are kept as they are, but for those a piece gives, which the
  LaTeX table's rule renames. One label given both in LaTeX and in the document's own
  markup (`# Results` and `\label{results}`) is one label to LaTeX, which a reference
  reaches at the later of the two; the run says so.
- **bookdown's labels.** In an R Markdown file a piece's `(\#eq:x)` is given to the
  reader as `\label{eq:x}`, as bookdown itself writes it in LaTeX (`resolve_refs_latex`,
  which writes `\label{…}` for each of its kinds of label). A display's label is then the
  LaTeX table's: a label to a row of an `align` reaches the display and prints its
  number (#541), and
  `\@ref(eq:x)` finds it.
- **What stays out.** The LaTeX of the header is not imported, but read before each
  piece: it holds settings, as a `.tex`'s preamble does. HTML written in such a file is
  not read (#742). Quarto's frame round a table (`::: {#tbl-x}`), which the import does
  not read for any table, Markdown's or LaTeX's: the run says that the block is not kept
  (`div`; #820). LaTeX in the document's metadata (a title or an
  abstract written in its header) stays a marker. The files Quarto and R Markdown read
  before the body (`include-in-header`, `in_header`) are not read before a piece. Quarto's
  passages for one output (`.content-visible when-format="pdf"`) come in for every output,
  so a table written for the page and again in LaTeX for the PDF comes in twice (#825). A line
  of the run can quote what Pandoc was given, restated, not what the author wrote (#821).

### Markdown written in an attribute

**The rule** (ruled 2026-12-17 on #828; the way, reply 51, 2026-12-18). Quarto reads some
texts written in an attribute, or in a cell's options, as Markdown, with its own reader of
the whole document (`string_to_quarto_ast_inlines`, which reads with `readqmd`, Quarto
1.11.9). An import follows what the author's file means in its own tool, so in a file the
Quarto reader reads (Quarto's and R Markdown's tables), the import reads each such text the
same way, with the reader that read the file.

- **The texts.** A block's or a code block's attribute `title`, `name`, `fig-cap`, `tbl-cap`
  and `lst-cap`; and a cell's caption option, `fig-cap`, `tbl-cap` or `lst-cap`, by knitr's
  names `fig.cap`, `tbl.cap`, `lst.cap` ("Code cells"), in its option lines or in its header
  (`{r curve, fig.cap="…"}`). The list stands once, where the second call is made
  (`MARKDOWN_TEXTS`, `pandoc-import.js`): it belongs to the reader the two tables name, not
  to one table, since a table's own fields are not inherited. **Every text on it is read**,
  one of plain words too: nothing guesses from a text's signs whether it holds Markdown
  (reply 51). Each is read wherever it stands; it is used where a title or a caption is
  built (a callout's title, a statement's name, a float's caption, a cell's caption).
- **The reading.** The second call ("LaTeX written in Markdown") reads each text by the
  shipped Quarto reader's reading of a text (`ReadText`, beside its `Reader`), with the
  options Pandoc gave that reader when it read the file: the reader hands them on in the
  tree it returns (the metadata entry `enscribe-reader-options`, which the import takes out
  at once), so a caption is read as the body is, and an option added to the reader reaches
  both. A text is read as the body is read, but as a text and not a document: no file is
  pasted into it (Quarto pastes a file only where a line of the document names one, so
  `{{< include >}}` in a caption stays a shortcode, kept as written, as in the body), and a
  passage written in it for one output (`.content-visible`) is kept or left out by the
  document's metadata, as Quarto decides it, and one left out is said with no line, since
  the text stands in no line of its own. A text is read on its own, as Quarto reads it, so
  a text reads the same wherever it stands: what each text reads as is kept beside the
  tree, text by text, any text (`markdown`, beside its `log`), and stored with it; the
  stored tree's hash of the second call (`pieces-sha256`) covers the list of texts too, so
  a text added to it makes a tree stale. Its inlines are the title's or the caption's.
  Where a text has no reading (the call did not run, or the tree was stored before), it
  keeps its words, as typed.
- **The LaTeX written in a text** is LaTeX written in Markdown (the section above), read
  in the same call: the Markdown filter runs first and wraps each piece of raw LaTeX its
  reading holds as a piece, and the LaTeX filter reads it as it reads the body's
  (`fig-cap="Speed in \textbf{metres}"` gives a caption with "metres" in bold). Such a
  piece is named with no line, and it is not restated: the restated forms are those of
  tables, boxes and addresses in tables ("Restated forms"), which a caption does not hold.
- **One call.** Markdown texts and LaTeX pieces are read by the one second call, made
  when the tree holds either. A call that does not finish changes nothing: each piece stays
  a marker, each text keeps its words, and the run says why, in one line. A reader the call
  cannot load (one Pandoc found only in its data folder, not by its path) reads no text,
  and the run says so once; the LaTeX is read all the same.
- **What a reading keeps** is what the element keeps, and every caption, title and name keeps
  its markup (#515, #850): a callout's title (an aside's `<title>`), a figure's, a listing's and
  a table's caption, and a statement's name (`<name>`).

## Relationship to existing subsystems

- **JATS** — the deliberate contrast: native (XML, full control, archival) vs
  bridge (pandoc, lossy, convenience). Interchange is *not* an extension of JATS.
- **`lift` / `lower`** — the round-trip discipline Quarto interchange inherits
  (parse to canonical, serialize faithfully).
- **config-as-data (#134)** — Quarto frontmatter maps here.
- **master-document** — Quarto projects map here.
- **runnable code (future)** — Quarto code-chunk options map onto the
  execution/display kwargs; until that ships, an imported cell is a listing, a
  `<code-block>` with the class `cell` whose `options` keeps its header for export
  (IX-Q2, answered).
- **`<html-passthrough>` (#37)** — not used on import: a raw node Pandoc hands over
  leaves a visible marker and a warning (IX-Q1, ruled on #187), unless the table of
  Pandoc's tree gives it a form (an HTML comment), or it is LaTeX, which is read ("LaTeX
  written in Markdown").

## Open design questions

Decisions owed before the feature is built; each is a discussion item in GitHub
Issues, decided there, not here.

- **IX-Q1 — Quarto v1 extension coverage.** *Answered* on #187 (2026-12-10): neither a
  classed passthrough nor a silent drop. Content always comes through in the nearest
  form that reads back, with a warning; a construct with no content to keep leaves a
  loss mark (`<lost>`) and a warning; a setting is listed once in the run's report. The
  boundary of the contract is the table. Two cases were settled on 2026-12-12: what a
  code cell would have printed leaves no mark, and the run says once that cells were not
  run (the finish line asks for a page without error marks and a run that says what was
  lost); a shortcode is kept as written, and reported.
- **IX-Q2 — code-chunk mapping before runnable code exists.** *Answered* on #187
  (2026-12-10): an inert listing that keeps the cell as written, its `#|` option lines
  in its body, written back as a cell on export. An executed mode is not designed. Its
  form, its report, and a hidden cell are in "The Quarto table" (ruled 2026-12-12).
- **IX-Q3 — export form decisions.** For LaTeX export, which document class /
  template assumptions are baked in vs configurable? For DOCX export, which
  reference styling (a default `reference.docx`) ships? These are projection
  choices, parallel to JATS export's structural defaults.
- **IX-Q4 — pandoc dependency posture.** *Answered* for the Pandoc on PATH: a soft
  dependency. The read itself finds out whether Pandoc is there; with none,
  `enscribe import` fails with one line naming where to get it, and the rest of
  Enscribe runs without it. Every run is bounded and runs in the input's folder
  ("The call to Pandoc"). For Quarto, the reader also looks for the Pandoc a Quarto
  install carries (ruled on #187). That fallback starts Quarto's Pandoc binary
  itself: a time limit on the `quarto pandoc` wrapper ends the wrapper and leaves
  Pandoc running.

## Related references

- `notes/specs/lift-lower-round-trip.md` — the round-trip correctness model
  Quarto interchange follows.
- `notes/specs/master-document.md` — the project model Quarto projects map onto.
- `packages/ehtml/elements/config.md` — the `<config>` / data-block
  surface Quarto frontmatter maps onto.
- `packages/ehtml/interchange/jats.yaml` — the JATS disposition table: what each
  construct becomes in JATS and back.
- Pandoc AST documentation (the `Pandoc` / `Block` / `Inline` types).
