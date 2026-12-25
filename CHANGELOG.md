# Changelog

What each version of `@enscribejs/cli`, `@enscribejs/enscribe` and `@enscribejs/ehtml` changes for
someone who installs it. A change that such a person would notice adds its line under "Unreleased", in the
same branch as the change. A line stands under "Breaking changes" when an author or a script has to act: a
tag, a setting, an export or a command is removed or renamed; a number, an address, a list or a text changes;
or output that a script may read changes. A page that only looks different, with the same words, is under
"Changed". At a release, the person who publishes reads that section, corrects it, and gives it the version
and the date. The commit log is the record of every change.

## Unreleased

### Changed

- A page inside a website menu group whose title has no Latin letters or digits now gets links relative to its actual output folder. Previously the empty group slug introduced a leading slash and made page links climb one folder too far.

### Breaking changes

- `<$ … $>` and `<$$ … $$>` take no settings: everything between the two signs is the formula, a `|` included, so
  `<$ |x| $>` shows |x|. A label, a class, a flag or an environment word is written in the tag:
  `<display-math #eq:mass>` … `</display-math>`, `<math align>` … `</math>`, `<inline-math .key>` … `</inline-math>`.
  A sign written with settings now reads them as part of its formula, and nothing warns of it:
  `<$$ #eq:mass | E = mc^2 $$>` shows KaTeX's red error in its place, and a reference to its label is reported as not
  found; `<$$ -numbered | a = b $$>` and `<$ .key | x $>` show the words as part of the formula. `lift`, `lower` and
  `enscribe import` write a math tag that has settings as the named tag.
- The registry's `assign()` (`@enscribejs/enscribe/core/registry.js`) takes the tree node an entry is about,
  `{ node }`, in place of `{ position }`, and the entry keeps that node's position; `onCollision` is given `node` in
  place of `position`. A call that still gives `{ position }` gets no error, but its entry has no position, and the
  message about a duplicate id no longer says where the first one stood.
- A message about a place in a chapter's file or an included file names that file, by its path from the folder of
  the file the command was given: `enscribe build book/master.emd` names `book/ch1.emd`. Before, it named the main file
  with the other file's line and column. The terminal lists each file's messages under that file's name, the summary
  counts each file on its own line, and each page's record (`data-enscribe-diagnostics`) and the browser's console give
  that file. The message about a duplicate id names the first one's file when it is another file (`first declared at
  book/ch1.emd:7:1`), and the tip for a Markdown form or an HTML tag is given once in each file, not once in the whole
  document.
- On a website, a link or a cross-reference to an id that its own page's author wrote stays on that page, also when
  the author of a later page wrote the same id (the build warns of that id as a duplicate anchor). Before, it went to
  the later page. A link from a third page still goes to the later page.
- A cross-reference is written `<xref @fig:cup>`, and in HTML `<emd-xref>`. `<ref>`, `<emd-ref>` and the setting
  `ref-prefix-<kind>` stop working: `<ref @fig:cup>` gets the warning for a tag Enscribe does not know, and
  `ref-prefix-fig` the warning for a setting it does not know. Write `<xref @fig:cup>` and `xref-prefix-fig` instead;
  a search for `<ref` and `ref-prefix-` finds every place. On the page, a cross-reference is a link of the class
  `xref` (`xref-error` for a missing target), its attributes are `data-xref-type` and `data-xref-format`, a missing
  target prints `??xref: fig:none??`, and the kinds of message are `xref:target-not-found` and its kin.
- A figure, table, equation, theorem, box or minipage is numbered when it has a label (`#fig:cup`), when numbering is
  on for its kind (`<config number-figures />`), or when it carries `+numbered`. `-numbered` always wins. Before,
  figures, tables, equations and theorems were numbered with nothing asked, even with no label, and a table with no
  caption showed a bare "Table 1.". `<config number-equations number-figures number-tables number-theorems
  number-definitions number-examples number-minipages />` numbers those again.
- A box, a remark or a proof with a label is numbered, and a reference to it prints its number ("remark 1"). Before,
  it had no number, and a reference printed the end of its label ("one"). `-numbered` on it gives the old look. A
  theorem or other statement with no number prints its word: "Theorem." or "Theorem (Pythagoras).". Before, it printed
  no word. The exports follow the same rule: an unnumbered statement goes to LaTeX as `theorem*`, and to JATS with no
  `<label>`.
- The list of references holds only the works the document cites. Before, it listed every work in the bibliography
  file. `<bibliography type=full>` lists them all; before, that setting did nothing.
- Some headings have a new address. A title with accents or in another script keeps its letters (`#sec:résumé`,
  before `#sec:r-sum`), and a numbered page with its contents list at the side drops the number (`#sec:results`,
  before `#sec:1results`). Where two headings have the same words, the `-2` goes to the later one. A title with
  mathematics has one address in a book on one page and in a book cut into pages. An id you write yourself never
  changes. A link from elsewhere to such a heading needs its address changed.
- A tag whose opening ends a line in the middle of a sentence ends at its closing tag in the same paragraph, as
  `<em>` and then `important</em>` on the next line do. So `<cite @smith2020>` at the end of a line, with a `</cite>`
  later in its paragraph, holds the words between them. Before, such a tag ended with its line, and `<em>` came out
  empty.
- A backslash in `<code | …>` and the other tags that keep their words as typed is a plain backslash. Before, most
  backslashes emptied the tag, and `\\`, `\|` and `\<` lost their backslash. If you doubled a backslash there, it now
  shows twice.
- `<config playground=… />` is gone, and a site that has it gets the warning for a setting Enscribe does not know.
  Before, it drew an "Open in playground" link on each page. `<config editable />` gives every page its own editor
  (see New).
- A `<config>` setting given a word it does not take keeps its default, as its warning says. Before, a yes-or-no
  setting such as `toc=yes` acted as on, `toc-location=Left` was read as `left`, and a wrong word for `strict-mode`
  kept an earlier mode.
