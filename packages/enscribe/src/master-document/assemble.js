// Master-document assembler (#190; design of record: notes/specs/master-document.md).
//
// Parse a master document, resolve its `src` child references — `<section src>`
// (article) and any book-part src entry `<chapter src>` / `<preface src>` /
// `<appendix src>` / … (book) — by loading + parsing each child file, and stitch
// the children into the structure in document order, producing ONE flat mdast tree
// the existing interpreter pipeline structures and renders.
//
// Document-class-agnostic: the assembler imposes NO wrapper. It passes the
// master's `<meta>` through and emits a flat list of markers + child bodies; the
// pipeline's enscribeDocTypeResolve reads `<meta type>` and the structuring plugins
// build the wrapper (`<article>` for an article, `<book>` + front/body/back for a
// book). So a `<meta type="book">` master assembles into the SAME tree a single-file
// book produces — verified tree/HTML/BITS byte-identical (Slice B Phase-0, #190).
//
// Cross-file numbering + cross-references need NO assembler change: because the
// assembler emits ONE tree, the existing tree-based numbering and xref-resolution
// plugins — run by the pipeline over the assembled tree — number figures/sections
// (per-chapter in a book) and resolve <xref> to targets wherever they live (an
// unresolved cross-reference renders a visible marker).
//
// Cross-file citation registry merge IS done here (#190): a child's <data><library>
// survives assembly (hoisted, not stripped) and its src is rewritten master-relative,
// so every library — the master's and any per-chapter ones — joins the ONE project-wide
// registry buildCitationIndex builds over the assembled tree (master-document.md §Citations).
//
// Deferred to later slices (NOT done here): the placement markers (<toc> / <endnotes> /
// <bibliography>); the separate-pages per-chapter bibliography slicing; the website page
// model; remote-URL <library src> (needs the async render path). Those are the spec's
// "decide during the build" judgment slices — see #190.

import { isEnscribeTag } from '../core/tag.js';
import { composeRel, dirOf } from '../core/paths.js';
import { QUOTED_VALUE } from '../core/quoted-value.js';
import { placesSpliced } from '../core/content-places.js';
import { BOOK_PART_SHORTHANDS } from '../interpreter/plugins/normalize-to-canonical.js';
import { BACK_MATTER_TAGS } from '../interpreter/lib/back-matter.js';
import { SECTION_TAGNAMES } from '../interpreter/lib/section-kinds.js';

// The tagnames that, carrying a `src`, name a file (master-document.md §Structure entries): exactly the
// structural elements — the sections at every depth (SECTION_TAGNAMES, the vocab's `sections`
// category) and every book part, in its short spelling (BOOK_PART_SHORTHANDS, the gate's own authority
// for "what expands to a book-part") and in its full one (`book-part`, what each shorthand expands to).
// Built from those two lists, so a section depth or a book-part shorthand added once moves the
// assembler with it (#620: a sub-section and a full-spelling book part used to lose their file).
export const MASTER_SRC_TAGS = new Set([...SECTION_TAGNAMES, ...BOOK_PART_SHORTHANDS, 'book-part']);

/**
 * True iff `node` is a master structure entry that pulls its content from a child
 * file — a MASTER_SRC_TAGS tag carrying a `src`. The single recognition rule the
 * assembler, the browser live-loader, and the fixture/parity discovery all share.
 */
export function isMasterSrcEntry(node) {
  return isEnscribeTag(node) && MASTER_SRC_TAGS.has(node.tagname) && node.kwargs?.src != null;
}

/**
 * The tag assembly reads as an include (#424): it puts the named file's text in its place, before the vocabulary is
 * asked, so the vocabulary has no entry for it (#873). Named here once; whatever asks which tags are known asks this.
 */
export const INCLUDE_TAGNAME = 'include';

/**
 * True iff `node` is an `<include src=…>` — the transclusion primitive (#424;
 * master-document.md §Transclusion point 3): a block-level splice of the named
 * file's content at the call site, opening nothing and closing nothing. The
 * structural `src=` forms are sugar over it.
 */
export function isIncludeEntry(node) {
  return isEnscribeTag(node, INCLUDE_TAGNAME) && node.kwargs?.src != null;
}

function isSourceEntry(node) {
  return isMasterSrcEntry(node) || isIncludeEntry(node);
}

