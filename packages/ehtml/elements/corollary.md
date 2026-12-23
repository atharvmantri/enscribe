---
semantic_role: corollary
html_name: emd-corollary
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
      role: content
      lifts_to_child: name
      notes: |
        The corollary's name, the "(…)" of "Corollary 1 (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<corollary-name>`,
        inside `<corollary-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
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
