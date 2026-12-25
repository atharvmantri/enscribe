// Pandoc bridge for `enscribe export` (#536; notes/specs/interchange.md, "Export through Pandoc's
// tree"): an Enscribe document's canonical tree becomes Pandoc's tree by the export rows of the
// disposition tables, and Pandoc's own writer writes the file.

import { existsSync } from 'node:fs';
import { pictureFileName } from './picture-files.js';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { VOCABULARY } from '@enscribejs/ehtml';
import { INTERCHANGE, loadRows, isMainRow, namedRows, ENSCRIBE_SIDE, labelRules } from '@enscribejs/ehtml/interchange';
import { liftToCanonicalMdast, buildEnscribePipeline, hasMasterSrcEntries, plainWords, languageOf, showsParagraphBare, tagsShownBare } from '@enscribejs/enscribe';
import { referenceText, referenceAroundNumber } from '@enscribejs/enscribe/interpreter/plugins/xref-resolution';
import { educateTree } from '@enscribejs/enscribe/interpreter/smart-typography';
import { rawTableHtml } from '@enscribejs/enscribe/interpreter/handlers/table';
import { keepAddressAsTyped } from '@enscribejs/enscribe/interpreter/handlers/a';
import { pictureWidth } from '@enscribejs/enscribe/interpreter/lib/picture-width';
import { MATH_ENVIRONMENTS, DEFAULT_MATH_ENVIRONMENT, displayMathTex } from '@enscribejs/enscribe/core/math-environments';
import { THEOREM_PREFIXES } from '@enscribejs/enscribe/interpreter/handlers/theorem';
import { NUMBERED_TAGNAMES } from '@enscribejs/enscribe/interpreter/plugins/numbering';
import { isMetaBearing } from '@enscribejs/enscribe/interpreter/plugins/book-structuring';
import { SECTION_TAGNAMES, findTitleNode } from '@enscribejs/enscribe/interpreter/lib/section-kinds';
import { BACK_MATTER_TAGS } from '@enscribejs/enscribe/interpreter/lib/back-matter';
import { BOOK_PART_FRONT_TYPES, BOOK_PART_BACK_TYPES, COVER_OFF_LEAD_REGIONS } from '@enscribejs/enscribe/interpreter/lib/book-regions';
import { readConfigBool } from '@enscribejs/enscribe/interpreter/lib/config-helpers';
import { isCitationStyle, DEFAULT_CITATION_STYLE, CITATION_FORMATS } from '@enscribejs/enscribe/interpreter/lib/citation-styles';
import { enscribeTableCellParse } from '@enscribejs/enscribe/interpreter/plugins/table-cell-parse';
import { parseCiteInterior, mergeKwargLocators, writeCiteInterior } from '@enscribejs/enscribe/interpreter/lib/cite-items';
import { unknownTagEcho } from '@enscribejs/enscribe/interpreter/interpret-plugin';
import { citationForm } from '@enscribejs/enscribe/interpreter/plugins/cite-resolution';
import { ensureRegistry } from '@enscribejs/enscribe/core/registry';
import { Refusal } from '@enscribejs/enscribe/core/refusal';
import { ENSCRIBE_CONFIG, ENSCRIBE_CITATIONS, ENSCRIBE_ASSETS, ENSCRIBE_LOADED_SOURCES } from '@enscribejs/enscribe/core/file-data-keys';
import { PANDOC_SIDE, PANDOC_FIELDS, PANDOC_ATTR_KINDS, BLOCK_KINDS, PANDOC_API_VERSION, PANDOC_WRITERS, tieLine } from './pandoc-import.js';
import { runArticleFile } from './render-document.js';

// ─── The canonical tree, as the tables' selectors see it ────────────────────
//
// What a selector sees of a node of the canonical tree: the one statement of it, for the exporter,
// which takes rows by it, and for the guard of the disposition tables, which reads every export row's
// `from` (and an import row's `to`) in the canonical tree by it. The importer states Pandoc's side
// (`pandocView`).

// How the canonical tree writes two constructs as Markdown nodes, by design: a paragraph is a
// <p> (elements/p.md), and a comment is an `html` node. Permanent. (A list is the <list> tag holding
// <li> tags from the gate on, notes/specs/lists.md, "One shape"; #484.)
const CANONICAL_MDAST = { paragraph: 'p', html: 'comment' };

// TEMPORARY: Markdown nodes the gate does not yet make into the element they stand for. Each
// entry names the issue that removes it, and a probe; the guard fails when the gate rewrites the
// probe's node, so the entry is deleted then (Ariel's ruling on the dispositions-table note).
export const GATE_GAPS = [
  { type: 'blockquote', element: 'blockquote', issue: '#480', probe: '> A quotation.\n' },
  { type: 'thematicBreak', element: 'hr', issue: '#480', probe: 'Alpha.\n\n---\n\nBravo.\n' },
  { type: 'break', element: 'br', issue: '#481', probe: 'Alpha  \nbravo.\n' },
];
// The parser's nodes for what it could not read, each a construct of its own (interchange.md, "What
// Enscribe could not read"). Permanent.
const PARSER_NODES = { enscribeParseError: 'parse-error', enscribeTagError: 'tag-error' };
const MDAST_ELEMENT = { ...CANONICAL_MDAST, ...PARSER_NODES, ...Object.fromEntries(GATE_GAPS.map((g) => [g.type, g.element])) };

/** What a selector sees of a canonical tree node: its name, classes and attributes (null: no construct). */
export function enscribeView(node) {
  if (node?.type === 'enscribeTag') {
    const attrs = new Map();
    for (const [k, v] of Object.entries(node.kwargs ?? {})) attrs.set(k, String(v));
    for (const [k, v] of Object.entries(node.booleans ?? {})) attrs.set(k, String(v));
    const names = (VOCABULARY[node.tagname]?.enscribe_attributes?.positional ?? []).map((p) => p.name);
    (node.positional ?? []).forEach((v, i) => { if (names[i]) attrs.set(names[i], String(v)); });
    if (node.id) attrs.set('id', String(node.id));
    // An attribute that is content (a caption, a title, a name) is one thing with the child of its name, which the
    // reading made of it (notes/specs/recursive-content-spec.md, "Attributes that are content"): it is present where
    // that child is, its value the child's words.
    for (const [attribute, def] of Object.entries(VOCABULARY[node.tagname]?.enscribe_attributes?.kwargs ?? {})) {
      if (def?.role !== 'content' || attrs.has(attribute)) continue;
      const child = partOf(node, def.lifts_to_child);
      if (child) attrs.set(attribute, plainWords(children(child)));
    }
    // Every tag the vocabulary does not hold is one construct.
    return { name: VOCABULARY[node.tagname] ? node.tagname : 'unknown-tag', classes: node.classes ?? [], attrs };
  }
  const name = MDAST_ELEMENT[node?.type];
  if (!name) return null;
  const attrs = new Map();
  for (const [k, v] of Object.entries(node)) if (['string', 'number', 'boolean'].includes(typeof v) && k !== 'type' && k !== 'value') attrs.set(k, String(v));
  return { name, classes: [], attrs };
}

// ─── The rows, as the exporter takes them ───────────────────────────────────
//
// notes/specs/interchange.md, "Export through Pandoc's tree" and "How rows combine on one node": the
// export rows of the table of Pandoc's tree, read by the one engine (loadRows) over the canonical
// tree's view. The only code that names a row is CASES, one case for each row with a variant.

/** Where a node stands: in a line or as a block, inside `<meta>` or not; the run it belongs to. */
const CASES = {
  // A title outside `<meta>` is a box's (`<aside title=…>` lifts it to a child).
  'title-in-box': (n, at) => !at.inMeta,
  // A bullet list whose items have a marker of their own (`marker=square`, lists.md).
  'list-marker': (n) => n.booleans?.ordered !== true && n.kwargs?.marker != null,
  'comment-inline': (n, at) => at.inline,
  'xref-unresolved': (n, at) => at.doc.xrefWords(n) === null,
  // A reference whose target's form in LaTeX carries no number of LaTeX's, the render's (latexNumbers).
  'xref-words': (n, at) => {
    if (at.doc.xrefWords(n) === null) return false;
    const target = at.doc.targetOf(String(n.atRefs?.[0] ?? n.kwargs?.target ?? ''));
    return target === null || !latexNumbers(target, at);
  },
  // Whether the render numbered it: the one decision (numbering.js), read from the render's own run.
  'display-math-numbered': (n, at) => at.doc.numbered(n),
  // A proof the render numbers (`+numbered`): amsthm's proof, and Quarto's, have no number.
  'proof-numbered': (n, at) => at.doc.numbered(n),
  // A reference in Quarto (decided together, "Cases decided together"): to an id that does not exist; to
  // a statement Quarto numbers (quartoNumbers), or to any other target Quarto numbers as the page does
  // (quartoNumbersAsThePage), each a citation of its label. One the page shows as words with no link
  // (`-link`) is none of them: Quarto's citation is a link (Pandoc's `xref-unlinked`). Any other is the
  // page's words, linked (Pandoc's `xref`), which the run says.
  'xref-unresolved-quarto xref-statement xref-numbered': (n, at) => {
    if (at.doc.xrefWords(n) === null) return 'xref-unresolved-quarto';
    if (valueOf(n, 'link') === 'false') return null;
    const target = at.doc.targetOf(String(n.atRefs?.[0] ?? n.kwargs?.target ?? ''));
    if (!target) return null;
    if (quartoNumbers(target, at)) return 'xref-statement';
    return quartoNumbersAsThePage(n, target, at) ? 'xref-numbered' : null;
  },
  // An equation in Quarto the render numbers (decided together): with its label, or with a label it is
  // given (prepareLabels), which the run says.
  // Quarto's numbered equation carries its label alone, so one with classes says they are not written.
  'display-math-labelled display-math-unlabelled display-math-classes display-math-unlabelled-classes': (n, at) => {
    if (!at.doc.numbered(n)) return null;
    const fresh = at.doc.freshLabels.has(n);
    if ((n.classes ?? []).length > 0) return fresh ? 'display-math-unlabelled-classes' : 'display-math-classes';
    return fresh ? 'display-math-unlabelled' : 'display-math-labelled';
  },
  // An equation in Quarto with an id the render does not number: written on Pandoc's span, which Quarto
  // leaves unnumbered and links reach, and which the import does not keep.
  'display-math-id': (n, at) => !at.doc.numbered(n) && Boolean(n.id),
  // The document's `<meta>`, in a book: the choice of the format's class for a book.
  'meta-book': (n, at) => at.doc.documentType === 'book' && !at.inMeta,
  // A book part's own author (`<author>` written for a chapter): written under its heading.
  'author-in-part': (n, at) => !at.inMeta && at.doc.documentType === 'book' && Boolean(at.doc.partOpen),
  // A part the page does not number in a document that numbers its sections (inside another construct, or
  // below its number-depth): written unnumbered, as a heading of a section is.
  'book-part-not-numbered': (n, at) => numbersSections(at.doc) && (Boolean(at.nested) || !at.doc.numbered(n)),
  // An appendix the page letters (in a document that numbers its sections), which Quarto numbers on.
  'book-part-appendix-lettered': (n, at) => numbersSections(at.doc) && at.doc.numbered(n),
  // A list of references that stands before an appendix (the page's order, inPageOrder): biblatex prints
  // it at the end of the document, after the appendices.
  'bibliography-before-appendix': (n, at) => at.doc.listsBeforeAppendix.has(n),
  // A display whose word is no display of LaTeX's: an environment LaTeX does not number (cases, a matrix).
  'display-math-inner': (n) => !MATH_ENVIRONMENTS.get(valueOf(n, 'environment'))?.latexNumbers,
  'title-id': (n, at) => at.inMeta && Boolean(n.id),
  // Whether the render numbered a figure, a drawing or a table (its run), and whether it has a caption
  // or a title (what it holds, or its attributes, as the render reads them: frameParts). One with no
  // number and no caption loses nothing: the format's tool numbers only a captioned one (#836).
  'fig-unnumbered': (n, at) => !at.doc.numbered(n) && frameParts(n).hasCaption,
  'fig-uncaptioned': (n, at) => !at.doc.inData.has(n) && at.doc.numbered(n) && !frameParts(n).hasCaption,
  // A `<fig>` inside `<data>` declares an asset (the render's store), which figures place by `src=@id`.
  'fig-asset': (n, at) => at.doc.inData.has(n),
  'svg-bare': (n, at) => !at.doc.numbered(n) && !frameParts(n).hasCaption && !frameParts(n).title,
  'svg-unnumbered': (n, at) => !at.doc.numbered(n) && (frameParts(n).hasCaption || Boolean(frameParts(n).title)),
  'svg-uncaptioned': (n, at) => at.doc.numbered(n) && !frameParts(n).hasCaption,
  // A table with no format word that the render's run holds as no grid of rows is written in HTML (the
  // escape hatch, which the page passes through).
  'table-html': (n, at) => isHtmlTable(n, at),
  'table-unnumbered': (n, at) => !isHtmlTable(n, at) && !at.doc.numbered(n) && frameParts(n).hasCaption,
  'table-uncaptioned': (n, at) => !isHtmlTable(n, at) && at.doc.numbered(n) && !frameParts(n).hasCaption,
  // The list of references the page adds to a document that cites and places none (the exporter adds
  // it where the page does); and, for biblatex's list, printed at the end, one with more after it.
  'bibliography-auto': (n) => n.auto === true,
  // A library the render's loader read in a format other than BibTeX.
  'library-converted': (n, at) => at.doc.librarySource(n)?.bibtex === false,
  'date-beside-publication-date': (n, at) => at.doc.publicationDate,
  // A figure whose picture is an SVG file: a path to one, or one the document holds.
  'fig-svg': (n, at) => /\.svg$|^data:image\/svg\+xml/i.test(String((at.doc.rendered(n) ?? n).kwargs?.src ?? '')),
  // A narrative citation the render writes narrative: one work (citationForm).
  'cite-narrative': (n) => citationForm(n.kwargs?.style, citeItemsOf(n).items.length).form === 'narrative',
};

/** Whether a table is written in HTML: no format word and no cells, in the render's run (a data table carries its one read's cells there, whatever its word). */
function isHtmlTable(n, at) {
  const r = at.doc.rendered(n) ?? n;
  return !r.positional?.[0] && !r._parsedCells && !r._htmlTable && !n._parsedCells;
}

// The cases of a statement's rows in Quarto (Quarto's own forms): one given a label, which Quarto needs to
// know its kind; one the render does not number; a remark the render numbers. Each kind's, where a table
// has the row (the kinds are the render's, THEOREM_PREFIXES).
const EXPORT_ROW_IDS = new Set(Object.values(INTERCHANGE).flatMap((t) => (t.export ?? []).map((r) => r.id)));
for (const kind of THEOREM_PREFIXES.keys()) {
  for (const [suffix, test] of [['unnumbered', (n, at) => !at.doc.numbered(n)], ['numbered', (n, at) => at.doc.numbered(n)]]) {
    const id = `${kind}-${suffix}`;
    if (EXPORT_ROW_IDS.has(id) && !CASES[id]) CASES[id] = test;
  }
}
// Any kind given a label of its kind, which Quarto needs to number it (prepareLabels): a statement, an
// equation, a figure, a table, each where a table has the row.
// A heading the page does not number in a document that numbers its sections (inside another construct,
// or below its number-depth): written unnumbered, since the format numbers every heading of such a document.
for (const kind of SECTION_TAGNAMES) {
  const id = `${kind}-not-numbered`;
  if (EXPORT_ROW_IDS.has(id) && !CASES[id]) CASES[id] = (n, at) => numbersSections(at.doc) && !at.doc.numbered(n);
}
// A row two cases decide together has no case of its own ("Cases decided together").
const DECIDED = new Set(Object.keys(CASES).filter((k) => k.includes(' ')).flatMap((k) => k.split(' ')));
for (const kind of Object.keys(VOCABULARY)) {
  const id = `${kind}-unlabelled`;
  if (EXPORT_ROW_IDS.has(id) && !CASES[id] && !DECIDED.has(id)) CASES[id] = (n, at) => at.doc.freshLabels.has(n);
}

// LIFESPAN: pandoc-export part 2 (#536) builds these rows and deletes this list. Until then a node that
// takes one stops the export with one line naming it, so nothing is written in a form the table does
// not say.
const NOT_EXPORTED_YET = new Set(['bib-entry',
  'book', 'book-part-title', 'book-part-subtitle']);

