# Frameable elements

A small, named set of eHTML elements share one capability: they sit
**out of the text flow as a self-contained block**, and may carry an
optional **title** (top), an optional **caption** (bottom), and an
optional **border**. This is the semantic role HTML gives `<figure>` —
generalized across several distinct elements. We call the capability
**frameable**.

This spec is the buildable definition of that capability: its members,
its shared surface, the per-member defaults, and the JATS mapping. The
*rationale* — why frameable is a shared capability rather than an
umbrella `<figure>` element, and what it supersedes — lives in
`DESIGN.md` §"Frameable elements: a shared capability" and is not
repeated here. Parts of this capability ship today; the redesign deltas
this spec introduces (notably promoting `<aside>` into the class and
folding callouts/admonitions into it) are tracked in
[GitHub issue #31](https://github.com/enscribejs/enscribe/issues/31).
Whether any given part is built is a STATUS / Issues question.

## The capability

Frameable is a capability **shared by several distinct elements**, not an
umbrella element that wraps them. A figure is a `<figure>`; a table is a
`<table>`; a callout is an `<aside>`. Each is a first-class element that
*also* possesses the frameable capability — the same attribute surface
and the same rendering behavior — because the capability is shared.
Authoring a frameable construct does not nest an inner content element
inside an outer wrapper; the frameable element *is* the construct.

The figure member's canonical eHTML element is the HTML-native
`<figure>` (figures are HTML-shaped, #147). The name `<fig>` still
appears below in two roles: the **JATS export target** (the JATS-mapping
table) and the interpreter's **tagname-keyed mechanisms** (the shared
`figure` counter membership and handler routing), where the internal
dispatch name remains `fig`; `<fig>` is also an accepted authoring alias
for `<figure>`.

Numbering ("Fig. 3", "Table 2") is **folded into the caption/title
rendering** — it is not a separate authored field. A numbered frameable
gets its label prepended to the caption ("Figure 1. …"); one that is not
numbered does not.

## The shared surface

Every frameable element carries the identical attribute set:

- **`id`** — cross-reference target. Optional; always carried through.
  An `<xref @id>` elsewhere resolves to the element's number (or, for a
  target that is not numbered, its label tail).
