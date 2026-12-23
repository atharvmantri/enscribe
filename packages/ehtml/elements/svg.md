---
semantic_role: svg
html_name: emd-svg
category: frameables
id_prefix: fig
semantic_family: exhibit
html_output:
  element: svg
  is_html_native: true
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    width:
      maps_to: width
      notes: |
        SVG width attribute. CSS length or unitless number. Maps directly
        to the rendered <svg> element's width attribute.
    height:
      maps_to: height
      notes: |
        SVG height attribute. Same shape as width.
    viewBox:
      maps_to: viewBox
      notes: |
        SVG viewBox attribute. Defines the coordinate system. Passes
        through to the rendered <svg> element.
    caption:
      role: content
      lifts_to_child: caption
      notes: |
        The drawing's caption, rendered in a <figcaption>; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference
        (notes/specs/recursive-content-spec.md, "Attributes that are content"). Given
        as caption= or as a <caption> written first in its body, the SVG after it
        (ruled 2026-12-22, #676). The SVG is kept as written, and the caption is
        carried beside it. A drawing has one caption: with caption= written too, a
        <caption> that opens the body is not shown, and is flagged.
    title:
      role: content
      lifts_to_child: title
      notes: |
        The drawing's title, at its head; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#515).
        `title="…"` is read as the same words in a `<title>` child are
        (notes/specs/recursive-content-spec.md, "Attributes that are content").
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this SVG is numbered; with no flag and no setting for its kind,
        it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-figures />`, or
        `number-figures=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It shares the figure count with
        <fig>, <mermaid> and <abc>.
    border:
      handled_by: handler
      default: false
      notes: |
        The frameable surface. When +border is set, the rendered
        <svg> wrapper gains the `frameable-border` class.
content:
  becomes: raw-svg-source
  notes: |
    The pipe content is the SVG source — pass-through to the rendered
    <svg> element. Treated as opaque (not re-parsed by the recursive
    content step) because SVG is its own XML language and the parser
    has no business interpreting it.
jats_counterpart:
  element: graphic
  attributes: {}
  notes: |
    JATS uses <graphic> for embedded images (raster or vector). Inline
    SVG has no external resource path, so enscribe embeds it as a base64
    data URI on the graphic's xlink:href —
    <graphic xlink:href="data:image/svg+xml;base64,…"/> — carrying the
    full SVG losslessly in a single self-contained XML file (consistent
    with the HTML path's embedResources). This is DTD-valid (xlink:href
    is CDATA) and needs no resource-packaging mechanism. A captioned or
    numbered <svg> wraps in <fig>…</fig>, with the number as <label> and
    the caption as <caption>. (#86.)
shorthand_examples:
  - source: |
      <svg viewBox="0 0 100 100" width=200 height=200 |
        <circle cx="50" cy="50" r="40" fill="blue" />
      >
    ehtml: |
      <svg viewBox="0 0 100 100" width="200" height="200">
        <circle cx="50" cy="50" r="40" fill="blue" />
      </svg>
    notes: |
      A lone inline SVG: with no label, no caption and no number, it is not
      framed, a purely inline graphic. The source is opaque pipe content; the
      attributes pass through to the rendered <svg> element.
  - source: |
      <svg #fig:diagram viewBox="0 0 100 100" caption="A simple circle" |
        <circle cx="50" cy="50" r="40" />
      >
    ehtml: '<figure><svg id="fig:diagram" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"></svg><figcaption><figure-label>Figure 1.</figure-label> A simple circle</figcaption></figure>'
    notes: |
      Captioned and numbered → framed by the ordinary frameable rule: the
      handler wraps the <svg> in a <figure> with the <figcaption> as a
      sibling inside the wrapper (figcaption is not a valid child of <svg>).
      Shares the figure counter with <fig>; `<xref @fig:diagram>` resolves
      to "Figure N".
  - source: |
      <svg #fig:circle viewBox="0 0 100 100" |
      <caption | A circle drawn in SVG>
      <circle cx="50" cy="50" r="40" />
      >
    ehtml: '<figure><svg id="fig:circle" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40"></svg><figcaption><figure-label>Figure 1.</figure-label> A circle drawn in SVG</figcaption></figure>'
    notes: |
      The caption written first in the body, the SVG after it (ruled
      2026-12-22, #676): the same drawing as `caption="A circle drawn in
      SVG"`. Only the first thing in the body is the caption; a <caption>
      further down is a part of the SVG, kept as written.
interpreter_strategy: handler
handler_module: ./handlers/svg.js
handler_responsibilities:
  - Emit the <svg> element with the standard SVG attributes (width, height, viewBox).
  - Preserve the pipe-content SVG source verbatim as the rendered <svg>'s inner content.
  - When +border is set, add `frameable-border` to the class list.
  - When captioned or numbered, frame the <svg> by wrapping it in a <figure> with the <figcaption> as a sibling inside the wrapper (figcaption is not a valid child of <svg>); the figcaption carries the "Figure N." label prefix and any caption text. An <svg> with no caption and no number renders as a lone <svg>.
---

# `<svg>`

Inline SVG embedded in the document. A member of the frameable class — captionable, numberable, optionally bordered.

`<svg>` lets an author embed vector graphics directly without going through `<fig>`'s image-via-src path. The pipe content is the SVG XML source, treated as opaque (the parser does not interpret it).

## Semantic intent

SVG is a first-class web image format and a frequent academic-publishing need (diagrams, scientific plots, custom illustrations). `<svg>` provides a direct authoring surface for SVG that integrates with enscribe's frameable infrastructure for numbering and captioning.

The rendered output is HTML-native `<svg>` (which browsers handle natively). For JATS export, the SVG content lifts to `<graphic>` with appropriate referencing.

## Frameable membership

`<svg>` is a member of the frameable class — and it is the **canonical home for framed inline SVG**. It shares the figure counter with `<fig>`, `<mermaid>`, `<abc>`. The shared frameable surface attributes apply: `id`, `caption`, `border`, `numbered`. A captioned or numbered `<svg>` is framed by the ordinary frameable rule — wrapped in a `<figure>` with the `<figcaption>` inside, matching `<fig>`. A bare `<svg -numbered>` with no caption stays a lone `<svg>`.

There is **no `<fig svg>` form**: a `(svg, fig)` format-word path would be a redundant second route to the same framed inline SVG that `<svg>`-as-frameable already provides, so it was retired (#81). Inline SVG goes through `<svg>`.

## Why a handler

The handler is needed because:

- The pipe content is opaque SVG source, not parsed as enscribe.
- The frameable caption rendering needs to emit a `<figcaption>` sibling when numbered or captioned.
- The `+border` flag adds the `frameable-border` class.

## Authoring patterns

**Inline SVG.**

```
<svg viewBox="0 0 100 100" width=200 height=200 |
  <circle cx="50" cy="50" r="40" fill="blue" />
>
```

**Captioned SVG (frameable).**

```
<svg #fig:phase-diagram caption="Water's phase diagram" |
  <!-- ... SVG source ... -->
>
```

The id enables `<xref @fig:phase-diagram>` cross-references resolving to "Figure N".

**The caption first in the body.** A `<caption>` written first in the body is the drawing's caption, and the SVG follows it, on the caption's line or below it. It gives the same drawing as `caption=`.

```
<svg #fig:phase-diagram |
<caption | Water's phase diagram>
  <!-- ... SVG source ... -->
>
```

```
<svg #fig:dot viewBox="0 0 10 10" | <caption | A dot><circle cx="5" cy="5" r="4" />>
```

## Attributes

- `width`, `height`, `viewBox` — standard SVG attributes; pass through to the rendered element.
- `caption` — optional caption text, or a `<caption>` written first in the body. Frames the SVG: the `<svg>` is wrapped in a `<figure>` with the caption in a `<figcaption>` inside.
- `+border` — the frameable surface; adds `frameable-border` class.
- `+numbered` / `-numbered` — whether it is numbered in the figure count; with neither, it is numbered when it has a label (`notes/specs/interpreter.md` §3.7).

## JATS mapping

| enscribe | JATS |
|-----------|------|
| `<svg>` | `<graphic xlink:href="data:image/svg+xml;base64,…"/>` (the SVG embedded losslessly as a data URI) |
| Captioned / numbered `<svg>` | `<fig><label>N</label><caption>…</caption><graphic xlink:href="data:…"/></fig>` |

## See also

- [`<fig>`](fig.md) — image figures via src.
- [`<frame>`](frame.md) — generic frameable wrapper.
- [`<diagram>`](diagram.md) — diagrams via the Mermaid DSL (`<diagram mermaid>`) and music notation via the abc DSL (`<diagram abc>`).
