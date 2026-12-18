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
// import INSIDE the factory so merely importing this module still loads nothing — tsup inlines the
// dynamically-imported modules (code-splitting off) into the same asset and evaluates them lazily,
// only when the factory is called (i.e. when editing is on). So read mode never pays for CodeMirror.
// The authoring-helper imports (@codemirror/view, @codemirror/state) are the SAME deduped instances
// `codemirror` bundles, so they compose with `basicSetup` without a second CodeMirror in the graph.
//
// The helpers (#212 + #376 — "just show that they can happen", not the full suite):
//   1. Enscribe-tag syntax highlighting (#212) — a ViewPlugin of muted decorations over the tag chrome
//      (`<tag`, sigils `#.@+`, attrs, `|`, `>`), rendered LIGHTER than the prose so tags are legible
//      but not distracting (and, after an import, show where the enscribe tags are). Literal text has none
//      of them, and the page's background for code behind it (#776).
//   2. `<cite @…` autocomplete (#212) — a completion source offering the document's bibliography keys,
//      scraped from an inline `<library bibtex | @type{key,…}>` block and from citations already in the doc.
//   3. Tag-name completion (#212) — typing `<fi…` suggests common canonical Enscribe tags.
//   4. `<ref @…` cross-reference autocomplete (#376) — offering the document's labeled targets (`#id`s),
//      filtered by the prefix the author typed (`<ref @fig:` → figures, `<ref @sec:` → sections). Mirrors
//      the `<cite @` source — one id-scraping pattern, not two.
//   5. Auto-close wrapping tag pairs (#376) — typing `<b>` / `<i>` inserts the matching
//      close and puts the cursor between, not in literal text, via an input handler.
// The completion sources compose through the one `autocompletion({override:[…]})` array; each returns null
// out of context. The `mount(el,{value,onChange}) → {destroy()}` adapter seam (#211) is unchanged.

import { VERBATIM_KINDS } from '../core/dsl-registry.js';

