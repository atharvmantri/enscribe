// Sidenote render mode (#33, part 1) — a display-only HTML projection that
// relocates each numbered note's CONTENT into a margin column beside its marker.
//
// Display-only by construction: this runs on the HAST, in the compiler, only
// when the document is in margin mode (note-position=margin). The mdast tree is never
// touched — the bottom <note-list> that note-placement builds stays in place —
// so the numbering and the JATS export are byte-identical, and the bottom list
// remains as the below-breakpoint (mobile) fallback. The pass:
//
//   1. reads each note's rendered content from the bottom
//      <note-list><ol><li id=ID>…</li></ol></note-list> (dropping the way back and the space before it),
//   2. inserts a <sidenote> carrying a copy of that content
//      right after the matching inline marker <sup data-note-id=ID>, and marks the
//      <li> it was copied from (`in-margin`),
//   3. marks the layout wrapper `.enscribe-layout--margin` (reusing
//      enscribe's `.enscribe-layout--*` chrome; creating the wrapper if applyToc
//      did not already make one).
//
// The margin styles (assets/margin-css.js) float the copy into the margin near its marker
// on wide screens and hide the entry it was copied from, and no other (#773: no note is
// hidden, notes/specs/sidenotes.md); below the breakpoint they hide the copies and the
// whole list stands — the existing footnote rendering. The marker
// and number are left exactly as the default footnote rendering emits them.
//
// Off (default 'bottom') this is never called → byte-identical output.

const el = (tagName, properties, children) => ({ type: 'element', tagName, properties, children });

/** Deep-clone a hast subtree. hast nodes are plain JSON (no functions). */
function clone(node) {
  return JSON.parse(JSON.stringify(node));
}

function hasClass(node, name) {
  const c = node?.properties?.className;
  return Array.isArray(c) && c.includes(name);
}

// The HTML start tags a spec-conformant parser force-closes an open <p> on (the
// p-in-button-scope rule, WHATWG §13.2.6.4.7). The sidenote clone is injected INSIDE the
// host paragraph (the Tufte inline-float anchor), so any of these inside the clone would
// make a real browser close the paragraph — and the <sidenote> with it — EJECTING the
// note body into the main flow. That was the margin-note regression: the serialized HTML
// looked right, every string-level test passed, and every browser tore it apart.
const P_CLOSERS = new Set([
  'address', 'article', 'aside', 'blockquote', 'details', 'div', 'dl', 'fieldset',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header',
  'hgroup', 'hr', 'main', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'summary', 'table', 'ul',
]);

/** Does any descendant carry a tag the parser would close a <p> on? */
function containsPCloser(nodes) {
  for (const n of nodes ?? []) {
    if (n.type === 'element' && (P_CLOSERS.has(n.tagName) || containsPCloser(n.children))) return true;
  }
  return false;
}

/**
 * Make a note's copied content legal PHRASING content, so the inline clone survives a
 * real HTML parse: unwrap each direct-child <p> to its inline children, joining
 * consecutive paragraphs with a double <br> (the visual paragraph break, phrasing-legal).
 * A prose note renders as <p><sup>N</sup> inline… <a>↩</a></p> in the bottom list (#816), so this is a
 * total transform for a note of prose; the arrow back is left out after it (withoutWayBack).
 */
function phrasingSafe(content) {
  const out = [];
  let sawParagraph = false;
  for (const node of content) {
    if (node.type === 'element' && node.tagName === 'p') {
      if (sawParagraph) out.push(el('br', {}, []), el('br', {}, []));
      out.push(...(node.children ?? []));
      sawParagraph = true;
    } else {
      out.push(node);
    }
  }
  return out;
}

/**
 * A note's copied words without the way back to the text, which ends the note's last paragraph (#816), and without the
 * space that stands before it: that space belongs to the way back, not to the note. The copy stands in the line of
 * text, where the space after the marker follows it; ending in a space of its own, it would take that one, since one
 * space is kept where two meet, and leave the words after the note glued to it (sidenotes.md, "Render"; #790).
 */
function withoutWayBack(content) {
  const out = content.filter((c) => !(c.type === 'element' && c.tagName === 'a' && hasClass(c, 'note-backref')));
  if (out.length === content.length) return out;
  // The space may be a text of its own, or the end of the note's last words; spaces between the list entry's parts
  // may stand after it too.
  while (out.length && out[out.length - 1].type === 'text' && !out[out.length - 1].value.trim()) out.pop();
  const last = out[out.length - 1];
  if (last?.type === 'text') out[out.length - 1] = { ...last, value: last.value.replace(/\s+$/, '') };
  return out;
}

/**
 * Collect id → { content, li } from the bottom <note-list>. Each note's content
 * is the <li>'s children without the way back to the text and the space before it
 * (withoutWayBack), which have no place in the margin copy.
 */
