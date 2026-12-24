---
semantic_role: figure
html_name: emd-fig
html_counterparts:
  img: { what: a picture, write: "<fig src={src} | …>" }
category: frameables
id_prefix: fig
semantic_family: exhibit
html_output:
  element: fig
  is_html_native: true
  default_attributes: {}
  notes: |
    Figures are HTML-shaped at eHTML (#147): the rendered eHTML
    element is the HTML5-native `<figure>`. The figure handler
    hardcodes its output tagName to `'figure'`,
    so `is_html_native: true` describes that rendered element — the same
    way `<table>` / `<svg>` / `<aside>` are native handler-strategy
    frameables. `html_output.element` retains `fig` as the vocab key
    (the filename stem) and the interpreter's dispatch name: schema-
    strategy entries derive the output tagName from this field, but
    handler-strategy entries control the output tagName in the handler,
    so for `<fig>` this field is the keying signal only, not the
    rendered element. `fig` is also the JATS export target (see
    `jats_counterpart` below); `<figure>` is the canonical HTML /
    authoring name.
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
    notes: |
      Placed on the <figure>. A figure marked `logo` shows a one-colour mark: on a
      dark page the stylesheet draws its picture light (render-quality RQ-FRM-S8,
      #829). A picture in several colours is not marked, since its colours would
      be inverted too.
  kwargs:
    src:
      handled_by: handler
      notes: |
        URL of an image to embed. The handler generates an <img> child
        element from this kwarg. When src is present, the figure renders
        as an image with a caption. A picture in PDF, which no browser shows,
        is shown from the SVG a build makes of it, named for it
        (`contour.pdf` is shown as `contour.pdf.svg`; delivery-modes.md,
        "A picture in PDF").

        Asset reference (#190): when src is `@id` it pulls in an asset
        declared inside `<data>`, either embedded —
        `<fig #id png>base64</fig>` (the format flag is one of png, jpg,
        jpeg, svg, gif, webp) — or external — `<fig #id src="path" />`. An
        embedded reference resolves to a `data:<mime>;base64,…` URI; an
        external one resolves to the declared path (rebased master-relative
        for a cross-file child) as a plain `<img src="path">`. The placed
        figure adopts the id, so it numbers and cross-references (`<xref @id>`)
        as that id; the `<data>` declaration itself renders nothing.
        Re-placing one asset is legitimate — each `<fig src="@id" />` renders
        and numbers, but only the first adopts the id (the cross-reference
        anchor); give a later placement its own `#id` to reference it. An
        unresolved `@id`, or an embedded format outside the list above,
        renders a visible asset-error rather than a broken image. Assets
        merge project-wide across an assembled document; the same id declared
        in two `<data>` blocks is last-wins with a visible collision flag.
        (JATS `<graphic>` export of assets is done — an embedded asset
        projects to a `data:` URI, an external one to its file path,
        packaged into an `assets/` dir on `export-jats --package`;
        DTD-valid. The opaque-store design is `notes/specs/data-store.md`.)
    alt:
      handled_by: handler
      notes: |
        Alt text for the generated <img> when src is present. Recommended
        for accessibility but not required: when alt is not specified, the
        handler falls back to the figcaption text. Ignored when src is
        absent.
    align:
      maps_to: data-align
      values: [left, right, center, full-width]
      notes: |
        Where the picture stands in the column, with no text flowing
        beside it. It is centred (center, the default), at the column's
        left or right edge, or as wide as the column (full-width, whatever
        `width` says). It places the picture on the page; what each export
        does with it is in the interchange tables. On a figure with no
        picture, the run says that it places a picture and this figure has
        none (render-quality RQ-FRM-S9, #832).
    width:
      maps_to: data-width
      notes: |
        The picture's width, as a share of the column or as a length. `50%`
        is half of the column; a length is in `cm`, `mm`, `in`, `pt`, `pc`,
        `px` or `em` (`5cm`, `300px`), the lengths a page and the files an
        export writes both carry, and a bare number is pixels. The picture
        takes it, not its caption, and it is never wider than the column,
        so on a phone a share shrinks with the screen. Anything else, and a
        width of zero, is not a width: the run says so, and the picture
        keeps its own size. On a figure with no picture, the run says that
        the width sizes a picture and this figure has none; beside
        `align=full-width` it is not used, and the run says so
        (render-quality RQ-FRM-M11, RQ-FRM-S9, #832).
    type:
      maps_to: data-figure-type
      values: [image, table, code, equation, diagram, multi-part, other]
      notes: |
        Optional classification of the figure's content. Maps to JATS
        fig content-type or to wrapping element choices.
    caption:
      role: content
      lifts_to_child: caption
      notes: |
        The figure's caption; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#515).
        `caption="…"` is read as the same words in a `<caption>` child are
        (notes/specs/recursive-content-spec.md, "Attributes that are content"), so
        `caption="Cost in $\alpha$ units"` sets α. With a caption given either way,
        the pipe content is the figure's body, placed after the `<img>` and before the
        caption. With no caption given, the pipe content is the caption (the
        figure-as-pipe-caption form).
    title:
      role: content
      lifts_to_child: title
      notes: |
        The figure's title, at its head; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#515).
        `title="…"` is read as the same words in a `<title>` child are
        (notes/specs/recursive-content-spec.md, "Attributes that are content").
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this figure is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-figures />`, or
        `number-figures=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It counts in the document's
        figure sequence.
    border:
      handled_by: handler
      default: false
      notes: |
        The frameable surface. When +border is set, the rendered
        <figure> gains the `frameable-border` class so theme stylesheets
        can draw the outline box per the frameable convention. Off by
        default.
content:
  shape:
    contains: [block]
  becomes: figcaption
  notes: |
    With no caption given apart (no `caption=`, no <caption> child), the
    pipe content is the caption: it becomes the <figcaption>, beside the
    auto-generated <img> when src is present. With a caption given apart,
    the pipe content is the figure's body (a table, a code block, an
    equation, words), placed after the <img> and before the <figcaption>.
jats_counterpart:
  element: fig
  attributes:
    fig-type: from type
  notes: |
    JATS <fig> wraps <graphic> (the image) and <caption>. When src is
    present, the exporter generates <graphic xlink:href="..."> from the
    src kwarg. The figcaption becomes <caption>. The fig-type attribute
    maps from enscribe's type kwarg. On `export-jats --package` an external
    file src is copied into the package's assets/ dir and its xlink:href
    rewritten to assets/<name> (inline SVG and embedded base64 stay inline,
    already self-contained); lone-file export leaves the href as-authored.
shorthand_expansions:
  - shorthand: figure
    expands_to: fig
    notes: |
      `<figure>` is an accepted authoring alias for the canonical
      `<fig>`, recorded in `DESIGN.md` §"Frameable elements: a shared
      capability". The normalize-to-canonical gate rewrites
      `<figure>`-authored node tagnames to `fig` before downstream
      plugins run, so the entire pipeline below the gate sees the
      canonical name. Both shorthand_expansions (this vocab-level
      alias) and the gate rewrite exist together because they serve
      different needs: the vocab alias makes `<figure>` survive a
      bypass of the gate (defensive), and the gate rewrite ensures
      tagname-keyed downstream lookups (NUMBERED_TAGNAMES, handler
      routing) see the single canonical name.
shorthand_examples:
  - source: '<fig #fig:elephant src=elephant.jpg | An adult African elephant.>'
    ehtml: '<figure id="fig:elephant"><img alt="An adult African elephant." src="elephant.jpg"><figcaption><figure-label>Figure 1.</figure-label> An adult African elephant.</figcaption></figure>'
    notes: |
      The simplest case. The src kwarg generates the <img>; the pipe
      content generates the figcaption. The alt text defaults to the
      figcaption text when not specified explicitly. The eHTML
      element is HTML-native <figure> (not the custom-element <fig>)
      because the HTML rendering surface is the HTML5 native element
      while the enscribe canonical name follows JATS's shorter <fig>.
      A picture in PDF, such as src=contour.pdf, is shown from the SVG
      a build makes of its first page, contour.pdf.svg, since a browser
      does not show a PDF as a picture; the build needs Poppler's
      pdftocairo for it.
  - source: '<figure #fig:elephant src=elephant.jpg | An adult African elephant.>'
    ehtml: '<figure id="fig:elephant"><img alt="An adult African elephant." src="elephant.jpg"><figcaption><figure-label>Figure 1.</figure-label> An adult African elephant.</figcaption></figure>'
    notes: |
      `<figure>` is the authoring alias. The normalize-to-canonical gate rewrites the
      tagname to `fig` early; the rendered output is the same.
  - source: '<fig #elephant src=elephant.jpg align=right alt="A photograph of an elephant" | An adult African elephant photographed in Tanzania.>'
    ehtml: '<figure data-align="right" id="elephant"><img alt="A photograph of an elephant" src="elephant.jpg"><figcaption><figure-label>Figure 1.</figure-label> An adult African elephant photographed in Tanzania.</figcaption></figure>'
    notes: |
      The `id` enables cross-referencing with `<xref @elephant>` (or the
      canonical `<xref @fig:elephant>` colon-prefix form). Numbered by its
      label; the figcaption gets a "Figure N." label span prepended.
  - source: '<fig src=elephant.jpg width=50% | An adult African elephant, half as wide as the column.>'
    ehtml: '<figure data-width="50%"><img alt="An adult African elephant, half as wide as the column." src="elephant.jpg" style="--enscribe-picture-width: 50%"><figcaption>An adult African elephant, half as wide as the column.</figcaption></figure>'
    notes: |
      `width=50%` gives the picture half the column's width; its caption
      keeps the column's. The width rides the <img> as one custom property,
      which the stylesheet applies; `data-width` keeps the document's word.
      With no label it has no number.
  - source: |
      <fig #revenue-table type=table |
      <table>
        <tr><th>Quarter</th><th>Revenue</th></tr>
        <tr><td>Q1</td><td>$100M</td></tr>
        <tr><td>Q2</td><td>$120M</td></tr>
      </table>
      Quarterly revenue for fiscal year 2024.
      >
    ehtml: '<figure data-figure-type="table" id="revenue-table"><figcaption><figure-label>Figure 1.</figure-label><table><tbody><tr><th>Quarter</th><th>Revenue</th></tr><tr><td>Q1</td><td>$100M</td></tr><tr><td>Q2</td><td>$120M</td></tr></tbody></table><p>Quarterly revenue for fiscal year 2024.</p></figcaption></figure>'
    notes: |
      A figure without src and with no caption given apart: everything it
      holds is its caption, the table included. To make the table the
      figure's body and the line its caption, give the caption apart
      (`caption=` or a <caption> child).
  - source: '<fig #fig:herd src=elephant.jpg caption="An adult African elephant." | Photographed in Tanzania in the dry season.>'
    ehtml: '<figure id="fig:herd"><img alt="An adult African elephant." src="elephant.jpg"><p>Photographed in Tanzania in the dry season.</p><figcaption><figure-label>Figure 1.</figure-label> An adult African elephant.</figcaption></figure>'
    notes: |
      A caption given apart (`caption=`, or a <caption> child): the pipe
      content is the figure's body, placed after the <img> and before the
      figcaption (#653). With no caption given apart, the same words would
      be the caption.
interpreter_strategy: handler
handler_module: ./handlers/figure.js
handler_responsibilities:
  - Generate <img> child element when src kwarg is present.
  - Use alt kwarg as the img's alt attribute, or fall back to the figcaption text.
  - With no caption given apart, wrap the pipe content as the <figcaption>.
  - With a caption given apart, place the pipe content (tables, code blocks, equations, words) as direct children after the <img> and before the figcaption.
  - Handle the type kwarg by setting data-figure-type and potentially adjusting the wrapping.
  - When +border is set, add `frameable-border` to the rendered class list (the frameable surface).
  - Prepend "Figure N." label span to the figcaption when computedNumber is set (uses formatLabel helper).
---

# `<fig>`

A figure represents self-contained content referenced from the main flow — typically an image with a caption, but also tables, code blocks, equations, or any other content worthy of being captioned and numbered.

Under the HTML-shaped direction (#147), the canonical eHTML element for figures is the HTML-native `<figure>` — figures are the second migrated group after lists. This entry is keyed `fig`: the JATS-aligned name is retained as the vocab key, the interpreter's dispatch name, and the JATS export target, while `<fig>` and `<figure>` are both accepted authoring forms. Both authoring forms normalize to the same eHTML AST (the gate rewrites `<figure>` to the `fig` dispatch node) and render to the same HTML-native `<figure>`.

## Semantic intent

`<fig>` is the canonical academic-publishing "figure" — self-contained content set apart from the main flow with a caption. The semantic role aligns with academic writing's broad use of "figure" to mean any captioned object: images, tables, equations, diagrams, code listings.

The element does double duty:

- For images, `<fig>` wraps an `<img>` (auto-generated from the `src` kwarg) plus a `<figcaption>`.
- For non-image content (tables, code, equations), `<fig>` wraps the content plus a `<figcaption>`.

Both cases produce semantically rich HTML that browsers and screen readers handle natively. The rendered HTML uses HTML5's native `<figure>` element.

## The `<fig>` / `<figure>` names

`<figure>` is the canonical HTML-native eHTML element for figures (#147); `<fig>` is retained as the JATS-aligned name in three roles — the vocabulary key, the interpreter's dispatch name, and the JATS export target — and `<fig>` also stays an accepted authoring shorthand. The two names coexist because:

- HTML5 uses `<figure>` natively, so it is the natural canonical element under the HTML-shaped direction, and authors coming from HTML type it directly.
- JATS uses `<fig>` for the same element, so keeping `fig` as the export name and the internal key keeps the export close to pass-through.

The normalize-to-canonical gate rewrites authored `<figure>` to the `fig` dispatch node before any downstream plugin runs (the figure handler then emits HTML-native `<figure>`); the vocabulary entry's `shorthand_expansions` registers `<figure>` as an alias as a secondary safety net. Making the internal dispatch name follow the `<figure>` canonical is a deferred follow-on — it touches the gate's rewrite direction and the tagname-keyed lookups, so it is sequenced separately from this metadata/spec migration.

## Frameable membership

`<fig>` is a member of the frameable class. The shared frameable surface attributes are `id`, `title`, `caption`, `border`, `numbered`. For `<fig>` specifically, the body content is the captioned material (image, table, code, etc.), the caption appears in the `<figcaption>`, and the number is folded into the figcaption as a "Figure N." prefix.

## Why a handler strategy

The `<fig>` transformation cannot be expressed as pure schema:

- The `src` kwarg generates an `<img>` child element, not just an attribute on the output.
- With no caption given apart, the pipe content becomes a `<figcaption>` child, not children of the `<figure>` directly.
- With a caption given apart, the pipe content is the figure's body, placed before the caption, as every frameable places its body.
- The `alt` kwarg, when not specified, falls back to the figcaption text — this fallback logic lives in the handler.
- The "Figure N." label is prepended to the figcaption when the figure is numbered (the frameable number-folded-into-label rendering).

The figure handler constructs the appropriate child structure based on which attributes are present and what content the figure contains.

## Authoring patterns

**Image figure (the common case).**

```
<fig src=elephant.jpg | An adult African elephant.>
```

Or the alias form:

```
<figure src=elephant.jpg | An adult African elephant.>
```

The `src` kwarg generates the `<img>`; the pipe content becomes the figcaption. If you don't specify `alt`, the figcaption text is used as the alt text — accessibility falls back to the visible caption.

**Image figure with explicit alt text.**

```
<fig src=elephant.jpg alt="A photograph of an adult elephant standing in tall grass" | An adult African elephant in Tanzania.>
```

When the alt text should be different from the visible caption (more detailed, more descriptive), set it explicitly with the `alt` kwarg.

**Image figure with id and styling.**

```
<fig #fig:elephant src=elephant.jpg align=right width=400px | An adult African elephant.>
```

The `id` enables cross-referencing with `<xref @fig:elephant>`, and numbers the figure. `align=right` puts the picture at the column's right edge, and `width=400px` makes it 400 pixels wide, never wider than the column.

**Table figure.**

```
<fig #revenue-table type=table caption="Quarterly revenue for fiscal year 2024." |
<table>
  <tr><th>Quarter</th><th>Revenue</th></tr>
  <tr><td>Q1</td><td>$100M</td></tr>
</table>
>
```

A figure without `src` whose caption is given apart: the table is its body, and the caption stands below it. Which part is the caption is one rule: a caption given apart (`caption=` or a `<caption>` child) is the caption, and everything else the figure holds is its body; with no caption given apart, everything the figure holds is its caption, a table included.

## Attributes

`src` — image URL. When present, the handler generates an `<img>` child element.

`alt` — alt text for the generated image. Recommended for accessibility. When not specified and `src` is present, the handler falls back to the figcaption text.

`align` — `left`, `right`, `center` (the default) or `full-width`: where the picture stands in the column, with no text flowing beside it; `full-width` is the column's width, whatever `width` says.

`width` — the picture's width: a share of the column (`50%`) or a length in `cm`, `mm`, `in`, `pt`, `pc`, `px` or `em` (`5cm`, `300px`; a bare number is pixels). The picture takes it, not its caption, and never more than the column.

`type` — classifies the figure's content for rendering and JATS export. Common values: `image` (default), `table`, `code`, `equation`, `diagram`, `multi-part`.

`+border` — opt-in frame outline box (the frameable surface). Off by default. When set, the rendered `<figure>` gains a `frameable-border` class.

`+numbered` / `-numbered` — whether the figure is numbered. With neither flag nor a document setting (`number-figures`), a figure is numbered when it has a label (the one rule of every counted kind, `notes/specs/interpreter.md` §3.7: its own flag, then the document's setting, then its label).

## JATS mapping

| enscribe | JATS |
|-----------|------|
| `<fig>` | `<fig>` |
| `<fig src=foo.jpg>` | `<fig><graphic xlink:href="foo.jpg" /></fig>` |
| `<figcaption>` | `<caption>` |
| `type` kwarg | `fig-type` attribute |
| `align` kwarg | (preserved as data-align; not in JATS) |
| `width` kwarg | (preserved as data-width; not in JATS) |
| `+border` flag | (preserved as data attribute; not in JATS) |

The JATS exporter dispatches based on whether `src` is present:

- With `src`: emit `<fig>` containing `<graphic xlink:href="...">` and `<caption>`.
- Without `src`: emit `<fig>` containing the captioned content and `<caption>`.

## Render-mode lowering

`<fig>` renders as HTML-native `<figure>` and `<figcaption>` — no lowering needed. Custom data attributes (`data-figure-type`, `data-align`, `data-width`) and the optional `frameable-border` class are preserved.

In render mode, the stylesheet sizes and places the picture by `data-width` and `data-align` (render-quality `RQ-FRM-S9`), and draws a border round a figure with the `frameable-border` class.

## Design context

The kwarg-vs-child-tag decision for captions follows two `DESIGN.md`
directions (§"Design directions (discovered through implementation)"):

- **"Content gets parsed; arguments don't"** — a `caption="..."`
  containing rich content (citations, math) is content wearing an
  argument's clothing and must be parsed as such.
- **"Caption-bearing elements support two equivalent forms"** — both
  the compact form (`caption="..."` kwarg) and the explicit form
  (`<caption>...</caption>` child) produce identical output: the
  attribute is read as the child of its name, as content, where the
  content of tags is read (notes/specs/recursive-content-spec.md,
  "Attributes that are content"; #515), and the handler reads that
  `<caption>` child via `extractFrameableChildren`.

The frameable shared surface itself (id, title, caption, border,
numbered) is the design recorded in `DESIGN.md`
§"Frameable elements: a shared capability".

## See also

- [`<svg>`](svg.md) — inline SVG, also frameable.
- [`<frame>`](frame.md) — the generic frameable wrapper for arbitrary content.
- [`<table>`](table.md) — captioned tables, also frameable.
- [`<code>`](code.md) — for code listings inside figures.
- [`<xref>`](xref.md) — for cross-referencing figures by id.
- [`<aside>`](aside.md) — for tangential content (figures are part of the main argument; asides are not).
