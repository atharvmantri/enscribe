---
semantic_role: code-block
category: code
id_prefix: code
semantic_family: notation
html_output:
  element: code-block
  is_html_native: false
  notes: |
    The vocabulary entry key is "code-block", but the rendered HTML does NOT
    use a <code-block> wrapping element. The handler emits <pre><code ...>
    directly. A Markdown fence is this element too: the gate makes it one, its
    first line read as the sign's opener (notes/specs/interpreter.md, "Fenced
    code: one node in three spellings"; #480). The element field is used only
    as a dispatch key for the interpreter. A code block has no caption and no
    title (#820: a listing with a caption is a figure that holds its code,
    `<fig caption="…" | <code-block …>>`): a `caption=` or `title=` written on
    one is not shown, and the run says so, and how to write one (#857).
enscribe_attributes:
  positional:
    - name: language
      kind: word
      role: language
      notes: |
        The language the code is written in, emitted as a `language-X` class on the <code>.
        `enscribe` (or `emd`, the file's extension: the same) says the box holds Enscribe's
        own source: the page shows it in the colours the editor shows it in, and the class
        is `language-enscribe`. A box with no language, or another's, stays plain.
  id:
    maps_to: id
    notes: |
      Placed on <code>. Used as cross-reference target.
  classes:
    maps_to: class
    notes: |
      Added to <code> alongside any language class.
  kwargs:
    options:
      notes: |
        A code cell's label and options, as its header wrote them. An imported Quarto or R
        Markdown cell (```{r setup, echo=FALSE}) is a code block with the class `cell`, and
        keeps `setup, echo=FALSE` here, so that an export writes the cell back as it was
        (notes/specs/interchange.md, "The Quarto table"). Enscribe does not read the value,
        and the page does not show it.
    src:
      notes: |
        An @id reference (Option A / #313) that pulls a stored <dataset> declared in
        <data> and renders its opaque bytes as the code block's verbatim body —
        e.g. <code-block src="@snippet"> renders <dataset #snippet python>…</dataset>.
        This is the WHITESPACE-SAFE home for multi-line code: because the body renders
        as <pre><code>, the pretty-printer preserves the author's indentation
        byte-for-byte (a bare <code src="@id"> renders inline and collapses it — a lint
        nudges authors here). The dataset's format hint, when the <code-block> names no
        language, seeds the language positional (language-X highlight class). An
        unresolved id — or a wrong-kind id (an image or external asset, not a <dataset>)
        — is a visible asset-error. Inline body (the sigil / <code-block …>…</code-block>)
        is unaffected. A file-path src is not read here (the handler reads no files);
        source a <dataset> instead.
content:
  notes: |
    The pipe content is verbatim code source. No markdown idioms or enscribe
    constructs are interpreted inside the code block. Newlines are preserved.
shorthand_examples:
  - source: '<``` python | print("hello, world") ```>'
    ehtml: '<pre><code class="language-python"> print("hello, world") </code></pre>'
    notes: |
      The triple-backtick sigil. The first positional token is the
      language (emitted as a `language-X` class on the <code>); the pipe
      separates it from the verbatim, whitespace-preserving content — the
      pipe-form padding (the spaces around the content) is KEPT, since
      whitespace in code is significant and visible to the reader. (#327)
  - source: '<``` r .cell options="setup, echo=FALSE" | x <- 1 ```>'
    ehtml: '<pre><code class="language-r cell"> x &#x3C;- 1 </code></pre>'
    notes: |
      A code cell imported from Quarto or R Markdown: its language, the class `cell`, and
      its header's label and options in `options`, kept for export and not shown. Nothing
      runs.
  - source: |-
      ```python #code:fence
      print(1)
      ```
    ehtml: |-
      <pre><code class="language-python" id="code:fence">print(1)
      </code></pre>
    notes: |
      A Markdown fence is the same code block. Its first line is read as the
      sign's opener, so it takes an id, classes and attributes as the sign does.
      Its text is the lines between the fences. (#480)
  - source: |-
      ```enscribe
      A <b | bold> word.
      ```
    ehtml: |-
      <pre><code class="language-enscribe">A <span class="enscribe-source-tag enscribe-source-bracket">&#x3C;</span><span class="enscribe-source-tag enscribe-source-tag-name">b</span><span class="enscribe-source-tag"> </span><span class="enscribe-source-tag enscribe-source-bar">|</span><span class="enscribe-source-tag enscribe-source-tag-words"> bold</span><span class="enscribe-source-tag enscribe-source-bracket">></span> word.
      </code></pre>
    notes: |
      A box whose language is `enscribe` (or `emd`, the file's extension) holds
      Enscribe's own source: the page shows it in the colours the editor shows it
      in, in your own documents as on these pages. A box with no language, or
      another language's, stays plain. (#17)
  - source: '<``` this is all content ```>'
    ehtml: '<pre><code> this is all content </code></pre>'
    notes: |
      The no-pipe form: the entire body is opaque content with no language
      extraction.
interpreter_strategy: handler
handler_module: ./handlers/code-block.js
jats_counterpart:
  element: code
  notes: |
    JATS <code> inside <preformat> for block code. The language attribute
    maps to the JATS language attribute on <code>. Equation numbering and
    cross-references are handled separately.
---

# `<code-block>`

A block of code, with an optional language, id, classes and attributes. It is
written as the sign `` <``` … ```> ``, in the long form `<code-block>…</code-block>`,
or as a Markdown fence; the three are one element. The content is verbatim code
rendered as `<pre><code>`.

## Authoring syntax

```
<``` python | x = 1 + 2 ```>
<``` python #code:example | def f(): return 1 ```>
<``` python .highlighted | print("hello") ```>
```

The first positional token is the language. The `#id` and `.class` tokens follow.
The `|` pipe separates attributes from content. If no pipe is present, the entire
sigil body is treated as opaque content with no language extraction.

## Rendered output

```html
<pre><code class="language-python" id="code:example">def f(): return 1</code></pre>
```

Id and classes are placed on `<code>`, not `<pre>`. The language class
(`language-X`) is added before any sigil-provided classes.

## Markdown fence

~~~~
```python #code:example
def f(): return 1
```
~~~~

The fence is the same element. Its first line is read as the sign's opener is, so
the language, `#id`, `.class` and attributes go there. Its text is the lines between
the fences. A first line that cannot be read keeps its first word as the language,
and the run says which words were not read.

## Enscribe's own source

A box whose language is `enscribe` holds Enscribe's own source; `emd`, the file's
extension, says the same. The page shows such a box in the colours the editor shows it
in: each tag, sign, setting and mark as Enscribe reads it. Your own documents get the
colours the same way, by the word. A box with no language, or with another language's,
stays plain.

## No-pipe form

```
<``` this is all content ```>
```

renders as:

```html
<pre><code>this is all content</code></pre>
```

No language extraction occurs. If you want a language, use the pipe form.
