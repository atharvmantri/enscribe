---
semantic_role: lost
html_name: emd-lost
category: inline-formatting
source_position: inline
semantic_family: emphasis-and-marking
html_output:
  element: span
  is_html_native: false
  default_attributes:
    class: import-error
  notes: |
    Rendered as the import's loss flag, in the ??…?? marker family:
    <span class="import-error">??import: WHAT — WORDS (source line N)??</span>,
    with the error styling. The same flag whether the page comes from the
    import directly or from the .emd it wrote.
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    what:
      maps_to: data-what
      required: true
      notes: |
        What was lost, as the importer names it. For Pandoc's tree it is the
        kind of node, with a raw node's format (`RawInline(html)`); for JATS,
        the XML element.
    line:
      maps_to: data-source-line
      required: false
      notes: |
        The line of the source the lost thing stood on, where the importer's
        reader gives one (the JATS importer's XML parser does; Pandoc's tree
        has no positions).
content:
  shape:
    contains: [inline]
  becomes: children
  notes: |
    The words that say what was lost: the importer writes its row's message
    (for Pandoc's tree, the row of packages/ehtml/interchange/pandoc.yaml the
    node took). An author may edit or delete them.
shorthand_examples:
  - source: 'Alpha <i | bravo <lost what=RawInline(html) | Raw content written for one output format is not imported.> delta> echo.'
    ehtml: '<p>Alpha <i>bravo <span class="import-error" data-what="RawInline(html)">??import: RawInline(html) — Raw content written for one output format is not imported.??</span> delta</i> echo.</p>'
    notes: |
      A loss mark inside italic text: a real tag, so it reads back as itself
      and the italic goes on after it.
interpreter_strategy: handler
handler_module: ./handlers/lost.js
---

# `<lost>`

A loss mark: where an import could not bring something across, the imported document holds `<lost>` at that spot, saying what was lost.

## Semantic intent

An import reports every loss in its run (`enscribe import`, `enscribe import-jats`). Where the loss is of content in the reading flow (raw HTML or LaTeX written for another format, a kind of node no row of the table names, a footnote whose body cannot be found), the document also keeps a mark at the place: `<lost>`. Its `what` names the thing lost, and its content says, in the table's words, why. The page shows it as the import's flag, `??import: …??`, error-styled.

It is a real tag of the vocabulary, so the `.emd` an import writes holds it as written, an author sees it on opening the file, it reads back as itself, and it does not end a tag it stands inside. Once the author has dealt with the loss, the mark is deleted like any tag.

## Shorthand

```
Alpha <i | bravo <lost what=RawInline(html) | Raw content written for one output format is not imported.> delta> echo.
```

A loss at block position is a line holding only the mark:

```
<lost what=RawBlock(html) | Raw content written for one output format is not imported.>
```

## Not authored

An author does not write `<lost>`; an importer does. Writing one by hand shows the flag like any other.
