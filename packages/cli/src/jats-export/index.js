// @enscribejs/cli — eHTML → JATS XML.
//
// Phase 5 slice 5a (2026-05-29): foundation slice. Implements minimal
// article export: article scaffolding (article wrapper + title-group +
// front/body/back regions), paragraphs, inline text formatting
// (italic, bold, underline, strikethrough, sub, sup), and section
// nesting. Frameables / lists / math / theorem family / cross-refs /
// notes / bibliography / external DSLs are slices 5b–5d.
//
// CONSUMES: the post-stage-3 mdast tree produced by
// `enscribe/interpreter`'s structural plugins (per Phase 5 Phase 0
// findings Q1.5 — post-stage-3 is the right input because the tree is
// already structured as (HTML-shaped) eHTML — ready for JATS
// export — after `enscribeArticleStructuring` /
// `enscribeBookStructuring` + section nesting). The slice 5a entry
// point `enscribeToJats` accepts a tree (mdast root) + options and
// returns a JATS XML string.
//
// ATTRIBUTE MAPPING: delegated to `@enscribejs/enscribe/core`'s `mapAttributes`
// (the deferred lift from `6ae6844` that landed in this slice; JATS
// export is the second consumer the deferral waited for). The JATS
// side passes `target = 'jats'` + the `jatsEmit` callback; vocab
// `maps_to.jats` declarations drive the per-attribute renaming.
//
// XML EMISSION: direct string assembly. Slice 5a's scope is small
// enough that a string builder is the right shape; an external XML
// library would add a dependency without simplifying the small set of
// element types the slice covers. Slices 5b–5d may revisit if the
// builder becomes unwieldy as more elements land.
//
// JATS TARGET: 1.3 Archiving and Interchange Tag Set (per Phase 5
// Phase 0 findings Q1.3 recommendation: widest validator support,
// most permissive tag set).

import { VOCABULARY } from '@enscribejs/ehtml';
import { mapAttributes } from '@enscribejs/enscribe/core/map-attributes';
import { parseColonId } from '@enscribejs/enscribe/core/colon-id';
import { displayMathTex } from '@enscribejs/enscribe/core/math-environments';
// `formatScopedNumber` (render-quality bug-fix arc, JATS analog of slice
// B, 2026-05-29): the shared scoped-number formatter. The `<label>`
// emitters below derive their display number through it so JATS labels
// carry the same chapter prefix as the `<xref>` cross-references that
// resolve to them (RQ-BOOK-M4). It is the SAME helper computeRefText uses
// for the xref text, so the two agree by construction.
import { parseCsv, parseTsv, formatScopedNumber } from '@enscribejs/enscribe';
// #224: the front-matter book-part types derive from the interpreter's single source
// (book-regions.js), the same set book-structuring.js routes by — so the JATS exporter
// can't disagree with the renderer on which parts are front matter.
import { BOOK_PART_FRONT_TYPES as BOOK_FRONT_PART_TYPES } from '@enscribejs/enscribe/interpreter/lib/book-regions';
import { classifyDocType } from '@enscribejs/enscribe/interpreter/lib/classify-doc-type';
import { escapeXmlAttr, escapeXmlText } from '../lib/xml-escape.js';
import { jatsEmit, aggregateJatsAttrs } from './lib/jats-emit.js';

const JATS_ARTICLE_DOCTYPE_DECL =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE article PUBLIC "-//NLM//DTD JATS (Z39.96) Journal Archiving and Interchange DTD v1.3 20210610//EN" ' +
  '"https://jats.nlm.nih.gov/archiving/1.3/JATS-archivearticle1-3.dtd">\n';

// Phase 5 slice 5c (2026-05-28): BITS 2.0 doctype for book documents.
// BITS — Book Interchange Tag Set — is JATS's book extension; book
// documents carry the BITS doctype rather than the article doctype.
// We pin to BITS 2.0 (the most widely supported version in
// validators; 2.1 exists but tooling coverage is thinner).
//
// Phase 5 slice 5d (2026-05-28): SYSTEM identifier corrected from
// `BITS-book2-0.dtd` to `BITS-book2.dtd` (the actual NLM filename;
// the public identifier is unchanged). Confirmed by HEAD-checking
// the URL — `BITS-book2-0.dtd` 404s, `BITS-book2.dtd` 200s.
const BITS_BOOK_DOCTYPE_DECL =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE book PUBLIC "-//NLM//DTD BITS Book Interchange DTD v2.0 20151225//EN" ' +
  '"https://jats.nlm.nih.gov/extensions/bits/2.0/BITS-book2.dtd">\n';

// #496: a chapter kept as its own file (<meta type=book-part>) — BITS 2.0's root for a part exchanged
// alone, <book-part-wrapper> (BITS-book-part-wrap2.ent), declared by the same BITS DTD.
const BITS_BOOK_PART_DOCTYPE_DECL =
  '<?xml version="1.0" encoding="UTF-8"?>\n' +
  '<!DOCTYPE book-part-wrapper PUBLIC "-//NLM//DTD BITS Book Interchange DTD v2.0 20151225//EN" ' +
  '"https://jats.nlm.nih.gov/extensions/bits/2.0/BITS-book2.dtd">\n';

// Stage 5' (JATS) metadata default. An enscribe article title comes only from
// <meta>; a document with no <meta> title is a valid authoring choice and has no
// title. JATS, however, requires <article-title>, so on export a missing title is
// filled with this placeholder to keep the output DTD-valid. The one tunable.
const UNTITLED_TITLE = 'Untitled';

/**
 * Export the post-stage-3 mdast tree to JATS XML.
 *
 * Dispatches on the root tag: `<book>` → BITS 2.0 book export,
 * `<article>` → JATS 1.3 article export. The two paths share the
 * per-element emitters (`emitBlock`, `emitInlines`, etc.) — only
 * the outer wrapping and metadata regions differ.
 *
 * @param {object} tree - mdast root, post-stage-3 (enscribe/interpreter
 *                         structural plugins already ran).
 * @param {object} [opts]
 * @param {string} [opts.articleType='research-article'] - JATS
 *                  article-type attribute default. Article-meta values
 *                  override this if present.
 * @param {string} [opts.bookType='book'] - BITS book-type attribute
 *                  default for book documents (e.g. 'monograph',
 *                  'edited-volume').
 * @param {string} [opts.lang='en'] - default xml:lang on the root.
 * @param {{ byName: Map<string,string>, bySrc: Map<string,string>, rewrite: boolean }} [opts.assetPackage]
 *                  #313 asset packaging (CLI package mode). When provided, every external
 *                  file figure `src` is registered (name → src / src → name) and, in
 *                  `rewrite` mode, its `<graphic xlink:href>` is rewritten to
 *                  `assets/<name>`; the CLI then copies the registered srcs into the
 *                  package's `assets/` dir. Omit for a lone XML string (hrefs unchanged).
 * @returns {string} JATS XML serialization.
 */
// #333: margin notes (position=margin) project to JATS <boxed-text
// content-type="marginnote"> at their marker position, NOT to <fn>. Their body
// lives in the collected __note-list-item; this document-level map (id → item),
// built at entry, lets the inline __note-marker emit the boxed-text and lets
// emitFnGroupJats skip the item (a margin note is not a footnote). Position drives
// the element; numbering is independent (the display number rides along as a label).
let marginNotesById = new Map();

// #313 (JATS asset packaging): in PACKAGE mode the caller passes an asset collector via
// opts.assetPackage; emitFigureJats routes every EXTERNAL figure src (a file path — not an
// inline data: URI, not an http(s) URL) through graphicHref, which registers the asset and
// rewrites its xlink:href to the package-relative `assets/<name>`. In lone-file mode the caller
// passes a collector with rewrite:false — the href is left as-authored (the pre-#313 dangling
// reference) but the ref is still recorded so the CLI can warn. null (every library caller) →
// no packaging: hrefs emit exactly as before. Mirrors the marginNotesById per-call module-state.
//   shape: { byName: Map<name, src>, bySrc: Map<src, name>, rewrite: boolean }
let assetPackage = null;

function collectMarginNotes(tree) {
  const map = new Map();
  (function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (isEnscribeTag(node, '__note-list-item') && node.kwargs?.sidenote === true && node.id) {
      map.set(node.id, node);
    }
    for (const c of node.children ?? []) walk(c);
    if (Array.isArray(node.content)) for (const c of node.content) walk(c);
  })(tree);
  return map;
}

// The roots the exporter writes, each by the root the structural plugins made (pipeline.md, Stage 4′,
// "the root").
const ROOTS = ['book', 'article', 'book-part'];

// What the run sets at the root beside the document element, and nothing else may stand there:
// an article's <data> (article-structuring), a <config> (#578), and the note list of a document with
// no back region, which note placement puts at the document's end (#406: a chapter kept as its own file).
const ROOT_SIBLINGS = new Set(['data', 'config', '__note-list']);

// #496 GAP-J2: the one namespace the output uses besides the predefined `xml:` (`xlink:href` on
// <graphic>, <ext-link>, …). Every root declares it, so the file is namespace-well-formed without its
// DTD, which supplies it as a #FIXED attribute and so hid the gap from a validating parse.
const ROOT_NAMESPACES = ' xmlns:xlink="http://www.w3.org/1999/xlink"';

/**
 * What the exporter cannot export, in one line, or null when it can (pipeline.md, Stage 4′, "the
 * root"). The one statement of it: the command line reads it after the run and before anything is
 * written (one line, exit 1, nothing of the run reported), and enscribeToJats throws it, so a library
 * caller cannot write an empty file in silence either.
 *  - a website (#246): a site has no JATS/BITS projection. The shared classifier (1-C from #316) reads
 *    the first top-level <meta>; after structuring only a website keeps one there.
 *  - a root that is none of an article, a book and a book part (#496: before, the exporter wrote an
 *    empty <article> for it, which is how a chapter kept as its own file lost its title and text).
 * @returns {string|null}
 */
export function jatsRefusal(tree) {
  if (classifyDocType(tree).type === 'website') return 'websites have no JATS/BITS projection (HTML render only)';
  const children = tree?.children ?? [];
  const documents = children.filter((c) => ROOTS.some((name) => isEnscribeTag(c, name)));
  if (documents.length === 0) {
    return 'nothing to export: the document has no article, book or book part at its root';
  }
  // The document's text must all be inside its one document element; what stands beside it would not
  // be exported (a <book> or a book part written where structuring does not read it leaves the
  // document's paragraphs at the root).
  const beside = children.filter((c) => !(documents.length === 1 && c === documents[0])
    && !(isEnscribeTagNode(c) && ROOT_SIBLINGS.has(c.tagname)));
  if (beside.length > 0) {
    const names = [...new Set(beside.map((c) => (c.tagname ? `<${c.tagname}>` : c.type)))].join(', ');
    return `the document's content is not all inside one article, book or book part (beside it: ${names}), so it would not all be exported`;
  }
  return null;
}

export function enscribeToJats(tree, opts = {}) {
  const articleType = opts.articleType ?? 'research-article';
  const bookType    = opts.bookType    ?? 'book';
  const lang        = opts.lang        ?? 'en';

  const refusal = jatsRefusal(tree);
  if (refusal) throw new Error(refusal);

  marginNotesById = collectMarginNotes(tree);
  assetPackage = opts.assetPackage ?? null;   // #313: null for library callers → hrefs unchanged

  // Phase 5 slice 5c: dispatch on the root tag. Book documents take
  // the BITS path; article documents take the JATS Archiving path.
  const bookNode = findTagInChildren(tree.children, 'book');
  if (bookNode) {
    return BITS_BOOK_DOCTYPE_DECL + emitBook(bookNode, bookType, lang);
  }

  const articleNode = findTagInChildren(tree.children, 'article');
  if (articleNode) {
    return JATS_ARTICLE_DOCTYPE_DECL + emitArticle(articleNode, articleType, lang);
  }

  // #496: a chapter kept as its own file. jatsRefusal leaves no other root.
  return BITS_BOOK_PART_DOCTYPE_DECL + emitBookPartWrapper(tree, lang);
}

// ─── Element emission ─────────────────────────────────────────────────────

function emitArticle(article, articleType, lang) {
  const attrs = ` article-type="${articleType}" xml:lang="${lang}" dtd-version="1.3"${ROOT_NAMESPACES}`;
  const front = findInArticleContent(article, 'article-front');
  const body  = findInArticleContent(article, 'article-body');
  const back  = findInArticleContent(article, 'article-back');

  let out = `<article${attrs}>\n`;
  // #136: <front> is REQUIRED by the JATS article content model
  // (article-full-model: `processing-meta?, front, body?, back?, …` — `front`
  // carries no `?`). A meta-less document has no `article-front` node, so the
  // old `if (front)` guard emitted no <front> at all and the output failed DTD
  // validation. Emit the front unconditionally; emitFront synthesizes a minimal
  // valid <article-meta> (with the UNTITLED_TITLE placeholder) when there's no
  // meta to draw from.
  out += emitFront(front);
  if (body)  out += emitBody(body);
  if (back)  out += emitBack(back);
  out += `</article>\n`;
  return out;
}

