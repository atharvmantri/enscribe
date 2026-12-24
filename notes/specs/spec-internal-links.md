# Internal page links and page slugs — design

## The problem
Authors link between site pages by hardcoding output paths — `<a href="design.html">` —
which bakes in the dir-per-page layout and the page's current location. When the output
structure or a page's nav position changes, every such link breaks; and a link to a page that
doesn't exist (`demos.html`) passes silently. Authors should reference a page by a stable
identity and let the builder produce the correct URL.

## The model: identity vs position
A page has two independent properties:
- **Identity** — a stable *slug*, living with the page (in its `<meta>`). Invariant under
  reorganization.
- **Position** — where the page sits in the master's `<nav>` tree. Owned by `<nav>`, freely
  reorganized.

Authors reference identity (`<a {slug} | {label}>`); the builder reads position (the nav) and
emits the URL. Reorganizing the menu moves only the emitted URL; every authored link
re-resolves untouched. This is why the slug must **not** come from the nav — if position
supplied identity, a menu move would change the slug and break every link.

> Change from today: **both** builds have made this move — each sources the slug from the
> page's own `<meta>` (explicit `<meta slug=…>`, else the slugified `<meta>` title — full three-tier
> order below). The **static** build reads the `<meta>` slug in `static-website.js`; the **live** path
> now holds each page's source too, so it remaps the nav-model slug to the same `<meta>` identity in
> `browser.js` (#318) rather than keeping the nav-menu-title slug the structuring pass first assigns. In
> both paths, the nav `<item>` keeps `src` (which page) and the menu label (display text) but no
> longer defines the slug.

## Slug — the page's identity
Taken from the **first of these that exists**:
1. **Explicit** — `<meta slug=…>` in the page source, if present. A deliberate, permanent handle,
   independent of title and position — the pinned identity.
2. **Derived from the page title** — else slugify the page's `<meta>` title.
3. **Derived from the nav title** — else, last resort, slugify the title in the page's nav item
   (`<item src | Title>`).

Every page should carry a `<meta>` title, so tier 3 is a rare fallback, not a normal path.

Slugs are **unique site-wide**, but a collision **never blocks the build** — the always-render rule
governs here (the decision in `notes/decisions.md`, "Always renders — never block the build on an
error"; the mechanics in `notes/specs/principles.md`), exactly as it governs tag-errors and unresolved
cross-references and citations:
- Two slugs **derived** from a title (tier 2 or 3) that collide are **uniquified** — a suffix is
  appended so both pages still get working URLs — with a **warning**.
- A **hard duplicate** the engine can't cleanly resolve — two pages **pinned** to the same explicit
  `<meta slug>` — is **not** a build error. The engine does not silently rename a pinned identity;
  instead whatever **depends** on that slug (an `<a {slug}>` link, a cross-reference, a menu item) **warns and
  does not resolve** (a visible `??…??`-style marker, like an unresolved `<xref>` / `<cite>`), while the
  **page itself still renders and the build completes**.

All warnings are logged to the console / CLI but never halt rendering. (Recorded here is the rule and
the policy — not an algorithm: the uniquification suffix and any pinned-collision tiebreak are the #300
implementation's to reconcile.)

When an `<a {slug}>` resolves to a page whose slug was *derived* (not declared), the build also warns: a
derived slug is title-coupled, so a title rename would silently break the link, and the warning is the
cue to pin it with `<meta slug=…>`.

## Authoring form
- `<a {slug} | {label}>` — a link to the page with that slug; the pipe is the visible text.
- `<a {slug}>` — no pipe; the visible text defaults to the target page's title. (Any other link with no words shows its address: `packages/ehtml/elements/a.md`.)
- External links keep the explicit-href form `<a href="https://…" | label>`, unchanged.
- `<a {slug}#{place} | {label}>` — a link to a place on the page with that slug (below, "A link to a place"). Until 2026-12-23 it had no form: the whole target was not a slug, so it was written out as an ordinary address, unresolved, and nothing warned (this file said, wrongly, that it was flagged as broken).

## A link to a place

A link can land on a **place**: an element that has an id (a section, a figure, a table's row that starts with an empty
link `<a #id />`, any tag with `#id`) or a heading's address (`toc-and-numbering.md`, "A heading's address"). Design:
`design-link-to-place-1.md`, accepted in reply 16 to session 41 (2026-12-23). Ariel, 22 December: "no fragile or local
rules. It should be something global and consistent." So there is one rule for every link to a place, on this page or
on another.

- **`<a page#place | words>`** (a website): the part before `#` is a page's slug, resolved as `<a page>` is; the part
  after it is kept. `<a page#>` is `<a page>`: `#` alone is the page's top. The static build writes `page/#place`, at the page's path; the live surface writes its route and
  the place.
- **`<a href=#place | words>`**: a place on this page. On a website, a place that another page holds: the link goes to
  that page, as a cross-reference to it already does. In a book cut into pages, a place in another chapter: the link
  goes to that chapter's page. In a book built as one page, every chapter is on the page.
- **Where the places come from.** The build learns them where it already numbers each page: the website's Phase 1
  (`website.md`) and a book's harvest (`master-document.md`). Each page's places are the ids and the heading addresses
  of its numbered tree, a table row's anchor (`<a #id />` in a cell) and the id a placed asset gives its figure
  (`<fig src="@fig:map">`) included; a book's are kept by chapter. The walk that makes the heading addresses learns
  them (`heading-addresses.js`), after the assets are placed, so no page is read a second time, and no walk is added.
  The page being rendered knows its own places from its own run; the other pages', from the website's Phase 1. (The
  live surface's editors keep only a page's HTML, so they still route by what Phase 1 learned of the page being
  edited: #920.) `#` and `#top` are a place on every page: a browser goes to the page's top for them.
- **What is not a place.** What the render makes after the places are learned: a note's link and its way back
  (`#note-1`, `#noteref-1`), which stay on their page. A heading inside a box (a figure, an aside) has no address
  (`toc-and-numbering.md`). What stands in a minipage is a document of its own, read in its own run, whose ids the box
  renames for the page (`minipage.md`, "DOM id namespace"): they are not the page's places. A link inside the box to
  one of them is renamed with it, as an in-box cross-reference is, and lands in the box unchecked; a link inside the
  box to a place of the page stays as written and is checked as any link is.
- **Where it lands.** On a website, every link `#place`, a cross-reference's too, lands in one order:
  1. an id this page's author wrote: here, even where a later page's author wrote the same id (the duplicate the site
     registry warns of);
  2. an id another page's author wrote: that page (a later page, when several do, as for a cross-reference, #403);
  3. an address this page made from a heading's words: here;
  4. an address another page made: that page.

  An address made from a heading's words is no label (`toc-and-numbering.md`, "A heading's address"), so an id an
  author wrote outranks it: on a website, "a link the author wrote to an id on another page goes there, also when a
  heading of its own page has the same address from its words". The places keep each one's kind for this. In a book
  cut into pages, a link lands on the chapter that holds the place, the first in the book's order, as a browser lands
  on the first element with the id on the book's one page; in one book an address is never an id an author wrote.
  A book on a website is one page of it, its chapters together: a link to a place the book holds only as an address
  goes to another page whose author wrote that id, from every chapter of the book alike, and otherwise to the
  chapter that holds it.
- **A place that is not there.** The link still goes to its page (or stays in its page), and the build says so, once
  for each link, as it says a cross-reference to a missing target: "the link to `#place` (on the page `page`) finds no
  such place" (`link:place-missing`). The same warning for both forms: a place missing on another page and a place
  missing on this one. The render says it, where it renders the link, so it stands among the page's own messages.
- **Limitation.** With the heading signs off (`<config heading-links=false />`), a heading keeps its address only where
  a list of contents links to it: a link to it from the page's words, or from another page, finds the address among
  the places, but the page does not carry it, and the browser does not move (#915).
- **A lone document** (not a website, not a book cut into pages) has only its own places: a link to a place it does not
  hold warns. A link to a page by its name, `<a page>` or `<a page#place>`, gets no address off a website: a page has
  a name only on a website. Its words stay as they are, a link that goes nowhere, and the render says so, once for each
  link, where it renders the link, as for a place that is not there: "the link to the page `page` goes nowhere: a page
  has a name only on a website" (`link:page-off-website`; reply 18 to session 41, #917). A run renders a website's
  page when its builder gives it the page resolver (`enscribePageLinkResolver`): the static build, in both its phases,
  and the live website do. For `<a page#place>` off a website the render says this, and not that the place is
  missing: there is no page to look in. A page link with no words, which on a website shows its page's title, shows
  its address as written off a website (`install`, `install#sec:windows`), as any link with no words does: no title
  is known there, and a link never shows nothing.
- **A cross-reference** (`<xref @id>`) keeps its own job and its own warnings (`xref:target-not-found`); this rule is for
  `<a>`.
- **In a book**, a chapter is not a page with a slug: `<a page#place>` is a website's form. A book's author writes
  `<a href=#place>`, which lands both when the book is one page and when it is cut into pages.

## Output URLs — path-style, from nav position
The source tree stays **flat** (one directory per page); the *output* mirrors the nav
hierarchy. Each page is written at its nav-path location: a page under groups
"References → eHTML" with slug `export` is emitted at `references/eHTML/export/index.html`
and addressed as `/references/eHTML/export/`. Group path segments are the slugified group
titles; the final segment is the page's slug. URLs end in a trailing slash (`/…/`; the server
serves `index.html`) — so the site needs an HTTP server, not `file://`.

Consequence (accepted): a page's URL mirrors its menu position, so moving it in the nav changes
its public URL. In-site links self-heal (they re-resolve by slug); externally-held URLs
(bookmarks, inbound links) to the old path break and would need redirects. This is the
deliberate trade for `<nav>` being the single source of truth — most SSGs decouple URL from
menu to avoid it; this couples them on purpose.

## Resolution — no router
The builder, which already loads each page to render it:
1. **Harvests** each nav page's slug (explicit `<meta slug>`, else the page title, else — last
   resort — the nav title) → a slug → page map; on a collision it applies the always-render policy
   (uniquify a derived collision with a warning; a pinned duplicate leaves the dependent links
   unresolved with a warning), never a build failure.
2. **Walks** the nav tree to compute each page's path (group slugs + page slug).
3. **Resolves** every `<a {slug}>` to the target's path, made relative to the current page's
   depth (`../…`).
4. **Writes** each page's `index.html` at its path location.

Because every URL is a real file at its path, a plain static host serves it directly — **no
router**. This resolution now runs on **both** surfaces (#318): each harvests the `<meta>` slug
map and resolves every `<a {slug}>` in-tree at render time (`resolvePageSlugLinksInTree`), the
live router keying on the same `<meta>` slug as the static build. Static and live share the
authoring form and the slug map, differing only in how the URL is produced — the static
dir-per-page path vs the live `?page=slug` route.

## Errors and warnings
Per **Always renders** (`notes/decisions.md`), every item below surfaces visibly — inline at its
location *and* in the console / CLI log — and **none halts the build**:
- Duplicate slug → **never a build error**. The resolver still wants a unique slug → page map, so a
  *derived* collision is **uniquified** with a **warning**; a *pinned* duplicate (the same explicit
  `<meta slug>` on two pages) leaves the dependent link / cross-reference / menu-item **unresolved with a warning**,
  the pages themselves still rendering.
- `<a {slug}>` with no matching page → the link **degrades, text-preserving**: the authored label stays
  (so the sentence still reads as prose), the live `href` is dropped, and the link carries the
  unresolved-link styling — the `xref-error` marker class, shared with an unresolved `<xref>` — so it is
  visibly flagged. A **warning** names the broken slug on the console / CLI; the **build completes**.
  (The static builder previously hard-`throw`ed on a broken `<a {slug}>`; the always-render decision says
  it must not — a broken authored link is surfaced and degraded, never a failed build.)
- `<a {slug}>` resolving to a *derived* (not declared) slug → **warning** (pin it before a rename bites).

## Scope note
This rides on the static website emitter (#246 / #278). It is engine + builder work: the engine
parses `<a {slug} | label>` and the `<meta slug=…>` kwarg; the builder owns slug harvest,
nav-path computation, link resolution, and the path-style output. Pretty trailing-slash URLs
(`/slug/` not `/slug/index.html`) land with it.

## See also
`notes/specs/website.md` — the website composition model that **consumes** this slug identity and
`<a {slug}>` link layer: how a website page resolves authored links against the merged site registry,
the static (dir-per-page `.html`) vs live (`?page=`) URL schemes the slug realizes into, and the
always-render handling of a broken link. This spec owns slug identity + the degrade marker;
`website.md` owns how the website build applies them.
