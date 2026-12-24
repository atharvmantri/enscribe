# Enscribe Idioms and the Delegation Principle

Enscribe contributes the parts no existing parser owns: the tagged shorthand, the eHTML vocabulary, and the JATS bridge. Everything else is delegated. But "delegated" is precise, and this document defines it precisely — because there is a line running through the middle of delegation, and getting that line right is what keeps enscribe from either reinventing wheels or ceding its own vocabulary.

## Position

Enscribe is not markdown plus extensions. It is an eHTML conventions system. Markdown is accepted as a shortcut idiom because it is familiar and the parsers already exist, but it is not the foundation.

Wherever an existing parser can do work enscribe would otherwise need to do, enscribe delegates that *work*. Enscribe does not reimplement remark's tokenizers — finding `$x$` in a stream of text, recognizing `# Heading`, tokenizing `` `code` `` — because that work is hard, remark already does it well, and rebuilding it would be reinventing a working wheel.

But delegation stops at the tokenizer. It does not extend to *node identity*. When remark's tokenizer finds a construct that has an enscribe equivalent, the standard node it produces is rewritten into the canonical enscribe form before any downstream plugin runs. The work was delegated; the vocabulary was not.

## The two halves of delegation

Delegation has two halves, and they are decided separately. Conflating them is the mistake this document exists to prevent.

**The lexer.** *Who finds the construct in the source text.* This is delegated to remark by default. `remark-math` finds `$x$`. remark's heading tokenizer finds `# Heading`. remark's code-span tokenizer finds `` `code` ``. Enscribe does not duplicate this. The only exception is a construct for which remark's tokenizer is genuinely inadequate for what enscribe needs — and even then, superseding at the lexer level is a deliberate, per-construct decision, never a reflex. (See "When enscribe supersedes the lexer" below.)

**The node identity.** *What the found construct is called, and therefore what every downstream plugin sees.* This is **not** delegated. A construct that exists in both markdown and enscribe shorthand is canonically the enscribe form. The markdown form is surface shorthand for it. When remark's tokenizer produces a standard node (`inlineMath`, `table`, `heading`, ...) for a construct that has an enscribe equivalent, a **normalization pass** rewrites that node into its canonical `enscribeTag` form. Downstream of normalization, only the enscribe form exists.

The split, stated once: **delegate the lexer; own the node identity.**

Reusing remark's finder is not reinventing the wheel. Accepting remark's *name* for what it found would be ceding the vocabulary — and the vocabulary is the project.

## The two-layer rule

The delegation principle operates at two distinct pipeline layers, with different rules at each.

**At the parser layer.** Enscribe's tokenizer claims `<tag ...>` constructs before any other parser sees them. This is what makes the shorthand work: `<figure | text>` is enscribe, not malformed HTML. Bare markdown idioms (`*emphasis*`, `# heading`, `$x$`) are *not* claimed by enscribe's tokenizer — they are left for remark's existing tokenizers to find. This is the lexer half of delegation. It holds at the block step too: a line that begins with an Enscribe opener is never Markdown's HTML block, and a paragraph in which a tag is open is not ended by a line Markdown would read as a block (`shorthand-syntax.md`, "A tag holds its paragraph open").

**At the normalization layer.** After remark's tokenizers have run, a normalization pass rewrites every standard node that has an enscribe equivalent into its canonical `enscribeTag` form. A bare `$x$` that remark-math tokenized into an `inlineMath` node becomes an `enscribeTag` with the `$` sigil identity — the same node a `<$ x $>` sigil tag produces. After normalization, the structural and semantic plugins, the hast conversion, and the eventual JATS export all see one node type per construct. This is the node-identity half of delegation.

These are different rules at different stages and must not be conflated. The parser layer *delegates the finding*. The normalization layer *reclaims the identity*.

(An earlier version of this document stated only the first rule and said enscribe "converts sigil tags to existing node types where possible" — the reverse direction. That was the pre-normalization design, when bare idioms and sigil tags genuinely were separate paths. The normalization pass replaces that: the canonical direction is markdown-node → enscribe-node, not the other way. The rendering plugins downstream — `rehype-katex`, syntax highlighters — still do the rendering work; they are simply driven from the canonical enscribe node, reached through its handler, rather than from a raw markdown node.)

