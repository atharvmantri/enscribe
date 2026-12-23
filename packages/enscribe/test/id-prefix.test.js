// The prefix of an element's id (`id_prefix`, packages/ehtml/SPEC.md): the vocabulary states which
// prefix each element a reference can reach takes, once, and the engine states the word each prefix
// prints (DEFAULT_PREFIXES, core/xref-prefixes.js). These tests bind the two, since the vocabulary
// package cannot read the engine:
//   - every value of the field is a key of the dictionary of words;
//   - every key of the dictionary is the value of some element's field;
//   - every element the engine numbers (NUMBERED_TAGNAMES that the vocabulary holds), every section
//     kind, and the two other kinds the engine registers (code-block, note) declares the field.
// The field is a prefix, or `{ <attribute>: { <value>: <prefix> } }` where the element's prefix
// depends on one attribute (a book part's `type`).

import assert from 'node:assert/strict';
import { VOCABULARY } from '@enscribejs/ehtml';
import { DEFAULT_PREFIXES } from '../src/core/xref-prefixes.js';
import { NUMBERED_TAGNAMES } from '../src/interpreter/plugins/numbering.js';
import { SECTION_TAGNAMES } from '../src/interpreter/lib/section-kinds.js';

/** Every prefix an entry's field names, with where it is named. */
function prefixesOf(name, field) {
  if (typeof field === 'string') return [[field, name]];
  assert.ok(field && typeof field === 'object' && Object.keys(field).length === 1,
    `${name}: id_prefix is a prefix, or a map from one attribute's values to prefixes`);
  const [[attribute, byValue]] = Object.entries(field);
  assert.ok(byValue && typeof byValue === 'object', `${name}: id_prefix.${attribute} maps values to prefixes`);
  return Object.entries(byValue).map(([value, prefix]) => [prefix, `${name}[${attribute}=${value}]`]);
}

export function run() {
  const named = [];
  const entries = Object.entries(VOCABULARY).filter(([key, spec]) => spec._sourceFile === `${key}.md`);
  for (const [name, spec] of entries) if (spec.id_prefix !== undefined) named.push(...prefixesOf(name, spec.id_prefix));

  for (const [prefix, where] of named) {
    assert.ok(Object.hasOwn(DEFAULT_PREFIXES, prefix), `${where}: id_prefix "${prefix}" is not a prefix the engine prints a word for (DEFAULT_PREFIXES)`);
  }
  for (const prefix of Object.keys(DEFAULT_PREFIXES)) {
    assert.ok(named.some(([p]) => p === prefix), `the prefix "${prefix}" (DEFAULT_PREFIXES) is no element's id_prefix`);
  }
  const mustDeclare = [...NUMBERED_TAGNAMES.keys(), ...SECTION_TAGNAMES, 'code-block', 'note']
    .filter((name) => VOCABULARY[name]);
  for (const name of mustDeclare) {
    assert.ok(VOCABULARY[name].id_prefix !== undefined, `<${name}> is numbered or registered by the engine, and declares no id_prefix`);
  }
  console.log(`PASS: id_prefix — ${named.length} prefixes named by the vocabulary, each a word of the engine's; every word named; every numbered element declares one`);
}