- A `<config>` flag written with its sign is the setting: `<config +toc />` turns the contents list on, as
  `<config toc />` does, and `<config -toc />` is `toc=false`; `enscribe lift` writes them `toc=true` and `toc=false`.
  A flag in any form now wins over the same setting written with `=`, as it does on every other tag, so
  `<config toc toc=false />` has its contents list; and the settings panel's Default takes a flag out in any form.
  Before, a signed flag in `<config>` did nothing and said nothing, `lift` kept it as written, `toc=false` won over a
  bare `toc`, and Default left a bare or signed flag in place.
- A live document kept in several files follows the strict mode its main file sets. Before, only the built page did,
  so a live page could show what the built page refused.
- `enscribe lift` and `enscribe lower` write some things another way. A code block is `` <``` python | `` with its code
  on the lines after it; before, it was a Markdown fence. A value such as `@fig:x`, `-neg` or `+pos` is written
  without quotes. A tag's `|` is written only where it is needed; before, it was written whenever the words held one.
  Code or mathematics that a sign cannot hold is written in its long form (`<inline-code>…</inline-code>`).
  `enscribe lower` writes a link with its address first (`<a https://example.org | words>`); before, it wrote
  `href=`. Both commands now print the warnings a render prints. A script that reads their output may need changing.
- In the HTML Enscribe writes, a theorem's name is a `<theorem-name>` element inside its label, and `<theorem>` no
  longer has `data-name`. A caption of one paragraph has no `<p>` inside its `<figcaption>` or `<caption>`. A note in
  the list of notes is one `<p>` holding its number, its words and its arrow back. A stylesheet or a script that
  relies on the old shapes needs changing.
- In the HTML Enscribe writes, the title block of a document or a book part is `<title-block>`. Before, it was
  `<meta>`, which a browser ends at once, so the title stood outside it. A stylesheet that names
  `meta[data-document-type]` needs `title-block` instead.
- For code that uses the library:
  - `renderLiveArticleEditView`, `renderLiveChapterEditView` and `renderLiveChapterPreviewBody` are gone from
    `@enscribejs/enscribe`;
  - the path `…/interpreter/plugins/ref-resolution` is now `…/xref-resolution`, `enscribeRefResolution` is
    `enscribeXrefResolution`, `…/core/ref-prefixes` is `…/core/xref-prefixes`, `harvestCrossRefRegistry` is
    `harvestXrefRegistry`, and `ENSCRIBE_CROSSREF_REGISTRY` is `ENSCRIBE_XREF_REGISTRY`;
  - `readTableData`, `parseTableData` and `buildTableBodyHast` are gone from `…/interpreter/handlers/table`;
    `FRAMEABLE_LIFTABLE`, `getFrameableLiftSpec` and `isFrameableLiftable` from `…/core/frameable-elements`;
    `booleanValuesOf` and `configValueSpellings` from `…/interpreter/lib/config-options-doc`;
    `ENSCRIBE_SOURCE_HANDLERS`, and the shell writers' `headExtra` option.
- In `@enscribejs/ehtml`, the vocabulary's entry `ref` is `xref`, and fewer kinds are numbered by default.
- A citation style is one that citation-js has: `apa` (the default), `vancouver` and `harvard1`. A name it does not
  have, such as `ieee`, `chicago-author-date` or `author-year`, now gets a warning that names these three, where it was
  accepted in silence; the page shows APA, as it did. The default's name is `apa` where it was `chicago-author-date`,
  and the settings gear offers the three. The LaTeX export writes the style the page shows: biblatex's `apa` for a
  document with no style, or with a name citation-js does not have, where it wrote `authoryear`, `ieee` or `numeric`.
- Enscribe needs Node.js 22.12 or later. Before, it asked for Node.js 22. On an older Node 22, npm warns at install that
  the packages ask for a newer one, and a page whose music is drawn at build time stops with an error.
- A `<library>` whose text is a DOI or a Wikidata id is no longer read from the web: the run says it could not be
  read. Before, the entry was fetched while the page was made.
- `@enscribejs/enscribe` no longer exports `enscribeListStructuring`. The gate makes every list the `<list>` tag
  holding `<li>` tags, and no step lowers it to Markdown's list any more. A script that imported it gets an error.
- `enscribe lift` and `lower` write a list's flags as `+ordered` and `+reversed`, after its settings:
  `<list ordered start=3>` is now written `<list start=3 +ordered>`. Before, the flags were written as bare words
  first.
- `--pandoc-time`, on `enscribe import` and `enscribe export`, takes a whole number of seconds from 1 to 86400, one
  day, and its message says so. Before, it took any whole number above zero: one of 16 digits or more could be read as
  another number, and one of 21 digits or more could stop the run with the line for a fault inside Enscribe.
- In a book whose figures are numbered by chapter, every numbered element counts within its chapter and carries the
  chapter's number: a figure, a table, an equation, a statement, a box and a minipage alike. One in an appendix carries
  the appendix's letter: "Figure A.1". One in a chapter left out of the numbering (`-numbered`) counts on with the
  chapter before it, and the chapters after it keep their own numbers. Before, an appendix's elements counted on with
  the last chapter's number ("Figure 2.3"); every chapter after a `-numbered` one carried the next chapter's number
  ("Figure 3.1" in the chapter headed 2); and a box, a remark, a proof and a minipage counted through the whole book
  behind their chapter's number ("Box 2.2" for the first box of chapter 2). `<config counter-reset-scope=none />`
  gives one count through the book, for every kind alike. Cross-references, the JATS export and the LaTeX export's
  counters (`\newtheorem{remark}{Remark}[chapter]`) carry the new numbers.

### New

- A page you can edit has three buttons: View, Edit and Side by side, on an article and on a book's chapter. Switching
  does not load the page again, and the next page opens the same way. While you edit, a page shows the text it takes
  from other files. On a website, a change stays in the browser tab until the tab is closed or the page is loaded
  again, and the page says "Changed here only". Before, a live page had an Edit/Read button that loaded the page again
  and dropped a change, Source and Preview tabs, and a layout button.
