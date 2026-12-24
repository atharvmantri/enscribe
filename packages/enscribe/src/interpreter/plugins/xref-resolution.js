// Xref-resolution plugin — replace <xref @id> nodes with __xref-marker or
// __xref-error internal nodes before the hast conversion step.
//
// Runs last in the structural pipeline (after numbering), so all numbered
// entries are already registered when this plugin walks the tree.
//
// For each <xref> node encountered:
//   - The target id is taken from node.atRefs[0] (canonical: <xref @eqn:newton>)
//     or node.kwargs.target (legacy: <xref target=eqn:newton>).
//   - If no target id: produces __xref-error and emits a file warning.
//   - If target not found in label index: produces __xref-error + warning.
//   - If found: produces __xref-marker with targetId and pre-computed text.
//
// The resulting internal nodes are rendered by handlers/xref.js.
//
// NOTE: Only colon-ids (ids containing ':') are indexed by the registry.
// A <xref> targeting an id without ':' will always produce __xref-error.
// Authors must use labeled elements (e.g., <display-math #eqn:newton> … </display-math>) to create
// referenceable targets.
//
// Reference text is made here and nowhere else (computeXrefText): the word from
// the id prefix and the DEFAULT_PREFIXES dictionary, then the number. Example:
// #eqn:newton → "equation 1". Config key xref-prefix-{prefix} overrides the word
// (e.g., xref-prefix-eqn="Eq."). The `format` kwarg (#540) chooses what is
// printed: `number` prints the number alone ("Equation <xref @eqn:x format=number>"
// reads "Equation 1"). processXref checks the value against xref.md's declared
// values and warns on any other (xref:invalid-format, the default text).
//
// When the entry.number is null (target registered but unnumbered), the
// title (a section or book part) or the label-tail of the id is used as link
// text: #eqn:energy → "energy". `format` does not change that; format=number
// on such a target warns (xref:no-number).

import { VOCABULARY } from '@enscribejs/ehtml';
import { makeInternalMarker } from '../../core/tag.js';
import { ensureRegistry } from '../../core/registry.js';
import { walkReplace } from '../../core/walkers/walk-replace.js';
import { parseColonId } from '../../core/colon-id.js';
import { DEFAULT_PREFIXES } from '../../core/xref-prefixes.js';
import { ENSCRIBE_CONFIG } from '../../core/file-data-keys.js';
import { formatScopedNumber } from '../lib/scoped-number.js';

/**
 * What each `format` value prints for a numbered target, given the prefix word
 * (null when the prefix has none) and the number string. `default` is the text
 * a <xref> has always printed; `number` is its no-word branch, taken on purpose.
 * A Map, so a value such as "toString" is a clean miss.
 */
const FORMAT_TEXT = new Map([
  ['default', (word, numberStr) => (word ? `${word} ${numberStr}` : numberStr)],
  ['number',  (word, numberStr) => numberStr],
]);

// #540: the accepted values are xref.md's declared `format` values, read from the
// vocabulary and not typed again here. Load-time EQUALITY with FORMAT_TEXT (the
// section-kinds.js pattern): a value declared in xref.md and not built here, or
// built here and not declared, throws at load instead of passing silently at
// render. The reserved values (name, full, label-only, #558) are declared in
// xref.md's body, not in its values, so they take the bad-value path.
const FORMAT_KWARG = VOCABULARY.xref?.enscribe_attributes?.kwargs?.format ?? {};
const FORMAT_VALUES = Object.freeze([...(FORMAT_KWARG.values ?? [])]);
const DEFAULT_FORMAT = FORMAT_KWARG.default;
{
  const equal = FORMAT_VALUES.length === FORMAT_TEXT.size && FORMAT_VALUES.every((v) => FORMAT_TEXT.has(v));
  if (!equal || !FORMAT_TEXT.has(DEFAULT_FORMAT)) {
    throw new Error(
      `xref-resolution (#540): xref.md declares format values {${FORMAT_VALUES.join(', ')}} (default ` +
      `${DEFAULT_FORMAT}); computeXrefText gives a meaning to {${[...FORMAT_TEXT.keys()].join(', ')}} — drift.`,
    );
  }
}