function emitFront(frontNode) {
  // JATS <front> contains <article-meta>. The enscribe <article-front>
  // contains <meta>; we emit the <meta>'s content as <article-meta>.
  //
  // #136: always emit a full <front><article-meta><title-group> shell, even when
  // there is no <article-front> node (frontNode == null) or it carries no <meta>.
  // emitArticleMetaChildren tolerates a null meta and fills <article-title> with
  // UNTITLED_TITLE, so the result is always DTD-valid. This replaces the old
  // `if (!meta)` branch that emitted a bare `<front><article-meta/></front>`
  // (title-less — DTD-valid in the Archiving DTD since title-group is optional
  // there, but a degenerate shape; converged onto the same minimal-valid front).
  const meta = frontNode ? findInContent(frontNode, 'meta') : null;
  return `  <front>\n    <article-meta>\n${emitArticleMetaChildren(meta, 6)}    </article-meta>\n  </front>\n`;
}

// #349: a contributor's <string-name> is the NAME ONLY — never extractText of the
// whole node (which concatenates a structured contributor's lifted fields onto the
// name). Prefer the <name> child; otherwise the node's own text, excluding the other
// lifted structured children (affiliation / orcid / email), which emit separately.
function contribStringName(node) {
  const content = Array.isArray(node.content) ? node.content : [];
  const nameChild = content.find((c) => isEnscribeTag(c, 'name'));
  if (nameChild) return extractText(nameChild.content);
  const STRUCTURED = new Set(['affiliation', 'orcid', 'email']);
  const nameContent = content.filter((c) => !(isEnscribeTagNode(c) && STRUCTURED.has(c.tagname)));
  return extractText(nameContent);
}

// #349: emit one JATS <contrib> for a contributor (author or editor). Structured
// contributors' lifted children become proper JATS: <orcid> -> <contrib-id
// contrib-id-type="orcid">, <affiliation> -> <aff>, <email> -> <email>; the name is
// <string-name> (name only). Casual contributors (text-only) emit just <string-name>,
// byte-identical to before. Shared by author + editor at every meta site so they stay
// symmetric. `pad` is the <contrib-group>'s indent (contrib sits at pad+2).
function emitContrib(node, contribType, pad) {
  const content = Array.isArray(node.content) ? node.content : [];
  const orcidNode = content.find((c) => isEnscribeTag(c, 'orcid'));
  const affNodes = content.filter((c) => isEnscribeTag(c, 'affiliation'));
  const emailNodes = content.filter((c) => isEnscribeTag(c, 'email'));
  let out = `${pad}  <contrib contrib-type="${escapeXmlAttr(contribType)}">\n`;
  if (orcidNode) {
    out += `${pad}    <contrib-id contrib-id-type="orcid">${escapeXmlText(extractText(orcidNode.content))}</contrib-id>\n`;
  }
  out += `${pad}    <string-name>${escapeXmlText(contribStringName(node))}</string-name>\n`;
  for (const aff of affNodes) {
    out += `${pad}    <aff>${escapeXmlText(extractText(aff.content))}</aff>\n`;
  }
  for (const email of emailNodes) {
    out += `${pad}    <email>${escapeXmlText(extractText(email.content))}</email>\n`;
  }
  out += `${pad}  </contrib>\n`;
  return out;
}

// #349: an editor's contrib-type is its editorial `role` (default "editor").
function editorContribType(node) {
  return (node.kwargs && node.kwargs.role) || 'editor';
}

function emitArticleMetaChildren(metaNode, indent) {
  // Group title and subtitle into <title-group>; emit author lifted to
  // <contrib-group>; abstract directly; other lifted children as their
  // JATS counterparts via vocab lookup.
  const pad = ' '.repeat(indent);
  // #136: metaNode may be null (a meta-less document — emitFront still emits a
  // minimal valid front). Guard the same way emitBookPartMetaChildren does so a
  // missing meta degrades to "no lifted children" rather than throwing; the
  // always-emitted title-group below then carries UNTITLED_TITLE.
  const content = (metaNode && Array.isArray(metaNode.content)) ? metaNode.content : [];

  const titleNode    = content.find(c => isEnscribeTag(c, 'article-title'));
  const subtitleNode = content.find(c => isEnscribeTag(c, 'article-subtitle'));
  const authorNodes  = content.filter(c => isEnscribeTag(c, 'author'));
  const editorNodes  = content.filter(c => isEnscribeTag(c, 'editor'));
  const abstractNode = content.find(c => isEnscribeTag(c, 'abstract'));
  const dateNode     = content.find(c => isEnscribeTag(c, 'date'));
  const otherChildren = content.filter(c =>
    !isEnscribeTag(c, 'article-title') &&
    !isEnscribeTag(c, 'article-subtitle') &&
    !isEnscribeTag(c, 'author') &&
    !isEnscribeTag(c, 'editor') &&
    !isEnscribeTag(c, 'abstract') &&
    !isEnscribeTag(c, 'date')
  );

  let out = '';
  // JATS requires <article-title>. Always emit the title-group; a document with
  // no <meta> title (a valid authoring choice — the title comes only from <meta>)
  // gets the UNTITLED_TITLE placeholder so the export stays DTD-valid (the
  // Stage 5' metadata default).
  out += `${pad}<title-group>\n`;
  out += `${pad}  <article-title>${titleNode ? emitInlines(titleNode.content) : UNTITLED_TITLE}</article-title>\n`;
  if (subtitleNode) {
    out += `${pad}  <subtitle>${emitInlines(subtitleNode.content)}</subtitle>\n`;
  }
  out += `${pad}</title-group>\n`;
  // #338: authors and editors are one structured contributor type, emitted in a
  // single <contrib-group> (authors first, then editors, per JATS convention).
  // An editor's `role` kwarg becomes its contrib-type (role=series-editor ->
  // contrib-type="series-editor"; default "editor"). Name via <string-name>,
  // mirroring the author emit — structured aff/contrib-id export is deferred for
  // both authors and editors (see #338).
  if (authorNodes.length > 0 || editorNodes.length > 0) {
    out += `${pad}<contrib-group>\n`;
    for (const author of authorNodes) out += emitContrib(author, 'author', pad);
    for (const editor of editorNodes) out += emitContrib(editor, editorContribType(editor), pad);
    out += `${pad}</contrib-group>\n`;
  }
  // #107: <date> needs its own handler — the generic vocab path used the vocab's
  // `jats_counterpart.element` string ("pub-date or date (in history)") verbatim as
  // a tag name and wrapped the bare date string as text, both invalid. Emit a real
  // <pub-date> with <year>/<month>/<day> child elements, in <article-meta> BEFORE
  // <abstract> (DTD order).
  if (dateNode) out += emitPubDate(dateNode, indent);
  if (abstractNode) {
    out += `${pad}<abstract>\n${emitBodyChildren(abstractNode.content, indent + 2)}${pad}</abstract>\n`;
  }
  // Other lifted children (doi, license, etc.) — emit by vocab
  // lookup. For slice 5a's minimal scope this is best-effort: emit the
  // JATS counterpart element if vocab declares one; skip if not.
  for (const child of otherChildren) {
    if (!isEnscribeTagNode(child)) continue;
    const vocab = VOCABULARY[child.tagname];
    const jatsEl = vocab?.jats_counterpart?.element;
    if (jatsEl) {
      const text = extractText(child.content);
      out += `${pad}<${jatsEl}>${escapeXmlText(text)}</${jatsEl}>\n`;
    }
  }
  return out;
}

/**
 * #107: emit `<pub-date>` from a `<date>` node whose text is `YYYY[-MM[-DD]]`
 * (the importer's format) — as `<year>`/`<month>`/`<day>` child elements (year
 * required, month/day optional; any subset is valid JATS). A non-numeric date
 * falls back to `<string-date>` (also valid). Empty → nothing.
 */
function emitPubDate(dateNode, indent) {
  const pad = ' '.repeat(indent);
  const text = extractText(dateNode.content).trim();
  if (!text) return '';
  const m = /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?$/.exec(text);
  let inner;
  if (m) {
    const [, year, month, day] = m;
    inner = `<year>${year}</year>`;
    if (month) inner += `<month>${month}</month>`;
    if (day) inner += `<day>${day}</day>`;
  } else {
    inner = `<string-date>${escapeXmlText(text)}</string-date>`;
  }
  return `${pad}<pub-date>${inner}</pub-date>\n`;
}

function emitBody(bodyNode) {
  return `  <body>\n${emitBodyChildren(bodyNode.content, 4)}  </body>\n`;
}

function emitBack(backNode) {
  const content = Array.isArray(backNode.content) ? backNode.content : [];
  // #100: article appendices — <book-part book-part-type="appendix"> in
  // <article-back> (the article projection of <appendix>) export as JATS <app>
  // collected into a single <app-group>. Consecutive appendices share one group.
  // No appendix → byte-identical to the prior emission.
  if (!content.some(isArticleAppendixPart)) {
    return `  <back>\n${emitBodyChildren(content, 4)}  </back>\n`;
  }
  let out = `  <back>\n`;
  let i = 0;
  while (i < content.length) {
    if (isArticleAppendixPart(content[i])) {
      out += `    <app-group>\n`;
      while (i < content.length && isArticleAppendixPart(content[i])) {
        out += emitApp(content[i], 6);
        i += 1;
      }
      out += `    </app-group>\n`;
    } else {
      // Emit a maximal run of non-appendix back content together, so the
      // emitBodyChildren group-inline pre-pass behaves exactly as before.
      const run = [];
      while (i < content.length && !isArticleAppendixPart(content[i])) {
        run.push(content[i]);
        i += 1;
      }
      out += emitBodyChildren(run, 4);
    }
  }
  out += `  </back>\n`;
  return out;
}

/** True for an article-appendix book-part (book-part-type="appendix"). */
function isArticleAppendixPart(node) {
  return isEnscribeTag(node, 'book-part') && (node.kwargs?.type ?? '') === 'appendix';
}

/**
 * Emit one JATS `<app>` from an article appendix book-part (#100). Mirrors the
 * book-part-meta title/label emission: the appendix's letter (stamped by
 * numberSections) becomes `<label>`, the `<book-part-title>` (inside the
 * synthesized `<meta>`) becomes `<title>`, and the remaining content is the body
 * (sections → `<sec>`, etc.). JATS `<app>` content model: (label?, title?, …, body).
 */
function emitApp(appendixPart, indent) {
  const pad = ' '.repeat(indent);
  const id = appendixPart.id ? ` id="${escapeXmlAttr(appendixPart.id)}"` : '';
  const content = Array.isArray(appendixPart.content) ? appendixPart.content : [];
  const meta = content.find((c) => isEnscribeTag(c, 'meta'));
  const titleNode = meta && Array.isArray(meta.content)
    ? meta.content.find((c) => isEnscribeTag(c, 'book-part-title'))
    : null;
  // Body = everything except the meta and any per-part note-lists.
  const body = content.filter((c) => c !== meta && !isEnscribeTag(c, '__note-list'));

  let out = `${pad}<app${id}>\n`;
  if (titleNode && titleNode.computedSectionNumber != null) {
    out += `${pad}  <label>${escapeXmlText(String(titleNode.computedSectionNumber))}</label>\n`;
  }
  if (titleNode) {
    out += `${pad}  <title>${emitInlines(titleNode.content)}</title>\n`;
  }
  out += emitBodyChildren(body, indent + 2);
  out += `${pad}</app>\n`;
  return out;
}

// ─── BITS book emission (Phase 5 slice 5c) ────────────────────────────────

/**
 * Emit a complete BITS 2.0 `<book>` element from the enscribe
 * `<book>` post-stage-3 mdast wrapper.
 *
 * BITS structural mapping (enscribe → BITS):
 *   <book>           → <book book-type="..." xml:lang="..." dtd-version="2.0">
 *   <book-front>     → <book-meta> (from <meta>) + <front-matter> (for
 *                       front-matter parts, emitted as BITS named
 *                       elements <preface>/<foreword>/<dedication>)
 *   <book-body>      → <book-body> (chapter/part/introduction/conclusion
 *                       book-parts)
 *   <book-back>      → <book-back> (appendix/glossary/colophon book-parts
 *                       + bibliography + note-list)
 *
 * Per-book-part:
 *   <book-part>      → <book-part book-part-type="...">
 *                       <book-part-meta> (book-part-title +
 *                                         book-part-subtitle +
 *                                         per-book-part <author> for
 *                                         the edited-volume case)
 *                       <body> (the book-part's content)
 *                       (optional <back> for per-book-part footnotes
 *                        when note-scope=chapter)
 */
function emitBook(bookNode, bookType, lang) {
  const attrs = ` book-type="${bookType}" xml:lang="${lang}" dtd-version="2.0"${ROOT_NAMESPACES}`;
  const bookFront = findInArticleContent(bookNode, 'book-front');
  const bookBody  = findInArticleContent(bookNode, 'book-body');
  const bookBack  = findInArticleContent(bookNode, 'book-back');

  let out = `<book${attrs}>\n`;
  // <book-meta> from the <meta> tag inside <book-front>, then
  // <front-matter> for any front-matter book-parts (preface, etc.).
  if (bookFront) {
    out += emitBookFrontRegion(bookFront);
  }
  if (bookBody) {
    out += emitBookBodyRegion(bookBody);
  }
  if (bookBack) {
    out += emitBookBackRegion(bookBack);
  }
  out += `</book>\n`;
  return out;
}

/**
 * Emit the BITS `<book-meta>` (from `<meta>`) and `<front-matter>`
 * (for any preface/foreword/dedication book-parts) regions from the
 * enscribe `<book-front>` content. The front-matter parts are emitted
 * as their BITS named elements (`<preface>` / `<foreword>` /
 * `<dedication>`), NOT as `<book-part>`: the BITS `<front-matter>`
 * content model does not admit `<book-part>` (#4: doc42/44).
 */
