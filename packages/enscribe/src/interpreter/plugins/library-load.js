// library-load plugin — collect every <data>/<library> node in the tree, parse
// their BibTeX or CSL-JSON content via citation-js, and store the result in
// file.data.enscribeCitations for use by cite-resolution and bibliography.
//
// Runs after document structuring (article- or book-structuring) and before
// enscribeCiteResolution (which needs the loaded citations). <data> is
// deep-collected wherever it lands — at root in an article, nested inside
// <book-body> in a book — so the structuring step's placement does not affect it.
//
// <library> content sources (#133):
//   1. kwargs.src is set → external source. If the async pre-load pass supplied
//      content for this src on file.data[ENSCRIBE_LOADED_SOURCES] (browser/CLI),
//      use it; otherwise a filesystem path is read synchronously (CLI/processSync)
//      and a URL is flagged: the run does not fetch it (lib/named-files.js, unreachedReason). The node's own (empty-body)
//      content is ignored.
//   2. node.content is a non-whitespace string → use it as inline BibTeX/CSL.
//   3. Neither → warn; skip this library node.
//
// always-renders (#133): a failed external load (unreachable / 404 / CORS-blocked
// / parse-fail), a duplicate-key collision, or a <library> misplaced inside
// <config>/<meta> renders a visible __library-error block naming the source — it
// is never silently dropped. A successful <library src> renders nothing visible.
//
// #539: a payload is read by readLibrary. The entries citation-js can read are kept;
// each it cannot is skipped and named (the BibTeX entry localizer, a stopgap — #552).
// Every source that yields nothing is named. Each of these reaches BOTH channels
// (the page block and a stream message) through the one `flag` helper.
//
// Multiple <library> nodes are merged. Their CSL entries are concatenated; a
// citation key defined more than once is last-wins, flagged on both channels as
// "within" one source or "across" sources (#539).
//
// file.data.enscribeCitations shape — set whenever a <library> is declared in a <data>
// block, loaded or not (#539); unset means none is declared:
//   {
//     cite: Cite,                    // citation-js instance with all entries (possibly none)
//     order: [],                     // keys in first-cited order (filled by cite-resolution)
//     style: 'apa',  // from config (a style citation-js has) or the default
//     incomplete: boolean,           // a declared source, or an entry of one, was not read
//   }

// Node built-ins for the server/build path. In the browser bundle these are dead
// code (browser defaults never call them); tsup aliases both the node: and bare
// forms to a throwing stub. See packages/enscribe/src/interpreter/tsup.config.js.
import { Cite, plugins } from '../lib/citation-js.js';
import { ENSCRIBE_CONFIG, ENSCRIBE_CITATIONS, ENSCRIBE_LOADED_SOURCES } from '../../core/file-data-keys.js';
import { isEnscribeTag } from '../lib/ast-helpers.js';
import { makeErrorNode, injectBodyErrors } from '../lib/error-injection.js';
import { DEFAULT_CITATION_STYLE, isCitationStyle, citationStyles, namesStyleFile, addStyleFile } from '../lib/citation-styles.js';
import { libraryErrorText } from '../handlers/cite.js';
import { readNamedFile, unreachedReason } from '../lib/named-files.js';
import { placeAt } from '../../core/content-places.js';


// C1 (#436): the citation-style vocabulary + default now live in lib/citation-styles.js — one
// source for this warned-default guard AND the settings gear's picker (#445).

/**
 * A visible `__library-error` node (rendered by libraryErrorHandler). always-
 * renders (#133): a failed load / collision / misplacement shows a visible block
 * naming the source, never a silent drop.
 *
 * Exported (#411): the minipage guard emits the boxed-library misplacement flag
 * through this same factory, so every library-placement failure is one family.
 *
 * `partial` (#539): the source loaded, but some entries could not be read — the
 * block then must not say "could not load" (handlers/cite.js libraryErrorText).
 */
export function libraryError(src, message, partial = false) {
  const node = makeErrorNode('__library-error', 'src', src, message);
  if (partial) node.kwargs.partial = true;
  return node;
}

// ─── Reading a payload (#539) ─────────────────────────────────────────────────

