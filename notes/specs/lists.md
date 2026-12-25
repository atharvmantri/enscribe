# Lists — `<list>` / `<li>`  (marker model, HTML-shaped eHTML)

## Shape
Lists work like sections: a marker, then content after it. `<li>` marks an item; the
item's content is everything after `<li>` until the next item marker, a nested `<list>`,
or `</list>`. No pipe, no wrapper — items aren't bounded by `>`. That is what makes
nesting clean.

Authoring: `<list>` / `<li>`. eHTML: HTML (`ul` / `ol` / `li`). Render: identity.

**One shape** (#484, ruled 2026-12-12). After the gate (`normalize-to-canonical.js`) every list is a `<list>` tag
that holds only `<li>` tags, whichever way it was written: Markdown's `-`, `*`, `+` and `1.`; the markers `<li>`,
`<->` and `<*>`; the pipe form `<li | …>`; a `-` item inside a `<list>`; an importer's tree. An item runs from its
start to the next item's start, whatever starts it. The gate groups the items, so every step after it — section
nesting, the content check, the page, the exports, the writer of the source — meets one shape. The list entry
(`list.md`) and the item entry (`li.md`) in the vocabulary say what each holds.

## Item markers — three registers, one eHTML
- Canonical: `<li>`, or `<li | …>` for an item whose words stand after a bar
- Sigil: `<->` or `<*>`  (interchangeable, like markdown's two bullet chars)
- Markdown: `-`, `*` or `+`, and `1.` for an ordered list
All mark an item the same way: the gate makes each an `<li>`.

## Item content
Runs after the marker until the next item's start, whatever starts it (a marker, `<li | …>`, a Markdown item), or
`</list>`. A nested `<list>` belongs to the item, and so do the blocks after it, up to the next item. It can be
multiple paragraphs — they follow the normal paragraph rules and need no indentation.

**The marker is only the marker.** What follows it on its line (after the spaces) is read as
that line would be read on its own. So the item's first paragraph is a paragraph like any
other: a line directly under it continues it (`shorthand-syntax.md`, "A tag that sits in a line
of text"), and a tag opened on the marker's line holds it open across lines ("A tag holds its
paragraph open"). A block may begin right after the marker: `<li> > a quote` is a quote,
`` <li> ``` `` opens a code fence, and `<li> - x` is an empty item followed by the item `x`, as
`- x` on a line of its own inside a `<list>` is (§"Item markers").

**Where an item ends.** A line that begins with a marker starts the next item — a tag still
open in the item's paragraph is unclosed there and flagged in its own item, as in a Markdown
list item — unless a block begun in the item still owns its lines (a code fence, an HTML block,
a nested `<list>`, a tag that begins its own line), whose line it then is.
(Ruled 2026-12-12, #484: a forgotten `>` costs one item, not the rest of the list, and the two
spellings of one list give one page.)
**An item's paragraphs** (RUL-3). An item's run of words is a paragraph. An item that holds exactly one paragraph
shows it bare, beside any other block it holds (a nested list, a code block); an item that holds more than one
shows every paragraph in `<p>`. This is the **tight/loose** content-model state (`li` carries
`contains: [inline, block]`), defined in `notes/specs/shape-tokens.md` §"Content model and single-paragraph
wrapping". The tree keeps an item's paragraphs as written; one function decides what is shown bare, and the page
and the Pandoc export ask it. Nothing reads blank lines between items, or Markdown's
`spread`: the same list written with and without blank lines gives one page. The space between items is the
stylesheet's business (#631): a class on the list, not a flag or a setting.

**What an author wrote is never dropped without a word.** What stands before a list's first item is said, and
kept as written before the list. An item written with a bar, `<li | x>`, is an item like any other. A heading in an
item is shown as an ordinary line with its mark, as in a footnote, and is not a section (#616). A task list's box,
`[ ]` or `[x]`, is the item's own words, printed as typed (#481).

## Recognition
Markers are recognized only at flow position — a marker begins a line. An inline
`<-` / `->` in prose (R's `x <- y`, an arrow) is never claimed. A marker is read as
Markdown's `-` is: as a container that opens at the start of a line (after at most three
spaces) and holds the item's lines, so it is claimed ahead of every block construct and
the HTML tag name `li` is no collision here. An item outside a `<list>` has no list to stand in: it is said, and shown as it was
written (a marker as its sign, `<li | …>` as typed), as a tag that cannot stand where it is written is shown.

## `<list {args}>` container
- Explicit `</list>` close.
- Ordered vs unordered is the element: `<list>` → `ul`; `<list ordered>` (the flag, also `+ordered`) → `ol`.
- `marker=` sets CSS `list-style-type`, passed straight through (decimal, lower-roman,
  upper-alpha, disc, …); its values are on the list's page in the vocabulary (`list.md`). `start=N` and the flag
  `reversed` on ordered lists. Unknown marker → default + flag.
- The writer of the source writes the list back from the tag: its flags `+ordered` and `+reversed` (#230), its
  settings, and each item after its marker.

## Nesting
A `<list>…</list>` inside an item. The nested list belongs to that item; the next outer
`<li>` resumes the outer list.

## eHTML / export
Renders as `ul`/`ol` + `li` (render is identity). JATS export translates the tag to
`<list list-type>` / `<list-item>`. The Pandoc export reads the item's paragraphs by the same rule as the page:
an item of one paragraph is `Plain`, any other paragraph `Para`.

## Round-trip
`<list>`/`<li>` ↔ eHTML ↔ sigil markers, lossless. Markdown `-`/`*` is the lossy register.
Reading a list back from a document written in HTML is not built yet: the reader keeps a `<ul>` or an `<ol>`
with its `<li>` as an HTML element, not the shorthand's list (#886, item 2; `ehtml-spelling.md`).

## Strict-mode
- `off`: `<li>`, `<->`/`<*>`, and `-`/`*` all author.
- `sigil`: `<li>` and `<->`/`<*>`; markdown off + flagged.
- `canonical`: only `<li>`; sigil + markdown off + flagged.