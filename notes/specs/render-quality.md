# Render Quality

This document specifies what *well-rendered* enscribe HTML output looks like.
It is the standard a rendered enscribe document is held to: which elements
must wrap which content, which CSS classes must appear, and which typographic
behaviours the bundled default theme must produce. Each requirement is written
as a **verifiable predicate** — a statement that can be checked mechanically
against rendered output or against the bundled stylesheet, without authorial
judgement about whether something "looks good".

For *how* the interpreter produces this output — the plugin chain, the handler
dispatch, the exact emission sites — see `notes/specs/interpreter.md`. For the
vocabulary of elements being rendered, see `packages/ehtml/SPEC.md`
and the per-element entries under `packages/ehtml/elements/`. For
the design rationale behind treating eHTML + CSS as the canonical display
target, see the "eHTML is canonical; display is a downstream ladder" section
of `DESIGN.md`.

---

## 0. Scope

### 0.1 What this document covers

Enscribe's display model (`DESIGN.md`, the display-ladder section) is a ladder
of three targets:

1. **eHTML + CSS, no JavaScript.** Custom eHTML elements rendered directly
   by the browser as generic boxes, given structure and typography by a
   stylesheet. This is the default and reaches further than people expect: a
   `<section-title>` given block display and heading-sized type *is* a heading,
   visually.
2. **eHTML + CSS + conditionally-injected JavaScript.** For affordances CSS
   cannot provide — hover previews for citations and cross-references. The
   interpreter injects this bundle only when a document contains notes, cross-references,
   or cites.
3. **Render mode — lossy lowering to plain HTML.** `<section-title>` → `<h1>`,
   and so on, for consumers that cannot accept custom elements.

**This document specifies targets 1 and 2** — the current default output of the
interpreter: custom-element-rich eHTML, the bundled
`packages/enscribe/src/interpreter/assets/default.css` theme, and the
conditional hover-preview assets. The class vocabulary referenced throughout is
the vocabulary that `default.css` defines.

### 0.2 What this document does not cover

- **Render mode (target 3).** The lossy lowering to plain `<h1>`/`<h2>` headings
  is deferred work (`ROADMAP.md`, lift-and-lower phase). When it lands it gets
  its own predicates; the lowering table is not specified here.
- **JATS export.** JATS output correctness is enforced by DTD validation in
  `packages/@enscribejs/cli`, not by render predicates. This document is
  about HTML rendering only.
- **Theme variation.** Predicates here are stated against the *bundled default
  theme*. Alternate themes (a roadmap release goal) may restyle freely; they
  are conformant if they satisfy the same *structural* predicates (§1.2) and
  provide *some* rule for each semantic class, not necessarily the same values.
- **External-DSL rendered fidelity.** For `<mermaid>` and `<abc>`, enscribe
  guarantees the *markup contract* (§9) in every mode; the rendered diagram or
  notation is produced by the external library, not by enscribe. In live mode
  enscribe may emit that library (opt-in); in static mode it may inline the
  library's SVG output (opt-in, abc only) — but the rendering itself is always
  the library's, so its fidelity is out of enscribe's spec.

### 0.3 Relationship to fixtures and to bug-filing

The demonstrative fixtures (the article-shaped and book-shaped documents added
alongside this spec) are authored to exercise these predicates against
believable documents. They are rendered to HTML by
`packages/enscribe/test/render-fixtures.js` and their structural
output is pinned by snapshot in `test/integration.test.js`.

This document describes the **intended** rendering. The pinned snapshots
capture the **current** rendering. Where the two disagree — a predicate this
document states but the pipeline or the default theme does not yet satisfy —
the gap is recorded as a render-quality bug in GitHub Issues, cross-referenced
to the predicate id below. Bug-fix slices reconcile current output to the
intended standard; this document is the standard, not a status report, so it
does not enumerate which predicates currently fail.

### 0.4 Source formatting is visual-neutral (#117)

The serialized HTML is **pretty-printed for readable view-source** — block
elements are indented onto their own lines — but formatting changes **only the
source text, never the rendering**. The formatter therefore touches whitespace
**only where it is insignificant** (between block elements) and leaves
whitespace-sensitive contexts alone: `<pre>` / `<code>` / `<textarea>` interiors
and KaTeX math output are untouched, and **inline custom elements**
(`<inline-math>`, `<term>`) are kept in the inline flow rather than broken onto
their own lines — so no whitespace that would render as a space is inserted
around tight inline math or terms (`($x$)` stays `($x$)`, not `( x)`). The
predicates below assert rendered structure and classes; this paragraph records
that the *serialization* underneath them carries no rendering significance, so a
predicate holds identically whether checked against the pretty-printed output or
a minified one. (Inlined third-party machinery — the hover-preview / KaTeX / DSL
`<script>`/`<style>` blobs — is left verbatim by design; it is not eHTML
output and is not reformatted.)

### 0.5 A page reads back as it was written

