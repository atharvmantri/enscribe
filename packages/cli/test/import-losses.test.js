// Nothing an imported document holds vanishes without a report (#187, pandoc-mapper part 3b): where
// the old mapper lost words in silence (the 3a review's B1 to B4) — the blocks and words of a table's
// cells, a figure's caption and the blocks beside its image, the markup and raw content of a
// citation's prefix, a metadata field given as several paragraphs — every word is on the page the
// import makes, and each loss is reported in its row's words, exactly the rows each input takes.
//
// The inputs are mine (fixtures/import-readback/losses/), read through their stored Pandoc trees, so
// this runs with no Pandoc; the read-back guard holds the same inputs to the read-back law.

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { convertPandoc } from '../src/pandoc-import.js';
import { renderArticleTreeFile } from '../src/render-document.js';
import { FIXTURES_DIR, TREE_SUFFIX } from './make-pandoc-trees.mjs';

const DIR = join(FIXTURES_DIR, 'import-readback', 'losses');
const message = (id) => INTERCHANGE.pandoc.import.find((r) => r.id === id).message;

const CASES = [
  {
    source: 'b1-cell-blocks.md',
    what: "a table's cells: a heading, a code block, a list, a line block, raw HTML, a link, a span, an image, a citation",
    words: ['Golf heading', 'hotel code', 'india juliet', 'kilo line lima line', 'november', 'oscar', 'papa words', '(Probe, 2024)'],
    rows: ['table-cell-blocks', 'table-widths', 'image-inline', 'span'],
  },
  {
    source: 'b2-figure.html',
    what: "a figure's caption of two paragraphs, its image's description, and a paragraph beside its image (its body, inside it, since #826: nothing is lost)",
    words: ['alt="tango image"', 'Victor caption one.', 'Whiskey caption two.', 'Uniform words in the figure.'],
    rows: [],
  },
  {
    source: 'b3-cite-prefix.md',
    what: "a citation's prefix holding a link, raw HTML and a note",
    words: ['see romeo Probe, 2024, p. 4', 'cf. A yankee note. Other, 2023'],
    rows: ['cite-markup'],
  },
  {
    source: 'b4-meta-blocks.md',
    what: 'a title given as two paragraphs, and a date given as a list',
    words: ['First paragraph of the zulu title Second paragraph of the zulu title', 'alpha date bravo date'],
    rows: ['meta-title-blocks', 'meta-date-blocks'],
  },
];

// Trees written by hand, for shapes the independent review of part 3b found: each input's words are
// on the page, nothing on it is a mark of an error or the text of a tag, and the run reports exactly
// the rows named. Added class by class, each seen to fail first.
const A = (id = '', classes = [], kvs = []) => [id, classes, kvs];
const S = (s) => ({ t: 'Str', c: s });
const SP = { t: 'Space' };
const words = (text) => text.split(' ').flatMap((w, i) => (i ? [SP, S(w)] : [S(w)]));
const P = (text) => ({ t: 'Para', c: words(text) });
const Plain = (inlines) => ({ t: 'Plain', c: inlines });
const cell = (inlines) => [A(), { t: 'AlignDefault' }, 1, 1, inlines === null ? [] : [Plain(inlines)]];
const row = (cells) => [A(), cells.map(cell)];
const table = (head, body) => ({ t: 'Table', c: [A(), [null, []], head[0].map(() => [{ t: 'AlignDefault' }, { t: 'ColWidthDefault' }]),
  [A(), head.map(row)], [[A(), 0, [], body.map(row)]], [A(), []]] });
const em = (text) => ({ t: 'Emph', c: words(text) });
const HAND = [];

// A column is parsed by its head's name: a name that is empty, holds a comma or is not the head's own
// cannot name it, so the whole table is parsed (the review of part 3b, finding 1). A row of one
// empty cell is still a row.
HAND.push(
  { what: 'a table whose first head cell is empty, over a column with formatting', rows: [],
    ast: { blocks: [table([[[], words('2023')]], [[[em('Homo')], words('1')]])] }, words: ['<td><i>Homo</i></td>'] },
  { what: 'a table whose head name holds a comma', rows: [],
    ast: { blocks: [table([[words('Mean, SD')]], [[[{ t: 'Strong', c: words('3.2') }, S(','), SP, S('0.1')]]])] }, words: ['<td><b>3.2</b>, 0.1</td>'] },
  { what: 'a table with two heads of one name, one column plain with a literal asterisk', rows: [],
    ast: { blocks: [table([[words('Value'), words('Value')]], [[[em('alpha')], [S('c'), SP, S('*zulu*'), SP, S('d')]]])] }, words: ['<td><i>alpha</i></td>', '<td>c *zulu* d</td>'] },
  { what: 'a table of one column with an empty cell', rows: [],
    ast: { blocks: [table([[words('Site')]], [[words('north')], [[]], [words('south')]])] }, words: ['<td>north</td> </tr> <tr> <td></td> </tr> <tr> <td>south</td>'] },
);

