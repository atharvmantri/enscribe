---
semantic_role: aside
html_name: emd-aside
category: block-prose
id_prefix: box
semantic_family: aside
html_output:
  element: aside
  is_html_native: true
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    type:
      maps_to: data-aside-type
      values: [note, sidebar, callout, warning, tip, info, caution]
      notes: |
        Optional classification of the aside's role. Affects rendering
        (callouts get visual emphasis; sidebars get layout treatment).
        Maps to JATS via boxed-text content-type at export.
    title:
      role: content
      lifts_to_child: title
      notes: |
        The title at the top of the aside (the frameable title-top convention, #31);
        like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference. `title="…"` and a <title> child are read alike
        (notes/specs/recursive-content-spec.md, "Attributes that are content").
    caption:
      role: content
      lifts_to_child: caption
      notes: |
        The caption at the foot of the aside (frameable caption-bottom convention,
        #31), with the "Box N." label folded in when numbered; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference.
        `caption="…"` and a <caption> child are read alike (notes/specs/recursive-content-spec.md, "Attributes that are content").
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this aside is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-boxes />`, or
        `number-boxes=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). A numbered aside counts in its
        OWN "Box N" series (the `box` counter, xref-prefix `box`), not the figure
        counter.
    border:
      handled_by: handler
      default: true
      notes: |
        Frameable surface (#31). **On by default for boxed prose** — the
        visual box is the point of a callout / sidebar. Use -border to
        suppress the outline.
content:
  shape:
    contains: [block, section]
  becomes: children
jats_counterpart:
  element: boxed-text
  notes: |
    All <aside> variants map to JATS <boxed-text>. The exporter sets
    content-type based on the type kwarg (e.g., type=note becomes
    <boxed-text content-type="note">). Default (no type) maps to
    <boxed-text content-type="aside">. JATS <notes> is reserved for
    document-level collected footnotes — see <note-list>, not <aside>.
shorthand_examples:
  - source: '<aside | A side note about the elephant.>'
    ehtml: '<aside class="frameable-border"><p>A side note about the elephant.</p></aside>'
  - source: '<aside type=warning .important | Be careful here.>'
    ehtml: '<aside class="important frameable-border" data-aside-type="warning"><p>Be careful here.</p></aside>'
  - source: |
      <aside type=callout |
      This is a multi-line callout.

      It can contain multiple paragraphs and other content like
      <strong | emphasis> and inline references.
      >
    ehtml: '<aside class="frameable-border" data-aside-type="callout"><p>This is a multi-line callout.</p><p>It can contain multiple paragraphs and other content like <strong>emphasis</strong> and inline references.</p></aside>'
interpreter_strategy: handler
handler_module: ./handlers/aside.js
---

# `<aside>`

An aside is content tangentially related to the surrounding prose — notes, sidebars, callouts, warnings, tips, tangential observations. Content the reader can skip without losing the main thread.

## Semantic intent

Use `<aside>` for any content the reader can skip without losing the main argument. Footnote-style remarks, sidebars commenting on the main text, callouts emphasizing important points, warnings or tips for the reader. The element is HTML-native and matches HTML5's semantic intent for `<aside>`.

The optional `type` kwarg classifies the aside, which:

- Affects styling (callouts get visual emphasis; sidebars get layout treatment).
- Determines JATS export — all variants map to `<boxed-text>` with `content-type` reflecting the type kwarg (e.g., `<boxed-text content-type="note">`, `<boxed-text content-type="callout">`).
- Allows tooling to filter or enumerate (find all warnings; list all sidebars).

## Content

Asides contain prose. Like other prose-bearing elements, content is recursively parsed: nested enscribe constructs, markdown idioms, and inline elements all work normally.

Asides can be inline (single-line) or block-level (multi-line, multi-paragraph).

## Attributes

`type` indicates the aside's role:

- `note` — footnote-style commentary. Renders compactly; maps to `<boxed-text content-type="note">` in JATS.
- `sidebar` — layout sidebar; commentary running parallel to main text.
- `callout` — visually-distinct emphasized content.
- `warning` — alert about a potential problem.
- `tip` — suggestion or recommendation.
- `info` — informational note.
- `caution` — caution about a subtle issue.

If no type is specified, the aside renders as a generic aside without specific styling.

## JATS mapping

The mapping depends on the type:

| enscribe | JATS |
|-----------|------|
| `<aside>` (no type) | `<boxed-text content-type="aside">` |
| `<aside type=note>` | `<boxed-text content-type="note">` |
| `<aside type=sidebar>` | `<boxed-text content-type="sidebar">` |
| `<aside type=callout>` | `<boxed-text content-type="callout">` |
| `<aside type=warning>` | `<boxed-text content-type="warning">` |
| `<aside type=tip>` | `<boxed-text content-type="tip">` |
| `<aside type=info>` | `<boxed-text content-type="info">` |
| `<aside type=caution>` | `<boxed-text content-type="caution">` |

The JATS exporter handles the dispatch mechanically based on the type value.

## Authoring patterns

**Inline aside.**

```
<aside | A brief side note.>
```

**Aside with classification.**

```
<aside type=warning | This is a warning the reader should heed.>
```

**Multi-paragraph aside.**

```
<aside type=callout |
The first paragraph of the callout.

The second paragraph of the callout.
>
```

**Aside with id and classes.**

```
<aside #footnote-1 type=note .scholarly | Detailed scholarly note.>
```

## Render-mode lowering

`<aside>` is HTML-native and doesn't need lowering. The `data-aside-type` attribute is preserved as-is.

CSS rules can target `aside[data-aside-type="warning"]`, `aside[data-aside-type="callout"]`, etc. for visual distinction.

## See also

- [`<note>`](note.md) — for inline footnotes (single citations or brief remarks).
- [`<note-list>`](note-list.md) — for collected end-of-document notes.
- [`<blockquote>`](blockquote.md) — for quoted content (different semantic role).