/**
 * Compute the display text for a resolved cross-reference.
 *
 * Cases:
 *   1. entry.number !== null, known prefix  →  "equation 3"  (or config word)
 *   2. entry.number !== null, unknown prefix → "3"            (just number)
 *   3. entry.number !== null, format=number  → "3"            (just number, whatever the prefix)
 *   4. entry.number === null                 →  "energy"      (title, else label-tail; any format)
 *
 * @param {string|null} format - an accepted `format` value (processXref has checked it), or null
 * @param {Function} numberText - how the number is written (the render's: formatScopedNumber); a
 *   writer that prints the number itself passes a placeholder (referenceAroundNumber)
 */
function computeXrefText(id, entry, config, format, numberText = formatScopedNumber) {
  const parsed = parseColonId(id);
  const prefix    = parsed ? parsed.prefix : null;
  const labelTail = parsed ? parsed.tail   : id;

  if (entry.number === null) {
    // Target exists but is unnumbered. A titled structural target — a section or book-part whose
    // heading numbering is off (#246/core: numbering is opt-in) — shows its TITLE ("see Methods");
    // everything else falls back to the label-tail (an author-unnumbered float labelled "energy",
    // a code block). The title is stored on the registry entry by numbering.js's section/book-part
    // visitors; floats/code carry none, so their label-tail behaviour is unchanged.
    return entry.data?.title || labelTail;
  }

  const prefixWord =
    (prefix && config?.get(`xref-prefix-${prefix}`)) ||
    (prefix && DEFAULT_PREFIXES[prefix]) ||
    null;

  // Phase 4 slice 4a (2026-05-29): chapter-prefix path rendering. When
  // the target entry's data.scope is present (set by the numbering
  // plugin's scope-tracking visitor for book documents in 'chapter' /
  // 'section' scope), prefix the number with "C." or "C.S." per the
  // resolved scope. Articles (or any document without scope data on
  // the entry) render without a prefix path — current behavior.
  //
  // Phase 4 bug-fix arc, slice B (2026-05-29): the prefix derivation
  // moved verbatim into the shared `formatScopedNumber` helper so the
  // caption / label render path can apply the *same* format (RQ-BOOK-M4).
  // entry.number is non-null here (guarded above), so the helper always
  // returns a string. This is a no-op extraction — output is unchanged.
  const numberStr = numberText(entry.number, entry.data?.scope);

  return FORMAT_TEXT.get(format ?? DEFAULT_FORMAT)(prefixWord, numberStr);
}

/** The `format` a <xref> asks for when it is an accepted value, else null (the default text applies). */
function acceptedFormat(node) {
  const raw = node.kwargs?.format;
  return raw != null && FORMAT_TEXT.has(String(raw)) ? String(raw) : null;
}

/**
 * The words a <xref> prints, as the render prints them: its target found in `registry` (the render
 * run's), the word from `config` (its <config>), and its `format` when that is accepted. Null when it
 * names no id, or an id the registry does not hold. The Pandoc export (#536) writes a reference as a
 * link holding these words (notes/specs/interchange.md, "Export through Pandoc's tree"); the render
 * makes them below, from the same computeXrefText.
 */
export function referenceText(node, registry, config) {
  const targetId = node.atRefs?.[0] ?? node.kwargs?.target ?? null;
  const entry = targetId ? registry.findByLabel(targetId) : null;
  return entry ? computeXrefText(targetId, entry, config, acceptedFormat(node)) : null;
}

/**
 * A <xref>'s words split round its number, for a writer that prints the number itself (the LaTeX export
 * writes LaTeX's `\ref`, #536): `{ before, after }`, the words the render prints being `before`, the
 * number, then `after`, composed by the one composer (computeXrefText). Null where the target is not
 * found, or the render prints no number for it (its words are referenceText's).
 */
export function referenceAroundNumber(node, registry, config) {
  const targetId = node.atRefs?.[0] ?? node.kwargs?.target ?? null;
  const entry = targetId ? registry.findByLabel(targetId) : null;
  if (!entry || entry.number === null) return null;
  const place = '\u0000';
  const [before, after = ''] = computeXrefText(targetId, entry, config, acceptedFormat(node), () => place).split(place);
  return { before, after };
}

/**
 * A reference's own words (`<xref @id | the first part>`): its content, when that holds a node. They are its link's
 * text in place of `text` (xref.md, "Pipe content"; #502). An empty pipe gives none.
 */
function ownWords(node) {
  return Array.isArray(node?.content) && node.content.length > 0 ? node.content : null;
}

