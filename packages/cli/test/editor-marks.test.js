// #815: in the editor, every mark of Enscribe is one grey, in every form; the words are not, and Markdown's own marks
// stay as they are (notes/specs/delivery-modes.md §"One control", "In the source …"). On a one-file page with the real
// editor, in light and in dark. Where the marks are, the engine's suite holds against the parser on every stored
// document (packages/enscribe/test/editor-marks.test.js).
//
// Tier 2 (opportunistic, the delivery-browser.mjs pattern).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

// What Ariel saw (reply 25): a heading written with its sign, a display equation with its id, the opening of a CSV
// table, an ordered list, a link with +download, and a section in bare Markdown.
const SOURCE = `<meta type=article>
<title | Marks>
</meta>

<# A heading in its sign #>

The words of <b | a bold piece> stay in front.

<$$ #eqn:area | A = \\pi r^2 $$>

<table #tab:t csv caption="Two rows, with a | and a > in the caption.">
A,B
1,2
</table>

<list ordered>
<-> one
<-> two
</list>

<a +download https://example.org/f.emd | Download the file>

## A section in Markdown

Some *emphasis*, **strong**, a [link](https://example.org), and
> a quotation
`;
// Every mark, in order: the tags' openings and closers, the signs, the markers.
const MARKS = ['<meta type=article>', '<title |', '>', '</meta>', '<#', '#>', '<b |', '>', '<$$ #eqn:area |', '$$>',
  '<table #tab:t csv caption="Two rows, with a | and a > in the caption.">', '</table>', '<list ordered>', '<->', '<->', '</list>',
  '<a +download https://example.org/f.emd |', '>'];
// The author's words, which stay at full strength.
const WORDS = ['A heading in its sign', 'a bold piece', 'A = \\pi r^2', 'A,B', 'one', 'Download the file'];

export async function run_tests() {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: the marks in the editor — no playwright/puppeteer driver importable.');
    console.log('      Human check: open a page in the editor; every mark of Enscribe is one grey, the words are not.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-marks-'));
  let browser = null;
  try {
    const master = join(dir, 'marks.emd'); const file = join(dir, 'marks.html');
    writeFileSync(master, SOURCE, 'utf8');
    writeFileSync(file, buildSingleFile({ master, delivery: 'inlined', warn: () => {} }).html, 'utf8');
    browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
    const p = await browser.page(true);
    await p.setViewport({ width: 1400, height: 1000 });
    for (const scheme of ['light', 'dark']) {
      await p.emulateColorScheme(scheme);
      await p.goto(pathToFileURL(file).href);
      await p.waitFor('article', 8000);
      await p.click('button[data-enscribe-mode="edit"]'); await p.waitFor('.cm-content', 8000);
      await p.eval(() => new Promise((r) => setTimeout(r, 300)));
      const seen = await p.eval((words) => {
        const content = document.querySelector('.cm-content');
        const marks = [...content.querySelectorAll('.cm-esc-mark')];
        const rgb = (c) => (c.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
        // The colour a piece of the source is drawn in: the element around its first character.
        const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
        const colourOf = (piece) => { walker.currentNode = walker.root; for (let n; (n = walker.nextNode());) { if (n.data.includes(piece)) return getComputedStyle(n.parentElement).color; } return 'not found'; };
        const inMark = (piece) => { walker.currentNode = walker.root; for (let n; (n = walker.nextNode());) { if (n.data.includes(piece)) return !!n.parentElement.closest('.cm-esc-mark'); } return 'not found'; };
        const markdown = [...content.querySelectorAll('.cm-line')].slice([...content.querySelectorAll('.cm-line')].findIndex((l) => l.textContent.startsWith('## A section')));
        return {
          text: marks.map((m) => m.textContent).join(''),
          colours: [...new Set(marks.map((m) => getComputedStyle(m).color))].map(rgb),
          prose: rgb(getComputedStyle(content).color),
          words: words.map(colourOf).map(rgb),
          wordsInMarks: words.map(inMark),
          markdownMarked: markdown.some((l) => l.querySelector('.cm-esc-mark')),
          markdownLines: markdown.length,
        };
      }, WORDS);
      assert.equal(seen.text, MARKS.join(''), `${scheme}: every mark of Enscribe is a mark, in every form, and nothing else is`);
      assert.equal(seen.colours.length, 1, `${scheme}: one colour for every mark: ${JSON.stringify(seen.colours)}`);
      const [grey] = seen.colours;
      // The tags' own grey (#8a8f98, #7d828b in dark: a cool grey, its channels within 14 of each other), not the faint
      // blue ids, classes, references and flags had (#6f8fb0: 65 apart).
      assert.ok(Math.max(...grey) - Math.min(...grey) <= 20, `${scheme}: and it is a grey, no blue: ${grey}`);
      assert.notDeepEqual(grey, seen.prose, `${scheme}: lighter than the words`);
      assert.deepEqual(seen.wordsInMarks, WORDS.map(() => false), `${scheme}: the words are not marks`);
      assert.deepEqual(seen.words, WORDS.map(() => seen.prose), `${scheme}: the words read at full strength`);
      assert.ok(seen.markdownLines >= 4 && !seen.markdownMarked, `${scheme}: Markdown's own marks stay as they are`);
    }
    console.log('PASS: editor-marks — #815: in the real editor, light and dark: every mark is one grey, the words are at full strength, Markdown is left as it is (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