/**
 * The assembly gate (#426): does this PARSED document carry an actual src-bearing entry —
 * a structural `<section/chapter/… src>` or an `<include src>` — at the level the assembler
 * resolves them (the root)? This is the ONE detection authority, and it is deliberately
 * STRUCTURAL, never textual: a src-form inside a code fence, an inline-code span, or any
 * verbatim context parses as literal text, never as an enscribeTag, so documentation
 * examples can NEVER trigger assembly — by construction, not by pattern-dodging.
 *
 * (Replaces the raw-source HAS_MASTER_SRC regex, which matched src-forms inside the Design
 * page's own fenced teaching examples and routed the whole page through assembly — the #424
 * regression: a path-less re-render, example tags gone live, spurious library-error boxes on
 * the deployed page. The regex is REMOVED, not refined: a smarter pattern would still be
 * text-reading, and the next author documenting any src form would re-trip it. Spec:
 * master-document.md §Transclusion — assembly triggers on parsed structure; verbatim content
 * never triggers it. Detection matches the assembler's own walk exactly: the same two
 * predicates over the same root-level children.)
 *
 * Cost note (measured, 2026-07-13): a parse is ~50% of a full render on real docs pages
 * (Design: 33ms of 60ms), so callers do NOT parse an extra time for detection — every call
 * site parses once and REUSES the tree (runSync on the no-src path; a memoized `parse` into
 * assembleMasterDocument on the src path).
 */
export function hasMasterSrcEntries(tree) {
  return (tree?.children ?? []).some(isSourceEntry);
}

// The one spelling of a path (master-document.md §Path resolution, "One spelling"): composed in
// core/paths.js, re-exported here for the package's existing public export.
export { composeRel };

/**
 * The files a master pulls in are exactly the files assembly reads for it (#633; master-document.md
 * §"The files assembly reads"). Assemble `source` with `readFile` — which reads a file by its one name,
 * master-relative, and may throw — and return, with the assembled tree, the names assembly asked
 * for: `read`, every one, each once, in the order asked; `named`, those the master names itself — its
 * structural entries first, then its includes — the book editor's files, which it matches to its
 * chapters by position. A name is recorded before its read, so a file that cannot be read is listed
 * too; a file that would close a cycle is not read, so it is not listed.
 * No caller parses a file only to find the files it names.
 *
 * @param {object} opts
 * @param {string} opts.source - the master's source.
 * @param {(name: string) => string} opts.readFile - read a file by its one name.
 * @param {(source: string) => object} opts.parse
 * @param {(msg: string) => void} [opts.warn]
 * @param {string} [opts.selfSrc] - the master's own name (heads the include chain, #630).
 * @returns {{ tree: object, read: string[], named: string[] }}
 */
export function assembleRecordingReads({ source, readFile, parse, warn, selfSrc = '' }) {
  const read = [];
  const ownStructural = [];
  const ownIncluded = [];
  const tree = assembleMasterDocument({
    source, readFile, parse, warn, selfSrc,
    resolve: (name) => name,
    onRead: (name, includedBy, structural) => {
      if (!read.includes(name)) read.push(name);
      if (includedBy === '') (structural ? ownStructural : ownIncluded).push(name);
    },
  });
  return { tree, read, named: [...new Set([...ownStructural, ...ownIncluded])] };
}

// Placement markers the spec defines but no slice assembles yet.
// #190: <bibliography> is no longer deferred — a master top-level <bibliography> survives
// assembly and routes to back-matter (the book-level bib), and a child's <bibliography> is
// kept in its chapter (split_bib). <toc>/<endnotes> placement remains deferred.
const DEFERRED_MARKERS = new Set(['toc', 'endnotes', 'endnote-list']);
// A child's <meta>/<config> are document-wide apparatus only the MASTER may declare
// (the master's <meta type> picks the document class; its <config> is the doc config),
// so they are stripped from a child. A child's <data> is NOT stripped — it is HOISTED
// so its <library> sources join the project-wide citation registry (#190).
const CHILD_STRIP_APPARATUS = new Set(['meta', 'config']);