// A metadata entry given as a map keeps its words: its name (or a name of given and family), or else
// every value's; one given as one paragraph is no loss (the review of part 3b, finding 2).
const MI = (text) => ({ t: 'MetaInlines', c: words(text) });
const MM = (fields) => ({ t: 'MetaMap', c: fields });
HAND.push(
  { what: 'an author whose name is given as given and family', rows: ['meta-author-map'],
    ast: { meta: { title: MI('A Probe Title'), author: { t: 'MetaList', c: [MM({ name: MM({ given: MI('Ada'), family: MI('Probe') }) })] } }, blocks: [P('Body words.')] }, words: ['Ada Probe'] },
  { what: 'a date given as a map of fields', rows: ['meta-date-blocks'],
    ast: { meta: { title: MI('A Probe Title'), date: MM({ year: { t: 'MetaString', c: '2024' }, month: { t: 'MetaString', c: '3' } }) }, blocks: [P('Body words.')] }, words: ['2024'] },
  { what: 'a keyword given as a map of fields', rows: ['meta-keywords-blocks'],
    ast: { meta: { title: MI('A Probe Title'), keywords: { t: 'MetaList', c: [MI('probes'), MM({ term: MI('savanna') })] } }, blocks: [P('Body words.')] }, words: ['probes, savanna'] },
  { what: 'a title given as a map of fields', rows: ['meta-title-blocks'],
    ast: { meta: { title: MM({ main: MI('A Probe Title') }) }, blocks: [P('Body words.')] }, words: ['A Probe Title'] },
  { what: 'an abstract given as a map of languages', rows: [],
    ast: { meta: { title: MI('A Probe Title'), abstract: MM({ en: MI('An English abstract of the probe.') }) }, blocks: [P('Body words.')] }, words: ['An English abstract of the probe.'] },
  { what: 'a title given as one paragraph of blocks', rows: [],
    ast: { meta: { title: { t: 'MetaBlocks', c: [P('A Probe Title')] } }, blocks: [P('Body words.')] }, words: ['A Probe Title'] },
);

// A heading in an abstract is a paragraph, reported, as in any other container: a section an importer
// builds inside an abstract is folded into a paragraph when rendered (the review of part 3b; #635).
const H = (level, text) => ({ t: 'Header', c: [level, A(text.toLowerCase()), words(text)] });
HAND.push(
  { what: 'an abstract holding two headings', rows: ['header-nested'],
    ast: { meta: { title: MI('A Probe Title'), abstract: { t: 'MetaBlocks', c: [H(2, 'Background'), P('Back words.'), H(2, 'Results'), P('Result words.')] } }, blocks: [P('Body words.')] },
    words: ['Background', 'Back words.', 'Results', 'Result words.'] },
);

// A figure's image keeps its description, as the figure's alt (the review of part 3b, finding 3).
const figure = (id, caption, alt) => ({ t: 'Figure', c: [A(id), [null, caption ? [Plain(words(caption))] : []],
  [Plain([{ t: 'Image', c: [A(), words(alt), ['probe.png', '']] }])]] });
HAND.push(
  { what: 'a figure whose image has a description of its own', rows: [],
    ast: { blocks: [figure('fig-x', 'Probe counts by year.', 'A line chart of probe counts rising')] }, words: ['alt="A line chart of probe counts rising"', 'Probe counts by year.'] },
  { what: 'a figure with no caption, whose image has a description', rows: [],
    ast: { blocks: [figure('', null, 'A map of the probe sites')] }, words: ['alt="A map of the probe sites"'] },
);

