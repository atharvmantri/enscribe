// Documentation generator (#223) — realizes notes/specs/documentation.md.
//
// Reads the element specs (via the compiled registry `@enscribejs/ehtml` VOCABULARY,
// itself generated from packages/ehtml/elements/*.md) + the semantic taxonomy order,
// and EMITS the three generated doc surfaces into docs-source/:
//
//   docs-source/enscribe_vocabulary/  — Enscribe Shorthand Vocabulary (comprehensive)
//   docs-source/ehtml/                — eHTML Vocabulary (comprehensive)
//   docs-source/authoring_guide/      — Authoring Guide (lighter, common-path)
//
// Each surface is a <meta type=book> index + one chapter per taxonomy family.
// The hand-authored pages become generator output; `build:site` renders them.
//
// The six generation rules of documentation.md §"Generation rules" are enforced
// here so the whole drift class (collapsed code, headerless tables, stale content)
// cannot recur:
//   1. Organized by the semantic taxonomy (FAMILY_ORDER + each element's semantic_family).
//   2. Reference guides comprehensive: every element, every kwarg/flag/positional, every form.
//   3. Authoring guide lighter (one example per element, no argument tables).
//   4. Every table has a header row — mdTable() is the only table emitter; no -headers.
//   5. Multi-line examples use <code-block>; single-line may use inline <code> (exampleBlock()).
//      Each is marked as Enscribe (`enscribe`), so the page colours it as the editor does (#17).
//   6. Examples show source AND rendered result (the <code>/<code-block> source + a <minipage>).
//
// Every page is written in signs (documentation.md §"Every page in signs", #772): the templates below
// build a page in the forms that are simplest to build (Markdown's headings, bold and tables among them),
// and writeFile() writes it through `enscribe lower`'s own step (rewriteSource) as its last step, so a
// generated page is what `enscribe lower` writes for it. No template writes a sign itself.
//
// What Enscribe does with each Markdown form is stated in the rows of packages/enscribe/src/core/markdown-forms.js
// (notes/specs/idioms.md, "The rows"; NOT the element prose, which drifted — audit D1/D2): the chapter "What Markdown
// works" and every line that names an element's Markdown form (the Registers lists' "Markdown:", the eHTML
// vocabulary's "Produced by", the Authoring Guide's "Compiles to") read them.

import { VOCABULARY } from '@enscribejs/ehtml';
// The disposition tables (#491, notes/specs/interchange.md): the "What translates" page and the
// JATS line of each eHTML element are generated from them, so neither can say more than the table.
import { INTERCHANGE, isMainRow, labelRules } from '@enscribejs/ehtml/interchange';
// The guard's registry of known failures (#491, "what a row records"): a row states what the formats
// allow, and the registry says where Enscribe does not do it yet. The page marks those rows, so a
// reader can tell the two apart; docs:check fails when the registry changes and the page does not.
import { CHECKS, ROUND_TRIP_CHECKS, CLASSES as KNOWN_CLASSES, KNOWN_FAILURES } from '../packages/cli/test/interchange-rows.known-failures.js';
import { KNOWN_PROBLEM } from '../packages/cli/test/known-problem.js';
// The <config> options reference is generated FROM the config-doc source (like the element pages
// generate from the vocabulary) — so it can't drift. config-options-doc.js is held in lockstep with
// CONFIG_KWARGS by config-options-doc.test.js; this consumes it and check-docs-fresh guards the page.
import { CONFIG_OPTIONS_DOC, CONFIG_FAMILIES, CONFIG_WILDCARD_DOC } from '@enscribejs/enscribe/interpreter/lib/config-options-doc';
import { MATH_ENVIRONMENTS, MATH_ENVIRONMENT_TAGS, DEFAULT_MATH_ENVIRONMENT } from '@enscribejs/enscribe/core/math-environments';
import { DEFAULT_PREFIXES } from '@enscribejs/enscribe/core/xref-prefixes';
// What Enscribe does with each Markdown form, for the chapter "What Markdown works" and the lines that name an
// element's Markdown form (#817).
import { MARKDOWN_FORMS, markdownFormOf } from '@enscribejs/enscribe/core/markdown-forms';
import { liftToCanonicalMdast } from '@enscribejs/enscribe';
// The word that marks an example as Enscribe, for the page's colours (#17).
import { ENSCRIBE_LANGUAGE } from '@enscribejs/enscribe/core/dsl-registry';
import { PANDOC_KINDS, EXT_TO_TABLE, tableFor, EXT_TO_FORMAT, PANDOC_WRITERS } from '../packages/cli/src/pandoc-import.js';
import { exportTableFor } from '../packages/cli/src/pandoc-export.js';
import { DISPOSITIONS, labelOf } from './disposition-labels.mjs';
import { readmeOfRepository } from './readme-words.mjs';
import { rewriteSource } from '../packages/cli/src/cli.js';
import { buildDocumentPipeline } from '../packages/cli/src/render-document.js';
import { ENSCRIBE_CONFIG } from '@enscribejs/enscribe/core/file-data-keys';
import { rootNames } from '../packages/enscribe/src/elements/read-elements.js';
import { VFile } from 'vfile';
import { readFileSync } from 'node:fs';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs-source');

// Taxonomy family order (notes/taxonomies/semantic-taxonomy.md, families 1–10) →
// [semantic_family key, display title, chapter-file slug].
const FAMILY_ORDER = [
  ['primary-prose',            'Primary prose',            'primary-prose'],
  ['emphasis-and-marking',     'Emphasis & marking',       'emphasis-and-marking'],
  ['aside',                    'Aside',                    'aside'],
  ['quotation-and-sourcing',   'Quotation & sourcing',     'quotation-and-sourcing'],
  ['exhibit',                  'Exhibit',                  'exhibit'],
  ['formal-statements',        'Formal statements',        'formal-statements'],
  ['notation',                 'Notation',                 'notation'],
  ['stores',                   'Stores',                   'stores'],
  ['declarations-and-metadata','Declarations & metadata',  'declarations-and-metadata'],
  ['structural-scaffolding',   'Structural scaffolding',   'structural-scaffolding'],
];

// Each element's Markdown form, for the three lines that name it (idioms.md, "The rows"): tag → its row, whose "You
// type" words are the line. markdownFormOf stops with an error, before a page is written, when a tag read from
// Markdown has no row of its own.
const MARKDOWN_FORM_OF = markdownFormOf(liftToCanonicalMdast);

// A one-line family intro for each surface's chapter opener.
const FAMILY_INTRO = {
  'primary-prose':            'The running text: the paragraph and the list.',
  'emphasis-and-marking':     'Marks the author places on their own words — emphasis and the small typographic and semantic marks.',
  'aside':                    'The author steps aside in their own secondary voice — notes, boxed asides, and disclosure.',
  'quotation-and-sourcing':   'Others’ words, and pointers at sources — quotation, citation, cross-reference, and links.',
  'exhibit':                  'Supporting material showcased in isolation — figures, tables, diagrams, and framed boxes.',
  'formal-statements':        'Labeled formal units asserted in the argument — theorems, proofs, definitions, and the definitional structures.',
  'notation':                 'Foreign formal-language content a DSL owns — mathematics and code, embedded when small and exhibited when large.',
  'stores':                   'Opaque data held under an id for a consumer to interpret — the data container, bibliography sources, and datasets.',
  'declarations-and-metadata':'Statements about the work, not part of its discourse — titles, contributors, provenance, and configuration.',
  'structural-scaffolding':   'The document’s skeleton — containers, regions, sections, the website page-set, and the section break.',
};

// Per-surface family SPLITS: a surface may render one semantic family as more than one chapter.
// The AUTHORING GUIDE splits the 'notation' family (Ariel's call): the title "Notation" named neither
// of its two topics — mathematical typesetting and the sigil/code shorthand forms. The partition is by
// the element's own `category` (math | code) — drift-proof: a new notation element files by its own
// category, no hand-list to maintain. Math → "Mathematical Typesetting"; code (the backtick sigil forms)
// + the footnote sigil (a CHAPTER_EXTRAS tail) → "Sigil Tag Shorthand". The comprehensive vocabulary /
// eHTML surfaces keep the single "Notation" family chapter (element references, where the member list is
// self-evident and these teaching-oriented titles don't fit). The intros below are structure-only,
// awaiting Ariel's prose polish. The `keep` predicates must PARTITION the family (every member in exactly
// one chapter); NOTATION_CATEGORY_GUARD below fails the build if a member's category is neither.
const FAMILY_SPLITS = {
  'authoring-guide': {
    'notation': [
      { title: 'Mathematical Typesetting', fslug: 'mathematical-typesetting',
        intro: 'Mathematical content a DSL owns — inline and displayed math, multi-line alignment, cases, and matrices, embedded when small and exhibited when large. Enscribe owns the tag; the math body is LaTeX the KaTeX engine renders.',
        keep: (n) => VOCABULARY[n]?.category === 'math' },
      { title: 'Sigil Tag Shorthand', fslug: 'sigil-tag-shorthand',
        intro: 'Code a DSL owns, and the sigil shorthand forms — each of these tags has a sigil form alongside its named-tag form (the backtick for code, the caret for a footnote). The body is held verbatim.',
        keep: (n) => VOCABULARY[n]?.category !== 'math' },
    ],
  },
};

// Guard: every 'notation' family member must be math or code, so the split partition can't silently
// misfile (or, with a third category, drop) a future element. Fails the docs build loudly if violated.
{
  const bad = Object.keys(VOCABULARY).filter((n) => VOCABULARY[n]?.semantic_family === 'notation'
    && !['math', 'code'].includes(VOCABULARY[n]?.category));
  if (bad.length) throw new Error(`generate-docs: notation-family element(s) with a category that is neither math nor code — the Mathematical Typesetting / Sigil Tag Shorthand split cannot classify them: ${[...new Set(bad)].join(', ')}. Update FAMILY_SPLITS.`);
}

