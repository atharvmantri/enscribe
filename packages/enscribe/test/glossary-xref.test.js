// #794 — a reference to a glossary entry resolves into it (notes/specs/interpreter.md, enscribeNumbering, "Glossary entry
// registration"; packages/ehtml/elements/glossary-entry.md, "Cross-referencing"). Every input here was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const GLOSSARY = `Rivers hold <xref @term:otter> families.

<glossary>
  <glossary-entry #term:otter>
    <dt | Otter>
    <dd | A small animal of the river.>
  </glossary-entry>
</glossary>`;

export function run() {
  {
    const file = buildEnscribePipeline({}).processSync(GLOSSARY);
    const html = String(file);
    assert.ok(/<glossary-entry id="term:otter">/.test(html), '#794: the entry keeps its id');
    assert.ok(/Rivers hold <a href="#term:otter" class="xref"[^>]*>otter<\/a> families\./.test(html),
      `#794: the reference is a link into the entry, printing the label's tail: ${html.match(/Rivers hold .{0,80}/)?.[0]}`);
    assert.ok(!/xref-error|\?\?xref/.test(html), '#794: no error mark');
    assert.deepEqual(file.messages.filter((m) => /target-not-found/.test(String(m.ruleId ?? '') + m.message)).map(String), [], '#794: no "target not found" message');
    console.log('PASS: #794 — a reference to a glossary entry with an id resolves into it and prints the label\'s tail');
  }
  {
    const html = String(buildEnscribePipeline({}).processSync('See <xref @term:none>.\n\n<glossary>\n  <glossary-entry>\n    <dt | None>\n    <dd | No id.>\n  </glossary-entry>\n</glossary>'));
    assert.ok(/class="xref-error"/.test(html), '#794: an entry with no id is no target; a reference to an id no entry has still says so');
    console.log('PASS: #794 — an entry with no id is not a target');
  }
}
