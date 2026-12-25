// mdast-to-hast bridge: custom handler for enscribeTag nodes.
//
// When toHast() (from mdast-util-to-hast) encounters an enscribeTag node, it
// calls this handler. The handler dispatches based on the vocabulary entry's
// interpreter_strategy:
//
//   schema  → schemaDispatch: builds a hast element from html_output.element
//             and attribute mappings; children come from node.content.
//   handler → handlerDispatch: calls a dedicated handler module.
//
// Unknown tags (tagname not in the vocabulary) are not errors and are not
// passed through as HTML — they render as the literal text the author typed
// (angle brackets escaped), with a dev-time console warning. Author-written raw
// HTML is handled by htmlNodeHandler: vocabulary tags pass through, non-vocab
// tags are escaped literally, and HTML comments are stripped.
//
// PARAGRAPH UNWRAPPING
// The single-paragraph wrapping decision (#326) is made once, at parse time,
// by the content-model gate in recursive-content.js extractFromRoot: phrasing
// elements (a <p> is invalid inside, e.g. <em>) arrive already unwrapped to
// inline children; flow elements (a <p> is valid, e.g. <abstract>) arrive with
// their <p> kept. The hast converter here consumes that content as-is — it does
// NOT re-decide the unwrap (doing so would undo the flow wrap).

import { mapAttributes } from '../core/map-attributes.js';
import { VOCABULARY } from '@enscribejs/ehtml';
import { htmlEmit, aggregateHtmlProps } from './lib/html-emit.js';
import { warnUnknownTag, warnHandlerError } from './lib/errors.js';
import { counterpartTip, tipText, sayTip, firstTip } from '../core/markdown-forms.js';
// Suppressed apparatus — derived from the apparatus set (the single source — F13).
import { SUPPRESSED_APPARATUS } from './lib/apparatus-allowlists.js';
// HANDLER_REGISTRY (the host/role dispatch table) is derived from its registration
// records in ./handler-registrations.js (#341) — a SEPARATE table from the DSL
// registry. The 13 handler imports it wires live there now, not here.
import { HANDLER_REGISTRY } from './handler-registrations.js';
import {
  noteMarkerHandler,
  noteListHandler,
  noteListItemHandler,
} from './handlers/notes.js';
import { xrefMarkerHandler, xrefErrorHandler } from './handlers/xref.js';
import { citeMarkerHandler, citeErrorHandler, bibliographyHandler, libraryErrorHandler } from './handlers/cite.js';
import { assetErrorHandler } from './handlers/asset.js';
import { includeErrorHandler, masterSrcErrorHandler, placementPlaceholderHandler, strictChildOverrideHandler } from './handlers/include.js';
import { convertChildren } from './lib/ast-helpers.js';
// resolveVocabKey is no longer needed at runtime: the normalize-to-canonical
// gate (interpreter/plugins/normalize-to-canonical.js) rewrites
// every sigil tagname (sections AND math/code) to its canonical vocabulary
// name early in the pipeline. By the time a node reaches this handler, its
// tagname is already the canonical key — see DESIGN.md §"The single gate".

// Suppressed apparatus (#89): REAL vocabulary tags (`<data>`, `<library>` — see
// data.md / library.md) whose rendered body output is suppressed. Their content
// is consumed at build time (library-load.js parses them into the citation
// registry) and contributes nothing to the rendered body. Kept separate from
// INTERNAL_REGISTRY below — which is only for plugin-created nodes that have no
// vocabulary entry — so each registry's name matches its contract. Behaviour is
// unchanged: these tags still render to null; only the home is now correct.
// SUPPRESSED_APPARATUS is imported from lib/apparatus-allowlists.js, derived as the
// apparatus tags that don't render (F13) — so it can't drift from the apparatus set.