## Bare idioms enscribe accepts

The following markdown idioms are accepted in casual mode. Each is shorthand for the corresponding tagged form: remark's tokenizer finds it, and the normalization pass rewrites it to the canonical enscribe node, so the bare and the tagged form converge on *one* node, not two equivalent ones. Which forms these are, and the tag the gate makes of each, is stated once, in the rows ("The rows", below): a row that works names the nodes the gate makes of its examples (`becomes`), and the guard holds it. The notes below give the rules behind the rows: the forms that print as typed, the ones not lifted yet, and the one kept on purpose.

What the document contains after normalization is a real `enscribeTag`, not a markdown node that happens to render the same. Two points the code makes precise:

- **An address in text is a link.** A web address (beginning `http://`, `https://` or `www.`) or an email address standing in text is a link that shows what was typed: in a paragraph, a heading, a table cell, a note, inside emphasis, in any tag's words. Where an address starts and ends is GitHub's reading of it (the GFM autolink literal, delegated): it follows the start of a line, a space or a punctuation mark (`www.` follows only a space or one of `(`, `*`, `_`, `[`, `]`, `~`; an email address follows neither a `/` nor a character an email address can hold, a letter, a digit, `_`, `+`, `-` or `.`, so `_jg@gombe.example_` is italic words), a square bracket included (Markdown's link syntax is not read, `shorthand-syntax.md`), and it ends before a space, its trailing punctuation (a full stop, a closing bracket with no opener inside it) left out.
  - **It is read once, as the text is read, never from text already read.** So a backslash before the character that makes it an address keeps it as words: the `:` of `://`, the `.` after `www`, the `@` of an email address (`escape-rules-spec.md`). That is also how `lift`, `lower` and `import --emd` write an address that is words, so it reads back as words. Text that never passes the reader is never made a link: an attribute's value, an importer's words, the words the gate writes. In code and math an address is the code's characters.
  - **A link's words hold no link.** An address the reader finds in the words of `<a>`, or of `<email>` (which shows its address as a link itself, `packages/ehtml/elements/email.md`), is words: `<a https://x | https://x>` is one link. A note typed in a link's words is not the link's words: its words are shown in the notes, where an address is a link as anywhere. This is a rule about the tree, not about text, and the gate applies it beside its `<a>` step.
  - In the strict modes the Markdown register's extensions are off, and an address is words (`strict-mode.md`).

- **Markdown emphasis maps to the *visual* tags.** `*x*` normalizes to `<i>` and `**x**` to `<b>` — not the semantic `<em>` / `<strong>`. The semantic tags are reached only by writing them explicitly. Headings of depth 1–3 lift to the section ladder; depths 4–6 pass through as literal `<h4>`–`<h6>` (the named exception). Markdown's link and image syntax is **not** an idiom, and it is not read at all: `[text](url)` and `![alt](url)` are ordinary text, their characters shown as typed, read as any text is (`shorthand-syntax.md`, "Markdown links and images are not read"). So no literal is rebuilt from parsed parts: the characters are the author's. Every link the reader makes is an address, and the gate lifts it to `<a>`.
- **GFM footnotes and reference-link definitions are not idioms.** GFM footnote syntax — the reference `text[^1]` and the definition line `[^1]: body` — is **not** an enscribe idiom (#407). Enscribe has a superior native footnote: the `<note>` tag, and its sigil `<^ …>` (#416). Markdown footnotes render as their **literal source** — `[^1]` and `[^1]: body` show as the characters typed — the same honest degrade every unsupported markdown form gets, and, crucially, **no authored content is lost** (the earlier half-processing rendered a live-looking marker while dropping the footnote body — a content-loss trap). A reference-style link and its **definition line** (`[text][label]`, `[label]: url`) are not read at all, like the inline form (above): they are ordinary text, and nothing they hold is lost. The two footnote forms are spliced in place as literal text at the normalization gate — no wrapper element, no lost content. (There is no canonical-node row for them because they normalize to *text*, not to an enscribe element.)
- **A heading is a section, never a title.** The rows above already say `#` / `##` / `###` lift to `section` / `sub-section` / `sub-sub-section`; the corollary is that no heading is ever the document *title*. `#` nests normally, and a lone `#` wrapping a whole document is a valid one-section structure, not a bug. The document title comes only from `<meta>` (the `<title>` inside it) — with no `<meta>` title the document has no title (blank; a valid authoring choice, not an error). See `pipeline.md` §"Phase 2 — Structural transformation".
- **A pipe table's tagged form is the long form.** `<table md>…</table>` holds the same rows and is the same node: the Markdown library reads both, so a cell, an escaped pipe and a header row mean the same thing either way (`interpreter.md` §3.1.5). The one-tag form `<table md | …>` is equal too, as long as no `>` in a cell ends the tag; with one, write the long form. The node keeps the rows as typed, so `enscribe lift` writes them back unchanged inside the tag.
- **A fenced code block is the code block (#480).** ```` ```python ```` … ```` ``` ````, or the same with `~~~`, is the node `` <``` python | … ```> `` and `<code-block python>…</code-block>` give, wherever it stands: in a list item, a quotation, a note. Its first line after the fence is read as the sign's opener is, so it may carry an id, classes and attributes (```` ```python #code:a ````). A first line that cannot be read keeps its first word as the language, and the run says which words were not read. Its text is the lines between the fences. `lift` and `lower` write it as the sign; `lower --markdown` writes the fence where the fence holds the block (`lift-lower-round-trip.md`, "Idiom precedence"). Details: `interpreter.md`, "Fenced code: one node in three spellings".
- **A Markdown list is the list tag (#484).** A list with any Markdown marker (`-`, `*`, `+`, `1.`) is the node `<list>` holding one `<li>` for each item, as `<list><li> …</list>` is: the gate makes it, and no later step meets Markdown's own list (`lists.md`, "One shape"). A blank line between items changes nothing: an item of one paragraph shows it bare (`lists.md`, "An item's paragraphs"). A task list's box, `[ ]` or `[x]`, is not an idiom: it is printed as typed (#481).
- **Not every markdown construct is lifted at the gate yet.** These still pass the gate as their own Markdown nodes and reach later stages; each is a gap with an open issue. A block quote (`> …`), whose tag is `<blockquote>`, and a thematic break (`---`), whose tag is `<hr />` (#480). The hard break, which is ruled not to be an idiom (#481). Four forms are read today in a way the rulings of 2026-12-08 change: indented code, which is the code block a fence is and is ruled off (#480); a Setext heading (a line underlined with `=` or `-`), lifted to a section and ruled off (#480); a heading of depth 4 to 6, passed through as `<h4>`–`<h6>` (the named exception above) and ruled to print as typed (#481); and a single `~`, struck through and ruled to print as typed (#481). When a gap closes, its form gets a row in the table above, or a line in these bullets if it is not an idiom, and leaves this list. One form passes the gate on purpose: an author's raw HTML, which the HTML handler resolves (`shorthand-syntax.md`, "Interpreter-level resolution of raw HTML").
- **Strikethrough is semantic; there is no underline idiom.** `~~x~~` lifts to `<s>` — HTML5's "no longer relevant or accurate" — **not** `<del>` (remark-gfm names the node `delete`, but a bare strikethrough is not an edit-tracked deletion, so it must not claim one; the same semantic call as `*`→`<em>`-family and headings). **Underline has no idiom:** markdown has no conventional underline shorthand and enscribe does not invent one, so `<u>` is authored only as the direct canonical tag — its absence here is a decision, not an oversight.

A few points worth noting:

- The bare and tagged forms produce identical output because, after normalization, they *are* the identical node. This is stronger than "equivalent output" — it is node identity.
- The tagged forms support attributes (`<# #intro | Introduction #>`); the bare forms do not. When attributes are needed, the tagged form is the only option. Normalization does not invent attributes; it produces the attribute-free canonical node.
- The principle is universal in intent — it governs every markdown/enscribe overlap. Its implementation is incremental: the normalization pass grows one construct at a time. A construct not yet covered by normalization is a not-yet-done item, never a decision that it was meant to stay a separate path. The forms the gate does not lift yet are listed above, each with its issue.

### The normalization pass is a registry, not a switch

Incremental growth is not only a rollout schedule — it is an architectural property of the pass itself. The normalization pass is structured as an open registry of per-construct rewrites: each entry pairs a recognizer for one markdown-form node with the rewrite that produces its canonical enscribe node, and the pass walks the tree applying any entry whose recognizer matches. Adding coverage for a new construct is adding an entry to the registry; it is never a modification to a central dispatch over node types.

The rationale is the same rationale that makes the parser refuse to know about vocabulary (see `principles.md`'s parser-knows-nothing-about-meaning principle): a registry keeps each construct's rewrite local to itself, so adding a construct does not perturb the others; it lets the rollout be genuinely one construct at a time rather than one batched edit; and it keeps the pass's shape stable as coverage grows, instead of accreting branches in a switch that no single reader can hold in their head. The registry form is the structural expression of the incremental principle.

## The rows: what Enscribe does with each Markdown form (#817)

What Enscribe does with each Markdown form an author is likely to type is stated once, in rows, in the engine's
data module `packages/enscribe/src/core/markdown-forms.js`. The forms come from CommonMark, from GitHub's additions
and from Pandoc's, and include the HTML tags an author types in Markdown. Reading Markdown is the parser's work, and
the tips (below) are said in a browser too, so the rows belong to the engine, as the table of math environments
does (`core/math-environments.js`). Four things read them:

- **the guard** (`packages/enscribe/test/markdown-forms.test.js`), which renders each row's example alone and
  holds what happens to the row;
- **the docs generator**, which writes the Authoring Guide's chapter "What Markdown works" from them
  (`documentation.md`, the page table), and every line of a generated page that names an element's Markdown form:
  the "Markdown:" line of its Registers list in the Enscribe vocabulary, the "Produced by" line in the eHTML
  vocabulary, and the "Compiles to" line in the Authoring Guide;
- **the coverage generator** (`test/coverage/gen-spec-data.mjs`), which counts a tag as read from Markdown when the
  gate makes it of a row the language reads: a row that works, is written in Markdown (not an HTML tag) and is not
  ruled to change;
- **the tips**, whose words are in the rows.

An element's form, on its pages, is the "You type" words of the first row, in the table's order, that the language
reads and whose examples the gate makes into that one tag of the vocabulary. One function says it
(`markdownFormOf`), and the docs generator and its test ask it. It stops with an error when a tag that the coverage
counts has no row that makes it alone, and names the rows that make it with others. The remedy is a row of its own
for the tag, as the mathematics in the line and on a line of its own have. So every tag the coverage counts as read
from Markdown has its form named on its pages, and the coverage and the pages cannot disagree. The tags the gate
makes of a row's examples are said once (`tagsOfRow`, with the gate's lift handed to it), for both.

A row says what Enscribe does today, not what it should do. When Enscribe changes, the guard fails, and the same
commit changes the row, so the rows keep no list of known failures. Each row names:

- **`type`**: the example, which an author would type;
- **`from`**: CommonMark, GitHub, Pandoc, or HTML (a tag typed in Markdown);
- **`happens`**: `works` (as a Markdown reader expects), `differs` (it works, but differently), or `as-typed`
  (the page shows the characters as any words are shown);
- **`becomes`**: for `works` and `differs`, the nodes the gate makes of it (a tag's name), and **`warns`**, the
  rules of the warnings the run says for each example, if any;
- **`says`**: the page's words for what happens;
- **`ruled`**: the issue of a ruling that will change the form (the rulings of 2026-12-08, #480 and #481). The page
  says so beside the row; the guard does not read it;
- **`tip`**: for a form that is not read, the kind of its tip. The run's message carries the kind and the tip's
  words in Markdown beside its plain words. The chapter shows the words the run says for the row's first example,
  and the guard holds that the run says that tip, and no tip for a row that names none.

## What the run says where a form is not read (#817)

Where the page shows a Markdown form as typed, or reads it as something the author did not mean, the run says so
once for each kind in each file, at the place of the first, and says what to write instead, built from the author's
own text. With more of one kind in a file, the tip ends "(and 11 more in this file)". A file is the one the tip's place
stands in: in a document written over several files, each chapter's or included file's forms are counted on their own,
and its first tip names it (#619; `delivery-modes.md`, "Diagnostics"). The tip on an HTML tag is given once for each tag
in each file, by the same rule. A form read twice (the gate runs
again over a tree it has read) is counted once. What a tip suggests writing is written as Enscribe reads it: a `>`
or a `\` in the author's words is escaped (`\>`, `\\`), so the short form does not end early
(`escape-rules-spec.md`). Each tip goes through the one
channel for warnings, so `<config quiet>` and `--quiet` silence it as they silence the others. In the default mode
the page itself gets no mark; in a strict mode the mark it gets today takes the tip as its hover text
(`strict-mode.md`). The words, as Ariel approved them (2026-12-18, the design note of #817, with `<fig>`; the last
row 2026-12-22):

| Kind | The tip |
|---|---|
| a link | Enscribe does not read Markdown links, so `[my site](https://example.com)` shows as typed. Write `<a https://example.com \| my site>`. |
| a picture | Enscribe does not read Markdown pictures, so `![a picture](picture.png)` shows as typed. Write `<fig src=picture.png \| a picture>`. |
| a footnote | Enscribe does not read Markdown footnotes, so `[^1]` and its line `[^1]: The note.` show as typed. Write the note where it belongs: `<^ The note.>`. |
| a link named on its own line | Enscribe does not read Markdown's named links, so the line `[site]: https://example.com` shows as typed. Write the address where the link stands: `<a https://example.com \| …>`. |
| a label inside the mathematics | In Enscribe a label goes on the tag, not inside the mathematics, so `\label{eq:sum}` is not a label. Write `<display-math #eq:sum>` … `</display-math>`. |
| an HTML tag Enscribe has a tag for | unknown tag `<img>`. Enscribe's tag for a picture is `<fig>`: `<fig src=x.png \| …>`. |
| a code block opened the Quarto way | Enscribe does not read Pandoc's braces on a code block's first line, so ```` ```{r} ```` gives the code the language `{r}`. Write ```` ```r ````. |

- **The four Markdown forms** (a link, a picture, a footnote, a link named on its own line) are found by one
  finder, which says what Markdown form stands where in a piece of text. The strict marks ask it too, so there is
  one set of patterns. The tips read the gate's tree, where the author's words stand as the reading read them:
  before the page adds its typography (curled quotes) and its copies of the author's words (a contents list, a
  margin note). In the default mode an address inside `[my site](https://example.com)` has already been made a link,
  and an emphasis inside the brackets is a tag, so the finder reads a run of a block's words as one text: an address
  made a link as the address typed, an inline tag by its words. A form needs a bracket followed at once by `(…)` (the
  words may hold one bracketed pair, as a picture in a link does, and the address one pair of parentheses), a
  `[^…]`, or a line that begins `[label]:` and goes on with an address: `[1]`, `[sic]` and `[see p. 3]` are ordinary
  writing and get no tip, and a hand-typed reference list, `[1]: Smith, 2001.`, gets none either. A bracket the
  author escaped (`\[`) is literal text, and gets no tip. Nothing in code, mathematics or literal text is read. The
  message names the node it is about; its place is the form's own where the text node holds its characters as typed
  (its escapes counted from the parse's record), else the start of the words that hold it. No step reads the file's
  text by position (`ehtml-spelling.md`, "Messages").
- **A label inside the mathematics** is found where the gate reads a formula: a `\label{…}` in its words. The
  formula is drawn as before, and a reference to the label still says that its target is not found. It is said once
  in a file, with the count of the others, as the four forms are.
- **An HTML tag Enscribe has a tag for** is found by the tag's own entry in the vocabulary, which names the HTML
  tags it stands for (`html_counterparts`, `packages/ehtml/SPEC.md`). The tip ends the warning the tag gets: "unknown
  tag" in a sentence, and the error "no closing tag" when the tag stands alone on its line, read as a long form
  that is never closed. An error of the reading is drawn on the page and is not yet on the run's channel (#512), so
  there the tip stands in the error's words on the page. Its example is built from the tag: `src=` for a picture,
  the words for a heading. Each tag's first warning in a file carries the tip; a later warning of the same tag keeps
  today's words, since each still says where it is.
- **A code block opened the Quarto way** is found where the gate reads a fence's first line: a first word that
  begins with `{`. With an id or a class in the braces, the tip says what each became, and keeps the author's own
  id: ```` ```{.python #b} ```` gives the language `{.python` and the id `b}`; write ```` ```python #b ````. It is
  said once in a file, with the count of the others. Pandoc's raw block, ```` ```{=html} ````, is no language and
  gets no tip: what Enscribe does with it is the row's.

## When enscribe supersedes the lexer

The default is: delegate the lexer. There is one circumstance that overrides the default — a construct for which remark's tokenizer cannot recognize what enscribe needs to treat as that construct.

The example is math. remark-math's tokenizer recognizes delimiter-shaped math: `$...$` and `$$...$$`. It does not recognize environment-shaped math — `\begin{matrix}...\end{matrix}` and similar. Enscribe intends to support a wider LaTeX math surface than the delimiter forms. For the environment forms, there is no remark wheel to reuse, so enscribe provides its own: the environment named as display math's leading word (`<math matrix>`, `<math align>`), with the tags `<matrix>`, `<cases>`, `<align>`, `<eqnarray>` kept as its shorthands (#543). That is not superseding remark — it is covering ground remark never covered.

Genuine lexer supersession — enscribe replacing remark's tokenizer for a construct remark *does* tokenize — is reserved for the case where remark's coverage of that construct is inadequate for enscribe's needs. It is a deliberate, per-construct, spec-recorded decision. It is never done reflexively, and it is never done merely to avoid the normalization pass.

The consequence over time: the remark dependency shrinks *gracefully*, not by a hard cut. Each construct stays delegated for as long as remark's tokenizer is an adequate wheel for it. If enscribe eventually supersedes the lexer for enough constructs, the remark dependency falls away on its own — but that is an organic outcome of per-construct adequacy decisions, not a goal pursued for its own sake.

## The rendering question

Rendering is a third thing, separate from both the lexer and the node identity, and it is delegated cleanly. Enscribe does not render math, diagrams, or syntax-highlighted code. KaTeX renders math; Mermaid renders diagrams; Shiki or Prism highlight code. The normalization pass and the canonical node identity do not change this — they change *which node drives the renderer*, not *who renders*. A canonical `$` sigil node reaches KaTeX through enscribe's math handler; a canonical `table` node reaches enscribe's table handler. The renderer is delegated; the node that drives it is enscribe's own. One construct, one canonical node, one rendering path.

## Strict mode

Strict mode is specified in `notes/specs/strict-mode.md`: the values of `<config strict-mode>` each name the loosest register still read. Under `sigil` and `canonical` the Markdown register is off, so none of the rows above applies.

## Related notes

- `notes/specs/recursive-content-spec.md` — design of the recursive-content plugin that turns string content into homogeneous `Node[]` content.
- `notes/specs/shorthand-syntax.md` — the shorthand syntax specification, including the resolved decision that named-tag content is homogeneous `Node[]` after recursive parsing.
- `notes/specs/ehtml-naming.md` — eHTML naming conventions and the rule about deferring to HTML where HTML is sufficient (which is the static-vocabulary counterpart to this document's parser-delegation principle).
- `DESIGN.md` — the "Markdown forms are shorthand for the canonical enscribe form" design direction, which states this principle at the design-rationale level.