function emitBookFrontRegion(bookFront) {
  const content = Array.isArray(bookFront.content) ? bookFront.content : [];
  const meta = content.find(c => isEnscribeTag(c, 'meta'));
  const frontParts = content.filter(c =>
    isEnscribeTag(c, 'book-part') &&
    BOOK_FRONT_PART_TYPES.has(c.kwargs?.type ?? 'other'),
  );

  let out = '';
  if (meta) {
    out += `  <book-meta>\n${emitBookMetaChildren(meta, 4)}  </book-meta>\n`;
  }
  if (frontParts.length > 0) {
    out += `  <front-matter>\n`;
    for (const part of frontParts) {
      out += emitNamedFrontPart(part, 4);
    }
    out += `  </front-matter>\n`;
  }
  return out;
}

/**
 * Emit the BITS `<book-body>` from the enscribe `<book-body>` — wraps
 * the body-level book-parts (chapter / part / introduction /
 * conclusion / other). The element is `<book-body>`, not `<body>`: the
 * BITS `<book>` content model is
 * (collection-meta*, book-meta?, front-matter?, book-body?, book-back?),
 * so the chapters region must be `<book-body>` (#4: doc42/44). The inner
 * per-book-part content body stays `<body>` — that is the book-part
 * model `(book-part-meta?, front-matter?, body?, back?)`.
 */
function emitBookBodyRegion(bookBody) {
  const content = Array.isArray(bookBody.content) ? bookBody.content : [];
  let out = `  <book-body>\n`;
  for (const child of content) {
    if (isEnscribeTag(child, 'book-part')) {
      out += emitBookPart(child, 4);
    } else {
      // Loose body content (per book-structuring.js's tolerance for
      // misplaced content) — best-effort emit as a regular block.
      out += emitBlock(child, 4);
    }
  }
  out += `  </book-body>\n`;
  return out;
}

/**
 * Emit the BITS `<book-back>` from the enscribe `<book-back>`.
 * Contains back-matter book-parts (appendix / glossary / colophon)
 * plus any residual back-matter content (bibliography, note-list).
 */
function emitBookBackRegion(bookBack) {
  const content = Array.isArray(bookBack.content) ? bookBack.content : [];
  let out = `  <book-back>\n`;
  for (const child of content) {
    if (isEnscribeTag(child, 'book-part')) {
      out += emitBookPart(child, 4);
    } else {
      out += emitBlock(child, 4);
    }
  }
  out += `  </book-back>\n`;
  return out;
}

/**
 * Emit a single BITS `<book-part>`. The book-part's `<meta>` child
 * (synthesized by `restructureBookPart` in book-structuring.js) becomes
 * `<book-part-meta>`; the remaining content becomes the book-part's
 * `<body>`. If the book-part contains a `__note-list` (chapter-scope
 * footnotes), it's separated and emitted in `<back>` per BITS
 * convention.
 */
function emitBookPart(bookPart, indent) {
  const pad = ' '.repeat(indent);
  const partType = bookPart.kwargs?.type ?? 'other';
  const id = bookPart.id ? ` id="${escapeXmlAttr(bookPart.id)}"` : '';
  const content = Array.isArray(bookPart.content) ? bookPart.content : [];

  // Book structuring gives every book part a <meta> holding its
  // `<book-part-title>` — made from the tag's own content, or empty for
  // an untitled part (the title rule, #506). The JATS path just reads it.
  const meta = content.find(c => isEnscribeTag(c, 'meta'));
  // Body = everything except meta and per-part note-lists (which
  // move to <back> below).
  const bodyContent = [];
  const backNoteLists = [];
  for (const child of content) {
    if (child === meta) continue;
    if (isEnscribeTag(child, '__note-list')) {
      backNoteLists.push(child);
    } else {
      bodyContent.push(child);
    }
  }

  // <book-part-meta> emission: only when meta has content.
  // BITS allows an empty meta but it's noisier than necessary.
  const hasMetaContent = meta && Array.isArray(meta.content) && meta.content.length > 0;

  let out = `${pad}<book-part book-part-type="${partType}"${id}>\n`;
  if (hasMetaContent) {
    out += `${pad}  <book-part-meta>\n`;
    out += emitBookPartMetaChildren(meta, indent + 4);
    out += `${pad}  </book-part-meta>\n`;
  }
  out += `${pad}  <body>\n`;
  out += emitBodyChildren(bodyContent, indent + 4);
  out += `${pad}  </body>\n`;
  // Per-book-part footnotes (chapter-scope note-position) → <back>.
  if (backNoteLists.length > 0) {
    out += `${pad}  <back>\n`;
    for (const nl of backNoteLists) {
      out += emitFnGroupJats(nl, indent + 4);
    }
    out += `${pad}  </back>\n`;
  }
  out += `${pad}</book-part>\n`;
  return out;
}

/**
 * #496: a chapter kept as its own file → BITS 2.0's root for a part exchanged alone,
 * `<book-part-wrapper>` = (collection-meta*, book-meta, <a book part>) (BITS-book-part-wrap2.ent). Its
 * required <book-meta> is written empty: a chapter file holds none of the book's metadata, and every
 * child of <book-meta> is optional (BITS-book2.dtd, book-meta-model). The part is written as the book
 * path writes it: a front-matter part as its named element (emitNamedFrontPart), any other as a
 * <book-part> (emitBookPart) — both admitted directly in the wrapper's %book-parts-mix;. The part's
 * <back> holds the document's end notes (BITS-book-part2.ent:504, back-model admits fn-group).
 */
function emitBookPartWrapper(tree, lang) {
  // Note placement puts the notes of a document with no back region at the document's end, beside the
  // part (#406); for a part exchanged alone that end is the part's own <back>, where emitBookPart and
  // emitNamedFrontPart write a __note-list.
  const found = findTagInChildren(tree.children, 'book-part');
  const endNotes = tree.children.filter((c) => isEnscribeTag(c, '__note-list'));
  const part = endNotes.length > 0 ? { ...found, content: [...(found.content ?? []), ...endNotes] } : found;
  let out = `<book-part-wrapper xml:lang="${lang}" dtd-version="2.0"${ROOT_NAMESPACES}>\n`;
  out += `  <book-meta/>\n`;
  out += BOOK_FRONT_PART_TYPES.has(part.kwargs?.type ?? 'other') ? emitNamedFrontPart(part, 2) : emitBookPart(part, 2);
  out += `</book-part-wrapper>\n`;
  return out;
}

// BITS named front-matter parts. <front-matter> admits these named
// elements but NOT <book-part> (#4: doc42/44). Maps the enscribe
// book-part-type kwarg → BITS element name.
const BOOK_FRONT_PART_ELEMENTS = {
  preface: 'preface',
  foreword: 'foreword',
  dedication: 'dedication',
};

/**
 * Emit a BITS named front-matter part (`<preface>` / `<foreword>` /
 * `<dedication>`) from a front-matter book-part. Unlike `<book-part>`,
 * the named parts are non-recursive: their content model is
 * `(book-part-meta?, named-book-part-body?, back?)` — the body is wrapped
 * in `<named-book-part-body>`, not `<body>` (#4). The `book-part-type`
 * kwarg selects the element; an unrecognized type falls back to
 * `emitBookPart` defensively (emitBookFrontRegion only passes
 * BOOK_FRONT_PART_TYPES members, so the fallback is unreachable today).
 */
function emitNamedFrontPart(part, indent) {
  const elName = BOOK_FRONT_PART_ELEMENTS[part.kwargs?.type];
  if (!elName) return emitBookPart(part, indent); // defensive fallback

  const pad = ' '.repeat(indent);
  const id = part.id ? ` id="${escapeXmlAttr(part.id)}"` : '';
  const content = Array.isArray(part.content) ? part.content : [];

  // Same content split as emitBookPart: <meta> → <book-part-meta>;
  // __note-list → <back>; everything else → the body.
  const meta = content.find(c => isEnscribeTag(c, 'meta'));
  const bodyContent = [];
  const backNoteLists = [];
  for (const child of content) {
    if (child === meta) continue;
    if (isEnscribeTag(child, '__note-list')) backNoteLists.push(child);
    else bodyContent.push(child);
  }
  const hasMetaContent = meta && Array.isArray(meta.content) && meta.content.length > 0;

  let out = `${pad}<${elName}${id}>\n`;
  if (hasMetaContent) {
    out += `${pad}  <book-part-meta>\n`;
    out += emitBookPartMetaChildren(meta, indent + 4);
    out += `${pad}  </book-part-meta>\n`;
  }
  // <named-book-part-body> requires (para-level)+ or (sec-level)+; emit
  // it only when there is body content (an empty named part is valid —
  // the body is optional in the model).
  if (bodyContent.length > 0) {
    out += `${pad}  <named-book-part-body>\n`;
    out += emitBodyChildren(bodyContent, indent + 4);
    out += `${pad}  </named-book-part-body>\n`;
  }
  if (backNoteLists.length > 0) {
    out += `${pad}  <back>\n`;
    for (const nl of backNoteLists) {
      out += emitFnGroupJats(nl, indent + 4);
    }
    out += `${pad}  </back>\n`;
  }
  out += `${pad}</${elName}>\n`;
  return out;
}

/**
 * Emit `<book-meta>` children from the book-level `<meta>` tag. The
 * structure parallels `emitArticleMetaChildren` but uses BITS
 * element names: `<book-title-group>` wraps `<book-title>` and
 * `<subtitle>`.
 */
function emitBookMetaChildren(metaNode, indent) {
  const pad = ' '.repeat(indent);
  const content = Array.isArray(metaNode.content) ? metaNode.content : [];

  const titleNode    = content.find(c => isEnscribeTag(c, 'book-title'));
  const subtitleNode = content.find(c => isEnscribeTag(c, 'book-subtitle'));
  const authorNodes  = content.filter(c => isEnscribeTag(c, 'author'));
  const editorNodes  = content.filter(c => isEnscribeTag(c, 'editor'));
  const otherChildren = content.filter(c =>
    !isEnscribeTag(c, 'book-title') &&
    !isEnscribeTag(c, 'book-subtitle') &&
    !isEnscribeTag(c, 'author') &&
    !isEnscribeTag(c, 'editor')
  );

  let out = '';
  if (titleNode || subtitleNode) {
    out += `${pad}<book-title-group>\n`;
    if (titleNode) {
      out += `${pad}  <book-title>${emitInlines(titleNode.content)}</book-title>\n`;
    }
    if (subtitleNode) {
      out += `${pad}  <subtitle>${emitInlines(subtitleNode.content)}</subtitle>\n`;
    }
    out += `${pad}</book-title-group>\n`;
  }
  // #338: authors + editors in one <contrib-group> (see emitArticleMetaChildren).
  if (authorNodes.length > 0 || editorNodes.length > 0) {
    out += `${pad}<contrib-group>\n`;
    for (const author of authorNodes) out += emitContrib(author, 'author', pad);
    for (const editor of editorNodes) out += emitContrib(editor, editorContribType(editor), pad);
    out += `${pad}</contrib-group>\n`;
  }
  // Other lifted children (publisher, doi, isbn, etc.) — best-effort
  // emit via vocab counterpart, same shape as the article path.
  for (const child of otherChildren) {
    if (!isEnscribeTagNode(child)) continue;
    const vocab = VOCABULARY[child.tagname];
    const jatsEl = vocab?.jats_counterpart?.element;
    if (jatsEl) {
      const text = extractText(child.content);
      out += `${pad}<${jatsEl}>${escapeXmlText(text)}</${jatsEl}>\n`;
    }
  }
  return out;
}

/**
 * Emit `<book-part-meta>` children from a book-part's `<meta>` tag.
 * Per-book-part authorship (the edited-volume case from book.md
 * L287-302) is the main reason this differs from the book-level meta:
 * each chapter can carry its own `<author>`s.
 *
 * The title arrives as a `<book-part-title>` child of `<meta>`, which
 * book structuring gives every book part (the title rule, #506): made
 * from the tag's own content, or empty for an untitled part, so an
 * untitled numbered chapter still exports its `<label>`.
 */
function emitBookPartMetaChildren(metaNode, indent) {
  const pad = ' '.repeat(indent);
  const content = (metaNode && Array.isArray(metaNode.content)) ? metaNode.content : [];

  const titleNode    = content.find(c => isEnscribeTag(c, 'book-part-title'));
  const subtitleNode = content.find(c => isEnscribeTag(c, 'book-part-subtitle'));
  const authorNodes  = content.filter(c => isEnscribeTag(c, 'author'));

  let out = '';
  if (titleNode || subtitleNode) {
    out += `${pad}<title-group>\n`;
    // #57 Layer 2: a numbered book-part (chapter / appendix) carries its
    // enumerator on the book-part-title node; emit it as <label> before <title>
    // (BITS title-group content model: label?, title?, ...). Guarded → byte-
    // identical for unnumbered book-parts.
    if (titleNode && titleNode.computedSectionNumber != null) {
      out += `${pad}  <label>${escapeXmlText(String(titleNode.computedSectionNumber))}</label>\n`;
    }
    if (titleNode) {
      out += `${pad}  <title>${emitInlines(titleNode.content)}</title>\n`;
    }
    if (subtitleNode) {
      out += `${pad}  <subtitle>${emitInlines(subtitleNode.content)}</subtitle>\n`;
    }
    out += `${pad}</title-group>\n`;
  }
  if (authorNodes.length > 0) {
    out += `${pad}<contrib-group>\n`;
    for (const author of authorNodes) out += emitContrib(author, 'author', pad);
    out += `${pad}</contrib-group>\n`;
  }
  return out;
}

