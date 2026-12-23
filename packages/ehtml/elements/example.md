---
semantic_role: example
html_name: emd-example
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
      role: content
      lifts_to_child: name
      notes: |
        The example's name, the "(…)" of "Example 1 (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<example-name>`,
        inside `<example-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this example is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-examples />`, or
        `number-examples=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It runs on its own count.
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
