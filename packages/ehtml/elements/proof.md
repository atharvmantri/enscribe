---
semantic_role: proof
html_name: emd-proof
category: theorem-family
id_prefix: prf
semantic_family: formal-statements
html_output:
  element: proof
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
        The proof's name, the "(…)" of "Proof (…)"; like the words of the text, it can hold mathematics, emphasis, code, a link, a citation or a reference (#850).
        `name="…"` is read as the same words in a `<name>` child are (notes/specs/recursive-content-spec.md, "Attributes that are content"),
        so `name="Bound on $x$"` sets x. It stands in the head as `<proof-name>`,
        inside `<proof-label>`, and is the `<statement>`'s `<title>` in JATS:
        never a person's name. A `<title>` written inside is not its name: it is
        flagged, on the page and in the run; so is a second name (`name=` and a
        `<name>` child): the first is its name.
  booleans:
    numbered:
      handled_by: handler
      notes: |
        Whether this proof is numbered; with no flag, it is numbered when it has
        a label. Its own flag decides first (+numbered / -numbered, or
        numbered=true / numbered=false), then its label: the one rule of every
        counted kind (notes/specs/interpreter.md §3.7); no document setting
        counts it. It runs on its own count. Unnumbered, it still prints its
        word, "Proof.".
content:
  shape:
    contains: [block]
  becomes: children
  notes: |
    The proof body — paragraphs, math, lists, etc. The closing QED
    symbol is rendered by the Phase-2 handler at the end of the
    body, not authored explicitly.
jats_counterpart:
  element: statement
  attributes:
    content-type: proof
  notes: |
    JATS <statement content-type="proof">. <proof> is a peer-level
    element in both JATS and enscribe, not nested inside the
    theorem it proves.
shorthand_examples:
  - source: |
      <theorem | The sum of two even integers is even.>

      <proof>
      Let $a = 2m$ and $b = 2n$. Then $a + b = 2(m + n)$, which is
      even. $\square$
      </proof>
    ehtml: |
      <theorem>The sum of two even integers is even.</theorem>
      <proof>Let $a = 2m$ and $b = 2n$. Then $a + b = 2(m + n)$, which is even. $\square$</proof>
    notes: |
      The canonical pattern: <theorem> followed by sibling <proof>.
      The proof is NOT nested inside the theorem.
  - source: |
      <proof name="of Theorem 1.2">
      The argument follows from the preceding lemma.
      </proof>
    ehtml: '<proof><proof-label>Proof (<proof-name>of Theorem 1.2</proof-name>).</proof-label><p>The argument follows from the preceding lemma.</p></proof>'
    notes: |
      Optional `name` kwarg lets the proof identify what it proves
      (useful when the proof is separated from its theorem by
      intervening text).
interpreter_strategy: handler
handler_module: ./handlers/theorem.js
---

# `<proof>`

A proof — the argument establishing a theorem, lemma, or other propositional statement. A peer-level theorem-family element (not nested inside the statement it proves).

## Semantic intent

`<proof>` is the LaTeX/amsthm equivalent for the `proof` environment. In LaTeX amsthm, `\begin{proof}…\end{proof}` is independent of any theorem-like environment — it can follow any theorem-family element or stand alone. In JATS, `<statement content-type="proof">` is just another statement at the same level as the theorem. Enscribe follows this convention.

The element is block-level. Its content is the proof body — paragraphs, math, lists, intermediate justifications. The Phase-2 handler renders the leading "Proof." label and the trailing QED symbol; the body itself is not adorned in source.

## Peer, not child

`<proof>` is **not nested inside** `<theorem>`:

```
<theorem name="Pythagoras">…</theorem>

<proof>
By similar triangles…
</proof>
```

Not:

```
<theorem name="Pythagoras">
  …
  <proof>…</proof>           <-- WRONG
</theorem>
```

The peer pattern matches LaTeX and JATS; the parser does not enforce this convention (out-of-context placement renders the element correctly but is not the intended use).

## Numbering

`<proof>` is numbered by the one rule of every counted kind (`notes/specs/interpreter.md` §3.7): its flag, then its label (a proof has no document setting). A proof with no label is not numbered, and its head reads "Proof."; a labelled one reads "Proof 1." (write `-numbered` on a labelled proof to keep it "Proof."). A proof's identity usually comes from the theorem it proves, so most proofs carry no label.

The optional `name` kwarg lets the proof identify what it proves (e.g. `<proof name="of Theorem 1.2">`), useful when the proof is separated from its theorem by intervening text. The Phase-2 handler renders the kwarg as "(of Theorem 1.2)" appended to the "Proof" label.

## JATS mapping

| enscribe | JATS |
|---|---|
| `<proof>` | `<statement content-type="proof">` |
| `name` kwarg | `<title>` inside `<statement>` |
| Body content | `<p>` paragraphs inside `<statement>` |
| Closing QED symbol | rendered by the export's stylesheet; not in source |

## See also

- [`<theorem>`](theorem.md) — anchor element; the typical predecessor.
- [`<lemma>`](lemma.md), [`<corollary>`](corollary.md), [`<proposition>`](proposition.md) — other theorem-family statements a proof may follow.
