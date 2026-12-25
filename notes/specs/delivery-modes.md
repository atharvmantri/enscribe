# Delivery modes: how an `.emd` document reaches a reader

An enscribe document (`.emd`) is authored once and can be *delivered* to a reader in several
shapes. This spec is the normative map of those shapes. It owns one question only — **how the
rendered (or renderable) document is packaged and reaches the reader** — and deliberately owns
nothing about *what* the render contains. The render itself (eHTML → HTML, composition,
numbering, parity) is owned elsewhere: single-document rendering by `notes/specs/pipeline.md`,
multi-page composition by `notes/specs/website.md`, the live/static equivalence contract by
`notes/specs/render-parity.md`, and the optional plain-HTML lowering by
`notes/specs/render-mode.md` (a distinct, orthogonal concern — *render-mode* is a flavor of the
HTML; a *delivery mode* is how that HTML is packaged). The engine, composition, and `.emd`
semantics are identical across every mode here; that shared center is the premise, not the subject.

## The shape of the space — three modes, two cross-cutting axes

The delivery space is not a flat list. It is **three modes** — distinguished by the properties
that change the artifact's *contract* (does an engine run at read time? where does the content come
from? is a server required?) — and **two axes that cut across the modes** rather than defining
them. The axes are the overlap regions: more than one mode draws from them, so they are specified
once here and referenced by each mode that admits them.

| Mode | Content at read time | Engine at read time | Server required | Capability | Built? |
|---|---|---|---|---|---|
| **Static** | already HTML (pre-rendered) | no; on a website that can be edited, from the first press of Edit | no; to edit, yes (HTTP) | view; view+edit on a website whose author asks for it | yes |
| **Live** | `.emd`, **fetched** from siblings | yes (in browser) | yes (HTTP) | view, or view+edit | yes |
| **Single-file** | `.emd` + the files it names, **carried** in the HTML | yes (in browser) | no (only the chrome needs network) | view+edit | **yes** (a document + the files it reads and shows; chrome from web) |

**The two cross-cutting axes (the overlaps):**

- **Asset delivery** — where the engine bundle and CSS come from: *sibling files*, *CDN*, or
  *inlined*. This is **not** a mode; it is an option a mode selects. Live admits all three;
  single-file admits CDN-or-inlined (it cannot have siblings — it is one file). Static references
  its assets as siblings (and may use CDN for display assets). Because asset delivery spans Live
  *and* single-file, it is a shared axis, not a distinguishing one — an earlier framing that listed
  "live with assets" and "live without assets" as separate modes was conflating this axis with a
  mode boundary. There is one Live mode; asset delivery is a knob on it.
