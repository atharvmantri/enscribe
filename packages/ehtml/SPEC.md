# eHTML Vocabulary Specification

The enscribe eHTML semantic HTML vocabulary. This is the target for enscribe's interpreter, JATS export, and (optionally) hand-authoring.

This document is the high-level overview: scope, element list by category, governing rules, design decisions. **Field-level details — canonical kwarg value lists, defaults, content shapes, JATS mappings, render-mode lowering — live in the per-element entries under `elements/`.** When the two disagree, the per-element entries are authoritative.

The four governing rules from `notes/specs/ehtml-naming.md` apply throughout: container-role naming, defer to HTML where HTML suffices, named depth ladder for sections, consult the reference mirrors (JATS, TEI, RASH, Scholarly-HTML — no single model privileged) before adding vocabulary.

## Scope

The vocabulary targets four document types:

- **Article** — research papers, essays, blog posts, magazine articles, letters.
- **Book** — long-form documents with chapters and parts.
- **Book-part** — major divisions within a book (Part I, Part II, chapters, appendices). Chapters are book-parts with `type="chapter"`; the authoring shorthand `<chapter>` expands to that form.

Poems, plays, scripts, and scores are out of scope. They have specialized vocabulary that doesn't share enough with prose documents to be worth forcing into the same model.

## Element list

The vocabulary is enumerated below, with per-element files under
`packages/ehtml/elements/` holding the authoritative spec for
each element. The tables below group elements by role. Elements listed
here without an entry are reserved (their per-element specs are open work
in the roadmap).

### Element categories (the `category` field)

Each element entry declares a `category` in its frontmatter — the
machine-readable form of the role grouping the tables below express in
prose. It exists so consumers can group the vocabulary mechanically (a
coverage gallery can walk the entries and group by `category`,
so completeness is structural rather than hand-maintained). The canonical
category values are:

`document-containers` · `structural-regions` · `sections` ·
`block-prose` · `frameables` · `math` · `code` ·
`inline-formatting` · `citations-and-references` ·
`structured-data-containers` · `storage-hosts` · `configuration` ·
`metadata` · `theorem-family`

Every element entry carries exactly one of these. A consumer that
encounters a `category` outside this set should surface it loudly rather
than silently dropping the element — an unknown category means a new value
was introduced without being added here.

An element that the pipeline *produces* rather than the author *writes* —
the structural region wrappers (`article-front`, `book-body`, …), the
generated title/subtitle wrappers (`section-title`, `article-subtitle`, …),
and generated apparatus output assembled by the citation plugins
(`bibliography`, `bib-entry`) — additionally declares `authoring: generated`.
These elements are produced by a pipeline plugin; an explicit-form escape
hatch may render but is not the authoring path. The marker tells a consumer
expecting authored examples (again, the coverage gallery) to treat a
missing example as expected for these entries rather than as a coverage
hole. Its absence means the element is authored directly.

