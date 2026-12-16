# @enscribejs/cli

The `enscribe` command-line tool — a thin layer over the Enscribe pipelines for
rendering documents to HTML, exchanging JATS XML, and rewriting source between
authoring registers. It adds no capability the library does not already have; it
is a convenient command-line front end.

## Install

```bash
npm install -g @enscribejs/cli
```

This puts an `enscribe` command on your PATH. (Without a global install, run it
via `npx @enscribejs/cli …`.)

## Commands

### `enscribe render`

Render an `.emd` file to HTML. The default output is a **complete, styled,
standalone HTML page** — doctype, a `<title>` derived from the document, and the
default stylesheet inlined — that opens and reads on its own. Use `--fragment`
for the bare eHTML fragment when embedding in a larger page.

```bash
enscribe render paper.emd                 # standalone HTML page to stdout
enscribe render paper.emd -o paper.html   # to a file
enscribe render paper.emd --fragment      # bare eHTML fragment (no doctype/head/CSS)
enscribe render paper.emd --css house.css # link YOUR stylesheet instead of inlining the default
enscribe render --emit-css > enscribe.css # print the default stylesheet and exit (no input needed)
enscribe render paper.emd --no-embed      # link fonts / KaTeX CSS from CDNs
enscribe render paper.emd --dsl-mode live-link
```

