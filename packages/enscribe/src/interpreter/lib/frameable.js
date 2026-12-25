// Phase 3 slice 3c (2026-05-28): unified renderFrameable helper +
// formatLabel primitive.
//
// Replaces slice 3b's primitive-only `lib/frameable.js`. The primitive
// (`formatLabel`) makes a frameable's label; the theorem family (NOT
// frameable — see Q3 of slice 3b's findings) builds its own head, which
// holds its name as content (#850).
//
// THE UNIFIED HELPER
//
// `renderFrameable(opts)` handles three structural caption-rendering
// idioms via a `kind`-keyed branch (settled per Ariel's design call in
// the slice 3c brief):
//
//   - kind ∈ { table, csv, tsv }
//       → <caption> as INSIDE child of the rendered <table> wrapper
//         (HTML-native: <table> contains <caption> as a child).
//
//   - kind ∈ { fig, svg, frame }
//       → <figcaption> as INSIDE child of the rendered <figure> wrapper
//         (HTML5 figure/figcaption convention).
//
//   - kind ∈ { mermaid, abc }
//       → <figcaption> as SIBLING of the content wrapper (preserves
//         slice 2c's external-DSL markup convention — Mermaid's <pre>
//         and abcjs's <div> need their content slot left clean for
//         external rendering libraries to overwrite).
//
// The helper:
//   - Takes the per-handler "body" (already-rendered hast children) and
//     the frameable opts (id, border, computedNumber, kind, plus the
//     pre-converted caption hast and title hast).
//   - Builds the wrapper element with border class, id, and per-kind
//     caption placement.
//   - Returns a single hast element: the wrapper, which holds the caption;
//     or, for a DSL (mermaid/abc), its own element, inside a <figure> with
//     its title and caption when it has either (#894). A DSL with only its
//     "See source" disclosure is a hast root-list of the two.
//
// CAPTION INPUT SHAPE
//
// A caption and a title are content (#515): a `caption=` or `title=` is read as the child of its name
// where the content of tags is read (parser/recursive-content.js, "Attributes that are content"), into
// the content, or into `parts` beside a body kept as written. So every handler receives the SAME
// shape: an array of hast caption children if a caption is present, null/empty otherwise.
//
// `extractFrameableChildren(state, node)` is the helper handlers use to
// split node.content into { captionHast, titleHast, bodyContent }. It
// finds the first <caption> and first <title> child tags, converts them
// to hast, and returns the remaining content as bodyContent (still
// mdast — the per-handler code handles body conversion since each kind
// renders body differently).
//
// LABEL PRIMITIVE (`formatLabel`)
//
// The label span shape "Figure 3.", "Table 1.", etc. Used by renderFrameable's caption-building logic;
// the theorem family builds its own head, which holds its name (handlers/theorem.js).

import { FRAMEABLE_ELEMENTS } from '../../core/frameable-elements.js';
import { formatScopedNumber } from './scoped-number.js';
import { convertChildren } from './ast-helpers.js';
import { markMadeFrom } from '../../core/emd-from.js';

// ─── Internal primitive: label span ────────────────────────────────────────

/**
 * Build a hast span containing a numbered label like "Figure 3." or
 * "Table 2.". (A statement builds its own head, which holds its name:
 * handlers/theorem.js.)
 *
 * Returns null when `number` is null/undefined (no label should render).
 *
 * @param {string} prefix
 * @param {number|null|undefined} number
 * @returns {import('hast').Element|null}
 */
export function formatLabel(prefix, number) {
  if (number == null) return null;
  const text = `${prefix} ${number}.`;
  // A per-kind DERIVED-DISPLAY label element (<figure-label> / <table-label> /
  // <theorem-label> / …) — the generated display string for a numbered frameable,
  // NOT an archival internal part of the element (JATS constructs its <label> from
  // the node's computed number at export; see ehtml-naming.md). The element name IS
  // the semantic; no class.
  return {
    type: 'element',
    tagName: labelElementOf(prefix),
    properties: {},
    children: [{ type: 'text', value: text }],
  };
}