// Src-bearing apparatus inside a <data> block, for the master-relative rewrite (below).
// Anchored to the opening tag and stopping at the first `|`, so a `src=` inside an inline
// `<library bibtex | …>` body (e.g. a bibtex `url={…src=…}`) is never matched.
const DATA_SRC_RE = new RegExp(String.raw`(<(?:library|fig|figure|table|csv|tsv|dataset)\b[^>|]*?\bsrc\s*=\s*)(${QUOTED_VALUE}|[^\s/>|]+)`, 'gi');

/**
 * Assemble a master document into a single flat mdast tree (the document-class
 * wrapper is imposed downstream by the structuring plugins, not here).
 *
 * @param {object}   opts
 * @param {string}   opts.source    - the master document's .emd source
 * @param {(path: string) => string} opts.readFile - read a child file's source by resolved path
 * @param {(rel: string) => string}  opts.resolve  - resolve a child `src` (relative to the master file) to a path for readFile
 * @param {(source: string) => object} opts.parse  - parse .emd source -> mdast root (the same parser the renderer uses)
 * @param {(msg: string) => void}    [opts.warn]   - diagnostic sink (always-renders: notes, never silent loss)
 * @param {(name: string, includedBy: string, structural: boolean) => void} [opts.onRead] - told, before
 *   each read, the file's one name, the one name of the file that names it ('' for the master's own
 *   entries), and whether the entry is structural (not an `<include>`) — the recording reader of #633
 *   (assembleRecordingReads); a file that would close a cycle is not read
 * @returns {{ type: 'root', children: object[] }} a flat tree ready for the interpreter pipeline
 */
export function assembleMasterDocument({ source, readFile, resolve, parse, warn = () => {}, selfSrc = '', onRead = null }) {
  const master = parse(source);
  const ctx = { readFile, resolve, parse, warn, onRead };
  // #424: the include chain is seeded with the master's OWN (master-relative) name when the
  // caller knows it, so a chain that leads back to the master (a → b → a where a is the
  // master) flags at the FIRST re-entry. Without it the cycle still terminates — the repeat
  // is caught one traversal later, when a non-master file re-enters the chain — but the
  // marker then names the sub-cycle rather than the full chain. Callers that know their
  // own file name should pass it.
  // #630: the master's own name in the one spelling, like every name in the chain.
  const rootChain = selfSrc ? [composeRel('', selfSrc)] : [];
  const out = [];

  for (const node of master.children ?? []) {
    if (isSourceEntry(node)) {
      out.push(...spliceSource(node, '', rootChain, ctx));
      continue;
    }

    // A deferred placement marker (#413 S3; its assembly is #190): the assembler does not yet assemble a master-scope
    // <toc>/<endnotes>/<endnote-list>. Always-renders — instead of silently dropping it, leave a
    // visible PLACEHOLDER where it stood (BOTH channels: the warn() below → the stream, and the
    // placeholder → the document), so the author sees the construct was recognized but not built here.
    if (isEnscribeTag(node) && DEFERRED_MARKERS.has(node.tagname)) {
      warn(`master: <${node.tagname}> placement marker is deferred to a later slice; not assembled`);
      out.push(placementPlaceholderNode(`<${node.tagname}> placement in a multi-file (master) build is deferred — not assembled here`));
      continue;
    }

    // Everything else — the <meta> (its `type` selects the document class
    // downstream), inline `<section | Title>` markers and their following inline
    // body, <data>, <config> — passes through in document order.
    out.push(node);
  }

  return { type: 'root', children: out };
}

/**
 * Load a file and prepare its top-level body for splicing (#190 structural children,
 * #424 includes — one loader, so the sugar and the primitive cannot diverge):
 * strip the file's own <meta>/<config> (document-wide apparatus only the master
 * declares), hoist + rebase its <data>, resolve its own source entries
 * recursively (paths composed file-relative — §Path resolution), and stamp every
 * body node with the file's directory for the #408 src-rebase pass.
 *
 * @param {string}   src   - the file's master-relative path
 * @param {string[]} chain - the include chain that led here (for cycle detection)
 * @param {object}   ctx   - { readFile, resolve, parse, warn }
 * @returns {{ body: object[], metaTitle: string }}
 */
