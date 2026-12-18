// #748 — an imported picture's width is one a page reads (packages/ehtml/interchange/pandoc.yaml, the figure row;
// render-quality RQ-FRM-M11).
//
// Pandoc's LaTeX reader writes `0.8\textwidth` as `80%` itself, and leaves `\linewidth`, `\textwidth`,
// `\columnwidth` and `.5\linewidth` as written, which a page cannot read. The importer reads a share of the line as
// that share of the column (a space before the backslash, as `0.5 \linewidth`, too); a share and a length are kept as
// they are; any other width, zero among them, is not kept, and the run says so, by the table's row. On Pandoc trees
// the test writes (no Pandoc needed), for a figure and for an image alone.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { convertPandoc, PANDOC_API_VERSION } from '../src/pandoc-import.js';
import { writeImported } from '../src/cli.js';

const str = (words) => words.split(' ').flatMap((w, i) => (i ? [{ t: 'Space' }, { t: 'Str', c: w }] : [{ t: 'Str', c: w }]));
const image = (width) => ({ t: 'Image', c: [['', [], [['width', width]]], str('A probe'), ['probe.png', '']] });
const figure = (width) => ({ t: 'Figure', c: [['fig-a', [], []], [null, [{ t: 'Plain', c: str('A probe caption') }]], [{ t: 'Plain', c: [image(width)] }]] });
const alone = (width) => ({ t: 'Para', c: [image(width)] });

/** The .emd the importer writes for one block, and what the run says. */
function imported(block) {
  const reports = [];
  const tree = convertPandoc({ 'pandoc-api-version': PANDOC_API_VERSION, meta: {}, blocks: [block] }, { table: 'latex', onDropped: (what) => reports.push(String(what)) });
  const file = new VFile({ path: 'probe.tex' });
  const emd = writeImported(tree, file, null);
  for (const m of file.messages) reports.push(String(m.reason));
  return { emd, reports, width: emd.match(/\bwidth=("[^"]*"|[^\s>|]+)/)?.[1]?.replace(/^"|"$/g, '') ?? null };
}

export async function run_tests() {
  const read = [
    ['\\linewidth', '100%'], ['\\textwidth', '100%'], ['\\columnwidth', '100%'],
    ['.5\\linewidth', '50%'], ['0.25\\textwidth', '25%'], ['.333\\columnwidth', '33.3%'], ['0.5 \\linewidth', '50%'],
    ['50%', '50%'], ['5cm', '5cm'], ['300', '300'],
  ];
  for (const [written, expected] of read) {
    const f = imported(figure(written));
    assert.equal(f.width, expected, `a figure's width ${written} is read as ${expected} (${f.emd.trim()})`);
    assert.ok(!f.reports.some((r) => /width/i.test(r)), `nothing is said of ${written} (${f.reports.join(' | ')})`);
  }
  assert.equal(imported(alone('.5\\linewidth')).width, '50%', 'an image alone: its width is read as a figure\'s is');
  console.log('PASS: picture-width-import — a share of the line, as LaTeX writes it, is read as that share; a share and a length are kept');

  for (const make of [figure, alone]) {
    for (const written of ['half', '0\\linewidth', '0']) {
      const f = imported(make(written));
      assert.equal(f.width, null, `${make.name}: a width that is none (${written}) is not kept (${f.emd.trim()})`);
      assert.ok(f.reports.some((r) => /A picture's width that is not a share of the column, a length or a share of the line is not kept/.test(r)),
        `${make.name}: and the run says so, by the row (${f.reports.join(' | ')})`);
    }
  }
  console.log('PASS: picture-width-import — a width that is none is not kept, and the run says so');
}
