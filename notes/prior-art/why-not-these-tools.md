# Why Enscribe reads other formats the way it does, and the tools it does not use

Written 2026-12-13; Stencila added 2026-12-17. Status: a first draft for Ariel to correct.

**Read this first.** This note is an assessment made today, not a record of a comparison made at the time. The choice to read LaTeX, Quarto and Word through Pandoc was made for version 0.1.0, in mid-2026. I can find no record that any of the tools below was weighed then. Two of them were not usable then and are still not released. So for each tool this note says what it is, what Enscribe does in its place, and why switching now would or would not help. Where I have not run a tool, it says so.

## What Enscribe actually does

"Rolling our own" is true of one layer and not of the others.

| Layer | What Enscribe uses | Its own work |
|---|---|---|
| Its own language (the shorthand and eHTML) | the unified, remark and micromark libraries | the grammar, the tree, the vocabulary. This is the product. |
| Reading LaTeX, Word, EPUB and plain Markdown | Pandoc, called as a program. Enscribe reads the tree Pandoc returns. | a table that says what each node of Pandoc's tree becomes |
| Reading Quarto and R Markdown | Pandoc's Markdown reader, after a small step of Enscribe's own that sets code cells and shortcodes aside | that step, and a table of Quarto's conventions (labels, cross-references, and soon theorems) |
| Writing LaTeX and Quarto | Pandoc's writers | a table from Enscribe's elements to Pandoc's tree, and LaTeX's own forms where Pandoc has none |
| JATS | no outside tool | reader and writer |
| The document model | Enscribe's vocabulary | all of it |

The reasons recorded in mid-2026 for the Pandoc bridge:

- LaTeX is a programming language for macros, not a document model. A reader has to expand macros, follow `\input`, and know the common packages before it can say what a thing is. Pandoc already does that for the common subset.
- One bridge covers many formats. The same tree comes back for LaTeX, Word, ODT, EPUB and Markdown, so one table serves all of them.

## What the Pandoc bridge has cost

These are measured, on issues, and worth stating beside the reasons.

