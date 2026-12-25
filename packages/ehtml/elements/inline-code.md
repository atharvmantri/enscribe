---
semantic_role: inline-code
html_name: code
category: code
source_position: inline
semantic_family: notation
html_output:
  element: inline-code
  is_html_native: false
  notes: |
    The vocabulary entry key is "inline-code", but the rendered HTML does NOT
    use an <inline-code> wrapping element. The handler emits <code ...>
    directly, matching the output of markdown backtick spans. The element
    field is used only as a dispatch key for the interpreter.
enscribe_attributes:
  positional:
    - name: language
      kind: word
      role: language
      notes: |
        The language of the code, emitted as a `language-X` class. `enscribe` (or `emd`) is
        Enscribe's own source, shown in the editor's colours.
  id:
    maps_to: id
    notes: |
      Placed on <code>. Used as cross-reference target.
  classes:
    maps_to: class
    notes: |
      Added to <code> alongside any language class.
content:
  notes: |
    The pipe content is verbatim code source. No markdown idioms or enscribe
    constructs are interpreted inside inline code.
shorthand_examples:
  - source: 'Assign with <` x = 1 `> at the top of the function.'
    ehtml: '<p>Assign with <code>x = 1</code> at the top of the function.</p>'
    notes: |
      The single-backtick sigil. With a space after the back-tick it takes no
      settings: the whole body is code, rendered as <code> (the same output as
      a Markdown backtick span). One space at each side of the code is the
      sign's own and is dropped, as Markdown drops it from a code span; code
      that begins or ends with a space is written with two. Code that holds
      the sigil's own closer, or begins with a backtick, goes in the long form,
      <inline-code> … </inline-code>. (#488)
  - source: 'Count the lines with <` ls | wc -l `> in a shell.'
    ehtml: '<p>Count the lines with <code>ls | wc -l</code> in a shell.</p>'
    notes: |
      With a space after the back-tick a bar is a character of the code.
  - source: 'Call <`python | factorial(n) `> to recurse.'
    ehtml: '<p>Call <code class="language-python">factorial(n)</code> to recurse.</p>'
    notes: |
      Settings stand right after the back-tick, with no space, as a language
      stands right after a Markdown fence: the first word is the language,
      emitted as a `language-X` class on the <code> (discoverable by
      highlighters). The interpreter colours one language itself: Enscribe's
      own, `enscribe` or `emd`, in the colours the editor gives it (#17).
  - source: 'The code sign is <inline-code><` … `></inline-code>.'
    ehtml: '<p>The code sign is <code>&#x3C;` … `></code>.</p>'
    notes: |
      The long form, for code the sigil cannot hold: here the code holds the
      sigil's own closer. It is read as it stands up to its closing tag. (#488)
interpreter_strategy: handler
handler_module: ./handlers/inline-code.js
jats_counterpart:
  element: monospace
  notes: |
    JATS uses <monospace> for inline code-like content. If a language is
    specified, it is not directly representable in JATS monospace; the
    attribute is dropped on export.
---

# `<inline-code>`

Inline code sigil — an inline code span with optional language, id, and classes.
The content is verbatim code rendered as `<code>`.

## Authoring syntax

```
<` x = 1 `>
<` ls | wc -l `>
<`#my-snippet | x = 1 `>
<`python | factorial(n) `>
<`python #my-snippet .highlighted | factorial(n) `>
<inline-code python><`x`></inline-code>
```

Settings stand right after the back-tick, with no space between, and end at the `|`. The first
positional token is the optional language (produces `language-X` class); the `#id` and `.class`
tokens follow. With a space after the back-tick the sign takes no settings: its whole body is code,
a `|` included (`<` ls | wc -l `>`). One space at each side of the code is the sign's own, as in a
Markdown code span. A `{` right after the back-tick is kept for code that runs: until that is
built, such a sign is code, shown as written. A code block's sign is as before: its settings may
follow a space.

The last line is the long form. Use it for code the sigil cannot hold: code that
holds the sigil's own closer, a backtick and then `>`, or that begins with a
backtick. It takes the same arguments, and its content is read as it stands, up to
`</inline-code>`.

## Relationship to `code.md`

`code.md` is the eHTML vocabulary entry for the `<code>` HTML element.
`inline-code.md` is the interpreter dispatch entry for the single-backtick
sigil. Both ultimately produce `<code>` in HTML; the separation allows the
sigil dispatch to use a handler while keeping `<code>` as a plain schema
element for direct eHTML authoring.

## Notes

- Inline code in another language is not coloured. The `language-X`
  class makes the element discoverable by shiki/prism if desired.
- Inline code marked `enscribe` (or `emd`) holds Enscribe's own source. The
  interpreter writes it in the colours the editor gives it (#17).
- Inline code does not have a block-level counterpart in this entry;
  use the code-block sigil or markdown fenced code blocks for multi-line code.
