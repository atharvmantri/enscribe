---
semantic_role: a
html_name: a
category: inline-formatting
source_position: inline
semantic_family: quotation-and-sourcing
html_output:
  element: a
  is_html_native: true
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
  kwargs:
    href:
      maps_to: href
      notes: |
        The URL or fragment identifier the anchor points to. Required
        for hyperlinks; optional for anchors used as link targets.
    target:
      maps_to: target
      values: [_self, _blank, _parent, _top]
      notes: |
        How the link opens. _blank opens in a new tab/window.
    rel:
      maps_to: rel
      notes: |
        Relationship between the current document and the link target.
        Common values: nofollow, noopener, noreferrer, external.
    title:
      maps_to: title
      notes: |
        Tooltip text shown on hover.
  booleans:
    download:
      maps_to: download
      default: false
      notes: |
        The browser saves the file the link points to, instead of opening it (HTML's
        `download`). It is about the page, not the document: an export leaves it out (#824).
        Written `+download`: a bare `download` first in the tag is where the link leads, the
        page named download.
  positional:
    - name: href
      kind: address
      notes: |
        The link target as the first positional argument:
        `<a https://example.com | text>`. The normalize-to-canonical gate
        promotes it to the `href` kwarg (the explicit `href=` form wins if
        both are given). Covers ordinary absolute/relative URLs and query
        strings unquoted; a fragment-only target (`#sec`) must use
        `href="#sec"` because a leading `#` is the id sigil, and a URL
        containing `>` or spaces must use the `href="..."` kwarg (there is no
        quoted-positional form).
content:
  shape:
    contains: [inline]
  becomes: children
  notes: |
    Link text. The visible label for the link.
jats_counterpart:
  element: ext-link
  attributes:
    'ext-link-type': uri
    'xlink:href': from href
  notes: |
    JATS uses <ext-link> for external links and <xref> for internal
    cross-references. Enscribe's <a> maps to <ext-link> for external
    URLs; for internal references (enscribe id targets), the JATS
    exporter typically transforms the link into an <xref> instead.
shorthand_examples:
  - source: 'See <a https://example.com/docs | the documentation>.'
    ehtml: '<p>See <a href="https://example.com/docs">the documentation</a>.</p>'
    notes: |
      The positional URL form — the target is the first argument, the pipe
      content is the link text. The most common authoring path. (Markdown
      `[text](url)` is not read; it shows as typed.)
  - source: 'The data are at https://example.com/data, or write to jane@example.org.'
    ehtml: '<p>The data are at <a href="https://example.com/data">https://example.com/data</a>, or write to <a href="mailto:jane@example.org">jane@example.org</a>.</p>'
    notes: |
      An address typed in a sentence is a link that shows what was typed: a
      web address (https://…, www.…) or an email address. A full stop or a
      comma after it is not part of it.
  - source: 'Not a link: https\://example.com/data.'
    ehtml: '<p>Not a link: https://example.com/data.</p>'
    notes: |
      A backslash before the character that makes an address one (its
      colon, the dot after www, or its @) keeps it as words.
  - source: 'See <a https://example.com/docs | https://example.com/docs>.'
    ehtml: '<p>See <a href="https://example.com/docs">https://example.com/docs</a>.</p>'
    notes: |
      A link's words hold no link: an address typed as a link's words is
      words, so this is one link.
  - source: 'See <a https://example.com/docs> for more.'
    ehtml: '<p>See <a href="https://example.com/docs">https://example.com/docs</a> for more.</p>'
    notes: |
      A link with no words shows its address (also the slash form,
      <a https://example.com/docs />).
  - source: 'Write to <a mailto:jane@example.org> today.'
    ehtml: '<p>Write to <a href="mailto:jane@example.org">jane@example.org</a> today.</p>'
    notes: |
      An email link with no words shows the address without mailto:.
  - source: '<a href=https://example.com | the example site>'
    ehtml: '<p><a href="https://example.com">the example site</a></p>'
  - source: '<a href=https://example.com target=_blank rel=noopener | external link>'
    ehtml: '<p><a href="https://example.com" target="_blank" rel="noopener">external link</a></p>'
  - source: |
      <a href=#section-2 | jump to Section 2>

      <section #section-2 | Section 2>
    ehtml: |
      <p><a href="#section-2">jump to Section 2</a></p>
      <section id="section-2"><section-title><h2>Section 2</h2></section-title></section>
    notes: |
      Internal links use fragment identifiers pointing at element ids — here
      the in-scope <section #section-2> the link targets.
interpreter_strategy: handler
handler_module: ./handlers/a.js
---

# `<a>`

Anchor — a hyperlink to another resource (external URL, internal fragment, file, or other target).

## Semantic intent

`<a>` is HTML's element for hyperlinks. The href attribute identifies the target; the content is the visible link text. The element handles both external links (URLs to other sites) and internal links (fragment identifiers pointing at elements within the same document).

## Authoring

**Positional-URL form (most common).**

```
See <a https://example.com/docs | the documentation>.
```

The first argument is the URL; the pipe content is the link text. Markdown's `[text](url)` is **not** read: its characters show as typed, and an address in them is a link like any other (`notes/specs/shorthand-syntax.md`, "Markdown links and images are not read").

**An address typed in text is a link.** A web address (`https://…`, `www.…`) or an email address standing in a sentence is an `<a>` that shows the address as typed; a backslash before its `:`, its `.` after `www` or its `@` keeps it as words (`notes/specs/idioms.md`, "An address in text is a link"). A link's words hold no link: an address typed inside an `<a>`'s words is words, so `<a https://example.com | https://example.com>` is one link.

**A link with no words shows its address.** `<a https://example.com>` (also `<a https://example.com />` and `<a href=https://example.com />`) shows `https://example.com`; an email link shows the address without `mailto:`, as a typed address does (`<a mailto:jg@gombe.example>` shows `jg@gombe.example`). A link to a page of a website, `<a {slug}>`, shows that page's title instead (`notes/specs/spec-internal-links.md`). The words are made when the page is rendered: the document keeps the link as written, and `lift` writes `<a href=https://example.com>`.

**An address's own characters are shown as typed.** The words of a link that shows its own address (the address, or the address without its `mailto:`, or a `www.` address without the `http://` the link adds) are left exactly as typed by the page's typography: `https://example.com/a--b` keeps its two hyphens, as the link's target does (`notes/specs/lift-lower-round-trip.md`, "Verbatim-exempt").

**Explicit form.**

```
<a href=https://example.com | the example site>
```

Used when attributes beyond href are needed (target, rel, title).

**Internal link.**

```
See <a href=#section-2 | Section 2>.
```

The fragment identifier points at an element with the corresponding id.

## Attributes

`href` is the link target. Required for hyperlinks. Can be:

- An absolute URL (`https://example.com`).
- A relative URL (`./docs/guide.html`).
- A fragment identifier (`#section-id`) pointing at a place: an element with that id, or a heading's address. On a website, a place that another page holds takes the reader to that page; in a book cut into pages, a place in another chapter takes the reader to that chapter's page.
- A page of a website, by its name (`<a install | the install page>`), or a place on it (`<a install#sec:windows | the Windows steps>`), which takes the reader to the page and then to the place.
- A `mailto:` link (`mailto:author@example.com`).

When no page holds the place a link names, the link still goes to its page, and the build says so once for each such link: "the link to `#sec:windows` (on the page `install`) finds no such place" (`notes/specs/spec-internal-links.md`, "A link to a place").

A page has a name only on a website. In a document built on its own, a link to a page by its name keeps its words but goes nowhere, and the render says so once for each such link: "the link to the page `install` goes nowhere: a page has a name only on a website". With no words, it shows its address as written, `install`.

`target` controls how the link opens. `_blank` opens in a new tab. Other values are rare.

`rel` describes the relationship between the current page and the target. Common values: `nofollow`, `noopener`, `noreferrer`, `external`. Multiple values are space-separated.

`title` provides tooltip text shown on hover.

## Internal vs external links

For external URLs, `<a>` is the natural element. For internal references to numbered elements (figures, equations, sections), `<xref>` is more appropriate because:

- `<xref>` carries semantic meaning ("this is a cross-reference").
- `<xref>` resolves through the cross-reference plugin, generating appropriate link text and number.
- `<xref>` exports to JATS as JATS's own `<xref>`, which has cross-reference semantics.

Use `<a href=#id>` when you want a generic link that doesn't participate in the numbering or cross-reference system. Use `<xref id>` when the link is a scholarly cross-reference to a numbered element.

## JATS mapping

| enscribe | JATS |
|-----------|------|
| `<a href="https://...">` | `<ext-link ext-link-type="uri" xlink:href="...">` |
| `<a href="#id">` | typically transformed to `<xref rid="id">` if the target is a numbered element |
| `<a href="mailto:...">` | `<email>` |

The JATS exporter dispatches based on the href value.

## Render-mode lowering

`<a>` is HTML-native; no lowering needed.

**A link inside the words.** A link's words can hold a note, a cross-reference or another link:
`<a https://example.com | the <note | a note> site>`. HTML has no link inside a link, so the page writes the outer link in
pieces around the inner one: "the" and "site" both lead to `https://example.com`, and the note's mark stands between
them and works. Emphasis around the whole stays around the whole. The same rule holds for every kind of link
(`render-quality.md` §0.5, "A link inside a link"; #502). A screen reader hears each piece as a link of its own.

A link whose words are only another link, `<a https://example.com | <a https://other.example | other>>`, cannot be
shown as written: the page shows the inner link, and the outer one stays as an empty anchor where it began.

## See also

- [`<xref>`](xref.md) — for scholarly cross-references to numbered elements.
- [`<cite>`](cite.md) — for citations to bibliography entries.