A browser reads every page Enscribe writes as the page was written: the same
elements, nested the same way. HTML's parser repairs some trees as it reads
them. It ends a void element such as `<meta>` at once, and moves what was
written inside it out (#878). It reads the words of `<title>` or `<textarea>`
as text. It ends a `<p>` at a block, and moves a table's misplaced children out
of the table. A page whose tree a browser repairs shows otherwise than Enscribe
made it, so no page may need a repair.

The HTML-validity gate holds the rule (`packages/enscribe/test/validity-html.test.js`).
It reads each page twice: once nesting the elements exactly as their tags are
written, where an element whose own closing tag does not come before its
parent's holds nothing, and once as a browser reads it (`hast-util-from-html`).
It compares the two by the elements' nesting. It reads the page of each fixture,
rendered afresh, and the page of each example in the vocabulary, each in a
document of its own. It keeps no list of HTML's void or text-only elements: the
parser knows which it repairs, and the pages show what Enscribe writes (#909).
The pages the command line builds around a document (a website's, a book's
chapters) are not read by it.

**A link inside a link (#502; Ariel, 2026-12-24: "Try to follow the author's
instructions").** HTML's parser also ends a link where another link starts, so a
link's words that hold a link (a plain link, a cross-reference, a note's mark, an
email address) would come apart in a browser. (A citation is no link on the page: a
link may hold one as it is.) Enscribe writes what the author
asked for instead: the outer link is written in pieces around each link inside it.
Each piece is a link to the outer address with the same attributes (an `id` only on
the first piece), the words before and after an inner link both lead there, and an
element that holds an inner link (emphasis across the whole) holds a piece on each
side of it. The inner link is kept as it is. A run of only white space between two
links is written without a link. One rule, for every kind of link, run last on the
page's HTML, just before it is written (`lib/split-nested-links.js`): no tag's own
code splits a link, and no tag declines to make its link because its words hold one.
The tree the library keeps for a document written in HTML is not split: there each
tag's link stands in its own shadow root, which keeps links apart.

Each piece is a link of its own to a screen reader, named by its own words, so a
reader hears "the" and "site" as two links to one address. That is the cost of a
page that holds no link inside a link. A link whose words are only links has no words
of its own to stand on: the page shows the links inside it, and the outer link stays,
empty, where it began (with its `id`), as a browser makes of it. That is a limit, not
an error, and nothing is said.

---

## 1. The predicate model

### 1.1 Two predicate kinds

Every feature below is specified with predicates of two kinds:

- **Markup predicates (`M`).** What HTML the pipeline must emit: the wrapping
  element, the CSS class strings, the `id`/`data-*` attributes, the label and
  number text. Checked against the rendered `.html` (or the hast snapshot).
  These are produced by the interpreter's handlers and structural plugins.
- **Stylesheet predicates (`S`).** What rule the bundled `default.css` must
  contain so that the emitted markup renders as intended: a selector matching
  the emitted element/class, carrying a named CSS property. Checked against
  `default.css`.

The split matters because the two failure modes are different and are fixed in
different files. A feature can emit perfectly correct markup (the `M` predicates
pass) while the default theme has no rule for it (an `S` predicate fails),
leaving a semantically-correct element rendered as undifferentiated inline text.
Separating the predicate kinds makes that failure mode nameable.

Predicate ids follow `RQ-<AREA>-<M|S><n>` (e.g. `RQ-THM-S1`). The area codes
are the section short-names below. Ids are stable anchors: render-quality
bugs in GitHub Issues reference them.

### 1.2 Aesthetics are named by their HTML semantic

This document does not say a heading "looks important". It names the HTML
semantic that *carries* the importance and states it as a checkable property.
"The label is prominent" becomes "`default.css` gives the label selector
`font-weight: 700`". "The block is set off from body prose" becomes "the element
selector carries `display: block` and a non-zero vertical `margin`". A predicate
that cannot be reduced to a named element, class, attribute, or CSS property
does not belong in this document — it belongs to theme design, recorded under
the relevant **Out of spec** heading.

---

## 2. Coverage map

This section is the completeness check: every eHTML vocabulary element is
accounted for as one of three dispositions.

- **Specified** — the element has dedicated predicates in §§3–14 below.
- **Generic-implicit** — the element is HTML-native (`is_html_native: true`)
  and passes through as the same HTML tag. Its rendering is the browser default
  plus any `data-*` attribute preserved for theme targeting. One blanket
  predicate covers the whole set (§5.3, §6.2); no per-element predicate is
  written, because there is nothing enscribe-specific to verify beyond
  pass-through.
- **No-output** — the element is consumed by the pipeline and produces no
  rendered body output by design. The predicate is precisely that it emits
  nothing into the body.

| Disposition | Elements | Section |
|---|---|---|
| Specified — document structure | `article`, `article-front/body/back`, `article-title`, `article-subtitle`, `section`/`sub-section`/`sub-sub-section` (+ `-title`/`-subtitle`), `title`, `subtitle` | §3 |
| Specified — author & meta | `author`, `name` | §4 |
| Specified — block prose | `blockquote`, `hr`, `list`, `li` (a list's item) | §6 |
| Specified — inline prose | `em`, `strong` | §7 |
| Specified — frameables | `fig`(`figure`), `img`, `table`, `csv`, `tsv`, `svg`, `frame`, `aside` (boxed prose), `caption` (frameable caption surface), `minipage` (sealed boxed frameable) | §8 |
| Specified — external DSLs | `mermaid`, `abc` | §9 |
| Specified — math | `inline-math`, `display-math` (and its authoring forms: `math`, the environment shorthands `align`, `cases`, `matrix`, `eqnarray`) | §10 |
| Specified — theorem family | `theorem`, `lemma`, `corollary`, `proposition`, `definition`, `example`, `remark`, `proof` | §11 |
| Specified — cross-references & cites | `xref`, `cite`, `a` | §12 |
| Specified — footnotes | `note`, `note-list` | §13 |
| Specified — bibliography | `bibliography`, `bib-entry` | §14 |
| Specified — book | `book`, `book-front/body/back`, `book-part`, `book-title`, `book-subtitle`, `book-part-title`, `book-part-subtitle` | §15 |
| Generic-implicit (block) | `p`, `details`, `summary`, `dl`, `dt`, `dd` | §6.2 |
| Generic-implicit (inline) | `b`, `i`, `u`, `s`, `sub`, `sup`, `q`, `abbr`, `kbd`, `var`, `samp`, `output`, `code` | §7.2 |
| No-output | `meta`, `config`, `data`, `library`, `bib-entry` | §4.3, §14 |
| No-output — footnote placement | `endnotes` | §13 |
| No-output — website navigation | `nav`, `nav-group`, `item` | §15.5 |
| Specified with deferred presentation | `affiliation`, `orcid`, `email`, `date`, `publication-date`, `doi`, `license`, `lang`, `keywords`, `subject`, `version`, `editor` | §4 |
| Specified with deferred presentation | `abstract`, `glossary`, `glossary-entry` | §6.3 |
| Specified with deferred presentation | `code-block` | §6 |
| Specified with deferred presentation | `term` | §7.3 |
| Specified with deferred presentation | `inline-code` | §7 |

The "deferred presentation" row names elements the pipeline emits correctly (or
suppresses correctly) but for which the *default theme* deliberately provides no
dedicated rule yet: they render via browser defaults or via a more generic
selector. Each is called out under an **Out of spec** heading in its section,
with the boundary stated. They are not coverage gaps in this document — they are
explicit deferrals.

> **Completeness note.** Two naming facts the predicates key off: the figure
> element's vocabulary key is `fig` and it renders as HTML `<figure>` (there is
> no `figure.md` vocabulary file; `fig.md` is canonical). Several elements
> render to a tag other than their own name — `inline-code`→`<code>`,
> `code-block`→`<pre><code>`, `csv`/`tsv`→`<table>`, `mermaid`→`<pre>`,
> `abc`→`<pre>`, `frame`→`<figure>`, `xref`→`<a>` — so the predicates below key
> off the *rendered* tag, not the authored element name.

---

## 3. Document structure (article) — `RQ-DOC`

**What it is.** A `<meta type=article>` (or untyped) document is wrapped by the
structuring plugins into the eHTML article skeleton.

**Intended rendering.** The three regions read as distinct zones of the page:
front-matter (title block) set off above the body, back-matter (notes,
bibliography) set off below it. The title is the most prominent text on the
page; section titles form a visibly descending heading hierarchy.

**Expected markup:**

```html
<article>
  <article-front>
    <title-block data-document-type="article">
      <article-title>…</article-title>
      <article-subtitle>…</article-subtitle>
      <author>…</author>
    </title-block>
  </article-front>
  <article-body>
    <section>
      <section-title>…</section-title>
      <p>…</p>
      <sub-section><sub-section-title>…</sub-section-title>…</sub-section>
    </section>
  </article-body>
  <article-back>
    <note-list>…</note-list>
    <bibliography>…</bibliography>
  </article-back>
</article>
```

**Markup predicates:**

- **`RQ-DOC-M1`** — the document is wrapped in `<article>`; front-matter
  (the title block, `<title-block>`) is inside `<article-front>`, body content inside `<article-body>`,
  back-matter (`<note-list>`, `<bibliography>`, `<config>`) inside
  `<article-back>`. Empty regions are suppressed (a document with no
  back-matter has no `<article-back>`).
- **`RQ-DOC-M2`** — the title block, `<title-block>` in the front, carries
  `data-document-type="article"`; the document title is an `<article-title>` and the
  subtitle an `<article-subtitle>`, both inside it. The shorthand's `<meta>` is written
  so on the page: HTML's own `<meta>` holds nothing, and a browser reading the page
  would move the title out of it (#878).
- **`RQ-DOC-M3`** — sections render as `<section>` / `<sub-section>` /
  `<sub-sub-section>` (by depth), each with its title as a first-child
  `<section-title>` / `<sub-section-title>` / `<sub-sub-section-title>`.
- **`RQ-DOC-M4`** (#397, heading semantics) — each outline title element's
  inline content is wrapped in the native heading of its derived level:
  `<section-title><h2>…</h2></section-title>`. The heading is a
  DERIVED-DISPLAY artifact (same category as `<section-number>`, which rides
  INSIDE the wrap so the number is part of the accessible heading name): the
  level is computed from container nesting — one plus the count of outline
  containers (`section` family, `book-part`) enclosing the title — never
  authored and never archival; the eHTML element stays the outer, canonical
  element. The outline set: `article-title` and `book-title` (level 1, the
  anchors), `book-part-title` (its book-part nesting depth + 1),
  `section-title` / `sub-section-title` / `sub-sub-section-title` (their
  section nesting depth + 1, counting any enclosing book-part). Subtitles
  (`article-subtitle`, `book-subtitle`, `book-part-subtitle`) render with
  their title's heading group and carry NO heading level of their own;
  captions, theorem-family heads, and list/label heads are not headings. The
  generated bibliography heading already renders as a native `<h2>` and
  needs no wrap. A derived level past 6 emits `<h6 aria-level="N">` (ARIA
  overriding native where native runs out). The wrap is gated by the
  `heading-tags` config kwarg, DEFAULT ON — emitting native heading
  semantics is the conforming default; `heading-tags=false` is a deliberate
  host-level opt-out (for hosts that materialize heading semantics
  themselves) and suppresses the wrap entirely, restoring the bare-element
  rendering.
- **`RQ-DOC-M5`** (#643, a heading's address) — a section or book part outside
  every box carries an `id`: the author's, or the address computed from its words
  (`notes/specs/toc-and-numbering.md`, "A heading's address"). Its title element
  ends with the sign, `<a class="enscribe-heading-link" href="#…" aria-label="Link
  to this heading: …"></a>`: empty, and beside the native heading, not in it, so
  the heading's text and accessible name are its words alone. Both are
  DERIVED-DISPLAY artifacts, like the level and the number. Gated by
  `heading-links`, DEFAULT ON; off leaves no sign, and an `id` only where the
  author wrote one or a list on the page links to it.

**Stylesheet predicates:**

- **`RQ-DOC-S1`** — `article-front` carries a bottom separation rule
  (`border-bottom`) and `article-back` a top separation rule (`border-top`), so
  the three regions are visually demarcated. The front's rule stands only under a
  head that shows something (`RQ-DOC-S8`).
- **`RQ-DOC-S2`** — `article-title` renders `display: block`, sans-serif, at the
  largest heading size (`--enscribe-h1-size`), `font-weight: 700`; `article-subtitle`
  renders block, sans, at `--enscribe-h2-size`, lighter weight, in the secondary
  text colour.
- **`RQ-DOC-S3`** — section titles render `display: block`, sans, `font-weight:
  700`, at descending sizes (`section-title` = `--enscribe-h2-size`,
  `sub-section-title` = `--enscribe-h3-size`, `sub-sub-section-title` =
  `--enscribe-h4-size`), forming a visible hierarchy.
- **`RQ-DOC-S4`** — `<title-block>` is `display: contents`, so its children flow
  as direct descendants of `<article-front>` for layout.
- **`RQ-DOC-S5`** (#397) — `default.css` neutralizes browser heading defaults
  inside the outline title elements so the RQ-DOC-M4 wrap is visually inert:
  a rule selecting the native headings as children of the title elements
  (`section-title > h2` and family) carries `font: inherit` and `margin: 0`,
  so the title elements' own rules (RQ-DOC-S2/S3) remain the single visual
  source and the wrapped rendering is pixel-identical to the unwrapped one.
- **`RQ-DOC-S6`** (#703) — **nothing in the reading column is drawn outside
  it.** A block wider than the column — a display equation (`RQ-MATH-S1`), a
  code block, a table (`RQ-FRM-S3`) — scrolls sideways inside its own box
  (`overflow-x: auto`, with `overflow-y: hidden` so the box never gains a
  vertical scrollbar, #217), and nothing of it is drawn past the column's edge:
  a rail beside the column, the page margin and the window's edge never have the
  column's content under or beyond them. That is why a contents rail has no
  background of its own (`RQ-TOC`): nothing passes under it, and a background
  would only hide whatever else leaked out. Margin notes are not the column's
  content: they are placed in a gutter beside it by design
  (`notes/specs/sidenotes.md`). A box that scrolls takes no keyboard mechanism
  of its own: a keyboard reader reaches and scrolls it as the browser provides
  for any box that scrolls.
- **`RQ-DOC-S7`** (#643) — the sign of RQ-DOC-M5 is drawn by the stylesheet, as a
  `#` after the heading's last word, on that word's line, in the secondary text
  colour, at least 24 by 24 pixels large. The title keeps a strip free at the end
  of its lines for it, as wide as the sign, so showing it moves no word and it
  stays in the column (RQ-DOC-S6); a title without a sign has no strip. It is
  transparent until the pointer is on the title or the sign has the keyboard's
  focus; where nothing hovers (`@media (hover: none)`) it always shows; in print
  neither the sign nor its strip is there.
- **`RQ-DOC-S8`** (#829, a head that shows nothing) — a page's head that shows
  nothing draws no line and takes no room. The rule under `article-front` (and
  under `book-front`, `RQ-BOOK`) parts the head from the body; with nothing seen
  above it, it would stand above nothing. A head shows nothing when it holds no
  element other than its `<title-block>` that the eye sees: no title, subtitle or author,
  or only fields hidden from the eye (`.visually-hidden`, `RQ-DOC-S9`). Such a head
  has no `border-bottom`, no `padding-bottom` and no `margin-bottom`; it is not
  `display: none`, so what it holds stays in the page's outline and its
  accessibility tree. The rule is the stylesheet's, for every page; the fields
  stand inside the `<title-block>`, which a browser keeps as the engine writes it.
- **`RQ-DOC-S9`** (#829, words hidden from the eye) — `default.css` offers the
  class `visually-hidden`, which hides an element from the eye and from nothing
  else: it takes no room and draws nothing (a one-pixel box that clips what it
  holds), yet it stays in the page's text, its outline and its accessibility tree,
  so a screen reader reads it. `display: none` or `visibility: hidden` would hide
  it from those too. **A page whose title shows as a picture** keeps its title in
  words and hides them from the eye, and shows the picture as decoration:

  ```
  <meta>
    <title .visually-hidden | Enscribe>
  </meta>

  <fig -numbered src=enscribe-wordmark.svg alt="" />
  ```

  The title keeps its native heading (`RQ-DOC-M4`), so the page's outline and a
  screen reader name the page by it, and the browser's tab takes it as for any
  page (on a website's home page the tab shows the site's name, `website.md`). The
  picture's empty description is HTML's mark of decoration, so a screen reader
  says the name once, from the title. With nothing else in the head, it draws no
  line (`RQ-DOC-S8`). The class is the stylesheet's and the document carries it as
  written: an export to another format keeps the title, in words.

**Out of spec.** Render-mode lowering of titles to `<h1>`/`<h2>` (§0.2);
visual treatment keyed on `data-sec-type` (theme territory); depth-4+ headings
(`<h4>`/`<h5>`/`<h6>` pass-through), which carry no enscribe-specific
rendering.

---

## 4. Author and meta blocks — `RQ-META`

**What it is.** `<meta>` is the descriptive-metadata container. It holds the
title/subtitle (promoted to `<article-title>`/`<article-subtitle>`, §3), one or
more `<author>` elements, and secondary fields (`affiliation`, `email`,
`orcid`, `date`, `keywords`, …).

**Intended rendering.** Authors render as a byline — a run of names below the
title block. On the page `<meta>` is written `<title-block>` (`RQ-DOC-M2`), and that
container itself is invisible (it only groups).

**Markup predicates:**

- **`RQ-META-M1`** — each author renders as an `<author>` element; multiple
  authors are sibling `<author>` elements inside the `<title-block>`.
- **`RQ-META-M2`** — a per-author `+corresponding` flag normalises to a bare
  boolean `corresponding` attribute on the `<author>` element
  (`<author corresponding>`), the idiomatic HTML boolean-attribute form.

**Stylesheet predicates:**

- **`RQ-META-S1`** — `<author>` renders `display: inline`, sans, in the
  secondary text colour; consecutive authors are separated by a comma-space via
  `author + author::before { content: ", " }`, producing a comma-separated
  byline.

**Out of spec — deferred presentation.** The pipeline emits the secondary meta
fields (`affiliation`, `email`, `orcid`, `date`, `publication-date`, `doi`,
`license`, `keywords`, `subject`, `version`, `editor`) as their eHTML
elements, but the default theme provides **no dedicated rule** for them and no
link behaviour (an `<email>` is not rendered as a `mailto:` anchor; a `<doi>` or
`<orcid>` is not rendered as a hyperlink). Under `title-block { display: contents }`
they flow inline alongside the byline. Dedicated presentation of these fields —
a structured author block with affiliations, linked identifiers — is theme and
future work. This boundary is deliberate: it is named here so a fixture that
includes a realistic author block does not silently imply these fields are
styled.

### 4.3 No-output apparatus

**`RQ-META-M3`** — `<meta>`, `<config>`, and `<data>`/`<library>` produce no
rendered body output. `<meta>`, written `<title-block>` on the page, is `display: contents`
(its styled children show; the container does not); `<config>`, `<data>`, and `<library>` are suppressed by
the handler (render to `null`).

---

## 5. Reserved

*(Section number reserved to keep §6 = block prose, §7 = inline prose aligned
with the coverage map; no content.)*

---

## 6. Block prose — `RQ-BLK`

**What it is.** Paragraph-level prose: paragraphs, block quotations, lists,
thematic breaks.

**Markup predicates:**

- **`RQ-BLK-M1`** — paragraphs render `<p>`; block quotations `<blockquote>`
  (the `<quote>` shorthand expands to it); ordered/unordered lists
  `<ol>`/`<ul>` with `<li>` children; thematic breaks `<hr>`. `data-*`
  attributes (`data-list-type`, `data-blockquote-type`, `data-hr-type`) are
  preserved.

**Stylesheet predicates:**

- **`RQ-BLK-S1`** — `blockquote` renders visually distinct from body prose: a
  left border (`border-left`), italic body, secondary text colour, and
  horizontal inset.
- **`RQ-BLK-S2`** — paragraphs carry inter-paragraph spacing (`margin-bottom`);
  lists carry left indentation (`padding-left`).

### 6.2 Generic-implicit block elements

**`RQ-BLK-M2`** — `details`, `summary`, `dl`, `dt`, `dd` pass through
as the same HTML-native tags, with `data-*` attributes preserved. They render
via browser defaults; the spec verifies pass-through, not appearance. (`aside`
is **no longer** generic-implicit: it gained the frameable surface in #31 and is
a specified boxed-prose frameable — see §8.)

### 6.3 Out of spec — deferred presentation

List-marker variants keyed on `ol[data-list-type]` and dedicated styling for
`glossary`/`glossary-entry`/`abstract` sectioning are theme territory: the
markup carries the attributes/classes for a theme to target, and the default
theme does not target them. (Callout styling keyed on `aside[data-aside-type]`
is **no longer** deferred — the default theme now ships per-type callout styling
for the admonition types; see §8, `RQ-FRM-S7`.)

---

## 7. Inline prose — `RQ-INL`

**Markup predicates:**

- **`RQ-INL-M1`** — emphasis renders `<em>`, strong importance `<strong>`. The
  HTML-native inline set passes through unchanged.

**Stylesheet predicates:**

- **`RQ-INL-S1`** — `strong` renders `font-weight: 700`; `em` renders
  `font-style: italic`.
- **`RQ-INL-S2`** (#703) — inline `code` is a shade smaller than the words
  around it, wherever it stands: its size, `--enscribe-text-code`, is `0.95em`
  of its surroundings — in running text, a table cell, a heading, a caption
  alike — never one size fixed to the page. (Code in a code block keeps the code
  block's own size.)
- **`RQ-INL-S3`** (#705) — inline `code` too long for a line of its own
  starts a new line and breaks where it reaches the edge of the column
  (`overflow-wrap: break-word`). So a long path or address in a sentence does
  not run past the edge on a phone, where it is cut off or makes the page scroll
  sideways. The rule adds a break only where nothing else lets the line break:
  code that fits on a line of its own is not broken by it, and a line still
  breaks where a browser already breaks it, such as after a hyphen. It breaks
  no code in a table's cells: `break-word`, unlike `anywhere`, leaves a box's
  narrowest width as it is, so a table too wide for the column scrolls inside
  its own box (`RQ-FRM-S3`), as before. Code in a table's caption or title
  breaks as in a sentence, since a caption is as wide as the column. And since
  the rule leaves a box's narrowest width as it is, code in a box that takes its
  contents' width (a flex item, such as the link to the next chapter) keeps its
  width. (Code in a code block keeps
  its lines, and its box scrolls.)

### 7.2 Generic-implicit inline elements

**`RQ-INL-M2`** — `b`, `i`, `u`, `s`, `sub`, `sup`, `q`, `abbr`, `kbd`,
`var`, `samp`, `output`, and inline `code` pass through as HTML-native tags. The
browser default rendering is correct for these (italic `<var>`, monospace
`<kbd>`/`<samp>`, quotation marks for `<q>`); `data-*` attributes are preserved.
`code` additionally receives dedicated monospace/background styling (§ shared
with code blocks).

### 7.3 Out of spec — deferred presentation

`<term>` is intended to render with emphasis (the vocabulary notes it "typically
italicizes"), but the default theme provides no `term` rule; it renders inline
unstyled. Dedicated `term` styling is a candidate theme rule.

---

## 8. Frameables — `RQ-FRM`

**What it is.** The frameable family interrupts the text flow and may carry an
optional title (rendered above), an optional caption (rendered below), an
optional outline box, and a number folded into the caption (`Figure N.`,
`Table N.`). Members: `fig` (→ `<figure>`), `table`/`csv`/`tsv` (→ `<table>`),
`svg` (→ `<svg>`), `frame` (→ `<figure>`, the shared frameable wrapper), `aside`
(→ `<aside>`, the boxed-prose member with its own `Box` counter and callout
styling), and the external DSLs (§9, which share the figure counter).

**Expected markup (figure):**

```html
<figure>
  <img src="…" alt="…">
  <figcaption><figure-label>Figure 3.</figure-label> caption text</figcaption>
</figure>
```

**Expected markup (table):**

```html
<table>
  <caption><table-label>Table 2.</table-label> caption text</caption>
  <thead><tr><th>…</th></tr></thead>
  <tbody><tr><td>…</td></tr></tbody>
</table>
```

**Markup predicates:**

- **`RQ-FRM-M1`** — a figure renders `<figure>` wrapping an optional
  `<img src alt>` (when `src` is given) and a `<figcaption>`. When numbered, the
  caption begins with `<figure-label>Figure N.</figure-label>` followed by
  a space, then the caption text. A `name`/title adds a separate
  `<figcaption class="title">` above the body.
- **`RQ-FRM-M2`** — a table renders `<table>` with a `<caption>`; when numbered
  the caption begins `<table-label>Table N.</table-label>`. Headers render
  `<thead><tr><th>`, body rows `<tbody><tr><td>`. A `csv`/`tsv` block renders a
  real `<table>` — the `<csv>`/`<tsv>` element does not appear in output.
- **`RQ-FRM-M3`** — an `svg` renders an inline HTML-native `<svg>` with source
  preserved. Bare (no caption/title/number) it emits the `<svg>` alone; when
  captioned/numbered the `<svg>` is wrapped in a `<figure>` whose `<figcaption>`
  carries the `figure-label` (`<figcaption>` is not a valid child of `<svg>`, so
  the caption rides on the wrapper).
- **`RQ-FRM-M4`** — a `frame` renders `<figure class="frameable-border">` — a
  bordered callout reusing the shared frameable `<figure>` wrapper, not the
  deprecated HTML `<frame>` frameset element. A title renders as a leading
  `<figcaption class="title">`; a caption renders `<figcaption>`.
- **`RQ-FRM-M5`** — the `+border` flag adds the `frameable-border` class to the
  frameable's wrapper element; figures and tables share one figure/table counter
  respectively with the DSLs and `svg`.
- **`RQ-FRM-M6`** (title/caption ordering) — when present, the **title** is the
  **first child** of the wrapper (rendered above the body) and carries the class
  `title`: `<figcaption class="title">` (figure family), `<caption class="title">`
  (table family), or `<p class="title">` (boxed prose / `aside`). The **caption**
  is the **last child** (after the body) for the figure and boxed-prose families;
  for `<table>` the `<caption>` is emitted as the table's first child (HTML
  requires `<caption>` to precede the rows), and its place there keeps it
  visually at the top. The bottom caption is a bare `<figcaption>` / `<caption>`
  for the figure/table families, and a `<p class="caption">` for boxed prose.
- **`RQ-FRM-M7`** (label-only caption) — when a frameable is numbered but has no
  caption text, the caption element renders the label span **alone** —
  `<figcaption><figure-label>Figure N.</figure-label></figcaption>` — never
  an empty or absent caption. When the frameable is neither numbered nor
  captioned, no caption element is emitted at all.
- **`RQ-FRM-M8`** (alt-text fallback) — for a figure with `src`, the `<img>`'s
  `alt` is filled from a fallback chain: the explicit `alt=` kwarg if given, else
  the caption's plain text, else the pipe/body content's plain text. (The
  `<img>` always carries an `alt` attribute.)
- **`RQ-FRM-M9`** (bare-vs-wrapped, generalized) — a frameable adds its wrapper
  only when it carries something to frame. **`fig` and `frame` always wrap** in
  `<figure>` (the figure / bordered box is the construct itself). **`table` /
  `csv` / `tsv` always render** as `<table>`. **`svg`, `mermaid`, `abc` wrap only
  when captioned, titled, or numbered** — bare, they emit the lone `<svg>` /
  pass-through contract. Whether one is numbered is the one rule of the counted
  kinds (`interpreter.md` §3.7): a bare `<svg>` / `<mermaid>` / `<abc>` with no
  label is not numbered, so it is the lone form; a label or `+numbered` numbers it
  (sharing the figure counter), and it frames. (`frame` always wraps regardless of
  its number, because its border/box — not a number — is the point.)
- **`RQ-FRM-M10`** (aside / boxed prose) — an `<aside>` keeps the semantic
  `<aside>` element (it is **not** wrapped in `<figure>`, since `<figcaption>` is
  invalid outside `<figure>`); its title renders `<p class="title">` (first
  child) and its caption `<p class="caption">` (last child), using the same
  `.title`/`.caption` hooks (`RQ-FRM-S5`/`S6`). `+border` (default **on** for
  `<aside>`) adds `frameable-border`. A numbered `<aside>` joins its **own** `Box`
  counter (`<box-label>Box N.</box-label>`), not the figure counter, numbered by
  the one rule (`interpreter.md` §3.7). The `type` kwarg is preserved as `data-aside-type`.
- **`RQ-FRM-M11`** (#832, a picture's width) — a `<fig>` with a picture (`src`) and a
  `width` keeps `data-width` on its `<figure>` (the document's word, as before), and its
  `<img>` carries the width as one custom property,
  `style="--enscribe-picture-width: 50%"`, which `RQ-FRM-S9` applies. The value is read
  first, by one statement that the export to Pandoc asks too: a share (`50%`), a length
  in `cm`, `mm`, `in`, `pt`, `pc`, `px` or `em` (`5cm`, `2in`, `300px`, `12em`), or a
  bare number (pixels, as HTML's own `width` and Pandoc read it, written `300px`). These
  are the widths a page and every file Pandoc writes both carry: Pandoc 3.10 drops the
  other CSS lengths (`rem`, `ex`, `ch`, `vw`, `q`). The width is written with its
  leading zero and its unit in small letters (`.5CM` is `0.5cm`), as Pandoc reads it,
  on the page and in an export. A width of zero is none: it would hide the picture.
  Anything else is not a width: the run says so once, naming it, and the picture keeps
  its own size (no property, and an export writes none). A `<fig>` with a `width` or an
  `align` and no picture (a figure holding a diagram or a table) gets no property, and
  the run says, first and whatever the width says, that the width sizes a picture (the
  align places one) and that this figure has none. Beside `align=full-width`, which is
  the column's width, a width is not used, and the run says so.

**Stylesheet predicates:**

- **`RQ-FRM-S1`** — every exhibit's label (each element frameable.js `EXHIBIT_LABELS`
  names) renders `font-weight: 700`, with a small space after (the number/label is
  prominent within the caption), by one rule whose selector is made from the code's
  words (`frameable.md`, "Every exhibit's label has one look").
- **`RQ-FRM-S2`** — `figure` and `aside` render `display: block` with one vertical
  margin, in one rule: a figure, a `<frame>` and a `<minipage>` (which lower to
  `<figure>`) and the boxed prose of an `<aside>` (`RQ-FRM-M10`) are set off by
  the same space from the blocks before and after them (#916). A figure's text
  content (prose, lists, code, tables — common in a `<frame>` / `<minipage>`)
  flows **left-aligned** like ordinary HTML — the lean-on-conventions default
  (none of HTML / markdown / Quarto / LaTeX / bookdown centre lists / code / prose
  / tables; #274). Only the figure MEDIA is centred — `figure img` and a figure's
  direct-child `figure > svg` centre via `margin: 0 auto` (the academic convention
  for a figure's image); display equations centre via KaTeX's own
  `.katex-display`, independent of the `figure` rule. `figcaption` and `caption`
  render at small size, secondary colour, left-aligned (caption text reads as
  caption, not body).
- **`RQ-FRM-S3`** (#703) — **a table is its own box** (`display: block`), and
  keeps to the reading column (`RQ-DOC-S6`). A table no wider than the column is
  as wide as its contents, as in LaTeX, Pandoc and GitHub, not stretched across
  the column. A table whose contents are wider than the column scrolls sideways
  inside its box (`overflow-x: auto`, `overflow-y: hidden`); code in a cell never
  breaks in the middle of a word to make it fit. Its title and caption
  (`RQ-FRM-M6`) are blocks of the box, as wide as the column, so they read whole
  above the rows without scrolling. Inside the box the rows still lay out as a
  table, and assistive technology still meets a table, with its rows, header
  cells and cells. On a narrow screen (at most 480px wide) a table's text is one
  step smaller (`--enscribe-text-xs`). `th`/`td` are bordered
  (`border-collapse`); `th` is header-styled (subtle background, sans, accent
  colour); `thead th` carries a heavier bottom border.
- **`RQ-FRM-S4`** — the `frameable-border` class renders a visible outline box
  around the frameable (a `border` on `.frameable-border`), setting the bordered
  callout off from the body text around it.
- **`RQ-FRM-S5`** — `.title` (the shared title hook for `<figcaption class="title">`
  / `<caption class="title">` / `<p class="title">`) renders **visually distinct
  from the bottom caption**: `font-weight: 700`, body-size (`--enscribe-text-base`),
  primary text colour, with bottom margin separating it from the body. Without
  this the title would inherit the small/secondary caption look (`RQ-FRM-S2`) and
  be indistinguishable from the caption — so the spec's "title top, caption
  bottom, visually distinct" promise depends on this `S` predicate.
- **`RQ-FRM-S6`** — `.caption` (the boxed-prose bottom caption, `<p class="caption">`)
  renders at the same small size and secondary colour as `figcaption`/`caption`,
  so the `aside`-family caption reads as a caption rather than as body prose.
- **`RQ-FRM-S7`** (callouts) — the default theme styles the admonition `aside`
  types: `aside[data-aside-type="note"|"info"|"tip"|"warning"|"caution"]` each
  render a per-type accent (a `border-left-color` from an `--enscribe-callout-*`
  custom property), a light background tint, and a type icon via `::before`
  (CSS-only — no markup is injected). The generic `sidebar` / `callout` types
  receive no admonition styling (the plain box only). Each variant is signalled
  by three cues — accent, icon, and the title — so colour is never the sole
  distinguisher.
- **`RQ-FRM-S8`** (#829, a one-colour mark) — a picture marked `logo` is a
  one-colour mark: drawn in one dark colour on a clear ground, as a logo usually
  is. The class goes on the element that shows the picture: `<fig .logo src=… />`
  (the class lands on the `<figure>`), or a website's `<meta>` for the site's icon
  in its top bar (`master-document.md`, the website's chrome). On a dark page the
  stylesheet draws it light (`:is(figure.logo, .enscribe-site-brand.logo) img { filter:
  invert(1) }`: those two and no other; a `.logo` elsewhere, on a box of pictures say,
  turns nothing), keyed to the same
  switch as the dark palette: the root's `data-theme-variant="dark"`, or the
  reader's dark setting (`prefers-color-scheme: dark`) when the root does not say
  `data-theme-variant="light"`. Those are the two scopes of the generated dark
  blocks; a filter is not a colour token, so the dark generator does not carry it,
  and the rule restates the two scopes as `hover-preview.css` does. One colour
  inverted is one colour, so a mark drawn so comes out exact; a picture in several
  colours is not marked, since its colours would be inverted too. Unmarked
  pictures are drawn as they are, in light and in dark.
- **`RQ-FRM-S9`** (#832, a picture's width and place) — what an author expects:
  `width=50%` gives a picture half the width of the column. The width is CSS's own
  share of the box the figure stands in, which is the reading column. The picture takes it, not its
  caption, which keeps the column's width, as in LaTeX (`\includegraphics[width=…]`)
  and Quarto (`{width=50%}`). `figure[data-width] > img` takes
  `width: var(--enscribe-picture-width, auto)`, so a width the handler did not write
  leaves the picture its own size. `max-width: 100%` stays, so a length is never wider
  than the column and a phone's narrower column shrinks a share with it; nothing is
  drawn outside the column (`RQ-DOC-S6`). `align` places the picture in the column,
  with no text flowing beside it (that is wrapping, LaTeX's `wrapfigure`, which is not
  built; Quarto's `fig-align` is the same placing): none or `center`, centred, as
  before (`margin: 0 auto`); `left` at the column's left edge; `right` at its right
  edge; `full-width` as wide as the column, the same as `width=100%`, whatever `width`
  says (`figure[data-align="full-width"] > img` comes after the width's rule).

**Out of spec.** Raw-mode and parse-error table classes (`table-parse-error`) are
error affordances, not part of the well-rendered contract.

---

## 9. External DSLs — `RQ-DSL`

**What it is.** `<mermaid>` and `<abc>` are *external* DSLs (`DESIGN.md`,
included-vs-external distinction): enscribe never parses the DSL's semantics
into the core. The handler always emits the pass-through **markup contract** — a
wrapper preserving the source verbatim, carrying `class` and
`data-enscribe-dsl`. How that contract reaches a rendered diagram or notation is
a per-DSL **mode** the publisher selects (`DESIGN.md`, registry-based
external-DSL modes); the default is **skip**:

- **skip** (default) — emit only the contract; the publisher wires rendering.
- **live** — also emit the external library (inlined, or `<script src>` to the
  pinned CDN) plus an init call, so the browser renders the contract markup at
  view time.
- **static** (abc only) — invoke the external library at build time and inline
  the resulting SVG; no client library is shipped.

**Runtime-injection posture (who picks which mode).** The `skip` *library* default
is for embedding — a host page that wires its own runtime. But a **standalone,
user-facing** document must render on its own, so the user-facing paths opt into a
live mode, matching the CDN-default / embed posture the math CSS already uses
(`cssMode = embedResources ? 'inline' : 'link'`): **`embedResources` → the bundle
is inlined (`live-inline`, self-contained); external → a `<script src>` to the
pinned CDN (`live-link`, lean).** Concretely: the `enscribe render` CLI defaults
`dslMode` to `embed ? 'live-inline' : 'live-link'` (the CLI is self-contained by
default, so a diagram ships rendered); the docs-site builds `live-link`; the
**static website** (`enscribe build` of a `<meta type=website>` master) loads a
DSL's runtime from its pinned CDN only on the pages that hold one of its diagrams,
once, at the end of the page's body — the page shell adds it, and the per-page
fragments stay at the `skip` default, since the `<pre data-enscribe-dsl>` contract
they carry is mode-independent and a per-fragment runtime would be stripped from a
book chapter (the body the shell hosts is sliced out below the asset prepend) or
duplicated in an article (#298). A page's words never wait for a diagram library: a
page with no diagram does not fetch one, and a page with one shows its words first,
the diagram as its source until the library has come (#717); and the fixture
generator renders DSL fixtures `live-link` so the committed `.html` matches what
users get. This is the same render-JS injection story as scroll-spy (#20) —
the difference is only first-party-inline (scroll-spy) vs the third-party DSL
*runtime* shipped here, CDN-linked by default. **Math needs no runtime**: formulas
are pre-rendered to KaTeX HTML at build time; only the KaTeX CSS is injected (same
embed/CDN switch), so math renders wherever the CSS is present. JATS is unaffected
— no runtime or CDN enters the archival channel.

Predicate IDs are **mode-aware**: `RQ-DSL-<MODE>-<KIND><N>`, MODE ∈ {`SKIP`,
`LIVE`, `STATIC`}, KIND ∈ {`M` markup, `S` stylesheet, `O` observable}. The
mode-independent contract predicates keep the bare `RQ-DSL-M<N>` form. The
inline-vs-CDN split inside live mode is one observable contract (library present
+ init + markup preserved; only the asset *source* differs), so it lives inside
the `RQ-DSL-LIVE-*` prose rather than in a separate MODE token.

**Expected markup (the contract, mode-independent):**

```html
<pre class="mermaid" data-enscribe-dsl="mermaid">graph LR
  A --> B</pre>

<pre class="abc" data-enscribe-dsl="abc">X:1
T:Tune
…</pre>
```

**Contract predicates (mode-independent):**

- **`RQ-DSL-M1`** — a `mermaid` block renders `<pre class="mermaid"
  data-enscribe-dsl="mermaid">` with the Mermaid source preserved verbatim as
  text content.
- **`RQ-DSL-M2`** — an `abc` block renders `<pre class="abc"
  data-enscribe-dsl="abc">` with the ABC source preserved verbatim. The wrapper
  is `<pre>` (matching Mermaid): the HTML formatter leaves `<pre>` content
  untouched, so the line-oriented ABC source survives serialization without
  reflow or indentation.
- **`RQ-DSL-M3`** — both share the figure counter; when captioned/numbered, the
  diagram stands in a `<figure>` whose `<figcaption>` carries the `figure-label`
  (`Figure N.`) (#894).

**Skip-mode predicate (the default):**

- **`RQ-DSL-SKIP-M1`** — in skip mode the rendered HTML is the contract markup
  only: no library asset nodes, no init call, no inline SVG.

**Live-mode predicates:**

- **`RQ-DSL-LIVE-M1`** — a present DSL conditionally gets its library — an inline
  `<script>` carrying the bundled source, **or** a `<script src>` to the pinned
  CDN — plus an init call. An absent DSL gets nothing; a mermaid-only document
  gets only mermaid assets (assets are gated on DSL presence).
- **`RQ-DSL-LIVE-M2`** — the contract markup (per `RQ-DSL-M1`/`M2`) is preserved
  unchanged alongside the emitted assets.
- **`RQ-DSL-LIVE-O1`** *(observable, visual-only)* — opened in a browser with
  library access, the sources render to SVG (diagram, notation).

**Static-mode predicates (abc only):**

Static mode is **realized for `abc`**: abc renders headlessly at build time
(abcjs under a jsdom shim — synchronous, so it runs inside the synchronous
compiler), so the view-time page needs no abcjs bundle. mermaid is permanently
live-only (its only browserless render path needs a headless browser);
requesting `static` for mermaid raises the fail-explicitly build error below.

- **`RQ-DSL-STATIC-M1`** — in abc-static mode each `abc` contract element is
  **replaced** (not wrapped) by an inline `<svg class="enscribe-abc-rendered">`
  of the rendered notation: no `<pre class="abc">` / `data-enscribe-dsl="abc"`
  wrapper survives, and no client-side abcjs library or init `<script>` is
  emitted (the render already happened at build time).
- **`RQ-DSL-STATIC-M2`** — an `id` on the `abc` element is carried onto the
  rendered `<svg>` (so cross-references to the block still resolve); an anonymous
  block's `<svg>` carries no id.
- **`RQ-DSL-STATIC-O1`** *(observable, visual-only)* — opened in a browser,
  including offline with JavaScript disabled, the `<svg>` shows the rendered
  notation (it is in the markup, not produced by a script at view time).
- **No `RQ-DSL-STATIC-*` predicate exists for `mermaid`** — mermaid is live-only
  (its only browserless render path needs a headless browser). Asking for static
  mermaid is a **build error**, not a silent skip: the interpreter throws when a
  `static` mode is requested for a DSL with no static renderer, and only when
  that DSL is actually present in the document (the fail-explicitly guard).

**Stylesheet predicates:**

- **`RQ-DSL-S1`** — the `<pre>` carrying Mermaid source is styled as a code
  block (so an un-rendered diagram degrades to readable source, not invisible
  text) — graceful degradation in skip mode and in live mode before the library
  runs. No dedicated rule for `.abc`/`.mermaid` *rendered* output is required of
  the default theme.

**Source disclosure (`show-source`, #19) — opt-in, off by default:**

Orthogonal to the render mode. The document-level `<config show-source=true>`
switch reveals the authored source behind a rendered DSL block in a native
`<details>` disclosure, so a reader can see the Mermaid / ABC the author wrote.
No JavaScript — `<details>` is a native HTML control. The switch is read in
`compileToHtml` from the document config and threaded to the diagram engine
handlers via the tag-handler opts; the **mdast tree is never stamped**, so the
JATS export (a separate tree consumer) is byte-identical whether the switch is
on or off — the disclosure is a presentational HTML affordance only.

- **`RQ-DSL-SOURCE-M1`** — with `show-source` on, each rendered-from-DSL block
  (`mermaid`, `abc`) emits, as the **final sibling** of its figure block (after
  the contract markup and any caption), a `<details class="enscribe-source">`
  whose `<summary>` reads "See source" and whose `<pre>` holds the verbatim
  authored source. That disclosure `<pre>` is **plain** — no `mermaid` / `abc`
  class, no `data-enscribe-dsl` — so the live scanner and the static renderer
  never touch it; it preserves the source in every render mode. Default off →
  byte-identical contract markup (no `<details>`).
- The control's *look* is a theme concern — the `enscribe-source` class is the
  styling hook. Document says *what* (source is available); theme says *how* (it
  can be styled to look like a button), the same split as the border looks (#58)
  and section numbers (#57).
- **`RQ-DSL-SOURCE-S1`** (#103) — the default theme styles the disclosure so it
  reads as an intentional control: the `<summary>` is a small, button-like label
  (uppercase, muted, bordered, rounded — the same palette as the ToC summary and
  the frameable box / `<pre>`, no new tokens), and the inner `<pre>` keeps the
  base code-block look. Styling only; the markup is unchanged, so this is a pure
  embedded-`<style>` diff in the HTML fixtures (markup + JATS byte-identical).

**Out of spec.** Rendered diagram/notation fidelity — that is the external
library's job, not enscribe's. Skip (the default) emits only the contract; live
and static are opt-in and emit assets / inline SVG per the `RQ-DSL-LIVE-*` /
`RQ-DSL-STATIC-*` predicates above (`DESIGN.md`, registry-based external-DSL
modes). In skip mode a consumer wires Mermaid (scans `class="mermaid"`) and
abcjs (keys on `data-enscribe-dsl="abc"`) themselves.

---

## 10. Math — `RQ-MATH`

**What it is.** Math is KaTeX-rendered. Inline math (`<$ … $>` / bare `$x$`)
renders in inline mode; display math (`<$$ … $$>` / bare `$$x$$` / `<math>`,
with or without an environment word such as `<math align>`, and the
environment shorthands `<align>`, `<cases>`, `<matrix>`, `<eqnarray>`) renders
in display mode, as `<display-math>` (`format-words.md`, "The math
environments").

**Expected markup:**

```html
<inline-math><span class="katex">…</span></inline-math>

<display-math>
  <span class="katex-display">…</span>
  <equation-number>(7)</equation-number>   <!-- only when numbered -->
</display-math>
```

**Markup predicates:**

- **`RQ-MATH-M1`** — inline math renders `<inline-math>` wrapping KaTeX HTML
  (`<span class="katex">…`); it is never numbered.
- **`RQ-MATH-M2`** — display math renders `<display-math>` wrapping
  `<span class="katex-display">…`; when numbered, a sibling
  `<equation-number>(N)</equation-number>` is appended (parenthesised number,
  no period). Numbering is conditional on the document/element numbering config.
- **`RQ-MATH-M3`** — a display renders `<display-math>` whatever its
  environment word or authored form: `<math align>`, `<display-math gather>`, and
  the shorthands `<align>`, `<cases>`, `<matrix>`, `<eqnarray>` render no element
  of their own. The word changes only how the content is set.
- **`RQ-MATH-M4`** — rendered output contains KaTeX HTML (a `.katex` /
  `.katex-display` span), not raw TeX source. (`throwOnError: false` means even
  invalid TeX renders to a visible KaTeX error node, never raw source.)

**Stylesheet predicates:**

- **`RQ-MATH-S1`** — `display-math` renders `display: flex` with vertical
  margin; `display-math > .katex-display` grows to fill (`flex: 1`); `display-math
  > .equation-number` renders flush-right (does not grow), sans, small,
  secondary colour. An equation wider than the column scrolls sideways inside its
  own box: `display-math` and `display-math > .katex-display` carry
  `overflow-x: auto` with `overflow-y: hidden` (#217; `RQ-DOC-S6`).
- **`RQ-MATH-S2`** — `inline-math` renders `display: inline`.
- **`RQ-MATH-S3`** — no environment has a stylesheet rule of its own: every
  display, whatever its word, is presented by the `display-math` rules (S1),
  equation number flush-right included.

**Out of spec.** Equation cross-reference text is specified in §12. Numbering
the rows of an aligned display (one number per row, as LaTeX does) is not
specified (#541); a display renders as a single numbered or unnumbered block.

---

## 11. Theorem family — `RQ-THM`

**What it is.** The amsthm-style statement family: `theorem`, `lemma`,
`corollary`, `proposition` (one shared counter), `definition` and `example`
(each its own counter), `remark` and `proof` (each its own counter). Each is
numbered by the one rule of the counted kinds (`interpreter.md` §3.7), and each
renders as a labelled, set-off block.

**Intended rendering.** A theorem reads as a distinct block, set off from the
surrounding prose, opening with a prominent run-in label — `Theorem 1.`,
`Lemma 2 (Pythagoras).`, `Proof.` — followed by the statement body. This is the
conventional theorem-environment look from mathematical typesetting.

**Expected markup:**

```html
<theorem><theorem-label>Theorem 1.</theorem-label> statement body…</theorem>
<lemma><lemma-label>Lemma 2 (Pythagoras).</lemma-label> …</lemma>
<proof><proof-label>Proof.</proof-label> …</proof>
```

**Markup predicates:**

- **`RQ-THM-M1`** — each statement renders as its own element (`<theorem>`,
  `<lemma>`, `<corollary>`, `<proposition>`, `<definition>`, `<example>`,
  `<remark>`, `<proof>`), whose first child is its label element,
  `<{kind}-label>` (e.g. `<theorem-label>`, `<proof-label>`), followed by a
  space, then the body. The label is an element of its own, not a `<span>` with
  a class (`ehtml-naming.md`, "Theorem-family elements").
- **`RQ-THM-M2`** — the label text is `Kind N.` when numbered, `Kind N (Name).`
  when a `name` kwarg is present, and `Kind.` (or `Kind (Name).`) when unnumbered,
  for every kind alike: a statement prints its word, with its number when it has
  one (ruled 2026-12-17, #836). The propositional family shares one counter;
  `definition`/`example`/`remark`/`proof` each have their own.

**Stylesheet predicates:**

- **`RQ-THM-S1`** — each theorem-family element renders `display: block` with
  vertical margin, so the statement is set off from body prose rather than
  flowing inline.
- **`RQ-THM-S2`** — each statement's label (each element the statement handler's
  `STATEMENT_LABELS` names) renders with prominence (`font-weight: 700`), visually
  distinguishing the run-in label from the statement body, by one rule whose
  selector is made from the vocabulary's category of statements (`frameable.md`,
  "Every exhibit's label has one look").

**Out of spec.** Per-kind theming (coloured rules, background tints); the QED
mark beyond the literal symbol an author writes in the proof body; italicised
statement bodies (an amsthm convention the default theme may adopt but is not
required to).

---

## 12. Cross-references and citations — `RQ-XREF`

**What it is.** `<xref @id>` resolves to a clickable link to a numbered element;
`<cite @key>` resolves to a citation marker tied to the bibliography.

**Expected markup:**

```html
<a href="#fig:priority" class="xref">figure 3</a>
<a href="#eqn:bogus" class="xref-error">??xref: eqn:bogus??</a>
<cite class="cite" data-keys="Smith2020">(Smith 2020)</cite>
<cite class="cite-error" data-keys="bogus">??cite: bogus??</cite>
```

**Markup predicates:**

- **`RQ-XREF-M1`** — a resolved ref renders `<a href="#id" class="xref">TEXT</a>`.
  The `-link` flag renders `<xref>TEXT</xref>` instead (no anchor).
- **`RQ-XREF-M2`** — resolved ref text is `{prefix-word} {number}` for a known
  id prefix (`figure 3`, `equation 1`, `table 2`, `section 2.1`, `theorem 4`,
  `listing 1` for code), the bare number for an unknown prefix, and the id's
  label-tail for an unnumbered target. The prefix word is config-overridable per
  document (`xref-prefix-eqn=Eq.` yields `Eq. 3`). In a book the number is
  chapter-prefixed (§15). A ref with words of its own (`<xref @id | the first
  part>`) has those words as its text, their markup kept, whatever `format` says.
- **`RQ-XREF-M3`** — an unresolved ref renders
  `<a href="#id" class="xref-error">??xref: id??</a>` — visible in output, so
  authors see broken references immediately.
- **`RQ-XREF-M4`** — a resolved citation renders `<cite class="cite"
  data-keys="…">` wrapping the CSL-formatted marker; an unresolved citation
  renders `<cite class="cite-error" data-keys="…">??cite: key??</cite>`.

**Stylesheet predicates:**

- **`RQ-XREF-S1`** — `a.xref` renders as a link (link colour, no wavy underline);
  `a.xref-error` renders in the error colour with a wavy underline and
  `cursor: help`.
- **`RQ-XREF-S2`** — `cite.cite` renders `cursor: pointer` (signalling the
  hover-preview affordance); `cite.cite-error` renders in the error colour.

**Out of spec.** Sentence-position capitalisation of the cross-reference prefix word (the
resolver emits the configured word verbatim — "figure 3", not "Figure 3" at a
sentence start); per-`format`/`type` variation of the resolved text.

---

## 13. Footnotes — `RQ-NOTE`

**What it is.** `<note>` produces an in-text marker and a collected entry in a
note list. Notes are collected per *note-scope* — by section in an article, by
chapter in a book (configurable). A `<note>` authored inside an opted-in
data-table cell collects, numbers, and hoists identically to a body note: #105
moved the cell-parse pass *before* the notes pass (it ran after at #21, which left
footnotes-in-cells out of scope), and the notes pass descends the parsed-cell
arrays via the shared walkers — so the cell footnote's marker stays in the cell
and its definition hoists to the note list, like any other.

**Expected markup:**

```html
…text<sup id="noteref-1" data-note-id="note-1"><a href="#note-1">1</a></sup>…

<note-list class="endnotes">
  <ol>
    <li id="note-1"><p><sup>1</sup> note body
      <a href="#noteref-1" class="note-backref" aria-label="back to text">↩</a></p></li>
  </ol>
</note-list>
```

**Markup predicates:**

- **`RQ-NOTE-M1`** — an in-text note renders
  `<sup id="noteref-N" data-note-id="note-N"><a href="#note-N">N</a></sup>`.
- **`RQ-NOTE-M2`** — collected notes render a `<note-list>` containing an `<ol>`,
  placed in the back-matter region. The `note-list` class reflects placement:
  `endnotes` (default), `footnotes` (placement `foot`), or `notes` (mixed
  placements in one document).
- **`RQ-NOTE-M3`** — each note renders `<li id="note-N">` containing a `<sup>N</sup>`
  marker, the note body, and a backref `<a href="#noteref-N" class="note-backref"
  aria-label="back to text">↩</a>`, in one run (#816): the marker begins the body's first
  paragraph and the backref ends its last, as in a printed footnote, so a page read without its
  stylesheet, its copied text and a screen reader have them in one line with the words. A body
  that begins with something other than a paragraph (a list, code) has the marker before it; one
  that ends so has the backref after it. A body with no paragraph at all, a note written in a
  data table's cell, is one run already (#531). A `placement=side` note adds the
  `sidenote-fallback` class to its `<li>`; a note whose copy stands in the margin
  adds `in-margin` (#773).

**Stylesheet predicates:**

- **`RQ-NOTE-S1`** — `note-list` renders `display: block`, small/secondary, set
  off above by a top border; its "Notes" heading is supplied by
  `note-list::before { content: "Notes" }` (no heading element is emitted); its
  `<ol>` renders `list-style: none` (visible numbering comes from the `<sup>`);
  a note's marker stands in the margin of the list, every line of its words begins at one
  edge, and a second paragraph stands under the first (#816).
- **`RQ-NOTE-S2`** — `sup[data-note-id]` renders a small sans superscript in the
  link colour with `cursor: pointer`; `.note-backref` renders muted.

**Margin render (#33).** `note-position=margin` (the `notePosition` option or
`<config note-position=margin>`) is a display-only mode: each numbered note's
rendered body is copied into a `<sidenote>` after its in-text marker and floated
into a margin column (the document element is marked
`.enscribe-layout--margin`); the note tree, markers, numbering, and JATS are
unchanged, and the bottom `<note-list>` is retained as the below-breakpoint
fallback. Above the breakpoint an entry is hidden when its own copy stands in
the margin, and only then (`sidenotes.md`, "No note is hidden"). A per-note
`<note position=margin>` places a single note in the margin the same way,
independent of the document `note-position` default (#333). The margin CSS is
injected only when the margin is used, so default output is byte-identical.

**Out of spec.** True per-section placement of `foot` notes at the bottom of
each section (current behaviour aggregates into one back-matter list).

---

## 14. Bibliography — `RQ-BIB`

**What it is.** When a document resolves citations, a bibliography is rendered
into the back-matter region.

**Expected markup:**

```html
<bibliography>
  <h2>References</h2>
  <div class="csl-bib-body">
    <div id="ref-Smith2020" data-csl-entry-id="Smith2020" class="csl-entry">Smith, J. (2020)…</div>
  </div>
</bibliography>
```

**Markup predicates:**

- **`RQ-BIB-M1`** — the bibliography renders a `<bibliography>` element in the
  back-matter region (`<article-back>` for an article, `<book-back>` for a
  book), containing a heading and a `<div class="csl-bib-body">` of
  `<div class="csl-entry">` entries.
- **`RQ-BIB-M2`** — the bibliography heading **is** an emitted element —
  `<h2>References</h2>` (in contrast to the note-list heading, which is a CSS
  pseudo-element).
- **`RQ-BIB-M3`** — each entry div carries both `data-csl-entry-id="KEY"` and an
  injected `id="ref-KEY"` (the hover-preview lookup target).
- **`RQ-BIB-M4`** — when no citations resolve, no bibliography is emitted, and an
  author-placed `<bibliography>` tag is removed.

**Stylesheet predicates:**

- **`RQ-BIB-S1`** — `bibliography h2` renders sans, at `--enscribe-h3-size`,
  `font-weight: 700`; `.csl-bib-body` renders at small size; `.csl-entry`
  renders with a hanging indent and inter-entry spacing.

**Out of spec.** Per-chapter (chapter-scoped) bibliographies in books (the
per-chapter lists of a multi-file book are `master-document.md` §Citations; this
standard has no predicate for them yet); CSL-driven multi-key citation ordering
nuances.

---

## 15. Book documents — `RQ-BOOK`

**What it is.** A `<meta type=book>` document is wrapped into the eHTML book
skeleton, with book-parts (chapters, parts, appendices, …) routed into front /
body / back by type. Books differ from articles in four rendering-relevant ways:
chapter-title prominence, per-chapter counter resets, chapter-prefixed
cross-references, and edited-volume (per-chapter) authorship.

**Expected markup:**

```html
<book>
  <book-front>
    <title-block data-document-type="book"><book-title>…</book-title><author>…</author></title-block>
    <book-part book-part-type="preface"><title-block><book-part-title>…</book-part-title></title-block>…</book-part>
  </book-front>
  <book-body>
    <book-part book-part-type="chapter">
      <title-block><book-part-title>…</book-part-title><author>…</author></title-block>
      …chapter content…
    </book-part>
  </book-body>
  <book-back>
    <book-part book-part-type="appendix">…</book-part>
    <bibliography>…</bibliography>
  </book-back>
</book>
```

**Markup predicates:**

- **`RQ-BOOK-M1`** — a book renders `<book>` wrapping `<book-front>` /
  `<book-body>` / `<book-back>`; each division renders `<book-part
  book-part-type="…">`, routed by type (chapter/part/introduction/conclusion →
  body; preface/foreword/dedication → front; appendix/glossary/colophon/afterword → back).
- **`RQ-BOOK-M2`** — the book title renders `<book-title>`; each book-part's
  title renders `<book-part-title>` inside a synthesised per-part `<title-block>`.
- **`RQ-BOOK-M3`** (edited-volume authorship) — an `<author>` at the top of a
  book-part is absorbed into that book-part's synthesised `<title-block>`, distinct
  from the book-level author — so a chapter can carry its own author.
- **`RQ-BOOK-M4`** (scoped numbering) — with the book default
  `counter-reset-scope=chapter`, every counted kind (figures, tables, equations,
  statements, boxes, minipages) renumbers per chapter, and a resolved cross-reference renders chapter-prefixed:
  `figure 1.3` (chapter.figure) or `figure 1.2.3` (chapter.section.figure). The
  caption label on the target carries the *same* chapter-prefixed number as the
  cross-reference resolving to it — a caption reading `Figure 1.3.` is referred
  to as `figure 1.3`, never as a bare `Figure 3.` — so captions and references
  agree. This agreement is output-target-independent: it holds both in the HTML
  rendering (the caption/label and the `<a class="xref">` cross-reference both
  carry the chapter-prefixed number) and in the JATS export (the `<label>` on
  the `<fig>` / `<table-wrap>` / `<disp-formula>` / `<statement>` and the
  `<xref>` resolving to it both carry it). In no output target does a target's
  label show a bare `Figure 3.` while a reference to it shows `figure 1.3`.
- **`RQ-BOOK-M5`** (note scope) — with the book default `note-scope=chapter`,
  footnotes are collected per chapter rather than once for the whole document.
- **`RQ-BOOK-M6`** (bibliography) — a book gets a single document-wide
  bibliography at the end of `<book-back>`.
- **`RQ-BOOK-M7`** (reading interface) — a book rendered with a ToC (`toc` on) is
  a **one scrolling document with three-column chapter-navigation chrome**, NOT a
  paged one-chapter-at-a-time view. The chrome, all of it STATIC markup (so it is
  byte-identical static≡live; the highlighting/visibility is post-render
  enhancement): a LEFT chapter rail (`<nav class="enscribe-toc enscribe-chapter-rail">`)
  listing chapters only — in reading order, region-grouped (front / body / back),
  with the chapter number and title in SEPARATE spans (`enscribe-toc-num` /
  `enscribe-toc-title`, so "1 Introduction" is never glued "1Introduction"); static
  prev/next chapter links (`<nav class="enscribe-chapter-nav">`) at each chapter's
  foot, in reading order; and a RIGHT "on this page" rail
  (`<nav class="enscribe-onthispage">`) with one section group per chapter, each
  keyed `data-chapter` to its chapter id. Two post-render scripts drive it: the
  scroll-spy script (the SOLE left-rail highlighter — see §15.5) marks the active
  chapter, and the on-this-page script reveals the current chapter's section group
  and marks the active section. *Section placement (the slice's design decision):
  sections live in the RIGHT rail only, not nested under the left chapter rail —
  the clean split that keeps the chapter rail a flat chapter list.* The
  single-chapter PAGING view (`RQ-BOOK-M1`/`M2` supply its per-chapter boundaries)
  remains available as an explicit opt-in (`chapterNav: true`), not the default.
- **`RQ-BOOK-M8`** (separate-pages publish) — a book built with `enscribe build`
  publishes by default as one standalone HTML page per chapter at a deterministic
  per-chapter URL (the title slug — number-free, so a chapter URL is stable whether or not section
  numbering is on; an `index.html` lands the set). A chapter counts as untitled here when its title has
  no text once spacing is collapsed (an empty title, one of only a no-break space, or one holding only an
  image). An untitled chapter's URL is the slug of its
  authored id, or, with no id, of its book-part type (`chapter.html`, `chapter-2.html`,
  `appendix.html`, `preface.html`) — so an author who wants a stable address gives the chapter an id
  or a title. Titled chapters are named first, then untitled chapters with an id, then untitled
  chapters from their type, so a titled chapter's address never depends on its untitled siblings and
  an id names its chapter before a type can take that name. `index` is the cover's page and never a
  chapter's: a chapter whose name comes out as `index` (from a title, an id or a type) alone moves,
  last, to the next free name (`index-2.html` when that is free), so no other chapter's name moves.
  A chapter's and a section's address on its page is the one rule of `toc-and-numbering.md`, "A heading's
  address", on the separate pages and the single scroll alike. Each
  page carries the same `RQ-BOOK-M7` chrome, but the chapter rail links to each
  chapter's PAGE (the current chapter statically marked active) and the per-chapter
  prev/next links to the adjacent pages in the book's reading order, which begins with the cover
  (`book-navigation.md`, `page-navigation`; #960); the on-this-page rail stays
  in-page. A cross-CHAPTER reference resolves to the owning chapter's page + anchor
  (`counting-elephants.html#fig:transect`); an in-chapter reference stays an
  in-page anchor. The page's chapter content is the per-chapter render of `RQ-BOOK-M7`
  / the lazy engine (byte-identical to the single-page slice apart from this cross-
  page href rewrite), so single-page (`--single-page`) stays the reference render.
  Where the chapter rail is shown, each page also carries a return-to-cover masthead — the book title, linking to
  `index.html` — so the cover is reachable from every page (a round-trip destination,
  not a dead-end entry point); with the rail off, the first part's "previous" link leads to the cover. The front-matter parts stay ordinary rail items
  (a front-matter chapter is not the home). On the cover page itself the masthead is a
  self-link, marked the current page. The masthead is separate-pages-only chrome (a
  single-scroll book has no separate cover to return to), so the single-page render
  carries no masthead.

**Stylesheet predicates:**

- **`RQ-BOOK-S1`** — the book structural containers and titles render with
  book-appropriate prominence: `book-title` as the most prominent heading on the
  page (block, at least `--enscribe-h1-size`), `book-part-title` as a chapter-level
  heading (block, prominent, clearly above section-title scale), and
  `book-front`/`book-body`/`book-back` as block regions. *(Shipped in the default
  theme: `default.css` gives `book-front`/`book-body`/`book-back` block regions and
  block `book-title` / `book-part-title` styling.)*
- **`RQ-BOOK-S2`** (reading-interface chrome) — the default theme styles the book
  reading interface (`RQ-BOOK-M7`), book-gated on `.enscribe-layout--book` so an
  article ToC is untouched: on every page a desktop three-column grid (left margin |
  text | right margin), each list in its side's margin and a margin with no list
  empty at its width (`book-navigation.md`, "The columns"), the active chapter in
  the left rail a tinted block with a left accent (driven by the scroll-spy
  `.enscribe-toc-active` hook, from the `--enscribe-toc-active-bg` /
  `--enscribe-toc-active-accent` tokens), and the on-this-page rail showing only the
  current chapter's group once its script runs (all groups with JS off).

**Out of spec.** Render-mode lowering of `book-title`→`<h1>`,
`book-part`→`<section class="chapter">` (§0.2); running heads, page numbers,
and other print-book apparatus (no print stylesheet); in-rail search. *(Per-chapter
URLs + cross-page references — once the inverse of the one-scroll model — are now in
spec for the static separate-pages publish, `RQ-BOOK-M8`; the one-scroll reading
interface, `RQ-BOOK-M7`, is the single-page projection of the same book.)*

---

## 15.5 Table-of-contents sidebar and scroll-spy — `RQ-TOC`

**What it is.** With the `toc` render option on (`true`, or `auto` past a few
top-level sections) the renderer wraps the document in a two-column layout with a
`<nav class="enscribe-toc">` sidebar of links to the section ids. The links work
with no JavaScript — the ToC navigates by plain in-page anchors.

**Scroll-spy (#20).** When the ToC sidebar is rendered, the renderer injects an
inline scroll-spy `<script>` that highlights the current section in the sidebar
as the reader scrolls. "Current" is the last section heading to cross a threshold
line near the top of the viewport (an `IntersectionObserver` on the section
elements triggers the recompute, not a max-viewport-area heuristic); the active
entry **and its ancestor trail** are marked, and the ends are handled (first
section active at the top, last stays active at the bottom).

- **`RQ-TOC-M1`** — a ToC document carries the `<nav class="enscribe-toc">`
  sidebar with nested entries linking to the section ids, and every listed
  section carries the matching `id`. (Pre-existing; scroll-spy relies on it.)
- **`RQ-TOC-M2`** (#20) — a ToC document also carries the inline scroll-spy
  `<script>`. It is a PURE progressive enhancement: it adds no content or meaning
  to the markup — the active hook (`aria-current="location"` plus the
  `enscribe-toc-active` / `enscribe-toc-active-trail` classes) is set at runtime,
  not present statically — and the ToC navigates without it. A non-ToC document
  carries no sidebar and no script.

**Stylesheet predicate:**

- **`RQ-TOC-S1`** (#20) — the default theme styles the scroll-spy active state
  from the existing palette: the active entry (`a[aria-current]` /
  `.enscribe-toc-active`) is emphasised (link colour + bold) and its ancestor
  trail (`.enscribe-toc-active-trail`) given a subtler emphasis, so the hook is
  not shipped bare (the #103 lesson). JS off → the hook is never set and the ToC
  renders exactly as before.

**The hand-authored-render-JS convention (#20 sets it).** Scroll-spy is enscribe's
first *first-party, hand-authored* render script — distinct from the bundled
third-party DSL-rendering libraries (mermaid / abc) the live modes already ship. It
is a reading-time enhancement that applies to BOTH the article sidebar and the book
left chapter rail; for a book it is the SOLE highlighter (the opt-in paging script
no longer competes — it no longer writes its own active class onto ToC links). The
book reading interface (`RQ-BOOK-M7`) follows the same convention for its right rail:
the on-this-page script is inline, dependency-free, and a pure progressive
enhancement over static rail markup. The convention, which the next such feature
(#52, hover previews) should follow: inline, self-contained, dependency-free vanilla
JS, injected as an inline `<script>` (via the same `makeScriptElement` path) so the
document stays self-contained, and a PURE progressive enhancement — the page is
fully functional without it. JATS is unaffected: no ToC sidebar and no script enter
the archival channel.

**Out of spec.** URL-hash sync while scrolling and smooth-scroll on ToC click
(deferred, #20). The scroll behaviour itself is runtime and is not exercised by
the static snapshot — the snapshot proves the script is injected and the
active-state styling exists, the same boundary as #19's disclosure.

---

## 16. Conformance

A rendered document is conformant when every applicable `M` predicate holds
against its rendered HTML and every applicable `S` predicate holds against the
bundled `default.css`. The demonstrative fixtures exercise the predicates
against believable documents; their structural output is pinned by snapshot, so
a regression in any `M` predicate surfaces as a snapshot diff. `S`-predicate
conformance is checked against `default.css` directly.

Gaps between this standard and current output are tracked as render-quality bugs
in GitHub Issues, each referencing the predicate id it fails. This document is
the target; the Issues track the distance to it.

The predicate harness (`packages/enscribe/test/coverage/predicate-harness.mjs`)
runs a check for each predicate that has one: an `S` check against
`default.css`, an `M` check against each fixture marked with a cell for an
element of the predicate's area (by the coverage map, §2; a cell whose
element's presentation is deferred names none). An `M` check has two parts:
one that must hold on every such fixture's page (each section has its title
first), and one that one page at least must show (some page holds all three
depths). An `M` predicate holds when both do, and is untested when there is no
such fixture (#909). Its test
fails when a check fails and the predicate is not listed with the issue that
records the gap (`FILED_BUGS`). It also fails when a listed predicate's check
passes, so the list holds only open gaps. The harness's results are stored in
`test/coverage/results.json`, which the coverage manifest reads. The test fails
when the stored results are not what the harness gives now, and names the
command that writes them again (#909).

---

## 17. Cross-references

- `DESIGN.md` — the display ladder (targets 1/2/3), the included-vs-external DSL
  distinction, the frameable capability, the article/book distinction.
- `notes/specs/interpreter.md` — how each element above is emitted: handler
  dispatch (§5), schema dispatch (§6), handler implementations (§7), the
  internal-node render table (§5.2), asset injection (§4.2).
- `notes/specs/pipeline.md` — pipeline ordering: when numbering, cross-reference/cite
  resolution, note placement, and bibliography assembly run.
- `packages/ehtml/SPEC.md` and `elements/` — the vocabulary each
  predicate renders.
- `packages/enscribe/src/interpreter/assets/default.css` — the class vocabulary
  the `S` predicates are checked against.