function makeXrefMarker(targetId, entry, config, srcNode, format) {
  const text = computeXrefText(targetId, entry, config, format);
  return makeInternalMarker('__xref-marker', {
    // The words the reference prints, decided here and nowhere else: the words the author gave it, kept as they were
    // read (their markup included), else the text made above. The page's handler (handlers/xref.js) and the plain
    // words (lib/plain-words.js) read them as any content is read.
    content: ownWords(srcNode) ?? [{ type: 'text', value: text }],
    kwargs: {
      targetId,
      // The made text, for the readers that do not read the words yet (the JATS and Pandoc exports, #961).
      text,
      // Author kwargs flow through to data-attributes on the rendered anchor
      // (handled by handlers/xref.js's xrefMarkerHandler), for styling and
      // scripting. `type` never changes the text. `format` is the CHECKED
      // value: a value processXref did not accept is null here, so the page
      // carries no data-xref-format for it (the authored node keeps the kwarg,
      // so the serializers still write the author's source back).
      xrefType: srcNode?.kwargs?.type ?? null,
      xrefFormat: format,
      // Boolean flag controls (defaults established by the renderer).
      // `link` (default true): emit <a> anchor; -link emits a hrefless <xref> instead.
      // `preview` (default true): hover preview attaches to the rendered
      // anchor; -preview adds data-no-preview="true" so hover-preview.js
      // skips attaching tippy.
      // Both default to true when the flag is absent. We pass them through
      // as explicit booleans so the handler can distinguish "absent"
      // (default) from "explicit -flag" (suppress).
      linkFlag: srcNode?.booleans?.link ?? true,
      previewFlag: srcNode?.booleans?.preview ?? true,
    },
  });
}

function makeXrefError(targetId) {
  return makeInternalMarker('__xref-error', {
    kwargs: { targetId: targetId ?? '(none)' },
  });
}

/**
 * Unified plugin. Replaces <xref> nodes with resolved markers or error nodes.
 *
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
export function enscribeXrefResolution() {
  return (tree, file) => {
    const registry = ensureRegistry(file);
    const config = file?.data?.[ENSCRIBE_CONFIG];

    // #540 / #401 warned default: an accepted `format` value is returned as is; any other
    // value (a typo, a reserved name) gets one warning that names the kwarg, the value and the
    // accepted values, and null, so the default text applies — mirroring cite's style= check.
    function checkedFormat(node) {
      const raw = node.kwargs?.format;
      const format = acceptedFormat(node);
      if (raw == null || format !== null) return format;
      const value = String(raw);
      file?.message?.(
        `xref-resolution: format="${value}" is not a reference format — expected ${FORMAT_VALUES.join(', ')}; the default applies`,
        node, 'xref:invalid-format');
      return null;
    }

    function processXref(node) {
      const format = checkedFormat(node);
      const targetId = node.atRefs?.[0] ?? node.kwargs?.target ?? null;

      if (!targetId) {
        // #427: name the rule (xref:no-id) so the summary buckets it by rule, not the fallback
        // `message` class — mirroring cite-resolution's cite:invalid-style / cite:narrative-group.
        file?.message?.('Reference has no id', node, 'xref:no-id');
        return [makeXrefError(null)];
      }

      // A reference in the reference's own words is resolved as any reference is, and said when its target is not
      // found, whether or not this one's is (#502): the words are kept as the marker's content, which this walk does
      // not enter once it has replaced the node.
      const words = ownWords(node);
      if (words) walkReplace(words, 'xref', processXref);

      const entry = registry.findByLabel(targetId);
      if (!entry) {
        file?.message?.(`Reference target not found: ${targetId}`, node, 'xref:target-not-found');
        return [makeXrefError(targetId)];
      }

      const marker = makeXrefMarker(targetId, entry, config, node, format);
      if (format === 'number' && entry.number === null && !ownWords(node)) {
        // The author asked for a number and the target has none: it prints what <xref> prints
        // without a format (its title or label tail). A working link, so no flag in the page.
        // A reference with words of its own prints them, and no number, so there is nothing to say.
        file?.message?.(
          `xref-resolution: <xref @${targetId} format=number> — ${targetId} has no number, so the reference prints "${marker.kwargs.text}"`,
          node, 'xref:no-number');
      }
      return [marker];
    }

    walkReplace(tree.children, 'xref', processXref);
  };
}

