// Tests for the generated `src/data.js` data module — the run-time
// vocabulary that ships from this package.
//
// Relocated from `enscribe/interpreter/test/schema/load-vocabulary.test.js`
// in Slice 4 of the @enscribejs/enscribe/core extraction arc, where the runtime
// `loadVocabulary` loader was replaced by a build-time generator
// (`build/generate-data-module.js`) emitting this module. The structural
// invariants the old test checked are reframed against `VOCABULARY` and
// `VOCABULARY_ERRORS`; the loader-internal `parseFrontmatter` tests are
// dropped (parseFrontmatter is now a build-time-only helper).

import assert from 'node:assert/strict';
import { VOCABULARY, VOCABULARY_ERRORS } from '../src/data.js';

let pass = 0;
let fail = 0;
function check(label, cond) {
  if (cond) {
    pass++;
    console.log(`PASS: ${label}`);
  } else {
    fail++;
    console.log(`FAIL: ${label}`);
  }
}

// Entry count: 103 primary + 2 aliases ('quote', 'figure') = 105.
// Recent additions:
// - 2026-Q2: Phase 3 slice 3b — `fig.md`, `svg.md`, `frame.md` added
//   as the three settled frameable members that lacked vocab entries
//   (per Phase 3 Phase 0 findings, `cec620c`); `figure.md` deleted in
//   favor of `<figure>` as a shorthand alias declared on fig.md (the
//   Phase 3 frameable design settled `<fig>` as the canonical name
//   with `<figure>` as authoring alias). Net: 107 → 109 primary,
//   1 → 2 aliases. Total: 108 → 111 entries.
// Recent additions:
// - 2026-Q2: 5 <meta> allowlist members (doi, license, lang, version,
//   keywords) added by the apparatus-tag reconciliation follow-on.
//   Brought count from 66 → 71 primary.
// - 2026-Q2: 11 deferred-vocabulary sub-slice 1 elements added —
//   publication-date, affiliation, orcid, email, subject (metadata /
//   author sub-elements); abbr, term (inline-semantic); kbd, var,
//   samp, output (HTML-native inline). Brought count from 71 → 82.
// - 2026-Q2: <name> added by the <author> structured-interface
//   reconciliation slice (the missing entry surfaced as a finding in
//   deferred-vocab sub-slice 1). Brought count from 82 → 83 primary.
// - 2026-Q2: 7 deferred-vocabulary sub-slice 2 elements added —
//   dl, dt, dd (definition lists); glossary, glossary-entry;
//   details, summary (HTML-native disclosure). Brought count from
//   83 → 90 primary.
// - 2026-Q2: 8 deferred-vocabulary sub-slice 3 elements added — the
//   theorem family: theorem, lemma, corollary, proposition,
//   definition, example, remark, proof. All map to JATS
//   <statement content-type="X">. Brought count from 90 → 98 primary.
// - 2026-Q2: 2 entries added by Phase 2 slice 2a — csv, tsv (the
//   standalone CSV/TSV DSL handlers, parallel to <table>'s qualifying
//   form). Brought count from 98 → 100 primary.
// - 2026-Q2: 5 entries added by Phase 2 slice 2b — math (long-form
//   block math) plus the four math-environment tags matrix, cases,
//   align, eqnarray. All dispatch to handlers/math.js (extended for
//   per-tagname dispatch). Brought count from 100 → 105 primary.
// - 2026-Q2: 2 entries added by Phase 2 slice 2c — mermaid, abc
//   (external DSLs; handlers emit pass-through markup with a
//   `data-enscribe-dsl` marker for downstream tooling).
//   Brought count from 105 → 107 primary.
// - 2026-05-31: `<img>` removed (vocabulary-correction slice) — images are
//   `<fig>` / `<figure>`, and the markdown image lift was removed, so `<img>`
//   is reachable by no path. Brought count from 109 → 108 primary.
// - 2026-06-02: #22 slice 3 (member migration) — `mermaid.md` / `abc.md`
//   removed (retired to `<diagram>` gate shorthands) and `diagram.md` added
//   (the diagram host; the engine is the format-word positional). Net:
//   108 → 107 primary. Then `csv.md` / `tsv.md` removed (retired to `<table>`
//   gate shorthands → `<table csv>` / `<table tsv>`). Net: 107 → 105 primary.
// - 2026-06-08: #137 lists cleanup — `ul.md` / `ol.md` / `li.md` removed.
//   `<ul>` / `<ol>` / `<li>` are render output of the `<list>` construct, not
//   authoring vocabulary (notes/specs/lists.md); `<list>` lowers to mdast
//   list/listItem and never consults these entries. Net: 105 → 102 primary.
// - 2026-06-09: #33 part 2 — `marginnote.md` added (an unnumbered inline margin
//   aside; the first element whose authoring tagname, `marginnote`, differs from
//   its HTML element, `aside`). Net: 102 → 103 primary.
// - 2026-06-15: #190 — `endnotes.md` added (the author placement marker for the
//   collected end-notes block, parallel to <bibliography>). Net: 103 → 104 primary.
// - 2026-06-18: #246 S1 — `nav.md` / `item.md` / `nav-group.md` added (the website
//   navigation vocabulary: a <nav> of <item> pages and <nav-group> groups, consumed by
//   enscribeWebsiteStructuring into a nav model). Net: 104 → 107 primary.
// - 2026-06-19: #115 — `minipage.md` added (a sealed frameable: a box whose body is a
//   self-contained sub-document processed in its own pipeline run). Net: 107 → 108 primary.
// - 2026-06-26: #326 — `caption.md` added (the frameable caption surface, classified flow so
//   both authoring forms — the `<caption>` child tag and the legacy pipe-content-as-caption —
//   wrap a single paragraph identically through the one content-model gate). Net: 108 → 109 primary.
// - 2026-07-02: #334 — `span.md` removed (`<span>` leaves the vocabulary; an authored `<span>` now
//   echoes as escaped literal text like any unknown tag). Net: 109 → 108 primary.
// - 2026-07-02: #333 — `marginnote.md` removed (collapsed into `<note position=margin>`: one note
//   type, three positions foot/end/margin; a margin note now renders like any note). Net: 108 → 107 primary.
// - 2026-07-05: #223 — `dataset.md` added (promoted to a first-class storage element with its own
//   registry key + generated docs section; it was previously documented only inside `data.md`). Net:
//   107 → 108 primary.
// - 2026-12-11: #543 — `align.md` / `cases.md` / `matrix.md` / `eqnarray.md` removed (folded into
//   display math as its environment words; the four tags are gate shorthands → `<display-math align>`
//   and kin). Net: 107 → 103 primary. (The aliases are three: `quote`, `figure` and `math`.)
// #187 (pandoc-mapper): `<lost>`, the loss mark an import writes where it could not bring something
//   across (elements/lost.md). Net: 103 → 104 primary.
// #873 (list-entry): `<list>`, which authors write and the list step turns into Markdown's list (elements/list.md).
//   Net: 104 → 105 primary.
// #484 (lists-one-shape): `<li>`, a list's item; the gate makes every list a `<list>` holding `<li>` tags
//   (elements/li.md). Net: 105 → 106 primary.
check(
  `VOCABULARY has 109 entries (106 primary + the 'quote', 'figure' and 'math' aliases)`,
  Object.keys(VOCABULARY).length === 109,
);