A stricter sibling, `authoring: output-only`, marks an element that is
generated output an author *never* writes in any form — there is no authoring
construct that corresponds to it; it is assembled from *other* authored
elements. `<note-list>` is the case (#129): the author writes `<note>` (which
carries its own gallery cell), and the `enscribeNotePlacement` plugin collects
those notes into a `<note-list>`. Unlike `generated` — which the coverage
gallery still *shows*, with a "generated" note, because an authoring construct
produces it — an `output-only` element is **excluded from the gallery entirely**.
The gallery is the authoring catalog ("every construct an author writes, and only
those"), and a non-authored element is not an entry in it. The element still
exists in rendered output and is documented here (its JATS mapping, render-mode
lowering); it simply has no authoring surface, so it carries no
`shorthand_examples`.

A related marker, `requires-context: <book | bibliography>`, flags an element
whose authored examples are **context-dependent** — they render correctly only
inside a larger document: a `<book>` for the book-part shorthands
(`requires-context: book`), a loaded bibliography for `<cite>`
(`requires-context: bibliography`). Rendered in isolation (as the coverage
gallery does) such an example degrades to a misleading "unknown tag" output, so
the gallery shows a short note ("Renders only within a book." / "Resolves
against a loaded bibliography.") instead of the isolated render. Like
`authoring: generated`, it is a gallery-display hint, not a parser/interpreter
input.

### Where an element sits (the `source_position` field)

An element that sits in a line of text declares `source_position: inline`.
It is declared on every element of the `inline-formatting` category, and on
`inline-code`, `inline-math`, `display-math`, `xref`, `cite` and `note`; on no
other element, and it has no other value. Unlike the markers above it is a parser input, read
through the interpreter: a tag that sits in a line of text never changes
whether a line is a paragraph (`notes/specs/shorthand-syntax.md`, §"A tag that
sits in a line of text"), and the serializer writes content holding such a tag
as pipe content. `notes/specs/shape-tokens.md` defines it beside the `contains`
tokens, which record what an element *holds*. `test/data.test.js` holds every
`inline-formatting` element to declaring it.

### How an element shows (the `shows_as` field)

An element that shows as a block wherever it stands declares `shows_as: block`.
It is declared on `display-math`, which sits in a line of text and shows as a
block, and on no other element; it has no other value. Two rules read it,
through the interpreter, and neither names an element: a paragraph that holds
nothing but such elements is shown as those elements alone (by the page, the
writer of `lift` and `lower`, and the JATS and Pandoc exports), and the
stylesheet's rule for a document written in HTML gives such an element a block
box. `notes/specs/shape-tokens.md` defines it beside `source_position`.
`test/data.test.js` holds it to its one value.

### The prefix of an element's id (the `id_prefix` field)

An element that a cross-reference can reach declares `id_prefix`: the prefix an id of
it is written with (`eqn` for `display-math`, `fig` for `fig`, `sec` for each section
kind, `thm` for `theorem`). `<xref>` resolves by an id's prefix, and the prefix picks the
word it prints (`xref.md`), so an author labels a display `#eqn:newton`. This field is
the one statement of which prefix goes with which element: a converter that has to give
an element an id the engine resolves (an importer renaming a format's labels,
`notes/specs/interchange.md`, "`labels: target`") reads it here. Elements that share a
counter with another kind share its prefix (`svg`, a diagram and a frame are figures:
`fig`). The words are the engine's (`DEFAULT_PREFIXES`, in
`packages/enscribe/src/core/xref-prefixes.js`); the engine's tests hold every value of
this field to a key of that dictionary, every key to some element's field, and every
element the engine numbers to having the field.

### The name an author writes in HTML (the `html_name` field)

An element an author writes declares `html_name`: the name it is written with in HTML, by hand or by
Enscribe. `fig` declares `emd-fig`, `theorem` declares `emd-theorem`, `p` declares `p`, and `inline-code`
declares `code`. The rule the names follow is `notes/specs/ehtml-spelling.md`, "Names": a tag Enscribe acts
on is written `emd-` followed by its own name here, and a tag that is plain HTML is written with HTML's own
name. This field is the one statement of each element's name; the spec keeps no list of them.

An element Enscribe builds and an author never writes (the regions, the title wrappers, `bib-entry`,
`note-list`) declares none. The two list tags an author may place, `endnotes` and `bibliography`, declare
one although they are `authoring: generated`. A shorthand alias (`figure`, `quote`, `math`) has no name of
its own: it is written with the name of the element it stands for. A kind of book part has one: each entry
under `book-part`'s `shorthand_expansions` declares `html_name`, `emd-` and the kind (`emd-chapter`), except
`glossary`, which is another element's name (ehtml-spelling.md, "A book's parts"). The gate reads the
shorthand names of a book part's kinds from the same entries. A flag may name the element too, where HTML spells
the flag as the element's name and not as an attribute: `list` is written `<ul>`, and its flag `ordered` declares
`html_name: ol`, the name it is written with when the flag is on. A flag with no `html_name` is written as an
attribute (`reversed`, HTML's own). `test/data.test.js` holds every element an
author writes to declaring a name of the rule's form, every kind of book part but `other` to having a
shorthand name, every kind but `glossary` and `other` to having its HTML name, and no two to sharing one;
the engine's `test/html-names.test.js` holds a name with no hyphen to being HTML's own element, which a
browser's parser keeps whole, and an `emd-` name to being a custom element name.

### A name that keeps a tag's content whole (the `html_name_whole` field)

A browser's parser ends some of HTML's elements before their closing tag, when certain content stands inside them,
even inside another tag. Enscribe's reader would keep that content where the author wrote it. An element written
with HTML's own name declares `html_name_whole` when the parser ends it early for content the element may hold in
Enscribe: an `emd-` name that keeps the content whole, written only for that content. `p` declares `emd-p`, for a
paragraph whose note holds a block: a `<p>` ends where the note's first paragraph or list starts
(`notes/specs/ehtml-spelling.md`, "A paragraph that holds a block").

A tag written with this name is the HTML element under another name. Enscribe reads it as the element, adds nothing
to it, gives it no compartment, and its stylesheet styles it as the element. In the strict mode, the name is flagged
where HTML's own name would keep the content whole, so each tag has one spelling.

Today `p` is the only element that declares it. One function asks the parser whether an element keeps some content
whole (`packages/enscribe/src/elements/keeps-whole.js`); the reader asks it too. The engine's
`test/html-name-whole.test.js` holds the field from the parser itself. For each element written with HTML's own name that holds content, it writes the element holding a note
that holds paragraphs, a list, a quote or a table, reads it with an HTML parser, and holds that the parser ends the
element early exactly where the element declares `html_name_whole`. Of these elements, only `<p>` is ended
early. `<a>` is ended early by a link inside the note, which HTML forbids inside a link in any case, so `a` declares
none.

### The HTML tags an element stands for (the `html_counterparts` field)

An author who knows HTML types `<img>`, `<h1>` or `<ul>`, which Enscribe does not read. Where Enscribe has its own
tag for the same thing, that element's file names the HTML tags it stands for, and the words a tip needs
(`notes/specs/idioms.md`, "What the run says where a form is not read", #817). `fig` declares `img`, and
`section`, `sub-section` and `sub-sub-section` declare `h1`, `h2` and `h3`:

```yaml
html_counterparts:
  img: { what: a picture, write: "<fig src={src} | …>" }
```

`what` is the plain name of what the tag is for, and `write` is the form to write, in which `{src}` stands for the
HTML tag's `src` and `{words}` for its words. The run reads the field when a tag is unknown, and its message ends
with the tip: "unknown tag `<img>`. Enscribe's tag for a picture is `<fig>`: `<fig src=x.png | …>`." No code names
an HTML tag. `list` declares `ul` and `ol`, so the run's message for a `<ul>` or an `<ol>` written in the shorthand
ends with the tip toward `<list>` (#873).

### What an attribute or a tag's words hold in HTML (`html_key`, `html_words`)

Most settings keep their name in HTML: `src=cup.png` is `src="cup.png"`. An HTML parser gives every attribute's name
in lower case, so the reader of HTML documents matches an attribute to a setting, a flag or a bare word by its name
without regard to capitals: `<emd-svg viewBox="0 0 24 24">` sets `viewBox`, the name SVG itself uses. So no two of
them on one element differ only in their capitals, and `test/data.test.js` holds it (#949). A bare word is written as
the attribute its entry names for it (the `name` of its entry in `positional`): `<code-block js>` is
`<emd-code-block language="js">`, and `<table csv>` is `<emd-table format="csv">`. Two elements, besides, write in
HTML what the shorthand writes another way, and their files say how. `xref` declares `html_key: target`: the reference's
key, `@fig:cup` in the shorthand, is the attribute `target` in HTML. `cite` declares `html_words: arguments`:
the citation's items, which the shorthand writes after the tag's name (`<cite see @lee2020, p. 4>`), are
the tag's words in HTML (`<emd-cite>see @lee2020, p. 4</emd-cite>`). The reader of HTML documents reads both
fields; no code names the attribute or the tag.

`html_words` is declared by every element whose words, written in HTML, a reader never sees as written, and
names what they are:

| Value | The words are | Elements |
|---|---|---|
| `arguments` | the citation's items, read by the citation item grammar | `cite` |
| `source` | the source Enscribe typesets or draws: a formula's TeX, a diagram's source | `inline-math`, `display-math`, `diagram` |
| `note` | the note's words, which Enscribe shows in the list of notes, with a marker in their place | `note` |
| `data` | data Enscribe reads: entries, rows, settings | `data`, `dataset`, `library`, `config` |

Only `arguments` changes how the reader reads the words. Every value hides the element, in Enscribe's
stylesheet, until the library has defined it, so its words do not flash before the library runs
(`notes/specs/ehtml-spelling.md`, "Where Enscribe's added parts go"). A test holds the claims on the pages of
the example documents (`ehtml-compartments.test.js`): an element that declares `html_words` has no slot for its
words, and an element whose words neither a slot nor its compartment shows declares it. The examples hold a
formula, a note, a citation and a library; `display-math`, `diagram`, `data`, `dataset` and `config` are not on
them yet.

### Where a list tag's list stands on today's page (`list_element`)

`endnotes` and `bibliography` declare `list_element`: the element that holds, on today's page, the list
Enscribe makes for the tag (`note-list`, `bibliography`). The library of HTML documents reads it to find the
list on today's page and puts the list into the tag (ehtml-spelling.md, "The two lists").

### Container elements

Three distinct top-level containers, each with front/body/back regions (for articles and books). Following BITS (the JATS sibling for books) precedent, distinct elements are used for distinct structural roles rather than collapsing them under attribute disambiguation.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<article>` | `<article>` | A self-contained document or a sectional response. |
| `<book>` | BITS `<book>` | A book-length work composed of parts and chapters. |
| `<book-part>` | BITS `<book-part>` (with `book-part-type` kwarg) | Major division within a book (Part I, Part II, chapter, appendix, preface, etc.). |

The authoring shorthand `<chapter>` expands at the parser layer to `<book-part type="chapter">`; it is not a separate element of the tree. Other shorthand expansions follow the same pattern (`<part>`, `<appendix>`, `<preface>`, `<colophon>`, etc.). In HTML the author writes `<emd-chapter>`, which Enscribe reads as the same book part (see `html_name`, above).

**`<appendix>` has two projections by document type (#100).** It is the one book-part shorthand valid in **both** book and article context (it has no standalone vocabulary meaning, so it is never ambiguous). In a **book** it lands in `<book-back>` and exports to BITS `<book-part book-part-type="appendix">`; in an **article** it lands in `<article-back>` and exports to JATS `<app>` collected in one `<app-group>` (multiple appendices → multiple `<app>` in the group). The authoring surface, title/id, render, and the #57 appendix-letter numbering (`A`, `A.1`, "Appendix A" cross-references) are identical across both — only the placement and the JATS element differ.

In practice, authors rarely write the container elements directly. The typical authoring path is `<meta type=...>` plus content; the structural plugin reads the `type` kwarg and generates the container plus region wrappers. The container elements are real eHTML elements that exist in output for semantic structure and clean JATS export. They remain available as explicit-form escape hatches.

Articles and books have a three-region structure (generated by the structural plugin):

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<article-front>` | `<front>` | Article metadata; holds `<meta>`. |
| `<article-body>` | `<body>` | Article main content. |
| `<article-back>` | `<back>` | Article apparatus. |
| `<book-front>` | BITS `<book-front>` | Book metadata; holds `<meta>` and front-matter book-parts. |
| `<book-body>` | BITS `<book-body>` | Book main content (contains body-matter book-parts). |
| `<book-back>` | BITS `<book-back>` | Book apparatus (back-matter book-parts plus bibliography, etc.). |

Book-parts do **not** have nested front/body/back wrappers. Each `<book-part>` directly contains `<meta>` (holding `<book-part-title>` and other descriptive metadata) followed by body content. This keeps the recursive book-part structure simple. Per-element details are in `elements/book-part.md`.

A `document-type` attribute on each container provides finer classification:

```
<article document-type="research-article">
<article document-type="essay">
<article document-type="review">
<article document-type="letter">
<article document-type="response">
<book document-type="textbook">
<book document-type="monograph">
<book document-type="edited-collection">
```

`document-type` values follow JATS conventions where they exist.

### Document metadata (lives inside `<meta>`)

`<meta>` is the metadata container that authors place at the top of a document. Its `type` kwarg (`article`, `book`, `book-part`) tells the structural plugin which eHTML wrapper to generate. `<meta>` survives in the output, placed inside `<article-front>` (or `<book-front>`, or directly inside `<book-part>`) by the structural plugin.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<meta>` | `<article-meta>` / `<book-meta>` / `<book-part-meta>` (per `type`) | Metadata container, placed at the top of the document. |
| `<article-title>` | `<article-title>` | Document title (promoted from `<title>` inside `<meta>` when `type=article`). |
| `<article-subtitle>` | `<subtitle>` | Document subtitle. |
| `<book-title>` | BITS `<book-title-group>/<book-title>` | Book title (promoted from `<title>` inside `<meta>` when `type=book`). |
| `<book-subtitle>` | BITS `<book-title-group>/<subtitle>` | Book subtitle. |
| `<book-part-title>` | BITS `<book-part-meta>/<title>` | Book-part title (promoted from `<title>` inside `<meta>` when `type=book-part`). |
| `<author>` | `<contrib>` (with `<string-name>` content) | Author. Content is a single name string. |
| `<abstract>` | `<abstract>` | Abstract. |
| `<keywords>` | `<kwd-group>` | Keywords list. *(Deferred — to be specified when the relevant slice arrives.)* |
| `<publication-date>` | `<pub-date>` | Date of publication. *(Deferred — to be specified when the relevant slice arrives.)* |

`<author>` is intentionally simple. Content is a single string name (matching LaTeX's `\author{}` model). Structured author metadata (given names, surname, ORCID, affiliation) is deferred to a future extension if needed. JATS export wraps the string in `<contrib><string-name>...</string-name></contrib>`.

### Section vocabulary (named depth ladder, per Rule 3)

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<section>` | `<sec>` | Top-level section within a body. |
| `<sub-section>` | `<sec>` (nested) | Depth 2. |
| `<sub-sub-section>` | `<sec>` (nested) | Depth 3. |
| `<section-title>` | `<title>` (in sec) | Section title. |
| `<sub-section-title>` | `<title>` (in nested sec) | Sub-section title. |
| `<sub-sub-section-title>` | `<title>` (nested deeper) | Sub-sub-section title. |

The depth ladder lives *inside* any container's body. Sections in a chapter use the same `<section>` / `<sub-section>` ladder as sections in a top-level article.

A `sec-type` attribute on `<section>` carries semantic classification, following JATS conventions for IMRaD-style papers and beyond. Field-level details (the canonical value list, defaults, mapping behavior) live in the per-element entries: see `elements/section.md`, `elements/sub-section.md`, and `elements/sub-sub-section.md`. Book-specific section types follow the same pattern with their own values.

### Captioned content — figures and tables

Captioned, numbered, self-contained content uses HTML-native `<figure>` with `<figcaption>` for captions. Tables, images, code listings, equations, and diagrams that need a caption are all wrapped in `<figure>`. Per Rule 2, no eHTML custom element is introduced — both `<figure>` and `<figcaption>` are standard HTML.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<figure>` | `<fig>`, `<table-wrap>`, `<disp-formula>`, etc. (per content type) | Captioned-content wrapper. |
| `<figcaption>` | JATS `caption` | Caption inside a `<figure>`. |

Usage:

```
<figure #fig:elephant src=elephant.jpg |
  An adult African elephant.>

<figure #tab:revenue |
  <table>...</table>
  Annual revenue, by region.>

<figure #lst:fibonacci |
  <pre><code>...</code></pre>
  The fibonacci function.>
```

See `elements/figure.md` for the per-element details (canonical kwarg list, content shape, JATS mapping, handler behavior).

Numbering is per-domain. Figures are numbered separately from tables, which are numbered separately from listings, equations, etc. The numbering plugin determines the domain by inspecting the figure's content (`img` → figure, `table` → table, `pre code` → listing, `math` → equation).

JATS export converts each `<figure>` to its appropriate JATS element based on content: `<fig>` for image content, `<table-wrap>` for tables, `<disp-formula>` for equations, etc. The mapping is content-type-driven, not element-name-driven.

### Block-level content (lives in body or section)

Almost all standard HTML.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<p>` | `<p>` | Paragraph. |
| `<table>` | `<table>` | Table (with full HTML `<thead>`, `<tbody>`, etc.). |
| `<ul>`, `<ol>`, `<li>` | `<list>`, `<list-item>` | Lists — render output of the `<list>` and `<li>` tags (see *Lists* below). |
| `<dl>`, `<dt>`, `<dd>` | `<def-list>` | Definition lists. *(Deferred — to be specified when the relevant slice arrives.)* |
| `<blockquote>` | `<disp-quote>` | Long quotation. |
| `<pre><code>` | `<code>` | Display code. *(Deferred — `<pre>` does not yet have a per-element entry; to be specified with the code-block slice.)* |
| `<aside>` | `<boxed-text>` | Sidebar / pull-out box. |
| `<hr>` | `<hr>` | Horizontal rule. |

**Lists (#137).** `<list>` / `<list ordered>` is the canonical authoring container (explicit `</list>` close). Its entry, `list.md` (#873), names its HTML: `<ul>`, or `<ol>` when it is ordered, with `<li>` for each item (`notes/specs/ehtml-spelling.md`, "HTML's structures inside Enscribe's tags"). `ordered` and `reversed` are flags: `<list ordered>` and `<list +ordered>` are one list. A document written in HTML keeps a list as HTML until the reader reads it as the shorthand's list (#886, item 2). The `ordered` flag selects an ordered list (`<ol>`); the default is unordered (`<ul>`). Items are written with **bare markers** — `<li>` (canonical), the `<->` / `<*>` sigils, or the `-` / `*` markdown idiom — each item's content being the flow that follows its marker, peer-closed by the next marker, a nested `<list>`, or `</list>` (no per-item wrapper); `<li | …>` writes an item's words after a bar. Every spelling is one shape after the gate: a `<list>` tag holding only `<li>` tags, the item's own entry, `li.md` (#484). Markers are recognized only at flow position, never inline, so prose `<-` / `->` is safe. Multi-paragraph items and nested `<list>`s are supported; `marker=` (CSS `list-style-type`) is honored on any list, and `start=N` and `reversed` on ordered lists. An item of exactly one paragraph shows it bare; an item of more shows each in `<p>` (`li` is tight/loose, `notes/specs/shape-tokens.md`). The list renders as `<ul>` or `<ol>` with an `<li>` for each item; on export it becomes JATS `<list list-type="bullet|order">` with `<list-item>`. See `notes/specs/lists.md`.

### Inline content

Citations, cross-references, and notes are first-class elements with their own semantics, distinct from each other.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<em>` | `<italic>` | Emphasis. |
| `<strong>` | `<bold>` | Strong emphasis. |
| `<code>` | `<monospace>` | Inline code. |
| `<a>` | `<ext-link>` | Hyperlink. |
| `<cite>` | `<xref ref-type="bibr">` | Citation reference (to a bibliography entry). |
| `<xref>` | `<xref ref-type="fig|sec|eq|...">` | Cross-reference (to a numbered element). |
| `<note>` | `<fn>` (position `end`/`foot`) or `<boxed-text content-type="marginnote">` (position `margin`) | Footnote / endnote / margin note. One note type, three positions (foot, end, margin); position drives the JATS element, numbering is independent (#333). A `<note position=margin>` is projected into the page margin beside its marker. |

**The vocabulary keys by authoring name, decoupled from the HTML element it renders to.** Each vocabulary entry is keyed by its authoring tagname (its filename stem under `elements/`), not by the HTML element it lowers to — so an element whose authoring name differs from the HTML element it renders can coexist with a distinct entry for that HTML element, no collision. This is the contract the data generator (`build/generate-data-module.js`) enforces.
| `<abbr>` | `<abbrev>` | Abbreviation. *(Deferred — to be specified when the relevant slice arrives.)* |
| `<term>` | `<named-content>` | A term being introduced. *(Deferred — to be specified when the relevant slice arrives.)* |

`<cite>` and `<xref>` are kept as separate elements (rather than unified under JATS-style `<xref ref-type>`) because they have distinct authoring intent and behavior. JATS export converts both to `<xref>` with the appropriate `ref-type`.

### Apparatus (lives in `<article-back>`)

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<bibliography>` | `<ref-list>` | Bibliography. |
| `<bib-entry>` | `<ref>` | Single bibliography entry. |
| `<note-list>` | `<fn-group>` | Footnote/endnote block. |
| `<glossary>` | `<glossary>` | Glossary. *(Deferred — to be specified when the relevant slice arrives.)* |
| `<glossary-entry>` | `<glossary>/<def-item>` | Single glossary entry. *(Deferred — to be specified when the relevant slice arrives.)* |

`<bib-entry>` is the bibliography entry name, despite the verbosity, because JATS names a bibliography entry `<ref>`. Enscribe's cross-reference is `<xref>`, as JATS's is.

### Theorem-family (deferred but reserved)

Not in the minimal set today. Listed to reserve the slot.

| Element | JATS counterpart | Purpose |
|---------|------------------|---------|
| `<theorem>` | `<statement content-type="theorem">` | Theorem statement. |
| `<proof>` | `<statement content-type="proof">` | Proof. |
| `<lemma>` | `<statement content-type="lemma">` | Lemma. |
| `<corollary>` | `<statement content-type="corollary">` | Corollary. |
| `<definition>` | `<def-list>` or `<statement>` | Definition. |
| `<example>` | `<statement content-type="example">` | Worked example. |

To be specified in a separate design pass following Rule 4.

## Document-level attributes

Some attributes apply at the root container level (`<article>`, `<book>`, `<book-part>`) rather than per-element:

- **`document-type`** — finer classification within a container category.
- **`note-position`** — the document-level note render mode (`bottom` / `margin`, #33). Per-note collection (`end` / `foot` / `side`) is the `placement` kwarg with `note-scope`.
- **`numbering-style`** — how numbers are displayed (Arabic, Roman, alpha).

Field-level details (canonical value lists, defaults, inheritance behavior) live in the per-element entries (`elements/article.md`, `elements/book.md`, `elements/book-part.md`).

## Math and code (delegated)

Per `notes/specs/idioms.md`, math and code are delegated to existing parsers and renderers:

- Inline math becomes mdast `inlineMath` (from `remark-math`), rendered by `rehype-katex`.
- Display math becomes mdast `math`, rendered by `rehype-katex`.
- Inline code becomes mdast `inlineCode`, rendered natively.
- Code blocks become mdast `code`, rendered by `rehype-shiki` or similar.

These don't need new eHTML elements. Display math can be wrapped in `<figure>` for numbering and captioning.

## What's deliberately not in the minimal set

- **Document types beyond the four targeted.** Poetry, drama, music, scripts each have their own vocabulary that would distort the minimal set.
- **Rich author modeling.** ORCID, affiliations as nested objects, role attribution, contribution statements. Future extension if needed.
- **Funding sources, peer review metadata, related-article links, copyright statements, version history.** All real JATS elements; deferred until needed.
- **Embedded DSL elements.** Mermaid, ABC notation, etc. Handled by long-form DSL tags at the parser layer; their eHTML representation is `<figure>` containing appropriate child content.
- **Per-note positioning.** Note position is document-global. Per-note overrides are a future extension.

## Decisions baked in (with brief rationale)

For future readers and contributors, the load-bearing decisions:

1. **Distinct container elements (Option Y).** `<article>`, `<book>`, and `<book-part>` are separate elements rather than a single recursive `<article>` with `document-type` distinctions. This matches BITS, makes JATS export simpler, and gives authors a more discoverable vocabulary. The cost is a slightly larger element list; the cost is bounded. Chapters, parts, appendices, etc. are `<book-part>` instances disambiguated by the `type` kwarg, not separate eHTML elements; the parser exposes them as authoring shorthands (`<chapter>`, `<part>`, `<appendix>`).

2. **Citations and cross-references as separate first-class elements.** `<cite>` and `<xref>` are distinct rather than unified under `<xref ref-type>`. They have distinct authoring intent and behavior. JATS export reunifies them.

3. **Notes as first-class with positioning on two axes.** `<note>` and `<note-list>` are first-class elements. The document-level `note-position` attribute selects the render mode (`bottom`/`margin`); the per-note `placement` kwarg (`end`/`foot`/`side`) with `note-scope` chooses how notes collect. Per-note placement is implemented, not deferred.

4. **HTML-native `<figure>` and `<figcaption>` for captioned content.** Tables, figures, listings, and equations that need a caption all wrap in HTML's standard `<figure>` element, with the caption supplied via `<figcaption>`. This applies Rule 2 (defer to HTML where HTML suffices) — no eHTML custom element is introduced for captioned content. Numbering is per-domain based on content type. See `elements/figure.md` for per-element details.

5. **Captions as a sibling element inside `<figure>`.** `<figcaption>` is a child of `<figure>`, not an attribute on the captioned content. This allows rich content (cross-references, citations, math) inside captions.

6. **Simple `<author>`.** Content is a single name string. Rich author metadata is a future extension.

7. **`<bib-entry>` for bibliography entries.** Verbose but avoids collision with JATS's `<ref>`, its name for a bibliography entry.

8. **Section depth as named ladder, not recursive nesting.** `<section>` / `<sub-section>` / `<sub-sub-section>` is the depth ladder. Per `notes/specs/ehtml-naming.md` Rule 3.

9. **Document type via `<meta type=...>`.** Authors declare document type as a kwarg on `<meta>` (`type=article` / `type=book` / `type=book-part`) rather than wrapping content in `<article>` / `<book>` / `<book-part>`. The structural plugin reads the type kwarg and generates the appropriate eHTML wrapper structure: article + front/body/back; book + front/body/back; book-part containing `<meta>` and body content directly (no nested front/body/back wrappers). The container elements (`<article>`, `<book>`, `<book-part>`) are real eHTML elements that exist in output for semantic structure and clean JATS export. Authors can still write them explicitly as an escape hatch. The `<book-part-meta>` element was removed (May 2026) because book-parts use the same `<meta>` container as articles and books.

10. **Heading level is structural, never authored (#397).** A title element's outline level derives from container nesting — the depth ladder (convention 8) plus any enclosing `<book-part>`s — so the archival vocabulary carries no `<h1>`–`<h6>` and no level attribute: level is a computed fact, not authored content (the no-computable-facts rule applied to the format itself; HTML's own deleted outline algorithm is the cautionary precedent for authored-level drift). Rendered projections MATERIALIZE the semantics: the renderer wraps each outline title's inline content in the native heading of its derived level (`<section-title><h2>…</h2></section-title>` — eHTML outside, native heading inside), the same derived-display category as materialized section numbers and resolved citations. The wrap is the conforming default (`heading-tags`, default on); level derivation, the outline set, and the overflow rule are specified in `notes/specs/render-quality.md` RQ-DOC-M4.

## Where this fits in the project

- This vocabulary is the target for `enscribeInterpreter` (the interpreter) and for `enscribeToJats` (JATS export).
- It is implementable as W3C custom elements (mostly registration-only, since the elements are semantic markers rather than interactive components).
- It can be authored directly (any tool producing conformant HTML works) or through enscribe's shorthand (the primary authoring path).
- It is the deliverable that makes enscribe's pitch concrete: this is what "academic markdown for the web that can submit to journals" actually outputs.

For current project status see `STATUS.md`; for open work see
[GitHub Issues](https://github.com/enscribejs/enscribe/issues). The interpreter that consumes this
vocabulary is documented in `notes/specs/interpreter.md`; the pipeline that
produces and operates on eHTML elements is in `notes/specs/pipeline.md`.