/** The label element a word names: "Figure" gives `figure-label`, "Theorem" `theorem-label` (handlers/theorem.js). */
export const labelElementOf = (prefix) => `${prefix.toLowerCase()}-label`;

// ─── Per-kind metadata ─────────────────────────────────────────────────────

// Map from kind (the frameable element's canonical tagname) to:
//   prefix    — display word for the label ("Figure", "Table")
//   captionEl — the inside-wrapper caption element tagname
//               ("caption" for tables; "figcaption" for figure/svg/frame;
//                unused for sibling-figcaption kinds — mermaid/abc set it
//                to "figcaption" but the wrapper output is a root list)
//   wrapperEl — the inside-wrapper element tagname (the handler typically
//               builds the wrapper itself; this is informational and
//               unused by the helper)
const KIND_META = new Map([
  // table family — <caption> inside <table>
  ['table',   { prefix: 'Table',  captionEl: 'caption',    layout: 'inside-table' }],
  ['csv',     { prefix: 'Table',  captionEl: 'caption',    layout: 'inside-table' }],
  ['tsv',     { prefix: 'Table',  captionEl: 'caption',    layout: 'inside-table' }],
  // figure family — <figcaption> inside <figure>
  ['fig',     { prefix: 'Figure', captionEl: 'figcaption', layout: 'inside-figure' }],
  ['svg',     { prefix: 'Figure', captionEl: 'figcaption', layout: 'inside-figure' }],
  ['frame',   { prefix: 'Figure', captionEl: 'figcaption', layout: 'inside-figure' }],
  // external DSL — its own element, and its <figcaption> beside it, inside a <figure> (#894)
  ['mermaid', { prefix: 'Figure', captionEl: 'figcaption', layout: 'sibling' }],
  ['abc',     { prefix: 'Figure', captionEl: 'figcaption', layout: 'sibling' }],
  // boxed prose (#31) — <p class="title"> / <p class="caption"> inside the
  // element's own wrapper (<aside>). NOT <figcaption> (invalid outside <figure>);
  // the .title / .caption classes are the same styling hooks the figure family
  // uses. `prefix: 'Box'` is the own "Box N" counter label (config key
  // number-boxes, xref-prefix box), numbered by the one rule (interpreter.md §3.7).
  ['aside',   { prefix: 'Box',    captionEl: 'p',          layout: 'boxed-prose' }],
  // minipage (#115) — a sealed sub-document in a <figure> wrapper. Its own
  // outward identity is the "Minipage N" series (own counter / xref-prefix,
  // Ariel's ruling), NOT the figure counter — so prefix is 'Minipage', distinct
  // from frame's 'Figure'. inside-figure layout: <figcaption> inside the
  // <figure>, like fig/svg/frame.
  ['minipage', { prefix: 'Minipage', captionEl: 'figcaption', layout: 'inside-figure' }],
]);

/**
 * Every label element formatLabel makes, one for each word the exhibits label with (KIND_META's `prefix`): the one
 * source of which elements are exhibit labels. The stylesheet's one rule for them is made from it
 * (scripts/gen-label-rule.mjs; frameable.md, "Every exhibit's label has one look"), and the page formatter keeps them
 * in a line of text (format-html.js).
 *
 * @type {ReadonlyArray<string>}
 */
export const EXHIBIT_LABELS = Object.freeze([...new Set([...KIND_META.values()].map((meta) => labelElementOf(meta.prefix)))].sort());

