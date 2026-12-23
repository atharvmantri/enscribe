# Release audits

The release audit runs at the close of every `.x.0` milestone. **When it runs, what it
produces, and how findings are routed** are defined in `CONTRIBUTING.md` ("The release
audit") and are not restated here. This document specifies the audit *itself* — the five
reconciliations and how to run each.

One rule from `CONTRIBUTING.md`'s Maintenance section bears directly on running these
passes: before filing any finding that originates in an earlier note, observation, or
slice, **re-verify it against the current code** — "a prior observation is a lead, not a
fact." An earlier note establishes only that something was once true.

Run the five in this order, then the check of §6. Code is ground truth, so the code-facing audits come first and
the doc audits then reconcile against already-accurate specs; the render-parity gate is a
final behavioral confirmation that the two render paths still agree.

## 1 · Code review — fit, dead code, duplication

Three lenses; each finding is the observation, the fix lands in a `.x.5` slice.

- **Architectural fit (primary).** Does each addition sit on the system's grain, or beside
  it? Smells to hunt: a one-off helper or module that does almost what an existing mechanism
  does (a parallel path for one concept); a special-case branch for an input the general
  mechanism could handle if adjusted; logic placed at a stage chosen for convenience — e.g.
  to keep tests quiet — rather than where the concept belongs; a suite that passes without
  covering the shipped behavior. The question is not "does it work" but "should the big
  picture have been adjusted to absorb this case natively?" A working one-off that signals a
  missed generalization is a finding — file the refactor toward the general mechanism, not a
  note that the one-off is fine.
- **Dead code.** Unreferenced exports, functions, branches; stale comments.
- **Duplication.** Copy-paste logic that wants one home.

A behavior-changing fix or a project-sized restructure is itself a finding (its own Issue),
never folded into the audit.

The deep, architectural-fit form of this code review — its readers, lenses, and output
discipline — is specified in `code-review.md`.

## 2 · Specs ⇄ code

Every subsystem spec must describe what the code actually does — emitted HTML and JATS, the
eHTML vocabulary, the accepted idioms, the error-node shapes. This is the milestone-level
backstop to the per-slice coherence check: it catches **cross-slice drift** and specs that
several slices touched without any single slice owning the reconciliation.

A finding is any spec that no longer matches the code. The standard is rebuild-from-spec:
with the code deleted, the spec must still describe what the subsystem does.

## 3 · Internal docs — DESIGN.md, ROADMAP.md, STATUS.md

- **DESIGN.md** — recorded decisions match what shipped. Any design decision still stranded
  in an Issue body migrates into `DESIGN.md` (or the relevant subsystem spec) so the
  rationale has a durable home.
- **ROADMAP.md** — current: the release sequence and current position reflect reality.
- **STATUS.md** — accurate: nothing over-claimed, nothing shipped-but-unlisted.
- **Rule 2** throughout — no computable facts written into any of them.

## 4 · Documentation site

Every shipped feature is documented; every documented feature still exists (no pages for
retired behavior); examples render and match current output.

The comparison page is read again where it is old: `node scripts/gen-comparison.mjs --stale --links` lists each
cell read more than 90 days ago and each source that no longer loads, and someone reads each one again in
the tool's own documentation (`notes/specs/documentation.md`, "The comparison page").

## 5 · Render parity

Live (in-browser) and static (CLI) rendering must still produce byte-identical output on
matched options — the invariant in `notes/specs/render-parity.md`. The standing parity test
(#193) enforces it continuously; this pass confirms that gate is green **and** that its
corpus still covers the render surface: any entry point, shared pipeline stage, or
content-loader (`<table src>` / `<library src>` / multi-file `<section src>` children) added
or changed during the milestone must be exercised by a both-ways fixture. A render-path
change shipped without extending the parity corpus is a finding.

The packaging differences deliberately scoped out of byte-parity — default resource
link-vs-inline, DSL runtime-vs-baked — are **not** findings; they are content-equivalent by
design. A finding is a divergence on *matched* options.

## 6 · The files a page loads from the web

A document written in HTML loads Enscribe's library from npm's web address, at the version
(`notes/specs/ehtml-spelling.md`, "Loading the library"): `dist/default.css` and
`dist/enscribe-elements.js`, which loads `dist/enscribe.browser.global.js` beside it. Before the
release is published:

- `npm pack` in `packages/enscribe` (its `prepare` builds `dist/`) lists the three files under `dist/`.
- The docs page "Writing in HTML" gives the two lines at the release's version (`npm version` writes it;
  `check:versions` holds it).

**Integrity hashes.** The two lines carry none yet. A hash typed onto the page by hand would go stale at the
next `npm version`, which rewrites the version and not the hash, and a browser then refuses both files. So
when hashes come, the place that writes the version writes them too: `follow-version.mjs` makes each from the
file it names (`dist/default.css` is `src/interpreter/assets/default.css`, `dist/enscribe-elements.js` is
`src/elements/enscribe-elements.js`, as they stand at the release), and `check:versions` checks them. The small
file loads the engine with no hash of its own; covering the engine means writing its hash into the small
file's copy in `dist/` at the build. Whether to do either is Ariel's decision.