/**
 * The export rows of every table that writes through Pandoc's tree, loaded: the table of Pandoc's tree,
 * and each table that extends it, with the rows it inherits ("`extends`", interchange.md). A table is
 * loaded with the cases of its own rows and of those it inherits; a case that names a row of no table
 * is refused, as is a tie, or a row with a case and none for it (loadRows).
 */
export function loadExportTables(interchange, cases) {
  const names = Object.keys(interchange).filter((n) => n === 'pandoc' || interchange[n].extends === 'pandoc');
  const cased = (rows) => new Set(rows.filter((r) => r.variant !== undefined).map((r) => r.id));
  // A case names one row; a decider several (their ids, a space between them, "Cases decided together"):
  // a table is given every case and decider that names a row of its own.
  for (const key of Object.keys(cases)) {
    if (!names.some((n) => namedRows(key).some((id) => cased(interchange[n].export ?? []).has(id)))) {
      throw new Error(`the exporter has a ${namedRows(key).length > 1 ? 'decider' : 'case'} named ${key}, and no table that writes Pandoc's tree has a row with a case of that id`);
    }
  }
  return Object.fromEntries(names.map((n) => {
    const rows = interchange[n].export ?? [];
    const own = cased(rows);
    return [n, loadRows(rows, {
      cases: Object.fromEntries(Object.entries(cases).filter(([key]) => namedRows(key).some((id) => own.has(id)))),
      view: enscribeView, from: ENSCRIBE_SIDE, to: PANDOC_SIDE,
      table: n === 'pandoc' ? "the table of Pandoc's tree" : `the ${interchange[n].name} table`, converter: 'the exporter',
    })];
  }));
}
/** The export rows of every table that writes Pandoc's tree, loaded, by the table's name. */
export const EXPORT_TABLES = loadExportTables(INTERCHANGE, CASES);
/** The export rows of the table of Pandoc's tree, loaded. */
export const EXPORT_ROWS = EXPORT_TABLES.pandoc;
export { CASES as EXPORT_CASES };

/** The table a format is written by: its own, where it has one that extends Pandoc's; else Pandoc's. */
export const exportTableFor = (format) => (format !== 'pandoc' && EXPORT_TABLES[format] ? format : 'pandoc');

/** Thrown for a document the export does not write: the CLI prints its message as one line. */
export class ExportRefusal extends Refusal {
  constructor(message) { super(message); this.name = 'ExportRefusal'; }
}

// ─── The builders: a node of one Pandoc kind, from the node a row takes ─────
//
// A builder makes the kind the deciding row's `to` names, with the values the `to` tests set and the
// values its presence tests read from the node (`valueOf`); it knows how that kind is built, not which
// construct becomes it. What it is built from takes no row of its own (a definition list's terms, an
// author's name); what the node holds as children takes rows of its own.

const inlineFamily = (x) => !BLOCK_KINDS.has(x.t);
const isSpace = (x) => x.t === 'Space' || x.t === 'SoftBreak';
const children = (n) => n.children ?? (Array.isArray(n.content) ? n.content : []);
const isTagNamed = (c, name) => c?.type === 'enscribeTag' && c.tagname === name;
/** A statement: the vocabulary's theorem family. */
const isStatement = (n) => VOCABULARY[n.tagname]?.category === 'theorem-family';
/**
 * A node's caption, title or name: the child of that name, first in its content or carried beside a body kept as
 * written (`parts`), whichever spelling the author used ("Attributes that are content").
 */
const partOf = (n, name) => [...(Array.isArray(n.parts) ? n.parts : []), ...(typeof n.content === 'string' ? [] : children(n))].find((c) => isTagNamed(c, name));

/**
 * A statement's name, as its block's first heading (interchange.md, "The Quarto table"; ruled 2026-12-18, reply 55):
 * where a row the statement takes maps its name (its `from` tests `name`) and none of them writes a `name` attribute
 * (no `to` tests it; the rows of one node, as attributesFor gathers them), the name stands first in the block, a
 * heading holding its content. Quarto prints it as the statement's title. A row whose `to` writes the attribute
 * (Pandoc's tree, `Div.theorem[name]`) keeps it there.
 */
function nameAsHeading(n, at, taken) {
  const rows = taken ? [taken.deciding, ...(taken.also ?? []), ...(taken.adding ?? [])].filter(Boolean) : [];
  const testsName = (selector) => (selector?.attrs ?? []).some((x) => x.name === 'name');
  if (n?.type !== 'enscribeTag' || !isStatement(n) || !rows.some((r) => testsName(r.selectors.from))
    || rows.some((r) => r.to && r.to !== 'text' && testsName(r.selectors.to))) return [];
  const name = partOf(n, 'name');
  const inlines = name ? mapNodes(children(name), { ...at, inline: true }) : [];
  return inlines.length ? [{ t: 'Header', c: [2, ['', [], []], inlines] }] : [];
}

const attr = (a) => [a.id ?? '', a.classes, a.kv];

/** Pandoc's text of a run of words: a Str for each word, a Space (or a SoftBreak across a line) between. */
function textInlines(value) {
  const out = [];
  for (const part of String(value ?? '').split(/(\s+)/)) {
    if (part === '') continue;
    out.push(/^\s+$/.test(part) ? { t: part.includes('\n') ? 'SoftBreak' : 'Space' } : { t: 'Str', c: part });
  }
  return out;
}

/** A line as Pandoc's readers make one: no space at its ends, none twice, none after a line break. */
function tidy(inlines) {
  const out = [];
  for (const x of inlines) {
    if (isSpace(x)) {
      const last = out[out.length - 1];
      if (!last || last.t === 'LineBreak') continue;
      if (isSpace(last)) { if (x.t === 'SoftBreak') out[out.length - 1] = x; continue; }
    }
    out.push(x);
  }
  while (out.length && isSpace(out[out.length - 1])) out.pop();
  return out;
}

/** Blocks where blocks stand: each run of inlines becomes a paragraph (Plain in a tight list's item). */
function asBlocks(nodes, tight = false) {
  const out = [];
  let run = [];
  const flush = () => {
    const line = tidy(run);
    if (line.length) out.push({ t: tight ? 'Plain' : 'Para', c: line });
    run = [];
  };
  for (const x of nodes) {
    if (inlineFamily(x)) run.push(x);
    else { flush(); out.push(tight && x.t === 'Para' ? { t: 'Plain', c: x.c } : x); }
  }
  flush();
  return out;
}

/**
 * Inlines where a line that cannot end early stands (interchange.md, "Where a node stands"): a block
 * there has no place in Pandoc's tree, and the export stops, naming the node that holds the line.
 */
function asInlines(nodes, holder) {
  const block = nodes.find((x) => !inlineFamily(x));
  if (block) throw new ExportRefusal(`export: ${holder ? describe(holder) : 'a line'} holds a block (a ${block.t} in Pandoc's tree) in a line, which cannot end early: it cannot be exported.`);
  return nodes;
}

/** The nodes a node holds as its line: its content, or, where it holds them in one paragraph (a Markdown heading's title, as the gate gives it), that paragraph's; the paragraph takes no row of its own. */
function lineNodes(n, at) {
  const content = contentOf(n, at);
  const shown = content.filter((c) => !(c.type === 'text' && /^\s*$/.test(c.value)));
  return shown.length === 1 && shown[0].type === 'paragraph' ? shown[0].children : content;
}
// What a node holds is not `<meta>`'s own child: only the Meta builder maps those (`inMeta`).
// What a node holds is `nested`: it stands inside the node, not in the document's own flow.
const inLine = (at) => ({ ...at, inline: true, inMeta: false, nested: true });

/** A line, mapped, and the first node of it that became a block (null where none did). */
function lineWith(nodes, at) {
  const made = [];
  let block = null;
  for (const c of nodes) {
    const m = mapNode(c, at);
    if (!block && m.some((x) => !inlineFamily(x))) block = c;
    made.push(...m);
  }
  return { made, block };
}

/** A line that cannot end early (a heading's, a term's, a metadata value's): its inlines; a block in it stops the export, naming it. */
function lineOf(n, at) {
  const { made, block } = lineWith(lineNodes(n, at), inLine(at));
  if (block) throw new ExportRefusal(`export: ${describe(block)} inside ${describe(n)} cannot be exported: ${describe(n)} holds a line, which cannot end early.`);
  return tidy(made);
}

/**
 * What an inline element holds, marked by it (interchange.md, "Where a node stands"): its inlines in one
 * node of its kind; where it holds blocks, the line of each paragraph in one, and any other block as
 * it is. `make(inlines, first)` builds the kind; an id is the first piece's only.
 */
function marked(n, at, make) {
  const made = mapNodes(contentOf(n, at), inLine(at));
  if (made.every(inlineFamily)) return make(made, true);
  const out = [];
  let run = [];
  const piece = (c) => make(c, out.length === 0);
  // A piece holds no space at its ends: the block between two pieces stands for it.
  const flush = () => { const line = tidy(run); if (line.length) out.push(piece(line)); run = []; };
  for (const x of made) {
    if (inlineFamily(x)) { run.push(x); continue; }
    flush();
    out.push(x.t === 'Para' || x.t === 'Plain' ? { t: x.t, c: [piece(x.c)] } : x);
  }
  flush();
  return out;
}
const blocksOf = (n, at, tight = false) => asBlocks(mapNodes(contentOf(n, at), { ...at, inline: false, inMeta: false, nested: true }), tight);

/**
 * What a node holds, for its builder: its children; and for a `<xref>`, which holds none, the words
 * the render prints for it, or the mark the page shows for a target that does not exist.
 */
function contentOf(n, at) {
  // What Enscribe could not read, as the page shows it: as typed (`literal`, which the typography
  // leaves), round what the parser did read of it.
  const typed = (value) => ({ type: 'text', value, literal: true });
  if (n.type === 'enscribeTag' && !VOCABULARY[n.tagname]) {
    const echo = unknownTagEcho(n);
    return echo.whole !== undefined ? [typed(echo.whole)] : [typed(echo.open), ...children(n), typed(echo.close)];
  }
  if (n.type === 'enscribeParseError') return [typed(String(n.source ?? ''))];
  // A loss mark's words are shown as typed on the page (handlers/lost.js).
  if (n.type === 'enscribeTag' && n.tagname === 'lost') return children(n).map((c) => (c.type === 'text' ? typed(c.value) : c));
  if (n.type === 'enscribeTagError') return [typed(String(n.source ?? `<${n.tagname}${n.rawArgs?.trim() ? ` ${n.rawArgs.trim()}` : ''}>`))];
  if (n.type === 'enscribeTag' && n.tagname === 'xref') {
    const words = at.doc.xrefWords(n);
    return [{ type: 'text', value: words ?? `??xref: ${n.atRefs?.[0] ?? n.kwargs?.target ?? ''}??` }];
  }
  // A statement's name is its head's, not its body's (#850).
  if (n.type === 'enscribeTag' && isStatement(n)) return children(n).filter((c) => !isTagNamed(c, 'name'));
  // A list of references holds the heading the page gives it, unnumbered (the list is Pandoc's).
  if (n.type === 'enscribeTag' && n.tagname === 'bibliography') {
    const heading = at.doc.headingOf(n);
    return heading === null ? [] : [{ type: 'enscribeTag', tagname: 'section-title', positional: [], kwargs: {}, booleans: {}, classes: ['unnumbered'], id: null, content: [{ type: 'text', value: heading }] }];
  }
  // Content held as text (a sealed box's, `<minipage>`) is not children: a builder that reads children
  // would lose it in silence, so the export stops instead. LIFESPAN of the word "yet": pandoc-export
  // part 2 (#536) reads a minipage's content; the stop stays for any other.
  if (!n.children && typeof n.content === 'string' && n.content.trim() !== '') {
    throw new ExportRefusal(`export: ${describe(n)} holds content the export does not read yet.`);
  }
  return children(n);
}

// A number style, as the list-style word lists.md keeps (`lower-roman`), in Pandoc's name (LowerRoman).
const PANDOC_STYLE = { decimal: 'Decimal', 'lower-alpha': 'LowerAlpha', 'upper-alpha': 'UpperAlpha', 'lower-roman': 'LowerRoman', 'upper-roman': 'UpperRoman' };

/**
 * A presence test's value, read from the node (null where the node has none). Keyed by the attribute
 * the row's `to` names; an attribute with no entry is the node's own of that name.
 */
const VALUE_OF = {
  target: (n) => (n.tagname === 'xref' ? `#${n.atRefs?.[0] ?? n.kwargs?.target ?? ''}` : enscribeView(n)?.attrs.get('href') ?? null),
  start: (n) => (isTagNamed(n, 'list') && n.booleans?.ordered === true ? String(n.kwargs?.start ?? 1) : null),
  style: (n) => (isTagNamed(n, 'list') ? PANDOC_STYLE[n.kwargs?.marker] ?? null : null),
};
const valueOf = (n, name) => (VALUE_OF[name] ? VALUE_OF[name](n) : enscribeView(n)?.attrs.get(name) ?? null);

/** The attributes the rows a node takes give the Pandoc node it becomes: its id, classes, fields and key-value attributes. */
function attributesFor(n, taken, kind, rows) {
  // Every deciding row taken (they agree, "How rows combine on one node"), and the adding rows.
  const tests = [...[taken.deciding, ...(taken.also ?? [])].map((r) => r.selectors.to),
    ...taken.adding.filter((r) => r.to && r.to !== 'text' && rows.takesTests(kind, r)).map((r) => r.selectors.to)];
  const a = { id: PANDOC_ATTR_KINDS.has(kind) && n.id ? String(n.id) : null, classes: [], kv: [], fields: {} };
  // The node's own classes, after the rows' (interchange.md: kept as its id is).
  const own = PANDOC_ATTR_KINDS.has(kind) ? (n.classes ?? []) : [];
  for (const sel of tests) {
    for (const c of sel.classes) if (!a.classes.includes(c)) a.classes.push(c);
    for (const t of sel.attrs) {
      // A row that names the id (`Div[id=refs]`) gives the node that id; the node's own goes on an anchor.
      if (t.name === 'id') { if (t.op === '=') a.id = t.value; continue; }
      const v = t.op === '=' ? t.value : valueOf(n, t.name);
      if (v === null || v === undefined || v === '') continue;
      if ((PANDOC_FIELDS[kind] ?? []).includes(t.name)) a.fields[t.name] = String(v);
      else if (!a.kv.some(([k]) => k === t.name)) a.kv.push([t.name, String(v)]);
    }
  }
  for (const c of own) if (!a.classes.includes(c)) a.classes.push(c);
  return a;
}

/**
 * A comment in a format's own spelling, from the words between its `<!--` and `-->`: how each format
 * writes a comment, which Pandoc's tree has no node for (a raw node of the format holds it). HTML's is
 * the comment as typed. LaTeX's puts each line after a `%`; in a line, the line ends after it, so that
 * the words that follow are not in the comment.
 */
const COMMENT_IN = {
  latex: (words, inline) => words.trim().split(/\r?\n/).map((l) => (l.trim() ? `% ${l.trimEnd()}` : '%')).join('\n') + (inline ? '\n' : ''),
};
/**
 * A construct in a format's own form, where a row writes it as a raw node of that format: a table in
 * HTML, as the page holds it (a table's escape hatch); a display in LaTeX ("LaTeX's own forms",
 * interchange.md). Each gives the text, and the id it writes as its own label, if it writes one.
 */
const FORM_OF = {
  html: { table: (n) => ({ text: rawTableHtml(n) }) },
  markdown: { 'display-math': quartoDisplay },
  latex: {
    'display-math': latexDisplay, xref: latexReference, 'book-part': latexBookPart,
    'book-front': latexRegion, 'book-body': latexRegion, 'book-back': latexRegion, ...Object.fromEntries([...THEOREM_PREFIXES.keys()].map((kind) => [kind, latexTheorem])) },
};
/** What the forms of a format need in the file's preamble, from what they used (`doc.preamble`). */
const PREAMBLE_OF = { latex: (needs) => latexPreamble(needs) };
/** What a raw node of a format holds: a construct in the format's own form; a comment in its spelling; any other node's text as typed. */
function rawForm(n, format, inline, at, a, taken) {
  if (n.type === 'enscribeTag' && FORM_OF[format]?.[n.tagname]) return FORM_OF[format][n.tagname](n, at, a, taken);
  const comment = n.type === 'html' ? /^<!--([\s\S]*)-->$/.exec(String(n.value ?? '').trim()) : null;
  if (comment && COMMENT_IN[format]) return { text: COMMENT_IN[format](comment[1], inline) };
  return { text: codeText(n) };
}
/**
 * A raw node of a format, or, for a form round content, the nodes it gives (its opening and closing lines
 * raw, its content Pandoc's). One whose form writes the node's id as its label is marked so (`carries`).
 */