- **Capability** — *view* or *view + edit*. Edit is the in-browser editor, one for article and book so the
  two cannot drift (#211/#216); what a reader sees of it is §"One control: View, Edit, Side by side". It
  needs the page's source and an engine. Live and single-file have both; the live shell flips it with `?edit` or
  a `data-enscribe-edit` mount attribute. A static page has neither, unless it is a page of a website whose author
  asks for the editor (§"An editor on a built page").

The discriminators that *do* define a mode are therefore: **(1) is the content pre-rendered or
rendered at read time, (2) is the content fetched or embedded, (3) is a server required.** Those
three are the mode boundaries; asset delivery and capability are options within them.

---

## Mode: Static

**Axis choices:** content = pre-rendered HTML; engine at read time = none; assets = sibling files
(+ CDN for display assets); capability = view (and edit, on a website whose author asks for it: §"An editor on a
built page"); server = none (any static host).

The document is rendered to HTML at **build time** and delivered as finished pages. No engine runs
in the reader's browser; the page is plain HTML referencing a stylesheet (and, for interactive
display affordances, build-inlined JS — but no composition engine). A multi-page static site is the
website composition (`website.md`) emitted as a dir-per-page tree; a single static document is one
HTML file (plus its asset siblings).

**A static page is finished.** It contains no engine and no `.emd` source, so by itself it can only be read: there
is nothing to edit and nothing to render again from. Static is the read-time projection of a past author-time
render. (This is the same read-time/author-time boundary the live/static parity contract rests on;
`render-parity.md`.)

### An editor on a built page

A page of a built website can be edited when its source is published beside it (#719). That is the one fact, and
the author decides it, for the whole site: `<config editable />` in the website's main file. Without it no source
is published, no page has a button, and a visitor is sent nothing for an editor.

With it:

- **The source is published beside the page**, with every file the page reads (its included files, its libraries,
  its tables' data), in one file, `enscribe-source.json`; a book has one for all its chapters. A book written wholly
  in its main file has no chapter to edit, so its source is not published. The site has one
  more, `enscribe-references.json`: the numbers, titles and addresses of everything its pages can refer to. The
  source is then public, what the page does not show included, such as comments; the build says so. The engine, the
  editor and the editor's styles stand once, at the site's root.
- **A page without a source of its own has no control**, by the rule in §"One control: View, Edit, Side by side":
  a book's cover, a chapter written in the book's main file, a page written inside the website's main file, a page
  that could not be built.
- **The page comes first.** It is shown as any static page is. When it has loaded, it fetches those files in the
  background and runs none of them; a browser that is asked to save data fetches nothing. The first press of Edit
  or Side by side runs them. For a reader who is editing already (§"One control: View, Edit, Side by side") they are
  fetched and run at once, after the page is shown; it then goes into the reader's state in one step. Files that cannot be had leave the page as it is, in View, and the status says so; the
  next press tries again. A page opened from a folder on the disk cannot fetch them, and the status says that.
- **It is the one control and the one editor.** The page's own content moves beside the source, as it stands. A
  changed page is rendered as a live website renders it, and its links are written as the built site's addresses.
  So a change that is undone gives back the page as it was built, the words about a file that was not there
  included: both say the reason in plain words, with no folder of the author's computer (principles.md).
- **A change stays in the browser tab (#469).** The tab's own storage holds one entry for each changed page, under the
  page's address: its source as the reader has it, and the page as the engine last drew it. It is written with every
  change, and again when the page has been drawn, so whichever way the reader leaves, nothing is left to be done then. A
  change undone by hand takes its entry with it.
- **Who comes back to a changed page finds it changed.** The page the engine drew is read in the place of the published
  content, as a published page is read: its scripts run, and its words wait for no diagram's library. Nothing of the
  published content is shown or run. The status says `Changed here only` with it, before an editor is opened or
  the engine has run; the editor then opens with the changed source. (A page left in Edit with a change that was not
  drawn yet is drawn when it comes into sight, so there the engine runs at once. Until it has, the published page
  stands there, and the status says that there is a change.)
- **What comes back is the page as reading shows it.** A light or dark that the reader picked for the page in the gear
  is in its source, and shows when it is picked; reading shows the site's own, and so does a page that is come back to.
- **No older visit comes back with older text.** For the way back a browser keeps a page as it stood. One that was kept
  before the last change of it is given up by the browser, because the visit that writes the change sends a word to it;
  the way back then loads the page anew, and finds the change. Where nobody edits, pages are kept as ever. (Chrome and
  Firefox do this. Safari is not tried.)
- **Loading the page again brings the published page back**, and the entry is gone; closing the tab forgets them all. A
  tab that a browser dropped to save memory and loads again by itself is not loaded again by the reader: its changes
  are there.
- **A page that was published anew wins.** An entry holds the mark of the page it was made on: what a visitor sees there,
  its content as built and the pictures of the site it shows. Where the published page has another mark, the change was
  made on a page that is gone: the published one is shown, and the status says once `Your change is gone`.
- **A page's change shows on that page only.** A book's other chapters, each a page of its own, keep the numbers and the
  names they were published with; so does one that is written in the same file. To change those, every page would have
  to run the engine. (A live book is one page: there a change shows in every chapter.)

**The files a static page shows travel beside it.** A built page bakes in what the engine reads — its
libraries, its tables' data, its included files — but shows a picture by its name, so the picture must
sit beside the page. When `render -o` or `build -o` writes a page (or a book's separate pages) into a
folder other than the document's, the build copies each file the page shows beside it, at its one name,
and says what it copied; a file the page links to is not copied, and the run names it; each file the
document names that is not there is named once (§What travels with a document). A file outside the
document's folder is named and not copied (it would land outside the page's folder). A page written to
standard output, or a `--fragment` (not a page), copies nothing.

**Invariants.**
- Output is self-displaying HTML: a reader needs only a browser and the referenced stylesheet; no
  network round-trip to enscribe, no runtime composition.
- Asset references are depth-relative, so the tree is portable to any path on any static host
  (verified property the website build holds).
- Static is the canonical/default delivery for a published site; the other modes are demos or
  handoffs of the same source.

**The single-document static render (`enscribe render`, #395 D2 / audit W3; extended to the
import commands by #414; and to `build --single-page` by #454).** Every CLI command that emits
a single document — `render`, `import`, `import-jats`, and `build --single-page` (which assembles a
whole book or a multi-file article into one file) — shares one default and one option surface. Each
emits a **complete, styled, standalone page by default**: doctype,
`<html lang>`, charset/viewport, a `<title>` derived from the document's `<title>` element
(fallback: the input filename; `--title` overrides), and the default stylesheet **inlined** —
what an author pipes to a file and opens, matching the expectation set by `quarto render` /
`pandoc -s` (with the toggle pointing the right way for this audience: standalone is the
default, the fragment is the opt-in). The frame is the minimal document shell
(`document-shell.js`, the static sibling of the live shell); the rendered fragment keeps
carrying its own font/KaTeX assets per `--embed`/`--no-embed`, so the shell never double-loads
them. The option surface:
- `--fragment` — the bare eHTML fragment (no doctype/head/stylesheet), for embedding into a
  host page or pipeline; the pre-#395 default, demoted to an explicit choice.
- `--css <path-or-url>` — link the given stylesheet from `<head>` **instead of** inlining the
  default one (replace, not add: an author theming a document set wants one sheet, not N
  inlined copies). Incompatible with `--fragment` (no `<head>` to link from — the CLI errors).
- `--emit-css` — print the default stylesheet and exit, making the referenced sheet obtainable
  (the W3 gap); pairs with `--css` as the customize-from-default workflow.
- The document stylesheet is inlined under BOTH embed modes (`--no-embed` governs the heavy
  font/KaTeX payload, not the small structural sheet); `--css` is the externalization path.
- The import commands (#414) share `--fragment` / `--css` / `--title` with the same semantics;
  their derived title is the imported document's own title (a JATS `<article-title>` / pandoc
  title metadata becomes the enscribe `<title>` post-conversion; fallback: the input filename).
  `--emit-css` stays on `render` (it needs no input document). Their `--emd` output is enscribe
  source, not HTML, so combining it with a shell flag is refused rather than silently ignored.

## Diagnostics (the reporting seam — #402/#415)

The pipeline accumulates diagnostics on the vfile (`file.message(...)` — the unified model);
**every document-emitting command surfaces that one stream through three channels**, all consumed
at one seam (`packages/cli/src/diagnostics.js`); no pipeline plugin knows channels exist.

1. **Terminal, as they occur.** Each document's messages print to stderr when that document's
   run completes — per-document granularity (once for a single document; per page as a website
   builds). Format: **vfile-reporter** (the unified ecosystem's terminal formatter — delegation
   principle; one convention authors already know from remark/rehype tooling).
2. **End-of-run summary.** Grouped by file, then by kind (the producer's `source[:ruleId]`, else
   the `producer:` message-prefix convention), with counts. **Silent when there is nothing to
   say** — a clean run adds zero lines. Two contract properties the summary makes visible:
   *every message names its rule* — via `source:ruleId` or a `producer:` prefix; the bare
   `message` fallback bucket is an un-named producer and should be empty on a clean build (its
   presence is a producer to migrate, not a message class). And *every message names its page* —
   a diagnostic with **no page attribution** (bucketed under `(input)`) is categorically a defect
   (a producer emitting without a vfile path, or a build-path bug), never a legitimate documented
   survivor; the flagship's `check:docs-clean` gate rejects an anonymous bucket **un-suppressibly**
   (no allowlist entry can explain anonymity away).
3. **Carried into the rendered document (#415).** Build-time diagnostics are serialized into the
   emitted page as a `<script data-enscribe-diagnostics>` block that recapitulates each message
   to the browser console when the document is viewed — the author who ignored (or never saw)
   the terminal finds the messages *at the artifact*. Each entry carries every provenance field
   the producer supplied: `message`, `file`, `line`, `column`, `kind`, `fatal` (#412's
   as-much-provenance-as-possible principle). Console shape:
   `[enscribe] file:line:col — message [kind]` (console.error when fatal, console.info for a note, a
   message with no `fatal`, and console.warn otherwise). **Zero messages ⇒ zero bytes** (no empty script blocks). Escape-safe: every `<`
   in the JSON payload is emitted as `\u003c`, so `</script>`/`<!--` cannot occur in the block.
   A `--fragment` output carries no script (shell furniture belongs to the host page), and neither does
   the built file of a document written in HTML, which a browser shows with no JavaScript
   (`ehtml-spelling.md`, "A built file"): its messages reach the terminal and the summary. In a
   separate-pages book, every page carries the document's stream (any page is an entry point);
   a website page carries its own page-scoped stream.

**A message names its own file (#619).** A book or an article may be written over several files, and
each place in the tree says the file it stands in (`recursive-content-spec.md`, "Where a node stands").
One function (`core/message-file.js`) says which file a message is about, and every channel asks it:
the terminal, the summary, the page's record and the browser's console. A message whose place says a
file names that file, by its one name joined to the folder of the file the run was given, as the
command spelled it: for `enscribe build book/master.emd`, a warning about a place in `ch1.emd` names
`book/ch1.emd`. A website's page runs on a file of its own, given the page's file, whether the page is
read straight from its file or put together from it and the files it names. Text of the website's
main file that a page shows (written after its `<item src>`) says no file of its own yet, so a message
about it names the page's file (#974). A message whose place says no file, a place in the master's own
text, names the file the run was given. So does a message with no place, and a message about a piece the engine makes
itself (a list of notes, a contents list, a number): such a piece stands in no file, and the message
gives no line. The terminal lists each file's messages under that file's name, and the summary counts
each file on its own line, with the messages of every run about it. In the browser, a file the page was
given with no name is named by the place's one name alone (the live page of a document written over
several files prints no messages today, #973).

**A message names no issue** (ruled 2026-12-13, replies 32-13 and 32-15). An author reading a run,
a build or the browser's console does not know one; an issue number goes in a comment beside the
code that makes the message. This holds for every message the engine and the builders print,
including a website's build warnings and the live site's console warning, and for a placeholder's
words on the page. No one place refuses such a message, as check 8 of the table compiler refuses
one in a table: the messages are made in code at many places and reach the author three ways (this
seam, the website builder's warnings, the live site's console), so the test that provokes a message
holds it. A pattern over the source cannot tell a message from a stylesheet's colour or a comment
inside generated HTML. A thrown error the package makes only when its own code has drifted (a
vocabulary or a dependency changed under it) may name the issue: it is a developer's message, and a
working package never prints it.

**Live surfaces.** A live/single-file document renders client-side, so its channel-3 equivalent
is direct: the engine's public render façades (`render`, `renderAsync`, `renderInto`,
`renderIntoAsync`, `renderMasterAsync`, `renderMasterIntoAsync`) route the completed run's
messages to the browser console in the same one-line shape
(`lib/diagnostics-format.js`). The live-shell **mount/edit-loop** paths (chapter routers, the
debounced editor re-render) are deliberately not yet wired: a per-keystroke re-render would
re-print the stream on every edit, so their routing needs a dedup/refresh design — scoped out
on #402.

**The JATS export (#576, #496).** `export-jats` reads its document by the route `render` takes
(`runArticleFile` in `packages/cli/src/render-document.js`: one parse, the master's children
assembled, the document's strict mode applied, one run on one file), and that file goes to the seam.
The XML is not a page, so channels 1 and 2 apply and channel 3 does not: an XML file carries no
console recap. The exporter's own two events join the same file, worded by the command line:

| Rule | When | Once |
|------|------|------|
| `jats-export:dangling-asset` | a lone XML file names an external file it does not carry (`--package` would copy it) | per run, naming every such file |
| `jats-export:asset-not-copied` | `--package` could not copy an external file into `assets/` | per file |

The file goes to the seam after the export (for `--package`, after the copies), before the command
prints its result. The export reports what the run makes. A warning made only while a page is
written (an unknown tag, a handler error, #412) is not made by the export, which writes no page
(#615). `--quiet` silences channels 1 and 2, as for `render`, and a document's `<config quiet>`
clears the export's two events too (below). This changes what a script
reading the terminal sees: before, the two events were bare `enscribe export-jats: …` lines printed
outside the seam (`--quiet` silenced them then too); now they print in the seam's format, with their
rule, and are counted in the summary. A website has no JATS projection (`master-document.md`
§Outputs): the export refuses it in one line, exits 1 and writes nothing, and the messages of the run
that found it to be a website are not reported. A library named by a URL is fetched before the export's
run, as every command fetches it ("Every command reads a file named by a web address"; #611).
A table's `src`, a file or a URL, is read only by the page's table handler, after the run, so the
export writes no data for it (#496).

**Commands that write source (#489).** `lift`, `lower` and the importers' `--emd` output write
Enscribe source, not a page, and they report through the same seam. The command makes one file
for the run before the work; what the write has to report lands on that file as messages; the
file goes to the seam **after** the serializer has written the source — also when that write
fails — and before the source is emitted to standard output or to the `-o` file. Channels 1 and
2 apply as above. Channel 3 does not: there is no page to carry a recap. The exit code is 0, as
for every command with warnings.

`lift` and `lower` read the document through the gate's steps (`liftToCanonicalMdast`, the steps
`canonicalizeTree` states once), and what the gate reports goes on the run's file, ahead of what
the writer reports, as it does for the importers below and for `render`. So words the gate drops are
named by the commands that write the document again, which are where they are dropped for good: a
fence's first line the reader of the sign's opener cannot read (`code-block:fence-words`,
`interpreter.md`, "Fenced code: one node in three spellings"; #480).

The serializer (`packages/cli/src/serialize-canonical.js`) has two events. It hands each out as
a fact, through an optional callback on its options — the importers' `onDropped` pattern. It
builds no message, and it knows no file and no channel. The command line (`cli.js`) owns the
wording and the rule id. A listener belongs to one call: it may call the serializer again (to
write a node's children, say) without touching the write in flight, and it is gone when its
call ends, also when the call throws.

| Rule | The serializer's callback | When | In the written source | Position |
|------|------|------|------|------|
| `serializer:no-source-form` | `onNoSourceForm(node)` | the tree holds a node the serializer has no case for in the place where it stands: a type it has no case for at all, or a block where only inline content is written (a second paragraph in a section's title); or text written as it stands (code, mathematics, data, raw HTML, fenced code) that no form holds there (code with both its sigil's closer and `</inline-code>` in it; `escape-rules-spec.md`, "Writing text back", #488) | a marker stands where the node stood, `??serializer: no source form for a "<type>" node??`, or `… a "<name>" tag??` for a tag, and the node's own text is not written (always-renders: a visible marker, never a silent drop) | the node's own |
| `serializer:register-not-read` | `onRegisterNotRead({ asked, written, strictMode })` | the document's strict mode does not read the register that was asked for, so the shortest one it does read is written (`lower` on a `strict-mode=canonical` document; `lower --markdown` on `sigil` or `canonical`) | nothing is lost and nothing is flagged: the output is only longer than asked | none; the message names the file and the strict mode |

The message texts, with the event's facts filled in:

- `no source form for a "<type>" node: a marker was written in its place, and its text is not in the output` (for a tag, `a "<name>" tag`)
- `strict-mode=<mode>: this document does not read the "<asked>" register, so the output is written in the "<written>" register (a shorter form would be literal text here)`

`import --emd` and `import-jats --emd` write the canonical register through the same writer, so
`serializer:no-source-form` is reported for them too, on the file that already holds the
importer's own messages (`pandoc-import:noted`, `jats-import:dropped`). Before the writer they run the gate's steps over the
importer's tree (`notes/specs/lift-lower-round-trip.md`, "Imported trees: the read-back law"),
and what the gate reports goes on that same file, as it does when the import renders HTML. `serializer:register-not-read` cannot arise there: every
document reads the canonical register. One path stands beside the writer: the importers (the JATS importer, and the
importer of Pandoc's tree) write the content of a table cell through `inlineToCanonicalSource`,
which takes no listener, so a marker written into a cell is not reported, nor a line break
written as a space in a value of a tag inside a cell (everywhere else the gate reads a line
break in a value as a space, and says so where its messages reach the run: `escape-rules-spec.md`,
"Escapes in attributes").

Two things do not reach the seam on `lift` and `lower`. A message produced **before** the
serializer (the gate's, the list step's) is lost, because the lift path's assembly
(`liftToCanonicalMdast`) takes no file. And a document's own `<config quiet>` does not apply
(below). Both belong to the lift path's assembly and are open work there (#486). A data table's
cell that holds markup is read the same way, on every command: through the gate's steps with no
file (`parseInlineCellToMdast`), so what the gate says in it is lost too (#486).

**Quiet semantics — two "quiet" notions, two scopes, both pre-existing:**
- `<config quiet>` (per-document) clears `file.messages` **in-pipeline**
  (`enscribeQuietSuppression`), so all three channels are naturally silent for that document —
  the document opts out entirely, artifact included. It is applied at the tail of each phase that
  makes messages: the transforms', the compiler's, and the JATS export's, which adds its own two
  events after the run (#576). It does not reach `lift` or `lower`: it is applied after config
  discovery, and the lift path runs neither. `--quiet` governs those two commands.
- `--quiet` (per-invocation) silences the **terminal** channels (1 + 2) only. The artifact keeps
  its record (channel 3): #415's point is that the terminal can be ignored — the artifact
  travels with its provenance. For a command that writes source there is no channel 3, and
  `--quiet` changes nothing but the terminal: standard output and the `-o` file hold the same
  bytes with and without it, the marker included.

## Mode: Live

**Axis choices:** content = `.emd`, fetched at runtime; engine at read time = yes (in browser);
assets = sibling / CDN / inlined (the asset-delivery axis); capability = view or view+edit; server =
required (the shell fetches over HTTP).

A minimal HTML **shell** — an `index.html` whose body is only a mount point (plus a one-line
`<noscript>` no-JavaScript notice) — loads the engine and, at runtime,
**fetches** the master `.emd` and its children, composes them in the browser, and mounts the result.
One shell drives either kind of document: the runtime dispatch reads `<meta type>` and routes an
article, a book, or a website through the same path (the shell is type-agnostic; the dispatch is the
mounter's job). A live *website* is the multi-page case — the shell fetches the master, follows the
nav for page fetches, and composes exactly as the static build does (`website.md`,
`render-parity.md`); a live *document* is the single-master case. **Same mode, same shell; "website"
is the multi-page profile of Live, not a separate mode.**

**A live page opens at the place its address names**, as a built page does. The browser looks for that
place when the page loads, before the live page has put the document in. So once a live article stands,
it goes there itself, at once, or to its top where the address names nothing on it, by the one function
the live routers use when they show a page or a chapter (`goToAddress`; `website.md`, "The routing
invariant", point 4; #734). It does not wait for the editor of a page opened to be edited: the reader may
be reading by the time it has come. A page being edited keeps the place until it comes into sight, as the
control does for every page.

**The server requirement is intrinsic.** Live fetches its content (and, unless inlined, its assets)
over HTTP relative to the shell's location. It therefore needs to be *served*, not opened from
`file://`. Removing the server requirement is not an option on Live — it is the boundary that
defines the single-file mode below.

**Asset delivery on Live (the cross-cutting axis, here concretely):**
- *Siblings* — the deployed default: the engine bundle + CSS copied flat alongside the shell, the
  shell's asset base pointing at them. Self-standing folder, no CDN dependency for the chrome.
  *Page SOURCES are deployed master-relative* (#331): for a multi-page website each page lives in its
  OWN directory — the page master at `<src>/index.emd`, a book page's `<chapter src>` children BESIDE it
  at `<src>/<child>` — so two books with same-named chapters (e.g. each a `frameables.emd`) do not collide
  last-wins in a flat namespace and serve the wrong book's content. The runtime fetches the master at
  `<src>/index.emd` and resolves children with the one `new URL(child, masterUrl)` rule (no fetch fork).
  Co-located ASSETS — `<fig src>` figure images, data files, local `<a href>` targets — are deployed the
  SAME way (#352): **per-folder under the page's own `<src>/`**, mirroring the static dir-per-page tree and
  the source layout, NOT flattened to the shell root. At render the live SPA resolves a page's page-relative
  content references (`<img src>`, `<a href>`, …) against the page's own source dir — a runtime DOM pass
  (`resolveWebsitePageAssets`) scoped to the content region only, so nav / chrome / engine / CSS (and a
  document `<base>`, which would re-target the `?page=` nav and break middle-click / open-in-new-tab) are
  untouched. This does NOT break parity: the website contract compares the display number + scheme-normalized
  owner, *never the raw href* (raw hrefs already differ by design between the `.html`-path and `?page=`-route
  schemes; `render-parity.md` "The website path"). And because each page's assets live under its own `<src>/`
  and resolve page-relative, two pages' same-named DISTINCT assets stay distinct — the old last-wins collision
  is resolved (a deploy move + a page-relative resolve, not the deferred `@id`-store follow-up).
- *CDN* — the same shell with asset hrefs pointing at a CDN instead of siblings (smaller folder,
  network dependency). Display assets (fonts, KaTeX) are already CDN by default; the engine/CSS are too
  under **`--assets cdn`** (#363), which points the emitter's `assets` at the pinned jsDelivr package.
- *Inlined* — engine + CSS (and fonts + KaTeX + the editor) embedded in the shell, built under
  **`--assets inlined`** (#364/#365): a served folder with no network dependency for its chrome. The
  hover previews' library is inside too (§"Asset delivery"). Note
  that inlining *assets* does not by itself make the document single-file, because the **content** is
  still fetched (a live folder still serves its `.emd` content over HTTP); embedded-*content* is what
  crosses into single-file.

**Capability on Live:** a page opens in View, or in the state the reader is in; `?edit` (or `data-enscribe-edit` on the mount) opens it
editing (§"One control: View, Edit, Side by side"). An edit is in memory only (no save).

**Invariants.**
- The shell body carries no *content* — just the mount point and a one-line `<noscript>` fallback
  (#396, the no-JavaScript degrade so a scripting-disabled load is an explanation, not a blank page);
  all content arrives at runtime by fetch/mount. The static modes embed already-rendered HTML in their
  body and so need no such notice.
- The CHROME (engine bundle, sibling/CDN CSS) resolves **relative to the shell's location**
  (`document.baseURI` / a relative asset base), so the folder is portable to any served sub-path — e.g.
  served at `/live/` it resolves `/live/…`. A page's own CONTENT references, by contrast, resolve relative
  to that page's source dir `<src>/` (#352, `resolveWebsitePageAssets`) — the shell-relative default would
  send `<img src=elephant.jpg>` to the shell root where the per-folder asset no longer sits. Routing is
  query-string (`?page=`), which is path-agnostic. (This portability is what lets the live folder be a
  sub-path demo of a static site.)
- A live render is equivalent to the static render of the same source on display number and
  scheme-normalized owner (the parity contract; `render-parity.md`).
- **Every read asks the server.** The live page reads the document's files with
  `fetch(url, { cache: 'no-cache' })`: the browser keeps its copy but asks the server whether it has
  changed (an unchanged file costs a 304 with no body), so an ordinary reload shows a file edited since
  the last load. A server that says when a file changed but not how long to keep it (Python's
  `http.server`) otherwise lets the browser reuse its copy unasked for a while, and the reload shows the
  old text. A picture is loaded by the browser itself, not by these reads, so a replaced picture can
  still need a hard reload.
- **The live folder holds what the page reads.** `build --live` copies the document's files into the
  folder, each to its one name (§What travels with a document), so the served page finds every file it
  reads, shows or links to.

## Mode: Single-file  *(built: a document and the files it names, carried; editable when the document is one file)*

**Axis choices:** content = `.emd`, **embedded** in the HTML; engine at read time = yes (in
browser); assets = inlined **or** CDN (never siblings — it is one file); capability = view+edit;
server = **none** (`file://` works).

A **single HTML file** that is both viewer and editor for the document it carries, with the files the
document reads and shows carried inside it (§What travels with a document).
You hand the file to someone; they open it (even from disk, no server); it renders, and the control
(§"One control: View, Edit, Side by side") gives them the editor over the embedded source. The defining difference from
Live is **embedded content + no server**: where the Live shell *fetches* the master and children,
the single-file artifact *carries* them inside itself, and the engine reads them from there rather
than over the network.

**What this mode reuses (so it is an increment, not a new system).** The edit/preview view, the
runtime dispatch, and the engine-as-one-bundle already exist and are mode-independent. The
single-file mode does **not** invent an editor or a renderer; it changes *content delivery* (embed
instead of fetch) and forecloses the server.

**What is built (the single-document core).**
- **Content embedding + read-from-embedded.** `enscribe build … --single-file` emits ONE `.html` that
  carries the document's `.emd` in an inert `<template id="enscribe-source">` (HTML-escaped, so it
  round-trips exactly via `.content.textContent`). At mount, the engine reads that embedded source via
  **`mountLiveDocument`** — the read-from-provided-source entry that runs the same `<meta type>`
  dispatch + edit switch as the served `mountLiveShell`, only WITHOUT fetching the master. The
  source-provider seam: `mountLiveShell` fetches then delegates to `mountLiveDocument`; the single-file
  shell reads its `<template>` and calls `mountLiveDocument` directly, with the carried files as its
  reader (`files`), so every file the page reads comes from the page and none is fetched.
- **The files it names, carried.** The page carries the document's source exactly as written and,
  beside it, each file the document reads or shows — a section, chapter or included file, a library, a
  table's data, a picture — by its one name, in one JSON block (`<script type="application/json"
  id="enscribe-files">`; each file's bytes in base64 with a MIME type from its extension; every `<`
  written `\u003c`, as in the diagnostics recap). The list is the build's record of what its render read
  and what the rendered page shows (§What travels with a document); `buildSingleFile` renders the document
  once to make it, twice when the document names a file on the web, which the command fetches between the two. At mount the live page's reader reads the carried files instead of fetching, and a
  carried picture is shown from its bytes by the content's display pass — the website's page-asset pass
  (`resolveWebsitePageAssets`, #352) with the carried files as its base: a content `src` that names a
  carried file gets a `data:` URL. The produced HTML is the same as the served page's; only the shown
  picture's address differs. Nothing is written into the source: the editor shows the author's file as it
  is, and Save keeps it so. A file the document only **links to** is not carried (a linked PDF could weigh
  many megabytes in every Save); the run names it, and the link works where that file sits beside the
  page. Embedded assets (`<fig #id fmt>base64</fig>`) and `<dataset>`s travel inside the source, as ever;
  an `@id`, `data:` or URL `src` names no file, except a web address whose text the command fetched, which is
  carried under that address ("What a page carries").
- **A page of a website, as one file (#824).** A website's build can make a one-file copy of one of its pages, from the
  same source as the page and each time the site is built, so the two cannot drift apart: `enscribe build <site.emd>
  --site-url <address> --one-file <slug>` writes it beside the page, named after it (`<slug>.html`). The build command
  says where the site is published (`--site-url`: the folder its home page stands in), and every address the build
  writes uses it, the shared picture of the pages' link previews too; without it a copy cannot be made, and the
  pages name no shared picture (`website.md`, "Page head metadata": no default address, #727). The copy carries what the site holds of the page: the site's references (each page's place and each
  target's, as the editor on a built page reads them) and its look (its theme, its light or dark). A downloaded copy has
  no site around it, so in it a link written by a page's name (`<a design>`) and a reference to another page lead to
  that page on the published site, and a link to a file beside the page leads to that file there; the run names no
  such file. Everything else is as in any one-file page, and the run says what it wrote in the same words. The docs
  site makes one for its "Try It!" page, which links to it with `<a … +download>`: a link with `+download` asks the
  browser to save the file, not to open it. (A bare `download` first in a link is where it leads, the page of that
  name.) In the copy itself that link leads to the published copy, which a browser opens rather than saves: a file
  opened from the disk may not ask another place for a download.
- **Editable when the document is one file (the principled line).** Edit needs a single source of
  truth, and the editor edits one file: the page is editable IFF the master names no other document
  file (the structural gate `hasMasterSrcEntries`, #426) and is not a website. Then it wires the editor
  and honors `?edit`. A master with section, chapter or included files is carried whole and renders
  whole, **read-only**, and the run says so; a website's pages are not carried (below).
- **Save — the self-saving document (#351).** A single-file document's edits are no longer preview-only.
  **Save** serializes the edited source back into the vessel by REUSING its exact structure: the pristine
  file HTML (snapshotted at mount, before the render / editor mutate the DOM) with ONLY the `<template
  id="enscribe-source">` content swapped for the edited source (`serializeSavedFile`). So the saved file is
  the original vessel with a new embedded source — its asset-delivery mode is preserved by construction
  (inlined stays inlined, CDN stays CDN) and it self-renders when reopened; no re-build, no re-render. It
  writes via the **File System Access API** (Chromium/Edge — the reader picks the file, the one they opened
  or another; its handle is kept for the session, so later saves go to it without asking) with a **download
  fallback** everywhere else (Firefox/Safari — a fresh copy of the page); feature-detected, never
  hard-failing. Save is offered ONLY for the single-file vessel — a served/live document stays preview-only
  (there is no file to write back into) — and only when the page is editable. Save suggests the page's own
  file name (the last part of its address), so the reader replaces the file they opened; the document's
  title is the fallback when the page has no file name. The write path (`writeSavedFile`) lives beside
  `serializeSavedFile` in `master-document/save-single-file.js`; the vessel structure is unchanged (no
  `emitSingleFileShell` edit — the pristine HTML is snapshotted at runtime).
- **The status beside Save says what happened (#708).** It compares the editor's text with the text last
  written: they differ, `unsaved`; they are the same, where that text is. After a save through the
  browser's file picker, `saved`, and the sentence behind it names the file the reader chose. After a download,
  `saved in the downloaded file`, and the sentence behind it says that loading this page again shows the old text,
  since that comes from the page's own file. (The page hands the file to the browser
  and is not told whether the reader then stopped the download, so it says the same in that case.) A
  download of a page with no edits holds the page's own text, so nothing is called old. The words never say
  that the change is in this page's own file, because the page cannot know it: the reader may have chosen
  another file. An edit made while a save is being written is not in what was written, so it stays
  `unsaved`. The words are one table (`SAVE_STATUS`, `master-document/live-edit-view.js`).
- **An unsaved change is not lost without a question (#708).** While the status says `unsaved`, the page
  asks before it is left, with the browser's own question (`beforeunload`; its words are the browser's, it
  asks only after the reader has typed or clicked in the page, and a phone's browser may not ask at all).
  One rule covers every way out — a reload, closing the tab, following a link — because it is held
  where the status is set (`wireSave`, `interpreter/browser.js`) and not at any of them. View is not a
  way out: it leaves nothing. A cancelled save leaves the text unsaved, so the page still asks. **Only a
  surface with Save asks:** on the others nothing can be saved (`Changed here only`), and a question on every exit
  there would have no better answer to offer.
- **Assets from the web.** The chrome + display assets (engine, CSS, KaTeX, fonts, CodeMirror) load
  by URL — the file is small (shell + content), no engine inlined. The default source is the
  engine's **own version** of its npm package on jsDelivr, pinned in the address: an **immutable
  version** (not the moving `@main` git ref the initial stopgap used). A test holds the pin to the
  version in the engine's `package.json`, so the version a page is built with and the engine it loads
  are one. The address answers once that version is published; a page built with a version not yet
  published opens blank. The npm tarball is not flat, so the four chrome assets are referenced at their
  real per-package paths (engine + the bundled editor in `dist/`, the stylesheets under `src/`). A
  self-host or alternate tag is
  the emitter's `assetBase` / `assets` override. (NB: `raw.githubusercontent.com` serves `text/plain`
  + `nosniff`, which browsers refuse to execute — hence jsDelivr.)

**What is still unbuilt (the widenings, recorded as axes, not gaps in the core).**
- **Site-in-a-file** — a WEBSITE in one file. A book or a multi-file article is carried whole (its
  section, chapter and included files are among the files it reads) and renders read-only; a website's
  pages are not carried, so the build says the page holds one document, not a site, and names the
  pages it does not hold.

**Relationship to zero-build-in-place (#288), corrected.** A shell that renders a *directory of source
in place* (no copy, no build — GitHub issue #288) shares THIS mode's read-from-provided-source seam:
instead of carrying the `.emd` embedded, the shell reads sibling `.emd` files. But the shared seam does
**not** make #288 fall out free, and specifically **not over `file://`**: a `file://` page cannot
`fetch()` sibling files (browsers block `file://` XHR/fetch), so in-place reading of siblings needs an
HTTP server — exactly the server #288 wants to avoid. Over **HTTP**, in-place is near-free (point the
provider at sibling URLs instead of the embedded `<template>`); over `file://` it would need the
children carried too, which the single file now does. **Status:** single-file is **built**, with the
files a document names carried and inlined-offline assets (`--assets inlined`); a website in one file is
unbuilt; #288 over HTTP is near-free on the seam, #288 over `file://` is not.

**Invariants (target, for when it is built).**
- The file opens and renders with **no server and no sibling files** (the `file://` test) when
  assets are inlined; with only a network dependency when assets are CDN.
- The embedded content is the single source the file renders *and* the source the editor edits — a
  reader's edits act on the carried source, with no external file.
- The rendered output is equivalent to the static/live render of the same source (the parity
  contract extends to this mode).

---

## What travels with a document

A document is its source file and the files it names: its section, chapter and included files (read
by assembly, `master-document.md` §The files assembly reads), its libraries and its tables' data (read
by the engine), its pictures (shown by its page), and the files it links to. Every surface that moves a
document somewhere moves them by one list, made by the reading itself — never by a list of tags.

**The list.** The engine reads a library or a table's data through one reader
(`interpreter/lib/named-files.js`), which keeps a record of each name it is asked for and what it got:
the file's text, the reason it could not be read, or — in a browser — that the file has not been fetched
yet (`file.data` `enscribeFilesRead`). Assembly's reads go into the same record. Both are read in the
global pass (`runSync`): a table's data is read there, not first when the table is compiled — one named
through the data store (`@id`) by its file's name, one inside a minipage by the box's run, which shares
the record — so the record is whole before any part of the document is compiled. The files the page **shows** are the
relative `src`s of the rendered page; the files it **links to** are its relative `href`s. A URL, a
`data:` address, an `@id`, an in-page `#anchor` and a `?query` route name no file; a `src=` written
inside a code example is never read, so it is never on the list. Each name is in the one spelling of
`master-document.md` §Path resolution. A name is read relative to the document's folder; one that
starts with `/` is read as written, from the computer's root. A file outside the document's folder (a
name from the root, or one that climbs above the folder) is read where it is: a one-file page carries
it by its name, but a live folder cannot hold it without writing outside itself, so it does not, and
the run says so (whether a live page can reach such a file is #625's question).

**Where each goes.**

| Surface | Files read | Files shown | Files linked to |
|---|---|---|---|
| A live folder (`build --live`) | copied, each to its name | copied | copied |
| A one-file page (`build --single-file`) | carried inside the page | carried | not carried; the run names each |
| A page built into another folder (`render -o`, `build -o`) | baked into the page | copied beside it | not copied; the run names each |
| A website | each page's own folder, as `website.md` and §Mode: Live state | | |

**A picture in PDF** (#907; ruled 2026-12-23, replies 69 and 70). A browser does not show a PDF as a picture in a page, as
it shows an SVG or a PNG (the browser the tests use shows a broken picture: measured, design-real-paper-faults-3). So a picture whose file is
a PDF (`<fig src=contour.pdf>`: a name, its `#…` or `?…` tail left out, ending `.pdf` in any case, that the list below
reads as a file) is shown from an SVG made of the PDF's first page, named for it: `contour.pdf.svg`. It cannot clash with
an author's own `contour.svg`, and its name says which file it was made from. A file of that name beside the PDF is that
SVG, the build's own, made again at each build; a copy of a folder leaves it out (`pageDirAssets`). The rule has one place:
the figure's handler names the SVG in the page (`<img src="contour.pdf.svg">`) and the PDF beside it
(`data-enscribe-pdf="contour.pdf"`), and the list of the files the page shows reads both (`pageFileNames`, its `pdfs`), so
every surface knows which names are made, and none rewrites the page. The document keeps naming the PDF, and so does every
export: LaTeX's `\includegraphics{contour.pdf}` is the author's own picture, which LaTeX reads.
- **Where a page is built**, the build makes the SVG where it places the files the page shows, each row of the table above,
  in place of copying the PDF: beside a page built into another folder, in a live folder, in each website page's folder; a
  one-file page carries it. The PDF is the file each surface's checks read: one that is not there, or outside the
  document's folder (or the site's), is said as any file the page shows is, and no SVG is made of it. A website's page
  takes its own folder whole, as it always has, so a PDF beside it travels too; a live website's page has the SVG of each
  PDF its own list shows. A build writes only into its own output (condition 1 of reply 70): a page built in the
  document's own folder has its SVG made beside it, which is that build's output. Poppler's `pdftocairo` makes it
  (`-svg`, the first page, to standard output), and the build writes it as it writes any file, so a write that fails stops
  the build as a copy's does. A page written to standard output, or as a fragment, takes no files with it: the run says
  once that it has no SVG of its pictures in PDF, naming each, and says to write the page to a file.
- **What the run says, once in a run** (a website's pages and its one-file copies with it), each PDF by its path from the
  build's own folder: a PDF of several pages, that the page shows its first (condition 2); a PDF that `pdftocairo` cannot
  read, with the reason Poppler gives last, the build going on (the PDF is the author's file); and with no `pdftocairo`,
  that it is not found, each picture named, and where it comes from (condition 3; "The run says what happened"). Where no
  SVG is made, the page shows the picture's words in its place, as a browser shows a picture it cannot load.
- **A live page whose SVG no build has made** (a picture added in the editor since the build, or a build that ran without
  `pdftocairo`): the engine in the browser cannot make one, and a build writes into its own output only. Where the live
  page cannot load the SVG, it puts the mark of a picture that is not shown in its place (`markUnbuiltPdfPictures`,
  `interpreter/browser.js`): the picture's words, then `A picture in PDF: the page shows it once a build has made its SVG,
  with Poppler's pdftocairo.`, in a box the stylesheet draws (`<span class="picture-not-shown">`), its words also its label
  for a screen reader. The mark says it where the picture is, not the status beside the editor's buttons, which says where
  the reader's change is and is written again at each edit. A live folder and a one-file page hold the SVGs their build
  made, so their pages show those.

**The run says what happened**, in plain words: the files it copied or carried, by name, and once each,
every file the document names that is not there (the page shows it missing: a flagged box for a file
read, an empty picture for a file shown), every file it links to that is not there, and every file it
left out. It does not call a page self-contained.

**The live page reads what it is missing.** In a browser the reader holds only the files fetched so far.
The live page assembles (fetching what assembly asks for), runs the global pass, fetches each file the
record says it asked for and did not have, and runs again, until nothing is missing; then it compiles, a
book's chapters as the reader opens them. Only the last run's messages are said. So a chapter's own
library or table loads live as it does built. A one-file page is the same live page with another reader:
the carried files. A file named by a URL is read the same way, on every surface that can fetch.

**Every command reads a file named by a web address (#944).** A library's `src` or a citation style's file can be a web
address. Every command that reads a document reads it the way the live page does: the command line's one function
(`readFetching`, `packages/cli/src/cli.js`) runs the command's read step, fetches each web address the run's record says
it missed, once each, with Node's `fetch`, and runs the read step again with the fetched text given
(`enscribeLoadedSources`). A read step writes nothing; the command writes what the last run made. A document that names no web address
is read once, as before. Design: `design-build-fetch-1.md`, accepted in reply 27 to session 41.

- **Which commands.** `render`; `build` of an article and of a book, on one page or cut into pages, of a document
  written in HTML, and of a website (#761); `export`; and `export-jats`, with `--package` too. A website's read
  step is the whole site's build: every page's run is given the texts fetched for the site, each address fetched
  once for all its pages, and the build's messages are held until its last read, which the command then says.
  `lift` and `lower` write the document's source, which needs no file's text.
- **What a page carries.** A one-file page (`build --single-file`, and each of a website's `--one-file` copies)
  carries each fetched text inside it, in its block of carried files, under the address the document names: its
  reader reads a name from that block first (§Mode: Single-file), so the page shows the text with no network. An
  editable website publishes the text with each page's other files, from the run's record. Not yet: a live folder,
  whose page fetches the address itself when it is opened (where the server allows it), and `import` and
  `import-jats`, whose page fetches nothing yet (import and export are on hold, 2026-12-23).
- **The run says it reached out.** For each address it fetched, the run says so once, as a note, not a warning:
  "fetched from the web: https://…" (`read:fetched`, a message with no `fatal`). So an author can see that a build
  used the network. It is a note on every channel: the terminal prints it as `info`, and the page's own list shows
  it with `console.info` (channel 3). It follows the document's `<config quiet>`, as the run's other messages do.
  A website's build says it once for the whole site, on the first file whose run read the address and does not
  keep quiet: a page's, or the site's main file's. So that page's own list shows it too. Each run the site's build
  makes is given the fetched texts, the run that reads the site's menu included. A one-file page's build, which says
  none of its run's other messages (the page shows them when it is opened), says this note, and each address it
  could not fetch, in the reader's words: the page does not carry that file, and fetches it when it is opened.
- **With no network,** or an address that answers with an error, the file is said in the reader's words, once ("the
  file could not be read: fetch failed"), the page is written without it, and the command ends with exit 0, as a
  warning does. A library's citations show as missing, and a style falls back to the default. Pandoc stops instead
  (exit 61, with no output); Enscribe writes the page and says what is missing.

## Cross-cutting axis: Asset delivery

Independent of mode: where the **engine bundle and CSS** (the chrome plumbing) come from. Display
assets (fonts, KaTeX) are a separate, already-CDN concern routed through a single head-asset source;
this axis is the *chrome* assets. **Inlined takes in the display assets too**, because it means
everything is inside: fonts and KaTeX go into the shell's head, and the library of the hover previews
(Popper, Tippy) comes out of the render, as it does in the pages `enscribe render` and `enscribe import`
write (`hoverPreviewMode: 'inline'`, `interpreter.md` §10.2). The one exception is a diagram's library
(Mermaid, abcjs), which still loads from the web; with no network it costs that diagram, with a mark that
says so, and nothing else on the page. **The build's line says the exception where it applies (#715):** a
document with a diagram "needs no network, except to draw its diagrams"; one without "needs no network".
The build knows it from the one render that lists the files a document names (§"What travels with a
document"), by the marker every diagram carries in the page (`collectDslNames`), not from the source. It
renders none of a website's pages, so for a website it says "except to draw a diagram if a page has one".

| Value | Who admits it | Shape |
|---|---|---|
| **Siblings** | Static, Live | assets copied flat next to the HTML; href = a relative asset base |
| **CDN** | Live, Single-file | href = a CDN URL; smallest artifact; network dependency |
| **Inlined** | Live, Single-file | engine + CSS embedded in the HTML; largest artifact; offline-complete, but for a diagram's library |

The axis is selected through **one seam** — the shell's asset-href resolution (`resolveShellAssets`
in `emit-shell.js`) — so a new asset profile is a different value at that seam, never a different
shell or a different engine. This is why asset delivery is an axis and not a mode: it changes href
strings, not the artifact's contract.

**All three are wired (verified against code).** The `enscribe build --assets <siblings|cdn|inlined>`
option (#363) selects the value, honored by `--live` and `--single-file`. **Siblings** (the deployed
default for `--live`) copies the four chrome assets flat next to the shell and emits it with
`assetBase: './'` (`buildLiveFolder`). **CDN** (the default for `--single-file`) references the pinned
jsDelivr package (`SINGLE_FILE_ASSETS`) and copies no chrome. **Inlined** *embeds* the engine + CSS
content — a classic `<script>` (IIFE) / `<style>` — rather than referencing it: a different shell shape
the emitter now emits (`emitLiveShell` / `emitSingleFileShell` `inline` bytes path, #364), with the
bundled editor inlined too (carried in an escaped `<template>`, blob-imported lazily; #365). (This is
the *chrome* assets; the *display* assets — fonts, KaTeX — are CDN by default via `HEAD_ASSET_LINKS`
and inlined via its single-source counterpart `getInlineDisplayHead` under `--assets inlined`.)

## Cross-cutting axis: Capability

Independent of mode: **view** or **view + edit**. It requires an engine at read time, so:

| Mode | View | Edit |
|---|---|---|
| Static | yes | **no** (no engine at read time — principled, see §Static) |
| Live | yes | yes |
| Single-file | yes | yes (the mode's defining use is viewer+editor) |

Edit being available on a mode is a function of "is there an engine at read time," which is exactly
the static-vs-live boundary — so the capability axis is not free-floating; it is gated by the same
discriminator that separates Static from the others.

### One control: View, Edit, Side by side

A page that can be edited has one control, the same on every surface (#718): a row of buttons in the
chrome's corner, **View**, **Edit**, **Side by side**, the one in force filled in. The words are one table
(`MODES`, `master-document/live-edit-view.js`).

| State | What it shows |
|---|---|
| View | the page alone, as reading shows it. After a change, the page with the change in it |
| Edit | the source alone |
| Side by side | the source, and the page beside it |

- **Going from one to another loads nothing again.** A page opens in View as it opens for a reader, with no
  editor fetched. The first press of Edit or Side by side fetches the editor, once, and puts the page's own
  content, as it stands, beside the source. In a book the chapter's text moves, and the lists at its sides do
  not. From then on a press only changes what is shown. So no press can lose a change. If the
  editor cannot be fetched, the page stays in View and says so. (One thing is loaded again, at that first
  press: a page that the document embeds in a frame, such as a video. A browser does so when it is moved.)
- **The page stays where the reader sees it.** Going between View and Side by side, the paragraph at the top of
  the window stays there. Edit shows no page; after it, the page comes back where it was, or at the section whose
  link was followed meanwhile, or at the top of another page or chapter opened meanwhile (`website.md`, "The
  routing invariant", point 4).
- **View after a change is the reading render of the changed source**: the same numbers, references, links,
  arrows and lists at the sides, and the same included files. While the source stands alone nothing is
  rendered; the page is when it comes into sight. (One exception: on a live website with a light or dark
  default, a page that sets its own `theme-variant` is shown in it from the first press on, so its author sees what
  they set. Reading shows the site's. A built page changes only when a reader picks one in the gear.)
- **In Edit the page is out of sight, yet laid out as in View (#777).** What is drawn into it after it is written
  measures itself as it is drawn: a diagram does, and it may still be drawing when Edit is pressed, or be drawn while
  the source stands alone (a chapter reached by a link in Edit, a page opened in Edit). So in Edit the page takes no
  room, shows nothing and can be reached by nothing, but it has the sizes it has in View, and what is drawn there is
  drawn as in sight.
- **In the source, the editor colours each part by what it is (#815)**: a tag's brackets, its name or sign, its settings,
  its words, Markdown's own marks, a comment, an error. Which parts there are, and how each looks, is
  `source-constructs.md`; the look is the theme's, one stylesheet for the editor and for the docs' code boxes. In the
  first theme a grey stands behind each tag, its brackets are darker than the text, its signs, name, settings and bar
  are one colour, and Markdown's marks are that colour too, inside a tag or not. Code has no look of its own in the
  source, and no background: it is a tag's words, or Markdown's, like any other (the background of #776 is gone).
- **The editor's own parts take the page's colours too (#775)**: the strip with the line numbers, the current line,
  the selection and the other copies of the selected words, the cursor, the outline of the editor in use, the list of
  completions, and the search panel with its matches. CodeMirror's own colours for them are made for a light page,
  and none of them is used. Each part takes the page's colours (`--enscribe-*`) in `enscribe-shell.css`, as the
  editor's border and font do, so on a dark page each is dark with it, and nothing tells the editor which the page is.
  - The strip and the search panel stand on the page's second background (`--enscribe-bg-subtle`), the strip with the
    page's border. The list of completions stands on the page's background, with the page's stronger border
    (`--enscribe-border-strong`). The words of each are in the page's text colours: the line numbers in the second
    text colour (`--enscribe-text-secondary`), the current line's number in the text colour. The chosen completion is
    in the link colour.
  - The search panel's field and buttons have an edge in the muted text colour (`--enscribe-text-muted`), so that each
    can be seen on the panel; a pressed button is in the page's border colour.
  - The current line and every highlight are tints made from the page's colours (`color-mix`). The current line's
    tint is made from the text colour, and lets the grey behind a tag show through it. The selection is a tint of the
    link colour, and of the text colour while the editor is not in use. The other copies of the selected words and
    the search's matches are lighter tints of the link colour. The match the search is at is the selection, with an
    outline in the link colour. The cursor is in the text colour, and the outline of the editor in use in the second
    text colour.
  - Every part's words can be read on it, and no part stands out from the page as a light strip on a dark page. On a
    light page the editor looks much as before. The current line, its number and the highlights take these tints in
    place of CodeMirror's blue, purple, yellow and green, and the search panel's buttons are flat.
- **The colours come from the parse.** When the editor opens, and after each pause in every state, the page runs the
  reading stage (`pipeline.md`, "Stages 1 and 2: the reading") on the text of the file being edited, and gives the
  editor the parts it finds (`sourceConstructs`). It reads that text and nothing else: no other file, nothing fetched.
  In a book or on a website, that is the chapter's or the page's own file.
  - The text is the one the editor holds, so the parts' places are places in it. The editor keeps its own line
    endings (one character each), whatever the file's are, so a file whose lines end in CR LF is placed right.
  - It is read in the strict mode the page reads it in: the file's own, or the page's `strictMode` option, or, for a
    book's chapter, the book's main file's, as assembly reads every chapter (`resolveAssemblyStrict`).
  - It is read as part of the kind of document the page reads it in: the file's own (`<meta type>`), or, for a book's
    chapter, a book. So a tag is known, or not, as the page's run knows it: `<chapter>` is a book's part in a book, and
    a tag Enscribe does not know in an article (#875).
  - The colours have a pause of their own. The page, drawn after the same pause in Side by side or View, is drawn as
    before, so there the file's text is read twice after a pause: once for the page, once for the colours. A switch of
    mode within the pause draws the page at once, and the colours still come at the pause's end.
- **Between two pauses the colours move with the text.** What was typed since the last pause takes no colour of its own
  until the next.
- **A tag left open is coloured as the page reads it** (`recursive-content-spec.md`, "Error recovery"): its opening is
  an error, and what follows is read as the page reads it, so it never takes the colour of a tag's words, and nothing
  below it changes colour while the author writes the tag to its end.
- **An example of Enscribe inside a code box** marked `enscribe` (or `emd`) is coloured as Enscribe, as the page
  will show it (`source-constructs.md`, "Enscribe's source on a page"); a box with no word, or another language's,
  stays in the text colour, as code.
- **The help that closes a tag** (`<b>` typed: `</b>` goes after the cursor) closes one only where its `<` starts a
  word: at the start of the text or a line, after a space, or after another tag's `>`. So `` `<b> ``, a tag written
  about in code before the code's closing backtick is typed, and `(<b>` do not close (Ariel, 21 December). It does not
  close one in words that are not Enscribe's writing: code, mathematics, a tag's data rows (`<csv>` and `<table csv>`
  alike) or another language (a diagram), by the parts of the last pause. In code typed since that pause, it may, where
  the `<` starts a word.
- **A book's chapters share one book.** A change in one shows in every other: its numbers, its references and its
  names in the lists. A chapter keeps its address while the book is
  edited, also when its title is changed. Each chapter shows the file it is written in: one written inside another
  chapter's file shows that file.
- **A page has an editor or it has none.** With one it has the control, an article and a book's chapter alike
  (#722). A page with no source of its own in hand (a book's cover, a chapter whose file is missing or
  that is written in the book's main file, a page written inside the website's main file, a page that is not there)
  has none.
- **Two columns need a wide screen** (60rem). On a narrower one there is no Side by side, and a reader who was in
  it sees Edit. On a page with no top bar the control stands over the page's corner, so the page begins below it.
- **In Side by side the page is laid out as on a narrow screen**, since its column is narrow: a contents list
  stands above or below the text, not at its side, and margin notes stand in the list at the end.
  A book's chapter is laid out by the same rule as an article with a contents list: the same edges, the same
  longest line.
- **In Side by side a book's lists step aside**, the list of its chapters and the list of the chapter's sections:
  the chapter stands between them, and two halves do not fit there. View and Edit show them again, where they were.
  The links to the previous and to the next chapter stay, at the chapter's end, on every screen.
- **Printing prints the page**, with every change in it, without the control, and the same from every state: two
  columns are for a screen.
- **The state is the reader's, one for the whole site (#765).** A reader who is editing and follows a link is
  still editing on the next page; one in View reads on. Following a link, loading the page again, going back and
  going forward change the page, not the state. A page with no editor is shown as it is, and the state waits for
  the next page; so it does when a page's editor cannot be had. (Not on a built site opened from a folder on the
  disk: there no page can be edited, and the reader stays in View.) The browser tab keeps the state once the
  reader is out of View, under the site's address (the folder the site stands in), so two sites at one host do
  not share it, and closing the tab forgets it. Where a browser keeps nothing, a live page holds the state while
  it is open, and a built page opens in View. (One exception, in Firefox: a page it has kept for the way back
  goes on seeing the tab's storage as it was when the reader left, so it is shown as it was left. The next page
  is in the state last picked.)
- **The address** has `edit` in it while the page is not in View, so a link to it opens the editor for whoever
  follows it, and puts a reader who was in View in that state. (Not a link inside a live site: there a link
  names the page and the chapter, and the state stays.) Where a browser refuses to change the address, the
  control works without it.
- **`?edit`, `data-enscribe-edit` and `build --edit` open the page in Side by side** where it fits, else in Edit,
  until the reader has picked one of the two: the browser remembers that choice, per host. It is the reader's,
  and it is never written into the document. The last two are the author's word: they hold for a reader who has picked
  nothing on this site yet.
- **While the editor is on its way** the status says `Opening…`, and the button of the state to come is filled in.
- **Save and the status stand beside the buttons** from the first time the editor opens, in every state. Only a
  one-file page has Save (above). Elsewhere the status is empty until the source differs from the page's own, and
  then says `Changed here only`: the change is in this browser tab, and loading the page again brings the
  published page back.
- **A change stays when the reader goes to another page and comes back (#469).** A live page holds every change in its
  memory, an article's and a book's alike, until it is loaded again; a built page, §"An editor on a built page". A
  page that is shown with a change in it says so, in every state.
- **The status never promises what the browser refused.** A browser may store nothing for a site, or have no room left.
  A built page knows it from the first change on, and then says `Changed here, until you leave`. Its sentence begins
  "This browser could not keep the change.", which is true in both cases, and says no more than is known (#469, reply
  14).
- **Every status has a sentence that explains it**, behind the ⓘ beside it: the same small note the gear's settings have,
  opened by touch, by click or by key, and closed by Escape or a press elsewhere.

### The settings panel's two tiers (the same discriminator, applied to settings)

The chrome settings gear (#398/#430) carries two tiers, split by **whether the setting travels with the
document** — and the split lands on the very view-vs-edit boundary above:

- **Reader tier** (text size, line spacing, text width, light/dark) — the **viewer's**, local to the
  browser (`localStorage`, per-origin), applied as CSS-var overrides on the document root, **never
  written to the document**. The reader's own choice wins over the document's, also while editing. Present on **every** surface the gear appears on: static, live, single-file,
  read or edit.
- **Document tier** (theme, default variant — later, other `<config>` settings) — the **document's**.
  It is not a separate store: it **rewrites the editable document's `<config>` block in the source
  buffer** (visible in the source pane), and the render follows from the changed source. It is therefore
  present **only where an editable single-document source with a `<config>` is in the editor** — a live
  or single-file **article**, and an **article page of a website**, live or built. It is absent
  from every page whose editor is not open (static bakes the theme at build; a read-only live document has no
  source to act on) and from a **book** in edit mode: a book's live loop edits its `<chapter src>` files,
  while the theme lives in the **master** `<config>`, which is in no editor buffer — so a book stays
  reader-tier-only (editing a book's theme is a master-`<config>` affordance, not the per-chapter surface;
  #434). The document tier is thus gated by the same "is there an editable `<config>` at hand"
  discriminator the edit capability itself is — an application of the view-vs-edit boundary, not a new one.

---

## Status summary

- **Static** — built (canonical/default site delivery; single static documents likewise).
- **Live** — built (shell + fetch + runtime dispatch; `?edit` editor; sibling assets the deployed
  default). All three chrome asset-delivery profiles are now **wired and author-selectable** via
  `enscribe build --assets <siblings|cdn|inlined>` (#363): **siblings** (default), **cdn** (pinned
  jsDelivr), and **inlined** (engine + CSS + display + editor embedded → a no-network served folder;
  #364/#365). See §"Asset delivery". (Display assets — fonts/KaTeX — are CDN by default, separately.)
- **Single-file** — **built.** `build --single-file` carries the `.emd` exactly as written in a
  `<template>` and the files it reads and shows beside it (§What travels with a document), and mounts
  it via `mountLiveDocument` with the carried files as its reader; editable iff the document is one
  file (no `<… src>` entry, `hasMasterSrcEntries`), else read-only, and the run says so; chrome +
  display assets load from the web (the **pinned npm package**, the engine's own version, on
  jsDelivr — *not* `raw.githubusercontent.com`, which serves `text/plain`+`nosniff` and won't execute)
  under the **`--assets cdn`** default; **`--assets inlined`** (#364/#365) instead embeds the engine +
  CSS + fonts + KaTeX + the hover previews' library + the bundled editor so the file opens from `file://`
  with **no network at all** (external-DSL diagram libs still load from the CDN). **Still unbuilt:** a website in one file.

This document is the single home for the *delivery-mode model*; whether each mode is built is a
STATUS/ROADMAP question, tracked there. The spec relocates and unifies a model previously implicit
across the shell, the live folder build, and the website spec; it does not extend the render itself.
