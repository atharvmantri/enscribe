# Table of contents, section numbering and heading addresses

What Enscribe computes for a heading from its place and its words: whether it is listed, its number, and its
address on the page. This is one job. Book navigation (chapter rail, prev/next, cover) is a sibling concern
with its own spec.

All settings are `<config>` kwargs.

## Defaults: contents opt-in; heading numbering off for every document type

A document gets **no** table of contents unless it asks for one — `toc` defaults off, for articles and
books alike. Nothing is auto-inserted, so authoring stays clean and a document carries only the
structure its author opted into. For a **book**, `<config toc>`'s meaning is per document class (see
`notes/decisions.md`, "Table of contents by document class"): the persistent **chapter rail is the
book's table of contents**, and `<config toc>` adds a contents **overview on the cover / landing page**.
In the **single-page** build that overview is the inline `enscribe-contents` listing reflecting the
whole-book structure; in the **default separate-pages build and the live render** the same whole-book
overview is built at assembly time from the chapter/section tree and rendered on the **cover** (the
`body` location) — uniformly honored across all three book shapes. `toc-location=left|right` is **not**
supported on a book — the chapter rail already fills the sidebar role — so those locations emit a located
diagnostic and the overview renders on the cover regardless. (The rail itself is configured by the
chapter-nav family; see `notes/specs/book-navigation.md`.)

`number-sections` is likewise **off by default — for every document type, including books** (#246/core).
Heading numbering is opt-in: a document (article, book, or website) that wants numbered headings sets
`<config number-sections>`. The previous split-by-class default (on for books) was dropped because the
unnumbered reading is the cleaner baseline — auto-numbering every heading is a strong choice to impose by
default, and the chapter rail already orders a book without numbers. (Quarto agrees — numbering off by
default; LaTeX numbers automatically. Enscribe sides with the opt-in baseline.) When a heading is
unnumbered, a cross-reference to it shows the heading's **title** ("see *Methods*") rather than a number,
and a book's separate-pages chapter URLs are number-free regardless (so they are stable across the
toggle). The numbering of figures, tables, equations, statements and boxes is another machine, with
one rule for every kind: an element is numbered when it carries a label, unless the document's setting
for its kind or its own flag says otherwise (`interpreter.md` §3.7). A label does not number a heading.

## Table of contents

| kwarg | type | default | meaning |
|---|---|---|---|
| `toc` | boolean | off | Generate a table of contents. |
| `toc-depth` | integer | `3` | Deepest heading level included in the listing (`3` = levels 1–3). |
| `toc-title` | string | `"Contents"` | Heading shown above the listing. |
| `toc-location` | `body` \| `left` \| `right` | `body` | Where the contents render. `body` = inline near the top; `left`/`right` = a sticky margin sidebar — a "floating" contents that follows the reader as they scroll. |
| `toc-expand` | integer (`0` = none) \| `all` | `1` | Levels expanded initially in a collapsible sidebar listing; deeper levels auto-expand as the reader scrolls. No effect on a `body` listing, which is shown in full. |

A **floating** contents — the on-this-page sidebar used by the docs site and the example documents — is
simply `toc-location: right` (or `left`): a sidebar location is sticky and scroll-aware by nature, so
"floating" is a property of the location, not a separate setting.

## Section numbering

| kwarg | type | default | meaning |
|---|---|---|---|
| `number-sections` | boolean | off (all types) | Number the headings. An `<xref>` to an unnumbered heading shows its title. |
| `number-depth` | integer | all levels | Deepest heading level that receives a number. |

## Listing depth and numbering depth are independent

`toc-depth` controls what the contents **list**; `number-depth` controls what gets **numbered**. They
need not agree. A heading may be numbered but not listed (deep subsections numbered for cross-reference
but kept out of a shallow ToC), or listed but not numbered. Collapsing the two into a single "depth"
knob is the mistake this separation exists to avoid.

## Placement