function emitBodyChildren(children, indent) {
  // Phase 5 slice 5b (2026-05-29): pre-process to wrap loose inline-
  // shaped content (mdast text nodes, inline enscribeTags) into
  // synthetic paragraphs. Without this, the slice-5a-known abstract
  // limitation drops surrounding prose around bare-markdown-lifted
  // inline tags — emitBlock's default-case path treated each inline
  // enscribeTag as a separate block-context `<p>` and dropped text
  // nodes entirely.
  const grouped = groupInlineRuns(children ?? []);
  let out = '';
  for (const child of grouped) {
    out += emitBlock(child, indent);
  }
  return out;
}

// ─── Blocks inside an element that admits only some (#591) ───────────────
//
// Four JATS elements hold a narrow set of blocks directly. Every other block they hold is written
// inside a <p> of its own: in both DTDs a <p> holds the lists, formulas, figures, tables, quotations,
// boxes, statements and code this exporter writes (p-elements: JATS-archivecustom-models1-3.ent:962,
// BITS-bookcustom-models2.ent:601). Each model also requires at least one block (`(…)+`), so an
// element that would hold none is written with one empty <p/>. The one statement of the four, each
// entry from its line of the bundled DTDs (packages/cli/dtd; `%just-para.class;` is "p":
// JATS-default-classes1-3.ent:1394 and JATS-default-classes1.ent:1085; `%list.class;` is
// "def-list | list": JATS-default-classes1-3.ent:1348 and JATS-default-classes1.ent:1041;
// `%statement.class;` is "statement": JATS-default-classes1-3.ent:1409 and JATS-default-classes1.ent:1100).
// notes/specs/pipeline.md, Stage 4′.
//
// LIFESPAN: #496 — the slice that makes the exporter read its targets from the disposition table
// (packages/ehtml/interchange/jats.yaml) decides whether this table moves there.
const BLOCKS_ADMITTED = {
  // fn-model "(label?, (%just-para.class;)+ )": JATS-link1-3.ent:499; BITS, JATS-link1.ent:311.
  fn: new Set(['p']),
  // def-model "((%just-para.class;)+ )": JATS-common1-3.ent:4183; BITS, JATS-common1.ent:3798.
  def: new Set(['p']),
  // list-item-model "(label?, title?, (%just-para.class; | %list.class;)+ )": JATS-list1-3.ent:646;
  // BITS, JATS-list1.ent:477.
  'list-item': new Set(['p', 'list', 'def-list']),
  // statement-model "(label?, title?, …, (%just-para.class; | %statement.class;)+, …)":
  // JATS-para1-3.ent:578; BITS, BITS-bookcustom-models2.ent:1134 (which replaces JATS-para1.ent:412).
  statement: new Set(['p', 'statement']),
};

/**
 * Emit `children` as the content of the JATS element `parent` (a key of BLOCKS_ADMITTED): each block
 * `parent` does not admit directly is written inside a `<p>` of its own (#591), and an element that
 * would hold no block gets one empty `<p/>` (every model in the table is `(…)+`). The block is emitted
 * once, and its own bytes are kept: the `<p>` opens on its first line and closes on its last, so no
 * whitespace is added inside the paragraph and none inside a `<preformat>`.
 */
function emitBodyChildrenInto(parent, children, indent) {
  const admitted = BLOCKS_ADMITTED[parent];
  const pad = ' '.repeat(indent);
  let out = '';
  for (const child of groupInlineRuns(children ?? [])) {
    const block = emitBlock(child, indent);
    const element = /^\s*<([A-Za-z][\w.-]*)/.exec(block)?.[1];
    out += element === undefined || admitted.has(element)
      ? block
      : `${pad}<p>${block.slice(pad.length).replace(/\n$/, '')}</p>\n`;
  }
  return out === '' ? `${pad}<p/>\n` : out;
}

/**
 * Walk a content array and group consecutive inline-shaped nodes (mdast
 * text, inline enscribeTags from the INLINE_MAP set) into synthetic
 * mdast `paragraph` nodes. Block-shaped nodes (sections, headings, p,
 * frameables, lists, math, theorems, etc.) pass through unchanged.
 *
 * The fix for the abstract limitation: bare prose between
 * inline-enscribeTag children becomes paragraph-wrapped rather than
 * dropped, so the JATS emitter's block-context handlers see uniform
 * `<p>`-shaped children at top level.
 */
function groupInlineRuns(children) {
  const out = [];
  let buf = null;
  for (const child of children) {
    if (isInlineShaped(child)) {
      if (!buf) buf = { type: 'paragraph', children: [] };
      buf.children.push(child);
    } else {
      if (buf) { out.push(buf); buf = null; }
      out.push(child);
    }
  }
  if (buf) out.push(buf);
  return out;
}

function isInlineShaped(node) {
  if (node == null) return false;
  if (node.type === 'text') return true;
  if (node.type === 'inlineCode') return true;
  if (!isEnscribeTagNode(node)) return false;
  // Inline enscribeTags from the INLINE_MAP plus inline-math
  // (handled separately by emitInlineFormulaJats but inline-shaped
  // for grouping purposes — its presence in a paragraph shouldn't
  // fragment the paragraph into separate <p>s). Block-level
  // enscribeTags (sections, p, frameables, lists, math envs,
  // theorems) are NOT inline-shaped.
  if (INLINE_MAP[node.tagname]) return true;
  if (node.tagname === 'inline-math') return true;
  if (node.tagname === 'a') return true;
  // Phase 5 slice 5c (2026-05-28): internal-marker nodes injected
  // by ref-resolution / cite-resolution / note-placement render
  // inline (the emitter dispatch in emitInlines produces a single
  // <xref> per marker). Without inline-shaping them, a paragraph
  // like "This refers to <ref @x> and <ref @y>" fragments into
  // four separate <p>s — same bug shape as slice 5b's
  // abstract-limitation fix, surfaced again by slice 5c's surface.
  if (INTERNAL_INLINE_MARKERS.has(node.tagname)) return true;
  return false;
}

// Phase 5 slice 5c: internal-marker tagnames that render inline in
// JATS (each produces a single `<xref>` element via emitInlines).
// `__cite-error` / `__ref-error` render as <italic specific-use="..."/>
// (also inline).
const INTERNAL_INLINE_MARKERS = new Set([
  '__ref-marker', '__ref-error',
  '__cite-marker', '__cite-error',
  '__note-marker',
]);

function emitBlock(node, indent) {
  const pad = ' '.repeat(indent);
  if (!isEnscribeTagNode(node)) {
    // mdast paragraph etc. — handle paragraph; skip unknown.
    if (node.type === 'paragraph') {
      return `${pad}<p>${emitInlines(node.children)}</p>\n`;
    }
    // #137: a markdown list node — the shape `<list>` lowers to (and the shape a
    // bare `-`/`1.` list produces). emitListJats handles enscribeTag <ul>/<ol>;
    // this is the remark `list`/`listItem` analogue.
    if (node.type === 'list') {
      return emitMarkdownListJats(node, indent);
    }
    return '';
  }
  // enscribeTag block
  switch (node.tagname) {
    case 'section':
    case 'sub-section':
    case 'sub-sub-section':
      return emitSection(node, indent);
    case 'p':
      return `${pad}<p>${emitInlines(node.content)}</p>\n`;
    // Phase 5 slice 5b — frameables: <fig> / <svg> / <frame> → <fig>
    // (figure-family); <table> / <csv> / <tsv> → <table-wrap>.
    case 'fig':
    case 'svg':
    case 'frame':
      return emitFigureJats(node, indent);
    case 'table':
    case 'csv':
    case 'tsv':
      return emitTableWrapJats(node, indent);
    // Phase 5 slice 5d — external DSLs: <fig> with <alt-text> + <preformat>
    // carrying the verbatim source. See emitDslFigureJats for the per-Q3 shape
    // rationale. #22 slice 3: the canonical node is `diagram` (engine in
    // positional[0]); the legacy `mermaid`/`abc` cases are retained for any
    // pre-gate caller but are dead on the post-gate tree.
    case 'diagram':
    case 'mermaid':
    case 'abc':
      return emitDslFigureJats(node, indent);
    // Phase 5 slice 5b — lists
    case 'ul':
      return emitListJats(node, indent, 'bullet');
    case 'ol':
      return emitListJats(node, indent, 'order');
    case 'dl':
      return emitDefListJats(node, indent);
    case 'glossary':
      return emitDefListJats(node, indent, 'glossary');
    // Phase 5 slice 5b — math
    case 'display-math':
    case 'math':
      return emitDispFormulaJats(node, indent);
    // Phase 5 slice 5b — theorem family
    case 'theorem':
    case 'lemma':
    case 'corollary':
    case 'proposition':
    case 'definition':
    case 'example':
    case 'remark':
    case 'proof':
      return emitStatementJats(node, indent);
    case 'blockquote':
      return emitBlockquoteJats(node, indent);
    case 'aside':
      return emitAsideJats(node, indent);
    case 'minipage':
      return emitMinipageJats(node, indent);
    // Phase 5 slice 5c: footnote collections (built by
    // enscribeNotePlacement) — `__note-list` → `<fn-group>` with one
    // `<fn>` per `__note-list-item`.
    case '__note-list':
      return emitFnGroupJats(node, indent);
    case '__note-list-item':
      // Defensive: a list-item should only appear inside a __note-list
      // (where emitFnGroupJats handles it). Standalone emission is a
      // best-effort <fn>.
      return emitFnJats(node, indent);
    // Phase 5 slice 5d: bibliography → JATS <ref-list> with structured
    // <element-citation> children built from the CSL-JSON entries
    // threaded through by `bibliography.js`.
    // #190 split_bib: a per-chapter (chapterScoped) bibliography is HTML-only; JATS keeps
    // a single document-wide <ref-list> (per-chapter JATS ref-lists are deferred), so skip it.
    case '__bibliography':
      return node.kwargs?.chapterScoped ? '' : emitRefListJats(node, indent);
    default: {
      // Unknown / out-of-scope-for-5b block — emit as <p> with the
      // node's text so the document still renders something.
      const text = extractText(node.content);
      if (text) return `${pad}<p>${escapeXmlText(text)}</p>\n`;
      return '';
    }
  }
}

// ─── Frameable emission (Phase 5 slice 5b) ────────────────────────────────

/**
 * Extract <caption> / <title> child tags from a frameable's content,
 * mirroring the HTML-side `extractFrameableChildren` in
 * `enscribe/interpreter/src/lib/frameable.js`: in its content, or beside
 * a body kept as written (`parts`). An attribute `caption=` or `title=`
 * is such a child once read; nothing reads it as a string.
 *
 * Returns { caption, title, body } where caption + title are arrays of
 * mdast inline nodes (or null) and body is the remaining content
 * children (mdast nodes, may be empty for opaque-content nodes whose
 * body is a string).
 */
function extractFrameableParts(node) {
  const content = Array.isArray(node.content) ? node.content : [];
  // A caption or a title read from an attribute stands first in the content, or, beside a body kept as written, in
  // `parts` (notes/specs/recursive-content-spec.md, "Attributes that are content").
  const parts = Array.isArray(node.parts) ? node.parts : [];
  let caption = null;
  let title = null;
  const body = [];
  for (const child of [...parts, ...content]) {
    if (isEnscribeTag(child, 'caption') && caption == null) {
      caption = Array.isArray(child.content) ? child.content : [];
    } else if (isEnscribeTag(child, 'title') && title == null) {
      title = Array.isArray(child.content) ? child.content : [];
    } else if (!parts.includes(child)) {
      body.push(child);
    }
  }
  return { caption, title, body };
}

/**
 * Reconstruct a complete standalone SVG document string from an `<svg>`
 * node for embedding as a data URI. The node carries the inner SVG source
 * (`node.content`) and the passthrough attributes (`viewBox` / `width` /
 * `height`) as kwargs; this wraps them in an `<svg>` element with the SVG
 * namespace so the decoded data URI is a renderable document.
 */
function reconstructInlineSvg(node) {
  const attrs = ['xmlns="http://www.w3.org/2000/svg"'];
  for (const key of ['viewBox', 'width', 'height']) {
    const value = node.kwargs?.[key];
    if (value != null) attrs.push(`${key}="${escapeXmlAttr(String(value))}"`);
  }
  return `<svg ${attrs.join(' ')}>${node.content}</svg>`;
}

/**
 * Is `src` an EXTERNAL FILE reference that a JATS package must carry? True for a plain
 * path (`images/x.png`, `x.jpg`); false for an inline `data:` URI (inline SVG or an
 * embedded base64 asset — already self-contained) and for an `http(s)://` URL (a remote
 * resource, portable as-is). These two exclusions match buildSingleFile's "leave
 * data:/http(s) untouched" rule for external-asset embedding.
 */
function isExternalFileHref(src) {
  return typeof src === 'string' && src.trim().length > 0
    && !src.startsWith('data:') && !/^https?:\/\//i.test(src);
}

