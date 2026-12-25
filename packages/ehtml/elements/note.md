---
semantic_role: note
html_name: emd-note
html_words: note
category: block-prose
id_prefix: note
source_position: inline
semantic_family: aside
html_output:
  element: note
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
    notes: |
      Auto-generated when not specified. Used as the target for cross-references
      and as the basis for note numbering.
  classes:
    maps_to: class
  kwargs:
    placement:
      maps_to: data-note-placement
      values: [end, foot, margin]
      default: end
      notes: |
        The note's position — one note type, three positions. "end" collects at
        article-back; "foot" collects per top-level unit (footnotes); "margin"
        projects the note's content into the page margin beside its numbered
        marker (a margin note), per-note and independent of the document
        `note-position` default. "side" is a legacy alias for "margin" (#333).
        Numbering is independent of position. Document-wide default is "end".
    position:
      maps_to: data-note-placement
      values: [end, foot, margin]
      notes: |
        Alias for "placement" (same values, same data-note-placement output).
        `<note position=margin>` is the canonical spelling for a margin note.
    type:
      maps_to: data-note-type
      values: [substantive, technical, editorial, translator, other]
      default: substantive
      notes: |
        Optional classification. Most notes are substantive (authorial commentary).
content:
  shape:
    contains: [block]
  becomes: children
interpreter_strategy: schema
jats_counterpart:
  element: fn
  notes: |
    JATS uses <fn> for substantive footnotes regardless of position.
    The placement (foot of page, end of document, end of chapter) is
    a rendering decision, not a structural one.
shorthand_examples:
  - source: 'Some text<note | A substantive note about the text.>.'
    ehtml: '<article><article-body><p>Some text<sup data-note-id="note-1" id="noteref-1"><a href="#note-1">1</a></sup>.</p></article-body><article-back><note-list class="endnotes"><ol><li id="note-1"><p><sup>1</sup> A substantive note about the text. <a aria-label="back to text" class="note-backref" href="#noteref-1">↩</a></p></li></ol></note-list></article-back></article>'
  - source: 'A claim<note placement=foot | A footnote.>.'
    ehtml: '<article><article-body><p>A claim<sup data-note-id="note-1" id="noteref-1"><a href="#note-1">1</a></sup>.</p></article-body><article-back><note-list class="footnotes"><ol><li id="note-1"><p><sup>1</sup> A footnote. <a aria-label="back to text" class="note-backref" href="#noteref-1">↩</a></p></li></ol></note-list></article-back></article>'
  - source: 'A claim<^ A footnote written with the sigil.>.'
    notes: |
      The <^ …> footnote sigil (#416): ergonomic sugar for <note | …>. It desugars
      to <note | A footnote written with the sigil.> — byte-identical output, and
      the note's position follows the document note-position config just like any
      <note> (a bottom footnote by default). v1 is content-only; use the <note>
      longhand to id or otherwise attribute a footnote. (No stored golden: the
      render is exactly the <note> examples above.)
  - source: 'A definition<note position=margin | A margin note.>.'
    ehtml: '<div class="enscribe-layout enscribe-layout--margin"><main class="enscribe-body"><article><article-body><p>A definition<sup data-note-id="note-1" id="noteref-1"><a href="#note-1">1</a></sup><sidenote><sup>1</sup> A margin note.</sidenote>.</p></article-body><article-back><note-list class="notes"><ol><li class="sidenote-fallback in-margin" id="note-1"><p><sup>1</sup> A margin note. <a aria-label="back to text" class="note-backref" href="#noteref-1">↩</a></p></li></ol></note-list></article-back></article></main></div>'
related_plugins:
  - name: enscribeNotes
    runs_after: enscribeSectionNesting
    purpose: |
      Assigns sequential numbers, replaces <note> nodes with markers,
      collects content into <note-list> at the appropriate location.
---

# `<note>`

A note is a substantive remark, qualification, or commentary that extends the main argument without belonging in the main flow. Substantive footnotes, endnotes, side notes, marginalia.


## Semantic intent

Use `<note>` for authorial content that deserves a place in the document but would interrupt the main argument if left inline. Common uses:

- Qualifications ("Though see X for a counterargument").
- Tangential observations ("This effect was first noted by Y in 1923").
- Technical details that interrupt the main flow ("The exact value depends on the measurement method").
- Editorial remarks in scholarly editions.
- Translator notes in translated works.

`<note>` is **not** for bibliographic citations rendered as footnotes. Citations use `<cite>`; the rendering style (inline author-year, inline numeric, footnote, endnote) is a citation-style concern handled by the citation resolver, not a use of `<note>`.

## Authoring

Notes are written inline at the location where they logically belong to the surrounding prose:

```
The claim has empirical support<note | Multiple studies confirm this — see Smith 2019, Jones 2020, and Chen 2021.>.
```

The `<note>` appears in the source where the author wants the note to attach. Where the note's content ends up — collected into a `<note-list>`, or set inline-adjacent in the margin — is determined by the note's `placement` (with the document's `note-scope`) and the document-level `note-position` render mode, not by where the author placed the source.

This separation means the same source produces different rendered outputs depending on configuration. A note with `placement=end` (the default) collects into the back-matter `<note-list>`; `placement=foot` marks it as a footnote (collected per the document's `note-scope` unit); `placement=side` renders it inline-adjacent as a sidenote. Independently, `note-position=margin` projects every numbered note into the page margin (Tufte sidenotes).

## Note numbering

Notes are numbered automatically based on document order. The `enscribeNoteNumbering` plugin walks the document, finds notes in source order, and assigns sequential numbers. The number appears as a visible reference marker (typically a superscript) at the note's source location, and the note itself is labeled with the same number when displayed.

Authors who need to override numbering can specify the `number` kwarg, but this is rare.

## Placement

Two independent settings govern where a note's content ends up.

**Per-note `position`** — a kwarg on the individual `<note>` (`placement` is the equivalent spelling). One note type, three positions:

| Value | Behavior |
|-------|----------|
| `end` (default) | Collected into the back-matter `<note-list>`. |
| `foot` | Marked as a footnote (note-list class `footnotes`); collected per the document's `note-scope` unit. |
| `margin` | A **margin note**: numbered and collected like any note (a `sidenote-fallback` list item as the below-breakpoint fallback), with its content **also** projected into the page margin beside its marker — per-note, independent of the document `note-position` default. Its entry in the list is hidden while the copy in the margin is in sight, and no other entry is. `side` is a legacy alias for `margin` (#333). |

Numbering is independent of position: every note is numbered regardless of where it sits.

**Document-level `note-scope`** (`document` \| `chapter` \| `section`) chooses the collection *unit* for `end`/`foot` notes: one `<note-list>` at the document end, one per chapter, or one per section. A page, such as a chapter's own, lists every note it marks, whatever the unit.

**Document-level `note-position`** (`bottom` default \| `margin`) is a document-wide render mode: `margin` projects **every** numbered note into the page margin (#33) — the whole-document counterpart of the per-note `position=margin`. See [`<article>`](article.md) and [`<config>`](config.md).

True per-page paged footnotes (notes physically at the bottom of each printed page) need print pagination and are not yet built.

## Cross-referencing notes

Notes can be cross-referenced using `<xref>` and the note's id:

```
We addressed this concern earlier<note #methodology | Our methodology section explains the data collection procedure.>.

Later, we revisit the issue (see <xref methodology>).
```

The `id` on `<note>` is either author-supplied (as `#methodology` above) or auto-generated. Cross-references resolve to the note number in the rendered output.

## Attributes

`type` classifies the note's content:

- `substantive` — authorial commentary (default; usually omitted).
- `technical` — technical detail or qualification.
- `editorial` — editorial remark in a scholarly edition.
- `translator` — translator's note in a translated work.
- `other` — anything not covered above.

The classification mostly affects rendering. Different note types may render differently in print or use different visual markers.

`number` overrides the auto-assigned note number. Almost never needed; only for documents that need explicit non-sequential numbering.

`position` overrides the document-level placement for this specific note.

## JATS mapping

Position drives the JATS element — a footnote and a margin note are different elements in JATS — while numbering stays independent (a margin note carries its number as a `<label>`, but the element does not imply un/numbered):

| enscribe | JATS |
|-----------|------|
| `<note>` (position `end` / `foot`) | `<fn>` in a `<fn-group>`; the marker → `<xref ref-type="fn">` |
| `<note position=margin>` | `<boxed-text content-type="marginnote">` at the marker position (emitted inline; `<label>` = number) |
| `<note id="...">` | `<fn id="...">` (or `<boxed-text id="...">` for a margin note) |
| `type` kwarg | `fn-type` attribute (when applicable) |

The cross-reference from prose to a note in JATS uses `<xref ref-type="fn" rid="...">`. Enscribe's `<xref>` produces this when the target is a note. Both directions round-trip: a JATS `<fn>` imports back to `<note>`, and a `<boxed-text content-type="marginnote">` imports back to `<note position=margin>` (element → position; the number is enscribe's to recompute).

## Authoring patterns

**Inline substantive note.**

```
The result was striking<note | This was the most surprising finding of the study.>.
```

**Note with explicit id for cross-referencing.**

```
The methodology was rigorous<note #methodology | The procedure followed standard randomized controlled trial protocols.>.

We discuss this further in the methods section, building on the points outlined above (<xref methodology>).
```

**Note with type classification.**

```
The translation preserves the original metaphor<note type=translator | The original Greek phrase carries connotations not fully captured in English.>.
```

**A single note placed in the margin.**

```
The claim is uncontroversial<note position=margin | At least, it is uncontroversial in the field.>.
```

In a document where most notes collect into the back-matter list, this specific note is *also* projected into the page margin beside its marker — a per-note margin note, independent of the document `note-position` default.

## Render-mode lowering

`<note>` is a custom element. In render mode, the rendering depends on its `position`:

- `position=end` (default): collected by the placement plugin into a `<note-list>` at the document back-matter.
- `position=foot`: collected per the document's `note-scope` unit; the `<note-list>` carries the `footnotes` class. (True per-page paged footnotes need print pagination — not yet built.)
- `position=margin`: numbered and collected like any note, and its content is **also** projected into the page margin beside its marker as a `<sidenote>` (CSS float; the bottom `<note-list>` is the below-breakpoint fallback). `side` is a legacy alias.

The note's reference marker (the number that appears in the prose) is generated by the `enscribeNoteNumbering` plugin and may be a `<sup>` or styled `<a>` depending on rendering mode.

## See also

- [`<note-list>`](note-list.md) — the container for collected end-notes (auto-generated).
- [`<cite>`](cite.md) — for bibliographic citations (different semantic role).
- [`<aside>`](aside.md) — for tangential content kept in place (different semantic intent).
- [`<xref>`](xref.md) — for cross-referencing notes by id.