// Rule ids of library-load's stream messages (`source:rule`, as vfile reads an origin).
const LOAD_FAILED = 'library:load-failed';
const PARTIAL_LOAD = 'library:partial-load';
const UNREAD_ENTRY = 'library:unread-entry';
const UNWIRED_FORMAT = 'library:unwired-format';
const MISPLACED = 'library:misplaced';
const DUPLICATE_KEY = 'library:duplicate-key';

// citation-js's BibTeX input types (its own type detection, or forced by the `bibtex` word).
const BIBTEX_TEXT = /^@bib(?:la)?tex\/text$/;

// STOPGAP (#552) — remove the entry localizer when citation-js recovers per entry.
// citation-js reads a BibTeX payload whole: one entry its file grammar or its value reader
// rejects makes it reject the whole payload (plugin-bibtex 0.7.21, unchanged in 0.9.0; its
// `strict: false` empties the whole input). The localizer knows ONE fact about BibTeX —
// stated here and in library.md: AN ENTRY BEGINS AT AN `@` THAT STARTS A LINE. It never
// produces an entry, a field or a value; citation-js stays the one BibTeX reader.
// "Starts a line": the `@` is the first non-blank character (blank = any whitespace, so a BOM
// or a no-break space too) after the start of the text or a line end (LF, CRLF or a lone CR).
// countLines below counts lines by the same line ends, so the line named is the line cut.
// No lookbehind (the browser bundle targets es2020, and an engine without lookbehind cannot
// parse a script that holds one): group 1 matches the line end, or the empty start of the
// text, and the entry's line begins where group 1 ends.
const ENTRY_START = /(^|\r\n|\r|\n)[^\S\r\n]*@/g;

/** Where line `n` (counted from 1) of `s` begins, by the same line ends as countLines. */
const startOfLine = (s, n) => {
  let at = 0;
  for (let line = 1; line < n && at < s.length; line++) {
    const end = s.slice(at).search(/\r\n|\r|\n/);
    if (end === -1) return s.length;
    at += end + (s.startsWith('\r\n', at + end) ? 2 : 1);
  }
  return at;
};

/** Line ends in `s`: CRLF counts once; a lone CR and a lone LF count once each. */
const countLines = (s) => {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 10) n++;
    else if (c === 13) { n++; if (s.charCodeAt(i + 1) === 10) i++; }
  }
  return n;
};

/** The first line of a reader error, without moo's trailing `at line L col C:` (that position
 *  is relative to whatever piece of text the reader was given) or a trailing colon. */
function readerReason(err) {
  return String(err?.message ?? err).split('\n')[0]
    .replace(/\s+at line \d+ col \d+:?\s*$/, '')
    .replace(/:\s*$/, '');
}

/**
 * Read one library payload with citation-js. A payload the reader reads whole goes through
 * the one call it always did (byte-identical output). Only when that call throws, and only
 * for BibTeX text, the entry localizer runs. Throws when nothing can be read: the caller
 * fails the library as a whole.
 *
 * @param {string} content
 * @param {string|null} forceType - the citation-js type the format word forces, if any
 * @returns {{ cite: Cite, unread: Array<{ line: number, reason: string }> }}
 *   `unread`: each withheld entry — the line (in `content`) where it starts, the reader's reason
 */
export function readLibrary(content, forceType = null) {
  try {
    return { cite: forceType ? new Cite(content, { forceType }) : new Cite(content), unread: [] };
  } catch (whole) {
    const type = forceType ?? plugins.input.type(content);
    if (!BIBTEX_TEXT.test(type)) throw whole;
    return localizeBibtexEntries(content, type);
  }
}

/** STOPGAP (#552). Cut `content` at each ENTRY_START; let citation-js read each piece alone;
 *  replace each piece it rejects with spaces (newlines kept, so lines stay absolute); let
 *  citation-js read the rest in ONE call, so `@string` macros and crossref still resolve
 *  across entries. If that final read throws, the throw propagates (the whole library fails). */