// Build-time loader has nothing to report in normal state.
check('VOCABULARY_ERRORS is empty', VOCABULARY_ERRORS.length === 0);

// semantic_family: every element carries a semantic_family that is one of the 10
// taxonomy families (notes/taxonomies/semantic-taxonomy.md §§1-10), and all 10 are
// represented. The anti-drift lever — the semantic taxonomy made mechanically checkable
// per element, kept distinct from the processing-flavored `category`.
const SEMANTIC_FAMILIES = new Set([
  'primary-prose', 'emphasis-and-marking', 'aside', 'quotation-and-sourcing', 'exhibit',
  'formal-statements', 'notation', 'stores', 'declarations-and-metadata', 'structural-scaffolding',
]);
{
  const bad = [];
  const used = new Set();
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    const fam = entry.semantic_family;
    if (typeof fam !== 'string' || !SEMANTIC_FAMILIES.has(fam)) bad.push(`${name}=${fam}`);
    else used.add(fam);
  }
  check(`every vocabulary entry has a valid semantic_family (bad: ${bad.join(', ') || 'none'})`, bad.length === 0);
  check(`all 10 semantic families are represented (have ${used.size}/10)`, used.size === 10);
}

// source_position (#483): where an element itself sits, beside `contains` (what it holds).
// One value, `inline`: the element sits in a line of text, so a line holding only it is a
// paragraph (notes/specs/shorthand-syntax.md, "A tag that sits in a line of text"). Every
// formatting tag sits in a line, so a new `inline-formatting` element cannot be added without
// the field; and the field has no other value (`block` / `section` are #571's to design).
{
  const badValue = [];
  const formattingWithout = [];
  let declared = 0;
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    if ('source_position' in entry) {
      declared++;
      if (entry.source_position !== 'inline') badValue.push(`${name}=${entry.source_position}`);
    }
    if (entry.category === 'inline-formatting' && entry.source_position !== 'inline') formattingWithout.push(name);
  }
  check(`source_position is declared somewhere (${declared} entries)`, declared > 0);
  check(`source_position has the one value "inline" (bad: ${badValue.join(', ') || 'none'})`, badValue.length === 0);
  check(`every inline-formatting element declares source_position: inline (missing: ${formattingWithout.join(', ') || 'none'})`, formattingWithout.length === 0);
}