// ── The tag names offered by helper 3 (a curated common set — a demonstration, not the full vocab) ──
const COMMON_TAGS = [
  'section', 'title', 'author', 'meta', 'abstract',
  'cite', 'ref', 'library', 'bibliography', 'note', 'marginnote',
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
// referenced as `<ref @fig:elephant>`. Scrape every `#id` in the current editor text (same self-contained
// approach as the bib-key source; a target defined outside the editor text is not offered). One pattern for
// both `<cite @` and `<ref @`, not two.
const REF_KIND = {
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

// A CodeMirror completion source: after `<ref @`, offer the document's labeled targets. CodeMirror filters
// the list by what the author types after `@`, so `<ref @fig:` narrows to the figure ids, `<ref @sec:` to the
// sections, etc. Returns null outside the `<ref @…` context, so it composes with the sources around it.
function refCompletionSource(context) {
  const before = context.matchBefore(/<ref\s+@[\w:.-]*/);
  if (!before) return null;
  const from = before.from + before.text.lastIndexOf('@') + 1;   // insert after the `@`
  const ids = collectLabelIds(context.state.doc.toString());
  if (ids.length === 0) return null;
  return {
    from,
    options: ids.map((id) => ({ label: id, type: 'variable', detail: REF_KIND[id.split(':')[0]] || 'label' })),
    validFor: /^[\w:.-]*$/,
  };
}

// A CodeMirror completion source: after `<` (a tag opener) offer common canonical tag names. Fires on
// `<x…` (or an explicit request on a bare `<`); it does NOT fire in the `<cite @…` / `<ref @…` key contexts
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

// ── Where the text is literal (#776) ────────────────────────────────────────────────────────────────
// One rule, asked by the colours, the background and the closing of tags. It reads the text once, as the parser does
// (notes/specs/delivery-modes.md, "In the source …"; test/editor-literal.test.js compares the two).

/** The elements and the sigils whose content the parser reads as it stands: its own table names them, code and math. */
export const LITERAL_ELEMENTS = [...VERBATIM_KINDS.keys()].filter((name) => /^[a-z]/.test(name));
const SIGILS = [...VERBATIM_KINDS.keys()].filter((name) => !LITERAL_ELEMENTS.includes(name)).sort((a, b) => b.length - a.length);

const PARAGRAPH_ENDS = String.raw`\n[ \t]*(?:\n|[-*+][ \t]|\d+[.)][ \t])`;
// What begins literal text, or is read whole so that nothing begins inside it.
const OPENS = new RegExp([
  String.raw`\\[^]`,                                                                  // an escaped character
  String.raw`<!--[^]*?-->`,                                                           // a comment
  String.raw`^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*(?<fence>${'`{3,}'}|~{3,})[^${'`'}\n]*$`,   // a fence, in a list or a quotation too
  `<(?<sigil>${SIGILS.map((sigil) => sigil.replaceAll('$', '\\$')).join('|')})`,            // a sigil of code or math
  '(?<ticks>`+)',
  String.raw`<(?<name>[A-Za-z][\w-]*)(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|[^"'${'`'}<>|\n]|\n(?![ \t]*\n))*(?<edge>[|>])`,   // a tag, to its | or >
].join('|'), 'gm');
// What a tag with a bar holds, to its own `>`: past an escaped one, and past those of the sigils and tags in it.
const BAR_HOLDS = /(?:\\[^]|<(\$\$?|`(?:``)?)[^]*?\1>|<[A-Za-z][^<>]*>|<|[^<>\\]+)*/y;

/**
 * The places where `text` is literal, in order, none inside another: `code` in backticks, a fenced block, a sigil of
 * code or math, and what a long element of LITERAL_ELEMENTS holds, or a math one with a bar. Marks of code belong to
 * it; tags do not. A block is whole lines. What has no end yet: a block goes on to the end of the text, anything else
 * to the end of its line. Math is marked: nothing begins in it, but the page does not show it as code.
 * @param {string} text
 * @returns {{from: number, to: number, math: boolean}[]}
 */
export function literalPlaces(text) {
  const places = [];
  OPENS.lastIndex = 0;
  for (let opens; (opens = OPENS.exec(text));) {
    const { fence, sigil, ticks, name, edge } = opens.groups;
    const after = OPENS.lastIndex;
    const find = (what) => { const closes = new RegExp(what, 'gm'); closes.lastIndex = after; return closes.exec(text); };
    const lineEnd = text.indexOf('\n', after) === -1 ? text.length : text.indexOf('\n', after);
    const beginsLine = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*$/.test(text.slice(text.lastIndexOf('\n', opens.index - 1) + 1, opens.index));
    const math = VERBATIM_KINDS.get(sigil ?? name) === 'math';
    let from = opens.index;
    let to;
    if (fence) {
      const end = find(`^[ \\t>]*${fence[0]}{${fence.length},}[ \\t]*(?:\\n|(?![^]))`);
      to = end ? end.index + end[0].length : text.length;
    } else if (sigil) {
      const end = text.indexOf(`${sigil}>`, after);
      const cell = sigil.length > 1 && beginsLine;
      if (end === -1) to = cell ? text.length : lineEnd;
      else to = end + sigil.length + 1 + (cell && text[end + sigil.length + 1] === '\n' ? 1 : 0);
    } else if (ticks) {
      const end = find(`(?<!\`)${ticks}(?!\`)|${PARAGRAPH_ENDS}`);
      to = end?.[0] === ticks ? end.index + ticks.length : lineEnd;
    } else if (edge === '>' && LITERAL_ELEMENTS.includes(name) && !opens[0].endsWith('/>')) {
      // At the start of a line the element goes to its first closer; in a line, the closer stands in the paragraph.
      const closer = `</${name}>`;
      const end = find(beginsLine ? closer : `${closer}|${PARAGRAPH_ENDS}`);
      const alone = !text.slice(after, lineEnd).trim();
      if (alone) from = Math.min(lineEnd + 1, text.length); else from = after;
      if (end?.[0] !== closer) to = beginsLine && alone ? text.length : lineEnd;
      else {
        const line = text.lastIndexOf('\n', end.index) + 1;         // the closer's own line is not literal
        to = text.slice(line, end.index).trim() ? end.index : Math.max(line, from);
      }
    } else if (edge === '|' && math) {
      BAR_HOLDS.lastIndex = from = after;
      to = after + BAR_HOLDS.exec(text)[0].length;
      if (text[to] !== '>') to = lineEnd;
    } else continue;
    if (to > from) places.push({ from, to, math });
    OPENS.lastIndex = Math.max(to, after);
  }
  return places;
}

/** The literal places of the text in the editor, found again when it changes; and the background behind them. */
function makeLiteral({ EditorView, layer, RectangleMarker, StateField }) {
  const places = StateField.define({
    create: (state) => literalPlaces(state.doc.toString()),
    update: (found, tr) => (tr.docChanged ? literalPlaces(tr.newDoc.toString()) : found),
  });
  // The highlighter marks them (`cm-esc-literal`). The background is a layer under them, not a style of theirs: the
  // editor draws the selection behind the text too, and it must be seen over the background.
  const background = layer({
    above: false,
    class: 'cm-esc-literal-layer',
    update: (u) => u.docChanged || u.viewportChanged,
    markers(view) {
      const box = view.scrollDOM.getBoundingClientRect();
      const left = box.left - view.scrollDOM.scrollLeft;
      const top = box.top - view.scrollDOM.scrollTop;
      return [...view.contentDOM.querySelectorAll('.cm-esc-literal')].flatMap((el) =>
        [...el.getClientRects()].map((r) => new RectangleMarker('cm-esc-literal-back', r.left - left, r.top - top, r.width, Math.ceil(r.height) + 1)));   // over the next line's edge: no seam
    },
  });
  return { places, extension: [places, background, EditorView.baseTheme({ '.cm-esc-literal-back': { background: 'var(--enscribe-bg-code)' } })] };
}

/**
 * Build the enscribe-tag syntax highlighter (helper 1): a ViewPlugin whose decorations mark the tag
 * CHROME — the `<tag` opener, sigils (`#id .class @ref +flag`), attribute name=value, the `|` content
 * separator, and the `>` closer — leaving the CONTENT (prose after `|`) undecorated so it keeps the
 * prose colour. A small state machine over the doc tracks tag nesting and the pre/post-`|` regions;
 * inline math `$…$` is skipped so a `<` inside math does not read as a tag, and so is literal text. The
 * theme colours the marks LIGHTER than the prose (Ariel's preference). Built with the injected CodeMirror
 * ctors so this module still loads nothing until the factory runs.
 */
function makeTagHighlighter({ Decoration, ViewPlugin, RangeSetBuilder, EditorView, literal }) {
  const marks = {
    tag: Decoration.mark({ class: 'cm-esc-tag' }),      // `<tag`, `>`
    sigil: Decoration.mark({ class: 'cm-esc-sigil' }),  // `#id .class @ref +flag`
    attr: Decoration.mark({ class: 'cm-esc-attr' }),    // `name=`
    string: Decoration.mark({ class: 'cm-esc-string' }),// `"…"` / `'…'`
    pipe: Decoration.mark({ class: 'cm-esc-pipe' }),    // `|`
    literal: Decoration.mark({ class: 'cm-esc-literal' }),
    literalLine: Decoration.line({ class: 'cm-esc-literal' }),
  };
  const TAG_OPEN = /^<\/?[A-Za-z][\w-]*/;

  function buildDecorations(view) {
    const b = new RangeSetBuilder();
    const text = view.state.doc.toString();
    const n = text.length;
    const stack = [];                                   // { content: boolean } per open tag
    const places = view.state.field(literal.places);
    let place = 0;                                      // the next literal place
    let i = 0;
    const add = (from, len, mark) => { if (len > 0) b.add(from, from + len, mark); };
    while (i < n) {
      while (places[place]?.to <= i) place++;
      if (places[place]?.from <= i) {
        const { from, to, math } = places[place];
        for (let at = from; at < to && !math;) {        // a whole line of it, or the piece that stands in this line
          const end = text.indexOf('\n', at);
          const whole = (at === 0 || text[at - 1] === '\n') && end !== -1 && end < to;
          if (whole) b.add(at, at, marks.literalLine);
          else b.add(at, end === -1 ? to : Math.min(end, to), marks.literal);
          at = end === -1 ? to : end + 1;
        }
        i = to;
        continue;
      }
      const top = stack[stack.length - 1];
      const inHead = top && !top.content;               // inside a tag, before its `|`
      const c = text[i];
      // Inline math: skip a same-line `$…$` at the prose/content level so a `<` inside math is not read
      // as a tag. (Only when NOT in a tag head — a `$` inside attributes is left alone.)
      if (c === '$' && !inHead) {
        const close = text.indexOf('$', i + 1);
        const nl = text.indexOf('\n', i + 1);
        if (close > i && (nl === -1 || nl > close)) { i = close + 1; continue; }
      }
      if (c === '<') {
        const m = TAG_OPEN.exec(text.slice(i, i + 48));
        if (m) { add(i, m[0].length, marks.tag); stack.push({ content: false }); i += m[0].length; continue; }
        i++; continue;
      }
      if (!top) { i++; continue; }                      // prose outside any tag
      if (top.content) {                                // content region (prose); only `>` closes
        if (c === '>') { add(i, 1, marks.tag); stack.pop(); }
        i++; continue;
      }
      // inside a tag head
      if (c === '>') { add(i, 1, marks.tag); stack.pop(); i++; continue; }
      if (c === '|') { add(i, 1, marks.pipe); top.content = true; i++; continue; }
      if (c === '#' || c === '.' || c === '@' || c === '+') {
        const m = /^[#.@+][\w:.-]*/.exec(text.slice(i, i + 64));
        if (m && m[0].length > 1) { add(i, m[0].length, marks.sigil); i += m[0].length; continue; }
        i++; continue;
      }
      if (c === '"' || c === "'") {
        // A quoted value, read on one line as the grammar reads it: \" (its own quote) and \\ are one unit (#573).
        let j = i + 1;
        while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' && (text[j + 1] === c || text[j + 1] === '\\') ? 2 : 1;
        if (text[j] === c) { add(i, j - i + 1, marks.string); i = j + 1; continue; }
        i++; continue;
      }
      const am = /^[A-Za-z][\w-]*(?=\s*=)/.exec(text.slice(i, i + 48));
      if (am) { add(i, am[0].length, marks.attr); i += am[0].length; continue; }
      if (c === '=') { add(i, 1, marks.attr); i++; continue; }
      i++;
    }
    return b.finish();
  }

  const plugin = ViewPlugin.fromClass(
    class {
      constructor(view) { this.decorations = buildDecorations(view); }
      update(u) { if (u.docChanged) this.decorations = buildDecorations(u.view); }
    },
    { decorations: (v) => v.decorations },
  );

  // Muted palette — the tag chrome sits LIGHTER than the prose so the writing stays prominent. Mid-greys
  // read as "less emphatic than prose" on both a light and a dark editor; sigils get a faint blue tint so
  // ids/classes/refs stay scannable. Tunable — this is a demonstration of the capability, not a final theme.
  const theme = EditorView.baseTheme({
    '.cm-esc-tag': { color: '#8a8f98' },
    '.cm-esc-sigil': { color: '#6f8fb0' },
    '.cm-esc-attr': { color: '#8a8f98' },
    '.cm-esc-string': { color: '#8a8f98' },
    '.cm-esc-pipe': { color: '#b0b4bb' },
    '&dark .cm-esc-tag': { color: '#7d828b' },
    '&dark .cm-esc-sigil': { color: '#8098b6' },
    '&dark .cm-esc-attr': { color: '#7d828b' },
    '&dark .cm-esc-string': { color: '#7d828b' },
    '&dark .cm-esc-pipe': { color: '#6c7079' },
  });

  return [plugin, theme];
}

// ── Helper 5 (#376): auto-close a few wrapping tags, cursor between ──────────────────────────────────
// The wrap tags that auto-close: `<b>`, `<i>` → `<b>|</b>`, `<i>|</i>` (`|` = cursor). Everything else is left to the author.
const AUTO_WRAP = ['b', 'i'];

/**
 * Build the auto-close input handler (helper 5): when the author types the `>` that completes one of the
 * wrapping tags (`<b>` / `<i>`), insert the matching close and put the cursor between.
 * Unobtrusive — it fires only when the two chars before the `>` are exactly `<X`, only at a natural
 * boundary (end-of-line / whitespace / another tag, so it never splits mid-text), never in literal text,
 * and never when a close already follows (so it can't double one).
 */
function makeAutoClose({ EditorView, literal }) {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (text !== '>') return false;
    const two = view.state.sliceDoc(Math.max(0, from - 2), from);
    if (two.length !== 2 || two[0] !== '<' || !AUTO_WRAP.includes(two[1])) return false;
    const tag = two[1];
    if (view.state.field(literal.places).some((p) => from - 2 >= p.from && from - 2 < p.to)) return false;   // its `<` is literal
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
  const { Decoration, ViewPlugin, RectangleMarker, layer, keymap } = await import('@codemirror/view');
  const { RangeSetBuilder, StateField } = await import('@codemirror/state');
  const { autocompletion } = await import('@codemirror/autocomplete');
  const { indentWithTab } = await import('@codemirror/commands');

  const literal = makeLiteral({ EditorView, layer, RectangleMarker, StateField });
  const tagHighlighting = makeTagHighlighter({ Decoration, ViewPlugin, RangeSetBuilder, EditorView, literal });
  const autoClose = makeAutoClose({ EditorView, literal });      // helper 5 (#376)
  // Provide the helper completion sources via `override` — the explicit source list autocompletion honours.
  // basicSetup already adds `autocompletion()`; the completion StateField is a shared singleton, so this
  // second config does not duplicate the machinery — it just supplies the sources. Each source returns null
  // outside its context, so they compose (cite keys after `<cite @`, target ids after `<ref @`, tag names
  // after `<tag…`).
  const completion = autocompletion({ override: [citeCompletionSource, refCompletionSource, tagCompletionSource] });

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
          literal.extension,           // where the text is literal (#776), and the background behind it
          ...tagHighlighting,          // helper 1 (highlighting + theme)
          completion,                  // helpers 2 + 3 + 4 (cite / ref / tag-name completion)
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
      };
    },
  };
}
