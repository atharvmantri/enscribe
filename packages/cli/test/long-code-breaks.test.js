// Long code in a sentence breaks at the edge of the column (notes/specs/render-quality.md, RQ-INL-S3; #705). On a
// phone's width, in a real browser: a piece of code too long for a line of its own breaks where it reaches the edge,
// and ends inside the paragraph; a piece that fits on a line is not broken; in a table cell, the code is not broken,
// and the table scrolls inside its own box; a code block keeps its line, and its box scrolls. The code here has no
// hyphen: a browser already breaks a line after one, and the rule is about what it adds where nothing else lets a
// line break. Skipped, by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const LONG = 'packages/enscribe/src/interpreter/plugins/normalizeToCanonicalWithALongName.js';
const ARTICLE = `<meta type=article>
<title | Long code>
</meta>

The file <code #long | ${LONG}> holds the rules, and <code #short | tocLocation> is one of them.

| File | What it holds |
|---|---|
| \`${LONG}\` | the rules |

~~~ text
${LONG}/and/the/line/goes/on
~~~
`;
const WIDTHS = [390, 600];

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-long-code-'));
  let browser = null;
  try {
    writeFileSync(join(dir, 'long.emd'), ARTICLE, 'utf8');
    const r = spawnSync(process.execPath, [CLI, 'build', 'long.emd', '-o', 'long.html'], { encoding: 'utf8', cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: long-code-breaks in a real browser — no browser to run in (#874).');
      console.log('      Human check: on a phone, a long path in a sentence breaks at the edge, and the page does not slide sideways.');
      return;
    }
    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(false);
    await p.goto(pathToFileURL(join(dir, 'long.html')).href);
    const faults = [];
    for (const width of WIDTHS) {
      await p.setViewport({ width, height: 800 });
      const seen = await p.eval(() => {
        const lines = (id) => {
          const el = id === 'cell' ? document.querySelector('td code') : document.getElementById(id);
          if (!el) return null;
          // The lines a piece of code takes: its boxes, counted by where they stand from the top.
          return new Set([...el.getClientRects()].map((b) => Math.round(b.top))).size;
        };
        const longCode = document.getElementById('long');
        const table = document.querySelector('table');
        const block = document.querySelector('pre');
        const blockCode = block?.querySelector('code');
        return {
          pageScrolls: document.documentElement.scrollWidth > innerWidth + 1,
          longLines: lines('long'),
          longRight: longCode ? Math.round(longCode.getBoundingClientRect().right) : null,
          paragraphRight: longCode ? Math.round(longCode.closest('p').getBoundingClientRect().right) : null,
          shortLines: lines('short'),
          cellLines: lines('cell'),
          tableScrolls: table ? table.scrollWidth > table.clientWidth + 1 : null,
          blockLines: blockCode ? new Set([...blockCode.getClientRects()].map((b) => Math.round(b.top))).size : null,
          blockScrolls: block ? block.scrollWidth > block.clientWidth + 1 : null,
        };
      });
      const where = `${width} px`;
      if (seen.longLines == null || seen.shortLines == null || seen.cellLines == null) { faults.push(`${where}: a piece of code is not on the page: ${JSON.stringify(seen)}`); continue; }
      if (seen.pageScrolls) faults.push(`${where}: the page scrolls sideways (the long code ends at ${seen.longRight} px)`);
      if (seen.longLines < 2) faults.push(`${where}: the long code in the sentence did not break (one line, ending at ${seen.longRight} px)`);
      if (seen.longRight > seen.paragraphRight + 1) faults.push(`${where}: the long code ends at ${seen.longRight} px, past its paragraph's edge at ${seen.paragraphRight} px`);
      if (seen.blockLines !== 1) faults.push(`${where}: the code block's one line is drawn as ${seen.blockLines} lines`);
      if (seen.blockScrolls !== true) faults.push(`${where}: the code block does not scroll inside its box`);
      if (seen.shortLines !== 1) faults.push(`${where}: the short code broke over ${seen.shortLines} lines`);
      if (seen.cellLines !== 1) faults.push(`${where}: the code in the table's cell broke over ${seen.cellLines} lines`);
      if (seen.tableScrolls !== true) faults.push(`${where}: the table does not scroll inside its box`);
    }
    assert.deepEqual(faults, [], `long code at a phone's width:\n  ${faults.join('\n  ')}`);
    console.log(`PASS: long-code-breaks — at ${WIDTHS.join(' and ')} px, long code in a sentence breaks at the column's edge and the page does not scroll sideways; it ends inside its paragraph; short code and code in a table cell stay whole, and the table scrolls in its box; a code block keeps its line and scrolls (Tier 2)`);
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
