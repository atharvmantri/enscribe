// cite-resolution plugin — replace <cite> nodes with __cite-marker (resolved)
// or __cite-error (unresolvable) internal nodes before hast conversion.
//
// Runs after enscribeLibraryLoad (needs file.data.enscribeCitations) and
// before enscribeBibliography (which reads the citation order built here).
//
// For each <cite> node:
//   - Extract citation keys from node.positional (canonical), node.content
//     string (pipe form), or recursively-parsed content array (text extraction).
//   - No library in scope (file.data.enscribeCitations unset — no <library> is
//     declared in a <data> block; a declared one that failed still sets it, #539)
//     → __cite-error with the authored keys (#395). always-renders: an authored
//     cite never silently renders as an empty <cite></cite>; the same visible
//     ??cite: …?? marker a missing key gets.
//   - For each key: check file.data.enscribeCitations.cite.data.find(e => e.id === key).
//     Missing-key format() would throw — pre-check is required.
//   - Found keys → __cite-marker, its citation recorded in citing order (file.data.enscribeCiting). The
//     bibliography step words every recorded citation, after the notes move, from the group of the list that holds
//     it (#763; interpreter.md, "The citations are recorded in citing order").
//   - Missing keys → __cite-error node (visible error in output).
//   - Mixed (some found, some missing) → __cite-marker for found + __cite-error for missing.
//   - A box (<minipage>) met in the walk: its own run recorded its citations, which the walk takes where the box
//     stands (node.minipageCitations).
//   - Track citation order: first-cited order is written to citations.order from the record, once the walk is done
//     (the document's run; a box's run writes none).
//
// __cite-marker kwargs: { keys: 'all,original,keys', html: '<formatted citation>' }
// __cite-error kwargs:  { keys: 'missing,keys' }
//
// Both set 'keys' to the full original key list so authors can see what was cited.
// __cite-marker.keys = all keys (found+missing when mixed; found-only when all found).
// __cite-error.keys  = only the missing keys (or all if all missing).

import { makeInternalMarker, isEnscribeTag } from '../../core/tag.js';
import { walkReplace } from '../../core/walkers/walk-replace.js';
import { ENSCRIBE_CITATIONS, ENSCRIBE_CITING, ENSCRIBE_MINIPAGE_SUBRUN } from '../../core/file-data-keys.js';
import { parseCiteInterior, mergeKwargLocators } from '../lib/cite-items.js';
import { extractPlainText } from '../lib/ast-helpers.js';
import { educateProse } from '../smart-typography.js';

// ─── Key extraction ───────────────────────────────────────────────────────────

/**
 * Extract citation keys from a <cite> node.
 *
 * Tries three sources in order:
 *   1. node.atRefs — F1 canonical: <cite @Smith2020, @Jones2019>
 *      Grammar strips the @ prefix; returns plain key strings.
 *   2. node.positional — bracketed-list form: <cite [@smith2017, @jones2023]>
 *      BracketedList produces a nested array: node.positional = [['@s','@j']].
 *      Flatten and strip leading @ from each item.
 *   3. node.content string — pipe form: <cite | Smith2020,Jones2019>
 *   4. node.content array — recursively-parsed (defensive; currently unreachable)
 *
 * This rewrite also supersedes latent bug B-1: the old positional path called
 * .trim() on nested array items, crashing on bracketed-list input. That broken
 * path is replaced by the flatten+strip logic in path 2.
 */
function extractCiteKeys(node) {
  // Path 1: @-prefixed keys via AtRef grammar rule (grammar strips @).
  if (Array.isArray(node.atRefs) && node.atRefs.length > 0) {
    return node.atRefs;
  }
  // Path 2: bracketed-list form — node.positional = [['@smith2017', '@jones2023']]
  // Flatten the nested array and strip leading @ from each item.
  if (Array.isArray(node.positional) && node.positional.length > 0) {
    const flat = [];
    for (const k of node.positional) {
      if (Array.isArray(k)) flat.push(...k);
      else flat.push(k);
    }
    return flat.map(k => (typeof k === 'string' && k.startsWith('@')) ? k.slice(1) : k).filter(Boolean);
  }
  // Path 3: pipe-form content string.
  if (typeof node.content === 'string') {
    return node.content.split(',').map(k => k.trim()).filter(Boolean);
  }
  // Path 4: recursively-parsed content array (defensive; cite not in `LANGUAGES`).
  if (Array.isArray(node.content) && node.content.length > 0) {
    const text = extractPlainText(node.content, { trim: false });
    return text.split(',').map(k => k.trim()).filter(Boolean);
  }
  return [];
}

// ─── Internal node factories ──────────────────────────────────────────────────

function makeCiteMarker(keys, html, styleForm = null) {
  return makeInternalMarker('__cite-marker', {
    kwargs: { keys: keys.join(','), html, ...(styleForm ? { style: styleForm } : {}) },
  });
}

