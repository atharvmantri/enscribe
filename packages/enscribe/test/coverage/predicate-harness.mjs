// Predicate harness (#5, §8/§12) — the spec-wins conformance layer.
//
// Each render-quality predicate (`RQ-<AREA>-<M|S><n>`) gets a checker keyed to
// its id. The harness runs them and writes test/coverage/results.json, which the
// manifest generator reads to set each covered cell's status:
//   pass        — predicate verified against current output
//   divergent   — predicate FAILS on current output → a render-quality bug is
//                 filed and its id recorded (NEVER softened into green) (§0,§8)
//   observable  — O-kind predicate, visual-only, not machine-checkable
//   untested    — checker not yet implemented / no fixture exercises it
//
// Two checker kinds:
//   S (stylesheet) — document-independent: grep src/interpreter/assets/default.css
//                    for the predicate's selector + property. Runs without fixtures.
//   M (markup)     — render a fixture and inspect the final HTML for the
//                    predicate's element/class/attr/label. Runs against each
//                    fixture with a cell for an element of the predicate's area
//                    (render-quality.md §2, the coverage map; a cell whose
//                    element's presentation is deferred names none). A check has
//                    two parts (#909): `each`, which must hold on every such page,
//                    and `some`, which one of them at least must show. This is the layer
//                    whose absence let the #54 curl bug ship (asserted .json
//                    snapshots stop before the render stage; M predicates assert
//                    the FINAL render).
//
// A check that fails fails the harness's test (runForTest), unless its predicate is
// listed in FILED_BUGS with the issue that records the gap (render-quality.md §0.3,
// §16): then the gap is known and tracked, the manifest shows `divergent:#NN`, and
// the suite stays green. A listed predicate whose check passes fails the test, so the
// list holds only open gaps. The stored results (results.json) must be what the
// harness gives now: the test compares them, so a check that stops passing shows in
// the diff of the stored results (#909).

import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative, sep } from 'node:path';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';
import { PREDICATES, DISPOSITION } from './spec-data.mjs';
import { EXHIBIT_LABELS } from '../../src/interpreter/lib/frameable.js';
import { STATEMENT_LABELS, STATEMENTS } from '../../src/interpreter/handlers/theorem.js';
import { VOCABULARY } from '@enscribejs/ehtml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CSS_PATH = join(__dirname, '..', '..', 'src', 'interpreter', 'assets', 'default.css');
const FIXTURES_DIR = join(__dirname, '..', 'fixtures');
const RESULTS_PATH = join(__dirname, 'results.json');
const CSS = readFileSync(CSS_PATH, 'utf8');
// The page's element for the shorthand's <meta>, the title block (#878), as the vocabulary names it.
const TITLE_BLOCK = VOCABULARY.meta.html_output.element;

// Known divergences: predicate id → bug id. When an S/M checker fails AND the
// failure has been verified as a genuine spec-vs-output gap (not a bad checker),
// its bug id is recorded here so the manifest shows `divergent:#NN` and the test
// stays green. A bad checker is mended, not listed. A listed predicate whose check
// passes fails the test: take it off the list when its issue is closed.
const FILED_BUGS = {
  // 'RQ-XXX-Sn': '#NN',
};

// ── CSS helpers for S checkers ───────────────────────────────────────────────
// A loose "does default.css contain a rule whose selector matches `sel` and whose
// block contains `prop`" check. `sel` and `prop` are RegExp or string (substring).
function cssRuleHas(selRe, propRe) {
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  const sel = selRe instanceof RegExp ? selRe : new RegExp(selRe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const prop = propRe instanceof RegExp ? propRe : new RegExp(propRe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  while ((m = ruleRe.exec(CSS))) {
    if (sel.test(m[1]) && prop.test(m[2])) return true;
  }
  return false;
}
const cssHasSelector = (selRe) => (selRe instanceof RegExp ? selRe : new RegExp(selRe)).test(CSS);
// The declarations of the first rule whose whole selector is `sel` (comments removed), or ''.
function cssRuleBody(sel) {
  return cssRule((selectors) => selectors.trim() === sel);
}
// The body of the rule whose selector list holds every one of `selectors`, or ''.
function cssRuleOf(selectors) {
  return cssRule((list) => {
    const names = list.split(',').map((one) => one.trim());
    return selectors.every((one) => names.includes(one));
  });
}
// The body of the first rule (comments left out) whose selector text `matches`, or ''.
function cssRule(matches) {
  const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(css))) if (matches(m[1])) return m[2];
  return '';
}
// A box that scrolls sideways and never grows a vertical scrollbar (#217).
const scrollsSideways = (body) => /overflow-x\s*:\s*auto/.test(body) && /overflow-y\s*:\s*hidden/.test(body);