// Internal node types created by the structural plugins (notes / cross-references / cites) —
// they have NO vocabulary entry, so they are dispatched here before the
// vocabulary lookup.
const INTERNAL_REGISTRY = new Map([
  ['__note-marker',    noteMarkerHandler],
  ['__note-list',      noteListHandler],
  ['__note-list-item', noteListItemHandler],
  ['__xref-marker',     xrefMarkerHandler],
  ['__xref-error',      xrefErrorHandler],
  ['__cite-marker',    citeMarkerHandler],
  ['__cite-error',     citeErrorHandler],
  ['__bibliography',   bibliographyHandler],
  ['__library-error',  libraryErrorHandler],
  ['__asset-error',    assetErrorHandler],
  ['__include-error',  includeErrorHandler], // #424: failed <include> splice (cycle / unloadable)
  ['__master-src-error', masterSrcErrorHandler], // #413 S1: missing structural child (<chapter/section/… src>)
  ['__placement-placeholder', placementPlaceholderHandler], // #413 S3: a produces-nothing placement marker
  ['__strict-child-override', strictChildOverrideHandler], // #460: a child that tried to override the master's document-wide strict-mode
]);

// Wrap the build-time-generated VOCABULARY object as a Map at module load,
// preserving the read-pattern (`vocabulary.get(key)`) the downstream
// dispatch sites use. The Map is shared across all pipeline invocations
// in the same process; safe because VOCABULARY is frozen and read-only.
const vocabulary = new Map(Object.entries(VOCABULARY));

/** A tag's words as plain text: its text kept as written, or the text of what it holds. */
function wordsOf(node) {
  if (typeof node.content === 'string') return node.content;
  let out = '';
  (function walk(n) { if (typeof n?.value === 'string' && n.type === 'text') out += n.value; for (const c of n?.children ?? []) walk(c); if (Array.isArray(n?.content)) for (const c of n.content) walk(c); })({ children: node.content ?? node.children ?? [] });
  return out;
}

/**
 * Factory that produces a custom handler for the 'enscribeTag' node type.
 * Returns a function suitable for passing to toHast's `handlers` option.
 *
 * @param {object} [opts] - interpreter options (e.g. { assetsDir })
 * @returns {(state: object, node: object) => object|null}
 */
export function createEnscribeTagHandler(opts = {}) {
  // #412: when the per-compile factory call supplies the vfile (index.js's
  // compileToHtml has it in scope), the unknown-tag / handler-error warnings join
  // the document's message stream — provenance (node position) included — and
  // reach the #402 channels. Without a file (the default export's option-less
  // handler, browser callers that bypass the compiler), the console fallback
  // stands, so no caller loses the signal.
  const say = (text, node, ruleId) => {
    // The node, not only its place: a message names the tree node it is about (ehtml-spelling.md, "Messages").
    if (opts.file?.message) opts.file.message(text, node ?? undefined, `enscribe:${ruleId}`);
    else return false;
    return true;
  };
  return function enscribeTagHandler(state, node) {
    // Pre-dispatch: internal nodes created by structural plugins (no vocab entry).
    const internalFn = INTERNAL_REGISTRY.get(node.tagname);
    if (internalFn) return internalFn(state, node);

    // Direct vocabulary lookup: by this point in the pipeline, the
    // normalize-to-canonical gate has rewritten every sigil tagname to its
    // canonical vocabulary key, so node.tagname IS the lookup key.
    const vocab = vocabulary.get(node.tagname);

    if (!vocab) {
      // #817: an HTML tag Enscribe has a tag of its own for ends its warning with the tip (the vocabulary's
      // `html_counterparts`); any other keeps today's words.
      // With the run's file, a tag's first warning in the file carries the tip; a later one keeps today's words.
      const counterpart = opts.file?.message && firstTip(opts.file, `html-tag:${node.tagname}`, node)
        ? counterpartTip({ tagname: node.tagname, kwargs: node._authoredKwargs ?? node.kwargs, words: wordsOf(node) }, { plain: false }) : null;
      if (counterpart) {
        sayTip(opts.file, 'html-tag', tipText('html-tag', { tag: node.tagname, counterpart }, { plain: false }), node, 'enscribe:unknown-tag');
      } else if (!say(`unknown tag <${node.tagname}>`, node, 'unknown-tag')) {
        warnUnknownTag(node.tagname);
      }
      return makeUnknownElement(state, node);
    }

    // Suppressed apparatus (#89): a real vocabulary tag whose body renders to
    // nothing (<data> / <library>, consumed at build time; <config>, read into the
    // run's settings by config discovery, #578). Confirmed a known
    // vocab tag above, so this is deliberate suppression, not an unknown-tag
    // fallthrough.
    if (SUPPRESSED_APPARATUS.has(node.tagname)) return null;

    if (vocab.interpreter_strategy === 'handler') {
      const handlerFn = HANDLER_REGISTRY.get(vocab.handler_module);
      if (handlerFn) {
        try {
          return handlerFn(state, node, vocab, opts);
        } catch (err) {
          if (!say(`handler error [<${node.tagname}>]: ${err?.message ?? String(err)}`, node, 'handler-error')) warnHandlerError(node.tagname, err);
          // Fall through to schema dispatch as best-effort recovery.
        }
      } else {
        if (!say(`unknown tag <handler for ${node.tagname} (module ${vocab.handler_module})>`, node, 'unknown-tag')) warnUnknownTag(`handler for ${node.tagname} (module ${vocab.handler_module})`);
        // Fall through to schema dispatch.
      }
    }

    return schemaDispatch(state, node, vocab);
  };
}

