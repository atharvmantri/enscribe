// Documentation source for the <config> options (#223 slice 2 / #239).
//
// CONFIG_KWARGS (apparatus-allowlists.js, beside this file) is the authority for the
// STRUCTURED facts — which keys exist, and each key's `type` (boolean | valued) and `status`
// (live | reserved). The HUMAN facts a reader needs — a description, the accepted values, the
// default, and the scope — lived only in that Map's code comments (fine for a maintainer,
// useless as a generator source). This module is that human layer, structured so a docs
// Rendering-guide grid can generate from it (it can't drift) and a guard test (config-options-doc.test.js)
// holds it in lockstep with CONFIG_KWARGS: every key documented, no orphans, every `type` matching.
//
// Every fact below was VERIFIED against the consuming plugin named in the Map comment — not
// transcribed. Defaults that differ article-vs-book are stated as such. The one comment that was
// off — citation-style's consumer — is recorded in `verifiedNote` (the config key is read in
// library-load.js, not cite-resolution.js; default apa, #492).
//
// `gear` (#445): the settings-gear document tier renders a control for every entry carrying this
// field — the gear derives from THIS source (no parallel hand-kept control list). Shape:
//   gear: { label }                       — a boolean key: a Default / On / Off select
//   gear: { label, options: [...] }       — a valued key: a Default + options select
//   optionLabels: { value: 'Label' }      — display-label overrides (value shown verbatim otherwise)
//   noUnset: true                         — no Default sentinel (theme-variant: 'auto' is its neutral
//                                           and is written explicitly — the shipped #430 behavior)
// Picking Default REMOVES the kwarg (the theme picker's convention); other picks write the value.
// Keys WITHOUT gear get no control — reserved keys (nothing reads them), free-text keys (no control
// can represent them), non-display keys (quiet, heading-tags, parse-data-tables, strict-mode — the
// last would write a value whose registers-off effect the live preview cannot show, the #443 shape),
// and every book-only/website-only key (the tier renders only where the edited buffer carries the
// <config> it rewrites — an article surface; masters are unseen there, see notes/specs/settings.md).
// The gear guard in config-options-doc.test.js pins this shape.

import { KNOWN_THEMES } from '../assets/theme-css.js';
import { DEFAULT_CITATION_STYLE, citationStyles } from './citation-styles.js';
/** Family display order for the grid. */
export const CONFIG_FAMILIES = [
  'Numbering',
  'Table of contents',
  'Citations & bibliography',
  'Notes',
  'Headings',
  'Book navigation',
  'Website navigation',
  'Display / DSL / strict',
];

/** One entry per <config> key. `type` mirrors CONFIG_KWARGS (the guard asserts equality);
 *  `values` is null for booleans; `scope` is 'all' or 'book-only'; `reserved` flags the
 *  no-consumer-yet keys. */
