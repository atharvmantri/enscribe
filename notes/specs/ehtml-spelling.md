# eHTML: the HTML an author writes

A document can be written two ways. In **the shorthand**, the author writes a `.emd` file:
`<fig #fig:cup src=cup.png | A cup.>`. In **eHTML**, the author writes the same document in HTML:
`<emd-fig id="fig:cup" src="cup.png"><emd-caption>A cup.</emd-caption></emd-fig>`. Enscribe reads
either into one tree, and every step that numbers, links or formats works on that tree.

This spec says what an author may write in HTML: the names, what a tag carries, the forms that need
care, where the parts Enscribe adds go, the strict and the loose mode, how Enscribe reads an HTML
document, what a document is one to one with, and how Enscribe makes pages while both forms are in use.
It says what the reader and the library do; their code says how.

In this spec, **eHTML** means the HTML an author writes, and **the page** means what a reader gets after
Enscribe has done its work. `DESIGN.md` and some older specs still use "eHTML" for the page.

## A document

```html
<emd-article>
  <emd-meta><emd-title>Tea and temperature</emd-title></emd-meta>
  <emd-section id="sec:method">
    <emd-title>Method</emd-title>
    <p>We kept the water below <emd-inline-math>T &lt; 90</emd-inline-math> degrees.<emd-note>Measured
    with a probe.</emd-note> The cup is in <emd-xref target="fig:cup"></emd-xref>, as
    <emd-cite>@lee2020</emd-cite> suggests.</p>
    <emd-fig id="fig:cup" src="cup.png"><emd-caption>A cup of <i>green</i> tea.</emd-caption></emd-fig>
  </emd-section>
  <emd-data>
    <emd-library format="bibtex">
@article{lee2020, author={Lee, Ana}, title={Steeping and heat}, journal={Journal of Tea}, year={2020}}
    </emd-library>
  </emd-data>
</emd-article>
```

The document sits inside one root tag, or, on a page with no root tag, in the page's `<body>` (below).
`<emd-article>` holds an article and `<emd-book>` a book; the root's name says what `type=` on `<meta>` says in
the shorthand. HTML outside the root is the page's own, and Enscribe does not read it.

**A page with no root tag** is one loose article, whose root is the page's `<body>`. Ariel ruled on 22 December
that a page of ordinary HTML with some Enscribe tags in it is a document Enscribe reads: Enscribe reads each of its
Enscribe tags, and keeps the rest of the page as written, as in any loose document (see "Strict and loose"). Such a
page has no root to carry the strict flag, so it is always loose. Its `<body>` is HTML's own element, so it has no
compartment, but the lists Enscribe adds to a document's root (the list of notes, the list of references) are added
to the `<body>`, as marked children, at its end. A page with no `<body>` either, a frameset, is read whole.

