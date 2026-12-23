// The default host-side editor adapter (#214 — the editor seam from #213), with a small set of
// AUTHORING HELPERS (#212) wired as standard CodeMirror 6 extensions on the factory's `extensions`
// array — the intended #211 extension point. A demonstrative subset (not a full IDE): enough to show
// the editor is a real authoring surface.
//
// The live shell's editor, shipped as a shell-LAYER module rather than hand-copied inline into
// every shell. Per #213, CodeMirror stays HOST-side and OUT of the core engine bundle — so this
// is shipped *alongside* the engine, not folded into it. A shell imports `codeMirrorEditorFactory`
// and passes it to `mountLiveShell` as `editorFactory`; the engine calls it ONLY when editing
// is on, so read mode never loads CodeMirror. A host may pass its own factory instead.
//
// CodeMirror is BUNDLED into the shipped editor asset (not fetched from a CDN): the tsup `editor`
// build inlines the `codemirror` dependency into `dist/editor-codemirror.js`, and the package's
// `./shell/editor-codemirror.js` export ships that bundled file. Every CodeMirror import is a DYNAMIC
// import INSIDE the factory so merely importing this module loads no CodeMirror — tsup inlines the
// dynamically-imported modules (code-splitting off) into the same asset and evaluates them lazily,
// only when the factory is called (i.e. when editing is on). So read mode never pays for CodeMirror. The editor reads
// nothing of the source itself: the engine gives it the source's parts (#815).
// The authoring-helper imports (@codemirror/view, @codemirror/state) are the SAME deduped instances
// `codemirror` bundles, so they compose with `basicSetup` without a second CodeMirror in the graph.
//
// The helpers (#212 + #376 — "just show that they can happen", not the full suite):
//   1. The source's parts, by their construct (#212, #815; notes/specs/source-constructs.md) — the engine finds them
//      in the parse after each pause and gives them through `setPlaces`; the editor marks each with its construct's
//      class, and the theme (default.css) gives each its look: a tag's brackets, name, settings and words, Markdown's
//      marks, a comment, an error.
//   2. `<cite @…` autocomplete (#212) — a completion source offering the document's bibliography keys,
//      scraped from an inline `<library bibtex | @type{key,…}>` block and from citations already in the doc.
//   3. Tag-name completion (#212) — typing `<fi…` suggests common canonical Enscribe tags.
//   4. `<xref @…` cross-reference autocomplete (#376) — offering the document's labeled targets (`#id`s),
//      filtered by the prefix the author typed (`<xref @fig:` → figures, `<xref @sec:` → sections). Mirrors
//      the `<cite @` source — one id-scraping pattern, not two.
//   5. Auto-close wrapping tag pairs (#376) — typing `<b>` / `<i>` inserts the matching
//      close and puts the cursor between, not in literal text, via an input handler.
// The completion sources compose through the one `autocompletion({override:[…]})` array; each returns null
// out of context. The adapter seam (#211) is `mount(el,{value,onChange}) → {destroy(), setValue(), setPlaces()}`; the
// last two are optional, and an editor without `setPlaces` is given no parts.


// ── The tag names offered by helper 3 (a curated common set — a demonstration, not the full vocab) ──
const COMMON_TAGS = [
  'section', 'title', 'author', 'meta', 'abstract',
  'cite', 'xref', 'library', 'bibliography', 'note', 'marginnote',
  'fig', 'figure', 'table', 'code', 'code-block', 'diagram', 'math',
  'data', 'dataset', 'item', 'nav', 'nav-group', 'book-part', 'chapter', 'appendix',
  'theorem', 'lemma', 'corollary', 'proof', 'remark', 'definition',
  'b', 'i', 'term', 'abbr', 'link', 'a',
];

