// The one rule for every exhibit's label (frameable.md, "Every exhibit's label has one look"; reply 56).
//
// "Figure 1.", "Table 1.", "Box 1." and "Minipage 1." have one look. Each label is an element named after the word the
// exhibit labels with (formatLabel: "Figure" gives <figure-label>), and a stylesheet cannot pick elements by the end of
// their name. So the rule's selector is made from the words the frameable code labels with (EXHIBIT_LABELS, from
// KIND_META), and written into default.css between two marker lines. The look itself (the declarations after the
// selector) stays written in the stylesheet, where a theme author reads it:
//
//   node scripts/gen-label-rule.mjs            # write the selector
//   node scripts/gen-label-rule.mjs --check    # the gate: the selector is the one the code gives (root `check:labels`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXHIBIT_LABELS } from '../packages/enscribe/src/interpreter/lib/frameable.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CSS = join(ROOT, 'packages/enscribe/src/interpreter/assets/default.css');
const BEGIN = '/* ── BEGIN generated: exhibit labels (scripts/gen-label-rule.mjs) — do not edit; made from the words the exhibits label with (frameable.js EXHIBIT_LABELS). The look follows the END line. ── */';
const END = '/* ── END generated: exhibit labels ── */';

/** The selector: every exhibit label element, one a line. */
const selector = () => EXHIBIT_LABELS.join(',\n');

/** The stylesheet with its selector made again, or a reason it cannot be. */
function written(css) {
  const from = css.indexOf(BEGIN);
  const to = css.indexOf(END);
  if (from < 0 || to < 0 || to < from) return { error: `default.css holds no "${BEGIN.slice(0, 48)}…" and "${END}" lines, in that order` };
  if (css.indexOf(BEGIN, from + 1) >= 0 || css.indexOf(END, to + 1) >= 0) return { error: 'default.css holds the marker lines more than once' };
  return { css: `${css.slice(0, from)}${BEGIN}\n${selector()}\n${css.slice(to)}` };
}

const check = process.argv.includes('--check');
const css = readFileSync(DEFAULT_CSS, 'utf8');
const made = written(css);
if (made.error) {
  console.error(`gen-label-rule: ${made.error}`);
  process.exit(1);
}
if (check) {
  if (made.css !== css) {
    console.error('gen-label-rule: the exhibit labels\' selector in default.css is not the one the code gives (frameable.js EXHIBIT_LABELS). Run `node scripts/gen-label-rule.mjs`.');
    process.exit(1);
  }
  console.log(`gen-label-rule: the exhibit labels' rule names the ${EXHIBIT_LABELS.length} label elements the code makes`);
} else {
  if (made.css !== css) writeFileSync(DEFAULT_CSS, made.css);
  console.log(`gen-label-rule: ${made.css === css ? 'unchanged' : 'written'} (${EXHIBIT_LABELS.join(', ')})`);
}