/**
 * The xlink:href to emit for a figure's `src` (#313 asset packaging). With no asset
 * package (every library caller) or a non-file src, returns `src` unchanged — the
 * pre-#313 behavior. With an asset package and an external file src, registers the asset
 * under a package-unique name (its basename; a basename collision between two DIFFERENT
 * srcs is disambiguated with a `-N` suffix) and, in rewrite mode (the package
 * deliverable), returns `assets/<name>`; in collect-only mode (lone-file export) returns
 * `src` unchanged so the CLI can warn the reference will dangle. Identical srcs dedupe to
 * one asset. Pure string work (no fs/path — this module is browser-safe): the CLI
 * resolves each registered src against the input dir and copies it into `assets/`.
 */
function graphicHref(src) {
  if (!assetPackage || !isExternalFileHref(src)) return src;
  let name = assetPackage.bySrc.get(src);
  if (!name) {
    const base = src.split(/[/\\]/).pop();          // basename without a path import
    name = base;
    if (assetPackage.byName.has(name)) {
      const dot = base.lastIndexOf('.');
      const stem = dot > 0 ? base.slice(0, dot) : base;
      const ext  = dot > 0 ? base.slice(dot) : '';
      let i = 2;
      while (assetPackage.byName.has(`${stem}-${i}${ext}`)) i++;
      name = `${stem}-${i}${ext}`;
    }
    assetPackage.byName.set(name, src);
    assetPackage.bySrc.set(src, name);
  }
  return assetPackage.rewrite ? `assets/${name}` : src;
}

/**
 * Emit a JATS `<fig>` for figure-family frameables (fig / svg / frame).
 * Per JATS Archiving 1.3: `<fig>` contains optional `<label>` (for
 * numbering), optional `<caption>` (with `<title>` and `<p>`s),
 * and the body content (`<graphic>` for image figures; arbitrary
 * structural content for frame).
 */
function emitFigureJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  let { caption, title, body } = extractFrameableParts(node);
  const number = node.computedNumber ?? null;
  const src = node.kwargs?.src ?? null;

  // Legacy `<fig src=x | caption-text>` form: when src is present
  // and no explicit <caption> child / caption= kwarg supplied a
  // caption, the pipe content IS the caption (HTML side's
  // figure-as-pipe-caption convention). Treat the body content as
  // the caption for JATS too. The body becomes empty since the
  // <graphic> emission below stands in for the figure's content.
  if (src && !caption && body.length > 0) {
    caption = body;
    body = [];
  }

  let out = `${pad}<fig${id}>\n`;
  if (number != null) {
    // chapter-prefixed in books (RQ-BOOK-M4), bare in articles.
    out += `${pad}  <label>${escapeXmlText(formatScopedNumber(number, node._scope))}</label>\n`;
  }
  if (caption || title) {
    out += `${pad}  <caption>\n`;
    if (title) {
      out += `${pad}    <title>${emitInlines(title)}</title>\n`;
    }
    if (caption) {
      out += `${pad}    <p>${emitInlines(caption)}</p>\n`;
    }
    out += `${pad}  </caption>\n`;
  }
  // Body: for figures with src, emit <graphic xlink:href="..."/> — an external file src
  // is packaged (copied into assets/, href rewritten to assets/<name>) when export runs in
  // package mode, else left as-authored (see graphicHref, #313); for svg, emit <graphic>
  // with the SVG content as a base64 data URI (inline, no external file to package); for
  // frame and other non-image figures, emit body content as paragraphs.
  if (src) {
    out += `${pad}  <graphic xlink:href="${escapeXmlAttr(graphicHref(src))}"/>\n`;
  } else if (node.tagname === 'svg' && typeof node.content === 'string') {
    // Inline SVG has no external resource path. Consistent with enscribe's
    // self-contained-output philosophy (the HTML path's embedResources, and the
    // external-DSL emitter's lossless single-file source preservation via
    // <preformat>), the SVG is embedded as a base64 data URI on the <graphic>'s
    // xlink:href. This is DTD-valid (xlink:href is CDATA) and lossless — the
    // full SVG survives the round trip — without any resource-packaging
    // mechanism. See svg.md jats_counterpart and #86.
    const dataUri =
      'data:image/svg+xml;base64,' +
      Buffer.from(reconstructInlineSvg(node), 'utf8').toString('base64');
    out += `${pad}  <graphic xlink:href="${escapeXmlAttr(dataUri)}"/>\n`;
  } else if (body.length > 0) {
    out += emitBodyChildren(body, indent + 2);
  }
  out += `${pad}</fig>\n`;
  return out;
}

/**
 * Phase 5 slice 5d (2026-05-28): emit a JATS `<fig>` for external-DSL
 * frameables (`<mermaid>`, `<abc>`). The DSL source is preserved
 * verbatim in a `<preformat>` element inside `<fig>`; an `<alt-text>`
 * provides JATS-conventional accessibility text; the figure is marked
 * with `specific-use="enscribe-dsl-{type}"` so downstream tooling
 * (pre-render passes) can identify the source DSL.
 *
 * Per Q3's design recommendation: this is shape "A" enhanced with
 * `<preformat>` for the source (rather than putting source in
 * `<alt-text>`, which is conventionally for accessibility prose).
 * No `<graphic>` placeholder — the source is enough; downstream
 * pre-render passes can replace `<preformat>` with `<graphic>` /
 * `<alternatives>` once the diagram is rendered to an image.
 *
 * JATS 1.3 `<fig>` content model allows `<preformat>` as a permitted
 * block-level child alongside `<label>` / `<caption>`.
 */
function emitDslFigureJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  // #22 slice 3: the canonical node is `<diagram>` with the engine in the
  // format-word positional; the engine drives the specific-use / preformat-type
  // strings, so a `<diagram mermaid>` exports byte-identically to the legacy
  // `<mermaid>`. The legacy mermaid/abc tagname path is retained as a fallback.
  const dslType = node.tagname === 'diagram'
    ? (node.positional?.[0] ?? 'diagram')
    : node.tagname; // 'mermaid' | 'abc'
  const { caption, title } = extractFrameableParts(node);
  const number = node.computedNumber ?? null;
  const source = typeof node.content === 'string' ? node.content.trim() : '';

  let out = `${pad}<fig${id} specific-use="enscribe-dsl-${dslType}">\n`;
  if (number != null) {
    // chapter-prefixed in books (RQ-BOOK-M4), bare in articles.
    out += `${pad}  <label>${escapeXmlText(formatScopedNumber(number, node._scope))}</label>\n`;
  }
  if (caption || title) {
    out += `${pad}  <caption>\n`;
    if (title) {
      out += `${pad}    <title>${emitInlines(title)}</title>\n`;
    }
    if (caption) {
      out += `${pad}    <p>${emitInlines(caption)}</p>\n`;
    }
    out += `${pad}  </caption>\n`;
  }
  // JATS-conventional alt-text — short accessibility prose, not the
  // source itself. The source goes into <preformat> below.
  out += `${pad}  <alt-text>${escapeXmlText(`${dslType[0].toUpperCase()}${dslType.slice(1)} diagram source preserved as preformatted text.`)}</alt-text>\n`;
  // <preformat> carries the verbatim DSL source. The `preformat-type`
  // attribute identifies the DSL so downstream tooling can find and
  // render these blocks (matching `data-enscribe-dsl="mermaid"`
  // identification on the HTML side). It is `preformat-type`, not
  // `content-type`: the JATS/BITS <preformat> ATTLIST declares
  // preformat-type (CDATA) but not content-type (#4: doc43/44).
  if (source) {
    out += `${pad}  <preformat preformat-type="${dslType}-source">${escapeXmlText(source)}</preformat>\n`;
  }
  out += `${pad}</fig>\n`;
  return out;
}

/**
 * Emit a JATS `<table-wrap>` for table-family frameables (table / csv /
 * tsv). The wrapper carries the caption + label; the inner `<table>`
 * carries the parsed rows.
 */
function emitTableWrapJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const { caption, title } = extractFrameableParts(node);
  const number = node.computedNumber ?? null;

  let out = `${pad}<table-wrap${id}>\n`;
  if (number != null) {
    // chapter-prefixed in books (RQ-BOOK-M4), bare in articles.
    out += `${pad}  <label>${escapeXmlText(formatScopedNumber(number, node._scope))}</label>\n`;
  }
  if (caption || title) {
    out += `${pad}  <caption>\n`;
    if (title) {
      out += `${pad}    <title>${emitInlines(title)}</title>\n`;
    }
    if (caption) {
      out += `${pad}    <p>${emitInlines(caption)}</p>\n`;
    }
    out += `${pad}  </caption>\n`;
  }
  // Inner <table>. Phase 5 slice 5c (2026-05-28): parse the data
  // and emit `<thead>` + `<tbody>` + `<tr>` + `<th>`/`<td>` rows,
  // mirroring the HTML pipeline's `buildTableBodyHast` shape (it
  // produces the same nested structure into hast; we serialize the
  // equivalent into JATS directly). Falls back to a comment-only
  // placeholder when the format is unknown or parsing fails — the
  // table's caption + label still emit so the document remains
  // structured.
  out += emitTableInner(node, indent + 2);
  out += `${pad}</table-wrap>\n`;
  return out;
}

/**
 * Phase 5 slice 5c (2026-05-28): emit the inner `<table>` element
 * with parsed `<thead>` / `<tbody>` rows. JATS table cells use the
 * XHTML model directly (`<thead>`/`<tbody>`/`<tr>`/`<th>`/`<td>` —
 * the same vocabulary), so we can serialize the parsed rows from
 * `parseCsv` / `parseTsv` into XML straight from the {headers, rows}
 * shape.
 *
 * Format detection mirrors `tableHandler` in
 * `enscribe/interpreter/src/handlers/table.js`:
 *   - `<table csv | ...>` / `<table tsv | ...>` — positional format
 *   - `<csv | ...>` / `<tsv | ...>` — tagname is the format
 *   - `<table>` (no format) — escape-hatch raw HTML; emit as comment
 *     placeholder (raw HTML in JATS isn't portable across consumers)
 *
 * Unsupported formats (json / yaml) — out of scope for slice 5c;
 * emit comment placeholder. Those formats are less common in
 * publishing pipelines; CSV/TSV is the 80% case for tabular data.
 *
 * A Markdown table (bare, or `<table md>`) is not parsed here at all: the gate read
 * its rows and carries the cells (#478), so it exports through `_parsedCells` below,
 * the same way in both spellings.
 */
function emitTableInner(node, indent) {
  const pad = ' '.repeat(indent);

  // #21: opted-in cells. The table-cell-parse plugin (shared pipeline, so the
  // export path's runSync ran it too) parsed the data and the opted-in cells,
  // and the resolution plugins resolved any <ref>/<cite> in them. Emit straight
  // from the stamped structure so a parsed column parses in JATS as well as HTML:
  // literal cells stay escaped text, parsed cells emit inline JATS (<xref>,
  // <ext-link>, <inline-formula>, …) via the shared emitInlines. Works for every
  // format the plugin parsed (incl. json/yaml), not just csv/tsv. A Markdown table
  // always arrives here with its cells: the gate carried them (#280, #478).
  // A table whose rows the one read could not have (the render said why, at the table): no inner <table>.
  if (node._parsedCells?.unread) return '';
  if (node._parsedCells) {
    return emitParsedCellsTable(node._parsedCells, indent);
  }

  // #106: complex (HTML-layout) imported table. The importer stamped `_htmlTable`
  // (grid rows → cells, each carrying resolved inline mdast); emit the real
  // `<thead>`/`<tbody>` grid — spans / multi-row headers preserved — with each
  // cell's inline via the shared `emitInlines`. Replaces the comment placeholder
  // the no-format escape hatch used to emit (which dropped the table's content).
  if (node._htmlTable) {
    return emitHtmlTableGrid(node._htmlTable, indent);
  }

  const format = node.tagname === 'table' ? (node.positional?.[0] ?? null)
               : node.tagname;
  const rawData = typeof node.content === 'string' ? node.content : '';
  const hasHeaders = node.booleans?.headers !== false; // default true

  if (!format || rawData.trim() === '') {
    return `${pad}<table>\n${pad}  <!-- table data; format=${format ?? 'raw'} -->\n${pad}</table>\n`;
  }

  const parsers = { csv: parseCsv, tsv: parseTsv };
  const parserFn = parsers[format];
  if (!parserFn) {
    // json / yaml not yet handled in JATS path; emit placeholder. (So is a Markdown
    // table that carries no cells: one whose content held no table, or that named a src=.)
    return `${pad}<table>\n${pad}  <!-- unsupported table format for JATS export: ${escapeXmlText(format)} -->\n${pad}</table>\n`;
  }

  let parsed;
  try {
    parsed = parserFn(rawData, { hasHeaders });
  } catch (err) {
    return `${pad}<table>\n${pad}  <!-- table parse error: ${escapeXmlText(err.message)} -->\n${pad}</table>\n`;
  }

  let out = `${pad}<table>\n`;
  if (parsed.headers) {
    out += `${pad}  <thead>\n`;
    out += `${pad}    <tr>\n`;
    for (const cell of parsed.headers) {
      out += `${pad}      <th>${escapeXmlText(String(cell))}</th>\n`;
    }
    out += `${pad}    </tr>\n`;
    out += `${pad}  </thead>\n`;
  }
  if (parsed.rows.length > 0) {
    out += `${pad}  <tbody>\n`;
    for (const row of parsed.rows) {
      out += `${pad}    <tr>\n`;
      for (const cell of row) {
        out += `${pad}      <td>${escapeXmlText(String(cell))}</td>\n`;
      }
      out += `${pad}    </tr>\n`;
    }
    out += `${pad}  </tbody>\n`;
  }
  out += `${pad}</table>\n`;
  return out;
}

