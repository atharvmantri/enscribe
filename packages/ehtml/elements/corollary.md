---
semantic_role: corollary
category: theorem-family
id_prefix: cor
semantic_family: formal-statements
html_output:
  element: corollary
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
        Optional name suffix for the corollary's label, parallel to
        <theorem>'s `name` kwarg.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this corollary is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-theorems />`, or
        `number-theorems=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It shares one count with
        theorem, lemma and proposition.
content:
  shape:
    contains: [block]
  becomes: children
jats_counterpart:
  element: statement
  attributes:
    content-type: corollary
  notes: |
    JATS <statement content-type="corollary">.
shorthand_examples:
  - source: |
      <corollary #cor:odd | Every prime greater than 2 is odd.>
    ehtml: '<corollary id="cor:odd"><corollary-label>Corollary 1.</corollary-label><p>Every prime greater than 2 is odd.</p></corollary>'
  - source: |
      <corollary #cor:bounded>
      Any continuous function on a closed interval is bounded.
      </corollary>
    ehtml: '<corollary id="cor:bounded"><corollary-label>Corollary 1.</corollary-label><p>Any continuous function on a closed interval is bounded.</p></corollary>'
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<corollary>`

A corollary — a proposition that follows immediately from another (typically a preceding theorem). A sibling of `<theorem>` in the propositional theorem family.

## Semantic intent

`<corollary>` is the LaTeX/amsthm equivalent for the corollary theorem-style environment. Rhetorically: a result whose proof is brief because it derives directly from a prior theorem.

The element is block-level; its content is body content directly. Numbering: shared with `<theorem>`, `<lemma>`, `<proposition>` — see `<theorem>` for the convention's full rationale.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<corollary>` | `<statement content-type="corollary">` |

## See also

- [`<theorem>`](theorem.md) — anchor element; full design notes.
- [`<lemma>`](lemma.md), [`<proposition>`](proposition.md) — siblings sharing the propositional counter.
