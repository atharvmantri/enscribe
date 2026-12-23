---
semantic_role: lemma
html_name: emd-lemma
category: theorem-family
id_prefix: lem
semantic_family: formal-statements
html_output:
  element: lemma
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
        The lemma's name, the "(…)" of "Lemma 1 (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<lemma-name>`,
        inside `<lemma-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this lemma is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-theorems />`, or
        `number-theorems=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It shares one count with
        theorem, corollary and proposition.
content:
  shape:
    contains: [block]
  becomes: children
  notes: |
    Body content directly (no internal element parts), per the
    theorem-family convention.
jats_counterpart:
  element: statement
  attributes:
    content-type: lemma
  notes: |
    JATS <statement content-type="lemma">. The Phase-2 handler
    constructs <label> and (when `name` is set) <title> at export.
shorthand_examples:
  - source: |
      <lemma #lem:max | Every continuous function on a compact set attains its maximum.>
    ehtml: '<lemma id="lem:max"><lemma-label>Lemma 1.</lemma-label><p>Every continuous function on a compact set attains its maximum.</p></lemma>'
  - source: |
      <lemma name="Zorn" #lem:zorn>
      Every non-empty partially-ordered set in which every chain has
      an upper bound contains a maximal element.
      </lemma>
    ehtml: '<lemma id="lem:zorn"><lemma-label>Lemma 1 (<lemma-name>Zorn</lemma-name>).</lemma-label><p>Every non-empty partially-ordered set in which every chain has an upper bound contains a maximal element.</p></lemma>'
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<lemma>`

A lemma — an auxiliary proposition, typically used as a stepping stone toward a theorem's proof. A sibling of `<theorem>` in the propositional theorem family.

## Semantic intent

`<lemma>` is the LaTeX/amsthm equivalent for the lemma theorem-style environment. It is rhetorically distinct from `<theorem>` (lemmas are subsidiary; theorems are the main results) but structurally identical and shares the same numbering counter.

The element is block-level; its content is body content directly, with no internal parts. The optional `name` kwarg becomes the "(Name)" suffix to the rendered label.

## Numbering

`<lemma>` shares its counter with `<theorem>`, `<corollary>`, and `<proposition>` — the four propositional theorem-family elements run on one document-wide sequence. See `<theorem>` for the convention's full rationale.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<lemma>` | `<statement content-type="lemma">` |
| `name` kwarg | `<title>` inside `<statement>` |
| Body content | `<p>` paragraphs inside `<statement>` |

## See also

- [`<theorem>`](theorem.md) — the anchor element for the theorem family; full design notes.
- [`<corollary>`](corollary.md), [`<proposition>`](proposition.md) — siblings sharing the propositional counter.
- [`<proof>`](proof.md) — the peer element for proofs (not a child of `<lemma>`).