- Every page of a website can be edited in the reader's browser when the website's main file has `<config editable
  />`. The build then publishes each page's source beside it, comments included, with the files it reads, and says so.
- The editor colours the source as Enscribe reads it, so the colours and the page agree. A tag left open has a wavy
  red line under it, and a tag Enscribe does not know a dotted one. Enscribe's own marks are one grey, your words keep
  their strength, and code reads as code. A theme can set the editor's colours, with a light and a dark value each. A
  code box marked `enscribe` on a page takes the same colours.
- Every heading has an address, and a `#` beside it links to it. The sign shows when you point at the heading or reach
  it with the keyboard, and always on a phone. `<config heading-links=false />` turns it off.
- A picture's `width` sizes it on the page: `width=50%` is half the column, and `5cm` or `300px` is that length, never
  wider than the column. `align=left`, `right` or `full-width` places it. Before, the page ignored both. A width the
  page cannot read is named in the run.
- A caption, title or theorem name written as a setting (`caption="…"`) holds what any text holds: mathematics,
  emphasis, code, links, references, citations and notes. A `<caption>` written first inside a table, a drawing, a
  diagram or a minipage is its caption, also on the same line as the rest. Before, Enscribe asked for `caption="…"`.
- A dataset can be kept in a file: `<dataset #harvest src=harvest.csv />`.
- `enscribe build` of a website takes `--site-url <address>`, where the site is published, and `--one-file <slug>`,
  which writes that page a second time as one file whose links lead to the published site.
- `<a … +download>` makes the browser save the linked file instead of opening it.
- `enscribe build` reads a document written in HTML with Enscribe's tags (an `.html` file whose root is
  `<emd-article>` or `<emd-book>`) into the same tree as the same document written in `.emd`. In a browser,
  `enscribe.defineElements()` shows such a document as written: numbered, linked, with its notes and references.
- A page of ordinary HTML with some of Enscribe's tags and no `<emd-article>` is read as a loose article:
  `enscribe build` writes its built file, and in a browser the library shows its tags.
- In a document written in HTML, a paragraph whose note holds paragraphs or a list is written `<emd-p>`, and it looks
  like a `<p>`. `enscribe build` says where a browser would cut a `<p>` short, and where an Enscribe tag has no
  closing tag.
- `enscribe build paper.html` writes the built file of an article written in HTML: the file as written, with
  Enscribe's parts written into its tags, and `default.css` beside it. A browser shows it whole with no JavaScript.
  `--fragment` gives the page the same document written in `.emd` gives.
- In a document written in HTML, a note's arrow back in the list of notes leads to the note's number in the text, in a
  browser and in a built file with JavaScript off. Before, it led nowhere. A theme styles that number with an ordinary
  rule, `sup[data-note-id]`, as on a page made from the shorthand.
- A document written in HTML loads Enscribe's library with two lines: `dist/default.css` in its head and
  `dist/enscribe-elements.js`, which loads the library and calls `enscribe.defineElements()`. Before, an author copied
  the library and the stylesheet from two folders of the package and wrote the call. The package's `dist/` now holds
  `default.css`, and a one-file page, and a live folder built with `--assets cdn`, load the stylesheet from there.
- The class `.visually-hidden` hides words from the eye only. A picture marked `.logo`, and a website's icon when its
  `<meta>` is marked `.logo`, is drawn light on a dark page.
- Importing a Quarto or an R Markdown file reads Quarto's blocks. A block labelled `#fig-…` or `#tbl-…` becomes the
  figure or table it frames, and a reference to it shows its number. A block labelled `#lst-…` becomes a figure that
  holds its code. A callout becomes a box of its kind. A code cell whose `#|` lines give a figure's label and caption
  becomes a numbered figure that holds the cell's code, which is not run. A passage written only for another output
  (`.content-visible when-format="pdf"`) is left out, and the run names it. Before, a caption came in as a loose
  paragraph and a reference to the block found nothing.
- Importing a Quarto, R Markdown or Markdown file reads the LaTeX written in it as a LaTeX file is read: tables,
  references, theorems and equations come in, and a `\label` inside `$$ … $$` labels its equation. Before, each piece
  showed as a marker, and a reference to such an equation found nothing. A heading marked `{.appendix}` becomes an
  appendix, lettered when sections are numbered.
- Importing an R Markdown file pastes in its child documents (`child="part.Rmd"`) where their chunk stood. Before,
  such a chunk came in as an empty listing.
- Importing a Quarto or R Markdown file reads a caption or a title written as a setting (`fig-cap="A *cup*"`) as
  Markdown, so its emphasis, mathematics and code come through. Before, the marks came in as typed.
- Where a Markdown link, picture or footnote, or a link named on its own line (`[site]: https://…`), shows as typed,
  the run says so once in each file, at the first, and says what to write instead, such as
  `<a https://example.com | my site>` or `<^ The note.>`. It says the same of a `\label` typed inside mathematics,
  of `<img>` and `<h1>` to `<h3>`, for which Enscribe has tags of its own, and of a code block opened
  ```` ```{r} ````. In a strict document, the mark on such a form gives the same words. Before, the page showed the
  characters, and nothing said why.
- A link can go to a place on another page of a website: `<a install#sec:windows | the Windows steps>` goes to the
  page `install`, at its heading or element `sec:windows`. A link written `<a href=#sec:windows>` goes there too when
  another page holds the place, and in a book cut into pages it goes to the chapter that holds it, as it does in the
  book built as one page. A link to a place that no page holds gets a warning, `link:place-missing`, in a lone document
  too. Before, `<a install#sec:windows>` was written out as the address `install#sec:windows`, which a built site does
  not have, a link to a place on another page or chapter stayed on its own page, and nothing warned.