/**
 * Default enscribeTagHandler for consumers that don't need to pass options.
 * Equivalent to createEnscribeTagHandler().
 */
export const enscribeTagHandler = createEnscribeTagHandler();

// ─── Schema dispatch ─────────────────────────────────────────────────────────

export function schemaDispatch(state, node, vocab) {
  const tagName = vocab.html_output?.element ?? node.tagname;
  const properties = aggregateHtmlProps(mapAttributes(node, vocab, 'html', htmlEmit));
  // Apply the vocab entry's fixed default attributes (a general schema slot):
  // `class` is merged onto any author-supplied classes. No element declares a
  // non-empty `default_attributes` today, so this is currently inert. Every existing element declares
  // `default_attributes: {}`, so this is inert for them — output byte-identical.
  const defaultAttrs = vocab.html_output?.default_attributes;
  if (defaultAttrs && defaultAttrs.class) {
    const fixed = String(defaultAttrs.class).split(/\s+/).filter(Boolean);
    properties.className = [...(properties.className ?? []), ...fixed];
  }
  const children = convertContent(state, node, vocab);

  // #643: a heading's computed address, where its author wrote no id (heading-levels.js). `data` is not written: it
  // tells the page's last step (toc.js dropUnlistedAddresses) which ids are computed.
  const data = properties.id == null && node.computedAddress != null ? { computedAddress: true } : undefined;
  if (data) properties.id = node.computedAddress;

  // #57: section numbering. When the section-numbering pass stamped a computed
  // number on this node (a section/sub-section/...-title, or a numbered
  // book-part-title for an appendix), prepend it as real DOM content — a
  // <section-number> custom element — so the number is copy/paste-able and
  // visible with no JS; the theme styles the spacing/separator. This is a
  // DERIVED-DISPLAY artifact, not archival vocabulary: JATS derives its
  // <label> from node.computedSectionNumber, never from this element (the
  // exporter runs upstream of mdast→hast, so this element does not exist in the
  // tree it reads). Guarded by the stamp, so titles in unnumbered documents are
  // byte-identical.
  if (node.computedSectionNumber != null) {
    children.unshift({
      type: 'element',
      tagName: 'section-number',
      properties: {},
      children: [{ type: 'text', value: String(node.computedSectionNumber) }],
    });
  }

  // #643: the sign that links to the heading, beside the native heading and never in it: it is the page's, not the
  // heading's words. A title that shows nothing has none.
  const sign = node.computedSign && children.length > 0 ? [{
    type: 'element',
    tagName: 'a',
    properties: { className: ['enscribe-heading-link'], href: node.computedSign.href, ariaLabel: node.computedSign.label },
    children: [],
  }] : [];

  // #397: heading semantics. When the heading-level pass stamped a computed
  // level on this outline title node, wrap the element's FULL inline children
  // (including the materialized <section-number> above, so the number joins the
  // accessible heading name) in the native heading of the derived level — eHTML
  // outside, native heading inside (render-quality.md RQ-DOC-M4). Like the
  // number, this is a DERIVED-DISPLAY artifact, never archival: JATS consumes
  // the pre-render mdast and never sees it. A derived level past 6 emits
  // <h6 aria-level="N"> (ARIA overriding native where native runs out). Guarded
  // by the stamp: the stamping plugin applies the heading-tags config gate
  // (default on), so an opted-out document renders byte-identical bare elements.
  if (node.computedHeadingLevel != null) {
    const level = node.computedHeadingLevel;
    const wrap = {
      type: 'element',
      tagName: `h${Math.min(level, 6)}`,
      properties: level > 6 ? { ariaLevel: String(level) } : {},
      children,
    };
    return { type: 'element', tagName, properties, children: [wrap, ...sign] };
  }

  return {
    type: 'element',
    tagName,
    properties,
    children: [...children, ...sign],
    ...(data && { data }),
  };
}

