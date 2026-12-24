---
semantic_role: list
html_name: ul
category: block-prose
semantic_family: primary-prose
html_output:
  element: ul
  is_html_native: true
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  booleans:
    ordered:
      default: false
      html_name: ol
      notes: |
        An ordered list: `<list ordered>`, or `+ordered`. In HTML the flag is the element's name: an
        ordered list is <ol>, any other <ul> (packages/ehtml/SPEC.md, the html_name field).
    reversed:
      default: false
      notes: |
        An ordered list numbered downward. HTML's own boolean attribute on <ol>.
  kwargs:
    start:
      maps_to: start
      notes: |
        The number of an ordered list's first item. HTML's own attribute on <ol>.
    marker:
      maps_to: style
      values: [none, disc, circle, square, decimal, decimal-leading-zero, lower-alpha, lower-latin, upper-alpha, upper-latin, lower-roman, upper-roman, lower-greek]
      notes: |
        The marker's style, a CSS list-style-type (decimal, lower-roman, upper-alpha, disc, …), on
        any list, written as the list's style="list-style-type: …". A value outside these is said, and
        the list keeps the browser's own marker. A marker HTML's type can say (1, a, A, i, I) is written
        type in a document written in HTML (notes/specs/ehtml-spelling.md).
content:
  shape:
    contains: [block]
  becomes: children
  notes: |
    The list's items, each an <li>, begun by a marker: `<li>`, the `<->` and `<*>` signs, or
    Markdown's `-` and `*`, or written `<li | …>`. An item holds what follows its marker, up to
    the next item's start or </list>, a nested <list> included (notes/specs/lists.md). The gate makes every
    spelling one shape: the <list> holds only <li> tags.
interpreter_strategy: handler
handler_module: ./handlers/list.js
html_counterparts:
  ul: { what: a list, write: "<list><li> …</list>" }
  ol: { what: a numbered list, write: "<list ordered><li> …</list>" }
jats_counterpart:
  element: list
  notes: |
    JATS <list list-type="bullet|order"> with a <list-item> for each item.
shorthand_examples:
  - source: |
      <list>
      <li> green
      <li> black
      </list>
    ehtml: |
      <ul>
        <li>green</li>
        <li>black</li>
      </ul>
    notes: |
      A list of two items. Markdown's `- green` and `- black` make the same list.
  - source: |
      <list ordered start=3>
      <li> first
      <li> second
      </list>
    ehtml: |
      <ol start="3">
        <li>first</li>
        <li>second</li>
      </ol>
    notes: |
      An ordered list whose first item is numbered 3.
---

# list

A list of items: `<list>`, or `<list ordered>` for a numbered one. Each item is begun by a marker. The
gate makes every spelling one shape, a `<list>` holding an `<li>` for each item, so a list written with
`<list>`, with the signs or with Markdown's `-` is one list (`notes/specs/lists.md`). In HTML, a list is `<ul>`, or `<ol>` when it
is ordered, with an `<li>` for each item (`notes/specs/ehtml-spelling.md`).
