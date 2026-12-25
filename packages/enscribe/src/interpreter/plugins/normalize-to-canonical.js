// The normalize-to-canonical gate.
//
// This module is the single early pipeline stage that coerces every
// authored form to its canonical eHTML shape. By design a later stage meets
// only canonical nodes; a Markdown form that still reaches one as its own node
// is a gap here, closed here (notes/specs/idioms.md names the open ones).
//
// A NEW AUTHORED FORM IS A NEW RULE HERE — never a new sniff in a
// downstream plugin. See DESIGN.md §"Lift and lower" and §"The single
// gate" for the three-level / two-mechanism / single-gate architecture.
//
// One rule parses: the tagged Markdown table's (`<table md>`), which reads the tag's rows with
// the document's inner parser, handed to the gate as its `processor` option. Every other rule
// rewrites nodes the two parsers already produced.
//
// Pipeline position: between remarkRecursiveContent (step 1) and
// enscribeConfigDiscovery (step 2). Earliest position where both parsers
// (the enscribe Peggy parser AND the remark markdown lexer, including
// remark-math and remark-gfm) have produced nodes, and earliest position
// before any structural plugin runs.
//
// The rules below are organized into ordered groups, applied as a single
// dispatch by node type / tagname:
//
//   Existing — Delegated-parser nodes (the original "normalize-markdown"
//     job): inlineMath / math (remark-math) and table (remark-gfm).
//
//   Group A — Sigil tagname rewrite (the tagname↔sigil cipher, lift
//     direction): an enscribeTag whose tagname is a sigil token
//     ('#'/'##'/'###'/'$'/'$$'/'`'/'```') has its tagname rewritten to the
//     canonical eHTML vocabulary name (section/sub-section/.../inline-math/
//     display-math/inline-code/code-block). Uniformly across section sigils
//     and math/code sigils. After group A, no downstream node carries a
//     sigil tagname.
//
//   Group B — Bare markdown heading → section. mdast `heading` of depth
//     1/2/3 becomes a canonical section / sub-section / sub-sub-section
//     enscribeTag. Depths 4/5/6 pass through as literal HTML <hN> elements
//     (a named, narrow exception to eHTML's otherwise-closed vocabulary;
//     see DESIGN.md §"The <h4>–<h6> exception") with an informative
//     diagnostic.
//
//   Group C — Recursive inline lift of the mdast inline forms. The table
//     above the Group C rules ("Group C helper: inline lift table") says, once,
//     which are lifted to a canonical eHTML element, which are spliced back as
//     their own literal text, and which pass through.
//
// Dispatch is first-match. The TERMINAL rules are mutually exclusive by node
// type and tagname, but the cipher/alias rules (sigil rewrite, figure→fig,
// shorthand expansion) only SUBSTITUTE the tagname and the node is re-dispatched
// (#448), so an alias rule must precede any terminal rule it feeds — e.g. the
// figure→fig and shorthand rules sit ahead of the frameable caption lift so a
// `<figure caption=…>` / `<csv caption=…>` aliases first, then lifts. The order
// above is otherwise the deliberate reading order: delegated-parser nodes first
// (the historical job), then the lift-direction cipher (group A), then mdast
// lift rules (groups B/C).

import { pictureWidth } from '../lib/picture-width.js';
import { getContentHandler } from '../../core/dsl-registry.js';
import { makeTag, makeOpaqueTag, isEnscribeTag } from '../../core/tag.js';
import { ENSCRIBE_DOC_TYPE } from '../../core/file-data-keys.js';
import { walkNormalize } from '../../core/walkers/walk-normalize.js';
import { discover } from '../../core/walkers/discover.js';
import { SIGIL_TO_TAGNAME, TAGNAME_TO_SIGIL, isSigilTagname } from '../../core/tagname-sigil-map.js';
import { textOfLines } from '../../core/code-block-text.js';
import {
  STRUCTURED_ELEMENTS,
  isStructuredElement,
  getStructuredSpec,
} from '../../core/structured-elements.js';
import {
  isFrameable,
} from '../../core/frameable-elements.js';
import {
  CONFIG_KWARGS, isConfigKwarg, isBooleanConfigKwarg,
} from '../lib/apparatus-allowlists.js';
import { createShorthandRegistry } from '../lib/shorthand-expansions.js';
import { FLOW_TAGNAMES, INLINE_TAGNAMES, CONTENT_ATTRIBUTES } from '../lib/content-model.js';
import { hostAcceptsLanguage, HOST_ACCEPT_SETS } from '../lib/host-accept-sets.js';
import { DEFAULT_MATH_ENVIRONMENT, MATH_ENVIRONMENT_TAGS, starredMathEnvironment } from '../../core/math-environments.js';
import { isMarkdownTableFormat, MARKDOWN_TABLE_FORMAT, MARKDOWN_TABLE_SRC } from '../handlers/table.js';
import { readBoolKwarg } from '../lib/bool-kwarg.js';
import { tipText, sayTipOnce } from '../../core/markdown-forms.js';
import { sayMarkdownTips } from '../lib/markdown-finder.js';
import { defaultEnscribeTagAttrs } from '../lib/default-tag-attrs.js';
import remarkRecursiveContent from '../../parser/recursive-content.js';
import { SECTION_TAGNAMES } from '../lib/section-kinds.js';
import { tagnamesInCategory } from '../lib/vocab-categories.js';
import { rowLengthFlags } from '../lib/table-rows.js';
import { VOCABULARY } from '@enscribejs/ehtml';
import { placeIn } from '../../core/content-places.js';

// F1/F14: "is this node a <config>?" derives from the vocab `category`, not a hand-coded
// tagname check — the one place category is read is lib/vocab-categories.js. Parity today:
// the `configuration` category is exactly {config}, so this is byte-identical to the former
// `tagname === 'config'` side-checks (the audit's "finding zero").
const CONFIGURATION_TAGS = tagnamesInCategory('configuration');

// Phase 4 slice 4a (2026-05-29): book-part shorthand tagnames that
// expand at the gate to `<book-part book-part-type="...">`. The set is
// read from `book-part.md`'s `shorthand_expansions` block, the one list of a
// book part's kinds and their names (ehtml-spelling.md, "A book's parts"; the
// vocabulary's test holds it to the kinds). The build-time vocab generator
// skips these (they have spaces in their expands_to values) so the expansion
// has to happen at the gate.
//
// Exported (Slice B / #190): the multi-file assembler resolves a `src` on any
// of these tags (a book master's `<chapter src>`, `<preface src>`, …) exactly as
// it resolves `<section src>`, so it keys off THIS list — one authority, no drift.
export const BOOK_PART_SHORTHANDS = new Set(
  (VOCABULARY['book-part']?.shorthand_expansions ?? [])
    .filter((entry) => entry.expands_to === `book-part type="${entry.shorthand}"`)
    .map((entry) => entry.shorthand),
);

// Per-document book-context flag. Set by the gate's transformer at the
// start of each invocation (single-threaded; unified pipeline is
// sequential). Read by the book-part shorthand expansion predicate
// (Group A1.7 in NORMALIZATIONS below). The flag exists so the
// expansion fires ONLY in book documents — `<glossary>` (which has
// both standalone-vocab and book-part-shorthand meanings) keeps its
// standalone meaning in articles.
const _bookContextFlag = { isBook: false };

// Book context covers both book and book-part documents. The document class is
// resolved once upstream (enscribeDocTypeResolve → file.data[ENSCRIBE_DOC_TYPE]), so
// this no longer re-reads <meta type> from the tree.
export function isBookDocType(docType) {
  return docType === 'book' || docType === 'book-part';
}

// ─── Shared shorthand-expansion registry (#22 slices 2–3) ───────────────────
//
// The gate's tagname rewrites lift into one shared map (the comment on the
// figure→fig group foresaw this when "a second alias family lands").
//
// Reserved names (#22 slice 3): a shorthand may not shadow a host name or a
// core-vocabulary name — host and core-vocabulary names stay first-class. The
// reservation is enforced only for UNCONDITIONAL shorthands; conditional ones
// are exempt (their condition is the deliberate disambiguation — the book-part
// `<glossary>` case). HOST_NAMES are the extra names reserved against shorthand
// shadowing beyond the vocab keys — the format-word hosts (diagram/table/library/data)
// plus core names (fig/math/code) a shorthand must not shadow; the rest of the
// reserved set is the generated vocabulary.
const HOST_NAMES = new Set(['diagram', 'table', 'library', 'data', 'fig', 'display-math', 'code']);
const RESERVED_NAMES = new Set([...Object.keys(VOCABULARY), ...HOST_NAMES]);

// Authoring-alias tagname rewrites, applied at the gate (Group A1.5 below) with #448
// re-dispatch: an authored alias flips to its canonical eHTML name BEFORE any tagname-keyed
// lookup (NUMBERED_TAGNAMES, handler dispatch, JATS export, lift) runs, so the whole pipeline
// sees ONE name. Each alias also has a vocab-level `shorthand_expansions` entry (defensive, for a
// gate bypass). `math → display-math` (#466): the canonical element CANNOT be named `math` — that
// is the reserved MathML tag, so any HTML parser flips into MathML foreign-content mode at it and
// ejects the KaTeX HTML inside, and eHTML is HTML-parseable by design (so the archival name moves
// too, not just the render wrapper). `figure → fig` is the frameable alias (DESIGN.md §Frameable
// elements). Explicit table, not a generic mechanism — a third family adds one row.
const TAGNAME_ALIASES = new Map([
  ['figure', 'fig'],
  ['math', 'display-math'],
]);
const shorthandRegistry = createShorthandRegistry({ reservedNames: RESERVED_NAMES });

// Book-part family (slice 2): each book-part shorthand rewrites to
// `<book-part type="<name>">`, gated on book context so `<glossary>`
// keeps its standalone vocab meaning in articles (conditional → exempt from the
// reservation policy).
//
// #100 exception: `appendix` is valid in BOTH book and article context. It has
// no standalone vocab meaning (no `appendix` element), so it is never ambiguous
// and expands unconditionally. The placement diverges downstream — book-
// structuring routes it to <book-back>, article-structuring to <article-back> —
// and the JATS exporter projects it to <book-part> (book) or <app> (article).
// `appendix` is not a reserved name, so unconditional registration is permitted.
/**
 * The name the gate gives a tag as its author wrote it: a sign's, an alias's or a shorthand's canonical name, else its
 * own (#815). The vocabulary is asked about that name, before the gate runs, where a tag is known or not
 * (source-constructs.md, "an unknown tag"); after it, the handler's lookup asks the same name.
 *
 * @param {string} tagname
 * @returns {string}
 */
export function canonicalTagname(tagname) {
  if (isSigilTagname(tagname)) return SIGIL_TO_TAGNAME[tagname];
  if (TAGNAME_ALIASES.has(tagname)) return TAGNAME_ALIASES.get(tagname);
  return shorthandRegistry.map.get(tagname)?.tagname ?? tagname;
}

/**
 * Whether a shorthand name expands in a document of this kind (`ctx.isBook`): a book part's kind expands only in a
 * book, except `appendix` (#100). The reader of a document written in HTML asks the same of a book part's short HTML
 * name (`<emd-chapter>`), so the two forms agree (ehtml-spelling.md, "A document").
 *
 * @param {string} shorthand - a shorthand name, such as `chapter`
 * @param {{ isBook: boolean }} [ctx] - the kind of document; with none, an article's
 * @returns {boolean}
 */
export function shorthandExpandsIn(shorthand, ctx) {
  // The gate's own rule (its shorthand group's predicate, below), asked of the name alone.
  return shorthandRegistry.matches({ tagname: shorthand }, ctx);
}

/**
 * The name the gate gives a tag as written, in a document of this kind (`ctx.isBook`): canonicalTagname's, except that
 * a shorthand that does not expand here (shorthandExpandsIn: a book part's kind outside a book) keeps its own name, as
 * the gate leaves it (#875). The editor's colours ask it, to say whether a tag is known (lib/known-tags.js).
 *
 * @param {string} tagname - as written
 * @param {{ isBook: boolean }} [ctx] - the kind of document; with none, an article's
 * @returns {string}
 */
export function canonicalTagnameIn(tagname, ctx) {
  if (shorthandRegistry.map.has(tagname) && !shorthandExpandsIn(tagname, ctx)) return tagname;
  return canonicalTagname(tagname);
}

shorthandRegistry.register('appendix', {
  tagname: 'book-part',
  kwargs: { type: 'appendix' },
});
for (const shorthand of BOOK_PART_SHORTHANDS) {
  if (shorthand === 'appendix') continue; // registered above (article-valid, #100)
  shorthandRegistry.register(shorthand, {
    tagname: 'book-part',
    kwargs: { type: shorthand },
    condition: (ctx) => ctx.isBook === true,
  });
}

// DSL diagram family (slice 3): the retired `<mermaid>` / `<abc>` tags are
// loadable shorthands of the `<diagram>` host — positional-injecting,
// unconditional expansions (`<mermaid>` → `<diagram mermaid>`). Their vocab
// entries were removed, so the shorthand names are no longer core-vocabulary
// names and the reservation policy admits them. Adding a diagram engine here is
// a one-line shorthand, not a vocabulary entry.
shorthandRegistry.register('mermaid', { tagname: 'diagram', positional: ['mermaid'] });
shorthandRegistry.register('abc', { tagname: 'diagram', positional: ['abc'] });