function rawNode(kind, n, at, a, taken) {
  const form = rawForm(n, a.fields.format, kind === 'RawInline', at, a, taken);
  const made = form.nodes ?? [{ t: kind, c: [a.fields.format, form.text] }];
  if (form.label) LABELLED.set(made[0], form.label);
  if (form.anchored) for (const x of made) ANCHORED.add(x);
  return made;
}
/** The nodes of a form that carries its node's id and classes itself: no anchor is put round them. */
const ANCHORED = new WeakSet();
/** The raw nodes whose text writes an id as its label: the id, by node. */
const LABELLED = new WeakMap();

/**
 * An id as Pandoc's LaTeX writer spells the ids it writes itself (its `toLabel`, measured on Pandoc
 * 3.10): the characters a URL escapes are escaped as LaTeX writes a URL (`\` as `/`), then each
 * character but an ASCII letter, a digit and `_-+=:;.` is `ux` and its code. A `\label` and a `\ref`
 * the export writes so meet those Pandoc writes (interchange.md, "A reference").
 */
const URL_SPELLING = { '%': '\\%', '#': '\\#', '{': '\\%7B', '}': '\\%7D', '^': '\\%5E', '|': '\\%7C', '`': '\\%60', '\\': '/' };
export const latexLabel = (id) => [...[...String(id)].map((c) => URL_SPELLING[c] ?? c).join('')]
  .map((c) => (/^[A-Za-z0-9_\-+=:;.]$/.test(c) ? c : `ux${c.codePointAt(0).toString(16)}`)).join('');

/**
 * A display in LaTeX (interchange.md, "A display"). Numbered by the render: `equation`, or the
 * environment its word names, with its id as the `\label` at the end of its last row; an environment
 * LaTeX numbers row by row has `\nonumber` on each other row, so that LaTeX prints the page's one
 * number (#541). Not numbered: `\[ … \]`, or the environment starred, its id an anchor before it (the
 * form writes no label). A word that is no display of LaTeX's (`cases`, a matrix) stands inside
 * `equation`, or inside `\[ … \]`.
 */
function latexDisplay(n, at) {
  const word = valueOf(n, 'environment') ?? DEFAULT_MATH_ENVIRONMENT;
  const body = codeText(n).trim();
  const numbered = at.doc.numbered(n);
  const label = numbered && n.id ? String(n.id) : null;
  const mark = label ? `\\label{${latexLabel(label)}}` : null;
  const env = MATH_ENVIRONMENTS.get(word);
  if (ENVIRONMENT_PACKAGE[word]) at.doc.preamble.add(`package:${ENVIRONMENT_PACKAGE[word]}`);
  if (!env?.latexNumbers) {
    // A word the table does not hold renders an error block, which the render's run has said.
    const inner = env ? `\\begin{${word}}\n${body}\n\\end{${word}}` : body;
    return numbered ? { text: `\\begin{equation}\n${markRow({ text: inner, sep: '' }, mark, true)}\n\\end{equation}`, label } : { text: `\\[\n${inner}\n\\]` };
  }
  if (!numbered) return { text: word === DEFAULT_MATH_ENVIRONMENT ? `\\[\n${body}\n\\]` : `\\begin{${word}*}\n${body}\n\\end{${word}*}` };
  // `equation` numbers its one row; every other environment LaTeX numbers numbers each row. The row
  // that carries the number (and the label) is the last one with words that its author left numbered;
  // where the author marked every one (`\\notag`), LaTeX would print no number, where the page prints
  // one, so the mark leaves the last row with words.
  const rows = word === DEFAULT_MATH_ENVIRONMENT ? [{ text: body, sep: '' }] : rowsOf(body);
  const hasWords = (r) => withoutComments(r.text).trim() !== '';
  const unnumbered = (r) => UNNUMBERED_ROW.test(withoutComments(r.text));
  let last = rows.findLastIndex((r) => hasWords(r) && !unnumbered(r));
  if (last < 0) {
    last = rows.findLastIndex(hasWords);
    if (last >= 0) rows[last] = { ...rows[last], text: rows[last].text.replace(new RegExp(`\\s*${UNNUMBERED_ROW.source}`, 'g'), '') };
  }
  const marked = rows.map((r, i) => markRow(r, i === last ? mark : unnumbered(r) ? null : '\\nonumber', i === 0)).join('');
  return { text: `\\begin{${word}}\n${marked}\n\\end{${word}}`, label };
}

/** An author's mark that a row of an environment LaTeX numbers row by row takes no number. */
const UNNUMBERED_ROW = /\\(?:nonumber|notag)(?![A-Za-z])/;
/** A body of TeX with its comments taken out (a `%` that is not escaped, to the line's end). */
const withoutComments = (tex) => tex.replace(/(^|[^\\])%.*$/gm, '$1');
/** The package of LaTeX's that holds an environment the template's amsmath does not (mathtools'). */
const ENVIRONMENT_PACKAGE = { dcases: 'mathtools', rcases: 'mathtools' };
/** The packages a preamble loads, in the order it loads them. */
const PACKAGE_ORDER = ['mathtools', 'amsthm'];

/**
 * A part of a document in LaTeX's own form: the command its row names (`[command=part]`: `\\part{Title}`,
 * with its id as the `\\label`), or else an appendix (latexAppendix).
 */
/** The words of an element and what it holds, each element's apart (`Jane Doe, MIT`): the words the page shows for a metadata element. */
function wordsOfElement(n) {
  const own = [];
  let run = '';
  for (const c of children(n) ?? []) {
    if (c?.type === 'text') run += c.value ?? '';
    else if (c?.type === 'enscribeTag') { if (run.trim()) own.push(run.trim()); run = ''; const w = wordsOfElement(c); if (w) own.push(w); }
    else if (c && typeof c === 'object') run += wordsOfElement(c);
  }
  if (run.trim()) own.push(run.trim());
  return own.join(', ');
}

/** A value a row's `to` gives a form of the format's own, which is no field of Pandoc's node (`[text=…]`). */
const formField = (a, name) => a.fields[name] ?? a.kv.find(([k]) => k === name)?.[1];