function loadFileBody(src, chain, ctx) {
  const tree = ctx.parse(ctx.readFile(ctx.resolve(src)));
  const kids = tree.children ?? [];
  const meta = kids.find((c) => isEnscribeTag(c, 'meta'));
  const metaTitle = meta?.kwargs?.title ?? '';
  const srcDir = dirOf(src);

  const body = [];
  for (const c of kids) {
    // #460: a child's own <config strict-mode> cannot override the master's DOCUMENT-WIDE setting.
    // Doctrine, not silent strip: a visible flag where the declaration stood + a paired warn on the
    // CLI/console, so both channels say the master governs. Only strict-mode is flagged; other config
    // keys are document-wide apparatus stripped as before. The <config> is still stripped below (it
    // does not set the register — the register was applied at assembly, in render-document.js).
    if (isEnscribeTag(c, 'config') && c.kwargs && c.kwargs['strict-mode'] != null) {
      const childMode = String(c.kwargs['strict-mode']);
      ctx.warn(`strict-mode is document-wide: child "${src}" declares strict-mode="${childMode}", which is ignored — the master's <config strict-mode> governs (a child cannot override)`);
      body.push(strictChildOverrideNode(src, childMode));
      continue;
    }
    if (isEnscribeTag(c) && CHILD_STRIP_APPARATUS.has(c.tagname)) continue;
    if (isSourceEntry(c)) {
      body.push(...spliceSource(c, src, chain, ctx));
      continue;
    }
    let node = c;
    if (isEnscribeTag(c, 'data')) node = rebaseChildData(c, src);
    else if (isEnscribeTag(c, 'bibliography')) {
      // #190 split_bib, #620 (Ariel's ruling (a)): a <bibliography> in any file the master names — by
      // any route, at any depth — stands where that file is spliced, so inside a chapter it is that
      // chapter's list (master-document.md §Citations). Mark it so book-structuring keeps it in place,
      // INSIDE the book-part — a flat sibling is otherwise routed to back-matter (a BACK_MATTER_TAGS
      // boundary). Only the master's own text holds the book-level marker (#628).
      node = { ...c, kwargs: { ...c.kwargs, 'chapter-scoped': true } };
    }
    // #408: stamp body nodes with the file's directory so the src-rebase pass
    // (interpreter/plugins/src-rebase.js) resolves body-level relative srcs
    // file-relative — the universal including-file rule. `src` is already
    // master-relative here (composed up the chain), so the stamp is too. A node
    // spliced from a DEEPER include already carries its own (deeper) stamp — keep it.
    if (srcDir && node._srcDir === undefined) node = { ...node, _srcDir: srcDir };
    if (isBookPartEntry(node)) node = { ...node, _srcFile: src };
    body.push(node);
  }
  return { body, metaTitle };
}

// A chapter, or another part of a book, says which file it is written in (`_srcFile`, the file's one name): an
// editor shows a chapter that file (#718). One written in the master has none.
const isBookPartEntry = (node) => isEnscribeTag(node) && (BOOK_PART_SHORTHANDS.has(node.tagname) || node.tagname === 'book-part');

// A source entry: an `<include>` is a splice of its file; a structural entry is its element's marker
// followed by the same splice (`<section src=f | T>` is `<section | T>` + `<include src=f>`). Both
// kinds occur in any loaded file and share one ancestor chain. Only the splice can fail: on a cycle or
// an unreadable file it becomes the flagged box, and a structural entry's element still opens with
// its title and number (master-document.md §Recursion and cycles).
function spliceSource(node, baseSrc, chain, ctx) {
  const composed = composeRel(baseSrc, node.kwargs.src);
  const structural = isMasterSrcEntry(node);

  let body;
  let metaTitle = '';
  // Cycle detection (§Recursion and cycles): the chain of including files is
  // tracked; re-entering a file already being spliced is the one prohibited
  // topology. The offending splice renders a visible marker naming the cycle,
  // is skipped, and assembly continues. (The same file included at two
  // DIFFERENT sites is not a cycle — the chain only holds ancestors.)
  if (chain.includes(composed)) {
    const cycle = [...chain.slice(chain.indexOf(composed)), composed];
    const display = cycle.join(' → ');
    ctx.warn(`include: cycle detected — the splice is skipped: ${display}`);
    body = [includeErrorNode(node.kwargs.src, `include cycle: ${display}`)];
  } else {
    if (ctx.onRead) ctx.onRead(composed, baseSrc, structural);
    try {
      ({ body, metaTitle } = loadFileBody(composed, [...chain, composed], ctx));
    } catch (err) {
      // One wording for both kinds of entry, the same on the page and in the message (#620): the tag
      // and path as the author wrote them, the path they resolved to inside the document when that
      // differs, then the reason — never a path from the author's computer (#574). A structural
      // entry's marker (its number and title, #413 S1) is still emitted below.
      const written = node.kwargs.src;
      const resolved = composed !== written ? ` (resolved "${composed}")` : '';
      const sentence = `could not load <${node.tagname} src=${asWritten(written)}>${resolved}: ${readFailureReason(err)}`;
      ctx.warn(`include: ${sentence}`);
      body = [structural ? masterSrcErrorNode(written, sentence) : includeErrorNode(written, sentence)];
    }
  }
  if (!structural) return body;

  // #506: trim ASCII spacing only, never a no-break or ideographic space in a pipe title.
  const pipeTitle = typeof node.content === 'string' ? node.content.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, '') : '';
  // Title precedence (spec): inline pipe override > the file's own title > "Title Missing".
  const title = pipeTitle || metaTitle || 'Title Missing';
  const marker = { ...node, kwargs: stripSrc(node.kwargs), content: title };
  return [isBookPartEntry(node) ? { ...marker, _srcFile: composed } : marker, ...body];
}