// DSL table family (slice 3): the retired `<csv>` / `<tsv>` tags are loadable
// shorthands of the `<table>` host (`<csv>` → `<table csv>`). The table host
// already accepts the csv/tsv formats (slice 2 accept-set) and both ride the one
// RFC-4180 parse path (#44). Their vocab entries were removed, so the names are
// no longer core-vocabulary names and the reservation policy admits them.
shorthandRegistry.register('csv', { tagname: 'table', positional: ['csv'] });
shorthandRegistry.register('tsv', { tagname: 'table', positional: ['tsv'] });

/**
 * The attributes that are content for a tag, as `[attribute, child]` pairs (CONTENT_ATTRIBUTES, from the vocabulary): a
 * tag written under a name this gate later rewrites (`<csv>`, `<mermaid>`, `<figure>`) is read by its host's entry, since
 * the attributes are read before the gate runs (parser/recursive-content.js, "Attributes that are content").
 *
 * @param {string} tagname
 * @returns {ReadonlyArray<[string, string]>}
 */
export function contentAttributesOf(tagname) {
  return CONTENT_ATTRIBUTES.get(tagname)
    ?? CONTENT_ATTRIBUTES.get(TAGNAME_ALIASES.get(tagname))
    ?? CONTENT_ATTRIBUTES.get(shorthandRegistry.map.get(tagname)?.tagname)
    ?? [];
}

/**
 * The child a tag's body may open with, read as the tag's content attribute of that name: every exhibit whose body is
 * kept as written opens with its `<caption>` (frameable.md, "What a frameable holds beside its caption";
 * recursive-content-spec.md, "A body kept as written"; #515, and #676 as ruled 2026-12-22 and in reply 12 to session
 * 41): a table, a drawing, a diagram and a minipage. They are not listed here: they are the frameable elements
 * (core/frameable-elements.js) whose body the parser keeps as written (core/dsl-registry.js). A shorthand the gate
 * rewrites (`<csv>`, `<mermaid>`) is such an element under its own name, so the reading, which runs before the gate,
 * sees it as it is written. Handed to the reading beside contentAttributesOf (parser/recursive-content.js names no
 * tag), and asked by the writer, which writes such a caption back there when an attribute cannot hold it. Null for any
 * other tag, an exhibit whose body is content (`<fig>`, `<frame>`, `<aside>`) among them.
 *
 * @param {object} node
 * @returns {string|null}
 */
export function leadingChildOf(node) {
  return isFrameable(node?.tagname) && getContentHandler(node.tagname) !== 'default' ? 'caption' : null;
}

// Math-environment family (#543): `<align>`, `<cases>`, `<matrix>`, `<eqnarray>` are loadable
// shorthands of display math, injecting the environment word (`<align>` → `<display-math align>`).
// DERIVED from the table of environment words (core/math-environments.js), which keeps these four
// and adds no other tag. Their vocab entries were removed, so the reservation policy admits them.
// The element page lists them as `shorthand_expansions`; that mirror is bound to the table here.
for (const tag of MATH_ENVIRONMENT_TAGS) {
  shorthandRegistry.register(tag, { tagname: 'display-math', positional: [tag] });
}
{
  const declared = (VOCABULARY['display-math']?.shorthand_expansions ?? [])
    .filter((e) => e.expands_to !== 'display-math')
    .map((e) => `${e.shorthand} → ${e.expands_to}`);
  const table = MATH_ENVIRONMENT_TAGS.map((tag) => `${tag} → display-math ${tag}`);
  if (declared.join('; ') !== table.join('; ')) {
    throw new Error(
      `normalize-to-canonical: display-math.md lists the shorthands [${declared.join('; ')}]; ` +
      `core/math-environments.js keeps [${table.join('; ')}]. Change both together.`,
    );
  }
}

// ─── Drift guards at module load ──────────────────────────────────────────────
// Confirm contentHandler values. These are authoritative in dsl-registry.js;
// if they change, these assertions catch the drift.
const _mathHandler = getContentHandler('$');
const _mathDisplayHandler = getContentHandler('$$');
const _tableHandler = getContentHandler('table');
if (_mathHandler !== 'math') {
  throw new Error(
    `normalize-to-canonical: expected getContentHandler('$') === 'math', got '${_mathHandler}'`,
  );
}
if (_mathDisplayHandler !== 'math-display') {
  throw new Error(
    `normalize-to-canonical: expected getContentHandler('$$') === 'math-display', got '${_mathDisplayHandler}'`,
  );
}
if (_tableHandler !== 'table') {
  throw new Error(
    `normalize-to-canonical: expected getContentHandler('table') === 'table', got '${_tableHandler}'`,
  );
}

// ─── Markdown fence → the canonical code block (#480) ─────────────────────────
//
// A code block is ONE node in three spellings: a Markdown fence (``` or ~~~), the sign <``` … ```> and the
// long form <code-block>…</code-block>. All three leave the gate as the `code-block` node, as the bare and the
// tagged pipe table leave it as one table (below). A fence arrives with its text, read by the Markdown
// library, and is given the rest by the reader of the sign's opener:
//   text         the lines between the fences, each ending with a line break (textOfLines, core/code-block-text.js):
//                what the sign and the long form hold, their code beginning on the line after the opener.
//   attributes   its first line, read as the sign's opener is: the gate hands the document's inner parser the
//                sign spelled with that line (as it hands a tagged table's rows to the same parser) and takes
//                the fields the sign is read with (defaultEnscribeTagAttrs), its @ words among them. So an id,
//                classes and attributes on a fence mean what they mean on the sign, and words the page does not
//                show are kept.
// A first line that reader cannot read loses nothing: its first word alone is asked of the same reader, and
// gives the language where it is read; the code shows, and the run names the words not read. Every attribute
// the block holds is one the sign's reader gave, so the sign the writer writes reads back as the same block. Indented code is the same node to the
// Markdown library, so it is this code block too, with no first line (turning it off is #480's).
// (interpreter.md, "Fenced code: one node in three spellings".)

/**
 * A Markdown `code` node as the canonical code block: its text, and the attributes its first line is read with.
 * @param {object} node - the Markdown library's `code` node (`lang`: the first word of the first line, `meta`: the rest)
 * @param {object} file - unified VFile (may be a plain object with .message)
 * @param {object} [run] - the gate run, which holds the document's inner parser
 * @returns {object} - a `code-block` enscribeTag
 */
function fencedCodeToCodeBlockTag(node, file, run) {
  const tag = makeOpaqueTag('code-block', textOfLines(node.value ?? ''), { contentHandler: getContentHandler('code-block') });
  // The gate runs one rule a node: a fence's caption or title is said here, as a code block's is (flagCodeBlockCaption).
  return flagCodeBlockCaption(standingWhere(node, Object.assign(tag, fenceOpener(node, file, run))), file);
}

/** The attributes a fence's first line is read with, by the reader of the sign's opener. */
function fenceOpener(node, file, run) {
  if (node.lang == null) return {};
  if (!run?.processor) {
    throw new Error(
      'normalize-to-canonical: a fence reached the gate with a first line, and the gate was given no parser ' +
      'to read it with. Pass the document\'s inner parser: .use(enscribeNormalizeToCanonical, { processor }).',
    );
  }
  const { attributes, unread } = readFenceLine(node, run.processor);
  sayFenceBraces(node, attributes, file);
  if (!unread) return attributes;
  const line = node.meta ? `${node.lang} ${node.meta}` : node.lang;
  const language = unread === 'meta' ? attributes : null;
  file?.message?.(language
    ? `the words after this fence's language are not read, and are not kept: ${node.meta}. ` +
      'A fence\'s first line is read as the opener of the code sign <``` … |>.'
    : `this fence's first line is not read, so the code has no language: ${line}. ` +
      'A fence\'s first line is read as the opener of the code sign <``` … |>.',
    node, 'code-block:fence-words');
  return attributes;
}

/**
 * #817 (idioms.md, "What the run says where a form is not read"): a fence opened the Quarto way, with Pandoc's
 * braces (```` ```{r} ````, ```` ```{.python #b} ````), whose first word begins with `{`. Enscribe reads the line as
 * the code sign's opener, so the braces become part of the language and the id; the tip says what each became, and
 * what to write, keeping the author's own id.
 */
function sayFenceBraces(node, attributes, file) {
  // Pandoc's raw block (```` ```{=html} ````) is no language: it gets no tip.
  if (typeof file?.message !== 'function' || !String(node.lang ?? '').startsWith('{') || String(node.lang).startsWith('{=')) return;
  const bare = (word) => String(word).replace(/^\{?\.?/, '').replace(/\}$/, '');
  const language = languageOf({ tagname: 'code-block', positional: [], kwargs: {}, ...attributes }) ?? node.lang;
  const typed = '```' + (node.meta ? `${node.lang} ${node.meta}` : node.lang);
  const id = attributes.id ? String(attributes.id) : null;
  const write = '```' + bare(language).replace(/,$/, '') + (id ? ` #${bare(id)}` : '');
  const words = id ? tipText('braces-id', { typed, language, id, write }, { plain: false }) : tipText('braces', { typed, language, write }, { plain: false });
  sayTipOnce(file, 'braces', words, { node, origin: 'code-block:fence-braces', seen: [node, 'braces'] });
}

/**
 * What a fence's first line is read as: the whole line as the opener of the code sign; else its first word alone, and
 * the rest is not read (`unread: 'meta'`); else nothing (`unread: 'line'`).
 *
 * @param {object} node - a Markdown `code` node with a first line (`lang`)
 * @param {import('unified').Processor} processor - the document's inner parser
 * @returns {{ attributes: object, unread?: 'meta'|'line' }}
 */
function readFenceLine(node, processor) {
  const run = { processor };
  const read = signOpener(node.meta ? `${node.lang} ${node.meta}` : node.lang, run);
  if (read) return { attributes: read };
  const language = node.meta ? signOpener(node.lang, run) : null;
  return language ? { attributes: language, unread: 'meta' } : { attributes: {}, unread: 'line' };
}

/**
 * A fence's language, as the gate reads it (#17): its first line read as the opener of the code sign, then the
 * argument the vocabulary marks `role: language` (languageOf). The walk of the source's parts asks it, so the editor
 * reads a fence's language as the page does. Null for a fence with no first line.
 *
 * @param {object} node - a Markdown `code` node
 * @param {import('unified').Processor} processor - the document's inner parser
 * @returns {string|null}
 */
export function fenceLanguage(node, processor) {
  if (node.lang == null) return null;
  return languageOf({ tagname: 'code-block', positional: [], kwargs: {}, ...readFenceLine(node, processor).attributes });
}

/**
 * What the reader of the sign's opener reads `line` as: the attribute fields of the sign spelled with it and an
 * empty text, or null where it is not read as an opener (the sign then holds more than that empty text).
 */
function signOpener(line, run) {
  const sign = TAGNAME_TO_SIGIL['code-block'];
  const [read, ...rest] = run.processor.parse(`<${sign} ${line} |\n${sign}>`).children ?? [];
  if (read?.type !== 'enscribeTag' || read.content !== '' || rest.length > 0) return null;
  return Object.fromEntries(Object.keys(defaultEnscribeTagAttrs()).map((field) => [field, read[field]]));
}

// ─── Markdown pipe table → the canonical <table md> node (#280, #478) ─────────
//
// A Markdown pipe table is ONE node in two spellings: bare, or inside <table md>…</table>
// (which adds an id, a caption, a class). Both leave the gate as the canonical <table md>
// node, which holds the table twice:
//   content       the pipe rows as the author typed them ('\n' + rows + '\n', what the long
//                 form <table md>…</table> holds). The serializer behind `enscribe lift` /
//                 `lower` writes it back; nothing after the gate parses it again.
//   _parsedCells  the cells as remark-gfm read them (the same carrier the data-format opt-in
//                 uses). The shared walkers, the HTML handler and the JATS emitter read it.
// The cells are carried, not serialized back to a pipe-string and re-parsed (#280: that
// flattened inline markup). The rows are the table's own source text, which the Enscribe
// from-markdown extension keeps on the mdast node as `source` (parser/from-markdown.js), the
// way remark-math keeps `value`. Without them the node had nothing for the serializer to
// write, and `lift` erased every bare table (#478).
//
// Each spelling arrives with one half and is given the other, by the one reader of pipe rows,
// the Markdown library (remark-gfm):
//   bare    has its cells (remark-gfm read them at parse) and is given its rows
//           (gfmTableToParsedCellsTag);
//   tagged  has its rows (its content) and is given its cells: the gate hands the rows to the
//           same library (readMarkdownRows) and reads the cells off the result with the same
//           function the bare table uses (markdownTableCells).
// So what a row means does not depend on the spelling. In particular every `|` in a row is a
// column boundary unless escaped, a tag's own pipe included (interpreter.md §3.1.5).
//
// A column's alignment (`node.align`, which the library reads from the alignment row) is each
// of its cells' `align` (#514; interpreter.md, "A column's alignment is each of its cells'"): the
// field a cell of a table written in HTML carries, so the writers of a table read one field. The
// alignment row itself is in `content`, so `lift` keeps it as typed.