function latexBookPart(n, at, a, taken) {
  // The command and its opening brace, as the row names it (`RawInline[format=latex][text=\\part{]`).
  const named = formField(a, 'text');
  if (!named) return latexAppendix(n, at, a, taken);
  // A part the page does not number (the rows that add `.unnumbered` to its heading) is LaTeX's starred
  // command, which numbers it not and lists it not.
  const main = at.doc.rows.rowsOf('book-part').find(isMainRow);
  const classes = attributesFor(n, { deciding: main, also: [], adding: taken.adding.filter((r) => r.selectors.to?.name === 'Header') }, 'Header', at.doc.rows).classes;
  const command = classes.includes('unnumbered') ? named.replace(/\{$/, '*{') : named;
  const raw = (text) => ({ t: 'RawInline', c: ['latex', text] });
  const label = n.id ? `\\label{${latexLabel(String(n.id))}}` : '';
  const words = lineOf(n, at);
  while (words[0]?.t === 'Space') words.shift();
  while (words[words.length - 1]?.t === 'Space') words.pop();
  return { nodes: [{ t: 'Plain', c: [raw(command), ...words, raw(`}${label}`)] }], anchored: true };
}

/** LaTeX's commands of a book's matter that turn the numbering of chapters off. */
const NUMBERING_OFF = new Set(['\\frontmatter', '\\backmatter']);

/**
 * A region of a book in LaTeX (interchange.md, "A book"): LaTeX's command for it, the line its row names
 * (`RawBlock[format=latex][text=\\frontmatter]`), then what it holds. A command that turns the numbering of
 * chapters off (`\\frontmatter`, `\\backmatter`) stands after the last part of the region the page
 * numbers, so that an appendix before it keeps its letter; `\\mainmatter` stands first.
 */
function latexRegion(n, at, a) {
  const kids = children(n);
  const command = formField(a, 'text');
  const raw = { t: 'RawBlock', c: ['latex', command] };
  let at0 = 0;
  if (NUMBERING_OFF.has(command)) {
    const last = kids.reduce((k, x, i) => (x?.type === 'enscribeTag' && x.tagname === 'book-part' && at.doc.numbered(x) ? i : k), -1);
    if (last >= 0) {
      const next = kids.findIndex((x, i) => i > last && x?.type === 'enscribeTag' && x.tagname === 'book-part');
      if (next < 0) return { nodes: mapNodes(kids, at), anchored: true };
      at0 = next;
    }
  }
  return { nodes: [...mapNodes(kids.slice(0, at0), at), raw, ...mapNodes(kids.slice(at0), at)], anchored: true };
}

/**
 * An article's appendix (interchange.md, "An appendix"): a first-level heading, with its id and classes,
 * and before the first appendix of the document LaTeX's `\\appendix`, once, as raw LaTeX: the line the
 * import reads back. No row writes another part of a book in this form.
 */
function latexAppendix(n, at, a, taken) {
  if (n.kwargs?.type !== 'appendix') throw new Error(`pandoc-export: a <book-part> of type ${n.kwargs?.type} reached the form of an appendix`);
  // `\\appendix` stands only in the flow of the document, which is where the import reads it.
  if (at.nested) throw new ExportRefusal('export: an <appendix> inside another construct cannot be exported: LaTeX\'s \\appendix stands only in the flow of the document.');
  for (const c of children(n)) refusePartMeta(c, n, at);
  // What follows it, up to the next part or list, is the appendix's (sectionLevel; inPageOrder).
  at.doc.partOpen = n;
  // The heading is the kind's main row's, with what the rows that add to it give it (`.unnumbered`,
  // `.unlisted`) and the node's own id and classes, as any node's attributes are made.
  const main = at.doc.rows.rowsOf('book-part').find(isMainRow);
  // Only a row that writes a heading gives it attributes: a row of the appendix's own form (a raw line) gives none.
  const adding = taken.adding.filter((r) => r.selectors.to?.name === 'Header');
  const heading = BUILDERS.Header(n, at, attributesFor(n, { deciding: main, also: [], adding }, 'Header', at.doc.rows));
  if (at.doc.once.has('appendix')) return { nodes: [heading], anchored: true };
  at.doc.once.add('appendix');
  return { nodes: [{ t: 'RawBlock', c: ['latex', '\\appendix'] }, heading], anchored: true };
}

/**
 * A title, a subtitle, an author or a `<meta>` written for a part (the render's isMetaBearing): it stops
 * the export, since it has no form yet and would be the document's. In a book, a part's own author is
 * written under its heading, and its row says so (`author-in-part`).
 */
function refusePartMeta(n, part, at) {
  if (n?.type === 'enscribeTag' && (isMetaBearing(n) || n.tagname === 'meta')) {
    if (n.tagname === 'author' && at.doc.documentType === 'book') return;
    const kind = part?.kwargs?.type ?? 'part';
    throw new ExportRefusal(`export: a <${n.tagname}> written for ${kind === 'appendix' ? 'an' : 'a'} <${kind}> is not exported yet: a part's own metadata has no form, and it would be the document's.`);
  }
}

/**
 * An article's top-level content in the order the page sets it (the render's article structuring:
 * article-structuring.js, with book-structuring's assembleBookPartContents): the body, then the back
 * matter in the order the author wrote it. The back matter is each list of references (and of notes),
 * wherever the author placed it, and each appendix with what follows it up to the next appendix, list or
 * the document's `<meta>`; what follows a list and is no appendix is the body's again. Settings and data make no block
 * and end nothing (interchange.md, "An appendix" and "A citation").
 */
function inPageOrder(children) {
  const body = [];
  const back = [];
  const tagOf = (node) => (node?.type === 'enscribeTag' ? node.tagname : null);
  // The document's `<meta>` (the first; a later one written after an appendix is the appendix's).
  const metaNode = (children ?? []).find((node) => tagOf(node) === 'meta');
  let inAppendix = false;
  for (const node of children ?? []) {
    const tag = tagOf(node);
    if (tag === 'book-part' && node.kwargs?.type === 'appendix') { inAppendix = true; back.push(node); continue; }
    if (BACK_MATTER_TAGS.has(tag)) { inAppendix = false; back.push(node); continue; }
    if (node === metaNode) inAppendix = false;
    (inAppendix ? back : body).push(node);
  }
  return [...body, ...back];
}

/** The regions of a book, each a node of the export's own made as the render makes it, which its row writes. */
const BOOK_REGION_TAGS = new Set(['book-front', 'book-body', 'book-back']);
const BLOCK_TYPES = new Set(['paragraph', 'blockquote', 'table', 'thematicBreak']);

/**
 * A book's top-level content in the order and the regions the page sets (the render's book structuring,
 * book-structuring.js, with its region sets, book-regions.js): the document's `<meta>`; then the front
 * region (what stands before the first part, where the book has a cover, and each part of a front kind),
 * the body (each part of any other kind, and what follows a list and is no part), and the back (each part
 * of a back kind, and each list), each region a node of its own (`book-front`, `book-body`, `book-back`).
 * Each part holds what follows it up to the next part, list or the document's `<meta>`. Without a cover
 * (`cover=false`), what stands before the first part opens the first part of the body, else of the front,
 * else of the back (COVER_OFF_LEAD_REGIONS, #946). Settings and data
 * make no block, and stand outside the regions.
 */
function inBookOrder(children, config) {
  const tagOf = (node) => (node?.type === 'enscribeTag' ? node.tagname : null);
  const metaNode = (children ?? []).find((node) => tagOf(node) === 'meta');
  const outside = [];
  const loose = [];
  const regions = { front: [], body: [], back: [] };
  let part = null;
  let seenPart = false;
  for (const node of children ?? []) {
    const tag = tagOf(node);
    if (node === metaNode || tag === 'config' || tag === 'data') { outside.push(node); if (node === metaNode) part = null; continue; }
    if (tag === 'book-part') {
      seenPart = true;
      const type = node.kwargs?.type;
      part = BOOK_PART_FRONT_TYPES.has(type) ? regions.front : BOOK_PART_BACK_TYPES.has(type) ? regions.back : regions.body;
      part.push(node);
      continue;
    }
    if (BACK_MATTER_TAGS.has(tag)) { part = null; regions.back.push(node); continue; }
    if (part) part.push(node);
    else if (!seenPart) loose.push(node);
    else regions.body.push(node);
  }
  if (loose.length) {
    // Without a cover, the first part of the first region in the render's order leads with them, right after its
    // heading (COVER_OFF_LEAD_REGIONS: a chapter, else the front matter, else the back; #439, #946).
    const lead = readConfigBool(config, 'cover', true) ? null : COVER_OFF_LEAD_REGIONS
      .map((r) => [regions[r], regions[r].findIndex((x) => tagOf(x) === 'book-part')]).find(([, at]) => at >= 0);
    if (lead) lead[0].splice(lead[1] + 1, 0, ...loose);
    else regions.front.unshift(...loose);
  }
  const region = (tagname, content) => ({ type: 'enscribeTag', tagname, positional: [], kwargs: {}, booleans: {}, classes: [], id: null, content });
  return [...outside, ...[['book-front', regions.front], ['book-body', regions.body], ['book-back', regions.back]]
    .filter(([, content]) => content.length).map(([tagname, content]) => region(tagname, content))];
}

/** A section's heading level: one down inside a part (an article's appendix, a book's chapter), which holds it (interchange.md, "An appendix", "A book"). */
const sectionLevel = (n, at, level) => level + (at.doc.partOpen && !at.nested && SECTION_TAGNAMES.includes(n.tagname) ? 1 : 0);

/**
 * A theorem, lemma, corollary, proposition, definition, example or remark in LaTeX (interchange.md, "A
 * theorem"): amsthm's environment of its name round its content, its `name` the title (Pandoc's words,
 * which Pandoc's writer escapes) and its id the `\label`; its starred twin where the render does not
 * number it, its id then an anchor before it. A proof is amsthm's `proof`, which has no number (its row
 * says so). The environment is declared in the preamble (theoremPreamble).
 */
function latexTheorem(n, at) {
  const kind = n.tagname;
  const numbered = kind !== 'proof' && at.doc.numbered(n);
  const env = kind === 'proof' ? 'proof' : numbered ? kind : `${kind}*`;
  at.doc.preamble.add('package:amsthm');
  if (AMSTHM_STYLE[kind]) at.doc.preamble.add(env);
  const label = numbered && n.id ? String(n.id) : null;
  // The name is the statement's `<name>` child, as content (#850).
  const nameChild = partOf(n, 'name');
  const given = nameChild ? mapNodes(children(nameChild), { ...at, inline: true }) : null;
  // amsthm's proof prints its title in place of the word: the title is the head the render composes
  // with its word, "Proof (name)" (the render's head, with no number).
  const name = given === null || given.length === 0 ? null
    : kind === 'proof' ? [...textInlines(`${THEOREM_PREFIXES.get(kind)} (`), ...given, ...textInlines(')')] : given;
  const raw = (text) => ({ t: 'RawInline', c: ['latex', text] });
  const close = `${name ? ']' : ''}${label ? `\\label{${latexLabel(label)}}` : ''}`;
  const opening = [raw(`\\begin{${env}}${name ? '[' : ''}`), ...(name ?? []), ...(close ? [raw(close)] : [])];
  // The opening starts the first paragraph, as amsthm sets the head and the statement on one line: a
  // line of its own would end a paragraph there (a blank line in the file).
  const blocks = blocksOf(n, at);
  const first = blocks[0];
  const body = first && (first.t === 'Para' || first.t === 'Plain')
    ? [{ t: first.t, c: [...opening, { t: 'SoftBreak' }, ...first.c] }, ...blocks.slice(1)]
    : [{ t: 'Plain', c: opening }, ...blocks];
  return { nodes: [...body, { t: 'RawBlock', c: ['latex', `\\end{${env}}`] }], label };
}

/**
 * A reference in LaTeX (interchange.md, "A reference"): to a target whose form carries a number of
 * LaTeX's own, the render's (latexNumbers), the words the render prints round LaTeX's `\\ref` for the
 * number (`\\ref*` where the reference links nothing); to any other, its words, linked to the id
 * (`\\hyperref`), or alone where it links nothing. The words are Pandoc's, which its writer escapes.
 */
function latexReference(n, at) {
  const id = String(n.atRefs?.[0] ?? n.kwargs?.target ?? '');
  const label = latexLabel(id);
  const links = valueOf(n, 'link') !== 'false';
  const raw = (text) => ({ t: 'RawInline', c: ['latex', text] });
  const target = at.doc.targetOf(id);
  const parts = target && latexNumbers(target, at) ? at.doc.xrefParts(n) : null;
  if (parts) return { nodes: [...textInlines(parts.before), raw(`\\ref${links ? '' : '*'}{${label}}`), ...textInlines(parts.after)] };
  const words = textInlines(at.doc.xrefWords(n) ?? '');
  return { nodes: links ? [raw(`\\hyperref[${label}]{`), ...words, raw('}')] : words };
}

/**
 * Whether a target's form in LaTeX carries a number of LaTeX's own, the render's: a display or a
 * theorem the render numbers (LaTeX's rows write its environment and its `\\label`), a figure or a
 * table the render numbers, with a caption (the row it takes makes Pandoc's figure or table, whose
 * `\\caption` and `\\label` Pandoc's writer writes, and LaTeX numbers only a captioned one), or a
 * heading the render numbers (a section, a chapter, an appendix), but in a book with a part the render
 * numbers.
 */
function latexNumbers(target, at) {
  if (target.type !== 'enscribeTag' || !at.doc.numbered(target)) return false;
  if (target.tagname === 'display-math' || AMSTHM_STYLE[target.tagname]) return true;
  // A heading: LaTeX numbers exactly the headings the page numbers, with the page's numbers, since each
  // one the page does not number is written unnumbered (`<kind>-not-numbered`, measured in compiled PDFs,
  // reply 28-17). But LaTeX numbers a part apart from the chapters (`\\part`), and so the chapters after
  // it otherwise than the page, where a part takes a number of the chapters' count: in a book with a part
  // the page numbers, a reference to a heading keeps its words. Until #684 decides how the page numbers a
  // part; then this exclusion is looked at again.
  if (SECTION_TAGNAMES.includes(target.tagname) || target.tagname === 'book-part') return !at.doc.numbersAPart();
  const kind = at.doc.rows.take(target, { ...at, inline: false, inMeta: false })?.deciding?.selectors.to?.name;
  return (kind === 'Figure' || (kind === 'Table' && !tableUnread(target, at))) && frameParts(target).hasCaption;
}

/**
 * Whether the render could not read a table, and shows the reason in place of its rows (the store's asset warning
 * in its place, or a table whose one read had no rows to carry): the table builder then writes its caption alone.
 */
function tableUnread(n, at) {
  if (at.doc.renderedError(n)) return true;
  return tableCells(n, at.doc.rendered(n) ?? n, at).carried?.unread === true;
}

/**
 * What the choices that rows the document took name write (interchange.md, "Choices"): each one's option,
 * once. A choice that follows a setting of the document takes the option the setting's value is for
 * (`<config>`'s), or, where the document sets none, the default, which is the option for the render's
 * default value; a value no option is for is said, in the choice's words, and `unmatched` is written.
 * Any other takes its default, until the flags and the pins are built (`quarto-choices`).
 */
function writeChoices(tree, table, doc) {
  for (const key of doc.choices) {
    const choice = table.choices[key];
    let option = choice.default;
    if (choice.follows !== undefined) {
      // The render's value: the document's, where the render accepts it (it says a value it does not,
      // and takes its default), else its default.
      const setting = RENDER_SETTINGS[choice.follows];
      const given = setting.of ? setting.of(doc) : doc.config?.get(choice.follows);
      const value = given !== undefined && given !== null && setting.accepts.has(String(given)) ? String(given) : setting.default;
      option = Object.entries(choice.options).find(([, o]) => o.for.includes(value))?.[0];
      if (!option) {
        doc.onDropped?.(choice.message);
        option = choice.unmatched;
      }
    }
    writeOption(tree, choice.options[option]);
  }
}

/** The settings of the render a choice can follow: the values it accepts, and its default. */
const RENDER_SETTINGS = {
  // A style is one citation-js has (#492): the export follows the style the page shows, as the render chose it, and a
  // file the page could not read is the default, as on the page. A style the page gives as a CSL file has no name a
  // table could list: it is followed by its form, as the render read it (`numeric`, `author-date`, …), and a file that
  // names none by its register name, which no option is for (#923). A document with no library has no such choice
  // made: its setting is read as written.
  'citation-style': {
    accepts: { has: (value) => isCitationStyle(value) || CITATION_FORMATS.includes(value) }, default: DEFAULT_CITATION_STYLE,
    of: (doc) => doc.citationStyleForm ?? doc.citationStyle ?? doc.config?.get('citation-style'),
  },
  // A boolean, false unless the document sets it (numbering.js, resolveNumberSections).
  'number-sections': { accepts: new Set(['true', 'false']), default: 'false' },
  // Whether a book numbers its chapters and what they hold (a book whose sections are numbered).
  'book-numbering': { accepts: new Set(['true', 'false']), default: 'false', of: (doc) => String(doc.documentType === 'book' && numbersSections(doc)) },
};
// A choice follows a setting the render has, and its default is the option for the render's default.
for (const table of Object.values(INTERCHANGE)) {
  for (const [key, choice] of Object.entries(table.choices ?? {})) {
    if (choice.follows === undefined) continue;
    const setting = RENDER_SETTINGS[choice.follows];
    if (!setting) throw new Error(`pandoc-export: the ${table.name} table's choice ${key} follows ${choice.follows}, a setting the exporter does not know (RENDER_SETTINGS)`);
    if (!choice.options[choice.default].for.includes(setting.default)) throw new Error(`pandoc-export: the ${table.name} table's choice ${key} has the default ${choice.default}, which is not for the render's default ${choice.follows}, ${setting.default}`);
  }
}

/** What an option writes into the tree: an entry of the metadata, `Meta[key=K][K=V]`, the entry K holding V. */
function writeOption(tree, option) {
  const sel = option.selectors.writes;
  const key = sel.attrs.find((a) => a.name === 'key' && a.op === '=')?.value;
  const value = sel.attrs.find((a) => a.name === key && a.op === '=')?.value;
  if (sel.name !== 'Meta' || !key || value === undefined) throw new Error(`the exporter cannot write ${option.writes}: an option it writes is an entry of the metadata, Meta[key=K][K=V]`);
  // A setting that is true or false is the format's boolean: a template reads the word "false" as set.
  const written = value === 'true' || value === 'false' ? { t: 'MetaBool', c: value === 'true' } : { t: 'MetaString', c: value };
  // A key `outer:inner` is an entry of a map in the metadata (Quarto's `crossref: chapters`).
  const [outer, inner] = key.split(':');
  if (inner === undefined) { tree.meta[key] = written; return; }
  const map = tree.meta[outer]?.t === 'MetaMap' ? tree.meta[outer] : { t: 'MetaMap', c: {} };
  map.c[inner] = written;
  tree.meta[outer] = map;
}

/**
 * A reference to a statement Quarto numbers, in Quarto (interchange.md, "Quarto's own forms"): a citation
 * of its label holding the words the render prints before the number (`[theorem @thm-x]`), or the label
 * alone where the render prints the number alone (`-@thm-x`); words after the number follow it. The
 * label is the target's id, renamed with the others (renameLabels).
 */
function xrefCitation(n, at) {
  const id = String(n.atRefs?.[0] ?? n.kwargs?.target ?? '');
  const parts = at.doc.xrefParts(n) ?? { before: '', after: '' };
  const before = parts.before.trim();
  const citation = { citationId: id, citationPrefix: textInlines(before), citationSuffix: [], citationMode: { t: before ? 'NormalCitation' : 'SuppressAuthor' }, citationNoteNum: 0, citationHash: 0 };
  const cite = { t: 'Cite', c: [[citation], textInlines(`${parts.before}${id}${parts.after}`)] };
  XREF_CITES.add(cite);
  return [cite, ...textInlines(parts.after)];
}
/** The citations the export makes of a reference: their keys are ids, which renameLabels renames. */
const XREF_CITES = new WeakSet();
/** The headings a list of references is written under, which move with it. */
const LIST_HEADINGS = new WeakSet();
/** The blocks a list of references is written as (the block the format fills), known by what made them, not by their id, which an author's element may carry too. */
const LIST_BLOCKS = new WeakSet();

/** Whether Quarto numbers a target as the page does: a statement it marks by its label, which the render numbers. */
function quartoNumbers(target, at) {
  return target.type === 'enscribeTag' && labelMarked(target.tagname, at) && at.doc.numbered(target);
}
/** Whether the table writes a kind as a block Quarto knows by its label (its main row's block has no class). */
function labelMarked(kind, at) {
  const main = at.doc.rows.rowsOf(kind)?.find(isMainRow);
  return Boolean(THEOREM_PREFIXES.has(kind) && main?.selectors.to?.name === 'Div' && main.selectors.to.classes.length === 0);
}
/**
 * Whether Quarto prints for a reference's target the number the page prints (interchange.md, "Quarto's
 * own forms"): Quarto's number for it (quartoNumbering), against the number in the page's words for the
 * reference, what stands between the words before it and after it.
 */
function quartoNumbersAsThePage(xref, target, at) {
  const quarto = at.doc.quartoNumbers.get(target);
  if (quarto === undefined) return false;
  // Its label must be one Quarto reads as its kind's (`sec-`, `eq-`): an id written as typed is none,
  // which Quarto would read as a key of the library.
  const prefix = at.doc.quartoPrefixOf(target.tagname);
  if (!prefix || !at.doc.labelOf(String(target.id)).startsWith(prefix)) return false;
  const words = at.doc.xrefWords(xref);
  const parts = at.doc.xrefParts(xref);
  if (words === null || !parts) return false;
  return words.slice(parts.before.length, words.length - parts.after.length) === quarto;
}
/**
 * The number Quarto gives each element it numbers, in the order the export writes them (the page's,
 * inPageOrder): each element written with a label of a kind Quarto counts (prepareLabels, `labelled`),
 * counted on its own kind's count, and, where the document numbers its sections, each heading the page
 * numbers, numbered as Pandoc numbers headings (`1`, `1.1`; a level written with none above it counts 0).
 * A heading after a part (an article's appendix, a book's chapter) is a level down (sectionLevel), and a
 * part the page numbers is a heading of the first level. A heading in another construct is
 * one the page does not number, and is written unnumbered (`<kind>-not-numbered`), so Quarto does not
 * count it either.
 */
function quartoNumbering(root, doc) {
  const numbers = new Map();
  const counts = new Map();
  const levels = [];
  const sections = numbersSections(doc);
  // A book whose sections are numbered is numbered within its chapters in Quarto (the choice
  // `chapter-numbers`): an element's number is its chapter's and its own (1.2), counted afresh in each.
  // In a part Quarto does not number, Quarto's number for it is not known, and none is given.
  const withinChapters = RENDER_SETTINGS['book-numbering'].of(doc) === 'true';
  let chapter = null;
  let afterPart = false;
  const walk = (x, top) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y, top); return; }
    if (x.type === 'enscribeTag') {
      const prefix = doc.labelled.get(x);
      if (prefix !== undefined) {
        const k = (counts.get(prefix) ?? 0) + 1;
        counts.set(prefix, k);
        if (!withinChapters) numbers.set(x, String(k));
        else if (chapter !== null) numbers.set(x, `${chapter}.${k}`);
      }
      const part = top && x.tagname === 'book-part';
      const depth = SECTION_TAGNAMES.indexOf(x.tagname);
      if (sections && top && (part || depth >= 0) && doc.numbered(x)) {
        const level = part ? 1 : depth + 1 + (afterPart ? 1 : 0);
        levels.length = level;
        levels[level - 1] = (levels[level - 1] ?? 0) + 1;
        numbers.set(x, Array.from(levels, (v) => v ?? 0).join('.'));
      }
      if (part) {
        afterPart = true;
        if (withinChapters) { counts.clear(); chapter = numbers.get(x) ?? null; }
      }
    }
    // A book's region holds the document's own flow: its parts are at the top.
    const inner = x.type === 'enscribeTag' && BOOK_REGION_TAGS.has(x.tagname) ? top : false;
    for (const k of ['children', 'content']) if (Array.isArray(x[k])) walk(x[k], inner);
  };
  walk(root.children ?? [], true);
  return numbers;
}
/**
 * A display Quarto numbers (interchange.md, "Quarto's own forms"): `$$ … $$ {#eq-x}`, its TeX as Pandoc's
 * display math holds it (an environment as the form that prints no number of its own), its label the one
 * the export writes for its id (prepareLabels).
 */
function quartoDisplay(n, at) {
  const tex = displayMathTex(valueOf(n, 'environment'), codeText(n).trim());
  const label = at.doc.labelOf(String(n.id));
  const NL = String.fromCharCode(10);
  return { text: tex.includes(NL) ? `$$${NL}${tex}${NL}$$ {#${label}}` : `$$${tex}$$ {#${label}}`, anchored: true };
}

/** Whether the document numbers its sections: the render's value of `number-sections` (RENDER_SETTINGS). */
function numbersSections(doc) {
  return String(doc.config?.get('number-sections') ?? RENDER_SETTINGS['number-sections'].default) === 'true';
}

/**
 * Whether a node's form in the table can carry a label: not one its row says loses its number in the
 * format (`<kind>-uncaptioned`, a degrading row: Pandoc's Markdown writer drops the id of a table with no
 * caption), which no label would bring back.
 */
function carriesLabel(n, at) {
  const id = `${n.tagname}-uncaptioned`;
  const row = at.doc.rows.rowsOf(n.tagname)?.find((r) => r.id === id);
  if (row && row.disposition === 'degrades' && CASES[id]?.(n, at)) return false;
  // A figure Pandoc's Markdown writer writes as a figure of one picture: one that holds no picture (a
  // caption alone) or more than its picture is written in HTML, which Quarto does not number. Its picture
  // is its `src`, or the drawing an SVG holds, which the export writes as a picture's file.
  if (at.doc.rows.rowsOf(n.tagname)?.find(isMainRow)?.selectors.to?.name === 'Figure') {
    return (n.kwargs?.src != null || n.tagname === 'svg') && frameParts(n).held.length === 0;
  }
  return true;
}

/**
 * Quarto's labels, before the mapping (interchange.md, "Quarto's own forms"): for a table whose `labels`
 * is a map, each element's id renamed by it the other way. A statement Quarto knows by its label takes
 * its kind's prefix (`<lemma #half>` is `lem-half`); one with no id, which the render numbers, is given
 * one (`thm:1`, said by its row); one the render does not number keeps its id as it stands, so Quarto
 * shows it as its content. Returns the renaming, by the id the export writes.
 */