// #255 load-time sync guard (the section-kinds.js equality-assertion pattern): the
// kinds renderFrameable handles (KIND_META) must equal the liftable frameable tagnames
// (FRAMEABLE_ELEMENTS) MINUS the `diagram` host, which resolves to a concrete kind
// before render and so never reaches KIND_META. Throws at load if a frameable is added
// to one registry and not the other.
{
  const liftableKinds = [...FRAMEABLE_ELEMENTS].filter((t) => t !== 'diagram');
  const missingFromKindMeta = liftableKinds.filter((t) => !KIND_META.has(t));
  const extraInKindMeta = [...KIND_META.keys()].filter((t) => !FRAMEABLE_ELEMENTS.has(t));
  if (missingFromKindMeta.length || extraInKindMeta.length) {
    throw new Error(
      `frameable (#255): KIND_META kinds {${[...KIND_META.keys()].sort().join(', ')}} != ` +
      `FRAMEABLE_ELEMENTS tagnames minus 'diagram' {${liftableKinds.sort().join(', ')}} — ` +
      'a frameable was added to one registry but not the other.',
    );
  }
}

// ─── Caption / title extraction ────────────────────────────────────────────

/**
 * Split a frameable node's content into:
 *   - captionHast — hast children of the first <caption> child tag, or null
 *   - titleHast   — hast children of the first <title> child tag, or null
 *   - bodyContent — remaining content (still mdast), for the per-handler
 *                   body-conversion logic
 *
 * A `caption=` or `title=` was read as the child of its name where the content of tags is read
 * (parser/recursive-content.js, "Attributes that are content"): it stands first in the content, or, beside a body kept
 * as written, in `parts`. So both spellings reach this function as one child, read as content.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - the frameable enscribeTag node
 * @returns {{ captionHast: object[]|null, titleHast: object[]|null, bodyContent: object[], captionContent: object[]|null }}
 *   (`captionContent`: the caption's own content, for its plain words; null with no caption given apart)
 */
export function extractFrameableChildren(state, node) {
  const { caption, title, parts } = captionAndTitleOf(node);

  // #326 caption convergence: do NOT re-decide the single-paragraph wrap here.
  // The parse-time content-model gate (recursive-content.js) already made it,
  // per each element's content model — `<caption>` is flow (its single
  // paragraph KEEPS its <p>, so a child `<caption | cap>` matches the legacy
  // pipe-content-as-caption form, which routes through the flow `<fig>`), and
  // `<title>` is phrasing (already unwrapped to inline). Converting AS-IS — no
  // bespoke unwrapSingleParagraph — is what makes the two authoring forms of a
  // caption produce IDENTICAL figcaption content (one decision, one path).
  const captionContent = caption ? (Array.isArray(caption.content) ? caption.content : []) : null; // for its plain words
  let captionHast = caption ? convertChildren(state, caption, captionContent) : null;
  const titleHast = title ? convertChildren(state, title, Array.isArray(title.content) ? title.content : []) : null;
  const bodyContent = (Array.isArray(node.content) ? node.content : []).filter((child) => child !== caption && child !== title && !parts.includes(child));

  // The gate's flag for a second caption, one the reading set aside beside caption=, stands where the caption shows,
  // after the caption (normalize-to-canonical.js flagSecondCaption; frameable.md, "What a frameable holds beside its
  // caption").
  if (node._captionFlag) {
    const flag = convertChildren(state, node, [node._captionFlag]);
    captionHast = captionHast?.length ? [...captionHast, { type: 'text', value: ' ' }, ...flag] : flag;
  }

  return { captionHast, titleHast, bodyContent, captionContent };
}

/**
 * An exhibit's caption and title: the first `<caption>` and the first `<title>` among what it carries beside a body
 * kept as written (`parts`: a caption or a title read from an attribute) and its content, which are read in that
 * order. The one finder of both steps: extractFrameableChildren converts their words, and renderFrameable gives the
 * elements it builds for them their links (ehtml-spelling.md, "The link"), so no handler hands a link on.
 *
 * @param {object} node - the exhibit
 * @returns {{ caption: object|null, title: object|null, parts: object[] }}
 */
function captionAndTitleOf(node) {
  const parts = Array.isArray(node.parts) ? node.parts : [];
  let caption = null;
  let title = null;
  for (const child of [...parts, ...(Array.isArray(node.content) ? node.content : [])]) {
    if (child?.tagname === 'caption' && !caption) caption = child;
    else if (child?.tagname === 'title' && !title) title = child;
  }
  return { caption, title, parts };
}

