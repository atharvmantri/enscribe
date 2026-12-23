// A table's caption written first in its body, through lift and lower and the exports (ruled 2026-12-22, #676;
// packages/ehtml/elements/table.md, "Captions"; recursive-content-spec.md, "One of each").
//
//   - lift and lower: a caption that fits an attribute is written as caption=; one that does not, first in the body;
//     a second caption that was set aside is kept, first in the body. Each reads back to the same page.
//   - the JATS export and the Pandoc export (which Quarto and LaTeX are written from): the caption once, from
//     either form; a caption set aside, never.
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, liftToCanonicalMdast } from '@enscribejs/enscribe';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { exportPandocTree } from '../src/pandoc-export.js';

const HEAD = '<meta type=article>\n<title | Captions>\n</meta>\n\n';
const CHILD = `${HEAD}<table csv #tab:a>\n<caption | Yields from a file>\nA,B\n1,2\n</table>\n`;
const ATTRIBUTE = `${HEAD}<table csv #tab:a caption="Yields from a file">\nA,B\n1,2\n</table>\n`;
const BOTH = `${HEAD}<table csv #tab:a caption="Yields from a file">\n<caption | Set aside>\nA,B\n1,2\n</table>\n`;
const LONG = `${HEAD}<table csv #tab:a>\n<caption>\nFirst paragraph.\n\nSecond paragraph.\n</caption>\nA,B\n1,2\n</table>\n`;

const lift = (source) => serializeCanonical(liftToCanonicalMdast(source), { target: 'canonical' });
function page(source) {
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: '/x/captions.emd', value: source })));
  return html.replace(/<script[\s\S]*?<\/script>/g, '');
}
function jats(source) {
  const proc = buildEnscribePipeline({ embedResources: false });
  return enscribeToJats(proc.runSync(proc.parse(new VFile({ path: '/x/captions.emd', value: source }))));
}
const count = (text, words) => text.split(words).length - 1;
const wordsOf = (tree) => JSON.stringify(tree).match(/"Str","c":"[^"]*"/g)?.map((s) => s.slice(11, -1)).join(' ') ?? '';

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

test('lift writes a caption that opens the body, and fits an attribute, as caption=, and it reads back to the same page', () => {
  const written = lift(CHILD);
  assert.match(written, /caption="Yields from a file"/, written);
  assert.doesNotMatch(written, /<caption/, written);
  assert.equal(page(written), page(CHILD));
});

test('lift writes a caption of two paragraphs back first in the body, and it reads back to the same page', () => {
  const written = lift(LONG);
  assert.match(written, /<table #tab:a csv>\n<caption>\nFirst paragraph\.\n\nSecond paragraph\.\n<\/caption>\nA,B/, written);
  assert.equal(page(written), page(LONG));
});

test('lift keeps a caption that was set aside, first in the body, beside caption=, and it reads back to the same page', () => {
  const written = lift(BOTH);
  assert.match(written, /caption="Yields from a file"/, written);
  assert.match(written, /<caption \| Set aside>\nA,B/, written);
  assert.equal(page(written), page(BOTH));
});

test('lift keeps a set-aside caption that holds mathematics and emphasis as written, and writes the same text each run (review 1)', () => {
  const source = `${HEAD}<table csv #tab:a caption="Yields from a file">\n<caption | Area $r$ in *hectares*>\nA,B\n1,2\n</table>\n`;
  const once = lift(source);
  assert.match(once, /<caption \| Area \$r\$ in \*hectares\*>\nA,B/, once);
  assert.equal(lift(once), once, 'the same text the second time');
  assert.equal(page(once), page(source));
});

test('lift keeps two leading captions apart: the first stays first in the body, the second a row of data (review 5)', () => {
  const source = `${HEAD}<table csv #tab:a>\n<caption | First>\n<caption | Second>\nA,B\n1,2\n</table>\n`;
  const once = lift(source);
  assert.doesNotMatch(once, /caption=/, once);
  assert.equal(lift(once), once, 'the same text the second time');
  assert.equal(page(once), page(source));
});

test('the JATS export writes the caption once, from either form, and never one set aside', () => {
  for (const [form, source] of [['the child', CHILD], ['the attribute', ATTRIBUTE], ['both', BOTH]]) {
    const xml = jats(source);
    assert.equal(count(xml, 'Yields from a file'), 1, `${form}: the caption once\n${xml}`);
    assert.match(xml, /<caption>\s*<p>Yields from a file<\/p>\s*<\/caption>/, `${form}: in the table's <caption>`);
    assert.equal(count(xml, 'Set aside'), 0, `${form}: no caption set aside`);
    assert.match(xml, /<td>1<\/td>/, `${form}: the rows`);
  }
});

test('the Pandoc export, which Quarto and LaTeX are written from, holds the caption once, from either form', () => {
  for (const [form, source] of [['the child', CHILD], ['the attribute', ATTRIBUTE], ['both', BOTH]]) {
    const { tree } = exportPandocTree(source, '/x/captions.emd');
    const words = wordsOf(tree);
    assert.equal(count(words, 'Yields from a file'), 1, `${form}: the caption once: ${words}`);
    assert.equal(count(words, 'Set aside'), 0, `${form}: no caption set aside`);
    const table = tree.blocks.find((b) => b.t === 'Table') ?? tree.blocks.find((b) => b.t === 'Div')?.c[1].find((b) => b.t === 'Table');
    assert.ok(table, `${form}: a table`);
    assert.match(wordsOf(table.c[1]), /Yields from a file/, `${form}: in the table's caption`);
  }
});

export function run_tests() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`data-table-caption (cli): ${failed.length} of ${CASES.length} cases failed`);
}
