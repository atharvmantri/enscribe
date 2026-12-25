# Book navigation

How a book's navigation chrome is configured — the chapter rail, prev/next links, cover, and the unit
the book paginates into. This is the sibling of `toc-and-numbering.md`: that one governs the contents
listing and numbering of any document; this one governs the cross-chapter chrome of a book.

All settings are `<config>` kwargs, and they apply only to a book (`<meta type=book>`). An article
ignores them.

## Default: a book is navigable

Unlike the table of contents — which is opt-in (off by default) — book navigation chrome is **on by
default for books**. Declaring `<meta type=book>` *is* the opt-in: a multi-chapter book is only usable
with a way to move between chapters, so the chapter rail, prev/next links, and cover appear
automatically. The settings below let an author turn pieces off or tune them; they do not need to be
switched on. (This also matches Quarto and bookdown, where a book's sidebar and page navigation are on
by default, and it preserves the existing book view, which already renders this chrome.)

## Settings

| kwarg | type | default | meaning | lineage |
|---|---|---|---|---|
| `chapter-nav` | boolean | on | The persistent chapter rail (the list of chapters, always visible). Its header is the return-to-cover / book-home link. Off leaves its margin empty: the text keeps its width and its place ("The columns" below). | Quarto book `sidebar`, bookdown gitbook sidebar |
| `chapter-nav-depth` | integer | `1` | Rail depth: `1` = chapters only; `2` = chapters plus their sections. | Quarto sidebar `collapse-level` |
| `chapter-nav-side` | `left` \| `right` | `left` | Which margin the chapter rail stands in ("The columns" below). Moving it moves the rail and nothing else. Inert when `chapter-nav` is off. | gitbook / Quarto sidebar side |
| `page-navigation` | boolean | on | Prev/next chapter navigation: the labelled links at the foot of each chapter **and** persistent `‹` / `›` chapter arrows (#293) — the Bookdown-style always-reachable affordance so a reader moves between chapters without scrolling. Both read one prev/next source (`prevNextParts`) so they cannot disagree. They follow the book's order of pages, which begins with the **cover** where the book has one (`cover` on): the cover carries the same "next" link and arrow as every chapter page, to the book's first part, and the first part's "previous" leads back to the cover (#960, ruled 2026-12-24; Quarto's and mdBook's first page is the first page of their reading order). One order, built once (`readingOrder`, `interpreter/lib/toc.js`), is what the separate pages, the live book and a website's book page read; it does not depend on the chapter list. The arrows are ONE control with two responsive renderings: on the **desktop** reading layout, fixed chevrons in the gaps between the text and its two margins ("The columns" below), placed from the text's place, which no list changes: so in every book they stand clear of the text and of whatever stands in a margin, a list or margin notes (#951, #957, #952; two faults are open: on a website with a sidebar, #970, and beside a note marked in a quotation, #971), alongside the foot links; on the **narrow / mobile** layout (no gutter), in-flow at the **foot** of the chapter as tappable buttons showing the chevron + destination chapter title (the FPP3 pattern), with the redundant text foot links hidden there — one coherent foot affordance, no overlap. | Quarto `page-navigation`, bookdown page arrows |
| `cover` | boolean | on | Show the cover / title page as the book's landing view. Off = land on the book's first part: its front matter (a preface) if it has any, else its first chapter, else its back matter (an appendix); a book with no part of any kind yet lands on its cover all the same (#931). The cover's line "Select a chapter to begin reading." stands only when the cover shows a list of chapters: the chapter list (`chapter-nav`), or the cover's contents (`toc`) (#960). | Enscribe cover route |
| `back-to-top` | boolean | off | An optional scroll-to-top control within a chapter (distinct from the rail's return-to-cover link). | Quarto `back-to-top-navigation` |
| `on-this-page` | boolean | on | The per-chapter "on this page" rail — the current chapter's section list, in the right margin of the reading interface unless `on-this-page-side` moves it. Off leaves its margin empty: the text keeps its width and its place ("The columns" below). Gated identically in all three shapes (single-scroll, separate-pages, live). | Quarto right-margin TOC |
| `on-this-page-side` | `left` \| `right` | `right` | Which margin the on-this-page rail stands in ("The columns" below). Moving it moves the rail and nothing else. Inert when `on-this-page` is off. | Quarto right-margin TOC side |
| `combined-nav` | boolean | off | The **scrollable expanding combined nav** — ONE panel that absorbs the chapter rail *and* the on-this-page rail, the current chapter expanded to its sections (see "The combined expanding nav" below). Off = the two separate navs. | bookdown / Quarto gitbook sidebar |
| `split-by` | `chapter` \| `section` \| `none` | `chapter` | The pagination unit — how the book breaks into navigable pages/routes (see below). | bookdown `split_by` |

## Pagination (`split-by`)

`split-by` sets the granularity at which the book becomes navigable units:

- `chapter` (default) — each chapter is its own page/route; the rail and prev/next move between
  chapters. This is what the live render and the static separate-pages build do today. The chapter is an
  **addressable page**: static a per-chapter file (`<book-dir>/<stem>.html`), live a query route
  (`?chapter=<stem>`, or `?page=<slug>&chapter=<stem>` inside a website) — analogous forms of the same
  unit. A section WITHIN a chapter is the URL **hash** (`…#<id>`), so a section is independently
  deep-linkable; the chapter (the page) and the section (the hash) never compete for one slot.
- `section` — split one level deeper, so each top-level section is its own unit.
- `none` — the whole book is a single scroll, with the rail acting as in-page jump links.

`chapter` is the implemented paginated unit (the live render and the static separate-pages build).
`none` — the whole book on one scroll — is realized by the static `build --single-page` (its reading
interface honors the same book-nav config; see "The single-scroll surface" below), so it is **not**
deferred. Only `section` remains deferred.

## The single-scroll surface (`--single-page`)

`build --single-page` renders the whole book as one scrolling standalone document — it **is** the
`split-by=none` rendering. Since #454 its reading interface reads the book-nav config from the **one
shared reader** (`resolveBookNavConfig`) the separate-pages and live shapes use, so the config behaves
identically across all three shapes — no silently-dead keys. Per key on this surface:

- `chapter-nav`, `chapter-nav-depth`, `page-navigation`, `on-this-page` — **honored**, identically to
  the other two shapes: the persistent chapter rail (in-page jump links), its depth, the prev/next foot
  bar (in-page anchors), and the on-this-page rail. (Before #454 the single-scroll interface honored
  only `on-this-page` and silently ignored the other three.) One scroll has no cover page, so its order of
  parts begins with the first part, which has no "previous"; on the separate pages it leads to the cover (#960).
- `cover` — **N/A**: `cover` selects the landing view among a book's addressable pages/routes, which do
  not exist on one scroll (the whole book is a single document; its title page is the top of the scroll).
- `back-to-top` — **N/A**: the scroll-to-top control is separate-pages/live chrome, not part of the
  compiler's single-scroll reading interface. (Bringing it here is a nav-parity enhancement, tracked
  separately.)
- `split-by` — the surface **is** `split-by=none`, so a `split-by` value is moot here and fires no
  "not built" warning (the pagination-deferred warning applies only where the book actually paginates).

## The columns (#952)

A book has two navigation elements: the **whole-book chapter rail** (the ToC) and the **in-page
section nav** (the "on this page" rail). How many of them a book shows, where they stand, and how wide
its text is are **separate settings, and none of them changes another** (Ariel, #952: "How many lists,
where they are, and main text width should all be individual settings. No assumptions").

**One rule lays out every page of a book, on every surface.** Above the breakpoint (900 pixels), a
book's page is a grid of three columns, named for their place: `left-margin`, `text`, `right-margin`
(`toc-and-numbering.md`, "The columns").

- **The text column has one width and one place.** It is as wide as the text width the theme or the
  reader's settings give (`--enscribe-content-width`), and it stands in the same place on the cover,
  on a chapter with sections and on one without. No list changes its width or its place.
- **Each margin is as wide as what stands in it:** a list's width (`14rem`), or the margin notes'
  width (`18rem`) in the right margin of a book that sets its notes in the margin (`sidenotes.md`). The
  notes are a setting of their own, and they widen the margin they use; they do not change the text's
  width where the window has room. The stylesheet works each margin's width out from what the page
  holds, in one place (`--enscribe-book-margin-left`, `--enscribe-book-margin-right`).
- **A list stands in the margin of the side the author chose** (`chapter-nav-side`,
  `on-this-page-side`). Each side's lists stand in one box (`enscribe-book-dock`), which takes its side's
  column by its name. Two lists on one side stand one above the other, the chapter rail first. The box
  stays in place while the text scrolls, and on a website it stays below the top bar, as an article's
  contents sidebar does.
- **A list that is off, or that a page has nothing for, leaves its margin empty, at its width.** The
  on-this-page rail on the cover, or on a chapter with no sections, is such a list. So turning a list off
  or moving it changes that list and nothing else.
- **The chapter arrows stand in the gaps between the text and the margins** (`page-navigation`). They
  are placed from the text's place, never from a list. (Open faults: a website with a sidebar, #970; a note
  marked in a quotation stands off its margin, #971.)

**When the window is narrower than the three columns**, the space outside them goes first; then the
text narrows, and the margins keep their width. Below the breakpoint there are no margins: the left
side's lists stand above the text and the right side's below it, the margin notes go back to the
chapter's list of notes (`sidenotes.md`), and below 984 pixels the chapter arrows stand at the
chapter's foot.

This holds on **every** book surface — single-scroll (`--single-page`), separate-pages, live, and
website book pages: all four read the sides from one placement reader (`resolveBookPlacement`), build
the same three-part layout (`composeBookBody` for the page surfaces, `applyBookToc` for the single
scroll), and share one stylesheet (`default.css`). A book that shows no list at all is laid out in the
same grid, with both margins empty.

The **scrollable expanding combined nav** (bookdown/Quarto style, where the current chapter's rail
entry expands to its sections) is #459 **part 2** — see "The combined expanding nav" below.

## The stacking rule (margin notes + a list in the same margin) — required behavior, NOT a bug

When a book uses margin notes (`note-position=margin`, see `notes/specs/settings.md` and the notes
family) **and** a list in the right margin (the on-this-page rail by default), the two share that margin
by an explicit layering model that a future session **must not mistake for a defect**:

- **Notes are tied to the page text and scroll with it.** A margin note floats into the right margin
  beside its marker; as the reader scrolls, the note moves with its paragraph.
- **A margin's lists stay in place and stand _above_ the notes.** The box that holds a side's lists
  stays in place while the text scrolls, with a higher stacking order (an opaque, page-coloured panel).
- **Therefore a list in the right margin makes the notes pass _behind_ it while scrolling.** This is the author's chosen composition — Enscribe does **not** block or "fix"
  it. The nav's opaque panel cleanly occludes the notes as they pass under it; nothing is lost (the
  note is still in the gutter, just momentarily behind the nav). Placing the lists and the notes on
  **opposite** sides (e.g. both lists left, notes right) leaves the notes fully unobstructed.
- **Recommended pairing for margin-note authors:** the expanding combined nav (`combined-nav`, below),
  which puts a single nav on one side (the left by default) and leaves the other margin free for notes.

*Delivery note (margin projection on every surface — #459 part 1 layering + #467 projection):* the
margin-note **layering** above is authored once and applies wherever book margin notes are rendered.
Margin notes now **project on all four surfaces**. The single-scroll (`--single-page`) book projects
them in the whole-document compile; the separate-pages / live / website book surfaces render each
chapter in isolation (`renderChapter`), and #467 makes the note bodies reach that per-chapter render:

- A **chapter-scope** note (the default in a book — including every note when the document sets
  `note-position=margin`) collects into its own `<book-part>`, so `renderChapter` projects its side
  note with no extra work and has its list.
- A note that the book lists **outside the chapter** (a per-note `<note position=margin>`, and with
  `note-scope=document` or `section` the others) is added to the page: `withItsNotes` gives a chapter's page,
  and the cover, the entries of the notes it marks — **display-only, so the archival eHTML/JATS `<book-back>`
  list is untouched**. So a page lists every note it marks (`sidenotes.md`, "No note is hidden").

The book+margin layering CSS and the `.enscribe-layout--margin` wrapper class ride each per-chapter
shell (separate-pages `extraCss`, live `injectBookNavStyles`, website `universalHeadStyle`), since
`extractBookPart` strips the compiler's copy. A **note-less** chapter in a margin book still reproduces
the whole-document margin layout wrapper so it nests identically to the full render (byte-parity holds
per chapter, its list of notes aside — see `test/margin-book-parity.test.js`).

## The combined expanding nav (#459 part 2)

`combined-nav` turns the book's two navs into **one** scrollable panel — the bookdown/Quarto gitbook
sidebar. Instead of a whole-book chapter rail on one side and an in-page section rail on the other,
a single panel lists **every** chapter and **expands the current chapter to its sections**; the other
chapters are collapsed. It **absorbs** the on-this-page rail (the current chapter's sections appear
inline under its entry), so only one nav occupies the margin — and it takes **one** side, leaving the
other margin free. That is why it is the recommended pairing for margin-note authors.

**Static-correct, no JS required.** Each rendered page knows its own chapter, so the current chapter is
expanded in the **static markup** (its rail entry carries `--open`, and CSS shows its section list) with
no script. Click-to-expand of *other* chapters is a **progressive enhancement**: where scripts run, a
caret on each chapter (hidden until then, so a no-JS reader sees no dead control) toggles that chapter's
sections open/closed. The enhancement script is idempotent and re-runs after every live content swap
(`executeAssets`), so the expansion survives live chapter navigation.

**It stands in its side's margin, like any list** ("The columns" above): the single panel is a
scrollable box in the margin of `chapter-nav-side`, and the other margin stays empty, at its width. So it
works identically on all four surfaces — single-scroll (`--single-page`), separate-pages, live, and
website book pages — from the one placement reader, the same layout, and one stylesheet.

**What the other keys mean while combined** (they keep their names; the combined mode reinterprets a
few, stated here so nothing is silently dead):

- `chapter-nav` — the combined panel **is** the chapter nav. `chapter-nav=false` therefore shows **no
  nav at all** (there is nothing to combine).
- `on-this-page` — toggles whether the current chapter **expands to its sections**. On (default): the
  current chapter is expanded (`--open`) and every chapter carries its collapsible section list. Off:
  the panel lists **chapters only**, no expansion (and no carets).
- `chapter-nav-side` — chooses the **single panel's side** (default `left`, which leaves the right
  margin — the default note gutter — clear).
- `on-this-page-side` — **inert**: there is no separate on-this-page rail to place.
- `chapter-nav-depth` — the depth of the expanded chapter's section list (`1` = its top-level sections;
  `≥2` nests deeper), reusing the same rail-depth machinery.
- `page-navigation`, `cover`, `back-to-top` — **unchanged** (they are separate chrome, not part of the
  nav panel).

**On the single scroll (`--single-page`)** there is no per-page "current" chapter, so the panel expands
the **first** chapter (the top of the scroll, where the reader lands); click-to-expand opens the rest.
As with all book-nav config on that surface, the reading interface (hence the combined panel) is enabled
by the `--toc` render option — see "The single-scroll surface" above.

**Default byte-stability.** `combined-nav` off is byte-identical to before #459 part 2: the combined
markup, CSS, and script ship only when the mode is on, so an unconfigured book renders the exact
separate-nav layout it always did.

## eHTML form

Like the contents/numbering settings, these are `<config>` kwargs that map one-to-one onto canonical
HTML attributes on the `<config>` element — `<config chapter-nav page-navigation split-by="chapter">` —
with no structural expansion.

And the same Rule 2 discipline applies: eHTML stays **declarative**. The chapter rail, the prev/next
links, and the cover are all *computable* from the book's structure plus this config, so they are not
materialized in the source — the render generates the chrome. eHTML carries the book's `<book-part>`
structure and the `<config>` directives; the navigation is a render product, never a source node.

## Scope

Book-only, gated on `<meta type=book>`. Settings live in the book master's `<config>` and apply
book-wide. (Per-page override layering is deferred, as in the contents/numbering spec.)

## Deferred (named, not in this spec)

- `split-by: section` (only `chapter` — paginated — and `none` — the `--single-page` single scroll —
  are built).
- Per-page override layering of book-wide settings.
- Search, downloads, and other sidebar tools (bookdown/Quarto offer these; out of scope here).

---

*Spec note for whoever wires this:* fit the headings to the `notes/specs/` house style and attach
predicate IDs where behavior is gate-tested (the on-by-default-for-books behavior and the
`chapter-nav` / `page-navigation` / `cover` toggles are the candidates). The user-facing docs (authoring
guide + eHTML reference) describe these by role and link back here for the authoritative list rather
than duplicating the table (Rule 2).
