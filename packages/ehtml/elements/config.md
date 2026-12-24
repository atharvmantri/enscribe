---
semantic_role: config
html_name: emd-config
html_words: data
category: configuration
semantic_family: declarations-and-metadata
html_output:
  element: config
  is_html_native: false
  default_attributes: {}
  notes: |
    Enscribe's <config> is a custom element. It produces no output: it
    carries build-time and render-time configuration that the pipeline
    reads to determine how to process the document. The element is read
    during a discovery pass before body rendering, into the run's settings;
    after that nothing reads the node. It is in no region of the document:
    structuring keeps a root-level <config> beside the document element,
    and neither the page nor the JATS export writes anything for it
    (#578).
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    notes: |
      <config> accepts an allowlisted set of kwargs as its flat authoring
      form (the settled register for flat config; #134). The keys are stated
      once, in the engine: CONFIG_KWARGS (apparatus-allowlists.js) is the
      allowlist the gate enforces, with each key's type and status, and
      config-options-doc.js gives each key's values, default, scope and
      meaning, held to that allowlist by its test. The Authoring Guide's
      generated reference, "All document <config> options", publishes them.
      Unknown kwargs are dropped at the normalize-to-canonical gate with an
      informative diagnostic. A <meta>-shaped kwarg (title, author, etc.) on
      <config> additionally triggers a "did you mean <meta>?" hint. Kwargs are
      <config>'s FLAT authoring form. Structured configuration is settled
      (#134) to be authored as a fenced DATA BLOCK inside <config> — a bounded
      data-language island (e.g. YAML), the same pattern <library> uses for
      BibTeX and <$$> for LaTeX — NOT as a tree of child tags; that structured
      register is future/unbuilt. <config> takes no
      child elements today: the retired `<bibliography source=… />` form (#133)
      is replaced by the body element `<library src>` (see library.md /
      bibliography.md). See DESIGN.md "Configuration and metadata are data".
content:
  notes: |
    <config> takes no child-element content. Its authoring form is kwargs
    (the flat config register documented in the kwargs block above), and it
    renders nothing. Written inside a book chapter it ends nothing: the
    chapter goes on past it, as an article's section does (#578). Structured config is settled (#134)
    to be authored as a fenced DATA BLOCK inside <config> — a bounded
    data-language island (e.g. YAML), the same pattern <library> uses for
    BibTeX — NOT a tree of child tags; that structured register is future and
    unbuilt. An earlier `type: structured` plus a child-element `shape` list
    (output-format, citation-style, numbering-style, note-position, stylesheet,
    theme) modeled the rejected child-tag form and was removed in #167. See
    DESIGN.md "Configuration and metadata are data". (The `category:` field is
    left unchanged here pending the taxonomy discussion in #166.)
jats_counterpart:
  element: 'no direct equivalent'
  notes: |
    JATS doesn't have a single configuration element. Most configuration
    is handled at the publication-system level, not in JATS. Enscribe's
    <config> is decomposed at JATS export — relevant settings affect how
    the export is generated; they don't appear in JATS output.
shorthand_examples:
  - source: '<config citation-style=vancouver number-sections=true />'
    ehtml: ''
    notes: |
      The authoring form for <config> is kwargs. Settings are read at the
      discovery pass into the configuration registry; the element itself
      produces no output: it renders nothing, on the page or in an export.
  - source: '<config number-figures=true number-tables=true show-source=true />'
    ehtml: ''
    notes: |
      More operational options, all from the live kwarg allowlist
      (citation-style, number-sections, number-figures, number-tables,
      number-equations, show-source, parse-data-tables, xref-prefix-*).
  - source: '<config number-theorems number-figures=false />'
    ehtml: ''
    notes: |
      With no setting, an element is numbered when it carries a label
      (`<display-math #eqn:x>` … `</display-math>`), and one with no label is not. `true` numbers every
      element of the kind, labelled or not: here every theorem, lemma, corollary
      and proposition. `false` numbers none, even one with a label, which a
      reference still reaches. A flag on the element (`+numbered`, `-numbered`)
      wins over both; the rule is in notes/specs/interpreter.md §3.7.
interpreter_strategy: schema
related_plugins:
  - name: enscribeConfigDiscovery
    runs_before: enscribeInterpreter
    purpose: 'Phase 1 discovery — extracts <config> values into the configuration registry. See notes/specs/pipeline.md for the full pipeline.'

---

# `<config>`

Build-time and render-time configuration for the document. Holds settings that affect how the document is processed and rendered, distinct from descriptive content (`<meta>`) or referenced resources (`<data>`).

## Semantic intent

`<config>` carries operational settings that the build system needs to know but that aren't part of the document's descriptive metadata or content. The element is processed at discovery time (before body rendering) so that configuration is available throughout subsequent processing.

This is parallel to how RMarkdown and Quarto put YAML frontmatter at the top of a document containing both descriptive metadata (`title:`, `author:`) and operational configuration (`output:`, `bibliography:`). Enscribe splits these into separate elements (`<meta>` for descriptive, `<config>` for operational) to keep responsibilities clear.

The element is processed during a discovery pass before body rendering. This means configuration declared anywhere in the document is available everywhere, except across the edge of a `<minipage>` (see [`<minipage>`](minipage.md)).

## What goes in `<config>`

Operational settings that affect processing or rendering:

- **Output formats**: which targets the build produces (HTML, PDF, JATS, presentation).
- **Citation style**: how citations are rendered: a CSL style that citation-js has (`cite.md`, "Citation styles").
- **Numbering style**: how figures, equations, sections are numbered.
- **Note position**: the document-level note render mode (`bottom` / `margin`).
- **Bibliography source**: external bibliography file reference.
- **Stylesheets**: CSS or theme references.
- **Theme**: high-level theme selection.
- **Other build/render settings** as needed.

What does **not** go in `<config>`:

| Content | Goes in |
|---------|---------|
| Title, author, abstract | `<meta>` |
| Bibliography content (entries) | `<data>` |
| Embedded image data | `<data>` |
| Document body | document body |

The split between `<meta>`, `<data>`, and `<config>` keeps responsibilities clear.

## Configuration vs. kwargs

Many configuration settings can also be expressed as kwargs on `<article>` or `<book>` (e.g., `note-position`, `numbering-style`). Both work. The choice is about authoring ergonomics:

- **Kwargs** are convenient for one or two settings, especially when they're conceptually tied to the container ("this article uses arabic numbering").
- **`<config>` block** is cleaner when there are many settings or when the configuration applies to the document as a whole rather than to a specific container.

For the common case of a paper with simple settings, kwargs on `<article>` are sufficient:

```
<article note-position=margin numbering-style=arabic | My Paper>
```

For documents with richer configuration, a `<config>` element gathers the settings as kwargs:

```
<config citation-style=vancouver number-sections=true number-figures=true number-tables=true show-source=true />
```

## Structured configuration (future)

Flat settings are kwargs (above). For *structured* settings — nested or
list-valued options — the settled direction (#134) is a fenced **data
block** inside `<config>`: a bounded island of a data mini-language (e.g.
YAML) between the tag's delimiters, parsed by an existing library, the same
"foreign language behind a fence" pattern `<library>` uses for BibTeX. This
mirrors the YAML front matter RMarkdown and Quarto already use for the same
job. The structured register is **not built yet** (tracked in #134), and it
is **never** a tree of child tags (`<config><numbering>…</numbering></config>`)
— that prose-shaped form is the rejected alternative. See `DESIGN.md`
§"Configuration and metadata are data" for the full direction.

## Placement convention

Front-of-document and back-of-document both work. The convention is **back placement** because configuration is operational, not descriptive — it doesn't aid reading flow.

The structural plugin places `<config>` in `<article-back>` (or `<book-back>`) by default. Authors who want explicit front placement can put `<config>` in `<article-front>`.

## Discovery pass

Configuration is read during a discovery pass before body rendering. The pipeline structure is:

1. **Discovery**: find `<meta>`, `<data>`, `<config>` blocks; extract their content; populate registries.
2. **Pre-rendering**: structural plugins place content in regions; numbering plugins assign numbers; placement plugins position notes and bibliography.
3. **Rendering**: produce final output (HTML, JATS, etc.) using configured settings.

Configuration declared anywhere — front, back, or in the middle of the body — is available to all subsequent processing (a `<minipage>` aside, as above). The "back placement" convention is for reading ergonomics, not a technical requirement.

## Multiple `<config>` blocks

A document can have multiple `<config>` blocks. They are merged. Later declarations override earlier ones for the same setting. This allows:

- Default configuration at the document level, with overrides for specific sections.
- Configuration spread across the document for organizational reasons.
- Modular configuration when content is composed from multiple sources.

For most documents, a single `<config>` block at the back is the cleanest pattern.

## Authoring patterns

**Minimal config (most papers).**

```
<config citation-style=vancouver number-sections=true />

<data>
<library src="refs.bib" />
</data>
```

Citation style and numbering ride as kwargs on `<config>`; the bibliography's reference data comes from a body `<library src>` block (#133), not from `<config>`.

**Richer config (documents with several settings).**

```
<config
  citation-style=vancouver
  number-sections=true
  number-figures=true
  number-tables=true
  number-equations=true
  show-source=true
  parse-data-tables=true />
```

**Two `<config>` tags.**

```
<config citation-style=harvard1 />

<section | Introduction>
Body content with citations.

<config citation-style=vancouver />
```

A document has one map of settings: a later `<config>` overrides an earlier one for the same setting, for the whole document (`notes/specs/interpreter.md`, "Later `<config>` blocks override earlier ones for the same key"). Here every citation is in `vancouver`, those before the second `<config>` too. Most documents have one `<config>`.

## Design context

This element's role is governed by the `DESIGN.md` direction
**"`<meta>` is for metadata; `<config>` is for options"**
(§"Design directions (discovered through implementation)"). The
two are distinct concerns and shouldn't blur: `<meta>` holds
metadata that appears in or shapes the rendered document;
`<config>` holds processing options that never render. Each should
validate the attributes it accepts rather than silently absorbing
the other's. The misuse-feedback hint between `<meta>` and
`<config>` (per the apparatus-tag reconciliation, `578d6f0`) is
the runtime enforcement.

## See also

- [`<meta>`](meta.md) — for descriptive document metadata.
- [`<data>`](data.md) — for referenced resources.
- [`<bibliography>`](bibliography.md) — the rendered bibliography element (places the formatted reference list); external reference sources load via [`<library src=…>`](library.md), not a `<config>` attribute.
- [`<article>`](article.md), [`<book>`](book.md) — containers whose kwargs handle simple per-document settings.