function localizeBibtexEntries(content, type) {
  const starts = [0];
  for (const m of content.matchAll(ENTRY_START)) {
    const lineStart = m.index + m[1].length; // after the line end group 1 matched
    if (lineStart > 0) starts.push(lineStart);
  }
  const unread = [];
  const kept = [];
  let line = 1; // the line on which the current piece begins
  for (let i = 0; i < starts.length; i++) {
    const piece = content.slice(starts[i], starts[i + 1] ?? content.length);
    try {
      new Cite(piece, { forceType: type });
      kept.push(piece);
    } catch (err) {
      // A piece the reader rejects has text in it; name it at its first non-blank line.
      unread.push({ line: line + countLines(piece.slice(0, Math.max(0, piece.search(/\S/)))), reason: readerReason(err) });
      kept.push(piece.replace(/[^\n]/g, ' '));
    }
    line += countLines(piece);
  }
  return { cite: new Cite(kept.join(''), { forceType: type }), unread };
}

/**
 * The #411 misplacement message for a `<library>` inside a minipage: prohibited
 * outright (Ariel: "one document, one library" — LaTeX has no box-local
 * bibliography concept; a box cite resolves against the DOCUMENT's library).
 * Owned here so the misplacement family's wording lives in one home; the
 * minipage guard (plugins/minipage-guard.js) is the enforcement point — it runs
 * before this plugin's classifier, so a boxed library is neutralized (and
 * flagged with THIS message) before collectMisplacedLibraries could flag it
 * with the misleading "move it into <data>" advice, which cannot help in a box.
 *
 * @param {number} citeCount - `<cite>` nodes in the box (the #410-style hint:
 *   the true cause of every one of them failing is on the page).
 */
export function minipageLibraryMessage(citeCount) {
  const hint = citeCount > 0
    ? `; ${citeCount} citation${citeCount === 1 ? '' : 's'} in this box cannot resolve against it`
    : '';
  return `a <library> is not allowed inside a minipage — one document, one library. ` +
    `This one was NOT loaded${hint}. Declare it in the document's <data> block; ` +
    `a cite inside the box resolves against the document's library.`;
}

/** Recursively classify every misplaced `<library>` node (#410: a library LOADS only as a
 * direct child of a `<data>` block — library.md §Placement is a requirement, not a
 * convention). Two misplacement classes, matching the load loop's actual reach:
 *   apparatus — inside `<config>`/`<meta>` (the pre-#410 flag case);
 *   bare      — anywhere else outside a `<data>` block's direct children (body level, or
 *               nested deeper inside `<data>` than the loop reads). Not loaded either way.
 * Data-placed libraries are not collected — the load loop handles them. */
function collectMisplacedLibraries(nodes, ctx = 'body', out = { apparatus: [], bare: [] }) {
  for (const node of nodes ?? []) {
    if (isEnscribeTag(node, 'library')) {
      if (ctx === 'apparatus') out.apparatus.push(node);
      else if (ctx !== 'data') out.bare.push(node);
    }
    // Children's context: apparatus is sticky; a <data> node's DIRECT children are 'data'
    // (the loop loads exactly those); everything else — including a data grandchild's
    // content — is 'body'.
    const childCtx = ctx === 'apparatus' || isEnscribeTag(node, 'config') || isEnscribeTag(node, 'meta')
      ? 'apparatus'
      : isEnscribeTag(node, 'data') ? 'data' : 'body';
    if (isEnscribeTag(node) && Array.isArray(node.content)) collectMisplacedLibraries(node.content, childCtx, out);
    if (Array.isArray(node.children)) collectMisplacedLibraries(node.children, childCtx, out);
  }
  return out;
}

/** Count the document's `<cite>` nodes (for the misplacement hint — every one of them is
 * unable to resolve against a library that was not loaded). Exported (#411): the minipage
 * guard reuses it to count the box's cites for the boxed-library hint. */
export function countCites(nodes, n = 0) {
  for (const node of nodes ?? []) {
    if (isEnscribeTag(node, 'cite')) n++;
    if (isEnscribeTag(node) && Array.isArray(node.content)) n = countCites(node.content, n);
    if (Array.isArray(node.children)) n = countCites(node.children, n);
  }
  return n;
}