function prepareLabels(canonical, doc, table) {
  const labels = labelRules(INTERCHANGE[table]?.labels).map;
  if (!labels) return null;
  // Enscribe's prefix is written as the last of the format's that gives it ("`labels`": Quarto's `lst-` and `fig-` give `fig:`).
  const theirs = new Map(Object.entries(labels).filter(([, ours]) => ours).map(([fmt, ours]) => [ours, fmt]));
  const renamed = new Map();
  const ids = new Set();
  const nodes = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y); return; }
    if (x.type === 'enscribeTag') { nodes.push(x); if (x.id) ids.add(String(x.id)); }
    for (const k of ['children', 'content']) if (Array.isArray(x[k])) walk(x[k]);
    if (x._parsedCells) walkCells(x._parsedCells);
  };
  // A table's cells as the gate read them: what they hold are nodes, under whatever key.
  const walkCells = (x) => {
    if (!x || typeof x !== 'object') return;
    if (x.type) { walk(x); return; }
    for (const v of Object.values(x)) walkCells(v);
  };
  walk(canonical);
  const fresh = new Map();
  const at = { doc, inline: false, inMeta: false };
  for (const n of nodes) {
    const kindPrefix = VOCABULARY[n.tagname]?.id_prefix ? `${VOCABULARY[n.tagname].id_prefix}:` : null;
    const statement = kindPrefix && theirs.has(kindPrefix) && THEOREM_PREFIXES.has(n.tagname);
    // A kind Quarto numbers by its label alone, which the table gives a label where it has none (its
    // `<kind>-unlabelled` row): a statement, an equation, a figure or drawing, a table. Another kind
    // whose prefix is a figure's (a frame, a diagram) is none Quarto numbers, and keeps its id.
    const counted = kindPrefix && theirs.has(kindPrefix) && Boolean(at.doc.rows.rowsOf(n.tagname)?.some((r) => r.id === `${n.tagname}-unlabelled`));
    if (counted) {
      // One the render does not number keeps its id as it stands, so that Quarto does not number it
      // either; so does one whose form cannot carry a label (carriesLabel), and an asset of the
      // document's data, which no figure is.
      if (doc.inData.has(n) || !doc.numbered(n) || !carriesLabel(n, at)) continue;
      if (!n.id) {
        // Free in both spellings: an id the author wrote in Quarto's (`thm-1`) is written as it is.
        let k = (fresh.get(kindPrefix) ?? 0) + 1;
        while (ids.has(`${kindPrefix}${k}`) || ids.has(`${theirs.get(kindPrefix)}${k}`)) k++;
        fresh.set(kindPrefix, k);
        n.id = `${kindPrefix}${k}`;
        ids.add(n.id);
        doc.freshLabels.add(n);
      }
      doc.labelled.set(n, theirs.get(kindPrefix));
    }
    if (!n.id) continue;
    const id = String(n.id);
    if (statement || counted) {
      const rest = id.startsWith(kindPrefix) ? id.slice(kindPrefix.length) : id;
      renamed.set(id, `${theirs.get(kindPrefix)}${rest}`);
      continue;
    }
    // A heading whose id has its kind's prefix (`<section #sec:a>`), which Quarto reads as a section's:
    // any other element's id keeps its spelling, since Quarto would take an element whose label has a
    // kind's prefix for one of that kind (an aside's `thm:sketch`, a frame's `fig:side`).
    const ours = [...theirs.keys()].find((p) => id.startsWith(p));
    if (ours && ours === kindPrefix && SECTION_TAGNAMES.includes(n.tagname)) renamed.set(id, `${theirs.get(ours)}${id.slice(ours.length)}`);
  }
  doc.quartoPrefixOf = (kind) => (VOCABULARY[kind]?.id_prefix ? theirs.get(`${VOCABULARY[kind].id_prefix}:`) ?? null : null);
  // Two ids written the same would be one label: the export stops, naming them.
  const written = new Map();
  for (const id of ids) {
    const as = renamed.get(id) ?? id;
    if (written.has(as)) throw new ExportRefusal(`export: the ids "${written.get(as)}" and "${id}" would both be written "${as}" in ${INTERCHANGE[table].name}, whose labels carry their kind: give one another id.`);
    written.set(as, id);
  }
  return renamed;
}

/** Each id the tree carries, the target of each link to an id and each reference's key, renamed. */
function renameLabels(tree, renamed) {
  const to = (id) => renamed.get(id) ?? id;
  (function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y); return; }
    if (x.t === 'Header') x.c[1][0] = to(x.c[1][0]);
    else if (PANDOC_ATTR_KINDS.has(x.t) && Array.isArray(x.c?.[0])) x.c[0][0] = to(x.c[0][0]);
    if ((x.t === 'Link' || x.t === 'Image') && String(x.c[2][0]).startsWith('#')) x.c[2][0] = `#${to(x.c[2][0].slice(1))}`;
    if (x.t === 'Cite' && XREF_CITES.has(x)) for (const c of x.c[0]) c.citationId = to(c.citationId);
    for (const v of Object.values(x)) if (v && typeof v === 'object') walk(v);
  })(tree);
}

/** amsthm's style of each environment of the theorem family, as amsthm's own documentation sets them. */
const AMSTHM_STYLE = { theorem: 'plain', lemma: 'plain', corollary: 'plain', proposition: 'plain', definition: 'definition', example: 'definition', remark: 'remark' };
const AMSTHM_STYLES = ['plain', 'definition', 'remark'];
/** The kinds of each style, in the render's order (THEOREM_PREFIXES): a counter's own kind comes before those that share it. */
const KINDS_OF_STYLE = Object.fromEntries(AMSTHM_STYLES.map((style) => [style, [...THEOREM_PREFIXES.keys()].filter((k) => AMSTHM_STYLE[k] === style)]));
for (const [kind, style] of Object.entries(AMSTHM_STYLE)) {
  const counter = NUMBERED_TAGNAMES.get(kind);
  const kinds = KINDS_OF_STYLE[style];
  if (!THEOREM_PREFIXES.has(kind) || !counter || (counter !== kind && !(kinds.indexOf(counter) >= 0 && kinds.indexOf(counter) < kinds.indexOf(kind)))) {
    throw new Error(`pandoc-export: the render counts <${kind}> on '${counter}', which LaTeX's preamble cannot declare before it (THEOREM_PREFIXES, NUMBERED_TAGNAMES)`);
  }
}

/**
 * The preamble of a LaTeX file, from what its forms used (`package:<name>`, an environment's name):
 * the packages, then each theorem environment in its style, on the counter the render numbers its kind
 * on (numbering.js: theorem, lemma, corollary and proposition share one), with the word the page prints
 * (theorem.js). A counter's own environment is declared where another that shares it is used.
 */
function latexPreamble(environments) {
  const packages = PACKAGE_ORDER.filter((p) => environments.has(`package:${p}`));
  for (const need of environments) if (need.startsWith('package:') && !PACKAGE_ORDER.includes(need.slice(8))) throw new Error(`pandoc-export: the package ${need.slice(8)} has no place in PACKAGE_ORDER`);
  const lines = packages.map((p) => `\\usepackage{${p}}`);
  // In a book whose chapters are numbered, a counter shows its chapter's number before its own, where
  // the chapter has one (none before the first: Theorem 1), and starts again in each chapter (Theorem 2.1,
  // Remark 2.1), as the page counts every kind (#560).
  const chapters = environments.has('within:chapter');
  const within = chapters ? '[chapter]' : '';
  const shown = [];
  for (const style of AMSTHM_STYLES) {
    const declared = [];
    for (const kind of KINDS_OF_STYLE[style]) {
      const word = THEOREM_PREFIXES.get(kind);
      const counter = NUMBERED_TAGNAMES.get(kind);
      const shared = KINDS_OF_STYLE[style].some((k) => k !== kind && NUMBERED_TAGNAMES.get(k) === kind && environments.has(k));
      if (environments.has(kind) || shared) {
        declared.push(counter === kind ? `\\newtheorem{${kind}}{${word}}${within}` : `\\newtheorem{${kind}}[${counter}]{${word}}`);
        if (chapters && counter === kind) shown.push(`\\renewcommand{\\the${kind}}{\\ifnum\\value{chapter}>0 \\thechapter.\\fi\\arabic{${kind}}}`);
      }
      if (environments.has(`${kind}*`)) declared.push(`\\newtheorem*{${kind}*}{${word}}`);
    }
    if (declared.length) lines.push(`\\theoremstyle{${style}}`, ...declared);
  }
  lines.push(...shown);
  return lines.join('\n');
}

/**
 * The rows of an environment's body, each with the separator after it (`\\`, `\\*`, `\\[2pt]`; none
 * after the last): split at each `\\` that stands outside braces, a nested environment and a comment.
 */
function rowsOf(tex) {
  const rows = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < tex.length; i++) {
    const c = tex[i];
    if (c === '%') { const end = tex.indexOf('\n', i); i = end < 0 ? tex.length : end; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '\\') {
      if (tex[i + 1] === '\\' && depth === 0) {
        const sep = /^\\\\\*?(\[[^\]]*\])?/.exec(tex.slice(i))[0];
        rows.push({ text: tex.slice(start, i), sep });
        i += sep.length - 1;
        start = i + 1;
        continue;
      }
      // A command (`\begin` and `\end` open and close a nested environment), or an escaped character.
      const name = /^\\([A-Za-z]+)/.exec(tex.slice(i))?.[1];
      if (name === 'begin') depth++;
      else if (name === 'end') depth--;
      i += name ? name.length : 1;
    }
  }
  rows.push({ text: tex.slice(start), sep: '' });
  return rows;
}

/** A row with a mark at its end (`\label{…}`, `\nonumber`), before its separator; on a line of its own after a comment. */
function markRow(row, mark, first) {
  if (!mark) return row.text + row.sep;
  const words = row.text.trimEnd();
  const comment = /(^|[^\\])%/.test(words.slice(words.lastIndexOf('\n') + 1));
  const before = words ? `${words}${comment ? '\n' : ' '}` : first ? '' : ' ';
  return `${before}${mark}${row.sep ? ` ${row.sep}` : row.text.slice(words.length)}`;
}

/** A node's text as it stands: a tag's opaque content, or a Markdown node's value (raw HTML's). */
const codeText = (n) => String(typeof n.content === 'string' ? n.content : n.value ?? '');
// A code block's language is its format word (its first positional, as the render reads it). A one-line
// code's is the argument the vocabulary marks `role: language`, by the rule the page reads it by
// (languageOf, #17): the code sign's first word, `<code>`'s `language=`.
const codeLanguage = (n) => (n.tagname === 'code-block' || n.tagname === 'diagram' ? n.positional?.[0] ?? n.kwargs?.language ?? n.kwargs?.engine
  : languageOf(n)) ?? null;

/** An entry of the metadata, built from the element its row names. */
function metaValue(n, at, key) {
  if (key === 'abstract') return { t: 'MetaBlocks', c: blocksOf(n, at) };
  // A list of references the format's tool prints (biblatex's, citeproc's): the heading the page gives it.
  if (key === 'biblio-title' || key === 'reference-section-title') return { t: 'MetaInlines', c: textInlines(at.doc.headingOf(n) ?? '') };
  if (key === 'keywords') {
    // One item for each keyword, split at the commas between them; a keyword keeps its markup.
    const items = [[]];
    for (const x of lineOf(n, at)) {
      if (x.t !== 'Str' || !x.c.includes(',')) { items[items.length - 1].push(x); continue; }
      x.c.split(',').forEach((part, i) => { if (i) items.push([]); if (part) items[items.length - 1].push({ t: 'Str', c: part }); });
    }
    return { t: 'MetaList', c: items.map(tidy).filter((c) => c.length).map((c) => ({ t: 'MetaInlines', c })) };
  }
  if (key === 'author') {
    // An author is built from its name; what else it holds takes rows of its own (an affiliation, an
    // email), and what those keep in a line follows the name.
    const name = children(n).find((c) => c.type === 'enscribeTag' && c.tagname === 'name');
    if (!name) return { t: 'MetaInlines', c: lineOf(n, at) };
    const made = mapNodes(children(n).filter((c) => c !== name), { ...at, inline: false, inMeta: false });
    // A paragraph's words join the line; any other block has no place in it (asInlines stops).
    const more = tidy(made.flatMap((x) => (x.t === 'Para' || x.t === 'Plain' ? [{ t: 'Space' }, ...x.c] : asInlines([x], n))));
    return { t: 'MetaInlines', c: more.length ? [...lineOf(name, at), { t: 'Space' }, ...more] : lineOf(name, at) };
  }
  return { t: 'MetaInlines', c: lineOf(n, at) };
}
/** Entries whose value is a list, one item for each element (`author`) or each item (`keywords`). */
const LIST_KEYS = new Set(['author', 'keywords']);
function addMeta(doc, key, value) {
  if (!LIST_KEYS.has(key)) {
    // Pandoc's tree holds one value for the key: a second would replace the first in silence.
    if (doc.meta[key]) throw new ExportRefusal(`export: a second ${key} in the metadata is not exported: Pandoc's tree holds one.`);
    doc.meta[key] = value;
    return;
  }
  const items = value.t === 'MetaList' ? value.c : [value];
  doc.meta[key] = { t: 'MetaList', c: [...(doc.meta[key]?.c ?? []), ...items] };
}