/**
 * The text of a table cell that holds only text, or `null` for a cell that holds markup.
 *
 * This is the one test that decides how a cell is carried. A cell of plain text is carried
 * as `{ text }` (rendered as a text node with no position: byte-identical in the hast
 * snapshots to a data table's string cell). Any other cell (emphasis, code, math, a link, an
 * image, a tag) is carried as `{ inline }`, its nodes kept.
 *
 * @param {object[]} children - a tableCell's inline mdast children
 * @returns {string|null}
 */
function plainCellText(children) {
  let text = '';
  for (const child of children) {
    if (child.type !== 'text') return null;
    text += child.value ?? '';
  }
  return text;
}

/**
 * The cells of a Markdown table, read off the `table` node remark-gfm produced — the ONE
 * place a pipe table's rows become `_parsedCells`, for both spellings.
 *
 * Every cell is read the same way, in the header row as in a body row (`plainCellText`
 * decides):
 *   - plain   → `{ text }`     (the cell's text)
 *   - markup  → `{ inline }`   (the cell's inline children, normalized in place to canonical
 *                               inline mdast by the in-module gate — so cross-references/cites/math then
 *                               resolve in the mdast phase via the `_parsedCells`-descending walkers)
 * So a header cell holds whatever a body cell can. A cell of an aligned column carries its
 * column's alignment as `align` (`left`, `center` or `right`), the header cell too; a cell of a
 * column with no colon, or past the last column, carries none (#514).
 *
 * @param {object} table - remark-gfm table node
 * @param {object} file - unified VFile (may be a plain object with .message)
 * @param {object} run - the gate run (its parser), threaded to the cell sub-walk
 * @param {object} [options]
 * @param {boolean} [options.hasHeaders=true] - false (`-headers`, a tagged-only attribute):
 *   the first row is a body row like the others, and there is no header row
 * @returns {{ headers: Array<{text: string, align?: string}|{inline: object[], align?: string}>|null, rows: Array<Array<{text: string, align?: string}|{inline: object[], align?: string}>>, flags?: string[] }}
 *   `flags` (present only when there is one) are the table's in-document diagnostics: the
 *   handler renders each as a flag row. See rowCellCountFlags.
 */
function markdownTableCells(table, file, run, { hasHeaders = true } = {}) {
  const tableRows = table.children ?? [];
  if (tableRows.length === 0) return { headers: null, rows: [] };
  // A row's warning is located at the row: read from a tag's content too, its rows stand in the
  // document (#524).
  const flags = rowCellCountFlags(tableRows, file, { hasHeaders });

  // A plain cell stays `{ text }`; a cell that holds markup normalizes its inline children
  // in place and carries them as `{ inline }`. Either takes its column's alignment, if it has one.
  const aligned = (cell, column) => (table.align?.[column] ? { ...cell, align: table.align[column] } : cell);
  const readCell = (cell, column) => {
    const children = cell.children ?? [];
    const text = plainCellText(children);
    if (text !== null) return aligned({ text }, column);
    // Same merged pair as the main walk (wave-1): pre-merge, the standalone promotion
    // walk reached these cell interiors through the raw mdast table's children BEFORE
    // this lift ran; with promotion riding the rule walk, the sub-walk must carry it.
    walkNormalize(children, needsGateVisit, (n) => promoteThenNormalize(n, file, run));
    return aligned({ inline: children }, column);
  };
  // Rows in the order of the document: the header row (always the first row of a GFM
  // table), then the body rows.
  const cells = tableRows.map((row) => (row.children ?? []).map(readCell));
  // `-headers`: the table has no header row, so its first row is a body row.
  const carried = hasHeaders
    ? { headers: cells[0], rows: cells.slice(1) }
    : { headers: null, rows: cells };
  return flags.length > 0 ? { ...carried, flags } : carried;
}

/**
 * A row must not lose its place in silence (#478; the warning #283 asked for).
 *
 * The header row sets the columns. remark-gfm keeps EVERY cell of a row that has more cells
 * than that (none is dropped), and adds none to a row that has fewer. So no text is lost —
 * but the row's cells sit under the wrong columns, and the usual cause is an unescaped `|`
 * in a cell: a tag's own pipe (`<b | x>`), a pipe in a code span. This is a rule about a
 * table's rows, not a test for tags: any row whose cell count differs from the header row's
 * is flagged in the table (the returned messages; the handler renders each as a flag row)
 * and warned about on the message stream. Both channels, from the one place a pipe table's
 * rows become cells, so both spellings get it alike.
 *
 * @returns {string[]} one in-document flag per such row
 */
function rowCellCountFlags(rows, file, { hasHeaders }) {
  // The rule and the row numbers are the one function every table asks (lib/table-rows.js, #861): rows are counted
  // from 1, the header row first.
  return rowLengthFlags(rows.map((row) => (row.children ?? []).length), { hasHeaders }).map(({ index, words }) => {
    file?.message?.(
      `Markdown table: ${words}. In a table row every | is a column boundary unless it is escaped (\\|); ` +
      'in a cell, write a tag that carries a pipe as <b>x</b> or <b \\| x>.',
      rows[index],
      'table:row-cell-count',
    );
    return `${words} — an unescaped | in a cell is a column boundary`;
  });
}

/**
 * The bare spelling. Normalize a remark-gfm `table` mdast node to the canonical `<table md>`
 * enscribeTag: its source rows as `content`, and its already-parsed cells as `_parsedCells`
 * — the same carry model the data-format (`csv`/`tsv`/…) opt-in uses (table-cell-parse.js).
 * The table handler renders from `_parsedCells`, straight from the parsed mdast, with no
 * serialize-to-pipe-string + re-parse round-trip (#280); the content is there for the
 * serializer (#478).
 *
 * @param {object} node - remark-gfm table node, carrying its source rows as `node.source`
 * @param {object} file - unified VFile (may be a plain object with .message)
 * @param {object} [run] - the gate run, threaded to the cell sub-walk
 * @returns {object} - a canonical `<table md>` enscribeTag with `_parsedCells` stamped
 */
export function gfmTableToParsedCellsTag(node, file, run) {
  if (typeof node.source !== 'string') {
    // The rows are kept by the Enscribe from-markdown extension. A table without them was
    // parsed by a chain that reads pipe tables (remark-gfm) but lacks that extension
    // (remarkEnscribe). Its node would have nothing for the serializer to write — the
    // defect #478 removed — so it is refused here, loudly, and never carried as ''.
    throw new Error(
      'normalize-to-canonical: a pipe table reached the gate without its source rows. ' +
      'The parser chain must include remarkEnscribe, whose from-markdown extension keeps ' +
      'them (parser/from-markdown.js, enterPipeTableHead).',
    );
  }
  const tag = makeOpaqueTag('table', `\n${node.source}\n`, {
    contentHandler: _tableHandler,
    positional: [MARKDOWN_TABLE_FORMAT],
  });
  tag._parsedCells = markdownTableCells(node, file, run);
  return tag;
}

/**
 * Read a string of Markdown pipe rows with the Markdown library, into the blocks it finds
 * (for well-formed rows: one remark-gfm `table`, exactly as a bare table arrives at the gate).
 *
 * The parser is the document's own inner parser — the processor `remarkRecursiveContent`
 * re-parses every tag's content with — handed to the gate as its `processor` option. No
 * parser chain is assembled here: one of the gate's own would be one more to keep in step.
 * The tags inside the cells get their content parsed by `remarkRecursiveContent` itself (the
 * gate holds an instance of that plugin on the handed-in parser), as a bare table's did at
 * step 1. The gate is NOT run on the result (it is not re-entrant: it keeps per-run state);
 * `markdownTableCells` normalizes the cells with the in-module sub-walk.
 *
 * Known limits of reading here and not at parse. Passes that run before the gate reach a
 * bare table's cells (they are nodes from parse on) and not these: a child-relative `src`
 * in a cell is rebased for the bare spelling only (#476). And the parser handed in always
 * reads the Markdown register, so in a strict-mode document these cells read Markdown.
 */
function readMarkdownRows(rows, run, places) {
  if (!run?.processor) {
    throw new Error(
      'normalize-to-canonical: a <table md> reached the gate, and the gate was given no parser ' +
      'to read its rows with. Pass the document\'s inner parser: ' +
      '.use(enscribeNormalizeToCanonical, { processor }).',
    );
  }
  const tree = run.processor.parse(rows);
  // The rows stand where the tag's words stand in the file (#524), before the tags in them are read.
  if (places) placeIn(tree.children, places);
  run.parseTagContent(tree);
  return tree.children ?? [];
}

// The in-document flags of a tagged table whose rows could not be read as one table. Plain
// words only: a flag is rendered as text, and smart typography would turn `---` or straight
// quotes into something the author cannot type.
const NO_MARKDOWN_TABLE =
  'no Markdown table found — a Markdown table needs a header row and, under it, a delimiter row of dashes';
const CONTENT_BESIDE_ROWS =
  'content beside the rows is not rendered — a <table md> holds one Markdown table (a caption comes first)';

/**
 * The tagged spelling: `<table md>…</table>` (or the one-tag form). The node already holds
 * its rows as `content`; give it its cells, read by the same library and through the same
 * function as the bare table's. `-headers` is honoured here, where the cells are read.
 *
 * A tagged Markdown table ALWAYS leaves here with `_parsedCells`. When its rows could not be
 * read (it names a `src=`; its content holds no table), the cells are empty and a flag says
 * why — so nothing after the gate has to work out that a table is a Markdown table, or guess
 * why it has no cells: the handler and the JATS emitter render what the node carries.
 *
 * A node gets one terminal rule, and every `<table>` used to get the frameable kwarg lift.
 * That lift still runs, last (for string content it changes nothing).
 */
function readMarkdownTableTag(node, file, run) {
  node._parsedCells = taggedMarkdownTableCells(node, file, run);
  return settleFrameable(node, file);
}

function taggedMarkdownTableCells(node, file, run) {
  // Both channels for a table that cannot be read: the flag (in the document) and the warning.
  const unread = (flag, ruleId) => {
    file?.message?.(`<table ${MARKDOWN_TABLE_FORMAT}>: ${flag}.`, node, ruleId);
    return { headers: null, rows: [], flags: [flag] };
  };

  // `src=` takes a data format. A Markdown table's rows are document content, written in the
  // document; they are not loaded from a file or a store.
  if (node.kwargs?.src != null) return unread(MARKDOWN_TABLE_SRC, 'table:markdown-src');

  const blocks = typeof node.content === 'string' ? readMarkdownRows(node.content, run, node.contentPlaces) : [];
  const table = blocks.find((block) => block.type === 'table');
  if (!table) return unread(NO_MARKDOWN_TABLE, 'table:no-markdown-table');

  const hasHeaders = readBoolKwarg(node, 'headers', null, null, true);
  const cells = markdownTableCells(table, file, run, { hasHeaders });
  if (blocks.length === 1) return cells;
  // The tag holds one Markdown table. Anything beside it (a prose paragraph, a second table,
  // a <caption> child) is not rendered — and never silently: flagged and warned about.
  file?.message?.(`<table ${MARKDOWN_TABLE_FORMAT}>: ${CONTENT_BESIDE_ROWS}.`, node, 'table:content-beside-rows');
  return { ...cells, flags: [...(cells.flags ?? []), CONTENT_BESIDE_ROWS] };
}

// ─── Per-construct mapping ────────────────────────────────────────────────────
//
// Each entry is { predicate, normalize }.
// predicate(node) — true if this entry handles the node.
// normalize(node, file) — returns the canonical enscribeTag replacement.
//   The `file` argument is optional; math normalizers ignore it.
//
// Future entries for headings will use `depth`-conditional logic inside
// normalize(). Neither requires structural change here.

// ─── Group B helper: heading → section ───────────────────────────────────────
//
// mdast heading shape: { type: 'heading', depth: 1-6, children: <inline[]> }.
//
// Canonical section shape (matches what a named <section | Title> produces
// post-remarkRecursiveContent): an enscribeTag with tagname 'section' /
// 'sub-section' / 'sub-sub-section', content === [ paragraph wrapping the
// title inlines ]. The downstream section-nesting.js plugin reads this shape
// via section-kinds.js titleFromOwnContent (which unwraps the paragraph).
//
// Depths 4-6 are passed through as a literal HTML <hN> element with an
// informative diagnostic (a named, narrow exception to eHTML's
// otherwise-closed vocabulary — see DESIGN.md §"The <h4>–<h6> exception").

function headingToSection(node) {
  // depth 1/2/3 → section/sub-section/sub-sub-section. The NORMALIZATIONS
  // predicate gates this to depths 1–3, so SECTION_TAGNAMES[depth − 1] (the
  // inverse of section-kinds' SECTION_DEPTH_MAP) is always in range.
  const tagname = SECTION_TAGNAMES[node.depth - 1];
  // Wrap the heading's inline children in a paragraph so the resulting
  // content matches the canonical shape (`content: [paragraph]`) the
  // title rule's builder (section-kinds.js titleFromOwnContent) reads.
  const paragraph = {
    type: 'paragraph',
    children: node.children ?? [],
  };
  return makeTag(tagname, [paragraph]);
}

