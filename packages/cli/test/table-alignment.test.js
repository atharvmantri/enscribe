// A column's alignment reaches every output (#514; notes/specs/interpreter.md, "A column's alignment is each of its
// cells'"; notes/specs/interchange.md, "A table").
//
// The gate gives each cell of an aligned Markdown column the field `align`, the field a cell of a table written in
// HTML carries. This holds that each writer writes it:
//   - the JATS export: the cell's `align` attribute;
//   - the Pandoc export: the cell's alignment in Pandoc's table, and the column's where all its cells carry one;
//   - the page, in a real browser: the cell is shown aligned. The stylesheet's rule for every cell (text-align: left)
//     used to beat the `align` attribute, which a browser reads as a style below every rule of the page, so a cell of
//     a table written in HTML with `align="right"` was shown on the left too. Tier 2 (the delivery-browser.mjs
//     pattern): SKIP, loudly, when no browser driver is importable.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { exportPandocTree } from '../src/pandoc-export.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLI = join(__dirname, '..', 'bin', 'enscribe.js');

const DOC = `<meta type=article>
<title | Prices at the market>
</meta>

A Markdown table, its four columns aligned left, center, right and not at all.

<table #tab:prices md caption="Prices">
| Item | Origin | Price | Note |
|:-----|:------:|------:|------|
| pear | Oregon | 2.50 | ripe |
| *fig* | Smyrna | 11.00 | dried |
</table>

A table written in HTML. Its first column is aligned right in every cell, one of them written \`align="Right"\`; in
its second, one cell is centered and one is justified.

<table #tab:counts caption="Counts">
<tr><th align="right">Count</th><th>Kind</th></tr>
<tr><td align="right">7</td><td align="center">plum</td></tr>
<tr><td align="Right">12</td><td align="justify">quince</td></tr>
</table>

A table whose head cell spans both columns: a column's alignment is read from the cells that cover it alone.

<table #tab:pair caption="A pair">
<tr><th colspan="2" align="center">Both</th></tr>
<tr><td align="right">1</td><td align="left">2</td></tr>
</table>

The prices are in <xref @tab:prices>.
`;

const ALIGN = { left: 'AlignLeft', center: 'AlignCenter', right: 'AlignRight' };
const tag = (x) => x?.t;