- Pandoc's tree has no positions, so a loss cannot be marked at the place it happened (#546).
- Pandoc's LaTeX reader skips commands it does not know without a word in the tree (#647), drops comments (#652) and drops `\appendix` (#659).
- Pandoc's model has no theorem. A LaTeX theorem arrives as a generic block with the words "Theorem 1." typed in. A Quarto theorem arrives as a generic block with an id.
- Pandoc cannot read back a picture its own LaTeX writer wrote (#661).
- Pandoc is a program the author must install, and Enscribe needs version 3.10 or later. Rendering in the browser needs no Pandoc; importing and exporting do.

## The tools

### 1. unified-latex

- **What it is.** A set of packages for the unified framework that parse LaTeX into a syntax tree, change it, and print it. MIT licence. Its own description says LaTeX in effect has no grammar, so it parses with practical assumptions and then uses what it knows about particular macros. It has a converter to HTML with presets for several common macros and environments, a converter to Markdown, and one to PreTeXt. Version 1.8.3 added `\ref` in the PreTeXt converter.
- **What it would replace.** Pandoc, for LaTeX import only.
- **What it would give.** It is JavaScript and uses the library Enscribe is built on, so a LaTeX import could run in the browser with nothing to install. A syntax tree of the source keeps positions, comments, and every command, known or not. Those are four of the five costs listed above.
- **What it would cost.** A tree of the source is not yet a document. The layer that says "this environment is a theorem with this label, on this counter, and this `\ref` points at it" would be Enscribe's to write and keep. Pandoc's reader has that layer for the common packages. Word, ODT and EPUB would still need Pandoc, so there would be two bridges.
- **Measured on 2026-12-16,** on five papers written for it and on single features. As a converter in Pandoc's place it is far behind: it does not read captions, long or wide tables, or files read in, and an author's own commands only in part. As a parser it is exact: it says where each command, group and comment stands.
- **Verdict (ruled 2026-12-16).** Not in Pandoc's place. In front of it, yes: Enscribe reads a LaTeX file with its grammar and restates the few forms that Pandoc misreads (`notes/specs/interchange.md`, "Restated forms").

### 2. ISOS (isos.tools)

- **What it is.** A program that makes accessible HTML from LaTeX and from Quarto Markdown. Its repository describes it as tools to make university coursework written in LaTeX or Markdown more accessible. It has three parts: a processor from LaTeX to Quarto Markdown, a processor from Quarto Markdown to MDX, and a runtime with responsive styling and accessibility options. It is built on unified, written in TypeScript, and runs in a browser or in Node. The HTML file it saves holds the Markdown source, the processor and the runtime. It supports a stated subset of LaTeX. It does not run code cells. The repository has a folder named `unified-latex-forks`, so it appears to build on unified-latex. Its page shows 386 commits, no stars and no licence.
- **Why it matters more than the others.** It is the nearest neighbour to Enscribe, in two ways.
  - It is working evidence for the unified-latex route. Its documentation shows theorems numbered by LaTeX's own counter rules (a theorem numbered within a subsection, a lemma sharing the theorem's counter), theorem kinds an author declares with `\newtheorem`, `\cref` and `\autoref` printed as "Theorem 1.1", and `\input` followed through files. Enscribe is building the first of these on Pandoc now and has put the counter rules (#648) and an author's own kinds (#655) off.
  - It shares Enscribe's idea of one HTML file that carries its own source and the program that renders it, and it names accessibility as its purpose.
- **How it differs.** It converts in one direction: LaTeX or Quarto in, HTML out. Its middle form is Quarto Markdown, not a model of its own. It has no authoring language, no export back to LaTeX, and no JATS. Enscribe is an authoring language with its own vocabulary, read and written in both directions.
- **Its own limits, as documented.** `\ref` is not supported, by choice; only `\cref` and `\autoref` are. Tables are held to what a Markdown table can say. The supported LaTeX is a listed subset.
- **Could Enscribe use it?** Its LaTeX-to-Quarto step could in principle stand in front of Enscribe's Quarto import. Three things are in the way: no licence is shown, so its code cannot be reused yet; it has one maintainer and no visible users, which is a risk for a dependency; and Enscribe still reads Quarto Markdown through Pandoc, so nothing would move into the browser by that alone.
- **Not measured.** I have not run it.
- **Verdict today.** Do not adopt it. Study it. It belongs in the probe proposed under unified-latex: read the invented acceptance paper with it and see what its unified-latex forks add. And it is worth writing to its author, since the aims overlap.

### A note on Tauri

ISOS uses Tauri to turn its web page into a desktop program. Tauri is a toolkit for that: the interface is drawn by the operating system's own web view, not by a bundled browser. It is not a parser and has no bearing on import or export. It would matter only if Enscribe wanted a desktop program. ISOS's own page records a cost: the system web view cannot be asked to print to PDF, so its author expects to move to Electron, which bundles Chromium.

### 3 and 4. Quarto 2's parser, and the `quarto-markdown` repository

- **What they are.** Posit's post of 2026-05-07 says Quarto 2 has its own Markdown parser, written from scratch on Tree-sitter with a formal grammar for Quarto's dialect. It replaces Quarto 1's separate step for shortcodes and code cells. Its tree is compatible with Pandoc's and adds a source position to every node. A document can now fail to parse. Quarto 2 still ships Pandoc for other tasks. The post gives no version and no date. The `quarto-markdown` repository is a standalone program in Rust that parses Quarto Markdown and writes Pandoc's tree; it handles code cells and shortcodes. Its README says it is not yet used in Quarto and is not ready for production, and it has no release. MIT licence. The post does not name the repository; I take them to be the same effort.
- **What it would replace.** Enscribe's own small step before Pandoc, which does the same job: cells and shortcodes.
- **What it would give.** Quarto's real grammar in place of Enscribe's reading of it, and positions, which would let an import mark a loss where it stands.
- **What it would not give.** The meaning of Quarto's conventions. That a block whose id begins `thm-` is a theorem, and that `@thm-x` refers to it, is decided by Quarto's later filters, not by the parser. Enscribe's table of Quarto conventions would stay.
- **What it would cost.** A second program to install, beside Pandoc, until it can be used as a library.
- **Verdict today.** Not usable yet, by its own README. When it is released, replacing Enscribe's step with it is the natural move, and a small one: both hand Pandoc's tree to the same table.

### 5 and 6. OXA (the repository and its documentation)

- **What it is.** The Open Exchange Architecture: a specification, as JSON Schema, for scientific documents as structured data, meant for exchange between authoring systems and publishing. Version 0.0.1. The node types its repository lists are basic: text and its emphasis forms, inline mathematics, links, images, citations, paragraphs, headings, code blocks, quotations, sections and generic blocks. It names JATS, Schema.org and Pandoc's tree as ancestors. Its listed supporters include openRxiv, Stencila, Curvenote, Project Jupyter (MyST) and Posit (Quarto). The schema is CC0. I could not open the documentation page today.
- **What it is not.** A parser or a converter. It would not read a file for Enscribe.
- **What it could be for Enscribe.** A format to export to and import from, as JATS is. And a place to take the list Enscribe is building of what no shared model carries (#654): theorems, numbered displays, cross-references and their words. At version 0.0.1 the listed node types include none of those, which is the gap Ariel noted on 2026-12-12.
- **Verdict today.** Not a replacement for Enscribe's vocabulary; too early and too small. Worth watching, and worth a contribution once Enscribe's list exists.

## A system an author might choose instead

### 7. Stencila

- **What kind of entry this is.** Stencila is not a tool Enscribe might use inside itself, as the six above are: it is a whole system an author might choose instead of Enscribe, and it is here to be compared with, not adopted. I have not run it; everything below is from its README and the pages listed under Sources.
- **What it is, by its README.** "a platform for creating and publishing, dynamic, data-driven content", whose "roots are in scientific communication". Its current version, v2, is "a rewrite in Rust", reusing much of v1. Its documents are structured data on the Stencila Schema, "an implementation of, and extensions to, schema.org, for programmable documents". The README says CRDTs "will now be the foundational synchronization and storage layer". It runs code inside documents through "kernels". Apache-2.0 licence.
- **How far along it is, by its README's own marks** (read 2026-12-17). Its command line, desktop application and VS Code extension are marked alpha; the command line's row reads "Manage documents from the command line and read and edit them using a web browser". Reading, writing, importing and exporting documents are marked alpha; forking, merging and diffing documents, and a relay server, are planned. Of its formats, JSON, YAML and CBOR are marked stable; Markdown alpha; HTML and JATS under development (reading HTML is only planned); MyST Markdown in progress; R Markdown, Jupyter notebooks, Word, LaTeX, ODT, PDF and Pandoc's tree are planned: Word, LaTeX and ODT through Pandoc, PDF through HTML, R Markdown and Jupyter notebooks through Markdown. Its kernels for Python, Bash and JavaScript are marked beta, R alpha, and Jupyter kernels in progress. The README's roadmap aims at a 2.0.0 release "by the end of Q3 2024" and marks its audits planned for 2023, while its releases page lists v2.19.0 of 27 October as the latest: the README's marks are older than the code.
- **Its funding.** The Alfred P. Sloan Foundation lists a 2018 grant of $609,500 to Code for Science and Society, with Nokome Bentley as investigator, "to support better use of spreadsheets in research" through the development of Stencila, which the grant describes as "a spreadsheet tool that enables researchers to execute Python, R, or SQL code from within individual cells": an earlier form of the project than the one its README describes now. The README's supporters are shown as logos, linking among others to the Sloan Foundation and to Code for Science and Society. Stencila is also among the listed supporters of OXA (entries 5 and 6).
- **Where it differs from Enscribe.**
  - *The document.* In Stencila a document is structured data on its schema; formats are ways in and out of it. In Enscribe a document is text an author writes (the shorthand), and its canonical form is HTML a browser shows as it is.
  - *Running code.* Stencila runs code in a document; that is its centre. Enscribe runs none yet: it is planned (#39, #353).
  - *Other formats.* Stencila's README marks Word, LaTeX and R Markdown as planned. Enscribe imports Word, LaTeX, Quarto, R Markdown and JATS today, and exports Quarto, LaTeX and JATS.
  - *What an author needs.* Stencila is a program to install, whose command line also lets a document be read and edited in a browser. An Enscribe document can be a single HTML file that a browser opens, edits and saves, with nothing installed.
- **Verdict today.** Nothing to adopt: it is a different answer to a neighbouring question, with code at its centre where Enscribe has the written document. Worth naming on a page that compares Enscribe with other systems, and worth reading again when its formats leave "planned".

## What would change these verdicts

- `quarto-markdown` has a release and can be called from JavaScript: use it for the step before Pandoc.
- unified-latex reads a whole paper, with its captions, its tables and an author's own commands: a LaTeX import in the browser becomes a real option.
- OXA gains nodes for theorems, numbered equations and cross-references: add it to the planned formats.

## Sources

- unified-latex: https://github.com/siefkenj/unified-latex and the npm pages of its HTML and Markdown converters (read 2026-12-13; the repository page from a copy stored 2026-11-26).
- Quarto 2 parsing: https://opensource.posit.co/blog/2026-05-07_quarto-2-parsing/ (read 2026-12-13).
- quarto-markdown: https://github.com/quarto-dev/quarto-markdown (read 2026-12-13).
- OXA: https://github.com/oxa-dev/oxa (a copy stored 2026-10-26). https://oxa.dev/articles/documentation could not be opened.
- ISOS: the text of https://isos.tools/ as Ariel pasted it on 2026-12-13, and https://github.com/isos-tools/isos (read 2026-12-13).
- Tauri: https://v2.tauri.app/ (a copy stored 2026-12-12).
- Stencila: its README, https://github.com/stencila/stencila and https://raw.githubusercontent.com/stencila/stencila/main/README.md, and its releases page, https://github.com/stencila/stencila/releases (read 2026-12-17).
- The Sloan Foundation's grant G-2018-11247 to Code for Science and Society: https://sloan.org/grant-detail/G-2018-11247 (read 2026-12-17).
- Enscribe's own record: the design text of mid-2026 on the Pandoc bridge; issues #546, #647, #652, #654, #659, #661.
