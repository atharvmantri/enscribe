# Changelog

What each version of `@enscribejs/cli`, `@enscribejs/enscribe` and `@enscribejs/ehtml` changes for
someone who installs it. A change that such a person would notice adds its line under "Unreleased", in the
same branch as the change. A line stands under "Breaking changes" when a document or a command that worked
in the last version stops working or gives a different result. At a release, the person who publishes reads that section, corrects it, and
gives it the version and the date. The commit log is the record of every change.

## Unreleased

### Breaking changes

### New

### Changed

## 0.5.1 — 2026-12-15

Install it, or update to it, with `npm install -g @enscribejs/cli`. It needs what 0.5.0 needs: Node.js 22
or later, and Pandoc 3.10 or later to import and export.

### New

- A Word file's citations placed by Zotero or EndNote come across as citations, with the works they cite.
  This has been tried on files written in those programs' formats by our tests, not yet on a file saved by
  Zotero or EndNote itself.
  Those placed by Mendeley or by Word itself, and EndNote's longer ones, mostly keep their words, and the
  run says so.
- Importing a Word file says what does not come across: pictures it only links to, charts, diagrams and
  some text boxes, tracked changes and comments, and the words of a running header or footer.
- An import says when a picture is in a format that browsers do not show (EMF and WMF).
- Works listed under `references:` at the top of a Markdown or Quarto file are imported. Before, citing one
  showed it as missing.

### Changed

- A page of a website shows its words at once. Before, every page first loaded the programs that draw
  diagrams, even a page with no diagram.
- Pointing at a reference to a diagram shows the diagram. Before, it showed the diagram's source.
- The command, the library and the vocabulary ask for each other's exact version, so an install never
  mixes two versions.

## 0.5.0 — 2026-12-15

Install the command with `npm install -g @enscribejs/cli`. It needs Node.js 22 or later; import and
export also need Pandoc 3.10 or later on the PATH.

### New

- `enscribe export <file.emd> --to quarto` or `--to latex` writes an Enscribe document as a Quarto file
  (`.qmd`) or a LaTeX file (`.tex`), through Pandoc, with the works it cites in a `.bib` file beside it.
  What it cannot write, it says.
- `enscribe import` reads a Quarto file (`.qmd`) or an R Markdown file (`.Rmd`) with Quarto's
  conventions: references such as `@fig-x`, an equation's label `{#eq-x}`, and a number only for what
  carries a label. A code cell comes in as a listing of its code; nothing runs, and the run says so.
- `enscribe import` reads a LaTeX file (`.tex`) with LaTeX's conventions: `\label`, `\ref` and `\eqref`,
  citations from the bibliography `\bibliography` names, and figures with their captions. A command it
  does not read is left out and named, with its line.
- `enscribe import` says what it leaves out or changes, one sentence for each kind with its count, and a
  summary at the end.
- `enscribe import` and `enscribe export` take `--pandoc-time` and `--pandoc-memory`, the limits Pandoc
  runs under.
- `enscribe import` writes the pictures a Word, OpenDocument, EPUB or RTF file holds into a folder
  beside its output.
- `enscribe build --single-file --assets inlined` writes one file with the engine inside it, which opens
  from disk with the editor. The page asks before an unsaved change is lost, and says where a save went.
- `enscribe export-jats --package -o <folder>` writes the XML and the pictures it names into one folder.
- `enscribe render --emit-css` prints the default stylesheet, `--css <file>` links your own stylesheet
  instead, and `--title` sets the page's title.
- `@enscribejs/ehtml`, the vocabulary as data, is published for the first time; the other two packages
  depend on it.

### Changed

- `enscribe render`, `enscribe import` and `enscribe import-jats` write a complete page by default:
  `<!DOCTYPE html>`, a title, and the stylesheet inside. `--fragment` writes the bare fragment, as 0.4.1
  wrote by default.
- `enscribe import` and `enscribe export` need Pandoc 3.10 or later. With an older Pandoc they stop with
  one line saying which Pandoc was found.
- The command and the library need Node.js 22 or later; 0.4.1 said 18.
- The command and the library list every package they load. `vfile` was missing, and an installer that
  gives each package only what it lists could leave it out.