// #418: the per-citation FORM set — the rendering modes of the ONE document-wide
// citation style (never a per-cite CSL-style switch; Ariel 2026-07-13). Names per
// the LaTeX axis and APA/Zotero terminology: parenthetical = \citep (default),
// narrative = \citet (APA "narrative citation"), suppress-author = Zotero's
// Suppress Author / Pandoc [-@k]. year-only/author-only bare forms are parked.
const CITE_FORMS = new Set(['parenthetical', 'narrative', 'suppress-author']);

function makeCiteError(keys) {
  return makeInternalMarker('__cite-error', {
    kwargs: { keys: keys.join(',') },
  });
}

// ─── Plugin ───────────────────────────────────────────────────────────────────

/**
 * Unified plugin. Replaces <cite> nodes with resolved markers or error nodes.
 *
 * @returns {(tree: import('mdast').Root, file: import('vfile').VFile) => void}
 */
/**
 * The form a citation is written in (#418), from its `style=` and how many items it holds: one of
 * CITE_FORMS, the default (`parenthetical`) for a style it does not name (`unknown`), and
 * `parenthetical` for a narrative group, since narrative names one work (`group`). Shared with the
 * Pandoc export (#536), which writes the form the render writes.
 *
 * @param {unknown} styleRaw - the citation's `style=`, as authored (undefined when it has none)
 * @param {number} count - how many items it holds
 * @returns {{ form: string, authored: boolean, unknown: boolean, group: boolean }}
 */
export function citationForm(styleRaw, count) {
  let form = 'parenthetical';
  let authored = false;
  let unknown = false;
  if (styleRaw != null) {
    if (CITE_FORMS.has(String(styleRaw))) { form = String(styleRaw); authored = true; }
    else unknown = true;
  }
  const group = form === 'narrative' && count > 1;
  if (group) form = 'parenthetical';
  return { form, authored, unknown, group };
}