/** Builders by the Pandoc kind they make. */
const wrap = (t) => (n, at) => marked(n, at, (c) => ({ t, c }));
/** An Attr for a piece of a marked line: the id on the first piece only. */
const pieceAttr = (a, first) => [first ? a.id ?? '' : '', a.classes, a.kv];
const BUILDERS = {
  // The document: what the node holds stands in its place.
  Pandoc: (n, at) => mapNodes(children(n), at),
  // An entry of the metadata, or the metadata itself (`<meta>`, `<data>`), whose children are entries.
  Meta(n, at, a, taken) {
    // An entry a row that adds to the metadata names with its value (`Meta[key=documentclass][documentclass=book]`,
    // a book's): written as the row names it, beside what the node holds.
    const named = (r) => {
      const sel = r?.selectors?.to;
      const key = sel?.name === 'Meta' ? sel.attrs.find((t) => t.name === 'key' && t.op === '=')?.value : undefined;
      return key ? [key, sel.attrs.find((t) => t.name === key && t.op === '=')?.value] : [undefined, undefined];
    };
    for (const r of taken?.adding ?? []) {
      const [key, value] = named(r);
      if (value !== undefined) at.doc.meta[key] = { t: 'MetaString', c: value };
    }
    // The node's own entry is the one its deciding row names.
    const [own] = taken?.deciding ? named(taken.deciding) : [a.fields.key];
    // A library: its entries go into the BibTeX file the metadata names, made once from the libraries
    // the render's loader read (exportPandocTree).
    if (own === 'bibliography') return [];
    if (own) { addMeta(at.doc, own, metaValue(n, { ...at, inMeta: true }, own)); return []; }
    return mapNodes(children(n), { ...at, inMeta: true });
  },
  // A paragraph: its line, which ends at a block made in it (the block stands between its two parts).
  Para: (n, at) => {
    // A metadata element written as a paragraph (a chapter's own author): its words, each element's apart,
    // and none of it in the document's metadata.
    if (n.type === 'enscribeTag' && isMetaBearing(n)) return { t: 'Para', c: textInlines(wordsOfElement(n)) };
    // A paragraph shown as its tags alone (tagsShownBare; shape-tokens.md, "How an element shows") is those tags, each
    // where a block stands: a display alone is a paragraph of its own, and two displays two, as the page shows them.
    const bare = n.type === 'paragraph' ? tagsShownBare(n) : null;
    if (bare) return mapNodes(bare, { ...at, inline: false });
    return asBlocks(lineWith(lineNodes(n, at), inLine(at)).made);
  },
  Header(n, at, a) {
    // A list of references whose row makes its heading (Quarto's): the heading, then the empty block the
    // format fills, which the list's placement moves together (exportPandocTree).
    if (n.tagname === 'bibliography') {
      // The block carries `refs`, which the format needs: an author's id `refs` is the block's alone.
      const own = attr(a);
      const heading = { t: 'Header', c: [Number(a.fields.level ?? 1), own[0] === 'refs' ? ['', own[1], own[2]] : own, textInlines(at.doc.headingOf(n) ?? '')] };
      LIST_HEADINGS.add(heading);
      return [heading, { t: 'Div', c: [['refs', [], []], []] }];
    }
    return { t: 'Header', c: [sectionLevel(n, at, Number(a.fields.level ?? 1)), attr(a), lineOf(n, at)] };
  },
  Emph: wrap('Emph'), Strong: wrap('Strong'), Underline: wrap('Underline'), Strikeout: wrap('Strikeout'),
  Superscript: wrap('Superscript'), Subscript: wrap('Subscript'), SmallCaps: wrap('SmallCaps'),
  Quoted: (n, at, a) => marked(n, at, (c) => ({ t: 'Quoted', c: [{ t: a.fields.type ?? 'DoubleQuote' }, c] })),
  // Code: its first class is its language (as Pandoc's readers give it). Its text and language are the
  // render's: a dataset it places (`src="@id"`) is read there. Code the render could not read (a file a
  // path names, which it does not read) is none, and the render says why.
  Code(n, at, a) {
    if (at.doc.renderedError(n)) { at.doc.sayError(n, at, `the code "${n.kwargs?.src ?? ''}"`); return []; }
    const r = at.doc.rendered(n) ?? n;
    const lang = codeLanguage(r);
    // One line, as the page reflows inline code: a line break is a space, as CommonMark reads a code span.
    return { t: 'Code', c: [[a.id ?? '', lang ? [lang, ...a.classes] : a.classes, a.kv], codeText(r).trim().replace(/\r?\n/g, ' ')] };
  },
  CodeBlock(n, at, a) {
    if (at.doc.renderedError(n)) { at.doc.sayError(n, at, `the code "${n.kwargs?.src ?? ''}"`); return []; }
    const r = at.doc.rendered(n) ?? n;
    const lang = codeLanguage(r);
    return { t: 'CodeBlock', c: [[a.id ?? '', lang ? [lang, ...a.classes] : a.classes, a.kv], codeText(r).replace(/\n$/, '')] };
  },
  // A display's environment is handed over as the render hands it to KaTeX: the form that prints no
  // number of its own (`align` as `aligned`, displayMathTex); Pandoc's display math has no environment.
  Math(n, at, a) {
    const type = a.fields.type ?? 'InlineMath';
    const tex = codeText(n).trim();
    return { t: 'Math', c: [{ t: type }, type === 'DisplayMath' ? displayMathTex(valueOf(n, 'environment'), tex) : tex] };
  },
  // A link: its words, or, for an address with none, the address.
  Link(n, at, a) {
    const target = [a.fields.target ?? '', a.fields.title ?? ''];
    return marked(n, at, (words, first) => keepAddress({ t: 'Link', c: [pieceAttr(a, first), words.length ? words : textInlines(target[0]), target] }, at));
  },
  Note: (n, at) => ({ t: 'Note', c: blocksOf(n, at) }),
  Span: (n, at, a) => marked(n, at, (c, first) => ({ t: 'Span', c: [pieceAttr(a, first), c] })),
  Div: (n, at, a, taken) => ({ t: 'Div', c: [attr(a), [...nameAsHeading(n, at, taken), ...blocksOf(n, at)]] }),
  // A list: built from its items, each the blocks it holds; a tight list's paragraphs are Plain.
  BulletList: (n, at) => ({ t: 'BulletList', c: itemsOf(n, at) }),
  OrderedList: (n, at, a) => ({ t: 'OrderedList', c: [[Number(a.fields.start ?? 1), { t: a.fields.style ?? 'Decimal' }, { t: 'Period' }], itemsOf(n, at)] }),
  // A definition list: built from its terms (`<dt>`) and definitions (`<dd>`), which take no row.
  // A comment between its items joins the definition before it, or goes before the list where it
  // comes first (interchange.md, "Where a node stands").
  DefinitionList(n, at) {
    const items = [];
    const before = [];
    for (const c of children(n)) {
      if (c.type === 'enscribeTag' && c.tagname === 'dt') items.push([anchored(c, lineOf(c, at), { ...at, inline: true }), []]);
      else if (c.type === 'enscribeTag' && c.tagname === 'dd') {
        if (!items.length) items.push([[], []]);
        items[items.length - 1][1].push(asBlocks(anchored(c, blocksOf(c, at), { ...at, inline: false })));
      } else if (c.type === 'html') {
        const made = asBlocks(mapNode(c, { ...at, inline: false, inMeta: false }));
        const defined = [...items].reverse().find(([, defs]) => defs.length);
        if (defined) defined[1][defined[1].length - 1].push(...made);
        else before.push(...made);
      } else if (!(c.type === 'text' && /^\s*$/.test(c.value))) {
        // LIFESPAN: pandoc-export part 2 (#536): what else stands between a list's items is decided
        // by a row when a document holds it.
        throw new ExportRefusal(`export: a ${c.tagname ? `<${c.tagname}>` : c.type} inside a definition list is not exported yet.`);
      }
    }
    return [...before, { t: 'DefinitionList', c: items }];
  },
  BlockQuote: (n, at) => ({ t: 'BlockQuote', c: blocksOf(n, at) }),
  HorizontalRule: () => ({ t: 'HorizontalRule' }),
  LineBreak: () => ({ t: 'LineBreak' }),
  RawBlock: (n, at, a, taken) => rawNode('RawBlock', n, at, a, taken),
  // A citation: each item as the render reads it (the engine's reader), its locator and suffix as
  // the engine's writer writes them after the key, which is how Pandoc reads a suffix. What Pandoc's
  // readers hold beside the items is the citation as typed. An item the render cannot read follows
  // it as typed; the render says why.
  Cite(n, at, a) {
    if (n.tagname === 'xref') return xrefCitation(n, at);
    const { items, malformed } = citeItemsOf(n);
    const asTyped = (text) => { const words = textInlines(text); for (const w of words) if (w.t === 'Str') at.doc.literal.add(w); return words; };
    const out = [];
    // A narrative citation names one work, and its prefix stands before it, as on the page.
    const lead = a.fields.mode === 'AuthorInText' && items[0]?.prefix ? items[0].prefix : '';
    if (lead) out.push(...textInlines(lead), { t: 'Space' });
    if (items.length) {
      const citations = items.map((it, i) => ({
        citationId: it.key,
        citationPrefix: it.prefix && !(lead && i === 0) ? textInlines(it.prefix) : [],
        citationSuffix: textInlines(writeCiteInterior([{ ...it, prefix: '' }]).slice(`@${it.key}`.length)),
        citationMode: { t: a.fields.mode ?? 'NormalCitation' },
        citationNoteNum: 0,
        citationHash: 0,
      }));
      out.push({ t: 'Cite', c: [citations, textInlines(`[${writeCiteInterior(items)}]`)] });
    }
    for (const typed of malformed) out.push(...(out.length ? [{ t: 'Space' }] : []), ...asTyped(typed));
    return out;
  },
  // A picture alone (a drawing the page does not frame), with the node's id and classes.
  Image(n, at, a) {
    const picture = pictureOf(n, at, []);
    if (picture) picture.c[0] = [a.id ?? '', a.classes, picture.c[0][2]];
    return picture ?? [];
  },
  // A table: its caption, its header row and its rows, the cells as the render reads them; a title it
  // has goes before it (Pandoc's table has none, and the title takes rows of its own).
  Table(n, at, a) {
    const rendered = at.doc.rendered(n) ?? n;
    const { caption, title } = frameParts(n);
    const block = { ...at, inline: false, inMeta: false };
    const before = title ? asBlocks(mapNodes([title], block)) : [];
    const captionBlocks = asBlocks(mapNodes(caption, block), true);
    // The cells as the render reads them, before it resolves what they hold: the gate's (a Markdown
    // table), or the render's own cell readers run again on the table as its run holds it (a dataset
    // it places, read; its grid, where it is written as HTML rows).
    // A table the render could not read shows the reason in place of its rows: it is said, and its
    // caption is kept.
    if (at.doc.renderedError(n)) {
      at.doc.sayError(n, at, 'the table');
      return [...before, ...captionBlocks.map((b) => ({ t: 'Para', c: b.c }))];
    }
    const cells = tableCells(n, rendered, at);
    // A table whose rows the one read could not have (table.md, "Reading a data table"): the render said why, at
    // the table, so the export keeps its caption alone and says nothing beside it.
    if (cells.carried?.unread) return [...before, ...captionBlocks.map((b) => ({ t: 'Para', c: b.c }))];
    const markup = (c) => tidy(asInlines(mapNodes(c.inline, inLine(at)), n));
    const cellOf = (c) => (Array.isArray(c?.inline) ? markup(c) : textInlines(c?.text == null ? '' : String(c.text)));
    let rows;
    if (cells.grid) {
      rows = cells.grid.rows.map((r) => ({ head: r.section === 'head', cells: r.cells.map((c) => ({ inlines: cellOf(c), rowspan: c.rowspan ?? 1, colspan: c.colspan ?? 1, align: c.align })) }));
    } else {
      // The cells the one read carries (table.md, "Reading a data table"); a table it did not take (a word the
      // table host does not take) has none.
      const read = cells.carried ?? { headers: null, rows: [] };
      const one = (c) => ({ inlines: cellOf(c), rowspan: 1, colspan: 1, align: c.align });
      rows = [...(read.headers ? [{ head: true, cells: read.headers.map(one) }] : []), ...read.rows.map((r) => ({ head: false, cells: r.map(one) }))];
    }
    return [...before, pandocTable(attr(a), captionBlocks, rows)];
  },
  // A figure (a `<fig>`, or a drawing the page frames): its caption, its title, its picture where it
  // has one, and what else it holds (interchange.md, "A figure"). The id of an asset's first
  // placement is the render's.
  Figure(n, at, a) {
    const rendered = at.doc.rendered(n);
    const { caption, title, held } = frameParts(n);
    const block = { ...at, inline: false, inMeta: false };
    const captionBlocks = asBlocks(mapNodes(caption, block), true);
    const body = title ? asBlocks(mapNodes([title], block)) : [];
    const picture = pictureOf(n, at, captionBlocks);
    if (picture) body.push({ t: 'Plain', c: [picture] });
    body.push(...asBlocks(mapNodes(held, block)));
    return { t: 'Figure', c: [[a.id ?? rendered?.id ?? '', a.classes, a.kv], [null, captionBlocks], body] };
  },
  RawInline: (n, at, a, taken) => rawNode('RawInline', n, at, a, taken),
};

/**
 * A frame's parts, as the render reads them (lib/frameable.js): its caption, its `<caption>`'s content
 * or, where its content is opaque (a table, a drawing), its `caption=`; with neither, what it holds is
 * its caption (a figure's pipe content). Its title, its `<title>` or its `title=` (as a `<title>`, which
 * takes rows of its own). What else it holds, beside a caption.
 */
function frameParts(n) {
  const kids = typeof n.content === 'string' ? [] : children(n);
  const captionTag = partOf(n, 'caption');
  const titleTag = partOf(n, 'title') ?? null;
  const rest = kids.filter((c) => c !== captionTag && c !== titleTag);
  let caption = rest;
  let held = [];
  if (captionTag) { caption = children(captionTag); held = rest; }
  const title = titleTag;
  const hasCaption = caption.some((c) => !(c.type === 'text' && /^\s*$/.test(c.value)));
  return { caption, title, held, hasCaption };
}

