// The owner of a known failure that no open issue removes (notes/specs/documentation.md, "What translates"; reply
// 29-106): the line of docs-gen/known-problems.json that records the problem, named by its `key`. Every registry of
// known failures (`*.known-failures.js`) writes such an owner with `knownProblem(key)`, so a registry whose key no line
// of the file holds fails to load, wherever it is read: by its guard, and by the generator of "What translates".

import { readFileSync } from 'node:fs';

const FILE = new URL('../../../docs-gen/known-problems.json', import.meta.url);
const KEYS = new Set(Object.values(JSON.parse(readFileSync(FILE, 'utf8'))).filter(Array.isArray).flat().map((p) => p.key).filter(Boolean));

/** What an owner that is a known problem begins with; the generator reads it. */
export const KNOWN_PROBLEM = 'known problem: ';

/** Whether an owner is a known problem the file holds, as `knownProblem` gives it: for a guard that checks an owner's form. */
export const isKnownProblem = (owner) => typeof owner === 'string' && owner.startsWith(KNOWN_PROBLEM) && KEYS.has(owner.slice(KNOWN_PROBLEM.length));

/** The owner `known problem: <key>`, where docs-gen/known-problems.json has a line with that key. */
export function knownProblem(key) {
  if (!KEYS.has(key)) throw new Error(`known-problem: docs-gen/known-problems.json has no line with the key "${key}"`);
  return `${KNOWN_PROBLEM}${key}`;
}
