# Documentation — spec (design of record for the docs site's content)

**Role.** This is the missing spec for the documentation site's authored/generated content —
the #223 information architecture promoted out of issue comments into a real `notes/specs/`
document. It records *what the docs pages are and how they come to exist*; the generator's
mechanics are implementation of this spec.

Held to the rebuild-from-docs standard (CONTRIBUTING §coherence): with the code deleted, this
spec plus the element specs must be enough to regenerate the docs.

---

## The core decision: the guides are GENERATED from the spec, not hand-authored

The vocabulary guides **and** the authoring guide are **generated** from the element
definitions (`packages/ehtml/elements/*.md`) plus the semantic taxonomy
(`notes/taxonomies/semantic-taxonomy.md`), by a docs generator run as part of the site build.
They are **generator output** — never hand-edited. This is the whole point of #223: docs
derived from the spec are correct and complete by construction and cannot drift from it. A
CI/test **freshness guard** (`docs-gen/check-docs-fresh.mjs`, the root `docs:check` script, #373)
enforces this: it regenerates the pages and fails if a committed `docs-source` page no longer
matches generator output — the analogue of each package's `check-data-fresh`, so a hand-edit or a
spec change committed without regenerating is caught rather than silently drifting.

This supersedes the current state, in which `docs-source/**/*.emd` are hand-maintained. Those
pages become generator output. (Prior generators — `gen-reference.js`, `vocab-extract.js`,
`gen-books.js` — are archived under `notes/archive/old-docs*/` as prior art.)

### What is generated vs. sourced vs. app

| Page | Origin |
|---|---|
| **eHTML Vocabulary** (reference) | **Generated** from `elements/*.md` + taxonomy — comprehensive |
| **Enscribe Shorthand Vocabulary** (reference) | **Generated** from `elements/*.md` + taxonomy — comprehensive |
| **Authoring Guide** | **Generated** from the same source — *lighter*, not exhaustive |
| **What Markdown works** (a chapter of the Authoring Guide, after Primary prose) | **Generated** from the rows of `packages/enscribe/src/core/markdown-forms.js` (`idioms.md`, "The rows"): what Enscribe does with each Markdown form an author is likely to type, from CommonMark, GitHub and Pandoc, in four groups: works; works today, and a ruling will change it; works differently; shown as typed. Each row says what the author types and what happens, the tip where the form has one, and the issue of a ruling that will change it. A guard runs every row's example (`packages/enscribe/test/markdown-forms.test.js`), so the page says only what Enscribe does. The paragraph above the tables is Ariel's to write; until he writes it, a plain sentence stands there, kept in the generator. It is in signs, as every generated page is, and it is not the page in Markdown that #806 asks for |
| Home | Custom — hand-authored, in Ariel's words. It is the one source of the README's words: the generator writes them into `README.md` (below, "The README's words", #829). Its title is "Enscribe", hidden from the eye; its head shows the wordmark (`render-quality.md`, `RQ-DOC-S9`) |
| **Why not just use X?** (the comparison page) | Custom, with one generated part: the words are hand-authored; the table and the reasons for each mark are made from `docs-gen/comparison.yaml` (below, "The comparison page") |
| **What works today** | Custom — hand-authored: one row for each claim the home page makes, one for each thing planned that a reader would ask about (editing in place, import and export in the browser; Ariel, 2026-12-17), and one for each need the comparison with other tools grades for Enscribe (theorems, books and websites, PDF, the licence, citation styles; reply 14 to session 41), in a reader's words: what works today and what does not, and, for what is planned or broken, the issue (no dates). Each row starts with its address, an empty link that holds it, `<a #ww-… />`, so that another page can point to the row. Nothing on it claims that a planned thing works. It points to What translates for the detail of import and export, and to `STATUS.md` for the rest. The home page's notes link to it (#829) |
| **For contributors** | Custom — hand-authored: the project's status, where to start reading, its goals and non-goals, installing from the repository, and its license; what the home page and the README held for contributors before #829 |
| Design | Custom — a hand-kept copy of `DESIGN.md`, the page in signs and `DESIGN.md` in Markdown (below, "Every page in signs"): the two are edited together, in their two notations, until #604 decides which one is written by hand |
| JATS (import/export) | Custom — hand-authored, not spec-generated |
| **Bring your own document** (the walk-through: install, import, open it as a one-file page to try editing in the browser) | Custom — hand-authored. Its listings of a document, of what `enscribe import` prints and of the `.emd` it writes, and of what the build of the one-file page prints, are held to the command line by a test (`packages/cli/test/walkthrough-page.test.js`), over three documents that are inputs of the import read-back guard (`packages/cli/test/fixtures/import-readback/walkthrough/`) |
| How import and export work | Custom — hand-authored: what import and export do, what a round trip is, how to read a run's lines and the page What translates, which it links to and whose rows it does not restate |
| **What translates** (reference) | **Generated** from the disposition tables, `packages/ehtml/interchange/*.yaml` (`notes/specs/interchange.md`) — every row of every format, both directions — and from the guard's registry of known failures, which marks a row that Enscribe does not do yet; the JATS page links to it instead of keeping a mapping table of its own. Each format's section opens with the files `enscribe import` reads by its table, read from the importer's map of them, and what `enscribe export --to` writes by it, read from the exporter's list of the formats it writes and of the table each is written by (a table that extends Pandoc's and reads no file, or holds export rows of its own that no `--to` writes, makes the generator fail, naming it); then a short table, "At a glance": one row for each construct both sides have, a table's inherited rows included, each construct's name a link to its entry in the Enscribe Shorthand Vocabulary (a construct with no entry there makes the generator fail, naming it), with what an import, an export and a round trip from Enscribe do, and the round trip from the other format, which the tables do not hold yet, said to be not measured yet (#646). How export works, and how to read a run's lines, are on the hand-written page "How import and export work", which this page links to. The rows of each part of a direction (a family of the vocabulary, or a part of the document) stand in up to four tables, one for each disposition, in the legend's order, each under a label that is a bold line, not a heading, so the table of contents and the anchors into the page are those of the parts: "Comes across whole (maps)", "Comes across whole, in one of several forms (maps with a choice)", "Comes across changed (degrades)", "Not brought over (does not translate)", the plain words first and the legend's word after them, so the page teaches its terms where it uses them; the legend names each label beside what it means. Rows keep their order within a table. A table shows only the columns that hold something in at least one of its rows: the disposition, which the label says, has no column, and a row's issues where Enscribe does not do it yet stand in a column of their own, "Not working yet", shown where a row of the table has one. The rule reads only a row's own fields, the same for every format and both directions. A check beside the freshness check (`docs-gen/check-interchange-page.mjs`, in `docs:check`) holds the page to it: each part's tables in the legend's order, no table with a column empty for all its rows, as many rows of each disposition for each format and direction as its table holds, and each row the registry marks standing with its mark. Every issue number the page prints (a row's "Not working yet", a construct with no vocabulary file, a row's own words) links to that issue at the site's repository address, the website master's `<config repo>`, which the generator reads as the site build reads it; a master with no `repo` makes the generator fail |
| Try It | Custom — the page a newcomer edits first, written in Enscribe's own notation, its sigils and its named tags (`<# … #>`, `` <` … `> ``, `<b \| …>`; #772): rewritten by `lower`, not by hand, and the words that described the old source mended by hand. One section is bare Markdown on purpose, written after the rewrite (#806): a heading, a code block and a table, and what Markdown alone does not give. The page is not lowered again, and a check holds that section in Markdown: `docs-gen/check-try-it-page.mjs`, in `docs:check`, fails unless it holds a Markdown heading, a fenced code block and a table written with bars, not inside a `<table>` tag, so a sweep of the docs pages with `lower` cannot turn it into tags unseen. The site also offers the page as one file to download (`--one-file try-it`) |

The README's words are derived from the Home page, not hand-copied, so the two cannot drift
(below). The Design page is still a hand-kept copy of `DESIGN.md` (#604).

### The README's words (#829)

The repository's `README.md` and the site's home page say the same words, written once, in the
home page (`docs-source/home/index.emd`). `npm run docs:gen` writes them into `README.md` between
two marked lines, and the freshness guard (`docs:check`) fails when the README is not what the home
page makes. Everything outside the marked lines is the README's own and is written by hand: the
logo (the wordmark, with its light copy for a dark page, `brand/README.md`), the badges, the
install lines and the license.

- **Where to edit.** The marked lines are HTML comments, which GitHub does not show, and which say
  to someone editing the README by hand that the words between them are made from the home page,
  where that file is, and which command makes them.
- **What is carried, and how.** The home page's body: its headings one level down (a page's `#` is
  the README's `##`, under the README's own heading, the logo), paragraphs, lists, emphasis, code
  and links, in GitHub's Markdown. A note becomes a footnote (`[^1]`, numbered in order), whose
  text stands at the end of the marked part; GitHub shows footnotes at the end of the README.
  Characters stay as typed (a dash is a dash). The title is not carried: the README's heading is
  its logo, whose words are "Enscribe".
- **A picture whose description is empty** is decoration (HTML's own rule; a screen reader skips
  it too) and is not carried. Any other form the generator does not know makes it fail, naming the
  form, and so does an id, a class, a flag or an attribute the README cannot carry (a link's address
  is carried; its `title=` is not): a new kind of content on the home page is a decision about the
  README, not something the generator guesses or drops.
- **A note inside a link's words** stands right after the link, where the site shows it
  (`notes/specs/idioms.md`); GitHub does not take a footnote inside a link.
- **Links to the site's pages are reference links.** A link to a page of the site,
  `<a try-it | try it now!>`, becomes `[try it now!][try-it]`, and the marked part ends with one
  definition for each page of the site, in the menu's order: the page's address on the published
  site. The address is the one the docs build is given (`--site-url`, in the root `build:site`
  script) followed by the page's path, found the way the site build finds it (the menu's groups,
  then the page's name; the home page is the address itself). The hand-written parts of the README
  link to the site's pages the same way (`[For contributors][contributors]`), so the site's address
  is written in one place, the build command: when it changes, `docs:gen` changes the README with
  it. Every `[words][label]` in the README must name a page: the generator fails, naming the label,
  when one does not (a page renamed, a label mistyped). A link to an address with a scheme
  (`https:`, `mailto:`) is carried as written; an address relative to the home page (`paper.pdf`,
  `#why`) is made whole against the home page's address on the site, as the one-file copy of a page
  does (`delivery-modes.md`), since on GitHub it would be read against the repository. A link with
  no address fails.

## Every page in signs (#772)

Every docs page is written in Enscribe's own notation, its signs and its named tags: `<# … #>`,
`<b | …>`, `` <`…`> ``, `<list>`, not Markdown's `#`, `**`, backticks and `-` (Ariel, 2026-12-16).
A reader who presses Edit on a page sees the notation the pages teach.

- **The writer of `enscribe lower` writes every page.**
  - The generator writes each page it makes through `lower`'s own step (`rewriteSource`, in the
    command's module) as its last step. A generated page is then what `enscribe lower` writes for
    it, and a change of the writer changes the generated pages: the freshness guard fails until
    `npm run docs:gen` writes them again.
  - The hand-written pages were rewritten once with `enscribe lower` (#772), and are edited in
    signs since. Nobody mends what `lower` writes by hand: a page that comes out wrong is a fault of
    the writer, and the fault is mended in the writer.
  - The theme page's table of tokens, which `scripts/gen-theme-tokens.mjs` writes, is a table
    written with bars inside `<table md>`, as `lower` writes one.
- **Markdown stays in four places, on purpose:**
  1. the cells of a table written with bars, inside `<table md>`: a Markdown table's cells are its
     content (#518);
  2. an example's box, `<minipage #mp:<name>>`: it shows what the source above it makes, so it
     contains the same text as that source (the check of example pairs, below);
  3. code: a code block or a code span shows its text as typed;
  4. the Markdown section of Try It! (its row above).

  The README's marked part is GitHub's Markdown; it is not a page.
- **Five pages were not rewritten by `lower`.** Try It!, Tables, Citations and Cross-references
  were written in signs by hand, and `lower` would change what their authors chose: it writes
  `#558` as `\#558`, takes the quotes off `src="@harvest"`, and moves `name=eHTML` into a
  `<name>` tag. The site's main file, `docs-source/index.emd`, contains no Markdown, and `lower`
  would make its indented menu a code block.
- **What `lower` writes that no reader needs.** A backslash before `#` at the start of a link's
  words (`\#147`), a backslash before `_` inside a word (`html\_output`), and `toc=true` for `toc`.
  Ariel accepted them (2026-12-22): a page looks the same with them. They go when the writer is
  mended (#555, #490). The generated pages then lose them on the next `npm run docs:gen`, and
  `lower` is run again on the hand-written pages, which #879 lists.
- **The check.** `docs-gen/check-signs.mjs`, in `docs:check`, reads each page with the parser's own
  walk of a source (`readSourceConstructs`, which the editor's colours come from) and fails on
  Markdown anywhere but the four places. For each line it names the page, the line and the first
  thing written in Markdown, and shows what `lower` writes for it. It keeps no list of characters.
- **A check or a test that reads a docs page reads it with the parser** (`liftToCanonicalMdast`),
  as the check of example pairs, the check of What translates and the walk-through test do, never
  by its characters: a heading, bold and a listing then read alike in either notation.

### Preserved hand-authored chapters (the one exception)

A generated book may carry a **preserved hand-authored chapter** — narrative the per-element
template cannot express, sitting inside a generated book as a real chapter. They are the Enscribe
Vocabulary's **Showcase**, and the Authoring Guide's **Tables** (every way to write a table, and
which to choose; #808), **Cross-references** (a label, and a reference to it; #808), **Citations**
(a library, citing, the list of references, and what a reader sees when a work cannot be found;
#808), **Tags across lines** (how far any tag reaches — lines, blank lines, a missing `>`; #562) and
**Multi-file documents** (the `src` / `<include>` transclusion path — a conceptual model, not a
per-element reference). The Authoring Guide lists its hand-written chapters after the generated
ones, the most used subjects first. A sentence in such a chapter that says a form it teaches does
not work yet links that fault's issue, and goes when the fault is mended (ruled 2026-12-18). The
mechanism is deliberately narrow:

- The generator **emits the index reference** to the chapter (via each surface's `extra` list) but
  **never writes the chapter body**. The body is hand-authored and committed once; the reference is
  guarded by `existsSync`, so it appears only while the file does.
- The freshness guard (`check-docs-fresh.mjs`) asserts that *regenerating changes nothing*: because
  the generator never touches a preserved chapter's body, it survives regeneration byte-for-byte and
  the guard stays green. The chapter's **placement** is generated (and thus guarded); its **content**
  is authored (and thus outside the content check).
- Such a chapter is still bound by the docs-clean guard — it must build with zero unexplained
  diagnostics, in pure Enscribe shorthand (no raw HTML) — its own text; its examples may show any
  form an author may write ("Generation rules", the paragraph before rule 1).
- Its examples are typed twice: the source in a code block labelled `#code:<name>`, and what the
  source makes in a box labelled `#mp:<name>`. A check in `docs:check`
  (`docs-gen/check-example-pairs.mjs`, #808) pairs each code block with the box of the same name, on
  every docs page, and fails when their texts differ. A box that shows something other than its
  source takes a name of its own (the multi-file chapter's `#mp:mf-model-1-as-one-file`, which shows
  the one file its source stands for), so the check has no list of exceptions.

This is the *only* exception to "generated, never hand-edited," reserved for genuinely conceptual
material — a mental model, a worked cross-cutting example — that has no per-element home.

## Every code box names its language

Every code box on a docs page names the language of what it holds, by its language word:
`` <``` enscribe | … ```> ``, `<code-block latex>`, and in Try It!'s Markdown section a fence's
first word (` ```python `). A reader of the source then sees what each box holds. The page gives
the box the class `language-<word>`, and an export hands the word to Pandoc as the code's language
(Ariel, 2026-12-22).

- **An example of Enscribe says `enscribe`.** The page draws it in the editor's colours
  (`source-constructs.md`, "Enscribe's source on a page"). An example of Enscribe is what an author
  could write in a `.emd` file, Markdown's forms included: a Markdown table in a `.emd` file is
  Enscribe. The generator marks its examples so (rule 5, below).
- **A box that holds no language says `text`.** Such a box holds what a command prints in a
  terminal, or a pattern of the notation whose names stand for any name (Design's
  `<tagname #id … | content>`). `text` is a word like any other: no handler reads it, so the box
  stays plain on the page and in every export, because Pandoc highlights no language it does not
  know. Highlighters use the same word for plain text.
- **Any other language says its usual name.** Where Pandoc's highlighter knows the language, the
  word is Pandoc's name for it (`pandoc --list-highlight-languages`), because an export hands the
  word to Pandoc: `bash` for commands typed in a terminal, `latex`, `markdown` for a Quarto or R
  Markdown file, `css`, `html`, `xml`, `yaml`, `python`. Pandoc knows no name for CSV, so rows of
  CSV say `csv`, the format word a table takes.

**Which boxes.** Every code box the page holds counts: `<code-block>`, the code sign, a Markdown
fence, and an indented code block, which the gate reads as the same code block (#480). A box
inside an example's box (`<minipage #mp:…>`) does not count. That box shows what the example's
source makes, so it holds the source's text again, and its boxes are the example's. A one-line
code in a sentence (`` <`…`> ``, `<code>`) does not count either: it names no language and stays plain,
on every page, generated or written by hand (Ariel, 2026-12-22). It is a word of its sentence, most
often a name (a format word, a file, a setting), and colour inside a line of text pulls the eye away.

`DESIGN.md`, which the Design page copies, names the same languages on its fences.

**The check.** `docs-gen/check-code-languages.mjs`, in `docs:check`, reads each page as the page
itself reads it: with the reading stage (`readSource`), as the check of signs does. It does not use
the lift, which reads a tag's words with a reader of its own, in which an indented line is code
(#486): on the site's main file, whose `<meta>` and `<nav>` are indented, the lift sees two boxes
that the page does not have. The check asks each box's language as the gate reads it: for
`<code-block>` and the code sign, the argument the vocabulary marks `role: language`
(`languageOf`); for a Markdown fence, its first line read as the code sign's opener
(`fenceLanguage`); an indented code block has none. It fails on a box that names no language, and
its message names the page, the line and the box's first line. The check keeps no list of
languages: whether a word names the right language is for the person who writes or reviews the
page.

---

## The comparison page ("Why not just use X?")

The page `docs-source/compare/index.emd` compares Enscribe with the tools an author already has, one need
at a time (Ariel, 2026-12-17: "a simple way to answer the question 'Why not just use X?'"). Its words are
written by hand. Its table and the reasons for each mark are made from one data file,
`docs-gen/comparison.yaml`, by `scripts/gen-comparison.mjs`. The script writes them between two marked
lines, as the theming page's table of tokens is written (`scripts/gen-theme-tokens.mjs`), and in signs,
through `enscribe lower`'s own step. No count and no date on the page is typed by hand. The design is
`slice-report-comparison-page-1.md`, accepted in reply 14 to session 41.

**The data file.**
- **The needs.** Each need has an id, the words of its row in the table (a few words), and the words of
  its heading under the table.
- **The tools.** Each tool has its name, the version that was read, and one cell for each need. A cell
  holds:
  - its grade: `yes`, `partly` or `no`;
  - its reason, in a sentence or two, written in signs as a docs page's words are: a tag in it is a tag;
  - its source: the address of the page of the tool's own documentation that shows it, or, where the tool works
    through another program (an export through Pandoc), that program's documentation;
  - the date someone read that page.
- **Enscribe's cells.** An Enscribe cell holds a grade and a reason. In place of a source and a date, it
  names the row of "What Works Today" that shows it (`works:`, the row's address). Every Enscribe cell
  names a row, a "no" too: that page says what is planned, and names the issue.

**The grades.** The page states each rule in one sentence (reply 14 to session 41).
- `yes`: the tool does it itself, as its own documentation shows.
- `partly`: it needs an add-on, an account, or another program that the reader runs. Or
  the tool's makers call the feature beta, alpha or experimental. Or it has a limit that a reader would
  care about.
- `no`: the tool's documentation shows no way.
- A tool that runs another program itself, as Quarto runs LaTeX to make a PDF, gets `yes`. A tool that
  leaves the reader to run the other program gets `partly`. Enscribe's PDF is `partly` by this rule:
  the reader exports to LaTeX or Quarto, and runs that tool.

**What the script writes.** Between `<!-- BEGIN generated: comparison (scripts/gen-comparison.mjs) -->`
and `<!-- END generated: comparison -->`:
- one sentence that says when the tools' documentation was read: the earliest and the latest date of
  the cells;
- the main table. Each need is a row, and each tool a column, Enscribe first. Each cell holds a mark,
  ✓ for yes, ◐ for partly and ✗ for no, and the mark links to its need's reasons under the table. The
  last row counts each tool's ✓ marks. A cell holds no note, so it carries no number. The marks keep
  the table inside the reading column on a laptop, Stencila included; on a phone's width the table
  slides sideways, and the words above it say so;
- under it, for each need, a heading with an address (`cmp-` and the need's id), and a table of three
  columns: the tool, its grade in words, and its reason with its source and the date. Enscribe's
  reason names its row of "What Works Today" and links that page. A link to a place on another page
  has no form yet (`spec-internal-links.md`), so the words name the row.

**The check (`npm run check:comparison`: the root `test` chain and the CI `test.yml` step).** On every
commit, with no network, it holds that:
- the file lists needs, and a tool beside Enscribe;
- every need has an id (small letters, digits and hyphens), and no two needs share one; its row words and its
  heading hold no `|`, `<` or `>`, which would end the tag they stand in;
- every tool has a name, no two tools share one, and a tool beside Enscribe has the version that was read;
- every tool has a cell for every need, and no cell for a need the file does not list;
- every grade is `yes`, `partly` or `no`;
- every tool's cell has a reason, a source that is a web address, and a date that is a day of the calendar;
- every Enscribe cell has a reason and names a row of "What Works Today" that exists: an address the check
  finds on that page (`docs-source/what-works/index.emd`), at the start of a row the page shows, as the engine
  renders it (a row inside a comment is no row); no two rows hold one address;
- the page between the marked lines is what the script writes from the file.

It fails with each problem named, and, when the page is stale, with the first line where it differs.

**What no check holds.** Whether a cell is still true: only a person who reads the tool's documentation
can tell. At release, `node scripts/gen-comparison.mjs --stale --links` lists each cell read more than 90
days ago, and each source address that no longer loads (it fetches each one, so it needs the network; without
`--links` it lists the old cells alone). A
cell's age never fails a test (reply 14 to session 41): a branch that changes nothing never turns red
because time passed. The release audit's documentation step runs it (`notes/audits/release-audits.md`).

**Where the page sits.** It is the first item of the "About" menu, before "What Works Today". The home
page links it in one sentence, at the end of "What Enscribe does differently"; the README's marked part
is made from the home page, so the README links it too.

## Generation rules (correct by construction)

The generator emits pages that obey these rules, so the whole drift class we hit — collapsed
code, headerless tables, stale content — cannot recur.

**The rules govern the docs' own text and tables, not what an example shows** (ruled 2026-12-18,
#808). An example in a box shows what an author may write, so it may hold a table written in HTML,
a table without a header row (`-headers`), or any other form the vocabulary accepts. Rule 4 and the
rule that a hand-written chapter holds no raw HTML apply to the page's own prose and tables.

1. **Organized by the semantic taxonomy.** Pages and sections follow the taxonomy families
   (`semantic-taxonomy.md`): primary prose, emphasis & marking, notation, structural
   scaffolding, and the rest. Page structure derives from the taxonomy, not a hand-kept order.
2. **Reference guides are comprehensive.** Every element, every option (kwarg / boolean flag),
   every authoring form (canonical / sigil / markdown), each with a rendered example. Nothing an
   author can write is absent.
3. **The authoring guide is lighter.** It teaches the common path — it is deliberately *not*
   exhaustive — but it is still generated from the same source and still taxonomy-following, so
   it is accurate even though it is not complete.
4. **Every generated table has a header row. No special cases.** The generator never emits a
   headerless table and never uses `-headers` in docs output. (This is the D2 decision — stated
   as an absolute so no downstream tool invents per-table bandaids.)
5. **Multi-line code examples are code blocks.** The generator writes `<code-block>`, and its last
   step writes it as `lower` does, mostly as the code sign `` <```…```> `` ("Every page in signs").
   Never inline `<code>` for multi-line content (inline `<code>` reflows to one line). Single-value
   inline examples may use inline `<code>`. Each example is marked as Enscribe: the box by its
   language word, the one-line `<code>` by `language=enscribe` ("Every code box names its
   language").
6. **Examples show source and rendered result** (the source in a code block + a rendered
   companion), so the reader sees both what to type and what it produces. The rendered
   companion is a sealed `<minipage>` preview: a frame for the example, with a label so that it can be found and no
   number (`<minipage #mp:<id> -numbered>`; a labelled box is numbered by the one rule, #851). **Citations render
   live** (#411): the seal
   reads citations through, so a `<cite>` example resolves against the page-level docs
   example library the generator appends to any chapter whose previews cite
   (`DOCS_EXAMPLE_LIBRARY` — its keys stay in sync with the vocabulary examples'). An
   example whose source needs a *storage-side* document-scope counterpart (a `<data>`
   store, an `@`-src consumer) still shows source only, with a one-line stated reason —
   those pulls remain sealed out. Never a silently-broken preview, and never an
   unintentional failure marker. The docs-clean guard (`scripts/check-docs-clean.mjs`)
   holds this: it counts the parser's marks (`<tag-error>`, `<parse-error>`) on every
   built page against its allowlist of deliberate demonstrations (#556).
7. **Failure behavior is demonstrated, not just named (#395/D1).** The authoring guide's
   hand-written chapter **Citations** ends with a section on what a reader sees when a citation
   cannot be resolved. It is the one home of that passage: until #808 it was prose kept in the
   generator, appended to the generated quotation-and-sourcing chapter as "When citation resolution
   fails"; it moved into the hand-written chapter so that its words live in one place an author can
   edit, and the generator keeps no prose for it. It renders the visible `??cite: …??` markers live:
   an unknown key (a sealed preview resolving through the seal against the page's libraries — #411 —
   with a key none of them contain, stated honestly), a key missing from a real in-scope library
   (rendered in the chapter body against the chapter's own small `<library>`, the found key resolving
   beside the missing key's marker), and a `<library>` inside the preview box — prohibited under
   #411's one-document-one-library rule — whose box renders the misplacement-family flag with its
   box-scoped cannot-resolve citation count, so the placement cause is demonstrated the same way the
   key causes are (the body-level outside-`<data>` misplacement, #410, is described with a pointer to
   `library.md` §Placement rather than rendered live — its whole-document cite-count hint would read
   confusingly on a page full of resolving cites). The chapter claims only what renders on every
   surface. The list of references the engine places by itself does not appear on any page of a book
   built as separate pages, a website's books included (#764), so the chapter places its own list
   with `<bibliography />`, which a chapter of a multi-file book keeps where it is written
   (`master-document.md` §Citations). Resolution failure is part of the authored surface; the docs
   show it the way they show every other rendered result.

8. **A new family member joins every family inventory (cross-reference).** When a new
   member of an enumerable family ships (a sigil, a tag form, a config kwarg, …), every
   docs surface that ENUMERATES that family gains the member in the same slice — the sigil
   entries (the authoring guide's **Sigil Tag Shorthand** chapter — see rule 9) are the
   canonical docs-side case (#416's `<^` was the motivating miss). The rule itself — scope,
   the disposition-table requirement, and the full surface list beyond the docs — lives in
   `notes/coding-conventions.md` §8.

9. **A surface may split a family, and the `<config>` reference is generated.** Two
   authoring-guide refinements, both generated (so `check-docs-fresh` guards them):
   (a) the *authoring guide* renders the `notation` family as **two** chapters —
   **Mathematical Typesetting** (the math elements) and **Sigil Tag Shorthand** (the code
   elements + the footnote sigil) — partitioned by each element's `category` (a build guard
   fails if a member is neither math nor code); the comprehensive Vocabulary / eHTML
   surfaces keep the single **Notation** chapter, where the member list is self-evident and
   the teaching titles don't fit. (b) the exhaustive **document `<config>` options
   reference** is generated from `config-options-doc.js` (held in lockstep with
   `CONFIG_KWARGS` by `config-options-doc.test.js`) as its **own guide chapter** — placed in
   the nav right after *Declarations & metadata* and `<xref>`-linked from that chapter's
   `<config>` teaching entry (#447; as an unlinked chapter tail it was effectively
   unfindable): the live set grouped by `CONFIG_FAMILIES`, reserved keys omitted and named
   once, one home — the chapter-tail copy is gone, so there is no drift twin.

10. **A fact the engine decides is read from the engine.** Where a page prints a list the
    engine holds, the generator reads that list: the `<config>` reference from
    `config-options-doc.js` (rule 9), the math environments from `core/math-environments.js`,
    in the `<xref>` section of both reference surfaces, "The word each kind prints" from
    `core/xref-prefixes.js` (#559), and the chapter "What Markdown works" and every line that names an element's
    Markdown form (the Registers lists' "Markdown:", the eHTML vocabulary's "Produced by", the Authoring Guide's
    "Compiles to") from the rows of `core/markdown-forms.js` (#817; `idioms.md`, "The rows"). A spec points to the page or the module instead of copying
    the list, and the freshness guard holds the page.

11. **An element's entry can be referred to from another page.** Each element's section in the
    Enscribe Shorthand Vocabulary carries the colon id `sec:sh-<element>`, the form a cross-page
    `<xref>` resolves (only colon ids are in the reference index), so a generated page links to an
    element's entry with `<xref @sec:sh-<element>>`, which shows the entry's title (the element as an
    author writes it), and the site realizes the link to the
    chapter page that owns the entry on both surfaces (`website.md`, "URL schemes"). "What translates"
    links its "At a glance" constructs this way. The eHTML Vocabulary and the Authoring Guide keep
    their `eh-` and `ag-` ids.

12. **A note keeps its code spans.** The generator escapes `<`, `>` and `&` in a note's prose,
    where an entity reads as its character, and leaves a code span as written, since a code
    span shows its text as typed. The freshness guard fails on an entity inside a code span of
    a generated page (#557).

---

## Prerequisite: the spec must be reconciled with the code first

The generator reads the element spec, so its input must be true. Before the generator is trusted,
run a **spec ⇄ code ⇄ docs reconciliation over the vocabulary** (method:
`notes/audits/deep-drift-audit-design.md`; read-only, report-only, drift-map).

**Adjudication rule (this project's, stated here):** neither the spec nor the code is the gold
standard — both drift, and the **spec is generally the tighter of the two**. Where the audit
finds spec ⇄ code disagreement, it **surfaces the discrepancy to Ariel for decision**; it does
**not** auto-resolve toward the code. (This narrows the deep-drift method's default "verify
against code," which is a reliability check for descriptions, into an adjudicated reconciliation
for the specific case where the spec may be the correct party.)

---

## Relationship / status

- **Realizes #223.** #223 is "the docs are generated from the spec." The spec↔code audit
  (`~/enscribe-reports/vocab-drift-audit.md`) and the generator (`docs-gen/generate-docs.mjs`, wired
  into `build:site` via the `docs:gen` script) are built; the hand-authored vocabulary + authoring
  pages are now generator output. Remaining: the em/strong prose and `remark` numbering the audit
  surfaced (the concurrent `spec-reconcile` slice) flow into the generated pages on the next
  regeneration; and the authoring guide's per-family template can grow richer common-path prose.
- **Supersedes hand-editing.** Fixing a rendered docs glitch by editing a `docs-source/*.emd`
  page is patching generator output; the fix belongs in the generator (or the element spec it
  reads). The only exceptions are genuine **engine** bugs surfaced via the docs (e.g. the
  `<code-block>` registration bug, the `<span>`/link fallback), which are fixed in the engine.
- **Mechanics are implementation.** The generator's file layout, template details, and build
  wiring are implementation of this spec and live with the code; this spec holds the *decisions*.