A book part's short name, such as `<emd-chapter>`, stands only where the shorthand's name expands: in a book, for
every kind but an appendix, which an article may hold too (#100). Anywhere else Enscribe says so and keeps the tag as
written, its words shown, as the shorthand shows `<chapter>` in an article.

## Names

**Rule 3.** A tag Enscribe acts on is written `emd-` followed by its name in the vocabulary. A tag that is
plain HTML is written with HTML's own name.

- `<emd-fig>`, `<emd-theorem>`, `<emd-note>`, `<emd-xref>`: Enscribe numbers them, links to them, moves
  them or typesets them.
- `<p>`, `<i>`, `<a>`, `<blockquote>`, `<code>`: Enscribe leaves them as HTML on the page.

Each tag's name is the field `html_name` in its own file under `packages/ehtml/elements/`. This spec keeps
no list of names. A tag Enscribe builds and an author never writes, such as a section's title wrapper,
has no name.

A shorthand alias has no name of its own. It is written with the name of the tag it stands for:
`<figure>` is `<emd-fig>`, `<quote>` is `<blockquote>`, and `<math>` is `<emd-display-math>`.

**A book's parts.** Each kind of book part (the words of `type=` in `book-part.md`) has a name of its own
in both forms: a chapter is `<emd-chapter>` in HTML and `<chapter>` in the shorthand, an appendix is
`<emd-appendix>` and `<appendix>`, and so on for every kind. Enscribe reads `<emd-book-part type="chapter">`
as it reads `<emd-chapter>`. Two kinds have no HTML name of their own. `glossary` is the name of another
tag, so a glossary part is written `<emd-book-part type="glossary">`; in the shorthand, `<glossary>` in a
book stays the glossary part, as before. `other` names no kind, so it is written
`<emd-book-part type="other">` and `<book-part type=other>`. Inside Enscribe each one is a book part with
its kind in `type`, handled by the one book-part handler. `book-part.md` gives each kind's names, in its
entry under `shorthand_expansions`, and the gate reads its short names from there.

Why the hyphen: HTML never gives a hyphenated name a meaning of its own, and only such a name can be a
custom element. HTML's parser breaks several names Enscribe's vocabulary uses: it reads `<title>`'s
content as plain text, drops `<caption>` outside a table, empties `<meta>`, drops the `<frame>` tag, and
reads `<math>` as MathML. HTML's own `<section>`, `<figure>` and `<aside>` end a paragraph they are
written in; an `emd-` tag does not.

Two checks hold the rule. The vocabulary's test (`packages/ehtml/test/data.test.js`) holds every tag an
author writes to having a name, of the form `emd-` and its own name or a name with no hyphen, and no two
tags to sharing one. It holds each kind of book part, except `other`, to having a shorthand name that is
the kind, and each kind, except `glossary` and `other`, to having the HTML name `emd-` and the kind, which
no other tag has.
The engine's test (`packages/enscribe/test/html-names.test.js`) holds a name with no hyphen to being
HTML's own element, which a browser's parser keeps whole, and an `emd-` name, a book part's included, to
being a custom element name.

### HTML's structures inside Enscribe's tags

Two of Enscribe's constructs hold HTML's own structures, and these are written as HTML writes them:

- **A list** is `<ul>` or `<ol>` with `<li>` (`lists.md`; the vocabulary's `list.md` names them). The shorthand's `<list ordered>` is `<ol>`;
  `start=` and `reversed` are HTML's own attributes. A `marker=` that HTML's `type` can say (`1`, `a`,
  `A`, `i`, `I`) is written `type`; any other is written `style="list-style-type: …"`.
- **A table's rows** are HTML's `<table>` with `<thead>`, `<tbody>`, `<tfoot>`, `<tr>`, `<th>` and `<td>`,
  inside `<emd-table>` (see "Tables").

## What a tag carries

| In the shorthand | In HTML |
|---|---|
| an id, `#fig:cup` | `id="fig:cup"` |
| a class, `.wide` | `class="wide"` |
| a flag, `+numbered` / `-numbered` | `numbered` / `numbered="false"`, written only where it differs from the tag's default (`ehtml-naming.md`, the boolean rule) |
| a setting, `src=cup.png` | `src="cup.png"` |
| a bare word, `<table csv>` | the attribute the vocabulary names for the word: `<emd-table format="csv">` |
| a reference's key, `<xref @fig:cup>` | `<emd-xref target="fig:cup">` (`xref.md` names the setting) |
| a citation's items, `<cite see @lee2020, p. 4; @kim2021>` | the tag's words: `<emd-cite>see @lee2020, p. 4; @kim2021</emd-cite>` |
| the words after the bar | the tag's content |
| a caption, a title, a name (`caption="…"` or a child) | always a child: `<emd-caption>`, `<emd-title>`, `<emd-name>` |

A citation's items are a small language of their own (`cite.md`, "The citation item grammar"): the
shorthand writes them where its arguments go, and HTML writes them as the tag's words. An attribute
cannot hold a tag, so a caption, a title or a name, which may hold mathematics or a citation, is always
written as a child in HTML.

A cross-reference is `<emd-xref>`, JATS's name. `ehtml-naming.md`, "A cross-reference is `xref`", lists every name
of Enscribe's own that says `xref` and the names that stay.

In an attribute's value, `&` is written `&amp;` and `"` is written `&quot;`. Every element is closed with
its closing tag; in HTML, `/>` closes nothing. HTML's empty elements (`<hr>`, `<br>`, `<img>`) have no
closing tag.

## Words that are not prose

Mathematics, code, rows of data and a diagram's source are the tag's text. In that text, `<` is written
`&lt;` and `&` is written `&amp;`; a browser reads `a<b` as the start of a tag, and may read `&not` as `¬`.
Spaces, line breaks and indentation are kept exactly.

```html
<emd-inline-math>a &lt; b</emd-inline-math>
<emd-display-math environment="align">a &amp;= b \\ c &amp;= d</emd-display-math>
<emd-code-block language="js">if (a &lt; b) {
  run();
}</emd-code-block>
<emd-diagram engine="mermaid">graph TD; A-->B</emd-diagram>
```

Inline code is HTML's own `<code>`. The shorthand's `$a<b$` is written `<emd-inline-math>a&lt;b</emd-inline-math>`.
`<pre>` is not used for code: it drops a first line break, and reads its text as HTML. A code block's
language is a bare word, which HTML writes as the attribute its entry names for it (`code-block.md`,
`language`): the shorthand's `<code-block js>…</code-block>` is `<emd-code-block language="js">…</emd-code-block>`.

## A paragraph that holds a block

HTML ends a `<p>` where a block starts inside it, even inside another tag: `<p>Text<emd-note><p>One.</p></emd-note> more.</p>`
becomes two paragraphs and an empty note. So **a paragraph that holds a block is written `<emd-p>`**, and
what is inside it stays ordinary HTML:

```html
<emd-p>We waited.<emd-note><p>Ten minutes is enough.</p><ul><li>green</li><li>black</li></ul></emd-note> Then we poured.</emd-p>
```

A tag that holds one paragraph of words writes them with no `<p>`: `<p>We waited.<emd-note>Ten minutes
is enough.</emd-note></p>`. Enscribe reads those words as the note's one paragraph, as it reads the same
words in the shorthand (`recursive-content-spec.md`, "Single-paragraph unwrap"). Enscribe writes
`<emd-p>` only for a paragraph that holds a block; in the strict mode an `<emd-p>` that a `<p>` would keep
whole is flagged, so each paragraph has one spelling.

`<emd-p>` is the paragraph's second name in the vocabulary (`html_name_whole` in `p.md`; `packages/ehtml/SPEC.md`
says when an element has one). It is a `<p>` under another name: Enscribe reads it into the same paragraph, adds
nothing to it, and gives it no compartment. Enscribe's stylesheet styles it as a `<p>`: the same space below it, in
a quote too, before the library runs, with JavaScript turned off, and in a built file.

An `<emd-p>` holds what a `<p>` holds: words and the tags of a line, whose own words may hold blocks. A block
written directly inside it, or inside an HTML tag in it (`<emd-p>We used <ul><li>green</li></ul> and
waited.</emd-p>`), is not a paragraph the shorthand can write. Enscribe says so at its line ("`<ul>` cannot stand
inside `<emd-p>`, which holds what a `<p>` holds: it stands between two paragraphs, so close the `<emd-p>` before it
and open another after it") and keeps the block as written. A note's
blocks are not such a block, wherever the note stands in the paragraph.

Whether a `<p>` would keep some content whole is a fact about HTML's parser, and one function asks the parser
(`packages/enscribe/src/elements/keeps-whole.js`): the vocabulary's test asks it of every element written with
HTML's own name, and the reader asks it of each `<emd-p>`, for the strict mode and for a block written in it.

**When a `<p>` was cut short.** Every element is closed with its closing tag (see "What a tag carries"). An HTML
parser that ends a paragraph early also closes the Enscribe tag it was in, and that tag then has no closing tag of
its own. The reader of the command line finds each Enscribe tag the parser closed for the author, from the
parser's record of the closing tags it read, and says so at the tag's line, once for the outermost tag closed at a
place:

- where the `<p>` around it was closed at the same place, for an element whose entry has a whole name: "The `<p>`
  ended inside `<emd-note>`, where a block starts: a `<p>` that holds it is written `<emd-p>`";
- anywhere else: "`<emd-note>` has no closing tag", for a closing tag the author forgot, also where an `<li>` or a
  `<td>` closed it.

This is the rule the HTML-validity gate keeps for Enscribe's own pages, that an element is closed by its own
closing tag, applied to the author's file. In a browser the library sees only the page the parser repaired, and
says nothing of it.

## Quotes and dashes

In the shorthand, straight quotes and runs of hyphens are a shorter way to write the real characters,
as `$x$` is a shorter way to write a math tag. Enscribe reads them as the characters, so the tree, the
page, eHTML and every export hold the same characters.

| The shorthand | is read as |
|---|---|
| `"tea"` | “tea” |
| `'tea'`, `it's` | ‘tea’, it’s |
| `-` | a hyphen, as typed |
| `--` | – (en dash) |
| `---` | — (em dash) |
| `...` | … |
| `-->`, `<--`, `<-->` | →, ←, ↔ |

Which way a quote curls is decided as today's page decides it (`smart-typography.js`, the one statement
of the rule). Code, mathematics, data, raw HTML and an address shown as its own words are never changed.
A setting's value is never changed; a caption, a title or a name written as an attribute is words, and is.

An author writing HTML types the characters they want: `“tea”`, `it’s`, `–`, `—`.

**The way back.** Writing a document as shorthand (`lower`), Enscribe writes the straight form wherever
reading it gives back the same character in that place: “tea” is written `"tea"`, and – is written `--`.
Where the rule would curl a quote the other way, as a ” that opens a quotation, Enscribe writes the
character itself; the shorthand leaves a curly character as it is. A straight character that must stay
straight, as a `"` in eHTML, is written with a backslash: `\"`, `\'`, `\-`. In the shorthand, an escaped
quote or hyphen is read as typed. `lift` writes the characters. So eHTML, written as shorthand and read
again, gives the same characters.

## Tables

A table is `<emd-table>`. Its caption is its first child, `<emd-caption>`, and what follows is its body.

**Rows written in HTML.** The body is HTML's own `<table>`. Its rows sit in `<tbody>`, and head rows in
`<thead>`; a browser adds a `<tbody>` itself where it is missing.

```html
<emd-table id="tab:steep">
  <emd-caption>Steeping times.</emd-caption>
  <table>
    <thead><tr><th>Tea</th><th>Minutes</th></tr></thead>
    <tbody><tr><td>Green</td><td>2</td></tr></tbody>
  </table>
</emd-table>
```

**Rows of data.** The body is the rows as text, after the caption. No tag stands around the rows; HTML
would move text written inside its own `<table>` out in front of it. A file's rows are named with `src=`,
and the file's ending gives its format (`format-words.md`).

```html
<emd-table id="tab:a" format="csv">
<emd-caption>Yields from a file</emd-caption>
A,B,C
1,2,3
</emd-table>
```

The shorthand writes a data table the same way: the caption first, as a child, then the rows.
`caption="…"` keeps working, and a table has one caption: where it has `caption="…"`, a `<caption>` in its
body is not its caption, and is flagged.

```
<table csv #tab:a>
<caption | Yields from a file>
A,B,C
1,2,3
</table>
```

`<data>` keeps its one meaning, the block that holds datasets (`data-store.md`); no tag wraps the rows.

**What a line that begins with `<caption` is.** Only the first thing in the body, past blank lines, is
read as the caption, when it is a whole caption tag; what follows it on its line is the first row
(ruled 2026-12-22, #676). A first row of data
that begins with `<caption` is written with that cell in quotes (`"<caption is a word",2`); JSON and
YAML write their rows as a list, which does not begin with `<`. A caption written anywhere else in a CSV or TSV
body is a row of data, kept as it is, and Enscribe says so in a message that stands at its line: a
caption comes first. In a Markdown table it is content beside the rows, flagged as such content is; in JSON
and YAML it is read as JSON or YAML, which mostly makes the data unreadable, and the reader's message
says so (`table.md`, "Captions"). A
dataset holds rows only: a `<caption>` in one is a row of data, and the table that shows it says so
(`dataset.md`). In HTML, an `<emd-caption>` that is not the first child of a data table is flagged,
and is neither the caption nor part of the data.

A pipe table in the shorthand is Markdown. eHTML holds no Markdown, so Enscribe writes it in HTML as
rows. Written back as shorthand, it comes back as a table of rows, not as a pipe table (law 5 of
`lift-lower-round-trip.md`).

A drawing, a diagram and a minipage take a caption as a child in HTML, as every tag does. In the
shorthand they take it as a table does: as `caption="…"`, or as a `<caption>` written first in the body,
the SVG, the diagram's source or the minipage's document after it (#676; `frameable.md`, "What a
frameable holds beside its caption").

## Where Enscribe's added parts go

The library works as a custom element: each tag stays as the author wrote it, and what Enscribe adds goes
inside it. The author's tags, attributes and words are never changed.

**In each tag's compartment.** A tag's own added parts go in its **shadow root**, a private compartment
inside the tag: the label "Figure 1.", the picture of a figure, the words "figure 1" of a reference,
the typeset formula. A `<slot>` in the compartment shows the author's own words where they belong. Words with no slot, such as a formula's TeX, a note's body and a citation's keys,
stay in the tag and are not shown in that place.

```html
<emd-caption><template shadowrootmode="open"><span part="label">Figure 1.</span> <slot></slot></template>A cup of <i>green</i> tea.</emd-caption>
```

A theme reaches the compartments through its colour and size tokens (`--enscribe-…`), which pass into
them, and through the parts they name: `emd-caption::part(label)`. A rule that names a tag inside a
compartment does not reach it.

**In the page, what a link leads to.** A link cannot reach an element inside a compartment. So the parts
Enscribe adds that a link leads to stand in the page, as ordinary children of a tag, marked as Enscribe's
(`data-emd-added`) so that reading the document again skips them:

- the list of notes and the list of references, in `<emd-endnotes>` and `<emd-bibliography>`. The author may
  place either tag; where the author places neither, Enscribe adds it, near the end of the root (see "The two
  lists", below);
- a note's marker, the "1" that the note's "↩" in the list of notes leads back to. It is a child of the note's
  tag, and a named slot in the note's compartment shows it in its place (see "What a link leads to", below):

```html
<emd-note><template shadowrootmode="open"><slot name="slot-1"></slot></template>Measured with a probe thermometer.<sup id="noteref-1" data-note-id="note-1" data-emd-added="" slot="slot-1"><a href="#note-1">1</a></sup></emd-note>
```

A theme styles these parts with ordinary rules, as on any page: `sup[data-note-id]` reaches a note's marker.

**Loading the library.** A file written by hand loads Enscribe's library with two lines: Enscribe's
stylesheet in its head, and one script at the end of its body. The script goes last because the library
defines the tags at once when it loads: from the head, a cached engine could define them while the page is
still being read, before the library has written their compartments, and their raw words would show.

```html
<link rel="stylesheet" href="…/dist/default.css">
<script src="…/dist/enscribe-elements.js"></script>
```

The address is the package's folder `dist/` on npm's web address, at the version (`SINGLE_FILE_CDN_ROOT`), or a
copy of that folder beside the file. `dist/` holds the engine (`enscribe.browser.global.js`), `default.css`, which
the build copies there from its one source (`src/interpreter/assets/default.css`), and `enscribe-elements.js`.
That small file loads the engine beside it and calls `enscribe.defineElements()` with no options. It is a classic
script, not a module, because a browser loads no module from a file opened from disk; the engine itself is a
classic script too. The engine defines nothing by itself, because it also runs the live pages and the editor. A
page that gives the library options loads the engine and calls `enscribe.defineElements({…})` itself. The library
finds `default.css` beside its own file, which is the address the head links, so a browser fetches it once. The
one-file pages load the stylesheet from `dist/` too, and so do the live folders built with `--assets cdn`. The two
lines carry no integrity hashes yet (`notes/audits/release-audits.md`, §6).

**Before the library runs, or with JavaScript turned off,** a file written by hand shows the author's tags
with Enscribe's stylesheet, which the file links in its head. Nothing numbers or labels them then: Enscribe
numbers and labels in a compartment only, so there is one way to number. Some tags hold words that a reader
never sees as written: a formula's TeX, a diagram's source, a citation's items, a note's words, which stand
in the list of notes, and data. Each such tag says so in its file in the vocabulary (`html_words`,
`packages/ehtml/SPEC.md`). The stylesheet hides these tags until the library has defined them, so their
words do not flash on the page while the library loads. With JavaScript off, a file written by hand shows
its other words, and not these; its built file shows everything.

**A built file** is what `enscribe build paper.html` writes for a document written in HTML. It is the
author's file, every tag, attribute and word as written, with each compartment written into its tag as
`<template shadowrootmode="open">`, the tag's first child. A child that a named slot shows carries
`slot="slot-1"`, and so on (see "A built file names the same slots", below). The two lists are written as
children marked `data-emd-added`, inside the list tags Enscribe adds, which are marked too, and a note's marker
as a marked child of the note's tag. Each written
compartment is marked too. The head links the stylesheets the library links there, Enscribe's, KaTeX's and
the document fonts', each marked `data-emd-added`, even when the author's head links them as well: the mark
tells Enscribe's stylesheet that the file is built. The build adds no script. A browser builds the
compartments while it reads the file, with no JavaScript. Building a built file again gives the same bytes,
because the writer leaves out what an earlier build added: everything marked, and the `slot` attribute of
each child of an Enscribe tag. A `slot` attribute anywhere else is the author's, and stays.

A compartment that `compartmentsOf` says cannot be written as it stands is written all the same, and the
build says so at the tag's line: a browser reading the file would not build it as Enscribe made it.

**Reading a built file** leaves out the same three things, and gives the tree the author's file gives. The
reader leaves out every `<template>`: a built file's compartments, and an author's own, whose content a
browser does not show either. A `slot` attribute on a child of an Enscribe tag is a built file's, not a
setting: the reader drops it.

**When the library runs on a built file,** it takes over the written compartments. It works out each
compartment and each marked child (a list, a note's marker) as it would write them, and keeps one that the page
already holds as it is, with its slots: nothing is written again, and nothing on the page moves. A compartment or a
marked child that differs, because the author's tags changed since the build, is written again.

**One stylesheet for every compartment.** Each compartment links Enscribe's stylesheet, and KaTeX's when it
holds mathematics; a browser fetches each once. The rules for a compartment's host are in Enscribe's
stylesheet, where `:host` matches nothing outside a compartment: the host's own box steps aside
(`display: contents`), and a tag a link can point to keeps a block box, because a browser scrolls to no
element without one. A tag that stands in a line of text needs no such box, unless it shows as a block
(`shows_as: block`, `shape-tokens.md`): a display keeps its box wherever it stands. These rules, and the rule that
hides the tags of `html_words`, are made from the vocabulary into the stylesheet, as the rule for every
exhibit's label is. No compartment holds a `<style>`. The rule that hides tags applies only to a page whose
head holds no stylesheet marked as Enscribe's, a file written by hand before the library runs, so a built
file shows its written compartments, and a page's own rules for the tags still apply.

These browsers build written compartments, by their own documentation. A built file is tested in Chrome, by
Enscribe's tests, and in Firefox, opened by hand; Safari is expected to build it from 16.4, by WebKit's
documentation, and is not tested.

| Browser | From version | Source |
|---|---|---|
| Chrome, Edge | 111 | web.dev, the article at `https://web.dev/articles/declarative-shadow-dom` (Chrome's own address for it moved there) |
| Firefox | 123 | Firefox 123.0 release notes |
| Safari | 16.4 | WebKit blog, "WebKit Features in Safari 16.4" |

MDN's page for the `<template>` element documents the attribute, and its compatibility data gives the
same versions.

### How Enscribe finds each tag's parts

Enscribe makes the page it makes today, and each part of that page carries a link to the tag it was made
from (see "The link", below). One function reads the page and the author's file together, and says for
each `emd-` tag what goes in its compartment and which of the tag's children each slot shows. The function
runs with no browser, so a test in Node can check it. The library calls it and puts what it says into the
page; a built file writes the same result into the file.

- **What the tag adds.** The outermost HTML that carries the tag's link is what the tag adds. The function
  copies it into the tag's compartment. The page as a whole is no tag's: the root tag's HTML is the element
  that stands for the document on today's page, such as `<article>`, with its regions.
- **Where the author's words go.** Inside that copy, HTML that carries the link of one of the tag's
  children becomes a slot, and the slot shows that child. So does HTML that carries the link of something
  inside a child that has no HTML of its own. Slots that stand next to each other become one slot.
- **A copy.** HTML that carries the link of something written elsewhere stays as Enscribe made it. So does
  HTML that carries the link of something inside a child, away from that child's own HTML. A note's words
  in the list of notes are such a copy.
- **What Enscribe adds alone.** HTML with no link stays: a label, a number, a picture.
- **What a link leads to.** HTML in that copy that a link on the page leads to, by an id the author's tag
  does not carry, and that holds only what Enscribe made (nothing of the author's, and no list), goes into the
  page instead: Enscribe adds it as the tag's last child, marked `data-emd-added`, and a slot shows it where it
  stood. A link's address is read as a browser reads it, as written and with its `%` escapes read. A note's
  marker is such HTML: the note's "↩" in the list of notes leads to it. A figure's `<figure id="fig:cup">` is
  not, because the author's `<emd-fig id="fig:cup">` carries the id, so a link to `#fig:cup` reaches the tag.
  HTML that a link leads to and that holds the author's words stays in the compartment, because a slot works
  only there, and a link to it reaches nothing. A section the author gave no id is such HTML: the address
  Enscribe makes from its title stands on the `<section>` in its compartment, so the section's "#" link
  reaches nothing yet ([#926](https://github.com/enscribejs/enscribe/issues/926)).
- **A child no slot shows is not shown** in that place: a formula's TeX, a note's words where the note
  stands, a citation's keys.
- **A tag with no HTML of its own** gets one slot, which shows each of its children that has HTML on the
  page, its own or that of something inside it. A table whose rows are written in HTML is such a tag: the
  page's table is the author's, so the tag shows its caption and the author's table. `<emd-data>` shows
  nothing, because nothing inside it has HTML.

A theorem shows why a compartment can hold more than one slot. Its label holds the name, and the body
follows the label:

```html
<emd-theorem id="thm:cool">
  #shadow-root  <theorem-label>Theorem 1 (<slot name="slot-1"></slot>).</theorem-label> <slot name="slot-2"></slot>
  <emd-name>Cooling</emd-name>
  <p>A cup at <emd-inline-math>T_0</emd-inline-math> cools as …</p>
</emd-theorem>
```

The library gives each compartment Enscribe's stylesheet and KaTeX's, since a page's stylesheet does not
reach inside a compartment.

**One link in two places.** A step can copy HTML it made, so HTML carrying one tag's link can stand in
more than one place: a section's title could stand in its heading and in the contents. HTML that stands
together, side by side under one parent, is one place. When a tag's HTML stands in more than one place,
the function takes the first place in the page as the tag's own; every other place stays as Enscribe
made it. The function names each such tag, and the tests of the tea document fail on any tag they do not
list with the reason. Today the contents copies a title's words as plain text, which carries no link. The
list of notes copies a note's words, and the margin notes copy them again: a tag written inside a note
stands only in those copies, and is shown there, because a note's compartment shows none of its words.

**The two lists.** `endnotes.md` and `bibliography.md` each name, in `list_element`, the element of today's
page that holds the list Enscribe makes for the tag. When the author placed the tag, that list carries the
tag's link, and the library puts the list's content into the tag as ordinary children, each marked
`data-emd-added`. When the author did not place it, the library adds the tag itself, marked
`data-emd-added`, as the last child of the nearest tag around the list that carries a link: the root of an
article, or a section whose notes are collected at its end. That tag's compartment shows it with a slot,
where the list stands on today's page.

**A built file names the same slots.** A browser builds a written compartment with no JavaScript, so
nothing can tell it which child goes to which slot. It puts a child that carries `slot="…"` into the slot
with that name, and every other child into the slot with no name. So the function names each slot. The
slot that shows words written directly in the tag has no name; so does the one slot of a tag whose slot
shows every child. Every other slot is named in order: `slot-1`, `slot-2`. In a built file, a child that
goes to a named slot carries `slot="slot-1"`. That is the one attribute a built file adds to an author's
tag, and reading a built file drops it. In a browser, the library puts each child into its slot itself, so
the author's tags carry no added attribute. The function says when a compartment cannot be written this
way: when the tag's words go to two slots, when a child no slot shows stands beside a slot with no name, or
when an HTML parser, reading the compartment written as text inside `<template>`, would not keep it as it
stands. Today's page writes a title block in `<title-block>`, which holds its title (#878); HTML's own `<meta>`
would be closed at once, and the title's slot would land outside it. The tests hold the tea document to having no
such compartment.

## Strict and loose

**Loose** is the default. Any HTML may stand in the document. Enscribe acts on its own tags and leaves
the rest as the browser shows it. A native tag outside the vocabulary gets nothing from Enscribe: no
number, no place in the contents, and nothing a reference can point to. Enscribe's tags inside it are
still read.

```html
<emd-article>
  <div class="box"><p>See <emd-xref target="fig:cup"></emd-xref>.</p></div>
  <emd-fig id="fig:cup" src="cup.png"><emd-caption>A cup.</emd-caption></emd-fig>
</emd-article>
```

The reader reads the `<div>` as an **HTML element node**, `enscribeHtmlElement`: a node that holds the tag's
name, its attributes as written, and its children as they stand. The reader makes no paragraph inside such
an element, and keeps every space inside a `<pre>` or a `<textarea>`; it reads Enscribe's tags inside it as
it reads them anywhere. The page writes it as the same element, with the same attributes, around what
Enscribe made of its children: here the `<div class="box">` stays, and the reference inside it shows
"figure 1". A list, `<ul>` or `<ol>` with its `<li>`, is such an element for now: the shorthand's list is
not read from HTML yet (#886). The
shorthand has no such node. There, a tag outside the vocabulary is shown as typed, with a message, because
in the shorthand it is most likely a typo.

An `emd-` tag that is not in the vocabulary is flagged where it stands, in either mode. The reader reads it
as an HTML element node too, so its words still show.

**Strict** is a flag on the root: `<emd-article strict>`, which `strict="false"` turns off, as with every flag.
Only the vocabulary's tags, by their names, and the HTML structures they hold (a list anywhere words stand, a
table's rows inside `<emd-table>`) may stand in the document. Any other tag is flagged where it stands, and
the page still renders. When Enscribe writes a document from the shorthand
as eHTML, it writes the flag, since such a document holds only the vocabulary. The reader flags each tag
the strict mode forbids, with its line.

Turning a loose document into shorthand, a native tag outside the vocabulary has no spelling. Enscribe
writes it as a loss mark with a message (`<lost>`), as an import does.

## Reading a document written in HTML

Enscribe reads an HTML document with one reader, in the command line (`enscribe build tea.html`) and in a
browser. The reader turns the root's elements into the tree the shorthand's reader makes from the same
document, and every step after the reading is the same for both forms.

- **A tag in the vocabulary** becomes the node the shorthand makes for it. Its attributes become its id,
  classes, flags, settings and bare words, as "What a tag carries" says, by what the tag's file in the
  vocabulary says of each. A browser, and the command line's parser, give the reader every attribute's name in
  lower case, so the reader matches a name without regard to capitals: `viewBox` reads as `viewBox` (`SPEC.md`,
  "What an attribute or a tag's words hold in HTML"; #949). A reference's key comes from the setting its file
  names (`html_key` in `xref.md`). A citation's words are its items, read by the citation item grammar, as the
  shorthand reads them after the tag's name.
- **The root** gives the document's class: `<emd-article>` becomes `type=article` on the document's
  `<meta>`, and `<emd-book>` becomes `type=book`. Only these two are roots. A page holding neither is read as an
  article whose root is its `<body>` (see "A document"), where a chapter is said and kept as written.
- **A section or a book part** becomes its title, from its `<emd-title>`, with its body after it, as the
  shorthand writes `<section #sec:method | Method>` before the section's paragraphs. Enscribe's tree ends a
  section only where the next one starts, so two things an author can write in HTML have no place there, and
  the reader says each where it stands: words or tags after a section's end tag and before the next
  section, which join the section before them (the document's apparatus, such as `<emd-data>`, and its
  back matter stand apart, as structuring sets them aside); and a section written inside a section of its own depth,
  which becomes the next section, not a part of that one (a part of a section is `<emd-sub-section>`).
- **Words written directly in a tag** that holds blocks become one paragraph, exactly where the shorthand
  makes one (`recursive-content-spec.md`, "Single-paragraph unwrap").
- **Spaces in words.** HTML shows a line break and the spaces around it as one space. The reader keeps a
  line break in words, and drops the spaces and tabs that indent the next line or end the line before it,
  as the shorthand's reader does. A browser shows the result as it shows the file.
- **Mathematics, code and data** keep their text exactly; an element written inside such a tag, such as a
  drawing's `<svg>`, is kept as its HTML. A table's rows written in HTML become the rows' text, one row to a
  line, as the shorthand holds them. A caption or a title of such a tag comes first; one written anywhere
  else is said, and is neither the tag's caption nor part of its body. A minipage written in HTML is not read
  yet: its body is a document of its own, which Enscribe reads from the shorthand's text, and the reader says
  so (#886).
- **Each tag the reader makes is in the long form** (`form: 'long'`), the shorthand's `<tag>…</tag>`, which
  HTML always is; a section and a book part are in the short form, because the reader writes their title
  as their content, as the short form does.
- **The parts Enscribe adds** to a built file, the written compartments and the children marked
  `data-emd-added`, are skipped.

**The link.** The reader numbers each element and each piece of text it reads, in the order of the file,
and keeps the number on each tree node it makes from one, as `data.emdFrom`. A section also keeps the
number of its `<emd-title>` (`data.emdTitleFrom`), and a table with rows in HTML the number of the author's
`<table>` (`data.emdBodyFrom`), because the tree holds those as parts of the tag. The root's number rides on
the tree's root. Every step keeps the numbers of the nodes it keeps. A step that puts new nodes in a node's
place gives them the node's number: reference, citation and note resolution, the placing of the lists of
notes and references, the structuring of the document and of each section's title. The page's writer gives
each HTML node it makes from a tree node that node's number, in the HTML node's `data`, which is never
written into the page. A document written in the shorthand has no numbers, so its page is the same as
before, byte for byte.

**Messages.** In the command line, a message about an HTML document names its line in the file, as a
message about a `.emd` file names its line. In a browser, a message names the tag as the author wrote it,
with its id or its target, and Enscribe hands the element itself to the browser's console, where a click
shows it in the page. The library does not read the file a second time to find lines. A step's message
names the tree node it is about, so that the library can find its element.

**No step reads the file's text by position.** A step of the shorthand that cuts text out of the source by
line and column runs only on nodes the shorthand's parser made; the reader's nodes hold their text
themselves.

## One to one

A strict document is one to one with the shorthand. Each tree has one spelling in eHTML, and Enscribe
reads that spelling back into the same tree. The shorthand keeps its many spellings: `$x$`, `<$ x $>` and
`<inline-math | x>` are one tree, written in eHTML as one `<emd-inline-math>`. One to one holds at the
level of the tree, as `lift-lower-round-trip.md` holds the shorthand's own round trip: the author's
spacing between tags and the order of attributes are not kept.

The promise ends:

- at a loose document's native tags;
- at a pipe table, which comes back as a table of rows;
- at the parts Enscribe adds, written into a built file, which are not part of the document;
- at each failure class registered by the round-trip test (`lift-lower-round-trip.md`), until it is fixed.

The test is a fourth round trip in that test: for every stored document, writing it as eHTML and reading
it back must not change its page by a byte.

## While both forms make pages

For a time, a document written in eHTML is shown as a custom element (the library works on its tags),
and a document written in the shorthand gets today's page, made whole by Enscribe. `ROADMAP.md` places
the time.

Both ways share everything that computes:

- reading: the shorthand's parser, and the reader of elements, each building the same tree;
- every step on the tree: the gate, structuring, numbering, references, citations, notes and the list of
  references;
- the tag handlers, which say what each tag adds.

Each handler says what its tag adds, and marks where the author's own words go. Making today's page,
Enscribe puts the author's words, already rendered, in those places. Working on a page's tags, it leaves
a `<slot>` there, and the tag shows its own words. So numbers and citations are made once, by the steps
on the tree, for both ways. For this, each tree node read from a tag keeps a link to that tag, through
the steps and the handlers.

When the shorthand takes the same path, Enscribe reads it into the tree and writes the tree's tags into
the page, and the library works on them. Then these go:

- the tags of today's page that only the page has: the regions, the title wrappers, the labels such as
  `figure-label`, `section-number`, `note-list`;
- render mode (`render-mode.md`), which the page in plain HTML replaces;
- the step that splits a paragraph around a block on the page, since an author's `<emd-p>` stays as written;
- the step that curls quotes on the page and in an export, since reading the shorthand makes the
  characters;
- the code of today's live page that writes a finished page into the browser.