// The depths a Markdown heading passes through as a literal <hN> (DESIGN.md, "The <h4>–<h6>
// exception"), stated once: the rule below, headingToPassThroughHN and isPassThroughHeading read it.
// LIFESPAN: until #481 applies RUL-1 (a heading of depth 4 to 6 is not an idiom; `####` prints as
// typed). Then this set, headingToPassThroughHN, isPassThroughHeading and its one use, in the
// content-model check (plugins/content-model.js, which counts such a heading as a section), go.
const PASS_THROUGH_HEADING_DEPTHS = new Set([4, 5, 6]);
const passThroughHName = (depth) => `h${depth}`;

/**
 * Is this node the paragraph the gate made of a Markdown heading of depth 4 to 6 (rendered as
 * <h4>–<h6> through its `hName`)? The one place that answers "is this a deep heading", for the
 * content-model check (shape-tokens.md, "What a tag may hold is checked"). LIFESPAN: #481 (above).
 *
 * @param {object} node
 * @returns {boolean}
 */
export function isPassThroughHeading(node) {
  if (node?.type !== 'paragraph' || typeof node.data?.hName !== 'string') return false;
  for (const depth of PASS_THROUGH_HEADING_DEPTHS) if (node.data.hName === passThroughHName(depth)) return true;
  return false;
}

function headingToPassThroughHN(node, file) {
  // Build a raw mdast `html` node containing the literal <hN>…</hN> tags
  // with the inline children preserved between them. Using an `html`
  // wrapper is the established pattern for "literal HTML pass-through";
  // mdast-util-to-hast carries `html` nodes verbatim through to hast.
  //
  // A simpler alternative — emit a hast `element` directly — would not
  // work because this stage produces mdast (the unified processor runs
  // mdast transforms before mdast→hast). We must stay in mdast.
  //
  // The children array on the resulting wrapper carries the heading's
  // inline children, sandwiched between `html` open/close tags. This
  // lets emphasis / strong / inlineCode inside an <h4> still be lifted
  // by group C (the walker recurses into children).
  if (file && typeof file.message === 'function') {
    file.message(
      `heading depth ${node.depth} exceeds eHTML's three section levels; ` +
      `passed through as <h${node.depth}>`,
      node,
      'normalize-to-canonical:heading-depth-out-of-range',
    );
  }
  return {
    type: 'paragraph',  // benign wrapper; the raw html tags around its children
                        // produce the actual <hN>…</hN> in the rendered output
    data: { hName: passThroughHName(node.depth) },  // hast hint: render this mdast node as <hN>
    children: node.children ?? [],
  };
}

// ─── Group C helper: inline lift table ───────────────────────────────────────
//
// Each entry: { predicate, normalize }. The predicate identifies an mdast
// inline node type; the normalize function returns the canonical enscribeTag.
// Recursion is the walker's responsibility — these rules are 1-to-1 on a
// single node.
//
// Decided mappings (the stylistic side, not the semantic side — see
// vocabulary entries i.md / b.md):
//   emphasis → <i>          (stylistic italics; the semantic <em> exists but
//                            markdown stars are treated as stylistic)
//   strong   → <b>          (stylistic bold; same reasoning vs <strong>)
//   delete   → <s>          (GFM strikethrough)
//   inlineCode → <inline-code> with opaque content (the value is the code text)
//   link     → <a> with an href: every link the reader makes is an address in
//              text (Markdown's link syntax is not read; liftLink)
//   break    → pass through as a literal <br> (no diagnostic — line breaks
//              are common; per-occurrence notices would be noise)
//   html     → pass through with a diagnostic about round-trip non-guarantee
//
// footnoteReference / footnoteDefinition are NOT idioms, but they DO get a lift —
// to their literal source text (#407, below), so no content is lost and no dead
// marker is minted. (A bracket link, an image, a reference link and a definition
// line are never nodes: the reader does not read them, shorthand-syntax.md.)

// Each keeps the place of the Markdown it is made from (#868), as inline code does.
function liftEmphasis(node) {
  return standingWhere(node, makeTag('i', node.children ?? []));
}

function liftStrong(node) {
  return standingWhere(node, makeTag('b', node.children ?? []));
}

function liftDelete(node) {
  return standingWhere(node, makeTag('s', node.children ?? []));
}

function liftInlineCode(node) {
  // inline-code is opaque (the code text is the verbatim content); its
  // contentHandler comes from getContentHandler (dsl-registry).
  return standingWhere(node, makeOpaqueTag('inline-code', node.value ?? '', {
    contentHandler: getContentHandler('inline-code'),
  }));
}

// What the gate makes keeps the place of what it stands for: code and mathematics, so `lift` and `lower` name it
// where no form holds them (#488), and a footnote's text, so a tip names its place (#817).
function standingWhere(node, tag) {
  if (node.position) tag.position = node.position;
  return tag;
}

// The tags whose words are a link's words: `<a>`, and `<email>`, which shows its address as a
// mailto: link (packages/ehtml/elements/email.md). Inside them an address the reader found is
// words (idioms.md, "An address in text is a link").
const LINK_TAGNAMES = new Set(['a', 'email']);

// Replace each address the reader made a link (every link it makes, liftLink), at any depth of
// `nodes`, with its words. A note in them (`<note | …>`, and `<^ …>`, which the parser names a note) is
// left as it is: its words are shown in the notes, not in the link.
function addressesAsWords(nodes) {
  return nodes.flatMap((n) => {
    if (n?.type === 'link') return addressesAsWords(n.children ?? []);
    if (isEnscribeTag(n, 'note')) return [n];
    if (Array.isArray(n?.children)) n.children = addressesAsWords(n.children);
    if (isEnscribeTag(n) && Array.isArray(n.content) && !n.isOpaqueContent) n.content = addressesAsWords(n.content);
    return [n];
  });
}

// An address the reader found in text (GFM's autolink literal; idioms.md, "An address in text is a
// link") lifts to `<a>`, its words the address as typed and its href the reader's (`http://` added
// before `www.`, `mailto:` before an email). Every link the reader makes is one: Markdown's link
// syntax is not read (shorthand-syntax.md, "Markdown links and images are not read"), so there is no
// bracket link to tell apart from it, and no literal to rebuild from parsed parts.
function liftLink(node) {
  return makeTag('a', node.children ?? [], { kwargs: node.url ? { href: node.url } : {} });
}

// GFM footnotes are NOT an enscribe idiom (#407): the native footnote is the
// <note> tag (and its sigil <^ …>, #416). Both GFM footnote forms
// render as their LITERAL source — the honest degrade every unsupported markdown
// form gets — so no live-looking marker is minted and, crucially, no authored
// content is lost. (Before #407 a footnote reference half-processed into a dead
// `<sup><a href="#user-content-fn-1">` while its definition body vanished — the
// content-loss trap the issue names.) These normalize to *text*, not to an
// enscribe element, so they have no canonical-node row in idioms.md.

// `[^1]` → the literal characters `[^1]`. Label preserves the author's casing
// (mdast `identifier` is lowercased; `label` is as-typed).
function liftFootnoteReference(node) {
  // The text stands where the reference was typed, so what is said about it names its place (#817).
  return standingWhere(node, { type: 'text', value: `[^${node.label ?? node.identifier ?? ''}]` });
}

// `[^1]: body` → literal. A block node whose children are the body's blocks; emit
// the `[^label]: ` prefix as literal text merged into the body's FIRST paragraph
// (the common single-paragraph case → one paragraph), any further blocks
// following. The body's own inline formatting still renders. 1-to-N so a
// multi-paragraph body splices cleanly; the returned nodes never re-match the
// predicate (paragraph/text), so the walker's re-visit terminates.
function liftFootnoteDefinition(node) {
  // The prefix stands at the definition's start, up to its body where that is known (#817).
  const prefix = { type: 'text', value: `[^${node.label ?? node.identifier ?? ''}]: ` };
  const body = node.children?.[0]?.position?.start;
  if (node.position?.start) prefix.position = { start: node.position.start, end: body ?? node.position.start };
  const blocks = node.children ?? [];
  if (blocks.length > 0 && blocks[0].type === 'paragraph') {
    const [first, ...rest] = blocks;
    return [{ ...first, children: [prefix, ...(first.children ?? [])] }, ...rest];
  }
  // Empty or block-first body: the prefix stands on its own paragraph.
  return [{ type: 'paragraph', children: [prefix] }, ...blocks];
}

function liftHardBreak(_node) {
  // Pass through as a literal <br> via the mdast→hast hName hint.
  return {
    type: 'break',           // mdast type
    data: { hName: 'br' },   // hast hint
  };
}

// A whole HTML comment node — `<!-- … -->` with nothing else. Per
// shorthand-syntax.md §"Interpreter-level resolution of raw HTML", an HTML
// comment is STRIPPED from the output entirely (the interpret-plugin html
// handler drops it). It is not "passed through" and has no eHTML round-trip,
// so the passthrough warning does not apply — a comment is a sanctioned,
// inert construct, not unrecognized markup.
const isHtmlComment = (node) => typeof node.value === 'string' && /^<!--[\s\S]*-->$/.test(node.value.trim());

function liftRawHtml(node, file) {
  if (!isHtmlComment(node) && file && typeof file.message === 'function') {
    file.message(
      'raw HTML passed through; eHTML round-trip not guaranteed for this fragment',
      node,
      'normalize-to-canonical:raw-html-passthrough',
    );
  }
  return node;
}

// ─── Group D helper: structured-element kwarg → child-tag lift ───────────────
//
// Per DESIGN.md §"Structured-data-container tags", a structured-element tag
// (registered in @enscribejs/enscribe/core/structured-elements.js — today: <meta>,
// <author>) accepts two authoring forms: kwargs and child tags. Both produce
// the same eHTML child-tag canonical shape. The lift here converts the
// kwarg form to the child-tag form per the per-tag spec, so downstream
// consumers see one shape.
//
// Per-spec field meanings (see structured-elements.js for the schema):
//   acceptedKwargs    — accepted kwargs at all; rest are warned + dropped.
//   liftedKwargs      — subset that lifts from kwarg form to child-tag form.
//                       Accepted-but-not-lifted kwargs stay as kwargs (e.g.
//                       <meta>'s `type`, which controls structural routing).
//   booleanKwargs     — boolean markers always stay as kwargs (e.g.
//                       <author>'s `+corresponding`).
//   misusePartnerTag  — if set, an unknown kwarg accepted by the partner
//                       triggers a "did you mean <partner>?" hint. Today
//                       only <meta> pairs with <config>; the <config>
//                       partner consults are done via the apparatus-allowlists
//                       isConfigKwarg predicate (since <config> is not itself
//                       a structured element).
//
// <config> remains kwarg-driven and handled by the legacy liftConfigKwargs
// below — its content is processing options, not a record of named
// document-descriptive fields, and the authoring surface today is kwargs-only.

