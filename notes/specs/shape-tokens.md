# Shape tokens

Vocabulary entries classify the content an element accepts using three abstract tokens in their `content.shape` / `contains` fields. This document defines those tokens and the classification convention.

> **Where these tokens are read.** Twice, and only from each element's own entry: the single-paragraph wrapping gate reads them to decide whether a tag's single paragraph is kept (§"Content model and single-paragraph wrapping"), and the content-model check reads them to flag a tag that holds a kind it may not hold (§"What a tag may hold is checked"). Dispatch keys on the tagname and the entry's `interpreter_strategy` / `enscribe_attributes`, not on `content.shape`. (An earlier schema validator that expanded the tokens into hand-written lists of tag names was removed unwired, in an earlier change; the check is not that validator: it reads the entries themselves and never refuses content.)

## The three tokens

- **`inline`** — content that appears within a flow of prose without breaking the line (semantic emphasis, inline code, links, cross-references, inline note markers, and the like).
- **`block`** — content that produces a block-level visual unit, breaking the line and occupying its own vertical region (paragraphs, asides and blockquotes, figures, tables, lists, collected note lists and bibliographies).
- **`section`** — content that establishes or contains structural divisions: the `<section>` / `<sub-section>` / `<sub-sub-section>` depth ladder, and `<book-part>`.

The three tokens describe content: what an element *holds*. **The per-element classification lives in each element's vocabulary entry (`content.shape`), which is its source of truth** — this document defines what the tokens *mean*, not which elements carry which token. Where an element itself *sits* is a different fact, with a field of its own (§"Where an element sits: `source_position`").

## Using the tokens in vocabulary entries

Entries reference the tokens in their `content.shape` field's `contains` arrays. Illustrative shapes:

A paragraph contains inline content only:

```yaml
content:
  shape:
    contains: [inline]
```

A section contains block-level body content plus nested sub-sections:

```yaml
content:
  shape:
    - element: section-title
      required: false
    - element: body
      contains: [block, section]
```

A list item contains both inline content (most items) and block content (multi-paragraph items, nested lists):

```yaml
content:
  shape:
    contains: [inline, block]
```

Mixing categories within one content model is normal: section bodies mix `block` and `section`; list items, asides, and blockquotes mix `inline` and `block`.

## Where an element sits: `source_position`

`contains` records what an element holds, never where the element itself sits. `<note>` shows the difference: its marker sits in a line of prose, and it holds block content (a note may have paragraphs), so it declares `contains: [block]` and `source_position: inline`.

Where an element sits is the frontmatter field `source_position`. It has one value, `inline`: the element sits in a line of text. It is declared on each such element — every element of the `inline-formatting` category, `inline-code`, `inline-math`, `display-math`, `xref`, `cite` and `note` — and on no other; an element without it is not read inside a line. An element's shorthands (`shorthand_expansions`) are spellings of it, and sit where it sits: `<align>` … `</align>` sits in a line of text as `<math align>` does (#482). These read it, each through the set the interpreter derives from it (`interpreter/lib/content-model.js`):

- the parser's rule that a tag which sits in a line of text never changes whether a line is a paragraph (`shorthand-syntax.md`, §"A tag that sits in a line of text");
- the serializer, which writes content holding such a tag as pipe content (`lift-lower-round-trip.md`, §"Pipe content or the long form");
- the LaTeX import's rule that a mark of the macro file ends its paragraph only where its row makes a block: a mark whose row makes such an element stays in its sentence (`interchange.md`, "A mark ends its paragraph"; #908);
- the recovery of a tag left open: such a tag, opened alone on its line with arguments, is the tag with no content, unless its content is a language of its own (`shorthand-syntax.md`, "A long form whose closer starts a later line");
- the reader of a document written in HTML, for which of an element's children make one paragraph (`elements/read-elements.js`);
- the stylesheet's rule for a document written in HTML, for which tags keep no block box (less those that show as a block, below).