// A citation where only words are kept (a table's caption, a cell beyond one paragraph) keeps its
// words: itself as written in Pandoc's citation syntax (the review of part 3b, finding 4).
const cite = (key, prefix = [], suffix = []) => ({ t: 'Cite', c: [[{ citationId: key, citationMode: { t: 'NormalCitation' }, citationPrefix: prefix, citationSuffix: suffix }], []] });
const captioned = (caption, head, body) => { const t = table(head, body); t.c[1] = [null, [Plain(caption)]]; return t; };
HAND.push(
  { what: "a citation in a table's caption", rows: ['table-caption-markup'],
    ast: { blocks: [captioned([...words('A probe table, see'), SP, cite('other2023')], [[words('Site')]], [[words('north')]])] }, words: ['A probe table, see @other2023'] },
  { what: 'a citation in a table cell holding two paragraphs', rows: ['table-cell-blocks'],
    ast: { blocks: [table([[words('Site'), words('Note')]], [[words('north'), words('x')]])].map((t) => { t.c[4][0][3][0][1][1][4] = [{ t: 'Para', c: [cite('probe2024')] }, P('more words')]; return t; }) },
    words: ['@probe2024 more words'] },
);

// A citation's prefix that ends with a comma: of one item, written as `prefix=`, exactly; of several,
// the comma cannot be written before the key, so it is dropped and reported (the review of part 3b).
const BIB = { bibliography: { t: 'MetaInlines', c: [S('probe.bib')] } };
const cites = (...items) => ({ t: 'Cite', c: [items.map(([key, prefix, suffix]) => ({ citationId: key, citationMode: { t: 'NormalCitation' }, citationPrefix: prefix ?? [], citationSuffix: suffix ?? [] })), []] });
HAND.push(
  { what: 'a citation of one item whose prefix ends with a comma', rows: [],
    ast: { meta: BIB, blocks: [{ t: 'Para', c: [...words('As shown'), SP, cites(['probe2024', words('see, e.g.,'), [S(','), SP, S('p. 4')]]), S('.')] }] },
    words: ['(see, e.g., Probe, 2024, p. 4)'] },
  { what: 'a citation of two items whose first prefix ends with a comma', rows: ['cite-markup'],
    ast: { meta: BIB, blocks: [{ t: 'Para', c: [...words('As shown'), SP, cites(['probe2024', words('see,')], ['other2023']), S('.')] }] },
    words: ['see Probe, 2024', 'Other, 2023'] },
);

export function run_tests() {
  for (const c of HAND) {
    const reports = [];
    const tree = convertPandoc(structuredClone({ meta: {}, ...c.ast }), { onDropped: (m) => reports.push(m) });
    const html = String(renderArticleTreeFile(tree, { assetsDir: DIR })).replace(/\s+/g, ' ');
    for (const w of c.words) assert.ok(html.includes(w), `${c.what}: "${w}" is not on the page — ${html.slice(html.indexOf('<article'), html.indexOf('</article>')).slice(0, 600)}`);
    for (const bad of ['??', '&#x3C;']) assert.ok(!html.includes(bad), `${c.what}: the page holds "${bad}" — ${html.slice(html.indexOf('<article'), html.indexOf('</article>')).slice(0, 600)}`);
    assert.deepEqual([...new Set(reports)].sort(), c.rows.map(message).sort(), `${c.what}: the run reports exactly ${c.rows.join(', ') || 'nothing'} — got ${JSON.stringify(reports)}`);
    console.log(`PASS: import-losses — ${c.what}: every word on the page, no mark, ${c.rows.length ? `reported (${c.rows.join(', ')})` : 'nothing reported'}`);
  }
  for (const c of CASES) {
    const ast = JSON.parse(readFileSync(join(DIR, c.source + TREE_SUFFIX), 'utf8')).tree;
    const reports = [];
    const tree = convertPandoc(ast, { onDropped: (m) => reports.push(m) });
    const html = String(renderArticleTreeFile(tree, { assetsDir: DIR })).replace(/\s+/g, ' ');
    for (const w of c.words) assert.ok(html.includes(w), `${c.source} (${c.what}): "${w}" is not on the page`);
    assert.deepEqual([...new Set(reports)].sort(), c.rows.map(message).sort(),
      `${c.source} (${c.what}): the run reports exactly the rows ${c.rows.join(', ')} — got ${JSON.stringify(reports)}`);
    console.log(`PASS: import-losses — ${c.what}: every word on the page, each loss reported (${c.rows.join(', ')})`);
  }
}