- A citation style can be any CSL style, given as its file: `<config citation-style=styles/nature.csl />`. The path
  starts from the `.emd`'s folder, and a one-file page carries the file; with `enscribe render`, the file can be a
  web address. Every style is written in English. The LaTeX export writes a numbered style file as biblatex's
  `vancouver` style, which numbers the works as the page does, and any other style file as `authoryear`, with a
  warning. Before, the setting took only the three styles citation-js has, `apa`, `vancouver` and `harvard1`.
  web address. Every style is written in English. Before, the setting took only the three styles citation-js has,
  `apa`, `vancouver` and `harvard1`.
- A figure whose picture is a PDF (`<fig src=contour.pdf>`) shows that picture on the page: a build makes an SVG of the
  PDF's first page beside the page, `contour.pdf.svg`, with Poppler's `pdftocairo`, and a one-file page carries it.
  Before, the page named the PDF, which a browser does not show as a picture, and nothing said why. The document and its
  exports keep the PDF. A live page whose SVG no build has made shows the picture's words and says what makes it shown.

### Changed
- With the heading signs turned off (`heading-links=false`), a link the author writes to a heading lands on it: on the
  same page, from another chapter of a book cut into pages, and from another page of a website, built or live. Before,
  the heading had no address and the browser did not move.
- In `@enscribejs/ehtml`, three examples of `<note>` hold only the example's HTML. Before, each held the whole page,
  with the hover preview's stylesheet and script: about 60,000 characters. `data.js` is about a third smaller: 541 KB
  before, 353 KB now.
- A list of references written between two sections (`<bibliography />`) stands there, as a section of its own at their
  level. Before, it was moved after the last section. A list written after the last section stays at the end. An import of
  a Pandoc Markdown, Quarto, R Markdown or LaTeX file says the list is moved only when it stands after an appendix.
- A reference to a glossary entry with an id (`<xref @term:otter>`) is a link into the entry, showing its term ("Otter"). Before,
  the page showed an error mark and the run said the target was not found.
- A display equation stays in its paragraph, as in LaTeX, in every spelling (`<$$ … $$>`, `<display-math>`, `<math>`,
  `<align>` and the other environment tags): the words after it go on with the paragraph, and a display on the line
  under a list item's or a quotation's words goes on with that item or quotation. A display alone between blank lines
  shows as before. Before, a display that stood on lines of its own ended its paragraph, and the words after it began
  a new one. The JATS export writes a display inside a paragraph as a `<disp-formula>` in the `<p>`; before, it wrote
  the formula's TeX as words.
- An inline formula opened alone on its line with a setting and never closed, `<inline-math .k>`, is flagged where it
  opens. Before, it showed an empty formula, with no message.
- A note's number sits against the word before it when one space or a line break stands between them: "every
  prime.¹". Before, the page showed a space before the number ("every prime. ¹"), as did the JATS export. Two spaces
  still show one. Citations and cross-references keep their space.
- A heading that holds a note is listed by its title alone: in the contents, the book's chapter rail and "on this
  page" rail, and a separate chapter page's title. Before, the note's number was glued to the title ("A heading1").

- In a book read live in the browser (built with `--live`), the link to another chapter opens it at its top, or at
  the section the link names. Before, the next chapter opened at the height the reader had left the last one.
- An article read live in the browser opens at the section its address names (`paper/#sec:results`), as a built page
  does. Before, it opened at its top and stayed there.
- In lists of contents (a book's lists, and an article's `<config toc>` list), a space stands between a number and its
  title, whatever the number's width: "1.1 Aerial Transects". Before, a number such as 1.1 touched its title.
- In a book with its notes in the margin, the arrows to the next and the previous chapter are not drawn beside the
  text on a wide screen, as in a book whose lists float; the links at the chapter's foot lead on. Before, the arrows
  covered the text and its notes.
- A book's text keeps one width and one place on every page, whichever lists the book shows and on whichever side:
  a list turned off or moved leaves its margin empty, and margin notes widen the right margin, not the text. The text
  is as wide as an article's, and the arrows to the next and the previous chapter stand beside it in every book.
  Before, the text changed its width and its place with the lists and between a book's pages (on a website, a book
  with no list ran its text across the whole window), and the arrows covered the text of some chapters, or were not
  drawn in a book with its notes in the margin or a list moved.
- After a note in the margin (`<note position=margin | …>`, or every note with `note-position=margin`), the space
  before the next word stays: "three seasons.¹ Each count". Before, the words ran into the note's number.
- A box (`<aside>`, of any type, with or without its border) has space above and below it, as a figure has. Before,
  the text after it touched the box.
- A `<ul>` or an `<ol>` written in a `.emd` file gets the tip toward `<list>` in its message, as `<img>` and `<h1>`
  get theirs: "Enscribe's tag for a list is `<list>`". Before, the message named the tag only. The element reference
  has a page for `<list>`.
- In the editor, `<chapter>` in an article has the dotted line of a tag Enscribe does not know, as the page says.
  Before, the editor read it as a book's part and drew no line.
- `<list +ordered>` is an ordered list, as `<list ordered>` is: `ordered` and `reversed` are flags. Before,
  `<list +ordered>` gave a bulleted list.
- A bare on/off word in a sign is the flag, as in the named tag: `<## listed | Title ##>` is
  `<sub-section +listed | Title>`. Before, the word was kept as a stray word, and `lift` wrote `<sub-section listed | Title>`.
- A book with no part of any kind yet (no chapter, preface or appendix), built as separate pages, is built as its
  cover, `index.html`, and the build warns once that the book has no chapters. Before, the build stopped and made nothing. A website's page that
  is such a book is built too; before, its address showed the page that says it failed.
- A book's cover is the first page of its reading order: it carries the "next" link and arrow to the book's first
  part, and the first part's "previous" leads back to it, on the separate pages, in the live book and on a website,
  whether or not the list of chapters is shown. The cover says "Select a chapter to begin reading." only when it shows a
  list of chapters. Before, a cover with its list of chapters off held no link at all, and still said "Select a chapter".
- In a book with its cover off and a preface or an appendix but no chapter yet, the words written before that part
  stand at its head, under its title: on the page the book opens on, on one page, and in an export to LaTeX or Quarto.
  Before, they showed on none of its separate pages, nor in the live book; on one page they stood after the part, and
  the export put them before it.