// #22 slice 3: the `<library>` storage host's format word → the citation-js
// input type it forces. A named format the map doesn't cover (or none) falls
// through to citation-js auto-detect, the default-when-omitted behavior.
// citation-js auto-detects BibTeX reliably, so forcing `@bibtex/text` yields the
// same parse as the bare form — proven by a round-trip unit test.
// #413 L4: RIS is wired — @citation-js/plugin-ris is a first-party plugin, loaded in lib/citation-js.js,
// and `@ris/file` is its file-body (String) parser. Since citation-js 0.9 an RIS file is also found by
// auto-detect (library.md, "Supported formats"); the forceType makes `<library ris | …>` read as RIS
// whatever the payload looks like, as the format word says.
const FORMAT_FORCETYPE = {
  bibtex: '@bibtex/text',
  ris: '@ris/file',
};

// #413 L4: format words the gate accepts (library.md's `format` values) but for which citation-js
// ships NO first-party parser — so they cannot be honored. Rather than silently falling to
// auto-detect (which does not detect them and mis-parses or throws a misleading "parse failed"), the
// library-load below is honest: a visible flag + a warning, and the library is skipped. EndNote-XML
// has no @citation-js/plugin-* in the tree; wiring it would require a third-party/community parser
// (deferred with evidence — see the slice report). Wire a format here + delete it from this set when a
// parser lands (RIS did: it moved from here to FORMAT_FORCETYPE).
const UNWIRED_FORMATS = new Set(['endnote-xml']);

/**
 * Recursively collect every <data> tag node, in document order.
 *
 * Walks both enscribe-tag content arrays and mdast children so a <data>
 * block is found wherever it lands in the tree. In an article it sits at
 * root level after article-structuring; in a book, book-structuring nests
 * it inside <book-body> (a loose <data> block is body content, not a
 * book-part), so a flat root-level scan would miss it. A <data> never
 * nests inside another <data>, so we do not descend into one.
 *
 * Exported so the embedded-asset index (plugins/asset-load.js, #190) reuses the
 * same <data> deep-collection the citation index uses.
 *
 * @param {Array} nodes
 * @returns {Array} the <data> tag nodes found
 */
export function collectDataNodes(nodes) {
  const out = [];
  for (const node of nodes) {
    if (isEnscribeTag(node, 'data')) {
      out.push(node);
      continue;
    }
    if (isEnscribeTag(node) && Array.isArray(node.content)) {
      out.push(...collectDataNodes(node.content));
    }
    if (Array.isArray(node.children)) {
      out.push(...collectDataNodes(node.children));
    }
  }
  return out;
}

/**
 * Build the citation index from <library> content inside <data> nodes,
 * collected wherever they sit in the tree (see collectDataNodes).
 * Writes file.data.enscribeCitations. Does not modify the tree.
 *
 * Called as an explicit index-build step in index.js — not registered via
 * this.use(). Requires enscribeConfigDiscovery (citation-style from config)
 * to have run first. Does not depend on a structuring step having relocated
 * <data>: deep-collect finds it at root (article) or in <book-body> (book).
 *
 * @param {{ children: Array }} tree
 * @param {import('vfile').VFile} file
 * @param {object} [options]
 * @param {string|null} [options.assetsDir] Directory for resolving src= paths.
 * @param {Array|null} [options.dataNodes] Pre-collected <data> nodes (the wave-1 shared
 *   harvest — LIVE references, never copies: the asset index strips harvested
 *   declarations from these very nodes). Omitted → collect here (standalone use, tests).
 */
