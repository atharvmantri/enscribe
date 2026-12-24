// The stylesheet's rules for a document written in HTML (notes/specs/ehtml-spelling.md, "One stylesheet for every
// compartment" and "Before the library runs").
//
// Each Enscribe tag's compartment links Enscribe's stylesheet, so its host's rules live there: in a compartment,
// `:host` is the tag that holds it, and outside one it matches nothing. Two lists of tags in those rules come from
// the vocabulary, and are written into default.css between marker lines:
//   - the tags that stand in a line of text and show in it, which keep no block box when a link points to them
//     (content-model.js INLINE_TAGNAMES less BLOCK_SHOWING_TAGNAMES, by each tag's HTML name: a tag that shows as a
//     block keeps its box wherever it stands, shape-tokens.md, "How an element shows");
//   - the tags whose words a reader never sees as written (each entry that declares `html_words`), hidden in a file
//     written by hand until the library has defined them, so their words do not flash before it runs.
// The declarations stay written in the stylesheet, after each END line, where a theme author reads them:
//
//   node scripts/gen-compartment-rules.mjs            # write the lists
//   node scripts/gen-compartment-rules.mjs --check    # the gate: each list is the one the vocabulary gives (root `check:compartments`)

import { writeMarkedLists } from './lib/marked-lists.mjs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VOCABULARY } from '@enscribejs/ehtml';
import { INLINE_TAGNAMES, BLOCK_SHOWING_TAGNAMES } from '../packages/enscribe/src/interpreter/lib/content-model.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CSS = join(ROOT, 'packages/enscribe/src/interpreter/assets/default.css');

// Each entry of the vocabulary under its own file (not an alias), with the HTML name of a tag Enscribe acts on (rule 3).
const entries = Object.entries(VOCABULARY).filter(([key, entry]) => entry._sourceFile === `${key}.md` && entry.html_name?.includes('-'));
const htmlNames = (keep) => [...new Set(entries.filter(keep).map(([, entry]) => entry.html_name))].sort();

/** Each list: its marker lines, and the names it holds. */
const RULES = [
  {
    what: 'tags in a line of text',
    names: htmlNames(([key]) => INLINE_TAGNAMES.has(key) && !BLOCK_SHOWING_TAGNAMES.has(key)),
    source: 'content-model.js INLINE_TAGNAMES, less BLOCK_SHOWING_TAGNAMES',
    begin: '/* ── BEGIN generated: tags in a line of text (scripts/gen-compartment-rules.mjs) — do not edit; made from the vocabulary (content-model.js INLINE_TAGNAMES, less BLOCK_SHOWING_TAGNAMES). ── */',
    end: '/* ── END generated: tags in a line of text ── */',
  },
  {
    what: 'tags hidden until defined',
    names: htmlNames(([, entry]) => entry.html_words !== undefined),
    source: 'the vocabulary\'s html_words',
    begin: '/* ── BEGIN generated: tags hidden until defined (scripts/gen-compartment-rules.mjs) — do not edit; made from the vocabulary (each entry that declares html_words). ── */',
    end: '/* ── END generated: tags hidden until defined ── */',
  },
];

writeMarkedLists({
  who: 'gen-compartment-rules',
  path: DEFAULT_CSS,
  rules: RULES,
  check: process.argv.includes('--check'),
  stale: (rule) => `the list of ${rule.what} in default.css is not the one the vocabulary gives (${rule.source}). Run \`node scripts/gen-compartment-rules.mjs\`.`,
  fresh: () => RULES.map((rule) => `the list of ${rule.what} names the ${rule.names.length} the vocabulary gives`).join('; '),
});