Options: `-o, --output <file>`, `--fragment` (emit the bare eHTML fragment — no
doctype/head/stylesheet), `--css <path-or-url>` (link the given stylesheet from
`<head>` instead of inlining the default), `--emit-css` (print the default
stylesheet and exit), `--title <text>` (override the derived page title),
`--embed` (default) / `--no-embed`,
`--dsl-mode <skip|live-link|live-inline|static>`, `--toc` (a table-of-contents
sidebar — for a book it is the left chapter rail of the reading interface;
`--toc=auto` shows it only past three sections), `--theme
<default|modern|compact|tufte>` (inject a theme's token overrides),
`--chapter-nav` (opt into the single-chapter PAGING view for a book with
`--toc`; default off — the book renders as one scrolling document with
chapter-navigation chrome), `--quiet`.

### `enscribe build`

Build a document that is split across files: the first file names its parts
(`<chapter src>`, `<section src>`, or a website's pages), and `build` renders
them together, with numbers and cross-references across them. It also builds one
document as a page you can edit in the browser.

```bash
enscribe build book.emd -o book/                # a book: one page per chapter
enscribe build book.emd --single-page -o book.html   # the whole book on one page
enscribe build paper.emd --single-file --assets inlined -o paper.html   # a page to open from disk and edit
enscribe build paper.emd --live -o paper-live/  # a folder to serve; add ?edit to the address to edit
```

`--single-file` writes one `.html` that holds the document and the files it names, and
opens from disk. When the document is one file, the page has an editor, and Save writes
the page again, with the changes in it. With `--assets inlined` Enscribe is inside the file
too, and the page needs no network, except to draw diagrams; without it, the page loads
Enscribe from the web when it is opened. `enscribe build --help` lists the options.

### `enscribe export-jats`

Export an `.emd` file to JATS 1.3 Archiving and Interchange XML (BITS 2.0 for
books).

```bash
enscribe export-jats paper.emd                # XML to stdout
enscribe export-jats paper.emd -o paper.xml   # XML to a file
```

### `enscribe export`

Export an `.emd` file to Quarto (`.qmd`) or LaTeX (`.tex`) through
[pandoc](https://pandoc.org). **Requires Pandoc 3.10 or later on `PATH`.**

```bash
enscribe export paper.emd --to quarto -o paper.qmd
enscribe export paper.emd --to latex -o paper.tex
enscribe export paper.emd --to latex          # LaTeX to stdout
```

`enscribe export --help` lists its options. [How import and export work](https://enscribejs.github.io/enscribe/import-and-export/import-export/)
says what an export writes and how to read what a run prints, and
[What translates](https://enscribejs.github.io/enscribe/import-and-export/interchange/) lists every construct and what it becomes.

Beside the output the export writes what the output names: the document's
libraries as one BibTeX file (`paper.bib`, which LaTeX's output cites with
biblatex), and the pictures the document holds, in a folder (`paper-media/`). It
replaces a `.bib` only if it wrote it; a `.bib` it did not write stops the export
with one line.

### `enscribe lift`

Rewrite a document that mixes markdown idioms (`# Title`, `**bold**`), sigil
shorthands (`<# Title #>`), and canonical tags into equivalent source in
canonical form (`<section | Title>`, `<b | bold>`).

```bash
enscribe lift paper.emd                  # canonical source to stdout
enscribe lift paper.emd -o canonical.emd # to a file
```

The output re-parses to the same document (round-trip fidelity) for common
documents. `enscribe lift --help` says which forms are not written as named tags.

### `enscribe lower`

The reverse of `lift`: rewrite canonical (or mixed) source toward the shorter
authoring registers. By default it lowers sections to sigil shorthands
(`<section | Title>` → `<# Title #>`); with `--markdown` it additionally emits
markdown idioms (`## Title`, `**bold**`, `*italic*`, `~~strike~~`) wherever they
are lossless.

```bash
enscribe lower paper.emd              # toward sigil shorthands
enscribe lower paper.emd --markdown   # toward markdown idioms where lossless
```

A construct that carries attributes a register can't express stays in the fuller
form — e.g. an id-bearing section keeps a sigil (`<# #sec:intro | Title #>`) even
under `--markdown`, because a markdown heading cannot carry the id.

Like `lift`, `lower` parses through the same `strict-mode`-aware path, so a
`sigil`/`canonical` document's literal markdown and sigils stay literal across the
round-trip.

### `enscribe import-jats`

Import a JATS XML article into Enscribe — a **complete, styled standalone HTML
page** by default (the same standalone document `render` emits, so `--fragment`,
`--css`, `--emit-css`, and `--title` apply), or canonical `.emd` source with
`--emd`.

```bash
enscribe import-jats paper.xml                 # → HTML on stdout
enscribe import-jats paper.xml -o paper.html   # → HTML to a file
enscribe import-jats paper.xml --emd           # → canonical .emd source
```

Import is **incremental and deliberately lossy** (JATS's vocabulary is far larger
than eHTML's). Today it maps document structure (article/front/body/sections,
paragraphs, lists, block quotes), inline formatting (bold, italic, underline,
strike, monospace, super/subscript, links), citations & bibliography
(`<xref ref-type="bibr">` → `<cite>`, `<ref-list>` → a BibTeX `<library>` plus a
`<bibliography>`), math (`<inline-formula>`/`<disp-formula>` from `<tex-math>`
or MathML), figures, tables, cross-references, and footnotes (`<fig>`,
`<table-wrap>` → CSV, `<xref>` → `<ref>`, inlined `<fn>` → `<note>`), and the
theorem family, DSL blocks, and code listings (`<statement>` → theorem/lemma/…,
a DSL `<fig><preformat>` → `<mermaid>`/`<abc>`, `<preformat>` → code). Reader-facing
apparatus (keywords, acknowledgments, funding, appendices, glossary) is preserved
as readable content; pure publishing metadata (journal-meta, article-ids,
permissions, page positioning) is dropped silently; anything unfamiliar warns
once. See the `jats-import` module
([`@enscribejs/cli/jats-import`](https://github.com/enscribejs/enscribe/blob/main/packages/cli/src/jats-import/index.js)) for the current
mapping.

### `enscribe import`

Import LaTeX, Quarto, R Markdown, DOCX — anything [pandoc](https://pandoc.org) reads — into
Enscribe: a complete, styled HTML page by default, or Enscribe source with `--emd`.
**Requires Pandoc 3.10 or later on `PATH`.**

```bash
enscribe import paper.tex -o paper.html     # LaTeX → HTML
enscribe import paper.tex --emd -o paper.emd
enscribe import slides.qmd -o slides.html   # Quarto
enscribe import report.docx -o report.html  # DOCX
enscribe import thesis.txt --from latex     # a LaTeX file by another name
```

`--from` names the format, and the format decides how the file is read, as the file's
ending does.

`enscribe import --help` lists its options and the conventions each format is read with.
[Bring your own document](https://enscribejs.github.io/enscribe/import-and-export/bring-your-document/) takes a file from import to a live
page you can edit, [How import and export work](https://enscribejs.github.io/enscribe/import-and-export/import-export/) says how to read
what a run prints, and [What translates](https://enscribejs.github.io/enscribe/import-and-export/interchange/) lists every construct.

A picture the document names that is not there is said, one line for each. A Word,
OpenDocument, EPUB or RTF file holds its pictures inside it, and so does a notebook
what its cells printed and what is attached to them: the import writes them beside its
output, into a folder named after it (`paper-media/` beside `paper.emd`), each under a
name made from its bytes, and says so in one line. It writes over no file that holds
other bytes: that stops the import before anything is written. A picture in a format
browsers do not show (EMF, WMF, PDF, EPS, PS) is named in one line. A page written into
another folder takes the pictures its document names by a path with it, as `render` does,
over a file of the same name.

A Word file is read as if its tracked changes were accepted. A citation that Zotero or
EndNote placed comes across as a citation, with the works it cites. The run says, once
each, what does not come across: how many tracked changes and comments there were, which
pictures the file only links to, how many drawings were left out (charts, diagrams, some
text boxes and pictures), which words were left out with a text box in a table's cell or a
note, which words its running header and footer hold, that its headings had numbers, and
how many citations it could not read and kept as their words (Word's own, most of
Mendeley's, and some of EndNote's).

### Help and version

```bash
enscribe --help
enscribe render --help
enscribe --version
```

## Exit codes

`0` on success, `1` on error (missing input, unknown command, unreadable file).
