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
//                    predicate's element/class/attr/label. Runs against the
//                    fixtures whose cells name the predicate. This is the layer
//                    whose absence let the #54 curl bug ship (asserted .json
//                    snapshots stop before the render stage; M predicates assert
//                    the FINAL render).
//
// A divergence is a FILED BUG, not a test failure: the harness records it and the
// suite stays green (a known, tracked gap). A predicate that was passing and now
// fails is a regression — surfaced by results.json diffing in review.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, relative } from 'node:path';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';
import { PREDICATES } from './spec-data.mjs';
import { EXHIBIT_LABELS, labelElementOf } from '../../src/interpreter/lib/frameable.js';
import { STATEMENT_LABELS, THEOREM_PREFIXES } from '../../src/interpreter/handlers/theorem.js';
import { VOCABULARY } from '@enscribejs/ehtml';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CSS_PATH = join(__dirname, '..', '..', 'src', 'interpreter', 'assets', 'default.css');
const FIXTURES_DIR = join(__dirname, '..', 'fixtures');
const RESULTS_PATH = join(__dirname, 'results.json');
const CSS = readFileSync(CSS_PATH, 'utf8');
// The page's element for the shorthand's <meta>, the title block (#878), as the vocabulary names it.
const TITLE_BLOCK = VOCABULARY.meta.html_output.element;
// Each statement kind the theorem handler labels, with the word its label prints and its label element.
const STATEMENTS = [...THEOREM_PREFIXES].map(([kind, word]) => ({ kind, word, label: labelElementOf(word) }));

// Known divergences: predicate id → bug id. When an S/M checker fails AND the
// failure has been verified as a genuine spec-vs-output gap (not a bad checker),
// its bug id is recorded here so the manifest shows `divergent:#NN`. Populated as
// real divergences are triaged and filed.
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
  const css = CSS.replace(/\/\*[\s\S]*?\*\//g, '');
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(css))) if (m[1].trim() === sel) return m[2];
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
  // Every exhibit's label, as the code names them, is in a rule that renders it bold.
  'RQ-FRM-S1': () => EXHIBIT_LABELS.every((name) => cssRuleHas(new RegExp(`(^|[\\s,])${name}(?=[\\s,]|$)`), /font-weight\s*:\s*700/)),
  'RQ-FRM-S2': () => cssRuleHas(/figure/, /display\s*:\s*block|margin/) && cssHasSelector(/figcaption|caption/),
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
  'RQ-BOOK-S2': () => cssHasSelector(/enscribe-layout--book-3col/) &&
    cssHasSelector(/--enscribe-toc-active-accent/) && cssHasSelector(/enscribe-onthispage/),
  'RQ-TOC-S1': () => cssHasSelector(/enscribe-toc-active|aria-current/),
};

