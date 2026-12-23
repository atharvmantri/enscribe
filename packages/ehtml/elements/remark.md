---
semantic_role: remark
html_name: emd-remark
category: theorem-family
id_prefix: rem
semantic_family: formal-statements
html_output:
  element: remark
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
        The remark's name, the "(…)" of "Remark (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<remark-name>`,
        inside `<remark-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this remark is numbered; with no flag, it is numbered when it
        has a label. Its own flag decides first (+numbered / -numbered, or
        numbered=true / numbered=false), then its label: the one rule of every
        counted kind (notes/specs/interpreter.md §3.7); no document setting
        counts it. It runs on its own count. Unnumbered, it still prints its
        word, "Remark.".
content:
  shape:
    contains: [block]
  becomes: children
jats_counterpart:
  element: statement
  attributes:
    content-type: remark
  notes: |
    JATS <statement content-type="remark">.
shorthand_examples:
  - source: |
      <remark | The converse does not hold in general.>
    ehtml: '<remark><remark-label>Remark.</remark-label><p>The converse does not hold in general.</p></remark>'
  - source: |
      <remark>
      The hypothesis of compactness is essential here; without it
      the conclusion fails (consider $f(x) = 1/x$ on $(0, 1]$).
      </remark>
    ehtml: |
      <remark>The hypothesis of compactness is essential here; without it the conclusion fails (consider $f(x) = 1/x$ on $(0, 1]$).</remark>
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<remark>`

A remark — a tangential observation accompanying a definition, theorem, or proof. A theorem-family element, numbered when it has a label.

## Semantic intent

`<remark>` is the LaTeX/amsthm equivalent for the remark theorem-style environment. Rhetorically: an aside about a definition or result — a clarification, a warning, a comment on related work — that the author wants to set apart visually but does not number for cross-reference.

The element is block-level; its content is body content directly.

## Numbering

`<remark>` is numbered by the one rule of every counted kind (`notes/specs/interpreter.md` §3.7): its flag, then its label (a remark has no document setting). A remark with no label is not numbered, as amsthm's remark family is not, and its head reads "Remark." (or "Remark (Name)." with the optional `name` kwarg); a labelled one reads "Remark 1.".

## JATS mapping

| enscribe | JATS |
|---|---|
| `<remark>` | `<statement content-type="remark">` |

## See also

- [`<theorem>`](theorem.md) — anchor element; full design notes.
- [`<aside>`](aside.md) — for tangential content with different rhetorical framing (not part of the theorem family).