/** Each Table in a Pandoc tree, in order. */
function pandocTables(tree) {
  const found = [];
  const walk = (x) => {
    if (!x || typeof x !== 'object') return;
    if (Array.isArray(x)) { for (const y of x) walk(y); return; }
    if (x.t === 'Table') found.push(x);
    walk(x.c);
  };
  walk(tree.blocks);
  return found;
}
/** A Pandoc table's column alignments, and each row's cell alignments (head rows, then body rows). */
function pandocAlignments(table) {
  const [, , colspecs, head, bodies] = table.c;
  const rowsOf = (rows) => rows.map(([, cells]) => cells.map((cell) => tag(cell[1])));
  return {
    columns: colspecs.map(([align]) => tag(align)),
    rows: [...rowsOf(head[1]), ...bodies.flatMap((body) => rowsOf(body[3]))],
  };
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-table-alignment-'));
  const doc = join(dir, 'prices.emd');
  writeFileSync(doc, DOC);
  try {
    // ── the JATS export: each aligned cell's `align` attribute ─────────────────────────────────────────────────
    {
      const out = join(dir, 'prices.xml');
      const r = spawnSync(process.execPath, [CLI, 'export-jats', doc, '-o', out], { encoding: 'utf8' });
      assert.equal(r.status, 0, `export-jats failed:\n${r.stderr}`);
      const xml = readFileSync(out, 'utf8').replace(/>\s+</g, '><');
      for (const cell of [
        '<th align="left">Item</th>', '<th align="center">Origin</th>', '<th align="right">Price</th>', '<th>Note</th>',
        '<td align="left">pear</td>', '<td align="center">Oregon</td>', '<td align="right">2.50</td>', '<td>ripe</td>',
        '<td align="left"><italic>fig</italic></td>', '<td align="right">11.00</td>', '<td>dried</td>',
        '<th align="right">Count</th>', '<td align="right">7</td>', '<td align="center">plum</td>',
        '<td align="right">12</td>',   // written align="Right": in lowercase, as the JATS DTD lists the values
      ]) {
        assert.ok(xml.includes(cell), `the JATS export holds ${cell}\n${xml}`);
      }
      console.log('PASS: table alignment — the JATS export writes each aligned cell\'s align attribute');
    }

    // ── the Pandoc export: the cells' alignment, and the column's where all its cells carry one ───────────────
    {
      const { tree } = exportPandocTree(DOC, doc);
      const [prices, counts, pair] = pandocTables(tree).map(pandocAlignments);
      const md = ['AlignLeft', 'AlignCenter', 'AlignRight', 'AlignDefault'];
      assert.deepEqual(prices.columns, md, 'a Markdown table: each column has its alignment in Pandoc\'s column specs');
      assert.deepEqual(prices.rows, [md, md, md], 'a Markdown table: each cell has its column\'s alignment, the header cells too');
      assert.deepEqual(counts.columns, ['AlignRight', 'AlignDefault'],
        'a table written in HTML: a column whose cells all carry one alignment has it; a column whose cells differ has none');
      assert.deepEqual(counts.rows, [['AlignRight', 'AlignDefault'], ['AlignRight', 'AlignCenter'], ['AlignRight', 'AlignDefault']],
        'a table written in HTML: each cell has its own alignment (Pandoc has no justified cell), align="Right" too');
      assert.deepEqual(pair.columns, ['AlignRight', 'AlignLeft'], 'a cell spanning both columns does not count for either');
      assert.deepEqual(pair.rows, [['AlignCenter'], ['AlignRight', 'AlignLeft']], 'the spanning cell keeps its own alignment');
      console.log('PASS: table alignment — the Pandoc export writes each cell\'s alignment, and a column\'s');
    }

    // ── the page, in a real browser: each cell is shown aligned ───────────────────────────────────────────────
    const driver = await detectDriver();
    const chromium = driver && /-core$/.test(driver.name) ? findChromium() : undefined;
    if (!driver || (/-core$/.test(driver.name) && !chromium)) {
      console.log('SKIP: table alignment in a browser — no browser driver or no Chromium binary. Left for a human: open a page '
        + 'whose Markdown table has the alignment row |:--|:-:|--:| and check that its columns are shown left, centered and right.');
      return;
    }
    const page = join(dir, 'prices.html');
    const r = spawnSync(process.execPath, [CLI, 'render', doc, '-o', page], { encoding: 'utf8' });
    assert.equal(r.status, 0, `render failed:\n${r.stderr}`);
    const browser = await openBrowser(driver, chromium);
    try {
      const p = await browser.page(false);
      await p.goto(pathToFileURL(page).href);
      const shown = await p.eval(() => [...document.querySelectorAll('table')].map((t) => [...t.rows].map((row) => [...row.cells].map((c) => getComputedStyle(c).textAlign))));
      const md = ['left', 'center', 'right', 'left'];
      assert.deepEqual(shown[0], [md, md, md], 'the Markdown table\'s columns are shown left, centered, right, and (no colon) left');
      assert.deepEqual(shown[1], [['right', 'left'], ['right', 'center'], ['right', 'justify']],
        'the table written in HTML: each cell with `align` is shown so, and a cell with none on the left');
      // The hover preview of a reference to the table holds a copy of it: its cells are shown as the page shows them.
      const preview = await p.eval(async () => {
        document.querySelector('a.xref[href="#tab:prices"]').dispatchEvent(new MouseEvent('mouseenter'));
        let box = null;
        for (let i = 0; i < 100 && !(box = document.querySelector('.tippy-box table')); i++) await new Promise((r) => setTimeout(r, 20));
        return box && [...box.rows].map((row) => [...row.cells].map((c) => getComputedStyle(c).textAlign));
      });
      assert.ok(preview, 'hovering the reference to the table shows its preview, with the table');
      assert.deepEqual(preview, [md, md, md], 'in the hover preview, the Markdown table\'s columns are shown left, centered, right, and left');
      console.log(`PASS: table alignment — in ${await browser.version()}, every aligned cell is shown aligned, in a Markdown table, in one written in HTML, and in a reference's hover preview`);
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