// ─── The unified helper ────────────────────────────────────────────────────

/**
 * Build a hast caption element ("<caption>" or "<figcaption>", depending
 * on kind) containing the formatted label span (when numbered) followed
 * by the caption content (when present). Returns null when no caption
 * needs to render (no label AND no content).
 */
// #464: unwrap top-level `<p>` nodes to their inline children, joining consecutive
// paragraphs with a double `<br>` (a phrasing-legal visual break). Used when a caption /
// title is hosted in a `<p>` (boxed-prose) so a paragraph-shaped caption does not become a
// browser-ejected `<p>`-in-`<p>`. Non-paragraph content passes through unchanged.
function unwrapParagraphs(nodes) {
  const out = [];
  let sawParagraph = false;
  for (const node of nodes) {
    if (node.type === 'element' && node.tagName === 'p') {
      if (sawParagraph) out.push({ type: 'element', tagName: 'br', properties: {}, children: [] }, { type: 'element', tagName: 'br', properties: {}, children: [] });
      out.push(...(node.children ?? []));
      sawParagraph = true;
    } else {
      out.push(node);
    }
  }
  return out;
}

function buildCaptionEl(captionEl, labelSpan, captionHast, captionClass = null) {
  if (labelSpan == null && (captionHast == null || captionHast.length === 0)) {
    return null;
  }
  const children = [];
  if (labelSpan) {
    children.push(labelSpan);
    // Always emit a trailing text-space after the label span — matches
    // slice 3b's behavior for byte-identical snapshots on existing
    // fixtures whose captions previously had label-only or label+text
    // shapes (the space is harmless trailing whitespace in HTML when
    // no caption text follows).
    children.push({ type: 'text', value: ' ' });
  }
  if (captionHast && captionHast.length > 0) {
    // #464: the boxed-prose layout renders its caption as a `<p class="caption">`, but a
    // flow caption's content is a paragraph (#326) — so a single-paragraph caption arrived
    // here as a nested `<p>`, giving `<p class="caption">…<p>…</p></p>`. A browser ejects the
    // inner `<p>`, closing the caption at it and STRIPPING `.caption` from the text. Unwrap
    // top-level paragraphs to phrasing when the caption host is itself a `<p>`, so the whole
    // caption (label + text) stays one styled paragraph.
    // A <figcaption> or a <caption> (#859, ruled for every exhibit 2026-12-18, reply 55): a caption of one paragraph
    // stands on its label's line, "Figure 3. Compilation flow", for a figure, a table, a drawing, a diagram and a
    // minipage alike, whichever spelling gave it; one of several paragraphs keeps them (frameable.md, "Rendering and
    // the build"). The gate's flag for a second caption follows its words on that line.
    const shown = captionHast.filter((n) => !(n.type === 'text' && !String(n.value).trim()));
    const isFlag = (n) => n.type === 'element' && n.tagName === 'tag-error';
    const words = shown.filter((n) => !isFlag(n));
    const flags = shown.filter(isFlag);
    const oneParagraph = words.length === 1 && words[0].type === 'element' && words[0].tagName === 'p';
    children.push(...(captionEl === 'p' ? unwrapParagraphs(captionHast)
      : oneParagraph ? [...(words[0].children ?? []), ...flags.flatMap((f) => [{ type: 'text', value: ' ' }, f])]
        : captionHast));
  }
  // `captionClass` is null for the figure/table families (a class-less
  // <figcaption>/<caption> — byte-identical to before); the boxed-prose layout
  // passes 'caption' so the <p> gets the .caption styling hook (#31).
  return {
    type: 'element',
    tagName: captionEl,
    properties: captionClass ? { className: [captionClass] } : {},
    children,
  };
}

/**
 * Build a hast title element when titleHast is present. Always
 * <figcaption class="title"> for the figure-family layout (the inside-
 * figure idiom uses figcaption for both title and caption, distinguished
 * by the `title` class); a class-less <caption class="title"> for the
 * table layout. Returns null when titleHast is empty/null.
 */