When `toc` is on, the contents are placed **automatically at the top** of the document, after the title
block — no marker required, so authoring stays clean. For `toc-location: left | right` the contents
render as a sticky sidebar instead, and the top placement does not apply.

(Explicit in-body placement via a `<toc>` marker — for an author who wants the contents somewhere other
than the top — is deferred, not part of this spec.)

**The columns.** Above the breakpoint, a page with a contents sidebar is a grid, and each of its columns has a name
for what it holds: `contents` (an article's sidebar), `text`, and, with margin notes, `notes` (`sidenotes.md`,
"Beside a contents sidebar"). Each part takes its column by its name, never by where it stands in the page's HTML.
One rule places every part, and each layout only orders the names, with one column for each. The contents stand on
the side the author chose (`toc-location`). A book's page is the same kind of grid, with its columns named for their
place: `left-margin`, `text`, `right-margin`. Each side's lists stand in one box, which takes its side's column, and
a margin with no list stays empty, at its width, so the text has one width and one place on every page of a book
(`book-navigation.md`, "The columns"; #952).

## Per-heading overrides

Two per-heading booleans override the global depths for that heading only. Both are **named in the
positive and default on**; the opt-out is the `-` sign (see the boolean-naming rule in
`shorthand-syntax.md`):

| flag | effect |
|---|---|
| `-listed` | Keep this heading out of the contents, regardless of `toc-depth`. |
| `-numbered` | Skip this heading's number, regardless of `number-depth`. |

These let prefatory or appendix material (a preface, an unnumbered index chapter) opt out without
moving the document-wide depths. `-listed` drops the heading **and its subtree** from the listing —
a prefatory part opts out wholesale, not leaving orphaned subsections behind.

The overrides are boolean attributes on the heading. `listed` and `numbered` default **on**, so the
meaningful authored form is the opt-out — `<section -listed | …>`,
`<book-part type="appendix" -numbered | …>`. The `+flag` / bare forms set the default (on) explicitly
and are therefore redundant: a bare *known* boolean parses as `true`
([#219](https://github.com/enscribejs/enscribe/issues/219)), and a bare unknown name stays
unrecognized, so a typo never becomes a phantom boolean. A sign is a spelling of its element, so
it reads a bare known boolean as the named tag does: a heading's `<## listed | … ##>` is
`<sub-section +listed | …>` ([#554](https://github.com/enscribejs/enscribe/issues/554)).

## eHTML form

`<config>` is itself an eHTML vocabulary element (the configuration container, kwargs-only), so these
settings do not expand into other elements the way the sectioning shorthands do — the Enscribe shorthand kwargs
map one-to-one onto canonical HTML attributes on the same `<config>` element:

```
Enscribe shorthand:  <config toc number-sections toc-depth=2 number-depth=3>
eHTML:  <config toc number-sections toc-depth="2" number-depth="3">
```

Two consequences for the eHTML reference:

- The per-heading overrides are **not** config — `listed`/`numbered` are boolean attributes on the
  sectioning elements themselves. Both default **on**, so a normal heading carries no attribute; an
  opted-out heading records the deviation in the transparent valued form (`<section listed="false">`,
  `<book-part type="appendix" numbered="false">`). So this touches two vocabulary entries: `<config>`
  gains the contents/numbering attributes, and the sectioning elements gain the two override booleans.
- eHTML stays **declarative** — it never holds the materialized contents listing or the stamped
  section numbers. Those are computable from the config plus the heading tree, so by Rule 2 they stay
  out of the source; the render generates the listing and stamps the numbers (the same destructive pass
  that resolves cross-references). With auto-top placement there is no contents node in eHTML at all; the renderer
  inserts the listing.

## A heading's address

Every heading has an address on the page, so that a link can end at it (#643). The address is the `id` of the
heading's section or book part.

- **The id the author wrote is the address.** It never changes, whatever the heading's words.
- **Otherwise the address is made from the words of the title:** `sec:`, then the words in lower case, with one
  `-` for each run of anything that is no letter and no digit. Letters and digits of every script are kept:
  "Résumé des données" is `sec:résumé-des-données`, "方法" is `sec:方法`. The words are the title's plain words
  (`frameable.md`, "A caption's plain words", the one function every place that needs them asks): not its number,
  not the words of a footnote in it; mathematics counts by its source (`$k_0$` is `k-0`).
- **Two headings never share one.** Addresses are given in the order of the document. A second heading with the same
  words gets `-2`, a third `-3`. An id the author wrote anywhere in the document is never given to a heading. In a
  book the whole book counts, so a heading has the same address on the page of its chapter as in the book on one page.
- **A heading with no letter or digit in its title, or with no title,** is named by what it is (`sec:section`,
  `sec:chapter`, `sec:glossary`), after all the others, so it never takes the address of a heading that has words.
- **A heading in a box has none** (a figure, a frame, an aside, a minipage): what stands there is an example or a
  document of its own, and the contents list leaves it out for the same reason.

**One step makes it,** and records it beside the tree's own `id`, never as it (`computedAddress`;
`pipeline-contract.md`, step 5.8). Every contents list, rail and page of a book only reads it. So an address does not
depend on whether there is a contents list, how deep it goes, whether headings are numbered, or the switch below.

**It belongs to the page, like the number.** It is not in the source: `lift`, `lower` and an import never write it. It
is in no export. It is no label either: an `<xref>` reaches a heading by the id its author wrote. A heading whose words
change has another address; an author who wants a lasting one writes an id. And on a website, a link the author wrote
to an id on another page goes there, also when a heading of its own page has the same address from its words
(`website.md`, "Phase 2").

(The *file* name of a chapter's page is another rule: `render-quality.md`, `RQ-BOOK-M8`.)

### The sign that shows it

Beside each heading that has an address stands a link to it, drawn as `#`. (A title that shows nothing, neither words
nor a number, has none.) Pressing it puts the address into the browser's address bar, to be copied or shared.

- **With a mouse** it shows when the pointer is on the heading.
- **With a keyboard** it can be reached, and shows when it is. A screen reader says "Link to this heading: " and the
  words its address is made from: mathematics by its source, a reference or a citation in the title left out.
- **On a screen without a pointer, such as a phone,** nothing hovers, so it always shows, in the pale colour of
  secondary text.
- **On paper** it does not show.

It is the page's, not the heading's: it stands beside the native heading, not in it, and holds no text. So the words
of a heading are the same wherever they are read again: a contents list, "On this page", a reference, the page's
title, an export. A preview of a section leaves it out.

| kwarg | type | default | meaning |
|---|---|---|---|
| `heading-links` | boolean | on | Show the sign, and give every heading its address on the page. |

With `<config heading-links=false />` there is no sign, and a heading has an `id` on the page only where the author
wrote one, a list on the page links to it, or a link the author wrote names it (#915): on the same page
(`<a href=#sec:methods | …>`, in any spelling a browser tries, `%` escapes read), or, in a book read chapter by chapter
(cut into pages or live), in any part of the book, a table's cell included. The address pass, which walks the whole
document for its ids, records the places these links name (except in a minipage, whose body it does not read). A chapter of a book that is read
chapter by chapter (cut into pages, live, or one page with the reading interface) counts as listed: its page knows it by
its address. The id is the one the heading has with the switch on.

On a website, a link from another page names the place too (#915): `<a methods-page#sec:methods | …>`, or
`<a href=#sec:methods | …>` where the place lands on that other page (spec-internal-links.md, "A link to a place"). The
site's first pass learns, with each page's places, the places each page's links name and the page each lands on
(website.md, Phase 1), and each page keeps the addresses that the other pages' links name on it. The static website and
the live one share that pass.

## Scope and links

- ToC entries link to their headings, by the address above.
- For a book, the contents reflect the assembled whole-book structure; for a single page, that page's
  headings. Settings declared in a book master apply book-wide. A numbered entry lists its number and
  title in separate spans — "1 Counting Elephants",
  not "1Counting Elephants". The number stands in a column of its own, so that short numbers' titles line up,
  and a space stands after it whatever its width: "1.1 Aerial Transects", not "1.1Aerial Transects" (#509).
- **An untitled heading** (a section or book part whose title element is empty — `interpreter.md`
  §3.4) is listed by its number alone ("1", "1.1"). Only an entry with neither a number nor a title
  is listed as "Untitled", so no link is ever empty. One rule, read by every list that names a
  heading: the contents listing, an article's sidebar, the book's chapter rail, the on-this-page rail,
  the prev/next links and arrows, and a separate-pages chapter's `<title>` ("1 — Book", "Untitled — Book").
- **A note in a heading is no word of its title** (#791), as a caption's plain words leave a note
  out (`frameable.md`, "A caption's plain words") and a reference to an unnumbered heading prints
  it. A heading written `A heading<note | …>` is listed as "A heading", without the note's number,
  wherever its note is placed. Every list above names it so.
- `<config toc>` produces the **contents listing** only — for an article or a book. The book
  **reading-interface chrome** (the chapter rail, prev/next, cover) is the separate, deferred
  book-navigation concern (its own spec); a book that sets `<config toc>` gets the listing, and the
  navigation chrome composes with it when book-navigation lands. The config listing is the source of
  truth: when present it supersedes the legacy build-passed `toc` render option (so there is never a
  double table of contents).

## Deferred (named, not in this spec)

- Per-page override layering of book-wide settings.
- The explicit `<toc>` placement marker.
- Book navigation (chapter rail, prev/next, cover, back-to-top) — its own spec.

---

*Implementation status:* the **table-of-contents** half is wired (#218) — the config-driven contents
listing, read in the shared compiler so the static build and the live render honor it identically.
Authoring: valued kwargs take a value (`toc-depth=2 toc-location=right`); a boolean `<config>` kwarg
takes the **bare** canonical form (`<config toc>`) or, equivalently, `=true` / `+flag`, and `-flag` is
`=false` (`shorthand-syntax.md`, "Boolean argument naming"; [#977](https://github.com/enscribejs/enscribe/issues/977)) — the bare
known-boolean form now parses ([#219](https://github.com/enscribejs/enscribe/issues/219)). The
per-heading `listed` override defaults on, so its authored form is the opt-out `<section -listed | …>`.
The gate-tested behaviors — off-by-default,
`toc-depth`, `toc-location` body/left/right, `toc-expand` initial expansion, `-listed`, and the
static≡live parity — are checked in `packages/enscribe/test/config-toc.test.js` (and the new
`document-62`/`document-63`/`document-64` fixtures ride the standing render-parity guard).

The **section-numbering** half is also wired (#218) — the destructive number stamp in the shared
`runSync` (`numberSections`), so static and live number identically. `number-sections` (default off
for ALL types — #246/core) stamps hierarchical 1 / 1.1 / 1.1.1; `number-depth` bounds the numbered levels,
**independent of `toc-depth`**; `<section -numbered>` puts a heading outside the sequence (no number,
the counter does not advance, the subtree is unnumbered). Numbered headings show their numbers in the
contents listing (the un-glue path). Gate-tested in `packages/enscribe/test/config-numbering.test.js`
(+ `document-65`). Authoring: `<config number-sections number-depth=2>` (the boolean `<config>` kwarg
bare, the valued one `=`); the per-heading `numbered` override defaults on, so its authored form is the
opt-out `<section -numbered | …>`.

*Spec note for whoever wires this:* the user-facing docs (the authoring guide and the eHTML
reference) should describe these settings by role and link back here for the authoritative list,
rather than duplicating the tables (Rule 2) — deferred to the docs-adoption slice.
