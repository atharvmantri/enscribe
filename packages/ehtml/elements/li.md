---
semantic_role: list-item
html_name: li
category: block-prose
semantic_family: primary-prose
html_output:
  element: li
  is_html_native: true
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
content:
  shape:
    contains: [inline, block]
  becomes: children
  notes: |
    What follows the item's marker, up to the next item's start or </list>: its words, and
    any block after them, a nested <list> included. An item of exactly one paragraph shows it bare, beside any
    other block it holds; an item of more shows each paragraph in <p> (the tight/loose state,
    notes/specs/shape-tokens.md). It holds no heading: one written in it is shown as a line.
interpreter_strategy: handler
handler_module: ./handlers/li.js
jats_counterpart:
  element: list-item
  notes: |
    JATS <list-item>, inside the <list> its <list> becomes. JATS writes each paragraph of an
    item in <p>.
shorthand_examples:
  - source: |
      <list>
      <li> green
      <li | black>
      </list>
    ehtml: |
      <ul>
        <li>green</li>
        <li>black</li>
      </ul>
    notes: |
      Two items: one begun by its marker, one written with its words after a bar. Markdown's
      `- green` makes the same item.
---

# li

An item of a list. It is begun by a marker: `<li>`, the signs `<->` and `<*>`, or Markdown's `-`
and `*`; `<li | words>` writes its words after a bar. Every spelling is the one `<li>` tag after
the gate, inside the `<list>` that holds it (`notes/specs/lists.md`). An item stands only in a
list: outside one it is said, and shown as it was written. In HTML an item is `<li>`.