// A cover lede teaching the one argument convention every element shares (#230). Placed on the
// covers of the surfaces where authors learn/look up syntax, so the generated guide states the
// positive-boolean rule plainly (source of record: notes/specs/shorthand-syntax.md).
const ARGUMENT_CONVENTIONS =
  'Every element takes the same shape of arguments — **positionals**, **keywords** (`key=value`), ' +
  'and **boolean flags**. A boolean is always named for its positive (on) sense and toggled with the ' +
  'sign: `+name` turns it on, `-name` turns it off (`+numbered` / `-numbered`, `+listed` / `-listed`), ' +
  'and a bare `name` means `+name`. There is never a negatively-named boolean to guess. The **default ' +
  'is chosen per element, independent of the name**: a positively-named boolean may default *on* — a ' +
  '`<section>` is `listed` and `numbered`, so you opt out with `-listed` / `-numbered` — or *off* — a ' +
  '`<proof>` is numbered only when you add `+numbered`.';

// ── canonical elements + alias map ───────────────────────────────────────────
// Canonical = the VOCABULARY keys that name their own source file. Aliases (quote, figure)
// share the canonical entry's object — and its _sourceFile — so `basename(_sourceFile, '.md')
// === key` picks out exactly the canonical names. Derived from the compiled registry, not a
// filesystem read of packages/ehtml/elements/, so the language layer is consumed only via
// @enscribejs/ehtml (repo-split Stage 0; scripts/check-boundary.mjs Rule 2). Sorted explicitly
// so the order is deterministic by construction, not by the OS's readdir order.
const canonicalNames = Object.keys(VOCABULARY)
  .filter((k) => basename(VOCABULARY[k]._sourceFile ?? '', '.md') === k)
  .sort();
const canonicalSet = new Set(canonicalNames);
// The entry whose pages print "The word each kind prints" (DEFAULT_PREFIXES): the cross-reference. A name that is no
// entry stops the generator, so the section cannot leave the pages in silence (reply 31, condition 6).
const PREFIX_WORDS_ENTRY = 'xref';
if (!canonicalSet.has(PREFIX_WORDS_ENTRY)) throw new Error(`[docs-gen] "${PREFIX_WORDS_ENTRY}", the entry that prints the prefix words, is not in the vocabulary`);
const aliasesByCanonical = {};                 // canonical tag → [alias tag, …] (e.g. fig → [figure])
for (const key of Object.keys(VOCABULARY)) {
  if (canonicalSet.has(key)) continue;
  const canon = canonicalNames.find((n) => VOCABULARY[n] === VOCABULARY[key]);
  if (canon) (aliasesByCanonical[canon] ||= []).push(key);
}

// Group canonical elements by semantic_family; alphabetical within a family (a
// deterministic order derived from the source, not a hand-kept sequence — rule 1).
function familyMembers(fam) {
  return canonicalNames.filter((n) => VOCABULARY[n]?.semantic_family === fam).sort();
}

// ── helpers that enforce the generation rules ────────────────────────────────

// Rule 4: the ONLY table emitter — always a header row + separator, no special cases.
// A `|` inside a cell is written `\|` HERE, once, for every caller: in a pipe-table row every
// unescaped pipe is a column boundary, inside a code span too.
function mdTable(headers, rows) {
  const line = (cells) => '| ' + cells.map((c) => String(c ?? '').replace(/\n/g, ' ').replace(/\|/g, '\\|').trim()).join(' | ') + ' |';
  return [line(headers), '|' + headers.map(() => '---').join('|') + '|', ...rows.map(line)].join('\n') + '\n';
}

// Escape < > & in a note's PROSE, which the page shows as text: there an entity reads as its
// character (&lt;em&gt; shows <em>). A code span is left as written: it shows its text as typed,
// so an entity inside one would be shown, not read (#557; docs:check fails on one). A code span is
// a run of backticks and the next run of the same length, as Markdown reads it; a run with no
// such closer is text.
const escText = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function esc(s) {
  const str = String(s ?? '');
  const runs = /`+/g;
  let out = '';
  let at = 0;
  for (let m; (m = runs.exec(str)); ) {
    const closer = new RegExp(`(?<!\`)${m[0]}(?!\`)`, 'g');
    closer.lastIndex = m.index + m[0].length;
    const c = closer.exec(str);
    if (!c) continue;
    out += escText(str.slice(at, m.index)) + str.slice(m.index, c.index + m[0].length);
    at = runs.lastIndex = c.index + m[0].length;
  }
  return out + escText(str.slice(at));
}

// Backtick-inline code, escaping literal backticks is unnecessary for tag forms.
const code = (s) => '`' + s + '`';

// #543 (Ariel, 2026-12-11): the documentation teaches display math by the names an author types,
// `<math>` and `<$$ … $$>`, where it led with the element's name. The two author-facing surfaces
// (the Authoring Guide, the Shorthand Vocabulary) title its section so; the eHTML Reference names
// the element. The anchors keep the element's name, so links to them do not move.
const TAUGHT_AS = { 'display-math': `${code('<math>')} and ${code('<$$ … $$>')}` };
const taughtTitle = (name) => TAUGHT_AS[name] ?? code('<' + name + '>');

const isMultiline = (src) => /\n/.test(src.replace(/\s+$/, ''));

