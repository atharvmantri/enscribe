// The guard of the rows of Markdown forms (#817; notes/specs/idioms.md, "The rows"). Each row's examples are rendered
// alone, and what happens is held to the row: the nodes the gate makes, the warnings the run says, the page's words
// and HTML, and for a form shown as typed, the page's words against the example's characters. A row says what
// Enscribe does today, so the guard has no list of known failures: a row it cannot hold fails, and the commit that
// changes Enscribe changes the row. A second part holds that the guard fails on rows that are false.
//
// Every row and every false row below was written for this table.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { MARKDOWN_FORMS, plainWords, isIdiomRow, tagsOfRow, markdownFormOf } from '../src/core/markdown-forms.js';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const HAPPENS = new Set(['works', 'differs', 'as-typed']);
const FROM = new Set(['CommonMark', 'GitHub', 'Pandoc', 'HTML']);

const processor = buildEnscribePipeline();

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) => s.replace(/&#x([0-9a-f]+);|&#(\d+);|&([a-z]+);/gi,
  (m, hex, dec, name) => (hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(+dec) : ENTITIES[name] ?? m));

/** An example as a file holds it: ending with a line end. */
const asFile = (text) => (text.endsWith('\n') ? text : `${text}\n`);

/** What the page makes of one example: its HTML (one line), its words, and the rules of the run's warnings. */
function render(text) {
  const file = processor.processSync(new VFile({ value: asFile(text) }));
  const page = String(file);
  const article = (/<article[^>]*>([\s\S]*?)<\/article>/.exec(page)?.[1] ?? page)
    .replace(/<style[\s\S]*?<\/style>/g, '').replace(/<script[\s\S]*?<\/script>/g, '');
  const html = article.replace(/\n\s*/g, ' ');
  const words = decode(article.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
  const tips = file.messages.filter((m) => m.tip).map((m) => ({ tip: m.tip, markdown: m.markdown, reason: m.reason }));
  return { html, words, warns: file.messages.map((m) => m.ruleId).sort(), tips };
}

/** The names of the nodes the gate makes of an example: a tag's name, else the name the page writes it with, else its kind. */
function nodesOf(text) {
  const names = new Set();
  (function walk(node) {
    names.add(node.type === 'enscribeTag' ? node.tagname : node.data?.hName ?? node.type);
    for (const child of node.children ?? []) walk(child);
    if (Array.isArray(node.content)) for (const child of node.content) walk(child);
  })(liftToCanonicalMdast(asFile(text)));
  return names;
}

/** The codes a "You type" cell quotes, as CommonMark reads a code span. */
function codesIn(shown) {
  return [...shown.matchAll(/(`+)(.+?)\1(?!`)/g)].map(([, , code]) => (/^ .* $/.test(code) ? code.slice(1, -1) : code));
}

/** A page's words with its typography taken back to the characters typed, and no spaces: for a form shown as typed. */
const asTyped = (s) => s.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/—/g, '---').replace(/–/g, '--')
  .replace(/…/g, '...').replace(/\s+/g, '');

/** What is wrong with a row, as sentences; none when the row holds. */
export function faultsOf(row) {
  const faults = [];
  if (!HAPPENS.has(row.happens)) faults.push(`"happens" is ${row.happens}, not works, differs or as-typed`);
  if (!FROM.has(row.from)) faults.push(`"from" is ${row.from}, not CommonMark, GitHub, Pandoc or HTML`);
  if (!row.type?.length || !row.says || !row.shown) faults.push('a row needs examples, "shown" and "says"');
  for (const code of codesIn(row.shown ?? '')) {
    if (!row.type.some((example) => example.includes(code))) faults.push(`"shown" quotes ${code}, which no example holds`);
  }
  const nodes = new Set();
  const htmls = [];
  row.type.forEach((example, i) => {
    const { html, words, warns, tips } = render(example);
    for (const name of nodesOf(example)) nodes.add(name);
    const expected = [...(row.warns ?? [])].sort();
    if (warns.join() !== expected.join()) faults.push(`example ${i + 1}: the run says [${warns}], the row [${expected}]`);
    const shows = row.shows?.[i] ?? row.shows?.[0];
    if (shows !== undefined && words !== shows) faults.push(`example ${i + 1}: the page shows "${words}", the row "${shows}"`);
    if (row.happens === 'as-typed' && asTyped(words) !== asTyped(example)) {
      faults.push(`example ${i + 1}: the page shows "${words}", not the characters typed`);
    }
    htmls.push(html);
    // The tip: the first example's run says the row's tip, its plain words the Markdown words without their
    // backticks; and an example of a row that names no tip gets none.
    if (row.tip && i === 0) {
      const said = tips.filter((t) => t.tip === row.tip);
      if (said.length !== 1) faults.push(`example 1: the run says the tip "${row.tip}" ${said.length} times, not once`);
      else if (plainWords(said[0].markdown) !== said[0].reason) faults.push(`example 1: the tip's plain words are not its Markdown words: ${said[0].reason}`);
    }
    if (!row.tip && tips.length) faults.push(`example ${i + 1}: the run says the tip "${tips[0].tip}", and the row names none`);
  });
  for (const name of row.becomes ?? []) if (!nodes.has(name)) faults.push(`no example becomes ${name}: the gate makes ${[...nodes].join(', ')}`);
  for (const piece of row.html ?? []) {
    if (!htmls.some((html) => html.includes(piece))) faults.push(`no example's page holds ${piece}`);
  }
  return faults;
}