function liftStructuredKwargs(node, file) {
  const tagname = node.tagname;
  const spec = getStructuredSpec(tagname);
  if (!spec) return node; // defensive; gate's predicate should filter

  const kwargs = node.kwargs ?? {};
  const newKwargs = {};
  const liftedChildren = [];

  // Boolean-kwarg surface unification: +key / -key forms arrive in
  // node.booleans; key=true / key=false kwarg forms arrive in node.kwargs.
  // For any key declared in spec.booleanKwargs, promote node.booleans[key]
  // into node.kwargs so the canonical eHTML home is uniformly node.kwargs
  // (which is what the schema's aggregateHtmlProps(mapAttributes(...)) iterates). Without this,
  // the +form would not render to an HTML attribute through the schema
  // dispatcher (booleans are read only by per-tag handlers, not the schema
  // dispatch). Performed before the kwarg loop so the boolean-promoted key
  // lands in newKwargs via the boolean-kwarg branch below.
  if (node.booleans) {
    for (const key of spec.booleanKwargs) {
      if (node.booleans[key] !== undefined) {
        kwargs[key] = node.booleans[key];
        delete node.booleans[key];
      }
    }
  }

  const partner = spec.misusePartnerTag;
  const partnerSpec = partner ? getStructuredSpec(partner) : null;

  for (const [key, value] of Object.entries(kwargs)) {
    if (spec.booleanKwargs.has(key)) {
      // Boolean marker — keep as kwarg. (Booleans authored via `+key` arrive
      // in node.booleans, not node.kwargs, so this branch is reached only when
      // the author wrote `key=true`-style. Either way the canonical home is
      // the kwarg surface.)
      newKwargs[key] = value;
    } else if (spec.liftedKwargs.has(key)) {
      // Lift to a child tag. The child holds a single text node with the
      // kwarg's value. Downstream structural plugins consume the canonical
      // child-tag form (e.g. article-structuring promotes <title> to
      // <article-title> inside <meta>).
      liftedChildren.push(makeTag(key, [{ type: 'text', value: String(value) }]));
    } else if (spec.acceptedKwargs.has(key)) {
      // Allowlisted but not lifted. Stays as a kwarg.
      newKwargs[key] = value;
    } else if (partner === 'config' && isConfigKwarg(key)) {
      // Misuse: a <config>-shaped key on <meta>. The partner-pair message
      // is hard-coded for the <meta> ↔ <config> pairing because <config>
      // doesn't have a STRUCTURED_ELEMENTS entry to consult.
      file?.message?.(
        `<${tagname}> does not accept '${key}' — this is a <config> setting. ` +
        `<${tagname}> holds descriptive document metadata; ` +
        `<config> holds processing options. ` +
        `See DESIGN.md "<meta> is for metadata; <config> is for options".`,
        node,
        `normalize-to-canonical:config-kwarg-in-${tagname}`,
      );
      // Dropped.
    } else if (partnerSpec?.acceptedKwargs.has(key)) {
      // Generic partner-misuse for structured-element pairs (when the
      // partner is itself a structured element). Today no pair uses this
      // path (the only pair is <meta>↔<config>, handled above), but the
      // mechanism is here for future structured-element pairings.
      file?.message?.(
        `<${tagname}> does not accept '${key}' — this is a <${partner}> kwarg. ` +
        `Did you mean to author <${partner}>?`,
        node,
        `normalize-to-canonical:${partner}-kwarg-in-${tagname}`,
      );
      // Dropped.
    } else {
      // Unknown.
      file?.message?.(
        `<${tagname}> received unknown kwarg '${key}'. Accepted <${tagname}> kwargs: ` +
        `${[...spec.acceptedKwargs].join(', ')}.`,
        node,
        `normalize-to-canonical:unknown-${tagname}-kwarg`,
      );
      // Dropped.
    }
  }

  node.kwargs = newKwargs;
  // Prepend lifted children so they appear before any author-supplied child
  // tags (preserving the author's child-tag ordering for those they wrote
  // directly).
  if (liftedChildren.length > 0) {
    const existingContent = Array.isArray(node.content) ? node.content : [];
    // The children already read from the attributes that are content (a document's title and subtitle: the reading,
    // parser/recursive-content.js) stand first, as they head the record; the fields lifted here follow them.
    const read = new Set(contentAttributesOf(node.tagname).map(([, child]) => child));
    let lead = 0;
    while (lead < existingContent.length && isEnscribeTag(existingContent[lead]) && read.has(existingContent[lead].tagname)) lead++;
    node.content = [...existingContent.slice(0, lead), ...liftedChildren, ...existingContent.slice(lead)];
  }

  // Optional child-tag validation. Opt-in per spec.validateChildren — off for
  // <meta> (behavior-preserving with the pre-migration code, which never
  // validated children); on for <author> (new interface, fresh expectations).
  if (spec.validateChildren) {
    const content = Array.isArray(node.content) ? node.content : [];
    for (const child of content) {
      if (
        isEnscribeTag(child) &&
        typeof child.tagname === 'string' &&
        !spec.childAllowlist.has(child.tagname)
      ) {
        file?.message?.(
          `<${tagname}> does not accept <${child.tagname}> as a child tag. ` +
          `Accepted children: ${[...spec.childAllowlist].join(', ')}.`,
          child,
          `normalize-to-canonical:unknown-${tagname}-child`,
        );
        // Leave the child in place (always-renders pattern; the child still
        // renders, the author sees the diagnostic).
      }
    }
  }

  return node;
}

// ─── Group D2 helper: a frameable's caption, settled ─────────────────────────
//
// A frameable's `caption=` and `title=` are content: they were read as the children of their names where the content of
// tags is read (parser/recursive-content.js, "Attributes that are content"; #515), and the <caption> that opens a body
// kept as written was taken out of it there ("A body kept as written"), so nothing is lifted here. What is left to this
// step is the flag for a second caption, one the reading set aside.
function settleFrameable(node, file) {
  flagSecondCaption(node, file);
  return node;
}

// An exhibit has one caption (frameable.md, "What a frameable holds beside its caption"): with caption= written too,
// the <caption> that opened its body was taken out of it and set aside by the reading (recursive-content.js, "One of
// each"), so its body stays what it is. It is not shown, and it is flagged on both channels, as a Markdown table flags
// content beside its rows: the warning here, and the mark the shared caption step places after the caption
// (lib/frameable.js extractFrameableChildren). Plain words: a flag is rendered as text.
const TWO_CAPTIONS = 'the <caption> in its body is not shown: caption= already gives its caption';
const TWO_CAPTIONS_RULE = 'frameable:two-captions';
function flagSecondCaption(node, file) {
  if (!(node.setAside ?? []).some((child) => isEnscribeTag(child, 'caption'))) return;
  file?.message?.(`<${node.tagname}>: ${TWO_CAPTIONS}.`, node, TWO_CAPTIONS_RULE);
  node._captionFlag = { type: 'enscribeTagError', source: `<${node.tagname}>`, error: TWO_CAPTIONS, warnedAs: TWO_CAPTIONS_RULE };
}

// #850: a statement is named by its `<name>` (`name=` is read as one); the theorem family is the vocabulary's
// `theorem-family`. What is not its name is flagged: a warning at the statement, and a mark before its words, which stay
// in the statement. A `<title>` written inside it, in its body or in a paragraph of it (a one-paragraph body keeps its
// <p>); and a second `<name>` (`name=` and a <name> child, or two children): the first is its name.
const TITLE_INSIDE = 'a <title> written inside is not its name (write its name in the name attribute or a <name> child)';
const TITLE_INSIDE_RULE = 'statement:title-inside';
const NAMED_TWICE = 'its name is written twice (the name attribute and a <name> child, or two children): the first is its name, and the other is not';
const NAMED_TWICE_RULE = 'statement:named-twice';
const isStatement = (tagname) => VOCABULARY[tagname]?.category === 'theorem-family';
const holdsTitle = (nodes) => (nodes ?? []).some((c) => isEnscribeTag(c, 'title'));
const namesIn = (nodes) => (nodes ?? []).filter((c) => isEnscribeTag(c, 'name')).length;
const flagsStatement = (node) => Array.isArray(node.content)
  && (holdsTitle(node.content) || node.content.some((c) => c?.type === 'paragraph' && holdsTitle(c.children)) || namesIn(node.content) > 1);
function flagStatement(node, file) {
  const flag = (child, error, rule, source) => {
    file?.message?.(`<${node.tagname}>: ${error}.`, node, rule);
    const mark = { type: 'enscribeTagError', source, error, warnedAs: rule };
    return [mark, { type: 'text', value: ' ' }, ...(Array.isArray(child.content) ? child.content : [])];
  };
  const inLine = (children) => children.flatMap((c) => (isEnscribeTag(c, 'title') ? flag(c, TITLE_INSIDE, TITLE_INSIDE_RULE, '<title>') : [c]));
  let named = false;
  node.content = node.content.flatMap((child) => {
    if (isEnscribeTag(child, 'title')) return [{ type: 'paragraph', children: flag(child, TITLE_INSIDE, TITLE_INSIDE_RULE, '<title>') }];
    if (isEnscribeTag(child, 'name')) {
      if (!named) { named = true; return [child]; }
      return [{ type: 'paragraph', children: flag(child, NAMED_TWICE, NAMED_TWICE_RULE, '<name>') }];
    }
    if (child?.type === 'paragraph' && holdsTitle(child.children)) return [{ ...child, children: inLine(child.children) }];
    return [child];
  });
  return node;
}

// #857: a code block has no caption and no title (#820: a listing with a caption is a figure that holds its code). One
// written on it is not shown, and the run says so, and how to write one; the attribute is kept, so `lift` and `lower`
// write it back and the author's words stay in the source.
const CODE_CAPTION_RULE = 'code-block:caption-not-shown';
const CODE_CAPTION_ATTRIBUTES = ['caption', 'title'];
const holdsCodeCaption = (node) => CODE_CAPTION_ATTRIBUTES.some((a) => node.kwargs?.[a] !== undefined);
function flagCodeBlockCaption(node, file) {
  for (const attribute of CODE_CAPTION_ATTRIBUTES) {
    if (node.kwargs?.[attribute] === undefined) continue;
    file?.message?.(`<code-block>: a code block has no ${attribute}, so its ${attribute}= is not shown; a listing with a ${attribute} is a figure that holds its code: <fig ${attribute}="…" | <code-block …>>.`, node, CODE_CAPTION_RULE);
  }
  return node;
}

function liftConfigKwargs(node, file) {
  const kwargs = node.kwargs ?? {};
  const newKwargs = {};

  // <meta>'s accepted kwargs come from the structured-element spec — that's
  // where <meta>'s allowlist lives post-migration. The misuse hint fires when
  // a <meta>-shaped kwarg appears on <config>.
  const metaSpec = getStructuredSpec('meta');
  const isMetaShapedKey = (key) => metaSpec?.acceptedKwargs.has(key) ?? false;

  for (const [key, value] of Object.entries(kwargs)) {
    if (isConfigKwarg(key)) {
      newKwargs[key] = value;
    } else if (isMetaShapedKey(key)) {
      // Misuse: a <meta>-shaped key on <config>.
      file?.message?.(
        `<config> does not accept '${key}' — this is a <meta> kwarg. ` +
        `<meta> holds descriptive document metadata (title, author, date, etc.); ` +
        `<config> holds processing options (citation-style, numbering, etc.). ` +
        `See DESIGN.md "<meta> is for metadata; <config> is for options".`,
        node,
        'normalize-to-canonical:meta-kwarg-in-config',
      );
      // Dropped.
    } else {
      const liveKeys = [...CONFIG_KWARGS.keys()];
      file?.message?.(
        `<config> received unknown kwarg '${key}'. Accepted <config> kwargs: ` +
        `${liveKeys.join(', ')}, or any starting with xref-prefix-.`,
        node,
        'normalize-to-canonical:unknown-config-kwarg',
      );
      // Dropped.
    }
  }

  node.kwargs = newKwargs;
  return node;
}

/** Display math's environment word in canonical form (Group A1.8 below, #543). */
function canonicalEnvironmentWord(node, file) {
  const written = node.positional[0];
  const word = starredMathEnvironment(written);
  if (word !== null) {
    node.positional = [word, ...node.positional.slice(1)];
    // What the author wrote about numbering on this display, if anything (+/-numbered or
    // numbered=…): the one reader of an element boolean, with no config, and null for "not
    // written" (an `undefined` default would take readBoolKwarg's own default, true).
    const flag = readBoolKwarg(node, 'numbered', null, null, null);
    if (flag === null) {
      node.booleans = { ...node.booleans, numbered: false };
    } else if (flag === true && file && typeof file.message === 'function') {
      file.message(
        `<display-math>: "${written}" is LaTeX's ${word} unnumbered, and the display also says +numbered; ` +
        'the flag decides, so it is numbered.',
        node,
        'normalize-to-canonical:starred-environment-numbered',
      );
    }
  }
  if (node.positional.length === 1 && node.positional[0] === DEFAULT_MATH_ENVIRONMENT) node.positional = [];
  return node;
}

// ─── Per-construct mapping ────────────────────────────────────────────────────
//
// Each entry: { predicate, normalize }.
//   predicate(node) — true if this entry handles the node.
//   normalize(node, file) — returns the canonical replacement (enscribeTag or
//     a benign mdast wrapper, depending on the form).
//
// Ordering IS behaviorally significant. Dispatch is first-match (`.find()` in
// normalizeNode), and the terminal rules ARE mutually exclusive by node type /
// tagname — BUT the cipher/alias rules (sigil rewrite, figure→fig, shorthand
// expansion; marked `alias: true`) are not terminal: they substitute the tagname
// and the node is then re-dispatched, so an alias rule must precede any terminal
// rule it feeds into. Concretely, the figure→fig and shorthand rules sit ahead of
// the frameable caption lift (Group A2.5) because a `<figure caption=…>` /
// `<csv caption=…>` must alias FIRST, then lift (#448). The order otherwise
// follows the reading order in the file header.

// ─── Lists in one shape (#484, part 2) ────────────────────────────────────────
//
// Every spelling of a list is, after the gate, a `<list>` tag that holds only `<li>` tags (lists.md, "One shape"):
// Markdown's `-`, `*`, `+` and `1.`; the markers `<li>`, `<->` and `<*>`, which the parser reads as an empty `<li>` of
// the form `item-marker`, the item's blocks after it; `<li | …>`; a `-` item inside a `<list>`; an importer's tree. An
// item runs from its start to the next item's start, whatever starts it. The tree keeps each item's paragraphs as
// written; whether an item shows its one paragraph bare is decided where it is shown (showsParagraphBare,
// lib/content-model.js). An `<li>` outside a list is left as it is: the page shows it as written, and says so
// (handlers/li.js).

/** A marker the parser read (`<li>`, `<->`, `<*>`): an `<li>` with nothing in it, which the blocks after it fill. */
const isItemMarker = (node) => isEnscribeTag(node, 'li') && node.form === 'item-marker';

/** A list already in its one shape: it holds only items, none a bare marker, each holding its blocks. */
const isGrouped = (node) => (Array.isArray(node.content) ? node.content : [])
  .every((child) => isEnscribeTag(child, 'li') && !isItemMarker(child) && !child.paragraphUnwrapped);

/** Markdown's list → the `<list>` tag: `ordered` is its flag, and a start other than 1 its setting. */
function markdownListToTag(node) {
  const items = (node.children ?? []).filter((item) => item.type === 'listItem').map((item) => {
    const li = makeTag('li', [...(item.children ?? [])]);
    if (item.position) li.position = item.position;
    return li;
  });
  const booleans = node.ordered ? { ordered: true } : {};
  const kwargs = node.ordered && typeof node.start === 'number' && node.start !== 1 ? { start: String(node.start) } : {};
  return standingWhere(node, makeTag('list', items, { booleans, kwargs }));
}

