// Figure handler — renders `<fig>` (canonical) and the `<figure>` authoring
// alias.
//
// Output: HTML5-native <figure> wrapper containing an optional <img>
// (from the `src` kwarg), the figure's body, and an optional <figcaption>
// (from the <caption> child tag — the lifted `caption=` among them — or,
// when no caption is given apart, from what the figure holds, which is then
// its caption and leaves no other body).
//
// Slice 3c refactor: this handler now extracts <caption> / <title>
// child tags via the shared `extractFrameableChildren` helper, then
// calls `renderFrameable` to build the wrapped output. Behavior-
// preserving for the legacy pipe-as-caption authoring form (every
// existing fixture); enables formatted captions and titles via the
// new child-tag form.
//
// Schema-mapped attributes (align, width, type) flow through the same
// `aggregateHtmlProps(mapAttributes(...))` pair the schema dispatcher uses.

import { pictureWidth } from '../lib/picture-width.js';
import { mapAttributes } from '../../core/map-attributes.js';
import { htmlEmit, aggregateHtmlProps } from '../lib/html-emit.js';
import { convertChildren } from '../lib/ast-helpers.js';
import { plainWords } from '../lib/plain-words.js';
import { extractFrameableChildren, renderFrameable, frameableBorderLook, readFrameableBorder } from '../lib/frameable.js';

/**
 * A picture's file in PDF (#907): its name, a `#…` or `?…` tail left out, ends `.pdf`, in any case; null for any other
 * `src`. A name that names no file is none: a URL (any scheme, `//host/…` included), a path from the root, an `@id`, an
 * `#anchor` or a `?query`, as the list of the files a page shows reads them (`pageFileNames`' NOT_A_FILE, in the CLI).
 */
export const pdfFileOf = (src) => {
  if (typeof src !== 'string' || /^(?:[a-z][a-z0-9+.-]*:|\/|@|#|\?)/i.test(src)) return null;
  const name = src.replace(/[?#].*$/, '');
  return /\.pdf$/i.test(name) ? name : null;
};

/**
 * Figure handler. Called by the interpret-plugin dispatcher when the
 * vocabulary's `interpreter_strategy === 'handler'` +
 * `handler_module === './handlers/figure.js'`.
 *
 * @param {object} state - mdast-util-to-hast state
 * @param {object} node  - enscribeTag node with canonical tagname 'fig'
 *                          (the gate rewrites authored '<figure>' to 'fig'
 *                          before this handler runs).
 * @param {object} vocab - vocabulary entry for `<fig>`
 * @returns {object} hast element
 */
export function figureHandler(state, node, vocab) {
  const src = node.kwargs?.src ?? null;
  const altKwarg = node.kwargs?.alt ?? null;

  // Extract <caption> / <title> child tags first. These have priority
  // over the pipe-content-as-caption fallback (Phase 3 slice 3c
  // canonical form).
  const { captionHast: childCaptionHast, titleHast, bodyContent, captionContent } =
    extractFrameableChildren(state, node);

  // What the figure holds beside its caption and title (notes/specs/frameable.md, "What a frameable
  // holds beside its caption"). With no caption given apart (no <caption> child, no caption=), it IS
  // the caption: the figure-as-pipe-caption form. With one, it is the figure's body, which
  // renderFrameable places before the caption, as <frame> and <aside> place theirs (#653). Converted
  // as the parse left it: <fig> is flow, so its one paragraph keeps its <p> (#326).
  const heldHast = convertChildren(state, node, bodyContent);
  const captionHast = childCaptionHast ?? (heldHast.length > 0 ? heldHast : null);

  // Image body: when src is present, generate an <img> as the body.
  // The alt text falls back to the caption's plain words (notes/specs/frameable.md, "A caption's plain words"; #569):
  // the caption given apart, or what the figure holds where it is the caption.
  //
  // #408 B7 — DECISION (Ariel, 2026-07-15): the figure `src` is emitted verbatim with NO
  // handler-time filesystem existence check, and that is a NON-GOAL, not a gap. A figure
  // legitimately resolves its src in the BROWSER (a relative path the reader's browser fetches,
  // an `@id`/`data:`/`http(s)` reference the handler must not touch), so a build-time fs.stat here
  // would be wrong for the common case and cannot run at all on the live path. The asymmetry with
  // `table.js` — which reads-and-errors because it must INLINE the CSV bytes at build time to render
  // a grid — is therefore BY DESIGN: a table consumes its source, a figure references it. The
  // missing-figure case is still surfaced where it can be (the static-website `auditReferencedAssets`
  // pass warns on a referenced-but-unshipped path); a future reader should not re-flag this as a bug.
  const bodyHast = [];
  if (src) {
    const altText = altKwarg ?? plainWords(captionContent ?? bodyContent ?? []);
    // #832: the picture's width, as one custom property the stylesheet applies (RQ-FRM-M11, RQ-FRM-S9); a `width`
    // that says no width writes none, and the step that reads the tag has said so.
    const width = pictureWidth(node.kwargs?.width);
    // #907 (delivery-modes.md, "A picture in PDF"; ruled 2026-12-23): no browser shows a picture in PDF, so one is shown from
    // the SVG a build makes of it, named for it, and the PDF's name stands beside it. The one exception to the verbatim
    // `src` above: every surface then finds that file on the list of the files the page shows, and none rewrites the page.
    // A tail (`#page=2`) is not kept: the SVG is of the first page.
    const pdf = pdfFileOf(src);
    bodyHast.push({
      type: 'element',
      tagName: 'img',
      properties: { src: pdf ? `${pdf}.svg` : src, alt: altText, ...(pdf && { dataEnscribePdf: pdf }), ...(width && { style: `--enscribe-picture-width: ${width}` }) },
      children: [],
    });
  }
  if (childCaptionHast) bodyHast.push(...heldHast);

  // Phase 3 frameable surface: border opts in to the frameable-border class.
  // #250: read via the shared helper with defaultOn:false (fig defaults border
  // OFF) so the documented `border=true|false` kwarg form works — not just
  // +border/-border — matching frame/aside.
  const border = readFrameableBorder(node, false);
  // #58: border=<name> selects a named look (and implies border-on).
  const borderLook = frameableBorderLook(node);

  // Properties for the wrapper (id, classes, schema-mapped attributes).
  const wrapperProps = aggregateHtmlProps(mapAttributes(node, vocab, 'html', htmlEmit));

  return renderFrameable({
    node,
    kind: 'fig',
    bodyHast,
    wrapperEl: 'figure',  // HTML5-native; the canonical eHTML name is <fig>
                           // but the rendered HTML uses <figure>.
    wrapperProps,
    captionHast,
    titleHast,
    computedNumber: node.computedNumber ?? null,
    scope: node._scope ?? null,
    border,
    borderLook,
  });
}
