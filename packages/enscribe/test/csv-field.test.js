// The one writer of a CSV field, beside the reader that reads it back (handlers/table.js: csvField, parseCsv;
// documentation.md, "The comparison page"; the review of comparison-planned, finding 3). What it writes, the reader reads
// back as it was: a comma, a quote, a line break of either kind, and a space at an edge, which the reader trims.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import * as table from '../src/interpreter/handlers/table.js';

export function run() {
  assert.equal(typeof table.csvField, 'function', 'handlers/table.js writes a CSV field beside its reader');
  const values = ['plain', 'a,b', 'say "hi"', 'one\ntwo', 'cr\rhere', ' lead', 'trail ', '<a href=#x title="t" | ✓>'];
  const line = values.map(table.csvField).join(',');
  const { rows } = table.parseCsv(`${values.map((_, i) => `c${i}`).join(',')}\n${line}`, { hasHeaders: true });
  assert.deepEqual(rows, [values], `the reader reads the row back as written: ${line}`);
  assert.equal(table.csvField('plain'), 'plain', 'a field that needs no quotes has none');
  console.log('PASS: csv-field — what csvField writes, parseCsv reads back as it was');
}
