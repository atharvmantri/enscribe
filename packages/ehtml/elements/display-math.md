---
semantic_role: display-math
category: math
id_prefix: eqn
semantic_family: notation
html_output:
  element: display-math
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  positional:
    - name: environment
      values: [equation, align, gather, alignat, eqnarray, cases, dcases, rcases, matrix, pmatrix, bmatrix, Bmatrix, vmatrix, Vmatrix, smallmatrix]
      notes: |
        The LaTeX environment whose body the display's content is; no word means
        `equation`. `<$$ align | x &= a \\ &= c $$>` and `<math align>` … `</math>`
        set the content as the body of `align`: `&` aligns and `\\` ends a row.
        The display still has one number, Enscribe's. Each word is handed to KaTeX
        in the form that prints no number of its own (the table says which). A
        starred word whose LaTeX form numbers is read as the word with `-numbered`
        (`align*` is `align -numbered`). An explicit `equation` is not kept. This
        list mirrors the table in `core/math-environments.js`, which is where a word
        is added; a load-time check binds the two. A word outside it renders an
        error block in the display and a warning. See `notes/specs/format-words.md`,
        "The math environments" (#543).
  booleans:
    numbered:
      handled_by: handler
      default: true
      notes: |
        Whether this equation participates in the document-wide numbered
        sequence. Use +numbered (default) to number, -numbered to suppress.
        Can also be written as numbered=true / numbered=false.
        When suppressed, the equation renders without a number and is not
        added to the numbered counter. The flag on the equation wins over the
        document's number-equations setting (true, false or labeled); see
        "Equation numbering" below.
content:
  notes: |
    The pipe content is LaTeX math source. It is passed directly to KaTeX
    as a string; it is not parsed as prose. The author is responsible for
    valid LaTeX math syntax.
shorthand_expansions:
  - shorthand: math
    expands_to: display-math
    notes: |
      `<math>` is the long-form authoring alias for the canonical
      `<display-math>` — the counterpart of `<$$ … $$>`. It is an ALIAS,
      not its own element, because the canonical eHTML element cannot be
      named `math`: `<math>` is the reserved MathML element, so any HTML
      parser flips into MathML foreign-content mode at that tag and ejects
      the KaTeX HTML inside it (#466). The normalize-to-canonical gate
      rewrites `<math>`-authored node tagnames to `display-math` before
      downstream plugins run, so the whole pipeline — handler routing,
      NUMBERED_TAGNAMES, JATS export, lift — sees the single canonical name
      and no HTML-parsed artifact (rendered or archival) ever carries a
      literal `<math>` tag. Same alias/gate pairing as `figure → fig`.
      (`<mathml>` is reserved for future real-MathML passthrough — see
      `notes/specs/ehtml-naming.md` — which alone would emit a valid `<math>`.)
  - shorthand: align
    expands_to: display-math align
    notes: |
      A loadable shorthand of display math with the environment word `align`
      (#543): `<align>` … `</align>` is `<math align>` … `</math>`. The gate
      registers it from the table in `core/math-environments.js`, which keeps
      the tags listed here; a load-time check binds this list to it.
  - shorthand: cases
    expands_to: display-math cases
    notes: |
      `<cases>` is `<math cases>`.
  - shorthand: matrix
    expands_to: display-math matrix
    notes: |
      `<matrix>` is `<math matrix>`.
  - shorthand: eqnarray
    expands_to: display-math eqnarray
    notes: |
      `<eqnarray>` is `<math eqnarray>`. KaTeX has no `eqnarray`; the table
      names what it is set as (#549).
shorthand_examples:
  - source: '<$$ \sum_{i=1}^{n} x_i = X $$>'
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The `$$` sigil. Display-mode LaTeX rendered by KaTeX on its own line;
      numbered by default (the equation number is appended after the KaTeX
      output).
  - source: |
      <math>
      E = mc^2
      </math>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The long-form `<math>` alias — semantically identical to the `<$$ … $$>`
      sigil, rewritten to canonical `<display-math>` at the gate. Use the long
      form for multi-line source or explicit tag bounds; the sigil for brevity.
  - source: '<$$ align | x &= a + b \\ &= c $$>'
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      A leading word names the LaTeX environment: here two rows of `align`,
      aligned at their equals signs. One number for the display.
  - source: |
      <math gather>
      a + b = c \\
      d = e
      </math>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The long form takes the word the same way. Write an environment's rows in
      the sigil or the long form, which keep `\\` as typed.
  - source: '<$$ pmatrix | 1 & 2 \\ 3 & 4 $$>'
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The matrix and cases families are words too; the `environment` list
      above holds every word.
  - source: '<$$ align* | u &= v \\ &= w $$>'
    ehtml: '<display-math><span class="katex-display">…</span></display-math>'
    notes: |
      A starred environment is the word with `-numbered`: this display is
      `align -numbered`, with no number.
  - source: |
      <align>
      x^2 + y^2 &= z^2 \\
      a + b &= c
      </align>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The `align` shorthand: the same display as `<math align>`. The rows are
      the environment's body, aligned at their equals signs.
  - source: |
      <cases>
      x^2 & \text{if } x \ge 0 \\
      -x^2 & \text{if } x < 0
      </cases>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The `cases` shorthand: a piecewise definition, each case a value and a
      condition.
  - source: |
      <matrix>
      1 & 2 \\
      3 & 4
      </matrix>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The `matrix` shorthand: a 2×2 matrix with no delimiters (`pmatrix` and
      its kin add them, as words).
  - source: |
      <eqnarray>
      f(x) &=& x^2 \\
      g(x) &=& 2x
      </eqnarray>
    ehtml: '<display-math><span class="katex-display">…</span><equation-number>(1)</equation-number></display-math>'
    notes: |
      The `eqnarray` shorthand, for LaTeX source that uses it; prefer `align`
      in new documents.
interpreter_strategy: handler
handler_module: ./handlers/math.js
jats_counterpart:
  element: disp-formula
  notes: |
    JATS <disp-formula> wraps a displayed equation. The JATS exporter
    generates <tex-math> with the raw LaTeX source plus optionally
    <mml:math>. The id attribute (for cross-references) maps to JATS
    id. Equation numbering maps to JATS <label>.
---

# `<display-math>`

Block-level mathematical notation, centered on its own line. The content
is LaTeX math source rendered by KaTeX in display mode.

## Authoring syntax

```
<$$ \sum_{i=1}^{n} x_i = X $$>
```

The `$$` sigil is the short form. The long form is `<math>` … `</math>`, an
alias that the gate rewrites to `<display-math>` (see `shorthand_expansions`
above). The canonical name reads the same: `<display-math>` … `</display-math>`.

## Environments

A leading word names the LaTeX environment the content is the body of:

```
<$$ align | x &= a + b \\ &= c $$>

<math gather>
a + b = c \\
d = e
</math>
```

The words are the `environment` list above. With no word the display is
`equation`. A starred environment is the word with `-numbered`:
`<$$ align* | … $$>` is `<$$ align -numbered | … $$>`. The display has one
number whatever the word.

Write an environment's rows in the sigil or the long form: both keep `\\` and
`>` as typed. In the sigil, what stands before the first `|` is the display's
attributes, and its first word the environment. So mathematics that holds a
`|` of its own begins with one, `<$$ | P(A | B) = 1 $$>`, or takes the long form.
A word outside the list renders an error block in its place, and a warning.

The environments in `shorthand_expansions` above keep a tag of their own, as
shorthands: `<align>` … `</align>` is `<math align>` … `</math>`, and so on. Any
other environment is named by its word.

## Rendered output

The element wraps KaTeX's display-mode HTML in a `<display-math>` container:

```html
<display-math><span class="katex-display">...</span></display-math>
```

## Id and cross-references

A `<display-math>` element may carry an id, written `#…`:

```
<$$ #eqn:pythagorean | a^2 + b^2 = c^2 $$>
```

`<ref @eqn:pythagorean>` then refers to it and reads "equation 1". If the
equation is unnumbered, the reference reads the label's tail ("pythagorean").

## Equation numbering

Display equations are numbered in document order. `+numbered` / `-numbered` on
an equation decides for that equation. Otherwise the document's
`number-equations` setting decides: `true` (the default) numbers every equation,
`false` none, and `labeled` only an equation that carries an id. It covers
every display, whatever its environment word or authored form. The rule is
specified in `notes/specs/interpreter.md` §3.7.

The numbering plugin sets `node.computedNumber` on
each display-math node before the hast conversion step. The math handler then
appends `<equation-number>(N)</equation-number>` after the KaTeX children.

## Error handling

Same as `<inline-math>`: KaTeX errors render visibly rather than throwing.

## Notes

- Display math renders with `displayMode: true` (KaTeX option).
- Inline math uses `<inline-math>`.