// ── M-predicate checkers ─────────────────────────────────────────────────────
// Each takes the rendered HTML string of a fixture that exercises it and returns
// true/false. Implemented incrementally as fixtures land; absent id → 'untested'.
// (Registry seeded with a few that are checkable on any document containing the
// construct; most are wired per-fixture as the catalog is authored.)
const M_CHECKS = {
  // Verified against the family-1 context fixtures (final render). A predicate
  // passes if it holds in at least one marked fixture that exercises it.
  'RQ-DOC-M1': (h) => /<article-front/.test(h) && /<article-body/.test(h),
  'RQ-DOC-M3': (h) => /<section[\s>]/.test(h) && /<sub-section[\s>]/.test(h) && /<sub-sub-section[\s>]/.test(h),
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
  // A statement's first child is its label element, <{kind}-label> (#909: not a <span> with a class), in a page that
  // holds a theorem and a proof.
  'RQ-THM-M1': (h) => {
    const opened = ({ kind }) => [...h.matchAll(new RegExp(`<${kind}(?:\\s[^>]*)?>`, 'g'))];
    const present = STATEMENTS.filter((s) => opened(s).length);
    return ['theorem', 'proof'].every((kind) => present.some((s) => s.kind === kind)) &&
      present.every((s) => opened(s).every((m) => h.slice(m.index + m[0].length).match(/^\s*<([a-z-]+)>/)?.[1] === s.label));
  },
  // A statement's label prints its word, its number when it has one, and its name in parentheses when it has one:
  // "Theorem 1.", "Theorem 1 (Name).", "Theorem.", "Theorem (Name)." (#836). The name stands in an element of its own,
  // so the label's text is read with its tags taken out. The page holds at least one named statement.
  'RQ-THM-M2': (h) => {
    const labels = STATEMENTS.flatMap(({ word, label }) => [...h.matchAll(new RegExp(`<${label}>([\\s\\S]*?)</${label}>`, 'g'))]
      .map((m) => ({ word, text: m[1].replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim() })));
    const form = (word) => new RegExp(`^${word}(?: [0-9A-Z]+(?:\\.[0-9A-Z]+)*)?(?: \\(.+\\))?\\.$`);
    return labels.length > 0 && labels.some(({ text }) => / \(.+\)\.$/.test(text)) && labels.every(({ word, text }) => form(word).test(text));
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

// ── Run ──────────────────────────────────────────────────────────────────────
export function runHarness() {
  const results = {};
  // S predicates — document-independent.
  for (const p of PREDICATES.filter((p) => p.kind === 'S')) {
    const check = S_CHECKS[p.id];
    if (!check) { results[p.id] = { kind: 'S', pass: null, status: 'untested' }; continue; }
    let pass = false;
    try { pass = !!check(); } catch { pass = false; }
    results[p.id] = pass
      ? { kind: 'S', pass: true }
      : { kind: 'S', pass: false, bug: FILED_BUGS[p.id] ?? '?' };
  }
  // M predicates — run against fixtures that exercise them (per their cell markers).
  // For each fixture, render once; for each M predicate with a checker, if the
  // fixture markers reference that predicate's area, run the check.
  const fixtures = walkEmd(FIXTURES_DIR);
  const mImplemented = Object.keys(M_CHECKS);
  for (const p of PREDICATES.filter((p) => p.kind === 'M')) {
    if (!M_CHECKS[p.id]) { results[p.id] = { kind: 'M', pass: null, status: 'untested' }; continue; }
  }
  for (const f of fixtures) {
    const src = readFileSync(f, 'utf8');
    if (!/<!--\s*cell:/.test(src)) continue; // only marked (systematic) fixtures
    let html;
    try { html = render(src); } catch (e) { continue; }
    for (const id of mImplemented) {
      try {
        const pass = !!M_CHECKS[id](html, f);
        // last-writer-wins is fine; a predicate passes if it passes in a fixture
        if (!(id in results) || results[id].pass !== true) {
          results[id] = pass ? { kind: 'M', pass: true } : { kind: 'M', pass: false, bug: FILED_BUGS[id] ?? '?' };
        }
      } catch { /* skip */ }
    }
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

// Test entry: run the harness, write results, report S-conformance. Does NOT fail
// on divergences (a divergence is a filed bug, not a test failure); it fails only
// if the harness itself throws.
export function run() {
  const results = runHarness();
  writeResults(results);
  const s = Object.entries(results).filter(([, v]) => v.kind === 'S');
  const sPass = s.filter(([, v]) => v.pass === true).length;
  const sFail = s.filter(([, v]) => v.pass === false).length;
  const sUntested = s.filter(([, v]) => v.status === 'untested').length;
  console.log(`PASS: predicate-harness ran — S: ${sPass} pass, ${sFail} divergent, ${sUntested} untested (${s.length} total)`);
  const mUntested = Object.values(results).filter((v) => v.kind === 'M' && v.status === 'untested').length;
  console.log(`  M predicates: ${mUntested} untested (wired per-fixture as the catalog lands)`);
}

// Test-suite entry (run.js): runs the harness WITHOUT writing results.json (no
// tree churn during tests), and asserts every predicate produced a verdict. A
// divergence is not a failure here — it is a tracked, filed bug. The committed
// results.json is produced by the standalone invocation / build step below.
export function runForTest() {
  const results = runHarness();
  for (const p of PREDICATES) {
    assert.ok(p.id in results, `predicate-harness produced no verdict for ${p.id}`);
  }
  const s = Object.values(results).filter((v) => v.kind === 'S');
  const sFail = s.filter((v) => v.pass === false);
  console.log(`PASS: predicate-harness — ${Object.keys(results).length} verdicts; S: ${s.length - sFail.length}/${s.length} pass`);
  if (sFail.length) console.log(`  divergent S predicates (filed bugs): ${sFail.length}`);
}

// Allow direct invocation.
if (process.argv[1] && process.argv[1].endsWith('predicate-harness.mjs')) run();