/**
 * A `<list>`'s content, grouped into its items. A marker opens an item; `<li | …>` is an item, which keeps its
 * attributes; a Markdown list's items are items. Every other block extends the item open before it. What stands before
 * the first item is said, and stands before the list.
 */
function groupListItems(node, file) {
  const items = [];
  const before = [];
  let open = null;
  for (const child of Array.isArray(node.content) ? node.content : []) {
    if (isItemMarker(child)) {
      open = makeTag('li', []);
      if (child.position) open.position = child.position;
      items.push(open);
    } else if (isEnscribeTag(child, 'li')) {
      // Its words were read when the tag was: a pipe body of one paragraph is read bare (shape-tokens.md, the
      // single-paragraph pipe body). In a list's item the tree keeps that paragraph, as it keeps every item's.
      if (child.paragraphUnwrapped) {
        child.content = [{ type: 'paragraph', children: Array.isArray(child.content) ? child.content : [] }];
        delete child.paragraphUnwrapped;
      }
      if (!Array.isArray(child.content)) child.content = [];
      open = child;
      items.push(open);
    } else if (child?.type === 'list') {
      for (const item of child.children ?? []) {
        if (item.type !== 'listItem') continue;
        open = makeTag('li', [...(item.children ?? [])]);
        if (item.position) open.position = item.position;
        items.push(open);
      }
    } else if (open) {
      open.content.push(child);
    } else {
      before.push(child);
    }
  }
  node.content = items;
  if (!before.length) return node;
  file?.message?.('<list> holds something before its first item: it is shown before the list.', before[0], 'list:before-first-item');
  return [...before, node];
}

const NORMALIZATIONS = [
  // ─── Delegated-parser nodes (the historical "normalize-markdown" job) ───
  //
  // remark-math: inline math
  // remark-math produces: { type: 'inlineMath', value: '<LaTeX string>' }
  // Canonical target: enscribeTag with the canonical eHTML tagname
  //   'inline-math' (NOT the sigil token '$' — produce the canonical name
  //   directly so the walker does not need a separate sigil-rewrite pass).
  {
    predicate: (node) => node.type === 'inlineMath',
    normalize: (node) =>
      standingWhere(node, makeOpaqueTag('inline-math', node.value, { contentHandler: _mathHandler })),
  },

  // remark-math: display math
  // remark-math produces: { type: 'math', meta: null|string, value: '<LaTeX>' }
  // Canonical target: enscribeTag with tagname 'display-math'.
  // Note: math.meta has no canonical analog and is discarded — correct.
  {
    predicate: (node) => node.type === 'math',
    normalize: (node) =>
      standingWhere(node, makeOpaqueTag('display-math', node.value, { contentHandler: _mathDisplayHandler })),
  },

  // Markdown: fenced (and indented) code → the code block, its first line read as the sign's opener (#480).
  {
    predicate: (node) => node.type === 'code',
    normalize: (node, file, run) => fencedCodeToCodeBlockTag(node, file, run),
  },

  // remark-gfm: pipe table
  // remark-gfm produces: { type: 'table', align: [...], children: [tableRow...] }
  // Canonical target: enscribeTag with tagname 'table', format 'md', CARRYING its
  // already-parsed cells as `_parsedCells` (see gfmTableToParsedCellsTag).
  //
  // This supersedes the original AUD-20 "Option A" (serialize → pipe-string → re-parse),
  // which flattened inline markup in cells (#280). Carrying the parsed cells preserves
  // the markup of every cell, header cells included (#478).
  {
    predicate: (node) => node.type === 'table',
    // Where it stands, as every block the gate makes: the export asks the render about it by its place (#836).
    normalize: (node, file, run) => standingWhere(node, gfmTableToParsedCellsTag(node, file, run)),
  },

  // A list, in one shape (#484, part 2; lists.md, "One shape"): Markdown's list becomes the `<list>` tag, and a
  // `<list>` groups its items.
  {
    predicate: (node) => node.type === 'list',
    normalize: (node) => markdownListToTag(node),
  },
  {
    predicate: (node) => isEnscribeTag(node, 'list') && !isGrouped(node),
    normalize: (node, file) => groupListItems(node, file),
  },

  // ─── Group A: sigil tagname rewrite (the tagname↔sigil cipher, lift) ───
  //
  // An authored sigil-form tag (e.g. <# heading #>, <$ x $>) reaches this
  // stage as an enscribeTag whose tagname is the literal sigil token.
  // Rewrite to the canonical eHTML vocabulary name so no downstream stage
  // sees a sigil tagname. Uniform across section sigils and math/code
  // sigils.
  {
    // alias: pure tagname substitution — re-dispatch so a terminal rule keyed on
    // the canonical name (e.g. a frameable lift) still fires (#448).
    alias: true,
    predicate: (node) => isEnscribeTag(node) && isSigilTagname(node.tagname),
    normalize: (node) => {
      node.tagname = SIGIL_TO_TAGNAME[node.tagname];
      return node;
    },
  },

  // ─── Group A1.5: authoring-alias tagname rewrite ──────────────────────
  //
  // Rewrite an authored alias tagname (TAGNAME_ALIASES, defined above) to its canonical
  // eHTML name at the gate, so all downstream tagname-keyed lookups (NUMBERED_TAGNAMES, the
  // handler dispatch, xref-resolution prefixes, JATS export, lift) see the single canonical
  // name. Two families today: `figure → fig` (Phase 3 slice 3b, 2026-05-28; DESIGN.md
  // §"Frameable elements") and `math → display-math` (#466 — the canonical element cannot be
  // named `math`, the reserved MathML tag). Each also has a defensive `shorthand_expansions`
  // vocab alias (which would catch a node that somehow bypassed this gate); the gate rewrite
  // and the vocab alias coexist intentionally.
  //
  // #448: this is an alias — after the tagname flips, the node is RE-DISPATCHED (see
  // normalizeNode) so a terminal rule keyed on the canonical name still fires. Without that,
  // `<figure caption=…>` rendered differently from `<fig caption=…>` (the alias consumed the
  // one normalization slot).
  {
    alias: true,
    predicate: (node) => isEnscribeTag(node) && TAGNAME_ALIASES.has(node.tagname),
    normalize: (node) => {
      node.tagname = TAGNAME_ALIASES.get(node.tagname);
      return node;
    },
  },

  // ─── Group A1.6: a link — <a>'s positional URL → href; a link's words hold no link ───
  //
  // `<a>` takes the link target as its first positional argument:
  // `<a https://example.com | text>`. Promote that positional to the
  // canonical `href` kwarg so downstream schema dispatch maps it like any
  // other attribute (the `href=` kwarg form remains the explicit alternative
  // and wins if both are present). The positional form covers ordinary
  // absolute/relative URLs and query strings unquoted (`?a=1&b=2` parses fine).
  // It does NOT cover: fragment-only targets (`#sec` is parsed as an id, so use
  // `href="#sec"`); and URLs containing `>` or spaces (the parser has no quoted-
  // positional form — use the `href="..."` kwarg).
  //
  // A link's words hold no link (idioms.md, "An address in text is a link"): an address the
  // reader found in the words of a LINK_TAGNAMES tag is words. Both steps leave a node that has
  // had them unchanged, so the rule may meet a node twice.
  {
    predicate: (node) => isEnscribeTag(node) && LINK_TAGNAMES.has(node.tagname),
    normalize: (node) => {
      readLinkTarget(node);
      if (Array.isArray(node.content) && !node.isOpaqueContent) node.content = addressesAsWords(node.content);
      return node;
    },
  },

  // ─── Group A1.7: shorthand expansion (shared map) ─────────────────────
  //
  // Tag shorthands rewrite to their canonical (host) form through the shared
  // `shorthandRegistry` (interpreter/lib/shorthand-expansions.js). Slice 2
  // lifts the book-part family into that map (output-neutral); the DSL
  // families join in slice 3.
  //
  // First-match dispatch is preserved by keeping the condition IN the
  // predicate via `matches()`: a book-part shorthand matches only in book
  // context, exactly as the former inline predicate did. This is what keeps
  // `<glossary>` resolving to its standalone vocab meaning in articles — the
  // predicate does not match there, so `.find()` moves on to glossary's other
  // normalizations (book-part.md L68 vs glossary.md). `_bookContextFlag` is
  // set per-document at the entry point below.
  //
  // #448: alias — a shorthand rewrites the tagname to its host (`csv`→`table`,
  // `mermaid`→`diagram`, book-part families→`book-part`), so the node is
  // RE-DISPATCHED to reach a terminal rule keyed on the host name (the frameable
  // caption lift for `<csv caption=…>`). Latent for the string-content hosts
  // (table/diagram content is opaque, so the lift no-ops either way), but the
  // re-dispatch keeps the shorthand and direct forms identical by construction.
  {
    alias: true,
    predicate: (node) =>
      isEnscribeTag(node) &&
      shorthandRegistry.matches(node, { isBook: _bookContextFlag.isBook }),
    normalize: (node) => shorthandRegistry.expand(node),
  },

  // ─── Group A1.8: display math's environment word in canonical form (#543) ───
  //
  // A display names its LaTeX environment as its leading word, on the named tag (`<math align>`; a math sign takes no
  // word, #482). What
  // each word means is stated once, in core/math-environments.js; here the word is put in
  // the one form every reader then sees (format-words.md, "The math environments"):
  //   - a starred word whose LaTeX form numbers is the word with -numbered (`align*` →
  //     `align -numbered`). With +numbered (or numbered=true) also written, a warning, and
  //     the flag decides. A mathtools star (`matrix*`) is not read: it stays a word, and the
  //     validation below warns about it;
  //   - the default, `equation`, written out, is dropped, so `<math equation>` … `</math>` and
  //     `<$$ … $$>` are one node — only when it is the one positional, so that no other
  //     word moves into its place.
  // Reached after the sigil/alias rules re-dispatch (`$$` and `math` → `display-math`).
  // Whether the word is in the set is the validation's to say (#85, after the walk).
  {
    predicate: (node) => isEnscribeTag(node, 'display-math') && typeof node.positional?.[0] === 'string',
    normalize: (node, file) => canonicalEnvironmentWord(node, file),
  },

  // ─── Group A2: structured-element + <config> kwarg lift ───────────────
  //
  // For any structured-element tag (today: <meta>, <author>, <editor>; registered in
  // @enscribejs/enscribe/core/structured-elements.js): allowlisted kwargs lift to
  // child tags per the per-tag spec, with the lift-time misuse-feedback
  // hints. eHTML carries the child-tag form.
  // For <config>: allowlisted kwargs stay as kwargs (the existing
  // config-discovery shape), with the misuse-feedback hint when a
  // <meta>-shaped kwarg appears on <config>. <config> is not a structured
  // element — its content is processing options, not a record of named
  // document-descriptive fields.
  //
  // Per DESIGN.md §"Structured-data-container tags" + §"Apparatus-tag
  // positioning" + the single-gate principle: each lift is one rule here,
  // not a sniff in a downstream plugin.
  {
    predicate: (node) => isEnscribeTag(node) && isStructuredElement(node.tagname),
    normalize: (node, file) => liftStructuredKwargs(node, file),
  },
  {
    predicate: (node) => isEnscribeTag(node) && CONFIGURATION_TAGS.has(node.tagname),
    normalize: (node, file) => liftConfigKwargs(node, file),
  },

  // ─── Group A2.5: frameable element kwarg → child-tag lift ─────────────
  //
  // Phase 3 slice 3c (2026-05-28). Implements caption-as-content
  // (DD-1 / DD-2; formerly AUD-14). For each frameable element with
  // a lift spec, `caption=` and `title=` kwargs lift to <caption> /
  // <title> child tags. The rest of the kwargs pass through unchanged.
  //
  // The figure handler is upstream of this for one specific case:
  // figure's "pipe content IS the caption" legacy convention. The
  // gate-lift runs AFTER the parser produces the AST, so a
  // `<fig caption="text" | other body>` would now get BOTH a lifted
  // <caption>text</caption> child AND the pipe content. Per the slice
  // 3c design, frameable handlers consume the child-tag <caption> as
  // canonical; the pipe-as-caption fallback applies only when no
  // <caption> child exists. See lib/frameable.js for the precedence.
  //
  // The tagged spelling of a Markdown table, `<table md>…</table>` (#478): the same node as
  // the bare pipe table above, reached from the other side — it has its rows and is given its
  // cells (readMarkdownTableTag). Keyed on the table host's format word, through the host's
  // own format map. It sits AHEAD of the frameable entry because a node gets one terminal
  // rule; it ends by running that lift itself.
  {
    predicate: (node) => isEnscribeTag(node, 'table') && isMarkdownTableFormat(hostFormatWord(node)),
    normalize: (node, file, run) => readMarkdownTableTag(node, file, run),
  },
  {
    predicate: (node) => isEnscribeTag(node) && isFrameable(node.tagname),
    normalize: (node, file) => settleFrameable(node, file),
  },
  // A statement's name is its `<name>` (#850): a `<title>` written inside one, or a second name, is not its name.
  // Flagged on both channels, as a second caption is (`frameable:two-captions`), and its words stay in the statement.
  {
    predicate: (node) => isEnscribeTag(node) && isStatement(node.tagname) && flagsStatement(node),
    normalize: (node, file) => flagStatement(node, file),
  },
  // A code block's caption or title is not shown, and the run says so (#857); a fence's is said where it is read.
  {
    predicate: (node) => isEnscribeTag(node, 'code-block') && holdsCodeCaption(node),
    normalize: (node, file) => flagCodeBlockCaption(node, file),
  },

  // ─── Group B: bare markdown heading → section ─────────────────────────
  //
  // Depths 1-3 lift to canonical section / sub-section / sub-sub-section.
  // Depths 4-6 pass through as literal <hN> (the named exception).
  {
    predicate: (node) => node.type === 'heading' && node.depth >= 1 && node.depth <= 3,
    normalize: (node) => headingToSection(node),
  },
  {
    predicate: (node) => node.type === 'heading' && PASS_THROUGH_HEADING_DEPTHS.has(node.depth),
    normalize: (node, file) => headingToPassThroughHN(node, file),
  },

  // ─── Group C: recursive inline lift ───────────────────────────────────
  //
  // mdast inline forms → canonical eHTML inline elements. The walker
  // recurses into mdast children so these fire wherever the inline appears
  // (inside a heading, inside an aside's content, inside a paragraph).
  { predicate: (node) => node.type === 'emphasis',    normalize: liftEmphasis    },
  { predicate: (node) => node.type === 'strong',      normalize: liftStrong      },
  { predicate: (node) => node.type === 'delete',      normalize: liftDelete      },
  { predicate: (node) => node.type === 'inlineCode',  normalize: liftInlineCode  },
  { predicate: (node) => node.type === 'link',        normalize: liftLink        },
  { predicate: (node) => node.type === 'break',       normalize: liftHardBreak   },
  { predicate: (node) => node.type === 'html',        normalize: (n, f) => liftRawHtml(n, f) },
  // #407: GFM footnotes / reference-link definitions are not idioms — render literal.
  { predicate: (node) => node.type === 'footnoteReference',  normalize: liftFootnoteReference  },
  { predicate: (node) => node.type === 'footnoteDefinition', normalize: liftFootnoteDefinition },
];

