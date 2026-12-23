---
semantic_role: caption
html_name: emd-caption
category: frameables
semantic_family: exhibit
html_output:
  element: caption
  is_html_native: true
  default_attributes: {}
  notes: |
    `<caption>` is the canonical child-tag authoring form for a frameable's
    caption (Phase 3 slice 3c). The frameable handler consumes it and renders
    it as the wrapper-appropriate element — `<figcaption>` inside a figure /
    svg / frame, `<caption>` inside a table. A `caption=` kwarg is read as this
    child, as content, where the content of tags is read
    (notes/specs/recursive-content-spec.md, "Attributes that are content"), so
    every frameable receives one shape: in its content, or carried beside a body
    kept as written (`parts`).
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
content:
  shape:
    contains: [block]
  becomes: children
  notes: |
    A caption is flow content: it can hold one or several paragraphs (and
    block content). Per the single-paragraph wrapping rule
    (notes/specs/shape-tokens.md "Content model and single-paragraph
    wrapping"), `contains: [block]` classifies it as flow, so a
    single-paragraph caption WRAPS in `<p>` — identical to the
    multi-paragraph case, and identical across both authoring forms (the
    `<caption>` child tag and the legacy pipe-content-as-caption fallback),
    which both route through the one parse-time content-model gate. That
    is the tree: on the page, a caption of one paragraph stands on its
    label's line ("Figure 3. Compilation flow"), its words with no `<p>` of
    their own, for every exhibit; several paragraphs keep them
    (notes/specs/frameable.md, "Rendering and the build").
jats_counterpart:
  element: caption
  notes: |
    JATS models a float caption as <caption> (containing <title>? and
    <p>+), inside <fig> / <table-wrap>. The flow content model here matches
    JATS's <p>-bearing caption.
shorthand_examples:
  - source: |
      <svg #fig:dot viewBox="0 0 10 10" | <caption | A dot, drawn in SVG><circle cx="5" cy="5" r="4" />>
    ehtml: '<figure><svg id="fig:dot" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"></svg><figcaption><figure-label>Figure 1.</figure-label> A dot, drawn in SVG</figcaption></figure>'
    notes: |
      A <caption> written first in a drawing's body is its caption, and the
      SVG follows it, on the same line here. A table, a diagram and a
      minipage take their caption the same way (ruled 2026-12-22, #676).
interpreter_strategy: schema
---

A frameable's caption — the descriptive text rendered with a figure, table, or
other [[frame]]. The canonical authoring form is a `<caption>` child tag; the
legacy `<fig src=… | caption text>` pipe-content form is also accepted.

An exhibit whose body is kept as written takes the `<caption>` written first in
its body as its caption: a table, a drawing (`<svg>`), a diagram and a minipage.
The caption must be a whole tag, and the rest of the body follows it, on the
caption's line or below it. `caption="…"` gives the same caption. An exhibit has
one caption: with both written, Enscribe shows the attribute's and warns that
the other is not shown (`notes/specs/frameable.md`, "What a frameable holds
beside its caption"; #676).

A caption's content model is **flow** (it can hold paragraphs and block
content), so a single-paragraph caption wraps in `<p>` for consistency with the
multi-paragraph case — and both authoring forms produce identical caption
content, because both are decided by the one parse-time content-model gate
rather than a per-form rule. That is the tree. On the page, a caption of one
paragraph stands on its label's line, "Figure 3. Compilation flow", for every
exhibit; a caption of several paragraphs keeps them.
