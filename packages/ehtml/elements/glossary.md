---
semantic_role: glossary
html_name: emd-glossary
category: block-prose
semantic_family: formal-statements
html_output:
  element: glossary
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
content:
  shape:
    - element: glossary-entry
      required: false
      multiple: true
  notes: |
    A glossary holds a sequence of <glossary-entry> children, each a
    paired term and definition. Distinct from <dl> (which uses raw
    alternating <dt>/<dd> children with flexible pairing) — a glossary
    has a fixed entry-pair shape and is referenceable as a unit.
jats_counterpart:
  element: glossary
  notes: |
    JATS has a <glossary> element. Enscribe's <glossary> maps directly,
    with children mapping per <glossary-entry>'s entry. JATS's <glossary>
    can also wrap a <def-list>; the exporter chooses the structure based
    on whether the source uses <glossary> or <dl>.
shorthand_examples:
  - source: |
      <glossary #project-terms>
        <glossary-entry>
          <dt | enscribe>
          <dd | An academic publishing system built on HTML+CSS+JS.>
        </glossary-entry>
        <glossary-entry>
          <dt | eHTML>
          <dd | The canonical semantic HTML vocabulary.>
        </glossary-entry>
      </glossary>
    ehtml: |
      <glossary id="project-terms">
        <glossary-entry>
          <dt>enscribe</dt>
          <dd><p>An academic publishing system built on HTML+CSS+JS.</p></dd>
        </glossary-entry>
        <glossary-entry>
          <dt>eHTML</dt>
          <dd><p>The canonical semantic HTML vocabulary.</p></dd>
        </glossary-entry>
      </glossary>
    notes: |
      A glossary with two entries. Each <glossary-entry> uses <dt>/<dd>
      for its term and definition (the same shapes <dl> uses), wrapped
      in the entry's own envelope for cross-reference / styling.
  - source: |
      <meta type=book title="A Book" />

      <chapter | Origins>

      Text.

      <glossary #gl:terms>
      <title | Glossary of Terms>
      <glossary-entry #term:alpha>
      <dt | Alpha>
      <dd | The first letter.>
      </glossary-entry>
      </glossary>
    ehtml: |
      <book>
        <book-front>
          <title-block data-document-type="book">
            <book-title><h1>A Book</h1></book-title>
          </title-block>
        </book-front>
        <book-body>
          <book-part book-part-type="chapter">
            <title-block>
              <book-part-title><h2>Origins</h2></book-part-title>
            </title-block>
            <p>Text.</p>
          </book-part>
        </book-body>
        <book-back>
          <book-part id="gl:terms" book-part-type="glossary">
            <title-block>
              <book-part-title><h2>Glossary of Terms</h2></book-part-title>
            </title-block>
            <glossary-entry id="term:alpha">
              <dt>Alpha</dt>
              <dd><p>The first letter.</p></dd>
            </glossary-entry>
          </book-part>
        </book-back>
      </book>
    notes: |
      In a book a glossary is a book part, placed in the back matter, and it
      still holds its entries: what its long form encloses is its body, as in
      an article, except a phrase alone, which is its title. A <title> among
      the entries is its title too, and so is `<glossary | Glossary of Terms>`
      followed by its entries. With none of these it has no title.
interpreter_strategy: schema
---

# `<glossary>`

A glossary block — a collection of glossary entries, each a term/definition pair. Distinct from `<dl>` (which uses raw alternating `<dt>`/`<dd>` children) in that each entry is wrapped in a `<glossary-entry>` envelope; the entries are individually referenceable, and the glossary as a whole is a named container.

## Semantic intent

`<glossary>` is enscribe's element for glossary-shaped content — a curated list of project-specific terms with their definitions, typically appearing as a back-matter section or sidebar resource. Each entry is a `<glossary-entry>` carrying the term and its definition.

The key distinction from `<dl>`:

- `<dl>` is HTML's general definition-list element. Its children are alternating `<dt>`/`<dd>` siblings; the pairing is structural-by-position. Use `<dl>` for inline term-definition pairings (an aside listing a few key terms; a small inline glossary; a key-value display).
- `<glossary>` is enscribe's named glossary container. Its children are `<glossary-entry>` envelopes, each holding a term/definition pair. Use `<glossary>` for glossary-section content — items the document treats as cross-referenceable glossary entries, or content that maps to JATS's `<glossary>` at export.

## Authoring

```
<glossary #project-terms>
  <glossary-entry>
    <dt | enscribe>
    <dd | An academic publishing system.>
  </glossary-entry>
  <glossary-entry>
    <dt | eHTML>
    <dd | The canonical semantic HTML vocabulary.>
  </glossary-entry>
</glossary>
```

Each `<glossary-entry>` contains a `<dt>`/`<dd>` pair (reusing the definition-list child shapes).

## JATS mapping

| enscribe | JATS |
|---|---|
| `<glossary>` | `<glossary>` |
| `<glossary-entry>` (within `<glossary>`) | `<def-item>` (inside `<glossary>`) |
| `<dt>` (within a `<glossary-entry>`) | `<term>` (inside `<def-item>`) |
| `<dd>` (within a `<glossary-entry>`) | `<def>` (inside `<def-item>`) |

JATS's `<glossary>` can hold `<def-item>` children directly, or wrap a `<def-list>` of items. Enscribe's `<glossary-entry>` maps to JATS's `<def-item>` — the structural envelope around a term/definition pair.

## Render-mode lowering

`<glossary>` is custom; CSS targets `glossary` directly for rendering. In render mode the element may lower to a `<section class="glossary">` wrapper for assistive-tech outline recognition.

## In a book

In a book (`<meta type=book>`) a glossary becomes a book part (`book-part-type="glossary"`) and is placed in the back matter, but it is still a container. Between `<glossary>` and `</glossary>`, a phrase alone is its title (`<glossary>Glossary</glossary>`, its entries after it), as for a chapter; anything else written there — its entries, a definition list, paragraphs, a figure — is its body, exactly as in an article. A phrase written together with entries between the tags is a loose paragraph in its body and the glossary has no title; nothing marks that yet. This is how a glossary works in LaTeX (the entries sit inside the glossary environment), in Quarto (one definition list) and in JATS (`<glossary>` contains its title and its entries). It is the one exception to the book-part rule that a tag's own content is its title (`book-part.md`; `notes/specs/interpreter.md` §3.4): chapters and sections are delimiters, a glossary is an environment.

Its title is written as a `<title>` among the entries of the long form (the example above), with the pipe form, `<glossary | Glossary of Terms>` followed by its entries, or as a phrase alone in the long form, `<glossary>Glossary of Terms</glossary>` followed by its entries. A glossary with none of these has no title, whatever its form (`<glossary />` and `<glossary | >` included); the book's lists name it "Untitled".

## See also

- [`<glossary-entry>`](glossary-entry.md) — the entry envelope.
- [`<dl>`](dl.md) — for inline term-definition pairings without the glossary envelope.
- [`<dt>`](dt.md), [`<dd>`](dd.md) — the term and description children used inside each entry.
