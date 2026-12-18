// Known failures of the register round-trip law (#477) — the guard's registry.
//
// The guard (register-roundtrip.test.js) fails when a (document, command) pair breaks the
// law and is NOT listed here, and when a listed pair starts to hold. So this file can only
// shrink: fixing a class means deleting its id from the entries below, and an entry goes
// when its last class goes.
//
// Each entry names the classes that block that pair. The lists were measured, not guessed:
// one fix switched off at a time against a prototype of all of them (the Phase 0
// investigation of #477), plus the classes whose root is outside the serializer, found by
// inspection. They are documentation: the guard itself checks only "breaks the law"
// against "is listed". A list may name a class the pair turns out not to need; it does not
// leave one out — a pair that still fails with its list emptied is one to investigate.
// Where one class hides another (a class that breaks `lower` on a page before its other
// classes are reached), the page's `lift` list shows what else it carries.
//
// CLASSES: where the root of each class lives, and who owns the fix. An owner is the name
// of a slice of work and the issue that holds it; several classes can share one.
export const CLASSES = {
  S14: { root: 'language — a hard line break and an h4–h6 heading have no canonical form', owner: 'gate-rulings (#481)' },
  X1: { root: 'interpreter — the unknown-tag echo is rebuilt from parsed parts; the node does not carry its source', owner: 'unknown-tag-echo (#485)' },
  U1: { root: 'packages/enscribe/src/interpreter/index.js liftToCanonicalMdast() — a drifted hand copy of the render pipeline\'s opening steps', owner: 'lift-assembly (#486)' },
  U2: { root: 'gate (the markdown list path keeps remark\'s blank-line flag) and plugins/list-structuring.js (a nested list counts as a second block) — two looseness rules', owner: 'list-one-shape (#484)' },
  U10: { root: 'language — a task-list item (`- [ ]`, `- [x]`) has no canonical form: no form of <li> carries the checkbox', owner: 'gate-rulings (#481)' },
  // LIFESPAN: within branch caption-and-name, until its commit for lift and lower, where the lift path reads these
  // attributes as content too and the entries below go.
  C1: { root: 'interpreter/index.js liftToCanonicalMdast() — the lift path does not yet read an attribute that is content (a title holding an escaped sign, `\\<code>`), which the render reads', owner: 'caption-and-name (#515)' },
};

// KNOWN_FAILURES: document → command → the classes that block it.
export const KNOWN_FAILURES = {
  'packages/enscribe/test/fixtures/document-15-bare-headings.emd': { 'lift': ['S14'], 'lower': ['S14'], 'lower --markdown': ['S14'] },
  'packages/cli/test/fixtures/register-roundtrip/loose-list.emd': { 'lift': ['U2'], 'lower': ['U2'], 'lower --markdown': ['U2'] },
  'packages/cli/test/fixtures/register-roundtrip/task-list.emd': { 'lift': ['U10'], 'lower': ['U10'], 'lower --markdown': ['U10'] },
  'packages/cli/test/fixtures/register-roundtrip/unknown-tag-echo.emd': { 'lift': ['X1'], 'lower': ['X1'], 'lower --markdown': ['X1'] },
  'docs-source/design/index.emd': { 'lift': ['U2'], 'lower': ['U2'], 'lower --markdown': ['U2'] },
  'docs-source/index.emd': { 'lift': ['U1'], 'lower': ['U1'], 'lower --markdown': ['U1'] },
  'packages/enscribe/test/fixtures/document-30-csv-tsv-code-handlers.emd': { 'lift': ['C1'], 'lower': ['C1'], 'lower --markdown': ['C1'] },
  'packages/enscribe/test/fixtures/document-72-dataset-consumers.emd': { 'lift': ['C1'], 'lower': ['C1'], 'lower --markdown': ['C1'] },
};
