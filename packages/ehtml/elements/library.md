---
semantic_role: library
html_name: emd-library
html_words: data
category: storage-hosts
semantic_family: stores
html_output:
  element: library
  is_html_native: false
  default_attributes: {}
  notes: |
    Enscribe's <library> is a custom element. It is a data block: opaque
    content processed by a format-specific parser, registers entries with
    the citation system, produces no inline rendered output.
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  positional:
    - name: format
      kind: word
      values: [bibtex, csl-json, ris, endnote-xml, other]
      notes: |
        The format word — the canonical way to name the payload language
        (`<library bibtex | …>`). `<library>` is a storage host on the
        host/language axis (DESIGN.md §"The two axes"; format-words.md): the
        positional names which parser reads the body. Omitted → citation-js
        auto-detect. The `format=` kwarg below is the equivalent attribute form.
        Parser status (#413 L4): `bibtex`, `csl-json`, and `ris` are wired
        (`ris` via citation-js's @ris/file parser); `endnote-xml` is an accepted
        word but not yet supported (no citation-js parser) — authoring it leaves
        a visible error + a warning and the library is not loaded, rather than a
        silent auto-detect that cannot detect it. `other` defers to auto-detect.
  kwargs:
    format:
      maps_to: data-format
      values: [bibtex, csl-json, ris, endnote-xml, other]
      required: false
      default: auto
      notes: |
        Attribute-form equivalent of the format-word positional. When both the
        positional and the kwarg are omitted, the library-load plugin
        auto-detects the format via citation-js (works reliably for BibTeX and
        CSL-JSON). A named format is passed to citation-js as a forceType.
    src:
      maps_to: data-src
      required: false
      notes: |
        External source (#133): a filesystem path, an http(s) URL, or any
        reachable URL (e.g. a GitHub raw link). The reference data is loaded from
        there and parsed exactly as inline content (same formats; never injected
        as markup). With src= the node's own (empty) body is ignored; inline and
        src libraries are both valid and multiple of either merge. A source
        that yields nothing (unreachable / 404 / CORS-blocked / missing / empty /
        unreadable) is named on both channels — a visible block and a build
        warning — and never aborts the document (always-renders). An entry the
        reader cannot read is skipped and named, and the rest of the source
        loads (see "An entry the reader cannot read"). Filesystem paths apply on
        the CLI/build; in the browser a relative path resolves against the
        document base URL and is fetched (cross-origin URLs are CORS-limited). A
        URL source is fetched by a render that fetches: the command line's
        commands that read a document, a website's build too, and the
        browser's renderAsync. A render that fetches nothing (`enscribe
        import` and `import-jats`, and the engine's own `render()`) flags it:
        "a web address, which this run does not fetch (every enscribe command
        but import and import-jats fetches it, and so do a live page and the
        engine's renderAsync)".
content:
  becomes: 'parsed entries (registered in citation system)'
  notes: |
    Content is preserved verbatim and parsed by a format-specific parser.
    No enscribe interpretation of the content. Authors typically copy
    the content directly from a reference manager (Zotero, JabRef, etc.)
    or a text editor.
jats_counterpart:
  element: 'no direct equivalent (entries lift into ref-list)'
  notes: |
    JATS doesn't have an opaque-source equivalent. Library entries
    are parsed at processing time and merged into the citation registry.
    At JATS export, the registered entries appear in <ref-list> as
    <ref> elements (whether they came from <library>, <bib-entry>, or
    external file). The <library> element itself doesn't appear in
    JATS output.
shorthand_examples:
  - source: |
      <data>
        <library format=bibtex>
          @article{goodall2024,
            author = {Goodall, Jane},
            title = {The Effect of Elephants on Climate},
            journal = {Nature},
            year = {2024}
          }

          @book{darwin1859,
            author = {Darwin, Charles},
            title = {On the Origin of Species},
            publisher = {John Murray},
            year = {1859}
          }
        </library>
      </data>
    ehtml: |
      <data>
        <library data-format="bibtex">
        @article{goodall2024,
          author = {Goodall, Jane},
          title = {The Effect of Elephants on Climate},
          journal = {Nature},
          year = {2024}
        }

        @book{darwin1859,
          author = {Darwin, Charles},
          title = {On the Origin of Species},
          publisher = {John Murray},
          year = {1859}
        }
        </library>
      </data>
    notes: |
      A BibTeX library block in its canonical <data> wrapper (§Placement —
      a <library> loads only from inside <data>). The parser reads the
      entries and registers goodall2024 and darwin1859 in the citation
      registry. Citations elsewhere (e.g., <cite goodall2024>) resolve
      against these entries. The block itself produces no rendered output.
  - source: |
      <data>
        <library format=csl-json>
          [
            {
              "id": "goodall2024",
              "type": "article-journal",
              "author": [{"family": "Goodall", "given": "Jane"}],
              "title": "The Effect of Elephants on Climate",
              "container-title": "Nature",
              "issued": {"date-parts": [[2024]]}
            }
          ]
        </library>
      </data>
    ehtml: |
      <data>
        <library data-format="csl-json">
          [
            {
              "id": "goodall2024",
              ...
            }
          ]
        </library>
      </data>
interpreter_strategy: schema
related_plugins:
  - name: enscribeLibraryLoad
    runs_before: enscribeCiteResolution
    purpose: |
      The actual library processing happens at PLUGIN time, not at handler
      time. `enscribeLibraryLoad` walks `<data>` root siblings, reads each
      contained `<library>` node's opaque content, dispatches to the
      format-specific parser (BibTeX via citation-js, etc.), and registers
      every entry in the citation registry. By the time interpreter
      rendering runs, the library entries are already in the registry; the
      `<library>` element itself produces no inline output (the structural
      pipeline routes `<data>` into `<article-back>` where the empty
      `<library>` element is filtered from the rendered HTML).

      The interpreter_strategy is `schema` (not `handler`) because no
      handler-time work is needed — the upstream plugin has already done
      everything. A handler module entry was previously declared
      (`handler_module: ./handlers/library.js`) but pointed at a file
      that does not exist; the declaration was stale aspirational text
      and was removed by an earlier change. If `<library>`
      ever needs handler-time work in the future (e.g. a render-mode
      that shows library content inline), the entry can be re-elevated
      to handler strategy at that time.

---

# `<library>`

An opaque block of bibliography content in a specific format (BibTeX, CSL-JSON, RIS, etc.). The library plugin parses the content and registers entries with the citation system. Produces no inline output.

## Semantic intent

`<library>` is a **data block**: content that's part of the document source for processing purposes but doesn't render in the document body. It's a way for authors to paste bibliography entries directly from a reference manager (Zotero, JabRef, Mendeley) without converting them to enscribe's structured form.

The element is parallel to:

- DSL tags like `<csv>` — opaque content processed by an engine, but `<csv>` produces a table whereas `<library>` produces nothing inline.
- `<note>` and `<cite>` — they produce inline markers and contribute to document-wide systems; `<library>` produces no inline marker but contributes to the citation system.

The pattern is: opaque source, format-specific parsing, registry-style integration, no display.

## When to use

Three paths give bibliography entries to the citation system:

| Path | Use when |
|------|----------|
| `<library src="refs.bib">` | The bibliography is maintained as an external file or at a URL, possibly shared across documents (#133). |
| `<library>` (inline) | A bibliography block exists in some format and the author wants to paste it inline. |
| `<bib-entry>` | The author wants to write a structured entry in enscribe form. |

`<library>` is most useful for casual authoring or for incremental additions to an externally-maintained bibliography. The author copies a few entries from Zotero or BibTeX, pastes them inline, and the citations work without needing to maintain a separate file.

## Authoring

```
<library format=bibtex>
  @article{goodall2024,
    author = {Goodall, Jane},
    title = {The Effect of Elephants on Climate},
    journal = {Nature},
    year = {2024}
  }
</library>
```

The content between the opening and closing tags is opaque — preserved verbatim, parsed by the format-specific parser. The `format` kwarg determines which parser is used.

## Placement

`<library>` blocks load **only from inside a `<data>` block** — the wrapper is a
requirement, not a convention (#410). The rule serves the reader first: in a long
document, the bibliography data is findable in one predictable place — the `<data>`
block — rather than anywhere a search of the body might have to cover. It serves the
author the same way, by enforcing the organization it promises: sources live with the
document's other stored data, not interleaved with prose.

A `<library>` anywhere else is **not loaded**, and both the rendered page and the
build warnings say so: a misplaced `<library>` — at body level, or inside
`<config>`/`<meta>` — renders a visible misplacement flag naming where a library
belongs, and the same sentence is a build warning. The body-level flag also
counts the document's citations that cannot resolve against the unloaded library, so
an author whose every `<cite>` shows a `??cite: …??` marker finds the true cause
(placement, not keys) from the rendered page alone.

A `<library>` inside a **`<minipage>`** is likewise prohibited — in `<data>` or bare
(#411, following LaTeX, which has one global cite-key namespace and no box-local
bibliography concept; Ariel's rule: *one document, one library*). It is never loaded,
and the box renders the same misplacement-family flag with a box-scoped cite-count
hint. A `<cite>` inside a minipage does not need a boxed library: it resolves against
the **document's** library through the seal's read-through, and it feeds the
document's References like any other citation.

The canonical shape:

```
<article | My Paper>
<meta>
  <author | The Author>
</meta>

<section | Body>
The argument is supported by <cite goodall2024>.

<data>
  <library format=bibtex>
    @article{goodall2024,
      author = {Goodall, Jane},
      ...
    }
  </library>
</data>
```

The structural plugin places `<data>` blocks in `<article-back>` (or `<book-back>`). Authors who want explicit placement can put `<data>` (and the contained `<library>`) elsewhere.

## Multiple `<library>` blocks

A document can have multiple `<library>` blocks. The library-parsing plugin finds all of them, parses each according to its format, and merges entries into a unified citation registry.

This means:

- Authors can keep separate library blocks for different sources (one from Zotero, one from a colleague's references).
- Library blocks can use different formats (one in BibTeX, another in CSL-JSON).
- Late additions are easy: add a new library block; the entries are immediately available for citations.

If two entries register under the same id (e.g., both have key `goodall2024`), the later one wins. A visible flag and a build warning name the key, and say where the two definitions are: `duplicate citation key "goodall2024" within "refs.bib"` for one source, or `… across <library> sources` for two.

## Supported formats

The format word (or the `format=` kwarg) names the parser. Every parser is citation-js's:

| Format value | Parser |
|--------------|--------|
| `bibtex` | citation-js's BibTeX reader (forced as `@bibtex/text`). |
| `csl-json` | citation-js's CSL-JSON reader, found by auto-detect (the word forces no type). |
| `ris` | citation-js's RIS reader (`@ris/file`), forced by the word. An RIS file is also found by auto-detect. |
| `endnote-xml` | Accepted, but citation-js has no parser for it: the library is not loaded, and the page and the build warnings say so. |
| `other` | No forced parser: citation-js auto-detects the payload. |
| *(omitted)* | citation-js auto-detects the payload (reliable for BibTeX and CSL-JSON). |

The accepted words are this closed set. Any other word is warned at the gate (`host:unaccepted-format`), and the payload then falls to auto-detect. A new format joins by wiring a citation-js parser for it and adding its word to the set.

## Content

The content between `<library format=...>` and `</library>` is opaque source in the specified format. Enscribe does not interpret it as prose. Special characters (braces, ampersands, etc.) appear literally.

The content is processed by the format-specific parser.

### An entry the reader cannot read

Enscribe does not parse reference data; citation-js does (the delegation principle). When citation-js cannot read part of a library:

- **The entries it can read are kept.** Their citations resolve, and they appear in the bibliography.
- **Each entry it cannot read is skipped and named, on both channels.**
  - The build warnings (stderr, or the browser console) name the source and the line where the entry starts, with the reader's reason: `library-load: "refs.bib" line 7: an entry could not be read and was skipped (expected "label", got "comma")`. For a library written in the document, the line is the document's own line where the entry starts: `library-load: the inline <library>, line 15: …`.
  - The page shows one block per library, at the top of the body with the other library errors: `⚠ library source "refs.bib": 1 entry could not be read and was skipped (line 7); 2 entries loaded`.
  - A citation of a skipped entry shows `??cite: key??`. Its build warning says that the library did not load completely, and points to the warnings above, which name the line. It never says that there is no `<library>`.
- **How the entry is found, for BibTeX only.** citation-js reads a BibTeX library whole, and one entry it rejects makes it reject the whole library (#552 tracks this). So when it rejects a BibTeX library (BibTeX by its own detection, or by the `bibtex` format word), Enscribe relies on one fact about BibTeX: **an entry begins at an `@` that starts a line**, which means the `@` is the first character of its line that is not blank (a BOM or a no-break space counts as blank), and a line ends at LF, CRLF or a lone CR.
  1. Enscribe cuts the text at each such `@`.
  2. citation-js reads each piece alone.
  3. Enscribe withholds the pieces it rejects.
  4. citation-js reads the rest in one go, so `@string` macros and crossref still work.

  Enscribe never reads an entry itself, and a library that citation-js reads whole is never cut.
- **The cost of that fact.** It only applies to a file that citation-js rejects as a whole: one with a bad entry, or with an `@` it cannot read. A file that citation-js reads whole is not affected. A *piece* is everything from one such `@` to the next. citation-js judges the whole piece, so anything in it that it rejects withholds the whole piece, which is named once at its first line. This includes an entry, and also text after an entry, such as a `%` comment line that holds an email address: BibTeX reads that address's `@` as the start of an entry.
  - An `@` at the start of a line *inside* a field cuts that field's entry in two. Both pieces are withheld, and both are named. The exception is when the line inside the field holds a whole entry by itself: then the piece after the cut reads, and it is kept and not named, so it can add an entry or replace one with the same key (#564).
  - An entry that begins on the line where the one before it ends (`}@Manual{,`) is not cut from it, so the two are one piece. If either is bad, both are withheld. They are named once, at the line where the first one starts, and the count says one entry. Nothing is silent, but the good entry is lost with the bad one.
- **When nothing can be kept, the library is not loaded, and both channels say so.** This happens when the rest still cannot be read, or when a format other than BibTeX (CSL-JSON, RIS) cannot be read; the message gives the reader's first line. A source that yields nothing is named the same way: a missing file, a failed fetch, an empty or blank file, a source from which no entry could be read, or an inline `<library>` with no content.

## Attributes

`format` is optional: the leading format word (`<library bibtex | …>`) or the `format=` kwarg names the parser, and when both are omitted citation-js auto-detects the payload. `src` names an external source (see the frontmatter). `id` and `class` identify the element.

The element is a data block, so it has none of the styling kwargs other elements have.

## JATS mapping

`<library>` doesn't appear in JATS output. The entries it registers are merged into the JATS `<ref-list>` along with entries from other sources (external file, `<bib-entry>`).

| Enscribe | JATS |
|-----------|------|
| `<library>` element | (not in output) |
| Parsed entries from `<library>` | merged into `<ref-list>` as `<ref>` elements |

The export is mechanical: each entry in the citation registry becomes a `<ref>` in `<ref-list>`, regardless of where the entry originally came from.

## Render-mode lowering

`<library>` doesn't render in the document body. In render mode, the element either disappears entirely or remains as an empty element with `data-format` for tooling that wants to find library blocks.

The bibliography itself renders separately, via the `<bibliography>` element (auto-generated or explicit).

## See also

- [`<cite>`](cite.md) — citations that resolve against library entries.
- [`<bib-entry>`](bib-entry.md) — for structured inline bibliography entries.
- [`<bibliography>`](bibliography.md) — the rendered bibliography.
- [`<data>`](data.md) — the container for `<library>` blocks and other data resources.