A test in `packages/ehtml` holds that every element of the `inline-formatting` category declares it, so a formatting tag cannot be added without it. `block` and `section` are not values of the field: one word per element is not enough for every question of where an element may stand (a display equation may stand in a paragraph but not inside bold), and that design belongs to the content-model check (§"What a tag may hold is checked", #597).

## How an element shows: `shows_as`

Where an element sits in the source and how it shows on the page are two facts. A display equation sits in a line of text, as in LaTeX, and shows as a block: the words after it go on with its paragraph, below it.

How an element shows is the frontmatter field `shows_as`. It has one value, `block`: the element shows as a block wherever it stands. It is declared on `display-math` and on no other element; an element without it shows as where it sits says. An element's shorthands show as it does. Two rules read it, each through the set the interpreter derives from it (`interpreter/lib/content-model.js`), and neither names an element:

- a paragraph that holds nothing but such elements is shown as those elements alone (`tagsShownBare`), so a display between two blank lines shows as a display, not inside a paragraph. The page asks it, and so do the writer of `lift` and `lower` (which writes such a paragraph's elements where a block stands), the JATS export and the Pandoc export;
- the stylesheet's rule for a document written in HTML gives such an element a block box wherever it stands, so a link to it scrolls to it (`ehtml-spelling.md`, "One stylesheet for every compartment").

Asides and blockquotes count as `block` content in whatever holds them, even when their content is short.

Some eHTML elements appear only as outputs of the structural pipeline (`<article-front>`, `<section-title>`, `<book-part-title>`, …) and carry no `inline`/`block`/`section` classification: they sit in fixed positions within their parent containers rather than as siblings in a flexible content model.

## Why three tokens

- **Two tokens (inline/block) is too coarse.** It cannot distinguish "block content within a section" from "section content within a section" — both are block-level in HTML, but their structural roles differ.
- **One token per element is too fine.** It produces unwieldy `contains` arrays and forces every container entry to enumerate its allowed elements; adding an element would touch every container.
- **Three tokens (inline / block / section)** match HTML's structural grammar (phrasing, flow, sectioning content), simplified to enscribe's authoring concerns. It is the natural granularity.

## Content model and single-paragraph wrapping (flow / phrasing / tight-loose)

The `contains` tokens, read as **what an element holds**, also answer a question the interpreter must
answer for every prose-bearing element: when an element's pipe body is a single paragraph of text,
should it render wrapped (`<el><p>…</p></el>`) or bare (`<el>…</el>`)? This is the `#326` question. The
answer is a property of the element's **content model**, *not* of the paragraph count — a single
paragraph inside `<abstract>` is still block (flow) content that happens to have one paragraph, and it
should wrap for consistency with the multi-paragraph case.

**The discriminator is `<p>`-validity: is a `<p>` valid inside this element?** It is read directly off
the `contains` array (a `<p>` is `block`, so a `<p>` is valid exactly when `block ∈ contains`), giving
three content-model states:

| State | `contains` reading | `<p>` valid inside? | Single-paragraph pipe body | Why |
|---|---|---|---|---|
| **phrasing** | `[inline]` (inline only) | no | **unwrap** to inline children | a `<p>` is *invalid* inside (e.g. `<em><p>x</p></em>` is invalid HTML); unwrapping is a **correctness** requirement, not a choice |
| **flow** | includes `block`, not `inline` (e.g. `[block]`, `[block, section]`) | yes | **wrap** in `<p>` | consistency (single ≡ multi), uniform CSS targeting (`abstract p {…}`), structural uniformity for consumers (JATS and TEI model this as `<p>`), least-surprise; matches Pandoc / CommonMark / HTML / JATS |
| **tight/loose** | `[inline, block]` (both) | yes | **stay bare (tight)**; multiple paragraphs **wrap (loose)** | the Markdown/Pandoc list-item (tight-vs-loose) convention — the one case where a single-paragraph stays bare for a non-phrasing element |

**The tight/loose state, for a list's item** (`li`; `lists.md`, "An item's paragraphs"; #484). It counts the
item's paragraphs, not its blocks: an item that holds exactly one paragraph shows it bare, beside any other block it
holds (a nested list, a code block); an item that holds more than one shows every paragraph in `<p>`. The tree keeps
every paragraph of an item, as the author wrote it, so every step after the gate reads the item's words where they
stand. One function decides what is shown bare (`showsParagraphBare`, `lib/content-model.js`), and the two places
that show an item ask it: the page (the list's handler) and the Pandoc export (a `Plain` or a `Para`). JATS writes
every paragraph in `<p>`, and the writer of the source writes the paragraphs as they stand. Nothing reads blank lines
or Markdown's `spread`. (A pipe body of one paragraph, `<li | x>`, is read bare, as the table says; in a list the
gate gives it back its paragraph, as every item has.)

The rule is therefore **derivable, not arbitrary**: classify any element by whether a `<p>` is valid in
it (does `contains` include `block`?) and, when it is, whether a bare inline phrase is *also* valid
(does `contains` *also* include `inline`?) — and its wrapping behavior follows. `inline` only →
phrasing → unwrap; `block` without `inline` → flow → wrap; both → tight/loose → tight single, loose
multi.

This keeps the content model **unified**: the same `shape.contains` array that classifies the ~27+8
structural elements expresses the prose elements' content model too — there is no second, parallel
axis. The list-item case is already encoded this way: `<item>` carries `contains: [inline, block]`
(tight/loose) today. The prose-bearing elements that once carried only a prose content-type label with no
`contains` (the `abstract`/`date` gap: their `content` blocks were byte-identical, differing only in
human `notes:` text, so the model could not answer "is a `<p>` valid here") now **carry the
`shape.contains` token that states their content model** — `[inline]` for phrasing, `[block]` for
flow, `[inline, block]` for tight/loose — so the wrapping decision reads one field. *(Landed in #326:
every prose-bearing element now carries `content.shape.contains`; the parse-time gate
`recursive-content.js#extractFromRoot` consumes it — flow keeps the single `<p>`, phrasing unwraps;
the flow goldens were re-baselined to the wrapped render.)*

> **Reading note — content model vs. source position (RESOLVED).** `contains` means *what the element
> holds* (its content model — the axis the `#326` wrapping decision needs), never *where the element
> sits*. `<note>` is where the two differ: it *sits* inline as a marker but *holds* block content.
> **Maintainer decision:** `content.shape.contains` is the field the `#326` gate consults, so a
> `<note>` (holds block) is **flow** and wraps. Where an element sits is its own field,
> `source_position` (§"Where an element sits: `source_position`", above); it does not feed the
> wrapping gate. (What kind every other tag is, for the content-model check, is #597's.)

### Finalized classification (maintainer-ratified, implemented in #326)

Every prose-bearing element, classified by `<p>`-validity and encoded as
`content.shape.contains`. **The prose content model is a binary: flow or phrasing — the one prose
tight/loose member is a list's item, `li`.** The interpreter gate
consumes this directly; the goldens are re-baselined to match.

**phrasing → unwrap** (`content.shape.contains: [inline]`):
- *inline-formatting:* `a`, `abbr`, `b`, `em`, `i`, `kbd`, `output`, `q`, `s`, `samp`, `strong`, `sub`, `sup`, `term`, `u`, `var`
- *citations (render inline):* `cite`, `xref`
- *metadata leaf values:* `date`, `name`, `affiliation`, `email`, `orcid`, `doi`, `lang`, `license`, `keywords`, `editor`, `subject`, `title`, `subtitle`, `version`, `publication-date`
- *titles/subtitles (already carried `[inline]`):* `article-title`, `article-subtitle`, `section-title`, `section-subtitle`, `sub-section-title`, `sub-section-subtitle`, `sub-sub-section-title`, `sub-sub-section-subtitle`, `book-title`, `book-subtitle`, `book-part-title`, `book-part-subtitle`
- `p` — a `<p>` cannot contain a `<p>` (phrasing content); `<p | x>` renders `<p>x</p>`.
- `summary` — HTML `<summary>` is phrasing content (`<summary><p>` is invalid).
- **`dt`** — HTML allows flow in `<dt>`, but a term reads as a short label; **maintainer chose phrasing** (`<dt | term>` → `<dt>term</dt>`, no `<p>`).

**flow → wrap** (`content.shape.contains: [block]`, or `[block, section]` for `abstract`, `aside` and `frame`, which may also hold a heading: §"What a tag may hold is checked"):
- `abstract` — the headline against-`category` case (`category: metadata`, but flow).
- *theorem-family:* `corollary`, `definition`, `example`, `lemma`, `proof`, `proposition`, `remark`, `theorem`
- *block-prose:* `aside`, `blockquote`, **`note`** (maintainer: definitely flow — must support multi-paragraph; the "holds block" reading governs over its inline source position).
- *frameables:* `fig`, `frame`
- **`dd`** — a `<p>` is valid in `<dd>`; **maintainer chose flow** (wrap for consistency), not the list-item tight/loose convention.
- *(`aside`/`blockquote`/etc. unwrapped a single paragraph before #326; under this model they wrap — that behavior change is what #326 landed.)*

**One prose tight/loose element: `li`**, a list's item (`contains: [inline, block]`; §"The tight/loose state,
for a list's item" above). The website's `<item>` is a navigation entry (`category: navigation`), not a list's item;
its content is a list of children, not a tight/loose state.

**Out of scope of this prose table (not prose-bearing elements):**
- `dl`, `glossary`, `glossary-entry` — containers whose `content.shape` is a nested sub-element list (no top-level `contains`); their single-paragraph `<dd>` children wrap because `dd` is flow, but the containers themselves carry no prose content model.
- `item` — `category: navigation`; `content.shape.contains: [inline, block]` tight/loose, encoded already.
- `caption` — the frameable caption surface; **`caption.md` classifies it `[block]` (flow)** (#326). A
  single-paragraph caption WRAPS in `<p>`, identical across all three authoring forms — the `<caption | …>`
  child tag, the legacy `<fig … | caption>` pipe-content, and the `caption="…"` kwarg — because all three
  resolve to a flow `<caption>` whose single paragraph is kept by the one parse-time content-model gate. (The
  paired `title` surface is `[inline]` / phrasing — a frameable title stays bare inline.) That is the tree: on
  the page a caption of one paragraph stands on its label's line, its words with no `<p>` of their own
  (`frameable.md`, "Rendering and the build").
- `figcaption`, `figure` — no vocabulary element files under these names (the rendered output of `caption`
  inside a figure is `<figcaption>`; the authored frameable is `fig` / `frame`).

**Category does not map to content model.** `theorem-family` ≈ flow and `inline-formatting` ≈ phrasing
map cleanly, but `metadata` mixes flow (`abstract`) with phrasing (everything else), and `block-prose`
mixes flow (`aside`/`blockquote`/`note`/`dd`) with phrasing (`p`/`summary`/`dt`). That is precisely why
the content model is its own property (`content.shape.contains`), not derived from `category`.

## What a tag may hold is checked

A tag given something its declaration does not allow is flagged (#571, #590). Enscribe never refuses or drops content; it flags what a tag may not hold.

**The rule.** Every tag whose own entry declares a list of the three kinds (`contains: [inline]`, `[block]`, `[block, section]`) has its content checked against that list. Each thing a tag holds is of one kind:

- **section**: a heading, and every tag on the outline ladder (`<section>`, `<sub-section>`, `<sub-sub-section>`, `<book-part>`, and the book-part shorthands the gate expands to it). A heading of depth 4 to 6 counts too: the gate keeps it as a paragraph that renders as `<h4>`–`<h6>`, and the check asks the gate whether a node is one (`isPassThroughHeading`), until #481 makes `####` print as typed;
- **block** or **inline**: for Markdown's own nodes, Markdown's own answer (`mdast-util-phrasing`): phrasing content is inline, everything else (a paragraph, a list, a quotation, a code block, a rule) is a block. Raw HTML has no kind here.

What kind a *tag* is, beyond the outline ladder, is recorded only in part. The vocabulary says which tags sit in a line of text (`source_position: inline`, §"Where an element sits: `source_position`", #483), and the check does not read that yet. The check asks one function for a tag's kind (`tagKind`, `lib/content-model.js`), which today knows only the outline ladder; a block that is a tag by the time of the check is therefore not yet flagged inside a bold: a box, a figure, and a display equation or a table however written (the gate makes `$$ … $$` and a Markdown table tags). Reading the field in that one function, and the kinds it does not record, are #597's.

A tag that may hold blocks may also hold inline content standing alone: that is its paragraph. (HTML's flow content includes phrasing content. A line that holds only a tag that sits in a line of text is a paragraph, so `<note | <b | x>>` holds a paragraph; what leaves such a tag standing bare in its holder is only a tree an importer builds, since the multi-line long form of such a tag is a paragraph holding it too, #596.)

**A paragraph holds no heading.** Markdown's own paragraph is checked too: a section inside a paragraph stands where no section may stand, wherever that paragraph is (at the top level, in a footnote, in a theorem). This is how a heading written inside a footnote's sentence is caught: the footnote holds a paragraph, which may stand there, and the paragraph holds the heading. A block inside a paragraph is not this check's: it is split out of the paragraph for rendering (`interpreter.md`, #464), as `<aside | x> more` is. This stays the rule now that no reader puts a Markdown block inside a paragraph (#609), because a block tag written in a sentence is one the author may write (#464), and which blocks may stand in a paragraph is #597's to decide once tags have kinds.

Only the declarations that list the three kinds are read. A declaration that lists child *elements* (`dl` → `dt`, `dd`; `meta` → `title`, `author`, …) is not: those lists describe sometimes what is written, sometimes the structure the pipeline builds, and several are incomplete (#598).

**What the author sees.** A tag holding a kind its declaration does not name gets one mark in the page and one warning on the stream, made together by one function from one wording:

- **In the page**, the mark is an `enscribeTagError` node, the parser's own error node, which renders as `<tag-error>??tag: <b> — …??</tag-error>` (`handlers/parser-errors.js`); JATS export drops it, as it drops every tag error. It stands where the first thing the tag may not hold begins: at the start of that thing when it is a paragraph or a heading shown as a line, just before it otherwise. The node carries `warnedAs: 'content-model:not-allowed'`: its warning is already on the stream (#512 must not warn for it a second time). The mark's words depend only on what the tag holds, never on its form or its line breaks, so a document written back with `lift`, `lower` or `lower --markdown`, which may change both, shows the same mark.
- **On the stream**, the warning `content-model:not-allowed` is located at the tag's own range, from its opener to the `>` that closed it; for a paragraph, at the heading's own range. A tag the gate made from a Markdown idiom (`*…*`, `**…**`) has no range of its own: its warning takes the range of the first thing it may not hold.

The wording, by case:

| Case | Page | Stream |
|---|---|---|
| a tag that holds only words, holding blocks or a heading | `??tag: <b> — holds 3 paragraphs, which it may not hold??` | `<b> holds 3 paragraphs, which it may not hold: it holds only words.` |
| a tag that holds blocks, holding a heading | `??tag: <note> — may not hold a heading; it is shown as a line??` | `<note> may not hold a heading. "Head" is shown as an ordinary line, with no number and no entry in the contents.` |
| a paragraph holding a heading | `??tag: <sub-section> — a heading inside a paragraph; its words stay in the paragraph??` | `A paragraph may not hold a heading. "Head" stays as words of the paragraph, with no number and no entry in the contents.` |

The stream adds the likely cause when there is one: a tag written in its pipe form that runs across lines closes at a `>`, and a forgotten `>` is how such a tag comes to hold paragraphs (`shorthand-syntax.md`, "A tag holds its paragraph open"), so its warning adds `A closing > is probably missing: the tag ran on to the next >, where this range ends.` A long form closes at its own closing tag and gets no such sentence. When a tag that holds words also holds a heading, the stream adds what became of it (`"Head" is shown as an ordinary line.`, or `stays as words.`). A heading with no words is named so (`a heading with no words`); when no heading made a line or words has any, the stream says `It has no words`.

**What still renders.** Everything the tag holds renders as before (a bold that ran across three paragraphs still shows them in bold: the author sees how far it ran), with one exception. **A section held where sections may not stand is not a section**: among blocks, its words show as an ordinary line (a paragraph) of the tag that holds it; among words (inside a paragraph, or in a tag whose content is a run of words), its words stand in its place. Either way it has no number and no entry in the contents. A section that section nesting has already filled (a title element, then the blocks it absorbed) gives those blocks back after the line. A heading inside the heading's own title is words too, and a title of several paragraphs keeps a space between them. A heading of depth 4 to 6 is shown as a plain line too.

- **Its id.** The line keeps the id the author gave the heading, as its HTML `id`, so a link to it still lands. Among words there is no line to carry it, and the id is not kept. Either way it is not a numbered target: an `<xref @sec:x>` to it prints `??xref: sec:x??` and warns `Reference target not found: sec:x` (`xref:target-not-found`), as for any id that names no numbered element. It prints no section number, and it is not silent.
- **Numbers around it.** The line is never counted: sections after it keep the numbers they would have without it.

**Where it runs.** A pass of its own, `enscribeContentModel` (`plugins/content-model.js`, step 5.6 of the roster), after the cells of a data table are parsed (5.5) and before numbering. After the gate a `## Head` and a `<sub-section | Head>` are the same tag; after list lowering (4.5) a `<list>` and a `- item` list are the same node; after the cell parse a cell holds nodes, not a string; before numbering a heading shown as a line is never numbered. It runs on the render pipeline only, never on the `lift` path, so writing a document back keeps what the author wrote. It is one walk of its own (every tag's content, every Markdown node's children, every parsed table cell), counted by the walk budget as `contentModel`; it records each holder that holds what it may not, and applies the marks after the walk. A `<minipage>` body is checked in its own sealed run, where the same pass runs; its warning does not yet reach the document's stream (#583).

**Which tags may hold what, by the standard ruled for every such question (LaTeX and JATS, 2026-12-11):** a footnote holds paragraphs, and inside them lists, code and equations, but no heading (#590); `<abstract>`, `<aside>` and `<frame>` may hold headings (`[block, section]`: JATS lets an abstract and a box hold a section, and a frame is a border drawn round anything); `<blockquote>`, the theorem family, `<fig>`, `<caption>` and `<dd>` may not (their declarations and JATS agree).

## Related references

- `packages/ehtml/SPEC.md` — the vocabulary specification.
- `packages/ehtml/elements/` — the individual entries, each declaring its own `content.shape`.
- `DESIGN.md` — the layer model and the vocabulary's place in it.
- `notes/specs/interpreter.md` §6.2 — `convertContent`, the interpreter consumer of this content-model
  (the single-paragraph wrapping decision).
- `notes/specs/lists.md` — a list's item, `li` (the tight/loose list-item convention this model names).
- `notes/specs/frameable.md` — frameable `title` (phrasing) vs `caption` and the frameable body (both flow).