/**
 * The content of a carried table cell, in either carrier (`_parsedCells`, `_htmlTable`):
 * a parsed cell (`{ inline }`) emits inline JATS via the shared `emitInlines`; a literal
 * cell (`{ text }`) is escaped text.
 */
function cellContentXml(cell) {
  return Array.isArray(cell?.inline)
    ? emitInlines(cell.inline)
    : escapeXmlText(String(cell?.text ?? ''));
}

/**
 * #21, #478: emit the inner `<table>` from the cells the table carries
 * (`_parsedCells`: the gate's, for a Markdown table; the table-cell-parse plugin's,
 * for a data table that opted in). A cell is the same thing in the header row and
 * in a body row. A literal cell (`{ text }`) is escaped text (byte-identical to the
 * literal path's `<td>${escapeXmlText(cell)}</td>`); a parsed cell (`{ inline }`)
 * emits inline JATS via the shared `emitInlines`, so a link is an `<ext-link>`, a
 * resolved cross-ref an `<xref>`, inline math an `<inline-formula>`, etc. — the
 * same semantic content the HTML channel renders.
 */
function emitParsedCellsTable(parsedCells, indent) {
  const pad = ' '.repeat(indent);
  let out = `${pad}<table>\n`;
  if (parsedCells.headers) {
    out += `${pad}  <thead>\n${pad}    <tr>\n`;
    for (const cell of parsedCells.headers) {
      out += `${pad}      <th>${cellContentXml(cell)}</th>\n`;
    }
    out += `${pad}    </tr>\n${pad}  </thead>\n`;
  }
  if (parsedCells.rows.length > 0) {
    out += `${pad}  <tbody>\n`;
    for (const row of parsedCells.rows) {
      out += `${pad}    <tr>\n`;
      for (const cell of row) {
        out += `${pad}      <td>${cellContentXml(cell)}</td>\n`;
      }
      out += `${pad}    </tr>\n`;
    }
    out += `${pad}  </tbody>\n`;
  }
  out += `${pad}</table>\n`;
  return out;
}

/**
 * #106: emit the inner `<table>` from the JATS importer's `_htmlTable` grid
 * stamp (complex / HTML-layout tables: colspan / rowspan / multi-row headers).
 * Rows are grouped into `<thead>`/`<tbody>` by their section; each cell becomes a
 * `<th>`/`<td>` carrying its span/align attributes and its resolved inline via
 * the shared `emitInlines` (so a cell formula is an `<inline-formula>`, a resolved
 * cross-ref an `<xref>`, a citation an `<xref ref-type="bibr">`, a footnote an
 * `<xref ref-type="fn">` — never raw verbatim JATS).
 */
function emitHtmlTableGrid(grid, indent) {
  const pad = ' '.repeat(indent);
  const cellXml = (cell) => {
    const tag = cell.header ? 'th' : 'td';
    let attrs = '';
    if (cell.colspan) attrs += ` colspan="${escapeXmlAttr(String(cell.colspan))}"`;
    if (cell.rowspan) attrs += ` rowspan="${escapeXmlAttr(String(cell.rowspan))}"`;
    if (cell.align) attrs += ` align="${escapeXmlAttr(String(cell.align))}"`;
    return `${pad}      <${tag}${attrs}>${cellContentXml(cell)}</${tag}>\n`;
  };

  let out = `${pad}<table>\n`;
  let section = null;
  let buf = '';
  const flush = () => {
    if (!buf) return;
    const el = section === 'head' ? 'thead' : 'tbody';
    out += `${pad}  <${el}>\n${buf}${pad}  </${el}>\n`;
    buf = '';
  };
  for (const row of grid.rows ?? []) {
    if (row.section !== section) { flush(); section = row.section; }
    buf += `${pad}    <tr>\n`;
    for (const cell of row.cells ?? []) buf += cellXml(cell);
    buf += `${pad}    </tr>\n`;
  }
  flush();
  out += `${pad}</table>\n`;
  return out;
}

// ─── List emission (Phase 5 slice 5b) ─────────────────────────────────────

/**
 * Emit JATS `<list>` for a markdown `list` node (the shape `<list>` lowers to,
 * #137, and the shape a bare `-`/`1.` list produces). The list's `ordered` flag
 * picks the list-type (`order` / `bullet`); each `listItem`'s block children
 * (paragraphs) become `<list-item>` content via emitBodyChildren.
 *
 * Counterpart to emitListJats, which handles the enscribeTag `<ul>`/`<ol>` form;
 * adding this also gives a bare markdown list a JATS mapping (previously absent).
 *
 * @param {object} node   - mdast list node
 * @param {number} indent
 * @returns {string}
 */
function emitMarkdownListJats(node, indent) {
  const pad = ' '.repeat(indent);
  const listType = node.ordered ? 'order' : 'bullet';
  let out = `${pad}<list list-type="${listType}">\n`;
  for (const item of node.children ?? []) {
    if (!item || item.type !== 'listItem') continue;
    out += `${pad}  <list-item>\n`;
    out += emitBodyChildrenInto('list-item', item.children, indent + 4);
    out += `${pad}  </list-item>\n`;
  }
  out += `${pad}</list>\n`;
  return out;
}

/**
 * Emit JATS `<list list-type="bullet|order">` for `<ul>` / `<ol>`.
 * Iterates `<li>` children and emits `<list-item><p>...</p></list-item>`.
 */
function emitListJats(node, indent, listType) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const children = Array.isArray(node.content) ? node.content : [];
  let out = `${pad}<list list-type="${listType}"${id}>\n`;
  for (const child of children) {
    if (!isEnscribeTag(child, 'li')) continue;
    out += `${pad}  <list-item>\n`;
    // li content can be inline (single paragraph) or block (nested
    // lists, multi-paragraph). emitBodyChildrenInto's groupInlineRuns
    // pre-pass wraps loose inlines into paragraphs (#591: and a block a
    // list item does not admit goes inside a <p>).
    out += emitBodyChildrenInto('list-item', child.content, indent + 4);
    out += `${pad}  </list-item>\n`;
  }
  out += `${pad}</list>\n`;
  return out;
}

/**
 * Emit JATS `<def-list>` for `<dl>` (definition list) or `<glossary>`.
 * Pairs consecutive `<dt>` + `<dd>` into `<def-item>`s with `<term>`
 * + `<def>` children. Glossary uses `<def-list content-type="glossary">`.
 */
function emitDefListJats(node, indent, contentType = null) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const ct = contentType ? ` content-type="${contentType}"` : '';
  const children = Array.isArray(node.content) ? node.content : [];
  let out = `${pad}<def-list${ct}${id}>\n`;
  // For <dl>: iterate dt/dd pairs. For <glossary>: iterate
  // <glossary-entry> children (each wraps a term + def pair).
  if (node.tagname === 'glossary') {
    for (const entry of children) {
      if (!isEnscribeTag(entry, 'glossary-entry')) continue;
      out += emitDefItemFromGlossaryEntry(entry, indent + 2);
    }
  } else {
    // <dl>: pair consecutive dt + dd.
    let i = 0;
    while (i < children.length) {
      if (isEnscribeTag(children[i], 'dt')) {
        const term = children[i];
        const def = (i + 1 < children.length && isEnscribeTag(children[i + 1], 'dd'))
          ? children[i + 1] : null;
        out += `${pad}  <def-item>\n`;
        out += `${pad}    <term>${emitInlines(term.content)}</term>\n`;
        if (def) {
          out += `${pad}    <def>\n`;
          out += emitBodyChildrenInto('def', def.content, indent + 6);
          out += `${pad}    </def>\n`;
        }
        out += `${pad}  </def-item>\n`;
        i += def ? 2 : 1;
      } else {
        i += 1;
      }
    }
  }
  out += `${pad}</def-list>\n`;
  return out;
}

function emitDefItemFromGlossaryEntry(entry, indent) {
  const pad = ' '.repeat(indent);
  const children = Array.isArray(entry.content) ? entry.content : [];
  // Glossary entries typically wrap a term + a definition.
  const termNode = children.find(c => isEnscribeTag(c, 'term') || isEnscribeTag(c, 'dt'));
  const defChildren = children.filter(c => c !== termNode);
  let out = `${pad}<def-item>\n`;
  if (termNode) {
    out += `${pad}  <term>${emitInlines(termNode.content)}</term>\n`;
  }
  if (defChildren.length > 0) {
    out += `${pad}  <def>\n`;
    out += emitBodyChildrenInto('def', defChildren, indent + 4);
    out += `${pad}  </def>\n`;
  }
  out += `${pad}</def-item>\n`;
  return out;
}

// ─── Math emission (Phase 5 slice 5b) ─────────────────────────────────────

/**
 * Emit a JATS `<disp-formula>` for display-math (the gate has rewritten
 * `<math>` and the environment shorthands `<align>` & kin to it). The TeX
 * goes into `<tex-math>`; equation numbers go into `<label>`.
 *
 * A display's environment word (#543): displayMathTex, the function the math
 * handler uses, wraps the body in the environment the table names
 * (core/math-environments.js), so `<tex-math>` holds the LaTeX KaTeX was
 * given — standalone LaTeX, not an environment's bare body.
 */
function emitDispFormulaJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const rawSource = typeof node.content === 'string' ? node.content.trim() : '';
  const texSource = displayMathTex(node.positional?.[0] ?? null, rawSource);
  const number = node.computedNumber ?? null;

  let out = `${pad}<disp-formula${id}>\n`;
  if (number != null) {
    // chapter-prefixed in books (RQ-BOOK-M4), bare in articles.
    out += `${pad}  <label>(${escapeXmlText(formatScopedNumber(number, node._scope))})</label>\n`;
  }
  // Use <![CDATA[...]]> wrapping for the TeX source so LaTeX
  // backslash escapes don't need XML-escaping. CDATA can't contain
  // ']]>'; escape it defensively.
  const safeTex = texSource.replace(/]]>/g, ']]]]><![CDATA[>');
  out += `${pad}  <tex-math><![CDATA[${safeTex}]]></tex-math>\n`;
  out += `${pad}</disp-formula>\n`;
  return out;
}

/**
 * Emit a JATS `<inline-formula>` for inline-math. Same TeX-source-in-
 * <tex-math> shape, but inline.
 */
function emitInlineFormulaJats(node) {
  const rawSource = typeof node.content === 'string' ? node.content.trim() : '';
  const safeTex = rawSource.replace(/]]>/g, ']]]]><![CDATA[>');
  return `<inline-formula><tex-math><![CDATA[${safeTex}]]></tex-math></inline-formula>`;
}

// ─── Theorem family emission (Phase 5 slice 5b) ───────────────────────────

const THEOREM_CONTENT_TYPES = {
  theorem: 'theorem', lemma: 'lemma', corollary: 'corollary',
  proposition: 'proposition', definition: 'definition',
  example: 'example', remark: 'remark', proof: 'proof',
};

const THEOREM_LABEL_PREFIXES = {
  theorem: 'Theorem', lemma: 'Lemma', corollary: 'Corollary',
  proposition: 'Proposition', definition: 'Definition',
  example: 'Example', remark: 'Remark', proof: 'Proof',
};

/**
 * Emit a JATS `<statement content-type="...">` for theorem-family
 * elements. Contains:
 *   - <label>Theorem 1.</label> (or "Theorem." with no number, for every kind)
 *   - <title>Pythagoras</title> (optional: the statement's name, its `<name>` child, as content; #850)
 *   - body content as <p>s
 */
function emitStatementJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const contentType = THEOREM_CONTENT_TYPES[node.tagname] ?? 'other';
  const labelPrefix = THEOREM_LABEL_PREFIXES[node.tagname] ?? node.tagname;
  const number = node.computedNumber ?? null;
  // The statement's name: its `<name>` child (`name=` is read as one), never a person's name (#850).
  const isName = (c) => isEnscribeTag(c, 'name');
  const nameChild = (Array.isArray(node.content) ? node.content : []).find(isName) ?? null;

  let out = `${pad}<statement content-type="${contentType}"${id}>\n`;
  // Label: "Theorem N." numbered, "Theorem." not, for every kind: a statement prints its word, with its
  // number when it has one (ruled 2026-12-17, #836), as the page's head does.
  if (number != null) {
    // chapter-prefixed in books (RQ-BOOK-M4), bare in articles.
    out += `${pad}  <label>${escapeXmlText(`${labelPrefix} ${formatScopedNumber(number, node._scope)}.`)}</label>\n`;
  } else {
    out += `${pad}  <label>${escapeXmlText(`${labelPrefix}.`)}</label>\n`;
  }
  if (nameChild) {
    out += `${pad}  <title>${emitInlines(Array.isArray(nameChild.content) ? nameChild.content : [])}</title>\n`;
  }
  // Body: a statement holds only paragraphs and statements directly (#591, BLOCKS_ADMITTED); its name is its head's.
  const body = (Array.isArray(node.content) ? node.content : []).filter((c) => !isName(c));
  out += emitBodyChildrenInto('statement', body, indent + 2);
  out += `${pad}</statement>\n`;
  return out;
}

// ─── Blockquote + aside (small additions) ─────────────────────────────────

function emitBlockquoteJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  let out = `${pad}<disp-quote${id}>\n`;
  out += emitBodyChildren(node.content, indent + 2);
  out += `${pad}</disp-quote>\n`;
  return out;
}

function emitAsideJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  // content-type comes from the `type` kwarg (round-trip with <aside type=X>);
  // default "aside". This is the <boxed-text content-type="…"> ↔ <aside type="…">
  // mapping (#31).
  const type = node.kwargs?.type ?? 'aside';
  // #31: <aside> is frameable — pull the lifted <title>/<caption> children.
  const { caption, title, body } = extractFrameableParts(node);
  const number = node.computedNumber ?? null;

  let out = `${pad}<boxed-text content-type="${escapeXmlAttr(type)}"${id}>\n`;
  // A numbered aside carries its "Box N" label (the box series); boxed-text
  // permits <label> before <caption>. Unnumbered asides omit it.
  if (number != null) {
    out += `${pad}  <label>${escapeXmlText(`Box ${formatScopedNumber(number, node._scope)}.`)}</label>\n`;
  }
  // Title → the boxed-text <caption><title>…</title></caption> slot.
  if (title) {
    out += `${pad}  <caption><title>${emitInlines(title)}</title></caption>\n`;
  }
  out += emitBodyChildren(body, indent + 2);
  // A bottom caption has no dedicated slot on <boxed-text>; per the #31
  // decision it defaults to a trailing <p> inside the box.
  if (caption) {
    out += `${pad}  <p>${emitInlines(caption)}</p>\n`;
  }
  out += `${pad}</boxed-text>\n`;
  return out;
}

/**
 * A minipage as its row says (jats.yaml, `minipage`): a `<boxed-text>`, its "Minipage N." label when numbered, its
 * title and caption in the box's `<caption>`, as a figure's are (a caption is the same from either element's attribute,
 * #515), and its body: the sealed document the render read (`minipageResolved`), or its words where none was read.
 */
function emitMinipageJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const { caption, title } = extractFrameableParts(node);
  const number = node.computedNumber ?? null;
  let out = `${pad}<boxed-text content-type="minipage"${id}>\n`;
  if (number != null) out += `${pad}  <label>${escapeXmlText(`Minipage ${formatScopedNumber(number, node._scope)}.`)}</label>\n`;
  if (caption || title) {
    out += `${pad}  <caption>\n`;
    if (title) out += `${pad}    <title>${emitInlines(title)}</title>\n`;
    if (caption) out += `${pad}    <p>${emitInlines(caption)}</p>\n`;
    out += `${pad}  </caption>\n`;
  }
  const resolved = Array.isArray(node.minipageResolved) ? node.minipageResolved : null;
  if (resolved) out += emitBodyChildren(resolved, indent + 2);
  else {
    const text = typeof node.content === 'string' ? node.content.trim() : extractText(node.content);
    if (text) out += `${pad}  <p>${escapeXmlText(text)}</p>\n`;
  }
  out += `${pad}</boxed-text>\n`;
  return out;
}

// ─── Footnote emission (Phase 5 slice 5c) ─────────────────────────────────

/**
 * Map the `__note-list` classes (set by `notePlacement`'s
 * `listClassFor`) to a JATS `<fn-group>` `content-type` attribute.
 * JATS doesn't have an enumerated content-type for "footnotes vs
 * endnotes" — it's a usage hint. We forward the class name as
 * content-type so consumers can distinguish.
 */
function fnGroupContentType(classes) {
  if (!Array.isArray(classes) || classes.length === 0) return null;
  // Single class — pass through. Mixed-class `notes` also passes
  // through unchanged.
  return classes[0];
}

/**
 * Emit a JATS `<fn-group>` for a `__note-list` internal node. The
 * note-placement plugin injects these into the appropriate region
 * (per-section for article foot-notes, per-book-part for book
 * chapter-end notes, residual to article-back / book-back). The
 * emitter just unwraps the list-items into `<fn>` elements.
 */
function emitFnGroupJats(node, indent) {
  const pad = ' '.repeat(indent);
  const contentType = fnGroupContentType(node.classes);
  const ct = contentType ? ` content-type="${contentType}"` : '';
  const items = Array.isArray(node.content) ? node.content : [];
  // #333: margin notes (kwargs.sidenote) emit inline as <boxed-text> at their
  // marker (a margin note is not a footnote), so they are skipped here. A note-list
  // of only margin notes yields no <fn-group>.
  const fnItems = items.filter(
    (item) => isEnscribeTag(item, '__note-list-item') && item.kwargs?.sidenote !== true,
  );
  if (fnItems.length === 0) return '';
  let out = `${pad}<fn-group${ct}>\n`;
  for (const item of fnItems) {
    out += emitFnJats(item, indent + 2);
  }
  out += `${pad}</fn-group>\n`;
  return out;
}

/**
 * Emit a single JATS `<fn>` from a `__note-list-item` internal
 * marker. The marker carries:
 *   - `id`           — the note's authored id (e.g. `note:foo` or auto
 *                      `note-3`)
 *   - `kwargs.number` — the display number assigned by the registry
 *   - `kwargs.refId`  — the back-reference id (`noteref-N`) that points
 *                       at the marker location
 *   - `content`       — the resolved note body (mdast)
 *
 * JATS shape: `<fn id="..."><label>N</label><p>body</p></fn>`. The
 * label carries the display number; the body uses `emitBodyChildren`
 * so multi-paragraph notes work and inline content (including
 * resolved refs/cites that ran before note-placement) renders
 * correctly.
 */
function emitFnJats(node, indent) {
  const pad = ' '.repeat(indent);
  const id = node.id ? ` id="${escapeXmlAttr(node.id)}"` : '';
  const number = node.kwargs?.number ?? null;
  let out = `${pad}<fn${id}>\n`;
  if (number != null) {
    out += `${pad}  <label>${escapeXmlText(String(number))}</label>\n`;
  }
  out += emitBodyChildrenInto('fn', node.content, indent + 2);
  out += `${pad}</fn>\n`;
  return out;
}

function emitSection(secNode, indent) {
  const pad = ' '.repeat(indent);
  // id and sec-type are emitted directly from the node, matching every other
  // block emitter (statement, fig, fn, blockquote, aside, book-part). The
  // section vocab declares both only for the html target, so mapAttributes('jats')
  // drops them; they are sourced here at the emit site. They are deliberately
  // NOT given a `jats` maps_to in the vocab: emitSection also calls
  // mapAttributes('jats'), so a vocab jats mapping plus this direct emit would
  // write the attribute twice — the double-emit landmine #77 is about.
  //   - id: #4 (doc41 IDREFS).
  //   - sec-type: #78 — the raw kwarg value passes through verbatim (JATS permits
  //     custom sec-type values, so it is not validated against the suggested list,
  //     and it is not the html `data-sec-type` form). Applies to all three section
  //     levels, which all flow through emitSection.
  const id = secNode.id ? ` id="${escapeXmlAttr(secNode.id)}"` : '';
  const secType = secNode.kwargs?.['sec-type']
    ? ` sec-type="${escapeXmlAttr(secNode.kwargs['sec-type'])}"`
    : '';
  const attrs = aggregateJatsAttrs(mapAttributes(
    secNode, VOCABULARY[secNode.tagname], 'jats', jatsEmit
  ));
  const content = Array.isArray(secNode.content) ? secNode.content : [];
  const titleTag = secNode.tagname === 'section' ? 'section-title'
                 : secNode.tagname === 'sub-section' ? 'sub-section-title'
                 : 'sub-sub-section-title';
  const titleNode = content.find(c => isEnscribeTag(c, titleTag));
  const rest = content.filter(c => !isEnscribeTag(c, titleTag));

  let out = `${pad}<sec${id}${secType}${attrs}>\n`;
  // #57: a numbered section carries a build-time dotted number on its title node
  // (the stamp's one home, #497 — the same node the book-part readers above use);
  // emit it as <label> before <title> (JATS <sec> content model: sec-meta?, label?,
  // title?, ...). Guarded by the stamp → unnumbered sections are byte-identical.
  if (titleNode && titleNode.computedSectionNumber != null) {
    out += `${pad}  <label>${escapeXmlText(String(titleNode.computedSectionNumber))}</label>\n`;
  }
  if (titleNode) {
    out += `${pad}  <title>${emitInlines(titleNode.content)}</title>\n`;
  }
  for (const child of rest) {
    out += emitBlock(child, indent + 2);
  }
  out += `${pad}</sec>\n`;
  return out;
}

// ─── Inline emission ──────────────────────────────────────────────────────

// Enscribe eHTML inline element → JATS inline element.
const INLINE_MAP = {
  'i': 'italic', 'em': 'italic',
  'b': 'bold',   'strong': 'bold',
  'u': 'underline',
  's': 'strike', 'del': 'strike',
  'sub': 'sub',
  'sup': 'sup',
  'inline-code': 'monospace',
  'code': 'monospace',
};

function emitInlines(children) {
  if (!children) return '';
  if (typeof children === 'string') return escapeXmlText(children);
  let out = '';
  for (const child of children) {
    if (child == null) continue;
    if (child.type === 'text') {
      out += escapeXmlText(child.value ?? '');
    } else if (isEnscribeTagNode(child)) {
      // Phase 5 slice 5b: inline-math gets its own JATS shape.
      if (child.tagname === 'inline-math') {
        out += emitInlineFormulaJats(child);
        continue;
      }
      // Phase 5 slice 5c: cross-references and citations.
      if (child.tagname === '__ref-marker') {
        out += emitXrefMarker(child);
        continue;
      }
      if (child.tagname === '__ref-error') {
        // Render the error inline; JATS has no canonical "broken ref"
        // construct so we emit the same ??ref: ...?? marker the HTML
        // side uses.
        const id = child.kwargs?.targetId ?? '(none)';
        out += `<italic specific-use="ref-error">??ref: ${escapeXmlText(id)}??</italic>`;
        continue;
      }
      if (child.tagname === '__cite-marker') {
        out += emitCiteMarker(child);
        continue;
      }
      if (child.tagname === '__cite-error') {
        const keys = child.kwargs?.keys ?? '(none)';
        out += `<italic specific-use="cite-error">??cite: ${escapeXmlText(keys)}??</italic>`;
        continue;
      }
      // Phase 5 slice 5c: inline footnote marker. JATS convention:
      // `<xref ref-type="fn" rid="...">N</xref>`. The `refId` (e.g.
      // `noteref-3`) is the id for back-reference targeting; the
      // `rid` points to the corresponding `<fn id="noteId">` in
      // `<fn-group>`.
      if (child.tagname === '__note-marker') {
        const noteId = child.kwargs?.noteId ?? '';
        const number = child.kwargs?.number ?? '';
        const refId  = child.kwargs?.refId  ?? '';
        // #333: a margin note (position=margin) is a JATS margin note, not a
        // footnote. Emit <boxed-text content-type="marginnote"> inline at the
        // marker, carrying the note body from its collected list-item (skipped in
        // the fn-group). The display number rides along as a <label> — numbering
        // is independent of position, so the element does not imply un/numbered.
        const marginItem = marginNotesById.get(noteId);
        if (marginItem) {
          const mid = noteId ? ` id="${escapeXmlAttr(noteId)}"` : '';
          const label = number !== '' ? `<label>${escapeXmlText(String(number))}</label>` : '';
          out += `<boxed-text${mid} content-type="marginnote">${label}${emitBodyChildren(marginItem.content, 0).trim()}</boxed-text>`;
          continue;
        }
        out += `<xref ref-type="fn" id="${escapeXmlAttr(refId)}" ` +
               `rid="${escapeXmlAttr(noteId)}">${escapeXmlText(String(number))}</xref>`;
        continue;
      }
      // <a> → JATS link. An external href maps to <ext-link>; an internal
      // #fragment maps to <xref> (per a.md's JATS mapping). The xlink
      // namespace is already declared on the JATS root (also used by <graphic>).
      if (child.tagname === 'a') {
        const href = child.kwargs?.href ?? '';
        const text = emitInlines(child.content);
        if (href.startsWith('#')) {
          out += `<xref rid="${escapeXmlAttr(href.slice(1))}">${text}</xref>`;
        } else {
          out += `<ext-link ext-link-type="uri" xlink:href="${escapeXmlAttr(href)}">${text}</ext-link>`;
        }
        continue;
      }
      const jatsTag = INLINE_MAP[child.tagname];
      if (jatsTag) {
        out += `<${jatsTag}>${emitInlines(child.content)}</${jatsTag}>`;
      } else {
        // Unknown inline — emit text content only.
        out += emitInlines(child.content);
      }
    } else if (child.type === 'paragraph') {
      // Paragraph inside an inline context (e.g. inside <article-title>'s
      // pipe content). Unwrap.
      out += emitInlines(child.children);
    } else if (Array.isArray(child.children)) {
      out += emitInlines(child.children);
    }
  }
  return out;
}

// ─── Bibliography emission (Phase 5 slice 5d) ─────────────────────────────

/**
 * Map a CSL-JSON entry `type` to the JATS `publication-type`
 * attribute value on `<element-citation>`. Both vocabularies agree
 * on most types, with a few renames (paper-conference → confproc;
 * thesis variants → thesis; webpage → webpage).
 *
 * Unknown types fall back to `'other'` (JATS allows arbitrary
 * publication-type values; using 'other' for unmapped CSL types
 * keeps the attribute present without claiming a specific kind).
 */