export const CONFIG_OPTIONS_DOC = [
  // ── Numbering ────────────────────────────────────────────────────────────────
  { key: 'number-equations', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Equations' },
    description: 'Whether to number display equations: true numbers every display equation, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-figures', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Figures' },
    description: 'Whether to number figures (and drawings, diagrams and frames, which share their count): true numbers every figure, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-tables', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Tables' },
    description: 'Whether to number tables: true numbers every table, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-theorems', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Theorems' },
    description: 'Whether to number the theorem family: theorem, lemma, corollary and proposition, which share one count: true numbers every one of them, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-definitions', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Definitions' },
    description: 'Whether to number definitions: true numbers every definition, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-examples', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Examples' },
    description: 'Whether to number examples: true numbers every example, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-boxes', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Boxes' },
    description: 'Whether to number boxes (<aside>, the "Box N" count): true numbers every box, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-minipages', family: 'Numbering', type: 'boolean', values: null, default: 'those with a label', scope: 'all',
    gear: { label: 'Minipages' },
    description: 'Whether to number minipages (their own "Minipage N" count): true numbers every minipage, false none. With no setting, those with a label are numbered: an element is numbered by its own flag (+numbered / -numbered), then by this setting, then by its label.' },
  { key: 'number-sections', family: 'Numbering', type: 'boolean', values: null, default: 'off', scope: 'all',
    gear: { label: 'Sections' },
    description: 'Hierarchical heading numbering (1, 1.1, 1.1.1). Off by default for ALL document types (#246/core) — opt in with <config number-sections>. An <xref> to an unnumbered heading shows its title.' },
  { key: 'number-depth', family: 'Numbering', type: 'valued', values: 'a non-negative integer (heading level)', default: 'all levels', scope: 'all',
    gear: { label: 'Depth limit', options: ['1', '2', '3', '4', '5', '6'] },
    description: 'Deepest heading level that receives a number. Independent of toc-depth — a heading can be numbered but not listed, or vice versa.' },
  { key: 'counter-reset-scope', family: 'Numbering', type: 'valued', values: 'none | chapter | section', default: 'chapter in a book whose chapters are numbered; none otherwise', scope: 'all',
    gear: { label: 'Counters reset', options: ['none', 'chapter', 'section'] },
    description: 'Where every count starts again, the same for figures, tables, equations, statements, boxes and minipages. none = one count through the document; chapter = at each numbered <book-part>, whose number they carry ("Figure 2.1", "Box A.1"); section = also at each outermost <section>.' },

  // ── Table of contents ────────────────────────────────────────────────────────
  { key: 'toc', family: 'Table of contents', type: 'boolean', values: null, default: 'off', scope: 'all',
    gear: { label: 'Listing' },
    description: 'Render the config-driven contents listing (read in the shared compiler, so static and live agree).' },
  { key: 'toc-depth', family: 'Table of contents', type: 'valued', values: 'a positive integer', default: '3', scope: 'all',
    gear: { label: 'Depth', options: ['1', '2', '3', '4', '5', '6'] },
    description: 'Deepest heading level shown in the listing.' },
  { key: 'toc-title', family: 'Table of contents', type: 'valued', values: 'any text', default: 'Contents', scope: 'all',
    description: 'Heading shown above the listing.' },
  { key: 'toc-location', family: 'Table of contents', type: 'valued', values: 'body | left | right', default: 'body', scope: 'all',
    gear: { label: 'Location', options: ['body', 'left', 'right'] },
    description: 'Where the listing sits: body = inline at the top of the document; left / right = a sticky sidebar.' },
  { key: 'toc-expand', family: 'Table of contents', type: 'valued', values: 'an integer (0 = none), or all', default: '1', scope: 'all',
    gear: { label: 'Expanded levels', options: ['0', '1', '2', '3', 'all'] },
    description: 'How many sidebar levels are expanded initially (sidebar locations only).' },

  // ── Citations & bibliography ─────────────────────────────────────────────────
  // The styles are read when asked, as the render asks (#492): a style citation-js gains is offered, with no list here to update.
  { key: 'citation-style', family: 'Citations & bibliography', type: 'valued',
    get values() { return `a CSL style that citation-js has (${citationStyles().join(', ')}), or the path or web address of a CSL file`; }, default: DEFAULT_CITATION_STYLE, scope: 'all',
    gear: { label: 'Citation style', get options() { return citationStyles(); } },
    description: 'The bibliography and in-text citation style.',
    verifiedNote: 'The config key is read in library-load.js (which builds the styled citation index); cite-resolution.js — the Map comment’s named consumer — formats with the already-resolved style.' },
  { key: 'bibliography-heading', family: 'Citations & bibliography', type: 'valued', values: 'any text', default: 'References', scope: 'all',
    description: 'Overrides the bibliography’s default "References" heading.' },
  { key: 'bibliography-position', family: 'Citations & bibliography', type: 'valued', values: null, default: null, scope: 'all', reserved: true,
    description: 'Reserved — intended to control where the bibliography sits in the document. No consumer yet.' },

  // ── Notes ────────────────────────────────────────────────────────────────────
  { key: 'note-scope', family: 'Notes', type: 'valued', values: 'document | chapter | section', default: 'section in articles, chapter in books', scope: 'all',
    gear: { label: 'Collect per', options: ['document', 'chapter', 'section'] },
    description: 'Where footnotes collect: document = one back-matter list; chapter = per <book-part>; section = per outermost <section>.' },
  { key: 'note-position', family: 'Notes', type: 'valued', values: 'bottom | margin', default: 'bottom', scope: 'all',
    gear: { label: 'Position', options: ['bottom', 'margin'] },
    description: 'Render position of numbered notes. bottom = foot of the document; margin = Tufte-style sidenotes in a wide margin column.' },

  // ── Headings (#397, #643) ────────────────────────────────────────────────────
  { key: 'heading-links', family: 'Headings', type: 'boolean', values: null, default: 'on', scope: 'all',
    gear: { label: 'Link at each heading' },
    description: 'A # beside each heading, which links to it, so that a reader can copy the address of a section. It shows when you point at the heading or reach it with the keyboard, and always on a phone. The address is the id you wrote, or one made from the heading\'s words, which changes when they do. With false there is no sign, and a heading keeps its address only where a contents list or one of your links names it. A link from another page of a website does not keep it yet (#915).' },
  { key: 'heading-tags', family: 'Headings', type: 'boolean', values: null, default: 'on', scope: 'all',
    description: 'Wrap each outline title\'s inline content in the native heading of its structurally derived level (render-quality.md RQ-DOC-M4). ON is the conforming default; set false only when the host materializes heading semantics itself — off emits no heading wrap at all.' },

  // ── Book navigation (book-only) ──────────────────────────────────────────────
  { key: 'chapter-nav', family: 'Book navigation', type: 'boolean', values: null, default: 'on', scope: 'book-only',
    description: 'The persistent chapter rail (its header is the return-to-cover link). Off leaves its margin empty; the text keeps its width and its place.' },
  { key: 'chapter-nav-depth', family: 'Book navigation', type: 'valued', values: '1 = chapters; >=2 = chapters + their sections', default: '1', scope: 'book-only',
    description: 'How deep the chapter rail lists.' },
  { key: 'chapter-nav-side', family: 'Book navigation', type: 'valued', values: 'left | right', default: 'left', scope: 'book-only',
    description: 'Which margin the chapter rail stands in (#459). Moving it moves the rail and nothing else: the text keeps its width and its place. Inert when chapter-nav is off.' },
  { key: 'page-navigation', family: 'Book navigation', type: 'boolean', values: null, default: 'on', scope: 'book-only',
    description: 'Prev / next links at the foot of each page, and arrows at its sides, in the book\'s reading order: the cover leads to the first part, and the first part back to the cover.' },
  { key: 'cover', family: 'Book navigation', type: 'boolean', values: null, default: 'on', scope: 'book-only',
    description: 'Show the cover / title page as the landing view. Off = land on the book\'s first part: its front matter (a preface) if it has any, else its first chapter, else its back matter (an appendix); a book with no part of any kind yet lands on its cover all the same. The cover says "Select a chapter to begin reading." only when it shows a list of chapters.' },
  { key: 'back-to-top', family: 'Book navigation', type: 'boolean', values: null, default: 'off', scope: 'book-only',
    description: 'An optional scroll-to-top control within a chapter.' },
  { key: 'on-this-page', family: 'Book navigation', type: 'boolean', values: null, default: 'on', scope: 'book-only',
    description: 'The per-chapter "on this page" rail (the current chapter’s section list, in the right margin). Off leaves its margin empty; the text keeps its width and its place.' },
  { key: 'on-this-page-side', family: 'Book navigation', type: 'valued', values: 'left | right', default: 'right', scope: 'book-only',
    description: 'Which margin the on-this-page rail stands in (#459). Moving it moves the rail and nothing else: the text keeps its width and its place. Inert when on-this-page is off.' },
  { key: 'combined-nav', family: 'Book navigation', type: 'boolean', values: null, default: 'off', scope: 'book-only',
    description: 'The scrollable expanding combined nav (#459, bookdown/Quarto style): ONE panel absorbs the chapter rail + on-this-page rail, with the current chapter expanded to its sections. It stands in the margin of chapter-nav-side (default left, leaving the right margin to the notes); on-this-page toggles whether the current chapter expands; on-this-page-side is inert. Off = the two separate navs.' },
  { key: 'split-by', family: 'Book navigation', type: 'valued', values: 'chapter | section | none', default: 'chapter', scope: 'book-only',
    description: 'The pagination unit. Only chapter is built; section and none are specified but deferred.' },

  // ── Website navigation (website-only) ────────────────────────────────────────
  { key: 'sidebar', family: 'Website navigation', type: 'boolean', values: null, default: 'off', scope: 'website-only',
    description: 'The left navigation sidebar (the full nav tree). The sticky top bar is a website’s primary nav; the sidebar is an opt-in second surface — off by default, and the layout reflows to give the content the freed column.' },
  { key: 'repo', family: 'Website navigation', type: 'valued', values: null, default: null, scope: 'website-only',
    description: 'The project-repository URL. The shell chrome’s top-bar corner renders the GitHub mark linking here, on both the static and live surfaces; absent, no mark renders and the chrome is unchanged (#392).' },
  { key: 'editable', family: 'Website navigation', type: 'boolean', values: null, default: 'off', scope: 'website-only',
    description: 'A reader can edit each page in the browser, to try it: the page has the buttons View, Edit and Side by side. A change stays in the reader’s browser tab, until the reader closes the tab or loads the page again. It shows on its own page only: the other chapters of a book keep the numbers they were published with. The source of each page is published beside it, with the files it reads, so everyone can read it, comments included. A book’s cover and a page written in the website’s main file have no buttons. The buttons work when the site comes from a web server, not from a folder on your computer.' },

  // ── Display / DSL / strict ───────────────────────────────────────────────────
  { key: 'theme', family: 'Display / DSL / strict', type: 'valued', values: 'default | modern | compact | tufte', default: 'default', scope: 'all',
    gear: { label: 'Theme', options: [...KNOWN_THEMES], optionLabels: { modern: 'Modern', compact: 'Compact', tufte: 'Tufte' } },
    description: 'Inject a theme’s :root token overrides after the base stylesheet. default (or unset) injects nothing.' },
  { key: 'theme-variant', family: 'Display / DSL / strict', type: 'valued', values: 'light | dark | auto', default: 'auto', scope: 'all',
    gear: { label: 'Default appearance', options: ['auto', 'light', 'dark'], optionLabels: { auto: 'Auto (system)', light: 'Light', dark: 'Dark' }, noUnset: true },
    description: 'The document-tier light/dark default (#398). light/dark pin the variant (data-theme-variant on <html> in standalone builds); auto follows the OS via prefers-color-scheme. The reader-tier switch overrides locally.' },
  { key: 'display-style', family: 'Display / DSL / strict', type: 'valued', values: null, default: null, scope: 'all', reserved: true,
    description: 'Reserved — no consumer yet.' },
  { key: 'show-source', family: 'Display / DSL / strict', type: 'boolean', values: null, default: 'off', scope: 'all',
    gear: { label: 'Diagram source' },
    description: 'Reveal the authored DSL source behind a rendered diagram (mermaid / abc) in a native <details> disclosure.' },
  { key: 'parse-data-tables', family: 'Display / DSL / strict', type: 'boolean', values: null, default: 'off', scope: 'all',
    description: 'Document-wide default for whether DATA-format table cells (<table csv|json|…>) parse as Enscribe inline markup. Per-table attributes override it.' },
  { key: 'strict-mode', family: 'Display / DSL / strict', type: 'valued', values: 'off | sigil | canonical', default: 'off', scope: 'all',
    description: 'The strictness register switch. off = all registers interpret; sigil = the markdown register is off; canonical = markdown AND sigils are off (only canonical tags).' },
  { key: 'quiet', family: 'Display / DSL / strict', type: 'boolean', values: null, default: 'off', scope: 'all',
    description: 'Suppress THIS document’s authoring warnings (raw-HTML passthrough, mis-placed apparatus, …) from build/console output. Page-scoped — a quiet page hushes while other pages still warn. Gates emission only; rendering and the inline error markers are unchanged. The supported way to quiet teaching/demo pages that deliberately show warnings-worthy markup.' },
].filter((e) => !e.skip);

/** The wildcard <config> kwarg prefix, documented once as a pattern (it is not a fixed key —
 *  any `xref-prefix-<type>` is accepted). */
export const CONFIG_WILDCARD_DOC = {
  pattern: 'xref-prefix-<type>',
  // Numbering, not Citations: xref-prefix-* overrides the CROSS-reference label word for a
  // numbered float (xref-prefix-eqn = "Eq."), consumed by xref-resolution.js — it is unrelated
  // to <cite>/bibliography. It sits beside the float counters it labels.
  family: 'Numbering',
  type: 'valued',
  values: 'any text (e.g. xref-prefix-fig = "Fig.")',
  default: 'the type’s built-in prefix',
  scope: 'all',
  description: 'Override the cross-reference label prefix for a float type — a wildcard pattern (e.g. xref-prefix-eqn, xref-prefix-tab), not a fixed key.',
};
