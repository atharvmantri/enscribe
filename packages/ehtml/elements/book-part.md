---
semantic_role: book-part
html_name: emd-book-part
category: document-containers
id_prefix:
  type:
    chapter: chapter
    appendix: app
    part: part
semantic_family: structural-scaffolding
requires-context: book
html_output:
  element: book-part
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    type:
      maps_to: book-part-type
      values: [chapter, part, appendix, preface, foreword, introduction, conclusion, glossary, dedication, afterword, colophon, other]
      regions:
        front: [preface, foreword, dedication]
        back: [appendix, glossary, colophon, afterword]
      required: true
      notes: |
        The kind of book-part. Authored as `type` (the prefix is redundant inside a
        <book-part>); renders to the HTML/BITS attribute `book-part-type` (maps_to).
        Distinct from <meta type>, which is the document class. Always present in
        eHTML; the shorthand layer typically supplies it via a shorthand element
        name (e.g., <chapter> sets it to "chapter").
    numbering-style:
      maps_to: data-numbering-style
      values: [arabic, roman, alpha, none]
    note-position:
      maps_to: data-note-position
      values: [bottom, margin]
      notes: |
        Document-level note render mode (#33): "bottom" / "margin". Collection
        (the per-note `placement` kwarg and `note-scope`) is a separate axis —
        see <note>.
  booleans:
    listed:
      maps_to: listed
      default: true
      notes: |
        Whether this book-part appears in the generated table of contents. On by
        default; -listed keeps it OUT of the contents, regardless of toc-depth
        (#218) — e.g. a preface or an index chapter that should not appear in the
        contents. Display-only: it still renders; it is only absent from the
        contents listing. See notes/specs/toc-and-numbering.md. The default renders
        no attribute; -listed renders the transparent listed="false" form.
    numbered:
      maps_to: numbered
      default: true
      notes: |
        Whether this book-part participates in numbering. On by default; -numbered
        puts it outside the numbered sequence, regardless of number-depth (#218) —
        e.g. an "Introduction" chapter with no number: no number, no counter advance
        (the next numbered chapter continues unbroken), and its sections carry no number.
        A figure, a table or an equation in it counts on with the numbered chapter
        before it (with no chapter number before the first), as in LaTeX's book
        class (#560).
        (Front-matter and non-appendix back-matter already carry no number by
        region.) See notes/specs/toc-and-numbering.md. The default renders no
        attribute; -numbered renders numbered="false".
content:
  shape:
    - element: meta
      required: false
      contains: [book-part-title, book-part-subtitle, author]
      notes: |
        Book-parts use the same <meta> container as articles and books for
        descriptive metadata. Unlike books, book-parts do NOT have nested
        <book-part-front>/<book-part-body>/<book-part-back> wrappers —
        <meta> and body content sit directly inside <book-part>.
    - element: body
      required: false
      contains: [section, sub-section, p, figure, aside, blockquote, table, book-part]
      notes: 'Body content sits as direct children of <book-part> after <meta>.'
title_extraction: true
jats_counterpart:
  element: book-part
  attributes:
    book-part-type: from type
  notes: 'Direct mapping to JATS <book-part>. The canonical `type` kwarg emits the BITS `book-part-type` attribute. Recursive structure preserved exactly.'
shorthand_expansions:
  - shorthand: chapter
    expands_to: 'book-part type="chapter"'
    html_name: emd-chapter
    notes: 'The most common book-part type.'
  - shorthand: part
    expands_to: 'book-part type="part"'
    html_name: emd-part
    notes: 'Named major divisions ("Part I: Foundations").'
  - shorthand: appendix
    expands_to: 'book-part type="appendix"'
    html_name: emd-appendix
    notes: 'Typically appears in book-back.'
  - shorthand: preface
    expands_to: 'book-part type="preface"'
    html_name: emd-preface
    notes: 'Front-matter prose by the author. Typically in book-front.'
  - shorthand: foreword
    expands_to: 'book-part type="foreword"'
    html_name: emd-foreword
    notes: 'Front-matter prose by someone other than the author.'
  - shorthand: introduction
    expands_to: 'book-part type="introduction"'
    html_name: emd-introduction
  - shorthand: conclusion
    expands_to: 'book-part type="conclusion"'
    html_name: emd-conclusion
  - shorthand: glossary
    expands_to: 'book-part type="glossary"'
    notes: 'A book context only: in an article <glossary> is the glossary tag. No HTML name of its own, since glossary is that tag''s name: written <emd-book-part type="glossary">.'
  - shorthand: dedication
    expands_to: 'book-part type="dedication"'
    html_name: emd-dedication
    notes: 'Front-matter dedication. Typically in book-front.'
  - shorthand: afterword
    expands_to: 'book-part type="afterword"'
    html_name: emd-afterword
    notes: 'Back-matter closing prose. Typically in book-back.'
  - shorthand: colophon
    expands_to: 'book-part type="colophon"'
    html_name: emd-colophon
    notes: 'Back-matter note on how the book was made. Typically in book-back.'
shorthand_examples:
  - source: |
      <meta type=book />

      <chapter | Origins>
      Content of the chapter.
    ehtml: |
      <book>
        <book-front>
          <title-block data-document-type="book"></title-block>
        </book-front>
        <book-body>
          <book-part book-part-type="chapter">
            <title-block>
              <book-part-title>
                <h2>Origins</h2>
              </book-part-title>
            </title-block>
            <p>Content of the chapter.</p>
          </book-part>
        </book-body>
      </book>
  - source: |
      <meta type=book />

      <part | Part I: Foundations>
      <chapter | First Chapter>
      Content.

      <chapter | Second Chapter>
      Content.
    ehtml: |
      <book>
        <book-front>
          <title-block data-document-type="book"></title-block>
        </book-front>
        <book-body>
          <book-part book-part-type="part">
            <title-block>
              <book-part-title>
                <h2>Part I: Foundations</h2>
              </book-part-title>
            </title-block>
          </book-part>
          <book-part book-part-type="chapter">
            <title-block>
              <book-part-title>
                <h2>First Chapter</h2>
              </book-part-title>
            </title-block>
            <p>Content.</p>
          </book-part>
          <book-part book-part-type="chapter">
            <title-block>
              <book-part-title>
                <h2>Second Chapter</h2>
              </book-part-title>
            </title-block>
            <p>Content.</p>
          </book-part>
        </book-body>
      </book>
  - source: |
      <meta type=book />

      <preface | A Note from the Author>
      I wrote this book because...

      <chapter | Chapter One>
      Body content.

      <appendix | Notation>
      Notation conventions used in this book.
    ehtml: |
      <book>
        <book-front>
          <title-block data-document-type="book"></title-block>
          <book-part book-part-type="preface">
            <title-block>
              <book-part-title>
                <h2>A Note from the Author</h2>
              </book-part-title>
            </title-block>
            <p>I wrote this book because…</p>
          </book-part>
        </book-front>
        <book-body>
          <book-part book-part-type="chapter">
            <title-block>
              <book-part-title>
                <h2>Chapter One</h2>
              </book-part-title>
            </title-block>
            <p>Body content.</p>
          </book-part>
        </book-body>
        <book-back>
          <book-part book-part-type="appendix">
            <title-block>
              <book-part-title>
                <h2>Notation</h2>
              </book-part-title>
            </title-block>
            <p>Notation conventions used in this book.</p>
          </book-part>
        </book-back>
      </book>
    notes: |
      The structural plugin places the preface in book-front, the chapter
      in book-body, and the appendix in book-back based on book-part-type.
  - source: |
      <meta type=book />

      <chapter #ch:start />
      The chapter content begins here.
    ehtml: |
      <book>
        <book-front>
          <title-block data-document-type="book"></title-block>
        </book-front>
        <book-body>
          <book-part id="ch:start" book-part-type="chapter">
            <title-block>
              <book-part-title>
                <h2></h2>
              </book-part-title>
            </title-block>
            <p>The chapter content begins here.</p>
          </book-part>
        </book-body>
      </book>
    notes: |
      A chapter with no title. The tag holds nothing; the chapter's text
      follows it, because a chapter tag never encloses the chapter (its long
      form encloses the title, as the pipe does). The chapter gets an empty
      title, and with number-sections on, its number is its heading.
interpreter_strategy: schema
related_plugins:
  - name: enscribeBookStructuring
    runs_before: enscribeInterpreter
    purpose: |
      Generates <book-part> from <meta type=book-part> or from book-part
      shorthand expansions (<chapter>, <part>, <appendix>, etc.). Inside
      each <book-part>, <meta> and body content sit directly — no nested
      front/body/back wrappers. Promotes <title>/<subtitle> in <meta> to
      <book-part-title>/<book-part-subtitle>. At the book level, places
      book-parts into the appropriate region (<book-front>, <book-body>,
      <book-back>) based on book-part-type. See notes/specs/pipeline.md.
deferred_features:
  - name: book-part-transclusion-semantics
    description: |
      The sourced forms (<chapter src="...">, <part src="...">, and the general
      <book-part src="...">) assemble per the transclusion model
      (notes/specs/master-document.md §"Transclusion — substitution before
      structure"): src splices the child file's content as the part's INITIAL
      body and the part stays open — interstitial master content after the
      entry belongs to that part (and numbers within it) until a peer opens —
      implemented (#404): interstitial master content joins the preceding part
      and renders on its page; pre-first-part content is front-region and
      renders on the cover. The <include src> general primitive is
      implemented (#424): it splices a file's content at its call site — the
      form the structural src entries are sugar over — with file-relative
      recursion and visible cycle detection (master-document.md
      §"Transclusion").
---

# `<book-part>`

A book-part is any major division within a book — a chapter, a named part, an appendix, a preface, a glossary. The single eHTML element handles all of these via the `book-part-type` attribute.

## Semantic intent

In JATS and in this vocabulary, all major book divisions share the same structural shape: an optional metadata block, a body of content, and possibly recursively nested book-parts. The differences are purely classificatory — captured by the `book-part-type` attribute, not by separate element names.

The shorthand layer provides familiar names for the common types: `<chapter>`, `<part>`, `<appendix>`, `<preface>`, etc. These all expand to `<book-part>` with the appropriate type at eHTML.

## Title-after-pipe shorthand

The shorthand form puts the book-part's title in the pipe content:

```
<chapter | Origins>
The chapter content begins here.
```

The pipe content becomes the children of `<book-part-title>` — verbatim, after recursive parsing, formatting included: `<chapter | The *Big* Idea>` is titled "The *Big* Idea".

## A chapter's text follows the tag

**A chapter's text follows its tag; the tag does not enclose it.** A chapter runs from its tag to the next chapter (or part, appendix, preface, …), the way a LaTeX `\chapter{…}` does. An author who knows HTML may expect `<chapter> … </chapter>` to wrap the chapter, as `<section> … </section>` wraps a section in HTML. In Enscribe it does not: the long form encloses the chapter's **title**, exactly as the pipe does. So

```
<chapter>Origins</chapter>
The chapter content begins here.
```

is the same chapter as the pipe form above, and

```
<chapter>
The chapter content begins here.
</chapter>
```

is a chapter **titled** "The chapter content begins here." with nothing in its body.

**A glossary is the exception: it holds its entries.** In a book `<glossary>` is a book part (placed in the back matter), but it is an environment, not a heading — as in LaTeX, Quarto and JATS — so what is written between `<glossary>` and `</glossary>` is its body, exactly as in an article — its entries, a definition list, paragraphs — unless it is a phrase alone, which is its title, as for a chapter. Give it a title with the pipe form, `<glossary | Glossary of Terms>` followed by its entries, with a phrase alone in the long form, or with a `<title>` among the entries of the long form; a glossary with none of these has no title, whatever its form. See `glossary.md`.

**A structural tag marks where a part of the document starts and carries its title. It does not enclose its body. The body is what follows, up to the next tag of the same or a higher level. The long form `<chapter>Title</chapter>` is a second spelling of `<chapter | Title>` and nothing more.** (Ariel, 2026-12-11: these tags "are delimiters as in latex, not containers. The containers are implicit.") Sections follow the same rule, and the hierarchy follows from the order of the tags, as LaTeX's `\part`, `\chapter`, `\section` imply it: a part holds the chapters that follow it, until the next part or the back matter, as a chapter holds the sections that follow it. (Not yet built: a part holding the chapters after it, and a mark plus a warning when text is wrapped in a structural tag — #572.)

## A chapter with no title

Write the tag with nothing in it, and the chapter's text after it:

```
<config number-sections />

<chapter #ch:start />
The chapter content begins here.
```

The chapter gets an empty title. With numbering on, its number is its whole heading, and the rails, contents and prev/next links list it by its number alone; with numbering off, they list it as "Untitled". `<chapter | >` and `<chapter></chapter>` mean the same as `<chapter />`. The other kinds of book part work the same way (`<part />`, `<appendix />`, `<preface />`), except a glossary: its long form encloses its entries (see the next paragraph).

In a separate-pages build its page is named from its id (`#ch:start` gives `ch-start.html`), or, with no id, from its type — `chapter.html`, then `chapter-2.html`, `appendix.html`, `preface.html` — so a chapter with neither an id nor a title changes address when an untitled chapter is added or removed before it. **An author who wants a stable address gives the chapter an id or a title.** Titled chapters are named first and chapters with an id next, so a titled chapter's address never depends on its untitled neighbours and an id is never taken by a type; `index.html` is always the cover: a chapter whose name would be `index` (its title, its id or its type) takes the next free name.

A chapter taken from another file (`<chapter src=chapter-one.emd />`, `notes/specs/master-document.md`) is not untitled when its tag is empty: its title is the tag's pipe content, else that file's `<meta title=…>`, else the marker "Title Missing".

The explicit `<book-part-title>` element (or a `<title>` inside the part's `<meta>`) is available when needed — multi-line titles, or when constructing the meta wrapper explicitly. It supplies the title when the tag itself has no content.

## Where book-parts appear

Book-parts appear inside `<book-body>` (most book-parts) or in `<book-front>` and `<book-back>` (for front-matter and back-matter types).

The `enscribeBookStructuring` plugin places book-parts automatically based on their type:

| type | Placement |
|----------------|-----------|
| chapter | book-body |
| part | book-body |
| introduction | book-body |
| conclusion | book-body |
| preface | book-front |
| foreword | book-front |
| dedication | book-front |
| appendix | book-back |
| glossary | book-back |
| afterword | book-back |
| colophon | book-back |
| other | book-body (default) |

This placement is machine-readable: the `type.regions` map in this element's frontmatter lists the front- and back-matter types (body is the default — the complement), and the engine derives its book-region routing sets from it, so the table and the structural plugin cannot disagree.

Authors who want a book-part placed differently can use `<book-front>`, `<book-body>`, or `<book-back>` wrappers explicitly.

## Structure within a book-part

Each book-part contains:

- A `<meta>` block holding the book-part's title, subtitle, and (in edited volumes) author.
- Content: paragraphs, sections, figures, asides, and possibly nested book-parts.

`<meta>` is the same metadata container used by `<article>` and `<book>`. Inside a book-part it holds `<book-part-title>` and `<book-part-subtitle>` (instead of `<article-title>` or `<book-title>`).

Unlike books, book-parts do **not** have nested `<book-part-front>` / `<book-part-body>` / `<book-part-back>` wrappers — `<meta>` and body content sit directly inside `<book-part>`. This keeps the recursive book-part structure simple.

The structural plugin always gives a book part its `<meta>` and its `<book-part-title>`: the title made from the tag's own content (for example `<chapter | Title>`), or else a title written for the part, or else an empty one. An untitled book part therefore still has a title element, and that is where its number appears.

## Recursive nesting

Book-parts can contain other book-parts. The most common pattern is parts containing chapters:

```
<part | Part I: Foundations>
<chapter | First Chapter>
Content.
```

In eHTML, this is `<book-part book-part-type="part">` containing `<book-part book-part-type="chapter">`.

## Attributes

`type` is required on a `<book-part>`. It is set automatically by the shorthand expansion; authors who write `<book-part>` directly specify it — `<book-part type="other">`. It renders to the HTML/BITS attribute `book-part-type` (the prefix, redundant inside a `<book-part>`, is dropped in authoring). For a **single-file book-part** (a standalone `<meta type=book-part>` document, rather than a `<book-part>` inside a book), the type is set with the **`book-part-type`** kwarg on `<meta>` — `<meta type=book-part book-part-type=appendix>` — because on `<meta>` plain `type` is the document class; `enscribeBookStructuring` reads it onto the generated wrapper's `type` (#176). It defaults to `chapter` when omitted, and an unknown value is diagnosed but still renders. See `meta.md`.

`numbering-style` overrides the book-level numbering style for this book-part. Common uses:

- Disable numbering for prefaces and forewords: `numbering-style=none`.
- Use roman numerals for front-matter chapters: `numbering-style=roman`.

`note-position` overrides the book-level note **render mode** (`bottom`/`margin`) for this book-part.

## JATS mapping

Direct mapping to JATS `<book-part>`. The element name and the recursive structure are preserved exactly; the canonical `type` kwarg emits the BITS/JATS `book-part-type` attribute.

| enscribe eHTML | JATS |
|-------------------|------|
| `<book-part>` | `<book-part>` |
| `type` kwarg | `book-part-type` attribute |
| `<meta>` | `<meta>` |
| `<book-part-title>` | `<title>` inside `<meta>`, or `<book-part-title>` directly |

## Authoring patterns

**A simple chapter.**

```
<chapter | The Title>
Content.
```

**A chapter with its own author (in an edited volume).**

```
<chapter | The Title>
<author | Chapter Author>
Content.
```

The `<author>` element is chapter-specific, distinct from the book's editor in `<meta>`.

**A chapter that disables numbering.**

```
<chapter numbering-style=none | Preface to the Second Edition>
Front-matter content.
```

Useful when a chapter is conceptually a chapter (it's body-matter) but shouldn't be numbered alongside the others.

**Nested book-parts.**

```
<part | Part I>
<chapter | Chapter One>
Content.

<chapter | Chapter Two>
Content.
```

**Appendix in back matter.**

```
<appendix | Notation Conventions>
Content.
```

The structural plugin places this in `<book-back>` because `type="appendix"` is a back-matter type.

**Direct use of `<book-part>` for unusual types.**

```
<book-part type="other" #rare-thing | An Unusual Section>
Content for something not covered by the standard shorthands.
```

The shorthand layer covers the common cases; `<book-part>` directly is the escape hatch.

## Render-mode lowering

In semantic mode, `<book-part>` and its attributes are preserved.

In render mode, `<book-part>` is lowered to `<section>` with a class indicating the type:

| eHTML | Render-mode lowering |
|---------|----------------------|
| `<book-part book-part-type="chapter">` | `<section class="chapter">` |
| `<book-part book-part-type="part">` | `<section class="part">` |
| `<book-part book-part-type="appendix">` | `<section class="appendix">` |
| etc. | `<section class="<type>">` |

The class name is the `book-part-type` value verbatim.

## Why one element instead of separate `<chapter>`, `<part>`, etc.

The single `<book-part>` element with type discriminator was chosen because:

- It matches JATS exactly, avoiding mapping divergence in the JATS exporter.
- It captures the structural truth: chapters, parts, appendices, prefaces all have the same shape.
- The recursive nesting (parts containing chapters) works naturally with a single element type.
- Adding new book-part types is a vocabulary update, not a new eHTML element.

The shorthand layer preserves authoring ergonomics. Authors don't write `<book-part type="chapter">`; they write `<chapter | Title>`.

## See also

- [`<book>`](book.md) — the container that holds book-parts.
- [`<book-front>`](book-front.md), [`<book-body>`](book-body.md), [`<book-back>`](book-back.md) — structural regions.
- [`<meta>`](meta.md) — the metadata container used inside book-parts (and articles, books).
- [`<book-part-title>`](book-part-title.md) — title element for a book-part, promoted from `<title>` in `<meta>`.