export function enscribeCiteResolution({ smartTypography = true } = {}) {
  // A citation's prefix and suffix are words of the sentence (#492): they get the page's typography, which is the
  // pipeline's to turn off (`smartTypography: false`).
  const prose = smartTypography === false ? (text) => text : educateProse;
  return (tree, file) => {
    const citations = file?.data?.[ENSCRIBE_CITATIONS] ?? null;
    const { cite, order } = citations ?? {};
    // The run's citations, in citing order: each one's marker, its citeproc citations and the keys the library holds.
    // A note's counts where the note is marked, since the notes move later (step 11); a box's, where the box stands.
    const record = [];
    const cluster = (citationItems) => ({ citationItems, properties: { noteIndex: 0 } });

    function processCite(node) {
      // #409: the retired custom-text form — pipe/long content on <cite> was silently
      // read as a key list before; it now flags visibly (prefix/suffix carry the intent).
      const contentText = typeof node.content === 'string' ? node.content.trim()
        : Array.isArray(node.content) && node.content.length > 0 ? extractPlainText(node.content, { trim: true })
        : '';
      if (contentText) {
        file?.message?.(`cite-resolution: custom text is not a citation form (use prefix/suffix): "${contentText}"`, node);
        return [makeCiteError([`${contentText} — custom text is not supported; use prefix/suffix`])];
      }

      // #409: parse the interior under the citation item grammar (cite.md). rawArgs is
      // the parser's verbatim capture of the args region; a node without one (synthesized
      // trees) falls back to the legacy key channels.
      let items;
      let malformed = [];
      if (typeof node.rawArgs === 'string' && node.rawArgs.trim() !== '') {
        const parsed = parseCiteInterior(node.rawArgs);
        if (parsed.kind === 'legacy') items = parsed.keys.map((key) => ({ key, prefix: '', locator: '', label: '', suffix: '' }));
        else { items = parsed.items; malformed = parsed.malformed; }
      } else {
        items = extractCiteKeys(node).map((key) => ({ key, prefix: '', locator: '', label: '', suffix: '' }));
      }

      // The kwarg long form (page=/chapter=/…, prefix=, suffix=) merges onto a
      // single-item cite; conflicts and multi-item ambiguity flag, never guess.
      const merged = mergeKwargLocators(items, node.kwargs);
      items = merged.items;
      for (const conflict of merged.conflicts) {
        file?.message?.(`cite-resolution: ${conflict}`, node);
        malformed.push(conflict);
      }
      for (const bad of malformed) {
        file?.message?.(`cite-resolution: malformed citation item (see cite.md's item grammar): "${bad}"`, node);
      }

      const keys = items.map((it) => it.key);

      // #418: resolve the per-citation form. Unknown values are the #401 warned-default
      // (name the kwarg, the value, the accepted set; render parenthetical). narrative is
      // single-work by nature — a multi-key group warns and falls back (split the group
      // to mix forms; one form per <cite>).
      const styleRaw = node.kwargs?.style;
      const { form, authored: formAuthored, unknown, group } = citationForm(styleRaw, items.length);
      if (unknown) {
        file?.message?.(
          `cite-resolution: style="${styleRaw}" is not a recognized citation form — expected ${[...CITE_FORMS].join(', ')}; the default applies`,
          node, 'cite:invalid-style');
      }
      if (group) {
        file?.message?.(
          `cite-resolution: style=narrative is a single-work form — a ${items.length}-key group renders parenthetical (split the group to mix forms)`,
          node, 'cite:narrative-group');
      }

      if (keys.length === 0 && malformed.length === 0) {
        file?.message?.('cite-resolution: <cite> has no keys', node);
        return [makeCiteError(['(empty)'])];
      }
      if (keys.length === 0) {
        // Only malformed items: every one renders its visible marker.
        return malformed.map((bad) => makeCiteError([bad]));
      }

      // #395 D1 (always-renders): no library in scope is not a no-op. The
      // authored keys render the same visible ??cite: …?? marker a missing key
      // gets — one marker system for both failure shapes, never an empty <cite>.
      if (!citations) {
        file?.message?.(`cite-resolution: no <library> in scope for "${keys.join(', ')}"`, node);
        return [makeCiteError(keys)];
      }

      // Partition into found and missing (by each item's key).
      const foundItems = [];
      const missingKeys = [];
      for (const item of items) {
        const entry = cite.data.find(e => e.id === item.key);
        if (entry) foundItems.push(item);
        else missingKeys.push(item.key);
      }
      const foundKeys = foundItems.map((it) => it.key);

      // Warn about missing keys. #539: when the library did not load completely, the key
      // may be in what was lost — point the author to the library-load warnings (they name
      // the source and the line), not to the key.
      const lossNote = citations.incomplete ? ' (the library did not load completely — see the library-load warnings)' : '';
      for (const key of missingKeys) {
        file?.message?.(`cite-resolution: key not found in library: "${key}"${lossNote}`, node);
      }

      // Build replacement nodes.
      const replacements = [];

      if (foundKeys.length > 0) {
        // #409: an item with locator/prefix/suffix flows through citation-js as a full
        // citeproc citation item — the CSL style renders labels, punctuation, and order
        // (Phase 0: 0.7.22 supports this natively); a bare key is an item with its id alone. The suffix is passed
        // as the reader returned it, with the page's typography (prose): it carries its own comma or leading space (#492).
        // The prefix and the suffix are words of the sentence: they get the page's typography, which the typography
        // step cannot give them inside the citation's HTML (#492).
        const prefixOf = (it) => {
          if (!it.prefix) return {};
          const prefix = prose(it.prefix);
          return { prefix: prefix.endsWith(' ') ? prefix : prefix + ' ' };
        };
        const itemProps = (it, extra = {}) => ({
          id: it.key,
          ...(it.locator ? { locator: it.locator, label: it.label || 'page' } : {}),
          ...prefixOf(it),
          ...(it.suffix ? { suffix: prose(it.suffix) } : {}),
          ...extra,
        });
        // The citation's citeproc citations. The narrative form is two (#418), joined with one space once formatted:
        // its author part (author-only, carrying the prefix: "see Doe") and its year part (suppress-author, carrying
        // the locator and suffix: "(1999, p. 42)"); the CSL style owns each part's punctuation. Any other form is one.
        // The bibliography step formats them, with the others of the list that holds them (#763). A style that prints
        // no names, a numbered one, has the author part formatted there by the default style (#863).
        const suppress = form === 'suppress-author';
        const first = foundItems[0];
        const clusters = form === 'narrative'
          ? [
            cluster([{ id: first.key, 'author-only': true, ...prefixOf(first) }]),
            cluster([itemProps({ ...first, prefix: '' }, { 'suppress-author': true })]),
          ]
          : [cluster(foundItems.map((it) => itemProps(it, suppress ? { 'suppress-author': true } : {})))];
        const marker = makeCiteMarker(foundKeys, '', formAuthored ? form : null);
        record.push({ marker, clusters, keys: foundKeys });
        replacements.push(marker);
      }

      if (missingKeys.length > 0) {
        replacements.push(makeCiteError(missingKeys));
      }
      for (const bad of malformed) {
        replacements.push(makeCiteError([bad]));
      }

      // If all keys were missing, replacements = [__cite-error]. Good.
      // If some found, some missing: [__cite-marker, __cite-error]. Visible split.
      return replacements;
    }

    // A box met in the walk: its own run recorded its citations before its notes moved, and the walk takes that
    // record where the box stands; it does not descend the box, whose citations are markers already (#763).
    const takeBox = (box) => { record.push(...(box.minipageCitations ?? [])); return [box]; };
    walkReplace(tree.children, ['cite', 'minipage'], (node) => (isEnscribeTag(node, 'minipage') ? takeBox(node) : processCite(node)));
    if (file?.data) file.data[ENSCRIBE_CITING] = record;
    // The document's first-cited order, from the record. A box's run writes none: its citations join the order where
    // the box stands, when the document takes its record.
    if (order && !file?.data?.[ENSCRIBE_MINIPAGE_SUBRUN]) {
      for (const { keys } of record) for (const key of keys) if (!order.includes(key)) order.push(key);
    }
  };
}
