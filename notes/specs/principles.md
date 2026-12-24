# Enscribe project principles

This document records the core working principles that govern design decisions in the enscribe project. Future slices should reference this document when a decision requires grounding in a principle.

## The always-renders principle

The product-shape decision behind this principle — *why* Enscribe never blocks the build — is recorded in `notes/decisions.md` ("Always renders — never block the build on an error"); this section holds the mechanics.

**The parser always produces a tree. The document always renders to something. Nothing an author writes silently vanishes — every authored construct either renders as itself, resolves to a sensible placement (loose or out-of-order structure is interpreted the way a reasonable reader would read it), or leaves a visible marker where it stood; content is never dropped without a trace. Every error in the content is reported visibly at the location in the rendered output where it occurred. The author never sees a "compilation failed, no output" state with raw error messages, and the author never has to hunt for where an error happened.**

This is the hard requirement, and it is one requirement with two inseparable halves: **everything the author wrote reaches the output** — as itself, a sensible placement, or a visible marker, never a silent drop — *and* **the rendered output is where the author finds out about errors**. The two are distinct: a construct can be *preserved* (its content survives) yet its *failure* still be reported (a marker names what could not resolve), and a failure that renders a marker must still not swallow the content around it. Neither half implies the other; the guarantee owes both. A bad setting is the one exception to the second half (see "Always both channels", below). Errors are represented as `enscribeTagError` or `enscribeParseError` nodes inline in the AST. These nodes render visibly — as error markers in the document at their source location, in the same house style the interpreter uses for the other "the author wrote a reference the system couldn't resolve" cases (`??xref: id??` for an unresolved cross-reference, `??cite: key??` for an unresolved citation, an inline table-parse-error marker for a malformed table body). Surrounding content continues to render normally; the error marker localizes the problem to where it occurred.

The principle holds throughout the pipeline: parse errors, grammar errors, and semantic errors all produce AST nodes, never exceptions that halt output, and every such node has a visible rendering in the document at its location.

### Localized recovery is part of the guarantee

Localized error recovery — each error contained to its immediate construct, with content after the error rendering normally — is the machinery by which the guarantee's "at the location where it occurred" half is honored. It is not an optional refinement. If a single early error consumes the rest of the document, the document does not render *at the location of the error*; an entire downstream region renders as "consumed by the error" rather than as the content the author wrote. The author may still see *some* output, but they cannot tell from the output where the actual problem is, and the rest of the document is silently suppressed. That violates the second half of the guarantee even though it preserves the first half in a degenerate sense.

Where localized recovery is genuinely hard to implement, the resulting shortfall is a **known gap** against the guarantee — not a permitted exception — tracked as a backlog item, with the long-run direction to close it even when the route is unclear. (The instance once cited here — a tag opened before a blank line consuming to EOF — was *resolved* rather than left open: the EOF-only termination design makes it an acknowledged bounded tradeoff, not a gap. See *Current known gaps against the guarantee* below.)

### Current known gaps against the guarantee

**Open gaps.** Each is open work:

- **A misspelt document type or book-part type** is warned about, but nothing is marked in the page (#586).
- **A misspelt field in `<meta>` or `<author>`** drops its value with a warning, and nothing is marked in the page (#589).
- **A warning raised inside a `<minipage>`** does not reach the document's warnings (#583). A mistake in the box's content keeps its mark in the page; a bad setting in the box reaches the author on neither channel.

**Closed gaps.** The previously-tracked gaps are closed:

- **The parser-error-node renderer** — closed as of `e17a892`. `enscribeParseError` and `enscribeTagError` nodes now render as visible `<parse-error>??parse: …??</parse-error>` and `<tag-error>??tag: …??</tag-error>` markers via the compile-step handlers in `packages/enscribe/src/interpreter/handlers/parser-errors.js`.

- **Blank-line / EOF consumption** — resolved per the Option A design (decided 2026-05-26). A blank line inside an open tag is a paragraph break, not a terminator; multi-paragraph tag content is allowed; a tag terminates only on its explicit closing `>` or at EOF; an unclosed tag is detected at EOF and produces a visible `enscribeTagError` at its opening position. The previous "the tag consumes across the blank line" framing was based on the opposite design (blank-line-terminates) being assumed correct — the Option A ruling resolved the open question and confirmed the existing tokenizer behavior is the right behavior. Integration fixtures `document-23-multi-paragraph-tag-content.emd` and `document-24-unclosed-tag-at-eof.emd` pin both halves against regression. The design itself is recorded in `DESIGN.md`.

**The EOF-only design no longer costs the rest of the document.** An unclosed tag, long form or short form, at block position or inside a paragraph, still takes everything after its opener as its content at the finder; the always-render recovery (`plugins/recover-unclosed-tags.js`) flags it at its opener and reads what it took again as document flow, so the rest of the document renders in place (#562). A structural-boundary terminator earlier than EOF was considered and rejected: it would require detecting blank-line-followed-by-a-tag-opener, reintroducing exactly the blank-line-as-signal heuristic Option A was chosen to avoid. One cost remains, by the same rule: a `>` left out of a tag is not seen as missing when another `>` comes later; the tag ends there, and what lies between renders as its content. A tag that holds words within one paragraph and so comes to hold paragraphs is flagged at its start, naming the likely missing `>` (#571; `shape-tokens.md`, "What a tag may hold is checked").

With those two closed, the always-renders guarantee holds in the current implementation except for the open gaps above.

### The always-renders doctrine — how a mistake reaches the author (#413/#465)

The guarantee above says *what* must hold; this is the operational **doctrine** for *how* every mistake
is surfaced, so the treatment is uniform wherever a construct can fail (Ariel, 2026-07-17):

> The document never fails. Nothing fails silently. Mistakes render as transparently and intuitively as
> possible — the author gets a document, and by reading it can see the errors and usually infer what
> they did wrong.

The rules that follow from it:

- **Always both channels.** A mistake in the content is surfaced in **two** places at once: an **in-document flag**
  (a visible marker where the construct stood) *and* a more descriptive **warning on the stream** —
  printed to the CLI (`stderr` + the end-of-run summary) or, for a live/browser render, the console.
  The stream carrier is the vfile message seam (`file.message(reason, node, ruleId)`); the CLI seam
  (`packages/cli/src/diagnostics.js`) also recapitulates it into every emitted page. A control that
  ships one channel without the other is a defect (the #443/#465 failure). When a warning is produced
  *after* the diagnostics seam has already run — a late producer on a page-emitting path — it is
  re-delivered to all channels rather than dropped (`diag.reportLate`, #465).

- **A bad setting is warned about only.** A setting is a `<config>` key, or an attribute
  that picks one of several forms for an element that is otherwise correct: a reference's `format`, a
  citation's `style`, a note's `placement`. A `<config>` key the gate does not know, a value the
  setting does not accept, or a form it cannot give for that element (a number asked of a target that
  has none) gets one warning on the stream. The unknown key is dropped or the default applies, and
  nothing is marked in the page (#401, #561). A few `<config>` keys decide
  how the source is read rather than how it looks (`strict-mode`, which chooses the registers read,
  is one): a bad value there also gets only the warning, and the page shows the source as the default
  reads it. A value that was warned about is no setting at all (#529), so every reader applies its
  default, as the warning says. A document's type and a book part's type are not settings: they say what the
  document is, so a mistyped one is a mistake in the content and owes both channels (#586).

- **Something a tag may not hold → a flag, and nothing refused.** A tag given content its declaration
  does not allow keeps it: the content still renders, with one mark where the first such thing
  begins and one warning at the tag (`content-model:not-allowed`). The one thing not built as written
  is a heading where no section may stand: its words show as an ordinary line, with no number and no
  contents entry (`shape-tokens.md`, "What a tag may hold is checked"; #571, #590).

- **Duplicate information → first-wins + a flag.** When two sources define the same thing, keep the
  **first in source order** and leave a visible duplicate flag (plus the warning). Examples: a `<fig>`
  with both a `src=` and an inline body keeps the `src` (the head precedes the body); duplicate
  citation keys / asset ids keep the appropriate one and flag the collision.

- **Missing information → a flag.** A reference to something that isn't there (a missing format on a
  dataset→table, an unresolved `@id` / `<xref>` / `<cite>`, an unsupported format word) leaves a visible
  flag naming the miss + the warning — never a silent fallthrough or a misleading auto-detect.

- **A placement element that produces nothing → a visible placeholder.** A deferred master-scope
  `<toc>`/`<endnotes>`, or an authored `<bibliography>` that resolved no citations, leaves a small
  visible placeholder where it stood (+ the warning), rather than vanishing. A placeholder is
  conceptually distinct from an *error* (produces-nothing vs a mistake), but it shares the error
  family's diagnostic-box **voice** — the wording ("deferred", "empty") distinguishes it. (Gated on the
  element being *authored*: a document that wrote nothing still renders nothing.)

- **Structure never fails the build.** A declared `<chapter/section/… src>` whose file is missing does
  **not** abort the build. The chapter **keeps its number** (the assembler preserves the numbered
  structure marker), renders a **flagged placeholder** in its place, and the CLI **names the missing
  path**. This holds on every build surface (static separate-pages, single-page, and the `--live`
  folder copy, #413 C2). The recommended pairing is that the reader still gets a navigable, numbered
  book with a clearly-flagged hole, not a "compilation failed" with no output. A book with no part
  of any kind yet (no chapter, preface, appendix or other part) is built too, on every surface, the
  live book and a website's page included: it is its cover alone (as separate pages, `index.html`),
  and the run warns once, at the book's `<meta>`, that it has no chapters (#931). The cover is shown
  even when the book's `cover` setting is off, since there is no page to open on. The cover says that
  the book has no chapters yet, where it would ask the reader to choose one, and draws no empty list
  of chapters or contents.

- **No CLI path leaks a stack.** At the CLI boundary a filesystem failure surfaces as one clean,
  named line, never a raw Node stack: every write, and every folder the command makes, routes through
  the shared guarded writer (`packages/cli/src/lib/safe-write.js`), the temporary folder of a call to
  Pandoc included. Every throw in `cli.js`, `build-live.js` and `static-website.js` is a `CliError`.
  The command reads the document it is given through one reader, which says a name that is not there.
  An error that stops a command is said as the next rule says (#579, #918). When whoever reads the
  command's output stops reading, as `enscribe render paper.emd | head -1` does, the command says
  nothing of it: what it writes after that is dropped, what was read is what was asked for, and the
  exit code is the one its work gave. Any other failure to write the output is one line, and exit 1. A standing guard (`packages/cli/test/no-stack.test.js`) keeps this true.

- **A refusal is one line; a fault says it is one.** An error that stops a command is one of two
  kinds (#918).
  - A **refusal** says what Enscribe will not do, so that the author can act: a file given to
    `import-jats` that is not XML, a flag given with no value. A refusal is a `Refusal`
    (`packages/enscribe/src/core/refusal.js`). The command's own `CliError`, the export's
    `ExportRefusal` and the three Pandoc errors are refusals too. The command prints a refusal as one
    line, `enscribe: <its message>`, and exits 1.
  - Any other error is a **fault** inside Enscribe, and the author did nothing wrong. The command
    prints its message, or its kind (`TypeError`) when it has no message. Then it prints a second line:
    `enscribe: this is a fault inside Enscribe, not in your document. Please report it at
    https://github.com/enscribejs/enscribe/issues with the command you ran; ENSCRIBE_STACK=1 shows
    where it happened.` The address is the `bugs` field of the command's `package.json`. The command
    exits 1.
  - The environment variable `ENSCRIBE_STACK` is one switch. Set to `1`, it makes the command print the
    error's stack after its lines, for a refusal as for a fault. Any other value, or none, leaves it
    off.
  - A throw is a `Refusal` only where a document or a command can reach it. A check that only a fault
    in Enscribe can fail stays a plain `Error`, so that the command calls it a fault if it is ever
    thrown. Code that catches an error to add words to it keeps its kind: a refusal stays a refusal,
    and any other error passes on as it is.
  - A live page in the browser says a failure its own way for now (#928).

- **A refusal, or a message at a line.** A mistake in a document is a message at a line. The run
  says it at the file and line of the mistake, the page shows a flag where it stood ("Always both
  channels", above), and the command goes on, makes its output and exits 0. An `<xref>` to an id that
  no element has is one such mistake. A message at a line never stops the run. A refusal is for a
  command that cannot go on at all. `enscribe import-jats shelf.xml`, where
  `shelf.xml` holds a book in BITS, which the importer does not read yet, is one. A mistake that still
  leaves a page to make is a message at a line, never a refusal.

- **A file that cannot be read is said in plain words.** Every reader of a file that a document
  names gives the reason without Node's error code and without the path Node tried (#713, #574).
  One function makes the reason, `readFailureReason` in `packages/enscribe/src/core/read-failure.js`;
  the one reader of named files (`lib/named-files.js`), the assembler, the website's published
  sources, the fetch of a file named by its web address, and the command's own reads and copies all
  use it. The message names the file as the author wrote it. A library's and a table's message stands
  at the line of the tag that names the file, in a document the run reads from its text.

- **A file that is not there is `file not found`, wherever it is said** (#919). A file is not there
  when the disk has none at its path, or a fetch is answered "not found" (HTTP 404). The reason is
  then `file not found`, from the disk as from the web: not `ENOENT: no such file or directory, open
  '/home/…/refs.bib'`, and not `HTTP 404 Not Found`. Any other reason is said in its own words, such
  as `permission denied`. Each message keeps its own sentence around the reason: `could not load
  library source "teas.bib": file not found`, `Table: could not load cups.csv: file not found.`,
  `could not load <chapter src=leaves.emd>: file not found`, `tea.emd names pot.png: file not found;
  the page shows it missing`. The import, the export and the Quarto reader say it in the same words,
  and so does a website's page that is not there, on the built site and on the live one
  (`could not load "absent.emd": file not found`). A folder that is not there is `folder not found`
  in the same way: `cannot write drafts/paper.html: folder not found`, for every file the command
  writes, an export's included (#930). A reason never repeats the name its sentence already holds.
- **Where "not found" keeps its own sentence.** A few messages said "not found" before #919, and keep
  their sentences: the command's own input (`input file not found: paper.emd`), a website's picture or
  icon that is not under its folder (`… not found under …`), and LaTeX's line for a file the document
  reads in. A file of Enscribe's own that is not there (the engine's bundle before it is built, a
  diagram's library on the web) is said in that message's own words: it is no file of the author's.

**Where the shared machinery lives** (so a new failure joins the family instead of inventing its own):

- **The error/placeholder CSS family.** Inline markers (`parse-error`, `tag-error`, `xref-error`,
  `cite-error`, `import-error`) and one **name-agnostic block selector**
  `[role="alert"][class*="enscribe-"][class*="-error"]` (`default.css`) style the whole family. A new
  block marker inherits the look *for free* by rendering `<div class="enscribe-<x>-error" role="alert">⚠
  ??…??</div>` — **do not add a new named CSS rule** (it would re-baseline every inlined-CSS golden).
- **The marker taxonomy.** Internal marker tagnames dispatched by the interpreter's `INTERNAL_REGISTRY`
  (`interpret-plugin.js`): `__asset-error` / `__library-error` (resolution failures), `__include-error`
  (a failed `<include>` splice), `__master-src-error` (a missing structural child, #413 S1),
  `__placement-placeholder` (a produces-nothing placement, #413 S3), and the parser's
  `<parse-error>` / `<tag-error>`. The assembler mints its markers straight into the pre-pipeline tree;
  resolution plugins mint via `makeErrorNode` + `injectBodyErrors` (`lib/error-injection.js`).
- **The diagnostics seam** (`packages/cli/src/diagnostics.js`) and the vfile message stream carry the
  second channel; `notes/specs/settings.md` governs the display-settings controls that must obey the
  "no control ships ahead of its read path" corollary.

## The delegation principle

Enscribe does not re-implement what existing parsers already do well. Wherever an existing parser can handle work enscribe would otherwise need to do, enscribe delegates. Bare `$x$` is parsed by `remark-math`. Bare `` `code` `` is parsed by remark's code-span tokenizer. Bare `# Heading` is parsed by remark's heading tokenizer. Enscribe only does novel work — the tagged shorthand and the eHTML vocabulary.

See `notes/specs/idioms.md` for the full statement of this principle including its two-layer form.

**A command prints only Enscribe's lines.** When a package Enscribe uses makes Node print a warning, the fix is where
that package is asked for, never a switch that silences Node (#738; Ariel, 15 December). Node's two lines about
`punycode` came from the old fetching program of citation-js 0.7's core; citation-js 0.9's core has none, and the
Node floor (`engines.node` in the root `package.json`) is the Node it and jsdom 28 need. citation-js is loaded as its
core and the plugins Enscribe reads and writes with (`interpreter.md` §3.5): its readers of DOIs and Wikidata ids,
which fetch from the web, are not, so that nothing is fetched while a page is made (reply 36 to session 39).

## The spec-first principle

When implementation reveals a question that the existing specs don't answer, the spec is updated before coding. Ambiguity buried in code is expensive. Ambiguity surfaced in specs is cheap.

Corollary: if a prompt asks for X but X raises a design question, the question is surfaced rather than resolved by guessing. Guesses in the parser are load-bearing and propagate.

## The maximum-correct-output principle

Where a document contains both correct and erroneous constructs, the parser produces the maximum possible correct output. Errors are represented inline; they do not suppress surrounding correct content.

This principle is the counterpart of the always-renders guarantee viewed from the output side: always-renders says the document and its errors must both reach the reader, at their actual locations; maximum-correct-output says the correct parts of the document must reach the reader in full, never traded away to simplify error handling. Both halves of always-renders (the rendering half and the localized half) are what make maximum-correct-output achievable in practice — see the *current known gaps* note in the always-renders section for the places where the practice currently falls short of the principle.

## The parser-knows-nothing-about-meaning principle

The shorthand parser produces generic `enscribeTag` nodes. A separate interpretation pass converts those nodes into specific HTML based on tag name and the eHTML vocabulary entry for that tag. Parsing and interpretation are kept separate because:

- New tags can be added without touching the parser.
- Tag semantics can evolve without parser changes.
- Alternative interpretations (a different output dialect, a different downstream target) can reuse the parser unchanged.
- Bugs in interpretation do not cascade into parsing.

This principle is the structural reason new vocabulary entries are added by registering a vocabulary `.md` file under `packages/ehtml/elements/`, not by modifying any parser file. The parser is closed for modification when adding ordinary vocabulary; the interpretation layer is open.

Where reading a document needs a fact about tags, the parser is handed it: the interpreter derives it from the vocabulary and passes it in, and the parser knows no tag by name. Two facts are handed in today: which tags hold flow content (the single-paragraph gate of recursive content, from `content.shape.contains`), and which tags sit in a line of text (the whole-line constructs decline them, so a line holding only such a tag is a paragraph, from `source_position`; `shorthand-syntax.md`, §"A tag that sits in a line of text"). The few names the parser does know are stated in `shorthand-syntax.md`: the void element `hr`, the self-nestable containers `list` and `nav-group`, the `^{}`/`_{}` shortcuts' `sup`/`sub`, and the footnote sigil's `note`.