- A caption of one paragraph stands on its label's line: "Figure 3. Compilation flow". Before, it stood under the
  label. "Minipage 1." and "Box 1." are bold, as "Figure 1." is.
- In a note's list, each note's number, words and arrow back sit in one run, as in a printed footnote. A numbered list
  inside a note shows its numbers and its indent; before, it had neither.
- Notes no longer disappear. Before, on a wide screen a note set in the margin hid all the others, and a chapter that
  is a page of its own, or a book's cover, lacked the notes listed elsewhere.
- Words written right after a block's closing tag on the same line are read as a line is. Before, their first
  character was lost and the tag showed as text.
- Code written with opening and closing tags, such as `<code>a > b</code>`, works inside a footnote or any tag
  written with a bar, when it closes on the same line. Before, the footnote ended at the code's first `>`.
- Code and mathematics written by name (`<inline-code>`, `<inline-math>`, `<display-math>`) show. Before, they left
  an empty place on the page and in exports. A tag that runs over three or more lines inside a sentence no longer
  stops the whole document. `lift`, `lower` and the imports keep code and mathematics whole, and what no form can
  hold is marked, with a message that names the place.
- Code in a sentence that is too long for a line of its own breaks at the edge of the column. Before, on a phone,
  a long path or address ran past the edge, and the page slid sideways.
- A value after `=` can begin with `-`, `+` or `@` without quotes, as in `href=-notes.pdf`. Before, the link or the
  picture was lost and nothing was said.
- A heading written `<# … #>` can hold mathematics, code or another tag in its title. Before, it showed a tag error.
- The docs site's menu is regrouped into Home, Usage, Import and Export, Try It! and About. Its pages' addresses
  moved with it, as every website's do: Design is at `about/design/`, and the Authoring Guide, Writing in HTML,
  Theming and both vocabularies are under `usage/`. Before, most of those pages stood alone in the bar, at the
  site's top, and the vocabularies under `reference/`.
- On a website, a group's list in the top bar opens when a mouse pointer comes onto the group's name, and stays
  while the pointer moves into it; it closes a moment after the pointer leaves. A click on the name keeps it open,
  and Escape closes it. A tap, Enter and Space open it as before. Before, only a click or a key opened the list.