// S-predicate checkers. Each returns true (pass) / false (fail). Keyed by id.
const S_CHECKS = {
  'RQ-DOC-S1': () => cssRuleHas(/article-front/, /border-bottom/) && cssRuleHas(/article-back/, /border-top/),
  'RQ-DOC-S2': () => cssRuleHas(/article-title/, /font-weight\s*:\s*700|var\(--enscribe-h1/) && cssHasSelector(/article-subtitle/),
  'RQ-DOC-S3': () => cssRuleHas(/section-title/, /font-weight\s*:\s*700|--enscribe-h/),
  'RQ-DOC-S4': () => /display\s*:\s*contents/.test(cssRuleBody(TITLE_BLOCK)),
  // #397: the heading-wrap reset — native headings inside title elements
  // inherit the title's typography and carry no UA margins (pixel-inert wrap).
  'RQ-DOC-S5': () => cssRuleHas(/section-title[^{]*>\s*:is\(h1|title[^{]*>\s*:is\(h1, h2/, /font\s*:\s*inherit/),
  // #703: a block wider than the column scrolls inside its own box — an equation, a code block, a table.
  'RQ-DOC-S6': () => scrollsSideways(cssRuleBody('display-math')) && /overflow-x\s*:\s*auto/.test(cssRuleBody('pre')) &&
    scrollsSideways(cssRuleBody('table')),
  // #643: the sign is drawn, not written; hidden until pointed at or focused, always there where nothing hovers, never on paper.
  'RQ-DOC-S7': () => /opacity\s*:\s*0\s*;/.test(cssRuleBody('.enscribe-heading-link:any-link')) && /content\s*:\s*"#"/.test(cssRuleBody('.enscribe-heading-link::before')) &&
    /@media \(hover: none\) \{\s*\.enscribe-heading-link:any-link \{\s*opacity: 1;/.test(CSS) && /@media print \{[^@]*\.enscribe-heading-link:any-link \{\s*display: none;/.test(CSS),
  // #829: a head that shows nothing (no element but its title block, or only what is hidden from the eye) draws no line.
  'RQ-DOC-S8': () => ['article-front', 'book-front'].every((h) => cssRuleHas(`${h}:not(:has(:not(${TITLE_BLOCK}, .visually-hidden, .visually-hidden *)))`, /border-bottom\s*:\s*none/)),
  // #829: words hidden from the eye only — a clipped one-pixel box, out of the flow; not display:none.
  'RQ-DOC-S9': () => { const b = cssRuleBody('.visually-hidden'); return /position\s*:\s*absolute/.test(b) && /clip-path\s*:\s*inset\(50%\)/.test(b) && /width\s*:\s*1px/.test(b) && !/display\s*:\s*none/.test(b); },
  'RQ-META-S1': () => cssRuleHas(/author/, /display\s*:\s*inline/) && cssHasSelector(/author\s*\+\s*author::before/),
  'RQ-BLK-S1': () => cssRuleHas(/blockquote/, /border-left/),
  'RQ-BLK-S2': () => cssRuleHas(/\bp\b|paragraph/, /margin-bottom/) || cssRuleHas(/ul|ol|list/, /padding-left/),
  'RQ-INL-S1': () => cssRuleHas(/strong/, /font-weight\s*:\s*(700|bold)/) || cssRuleHas(/em\b/, /font-style\s*:\s*italic/),
  // #703: code's size is a share of the words around it (em), not one size fixed to the page.
  'RQ-INL-S2': () => /--enscribe-text-code\s*:\s*0\.95em\s*;/.test(CSS) && /font-size\s*:\s*var\(--enscribe-text-code\)/.test(cssRuleBody('code')),
  // #705: code that cannot fit on a line of its own breaks at the column's edge; break-word, not anywhere, so a table's
  // code keeps its whole width and the table scrolls in its box.
  'RQ-INL-S3': () => /overflow-wrap\s*:\s*break-word/.test(cssRuleBody('code')),
  // Every exhibit's label, as the code names them, is in a rule that renders it bold.
  'RQ-FRM-S1': () => EXHIBIT_LABELS.every((name) => cssRuleHas(new RegExp(`(^|[\\s,])${name}(?=[\\s,]|$)`), /font-weight\s*:\s*700/)),
  // #916: every frameable's box, a figure's and an aside's, is a block with one vertical margin, in one rule.
  'RQ-FRM-S2': () => {
    const box = cssRuleOf(['figure', 'aside']);
    return /display\s*:\s*block/.test(box) && /margin\s*:\s*var\(--enscribe-space-\d+\)\s+0\s*;/.test(box)
      && cssHasSelector(/figcaption|caption/);
  },
  // #703: a table is its own box that scrolls sideways; its captions are blocks; one step smaller on a narrow screen.
  'RQ-FRM-S3': () => {
    const t = cssRuleBody('table');
    return /display\s*:\s*block/.test(t) && scrollsSideways(t) && /border-collapse/.test(t) && !/width\s*:\s*100%/.test(t) &&
      /display\s*:\s*block/.test(cssRuleBody('caption')) && cssHasSelector(/thead|th\b/) &&
      /@media\s*\(max-width:\s*480px\)\s*\{[\s\S]*?\btable\s*\{[^}]*font-size\s*:\s*var\(--enscribe-text-xs\)/.test(CSS);
  },
  'RQ-FRM-S4': () => cssRuleHas(/frameable-border/, /border/),
  'RQ-FRM-S5': () => cssRuleHas(/\.title/, /font-weight\s*:\s*700/),
  'RQ-FRM-S6': () => cssHasSelector(/\.caption/),
  'RQ-FRM-S7': () => cssHasSelector(/aside\[data-aside-type/) || cssHasSelector(/--enscribe-callout/),
  // #829: a one-colour mark drawn light under both dark scopes (the site's switch; the reader's setting unless the switch says light).
  'RQ-FRM-S8': () => cssRuleHas(':root[data-theme-variant="dark"] :is(figure.logo, .enscribe-site-brand.logo) img', /filter\s*:\s*invert\(1\)/) &&
    /@media \(prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme-variant="light"\]\) :is\(figure\.logo, \.enscribe-site-brand\.logo\) img \{\s*filter: invert\(1\);/.test(CSS),
  // #832: a picture takes its width (the custom property the handler writes) and align places it.
  'RQ-FRM-S9': () => /width\s*:\s*var\(--enscribe-picture-width,\s*auto\)/.test(cssRuleBody('figure[data-width] > img')) &&
    /margin-left\s*:\s*0/.test(cssRuleBody('figure[data-align="left"] > img')) && /margin-right\s*:\s*0/.test(cssRuleBody('figure[data-align="right"] > img')) &&
    /width\s*:\s*100%/.test(cssRuleBody('figure[data-align="full-width"] > img')),
  'RQ-DSL-S1': () => cssHasSelector(/\.mermaid|pre/),
  'RQ-DSL-SOURCE-S1': () => cssHasSelector(/enscribe-source/),
  'RQ-MATH-S1': () => cssRuleHas(/display-math/, /display\s*:\s*flex|margin/) &&
    scrollsSideways(cssRuleBody('display-math')) && scrollsSideways(cssRuleBody('display-math > .katex-display')),
  'RQ-MATH-S2': () => cssRuleHas(/inline-math/, /display\s*:\s*inline/),
  // #543: no environment has a rule of its own — every display is presented by display-math's
  // rules (S1). With the comments removed first (a comment may hold braces), no rule's selectors
  // name one of the four former elements.
  'RQ-MATH-S3': () => {
    const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
    const ruleRe = /([^{}]+)\{[^{}]*\}/g;
    let m;
    while ((m = ruleRe.exec(css))) {
      if (/(^|[\s,>+~])(align|cases|matrix|eqnarray)(?=[\s,>+~:.[]|$)/.test(m[1])) return false;
    }
    return cssRuleHas(/display-math/, /display\s*:\s*flex/);
  },
  'RQ-THM-S1': () => cssRuleHas(/theorem/, /display\s*:\s*block|margin/),
  // Every statement's label, as the vocabulary's category of statements names them, is in a rule that renders it bold.
  'RQ-THM-S2': () => STATEMENT_LABELS.every((name) => cssRuleHas(new RegExp(`(^|[\\s,])${name}(?=[\\s,]|$)`), /font-weight\s*:\s*700/)),
  'RQ-XREF-S1': () => cssHasSelector(/a\.xref|\.xref\b/) && cssHasSelector(/xref-error/),
  'RQ-XREF-S2': () => cssHasSelector(/cite\.cite|\.cite\b/) || cssHasSelector(/cite-error/),
  'RQ-NOTE-S1': () => cssRuleHas(/note-list/, /display\s*:\s*block|border/),
  'RQ-NOTE-S2': () => cssHasSelector(/data-note-id|note-backref/),
  'RQ-BIB-S1': () => cssHasSelector(/bibliography|csl-bib-body|csl-entry/),
  'RQ-BOOK-S1': () => cssHasSelector(/book-title|book-part-title/),
  'RQ-BOOK-S2': () => cssHasSelector(/"left-margin text right-margin"/) && cssHasSelector(/enscribe-book-dock--right \{ grid-area: right-margin/) &&
    cssHasSelector(/--enscribe-toc-active-accent/) && cssHasSelector(/enscribe-onthispage/),
  'RQ-TOC-S1': () => cssHasSelector(/enscribe-toc-active|aria-current/),
};

// The start tags of an element of this name in a page.
const opened = (h, name) => [...h.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>`, 'g'))];
// The section depths, outermost first (RQ-DOC-M3).
const SECTION_DEPTHS = ['section', 'sub-section', 'sub-sub-section'];
// A statement's number: "1", "2.1", "A.1".
const NUMBER = '[0-9A-Z]+(?:\\.[0-9A-Z]+)*';
// Each statement label of a page, with the word it should print and its text, its tags taken out.
const statementLabels = (h) => STATEMENTS.flatMap(({ word, label }) => [...h.matchAll(new RegExp(`<${label}>([\\s\\S]*?)</${label}>`, 'g'))]
  .map((m) => ({ word, text: m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() })));

// ── M-predicate checkers ─────────────────────────────────────────────────────
// Each takes the rendered HTML string of a fixture of its area (and the fixture's path). A check is either
// `{ each, some }` or one function, which is its `some`:
//   - `each(h)`: what the page holds of the predicate's kind is right; it must hold on every page of the area;
//   - `some(h)`: the page shows what the predicate asks to see; one page of the area at least must show it.
// A predicate holds when both do; with no page of its area it is untested; absent id → 'untested'.
const M_CHECKS = {
  'RQ-DOC-M1': (h) => /<article-front/.test(h) && /<article-body/.test(h),
  // Each section, of whichever depths the page holds, renders its depth's element with its own title as its first
  // child; and some page shows all three depths, each inside the one above it.
  'RQ-DOC-M3': {
    each: (h) => SECTION_DEPTHS.every((name) => opened(h, name).every((m) => new RegExp(`^\\s*<${name}-title[\\s>]`).test(h.slice(m.index + m[0].length)))),
    some: (h) => /<section[\s>][\s\S]*<sub-section[\s>][\s\S]*<sub-sub-section[\s>][\s\S]*<\/sub-sub-section>[\s\S]*<\/sub-section>[\s\S]*<\/section>/.test(h),
  },
  // #397: the derived-level heading wrap — outline titles carry their inline
  // content inside the native heading of their level (default on).
  'RQ-DOC-M4': (h) => /<article-title[^>]*>\s*<h1[\s>]/.test(h) && /<section-title[^>]*>\s*<h2[\s>]/.test(h),
  // #643: a heading's address, and the empty link to it beside the native heading.
  'RQ-DOC-M5': (h) => /<section id="([^"]+)"[^>]*>\s*<section-title[^>]*>\s*<h2>[\s\S]*?<\/h2>\s*<a class="enscribe-heading-link" href="#\1" aria-label="Link to this heading: [^"]*"><\/a>/.test(h),
  'RQ-META-M1': (h) => /<author[\s>]/.test(h),
  'RQ-META-M2': (h) => /<author[^>]*\scorresponding[\s>]/.test(h),
  'RQ-FRM-M1': (h) => /<figure[^>]*>/.test(h) && /<figcaption/.test(h) && /figure-label/.test(h),
  'RQ-FRM-M2': (h) => /<table>/.test(h) && /<caption/.test(h) && /table-label/.test(h),
  'RQ-MATH-M2': (h) => /<display-math/.test(h) && /equation-number/.test(h),
  'RQ-NOTE-M1': (h) => /<sup id="noteref-\d+"/.test(h),
  'RQ-XREF-M1': (h) => /class="xref"/.test(h),
  'RQ-BOOK-M1': (h) => /<book>/.test(h) && /<book-front/.test(h) && /<book-body/.test(h) && /<book-back/.test(h),
  'RQ-INL-M1': (h) => /<em[\s>]/.test(h) && /<strong[\s>]/.test(h),
  // #334: `span` removed from the vocabulary — an authored <span> now echoes as escaped
  // literal text (no <span> element), so it is no longer a generic-implicit inline tag.
  'RQ-INL-M2': (h) => ['b', 'i', 'u', 's', 'sub', 'sup', 'q', 'kbd', 'var', 'samp', 'output', 'code']
    .every((t) => new RegExp(`<${t}[\\s>]`).test(h)),
  // Each statement renders as its own element, whose first child is its label element, <{kind}-label> (not a <span>
  // with a class), followed by a space; and some page shows every kind of statement the handler labels (STATEMENTS).
  'RQ-THM-M1': {
    each: (h) => STATEMENTS.every((s) => opened(h, s.kind).every((m) => new RegExp(`^\\s*<${s.label}>[\\s\\S]*?</${s.label}>\\s`).test(h.slice(m.index + m[0].length)))),
    some: (h) => STATEMENTS.every((s) => opened(h, s.kind).length > 0),
  },
  // A statement's label prints its word, its number when it has one, and its name in parentheses when it has one:
  // "Theorem 1.", "Theorem 1 (Name).", "Theorem.", "Theorem (Name)." (#836). The name stands in an element of its own,
  // so the label's text is read with its tags taken out. Each label has one of the forms; and some page shows a
  // numbered label, a named one and one with neither.
  'RQ-THM-M2': {
    each: (h) => statementLabels(h).every(({ word, text }) => new RegExp(`^${word}(?: ${NUMBER})?(?: \\(.+\\))?\\.$`).test(text)),
    some: (h) => {
      const labels = statementLabels(h);
      const numbered = labels.some(({ word, text }) => new RegExp(`^${word} ${NUMBER}[ .]`).test(text));
      const named = labels.some(({ text }) => / \(.+\)\.$/.test(text));
      const plain = labels.some(({ word, text }) => text === `${word}.`);
      return numbered && named && plain;
    },
  },
  'RQ-MATH-M1': (h) => /<inline-math>/.test(h) && /katex/.test(h),
  // #543: a display renders <display-math> whatever its word or authored form — no element of its own.
  'RQ-MATH-M3': (h) => /<display-math[\s>]/.test(h) && !/<(math|align|cases|matrix|eqnarray)[\s>]/.test(h),
  'RQ-BLK-M1': (h) => ['p', 'blockquote', 'ol', 'ul', 'li', 'hr'].every((t) => new RegExp(`<${t}[\\s/>]`).test(h)),
  'RQ-BLK-M2': (h) => ['details', 'summary', 'dl', 'dt', 'dd'].every((t) => new RegExp(`<${t}[\\s>]`).test(h)),
  'RQ-DSL-M1': (h) => /<pre class="mermaid"[^>]*data-enscribe-dsl="mermaid"/.test(h),
  'RQ-DSL-M2': (h) => /<pre class="abc"[^>]*data-enscribe-dsl="abc"/.test(h),
  'RQ-DSL-M3': (h) => /(mermaid|abc)/.test(h) && /figure-label/.test(h),
};

// ── Fixture discovery ────────────────────────────────────────────────────────
function walkEmd(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'archive') continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walkEmd(p));
    else if (name.endsWith('.emd')) out.push(p);
  }
  return out;
}
function render(src, opts = {}) {
  return String(buildEnscribePipeline({ embedResources: false, ...opts }).processSync(src));
}

/**
 * The marked fixtures' pages, by area: each fixture with a cell for an element of an area (the coverage map,
 * DISPOSITION), rendered once. A cell whose element's presentation is deferred names no area: the manifest gives such
 * a cell no verdict either.
 *
 * @returns {Map<string, Array<{ rel: string, path: string, html?: string, error?: string }>>}
 */
export function pagesByArea() {
  const byArea = new Map();
  for (const path of walkEmd(FIXTURES_DIR)) {
    const src = readFileSync(path, 'utf8');
    const areas = new Set([...src.matchAll(/<!--\s*cell:\s*([a-z0-9-]+)\//g)]
      .map((m) => DISPOSITION[m[1]]).filter((d) => d && d.disposition !== 'deferred-presentation').map((d) => d.area));
    if (!areas.size) continue;   // only marked (systematic) fixtures
    const page = { rel: relative(FIXTURES_DIR, path).split(sep).join('/'), path };
    try { page.html = render(src); } catch (e) { page.error = e.message; }
    for (const area of areas) byArea.set(area, [...(byArea.get(area) ?? []), page]);
  }
  return byArea;
}

// ── Run ──────────────────────────────────────────────────────────────────────
/**
 * Runs every check and gives a verdict per predicate.
 *
 * @param {{ checks?: Record<string, Function>, filed?: Record<string, string> }} [options] - `checks` stands in for
 *   the harness's own check of the predicates it names, and `filed` for FILED_BUGS: the harness's own test uses them
 *   to break a check on purpose (harness-fails.test.js).
 */
export function runHarness({ checks = {}, filed = FILED_BUGS } = {}) {
  const sChecks = { ...S_CHECKS, ...Object.fromEntries(Object.entries(checks).filter(([id]) => id in S_CHECKS)) };
  const mChecks = { ...M_CHECKS, ...Object.fromEntries(Object.entries(checks).filter(([id]) => id in M_CHECKS)) };
  const results = {};
  // S predicates — document-independent.
  for (const p of PREDICATES.filter((p) => p.kind === 'S')) {
    const check = sChecks[p.id];
    if (!check) { results[p.id] = { kind: 'S', pass: null, status: 'untested' }; continue; }
    let pass = false;
    try { pass = !!check(); } catch { pass = false; }
    results[p.id] = pass
      ? { kind: 'S', pass: true }
      : { kind: 'S', pass: false, bug: filed[p.id] ?? '?' };
  }
  // M predicates — each runs on every page of its area (pagesByArea); its `each` must hold on all of them, and its
  // `some` on one at least. With no page of its area it is untested. A failing verdict says where (`on`: each page
  // whose `each` fails, with why when the page does not render or the check throws) or that no page shows its `some`
  // (`unseen`).
  const parts = (check) => (typeof check === 'function' ? { some: check } : check);
  const pages = pagesByArea();
  for (const p of PREDICATES.filter((p) => p.kind === 'M')) {
    const check = mChecks[p.id] && parts(mChecks[p.id]);
    const ofArea = pages.get(p.area) ?? [];
    if (!check || !ofArea.length) { results[p.id] = { kind: 'M', pass: null, status: 'untested' }; continue; }
    const on = [];
    let seen = !check.some;
    for (const { rel, path, html, error } of ofArea) {
      if (error) { on.push(`${rel} (the page does not render: ${error})`); continue; }
      try {
        if (check.each && !check.each(html, path)) on.push(rel);
        if (check.some && !seen) seen = !!check.some(html, path);
      } catch (e) { on.push(`${rel} (the check throws: ${e.message})`); }
    }
    if (on.length) results[p.id] = { kind: 'M', pass: false, bug: filed[p.id] ?? '?', on };
    else if (!seen) results[p.id] = { kind: 'M', pass: false, bug: filed[p.id] ?? '?', unseen: true };
    else results[p.id] = { kind: 'M', pass: true };
  }
  // O predicates — visual-only.
  for (const p of PREDICATES.filter((p) => p.kind === 'O')) {
    results[p.id] = { kind: 'O', pass: null, status: 'observable' };
  }
  return results;
}

export function writeResults(results) {
  writeFileSync(RESULTS_PATH, JSON.stringify(results, null, 2) + '\n', 'utf8');
}

// Standalone entry: run the harness, write results.json, report S-conformance. It
// writes what the checks give, failing ones included; the test below judges them,
// and this entry names any failing check that FILED_BUGS does not list.
export function run() {
  const results = runHarness();
  writeResults(results);
  const s = Object.entries(results).filter(([, v]) => v.kind === 'S');
  const sPass = s.filter(([, v]) => v.pass === true).length;
  const sFail = s.filter(([, v]) => v.pass === false).length;
  const sUntested = s.filter(([, v]) => v.status === 'untested').length;
  console.log(`predicate-harness wrote results.json — S: ${sPass} pass, ${sFail} divergent, ${sUntested} untested (${s.length} total)`);
  const unlisted = Object.entries(results).filter(([id, v]) => v.pass === false && !FILED_BUGS[id]).map(([id]) => id);
  if (unlisted.length) console.log(`  failing, and not listed in FILED_BUGS (the test fails on these): ${unlisted.join(', ')}`);
  const mUntested = Object.values(results).filter((v) => v.kind === 'M' && v.status === 'untested').length;
  console.log(`  M predicates: ${mUntested} untested (wired per-fixture as the catalog lands)`);
}

/**
 * What is wrong with a run's verdicts (#909; render-quality.md §16), as one line each; none when all is well:
 *   - a check fails and its predicate is not listed in `filed`;
 *   - a listed predicate's check does not fail (the list holds only open gaps);
 *   - the stored results are not the run's verdicts.
 *
 * @param {Record<string, object>} results - a run's verdicts (runHarness)
 * @param {{ filed?: Record<string, string>, stored?: Record<string, object> }} [options] - the list of filed gaps
 *   (FILED_BUGS) and the stored results (the committed results.json)
 * @returns {string[]}
 */
export function judge(results, { filed = FILED_BUGS, stored = JSON.parse(readFileSync(RESULTS_PATH, 'utf8')) } = {}) {
  const problems = [];
  for (const [id, v] of Object.entries(results)) {
    if (v.pass === false && !filed[id]) problems.push(`${id} fails${v.on ? ` on ${v.on.join(', ')}` : ''}${v.unseen ? ': no page of its area shows what it asks to see' : ''}, and FILED_BUGS lists no issue for it: mend the page or the check, or file the gap and list it`);
  }
  for (const [id, bug] of Object.entries(filed)) {
    if (results[id]?.pass !== false) problems.push(`${id} is listed in FILED_BUGS (${bug}), and its check does not fail: take it off the list`);
  }
  const changed = [...new Set([...Object.keys(results), ...Object.keys(stored)])].filter((id) => !isDeepStrictEqual(results[id], stored[id]));
  if (changed.length) {
    problems.push(`the stored results (test/coverage/results.json) are not what the harness gives for ${changed.join(', ')}: ` +
      'write them again with `node test/coverage/predicate-harness.mjs`, then the manifest with `node test/coverage/build-coverage.mjs`');
  }
  return problems;
}

// Test-suite entry (run.js): runs the harness WITHOUT writing results.json (no
// tree churn during tests), asserts every predicate produced a verdict, and fails
// on anything judge() finds. `checks` stands in for the harness's own checks: the
// harness's own test (harness-fails.test.js) breaks one on purpose.
export function runForTest({ checks } = {}) {
  const results = runHarness({ checks });
  for (const p of PREDICATES) {
    assert.ok(p.id in results, `predicate-harness produced no verdict for ${p.id}`);
  }
  const problems = judge(results);
  assert.equal(problems.length, 0, `predicate-harness:\n  ${problems.join('\n  ')}`);
  const s = Object.values(results).filter((v) => v.kind === 'S');
  const m = Object.values(results).filter((v) => v.kind === 'M' && v.pass !== null);
  const listed = Object.values(results).filter((v) => v.pass === false).length;
  console.log(`PASS: predicate-harness — ${Object.keys(results).length} verdicts; S: ${s.filter((v) => v.pass).length}/${s.length} pass; M: ${m.filter((v) => v.pass).length}/${m.length} pass; ${listed} failing, each listed with its issue; the stored results are current`);
}

// Allow direct invocation.
if (process.argv[1] && process.argv[1].endsWith('predicate-harness.mjs')) run();
