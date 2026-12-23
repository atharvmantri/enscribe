// The stylesheet's rules for a document written in HTML (notes/specs/ehtml-spelling.md, "One stylesheet for every
// compartment" and "Before the library runs").
//
// Each Enscribe tag's compartment links Enscribe's stylesheet, so its host's rules live there: in a compartment,
// `:host` is the tag that holds it, and outside one it matches nothing. Two lists of tags in those rules come from
// the vocabulary, and are written into default.css between marker lines:
//   - the tags that stand in a line of text, which keep no block box when a link points to them (content-model.js
//     INLINE_TAGNAMES, by each tag's HTML name);
//   - the tags whose words a reader never sees as written (each entry that declares `html_words`), hidden until the
//     library has defined them, so their words do not flash before it runs.
// The declarations stay written in the stylesheet, after each END line, where a theme author reads them:
//
//   node scripts/gen-compartment-rules.mjs            # write the lists
//   node scripts/gen-compartment-rules.mjs --check    # the gate: each list is the one the vocabulary gives (root `check:compartments`)

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOCABULARY } from '../packages/ehtml/src/data.js';
import { INLINE_TAGNAMES } from '../packages/enscribe/src/interpreter/lib/content-model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CSS = join(ROOT, 'packages/enscribe/src/interpreter/assets/default.css');

// Each entry of the vocabulary under its own file (not an alias), with the HTML name of a tag Enscribe acts on (rule 3).
const entries = Object.entries(VOCABULARY).filter(([key, entry]) => entry._sourceFile === `${key}.md` && entry.html_name?.includes('-'));
const htmlNames = (keep) => [...new Set(entries.filter(keep).map(([, entry]) => entry.html_name))].sort();

/** Each list: its marker lines, and the names it holds. */
const RULES = [
  {
    what: 'tags in a line of text',
    names: htmlNames(([key]) => INLINE_TAGNAMES.has(key)),
    source: 'content-model.js INLINE_TAGNAMES',
    begin: '/* ── BEGIN generated: tags in a line of text (scripts/gen-compartment-rules.mjs) — do not edit; made from the vocabulary (content-model.js INLINE_TAGNAMES). ── */',
    end: '/* ── END generated: tags in a line of text ── */',
  },
  {
    what: 'tags hidden until defined',
    names: htmlNames(([, entry]) => entry.html_words !== undefined).map((name) => `${name}:not(:defined)`),
    source: 'the vocabulary\'s html_words',
    begin: '/* ── BEGIN generated: tags hidden until defined (scripts/gen-compartment-rules.mjs) — do not edit; made from the vocabulary (each entry that declares html_words). The rule follows the END line. ── */',
    end: '/* ── END generated: tags hidden until defined ── */',
  },
];

/** The stylesheet with one list made again, or a reason it cannot be. */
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
    console.error(`gen-compartment-rules: ${next.error}`);
    process.exit(1);
  }
  if (next.css !== made) stale.push(rule);
  made = next.css;
}
if (check) {
  if (stale.length) {
    for (const rule of stale) console.error(`gen-compartment-rules: the list of ${rule.what} in default.css is not the one the vocabulary gives (${rule.source}). Run \`node scripts/gen-compartment-rules.mjs\`.`);
    process.exit(1);
  }
  console.log(`gen-compartment-rules: ${RULES.map((rule) => `the list of ${rule.what} names the ${rule.names.length} the vocabulary gives`).join('; ')}`);
} else {
  if (made !== css) writeFileSync(DEFAULT_CSS, made);
  console.log(`gen-compartment-rules: ${made === css ? 'unchanged' : `written (${stale.map((rule) => rule.what).join(', ')})`}`);
}