// shows_as (#482): how an element shows, beside where it sits. One value, `block`: the element shows as a block
// wherever it stands (notes/specs/shape-tokens.md, "How an element shows"). A display equation sits in a line of text
// and shows as a block, so the entry that declares the field is display-math's.
{
  const badValue = [];
  const declaring = [];
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    if (!('shows_as' in entry)) continue;
    declaring.push(name);
    if (entry.shows_as !== 'block') badValue.push(`${name}=${entry.shows_as}`);
  }
  check(`shows_as is declared by display-math (declaring: ${declaring.join(', ') || 'none'})`, declaring.includes('display-math'));
  check(`shows_as has the one value "block" (bad: ${badValue.join(', ') || 'none'})`, badValue.length === 0);
}

// html_name: the name an author writes the tag with in HTML (notes/specs/ehtml-spelling.md, "Names").
// Rule 3: a tag Enscribe acts on is written `emd-` followed by its own name in the vocabulary; a tag
// that is plain HTML is written with HTML's own name, which has no hyphen. Every entry an author writes
// carries a name. An entry Enscribe builds (`authoring: generated`) carries one only when an author
// may place it (the two list tags, `endnotes` and `bibliography`); one an author never writes
// (`authoring: output-only`) carries none. No two entries share a name. That a name with no hyphen is
// HTML's own element, and that a browser's parser keeps it whole, is the engine's test to hold
// (packages/enscribe/test/html-names.test.js), as the engine holds `id_prefix` to its words.
{
  const missing = [];
  const badForm = [];
  const outputOnlyNamed = [];
  const byName = new Map();
  const primaries = Object.entries(VOCABULARY).filter(([key, entry]) => entry._sourceFile === `${key}.md`);
  for (const [key, entry] of primaries) {
    const name = entry.html_name;
    if (entry.authoring === 'output-only') {
      if (name !== undefined) outputOnlyNamed.push(key);
      continue;
    }
    if (name === undefined) {
      if (entry.authoring !== 'generated') missing.push(key);
      continue;
    }
    if (!(name === `emd-${key}` || /^[a-z][a-z0-9]*$/.test(name))) badForm.push(`${key}=${name}`);
    byName.set(name, [...(byName.get(name) ?? []), key]);
  }
  const shared = [...byName].filter(([, keys]) => keys.length > 1).map(([name, keys]) => `${name}: ${keys.join(', ')}`);
  check(`every entry an author writes has an html_name (missing: ${missing.join(', ') || 'none'})`, missing.length === 0);
  check(`every html_name is emd- and the entry's own name, or a name with no hyphen (bad: ${badForm.join(', ') || 'none'})`, badForm.length === 0);
  check(`no entry an author never writes has an html_name (named: ${outputOnlyNamed.join(', ') || 'none'})`, outputOnlyNamed.length === 0);
  check(`no two entries share an html_name (shared: ${shared.join('; ') || 'none'})`, shared.length === 0);
  // A flag may name the element (SPEC.md, the html_name field): `list` is <ul>, and <ol> when it is ordered.
  // Such a name is HTML's own, and no other entry's.
  const flagNamed = primaries.flatMap(([key, e]) => Object.entries(e.enscribe_attributes?.booleans ?? {}).filter(([, f]) => f?.html_name !== undefined).map(([name, f]) => [key, name, f.html_name]));
  const flagBad = flagNamed.filter(([, , n]) => !/^[a-z][a-z0-9]*$/.test(n) || byName.has(n)).map(([key, name, n]) => `${key} ${name}=${n}`);
  check(`every flag's html_name is HTML's own name and no entry's (bad: ${flagBad.join(', ') || 'none'})`, flagBad.length === 0);
  check('the list is written <ul>, and <ol> when it is ordered', VOCABULARY.list?.html_name === 'ul'
    && VOCABULARY.list?.enscribe_attributes?.booleans?.ordered?.html_name === 'ol');
  check('the two list tags an author may place have an html_name',
    VOCABULARY.endnotes?.html_name === 'emd-endnotes' && VOCABULARY.bibliography?.html_name === 'emd-bibliography');

  // html_name_whole (SPEC.md, "A name that keeps a tag's content whole"): the element's second name, written where HTML's
  // own name would be cut short. Only an element written with HTML's own name has one; it is `emd-` and the element's
  // own name; and it is no other element's name. That the parser cuts exactly these short is the engine's test
  // (packages/enscribe/test/html-name-whole.test.js).
  const wholeBad = primaries.filter(([key, e]) => e.html_name_whole !== undefined
    && (e.html_name_whole !== `emd-${key}` || /-/.test(e.html_name ?? '-') || byName.has(e.html_name_whole)))
    .map(([key, e]) => `${key}=${e.html_name_whole}`);
  check(`every html_name_whole is emd- and the entry's own name, on an entry written with HTML's own name, and no entry's html_name (bad: ${wholeBad.join(', ') || 'none'})`, wholeBad.length === 0);

  // A book's parts (ehtml-spelling.md, "A book's parts"): every kind of book part, the words of `type`, has a
  // shorthand name that is the kind, except `other`, which names no kind; and an HTML name, `emd-` and the kind,
  // except also `glossary`, which is another entry's name. The entries live under `book-part`'s
  // `shorthand_expansions`; the gate reads its short names from them. No HTML name of a kind is another's.
  const bookPart = VOCABULARY['book-part'];
  const kinds = bookPart?.enscribe_attributes?.kwargs?.type?.values ?? [];
  const expansions = new Map((bookPart?.shorthand_expansions ?? []).map((e) => [e.shorthand, e]));
  const noShort = [];
  const wrongExpansion = [];
  const badName = [];
  for (const kind of kinds) {
    const entry = expansions.get(kind);
    if (kind === 'other') {
      if (entry) noShort.push('other has one');
      continue;
    }
    if (!entry) { noShort.push(kind); continue; }
    if (entry.expands_to !== `book-part type="${kind}"`) wrongExpansion.push(`${kind}=${entry.expands_to}`);
    const expected = Object.hasOwn(VOCABULARY, kind) ? undefined : `emd-${kind}`;
    if (entry.html_name !== expected) badName.push(`${kind}=${entry.html_name ?? 'none'} (expected ${expected ?? 'none'})`);
    if (entry.html_name !== undefined) byName.set(entry.html_name, [...(byName.get(entry.html_name) ?? []), `book-part ${kind}`]);
  }
  const strays = [...expansions.keys()].filter((s) => !kinds.includes(s) && /^book-part /.test(expansions.get(s).expands_to));
  const sharedAfter = [...byName].filter(([, keys]) => keys.length > 1).map(([name, keys]) => `${name}: ${keys.join(', ')}`);
  check(`every kind of book part but other has a shorthand name that is the kind (missing: ${noShort.join(', ') || 'none'})`, noShort.length === 0);
  check(`each kind's short name expands to book-part type="<kind>" (bad: ${wrongExpansion.join(', ') || 'none'}; not a kind: ${strays.join(', ') || 'none'})`, wrongExpansion.length === 0 && strays.length === 0);
  check(`every kind but glossary and other has the HTML name emd-<kind>, and no other (bad: ${badName.join('; ') || 'none'})`, badName.length === 0);
  check(`no HTML name of a book part's kind is another element's (shared: ${sharedAfter.join('; ') || 'none'})`, sharedAfter.length === 0);
}

