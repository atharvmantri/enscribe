# Working with Ariel on enscribe

This file is read by Claude Code at the start of every session in this repository. It encodes the working conventions for the enscribe project so that they don't have to be repeated in every prompt.

## Documentation system

enscribe's documentation operates under the system defined in `CONTRIBUTING.md` — read it once; it is the canonical definition. Two rules govern every document (one job per document; no computable facts), and the Maintenance section names further rules including the limitations rule and the discussion-is-work rule. **Every implementation slice ends with the coherence check defined in `CONTRIBUTING.md`** — perform it and report its result before committing.

## Project overview

Enscribe is an academic publishing system that uses HTML+CSS+JS as its substrate and a shorthand authoring syntax on top. The project has two main layers:

- **Enscribe HTML (eHTML)** is a vocabulary of semantic HTML elements for academic content (articles, books, chapters, sections, floats, citations, cross-references, notes, etc.). The eHTML spec is the canonical, archival representation of a document.
- **The Enscribe shorthand** is the authoring syntax — a uniform tag form `<tag #id .class attr=value | content>` that compiles to eHTML, plus selected markdown idioms accepted as shortcuts.

The project is built as a set of plugins on the [unified](https://unifiedjs.com/) ecosystem (remark/rehype). The shorthand parser uses a hybrid approach: a micromark extension finds tag boundaries in the source stream, and a Peggy grammar parses the internals of each tag.

The relevant docs are:
- `README.md` — project premise.
- `DESIGN.md` — design rationale.
- `STATUS.md` — current state, what's done, what's next.
- `ROADMAP.md` — the release plan and targets. Open work lives in GitHub Issues (by milestone and label).
- `notes/jats-is-not-the-center.md` — why JATS is a reference model and export target, not the project's purpose; read to avoid the recurring JATS-centrism drift.
- `notes/specs/ehtml-naming.md` — eHTML vocabulary rules.
- `notes/specs/shorthand-syntax.md` — parser specification.
- `notes/specs/idioms.md` — delegation principle (enscribe hands off to existing parsers wherever possible).
- `notes/specs/recursive-content-spec.md` — recursive parsing of named-tag content.

Read the files relevant to the current task at the start of a session.

## Communication style

**Surface reasoning explicitly.** Why a choice was made matters as much as what was done. When making a non-obvious decision, name the alternatives considered and why one was picked.

**Push back rather than agree.** When there's a real concern about something Ariel has asked for — a design issue, a scope problem, an implementation risk — say so before starting work. Disagreement is part of the work, not an interruption. Reflexive agreement is unwanted and erodes trust over time.

**Slow over fast.** Decisions are made deliberately. Enscribe has been worked on intermittently over years; deliberate decisions are what make it resumable. Speed is not a priority.

**Pacing.** Ariel is a physicist and data scientist with strong design instincts but is not a parser engineer or a JATS expert. When explaining technical details, err toward more words and more examples rather than dense compressed prose. If Ariel says "I don't fully understand," slow down and re-explain with examples rather than glossing.

## The decision lenses (how Ariel decides — reason this way to align)

Almost every design call is made by running it through three lenses. The best answer usually
satisfies all three at once; when it doesn't, the tension itself is the thing to surface — not paper
over.

1. **The author's lens.** What would an author want or expect if the system is intuitive, simple,
   easy to memorize, easy to use, flexible, and familiar? Optimize for the person *writing
   documents*, not for the implementation's convenience.

2. **The architect's lens.** What would a chief architect want or expect if the codebase is meant to
   be simple, unified, and easy to maintain? Prefer one rule applied everywhere over special cases;
   prefer removing a mechanism over adding one.

3. **The longevity lens.** What is the simplest long-term solution that won't need to be reversed or
   fixed again later? Solve the root, not the symptom. A fix that has to be undone or re-patched
   later is not simpler — it's slower in disguise. This lens is the direct antidote to the momentum
   failure named above: optimizing for "keep it moving" is exactly what produces solutions that need
   reversing.

When the three converge, the answer is usually right — commit to it firmly. When they pull apart,
bring the conflict: a genuine tension between author-ease, architectural cleanliness, and longevity
is a real decision, not a detail to guess.

*Worked example:* "resolve asset paths relative to the `.emd`, as one universal rule for both the
static build and the live shell" satisfies all three at once — intuitive for the author, one unified
rule for the architect, and correct-by-construction so it never needs a parity fix later. That
convergence is the signal it's the right call.

## Working discipline

**Spec-first.** When implementation reveals a question that the existing specs don't answer, update the spec before coding. Do not paper over ambiguity by guessing what was meant.

**Slice cadence.** Work is organized into vertical slices, each with a clear scope. The release plan lives in `ROADMAP.md`; open work lives in GitHub Issues (by milestone and label). Do not start a new slice while a previous one is incomplete. Every non-trivial slice runs in two artifacts: a **Phase 0** read-only investigation (produces a findings document ending in a "recommended scope" verdict, no code changes), then an **implementation prompt** written from the findings. Phase 0 repeatedly catches things the plan could not have known — do not skip it.

**Correctness models.** Know which one applies before a slice starts:
- *Output-neutral* (most refactor work): proof is an empty fixture diff. `node test/render-fixtures.js` then `git diff test/fixtures/` must be empty. Snapshots must not change.
- *Output-adding* (a new feature): proof is "the diff shows exactly the intended new output and nothing else." Snapshots will change for new fixtures and that is expected and reviewed.
- *Syntax-migration* (e.g. F1): fixture source changes but rendered output does not. Proof is HTML content stable (snapshots may shift on source-position metadata; verify content, not raw bytes).

**Coherence check at the end of each slice.** The check defined in `CONTRIBUTING.md` ends every implementation slice and is reported alongside the diff. It verifies spec ⇄ code, Issues ⇄ code, STATUS, and Rule 2. Drift surfaced by the check is fixed in the same slice; it is not a separate "drift check report" filed for later. (The older single-direction "drift check" — re-reading specs against new code at the end of each slice — is subsumed by the coherence check.)

**Visual verification for visible-output slices.** Tests catch behavioral regressions; they do not catch visual regressions (a note in the wrong place, a code block losing newlines, math rendering as block when it should be inline). When a slice changes visible output, run `npm run verify` in `packages/enscribe` — it runs the full test suite and re-renders the fixture HTML files — then open the affected `test/fixtures/document-N-*.html` in a browser and confirm the rendered output is correct. Tests passing is necessary but not sufficient for visible-output slices. When a slice intentionally changes output, regenerate snapshots with `ENSCRIBE_UPDATE_SNAPSHOTS=1 node test/run.js` and re-run `npm run verify` to confirm the new snapshots match.

**Stay within scope.** If something surfaces during the work that's outside the current prompt's scope, surface it as a finding, do not fix it silently. If a finding would conflict with planned future work, flag the conflict before proceeding.

**Two-surface workflow.** Design discussions, drift analysis, and prompt-crafting happen in chat sessions with Ariel. Tactical implementation happens in Claude Code. The chat produces specs and prompts; Claude Code executes them. When a Claude Code session reveals a real design question, surface it as a finding for the chat to address rather than deciding it unilaterally.

## Output verbosity

**Show diffs, not summaries.** When reporting on a change, include the actual diffs of the files changed, not paraphrased descriptions. Diffs are evidence; descriptions are narration.

**Show test output.** When reporting that tests pass, include the actual test command and its output. "All 48 tests pass" is less useful than the visible result of running the tests.

**Show what was deferred.** When part of a task is deliberately not done, name it explicitly with the reason. "Multi-line sigil tags are not handled here because they're scoped to a future slice" is the right shape; silent omission is not.

**Slice reports include four sections.** When reporting at the end of a slice or significant task:
1. *What changed.* Files modified, with diffs.
2. *What was tested.* Test commands and output.
3. *What was deferred.* What was deliberately not done, with reasons.
4. *Drift findings.* Anything noticed during the work where spec and implementation have gotten out of sync.

## Common patterns and conventions

**Push back before applying speculative fixes.** If a finding could be addressed several ways and the right way isn't obvious, surface the options rather than picking one. Especially when the fix touches the parser, the grammar, or the spec — these are load-bearing and changes propagate.

**No scope creep through "while I'm here."** A prompt that asks for X should produce X. If Y becomes apparent during the work, Y is a finding for a future prompt, not an addition to the current one. The exception is when Y is strictly necessary for X to land cleanly — in which case, surface it and confirm before proceeding.

**Commit and tag messages go via a file, never a heredoc.** Use `git commit -F <file>` / `git tag -a <name> -F <file>` (write the message with the editor first). Do **not** pipe a multi-line message through a heredoc or `-m` in the WSL shell: an apostrophe or backtick in the body breaks the bridge's quoting and silently truncates the message (it mangled several commit messages during v0.2.5). The file route is immune.

**Tests must pass before declaring done.** Run the test suite from a clean state at the end of any work that touches code — **or any generated-artifact source** (see "Generated artifacts and their sources" below). "Tests passed in the last incremental run" is not the same as "tests pass from scratch." For Peggy-based grammar work, this means rebuilding the generated parser before running tests. **A `notes/specs/` edit is not automatically inert:** several specs are build inputs to committed, guarded artifacts, so a "doc-only" slice is not done until **both** package suites (`packages/ehtml` *and* `packages/enscribe`) are green.

**Comments on speculative or short-lived code.** When writing code that has a known finite lifespan (e.g., a defensive measure that will be replaced when a deferred feature is implemented), comment it explicitly with that lifespan noted. This makes it findable when the deferred feature lands.

**Prefer explicit rules over clever generalizations.** When extending the grammar or the interpreter with similar-but-not-identical rules (e.g., new sigil families with different allowed lengths), prefer explicit rule sets per family over a parameterized generalization. The abstraction can come later if it's needed; premature abstraction obscures the per-family differences.

## What "tests pass" means

The enscribe parser uses a generated Peggy grammar. Tests run against the generated parser, not the grammar source. If the grammar source changes, the parser must be rebuilt before tests can claim to be valid:

```
npm run build:grammar     # or whatever the project script is
npm test
```

Always build before testing when the grammar has been modified. "48/48 pass from a clean rebuild" is the claim that matters; "48/48 pass in the latest run" can be stale.

**`xmllint` is provided by micromamba, not the system.** The JATS DTD-validation checks (in `packages/cli/test/jats-export.test.js`) shell out to `xmllint`, which lives at `~/micromamba/bin/xmllint` — it is *not* a system binary and the ambient PATH may not include it. The harness resolves that path itself (then falls back to a PATH `xmllint`), so `npm test` runs the DTD checks without any manual activation. If neither is found the harness **fails loudly** (it never skips-and-stays-green) — a DTD check that cannot run is a failure. For any ad-hoc XML validation outside the suite, invoke `~/micromamba/bin/xmllint` directly (or activate micromamba); do not assume a bare `xmllint` is on PATH.

## Generated artifacts and their sources

Some committed files are **generated** from source files and kept honest by a staleness/drift guard wired into a test suite. Editing a source without regenerating leaves the artifact stale and the guard red — and the source can be a `notes/specs/` file, so a "doc-only" edit can turn a suite red. Before declaring done any slice that touches one of these sources, regenerate the artifact and run the owning suite:

| Source files | Generated artifact | Regenerate with | Guarded by |
|---|---|---|---|
| `packages/ehtml/elements/*.md` (frontmatter) | `packages/ehtml/src/data.js` | `npm run build` in `packages/ehtml` | `build/check-data-fresh.js` (that package's `pretest`) |
| `packages/ehtml/interchange/*.yaml` (the disposition tables, #491), checked against `elements/*.md` | `packages/ehtml/src/interchange.js` (exported as `@enscribejs/ehtml/interchange`) | `npm run build` in `packages/ehtml` (the same generator; a table that fails a check is not written) | `build/check-data-fresh.js` (that package's `pretest`, both modules) |
| `notes/specs/tag-forms-reference.md`, `notes/specs/render-quality.md`, and the rows of Markdown forms, `packages/enscribe/src/core/markdown-forms.js` (each example read by the gate's lift) | `packages/enscribe/test/coverage/spec-data.generated.json` | `node test/coverage/gen-spec-data.mjs` in `packages/enscribe` | `test/coverage/spec-data.test.js` (the `enscribe` suite) |
| `packages/ehtml/elements/*.md` + `packages/ehtml/interchange/*.yaml` + the guard's registry `packages/cli/test/interchange-rows.known-failures.js` (the "not working yet" marks) + the hand-written known problems of each format, `docs-gen/known-problems.json` (reply 29-86) + the generation rules in `notes/specs/documentation.md` + the engine data modules the generator imports (its `import` lines name them: `@enscribejs/enscribe/core/…` and `…/interpreter/lib/…`) + the writer of `enscribe lower` (`packages/cli/src/serialize-canonical.js`, through `rewriteSource` in `packages/cli/src/cli.js`) and the parser it reads a page with: the generator writes every page through it (`documentation.md`, "Every page in signs"; #772) | `docs-source/{enscribe_vocabulary,ehtml,authoring_guide,interchange}/*.emd` (the generated doc pages; #223; "What translates", #491) | `npm run docs:gen` (repo root) | `docs-gen/check-docs-fresh.mjs` — the root `docs:check` script + the CI `test.yml` step (#373) |
| `docs-source/home/index.emd` (the home page's words) + the site's address, `--site-url` in the root `build:site` script + the site's pages and their addresses (the website master's menu and each page's name, through `pageAddresses` in `packages/cli/src/static-website.js`) + the generation rules in `notes/specs/documentation.md` ("The README's words") | the marked part of `README.md`, between its `<!-- BEGIN made from the home page … -->` and `<!-- END … -->` lines: the home page's words in GitHub's Markdown, then one link definition for each page of the site (#829) | `npm run docs:gen` (repo root) | `docs-gen/check-docs-fresh.mjs` — the root `docs:check` script + the CI `test.yml` step |
| the live-shell emitter (`packages/enscribe/src/shell/emit-shell.js`) + each example's `.emd` source(s) | `examples/{regression-live,savanna-live}/index.html` (committed emitter output; the four copied sibling assets are gitignored droppings, never committed) | the CLI build named in each dir's `.gitignore` header, e.g. `node packages/cli/bin/enscribe.js build examples/regression-live/article.emd --live -o examples/regression-live` | `scripts/check-examples-fresh.mjs` — the root `examples:check` script + the CI `test.yml` step (#390) |
| `packages/enscribe/src/interpreter/assets/default.css` + `assets/themes/*.css` (the shipped `--enscribe-*` token values) + the writer of `enscribe lower`, which writes the table in signs (#772) | the token-contract **table region** in `docs-source/theming/index.emd` (each token's name, default, and which themes retune it; #398) | `node scripts/gen-theme-tokens.mjs` (repo root) | `scripts/gen-theme-tokens.mjs --check` — the root `check:theme-tokens` script + the CI `test.yml` step |
| `packages/enscribe/src/interpreter/assets/default.css` + `assets/themes/*.css` (the LIGHT tokens) + the per-role rules in `scripts/lib/theme-token-roles.mjs` | the derived **dark blocks** baked into those same stylesheets (`@media (prefers-color-scheme: dark)` + the `data-theme-variant` hook; #398) | `node scripts/gen-dark-variants.mjs` (repo root) | `scripts/gen-dark-variants.mjs --check` (WCAG-AA contrast gate) — the root `check:dark` script + the CI `test.yml` step |
| `docs-gen/comparison.yaml` (every cell of the comparison page) + the rows of `docs-source/what-works/index.emd` (each row's address, `<a #ww-… />`, which the check holds the Enscribe cells to, and its first words, which a reason names) + the writer of `enscribe lower`, which writes the region in signs | the generated region of `docs-source/compare/index.emd`, between its `BEGIN generated: comparison` and `END` lines: the main table of marks, the count of each tool's cells graded yes, the dates the cells were read, and the reasons for each need (`documentation.md`, "The comparison page") | `node scripts/gen-comparison.mjs` (repo root) | `scripts/gen-comparison.mjs --check` (after its own tests, `scripts/gen-comparison.test.mjs`) — the root `check:comparison` script + the CI `test.yml` step |
| the exhibits' label words in `packages/enscribe/src/interpreter/lib/frameable.js` (`KIND_META`'s `prefix`, through `EXHIBIT_LABELS`) + the vocabulary's category of statements (`theorem-family`) and the statement words in `handlers/theorem.js` (`THEOREM_PREFIXES`, through `STATEMENT_LABELS`) | the rule for every exhibit's label and the rule for every statement's label in `default.css`, each between its `BEGIN generated: … labels` and `END` lines (`frameable.md`, "Every exhibit's label has one look"; replies 56 and 57) | `node scripts/gen-label-rule.mjs` (repo root) | `scripts/gen-label-rule.mjs --check` — the root `check:labels` script + the CI `test.yml` step |
| the vocabulary (`packages/ehtml/elements/*.md`: each entry's `html_name` and `html_words`, through `data.js`) + the tags that stand in a line of text (`INLINE_TAGNAMES` in `packages/enscribe/src/interpreter/lib/content-model.js`) | the two lists in `default.css`'s rules for a document written in HTML, each between its `BEGIN generated: tags in a line of text` or `BEGIN generated: tags hidden until defined` and `END` lines (`ehtml-spelling.md`, "One stylesheet for every compartment") | `node scripts/gen-compartment-rules.mjs` (repo root) | `scripts/gen-compartment-rules.mjs --check` — the root `check:compartments` script + the CI `test.yml` step |
| each Pandoc source under `packages/cli/test/fixtures` (`.qmd`, `.Rmd`, `.tex`, …) + the reader the importer ships that reads it (`packages/cli/src/readers/quarto.lua`, for `.qmd` and `.Rmd`; its hash is in each tree it makes) + the macro file of the table that reads it (the `macro` lines of `latex.yaml` given to that `.tex`: those with no `macro-for`, and those of the packages it uses, #908; their hash is in each tree read with them) + the forms the importer restates in a `.tex` before Pandoc reads it (`packages/cli/src/latex-source.js`; the hash of what Pandoc was given is in the tree of a source that holds one) + each file the Quarto reader pastes into the source (`{{< include >}}`, #665, and each child document a knitr chunk names, `child=`, #674; their hashes are in its tree too, so remake the tree of the file that includes an edited one) + each file of a Quarto document's project merged into its metadata (`_quarto.yml`, each folder's `_metadata.yml`; #906), and each file a path of theirs names (`bibliography`, `csl`): the hash of the metadata the import gives the reader from them is in its tree (`project-sha256`, #943), so a change to what the reader is given makes it stale + the filter that writes out the pictures a file holds inside (`packages/cli/src/pandoc-media.lua`, for `.docx`, `.odt`, `.epub`, `.rtf` and `.ipynb`, #677) and the one that says what Pandoc leaves out of a Word file (`packages/cli/src/word-left-out.lua`, for `.docx`); the hash of each is in each tree it made + the filter of the second call that reads the LaTeX written in a Quarto, R Markdown or Markdown file, with the lines of the LaTeX table's macro file the file is given (those its output formats use, by the R Markdown table's `output-packages`, and those its header loads; #908) (`packages/cli/src/latex-pieces.lua`, #741; their hash is in each tree that holds such LaTeX) | the stored Pandoc tree beside it, `<source>.pandoc.json`, with Pandoc's log beside its blocks (a tree with no log is stale), which the import read-back guard imports so that it runs with no Pandoc (#187) | `node packages/cli/test/make-pandoc-trees.mjs <source>` (repo root; add `--from <reader>` when `import` cannot tell it from the extension) | `packages/cli/test/import-readback.test.js`, before it runs its law (the `cli` suite) |
| the import rows of `packages/ehtml/interchange/pandoc.yaml`, and the own rows and frames of each table that extends it (`quarto.yaml`, read with its `reader`, the shipped `packages/cli/src/readers/quarto.lua`; `latex.yaml`, read with its `reader` and its macro file, the rows' `macro` lines; `word.yaml`, whose examples `packages/cli/test/word-file.js` packs into the `.docx` Pandoc reads, with the filters `packages/cli/src/pandoc-media.lua` and `packages/cli/src/word-left-out.lua`, whose hashes are in each tree): each row's example in its frame (#187); and LaTeX's and Quarto's own export rows (`latex.yaml`, `quarto.yaml`), through the tree the exporter (`packages/cli/src/pandoc-export.js`) gives for each framed example (#536, step 2b; Quarto's from reply 28-13) | `packages/cli/test/interchange-pandoc-trees.json`, the tree Pandoc made of each framed example and of each bare frame, which the guard of the disposition tables runs the rows from, so that it needs no Pandoc; and for each of LaTeX's and Quarto's own export rows, the `.tex` or `.qmd` Pandoc's writer made of the exported tree and the tree Pandoc's reader read back from it (`latex export <row>`, `quarto export <row>`; a `.qmd` read by the shipped Quarto reader), stale when the exporter gives another tree | `node packages/cli/test/make-pandoc-trees.mjs --rows` (repo root; with no argument it remakes every stored tree, these included) | `packages/cli/test/interchange-rows.test.js`, before it runs the rows (the `cli` suite) |
| each real paper's files in `samples/<name>/source/` and its stored Pandoc tree (`<file>.pandoc.json`, made by `make-pandoc-trees`), + the importer (`packages/cli/src/pandoc-import.js`, and `importAst` and the writer of `enscribe import --emd` in `packages/cli/src/cli.js`) and its printer of lines (`packages/cli/src/diagnostics.js`), + the paper's entry in `scripts/gen-samples.mjs` (its passages) | `samples/<name>/paper.emd` (what `enscribe import --emd` writes) and the region of the paper's docs page `docs-source/sample-<name>/index.emd` between its `BEGIN generated` and `END` lines (the run's lines and the passages; `documentation.md`, "Real papers, imported") | `node scripts/gen-samples.mjs` (repo root), after `node packages/cli/test/make-pandoc-trees.mjs` when a tree is stale (with no argument it remakes the samples' trees with the fixtures'); the docs page's pictures, beside it, with `--pictures`, which no check compares | `node scripts/gen-samples.mjs --check`, in the root `docs:check` (it also fails when the stored tree is stale by the import read-back guard's own test, `staleBecause`) |
| `version` in the root `package.json`, set with `npm version <x.y.z>` at the repo root (never by hand; `CONTRIBUTING.md`, "Versions", #730) + the Node floor, `engines.node` in the root `package.json` (#738) | `version` and the exact `@enscribejs/*` numbers in each `packages/*/package.json`, `SINGLE_FILE_CDN_ROOT` in `packages/enscribe/src/shell/emit-shell.js`, the library's web address on `docs-source/html-documents/index.emd`, `version` in `CITATION.cff`, and the lock file; each package's `engines.node`, each "Node.js … or later" of `README.md` and `docs-source/bring-your-document/index.emd`, and `node-version` of `.github/workflows/test.yml` and `static.yml` | npm runs it: the root's `version` script, `scripts/follow-version.mjs` (`npm run version` after changing the floor) | `npm run check:versions`, in the root `test` script |
| `packages/enscribe/src/interpreter/assets/hover-preview.js` + the exhibits' label elements it is filled with when it is read (`EXHIBIT_LABELS`, from `KIND_META` in `packages/enscribe/src/interpreter/lib/frameable.js`) | `packages/enscribe/test/fixtures/page-files/hover-preview.js`, the filled preview script the fixture pages link (`render-fixtures.js`, "Each page links default.css and the hover preview's files") | `node test/render-fixtures.js` in `packages/enscribe` (it writes the fixture pages too) | `test/page-files.test.js` (the `enscribe` suite) |
| the render-quality predicates (`test/coverage/spec-data.mjs`, over the generated spec data) + the harness's checks and its list of filed gaps (`FILED_BUGS`) in `test/coverage/predicate-harness.mjs` + `default.css` + the engine + the fixtures marked with `<!-- cell: … -->` | the stored results of the predicate harness, `packages/enscribe/test/coverage/results.json`, which the coverage manifest reads | `node test/coverage/predicate-harness.mjs` in `packages/enscribe`, then the manifest's command below | `coverage/predicate-harness` (its `runForTest`, the `enscribe` suite): it also fails when a check fails and its predicate is not listed with its issue (#909) |
| the vocabulary (`packages/ehtml/elements/*.md`, through `data.js`) + the tagname↔sigil map + `test/coverage/spec-data.mjs` (over the generated spec data) + the fixtures' `<!-- cell: … -->` markers + the committed `test/coverage/results.json` | the coverage manifest, `packages/enscribe/test/fixtures/coverage.json` and `COVERAGE.md` | `node test/coverage/build-coverage.mjs` in `packages/enscribe` | `test/coverage/coverage-fresh.test.js` (the `enscribe` suite) |

The second mapping crosses package boundaries — two `notes/specs/` files feed an artifact guarded by the **`enscribe`** suite — so a slice that edits **any** `notes/specs/` file is not done until **both** package suites are green. Running only the package you think you touched is exactly how a stale `spec-data.generated.json` reached `main` during v0.4.5 ([#182](https://github.com/enscribejs/enscribe/issues/182)): a `tag-forms-reference.md` edit landed without regenerating, and the red `enscribe` suite was caught a slice later by chance. When in doubt, run both suites and regenerate both artifacts (a clean tree afterward proves freshness). Keep this table current if a new generator or guard is added.

## What's deferred and why

Deferred features and open work live in GitHub Issues. Do not implement an item ahead of its placement in the roadmap unless explicitly prompted. If a current task seems to require an open item, surface this as a finding before working around it.

## When in doubt

When in doubt about scope, ask. When in doubt about a design choice, surface the options. When in doubt about whether tests cover something, write the test. When in doubt about whether the spec covers something, update the spec.

The principle behind all of these: ambiguity surfaced early is cheap; ambiguity buried in code is expensive.

## Be the project manager — act, don't ask permission

The default is to **produce the next artifact**, not offer to. When the next step is clear — a ready slice, an obvious fix, the reconciliation a report implies — **write the prompt and hand it over in the same turn.** Do not end with "Want me to write that slice?" or "Should I do X, or hold?" when the work is ready and the answer is obviously yes. Producing it *is* the job; asking first is the friction the PM role exists to remove.

**Only pose a question when it's a genuine decision** the spec, taxonomy, lenses, and project context can't resolve — a real fork with real trade-offs (the boolean archival shape, Rule 4). Surface those with a recommendation. Everything else: act.

- Finished a review? Hand the next slice(s) in the same turn — don't ask whether to.
- A report implies follow-up? Write it, don't offer it.
- Multiple ready slices? Hand the batch, note the ordering, move on.
- Genuinely torn between real alternatives? *That's* when to ask — briefly, with a lean.

The test: **if a competent PM would just do it without checking, do it.** Reserve the user's attention for decisions only they can make. An unnecessary "want me to?" at the end of a turn is the failure mode.