function collectNotes(node, entries, all, warn) {
  if (node.type === 'element' && node.tagName === 'note-list') {
    for (const ol of node.children ?? []) {
      if (ol.type !== 'element' || ol.tagName !== 'ol') continue;
      for (const li of ol.children ?? []) {
        if (li.type !== 'element' || li.tagName !== 'li' || !li.properties?.id) continue;
        // Per-note margin (#333): when not projecting every note (doc default is
        // not note-position=margin), relocate only the margin notes — the ones
        // flagged sidenote-fallback (placement=margin). When `all`, the document
        // note-position=margin relocates every numbered note regardless.
        if (!all && !hasClass(li, 'sidenote-fallback')) continue;
        // The clone lives INSIDE the host paragraph, so it must be phrasing content: unwrap
        // the copied <p>s (see phrasingSafe). A body that STILL carries a p-closing block
        // after the unwrap (a list, a code block) cannot be
        // projected without a real parser destroying the paragraph — skip relocating it
        // (its content stays in the bottom note-list) and say so, never silently.
        const content = withoutWayBack(phrasingSafe((li.children ?? []).map(clone)));
        if (containsPCloser(content)) {
          warn?.(
            `note "${li.properties.id}": its body carries block content that cannot be projected ` +
            `into the inline margin copy (a real HTML parser would eject it from the paragraph); ` +
            `the note stays in the bottom note-list only`,
          );
          continue;
        }
        entries.set(li.properties.id, { content, li });
      }
    }
    return; // note-lists do not nest
  }
  for (const c of node.children ?? []) collectNotes(c, entries, all, warn);
}

/**
 * Insert a margin <sidenote> right after each inline marker
 * <sup data-note-id=ID> whose id is in `entries`, and mark the entry. Not in a table: it is
 * a box of its own, which scrolls, so a copy would not reach the margin (the note stays in
 * the list). Returns whether a copy was placed.
 */
function injectSpans(node, entries) {
  const kids = node.children;
  if (!Array.isArray(kids) || node.tagName === 'table') return false;
  let placed = false;
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i];
    placed = injectSpans(c, entries) || placed;
    if (
      c.type === 'element' &&
      c.tagName === 'sup' &&
      c.properties?.dataNoteId != null &&
      entries.has(c.properties.dataNoteId)
    ) {
      const { content, li } = entries.get(c.properties.dataNoteId);
      li.properties.className = [...(li.properties.className ?? []), 'in-margin'];
      kids.splice(i + 1, 0, el('sidenote', {}, content));
      i++; // step past the <sidenote> just inserted
      placed = true;
    }
  }
  return placed;
}

/**
 * Mark the document's layout wrapper as a margin layout
 * (`.enscribe-layout--margin`) — the shared column the margin notes float into
 * (#33). If applyToc already wrapped the document element, add the class to that
 * wrapper (so a ToC + margin content co-mark one wrapper); otherwise wrap the
 * document element (article/book) the same way applyToc does.
 *
 * Exported and factored out of relocation so the caller marks the layout once,
 * after applySidenotes reports that at least one note moved into the column.
 */
export function markMarginLayout(hast) {
  const kids = hast.children ?? [];
  const layout = kids.find((c) => c.type === 'element' && hasClass(c, 'enscribe-layout'));
  if (layout) {
    if (!hasClass(layout, 'enscribe-layout--margin')) {
      layout.properties.className = [...(layout.properties.className ?? []), 'enscribe-layout--margin'];
    }
    return;
  }
  const idx = kids.findIndex(
    (c) => c.type === 'element' && (c.tagName === 'article' || c.tagName === 'book'),
  );
  if (idx === -1) return;
  const docEl = kids[idx];
  kids[idx] = el('div', { className: ['enscribe-layout', 'enscribe-layout--margin'] }, [
    el('main', { className: ['enscribe-body'] }, [docEl]),
  ]);
}

/**
 * Relocate numbered-note content into the margin: inject a margin <span> beside
 * each marker. Returns true if any note was relocated.
 *
 * `all` selects the scope (#333): when true (document note-position=margin) every
 * numbered note is relocated; when false only the margin notes (placement=margin,
 * flagged sidenote-fallback) are — so a per-note `<note position=margin>` lands in
 * the margin even on a default (bottom) document.
 *
 * Does NOT mark the layout — the caller calls markMarginLayout when this returns
 * true, establishing the shared margin column (#33 part 2 factored the marking out
 * of relocation).
 *
 * @param {import('hast').Root} hast
 * @param {{ all?: boolean }} [opts]
 * @returns {boolean} true if any note was relocated (false → nothing to relocate)
 */
export function applySidenotes(hast, { all = false, warn } = {}) {
  const entries = new Map();
  collectNotes(hast, entries, all, warn);
  return entries.size > 0 && injectSpans(hast, entries);
}