// html_key and html_words (SPEC.md, "What an attribute or a tag's words hold in HTML"): each names a thing that
// exists. html_key names a setting of the entry; html_words names what the entry's words are when a reader never
// sees them as written: `arguments`, `source`, `note` or `data`.
{
  const HTML_WORDS = new Set(['arguments', 'source', 'note', 'data']);   // SPEC.md, the table under html_words
  const badKey = [];
  const badWords = [];
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;
    if (entry.html_key !== undefined && !Object.hasOwn(entry.enscribe_attributes?.kwargs ?? {}, entry.html_key)) badKey.push(`${key}=${entry.html_key}`);
    if (entry.html_words !== undefined && !HTML_WORDS.has(entry.html_words)) badWords.push(`${key}=${entry.html_words}`);
  }
  check(`every html_key names a setting of its entry (bad: ${badKey.join(', ') || 'none'})`, badKey.length === 0);
  check(`html_words is one of ${[...HTML_WORDS].join(', ')} (bad: ${badWords.join(', ') || 'none'})`, badWords.length === 0);
  check('the reference names its key in HTML, and the citation its words', VOCABULARY.xref?.html_key !== undefined && VOCABULARY.cite?.html_words !== undefined);
}

// A name is read from HTML whatever its capitals (SPEC.md, "What an attribute or a tag's words hold in HTML"; #949): an
// HTML parser gives every attribute's name in lower case. So no two settings, flags or bare words of one element may
// differ only in their capitals, or the reader could not tell which one an attribute sets.
{
  const clash = [];
  for (const [key, entry] of Object.entries(VOCABULARY)) {
    if (entry._sourceFile !== `${key}.md`) continue;
    const attrs = entry.enscribe_attributes ?? {};
    const names = new Set([...Object.keys(attrs.kwargs ?? {}), ...Object.keys(attrs.booleans ?? {}),
      ...(attrs.positional ?? []).map((p) => p.name)]);
    const byLower = new Map();
    for (const name of names) {
      const other = byLower.get(name.toLowerCase());
      if (other) clash.push(`${key}: ${other} and ${name}`);
      else byLower.set(name.toLowerCase(), name);
    }
  }
  check(`no two settings, flags or bare words of one element differ only in their capitals (bad: ${clash.join('; ') || 'none'})`, clash.length === 0);
}

