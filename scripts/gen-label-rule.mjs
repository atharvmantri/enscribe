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

import { writeMarkedLists } from './lib/marked-lists.mjs';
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

writeMarkedLists({
  who: 'gen-label-rule',
  path: DEFAULT_CSS,
  rules: RULES,
  check: process.argv.includes('--check'),
  stale: (rule) => `the ${rule.what}' selector in default.css is not the one the code gives (${rule.source}). Run \`node scripts/gen-label-rule.mjs\`.`,
  fresh: () => RULES.map((rule) => `the ${rule.what}' rule names the ${rule.names.length} label elements the code makes`).join('; '),
});
