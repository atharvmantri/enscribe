---
semantic_role: theorem
html_name: emd-theorem
category: theorem-family
id_prefix: thm
semantic_family: formal-statements
html_output:
  element: theorem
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
        The theorem's name, the "(…)" of "Theorem 1 (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<theorem-name>`,
        inside `<theorem-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this theorem is numbered; with no flag and no setting for its
        kind, it is numbered when it has a label. Its own flag decides first
        (+numbered / -numbered, or numbered=true / numbered=false), then the
        document's setting for its kind (`<config number-theorems />`, or
        `number-theorems=false`), then its label: the one rule of every counted
        kind (notes/specs/interpreter.md §3.7). It shares one count with lemma,
        corollary and proposition; see "Numbering" below.
content:
  shape:
    contains: [block]
  becomes: children
  notes: |
    The theorem's body is paragraphs and inline content directly —
    no internal element parts (no <theorem-statement> wrapper). The
    LaTeX amsthm and JATS prior-art both place body content directly
    inside the theorem container.
jats_counterpart:
  element: statement
  attributes:
    content-type: theorem
  notes: |
    JATS does not have a dedicated <theorem> element; all theorem-
    family elements (theorem, lemma, corollary, proposition,
    definition, example, remark, proof) map to <statement> with a
    content-type attribute identifying the rhetorical role. JATS
    <statement> contains <label> (the prefix string like
    "Theorem 1.2:"), optional <title> (the optional name from the
    `name` kwarg), then <p> paragraphs. The Phase-2 handler
    constructs the <label> and <title> at export time; this slice
    just records the mapping.
shorthand_examples:
  - source: |
      <theorem | If $a^2 + b^2 = c^2$ then the triangle is right-angled.>
    ehtml: |
      <theorem>If $a^2 + b^2 = c^2$ then the triangle is right-angled.</theorem>
    notes: |
      Short-form with pipe content. The body is parsed normally.
  - source: |
      <theorem name="Pythagoras" #thm:pyth>
      If $a^2 + b^2 = c^2$, the triangle with sides $a$, $b$, $c$
      is right-angled.
      </theorem>
    ehtml: |
      <theorem id="thm:pyth"><theorem-label>Theorem 1 (<theorem-name>Pythagoras</theorem-name>).</theorem-label><p>If $a^2 + b^2 = c^2$, the triangle with sides $a$, $b$, $c$ is right-angled.</p></theorem>
    notes: |
      Long-form with the optional name. Cross-referenceable via id
      (the "thm:" colon-prefix convention is consistent with "fig:",
      "eqn:", "sec:" elsewhere in enscribe). The name stands in the
      head, as the "(Pythagoras)" after "Theorem N", in
      <theorem-name>. (Each $…$ stands for KaTeX's markup.)
  - source: |
      <theorem #thm:bound name="Bound on $x$" | For every $n$, $x_n \le 1$.>
    ehtml: |
      <theorem id="thm:bound"><theorem-label>Theorem 1 (<theorem-name>Bound on (KaTeX-rendered x)</theorem-name>).</theorem-label><p>For every (KaTeX-rendered n), (KaTeX-rendered x_n \le 1).</p></theorem>
    notes: |
      A name holds what text holds (#850): `name="Bound on $x$"` is read
      as the same words in the text are, so its mathematics is set, in
      the head. Written as a child, `<name | Bound on $x$>` on the
      theorem's first line, it is the same.
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<theorem>`

A theorem — a formally-stated mathematical assertion meant to be proved. The first and most common element of the theorem family.

## Semantic intent

`<theorem>` is the LaTeX/amsthm equivalent for the canonical theorem-style environment. The enscribe theorem family includes `<theorem>`, `<lemma>`, `<corollary>`, `<proposition>`, `<definition>`, `<example>`, `<remark>`, and `<proof>` — the standard amsthm vocabulary; all map to JATS's `<statement>` with a `content-type` attribute identifying the role.

The element is block-level. Its content is body content (paragraphs, math, lists, etc.) — there are no internal element parts (no `<theorem-statement>` or `<theorem-body>` wrapper). LaTeX amsthm and JATS prior art both place body content directly; enscribe follows.

## Authoring

```
<theorem name="Pythagoras" #thm:pyth>
If $a^2 + b^2 = c^2$, the triangle with sides $a$, $b$, $c$ is
right-angled.
</theorem>
```

The optional `name` kwarg becomes the "(Pythagoras)" suffix to the rendered label. The `id` is the cross-reference target.

## Numbering

`<theorem>` shares a counter with `<lemma>`, `<corollary>`, and `<proposition>` — the four propositional theorem-family elements run on one document-wide sequence. So a document reads "Theorem 1, Lemma 2, Corollary 3, Theorem 4, …" rather than each type starting from 1 independently. This matches the most common amsthm configuration (one shared counter for the propositional family); the rhetorically-distinct families (`<definition>`, `<example>`, `<remark>`, `<proof>`) get their own counters. Whether any statement is numbered is the one rule of every counted kind (`notes/specs/interpreter.md` §3.7): its flag, then the document's setting (`<config number-theorems />` numbers every theorem, lemma, corollary and proposition), then its label. A statement with no number still prints its word: "Theorem.".

The shared-counter wiring is a Phase-2 handler concern (the vocab schema has no mechanism for declaring "shares a counter with these other elements" today; the convention is recorded in prose and the handler implements it). Per-instance suppression via `-numbered` is honored.

## Proof is a peer, not a child

`<proof>` is a peer block element, not a child of `<theorem>`. In LaTeX amsthm `\begin{proof}…\end{proof}` is independent of any theorem-like environment; in JATS `<statement content-type="proof">` is just another statement. Enscribe follows:

```
<theorem name="Pythagoras">…</theorem>

<proof>
By similar triangles…
</proof>
```

The proof sits at sibling level and may follow any theorem-family element or stand alone.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<theorem>` | `<statement content-type="theorem">` |
| `name` kwarg | `<title>` inside `<statement>` |
| Body content | `<p>` paragraphs inside `<statement>` |
| Rendered label "Theorem N" | `<label>` inside `<statement>` (constructed at export) |

## Render-mode lowering

`<theorem>` is a custom element; CSS targets it directly. In render mode, the Phase-2 handler renders the "Theorem N (Name):" label and the body in the conventional theorem-style block format.

## See also

- [`<lemma>`](lemma.md), [`<corollary>`](corollary.md), [`<proposition>`](proposition.md) — siblings sharing the propositional counter.
- [`<definition>`](definition.md), [`<example>`](example.md) — theorem-family elements with their own counters.
- [`<remark>`](remark.md), [`<proof>`](proof.md) — theorem-family elements with a count each.