// Combined predicate: true if any entry handles this node.
function isNormalizable(node) {
  return NORMALIZATIONS.some((entry) => entry.predicate(node));
}

// A cipher/alias rule only SUBSTITUTES the tagname (sigil→canonical, figure→fig,
// shorthand→host); it doesn't finish the node. After such a substitution the node
// must be RE-DISPATCHED so a terminal normalization keyed on the new canonical
// name still fires — otherwise `<figure caption=…>` / `<csv caption=…>` never
// reach the frameable caption lift, because the alias consumed the node's one
// normalization slot (#448). Bounded as a defensive guard against a pathological
// alias cycle: today each alias rewrites to a non-alias name in one step, so the
// loop runs at most one alias hop + one terminal rule.
const MAX_ALIAS_HOPS = 8;

// Dispatch to the matching entry's normalize function.
// `file` is threaded through from the plugin transformer for warning emission, and `run`
// (what this plugin instance was given: the parser a tagged Markdown table is read with).
function normalizeNode(node, file, run) {
  // #412: engine-internal nodes (tagname '__…') are plugin PRODUCTS, not authored tags. They
  // pass through untouched: no authored kwarg allowlist applies to them, and the INTERNAL_REGISTRY
  // renders them. (An importer's loss mark is the vocabulary's <lost>, an ordinary tag, #187.)
  if (isEnscribeTag(node) && node.tagname.startsWith('__')) return node;
  let current = node;
  for (let hop = 0; hop < MAX_ALIAS_HOPS; hop++) {
    const entry = NORMALIZATIONS.find((e) => e.predicate(current));
    if (!entry) return current;        // no rule applies → already canonical (e.g. a plain <section>)
    current = entry.normalize(current, file, run);
    if (!entry.alias) return current;  // terminal normalization → done (runs exactly once)
    // else: a tagname substitution — loop to re-dispatch on the new canonical name
  }
  return current;
}

// ─── Host accept-set validation (issue #85) ─────────────────────────────────
//
// After canonicalization, every host element carries its format word as the
// leading positional (`<table csv>`, `<diagram mermaid>`, `<library bibtex>`).
// `HOST_ACCEPT_SETS` (interpreter/lib/host-accept-sets.js) is the authority for
// which format words each host admits. This pass promotes that map from inert
// data to a validation gate: a host carrying a format word outside its
// accept-set gets a located, non-fatal diagnostic (via `file.message`, which
// carries the node's source position) — and the document STILL RENDERS. The
// host handler's own fallback produces visible output (e.g. `<diagram bogus>`
// renders an `enscribe-error` span). Validation never aborts and never mutates
// the tree; it is purely observational.
//
// `data` is deliberately NOT validated here. It carries no format word of its
// own — it is a storage container for `<library>` blocks. Its accept-set (still
// declared in `host-accept-sets.js`, mirroring `library`) governs the payload
// languages of the libraries it holds, and those are validated when each inner
// `<library>` node is visited. The hosts checked here are exactly the ones
// whose leading positional IS a format word.
const FORMAT_WORD_HOSTS = ['table', 'diagram', 'library', 'display-math'];

// Read a host's format word the SAME way its handler reads it, so validation
// can never disagree with dispatch:
//   - table   (handlers/table.js):   node.positional[0]
//   - diagram (handlers/diagram.js): node.positional[0]
//   - library (plugins/library-load.js): node.positional[0] ?? node.kwargs.format
//   - display-math (handlers/math.js): node.positional[0], the environment word (#543)
// Returns null when no format word is present (the host uses its default —
// e.g. a `<table>` with no format word, the raw-HTML escape hatch). If a handler's format
// accessor ever changes, update this in lockstep.
export function hostFormatWord(node) {
  const positional = node.positional?.[0];
  if (positional != null && positional !== '') return positional;
  if (node.tagname === 'library') {
    const kw = node.kwargs?.format;
    if (kw != null && kw !== '') return kw;
  }
  return null;
}

// #817 (idioms.md, "What the run says where a form is not read"): a `\label{…}` in a formula's words is LaTeX's, and
// Enscribe does not read it: in Enscribe a label goes on the tag. The formula is drawn as before; the tip names the
// label and the form to write, with the formula's own tag (a math sign takes no label), once in a file with the
// count of the others.
function sayLabelInMath(node, file) {
  if (typeof file?.message !== 'function' || typeof node.content !== 'string') return;
  for (const [, label] of node.content.matchAll(/\\label\{([^}\n]*)\}/g)) {
    sayTipOnce(file, 'math-label', tipText('math-label', { label, tag: node.tagname }, { plain: false }),
      { node, origin: 'math:label-inside', seen: [node, `math-label:${label}`] });
  }
}

/**
 * #832 (render-quality RQ-FRM-M11): what a figure's `width` and `align` cannot do is said once, here; the figure's
 * handler writes only a width that is one (pictureWidth, the one statement). A figure has a picture when it has a
 * `src`, as the handler reads it. With none, a width or an align is said first, whatever it says; with one, a width
 * that is not a width, and a width beside align=full-width (the column's width), which is not used. No-op without a
 * `file`, as the format-word check below.
 */
function validatePicturePlace(node, file) {
  if (!file || typeof file.message !== 'function') return;
  const { width, align, src } = node.kwargs ?? {};
  if (!src) {
    if (width != null) file.message(`<fig>: the width "${width}" sizes a picture, and this figure has none.`, node, 'fig:width-without-picture');
    if (align != null) file.message(`<fig>: the align "${align}" places a picture, and this figure has none.`, node, 'fig:align-without-picture');
  } else if (width != null && pictureWidth(width) == null) {
    file.message(
      `<fig>: the width "${width}" is not a width (a share of the column such as 50%, or a length such as 5cm or ` +
      '300px), so the picture keeps its own size.',
      node,
      'fig:not-a-width',
    );
  } else if (width != null && align === 'full-width') {
    file.message(`<fig>: align=full-width makes the picture as wide as the column, so the width "${width}" is not used.`, node, 'fig:width-beside-full-width');
  }
}

// Validate one host node's format word against its accept-set. Emits a located,
// non-fatal diagnostic on a miss; renders regardless. No-op without a `file`
// (the gate is sometimes run file-less in unit tests).
function validateHostAcceptSet(node, file) {
  const format = hostFormatWord(node);
  if (format == null) return;                            // no format word → nothing to check
  if (hostAcceptsLanguage(node.tagname, format)) return; // in the accept-set → valid
  if (file && typeof file.message === 'function') {
    const accepted = [...(HOST_ACCEPT_SETS.get(node.tagname) ?? [])].join(', ');
    file.message(
      `<${node.tagname}>: "${format}" is not an accepted ${node.tagname} format ` +
      `(accepted: ${accepted}). Rendering anyway.`,
      node,
      // C2 (#437): name the located host-accept-set warning (was anonymous). The diagram
      // unknown-engine case rides this — the visible marker is the handler's [role=alert] block.
      'host:unaccepted-format',
    );
  }
}

/**
 * Unified mdast-transform plugin — the normalize-to-canonical gate.
 *
 * Runs once over the tree, coercing every authored form to its canonical
 * eHTML shape. After this stage no downstream stage handles a non-
 * canonical form.
 *
 * Exported under two names: `enscribeNormalizeToCanonical` is the new
 * canonical name; `enscribeNormalizeMarkdown` is retained as a backward-
 * compat alias for any external consumer that imported the previous name.
 *
 * @returns {(tree: object, file: object) => void}
 */
// ─── Bare boolean authoring forms (#219) ──────────────────────────────────────
//
// The parser parses a bare attribute name (no `=value`, no `+`/`-` sigil) as a POSITIONAL
// — `<config toc>` → positional ['toc']; `<details open>` → positional ['open'].
// Bare is the canonical HTML / eHTML spelling of a boolean attribute (`<config toc>`),
// so this promotes a bare positional that is a KNOWN boolean to the same `true` the +/=true
// forms produce, byte-identically:
//   - on `<config>`: a BOOLEAN config kwarg (isBooleanConfigKwarg, from the typed CONFIG_KWARGS Map — `toc`, `number-sections`,
//     …) → `node.kwargs[name] = 'true'` (identical to `name=true`, which config-discovery reads).
//   - on any other element: a name declared in its vocab `booleans:` (`open`, `numbered`, `listed`,
//     …) → `node.booleans[name] = true` (identical to `+name`, which mapAttributes / handlers read).
// A bare name that is NOT a known boolean stays positional — unrecognized exactly as today (so a
// typo never becomes a phantom boolean, and a bare VALUED kwarg like `<config toc-depth>` is inert).
// Runs as a pre-pass before the rule walk (and before config-discovery / structuring / numbering),
// so every downstream reader sees the promoted boolean. A parse-level fact → static and live agree.

// The attribute "home" a known boolean lives in for a tagname — the ONE place the
// config-vs-element decision is made (#235/F2). Decided by the category-derived
// CONFIGURATION_TAGS identity (R5/F1), so it cannot drift from the vocab's notion of
// which tags are configuration.
//
// This makes a DELIBERATE reuse explicit, not incidental: a `<config>` setting rides
// `node.kwargs` — the canonical eHTML attribute home, the SAME surface every element
// attribute uses — distinguished from an element boolean (which rides `node.booleans`)
// ONLY by this category check, which is the guard. `<config>` is intentionally NOT given
// a separate storage structure; the kwarg surface IS the attribute home (F2 was resolved
// by documenting + centralizing this reuse, not by forking a config-only path). Both the
// known-boolean test and the bare-boolean promotion target consult this one rule, and so does the move of a
// configuration tag's signed flags (`+toc`, `-toc`) into its settings (#977).
//
//   'config'  → known boolean = a boolean <config> kwarg; promote to node.kwargs[name]='true'
//   'element' → known boolean = a vocab `booleans:` entry; promote to node.booleans[name]=true
function booleanHome(tagname) {
  return CONFIGURATION_TAGS.has(tagname) ? 'config' : 'element';
}

/**
 * The name the vocabulary is asked about for a tag as written, when its words are read before the gate runs: a sign's
 * element (`##` is `sub-section`), as an alias is a key of its own target's entry (#554); every other name as written.
 * A shorthand is not looked through (rule 1 of the walk below: it injects words of its own).
 */
const elementAsWritten = (tagname) => (isSigilTagname(tagname) ? SIGIL_TO_TAGNAME[tagname] : tagname);

/** Is `name` a known boolean ON `tagname`, as written? Config: a boolean config kwarg; else: a vocab boolean. */
export function isKnownBoolean(tagname, name) {
  const element = elementAsWritten(tagname);
  if (booleanHome(element) === 'config') return isBooleanConfigKwarg(name);
  const attrs = VOCABULARY?.[element]?.enscribe_attributes;
  if (attrs?.booleans?.[name]) return true;
  // #270: a boolean-VALUED kwarg — `values: ['true','false']`, e.g. <details>'s `open` — is also a
  // known boolean. Its bare form (`<details open>`) promotes to node.booleans like a `booleans:` entry,
  // so it renders identically to `+open` / `open=true` (mapAttributes maps a boolean-valued kwarg too).
  const kw = attrs?.kwargs?.[name];
  return !!kw && Array.isArray(kw.values) && kw.values.length === 2
    && kw.values.includes('true') && kw.values.includes('false');
}

