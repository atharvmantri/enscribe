// Where a note's number and words stand in the list of notes (#816; notes/specs/render-quality.md, RQ-NOTE-S1), in a real
// browser (Tier 2, the delivery-browser.mjs pattern): the number in the margin of the list, every line of the words at one
// edge, a second paragraph under the first, the arrow back at the end of the last line. On a wide screen, on a phone and
// on paper. The markup is held by packages/enscribe/test/notes-one-run.test.js.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const LONG = 'Its first paragraph runs on, and on, and on, so that it needs more than one line of the list of notes even on a wide screen, and many on a phone.';
const PAPER = `<meta type=article>
<title | Notes>
</meta>

One<note | short note> here. Two<note | ${LONG}

Its second paragraph, which stands under the first and also runs on, and on, until it too needs more than one line.> there.
Three<note |
- one
- two

And words after.> on.
`;

export async function run_tests() {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: notes in one run, in a real browser — no playwright/puppeteer driver importable.');
    console.log('      Human check: render a page with a long note; in its list the number stands in the margin and every line of the words begins at one edge.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-notes-'));
  const browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
  try {
    writeFileSync(join(dir, 'paper.emd'), PAPER);
    const r = spawnSync(process.execPath, [CLI, 'render', join(dir, 'paper.emd')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    writeFileSync(join(dir, 'paper.html'), r.stdout);
    /** Where the parts of each note stand: the list, its number, each block of it and each line of a paragraph's words, the arrow. */
    const measure = () => [...document.querySelectorAll('note-list > ol > li')].map((li) => {
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top) }; };
      const lines = (p) => {   // the left edge and the top of each line of a paragraph's words
        const range = document.createRange(); range.selectNodeContents(p);
        const seen = new Map();
        for (const r of range.getClientRects()) if (r.width > 1 && !seen.has(Math.round(r.top))) seen.set(Math.round(r.top), Math.round(r.left));
        return [...seen].map(([top, left]) => ({ top, left }));
      };
      const blocks = [...li.children].filter((c) => c.tagName !== 'SUP' && c.tagName !== 'A');
      const number = li.querySelector('sup');
      // A paragraph's first line begins with the number, when it holds it: its words begin after it.
      const words = blocks.filter((b) => b.tagName === 'P').flatMap((b) => lines(b).filter((l, k) => !(k === 0 && b.contains(number))));
      return { list: box(li).left, number: box(number), blocks: blocks.map((b) => ({ tag: b.tagName, ...box(b) })), words, arrow: box(li.querySelector('.note-backref')) };
    });
    for (const [where, width, paper] of [['a wide screen', 1200, false], ['a phone', 390, false], ['paper', 900, true]]) {
      const p = await browser.page(false, { phone: width < 500 });
      await p.setViewport({ width, height: 900 });
      await p.goto(pathToFileURL(join(dir, 'paper.html')).href);
      if (paper) await p.emulatePrint(true);
      const notes = await p.eval(measure);
      assert.equal(notes.length, 3, where);
      for (const [n, note] of notes.entries()) {
        const what = `${where}, note ${n + 1}: ${JSON.stringify(note)}`;
        const edge = note.blocks[0].left;
        assert.deepEqual(note.blocks.map((b) => b.left).filter((left) => left !== edge), [], `${what}: each part of the note begins at one edge`);
        assert.deepEqual(note.words.map((l) => l.left).filter((left) => Math.abs(left - edge) > 1), [], `${what}: and so does every line of its words`);
        assert.ok(note.number.left >= note.list - 1 && note.number.right <= edge, `${what}: the number stands in the margin, before the words`);
        assert.ok(Math.abs(note.number.top - note.blocks[0].top) < 12, `${what}: beside the first line`);
        const last = note.blocks.at(-1);
        assert.ok(last.tag === 'P' && note.arrow.top >= last.top && note.arrow.left > edge, `${what}: the arrow back ends the last line`);
      }
      assert.ok(notes[1].words.length >= 3 && notes[1].blocks.map((b) => b.tag).join() === 'P,P', `${where}: the long note has its two paragraphs, the second under the first`);
    }
    console.log('PASS: notes in one run — the number in the margin, every line of a note\'s words at one edge, the arrow at the end; on a wide screen, a phone and paper (Tier 2)');
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