const CSL_TYPE_TO_JATS_PUB_TYPE = {
  'article-journal':   'journal',
  'article-magazine':  'magazine',
  'article-newspaper': 'newspaper',
  'article':           'journal',
  'book':              'book',
  'chapter':           'book',
  'paper-conference':  'confproc',
  'thesis':            'thesis',
  'report':            'report',
  'webpage':           'webpage',
  'manuscript':        'preprint',
  'patent':            'patent',
  'software':          'software',
  'dataset':           'data',
};

/**
 * Emit a JATS `<ref-list>` for the `__bibliography` internal node
 * built by `enscribe/interpreter`'s `bibliography.js`. Iterates the
 * structured CSL-JSON entries (`kwargs.cslEntries`, threaded through
 * by slice 5d's bibliography.js change) in document-citation order
 * and emits one `<ref id="ref-KEY"><element-citation>...</element-
 * citation></ref>` per entry.
 *
 * The `<ref>` ids match the `rid="ref-KEY"` cite cross-references
 * produced by `emitCiteMarker` in slice 5c — so JATS readers can
 * follow inline citations to the bibliography.
 *
 * If no CSL entries are present (legacy code path, or no library
 * loaded), emit an empty `<ref-list>`. The HTML-side `bibBodyHtml`
 * isn't passed through because JATS expects structured fields, not
 * HTML-formatted strings.
 */
function emitRefListJats(node, indent) {
  const pad = ' '.repeat(indent);
  const entries = Array.isArray(node.kwargs?.cslEntries) ? node.kwargs.cslEntries : [];
  let out = `${pad}<ref-list>\n`;
  out += `${pad}  <title>References</title>\n`;
  for (const entry of entries) {
    out += emitRefJats(entry, indent + 2);
  }
  out += `${pad}</ref-list>\n`;
  return out;
}

/**
 * Emit a single JATS `<ref>` containing an `<element-citation>` for
 * one CSL-JSON entry. The id matches the `ref-KEY` convention used
 * by the cite-xref emission in slice 5c.
 *
 * Field mapping per Q2 of the slice 5d investigation:
 *   id        → <ref id="ref-{id}">
 *   type      → publication-type attribute (via CSL_TYPE_TO_JATS_PUB_TYPE)
 *   author    → <person-group person-group-type="author"> with <name>s
 *   editor    → <person-group person-group-type="editor"> with <name>s
 *   title     → <article-title> (journal/conference/chapter) or
 *               <source> (book — title IS the source)
 *   container-title → <source> (journal/proceedings name; for books
 *               with a container-title, it's the series name — also
 *               <source>)
 *   issued    → <year>YYYY</year>[<month>MM</month>[<day>DD</day>]]
 *   volume    → <volume>
 *   issue     → <issue>
 *   page      → "1-10" splits to <fpage>1</fpage><lpage>10</lpage>;
 *               single-page "5" emits <fpage>5</fpage> only
 *   DOI       → <pub-id pub-id-type="doi">
 *   publisher → <publisher-name> (inside <publisher>)
 *   publisher-place → <publisher-loc> (inside <publisher>)
 *   URL       → <ext-link ext-link-type="uri" xlink:href="...">URL</ext-link>
 */
function emitRefJats(entry, indent) {
  const pad = ' '.repeat(indent);
  const id = entry.id ?? entry['citation-key'] ?? null;
  const pubType = CSL_TYPE_TO_JATS_PUB_TYPE[entry.type] ?? 'other';

  let out = `${pad}<ref id="ref-${escapeXmlAttr(String(id ?? ''))}">\n`;
  out += `${pad}  <element-citation publication-type="${pubType}">\n`;

  // Person groups: authors first, then editors (JATS convention).
  if (Array.isArray(entry.author) && entry.author.length > 0) {
    out += emitPersonGroupJats(entry.author, 'author', indent + 4);
  }
  if (Array.isArray(entry.editor) && entry.editor.length > 0) {
    out += emitPersonGroupJats(entry.editor, 'editor', indent + 4);
  }

  // Title element depends on type:
  //   - For book (no container-title) → title IS the source.
  //   - For chapter (with container-title) → <chapter-title> + container as <source>.
  //   - For everything else → <article-title>.
  if (entry.title) {
    if (entry.type === 'book' && !entry['container-title']) {
      out += `${pad}    <source>${escapeXmlText(String(entry.title))}</source>\n`;
    } else if (entry.type === 'chapter') {
      out += `${pad}    <chapter-title>${escapeXmlText(String(entry.title))}</chapter-title>\n`;
    } else {
      out += `${pad}    <article-title>${escapeXmlText(String(entry.title))}</article-title>\n`;
    }
  }

  // <source> from container-title (skip if already emitted as <source> above).
  if (entry['container-title'] && !(entry.type === 'book' && !entry['container-title'])) {
    out += `${pad}    <source>${escapeXmlText(String(entry['container-title']))}</source>\n`;
  }

  // Date — from issued.date-parts[0]; emit only the parts present.
  const dateParts = entry.issued?.['date-parts']?.[0];
  if (Array.isArray(dateParts) && dateParts.length > 0) {
    const [year, month, day] = dateParts;
    if (year != null)  out += `${pad}    <year>${escapeXmlText(String(year))}</year>\n`;
    if (month != null) out += `${pad}    <month>${escapeXmlText(String(month).padStart(2, '0'))}</month>\n`;
    if (day != null)   out += `${pad}    <day>${escapeXmlText(String(day).padStart(2, '0'))}</day>\n`;
  }

  // Volume / issue.
  if (entry.volume != null) out += `${pad}    <volume>${escapeXmlText(String(entry.volume))}</volume>\n`;
  if (entry.issue  != null) out += `${pad}    <issue>${escapeXmlText(String(entry.issue))}</issue>\n`;

  // Pages — split "first-last" into <fpage>/<lpage>; single page → <fpage> only.
  if (entry.page != null) {
    const pageStr = String(entry.page);
    // Citation-js normalizes "45--67" to "45-67"; split on first hyphen
    // (or en-dash if present).
    const m = pageStr.match(/^(\S+?)\s*[-–]\s*(\S+)$/);
    if (m) {
      out += `${pad}    <fpage>${escapeXmlText(m[1])}</fpage>\n`;
      out += `${pad}    <lpage>${escapeXmlText(m[2])}</lpage>\n`;
    } else {
      out += `${pad}    <fpage>${escapeXmlText(pageStr)}</fpage>\n`;
    }
  }

  // Publisher group — name + location. JATS allows them as siblings
  // (no wrapper required); the element-citation content model accepts
  // either order.
  if (entry.publisher != null) {
    out += `${pad}    <publisher-name>${escapeXmlText(String(entry.publisher))}</publisher-name>\n`;
  }
  if (entry['publisher-place'] != null) {
    out += `${pad}    <publisher-loc>${escapeXmlText(String(entry['publisher-place']))}</publisher-loc>\n`;
  }

  // DOI.
  if (entry.DOI != null) {
    out += `${pad}    <pub-id pub-id-type="doi">${escapeXmlText(String(entry.DOI))}</pub-id>\n`;
  }

  // URL (when no DOI; if both present, DOI is the canonical id and URL is supplementary).
  if (entry.URL != null) {
    const u = escapeXmlAttr(String(entry.URL));
    out += `${pad}    <ext-link ext-link-type="uri" xlink:href="${u}">${escapeXmlText(String(entry.URL))}</ext-link>\n`;
  }

  out += `${pad}  </element-citation>\n`;
  out += `${pad}</ref>\n`;
  return out;
}

/**
 * Emit a JATS `<person-group>` containing one `<name>` per CSL-JSON
 * person object (`{family, given}` shape). Falls back to
 * `<string-name>` for entries that have neither family nor given
 * (e.g. CSL's `literal` form for organization names like "World
 * Health Organization").
 */
function emitPersonGroupJats(persons, groupType, indent) {
  const pad = ' '.repeat(indent);
  let out = `${pad}<person-group person-group-type="${groupType}">\n`;
  for (const p of persons) {
    if (p == null) continue;
    if (typeof p === 'string') {
      out += `${pad}  <string-name>${escapeXmlText(p)}</string-name>\n`;
      continue;
    }
    if (p.literal) {
      out += `${pad}  <string-name>${escapeXmlText(String(p.literal))}</string-name>\n`;
      continue;
    }
    const family = p.family != null ? String(p.family) : null;
    const given  = p.given  != null ? String(p.given)  : null;
    if (family || given) {
      out += `${pad}  <name>\n`;
      if (family) out += `${pad}    <surname>${escapeXmlText(family)}</surname>\n`;
      if (given)  out += `${pad}    <given-names>${escapeXmlText(given)}</given-names>\n`;
      out += `${pad}  </name>\n`;
    }
  }
  out += `${pad}</person-group>\n`;
  return out;
}

// ─── Cross-reference + citation emission (Phase 5 slice 5c) ───────────────

/**
 * Map a colon-id prefix (the `eqn` of `eqn:newton`) to the JATS
 * `<xref>` `ref-type` attribute value. This is the JATS-side
 * counterpart of `enscribe/interpreter`'s prefix→display-word
 * dictionary in `ref-resolution.js`.
 *
 * Per JATS Archiving 1.3 enumerated ref-type values used in this
 * project's vocabulary:
 *   - `fig`           — figure-family (fig/svg/frame/mermaid/abc)
 *   - `table`         — table-family (table/csv/tsv)
 *   - `disp-formula`  — display equations
 *   - `sec`           — sections
 *   - `statement`     — theorem family (theorem/lemma/corollary/proposition/
 *                       definition/example/remark/proof)
 *   - `fn`            — footnotes
 *   - `bibr`          — bibliographic references (set directly by
 *                       emitCiteMarker, not via this table)
 *
 * Unknown prefixes fall through to `null`; emitXrefMarker then omits
 * the `ref-type` attribute (JATS allows that — the `rid` alone is
 * enough for consumers to follow the link).
 */
const REF_TYPE_BY_PREFIX = {
  eqn:  'disp-formula',
  fig:  'fig',
  tab:  'table',
  sec:  'sec',
  note: 'fn',
  code: 'fig',           // code-block frameables (PG-6) render as figures in JATS
  thm:  'statement', lem:  'statement', cor:  'statement',
  prop: 'statement', def:  'statement', ex:   'statement',
};

/**
 * Emit a JATS `<xref>` for a resolved `__ref-marker`. The marker
 * carries pre-computed display text (chapter-prefixed for chapter-
 * scope counters per ref-resolution.js's `computeRefText`); we use
 * that as the xref content. `ref-type` is inferred from the target
 * id's colon-prefix (see REF_TYPE_BY_PREFIX) — cleaner than a
 * registry round-trip at emit time, and matches the
 * vocab-declaration of which prefixes mean which kinds.
 */
function emitXrefMarker(node) {
  const targetId = node.kwargs?.targetId ?? '';
  const text = node.kwargs?.text ?? targetId;
  const parsed = parseColonId(targetId);
  const refType = parsed ? REF_TYPE_BY_PREFIX[parsed.prefix] ?? null : null;
  const rt = refType ? ` ref-type="${refType}"` : '';
  return `<xref${rt} rid="${escapeXmlAttr(targetId)}">${escapeXmlText(text)}</xref>`;
}

/**
 * Emit JATS `<xref ref-type="bibr">` markers for a resolved
 * `__cite-marker`. The marker carries `kwargs.keys` (comma-separated
 * bibtex keys) and `kwargs.html` (the pre-formatted citation HTML
 * from citation-js).
 *
 * JATS convention: one `<xref>` per cited key, each pointing to
 * `rid="ref-KEY"` (matching the id injected into the bibliography by
 * `bibliography.js`'s `formatBibliography`). The xref content is the
 * raw key — JATS consumers typically re-render against the
 * bibliography element rather than relying on the inline text. The
 * pre-rendered citation-js HTML doesn't fit JATS's structured
 * convention (it's HTML-flavored), so we don't pass it through.
 *
 * Keys are joined with "; " between xrefs — the most common JATS
 * convention for multi-cite groupings (matches e.g. "[<xref/>;
 * <xref/>]" patterns in published JATS articles).
 */
function emitCiteMarker(node) {
  const keysStr = node.kwargs?.keys ?? '';
  const keys = keysStr.split(',').map(k => k.trim()).filter(Boolean);
  if (keys.length === 0) return '';
  const xrefs = keys.map(k =>
    `<xref ref-type="bibr" rid="ref-${escapeXmlAttr(k)}">${escapeXmlText(k)}</xref>`,
  );
  return xrefs.join('; ');
}

// ─── Helpers ──────────────────────────────────────────────────────────────

function isEnscribeTagNode(node) {
  return node != null && node.type === 'enscribeTag';
}

function isEnscribeTag(node, tagname) {
  return isEnscribeTagNode(node) && node.tagname === tagname;
}

function findTagInChildren(children, tagname) {
  for (const c of children ?? []) {
    if (isEnscribeTag(c, tagname)) return c;
  }
  return null;
}

function findInArticleContent(articleNode, tagname) {
  return findTagInChildren(articleNode.content, tagname);
}

function findInContent(parentNode, tagname) {
  return findTagInChildren(parentNode.content, tagname);
}

function extractText(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  let text = '';
  for (const child of content) {
    if (child == null) continue;
    if (child.type === 'text') text += child.value ?? '';
    else if (Array.isArray(child.children)) text += extractText(child.children);
    else if (Array.isArray(child.content))  text += extractText(child.content);
  }
  return text;
}