// list_element (SPEC.md, "Where a list tag's list stands on today's page"): the two list tags name an element of
// the vocabulary that Enscribe builds, and no other entry declares the field.
{
  const declaring = Object.entries(VOCABULARY).filter(([key, e]) => e._sourceFile === `${key}.md` && e.list_element !== undefined).map(([key]) => key).sort();
  check(`the two list tags, and only they, declare list_element (declaring: ${declaring.join(', ') || 'none'})`,
    declaring.join(',') === 'bibliography,endnotes');
  for (const key of declaring) {
    const named = VOCABULARY[VOCABULARY[key].list_element];
    check(`${key}'s list_element names an element of the vocabulary with an HTML output`, Boolean(named?.html_output?.element));
  }
}

// In-scope structural elements (the old test's required set).
const required = [
  'article', 'section', 'sub-section', 'sub-sub-section',
  'p', 'aside', 'blockquote', 'hr', 'figure',
  'em', 'strong', 'code',
  'meta',
  'inline-math', 'display-math',
  'code-block', 'inline-code',
  'quote',  // AUD-12 shorthand alias
];
for (const r of required) {
  check(`in-scope vocabulary entry present: ${r}`, VOCABULARY[r] !== undefined);
}

// AUD-12 alias identity: <quote> shares the spec object reference of <blockquote>.
check(
  'quote alias points at the same spec object as blockquote',
  VOCABULARY.quote === VOCABULARY.blockquote,
);

// Generated wrapper / title / subtitle entries.
const generated = [
  'article-front', 'article-body', 'article-back',
  'book-front', 'book-body', 'book-back',
  'article-title', 'article-subtitle',
  'book-title', 'book-subtitle',
  'book-part-title', 'book-part-subtitle',
  'section-title', 'section-subtitle',
  'sub-section-title', 'sub-section-subtitle',
  'sub-sub-section-title', 'sub-sub-section-subtitle',
];
for (const g of generated) {
  check(`auto-generated entry present: ${g}`, VOCABULARY[g] !== undefined);
}

// book-part-meta was removed (book-parts use <meta> directly).
check('book-part-meta absent', VOCABULARY['book-part-meta'] === undefined);

// Field shape spot-checks (the old test's targeted reads).
const p = VOCABULARY.p;
check('<p> html_output.element === "p"', p?.html_output?.element === 'p');
check('<p> interpreter_strategy === "schema"', p?.interpreter_strategy === 'schema');

const fig = VOCABULARY.figure;
check('<figure> interpreter_strategy === "handler"', fig?.interpreter_strategy === 'handler');
check('<figure> declares handler_module', Boolean(fig?.handler_module));

const meta = VOCABULARY.meta;
const typeValues = meta?.enscribe_attributes?.kwargs?.type?.values ?? [];
for (const t of ['article', 'book', 'book-part']) {
  check(`<meta> type kwarg includes "${t}"`, typeValues.includes(t));
}
check('<meta> type kwarg excludes "report" (deferred)', !typeValues.includes('report'));

const art = VOCABULARY.article;
check('<article> declares title_extraction: true', art?.title_extraction === true);

console.log(`\n${pass}/${pass + fail} data-module tests passed`);
if (fail > 0) process.exit(1);