// A `src` value spelled as an author writes it in a tag: bare when it can be (`src=ch/one.emd`), quoted
// only when it must be (a space, a `>` or a `|` would end a bare value).
function asWritten(src) {
  if (src !== '' && !/[\s"'>|]/.test(src)) return src;
  return src.includes('"') ? `'${src}'` : `"${src}"`;
}

// The reason a file could not be read, in words that hold no path from the author's computer. A Node
// file-system error names the absolute path it tried (`ENOENT: no such file or directory, open
// '/home/…'`), so its plain description is kept and the path is not (#574; master-document.md
// §Recursion and cycles, "A file that cannot be read"). Other readers' reasons — the browser's
// `HTTP 404 Not Found`, an editor's in-memory map — carry no such path.
function readFailureReason(err) {
  const message = String(err?.message ?? err);
  if (typeof err?.path === 'string' && err.path !== '') {
    const plain = /^[A-Z][A-Z0-9_]*: ([^,]+)/.exec(message);
    return plain ? plain[1] : message.split(err.path).join('…');
  }
  return message;
}

// A visible `__include-error` marker node (rendered by includeErrorHandler as a
// role=alert block, the asset/library error family's shape). Emitted from the
// assembler straight into the pre-pipeline tree — the interpreter dispatches
// internal-marker tagnames wherever they appear.
function includeErrorNode(src, message) {
  return { type: 'enscribeTag', tagname: '__include-error', kwargs: { src: src ?? '', message }, content: null };
}

// #413 S1: a visible `__master-src-error` marker for a structural child (`<chapter/section/…
// src>`) whose file could not be loaded. Its own tagname (not __include-error) because it is a
// distinct authoring case — a missing STRUCTURAL child, not a failed inline <include> splice — so a
// maintainer grepping the class learns which construct failed; it renders in the SAME role=alert
// family (masterSrcErrorHandler → the name-agnostic family CSS at default.css:469, no new CSS).
// The chapter/section marker itself is still emitted below (keeping its number + title), so this is
// the flagged PLACEHOLDER body in an otherwise-numbered chapter — the always-renders doctrine.
function masterSrcErrorNode(src, message) {
  return { type: 'enscribeTag', tagname: '__master-src-error', kwargs: { src: src ?? '', message }, content: null };
}

// #413 S3: a visible placeholder for a placement marker the assembler recognizes but does not build in
// a multi-file master (a master-scope <toc>/<endnotes>). Rendered by placementPlaceholderHandler in the
// error family's diagnostic-box voice — so the deferred construct leaves a visible trace, never a
// silent drop. Paired with the assembler's warn() so both channels fire.
function placementPlaceholderNode(message) {
  return { type: 'enscribeTag', tagname: '__placement-placeholder', kwargs: { message }, content: null };
}

// #460: strict-mode is DOCUMENT-WIDE — only the master's <config strict-mode> governs. A child that
// declares its own strict-mode gets the doctrine treatment, never a silent strip: a visible flag node
// (rendered by strictChildOverrideHandler in the error family's voice — no new CSS) left where the
// declaration stood, paired with the assembler's warn() so both the page and the CLI/console say the
// same thing. The master's setting still governs; the child's declaration has no effect on the register.
function strictChildOverrideNode(src, mode) {
  const message = `child "${src}" declares strict-mode="${mode}", but strict-mode is document-wide — the master's <config strict-mode> governs (a child cannot override)`;
  return { type: 'enscribeTag', tagname: '__strict-child-override', kwargs: { src: src ?? '', mode: mode ?? '', message }, content: null };
}

function stripSrc(kwargs) {
  if (!kwargs) return {};
  const { src, ...rest } = kwargs;
  return rest;
}

// A hoisted child <data>'s `src`s are authored relative to the child; rewrite them
// master-relative (#190), in the one spelling (composeRel — the same composition every named
// file gets). At parse stage <data> content is a raw string (the recursive
// parser structures it later), so the rewrite is a string transform over the src
// ATTRIBUTES of src-bearing apparatus only (DATA_SRC_RE's pipe guard skips inline content).
// The words change, so their record of where they stand changes with them (#524;
// recursive-content-spec.md, "Where a node stands"): each value written in place of another
// stands where that one stood, and everything after it stands where it stood.
function rebaseChildData(dataNode, childSrc) {
  if (typeof dataNode.content !== 'string') return dataNode;
  let places = dataNode.contentPlaces;
  let shift = 0;
  const content = dataNode.content.replace(DATA_SRC_RE, (_m, pre, val, at) => {
    const q = (val[0] === '"' || val[0] === "'") ? val[0] : '';
    const raw = q ? val.slice(1, -1) : val;
    const written = `${q}${composeRel(childSrc, raw)}${q}`;
    if (places) places = placesSpliced(places, at + shift + pre.length, val.length, written.length);
    shift += written.length - val.length;
    return `${pre}${written}`;
  });
  if (content === dataNode.content) return dataNode;
  return places ? { ...dataNode, content, contentPlaces: places } : { ...dataNode, content };
}

/**
 * Splice a book page's TRAILING interstitial content — a website `<item src>`'s marker-7 body, i.e. master
 * content authored after a book item and before the next nav entry — into an assembled (pre-runSync) book
 * tree's children, so it lands in the LAST book-part: the deepest-open-container, "as if typed at the end of
 * that chapter" (#433, the decided rule; the book mirror of the article marker-7 splice). A figure in the
 * interstitial therefore numbers in that chapter's scope and its ids are owned by that chapter's page — the
 * numbering/ownership fall out of the existing structural passes, no provenance threading needed.
 *
 * Insertion goes BEFORE any trailing document-level back-matter run (config / bibliography / note-list — a
 * `BACK_MATTER_TAGS` boundary, matching book-structuring's `assembleBookPartContents`), which resets the
 * absorb cursor: inserting after it would strand the interstitial as a loose `<book-body>` sibling. A
 * chapter-scoped `<bibliography>` is NOT a boundary (it lives inside its chapter), mirroring `isBackMatter`.
 *
 * The body is DEEP-CLONED per call (#428): a website book is assembled + `runSync`'d TWICE (Phase 1 harvest,
 * Phase 2 render), and `runSync` mutates nodes in place and is not idempotent — so each phase must splice a
 * fresh copy of the shared `page.body`, exactly as compose-site clones the article tree seam.
 *
 * @param {Array} children       - the assembled book tree's children (pre-runSync).
 * @param {Array} [trailingBody] - the interstitial mdast nodes; empty/absent → `children` is returned as-is.
 * @returns {Array} a new children list with the interstitial inserted at the deepest-open-container.
 */
export function spliceBookInterstitial(children, trailingBody) {
  if (!Array.isArray(trailingBody) || trailingBody.length === 0) return children;
  const body = structuredClone(trailingBody);
  const isDocBackMatter = (n) =>
    isEnscribeTag(n) && BACK_MATTER_TAGS.has(n.tagname) && !n.kwargs?.['chapter-scoped'];
  let i = children.length;
  while (i > 0 && isDocBackMatter(children[i - 1])) i--;
  return [...children.slice(0, i), ...body, ...children.slice(i)];
}