// Rules 5 + 6: an example is its SOURCE (inline <code> for one line, <code-block> for
// many — never inline <code> multi-line) PLUS a <minipage> that re-renders the same
// source (the rendered companion). `note` renders as an italic caption (escaped).
// The source is marked as Enscribe, the box by its language word and the one-line code by
// its `language` setting (#17; source-constructs.md, "Enscribe's source on a page").
function exampleBlock(id, source, note) {
  const src = source.replace(/\s+$/, '');
  const opener = isMultiline(src) ? `code-block ${ENSCRIBE_LANGUAGE}` : `code language=${ENSCRIBE_LANGUAGE}`;
  const tag = opener.split(' ')[0];
  let out = `<${opener} #code:${id}>\n${src}\n</${tag}>\n\n`;
  // The <minipage> preview is a SEALED sub-document: it forbids <data> / @-src, which
  // resolve at DOCUMENT scope (a store + its consumer), not inside a preview sandbox
  // (the #115 no-external guard). For such examples show the source only — a live
  // preview is impossible by construction — with a one-line reason.
  //
  // #411 reverted the former <cite> omission here: citations now READ THROUGH the seal
  // (a boxed cite resolves against the page document's library), so cite examples get
  // live previews like everything else. The page carries the docs example library
  // (DOCS_EXAMPLE_LIBRARY below, appended by familyChapter when a chapter previews a
  // cite), so the example keys resolve for real.
  // A book is a whole-document structure — `<meta type=book>` and the book-part
  // shorthands (`<chapter>` / `<part>` / `<preface>`) are meaningful only as a
  // document master, never inside a sealed article-shaped preview box (which
  // cannot be a book). Rendering one in a `<minipage>` produces unknown-tag
  // noise (`<chapter>` is not a standalone element) — so show the source only,
  // with a reason, exactly as the `<data>` / `@`-src case does.
  const isBookExample = /<meta\s+type\s*=\s*["']?book\b/.test(src) || /^\s*<(chapter|part|preface)\b/m.test(src);
  if (/<data\b|src=["']?@/.test(src)) {
    out += `*(Rendered preview omitted — ${code('<data>')} / ${code('@')}-references resolve at document scope, not inside a sealed preview.)*\n`;
  } else if (isBookExample) {
    out += `*(Rendered preview omitted — a book (${code('<meta type=book>')} / ${code('<chapter>')}) is a whole-document structure, which a sealed preview box cannot host.)*\n`;
  } else {
    out += `<minipage #mp:${id} -numbered>\n${src}\n</minipage>\n`;   // a frame for the example: found by its label, not numbered (#851)
  }
  if (note) out += `\n*${esc(note.trim())}*\n`;
  return out + '\n';
}

// #411: the docs example bibliography. Every citation key used by a vocabulary
// example (cite.md and any future citing example) resolves against this page-level
// library — previews read it through the minipage seal. Keys are the four the
// vocabulary examples use; keep this list in sync when an example cites a new key
// (an unknown key would render a truthful-but-unintended ??cite:…?? marker in the
// preview, which the example-render conformance harness would surface).
const DOCS_EXAMPLE_LIBRARY = `<data>
<library bibtex>
@book{goodall2024,   author={Goodall, Jane},    title={Reflections on Primatology}, publisher={Field Press},   year={2024}}
@article{smith2023,  author={Smith, Ann},       title={Structured Documents},       journal={J. Doc. Eng.},    year={2023}}
@book{jones2024,     author={Jones, Bo},        title={The Citation Habit},         publisher={Scholars Row},  year={2024}}
@book{attenborough2020, author={Attenborough, David}, title={A Life on Our Planet}, publisher={Witness Books}, year={2020}}
@book{darwin1859,    author={Darwin, Charles},   title={On the Origin of Species},   publisher={John Murray},   year={1859}}
</library>
</data>`;

// The Registers list: canonical tag, its Markdown form (MARKDOWN_FORM_OF, from the rows), aliases.
function registersLines(name) {
  const lines = ['- Canonical: ' + code('<' + name + '>')];
  if (MARKDOWN_FORM_OF.has(name)) lines.push('- Markdown: ' + esc(MARKDOWN_FORM_OF.get(name).shown));
  for (const a of aliasesByCanonical[name] ?? []) lines.push('- Alias: ' + code('<' + a + '>'));
  return lines.join('\n');
}

// A short content-shape word for the Specification line ("prose" / "opaque" / "structured").
function contentWord(el) {
  const c = el.content?.shape?.contains ?? [];
  if (c.includes('inline') || c.includes('prose')) return 'prose';
  if (c.includes('opaque')) return 'opaque';
  if (c.length) return 'structured';
  return 'empty';
}

// Argument rows across every option surface: positional format words, kwargs, boolean flags.
function argumentRows(el) {
  const a = el.enscribe_attributes ?? {};
  const rows = [];
  for (const p of a.positional ?? []) {
    rows.push([code(p.name), 'format-word', (p.values ?? []).map(code).join(' '), firstSentence(p.notes)]);
  }
  for (const [k, v] of Object.entries(a.kwargs ?? {})) {
    const vals = (v.values ?? []).map(code).join(' ') + (v.default ? ` (default ${code(v.default)})` : '');
    rows.push([code(k), 'kwarg', vals.trim(), firstSentence(v.notes)]);
  }
  for (const [k, v] of Object.entries(a.booleans ?? {})) {
    const dflt = v.default === true ? 'default on' : v.default === false ? 'default off' : '';
    rows.push([code('+' + k) + ' / ' + code('-' + k), 'flag', dflt, firstSentence(v.notes)]);
  }
  return rows;
}

// Notes in frontmatter are multi-paragraph; the reference tables want one tight sentence.
function firstSentence(notes) {
  if (!notes) return '';
  const flat = String(notes).replace(/\s+/g, ' ').trim();
  const m = flat.match(/^(.*?[.:])(\s|$)/);
  return esc((m ? m[1] : flat).slice(0, 240));
}

// The examples for an element: spec shorthand_examples (rendered), or none.
function elementExamples(name, prefix) {
  const el = VOCABULARY[name];
  const exs = el.shorthand_examples ?? [];
  if (!exs.length) return '';
  return exs.map((ex, i) => exampleBlock(`${prefix}-${name}-${i + 1}`, ex.source, ex.notes)).join('');
}

// ── per-element section renderers (one per surface) ──────────────────────────

// SHORTHAND vocabulary section: General Usage (role, compiles-to, Registers) + Examples + Arguments.
// #559: the word a cross-reference prints for each id prefix, on the <xref> section of both
// reference pages. Read from the one dictionary of them (core/xref-prefixes.js), so the page lists
// exactly the words the engine prints; specs point here instead of keeping a copy.
function xrefWordsSection() {
  let out = `<sub-section | The word each kind prints>\n\n`;
  out += `A reference prints the word for its target's id prefix, then the number: ${code('<xref @fig:scatter />')} prints "figure 1". ${code('<config xref-prefix-fig="Fig." />')} changes the word for one prefix in a document. The words:\n\n`;
  out += mdTable(['id prefix', 'word'], Object.entries(DEFAULT_PREFIXES).map(([prefix, word]) => [code(prefix + ':'), word])) + '\n';
  return out;
}

// An element's entry in the Enscribe Shorthand Vocabulary, by an id another page can refer to: a colon id,
// the form a cross-page <xref> resolves (documentation.md, generation rule 11). The one statement of it: the
// entry is written with it, and "What translates" links to it.
const entryId = (name) => `sec:sh-${name}`;
function shorthandSection(name) {
  const el = VOCABULARY[name];
  let out = `<section #${entryId(name)} | ${taughtTitle(name)}>\n\n`;
  out += `<sub-section | General Usage>\n\n`;
  out += `Semantic role: *${el.semantic_role ?? name}*. Compiles to eHTML ${code('<' + (el.html_output?.element ?? name) + '>')}.\n\n`;
  out += `Registers:\n\n${registersLines(name)}\n\n`;
  const ex = elementExamples(name, 'sh');
  if (ex) out += ex;
  const rows = argumentRows(el);
  if (rows.length) {
    out += `<sub-section | Arguments>\n\n`;
    out += mdTable(['attribute', 'kind', 'values / default', 'notes'], rows) + '\n';
  }
  if (name === PREFIX_WORDS_ENTRY) out += xrefWordsSection();
  return out;
}

// ── the disposition tables (#491) ─────────────────────────────────────────────

// The tables' word for each disposition, from the one statement of them (disposition-labels.mjs).
const DISPOSITION_WORDS = Object.fromEntries(DISPOSITIONS.map((d) => [d.key, d.word]));
// How the page names a format in its headings and columns: a format's own word, else its table's name
// (`name:`), else its format in capitals.
const FORMAT_LABEL = { jats: 'JATS', pandoc: "Pandoc's tree", quarto: 'Quarto' };
const formatLabel = (format) => FORMAT_LABEL[format] ?? INTERCHANGE[format]?.name ?? format.toUpperCase();
const LIMIT_WORDS = { format: (t) => `a limit of ${formatLabel(t.format)}`, reader: () => 'a limit of the outside reader', language: () => 'a limit of Enscribe' };

// The guard's checks of a row, split as the registry's module splits them: what the converter writes,
// and what comes back.
const OUT_CHECKS = CHECKS.filter((c) => !ROUND_TRIP_CHECKS.includes(c));
const BACK_CHECKS = ROUND_TRIP_CHECKS;
/** The issues that own a row's registered failures in these checks, or null when there are none. */
function notYet(format, list, row, checks) {
  const entry = KNOWN_FAILURES[`${format} ${list} ${row.id}`];
  const classes = [...new Set(checks.flatMap((c) => entry?.[c] ?? []))];
  if (classes.length === 0) return null;
  const owners = classes.map((k) => KNOWN_CLASSES[k]?.owner ?? '');
  // An owner that is a known problem, not an issue (packages/cli/test/known-problem.js): its line is on this page.
  const issues = [...new Set(owners.flatMap((o) => (o.startsWith(KNOWN_PROBLEM) ? [] : o.match(/#\d+/g) ?? [])))].sort();
  const known = owners.some((o) => o.startsWith(KNOWN_PROBLEM)) ? ['a known problem'] : [];
  return `not working yet (${[...issues, ...known].join(', ')})`;
}
/** What a mark of notYet names, in its order: its issues, then "a known problem" where one owns the row; none for no mark. */
const ownersOfMark = (mark) => (mark ? mark.replace(/^not working yet \((.*)\)$/, '$1').split(', ') : []);
const marked = (text, mark) => (mark ? `${text}; **${mark}**` : text);

/** An element's JATS target, from its main export row of the JATS table. */
function jatsTarget(name) {
  const r = (INTERCHANGE.jats?.export ?? []).find((x) => x.selectors.from.name === name && isMainRow(x));
  if (!r) return '*(no row in the JATS table)*';
  if (r.disposition === 'none') return '*(does not translate)*';
  const mark = notYet('jats', 'export', r, OUT_CHECKS);
  return `${r.to === 'text' ? 'its words only' : code(r.to)} (${DISPOSITION_WORDS[r.disposition]})${mark ? `, ${mark}` : ''}`;
}

// "What translates" (notes/specs/documentation.md): every row of every table, both directions,
// generated so that it cannot say more than the table, which the guard holds to the converters.
// The legend says which converters print a loss from the table: the Pandoc importer does (#187), for
// the table of Pandoc's tree and every table that extends it, whose rows it reads (the Quarto table);
// the JATS converters do not yet (#496, #513). notes/specs/interchange.md, "What running does not check".
const PRINTS_FROM_TABLE = new Set(['pandoc']);
const IMPORT_REGIONS = [
  ['Front matter', ['journal', 'pre', 'title', 'meta', 'preamble', 'unnumbered']],
  ['Body', ['body', 'plain', 'html', 'cited', 'header', 'numbered', 'rjournal']],
  ['Back matter', ['back', 'floats']],
  ['Whole documents', ['whole']],
  // The table of Pandoc's tree: the defaults for a kind of node it has no row for.
  ['Any other kind of node', ['tree']],
];
/**
 * The page's parts, each with a table's import rows: a row stands in the part of the document its
 * frame stands for. A frame no part names would leave its rows off the page with no sign, so the
 * generator fails on one, naming the table and the frame (notes/specs/interchange.md, "Where the
 * tables live, and who reads them").
 */
function importRegions(format, table) {
  const named = new Set(IMPORT_REGIONS.flatMap(([, frames]) => frames));
  const missing = Object.keys(table.frames?.import ?? {}).filter((f) => !named.has(f));
  if (missing.length) {
    throw new Error(`[docs-gen] What translates: the ${format} table's import frame${missing.length > 1 ? 's' : ''} ${missing.map((f) => `"${f}"`).join(', ')} ha${missing.length > 1 ? 've' : 's'} no part of the page (IMPORT_REGIONS in docs-gen/generate-docs.mjs); its rows would be left off the page`);
  }
  return IMPORT_REGIONS;
}

/**
 * Whether a row of a table that reads Pandoc's tree is keyed by a node outside the reading flow: an entry
 * of Pandoc's log, or a comment of the source (notes/specs/interchange.md, "Selectors"). It leaves no mark
 * where it stood: its line says where.
 */
const outsideTheFlow = (format, r) => (INTERCHANGE[format]?.chain ?? [format]).includes('pandoc')
  && !PANDOC_KINDS.includes(r.selectors.from.name) && !['Pandoc', 'Meta', 'Block', 'Inline'].includes(r.selectors.from.name);

/** How the table says an import row's loss is reported: a degrade each time, a loss where it stood or
 *  once per run (notes/specs/interchange.md, "The four dispositions"). */
function reportedOf(r, format) {
  if (r.disposition === 'degrades') return 'each time';
  if (r.disposition !== 'none') return '';
  if (r.report === 'page') return 'on this page alone: the file\'s reader hands over no trace of it';
  if (r.report !== 'summary') return outsideTheFlow(format, r) ? 'in one line for each name, with its lines' : 'where it stood';
  // The main row of the metadata names the fields it leaves out ("Import loss accounting").
  return r.selectors.from.name === 'Meta' && isMainRow(r) ? 'once per run, in one line that names the fields' : 'once per run, in one line';
}

/**
 * Which files `enscribe import` reads by a table, from the importer's own map of them (EXT_TO_TABLE, and
 * EXT_TO_FORMAT for the table of Pandoc's tree, which reads every other file Pandoc reads), and the names
 * `--from` takes for it (notes/specs/interchange.md, "Which table reads a file"). A table that extends Pandoc's and
 * reads no file would be rows no import reaches: the generator fails on one, naming it. The JATS table is
 * read by `import-jats`, not by a file's name: no line.
 */
function readsLine(format, compiled) {
  const exts = format === 'pandoc' ? Object.keys(EXT_TO_FORMAT).filter((e) => !(e in EXT_TO_TABLE))
    : Object.keys(EXT_TO_TABLE).filter((e) => EXT_TO_TABLE[e] === format);
  if (!(compiled.chain ?? [format]).includes('pandoc')) return '';
  if (!exts.length) throw new Error(`[docs-gen] What translates: the ${format} table extends Pandoc's, and the importer reads no file by it (EXT_TO_TABLE in packages/cli/src/pandoc-import.js): its rows would be rows no import reaches`);
  const list = exts.map(code);
  const named = list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list[0];
  // By the table's name and by Pandoc's for what it reads, whichever the importer reads by this table.
  const names = [format, String(compiled.reader ?? '').replace(/[+-].*$/, '')].filter((n, i, all) => /^\w+$/.test(n) && all.indexOf(n) === i && tableFor('', n) === format).map((n) => code(`--from ${n}`));
  const by = format === 'pandoc' ? ', and any file given a format with `--from` that has no table of its own here' : `, and any file given with ${names.join(' or ')}`;
  return `\`enscribe import\` reads a file by this table when its name ends in ${named}, in capitals or not${by}.\n\n`;
}

/**
 * What `enscribe export --to` writes by a table, from the exporter's own lists: the formats it writes
 * (PANDOC_WRITERS, each with its output's extension) and the table each is written by (exportTableFor). The
 * table of Pandoc's tree is written by every format whose own table extends it. A table that extends Pandoc's
 * and holds export rows of its own that no `--to` writes would be rows no export reaches: the generator fails
 * on one, naming it. The JATS table is written by `export-jats`, not `--to`: no line.
 */
function writesLine(format, compiled) {
  if (format !== 'pandoc' && compiled.extends !== 'pandoc') return '';
  const formats = Object.keys(PANDOC_WRITERS);
  const own = formats.filter((f) => exportTableFor(f) === format);
  const through = format === 'pandoc' ? formats.filter((f) => exportTableFor(f) !== 'pandoc' && INTERCHANGE[exportTableFor(f)]?.extends === 'pandoc') : [];
  if (format !== 'pandoc' && !own.length && (compiled.export ?? []).some((r) => !r.inherited)) {
    throw new Error(`[docs-gen] What translates: the ${format} table holds export rows of its own, and no \`enscribe export --to\` writes by it (PANDOC_WRITERS in packages/cli/src/pandoc-import.js, exportTableFor in packages/cli/src/pandoc-export.js): they would be rows no export reaches`);
  }
  const form = (f) => `${code(`--to ${f}`)} (a ${code('.' + PANDOC_WRITERS[f].extension)})`;
  const and = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs[0]);
  let out = '';
  if (own.length) out += `\`enscribe export\` writes by this table with ${and(own.map(form))}.`;
  if (through.length) out += `${out ? ' ' : ''}\`enscribe export\` with ${and(through.map(form))} writes by the rows of this table too, through the format's own table, which extends it.`;
  return out ? `${out}\n\n` : '';
}

// "At a glance" (#646, step 1; Ariel, 2026-12-13): one row for each construct both sides name, the rows a
// table inherits included, so a reader of one format reads one table. A cell is what the plain case does
// (the best disposition among the construct's rows), then how many of its other cases come through weaker or
// are lost, and whether any is not working yet. The round trip from the other format is not in the tables
// yet (step 2, a field of import rows): its column says so.
const RANK = { maps: 0, choice: 0, degrades: 1, none: 2 };
const ROUND_TRIP_WORDS = { maps: 'maps', degrades: 'degrades', none: 'does not come back' };
function glanceCell(rows, value, words, notYetOf) {
  const cases = rows.filter((r) => value(r) !== undefined);
  if (!cases.length) return '—';
  const best = cases.map(value).reduce((a, b) => (RANK[a] <= RANK[b] ? a : b));
  const degrade = cases.filter((r) => RANK[value(r)] === 1 && RANK[best] < 1).length;
  const lostCases = cases.filter((r) => RANK[value(r)] === 2 && RANK[best] < 2).length;
  let text = words[best];
  const parts = [degrade ? `${degrade} ${degrade === 1 ? 'degrades' : 'degrade'}` : '', lostCases ? `${lostCases} ${lostCases === 1 ? 'is' : 'are'} lost` : ''].filter(Boolean);
  if (parts.length) text += `; of its ${cases.length} cases, ${parts.join(' and ')}`;
  const owners = [...new Set(cases.flatMap((r) => ownersOfMark(notYetOf(r))))];
  const issues = [...owners.filter((o) => o.startsWith('#')).sort(), ...owners.filter((o) => !o.startsWith('#'))];
  return issues.length ? `${text}; **not working yet** in some cases (${issues.join(', ')})` : text;
}
function glanceTable(format, compiled) {
  const label = formatLabel(format);
  // A row a table inherits is registered, and marked, in the table it comes from, however far up its chain.
  const rowFormat = (r) => r.inherited ?? format;
  const elementOf = (sel) => (sel?.name && VOCABULARY[sel.name] ? sel.name : null);
  const exp = compiled.export ?? [];
  const imp = compiled.import ?? [];
  const exported = new Set(exp.map((r) => elementOf(r.selectors.from)).filter(Boolean));
  const imported = new Set(imp.map((r) => elementOf(r.selectors.to)).filter(Boolean));
  const family = (name) => FAMILY_ORDER.findIndex(([fam]) => fam === VOCABULARY[name].semantic_family);
  const names = [...exported].filter((n) => imported.has(n)).sort((a, b) => family(a) - family(b) || a.localeCompare(b));
  if (!names.length) return '';
  // Each construct links to its entry in the Enscribe Shorthand Vocabulary, an alias to its element's; the
  // entries are the members that surface renders, one section each (shorthandSection).
  const entries = new Set(FAMILY_ORDER.flatMap(([fam]) => familyMembers(fam)));
  const linked = (name) => {
    const element = basename(VOCABULARY[name]._sourceFile, '.md');
    if (!entries.has(element)) throw new Error(`[docs-gen] What translates: the construct ${name} of the ${format} table has no entry in the Enscribe Shorthand Vocabulary to link to (its element, ${element}, has no section there)`);
    // No words of its own: a reference prints its target's title where the target has no number (xref.md), so
    // the link shows the entry's title, the element as an author writes it.
    return `<xref @${entryId(element)}>`;
  };
  const rows = names.map((name) => {
    const e = exp.filter((r) => elementOf(r.selectors.from) === name);
    const i = imp.filter((r) => elementOf(r.selectors.to) === name);
    return [linked(name),
      glanceCell(i, (r) => r.disposition, DISPOSITION_WORDS, (r) => notYet(rowFormat(r), 'import', r, [...OUT_CHECKS, ...BACK_CHECKS])),
      glanceCell(e, (r) => r.disposition, DISPOSITION_WORDS, (r) => notYet(rowFormat(r), 'export', r, OUT_CHECKS)),
      glanceCell(e, (r) => r['round-trip'], ROUND_TRIP_WORDS, (r) => notYet(rowFormat(r), 'export', r, BACK_CHECKS)),
      'not measured yet'];
  });
  let out = '<sub-section | At a glance>\n\n';
  const above = (compiled.chain ?? [format]).slice(1);
  out += `One row for each construct both sides have${above.length ? `, the rows of ${above.map(formatLabel).join(' and of ')} included` : ''}. A cell says what the plain case does, then how many of the construct's cases (an attribute, a form, a place) come through weaker or are lost; the tables below say which. "Enscribe, to ${label}, and back" is what comes back when an export is imported again. "${label}, to Enscribe, and back", a file imported and exported again, is not measured yet. A construct only one side has is in the tables below.\n\n`;
  out += mdTable(['Construct', `${label} to Enscribe`, `Enscribe to ${label}`, `Enscribe, to ${label}, and back`, `${label}, to Enscribe, and back`], rows) + '\n';
  return out;
}

/**
 * The site's repository address: the website master's `<config repo>`, read as the site build reads it (the
 * master through the document pipeline, then its config; static-website.js). The issue numbers of "What
 * translates" link to it; a master with none makes the generator fail, since the page would print numbers it
 * cannot link.
 */
function siteRepository() {
  const source = readFileSync(join(DOCS, 'index.emd'), 'utf8');
  const proc = buildDocumentPipeline({ assetsDir: DOCS });
  const file = new VFile({ path: 'index.emd', value: source });
  proc.runSync(proc.parse(source), file);
  const repo = file.data?.[ENSCRIBE_CONFIG]?.get?.('repo');
  if (!repo) throw new Error('[docs-gen] What translates: the website master (docs-source/index.emd) holds no <config repo=…>, so the issue numbers the page prints cannot link to their issues');
  return String(repo).replace(/\/+$/, '');
}

/**
 * Every issue number the page prints (`#496`) as a link to that issue at the site's repository address. A
 * number inside a code span is left as typed (a code span shows its text as written); a code span is a run of
 * backticks and the next run of the same length, as Markdown reads it (the same rule esc() follows). In a
 * table row the link's own pipe is written `\|`, as a tag's pipe in a cell is. Returns the page and the count.
 */
function linkIssues(page, repo) {
  let linked = 0;
  const lines = page.split('\n').map((line) => {
    const pipe = line.startsWith('|') ? '\\|' : '|';
    let out = '', i = 0;
    const text = (t) => t.replace(/#(\d+)/g, (_, n) => { linked++; return `<a href="${repo}/issues/${n}" ${pipe} #${n}>`; });
    for (;;) {
      const m = /`+/.exec(line.slice(i));
      if (!m) { out += text(line.slice(i)); break; }
      const start = i + m.index, run = m[0], close = line.indexOf(run, start + run.length);
      if (close === -1) { out += text(line.slice(i)); break; }
      out += text(line.slice(i, start)) + line.slice(start, close + run.length);
      i = close + run.length;
    }
    return out;
  });
  return { page: lines.join('\n'), linked };
}

/**
 * A part's rows (a family of the vocabulary, or a part of the document), as the page shows them
 * (notes/specs/documentation.md, the page table): a table for each disposition, in the legend's order,
 * under its label, a bold line; each table only with the columns that hold something in at least one of
 * its rows. A row: { disposition, cells }, its cells in the order of `headers`. Reads only the rows' own
 * fields, the same for every format and both directions. A row of a disposition the legend does not name
 * would be left off the page: the generator fails on one.
 */
function partTables(headers, rows) {
  const unknown = rows.filter((r) => !DISPOSITIONS.some((d) => d.key === r.disposition));
  if (unknown.length) throw new Error(`[docs-gen] What translates: a row whose disposition the legend does not name (${unknown.map((r) => r.disposition).join(', ')}) would be left off the page`);
  let out = '';
  for (const d of DISPOSITIONS) {
    const rs = rows.filter((r) => r.disposition === d.key);
    if (!rs.length) continue;
    const keep = headers.map((_, i) => rs.some((r) => String(r.cells[i] ?? '').trim() !== ''));
    out += `**${labelOf(d.key)}**\n\n`;
    out += mdTable(headers.filter((_, i) => keep[i]), rs.map((r) => r.cells.filter((_, i) => keep[i]))) + '\n';
  }
  return out;
}

// The known problems of each format's import and export (reply 29-86; notes/specs/documentation.md, "What translates"):
// hand-written in docs-gen/known-problems.json, one plain line each, in a reader's words and with no issue number. Each
// format's list closes its section; the list `all` stands in a section of its own after the formats. Each list stands
// as two short lists, by each line's group, in this order (reply 29-100). A line's `upstream`, the outside program at
// fault (replies 29-103 and 29-104), is for the people who keep the file: the page does not print it.
const KNOWN_PROBLEMS = JSON.parse(readFileSync(new URL('./known-problems.json', import.meta.url), 'utf8'));
const PROBLEM_GROUPS = [['basic', 'Basic things that do not work'], ['rare', 'Rare cases']];
for (const [key, lines] of Object.entries(KNOWN_PROBLEMS)) {
  if (!Array.isArray(lines)) continue;
  for (const p of lines) {
    if (!PROBLEM_GROUPS.some(([group]) => group === p.group)) throw new Error(`[docs-gen] known-problems.json: the line of #${p.issue} in "${key}" has the group ${JSON.stringify(p.group)}, not "basic" or "rare"`);
    if (p.upstream !== undefined && !/^[a-z][a-z0-9-]*$/.test(p.upstream)) throw new Error(`[docs-gen] known-problems.json: the line of #${p.issue} in "${key}" names the program ${JSON.stringify(p.upstream)}, not a plain lower-case name`);
  }
}
// A line's `key`, which a registry of known failures names as an owner (packages/cli/test/known-problem.js; reply
// 29-106): a plain name, held by one line only.
const PROBLEM_KEYS = Object.values(KNOWN_PROBLEMS).filter(Array.isArray).flat().map((p) => p.key).filter((k) => k !== undefined);
for (const k of PROBLEM_KEYS) {
  if (!/^[a-z][a-z0-9-]*$/.test(k)) throw new Error(`[docs-gen] known-problems.json: the key ${JSON.stringify(k)} is not a plain lower-case name`);
  if (PROBLEM_KEYS.indexOf(k) !== PROBLEM_KEYS.lastIndexOf(k)) throw new Error(`[docs-gen] known-problems.json: two lines have the key "${k}"`);
}
/** A list of known problems, with its opening words where the file gives some, as a short list for each group under a
 *  heading of the tag given (`sub-sub-section` in a format's section), or nothing. */
function knownProblemsList(key, heading) {
  const lines = KNOWN_PROBLEMS[key] ?? [];
  if (!lines.length) return '';
  const intro = KNOWN_PROBLEMS.intro?.[key];
  return (intro ? `${intro}\n\n` : '') + PROBLEM_GROUPS.map(([group, title]) => {
    const these = lines.filter((p) => p.group === group);
    return these.length ? `<${heading} | ${title}>\n\n` + these.map((p) => `- ${p.line}`).join('\n') + '\n\n' : '';
  }).join('');
}

/** The issues that will make a row work, or "a known problem", where the registry marks it (notYet), else nothing. */
const issuesOf = (mark) => ownersOfMark(mark).join(', ');

function buildInterchangeEmd() {
  // Messages, variants and option descriptions are written for the page: every tag name in them is in
  // a code span, so they pass through as written (the docs-clean guard fails a stray tag).
  const cell = (s) => String(s ?? '');
  const sel = (s) => (s === 'text' ? 'its words only' : code(s));
  // A row of a kind with no element says what an author sees, in its own sentence, by its `word` (interchange.md, "A file").
  const lost = (t, r) => [r.message, r.word ? `It comes in as a paragraph headed ${r.word}, without a number.` : '', r.limit ? `(${LIMIT_WORDS[r.limit](t)})` : ''].filter(Boolean).join(' ');
  const caseOf = (r) => [r.variant, r.vocabulary ? `no vocabulary file: ${r.vocabulary}` : ''].filter(Boolean).join('; ');
  const backOf = (format, r) => (r['round-trip'] === undefined ? ''
    : r['round-trip'] === 'none' ? 'nothing (does not translate)'
      : marked(`${sel(r.back)} (${DISPOSITION_WORDS[r['round-trip']]})`, notYet(format, 'export', r, BACK_CHECKS)));

  let out = '<meta type=article slug=interchange>\n<title | What translates>\n';
  out += '<subtitle | Every construct, format by format: what it becomes, and what is lost>\n';
  out += '<author | Generated from the disposition tables (docs-gen/generate-docs.mjs)>\n</meta>\n\n';
  out += '<config toc toc-location=right number-tables=false />\n\n';
  out += 'Import and export do not aim at complete fidelity. They aim at a practical level of function, and an honest list of what does not translate. This page is that list. It is generated from the disposition tables, one per format, and a test runs every row of them through its converter.\n\n';
  // Why something did not come in or go out (replies 29-101 and 29-103; notes/specs/documentation.md, "What translates").
  out += 'If something in your file did not come in, or did not go out: Enscribe reads LaTeX, Markdown, Quarto and Word through Pandoc, and writes LaTeX and Quarto through it, so it goes as far as Pandoc goes. What Pandoc does not read or write is not planned. The problems known today are listed at the end of each format\'s section, the basic ones first. JATS is different: Enscribe reads and writes it with its own code.\n\n';
  out += 'A row says what the two formats allow. Where Enscribe does not do that yet, the row names the issue that will make it work, in the column "Not working yet"; on an export, the mark **not working yet** beside "After a round trip" is about what comes back.\n\n';
  out += 'In each part, the rows stand in a table for each disposition, in this order, each under its label:\n\n';
  out += mdTable(['Label', 'What it means'], DISPOSITIONS.map((d) => [labelOf(d.key), d.means])) + '\n';
  out += 'A format that Pandoc reads (Markdown, Quarto, R Markdown, LaTeX, Word and the rest) is imported through Pandoc\'s tree: by the rows of the table of Pandoc\'s tree, and by those of a table of its own, where it has one.\n\n';
  out += 'How a document is exported, and how to read what a run prints, is on the page <a import-export | How import and export work>.\n\n';
  out += 'A construct is named the way the tables name it: an element, then a test of its attributes or classes in brackets. `note[position=margin]` is a `<note>` whose `position` is `margin`; `Div.callout-note` is a node with the class `callout-note`. "After a round trip" is what comes back when the export is imported again: it **maps** only when the same construct comes back and the two documents render the same.\n\n';

  // A table that extends another is listed after it ("`extends`", notes/specs/interchange.md).
  const tables = Object.entries(INTERCHANGE);
  const after = (name) => tables.filter(([, x]) => x.extends === name).flatMap((e) => [e, ...after(e[0])]);
  const inOrder = tables.filter(([, x]) => !x.extends).flatMap((e) => [e, ...after(e[0])]);
  for (const [format, compiled] of inOrder) {
    // A table's own rows: those a table inherits are listed with the table they come from ("`extends`",
    // notes/specs/interchange.md). A table with no rows of its own lists nothing.
    const t = { ...compiled, export: (compiled.export ?? []).filter((r) => !r.inherited), import: (compiled.import ?? []).filter((r) => !r.inherited) };
    if (!t.export.length && !t.import.length) continue;
    out += `<section | ${t.name}>\n\n`;
    out += readsLine(format, compiled);
    out += writesLine(format, compiled);
    // A table that extends another: how its files are read, and its labels ("`extends`", "`reader`",
    // "`labels`", notes/specs/interchange.md). Its other rows are the extended table's, listed there.
    // Every table up its chain applies (R Markdown is read through Quarto, and so through Pandoc's tree).
    const glance = glanceTable(format, compiled);
    if (compiled.extends) {
      const above = (compiled.chain ?? [format, compiled.extends]).slice(1);
      const through = above.map((f, i) => (i === above.length - 1 ? INTERCHANGE[f].name : formatLabel(f))).join(', and so through ');
      const rest = `list ${formatLabel(format)}'s own rows, and those of ${above.map(formatLabel).join(' and of ')} are listed in ${above.length > 1 ? 'their sections' : 'its section'}.`;
      out += `${formatLabel(format)} is read through ${through}: every row of ${above.length > 1 ? 'those tables' : 'that table'} applies. ${glance ? `"At a glance" counts them in; the tables after it ${rest}` : `The tables below ${rest}`}`;
      out += compiled.reader ? ` Pandoc reads it with the reader ${code(compiled.reader)}.\n\n` : '\n\n';
    }
    out += glance;
    // A table's labels: a map, `target`, or both, the map first (the R Markdown table's, #838), read by labelRules.
    const { map, target } = labelRules(compiled.labels);
    if (compiled.extends && (target || Object.keys(map ?? {}).length)) {
      out += `<sub-section | Labels>\n\n`;
      if (target && !map) {
        out += `Each label is renamed by the element it names: that element's prefix (a display's ${code('eqn:')}, a theorem's ${code('thm:')}), then the label after its own first colon (${code('eq:newton')} on a display is ${code('eqn:newton')}). References and links to it follow.\n\n`;
      }
      const labels = Object.entries(map ?? {});
      if (labels.length) {
        out += `A label's prefix is renamed, on ids, on the targets of references and on links to an id: ${formatLabel(format)}'s on the left, Enscribe's on the right.\n\n`;
        out += mdTable([formatLabel(format), 'Enscribe'], labels.map(([theirs, ours]) => [code(theirs), ours === null ? 'nothing: a kind Enscribe has no element for, so a reference to it shows as missing' : code(ours)])) + '\n';
        // Two of the format's prefixes may give one of Enscribe's ("`labels`", interchange.md): an export writes the last.
        const shared = [...new Set(labels.map(([, ours]) => ours).filter((ours, i, all) => ours !== null && all.indexOf(ours) !== i))];
        // Which one an export writes is said only of a table with an export (R Markdown has none).
        if (shared.length) out += `Where several of ${formatLabel(format)}'s prefixes give one of Enscribe's (${shared.map(code).join(', ')}), Enscribe has one kind for them${t.export?.length ? ', and an export writes the last of them' : ''}.\n\n`;
      }
      if (target && map) {
        out += `Every other label is renamed by the element it names: that element's prefix (a display's ${code('eqn:')}, a section's ${code('sec:')}), then the label after its own first colon (${code('eq:cooling')} on a display is ${code('eqn:cooling')}, a section's ${code('methods')} is ${code('sec:methods')}). References and links to it follow.\n\n`;
      }
    }
    if (t.export?.length) {
      out += `<sub-section | From Enscribe to ${formatLabel(format)}>\n\n`;
      // What the export writes as typed and the format's tools decide, said once ("`export-note`").
      if (compiled['export-note']) out += `${compiled['export-note']}\n\n`;
      const famOf = (r) => VOCABULARY[r.selectors.from.name]?.semantic_family ?? null;
      const groups = [...FAMILY_ORDER.map(([fam, title]) => [title, t.export.filter((r) => famOf(r) === fam)]),
        ['Constructs with no vocabulary file', t.export.filter((r) => famOf(r) === null)]];
      // Each group's title is a heading, one level under the direction's, so the page has a real
      // outline (and the table of contents lists the groups).
      for (const [title, rows] of groups) {
        if (!rows.length) continue;
        out += `<sub-sub-section | ${title}>\n\n`;
        out += partTables(['Enscribe', 'Case', formatLabel(format), 'Not working yet', 'What is lost', 'After a round trip'],
          rows.map((r) => ({ disposition: r.disposition, cells: [sel(r.from), cell(caseOf(r)), r.to ? sel(r.to) : '—', issuesOf(notYet(format, 'export', r, OUT_CHECKS)), cell(lost(t, r)), backOf(format, r)] })));
      }
    }
    if (t.import?.length) {
      out += `<sub-section | From ${formatLabel(format)} to Enscribe>\n\n`;
      // What is about the reading of the file, not about a construct, said once ("`import-note`").
      if (compiled['import-note']) out += `${compiled['import-note']}\n\n`;
      // Before the groups: after the last group's heading it would read as part of that group.
      out += (compiled.chain ?? [format]).some((f) => PRINTS_FROM_TABLE.has(f))
        ? '"Reported" is how the table says a loss is reported: the importer prints each loss in its row\'s own words, once for each node, or once in the run; what a reader leaves out of its tree, once for each name, with where it stood.\n\n'
        : '"Reported" is how the table says a loss is to be reported. The converters do not print from the table yet.\n\n';
      for (const [title, frames] of importRegions(format, t)) {
        const rows = t.import.filter((r) => frames.includes(r.frame));
        if (!rows.length) continue;
        out += `<sub-sub-section | ${title}>\n\n`;
        out += partTables([formatLabel(format), 'Case', 'Enscribe', 'Not working yet', 'What is lost', 'Reported'],
          rows.map((r) => ({ disposition: r.disposition, cells: [sel(r.from), cell(r.variant), r.to ? sel(r.to) : '—', issuesOf(notYet(format, 'import', r, [...OUT_CHECKS, ...BACK_CHECKS])), cell(lost(t, r)), reportedOf(r, format)] })));
      }
    }
    // A choice of the exporter's (a flag or a pin picks it, once they are built), and a choice that follows
    // a setting of the document, whose options are all in use (interchange.md, "Choices").
    const choices = Object.entries(t.choices ?? {}).filter(([, c]) => c.follows === undefined);
    const following = Object.entries(t.choices ?? {}).filter(([, c]) => c.follows !== undefined);
    const rowsOf = (key) => [...(t.export ?? []), ...(t.import ?? [])].filter((r) => r.choice === key).map((r) => code(r.from)).filter((v, i, a) => a.indexOf(v) === i).join(', ');
    if (choices.length || following.length) out += `<sub-section | Choices>\n\n`;
    if (choices.length) {
      out += `Where several targets are reasonable, the table names a choice. Each is shown here as what Enscribe writes today.\n\n`;
      out += mdTable(['Choice', 'What Enscribe writes', 'For'], choices.map(([key, c]) => [code(key), cell(c.options[c.default].description), rowsOf(key)])) + '\n';
      out += `<sub-sub-section | Other targets, which cannot be selected yet>\n\n`;
      out += mdTable(['Choice', 'Other target'], choices.flatMap(([key, c]) =>
        Object.entries(c.options).filter(([v]) => v !== c.default).map(([, o]) => [code(key), cell(o.description)]))) + '\n';
    }
    for (const [key, c] of following) {
      out += `The choice ${code(key)} (for ${rowsOf(key)}) follows the document's ${code(c.follows)}: the document's value picks what Enscribe writes. Where the document sets none, the render's default value picks it.\n\n`;
      out += mdTable([`The document's ${code(c.follows)}`, 'What Enscribe writes'], [
        // An option no value names is reached only as "any other", the row below (#492: LaTeX's author-year style).
        ...Object.entries(c.options).filter(([, o]) => o.for.length).map(([name, o]) => [o.for.map(code).join(', ') + (name === c.default ? ' (the default)' : ''), cell(o.description)]),
        // A choice that follows a setting of the render takes the value the render takes (pandoc-export.js, RENDER_SETTINGS):
        // a value the render does not take is the render's default, as the page shows it, and the render says so.
        ...(c.follows ? [['a value the page does not take', cell(`as the page's default, ${c.options[c.default].description}; the render says so, and the export does not`)]] : []),
        [c.follows ? 'any other the page takes' : 'any other', cell(`${c.options[c.unmatched].description}, and the run says: ${c.message}`)],
      ]) + '\n';
    }
    const problems = knownProblemsList(format, 'sub-sub-section');
    if (problems) out += `<sub-section | Known problems>\n\n${problems}`;
  }
  const everywhere = knownProblemsList('all', 'sub-section');
  if (everywhere) out += `<section | Known problems in every format>\n\n${everywhere}`;
  return out;
}

// eHTML vocabulary section: one-line Specification + Examples.
function ehtmlSection(name) {
  const el = VOCABULARY[name];
  const jatsStr = jatsTarget(name);
  let out = `<section #eh-${name} | ${code('<' + name + '>')}>\n\n`;
  out += `<sub-section | Specification>\n\n`;
  out += `${code('category')} ${code(el.category ?? '—')} · eHTML ${code('<' + (el.html_output?.element ?? name) + '>')} · JATS ${jatsStr} · ${code('content')} ${code(contentWord(el))} → ${code('<' + (el.content?.becomes ?? 'children') + '>')}\n\n`;
  const rows = argumentRows(el);
  if (rows.length) {
    out += mdTable(['attribute', 'kind', 'values / default', 'notes'], rows) + '\n';
  } else {
    out += `*No kwargs or boolean flags.*\n\n`;
  }
  const produced = ['canonical ' + code('<' + name + '>')];
  if (MARKDOWN_FORM_OF.has(name)) produced.push('markdown ' + esc(MARKDOWN_FORM_OF.get(name).shown));
  out += `Produced by: ${produced.join('; ')}.\n\n`;
  out += `${inHtmlLine(el)}\n\n`;
  const ex = elementExamples(name, 'eh');
  if (ex) out += `<sub-section | Examples>\n\n` + ex;
  if (name === PREFIX_WORDS_ENTRY) out += xrefWordsSection();
  return out;
}

// How an element is written in HTML: the paragraph "In HTML" of its section, one fact a sentence, read from its
// vocabulary entry (documentation.md, rule 10, states the rule; #933).
function inHtmlLine(el) {
  if (!el.html_name) return 'In HTML: an author does not write it. Enscribe makes it.';
  const attrs = el.enscribe_attributes ?? {};
  const words = (attrs.positional ?? []).map((p) => p.name);
  // A caption, a title or a name is always a child tag in HTML (ehtml-spelling.md, "What a tag carries"): the
  // settings the engine calls content (CONTENT_ATTRIBUTES' rule, `role: content` with `lifts_to_child`).
  const children = Object.entries(attrs.kwargs ?? {}).filter(([, d]) => d.role === 'content' && d.lifts_to_child);
  // The document's root tag says what `type=` on `<meta>` says in the shorthand (ehtml-spelling.md, "A document").
  const rootSays = el === VOCABULARY.meta ? 'type' : null;
  const settings = Object.keys(attrs.kwargs ?? {}).filter((k) => !words.includes(k) && k !== el.html_key
    && k !== rootSays && !children.some(([c]) => c === k));
  // A flag that declares its own name is written as that name, not as an attribute (SPEC.md, `html_name`): a list's
  // `ordered` is `<ol>`.
  const allFlags = Object.keys(attrs.booleans ?? {});
  const namedFlags = allFlags.filter((f) => attrs.booleans[f].html_name);
  const flags = allFlags.filter((f) => !attrs.booleans[f].html_name);
  const said = [`In HTML: ${code('<' + el.html_name + '>')}.`];
  if (el.html_name_whole) {
    said.push(`Where HTML would end it before its closing tag, it is written ${code('<' + el.html_name_whole + '>')}.`);
  }
  if (el.authoring === 'generated') said.push('Enscribe makes what it holds.');
  for (const f of namedFlags) {
    said.push(`With its flag ${code(f)} on, it is written ${code('<' + attrs.booleans[f].html_name + '>')}.`);
  }
  const nouns = [flags.length && (namedFlags.length ? 'other flags' : 'flags'), settings.length && 'settings']
    .filter(Boolean);
  if (nouns.length) said.push(`Its ${nouns.join(' and ')} are attributes of the same names.`);
  if (flags.length) said.push(`A flag that is off has the value false: ${code(flags[0] + '="false"')}.`);
  if (rootSays) {
    const roots = orList(rootNames().map((n) => code('<' + n + '>')));
    said.push(`Its ${code(rootSays)} is not an attribute: the document's root tag says it, ${roots}.`);
  }
  if (children.length) {
    const tags = children.map(([, d]) => code('<' + VOCABULARY[d.lifts_to_child].html_name + '>'));
    said.push(children.length === 1 ? `Its ${children[0][0]} is a child tag, ${tags[0]}.`
      : `Its ${andList(children.map(([c]) => c))} are child tags, ${andList(tags)}.`);
  }
  for (const w of words) said.push(`The shorthand's bare word is the attribute ${code(w)}.`);
  if (el.html_key) said.push(`The id the reference points to is the attribute ${code(el.html_key)}.`);
  if (el.html_words === 'arguments') {
    said.push("Its citation items are the tag's words, between its opening and closing tags.");
  }
  // A kind is an expansion that sets one setting, read as the reader reads it (read-elements.js, NAMES): the element,
  // the setting, its value (`book-part type="chapter"`). Another expansion is a second name in the shorthand only.
  const expansions = (el.shorthand_expansions ?? [])
    .map((k) => ({ k, m: /^(\S+) (\S+)="([^"]*)"$/.exec(k.expands_to) })).filter(({ m }) => m);
  const named = expansions.filter(({ k }) => k.html_name);
  const unnamed = expansions.filter(({ k }) => !k.html_name);
  const written = ({ m }) => code(`<${el.html_name} ${m[2]}="${m[3]}">`);
  if (named.length) {
    said.push(`Its kinds have tags of their own: ${named.map(({ k }) => code('<' + k.html_name + '>')).join(', ')}.`);
    said.push(`${code('<' + named[0].k.html_name + '>')} means the same as ${written(named[0])}.`);
  }
  for (const u of unnamed) {
    said.push(`The kind ${code(u.k.shorthand)} has no tag of its own: it is written ${written(u)}.`);
  }
  return said.join(' ');
}

const andList = (xs) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const orList = (xs) => (xs.length < 3 ? xs.join(' or ') : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`);

// AUTHORING GUIDE section (lighter): role line + ONE example, no argument tables.
function guideSection(name) {
  const el = VOCABULARY[name];
  let out = `<section #ag-${name} | ${taughtTitle(name)}>\n\n`;
  out += `Compiles to eHTML ${code('<' + (el.html_output?.element ?? name) + '>')}`;
  if (MARKDOWN_FORM_OF.has(name)) out += `; markdown ${esc(MARKDOWN_FORM_OF.get(name).shown)}`;
  out += `.\n\n`;
  const exs = el.shorthand_examples ?? [];
  if (exs.length) out += exampleBlock(`ag-${name}-1`, exs[0].source, exs[0].notes);
  // #447: the <config> teaching entry links the full options reference (its own generated chapter —
  // GENERATED_CHAPTERS). A <xref>, not a raw href: the registry realizes the link to the owning
  // chapter's page under each surface's URL scheme, so the one authored link works on both.
  if (name === 'config') out += 'The complete option reference: <xref @sec:config-options>.\n\n';
  return out;
}

// ── chapter tails (CHAPTER_EXTRAS) ────────────────────────────────────────────
// ONE per-(surface slug, chapter) extra-section mechanism for a passage the per-element template
// cannot write: the math environments (read from the engine) and the footnote sigil's entry.
// The passage that demonstrated citation failures (#395 D1b, documentation.md rule 7) rode this
// hook until #808; it is now the last section of the hand-written chapter "Citations", its one
// home, and the generator keeps no prose for it.
// ── the <config> options reference (generated from config-options-doc.js) ──────────────────────────
// The gap Ariel found (twice): config-options-doc.js was built to be published (38 keys, 8 families,
// guarded in lockstep with CONFIG_KWARGS) but first rendered into no page, and then (#441) only as the
// unlinked tail of the Declarations & metadata chapter — no nav entry, no cross-link, effectively
// unfindable (#447). It is now its OWN Authoring Guide chapter (GENERATED_CHAPTERS below), placed right
// after Declarations & metadata — grouped by CONFIG_FAMILIES, one table per family. The wrapping
// section carries the colon-id `sec:config-options` so the #ag-config teaching entry points here with a
// `<xref>`: the cross-reference registry realizes the link to the owning chapter's page under EACH
// surface's URL scheme (static `<stem>.html#anchor`, live `?chapter=<stem>#anchor`), where a raw href
// could serve only one. RESERVED keys (accepted by the gate but with no consumer yet) are OMITTED from
// the tables — a reader should not be told about keys that do nothing — and listed once in a trailing
// note so the option count reconciles. The xref-prefix-* wildcard rides its declared family. Generated,
// so check-docs-fresh guards it against drift from the source.
function buildConfigOptionsEmd() {
  const cell = (s) => esc(String(s ?? '—'));   // esc <> for prose (mdTable escapes a value's pipes)
  const valuesOf = (e) => e.type === 'boolean' ? 'true | false' : (e.values ? cell(e.values) : '—');
  const rowOf = (e, name = e.key) => [code(name), valuesOf(e), cell(e.default), e.scope, cell(e.description)];

  const live = CONFIG_OPTIONS_DOC.filter((e) => !e.reserved);
  const reserved = CONFIG_OPTIONS_DOC.filter((e) => e.reserved);

  let out = '<section #sec:config-options | All document `<config>` options>\n\n';
  out += 'The complete set of document-level `<config>` settings, grouped by concern — the reference behind the common keys the Declarations & metadata chapter teaches. It is generated from the config source, so it cannot drift. `book-only` keys apply to a `<meta type=book>` document, `website-only` keys to a `<meta type=website>` master; the rest apply to any document.\n\n';
  for (const fam of CONFIG_FAMILIES) {
    const rows = live.filter((e) => e.family === fam).map((e) => rowOf(e));
    if (CONFIG_WILDCARD_DOC.family === fam) rows.push(rowOf(CONFIG_WILDCARD_DOC, CONFIG_WILDCARD_DOC.pattern));
    if (rows.length === 0) continue;
    out += `**${fam}**\n\n`;
    out += mdTable(['Option', 'Values', 'Default', 'Scope', 'Description'], rows) + '\n';
  }
  if (reserved.length) {
    out += `*Reserved — accepted by the config gate but with no consumer yet (no effect): ${reserved.map((e) => code(e.key)).join(', ')}. Listed here only so the option count reconciles.*\n`;
  }
  return out;
}

// The chapter "What Markdown works" (#817; documentation.md, the page table): what Enscribe does with each Markdown
// form an author is likely to type, read from the one list of them (core/markdown-forms.js), which a guard holds
// (packages/enscribe/test/markdown-forms.test.js), so the page says only what Enscribe does. Four groups, each a
// table of what the author types and what happens; a row a ruling will change says so, with the ruling's issue.
// The paragraph above the tables is Ariel's to write (reply 40): until he writes it, a plain sentence stands there.
const MARKDOWN_WORKS_PARAGRAPH = 'This chapter shows what Enscribe does with each Markdown form an author is likely to type.';
const MARKDOWN_WORKS_GROUPS = [
  { id: 'works', title: 'Works', has: (row) => row.happens === 'works' && !row.ruled },
  { id: 'ruled', title: 'Works today, and a ruling will change it', has: (row) => row.happens === 'works' && row.ruled },
  { id: 'differs', title: 'Works differently', has: (row) => row.happens === 'differs' },
  { id: 'as-typed', title: 'Shown as typed', has: (row) => row.happens === 'as-typed' },
];
// A row's tip, as the run says it for the row's first example: its words in Markdown, from the message itself, so the
// page shows exactly what the run says (the guard holds the run to the row).
function tipOfRow(row) {
  const proc = buildDocumentPipeline({ assetsDir: DOCS });
  const file = proc.processSync(new VFile({ value: row.type[0].endsWith('\n') ? row.type[0] : `${row.type[0]}\n` }));
  const said = file.messages.find((m) => m.tip === row.tip);
  if (!said) throw new Error(`generate-docs: "What Markdown works": the run says no tip "${row.tip}" for the row "${row.id}"`);
  return said.markdown;
}
function buildMarkdownWorksEmd() {
  const happens = (row) => esc(row.says) + (row.ruled ? `. A ruling will change it (#${row.ruled}).` : '')
    + (row.tip ? `. The run says: ${esc(tipOfRow(row))}` : '');
  let out = '<section #sec:markdown-works | What Markdown works>\n\n' + MARKDOWN_WORKS_PARAGRAPH + '\n\n';
  for (const group of MARKDOWN_WORKS_GROUPS) {
    const rows = MARKDOWN_FORMS.filter(group.has);
    if (!rows.length) throw new Error(`generate-docs: "What Markdown works" has no row for the group "${group.title}"`);
    out += `<sub-section #sec:markdown-works-${group.id} | ${group.title}>\n\n`;
    out += mdTable(['You type', 'What happens'], rows.map((row) => [esc(row.shown), happens(row)])) + '\n';
  }
  return linkIssues(out, siteRepository()).page;
}

// #447: generated STANDALONE chapters — generator-emitted pages that are not family chapters, spliced
// into a surface's nav order after a named sibling (`after`, a chapter fslug) so each sits beside the
// teaching it backs. The <config> options reference is the one member: as the Declarations & metadata
// chapter's tail (#441) it was effectively unfindable — no nav entry, no cross-link, only the last item
// of a 31-entry on-this-page rail. As its own chapter right after Declarations & metadata the linear
// reading order is unchanged (only the page boundary is new), the guide nav lists it, and — being
// generator output in a guarded surface dir — check-docs-fresh covers it exactly like a family chapter.
const GENERATED_CHAPTERS = {
  'authoring-guide': [
    { after: 'declarations-and-metadata', fslug: 'config-options', title: 'Config options',
      content: buildConfigOptionsEmd() },
    { after: 'primary-prose', fslug: 'what-markdown-works', title: 'What Markdown works',
      content: buildMarkdownWorksEmd() },
  ],
};

// #543: the environments passage of the Mathematical Typesetting chapter. Its words and its
// shorthands are read from the one table of them (core/math-environments.js), so the page lists
// exactly what the language accepts.
function mathEnvironmentsPassage() {
  const words = [...MATH_ENVIRONMENTS.keys()].map(code).join(', ');
  const tags = MATH_ENVIRONMENT_TAGS.map((t) => code(`<${t}>`));
  const tagList = `${tags.slice(0, -1).join(', ')} and ${tags[tags.length - 1]}`;
  const sample = '<math align>\nx &= a + b \\\\\n  &= c\n</math>';
  return `<section #ag-math-environments | Environments>

A display names its LaTeX environment as the first word of its tag: \`<math align>\` …
\`</math>\`. Its content is that environment's body. The rows of \`align\` below line up
at their equals signs, and each \`\\\\\` ends a row. The display still has one number.

${exampleBlock('ag-math-environments-1', sample, null)}The words are ${words}. With no word, the display is ${code(DEFAULT_MATH_ENVIRONMENT)}.
A starred environment is the word with ${code('-numbered')}: ${code('<math align*>')} is
${code('<math align -numbered>')}.

These environments keep a tag of their own, as shorthands: ${tagList}.
${code('<align>')} … ${code('</align>')} is ${code('<math align>')} … ${code('</math>')}, and so on.
Any other environment is named by its word.

The sign ${code('<$$ … $$>')} takes no word. Everything between its two signs is the formula,
so a ${code('|')} in it is part of the formula: ${code('<$$ P(A | B) = 1 $$>')}.
To name an environment, give a label or add a class, write the tag ${code('<math>')}.
`;
}

const CHAPTER_EXTRAS = {
  'authoring-guide': {
    'mathematical-typesetting': mathEnvironmentsPassage(),
    // The footnote sigil rides the 'sigil-tag-shorthand' sub-chapter of the split 'notation' family.
    'sigil-tag-shorthand': `<section #ag-footnote-sigil | The \`<^ …>\` footnote sigil>

The sigil shorthand forms have one sibling from another chapter: the footnote sigil. It is
listed here because this chapter is where the sigil forms live side by side.

<code language=${ENSCRIBE_LANGUAGE} #code:ag-caret-1>
A claim<^ A footnote written with the sigil.>.
</code>

<minipage #mp:ag-caret-1 -numbered>
A claim<^ A footnote written with the sigil.>.
</minipage>

*The \`^\` sigil (#416): the native footnote, sugar for \`<note | …>\` —
\`<^ x>\` and \`<note | x>\` produce byte-identical output. Content-only (no
id or attributes inside the sigil); see \`<note>\` in the Aside chapter for
the attributed and long forms, numbering, and margin placement.*
`,
  },
};

// ── page + index emitters ────────────────────────────────────────────────────

function familyChapter(fam, title, sectionFn, extraSection, { keep = null, intro = null } = {}) {
  // `keep` selects a SUBSET of the family's members (a split chapter), `intro` overrides the family
  // opener — both used only where a surface splits one family into more than one chapter (see FAMILY_SPLITS).
  const members = familyMembers(fam).filter((n) => !keep || keep(n));
  let out = `${intro ?? FAMILY_INTRO[fam] ?? ''}\n\n`;
  out += members.map(sectionFn).join('\n');
  if (extraSection) out += '\n' + extraSection;
  // #411: a chapter whose previews cite needs the docs example library on the page —
  // the sealed previews resolve against it through the seal's citation read-through.
  // (Multiple <data> libraries on a page merge into one registry, so this coexists
  // with a library a chapter carries of its own.)
  if (/<minipage[^>]*>[\s\S]*?<cite\b[\s\S]*?<\/minipage>/.test(out)) {
    out += `\n${DOCS_EXAMPLE_LIBRARY}\n`;
  }
  return out;
}

function bookIndex({ slug, title, subtitle, introChapter = null, chapters, extraChapters = [] }) {
  let out = `<meta type=book slug=${slug}>\n<title | ${title}>\n<subtitle | ${subtitle}>\n<author>\n<name | Generated from the Enscribe vocabulary source (docs-gen/generate-docs.mjs)>\n</author>\n</meta>\n\n`;
  // The book cover renders a fixed template (book-scaffold.js coverBodyHtml), not authored body
  // prose, so a shared teaching lives in a real leading CHAPTER, not on the cover (#230/boolean-docs).
  if (introChapter) out += `<chapter src="${introChapter[0]}" | ${introChapter[1]}>\n`;
  // `chapters` is the surface's effective chapter list (FAMILY_ORDER with any split family expanded).
  for (const { fslug, title: ctitle } of chapters) out += `<chapter src="${fslug}.emd" | ${ctitle}>\n`;
  for (const [src, ctitle] of extraChapters) out += `<chapter src="${src}" | ${ctitle}>\n`;
  return out;
}

/**
 * Write a generated page, through `enscribe lower`'s own step (documentation.md §"Every page in signs"). What the
 * parser's gate or the writer says about the page (a form with no source, a tag the gate does not know) stops the
 * generator, naming the page: a page `lower` cannot write is a fault of the template or of the writer, never mended
 * in the written page.
 */
function writeFile(dir, file, content) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, file);
  const run = new VFile({ path, value: content });
  const page = rewriteSource(content.replace(/\n{3,}/g, '\n\n'), { command: 'lower', file: run });
  if (run.messages.length) {
    throw new Error(`generate-docs: \`enscribe lower\` reports on ${path}:\n${run.messages.map((m) => `  ${m.line ?? '?'}:${m.column ?? '?'} ${m.reason}`).join('\n')}`);
  }
  writeFileSync(path, page.replace(/\s+$/, '') + '\n', 'utf8');
}

// ── main ─────────────────────────────────────────────────────────────────────

const surfaces = [
  {
    dir: join(DOCS, 'enscribe_vocabulary'), slug: 'enscribe-vocabulary',
    title: 'The Enscribe Vocabulary',
    subtitle: 'Every author-facing construct — registers, arguments, and live examples',
    intro: ARGUMENT_CONVENTIONS,
    sectionFn: shorthandSection,
    // Preserve the curated Showcase page if it exists (not generated per-element).
    extra: existsSync(join(DOCS, 'enscribe_vocabulary', 'showcase.emd')) ? [['showcase.emd', 'Showcase']] : [],
  },
  {
    dir: join(DOCS, 'ehtml'), slug: 'ehtml',
    title: 'The eHTML Vocabulary',
    subtitle: 'Every eHTML element — semantic role, HTML projection, attributes, and JATS counterpart',
    sectionFn: ehtmlSection,
    extra: [],
  },
  {
    dir: join(DOCS, 'authoring_guide'), slug: 'authoring-guide',
    title: 'The Enscribe Authoring Guide',
    subtitle: 'The common path, family by family — lighter than the full reference',
    intro: ARGUMENT_CONVENTIONS,
    sectionFn: guideSection,
    // Preserve the curated hand-authored chapters if they exist — chapters the per-element template
    // cannot express, appended after the family chapters: "Tables" (every way to write a table, #808),
    // "Cross-references" (labels and references, #808), "Citations" (libraries, citing, the list
    // of references, and what a reader sees when a work cannot be found, #808), "Tags across lines" (how far any tag reaches: lines, blank lines, a missing `>`, #562) and
    // "Multi-file documents" (the src / <include> transclusion path, #429). Same preserved-extra
    // mechanism as the vocabulary Showcase; documentation.md §"Preserved hand-authored chapters"
    // records them.
    extra: [
      ['tables.emd', 'Tables'],
      ['cross-references.emd', 'Cross-references'],
      ['citations.emd', 'Citations'],
      ['tags-across-lines.emd', 'Tags across lines'],
      ['multi-file-documents.emd', 'Multi-file documents'],
    ].filter(([file]) => existsSync(join(DOCS, 'authoring_guide', file))),
  },
];

let pageCount = 0, elementCount = 0;
// "What translates" (#491): one generated page, its own surface.
// Its issue numbers link to their issues at the site's repository address (linkIssues).
const interchange = linkIssues(buildInterchangeEmd(), siteRepository());
writeFile(join(DOCS, 'interchange'), 'index.emd', interchange.page);
for (const s of surfaces) {
  const splits = FAMILY_SPLITS[s.slug] ?? {};
  // The surface's EFFECTIVE chapter list: FAMILY_ORDER with any split family expanded into its
  // sub-chapters. Non-split families carry keep=null/intro=null (the whole family, the family intro).
  const chapters = FAMILY_ORDER.flatMap(([fam, title, fslug]) =>
    splits[fam]
      ? splits[fam].map((sub) => ({ fam, title: sub.title, fslug: sub.fslug, keep: sub.keep, intro: sub.intro }))
      : [{ fam, title, fslug, keep: null, intro: null }]);
  // Splice the surface's generated standalone chapters (#447) into the nav order, each after its named
  // sibling. `content` marks them: the write loop emits it directly (no family render). A misspelled
  // sibling fails the build loudly rather than silently landing the page at the head of the nav.
  for (const g of GENERATED_CHAPTERS[s.slug] ?? []) {
    const at = chapters.findIndex((c) => c.fslug === g.after);
    if (at === -1) throw new Error(`generate-docs: GENERATED_CHAPTERS entry "${g.fslug}" names an unknown sibling chapter "${g.after}"`);
    chapters.splice(at + 1, 0, { fam: null, title: g.title, fslug: g.fslug, keep: null, intro: null, content: g.content });
  }
  // Remove stale generated family pages — both the effective slugs AND the original FAMILY_ORDER slugs
  // (so an old un-split page, e.g. notation.emd, is deleted when its family is now split). Preserved
  // extras (showcase, multi-file-documents) and the index we rewrite are untouched.
  for (const fslug of new Set([...FAMILY_ORDER.map(([, , f]) => f), ...chapters.map((c) => c.fslug)])) {
    const p = join(s.dir, `${fslug}.emd`);
    if (existsSync(p)) rmSync(p);
  }
  if (s.intro) writeFile(s.dir, 'argument-conventions.emd', s.intro + '\n');
  writeFile(s.dir, 'index.emd', bookIndex({
    slug: s.slug, title: s.title, subtitle: s.subtitle,
    introChapter: s.intro ? ['argument-conventions.emd', 'Argument conventions'] : null,
    chapters, extraChapters: s.extra,
  }));
  for (const c of chapters) {
    // A generated standalone chapter (#447) carries its whole body in `content` — emit it verbatim.
    if (c.content != null) { writeFile(s.dir, `${c.fslug}.emd`, c.content); pageCount++; continue; }
    elementCount += familyMembers(c.fam).filter((n) => !c.keep || c.keep(n)).length;
    // CHAPTER_EXTRAS is keyed by the CHAPTER slug (fslug), so a split sub-chapter gets its own extra
    // (the footnote-sigil rides 'sigil-tag-shorthand'); for a non-split family, fslug === the family key.
    writeFile(s.dir, `${c.fslug}.emd`, familyChapter(c.fam, c.title, s.sectionFn, CHAPTER_EXTRAS[s.slug]?.[c.fslug], { keep: c.keep, intro: c.intro }));
    pageCount++;
  }
  pageCount++; // index
}

// #829: the README's words, made from the home page and written between the README's marked lines
// (notes/specs/documentation.md, "The README's words").
writeFileSync(join(ROOT, 'README.md'), readmeOfRepository(ROOT));

console.log(`[docs-gen] generated ${pageCount} pages across ${surfaces.length} surfaces, the What translates page (${interchange.linked} issue numbers linked) and the README's words; ${canonicalNames.length} canonical elements (${elementCount / surfaces.length} per surface), ${Object.values(aliasesByCanonical).flat().length} aliases (${Object.entries(aliasesByCanonical).flatMap(([c, as]) => as.map((a) => `${a}→${c}`)).join(', ')}).`);