function buildTitleEl(captionEl, titleHast) {
  if (!titleHast || titleHast.length === 0) return null;
  return {
    type: 'element',
    tagName: captionEl,
    properties: { className: ['title'] },
    // #464: same as buildCaptionEl — a `<p>`-hosted (boxed-prose) title must hold phrasing,
    // not a nested `<p>`. A <figcaption>/<caption> host keeps any nested `<p>` (byte-identical).
    children: captionEl === 'p' ? unwrapParagraphs(titleHast) : titleHast,
  };
}

// Frameable border "look" (#58). `border=<name>` selects a named look — the
// document names it; the theme/stylesheet defines what it renders as. Returns a
// safe CSS class-token look name, or null. A look implies border-on (handled in
// renderFrameable). The default theme ships a starter menu (accent / thick /
// dashed / subtle); the mechanism is open — any token name passes through as a
// `frameable-border-<name>` class a theme can target (matching how `type` values
// pass through to `data-*`). A non-token value (e.g. an attempted raw-CSS escape
// hatch, `border="2px dashed red"` — out of scope, #58) is ignored, not emitted
// as a class. `border=true` / `border=false` are the boolean form, not a look.
const BORDER_LOOK_TOKEN = /^[a-z][a-z0-9-]*$/;
export function frameableBorderLook(node) {
  const raw = node?.kwargs?.border;
  if (typeof raw !== 'string') return null;
  const name = raw.toLowerCase();
  if (name === 'true' || name === 'false') return null;
  return BORDER_LOOK_TOKEN.test(name) ? name : null;
}

/**
 * Read the resolved `border` boolean for a frameable, defaulting to `defaultOn`.
 * The toggle is read from `+border` / `-border` (`node.booleans.border`) or the
 * string/boolean kwarg forms `border=true` / `border=false` (including the
 * quoted `border="false"`). A named-look value (`border=<name>`, e.g.
 * `border=accent`) is NOT a toggle — see `frameableBorderLook` — so it falls
 * through to the default and does not turn the border off (a look implies
 * border-on). Shared by the frame / aside / fig / svg handlers (#170, #250).
 *
 * `defaultOn` is each member's documented default when no toggle is present:
 * frame / aside default ON (the border is the point), fig / svg default OFF
 * (vocab `border.default === false`). #250: fig / svg formerly read only the
 * inline boolean form (`node.booleans.border === true`), silently ignoring the
 * documented `border=true|false` kwarg form that frame / aside honored — routing
 * them through this shared helper with `defaultOn: false` closes that gap while
 * preserving their OFF default.
 *
 * #186: the parser stores every `key=value` kwarg as a string, so the bareword
 * `border=false` and the quoted `border="false"` both arrive as the string
 * `'false'` — and both were ignored by the prior boolean-only read (only
 * `-border` worked). Comparing the string `'true'` / `'false'` here aligns all
 * four spellings, matching `readBoolKwarg`'s string handling and the way
 * `numbered=true|false` is already read.
 *
 * @param {object} node
 * @returns {boolean}
 */
export function readFrameableBorder(node, defaultOn = true) {
  // +border / -border — the canonical boolean surface, highest priority.
  if (typeof node.booleans?.border === 'boolean') return node.booleans.border;
  const kw = node.kwargs?.border;
  if (typeof kw === 'boolean') return kw;
  if (kw === 'false') return false;
  if (kw === 'true') return true;
  return defaultOn; // member default (frame/aside ON; fig/svg OFF) — a named look falls through here too
}

