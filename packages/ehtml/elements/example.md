---
semantic_role: example
category: theorem-family
id_prefix: ex
semantic_family: formal-statements
html_output:
  element: example
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    name:
      maps_to: data-name
      notes: |
        Optional name suffix for the example's label.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this example is numbered: the one rule of every counted kind
        (notes/specs/interpreter.md §3.7). Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-examples />`, or
        `number-examples=false`), then its label: with neither, a example is
        numbered when it has a label, and not otherwise. It runs on its own
        count.
content:
  shape:
    contains: [block]
  becomes: children
jats_counterpart:
  element: statement
  attributes:
    content-type: example
  notes: |
    JATS <statement content-type="example">.
shorthand_examples:
  - source: |
      <example #ex:addition | The integers under addition form a group.>
    ehtml: '<example id="ex:addition"><example-label>Example 1.</example-label><p>The integers under addition form a group.</p></example>'
  - source: |
      <example #ex:integers>
      The integers $\mathbb{Z}$ under addition form a group: the
      operation is associative, $0$ is the identity, and every
      integer has an additive inverse.
      </example>
    ehtml: |
      <example id="ex:integers">The integers $\mathbb{Z}$ under addition form a group: the operation is associative, $0$ is the identity, and every integer has an additive inverse.</example>
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<example>`

An example — a concrete illustration, typically following a definition or theorem. A theorem-family element with its own numbering counter.

## Semantic intent

`<example>` is the LaTeX/amsthm equivalent for the example theorem-style environment. Rhetorically: a worked instance demonstrating a definition, theorem, or technique.

The element is block-level; its content is body content directly. Examples often follow definitions or theorems and illustrate them.

## Numbering

`<example>` has **its own counter**, separate from the propositional theorem-family and from the definition counter. The amsthm convention: examples are numbered in their own sequence ("Example 1, Example 2, …").

## JATS mapping

| enscribe | JATS |
|---|---|
| `<example>` | `<statement content-type="example">` |

## See also

- [`<theorem>`](theorem.md) — anchor element; full design notes.
- [`<definition>`](definition.md) — the typical preceding element.
- [`<remark>`](remark.md) — for tangential observations rather than worked instances.