- The first line of a Markdown code fence is read like the opening of a code tag: after the language it can take an
  id, classes and settings (```` ```python #code:a ````). Before, only the language was read. Words it cannot read are
  named in the run, and the code still shows. A code block written `` <``` python | `` with its code on the next line
  no longer begins with an empty line. A `caption=` or `title=` on a code block is named in the run, which says how
  to caption a listing.
- An inline code sign takes its language and other settings only right after its back-tick, with no space, as a
  Markdown fence takes its language: `` <`python | factorial(n) `> ``. With a space after the back-tick, everything up
  to the closer is code, a bar included: `` <` ls | wc -l `> `` shows `ls | wc -l`. One space at each side of the code
  is the sign's own, as in a Markdown code span. Before, `` <` ls | wc -l `> `` showed `wc -l` in the language `ls`,
  and the space before the closer showed in the code. A code block's sign is as before. An earlier `enscribe lift`
  or `lower` wrote code that holds a bar as `` <` |a | b`> ``, which now shows the code ` |a | b`, its bar and space
  included: write it `` <` a | b `> ``.
- A table that loads a file takes its format from the file's ending (`.csv`, `.tsv`, `.json`, `.yaml`). Before,
  `<table src=yields.csv />` drew an empty table and said nothing. A value in quotes can hold a comma, a line break or
  a doubled quote; before, a line break started a new row. A row with more or fewer values than the header row is
  shown as written, with a warning. `+parse-text` and `parse-columns` work on rows from a file or a dataset; before,
  they did nothing there. Each problem with a table's data is said under the table and in the terminal.
- A data table with `+parse-text` shows formatting in its header row too, and so does every data table in a document
  with `<config parse-data-tables />`. A header `*Crop*` shows *Crop* in italics, in a CSV table and in a JSON key.
  Before, the header row showed what was typed. Under `parse-columns` alone, it still does.
- In a data table that shows formatting, and in a table written in HTML, a cell that begins like a heading, a list item
  or a quotation shows as typed, as in a Markdown table: `# of plots`, `- none`, `>65 years`. Before, `# of plots` showed
  a section holding "of plots", `- none` a list and `>65 years` a quotation.
- A table written in HTML says what it does not show, and a table with `src=` and words after the bar says that the
  words are not shown and how to write a caption.
- Every warning about a missing picture, dataset or file is printed in the terminal too. Before, some were marked on
  the page only. A warning about something inside a tag, a setting, a table row or a library entry names its own line
  and column in the file. Before, it named the tag's line, or counted from the tag.
- `<config theme=default />` is the default theme, as the list of settings says, and gives no warning. Before, it was
  warned about as a theme Enscribe does not know, though the page showed the default theme all the same.
- On a website, a heading opened by its address stands below the top bar in a window 900 pixels wide or more, and in
  a narrower window the bar scrolls away. Before, the bar could cover the heading. The settings button is a gear that
  reads clearly at its size. A long heading can break one word earlier, to leave room for its `#`.
- A built website links only the icons its `assets` folder has, copies a shortcut (a symbolic link) in that folder as
  the file it points to, and names a shortcut that points to nothing. A page shared elsewhere shows the site's own
  picture only when the build has `--site-url` and the site has `assets/icon-512.png`. Before, it showed Enscribe's
  logo. A website that does not ask for the editor no longer carries four files that no page used (4.1 MB).
- A chapter's page is no longer empty when a picture's description or a heading names `<book-part>`. On a website, a
  page's contents list no longer leads to another page that has a heading with the same id. A live page opens at an
  address with letters other than a to z.
- In the editor, printing prints the page with your last change, without the buttons. A book with a missing chapter
  file can be edited; before, the editor showed only an error. A book opened live draws its diagrams and its music;
  before, it showed their source. The editor no longer closes a typed `<$>` with `</$>`.
- In the editor, a diagram drawn while the source stands alone is whole in View: when Edit is pressed at once after
  View, in a chapter reached by a link while editing, and on a page that opens in Edit. Before, it could be an empty
  square until the next change.
- In the editor on a dark page, the strip of line numbers, the current line, the selection, the cursor, the list of
  completions and the search panel take the page's dark colours. Before, the strip and the list were light, the
  cursor was black, and selected words and the list's words could hardly be read. On a light page the current line
  and the highlights are now tints of the page's colours, and the search panel's buttons are flat.
- Enscribe puts a diagram that has a caption, a title or a number inside a `<figure>` with them, as it does for a
  drawing. Before, the caption came after the diagram with no `<figure>` around the two, which HTML does not allow, so
  a screen reader could not tell which diagram it belongs to. A captioned diagram now has a figure's space above and
  below it, and a tune drawn at build time shrinks to fit a narrow column.
- In the live editor, a file you name while typing, in an `<include>` or a `<section src>`, is fetched after the pause,
  and the page shows its text: in a book, an article and a page of a live website. Before, the page showed "child
  source not preloaded" in its place until it was loaded again.
- `enscribe render` copies a picture whose name has a space in it, and an import into another folder takes its
  pictures with it. A picture path that climbs out of the page's folder (`../../up.png`) is named and not copied.
  Before, `render` could overwrite a file outside the folder.
- `enscribe import --from` reads a file as a file with that ending is read, for `docx`, `latex`, `quarto` and
  `rmarkdown` in any case. Before, `--from latex` lost the references, the numbers and the list of works, `--from
  docx` lost the citations, and `--from quarto` or `rmarkdown` stopped.
- Importing a LaTeX file brings in tables and pictures in `\resizebox`, `\scalebox`, `\rotatebox` or `\adjustbox`,
  `table*`, `sidewaystable`, `wraptable`, `wrapfigure` and `sidewaysfigure`, tables with `\cline` or `\cmidrule`, and
  `longtable`, with their captions and references. Before, some lost their caption or vanished. A heading across the
  columns, a year or a cell in brackets after `\addlinespace` or `\hdashline` comes in; before, it was lost.
- Importing a LaTeX file brings in a table whose rows stand in a file of their own (`\input{rows}`). Before, only its
  heading and one row came in. `\input chapter1` without braces is read. A web address with `%` or `&`, or written
  between two signs (`\url|…|`), no longer breaks a table or stops the import. A centred picture comes in once.
- Importing a LaTeX file writes one `<config>` line that numbers its equations, figures, tables and theorems as LaTeX
  does, and gives a picture whose width is a share of the line (`.5\linewidth`) that share of the column. A Quarto or
  R Markdown file's import no longer writes `number-…=labeled`; a document that has them needs no change.
- An import keeps what a figure holds besides its picture (a table, code, words, panels) inside the figure, keeps every
  picture of a figure made of several, and keeps the mathematics and emphasis of a table's caption and a theorem's
  name. Before, these came in after the figure, only the first picture was kept, and only the words of a caption came
  in.
- An R Markdown chunk or a Quarto cell with a caption is a figure, whatever its name. A caption written as R code
  gives the figure its number and no caption, and the run says so. A chunk or a cell whose options hide its picture
  (`eval=FALSE`, `include: false`, `fig-show: hide` and their kin) stays a listing, so later figures keep their
  numbers.
- Importing a file that asks for every work (`nocite: "@*"`, `\nocite{*}`), or a JATS article whose list holds works
  its text does not cite, gives `<bibliography type=full>`, and exporting gives the same request back.
- Importing a JATS file numbers an item only where its `<label>` gives a number ("Figure 1", "(A.1)"). Before, every
  figure, table and equation was numbered, also one the file showed with no number.
- An import says more about what it leaves out: what a left-out LaTeX command held (up to 80 characters), a
  `\footnotetext` whose words Pandoc drops, a Word file's heading numbers and the words lost with a text box in a
  table's cell or a note, a picture in PDF, EPS or PS (with EMF and WMF), with what to do about it, and the files a
  LaTeX paper reads in when Pandoc stops on it.
- Exporting to Quarto writes a theorem's name as the first heading inside its block; before, it went into `name=` as
  plain words. Exporting to Quarto or LaTeX writes the width the page shows, and keeps the language of a one-line code
  written with the code sign; before, a width went into the file as typed, and the language was lost. Exporting to
  JATS writes the code of a Markdown fence and the rows of a table that loads a file or is written in JSON or YAML;
  before, both were missing.
- Importing a LaTeX file brings in a theorem, lemma, corollary, proposition, definition, example or remark whose
  environment the author named otherwise, by the English word its `\newtheorem` line gives it:
  `\newtheorem{thm}[prop]{Theorem}` comes in as a theorem, unnumbered where the line is starred, and a reference to it
  reaches it. Before, it came in as plain words, and each reference to it showed as missing. Where the document's
  `\newtheorem` lines number the statements otherwise than Enscribe does (again in each section, with another kind, or
  in other series), the import says so once, naming the lines.
- A link inside a minipage to an id of the box (`<a href=#section-2>` beside `<section #section-2>`) leads to it.
  Before, the box renamed the id for the page, as it does every id in it, and the link led nowhere.
- Commands no longer end with Node's two warning lines about `punycode`, which Node 22 before 22.14 printed after every
  command. Before, they came from an old program citation-js used to fetch from the web, which Enscribe does not load
  any more.
- In APA, the default style, a citation with a section locator spells the word out:
  `<cite @smith2023, sec. 3.4.1, p. 24>` shows "(Smith, 2023, Section 3.4.1, p. 24)". Before, it showed "sec. 3.4.1".
- When a library file that a document names is not there, the run and the page say
  `could not load library source "refs.bib": file not found`. Before, they said Node's error code and the
  file's full path on the author's computer, and a published page showed that path.
- A file that is not there is said in the same words: `file not found`, on the disk as on the web. A table says
  `Table: could not load cups.csv: file not found.`, a chapter `could not load <chapter src=leaves.emd>: file not
  found`, and a website's page `could not load "absent.emd": file not found`, on the built site and the live one.
  The build's line for a picture or a link, the import's line for a picture, and the Quarto reader's line for an
  included file say it too. A folder that is not there is `folder not found`: `cannot write drafts/paper.html:
  folder not found`. Before, Enscribe said it in several ways ("no such file or directory", "Enscribe cannot find
  the file", "which is not there", "is not there", "no such file", "did not resolve", "no such directory"), and a
  live page said `HTTP 404 Not Found`. A library or a table named by its web address no longer says the address
  twice when the web answers with an error.
- `enscribe export` into a folder that does not exist says `cannot write drafts/paper.tex: folder not found`.
  Before, it said that Pandoc was not installed.
- An error inside Enscribe that the command did not expect is said in one line, such as
  `enscribe: JATS import: <book> (BITS) import is not yet supported (article only)`. Before, a page of program detail
  (a stack trace) followed it.
- When a command cannot go on, it says why in one line, such as
  `enscribe: JATS import: <book> (BITS) import is not yet supported (article only)`. When the cause is a fault inside
  Enscribe, a second line says so and asks for a report at the project's issue tracker. With `ENSCRIBE_STACK=1` the
  command also prints where the error happened (a stack trace). Before, a page of program detail followed an error
  the command did not expect, and nothing said whether it was the author's mistake or a fault.
- When whoever reads a command's output stops early, as `enscribe render paper.emd | head -1` does, the command ends
  quietly. Before, it ended with a page of program detail about a broken pipe.
- Importing an R Markdown file reads more of bookdown's forms. A theorem, lemma, corollary, proposition, definition or
  example written as a block (`::: {.theorem #pyth name="…"}`) or as a chunk (```` ```{theorem, pyth} ````) comes in as
  that statement, and `\@ref(thm:pyth)` reaches it. A table's label in its caption (`Table: (\#tab:x) …`) is the
  table's id. A text reference, `(ref:label)`, is written where it is used, a table's cells and a chunk's caption
  included. The headings after `# (APPENDIX) …` are appendices. Before, each came in as typed, and a reference to it
  showed as missing. A statement written in Quarto's form in an R Markdown file (`::: {#thm-x name="…"}`) now keeps its
  name; before, the name was lost.
- In a numbered citation style, such as `vancouver`, each citation shows the number of its work in the list of
  references. The works are numbered in the order the document first cites them. Before, every citation read (1). A
  citation in a note counts where the note is marked, and a citation in a box counts where the box stands, in the
  numbers and in the list; before, the box's works came first in the list. In an author-date style such as `apa`,
  two works of one author and one year read 2020a and 2020b in the citations, as the list already shows them;
  before, both citations read 2020.
- Importing a document of a Quarto project brings in the metadata of the project's `_quarto.yml` and of the
  `_metadata.yml` of each folder down to the document's (the project folder's own only for a document in it), merged as
  Quarto merges them: its title, authors and bibliography, where the project's file holds
  them. Before, the import read the document's own file alone, and said nothing: such a paper came in with no title,
  and every citation showed the missing-work mark. The import names the project's files it does not read, such as a
  profile's `_quarto-<name>.yml`. A passage shown or hidden for a value of the metadata (`when-meta="draft"`) follows
  the project's value too, unless the document gives its own.
  profile's `_quarto-<name>.yml`.
- Importing a LaTeX file that uses the R Journal's style (`\usepackage{RJournal}`), or an R Markdown file whose output
  is one of rjtools' article formats, keeps the words of the style's commands: `\CRANpkg{longevity}` comes in as a link
  to the package's page on CRAN holding its name in bold, `\code{lm()}` as code, `\kbd`, `\samp` and `\var` as keys,
  output and a variable, and `\R` as "R". Before, each was left out with its words, and the run named it. A file that
  does not use the style is read as before. `\dfn{hazard}` comes in as a defined term. `\bm{…}` in a sentence, in a
  LaTeX file or in LaTeX written in a Markdown file, comes in bold; before, it was left out with what it held.
- A note, an id or a link in a table's cell inside a minipage leads where it should: the box renames it with its
  other ids. Before, a note's mark in such a cell led nowhere, and a link to a row's anchor there found nothing.
- An article with its contents on the right (`toc-location=right`) and its notes in the margin shows its text, its
  notes and its contents side by side, in that order. Before, the text stood in the narrow column meant for the
  contents, and the notes were drawn over the contents.
- In a document written in HTML, `<emd-svg viewBox="0 0 24 24">` sets the drawing's `viewBox`. Enscribe matches an
  attribute to a setting whatever its capitals, since a browser gives every attribute's name in lower case. Before,
  the drawing lost its `viewBox`, and nothing said so.
- An item of a list that holds one paragraph shows it bare, and an item that holds more shows each in `<p>`; a blank
  line between items changes nothing. A list written with `<list>` and `<li>` and the same list written with `-` give
  one page. Before, a blank line between items, or a nested list in an item written with `<li>`, put every item of
  the list in `<p>`.
- `- [ ] to do` is an item whose words are `[ ] to do`, printed as typed. Before, it drew a checkbox.
- Words before a list's first item are kept, before the list, and the run says so. `<li | words>` in a list is an
  item. A heading in an item is shown as an ordinary line, with a warning, and the next item stays an item. Before,
  the words and the `<li | …>` item vanished, and the heading became a section that took in the rest of the list.
- `<li>` outside a list is shown as it was written, and the run says it stands only in a list. Before, it was shown
  as `<list-item | >`.
- A list's id and classes reach its `<ul>` or `<ol>`, and the JATS export's `<list>`. Before, they were dropped.
- `enscribe lift` and `lower` write a list that stands in a tag's words, a section's title say, as
  `<list | <li | …>>`, which reads back as the same list. Before, they wrote a marker that the list had no source
  form, and the list was lost.
- On a website, a book with its list of chapters turned off (`chapter-nav=false`) shows each chapter's text in the
  wide column, with the list of its sections to its right. Before, the text stood in a narrow strip and the list of
  sections took the wide column.
- In a book with its list of chapters turned off (`chapter-nav=false`), a chapter that lists its sections keeps a
  margin left of its text, and the arrow to the previous chapter stands in it, as the arrow to the next chapter
  stands right of the text. In a window the page fills, the text is 48 pixels narrower for it. Before, the arrow
  covered the first words of every line.
- A link to a page by its name, such as `<a install | the install page>`, in a document that is not a website is
  said once in the run: it goes nowhere, since a page has a name only on a website. Its words stay, and a link with
  no words shows its address, `install`. Before, nothing was said, and a link with no words showed nothing.
- `enscribe build`, `enscribe export` and `enscribe export-jats` fetch a library or a citation style named by a web
  address, as `enscribe render` does, and each command now says once for each address that it fetched it. With no
  network, the file is said as one that could not be read, and the page is still written. Before, those three wrote
  the page without the file, and said it "needs an async render".
- On a website, a book with its list of chapters turned off (`chapter-nav=false`) shows each chapter's text in the
  wide column, with the list of its sections to its right. Before, the text stood in a narrow strip and the list of
  sections took the wide column.
- A tag closed with spaces or a tab between its `/` and its `>`, such as `<code / >`, is closed at once, as `<code />`
  is. Before, it showed a tag error, and with a tab a tag on a line of its own took in the rest of the document.
- In a book or an article with numbered sections, a chapter or an appendix whose id has no colon, such as `#intro`, no
  longer gets a warning that its id is a duplicate. Before, the build warned once for each such id and named its own
  line as the first one.
- Importing a LaTeX file, or LaTeX written in a Markdown file, whose `\newtheorem*` line declares an environment of one
  of Enscribe's names (`\newtheorem*{remark}{Remark}`, `\newtheorem*{lemma}{Lemma}`) gives an unnumbered statement, as
  LaTeX prints it. Before, it came in numbered, and a reference to it showed a number LaTeX does not print.
- A figure written in a table's cell is numbered in a document that numbers by chapter or by section
  (`counter-reset-scope`, as a book with `<config number-sections />` does), and a reference to it works. Before, it
  had no number there, and a reference to it said that its target was not found.
- A Markdown table's colons in the line under its first row (`:---`, `:---:`, `---:`) align its columns: on the page,
  in `enscribe export-jats`, and in `enscribe export` to Quarto and LaTeX. Before, they had no effect. A cell of a
  table written in HTML with `align="right"` is shown on the right too; before, the page showed it on the left.
- A cross-reference with words of its own, such as `<xref @sec:soil | the soil chapter>`, shows those words as its
  link on the page. Before, the page showed the words Enscribe makes, such as "section 1", and dropped the author's
  without a warning. `enscribe export` and `enscribe export-jats` still write the words Enscribe makes.
- A link whose words hold a note, a cross-reference or another link is written in pieces around it:
  `<a https://example.com | the <note | a note> site>` shows "the" and "site" both leading to the address, with the
  note's mark between them. Before, a browser ended the link at the note's mark, and the words after it led nowhere.
  An email address whose words hold a note is a link to its mailbox; before, it was no link. A cross-reference in a
  cross-reference's own words is resolved too; before, it was lost.
- A `^{…}` or `_{…}` in a tag written with a bar, or in a heading sign's title, is read with the words around it,
  as in a paragraph: an italic, a bold or a link around it keeps its formatting, and `<note | see <i>H_{2}O</i>>`
  shows H₂O in italics. Before, the formatting was lost and a closing tag such as `</i>` showed as text. A shortcut
  there now closes on its line, as in a paragraph: one whose `}` is on a later line shows an error.
- A citation's prefix and suffix get the typography of the rest of the text: `--` shows as an en dash, `---` as an
  em dash, `...` as an ellipsis, and a straight quote curls as it does in the text. `<cite @smith2023, p. 4, and
  7--9 there>` shows "and 7–9 there", and `suffix=", and 'passim'"` shows ‘passim’. Before, the dashes and dots
  showed as typed, and 'passim' showed “passim”.
- In a citation style that numbers its citations, such as vancouver, `<cite style=narrative @reed2019>` shows the
  authors and then the number, "Reed & Vale (1)". The authors are written as the apa style writes them, because a
  numbered style prints no names in a citation. Before, it showed "[NO_PRINTED_FORM] (1)".
- A quote or an apostrophe typed right after a citation curls as it does after a word: `<cite style=narrative
  @lark2019>'s view` shows "Lark (2019)’s view", and in `"<cite @lark2019>"` the second `"` shows as ”. Before, each
  curled as an opening mark: "Lark (2019)‘s", and “.
- `enscribe build` of a website fetches a library or a citation style that a page names by a web address, once for
  all the pages that name it, and says once that it fetched it. Before, each such page showed its citations as
  missing and said the library "needs an async render". A page built as one file (`--single-file`, or a website's
  `--one-file` copy) holds what was fetched, so it shows its citations with no network; before, it fetched the
  address again when it was opened. Such a build says each address it could not fetch. An editable website
  publishes the fetched file with each page's other files.
- A library, a citation style or a table's data named by a web address, in a run that fetches nothing (`enscribe
  import`, `enscribe import-jats`), now says that the run does not fetch a web address, and what does: every enscribe
  command but import and import-jats, a live page and the engine's renderAsync. Before, the run said that the source
  "needs an async render", or, for a table, that only `enscribe render` and a live page read a web address.
- A reference to a stored dataset or picture in a table's cell, such as `<code src="@snip" />` or `<fig src="@pic"
  />`, shows the dataset or the picture, as it does in a paragraph; so does a reference to a dataset in a table's
  caption. For a dataset that does not exist, the page shows an error there and the build warns of it. Before, the
  code element was empty, the picture's path was `@pic`, and the build said nothing. The warning for a `<code>`
  written over several lines now also comes for one in a table's caption.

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