export async function run() {
  let failed = 0;
  const pass = (name) => console.log(`PASS: markdown-forms — ${name}`);
  const fail = (name, err) => { failed++; console.log(`FAIL: markdown-forms — ${name}\n  ${err.message}`); };
  const check = (name, fn) => { try { fn(); pass(name); } catch (err) { fail(name, err); } };

  check('every row has its own id', () => {
    const ids = MARKDOWN_FORMS.map((row) => row.id);
    assert.equal(new Set(ids).size, ids.length, `an id is used twice: ${ids.filter((id, i) => ids.indexOf(id) !== i)}`);
  });

  const counts = {};
  for (const row of MARKDOWN_FORMS) counts[row.happens] = (counts[row.happens] ?? 0) + 1;
  check(`each of the ${MARKDOWN_FORMS.length} rows holds: what the gate makes, what the run says, what the page shows ` +
    `(${counts.works} work, ${counts.differs} work differently, ${counts['as-typed']} are shown as typed)`, () => {
    const faults = MARKDOWN_FORMS.flatMap((row) => faultsOf(row).map((fault) => `${row.id}: ${fault}`));
    assert.deepEqual(faults, []);
  });

  // The guard fails on a false row: a wrong node, a wrong warning, a wrong page, a form said to be shown as typed
  // that is read, a code in "shown" that no example holds, a word for "happens" it does not know, a tip the run does
  // not say, and a tip the run says that the row does not name.
  check('a false row fails the guard, for each thing a row says', () => {
    const base = { id: 'x', from: 'CommonMark', says: 'bold', shown: '`**bold**`', type: ['Some **bold** words.'] };
    const falseRows = {
      'a node it does not become': { ...base, happens: 'works', becomes: ['i'] },
      'a warning the run does not say': { ...base, happens: 'works', warns: ['unknown-tag'] },
      'words the page does not show': { ...base, happens: 'works', shows: ['Some bold words!'] },
      'HTML the page does not hold': { ...base, happens: 'works', html: ['<em>'] },
      'shown as typed, but read': { ...base, happens: 'as-typed' },
      'a code no example holds': { ...base, happens: 'works', shown: '`__bold__`' },
      'a word for "happens" it does not know': { ...base, happens: 'sometimes' },
      'a tip the run does not say': { ...base, happens: 'works', becomes: ['b'], tip: 'link' },
      'no tip, where the run says one': { id: 'y', from: 'CommonMark', says: 'shown as typed', shown: '`[a](https://x.example)`',
        type: ['See [a](https://x.example).'], happens: 'as-typed', warns: ['markdown-as-typed'] },
    };
    for (const [what, falseRow] of Object.entries(falseRows)) {
      assert.ok(faultsOf(falseRow).length > 0, `the guard passes a row with ${what}`);
    }
    assert.deepEqual(faultsOf({ ...base, happens: 'works', becomes: ['b'] }), [], 'the true row passes');
  });

  // Each element's Markdown form, for its pages (idioms.md, "The rows"): every tag the gate makes of a row the
  // language reads has a row of its own, and markdownFormOf stops when one has not.
  check('every tag read from Markdown has a row that makes it alone, which its pages name', () => {
    const form = markdownFormOf(liftToCanonicalMdast);
    const read = new Set(MARKDOWN_FORMS.filter(isIdiomRow).flatMap((row) => [...tagsOfRow(row, liftToCanonicalMdast)]));
    assert.ok(read.size > 0, 'no row the language reads makes a tag');
    assert.deepEqual([...form.keys()].sort(), [...read].sort());
  });
  check('markdownFormOf stops when a tag is made only with another', () => {
    // A lift that makes <b> and <i>, side by side, of every example: no row makes either alone. (A tag inside another
    // is the outer one's, as a list's items are the list's, tagsOfRow.)
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [{ type: 'enscribeTag', tagname: 'b', children: [] }, { type: 'enscribeTag', tagname: 'i', children: [] }] }] };
    assert.throws(() => markdownFormOf(() => tree), /No row of Markdown forms makes <b> \(made with other tags by [^)]+\); <i> /);
  });

  if (failed) throw new Error(`markdown-forms: ${failed} check(s) failed`);
}