// ── Helper 2's source: the document's bibliography keys ─────────────────────────────────────────────
// Scrapes the CURRENT editor content — the editor adapter only ever has the source text (the citation
// registry the engine computes is not plumbed to it), so the demonstrable, self-contained source is the
// document itself: BibTeX entry keys from an inline `<library bibtex | @type{key, …}>` block, plus keys
// already cited. (An EXTERNAL `<library src="refs.bib">` is not in the editor's text, so its keys are not
// offered — a documented limit of the demo, not a design choice.)
function collectBibKeys(doc) {
  const keys = new Set();
  // BibTeX entry keys: `@article{Smith2020,` → `Smith2020`.
  for (const m of doc.matchAll(/@\w+\s*\{\s*([^,\s{}]+)/g)) keys.add(m[1]);
  // Keys already cited: `<cite @Smith2020>` / `<cite @Smith2020 | …>`.
  for (const m of doc.matchAll(/<cite\s+@([\w:.-]+)/g)) keys.add(m[1]);
  return [...keys];
}

// A CodeMirror completion source: after `<cite @`, offer the document's bibliography keys. Returns null
// when the cursor is not in a `<cite @…` context, so it composes with the tag-name source below.
function citeCompletionSource(context) {
  const before = context.matchBefore(/<cite\s+@[\w:.-]*/);
  if (!before) return null;
  const from = before.from + before.text.lastIndexOf('@') + 1;   // insert after the `@`
  const keys = collectBibKeys(context.state.doc.toString());
  if (keys.length === 0) return null;
  return {
    from,
    options: keys.map((k) => ({ label: k, type: 'variable', detail: 'citation' })),
    validFor: /^[\w:.-]*$/,
  };
}

// ── Helper 4's source (#376): the document's LABELED TARGETS (`#id`s) ───────────────────────────────
// The mirror of collectBibKeys for cross-references: a labeled target is a `#id` sigil on a `<fig>` /
// `<figure>` / `<section>` / `<# … #>` / exhibit / `<table>` / equation, etc. — e.g. `<figure #fig:elephant …>`,
// referenced as `<xref @fig:elephant>`. Scrape every `#id` in the current editor text (same self-contained
// approach as the bib-key source; a target defined outside the editor text is not offered). One pattern for
// both `<cite @` and `<xref @`, not two.
const XREF_KIND = {
  fig: 'figure', sec: 'section', eqn: 'equation', eq: 'equation', tab: 'table', tbl: 'table', lst: 'listing',
  thm: 'theorem', lem: 'lemma', cor: 'corollary', def: 'definition', rem: 'remark', note: 'note',
  mp: 'minipage', term: 'term', music: 'music',
};
function collectLabelIds(doc) {
  const ids = new Set();
  // `#id` sigils — `#fig:elephant`, `#sec:intro`, `#eqn:newton`, … (a leading letter, then id chars).
  for (const m of doc.matchAll(/#([A-Za-z][\w:.-]*)/g)) ids.add(m[1]);
  return [...ids];
}

// A CodeMirror completion source: after `<xref @`, offer the document's labeled targets. CodeMirror filters
// the list by what the author types after `@`, so `<xref @fig:` narrows to the figure ids, `<xref @sec:` to the
// sections, etc. Returns null outside the `<xref @…` context, so it composes with the sources around it.
function xrefCompletionSource(context) {
  const before = context.matchBefore(/<xref\s+@[\w:.-]*/);
  if (!before) return null;
  const from = before.from + before.text.lastIndexOf('@') + 1;   // insert after the `@`
  const ids = collectLabelIds(context.state.doc.toString());
  if (ids.length === 0) return null;
  return {
    from,
    options: ids.map((id) => ({ label: id, type: 'variable', detail: XREF_KIND[id.split(':')[0]] || 'label' })),
    validFor: /^[\w:.-]*$/,
  };
}

// A CodeMirror completion source: after `<` (a tag opener) offer common canonical tag names. Fires on
// `<x…` (or an explicit request on a bare `<`); it does NOT fire in the `<cite @…` / `<xref @…` key contexts
// above (that text has no `<tagname` ending at the cursor), so the sources never collide.
function tagCompletionSource(context) {
  const before = context.matchBefore(/<\/?[\w-]*/);
  if (!before) return null;
  if (before.text === '<' && !context.explicit) return null;    // don't pop the whole list on a bare `<`
  const from = before.from + (before.text.startsWith('</') ? 2 : 1);
  return {
    from,
    options: COMMON_TAGS.map((t) => ({ label: t, type: 'type' })),
    validFor: /^[\w-]*$/,
  };
}

// ── The source's parts, from the parse (#815) ───────────────────────────────────────────────────────
// The editor reads nothing of the source itself. After each pause the engine runs the reading stage on the text and
// gives the parts it finds (`setPlaces`, below; notes/specs/delivery-modes.md, "One control"; source-constructs.md):
// each `{ kind, from, to }`. The editor marks each with its construct's class, `enscribe-source-<kind>`, and the theme
// gives each its look (default.css): no colour is written here. Between two pauses the parts move with the text.

/**
 * The parts the help that closes a tag stays out of: words that are not Enscribe's writing. Code and mathematics, a
 * tag's or Markdown's; a tag's data rows (`<csv>` and `<table csv>` alike); and another language (a diagram).
 */
const LITERAL = new Set(['tag-code', 'tag-math', 'tag-data', 'tag-language', 'md-code', 'md-math']);

/**
 * The parts in the editor's state: given by the engine (`given`), moved with every change between two pauses, and
 * drawn: each as a mark with its construct's class, and the theme's background behind a whole tag in a layer under the
 * text, so that a selection is seen over it.
 */
function makePlaces({ EditorView, StateField, StateEffect, Decoration, layer, RectangleMarker }) {
  const given = StateEffect.define();
  const looks = new Map();
  const look = (kind) => {
    if (!looks.has(kind)) looks.set(kind, Decoration.mark({ class: `enscribe-source-${kind}` }));
    return looks.get(kind);
  };
  const drawn = (parts, length) => Decoration.set(parts.filter((p) => p.from < p.to && p.to <= length).map((p) => look(p.kind).range(p.from, p.to)), true);
  const field = StateField.define({
    create: () => ({ parts: [], decorations: Decoration.none }),
    update(value, tr) {
      for (const effect of tr.effects) if (effect.is(given)) return { parts: effect.value, decorations: drawn(effect.value, tr.state.doc.length) };
      if (!tr.docChanged) return value;
      // What is typed at a part's edge is not the part's: it takes no look until the next pause.
      const parts = value.parts.map((p) => ({ ...p, from: tr.changes.mapPos(p.from, 1), to: tr.changes.mapPos(p.to, -1) })).filter((p) => p.from < p.to);
      return { parts, decorations: value.decorations.map(tr.changes) };
    },
    provide: (f) => EditorView.decorations.from(f, (value) => value.decorations),
  });
  const background = layer({
    above: false,
    class: 'enscribe-source-layer',
    update: (u) => u.docChanged || u.viewportChanged || u.geometryChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(given))),
    markers(view) {
      const box = view.scrollDOM.getBoundingClientRect();
      const left = box.left - view.scrollDOM.scrollLeft;
      const top = box.top - view.scrollDOM.scrollTop;
      return [...view.contentDOM.querySelectorAll('.enscribe-source-tag')].flatMap((el) =>
        [...el.getClientRects()].map((r) => new RectangleMarker('enscribe-source-tag-back', r.left - left, r.top - top, r.width, Math.ceil(r.height) + 1)));   // over the next line's edge: no seam
    },
  });
  return { given, field, extension: [field, background] };
}

// ── Helper 5 (#376): auto-close a few wrapping tags, cursor between ──────────────────────────────────
// The wrap tags that auto-close: `<b>`, `<i>` → `<b>|</b>`, `<i>|</i>` (`|` = cursor). Everything else is left to the author.
const AUTO_WRAP = ['b', 'i'];

/**
 * Build the auto-close input handler (helper 5): when the author types the `>` that completes one of the
 * wrapping tags (`<b>` / `<i>`), insert the matching close and put the cursor between.
 * Unobtrusive — it fires only when the two chars before the `>` are exactly `<X`, only where that `<` starts a word
 * (at the start of the text or a line, after a space, or after another tag's `>`: so `` `<b> ``, a tag written about
 * in code, and `(<b>` do not close), only at a natural boundary after it (end-of-line / whitespace / another tag, so
 * it never splits mid-text), never in literal text, and never when a close already follows (so it can't double one).
 */
function makeAutoClose({ EditorView, places }) {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== '>') return false;
    const two = view.state.sliceDoc(Math.max(0, from - 2), from);
    if (two.length !== 2 || two[0] !== '<' || !AUTO_WRAP.includes(two[1])) return false;
    const tag = two[1];
    const before = view.state.sliceDoc(Math.max(0, from - 3), from - 2);
    if (before && !/^[\s>]$/.test(before)) return false;        // its `<` starts a word — don't close mid-word
    // Not in words that are not Enscribe's writing (LITERAL), by the parts of the last pause: in code typed since then, it may close one.
    if (view.state.field(places.field).parts.some((p) => LITERAL.has(p.kind) && from - 2 >= p.from && from - 2 < p.to)) return false;
    const after = view.state.sliceDoc(from);
    if (after.replace(/^\s*/, '').startsWith(`</${tag}>`)) return false; // a close already follows — don't double
    if (after && !/^[\s<]/.test(after)) return false;           // only at a boundary — don't split mid-text
    view.dispatch({ changes: { from, to, insert: `></${tag}>` }, selection: { anchor: from + 1 } });
    return true;
  });
}