// "See source" disclosure (#19). When a document turns on the `show-source`
// <config> switch, a rendered-from-DSL block (mermaid / abc) emits the authored
// source alongside its rendered output, inside a native <details> control — no
// JavaScript: <details> is a native HTML toggle. The disclosure's <pre> is
// deliberately PLAIN (no `mermaid` / `abc` class, no data-enscribe-dsl), so the
// live in-browser scanner and the build-time static renderer never touch it —
// it keeps the verbatim source regardless of the block's render mode. The
// `enscribe-source` class is the theme's styling hook (document says *what* —
// source is available; theme says *how* — it can be made to look like a button).
//
// @param {string} source - the authored DSL source (already trimmed by the handler)
// @returns {import('hast').Element}
export function buildSourceDisclosure(source) {
  return {
    type: 'element',
    tagName: 'details',
    properties: { className: ['enscribe-source'] },
    children: [
      {
        type: 'element',
        tagName: 'summary',
        properties: {},
        children: [{ type: 'text', value: 'See source' }],
      },
      {
        type: 'element',
        tagName: 'pre',
        properties: {},
        children: [{ type: 'text', value: source }],
      },
    ],
  };
}

/**
 * The unified frameable rendering helper.
 *
 * @param {object} opts
 * @param {object} opts.node         - the exhibit (its caption and title give the elements built for them their links)
 * @param {string} opts.kind         - canonical tagname: 'fig', 'table',
 *                                     'csv', 'tsv', 'mermaid', 'abc', 'svg',
 *                                     'frame'.
 * @param {object[]} opts.bodyHast   - the per-handler body (already-rendered
 *                                     hast children). For inside-* layouts
 *                                     these become the wrapper's children
 *                                     (alongside caption / title); for
 *                                     sibling layout they are the wrapper's
 *                                     children, and the wrapper stands in a
 *                                     <figure> with its caption and title.
 * @param {string} opts.wrapperEl    - the wrapper element to emit
 *                                     ('table' for table family;
 *                                     'figure' for figure family;
 *                                     'pre' / 'div' / etc. for sibling).
 * @param {object} [opts.wrapperProps]   - hast properties for the wrapper
 *                                     (id, className, plus per-handler
 *                                     custom attributes like data-enscribe-dsl).
 * @param {object[]|null} [opts.captionHast] - caption content (hast), or null.
 * @param {object[]|null} [opts.titleHast]   - title content (hast), or null.
 * @param {number|null} [opts.computedNumber] - the registry-assigned number,
 *                                              or null/undefined for
 *                                              unnumbered.
 * @param {{chapter:(string|0), section:number}|null} [opts.scope] - the node's
 *                                     `_scope` stamp (numbering.js, book /
 *                                     scoped documents). When present with
 *                                     a chapter ("2", "A") the label number is
 *                                     chapter-prefixed ("Figure 1.3.") to
 *                                     match cross-references (RQ-BOOK-M4);
 *                                     null/absent for articles → bare
 *                                     number, current behavior.
 * @param {boolean} [opts.border]    - whether to add the frameable-border
 *                                     class to the wrapper.
 * @param {object|null} [opts.sourceDisclosureHast] - #19 "See source" <details>
 *                                     hast (from buildSourceDisclosure), or null.
 *                                     Placed as the final sibling in the sibling
 *                                     (DSL) layout; ignored by the other layouts.
 * @returns {import('hast').Element|{type:'root', children:object[]}}
 */