// ─── Content conversion ───────────────────────────────────────────────────────

/**
 * Convert node.content to hast child nodes.
 *
 * The single-paragraph wrapping decision (#326) is made at parse time by the
 * content-model gate in `recursive-content.js` `extractFromRoot`: phrasing
 * elements arrive already unwrapped to inline children, flow elements arrive
 * with their `<p>` kept. So content is converted as-is here — re-running the
 * unwrap would undo the flow wrap (see `notes/specs/shape-tokens.md`).
 */
function convertContent(state, node, vocab) {
  // Opaque-content nodes (e.g. <library>, <csv>) have string content that is
  // handled by a dedicated plugin, not by the hast converter. Return empty.
  if (node.isOpaqueContent) return [];

  const content = node.content ?? [];
  // Guard: content must be an array. String content means the node was not
  // re-parsed by remarkRecursiveContent (e.g. raw DSL content). Treat as empty.
  if (!Array.isArray(content)) return [];

  return convertChildren(state, node, content);
}

// ─── Attribute mapping ────────────────────────────────────────────────────────
// Phase 5 slice 5a (2026-05-29): the attribute mapping is now done via the
// `mapAttributes` lift in `@enscribejs/enscribe/core` (the deferred lift from `6ae6844`
// landed; JATS export is the second consumer the deferral waited for). The
// HTML side calls `mapAttributes(node, vocab, 'html', htmlEmit)` and
// aggregates emit's results via `aggregateHtmlProps`. The pre-lift
// `buildProperties` wrapper is gone; the five consumer sites (this dispatcher
// + the figure/svg/frame/theorem handlers) each do the
// `aggregateHtmlProps(mapAttributes(...))` pair directly.

// ─── Unknown-tag fallback: escape to literal text ─────────────────────────────
// A tag whose name is not in the vocabulary is not an error and is not passed
// through as HTML — it renders as the literal text the author typed, angle
// brackets and all (the HTML serializer escapes `<`/`>` to `&#x3C;`/bare). See
// notes/specs/interpreter.md §"Unknown tags and raw HTML". The literal is
// reconstructed in the SAME authoring form the author used (long / pipe /
// slash / bare) — see makeUnknownElement — so `<glurp>hi</glurp>` displays as
// `<glurp>hi</glurp>` and `<glurp | hi>` displays as `<glurp | hi>`, rather
// than both canonicalizing to one form.

/**
 * Reconstruct the opening-tag source of an enscribeTag node from its parsed
 * parts (everything up to but not including the closing `>`). The caller adds
 * the form-specific tail (`>`, ` />`, ` | content>`, or `>content</tag>`).
 * Attribute order and quoting are canonicalized — not byte-exact with the
 * original — but faithful enough that the reader sees the tag they wrote.
 */
function reconstructOpener(node) {
  let s = '<' + node.tagname;
  if (node.id) s += ' #' + node.id;
  for (const c of node.classes ?? []) s += ' .' + c;
  for (const [k, v] of Object.entries(node.kwargs ?? {})) s += ` ${k}="${v}"`;
  for (const [k, v] of Object.entries(node.booleans ?? {})) s += ' ' + (v === false ? '-' : '+') + k;
  for (const p of node.positional ?? []) s += ' ' + p;
  return s;
}