- **`title`** — optional title rendered at the top of the element.
- **`caption`** — optional caption rendered at the foot of the element,
  with the number-and-label prefix folded in when numbered.
  (`title` is **phrasing** content (a single-line heading, stays bare inline); `caption` and the
  frameable *body* — `<fig>` / `<frame>` — are **flow**, so a single-paragraph caption or body wraps
  in `<p>`, identically across the `<caption>` child / pipe-content / `caption=` kwarg authoring forms
  (#326). See the content-model states in `notes/specs/shape-tokens.md` §"Content model and
  single-paragraph wrapping". That is the tree. On the page, a caption of one paragraph stands on its
  label's line, its words with no `<p>` of their own ("Rendering and the build", below).)
- **`border`** — optional outline box. `+border` / `-border` (or
  `border=true|false`) toggle it; the render convention is the
  `frameable-border` class, which theme stylesheets draw.
  `border=<name>` additionally selects a **named look** (and implies the border
  on): the look is emitted as a `frameable-border-<name>` modifier class
  alongside the base class — the document names the look, the theme defines how
  it renders (#58). The default theme ships a starter menu — `accent`, `thick`,
  `dashed`, `subtle` — and the mechanism is open: any token name passes through
  as a class a theme can target (the same way `type` values pass through to
  `data-*`). A non-token value (e.g. an attempted raw-CSS string,
  `border="2px dashed red"`) is ignored — the raw-CSS escape hatch is out of
  scope. (See per-member defaults below for which way `border` defaults; on the
  float members a named look applies to the framed form, as `+border` does.)
- **`numbered`** — `+numbered` / `-numbered` (or `numbered=true|false`). Whether a
  member is numbered is the one rule of every counted kind (`interpreter.md` §3.7):
  its own flag, then the document's setting for its kind, then its label. No member
  has a default of its own, and a caption plays no part.

### Caption and title are content, not strings

A caption may contain rich content — a citation, math, emphasis — so it
is **content, not an attribute value** (per `DESIGN.md`'s "content gets
parsed; arguments don't" direction). The authoring surface offers two
equivalent forms that produce identical output:

- the explicit child tag: `<caption | adapted from <cite Mantzalas2022>>`
- the compact kwarg: `caption="…"`, which is **read as content** where every
  attribute that is content is read (`recursive-content-spec.md`, "Attributes
  that are content"): `caption="Cost in $\alpha$ units"` sets α, as
  `<caption | Cost in $\alpha$ units>` does, on every member (#515).

Both forms are accepted permanently; neither is deprecated. `title`
follows the same two-form pattern. A member whose body is kept as written
takes them from the attribute, read the same way and carried beside its body.
The theorem family's name follows the same rule outside this class (`name=` and
`<name>`; `packages/ehtml/elements/theorem.md`).

### What a frameable holds beside its caption

Whatever a frameable holds beside its caption and its title is its
**body**, and the body stands **before the caption**, the same for every
member and whichever form gave the caption: `<frame caption="C" | Words.>`,
`<aside caption="C" | Words.>` and `<fig caption="C" | Words.>` each show
`Words.` and then the caption, and a figure's picture (`src=`) comes first
(#653). One layout places them for every member (`renderFrameable`,
`interpreter/lib/frameable.js`); no member drops what it holds.

A figure has one form more. With **no caption given apart** (no `<caption>`
child, no `caption=`), what the figure holds *is* its caption: the
figure-as-pipe-caption form. `<fig src=e.png | Words.>` is a picture
captioned `Words.`, and `<fig | <table …>…</table> A line.>` has a caption
holding the table and the line. To make a table a figure's body and a line
its caption, give the caption apart: `<fig caption="A line." | <table …>…</table>>`.

A member whose body is **kept as written** takes its caption from `caption=`
or from a `<caption>` written first in its body, a whole tag, whatever
follows it on its line, read as content: a table
(its rows, written in HTML, as data or in Markdown), a drawing (`<svg>`, its
SVG), a diagram (`<diagram>`, `<mermaid>`, `<abc>`, its source) and a minipage
(its own small document). A table took it first (#515, and its data and
Markdown on 2026-12-22); the others take it the same way, by the same step
(ruled 2026-12-22, #676: "Why would we have different machinery for captions
under different exhibits?"). These members are not listed again here: they
are the frameable elements whose body the parser keeps as written
(`core/frameable-elements.js`, and the content handlers of
`core/dsl-registry.js`). A member whose body is content (`<fig>`, `<frame>`,
`<aside>`) holds a `<caption>` child as it holds its other children.

The reading takes the caption out of the body (`recursive-content-spec.md`,
"A body kept as written"). What is left is the body: the rows, the SVG, the
diagram's source, the minipage's document. The caption stands beside the body,
as a caption given as `caption=` does, and the two forms give the same page,
the same `lift` and the same exports. A minipage's caption is therefore not a
part of its small document: a note, a reference or a citation in it belongs to
the document around the minipage, as one in `caption=` does.

**One caption.** A member has one caption. With `caption=` written too, the
attribute's is its caption. The `<caption>` that opens the body is taken out
of the body all the same, so the body stays what it is, and it is set aside:
it is not shown. The gate's frameable step, where every frameable's caption is
settled (`settleFrameable`), flags it on both channels, as a Markdown table
flags content beside its rows: a warning on the stream, and a mark where the
caption shows, which the shared caption step (`extractFrameableChildren`)
places after the attribute's caption. Both say "the <caption> in its body is
not shown: caption= already gives its caption" (`frameable:two-captions`).
`lift` and `lower` keep it, first in the body, as its author wrote it.

**A caption below the first thing in the body** is not the caption. Nothing
reads it as one; it is what the body makes of it:

- in a table, a row of data, or what the format makes of it
  (`packages/ehtml/elements/table.md`, "Captions");
- in a drawing, a part of the SVG, kept as written and given to the browser
  with the rest;
- in a diagram, a line of its source, given to its engine with the rest;
- in a minipage, a tag of its document, which is what a `<caption>` is
  anywhere in a document.

### A caption's plain words

Some places need a caption, a title or a name as plain words: an image's
description, when its figure has no `alt=`; a heading's address, and a
reference to a heading that is not numbered; the browser's tab, from the
document's title. One function makes them (`plainWords`,
`interpreter/lib/plain-words.js`), and each of these places asks it. They are
the words of the content, each run of white space one space (a line break is a
space, and two paragraphs are two runs of words, a space between them), a note left out, a reference as the words it prints (its own words, when the
author gave it any, else none where it is asked before references are
resolved, as a heading's address is), what a link
or emphasis holds, and mathematics as its TeX, as typed (ruled 2026-12-18,
#569: a published heading address must not change, and the TeX claims nothing;
an author who wants other words for a screen reader writes `alt=`).

### Words that stay plain

The rule is for words that have a child of their own name. These have none,
and stay plain words: an image's `alt=` (what a screen reader says), a link's
and an abbreviation's `title=` (a tooltip, which HTML holds as text), a site
menu's `<nav-group title=…>`, an author's or an editor's `name=` (a field of a
person's record), and the settings that name a heading, `toc-title` and
`bibliography-heading`: a setting is a flat attribute of `<config>`, which has
no child form (#123), and its word is a label of the document's apparatus, set
once.

## Members

The class has two natures.

**Content floats** — a captioned, numbered object set apart from the main
argument (the traditional "figure", "table", "listing"):

| Element | Body content | JATS counterpart |
|---|---|---|
| `<fig>` | image (from `src`) or arbitrary captioned content | `<fig>` |
| `<table>` | tabular data (csv/tsv/json/yaml/md) | `<table-wrap>` |
| `<code>` / `<code-block>` (future member — see note below) | code source | `<monospace>` (inline) / `<preformat><code>` (block) |
| `<svg>` | inline SVG | `<graphic>` |
| `<mermaid>`, `<abc>`, and other DSL-registry block elements | DSL source | `<fig>` / `<graphic>` |
| `<csv>`, `<tsv>` (standalone) | delimited data → table | `<table-wrap>` |

**`<code>` / `<code-block>` is a future frameable member, not a built one.**
Today it renders as a plain code element — `<code>` (inline) or `<pre><code>`
(block), carrying only `id`, language, and classes — via `codeHandler` /
`codeBlockHandler`, which do **not** call `renderFrameable` and accept no
`title` / `caption` / `border`. A `caption=` or a `title=` written on a code
block is kept in the source but not shown, and the run says so, and how to
write one (rule id `code-block:caption-not-shown`; #857): a listing with a
caption is a figure that holds its code, `<fig caption="…" | <code-block …>>`
(#820). The full frameable surface for code (a title, a
caption, a border) *and* its numbered "Listing N." (a `listing` counter,
cross-referenceable) are **future work** — the runnable-/numbered-listing design
that also resolves #158's numbering question. The code handler registers code
`numbered: false`, so `<xref @code:...>` resolves by label, not a number;
`interpreter.md` §3.7 records the exact change that would turn numbering on. Code
is listed here because it is the frameable family's natural next member, not
because the surface ships today.

**Boxed prose** — set-apart block content that is *not* a numbered float
by nature (the "callout", "sidebar", "methodology box"):

| Element | Body content | JATS counterpart |
|---|---|---|
| `<aside>` | prose; tangential content (notes, sidebars, callouts, warnings, tips) | `<boxed-text content-type="…">` |
| `<frame>` | **anything** — prose, a list, a wrapped element; the author decides | `<boxed-text>` |

`<aside>` carries a semantic claim ("this content is tangential to the
main argument" — it is HTML-native and matches HTML5's `<aside>`).
`<frame>` carries **no** semantic claim — it is the generic "draw a box
around this" container, and its content is deliberately unrestricted (a
framed list, a framed pair of paragraphs, a framed anything). When a
non-frameable element needs a box or a caption, wrap it in a `<frame>`
(see "What is not frameable" below).

## Per-member defaults

`border` defaults by nature, and is always overridable. `numbered` has no per-member
default: every member is numbered by the one rule of the counted kinds
(`interpreter.md` §3.7, ruled 2026-12-17 on #836), its own flag, then the document's
setting for its kind, then its label.

| Nature | Members | `border` default |
|---|---|---|
| Content float | `<fig>`, `<svg>`, `<mermaid>`, `<abc>`, DSL blocks | **off** |
| Content float | `<table>`, `<csv>`, `<tsv>` | off |
| Future member (surface unbuilt) | `<code>` / `<code-block>` | — *(no frameable surface or numbering today; both are future work)* |
| Boxed float | `<frame>`, `<minipage>` | **on** |
| Boxed prose | `<aside>` | **on** |

Floats start unframed and switch a border *on* when wanted; boxes are framed by
default. (Before the one rule, #272 made "numbered by default" universal across the
frameables but `<aside>`; that per-member default is gone.)

Numbered frameables share the **`figure`** counter by default
(`<fig>`/`<svg>`/`<mermaid>`/`<abc>`/`<frame>`), except `<table>`/`<csv>`/`<tsv>`
(the `table` counter) and `<minipage>` (its own `minipage` counter, so a sealed
sub-document never consumes document figure numbers — see `minipage.md`).

`<code>` / `<code-block>` is **not numbered today** (registered
`numbered: false`), so it has no counter — the `listing` counter that would
number code alongside figures and tables is anticipated but unbuilt.
`interpreter.md` §3.7 records the exact change that would turn it on (add `code`
to `NUMBERED_TAGNAMES`, flip `numbered: false`, add a config key). Until then,
`<code>` renders as a plain code element with **no** frameable surface — the
title / caption / border surface is future work too, not only the number.

## What is not frameable (and the escape hatch)

These block elements are deliberately **outside** the frameable class:

- **`<blockquote>`** — quoted content. It is semantically distinct
  (attributed speech, not a set-apart object), and maps to JATS
  `<disp-quote>`, not `<boxed-text>`. It is not frameable.
- **Numbered math** — `<display-math>`, whatever its environment word
  (authored as `<$$ … $$>`, `<math>`, or a shorthand such as `<align>`).
  These are their own numbered family (`equation` counter,
  `<disp-formula>`); their "caption" is the equation number rendered
  beside the formula, which is not the frameable title/caption surface.
- **The theorem family** — `<theorem>`, `<lemma>`, `<definition>`,
  `<proof>`, and siblings. These are their own numbered family
  (`<statement>`); the whole element *is* its label ("Theorem 3.2
  (Pythagoras)"), a different convention from a title-plus-caption float.

**The escape hatch:** any of these can be *placed inside a `<frame>`*
when an author wants a border, a title, or a caption around it. The
frame supplies the frameable surface; the inner element keeps its own
semantics and numbering. This is exactly what the generic `<frame>` is
for, and it keeps the frameable class small and principled instead of
absorbing every block element that might occasionally want a box.

## Callouts and admonitions

There is **no separate callout or admonition element**. A callout is an
`<aside>` with a `type`:

```
<aside type=warning | Don't run this on production data.>
<aside type=tip | Use a fixed random seed for reproducibility.>
```

The `type` taxonomy (`note`, `sidebar`, `callout`, `warning`, `tip`,
`info`, `caution`) drives both the visual treatment (theme stylesheets
target `aside[data-aside-type="warning"]`) and the JATS
`content-type`. Promoting `<aside>` into the frameable class is what
gives these callouts an optional title and border; the admonition
"vocabulary" is therefore styling and the `type` enumeration, not a new
element. (This subsumes [issue #30](https://github.com/enscribejs/enscribe/issues/30).)

The styling carries one accessibility contract that is *what*, not *how*:
a callout type is signalled by **three independent cues — an accent
color, a type icon, and the title text — so color is never the only
distinguisher** (the variants stay legible for color-blind readers and
in monochrome print). The type icon is delivered through CSS
(`::before`), not markup, so the rendered HTML stays a clean semantic
tree and the icon does not enter the accessibility tree or the JATS
export. *Which* colors and glyphs a theme uses is the theme's business;
the default theme defines them as `--enscribe-callout-*` custom
properties an alternate theme can override.

`<frame type=…>` exists alongside as the *non-semantic* box — same
visual outcome, but making no claim that the content is tangential.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<fig>` | `<fig>` (with `<graphic>` when `src` is present) |
| `<table>` / `<csv>` / `<tsv>` | `<table-wrap>` |
| `<code>` / `<code-block>` | `<monospace>` (inline) / `<preformat><code>` (block) |
| `<svg>`, `<mermaid>`, `<abc>` | `<fig>` / `<graphic>` |
| `<aside type=X>` | `<boxed-text content-type="X">` (default `content-type="aside"`) |
| `<frame>` | `<boxed-text>` (numbered `<frame>` wraps in `<fig>` at export) |
| a frameable `caption` | `<caption>`, its content as content |
| a statement's name (`name=`, `<name>`) | the `<statement>`'s `<title>` |

`<boxed-text>` is the round-trip counterpart for the boxed-prose
members: JATS import maps `<boxed-text>` back to `<aside>` (carrying
`content-type` onto the `type` kwarg).

## Authoring examples

**Figure (float; numbered by its label, unframed by default).**

```
<fig #fig:elephant src=elephant.jpg | An adult African elephant.>
```

**Callout (boxed prose; framed by default, not numbered: it has no label).**

```
<aside type=warning | Calibrate before every run.>
```

**Titled methodology box.**

```
<frame type=methodology title="Procedure" |
1. Collect data.
2. Clean.
3. Fit the model.
>
```

**Framing something that is not itself frameable** (a blockquote here):

```
<frame title="Epigraph" |
<blockquote | "All models are wrong, but some are useful." — Box>
>
```

**Numbered, cross-referenced frame** (numbered by its label, sharing the figure
counter):

```
<frame #fig:setup | <caption | Experimental setup.>>
… see <xref @fig:setup> …
```

## Rendering and the build

All *built* frameable members render through the shared `renderFrameable` helper
with the surface, caption-and-title-as-content, and per-member defaults above —
`<code>` / `<code-block>` excepted, since their frameable surface is future (per
the members note above); today they render as plain code elements. `<aside>` is
a built frameable member: it carries `title` / `caption` / `border` (default on) /
`numbered` (by the one rule, the `box` series) alongside its `type` taxonomy and
`<boxed-text>` export. Callouts/admonitions are `<aside type=…>` (no separate
element), per "Callouts and admonitions" above.

The helper emits each member through **its own wrapper element** — the wrapper is
the construct, never an inner element nested in an outer one:

- **Figure-wrapped members** (`<fig>`, `<svg>`, `<frame>` and `<diagram>`) use
  `<figure>`, with the title as `<figcaption class="title">` (top) and the caption
  as `<figcaption>` (bottom, with the number-label folded in). Table-family members
  (`<table>` / `<csv>` / `<tsv>`) use `<table>` with one `<caption>`; when a table
  has a title, its `<p class="title">` is the first child of that caption, before
  the caption text. A diagram's
  `<pre>`, which its library draws into, keeps the id and the source alone, as a
  drawing's `<svg>` keeps the id. Enscribe puts a drawing or a diagram that has a
  caption, a title or a number inside a `<figure>`; one with none of them is its
  `<pre>` or `<svg>` alone (#894). A diagram's "See source" disclosure (#19) comes
  after the diagram, and after its figure when it has one, so that the caption is
  the figure's last child. A
  caption of one paragraph stands on its label's line, "Figure 3. Compilation flow",
  "Table 1. Its caption", for a figure, a table, a drawing, a diagram and a minipage alike, and whichever
  spelling gave it (`caption=`, a `<caption>` child, a figure's words after `|`):
  its words follow the label, with no `<p>` of their own. A caption of several
  paragraphs keeps them (#859; ruled for every exhibit on 2026-12-18, reply 55).
  One rule does it, where the caption is built (`buildCaptionEl`). An unnumbered
  exhibit's caption of one paragraph is its words alone, by the same rule.
- **`<aside>`** keeps the semantic `<aside>` element. Its title and caption are
  `<p class="title">` (top) and `<p class="caption">` (bottom) — the same
  `.title` / `.caption` styling hooks the figure family uses, because
  `<figcaption>` is invalid outside `<figure>`. The `frameable-border` class
  (default on for boxed prose) draws the box.

**Every exhibit's label has one look.** "Figure 1.", "Table 1.", "Box 1." and
"Minipage 1." are bold, with a small space after them, whichever exhibit holds
them (ruled 2026-12-21, reply 56). The label element is named after the
exhibit's word in the label (`formatLabel`: "Figure" gives `<figure-label>`), and
a stylesheet cannot pick elements by the end of their name. So the one rule in
`default.css` is made from the words the frameable code labels with
(`EXHIBIT_LABELS`, from `KIND_META`), by `scripts/gen-label-rule.mjs`, and the
gate checks it (`check:labels`): an exhibit with a new word gets the look with no
name added by hand. The same list tells the page formatter that these elements
sit in a line of text. A statement's label (`<theorem-label>`, …) has a look of
its own: bold, with no space after, because its head carries the space. The same
script makes that second rule's list from the vocabulary's category of
statements (`theorem-family`), through the words the statement handler labels
with (`STATEMENT_LABELS`; ruled 2026-12-21, reply 57), and the page formatter
takes those names from the same source. The hover preview shows a figure or a
table without its label: the script that runs in the reader's browser cannot
import `EXHIBIT_LABELS`, so the names are filled into it where it is read
(`hover-preview-assets.js`), for the page and for the browser bundle alike.

## Resolved sub-questions

These were the genuinely-undecided points; the #31 build resolved them:

- **Title is content**, not a plain attribute. Like the caption, the title is
  rich, two-form content: a `<title>` child tag, or a `title=` kwarg lifted to
  that child at the normalize-to-canonical gate. Same treatment the caption gets.
- **A numbered `<aside>` gets its OWN counter** — the **`box`** series
  ("Box N"), with config key `number-boxes` and xref-prefix `box`. It does *not*
  share the `figure` counter. It counts as every counted kind does: in a book
  numbered by chapter, within its chapter ("Box 2.1"; `interpreter.md`, "The
  chapter's number is the one its heading shows", #560). An `<aside>` is numbered by the one rule
  (`interpreter.md` §3.7): a label, `+numbered`, or `number-boxes`. (Per-type callout numbering —
  "Note 1" / "Tip 1" — is deferred; a numbered aside counts in the single `box`
  series regardless of `type`.)
- **`<aside>` is handler-strategy.** Gaining the frameable surface moved
  `<aside>` from `schema` to `handler`: `asideHandler` (mirroring
  `frameHandler`) calls the shared `renderFrameable` helper. The wrapper stays
  the semantic `<aside>` element (not `<figure>`); its title and caption render
  as `<p class="title">` (top) and `<p class="caption">` (bottom) — the same
  `.title` / `.caption` styling hooks the figure family uses, since
  `<figcaption>` is invalid outside `<figure>`.
- **`<svg>`-as-frameable owns framed inline SVG; `<fig svg>` is retired.**
  `<svg>` is a figure-wrapped content-float member (above): a captioned or
  numbered `<svg>` wraps in `<figure>` with its `<figcaption>`; a bare
  `<svg -numbered>` with no caption is a lone inline `<svg>` (`<svg>` is numbered
  by default). The earlier `<fig svg | …>` sketch — inline SVG as a format word
  on the `fig` host — was a redundant *second* route to the same framed inline
  SVG, so it was retired (#81): no `<svg>` gate shorthand exists, and svg's
  registry binding names svg as its own host, not `fig`. See `format-words.md`
  §"svg: a passthrough display language".

## Related references

- `DESIGN.md` §"Frameable elements: a shared capability" — the rationale
  and what the shared-capability model supersedes (the umbrella `<figure>`).
- `packages/ehtml/elements/` — `fig.md`, `frame.md`,
  `aside.md`, `table.md`, `code.md`, `svg.md` (the member vocab entries).
- `notes/specs/recursive-content-spec.md` — how caption/`<frame>` content
  is recursively parsed.
- GitHub issues [#31](https://github.com/enscribejs/enscribe/issues/31)
  (frameable redesign — the tracking item),
  [#30](https://github.com/enscribejs/enscribe/issues/30) (callouts —
  folded in), [#9](https://github.com/enscribejs/enscribe/issues/9)
  (downstream: Authoring-Guide blockquotes → asides/callouts).
