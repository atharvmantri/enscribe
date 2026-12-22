// The rules for every exhibit's label and every statement's label (frameable.md, "Every exhibit's label has one
// look"; replies 56 and 57).
//
// "Figure 1.", "Table 1.", "Box 1." and "Minipage 1." have one look, and "Theorem 1.", "Lemma 2." … "Proof." have one
// of their own. Each label is an element named after the word it labels with ("Figure" gives <figure-label>), and a
// stylesheet cannot pick elements by the end of their name. So each rule's selector is made from what the code knows,
// and written into default.css between two marker lines:
//   - the exhibits' labels, from the words the frameable code labels with (frameable.js EXHIBIT_LABELS, from KIND_META);
//   - the statements' labels, from the vocabulary's category of statements (handlers/theorem.js STATEMENT_LABELS).
// The look itself (the declarations after each selector) stays written in the stylesheet, where a theme author reads it:
//
//   node scripts/gen-label-rule.mjs            # write the selectors
//   node scripts/gen-label-rule.mjs --check    # the gate: each selector is the one the code gives (root `check:labels`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXHIBIT_LABELS } from '../packages/enscribe/src/interpreter/lib/frameable.js';
import { STATEMENT_LABELS } from '../packages/enscribe/src/interpreter/handlers/theorem.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CSS = join(ROOT, 'packages/enscribe/src/interpreter/assets/default.css');

/** Each rule: its marker lines, and the names its selector holds. */
const RULES = [
  {
    what: 'exhibit labels',
    names: EXHIBIT_LABELS,
    source: 'frameable.js EXHIBIT_LABELS',
    begin: '/* ── BEGIN generated: exhibit labels (scripts/gen-label-rule.mjs) — do not edit; made from the words the exhibits label with (frameable.js EXHIBIT_LABELS). The look follows the END line. ── */',
    end: '/* ── END generated: exhibit labels ── */',
  },
  {
    what: 'statement labels',
    names: STATEMENT_LABELS,
    source: 'handlers/theorem.js STATEMENT_LABELS',
    begin: '/* ── BEGIN generated: statement labels (scripts/gen-label-rule.mjs) — do not edit; made from the vocabulary\'s category of statements (handlers/theorem.js STATEMENT_LABELS). The look follows the END line. ── */',
    end: '/* ── END generated: statement labels ── */',
  },
];

/** The stylesheet with one rule's selector made again, or a reason it cannot be. */
function written(css, rule) {
  const from = css.indexOf(rule.begin);
  const to = css.indexOf(rule.end);
  if (from < 0 || to < 0 || to < from) return { error: `default.css holds no ${rule.what} marker lines ("${rule.begin.slice(0, 48)}…" and "${rule.end}"), in that order` };
  if (css.indexOf(rule.begin, from + 1) >= 0 || css.indexOf(rule.end, to + 1) >= 0) return { error: `default.css holds the ${rule.what} marker lines more than once` };
  return { css: `${css.slice(0, from)}${rule.begin}\n${rule.names.join(',\n')}\n${css.slice(to)}` };
}

const check = process.argv.includes('--check');
const css = readFileSync(DEFAULT_CSS, 'utf8');
let made = css;
const stale = [];
for (const rule of RULES) {
  const next = written(made, rule);
  if (next.error) {
    console.error(`gen-label-rule: ${next.error}`);
    process.exit(1);
  }
  if (next.css !== made) stale.push(rule);
  made = next.css;
}
if (check) {
  if (stale.length) {
    for (const rule of stale) console.error(`gen-label-rule: the ${rule.what}' selector in default.css is not the one the code gives (${rule.source}). Run \`node scripts/gen-label-rule.mjs\`.`);
    process.exit(1);
  }
  console.log(`gen-label-rule: ${RULES.map((rule) => `the ${rule.what}' rule names the ${rule.names.length} label elements the code makes`).join('; ')}`);
} else {
  if (made !== css) writeFileSync(DEFAULT_CSS, made);
  console.log(`gen-label-rule: ${made === css ? 'unchanged' : `written (${stale.map((rule) => rule.what).join(', ')})`}`);
}