// An SVG drawing as a file of its own: the attributes the page puts on its `<svg>` (the vocabulary's
// mapping), and the drawing.
const SVG_ATTRIBUTES = Object.entries(VOCABULARY.svg?.enscribe_attributes?.kwargs ?? {}).filter(([, d]) => d?.maps_to?.html).map(([k, d]) => [k, d.maps_to.html]);
const escapeAttribute = (v) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function svgFile(n) {
  const attributes = SVG_ATTRIBUTES.filter(([k]) => n.kwargs?.[k] != null).map(([k, html]) => ` ${html}="${escapeAttribute(String(n.kwargs[k]))}"`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg"${attributes}>${typeof n.content === 'string' ? n.content : ''}</svg>`;
}
/** Where a construct's picture is, where it is not its `src=`: a drawing's is the drawing, as a file the document holds. */
const PICTURE_OF = { svg: (n) => `data:image/svg+xml;base64,${Buffer.from(svgFile(n), 'utf8').toString('base64')}` };

/**
 * A node's picture, as the page shows it: its address (the render's, which resolves an asset to the
 * `data:` address the page uses), its alt text (`alt=`, or the caption's words) and its width. A
 * picture the render could not resolve is said in its words, and there is none.
 */
function pictureOf(n, at, captionBlocks) {
  // The render's reason, framed as the export frames a picture it cannot find.
  if (at.doc.renderedError(n)) { at.doc.sayError(n, at, `the picture "${n.kwargs?.src}"`); return null; }
  const src = PICTURE_OF[n.tagname]?.(n) ?? at.doc.rendered(n)?.kwargs?.src ?? n.kwargs?.src;
  if (src == null || src === '') return null;
  // Alt text made from the caption is the caption's words themselves (the same nodes), so the two stay
  // equal through whatever the tree goes through (the typography sets them once); an author's `alt=` is
  // its own words. A picture whose alt text is its caption is the format's own figure.
  const alt = n.kwargs?.alt != null ? textInlines(String(n.kwargs.alt)) : lineOfBlocks(captionBlocks);
  // Its width as the page reads it (#832, RQ-FRM-M11), in the form Pandoc reads; one that says no width writes none,
  // as the page's picture keeps its own size.
  const width = pictureWidth(n.kwargs?.width);
  const kv = width ? [['width', width]] : [];
  return { t: 'Image', c: [['', [], kv], alt, [pictureAddress(String(src), n, at), '']] };
}

/**
 * A link that shows its own address: its words are the address's characters, which the typography
 * leaves as typed, as the page's does. Whether it shows its address is the `<a>` handler's own test
 * (keepAddressAsTyped), asked of the page's link this link is.
 */
function keepAddress(link, at) {
  const [only, ...rest] = link.c[1];
  if (only?.t !== 'Str' || rest.length) return link;
  const page = { properties: { href: link.c[2][0] }, children: [{ type: 'text', value: only.c }] };
  keepAddressAsTyped(page);
  if (page.children[0].data?.verbatim) at.doc.literal.add(only);
  return link;
}

/**
 * A table's cells, as the render reads them and before it resolves what they hold: a Markdown table's,
 * which the gate carries (`_parsedCells`); else the render's own readers (table-cell-parse: a data table's
 * one read, `_parsedCells`; the grid of a table written as HTML rows, `_htmlTable`), run again on a copy of
 * the table as the render's run holds it, with the render's data store.
 */
function tableCells(n, rendered, at) {
  if (n._parsedCells) return { carried: n._parsedCells };
  const copy = structuredClone({ ...rendered, _parsedCells: undefined, _htmlTable: undefined });
  enscribeTableCellParse({ assetsDir: at.doc.folder })({ type: 'root', children: [copy] }, { data: { [ENSCRIBE_CONFIG]: at.doc.config, [ENSCRIBE_ASSETS]: at.doc.assets } });
  return { carried: copy._parsedCells ?? null, grid: copy._htmlTable ?? null };
}

/** A cell's alignment (`align`, #514) as Pandoc's: HTML's `justify` and `char` have none in Pandoc, so they are its default. */
const PANDOC_ALIGN = { left: 'AlignLeft', center: 'AlignCenter', right: 'AlignRight' };
const pandocAlign = (align) => ({ t: PANDOC_ALIGN[align] ?? 'AlignDefault' });

/**
 * Pandoc's table: its head rows and body rows, each cell with its spans and its alignment; its width, the columns its
 * widest row covers, a cell spanning rows covering the rows below. A column whose cells all carry one alignment has it
 * as the column's too (interchange.md, "A table"): a writer of a pipe table or of LaTeX reads the column's alone.
 */
function pandocTable(attribute, captionBlocks, rows) {
  const noAttr = ['', [], []];
  const covered = [];
  const columns = [];   // each column's cells: those that start in it and cover it alone
  let width = 1;
  rows.forEach((row, r) => {
    let col = 0;
    for (const c of row.cells) {
      while (covered[r]?.[col]) col++;
      for (let i = 0; i < c.rowspan; i++) for (let j = 0; j < c.colspan; j++) ((covered[r + i] ??= [])[col + j] = true);
      if (c.colspan === 1) (columns[col] ??= []).push(c);
      col += c.colspan;
    }
    width = Math.max(width, covered[r]?.length ?? 0);
  });
  const columnAlign = (cells = []) => {
    const aligns = new Set(cells.map((c) => pandocAlign(c.align).t));
    return aligns.size === 1 ? { t: [...aligns][0] } : pandocAlign(null);
  };
  const cellOf = (c) => [noAttr, pandocAlign(c.align), c.rowspan, c.colspan, c.inlines.length ? [{ t: 'Plain', c: c.inlines }] : []];
  const rowOf = (row) => [noAttr, row.cells.map(cellOf)];
  return { t: 'Table', c: [
    attribute, [null, captionBlocks],
    Array.from({ length: width }, (_, col) => [columnAlign(columns[col]), { t: 'ColWidthDefault' }]),
    [noAttr, rows.filter((r) => r.head).map(rowOf)],
    [[noAttr, 0, [], rows.filter((r) => !r.head).map(rowOf)]],
    [noAttr, []],
  ] };
}

/**
 * A citation's items as the render reads them (cite-resolution.js): the item grammar where it has `@`
 * keys, else its keys; the long form (`page=`, `prefix=`, `suffix=`) merged onto them; and what it
 * could not read, as typed.
 */
function citeItemsOf(n) {
  const read = n.rawArgs?.trim() ? parseCiteInterior(n.rawArgs) : { kind: 'legacy', keys: n.atRefs ?? [] };
  const items = read.kind === 'legacy' ? read.keys.map((key) => ({ key, prefix: '', locator: '', label: '', suffix: '' })) : read.items;
  return { items: mergeKwargLocators(items, n.kwargs).items, malformed: read.kind === 'legacy' ? [] : read.malformed };
}

/** The words of blocks as one line (a caption's, for a picture's alt text). */
function lineOfBlocks(blocks) {
  return blocks.flatMap((b, i) => [...(i ? [{ t: 'Space' }] : []), ...(b.t === 'Para' || b.t === 'Plain' ? b.c : [])]);
}

/**
 * A picture's address as the output names it (interchange.md, "A figure"): a picture the document
 * holds (a `data:` address), a file the export writes beside the output, named from its bytes; a path,
 * from the folder the output is written to; any other address as it is. A path to no file is said, at
 * the line of the construct it stands in.
 */
function pictureAddress(src, n, at) {
  const held = /^data:([^;,]+);base64,(.*)$/is.exec(src);
  if (held) return at.doc.hold(held[1], Buffer.from(held[2], 'base64'));
  if (/^[a-z][a-z0-9+.-]*:/i.test(src)) return src;
  const file = resolve(at.doc.folder, src);
  if (!existsSync(file)) at.doc.say(`the picture "${src}": file not found`, n, 'file-not-found');
  return isAbsolute(src) ? src : relative(at.doc.outDir, file).split(sep).join('/');
}

/**
 * A list's items, each the blocks it holds. Its paragraphs follow the page's rule, asked of the one function that
 * decides it (showsParagraphBare; the tight/loose state, notes/specs/shape-tokens.md; #484): an item that holds exactly
 * one paragraph shows it bare, a Plain; any other item's paragraphs are each a Para.
 */
function itemsOf(n, at) {
  return children(n).filter((item) => isTagNamed(item, 'li')).map((item) => blocksOf(item, at, showsParagraphBare(item)));
}

// Every deciding row's `to`, in every table the exporter loads, names a kind a builder makes, or the
// row waits for part 2.
for (const [name, rows] of Object.entries(EXPORT_TABLES)) {
  for (const r of INTERCHANGE[name].export ?? []) {
    if (NOT_EXPORTED_YET.has(r.id) || r.disposition === 'none' || r.to === 'text' || !rows.decides(r)) continue;
    if (!BUILDERS[r.selectors.to.name]) throw new Error(`the ${name} table: the export row ${r.id} names ${r.selectors.to.name}, which the exporter cannot build`);
  }
}
for (const id of NOT_EXPORTED_YET) {
  if (!INTERCHANGE.pandoc.export.some((r) => r.id === id)) throw new Error(`the exporter waits for the row ${id}, which the table of Pandoc's tree does not have`);
}

// ─── The mapping: each node by the rows it takes ────────────────────────────

/** A row a node takes, reported if it loses something: its message, for each node or once a run. */
function reportRow(row, doc) {
  if (row.disposition === 'maps' || row.disposition === 'choice') return;
  if (row.report === 'summary') {
    if (doc.summarized.has(row.id)) return;
    doc.summarized.add(row.id);
  }
  doc.onDropped?.(row.message);
}

/** Whether a block holds any words (a list the page fills holds its heading). */
const textOfBlocks = (x) => JSON.stringify(x).includes('"t":"Str"');

/** Whether a Pandoc node, or one it holds, carries this id. */
function carriesWithin(nodes, id) {
  let found = false;
  (function walk(x) {
    if (found || !x || typeof x !== 'object') return;
    if (typeof x.t === 'string' && carries(x, id)) { found = true; return; }
    for (const v of Array.isArray(x) ? x : Object.values(x)) if (v && typeof v === 'object') walk(v);
  })(nodes);
  return found;
}

/** Whether a Pandoc node carries this id: in its `Attr`, or, a raw node, as the label its text writes. */
const carries = (x, id) => LABELLED.get(x) === id || (x.t === 'Header' ? x.c[1][0] : PANDOC_ATTR_KINDS.has(x.t) ? x.c[0][0] : null) === id;

/**
 * A node's id kept (interchange.md, "Export through Pandoc's tree"): on the node it becomes, where
 * that kind holds an id; else by an anchor round it, a Span in a line or a Div as a block.
 */
function anchored(n, made, at) {
  // A form that carries its node's id and classes itself (an appendix's heading after `\\appendix`).
  if (made.some((x) => ANCHORED.has(x))) return made;
  const id = n.id ? String(n.id) : '';
  const classes = n.classes ?? [];
  if ((!id && classes.length === 0) || made.length === 0) return made;
  // A node that became one node of a kind holding an Attr carries them already (attributesFor); one
  // that made more, one of which carries its id (a table after its title, a link's first piece), keeps
  // it there: an id is written once.
  if (made.length === 1 && PANDOC_ATTR_KINDS.has(made[0].t) && (!id || carries(made[0], id))) return made;
  if (id && carriesWithin(made, id)) return made;
  // A node in a line that became blocks is anchored as a block; the line ends at it.
  if (made.every(inlineFamily)) return [{ t: 'Span', c: [[id, classes, []], made] }];
  return [{ t: 'Div', c: [[id, classes, []], asBlocks(made)] }];
}

const describe = (n) => (n.type === 'enscribeTag' ? `<${n.tagname}>` : `a Markdown ${n.type}`);

function mapNode(n, at) {
  if (n.type === 'text') {
    const words = textInlines(n.value);
    if (n.literal) for (const w of words) if (w.t === 'Str') at.doc.literal.add(w);
    return words;
  }
  // In the flow after a part (an article's appendix, a book's chapter), a title, subtitle, author or <meta>
  // is the part's.
  if (at.doc.partOpen && !at.nested && !at.inMeta) refusePartMeta(n, at.doc.partOpen, at);
  // A part opens: what follows it is its own (sectionLevel), up to the next.
  // A part of a book (`<book-part>`, or a name the vocabulary gives it, `<chapter>`) outside a book: the
  // page does not read such a document as an article. An article's appendix is its own.
  if (n.type === 'enscribeTag' && VOCABULARY[n.tagname] && VOCABULARY[n.tagname] === VOCABULARY['book-part'] && at.doc.documentType !== 'book' && !(n.tagname === 'book-part' && n.kwargs?.type === 'appendix')) {
    throw new ExportRefusal(`export: a <${n.tagname === 'book-part' ? n.kwargs?.type ?? 'book-part' : n.tagname}> outside a book (a document whose <meta> says type=book) is not exported: the page does not read the document as an article.`);
  }
  if (n.type === 'enscribeTag' && n.tagname === 'book-part') {
    // A title, a subtitle, an author or a <meta> written in the part's own words (its title) is its own.
    for (const c of children(n)) {
      if (c?.type === 'enscribeTag' && (isMetaBearing(c) || c.tagname === 'meta')) {
        throw new ExportRefusal(`export: a <${c.tagname}> written in a <${n.kwargs?.type ?? 'book-part'}>'s own title is not exported yet: a part's own metadata has no form, and it would be the document's.`);
      }
    }
  }
  if (n.type === 'enscribeTag' && n.tagname === 'book-part' && !at.nested) {
    if (children(n).some((c) => c && typeof c === 'object' && (BLOCK_TYPES.has(c.type) || isTagNamed(c, 'list')))) {
      throw new ExportRefusal(`export: a <${n.kwargs?.type ?? 'book-part'}> written round its body is not exported yet: its heading is the words its tag holds.`);
    }
    at.doc.partOpen = n;
  }
  // An item outside a list (a list's builder maps its own items, itemsOf): written as typed, as the page shows it
  // (handlers/li.js), the way a tag the vocabulary does not hold is written, and said.
  if (isTagNamed(n, 'li')) {
    at.doc.say('<li> stands only in a list: it is written as typed, as the page shows it.', n, 'item-outside-a-list');
    const typed = (value) => ({ type: 'text', value, literal: true });
    if (n.form === 'item-marker') return mapNode(typed(`<${n.marker ?? 'li'}>`), at);
    const echo = unknownTagEcho(n);
    return mapNodes(echo.whole !== undefined ? [typed(echo.whole)] : [typed(echo.open), ...children(n), typed(echo.close)], at);
  }
  const taken = at.doc.rows.take(n, at);
  if (!taken) {
    if (n.type === 'root') return mapNodes(n.children, at);
    // LIFESPAN: pandoc-export part 2 (#536) gives it a row, from the corpus.
    throw new ExportRefusal(`export: ${describe(n)}, which no row of the table names, is not exported yet.`);
  }
  // A node that meets two rows the rule cannot tell apart takes neither: its kind's main row maps it,
  // and the run names both rows ("A tie at run time", interchange.md).
  if (taken.tie) at.doc.onDropped?.(tieLine(describe(n), taken.tie, `exported as ${describe(n)}, as neither kind`));
  const rows = [taken.deciding, ...(taken.also ?? []), ...taken.adding];
  // A row that names a choice: the option the choice picks is written, once (writeChoices).
  for (const r of rows) if (r.choice) at.doc.choices.add(r.choice);
  if (rows.some((r) => NOT_EXPORTED_YET.has(r.id))) throw new ExportRefusal(`export: ${describe(n)} is not exported yet.`);
  at.doc.onTaken?.(n, taken);
  // A node says each message once, though two rows it takes say the same words. A node the render could
  // not read is said in the render's words (its builder), and its rows say nothing of a form not written.
  const said = new Set();
  for (const r of at.doc.renderedError(n) ? [] : rows) {
    if (r.message && said.has(r.message)) continue;
    if (r.message) said.add(r.message);
    reportRow(r, at.doc);
  }
  const d = taken.deciding;
  if (d.disposition === 'none' || !d.to) return [];
  const made = d.to === 'text' ? mapNodes(contentOf(n, at), at)
    : [].concat(BUILDERS[d.selectors.to.name](n, at, attributesFor(n, taken, d.selectors.to.name, at.doc.rows), taken));
  if (n.tagname === 'bibliography') for (const b of made) if (b?.t === 'Div') LIST_BLOCKS.add(b);
  const placed = anchored(n, made, at);
  // A display standing as a block is a paragraph of its own ("Where a node stands", interchange.md): its
  // form is of Pandoc's inline family, and displays side by side would otherwise share one paragraph.
  return !at.inline && n.tagname === 'display-math' && placed.every(inlineFamily) ? [{ t: 'Para', c: placed }] : placed;
}

function mapNodes(nodes, at) {
  return (nodes ?? []).flatMap((n) => mapNode(n, at));
}

// ─── Quotation marks and dashes: the render's rule, over Pandoc's tree ─────
//
// interchange.md, "Quotation marks and dashes": the page's rule (smart-typography.js) runs over the
// tree as it runs over the page. What a node of Pandoc's tree is to it is said here, beside the tree,
// as the page's adapter says it of the page's: Pandoc's text, its opaque spans and blocks (code, math,
// raw content, a picture, whose words are its alt text, an attribute on the page), its inline
// elements, its blocks, and a note, whose text the page sets apart from its line.

const TYPOGRAPHY_INLINE = new Set(['Emph', 'Strong', 'Underline', 'Strikeout', 'Superscript', 'Subscript', 'SmallCaps', 'Quoted', 'Span', 'Link', 'Cite']);
const TYPOGRAPHY_META = new Set(['MetaInlines', 'MetaBlocks', 'MetaList', 'MetaMap']);

/** The nodes a Pandoc node holds, in reading order: every object with a kind in its content. */
function pandocChildren(x) {
  const out = [];
  const visit = (v) => {
    if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') { if (typeof v.t === 'string') out.push(v); else Object.values(v).forEach(visit); }
  };
  visit(x.c);
  return out;
}

/** What a node of Pandoc's tree is to the render's rule (educateTree); words in `literal` are as typed. */
const pandocTypography = (literal) => ({
  kindOf(x) {
    if (x.t === 'Str') return literal.has(x) ? 'literal' : 'text';
    if (x.t === 'Space' || x.t === 'SoftBreak' || x.t === 'LineBreak') return 'space';
    if (x.t === 'Code') return 'verbatim-inline';
    if (x.t === 'Math') return x.c[0].t === 'DisplayMath' ? 'verbatim-block' : 'verbatim-inline';
    if (x.t === 'CodeBlock' || x.t === 'RawBlock' || x.t === 'Image') return 'verbatim-block';
    if (x.t === 'Note') return 'apart';
    if (TYPOGRAPHY_INLINE.has(x.t)) return 'inline';
    if (BLOCK_KINDS.has(x.t) || TYPOGRAPHY_META.has(x.t) || x.t === 'Pandoc') return 'block';
    return 'other'; // a raw inline (a comment), a value that is no content (a list's style, a quote's kind)
  },
  childrenOf(x) {
    if (x.t === 'Pandoc') return [...Object.values(x.meta), ...x.blocks];
    // A citation's words are its prefix and suffix; what it holds besides is Pandoc's fallback, which
    // the writers do not print.
    if (x.t === 'Cite') return x.c[0].flatMap((it) => [...it.citationPrefix, ...it.citationSuffix]);
    // A term of a definition list is a line of its own, as on the page (`<dt>`).
    if (x.t === 'DefinitionList') return x.c.flatMap(([term, defs]) => [{ t: 'Plain', c: term }, ...defs.flat()]);
    if (x.t === 'MetaMap') return Object.values(x.c);
    return pandocChildren(x);
  },
  getText: (x) => x.c,
  setText: (x, value) => { x.c = value; },
});

// ─── The library: one BibTeX file beside the output ─────────────────────────

/** The first line of the BibTeX file the export writes: it says so, and so the export may write it again. */
export const LIBRARY_MARK = '@comment{Written by enscribe export';

/**
 * The BibTeX file of a document's libraries (interchange.md, "A citation"): each library the render's
 * loader read, in order; a BibTeX library as typed, any other converted by its reading (citation-js).
 */
function libraryText(sources, from) {
  // A converted entry keeps the key the document cites it by, its id: citation-js makes a label of its
  // own for a key it finds unsafe (one with `-`, `:`, `.`, `/`), so each entry is written alone, its
  // label then made its id.
  const converted = (cite) => cite.data.map((e) => String(new cite.constructor([e]).format('biblatex')).trim().replace(/^(@\w+\{)[^,\n]*,/, `$1${e.id},`)).join('\n\n');
  const parts = sources.map((x) => (x.bibtex ? x.content.trim() : String(converted(x.cite)).trim()));
  return `${LIBRARY_MARK} from ${from}; each export writes it again.}\n\n${parts.join('\n\n')}\n`;
}

/** The text of a heading the render wrote as HTML (`<h2>References</h2>`, its characters escaped). */
function textOfHtml(html) {
  const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'" };
  return html.replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|apos|#39|#x27);/g, (m, e) => ENTITIES[e]).trim();
}

// ─── The writer's options a document needs ──────────────────────────────────

/**
 * The options of Pandoc's writer that a document needs beyond its format's (PANDOC_WRITERS)
 * (interchange.md, "A citation"): one that cites is written with its format's citation options
 * (`citations`: LaTeX's, biblatex's). The pictures a document holds are files the export writes
 * itself, not Pandoc (`--extract-media` would copy, fetch or drop the other pictures too).
 */
export function documentWriterOptions(tree, { citations = [] } = {}) {
  // A book's first-level heading is a chapter (`\\chapter`), not a section: told, not left to Pandoc's guess.
  const book = tree.meta.documentclass?.c === 'book' ? ['--top-level-division=chapter'] : [];
  return [...(cites(tree) ? citations : []), ...book];
}

/** The options `enscribe export --to <format>` gives Pandoc's writer for a tree: its format's, and the document's. */
export function writerOptions(format, tree) {
  const writer = PANDOC_WRITERS[format];
  return [...writer.options, ...documentWriterOptions(tree, { citations: writer.citations ?? [] })];
}

/** A picture's file name, from its bytes and its kind: the same picture is one file. */
const PICTURE_EXTENSIONS = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };
const pictureName = (mime, bytes) => pictureFileName(bytes, PICTURE_EXTENSIONS[mime.toLowerCase()] ?? 'bin');

/** Whether a tree cites, names a library, or holds a list of references. */
function cites(tree) {
  if (tree.meta.bibliography || tree.meta['biblio-title'] || tree.meta['reference-section-title']) return true;
  let found = false;
  (function walk(x) {
    if (found || !x || typeof x !== 'object') return;
    if (x.t === 'Cite') { found = true; return; }
    for (const v of Array.isArray(x) ? x : Object.values(x)) if (v && typeof v === 'object') walk(v);
  })(tree.blocks);
  return found;
}

// ─── The export ─────────────────────────────────────────────────────────────

/** A node's place in the source: its tag, its span and its arguments as typed. Places are the file's (#524). */
const placeOf = (n) => `${n.tagname}:${n.position?.start?.offset}:${n.position?.end?.offset}:${n.rawArgs ?? ''}`;
/** A node's span and its arguments as typed: where the render's run turned it into an error node in place (keeping them). */
const spanAt = (n) => `${n.position?.start?.offset}:${n.position?.end?.offset}:${n.rawArgs ?? ''}`;

const CLASS_WORDS = { book: 'a book', 'book-part': 'a chapter kept as its own file', website: 'a website' };

/**
 * An Enscribe document as Pandoc's tree: the first two steps of `enscribe export` (interchange.md,
 * "Export through Pandoc's tree"). The canonical tree is read as `lift` reads it; the render's own run
 * of the document (the route `render` takes) gives the words of each `<xref>`, and its file, whose
 * messages the caller reports with the export's.
 *
 * @param {string} source - the document's text
 * @param {string} path - its path (its folder is the render's)
 * @param {object} [opts]
 * @param {string} [opts.table] - the table the format is written by (exportTableFor), Pandoc's by default
 * @param {string} [opts.outDir] - the folder the output is written to (a path is written from it): the current one by default
 * @param {string} [opts.name] - the output's name, without its extension, which what is written beside it
 *   takes (`<name>.bib`, `<name>-media/`): the document's name by default
 * @param {(message: string) => void} [opts.onDropped] - each loss, in its row's words
 * @param {(node: object, taken: object) => void} [opts.onTaken] - the rows each node takes (the guard reads them)
 * @returns {{ tree: object, file: import('vfile').VFile, library: string|null, media: Array<{ name: string, bytes: Buffer }>, labels: Map<string, string> }}
 *   the tree, the render's file, the BibTeX file's text where the document holds a library the render
 *   read (the metadata names it, `<name>.bib`), and the pictures the document holds, each a file the
 *   output names (`<name>-media/…`), all beside the output
 * @throws {ExportRefusal} for a document the export does not write yet, naming what
 */
export function exportPandocTree(source, path, { table = 'pandoc', outDir, name, onDropped, onTaken, given = null } = {}) {
  // What is written beside the output is named after it: its library, the folder of its pictures.
  const stem = name ?? basename(path).replace(/\.[^.]*$/, '');
  const rows = EXPORT_TABLES[table];
  if (!rows) throw new Error(`the exporter has no table ${table}: it writes by ${Object.keys(EXPORT_TABLES).join(', ')}`);
  // LIFESPAN: pandoc-export part 2 (#536) reads a master document assembled, and a book.
  if (hasMasterSrcEntries(buildEnscribePipeline({}).parse(source))) {
    throw new ExportRefusal('export: a document assembled from other files (a master document) is not exported yet.');
  }
  // The tree the page reads: an unclosed tag split by the render's own recovery (interchange.md, "What
  // Enscribe could not read").
  const canonical = liftToCanonicalMdast(source, { recover: true });
  const meta = canonical.children.find((c) => c.type === 'enscribeTag' && c.tagname === 'meta');
  const type = meta?.kwargs?.type;
  if (type && type !== 'article' && type !== 'book') {
    throw new ExportRefusal(`export: ${CLASS_WORDS[type] ?? `a document of type ${type}`} (<meta type=${type}>) is not exported yet.`);
  }
  const folder = dirname(resolve(path));
  // `given`: the files a fetch gave the command, by name (a web address too; #944, the command line's readFetching).
  const { tree: rendered, file } = runArticleFile({ value: source, path, ...(given ? { data: { [ENSCRIBE_LOADED_SOURCES]: given } } : {}) }, { assetsDir: folder });
  const registry = ensureRegistry(file);
  const config = file.data[ENSCRIBE_CONFIG];
  // The render's node at each place in the source (both trees are parsed from it, and a node at any depth
  // stands where the file has it, #524): the one node each tree holds there. An error node the run made in
  // place of a node keeps its span and its arguments.
  const byKey = (tree, key, keep) => {
    const map = new Map();
    (function walk(x) {
      if (!x || typeof x !== 'object') return;
      if (x.type === 'enscribeTag' && x.position && keep(x)) {
        const k = key(x);
        if (!map.has(k)) map.set(k, []);
        map.get(k).push(x);
      }
      for (const k of ['children', 'content']) if (Array.isArray(x[k])) x[k].forEach(walk);
    })(tree);
    return map;
  };
  const any = () => true;
  const isError = (x) => /^__.+-error$/.test(x.tagname);
  const pair = (mine, theirs) => (n, key) => {
    const r = theirs.get(key) ?? [];
    const c = mine.get(key) ?? [];
    return r.length === 1 && c.length === 1 ? r[0] : null;
  };
  const atPlace = pair(byKey(canonical, placeOf, any), byKey(rendered, placeOf, any));
  const errorAt = pair(byKey(canonical, spanAt, any), byKey(rendered, spanAt, isError));
  const renderedOf = (n) => (n.position ? atPlace(n, placeOf(n)) : null);
  // The nodes inside `<data>`: what they declare is the render's store.
  const inData = new WeakSet();
  (function walk(x, inside) {
    if (!x || typeof x !== 'object') return;
    if (inside) inData.add(x);
    const here = inside || (x.type === 'enscribeTag' && x.tagname === 'data');
    for (const k of ['children', 'content']) if (Array.isArray(x[k])) x[k].forEach((c) => walk(c, here));
  })(canonical, false);
  // The lists of references the page shows, in order, each with its heading (the render's run).
  const headings = [];
  let everyWork = false; // whether one asks for every work of the libraries (`type=full`)
  (function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (x.type === 'enscribeTag' && x.tagname === '__bibliography') {
      headings.push(textOfHtml(String(x.kwargs?.headingHtml ?? '')));
      everyWork ||= x.kwargs?.type === 'full';
    }
    for (const k of ['children', 'content']) if (Array.isArray(x[k])) x[k].forEach(walk);
  })(rendered);
  // The lists the document places, in order.
  const lists = [];
  (function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (x.type === 'enscribeTag' && x.tagname === 'bibliography') lists.push(x);
    for (const k of ['children', 'content']) if (Array.isArray(x[k])) x[k].forEach(walk);
  })(canonical);
  // The libraries the render's loader read, in the document's order (library-load.js: sources).
  const sources = file.data[ENSCRIBE_CITATIONS]?.sources ?? [];
  const doc = {
    meta: {}, summarized: new Set(), onDropped, onTaken, rows, folder, inData, lists, config, assets: file.data[ENSCRIBE_ASSETS] ?? null,
    // The style the render chose (library-load.js), and a style file's form, which the choice of style follows.
    citationStyle: file.data[ENSCRIBE_CITATIONS]?.style,
    citationStyleForm: file.data[ENSCRIBE_CITATIONS]?.styleForm,
    // The pictures the document holds, written beside the output: the path the output names them by.
    media: new Map(),
    hold(mime, bytes) {
      const file = `${stem}-media/${pictureName(mime, bytes)}`;
      if (!this.media.has(file)) this.media.set(file, bytes);
      return file;
    },
    publicationDate: (canonical.children ?? []).some((c) => c.type === 'enscribeTag' && c.tagname === 'meta' && children(c).some((x) => x.type === 'enscribeTag' && x.tagname === 'publication-date')),
    headingOf: (n) => (n.auto ? headings[headings.length - 1] : headings[lists.indexOf(n)]) ?? null,
    librarySource: (n) => sources.find((x) => x.node?.position && placeOf(x.node) === placeOf(n)) ?? null,
    outDir: resolve(outDir ?? process.cwd()),
    rendered: renderedOf,
    renderedError: (n) => (n.position ? errorAt(n, spanAt(n)) : null),
    // What the render shows in place of a node it could not read is said in its words, framed by what
    // the node is, unless the render's run said those words already.
    sayError(n, at, what) {
      const words = String(this.renderedError(n)?.kwargs?.message ?? 'not read');
      if (!file.messages.some((m) => String(m.reason).includes(words))) this.say(`${what}: ${words}`, n, 'not-read');
    },
    // What the export says of a place, on the render's file, with the export's messages.
    say: (text, n, rule) => file.message(`pandoc-export: ${text}`, n.position, `pandoc-export:${rule}`),
    // Words written as typed (an echoed tag, what the parser could not read): the rule leaves them.
    literal: new WeakSet(),
    // What the forms written in the format's own spelling need in the file's preamble (PREAMBLE_OF).
    preamble: new Set(),
    // The choices of the table that a row the document takes names (writeChoices).
    choices: new Set(),
    // What a form writes once in a document (LaTeX's \\appendix, before the first appendix).
    once: new Set(),
    // Whether an article's appendix has begun: what follows is in it (sectionLevel).
    partOpen: null,
    // The document's class (`<meta type>`): an article or a book, which a choice of the format's table follows.
    documentType: type ?? 'article',
    // The elements given a label of a kind Quarto counts (prepareLabels), each with the label's prefix.
    labelled: new Map(),
    // The statements given a label, which Quarto needs to know their kind (prepareLabels).
    freshLabels: new WeakSet(),
    xrefWords: (n) => referenceText(n, registry, config),
    // The words of a reference round its number, for a form that prints the number itself (LaTeX's \\ref).
    xrefParts: (n) => referenceAroundNumber(n, registry, config),
    // The node of the document that carries an id: a reference's target.
    targetOf(id) {
      if (!this.ids) {
        this.ids = new Map();
        // A node's children and content, and the cells of a table as the gate read them (`_parsedCells`).
        const walk = (x) => {
          if (!x || typeof x !== 'object') return;
          if (Array.isArray(x)) { for (const y of x) walk(y); return; }
          if (x.type === 'enscribeTag' && x.id && !this.ids.has(String(x.id))) this.ids.set(String(x.id), x);
          for (const k of ['children', 'content']) if (Array.isArray(x[k])) walk(x[k]);
          if (x._parsedCells) walkCells(x._parsedCells);
        };
        const walkCells = (x) => {
          if (!x || typeof x !== 'object') return;
          if (x.type) { walk(x); return; }
          for (const v of Object.values(x)) walkCells(v);
        };
        walk(canonical);
      }
      return this.ids.get(id) ?? null;
    },
    // Whether the document holds a part the render numbers, which LaTeX numbers apart from the chapters
    // (latexNumbers).
    numbersAPart() {
      if (this.partNumbered === undefined) {
        let found = false;
        const walk = (x) => {
          if (found || !x || typeof x !== 'object') return;
          if (x.type === 'enscribeTag' && x.tagname === 'book-part' && x.kwargs?.type === 'part' && this.numbered(x)) found = true;
          for (const k of ['children', 'content']) if (Array.isArray(x[k])) x[k].forEach(walk);
        };
        walk(canonical);
        this.partNumbered = found;
      }
      return this.partNumbered;
    },
    // A node the render's run numbered, as it numbered it. One the numbering never reached is not numbered:
    // only an element with no number and no label goes unregistered (interpreter.md §3.7, the one rule). One
    // that cannot be matched to the render is taken as numbered: a loss said that did not happen is the safer error.
    numbered: (n) => {
      const r = renderedOf(n);
      if (!r) return true;
      if ('computedNumber' in r) return r.computedNumber != null;
      // A section's or a book part's number is stamped on its title (numbering.js, stampSection).
      const title = findTitleNode(r);
      if (title) return title.computedSectionNumber != null;
      return false;
    },
  };
  const top = { doc, inline: false, inMeta: false };
  // Quarto's labels: each element's id as the format writes it (prepareLabels), renamed after the mapping.
  const renamed = prepareLabels(canonical, doc, table);
  doc.labelOf = (id) => renamed?.get(id) ?? id;
  // The document's content in the order the page sets it (inPageOrder): the list of references and the
  // appendices stand where the page puts them.
  const ordered = { ...canonical, children: type === 'book' ? inBookOrder(canonical.children, config) : inPageOrder(canonical.children) };
  // The lists of references that stand before an appendix, which LaTeX prints after it.
  const isAppendix = (x) => x?.type === 'enscribeTag' && x.tagname === 'book-part' && x.kwargs?.type === 'appendix';
  const flat = ordered.children.flatMap((x) => (BOOK_REGION_TAGS.has(x?.tagname) ? x.content : [x]));
  doc.listsBeforeAppendix = new Set(flat.filter((x, i) => x?.type === 'enscribeTag' && x.tagname === 'bibliography' && flat.slice(i + 1).some(isAppendix)));
  // What Quarto numbers, and how, in the order the export writes the document.
  doc.quartoNumbers = renamed ? quartoNumbering(ordered, doc) : new Map();
  const blocks = asBlocks(mapNode(ordered, top));
  // A list the page leaves empty (one after the first) is nothing, as on the page (interchange.md, "A
  // citation"), with the heading it is written under (Quarto's).
  const listAt = blocks.findIndex((b) => LIST_BLOCKS.has(b));
  for (let i = blocks.length - 1; i > listAt && listAt >= 0; i--) {
    if (LIST_BLOCKS.has(blocks[i]) && !textOfBlocks(blocks[i])) {
      const from = LIST_HEADINGS.has(blocks[i - 1]) ? i - 1 : i;
      blocks.splice(from, i - from + 1);
      i = from;
    }
  }
  // The list the page adds at the end of a document that cites and places none: where the page adds it.
  if (lists.length === 0 && headings.length > 0) {
    blocks.push(...asBlocks(mapNode({ type: 'enscribeTag', tagname: 'bibliography', positional: [], kwargs: {}, booleans: {}, classes: [], id: null, content: [], auto: true }, top)));
  }
  const tree = { 'pandoc-api-version': [...PANDOC_API_VERSION], meta: doc.meta, blocks };
  if (renamed) renameLabels(tree, renamed);
  // The document as the rule's root: its metadata's values and its blocks, each a block of its own.
  educateTree({ t: 'Pandoc', meta: tree.meta, blocks: tree.blocks }, pandocTypography(doc.literal));
  // A list of the page that asks for every work (the row `bibliography-full`): the format's own request for that.
  if (everyWork) {
    tree.meta.nocite = { t: 'MetaInlines', c: [{ t: 'Cite', c: [[{ citationId: '*', citationPrefix: [], citationSuffix: [], citationMode: { t: 'AuthorInText' }, citationNoteNum: 0, citationHash: 0 }], [{ t: 'Str', c: '@*' }]] }] };
  }
  // What the choices that rows named write (LaTeX's citation style).
  writeChoices(tree, INTERCHANGE[table], doc);
  // Preserve the page's heading-number cutoff in the formats' native settings.
  const numberDepth = doc.config?.get('number-depth');
  const key = table === 'latex' ? 'secnumdepth' : table === 'quarto' ? 'number-depth' : null;
  if (key && numberDepth !== undefined && numberDepth !== null) {
    tree.meta[key] = { t: 'MetaString', c: String(numberDepth) };
  }
  // What the forms of the table's format used, declared in the file's preamble (LaTeX's theorems).
  const format = INTERCHANGE[table].format;
  if (doc.preamble.size && RENDER_SETTINGS['book-numbering'].of(doc) === 'true') doc.preamble.add('within:chapter');
  if (doc.preamble.size && PREAMBLE_OF[format]) tree.meta['header-includes'] = { t: 'MetaBlocks', c: [{ t: 'RawBlock', c: [format, PREAMBLE_OF[format](doc.preamble)] }] };
  // The libraries, as one BibTeX file beside the output, which the metadata names.
  const library = sources.length ? libraryText(sources, basename(path)) : null;
  if (library !== null) tree.meta.bibliography = { t: 'MetaInlines', c: [{ t: 'Str', c: `${stem}.bib` }] };
  // The labels the export wrote for the document's ids (Quarto's own forms: `eqn:one` is `eq-one`).
  return { tree, file, library, media: [...doc.media].map(([file, bytes]) => ({ name: file, bytes })), labels: renamed ?? new Map() };
}