/**
 * Where a link leads, when its first word says it: an `<a>` with no `href=` leads to its first positional (Group A1.6),
 * a URL or a page's name. The one statement of that rule, which the flags' promotion and the link's own step both ask.
 * @returns {string|undefined}
 */
function linkTarget(node) {
  return node.tagname === 'a' && node.kwargs?.href == null && (node.positional?.length ?? 0) > 0 ? node.positional[0] : undefined;
}

/**
 * A link read as where it leads: its first word, where `linkTarget` says it is the link's target, becomes its `href`,
 * placed after the attributes written beside it. The gate's link step calls it, and so does the writer, which asks
 * whether a link written with its address first reads back as itself (lift-lower-round-trip.md, "A link's address as
 * its first word"). Changes the node it is given, and returns it.
 */
export function readLinkTarget(node) {
  const target = linkTarget(node);
  if (target !== undefined) {
    node.kwargs = { ...node.kwargs, href: target };
    node.positional = node.positional.slice(1);
  }
  return node;
}

/**
 * Whether the bare word `word`, one of `node`'s positionals, is one of its flags (#219): the tag lists it as a flag,
 * by the tag's name as written (a sign's by its element's, elementAsWritten), before a shorthand becomes its host (a
 * `<csv …>` has no entry, so its words stay words). A link's first word is where it leads (linkTarget), never a flag: `<a download>` is a link to the page named
 * download, and the flag is written `+download` (#824). The gate's promotion asks it; so does the walk of the
 * source's parts (lib/source-constructs.js), which reads a tag before the gate does.
 *
 * @param {object} node - an enscribeTag as written
 * @param {unknown} word
 * @returns {boolean}
 */
export function isBareFlag(node, word) {
  return typeof word === 'string' && word !== linkTarget(node) && isKnownBoolean(node.tagname, word);
}

/**
 * A tag's language, as the gate reads it: the argument its vocabulary entry marks `role: language` (a code box's first
 * word after its flags, a `<code>`'s `language` setting), on a tag as written or as the gate leaves it. The code renders
 * and the walk of the source's parts ask it (source-constructs.md, "Enscribe's source on a page"); it names no tag.
 *
 * @param {object} node - an enscribeTag
 * @returns {string|null}
 */
export function languageOf(node) {
  const entry = VOCABULARY[canonicalTagname(node.tagname)]?.enscribe_attributes;
  if (!entry) return null;
  const at = (entry.positional ?? []).findIndex((p) => p?.role === 'language');
  if (at >= 0) {
    const word = (node.positional ?? []).filter((w) => !isBareFlag(node, w))[at];
    if (typeof word === 'string') return word;
  }
  for (const [name, def] of Object.entries(entry.kwargs ?? {})) {
    if (def?.role === 'language' && typeof node.kwargs?.[name] === 'string') return node.kwargs[name];
  }
  return null;
}

/**
 * The format word of a tag as written, as the gate reads it: after its bare flags are made flags
 * (promoteNodeBareBooleans), the first of its words that is left (hostFormatWord). For a reader of the tag before the
 * gate (the walk of the source's parts): `<table numbered md>`'s format word is `md`.
 *
 * @param {object} node - an enscribeTag as written
 * @returns {string|null}
 */
export function writtenFormatWord(node) {
  return hostFormatWord({ ...node, positional: (node.positional ?? []).filter((word) => !isBareFlag(node, word)) });
}

/**
 * Put a node's flags where they live (the one home rule, booleanHome), with one reading on every tag: a flag is a name
 * the tag lists as a flag (isKnownBoolean, which the bare form and the sign both ask), a flag written with its sign
 * wins over the same flag written bare, and a flag in either form wins over the same name written with `=`
 * (readBoolKwarg: "booleans > kwargs"). An element keeps its flags in `node.booleans`. A configuration tag keeps every
 * setting as a named value, so its flags go there as `true` or `false`: the bare form, and since #977 the signed form
 * (`+toc`, `-toc`, which the parse puts in `node.booleans`). A name that is not one of the tag's flags stays as it was
 * written, whether bare or signed, so a typo never becomes a setting.
 */
function promoteNodeBareBooleans(node) {
  const isConfig = booleanHome(elementAsWritten(node.tagname)) === 'config'; // the one home rule (#235), asked as isKnownBoolean asks
  const signed = new Set();
  if (isConfig && node.booleans) {
    for (const [name, on] of Object.entries(node.booleans)) {
      if (!isKnownBoolean(node.tagname, name)) continue;
      node.kwargs = node.kwargs ?? {};
      node.kwargs[name] = on ? 'true' : 'false'; // == <config name=true|false>, and over it
      signed.add(name);
      delete node.booleans[name];
    }
    if (Object.keys(node.booleans).length === 0) delete node.booleans;
  }
  const positional = node.positional;
  if (!Array.isArray(positional) || positional.length === 0) return;
  const remaining = [];
  for (const p of positional) {
    if (isBareFlag(node, p)) {
      if (isConfig) {
        node.kwargs = node.kwargs ?? {};
        if (!signed.has(p)) node.kwargs[p] = 'true'; // == <config name=true>, and over it; a signed flag wins
      } else {
        node.booleans = node.booleans ?? {};
        if (!Object.hasOwn(node.booleans, p)) node.booleans[p] = true; // == <element +name>
      }
    } else {
      remaining.push(p);
    }
  }
  node.positional = remaining;
}

// ─── Wave-1 walk merge: promotion (#219, was its own full pre-walk) rides the rule walk ──
//
// The former promoteBareBooleans full walk and the walkNormalize rule walk visited the
// same nodes back to back; their 1→2 dependence is strictly PER-NODE (promotion mutates
// only the node's own positional/kwargs/booleans; every NORMALIZATIONS rule reads only
// the dispatched node), so one walk with an ordered promote-then-dispatch per-node hook
// is byte-identical. Two order rules the pair encodes, both load-bearing:
//   1. Promote BEFORE dispatch, per node — isKnownBoolean keys off the PRE-alias tagname
//      (alias entries share the vocab target object, so `<figure …>` promotes like
//      `<fig …>`, and a sign is asked as its element, so `<## listed | … ##>` promotes like
//      `<sub-section listed | …>`, #554; but `<csv …>`-class shorthands have no vocab entry, and promoting
//      after their expansion to `<table csv …>` would eat positionals against table's
//      booleans — the eHTML attribute surface would change).
//   2. Replacement nodes are never re-processed (walkNormalize's 1-to-1 path advances
//      past them), so injected format positionals are never promotion candidates —
//      unchanged from the two-walk shape, where walk 1 had already finished.

// ─── A line break in a value (escape-rules-spec.md, "Escapes in attributes"; #573) ──────
//
// A quoted value is read on one line, so a line break in one has no spelling; Pandoc and Quarto
// read one in a value as a space. The gate reads it as a space wherever a tree meets it, an
// imported tree's included, so the page an import shows and the file it writes agree, and says so
// once for each value (a setting's, or an item of a list), naming the tag and the setting. An
// engine-internal tag (`__…`) is a plugin's product, not a value anyone wrote: its message may
// run to several lines, and it is left as it is, as the dispatch leaves it (normalizeNode).

const LINE_BREAK = /\r\n|\r|\n/g;
const holdsLineBreak = (v) => typeof v === 'string' && /[\r\n]/.test(v);
const isAuthoredTag = (node) => isEnscribeTag(node) && !node.tagname.startsWith('__');

function hasLineBreakInValue(node) {
  return Object.values(node.kwargs ?? {}).some(holdsLineBreak)
    || (node.positional ?? []).some((p) => Array.isArray(p) && p.some(holdsLineBreak));
}

function valuesOnOneLine(node, file) {
  const say = (where) => file?.message?.(
    `The line break in ${where} of \`<${node.tagname}>\` becomes a space.`,
    node, 'normalize-to-canonical:line-break-in-value');
  for (const [key, v] of Object.entries(node.kwargs ?? {})) {
    if (!holdsLineBreak(v)) continue;
    node.kwargs[key] = v.replace(LINE_BREAK, ' ');
    say(`the setting \`${key}\``);
  }
  for (const list of node.positional ?? []) {
    if (!Array.isArray(list)) continue;
    list.forEach((v, i) => {
      if (!holdsLineBreak(v)) return;
      list[i] = v.replace(LINE_BREAK, ' ');
      say('an item of a list');
    });
  }
}

/** Merged predicate: any node the gate must visit — for bare-boolean promotion
 *  (an enscribeTag carrying positionals), a value holding a line break, and/or a
 *  normalization rule. */
// A `<config>` that holds only signed flags carries no positionals; it is visited because the gate has a rule for it
// (isNormalizable: the configuration rule, liftConfigKwargs), and the visit moves its flags first (#977).
function needsGateVisit(node) {
  return (isEnscribeTag(node) && (node.positional?.length ?? 0) > 0)
    || (isAuthoredTag(node) && hasLineBreakInValue(node))
    || isNormalizable(node);
}

/** Merged per-node process: values on one line, promote (pre-alias, rule 1 above), then
 *  dispatch. A node with no rule returns itself — walkNormalize's identity-splice path,
 *  whose descent is identical to the non-match branch. */
function promoteThenNormalize(node, file, run) {
  if (isAuthoredTag(node)) valuesOnOneLine(node, file);
  if (isEnscribeTag(node)) promoteNodeBareBooleans(node);
  return isNormalizable(node) ? normalizeNode(node, file, run) : node;
}

/**
 * @param {object} [options]
 * @param {import('unified').Processor} [options.processor] The document's inner parser: the
 *   processor `remarkRecursiveContent` re-parses tag content with (with the Markdown register
 *   on). The gate reads a tagged Markdown table's rows with it (#478). Every assembly of the
 *   pipeline passes it; a gate built without it throws when it meets a `<table md>`.
 */
// A flow-math block between two paragraphs remains part of the same authored
// paragraph when there are no blank lines around it. remark-math exposes that
// spelling as a root-level `math` node, so join the three nodes before the
// canonical walk (issue #1011).
function joinUnspacedFlowMath(tree) {
  const children = tree.children ?? [];
  for (let i = 0; i + 2 < children.length; i += 1) {
    const before = children[i];
    const math = children[i + 1];
    const after = children[i + 2];
    if (before?.type !== 'paragraph' || math?.type !== 'math' || after?.type !== 'paragraph') continue;
    const contiguous = (left, right) => left?.position && right?.position
      && right.position.start.offset === left.position.end.offset + 1;
    if (!contiguous(before, math) || !contiguous(math, after)) continue;
    before.children.push({ type: 'text', value: '\n' }, math, { type: 'text', value: '\n' }, ...after.children);
    before.position.end = after.position.end;
    children.splice(i + 1, 2);
    i -= 1;
  }
}

export function enscribeNormalizeToCanonical(options = {}) {
  const processor = options.processor ?? null;
  // What the rules are handed besides the node and the file. `parseTagContent` is
  // remarkRecursiveContent itself, on the same parser and with the document's content model.
  const run = {
    processor,
    parseTagContent: processor ? remarkRecursiveContent({ processor, flowTagnames: FLOW_TAGNAMES, inlineTags: INLINE_TAGNAMES, contentAttributesOf: options.contentAttributesOf ?? null }) : null,
  };
  return function normalizeToCanonical(tree, file) {
    // Phase 4 slice 4a (2026-05-29): set per-document book-context flag
    // before the walk so the book-part shorthand expansion predicate
    // (Group A1.7) fires only in book documents. Cleared in a finally
    // so a thrown error doesn't leak the flag across documents.
    _bookContextFlag.isBook = isBookDocType(file?.data?.[ENSCRIBE_DOC_TYPE] ?? 'article');
    try {
      joinUnspacedFlowMath(tree);
      // #219 + the rule walk, ONE traversal (see the merge header above).
      walkNormalize(tree.children ?? [], needsGateVisit, (node) => promoteThenNormalize(node, file, run));
      // #85: validate host format words against their accept-sets. Runs AFTER
      // canonicalization so gate shorthands (e.g. `<csv>` → `<table csv>`) have
      // already injected their format positional. Observe-only — `discover`
      // never mutates the tree, and host content is opaque so the walk does not
      // descend into payloads.
      const hostValidators = new Map([
        ...FORMAT_WORD_HOSTS.map((host) => [host, (node) => validateHostAcceptSet(node, file)]),
        // #832: a figure's width and align, checked in the same walk (a figure has no format word).
        ['fig', (node) => validatePicturePlace(node, file)],
      ]);
      // #817: a label typed inside the mathematics is not a label; the tip says so, in the same walk.
      for (const math of ['display-math', 'inline-math']) {
        const before = hostValidators.get(math);
        hostValidators.set(math, (node) => { before?.(node); sayLabelInMath(node, file); });
      }
      discover(tree, hostValidators);
      // #817: the tips for the Markdown forms no register reads, from the author's words as the gate leaves them.
      sayMarkdownTips(tree, file);
    } finally {
      _bookContextFlag.isBook = false;
    }
  };
}

// Backward-compat alias for the previous export name.
export const enscribeNormalizeMarkdown = enscribeNormalizeToCanonical;