export function buildCitationIndex(tree, file, options = {}) {
  const { assetsDir = null } = options;
  // #133: pre-fetched <library src> content (browser/CLI async pre-load), if any.
  const loaded = file?.data?.[ENSCRIBE_LOADED_SOURCES] ?? null;
  // Visible always-renders errors collected here, injected into the body at the end.
  const errors = [];
  // #539: ONE place a library flag reaches both channels (always-renders doctrine, "always
  // both channels"): the page block, and a stream message saying the same sentence
  // (libraryErrorText is that sentence's one home), anchored at the <library>.
  const flag = (node, src, message, ruleId, partial = false) => {
    errors.push(libraryError(src, message, partial));
    file?.message?.(`library-load: ${libraryErrorText(src, message, partial)}`, node, ruleId);
  };

  // #410 (was #133): a <library> loads ONLY from inside a <data> block — library.md
  // §Placement is a requirement. Flag every misplaced one visibly; none are loaded.
  // The bare-placement flag carries the document's cite count — the hint Ariel asked
  // for lives HERE, at the true cause, rather than on each ??cite:…?? marker: one
  // visible alert explains all N failing cites, and no new library-load ↔
  // cite-resolution coupling is needed (the count is a same-plugin tree walk). A
  // misplaced library is not declared in a <data> block, so it does not set the index.
  const misplaced = collectMisplacedLibraries(tree.children ?? []);
  for (const mis of misplaced.apparatus) {
    flag(mis, mis.kwargs?.src ?? '',
      '<library> is not allowed inside <config> or <meta> — place it inside a <data> block', MISPLACED);
  }
  if (misplaced.bare.length > 0) {
    const cites = countCites(tree.children ?? []);
    const hint = cites > 0
      ? `; ${cites} citation${cites === 1 ? '' : 's'} in this document cannot resolve against it`
      : '';
    for (const mis of misplaced.bare) {
      flag(mis, mis.kwargs?.src ?? '',
        `a <library> loads only from inside a <data> block — this one was NOT loaded${hint}. Move the <library> into a <data> block.`, MISPLACED);
    }
  }

  // <data> nodes sit at root level in an article (after article-structuring)
  // but are nested inside <book-body> in a book (book-structuring relocates
  // loose body content). Collect them wherever they landed — or take the
  // shared step-5 harvest (wave-1: one collect feeds this and the asset index).
  const dataNodes = options.dataNodes ?? collectDataNodes(tree.children ?? []);

  const citeInstances = [];
  const citeOrigins = []; // #539: beside each read, its <library> node and src (for the duplicate flag)
  // #539: <library> nodes declared in a <data> block, loaded or not.
  let declared = 0;
  // Every flag raised while reading the <data> libraries says one of them was not read whole.
  const errorsBeforeData = errors.length;

  for (const dataNode of dataNodes) {
    if (!Array.isArray(dataNode.content)) continue;

    for (const libraryNode of dataNode.content) {
      if (!isEnscribeTag(libraryNode, 'library')) continue;
      declared++;

      // #133: an external source ('' for an inline library). With src= the node's own
      // (empty-body) content is ignored.
      const src = libraryNode.kwargs?.src ?? '';
      // An inline library's flags name it (a src-less block shows its message alone).
      const said = (message) => (src ? message : `the inline <library>: ${message}`);
      let content = null;
      // Where the line a reader names stands: a file's own line for a source; for a library written in the document,
      // the document's line where it starts, by the tag's record of where its words stand (library.md, #524), and no
      // line for a tag with no record.
      let lineOf = (line) => line;

      if (src) {
        // #626: the one reader (lib/named-files.js) — the run's given files, else the disk under Node —
        // which keeps the run's record of what it read.
        const got = readNamedFile(src, { file, loaded, assetsDir });
        if (got.missing) {
          // Nobody could read it in this run: a URL before an async render fetches it, or a file a
          // browser has not fetched yet. The async renders read what the record says was missed.
          flag(libraryNode, src, unreachedReason(got), LOAD_FAILED);
          continue;
        }
        if (got.error != null) { flag(libraryNode, src, got.error, LOAD_FAILED); continue; }
        content = got.content;
      } else if (typeof libraryNode.content === 'string') {
        const raw = libraryNode.content;
        content = raw.trim();
        const lead = raw.length - raw.trimStart().length;
        const places = libraryNode.contentPlaces;
        lineOf = (line) => (places ? placeAt(places, lead + startOfLine(content, line)).line : null);
      }

      // #539 (L6): ONE emptiness check for every path — a source that yields nothing is named.
      if (!content || !content.trim()) {
        flag(libraryNode, src, src ? 'loaded source was empty' : 'the inline <library> has no src= and no content: nothing was loaded', LOAD_FAILED);
        continue;
      }

      // #22 slice 3: the format word selects the parser (leading positional
      // `<library bibtex | …>` or the legacy `format=` kwarg); omitted → citation-js
      // auto-detect. A loaded source is parsed strictly as reference DATA — never
      // injected as markup (no-HTML-passthrough).
      const format = libraryNode.positional?.[0] ?? libraryNode.kwargs?.format ?? null;
      // #413 L4: an accepted-but-unwired format word (endnote-xml) is honest, not silently ignored —
      // both channels + skip, rather than a misleading auto-detect. (A wired format — bibtex, ris —
      // is in FORMAT_FORCETYPE and never in UNWIRED_FORMATS.)
      if (format && UNWIRED_FORMATS.has(format)) {
        flag(libraryNode, src, `<library> format "${format}" is accepted but not yet supported (no citation-js parser) — this library was not loaded; convert it to BibTeX or RIS`, UNWIRED_FORMAT);
        continue;
      }
      const forceType = format ? FORMAT_FORCETYPE[format] : null;
      let read;
      try {
        read = readLibrary(content, forceType);
      } catch (err) {
        // #395 (always-renders): a payload that cannot be read at all is a visible error —
        // src-loaded (#133) and inline alike — and (#539) a warning: both channels. Only the
        // reader's first line: moo's excerpt under it is drawn at the wrong lines.
        flag(libraryNode, src, said(`parse failed: ${readerReason(err)}`), LOAD_FAILED);
        continue;
      }

      // #539: the entries the reader read are kept; each it could not is named. The flag is
      // the headline (both channels); one more stream message per entry gives its line and
      // the reader's reason.
      const { cite, unread } = read;
      const unreadLines = unread.map((u) => lineOf(u.line));
      const lines = unreadLines.filter((line) => line !== null);
      const linesSaid = lines.length > 0 ? ` (line${lines.length === 1 ? '' : 's'} ${lines.join(', ')})` : '';
      const loadedCount = cite.data.length;
      if (loadedCount === 0) {
        flag(libraryNode, src, said(`no entries could be read from it${linesSaid}`), LOAD_FAILED);
      } else if (unread.length > 0) {
        const n = unread.length;
        flag(libraryNode, src, said(
          `${n} ${n === 1 ? 'entry' : 'entries'} could not be read and ${n === 1 ? 'was' : 'were'} skipped${linesSaid}; ` +
          `${loadedCount} ${loadedCount === 1 ? 'entry' : 'entries'} loaded`), PARTIAL_LOAD, true);
      }
      unread.forEach((u, i) => {
        const line = unreadLines[i];
        const where = src ? `"${src}" line ${line}` : `the inline <library>${line === null ? '' : `, line ${line}`}`;
        file?.message?.(`library-load: ${where}: an entry could not be read and was skipped (${u.reason})`, libraryNode, UNREAD_ENTRY);
      });
      citeInstances.push(cite);
      // What was read, as it was typed: its text and whether it is BibTeX (the format word, or
      // citation-js's own detection), beside its node, src and reading. The Pandoc export (#536)
      // writes a document's libraries from these.
      citeOrigins.push({ node: libraryNode, src, content, bibtex: BIBTEX_TEXT.test(forceType ?? plugins.input.type(content)), cite });
    }
  }

  // #539 (ruling Q3): the index exists whenever a <library> is declared in a <data> block —
  // even one that loaded nothing — so "unset" means exactly "none declared", and
  // cite-resolution's "no <library> in scope" is true whenever it prints. `incomplete` lets a
  // missing key point to the library-load warnings instead.
  let incomplete = errors.length > errorsBeforeData;
  if (declared > 0) {
    const allEntries = citeInstances.flatMap(c => c.data);

    // #133: deterministic key-collision handling. A citation key defined in more
    // than one merged source is last-wins, with a visible flag per collided key.
    // With no collisions the list passes through unchanged → the merged Cite (and
    // all existing output) is byte-identical.
    const lastIndex = new Map();
    allEntries.forEach((e, i) => lastIndex.set(e.id, i));
    const collided = new Set(allEntries.filter((e, i) => lastIndex.get(e.id) !== i).map(e => e.id));
    const entriesForCite = collided.size === 0
      ? allEntries
      : allEntries.filter((e, i) => lastIndex.get(e.id) === i); // keep the last of each key
    // #539: the flag says where the definitions are — within one source, or across sources —
    // on both channels, anchored at the <library> holding the winning (last) definition.
    const origins = citeInstances.flatMap((c, k) => c.data.map(() => k));
    for (const id of collided) {
      const ks = allEntries.map((e, i) => (e.id === id ? origins[i] : -1)).filter((k) => k >= 0);
      const { node, src } = citeOrigins[ks[ks.length - 1]];
      const where = new Set(ks).size === 1
        ? `within ${src ? `"${src}"` : 'the inline <library>'}`
        : 'across <library> sources';
      flag(node, '', `duplicate citation key "${id}" ${where} — last definition wins`, DUPLICATE_KEY);
    }

    let mergedCite;
    try {
      mergedCite = new Cite(entriesForCite);
    } catch (err) {
      flag(undefined, '', `could not merge the libraries' entries: ${readerReason(err)}`, LOAD_FAILED);
      mergedCite = new Cite([]); // the index is still set: unset means "none declared" (#539)
      incomplete = true;
    }
    const configured = file?.data?.[ENSCRIBE_CONFIG]?.get('citation-style');
    // C1 (#436, #492): a style is one citation-js has (lib/citation-styles.js asks its register). A name it does not
    // have would make citation-js throw (since 0.8; before, it rendered the default with no word); it is warned through
    // the seam like every warned-default
    // (#401), naming the styles citation-js has, and the default applies: the bibliography still renders. An unset
    // value is never "wrong", so only an explicit `configured` is checked.
    // #923: a path that ends in `.csl`, or a web address, names a CSL file. It is read by the one reader, as a library's
    // `src` is (so it is fetched, recorded and carried as one is), and its words are added to citation-js's register.
    // What keeps it from giving a style is said once, by its path, and the default applies.
    let styleForm = null;   // a style file's form, as citeproc read it (the LaTeX export follows it)
    const styleOfFile = (path) => {
      const got = readNamedFile(path, { file, loaded, assetsDir });
      const added = typeof got.content === 'string' ? addStyleFile(got.content) : null;
      const why = got.missing ? unreachedReason(got)
        : got.error != null ? `the file could not be read: ${got.error}`
        : added.problem === 'dependent' ? 'it is a dependent style, which only names its parent style: give the parent\'s file'
        : added.problem === 'no-list' ? 'it makes no list of references (it has no <bibliography>), and Enscribe always shows one'
        : added.problem === 'prints-nothing' ? 'its citation prints nothing (citeproc gives no words for it)'
        : added.problem ? 'citeproc cannot use it as a CSL style' : null;
      if (why === null) { styleForm = added.form; return added.name; }
      file?.message?.(`config: citation-style="${path}": ${why}; the default, ${DEFAULT_CITATION_STYLE}, applies`, undefined, 'cite:style-file');
      return DEFAULT_CITATION_STYLE;
    };
    if (configured != null && !namesStyleFile(configured) && !isCitationStyle(configured)) {
      file?.message?.(
        `config: citation-style="${configured}" is not a recognized citation style — ` +
          `citation-js has ${citationStyles().join(', ')}; the default, ${DEFAULT_CITATION_STYLE}, applies`,
        undefined, 'cite:unknown-style',
      );
    }
    const style = configured == null ? DEFAULT_CITATION_STYLE
      : namesStyleFile(configured) ? styleOfFile(String(configured))
      : isCitationStyle(configured) ? String(configured) : DEFAULT_CITATION_STYLE;
    file.data = file.data ?? {};
    file.data[ENSCRIBE_CITATIONS] = {
      cite: mergedCite,
      order: [],   // filled by cite-resolution in citation-document order
      style,
      // A style file's form (`numeric`, `author-date`, …), unset for a style citation-js has by name and for a file
      // that names none (interpreter.md §3.5, "Its form").
      ...(styleForm ? { styleForm } : {}),
      incomplete,
      // Each library read, in the document's order: { node, src, content, bibtex, cite }.
      sources: citeOrigins,
    };
  }

  // always-renders: inject any visible load/collision/misplacement errors.
  injectBodyErrors(tree, errors);
}

/**
 * Unified plugin wrapper around buildCitationIndex.
 * Kept for external callers and the existing test suite.
 *
 * @param {object} [options]
 * @param {string|null} [options.assetsDir] Directory for resolving src= paths.
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeLibraryLoad(options = {}) {
  return (tree, file) => buildCitationIndex(tree, file, options);
}