/**
 * Build the default editor adapter: lazily load the BUNDLED CodeMirror 6 (+ the authoring helpers, #212)
 * and turn a mount element into an editor. Matches the #211 adapter seam —
 * `mount(el, {value, onChange}) → {destroy(), setValue(next)}` — reporting every document change through
 * `onChange`; `setValue` (#430) is an optional engine→editor push the document-tier settings use.
 *
 * @returns {Promise<{ mount: (el: Element, opts: { value: string, onChange: (source: string) => void }) => { destroy(): void } }>}
 */
export async function codeMirrorEditorFactory() {
  // All CodeMirror imports are dynamic + inside the factory (read mode loads nothing). @codemirror/view
  // and @codemirror/state resolve to the SAME modules `codemirror` bundles (deduped in node_modules), so
  // the helper extensions compose with basicSetup without a second CodeMirror instance.
  const { EditorView, basicSetup } = await import('codemirror');
  const { Decoration, RectangleMarker, layer, keymap } = await import('@codemirror/view');
  const { StateField, StateEffect } = await import('@codemirror/state');
  const { autocompletion } = await import('@codemirror/autocomplete');
  const { indentWithTab } = await import('@codemirror/commands');

  const places = makePlaces({ EditorView, StateField, StateEffect, Decoration, layer, RectangleMarker });   // helper 1 (#815)
  const autoClose = makeAutoClose({ EditorView, places });      // helper 5 (#376)
  // Provide the helper completion sources via `override` — the explicit source list autocompletion honours.
  // basicSetup already adds `autocompletion()`; the completion StateField is a shared singleton, so this
  // second config does not duplicate the machinery — it just supplies the sources. Each source returns null
  // outside its context, so they compose (cite keys after `<cite @`, target ids after `<xref @`, tag names
  // after `<tag…`).
  const completion = autocompletion({ override: [citeCompletionSource, xrefCompletionSource, tagCompletionSource] });

  return {
    mount(el, { value, onChange }) {
      const view = new EditorView({
        doc: value,
        parent: el,
        extensions: [
          basicSetup,
          // Tab INDENTS / Shift-Tab DEDENTS (insert one indent unit at the cursor, or shift the
          // selected lines). Without this, `basicSetup` leaves Tab to the browser default — which
          // MOVES FOCUS OUT of the editor, so an author cannot indent code inside a <code-block> or
          // a continuation/sub-point inside a <list> at all (the "code-block doesn't work" / "indent
          // in a list breaks" reports — the render was always correct; the editor gave no way to type
          // the indentation). The accepted tradeoff is that Tab no longer tabs out of the editor for
          // keyboard navigation; the escape hatch is Esc-then-Tab (CodeMirror's default). The render
          // path is untouched, so live≡static holds: the editor now lets you AUTHOR the indentation
          // the renderer already preserves.
          keymap.of([indentWithTab]),
          places.extension,            // helper 1: the source's parts, from the parse (#815)
          completion,                  // helpers 2 + 3 + 4 (cite / cross-reference / tag-name completion)
          autoClose,                   // helper 5 (auto-close wrapping tag pairs)
          EditorView.lineWrapping,
          EditorView.updateListener.of((u) => { if (u.docChanged) onChange(u.state.doc.toString()); }),
        ],
      });
      return {
        destroy() { view.destroy(); },
        // #430: replace the WHOLE document — the settings panel's document tier rewrites the <config>
        // block and pushes the new source here so the source pane reflects it. A full-doc transaction
        // fires the updateListener → onChange, so the engine's currentSource stays in sync and the
        // preview re-renders through the SAME path a keystroke uses (no divergent state). A no-op guard
        // skips an identical replace so it never churns undo history.
        setValue(next) {
          const cur = view.state.doc.toString();
          if (next === cur) return;
          view.dispatch({ changes: { from: 0, to: cur.length, insert: next } });
        },
        // #815: the text the editor holds, which the parts' places count in: its line endings are its own (one
        // character each, as CodeMirror keeps them), whatever the file's are.
        text() {
          return view.state.doc.toString();
        },
        // #815: the source's parts, `{ kind, from, to }` in that text, which the engine finds after each pause
        // (readSourceConstructs).
        setPlaces(parts) {
          view.dispatch({ effects: places.given.of(parts) });
        },
      };
    },
  };
}
