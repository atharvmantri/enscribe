---
semantic_role: definition
html_name: emd-definition
category: theorem-family
id_prefix: def
semantic_family: formal-statements
html_output:
  element: definition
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
        The definition's name, the "(…)" of "Definition 1 (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<definition-name>`,
        inside `<definition-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this definition is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-definitions />`, or
        `number-definitions=false`), then its label: the one rule of every
        counted kind (notes/specs/interpreter.md §3.7). It runs on its own
        count.
content:
  shape:
    contains: [block]
  becomes: children
jats_counterpart:
  element: statement
  attributes:
    content-type: definition
  notes: |
    JATS <statement content-type="definition">.
shorthand_examples:
  - source: |
      <definition #def:group | A *group* is a set with an associative binary operation, identity, and inverses.>
    ehtml: '<definition id="def:group"><definition-label>Definition 1.</definition-label><p>A <i>group</i> is a set with an associative binary operation, identity, and inverses.</p></definition>'
  - source: |
      <definition name="Group" #def:group>
      A *group* is a set $G$ together with a binary operation
      $\cdot$ satisfying associativity, identity, and inverses.
      </definition>
    ehtml: |
      <definition id="def:group"><definition-label>Definition 1 (<definition-name>Group</definition-name>).</definition-label><p>A <i>group</i> is a set $G$ together with a binary operation $\cdot$ satisfying associativity, identity, and inverses.</p></definition>
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<definition>`

A definition — a formal introduction of a mathematical term and its meaning. A theorem-family element with its own numbering counter (rhetorically distinct from the propositional family).

## Semantic intent

`<definition>` is the LaTeX/amsthm equivalent for the definition theorem-style environment. Rhetorically distinct from the propositional family (`<theorem>`, `<lemma>`, etc.) — definitions introduce terms rather than assert truths — and consequently runs on its own counter.

The element is block-level; its content is body content directly. The defined term typically appears in emphasis (`*term*`) within the definition body.

## Numbering

`<definition>` has **its own counter**, separate from the propositional theorem-family. The amsthm convention: definitions are numbered in their own sequence ("Definition 1, Definition 2, …") rather than mixing with theorems.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<definition>` | `<statement content-type="definition">` |

## See also

- [`<theorem>`](theorem.md) — anchor element for the theorem family; full design notes.
- [`<example>`](example.md) — also runs on its own counter (rhetorically parallel: definition-and-example clusters in many texts).
