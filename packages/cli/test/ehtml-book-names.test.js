// Each element's section in the eHTML Vocabulary has a paragraph "In HTML" that says how the element is written in
// HTML (notes/specs/documentation.md, rule 10, says what it holds; #933). The test holds it two ways:
//   - to the vocabulary: each fact of the entry the rule names is in the paragraph, and a sentence whose field the
//     entry does not set is not;
//   - to the reader of HTML documents: each claim the paragraph makes about an attribute, a child tag or a kind is
//     written in HTML and read back with `readHtmlDocument`, which must give what the shorthand gives.

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liftToCanonicalMdast, readHtmlDocument } from '@enscribejs/enscribe';
import { VOCABULARY } from '@enscribejs/ehtml';
import { rootNames } from '../../enscribe/src/elements/read-elements.js';

const PAGES = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'docs-source', 'ehtml');

// What the reader does not yet read back as the paragraph says, each with its issue. One that the reader starts to
// read back fails the test, so the line goes with the fix.
const KNOWN = new Map([
  ['p type', 948],        // a paragraph written in HTML loses its settings
  ['svg viewBox', 949],   // HTML gives the reader the name in lower case
  // A list written in HTML stays HTML's own <ul> or <ol> until the lists' third branch reads it as the shorthand's list
  // (read-elements.js, the LIFESPAN line in NAMES).
  ['list ordered', 886],
  ['list reversed', 886],
  ['list start', 886],
  ['list marker', 886],
]);

/** The plain text of a node: its text, and the words of the codes in it. */
function textOf(node) {
  if (node.type === 'text') return node.value;
  if (node.type === 'enscribeTag' && typeof node.content === 'string') return node.content;
  const kids = node.type === 'enscribeTag' ? node.content : node.children;
  return (Array.isArray(kids) ? kids : []).map(textOf).join('');
}

/** Each element's section on the eHTML pages, with its paragraphs that start "In HTML": element → [line]. */
function inHtmlLines() {
  const sections = new Map();
  for (const file of readdirSync(PAGES).filter((f) => f.endsWith('.emd'))) {
    let element = null;
    (function walk(node) {
      if (typeof node.id === 'string' && (node.id.startsWith('sec:') || node.id.startsWith('eh-'))) {
        element = node.id.startsWith('eh-') ? node.id.slice(3) : null;
        if (element && !sections.has(element)) sections.set(element, []);
      }
      if (node.type === 'paragraph' && element) {
        const text = textOf(node).replace(/\s+/g, ' ').trim();
        if (text.startsWith('In HTML')) sections.get(element).push(text);
      }
      for (const child of node.children ?? []) walk(child);
      if (Array.isArray(node.content)) for (const child of node.content) walk(child);
    })(liftToCanonicalMdast(readFileSync(join(PAGES, file), 'utf8')));
  }
  return sections;
}

/** The first tag the reader makes for `name` of a document holding `html` in the root `root`, or null. */
function readBack(html, name, root = 'emd-article') {
  let found = null;
  (function walk(node) {
    if (found) return;
    if (node.type === 'enscribeTag' && node.tagname === name) { found = node; return; }
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  })(readHtmlDocument(`<${root}>${html}</${root}>`).tree);
  return found;
}

/** Whether a tag holds, at any depth, a tag named `name`: among its children, or its parts (a tag whose words are kept
 *  holds its caption and title there, read-elements.js, `readKept`). */
function holds(node, name) {
  const kids = [...(node.children ?? []), ...(Array.isArray(node.content) ? node.content : []), ...(node.parts ?? [])];
  return kids.some((k) => (k.type === 'enscribeTag' && k.tagname === name) || holds(k, name));
}

const listOf = (words) => words.split(/, | and | or /);

