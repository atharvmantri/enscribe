// The name of a cross-reference in the files Enscribe reads and writes (#355; notes/specs/ehtml-naming.md,
// "A cross-reference is `xref`"). An import writes `<xref>` for a cross-reference and `xref-prefix-<kind>` for the
// words a Quarto document's references print; the JATS export reads `<xref>`. This file writes the old name on
// purpose, to show that nothing writes it.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '@enscribejs/enscribe';
import { importJats } from '../src/jats-import/index.js';
import { convertPandoc } from '../src/pandoc-import.js';
import { writeImported } from '../src/cli.js';
import { enscribeToJats } from '../src/jats-export/index.js';

const S = (s) => ({ t: 'Str', c: s });
const SP = { t: 'Space' };

export function run_tests() {
  // JATS's <xref> becomes Enscribe's <xref>.
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<article xmlns:xlink="http://www.w3.org/1999/xlink" article-type="research-article">
  <front><article-meta><title-group><article-title>A kettle</article-title></title-group></article-meta></front>
  <body>
    <sec id="sec:intro"><title>Introduction</title>
      <p>The kettle in <xref ref-type="fig" rid="fig:kettle">figure 1</xref> boils in four minutes.</p>
      <fig id="fig:kettle"><caption><p>A kettle on a stove.</p></caption></fig>
    </sec>
  </body>
</article>`;
  const fromJats = writeImported(importJats(xml), new VFile({ path: 'kettle.emd' }));
  assert.ok(fromJats.includes('<xref @fig:kettle>'), `import-jats writes <xref @fig:kettle>: ${fromJats}`);
  assert.ok(!/<ref[\s>]/.test(fromJats), 'and no <ref>');
  console.log('PASS: xref-name — import-jats writes <xref> for JATS\'s <xref>');

  // A Quarto document: a citation of a label is <xref>, and the words its references print are xref-prefix-<kind>.
  const cit = (id) => ({ citationId: id, citationPrefix: [], citationSuffix: [], citationMode: { t: 'NormalCitation' }, citationNoteNum: 1, citationHash: 0 });
  const quarto = { meta: {}, blocks: [
    { t: 'Figure', c: [['fig-kettle', [], []], [null, [{ t: 'Plain', c: [S('A'), SP, S('kettle.')] }]],
      [{ t: 'Plain', c: [{ t: 'Image', c: [['', [], []], [S('A'), SP, S('kettle.')], ['kettle.png', '']] }] }]] },
    { t: 'Para', c: [S('See'), SP, { t: 'Cite', c: [[cit('fig-kettle')], [S('@fig-kettle')]] }, S('.')] },
  ] };
  const fromQuarto = writeImported(convertPandoc(structuredClone(quarto), { table: 'quarto', onDropped: () => {} }), new VFile({ path: 'kettle.emd' }));
  assert.ok(fromQuarto.includes('<xref @fig:kettle>'), `a Quarto citation of a label is <xref @fig:kettle>: ${fromQuarto}`);
  assert.ok(/<config [^>]*xref-prefix-fig=Figure/.test(fromQuarto), `the import writes xref-prefix-fig=Figure: ${fromQuarto}`);
  assert.ok(!/<ref[\s>]/.test(fromQuarto) && !/(?<![\w-])ref-prefix-/.test(fromQuarto), 'and neither <ref> nor ref-prefix-');
  console.log('PASS: xref-name — a Quarto import writes <xref> and xref-prefix-<kind>');

  // The JATS export reads <xref>.
  const proc = buildEnscribePipeline({ embedResources: false });
  const source = '<fig #fig:cup src=cup.png | A cup of tea.>\n\nSee <xref @fig:cup>.';
  const jats = enscribeToJats(proc.runSync(proc.parse(new VFile({ path: '/tea/cup.emd', value: source }))));
  assert.ok(/<xref ref-type="fig" rid="fig:cup">figure 1<\/xref>/.test(jats), `the JATS export writes <xref> for <xref @fig:cup>: ${jats.slice(0, 400)}`);
  console.log('PASS: xref-name — the JATS export reads <xref>');
}
