// A table written in HTML says what its grid reader does not show (#865, #869; ruled 2026-12-21 as (B),
// the step before Enscribe's own reader of these tables, #865's design, which removes these messages).
// Each is said twice: a flag row in the table and a message at the table's tag.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../../src/interpreter/index.js';

const HEAD = '<meta type=article>\n<title | Grids>\n</meta>\n\n';
const TABLE_LINE = 5;
const CAPTION = 'Table: the words of its `<caption>` are not shown.';

const plain = (s) => s
  .replace(/&#x3C;/g, '<').replace(/&#x26;/g, '&').replace(/&quot;/g, '"')
  .replace(/[“”]/g, '"').replace(/[‘’]/g, "'");

function render(body) {
  const file = buildEnscribePipeline({}).processSync(HEAD + body);
  const html = String(file);
  const flags = [...html.matchAll(/<td class="enscribe-table-error"[^>]*>([\s\S]*?)<\/td>/g)].map((m) => plain(m[1]).replace(/^⚠ /, ''));
  return { html, flags, messages: file.messages.map((m) => ({ reason: m.reason, line: m.line })) };
}

function saidTwice(r, words) {
  assert.deepEqual(r.flags.filter((f) => f === words), [words], `the table is flagged once: ${words}\n  flags: ${JSON.stringify(r.flags)}`);
  const same = r.messages.filter((m) => m.reason === words);
  assert.equal(same.length, 1, `the run says it once: ${words}\n  run: ${JSON.stringify(r.messages.map((m) => m.reason))}`);
  assert.equal(same[0].line, TABLE_LINE, 'at the table\'s line');
}

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('#869 — a <caption> the grid reader is given is said (the pipe form)', () => {
  const r = render('<table #tab:p |\n<caption>First words.\n\nSecond words.</caption>\n<tr><td>1</td></tr>\n>\n');
  saidTwice(r, CAPTION);
  assert.ok(/<td>1<\/td>/.test(r.html), 'the rows are still shown');
});

test('#869 — a <caption> the grid reader is given is said (the long form)', () => {
  saidTwice(render('<table #tab:r>\n<caption>First words.\n\nSecond words.</caption>\n<tr><td>3</td></tr>\n</table>\n'), CAPTION);
});

test('#869 — a <caption> taken before the grid is shown, and nothing is said', () => {
  const r = render('<table #tab:q |\n<caption>\nFirst words.\n\nSecond words.\n</caption>\n<tr><td>2</td></tr>\n>\n');
  assert.ok(/First words\./.test(r.html) && /Second words\./.test(r.html), 'the caption is shown');
  assert.deepEqual(r.flags, []);
  assert.deepEqual(r.messages.filter((m) => m.reason.startsWith('Table:')), []);
});

test('#865 — a cell written in Enscribe\'s own form is said, with how to write it', () => {
  const r = render('<table>\n<tr><th rowspan=2 | Site><th colspan=2 | Plots></tr>\n<tr><td | North><td>4</td></tr>\n</table>\n');
  saidTwice(r, 'Table: Enscribe does not read a cell written as `<th rowspan=2 | Site>`. Write `<th rowspan=2>Site</th>`.');
  saidTwice(r, 'Table: Enscribe does not read a cell written as `<th colspan=2 | Plots>`. Write `<th colspan=2>Plots</th>`.');
  saidTwice(r, 'Table: Enscribe does not read a cell written as `<td | North>`. Write `<td>North</td>`.');
  assert.ok(/<td>4<\/td>/.test(r.html), 'the other cells are shown');
});

test('words outside a cell are said', () => {
  saidTwice(render('<table>\n<tr><td>a</td></tr>\nstray words\n</table>\n'), 'Table: words outside a cell are not shown: stray words');
});

test('review 4 — a <caption> inside a table that took one from caption= is the gate\'s to say, once', () => {
  const r = render('<table caption="X">\n<caption>Y</caption>\n<tr><td>1</td></tr>\n</table>\n');
  assert.deepEqual(r.messages.filter((m) => /caption/.test(m.reason)).length, 1, JSON.stringify(r.messages.map((m) => m.reason)));
  assert.deepEqual(r.flags.filter((f) => f === CAPTION), [], 'the grid reader does not say it too');
});

test('a table written in HTML with nothing skipped says nothing', () => {
  const r = render('<table>\n<thead><tr><th>Site</th></tr></thead>\n<tr><td>North</td></tr>\n</table>\n');
  assert.deepEqual(r.flags, []);
  assert.deepEqual(r.messages.filter((m) => m.reason.startsWith('Table:')), []);
});

export function run() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`html-table-skips: ${failed.length} of ${CASES.length} cases failed`);
}