// A literal-source text node: escaped raw HTML / echoed unknown-tag syntax shown
// verbatim to the reader. `data.verbatim` (ignored by the HTML serializer → no
// output change) marks it exempt from the #54 smart-typography pass, so the
// displayed source keeps its straight quotes / dashes byte-identical.
const lit = (value) => ({ type: 'text', value, data: { verbatim: true } });

/**
 * The page's echo of a tag the vocabulary does not hold, in the form the author used: the whole of it
 * as literal text (`{ whole }`: a slash, empty or bare form, or opaque content), or the literal text
 * before and after its re-parsed content (`{ open, close }`). Shared with the Pandoc export (#536),
 * which writes such a tag as the page shows it.
 *
 * @param {object} node - an enscribeTag whose tagname the vocabulary does not hold
 * @returns {{ whole: string } | { open: string, close: string }}
 */
export function unknownTagEcho(node) {
  const opener = reconstructOpener(node);

  // Slash / self-closing form: echo `<tag ... />`.
  if (node.selfClosing) return { whole: opener + ' />' };

  const content = node.content;

  // Reconstruct in the SAME form the author used, so the displayed literal
  // echoes the original syntax rather than canonicalizing to pipe form.
  if (node.form === 'long') {
    // Long form: `<tag ...>content</tag>`.
    const close = '</' + node.tagname + '>';
    if (content == null || content === '' || (Array.isArray(content) && content.length === 0)) {
      return { whole: opener + '>' + close };
    }
    // Opaque / not-yet-reparsed long-form content: show it verbatim.
    if (typeof content === 'string') return { whole: opener + '>' + content + close };
    return { open: opener + '>', close };
  }

  // Short form.
  // Bare opener: the author wrote `<tag ...>` with no content and no slash.
  if (content == null) return { whole: opener + '>' };
  // Pipe form, opaque / not-yet-reparsed content: `<tag ... | content>`.
  if (typeof content === 'string') return { whole: opener + ' |' + content + '>' };
  // Pipe form, re-parsed array content: `<tag ... | content>`.
  return { open: opener + ' | ', close: '>' };
}

export function makeUnknownElement(state, node) {
  const echo = unknownTagEcho(node);
  if (echo.whole !== undefined) return lit(echo.whole);
  // Render re-parsed array content (so a recognized tag nested inside an
  // unrecognized one keeps rendering — the spec's mixed-nesting edge case),
  // wrapped by literal open/close strings whose `<`/`>` the serializer escapes
  // to `&#x3C;`/bare. Used by both the long and pipe forms.
  const kids = convertChildren(state, node, node.content);
  return [lit(echo.open), ...kids, lit(echo.close)];
}

// ─── Author raw-HTML handler: escape non-vocab tags, strip comments ───────────
// Registered as the `html` handler in the toHast call (index.js). It only ever
// sees AUTHOR-written raw HTML (mdast `html` nodes from parsing the source) —
// interpreter-injected HTML (KaTeX, citations, assets) is added as hast `raw`
// nodes after toHast, so it never passes through here.
//
//   • HTML comment (`<!-- … -->`)      → stripped (no output)
//   • a tag IN the vocabulary          → raw passthrough (unchanged behavior)
//   • anything else (`<div>`, `</glurp>`) → escaped to literal text
const HTML_COMMENT = /^[ \t\r\n]*<!--[\s\S]*-->[ \t\r\n]*$/;
const LEADING_TAG = /^[ \t\r\n]*<\/?([a-zA-Z][a-zA-Z0-9-]*)/;

export function htmlNodeHandler(state, node) {
  const value = node.value ?? '';
  if (HTML_COMMENT.test(value)) return undefined; // Issue 3: strip comments
  const m = LEADING_TAG.exec(value);
  const tag = m ? m[1].toLowerCase() : null;
  if (tag && vocabulary.has(tag)) {
    // Vocabulary element authored as raw HTML — keep its current passthrough.
    return { type: 'raw', value };
  }
  // Non-vocabulary tag (or unparseable): no HTML passthrough — escape literally.
  return lit(value);
}
