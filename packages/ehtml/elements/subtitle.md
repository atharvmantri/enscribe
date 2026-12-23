---
semantic_role: subtitle
html_name: emd-subtitle
category: metadata
semantic_family: declarations-and-metadata
html_output:
  element: subtitle
  is_html_native: false
  default_attributes: {}
enscribe_attributes:
  id:
    maps_to: id
  classes:
    maps_to: class
content:
  shape:
    contains: [inline]
  becomes: children
jats_counterpart:
  element: subtitle
  notes: |
    JATS uses <subtitle> inside <title-group> (for articles) or
    <book-title-group> (for books).
shorthand_examples:
  - source: |
      <meta>
        <title | The Effect of Elephants on Climate>
        <subtitle | A Multi-Year Field Study in Tanzania>
      </meta>
    ehtml: '<article><article-front><title-block><article-title><h1>The Effect of Elephants on Climate</h1></article-title><article-subtitle>A Multi-Year Field Study in Tanzania</article-subtitle></title-block></article-front></article>'
interpreter_strategy: schema
---

# `<subtitle>` (in metadata context)

The document subtitle. Authored inside `<meta>` adjacent to `<title>`.

## Semantic intent

`<subtitle>` provides a secondary title that complements the main title. Common in scholarly publishing where the main title is descriptive ("Climate Change") and the subtitle adds specificity ("Evidence from Long-Term Forest Studies").

## Authoring

```
<meta>
  <title | The Effect of Elephants on Climate>
  <subtitle | A Multi-Year Field Study in Tanzania>
</meta>
```

The subtitle is always written inside `<meta>` adjacent to `<title>`. There is no shorthand on the container element for subtitles (unlike titles, which have the container-pipe shorthand).

## Promotion to eHTML

Like `<title>`, `<subtitle>` is promoted to an eHTML element based on the surrounding container:

| Surrounding container | Promotion target |
|----------------------|------------------|
| `<article>` | `<article-subtitle>` |
| `<book>` | `<book-subtitle>` |

## Content

Prose, parsed recursively. Inline elements work normally.

## JATS mapping

| eHTML (after promotion) | JATS |
|---------------------------|------|
| `<article-subtitle>` | `<subtitle>` (inside `<title-group>`) |
| `<book-subtitle>` | `<subtitle>` (inside `<book-title-group>`) |

## Render-mode lowering

In render mode, the subtitle appears with the title in the article header or title page. The `<head>` `<title>` (browser tab) typically uses just the main title, not the subtitle.

## See also

- [`<title>`](title.md) — the main title element.
- [`<meta>`](meta.md) — the metadata wrapper.
