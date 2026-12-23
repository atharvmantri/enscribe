---
semantic_role: minipage
html_name: emd-minipage
category: frameables
id_prefix: mp
semantic_family: exhibit
html_output:
  element: minipage
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    title:
      role: content
      lifts_to_child: title
      notes: |
        The title at the top of the minipage (the frameable title-top convention);
        like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference, read as content (notes/specs/recursive-content-spec.md, "Attributes that are content"). Authored as title=: the body is
        opaque (a sealed sub-document), so the title is carried beside it, and a
        <title> written inside the pipe is part of the sealed body, not the box's
        outward title.
    caption:
      role: content
      lifts_to_child: caption
      notes: |
        The caption at the bottom of the minipage (the frameable caption-bottom
        convention), with the "Minipage N." label folded in when numbered; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference,
        read as content (notes/specs/recursive-content-spec.md, "Attributes that are content"). Given as caption= or as a
        <caption> written first in the body, the box's own document after it (ruled 2026-12-22, #676). Either way it is
        carried beside the body and is not a part of the box's document. A minipage has one caption: with caption=
        written too, a <caption> that opens the body is not shown, and is flagged.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this minipage is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-minipages />`, or
        `number-minipages=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). A numbered minipage counts in
        its OWN "Minipage N" series (the `minipage` counter, xref-prefix `mp`),
        NOT the figure counter: a sealed sub- document is distinct from a
        figure, and its private body numbering must not touch the document's
        figure sequence (#115).
    border:
      handled_by: handler
      default: true
      notes: |
        The frameable surface. **On by default for minipage** — the visual box
        is the point (a minipage sets its sealed content apart, like <frame>).
        Use -border to suppress the outline and keep only the seal. border=<name>
        selects a named look (accent / thick / dashed / subtle) and implies the
        border on (#58; see frameable.md).
content:
  becomes: sealed-subdocument
  notes: |
    The pipe content is the minipage's body — a SEALED sub-document. It is held
    opaque (the raw source string) at parse time, so the main pipeline never
    descends into it: the body's floats do not consume document counters, its
    labels never enter the document registry, and its footnotes do not bubble to
    the document. The body is processed in its OWN pipeline run with its OWN
    registry (the deferred phase), producing resolved eHTML that is spliced
    into the <figure> shell. Recursive content parsing applies INSIDE that
    sealed run, so the full enscribe vocabulary works in the body — including a
    nested <minipage>. External pulls (@src / <data>) are disallowed inside a
    minipage (a visible error, not a silent drop).
jats_counterpart:
  element: boxed-text
  attributes: {}
  notes: |
    JATS <boxed-text> is the closest counterpart — a generic boxed, set-apart
    content block — matching <frame>. A numbered minipage wraps in <fig> at
    export. The sealed body's resolved eHTML is the boxed-text content.
shorthand_examples:
  - source: '<minipage | Two panels side by side.>'
    ehtml: '<figure class="frameable-border"><p>Two panels side by side.</p></figure>'
    notes: |
      The simplest case. The handler emits a <figure> wrapper (the vocab
      html_output.element `minipage` is only the lookup key for handler-strategy
      entries — the handler controls the actual element). +border is default on
      for <minipage>, so the class appears automatically. The body renders as
      sealed eHTML.
  - source: |
      <minipage #mp:compare caption="Side-by-side comparison" |
      A figure here counts privately.

      <fig #fig:left src="left.png" | Left panel.>
      <fig #fig:right src="right.png" | Right panel.>
      >
    ehtml: '<figure class="frameable-border" id="mp:compare"><p>A figure here counts privately.</p><figure id="mp-compare-fig:left"><img alt="Left panel." src="left.png"><figcaption><figure-label>Figure 1.</figure-label> Left panel.</figcaption></figure><figure id="mp-compare-fig:right"><img alt="Right panel." src="right.png"><figcaption><figure-label>Figure 2.</figure-label> Right panel.</figcaption></figure><figcaption><minipage-label>Minipage 1.</minipage-label> Side-by-side comparison</figcaption></figure>'
    notes: |
      Numbered by its label. It counts in its own
      "Minipage N" series — `<xref @mp:compare>` resolves to "minipage 1". The two
      inner figures number 1 and 2 in the minipage's PRIVATE figure counter, NOT
      the document's: a document <fig> elsewhere is unaffected, and an outside
      `<xref @fig:left>` is a normal not-found xref-error (the seal forbids inbound
      references to the body).
  - source: |
      <minipage |
      <config number-figures />

      <fig src="left.png" | A panel.>
      >
    ehtml: '<figure class="frameable-border"><figure><img alt="A panel." src="left.png"><figcaption><figure-label>Figure 1.</figure-label> A panel.</figcaption></figure></figure>'
    notes: |
      A minipage numbers its contents by its own numbering settings. The
      document's numbering settings (`number-figures`, `number-equations`, …) do
      not reach the contents of a box; a `<config>` written inside the box sets
      them for its contents alone. Here the figure in the box is numbered, by the
      box's own setting, though it has no label.
  - source: |
      <minipage #mp:panel |
      <caption | One panel, its caption first>
      The words of the box.
      >
    ehtml: '<figure class="frameable-border" id="mp:panel"><p>The words of the box.</p><figcaption><minipage-label>Minipage 1.</minipage-label> One panel, its caption first</figcaption></figure>'
    notes: |
      The caption written first in the body, the box's document after it
      (ruled 2026-12-22, #676): the same box as `caption="One panel, its
      caption first"`. The caption is not a part of the box's document.
      Only the first thing in the body is the caption; a <caption> further
      down is a tag of the box's document.
interpreter_strategy: handler
handler_module: ./handlers/minipage.js
handler_responsibilities:
  - Emit the <minipage> wrapper element (a custom element rendered as <figure>; not HTML-native).
  - Apply `frameable-border` class by default (border flag default true).
  - Render optional title at the top and optional caption (with "Minipage N." label prefix if numbered) at the bottom.
  - Splice the sealed body's resolved eHTML (produced by the deferred phase) as the figure body.
---

# `<minipage>`

A sealed, self-contained box holding recursively-processed content — enscribe's analogue of LaTeX's `minipage`. Outwardly it is an ordinary **frameable** (id, title, caption, numbering, optional border, the `<figure>` wrapper), so it is itself cross-referenceable like any float. Inwardly its content is a **sealed sub-document**: processed in its own pipeline run with its own registry.

## Semantic intent

`<minipage>` exists for content that should be set apart AND processed in isolation — side-by-side panels, a worked example with its own figures and footnotes, a self-contained callout whose internal numbering and references must not entangle with the surrounding document. The box is the outward face; the seal is the design.

## The seal

Everything a minipage does follows from "process the body as its own sealed sub-interpret" rather than inline:

- **Inbound references are forbidden.** The body's labels stay in the child registry and never enter the document registry, so an outside `<xref>` to a body label is a normal not-found xref-error.
- **Private internal numbering.** The body numbers in its own context — a `<fig>` inside a minipage does not advance the document figure counter; it counts in the minipage's private figure sequence.
- **Box-local footnotes.** A `<note>` inside the body is collected at the minipage's own boundary (the LaTeX bottom-of-minipage behavior), not hoisted to the document's notes.
- **Nesting.** A `<minipage>` inside a minipage just recurses within the deferred phase (bounded by a nesting-depth guard).
- **The caption is outside the seal.** A caption is the box's own, not a part of its document, whether it is written as `caption=` or as a `<caption>` first in the body (ruled 2026-12-22, #676). A note in it goes to the notes of the document around the box, and a reference in it is resolved there.

## Frameable membership

`<minipage>` is a frameable member. Like `<frame>`/`<aside>` it is **bordered by default** (the box is the point), and like every counted kind it is numbered by the one rule (`notes/specs/interpreter.md` §3.7): its flag, then the document's `number-minipages`, then its label; a layout-only box has no label and no number.

A numbered minipage counts in its OWN "Minipage N" series — the `minipage` counter and the `mp` xref-prefix — not the figure counter (a sealed sub-document is distinct from a figure, and must not consume document figure numbers). `<minipage #mp:setup>` makes `<xref @mp:setup>` resolve to "minipage N".

## No external files

The body is sealed inline content with no outward pulls. `@src` / `<data>` (the embedded-asset mechanism — base64 stores or external image paths pulled via the asset store) is disallowed inside a minipage: it would be the one recursion vector through which a body could pull more source, and a minipage is meant to be self-contained. An `@src`/`<data>` inside a minipage renders a visible error, not a silent drop. (A plain `<fig src="path.png">` image is not an asset-store pull and is allowed.)

## Attributes

- `title` — optional title at the top of the box.
- `caption` — optional caption at the bottom (with "Minipage N." prefix when numbered). A `<caption>` written first in the body is the caption too, and the box's document follows it, on the caption's line or below it: `<minipage | <caption | Panels> Two panels.>`.
- `+border` / `-border` — the frameable surface. **Default: on.**
- `border=<name>` — a named border look (`accent` / `thick` / `dashed` / `subtle`); implies the border on (#58).
- `+numbered` / `-numbered` — the frameable surface. With neither, the one rule decides (`notes/specs/interpreter.md` §3.7): the document's `number-minipages`, then the box's label. A layout-only box has no label and no number.

## JATS mapping

| enscribe | JATS |
|-----------|------|
| `<minipage>` | `<boxed-text>` |
| Numbered `<minipage>` | `<fig><boxed-text/><caption/></fig>` |

## See also

- [`<frame>`](frame.md) — a generic frameable box whose body renders **inline** (not sealed); use `<frame>` when the content should share the document's numbering and references, `<minipage>` when it must be isolated.
- [`<aside>`](aside.md) — tangential boxed prose (its own "Box N" series).
- [`<fig>`](fig.md) — image figures.