export function renderFrameable(opts) {
  const {
    node,
    kind,
    bodyHast = [],
    wrapperEl,
    wrapperProps = {},
    captionHast = null,
    titleHast = null,
    computedNumber = null,
    scope = null,
    border = false,
    borderLook = null,
    sourceDisclosureHast = null,
  } = opts;
  // Every exhibit gives its node, so that its caption and title carry their links: an exhibit cannot leave them out.
  if (!node) throw new Error(`renderFrameable(${kind}): opts.node, the exhibit, is required`);

  const meta = KIND_META.get(kind);
  if (!meta) {
    // Defensive — should be unreachable. Fall through to body only.
    return {
      type: 'element',
      tagName: wrapperEl ?? 'div',
      properties: wrapperProps,
      children: bodyHast,
    };
  }

  // Apply border class(es) to wrapper props. A named look (border=<name>, #58)
  // implies border-on and adds a `frameable-border-<name>` modifier alongside the
  // base class — the document names the look; the theme defines how it renders.
  const finalWrapperProps = { ...wrapperProps };
  if (border || borderLook) {
    const existing = Array.isArray(finalWrapperProps.className) ? finalWrapperProps.className : [];
    const classes = [...existing, 'frameable-border'];
    if (borderLook) classes.push(`frameable-border-${borderLook}`);
    finalWrapperProps.className = classes;
  }

  // Slice B (RQ-BOOK-M4): derive the chapter-prefixed display number via
  // the shared helper so the caption label matches the cross-reference
  // text. formatScopedNumber returns the bare number when scope is absent
  // (articles), so this is zero-diff for unscoped documents.
  const labelSpan = formatLabel(meta.prefix, formatScopedNumber(computedNumber, scope));
  const captionClass = meta.layout === 'boxed-prose' ? 'caption' : null;
  // The caption and title elements are made from the exhibit's caption and title, and carry their links (core/emd-from.js).
  const { caption, title } = captionAndTitleOf(node);
  const captionEl = markMadeFrom(buildCaptionEl(meta.captionEl, labelSpan, captionHast, captionClass), caption);
  const titleEl = markMadeFrom(buildTitleEl(meta.captionEl, titleHast), title);

  if (meta.layout === 'inside-table') {
    // <table> [<caption class="title">title</caption>] [<caption>label + caption</caption>] body
    const children = [];
    if (titleEl) children.push(titleEl);
    if (captionEl) children.push(captionEl);
    children.push(...bodyHast);
    return {
      type: 'element',
      tagName: wrapperEl ?? 'table',
      properties: finalWrapperProps,
      children,
    };
  }

  if (meta.layout === 'inside-figure') {
    // <figure> [<figcaption class="title">title</figcaption>] body [<figcaption>label + caption</figcaption>]
    const children = [];
    if (titleEl) children.push(titleEl);
    children.push(...bodyHast);
    if (captionEl) children.push(captionEl);
    return {
      type: 'element',
      tagName: wrapperEl ?? 'figure',
      properties: finalWrapperProps,
      children,
    };
  }

  if (meta.layout === 'boxed-prose') {
    // <aside> [<p class="title">title</p>] body [<p class="caption">label + caption</p>]
    // Keeps the element's own semantic wrapper (e.g. <aside>); title/caption are
    // <p> with the .title / .caption classes — NOT <figcaption> (invalid outside
    // <figure>), so the figure family's CSS hooks apply uniformly (#31).
    const children = [];
    if (titleEl) children.push(titleEl);
    children.push(...bodyHast);
    if (captionEl) children.push(captionEl);
    return {
      type: 'element',
      tagName: wrapperEl ?? 'aside',
      properties: finalWrapperProps,
      children,
    };
  }

  // sibling layout — the element the DSL's library draws into stays as it is (its id, its classes, its content slot
  // clean), with the title above it and the caption below. A title and a caption are <figcaption>s, which HTML allows
  // only inside a <figure>, so a diagram that has either stands in a <figure> with them, as a drawing does (#894).
  const wrapper = {
    type: 'element',
    tagName: wrapperEl,
    properties: finalWrapperProps,
    children: bodyHast,
  };
  const siblings = [];
  if (titleEl) siblings.push(titleEl);
  siblings.push(wrapper);
  if (captionEl) siblings.push(captionEl);
  // #19: the "See source" disclosure sits at the bottom of the block, after the
  // rendered output and its caption. Only the DSL (sibling-layout) kinds pass it.
  if (sourceDisclosureHast) siblings.push(sourceDisclosureHast);
  if (titleEl || captionEl) return { type: 'element', tagName: 'figure', properties: {}, children: siblings };
  if (siblings.length === 1) return wrapper; // no title, caption, or disclosure; bare wrapper
  return { type: 'root', children: siblings }; // the disclosure alone beside the wrapper: toHast inlines a root's children
}