export function run_tests() {
  const sections = inHtmlLines();
  const faults = [];
  const lost = new Set();
  let held = 0;
  for (const [name, entry] of Object.entries(VOCABULARY)) {
    // An element is a name that is its own file's name; a second name for it (`quote`, `figure`) has no section.
    if (basename(entry._sourceFile ?? '', '.md') !== name) continue;
    const lines = sections.get(name);
    if (!lines) { faults.push(`<${name}> has no section in the eHTML Vocabulary`); continue; }
    if (lines.length !== 1) { faults.push(`<${name}>: ${lines.length} "In HTML" paragraphs`); continue; }
    const [line] = lines;
    const fault = (what) => faults.push(`<${name}>: ${what}, in ${JSON.stringify(line)}`);
    // `text` is in the paragraph exactly when the entry sets the field (`marker` names the sentence when it is not).
    const says = (set, text, marker = text) => {
      if (set && !line.includes(text)) fault(`it does not say ${JSON.stringify(text)}`);
      if (!set && line.includes(marker)) fault(`it says ${JSON.stringify(marker)}, which the entry does not set`);
    };

    // ── To the vocabulary ──
    says(!entry.html_name, 'an author does not write it');
    if (!entry.html_name) { held++; continue; }
    says(true, `In HTML: <${entry.html_name}>.`);
    says(Boolean(entry.html_name_whole), `it is written <${entry.html_name_whole}>.`, 'Where HTML would end it');
    says(entry.authoring === 'generated', 'Enscribe makes what it holds');
    says(entry.html_words === 'arguments', "Its citation items are the tag's words");
    const attrs = entry.enscribe_attributes ?? {};
    const words = (attrs.positional ?? []).map((p) => p.name);
    for (const w of words) says(true, `The shorthand's bare word is the attribute ${w}.`);
    if (!words.length) says(false, '', "The shorthand's bare word");
    const key = `The id the reference points to is the attribute ${entry.html_key}.`;
    says(Boolean(entry.html_key), key, 'The id the reference');
    const children = Object.entries(attrs.kwargs ?? {}).filter(([, d]) => d.role === 'content' && d.lifts_to_child);
    for (const [, d] of children) says(true, `<${VOCABULARY[d.lifts_to_child].html_name}>`);
    says(children.length > 0, 'child tag');
    const flags = Object.keys(attrs.booleans ?? {});
    // A flag that declares its own name is written as that name, not as an attribute (SPEC.md, `html_name`).
    const namedFlags = flags.filter((f) => attrs.booleans[f].html_name);
    const attributeFlags = flags.filter((f) => !attrs.booleans[f].html_name);
    for (const f of namedFlags) says(true, `With its flag ${f} on, it is written <${attrs.booleans[f].html_name}>.`);
    if (!namedFlags.length) says(false, '', 'With its flag');
    says(attributeFlags.length > 0, `${attributeFlags[0]}="false"`, 'A flag that is off');
    const kinds = (entry.shorthand_expansions ?? []).map((k) => [k, /^(\S+) (\S+)="([^"]*)"$/.exec(k.expands_to)])
      .filter(([, m]) => m);
    const named = kinds.filter(([k]) => k.html_name);
    says(named.length > 0, `Its kinds have tags of their own: ${named.map(([k]) => `<${k.html_name}>`).join(', ')}.`,
      'Its kinds have tags');
    for (const [, m] of kinds.filter(([kind]) => !kind.html_name)) says(true, `<${entry.html_name} ${m[2]}="${m[3]}">`);

    // ── To the reader ──
    const claimedWords = [...line.matchAll(/The shorthand's bare word is the attribute (\S+)\./g)].map((m) => m[1]);
    const claimedKey = /The id the reference points to is the attribute (\S+)\./.exec(line)?.[1];
    const childSentence = /(?:^|\. )Its ([^.]+?) (?:is a child tag|are child tags)/.exec(line);
    const claimedChildren = childSentence ? listOf(childSentence[1]) : [];
    const rootSays = /Its (\S+) is not an attribute: the document's root tag says it, (.+?)\./.exec(line);
    const sameNames = /Its (?:other )?(?:flags and settings|flags|settings) are attributes of the same names\./.test(line);
    claimedWords.forEach((w, i) => {
      if (readBack(`<${entry.html_name} ${w}="w1">x</${entry.html_name}>`, name)?.positional?.[i] !== 'w1') {
        fault(`the reader does not read ${w}="w1" as its bare word`);
      }
    });
    if (claimedKey) {
      const tag = readBack(`<${entry.html_name} ${claimedKey}="a:b"></${entry.html_name}>`, name);
      if (tag?.atRefs?.[0] !== 'a:b') fault(`the reader does not read ${claimedKey}="a:b" as the reference's key`);
    }
    for (const c of claimedChildren) {
      const child = VOCABULARY[c]?.html_name;
      const tag = child && readBack(`<${entry.html_name}><${child}>W</${child}>x</${entry.html_name}>`, name);
      if (!tag || !holds(tag, c)) fault(`the reader does not read <${child}> inside it as its ${c}`);
    }
    if (rootSays) {
      const namedRoots = new Set(listOf(rootSays[2]));
      const roots = rootNames().map((r) => `<${r}>`);
      if (namedRoots.size !== roots.length || roots.some((r) => !namedRoots.has(r))) {
        fault('the roots it names are not the reader\'s');
      }
      for (const root of rootNames()) {
        const tag = readBack(`<${entry.html_name} ${rootSays[1]}="zzz"></${entry.html_name}>`, name, root);
        if (!tag || tag.kwargs?.[rootSays[1]] === 'zzz') fault(`in <${root}>, the reader keeps ${rootSays[1]}="zzz"`);
      }
    }
    // A flag with its own name: the element written with that name reads back with the flag on.
    for (const f of namedFlags) {
      const html = attrs.booleans[f].html_name;
      if (readBack(`<${html}>x</${html}>`, name)?.booleans?.[f] !== true) lost.add(`${name} ${f}`);
    }
    // Every other setting and flag keeps its name: written with it, it reads back under it.
    const other = [...Object.keys(attrs.kwargs ?? {}), ...attributeFlags].filter((k) => !claimedWords.includes(k)
      && k !== claimedKey && !children.some(([c]) => c === k) && k !== rootSays?.[1]);
    if (other.length && !sameNames) fault(`it does not say that ${other.join(', ')} keep their names`);
    if (!other.length && sameNames) fault('it says settings keep their names, and the entry has none left');
    for (const k of other) {
      const flag = attributeFlags.includes(k);
      const tag = readBack(`<${entry.html_name} ${k}="${flag ? 'false' : 'v1'}">x</${entry.html_name}>`, name);
      const ok = flag ? tag?.booleans?.[k] === false : tag?.kwargs?.[k] === 'v1';
      if (!ok) lost.add(`${name} ${k}`);
    }
    for (const [k, m] of kinds) {
      const html = k.html_name ? `<${k.html_name}><emd-title>T</emd-title><p>x</p></${k.html_name}>`
        : `<${entry.html_name} ${m[2]}="${m[3]}"><emd-title>T</emd-title><p>x</p></${entry.html_name}>`;
      if (readBack(html, m[1], 'emd-book')?.kwargs?.[m[2]] !== m[3]) {
        fault(`the reader does not read ${html} as ${k.expands_to}`);
      }
    }
    if (entry.html_words === 'arguments') {
      const tag = readBack(`<p>See <${entry.html_name}>@lee2020, p. 4</${entry.html_name}>.</p>`, name);
      if (tag?.atRefs?.[0] !== 'lee2020') fault('the reader does not read the tag\'s words as its citation items');
    }
    held++;
  }
  for (const k of lost) {
    const [element, setting] = k.split(' ');
    if (!KNOWN.has(k)) faults.push(`<${element}>: the reader does not read ${setting} back under its name`);
  }
  for (const [k, issue] of KNOWN) {
    if (!lost.has(k)) faults.push(`${k} (#${issue}) now reads back: take it off the list of known failures`);
  }
  assert.ok(sections.size > 50, `the eHTML pages' element sections are found: ${sections.size}`);
  assert.deepEqual(faults, []);
  console.log(`PASS: ehtml-book-names — the paragraph "In HTML" of each of the ${held} elements in the eHTML `
    + 'Vocabulary says each fact its entry sets and no other, and the reader of HTML reads each claim back '
    + `(${KNOWN.size} known failures, each with its issue)`);
}
