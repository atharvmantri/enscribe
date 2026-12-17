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

And words after.> on. Four<note |
<list ordered>
<li> first
<li> second
</list>
> on.

- alpha
- beta

<list ordered>
<li> gamma
<li> delta
</list>
`;
// A hundred notes and more: a number of three figures, in the default theme and in the narrowest one.
const MANY = '<meta type=article>\n<title | Many>\n</meta>\n\n' + Array.from({ length: 120 }, (_, i) => `Words<note | Note ${i + 1} has words of its own.>.`).join(' ') + '\n';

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
      const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
      const lines = (p) => {   // the left edge and the top of each line of a paragraph's own words: not its number, not the arrow
        const found = [];
        const walk = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        for (let text; (text = walk.nextNode());) {
          if (!text.data.trim() || text.parentElement.closest('sup, .note-backref')) continue;
          const range = document.createRange(); range.selectNodeContents(text);
          for (const r of range.getClientRects()) {
            const line = found.find((l) => Math.abs(l.top - r.top) < 6);
            if (!line) found.push({ top: Math.round(r.top), left: Math.round(r.left) });
            else line.left = Math.min(line.left, Math.round(r.left));
          }
        }
        return found;
      };
      const blocks = [...li.children].filter((c) => c.tagName !== 'SUP' && c.tagName !== 'A');
      const number = li.querySelector('sup');
      const words = blocks.filter((b) => b.tagName === 'P').flatMap(lines);
      return { list: box(li).left, number: box(number), blocks: blocks.map((b) => ({ tag: b.tagName, ...box(b) })), words, arrow: box(li.querySelector('.note-backref')) };
    });
    for (const [where, width, paper] of [['a wide screen', 1200, false], ['a phone', 390, false], ['paper', 900, true]]) {
      const p = await browser.page(false, { phone: width < 500 });
      await p.setViewport({ width, height: 900 });
      await p.goto(pathToFileURL(join(dir, 'paper.html')).href);
      if (paper) await p.emulatePrint(true);
      const notes = await p.eval(measure);
      assert.equal(notes.length, 4, where);
      for (const [n, note] of notes.entries()) {
        const what = `${where}, note ${n + 1}: ${JSON.stringify(note)}`;
        const edge = note.blocks[0].left;
        assert.deepEqual(note.blocks.map((b) => b.left).filter((left) => left !== edge), [], `${what}: each part of the note begins at one edge`);
        assert.deepEqual(note.words.map((l) => l.left).filter((left) => Math.abs(left - edge) > 1), [], `${what}: and so does every line of its words`);
        assert.ok(note.number.left >= note.list - 1 && note.number.right <= edge, `${what}: the number stands in the margin, before the words`);
        assert.ok(Math.abs(note.number.top - note.blocks[0].top) < 12, `${what}: beside the first line`);
        const last = note.blocks.at(-1);
        if (last.tag === 'P') assert.ok(note.arrow.top >= last.top && note.arrow.top < last.bottom, `${what}: the arrow back ends the last line, within its paragraph`);
        else assert.ok(note.arrow.top >= last.bottom, `${what}: after a list, the arrow back stands under it`);
      }
      const lists = await p.eval(() => ['ul', 'ol'].map((kind) => [...document.querySelectorAll(`li ${kind}, article-body > ${kind}, .content > ${kind}, main ${kind}`)].filter((l) => !l.closest('nav')).map((list) => {
        const item = list.querySelector('li'); const words = document.createRange(); words.selectNodeContents(item.firstChild);
        return { inNote: !!list.closest('note-list'), marker: getComputedStyle(list).listStyleType, indent: Math.round(words.getClientRects()[0].left - list.getBoundingClientRect().left), gap: Math.round(parseFloat(getComputedStyle(item).marginBottom)) };
      })));
      for (const [kind, found] of lists.map((l, k) => [k ? 'numbered' : 'bulleted', l])) {
        const [note, body] = [found.find((l) => l.inNote), found.find((l) => !l.inNote)];
        assert.ok(note && body, `${where}: the sample has a ${kind} list in a note and in the body: ${JSON.stringify(found)}`);
        assert.deepEqual([note.indent, note.gap, kind === 'numbered' ? note.marker : 'any'], [body.indent, body.gap, kind === 'numbered' ? 'decimal' : 'any'], `${where}: a ${kind} list inside a note is a list as in the body: ${JSON.stringify(found)}`);
      }
      assert.ok(notes[1].words.length >= 3 && notes[1].blocks.map((b) => b.tag).join() === 'P,P', `${where}: the long note has its two paragraphs, the second under the first`);
    }
    // A number of three figures stands in the margin too, apart from the words, in the narrowest theme as in the default.
    writeFileSync(join(dir, 'many.emd'), MANY);
    for (const theme of ['default', 'compact']) {
      const r2 = spawnSync(process.execPath, [CLI, 'render', join(dir, 'many.emd'), ...(theme === 'default' ? [] : ['--theme', theme])], { encoding: 'utf8' });
      assert.equal(r2.status, 0, r2.stderr);
      writeFileSync(join(dir, `many-${theme}.html`), r2.stdout);
      const p = await browser.page(false); await p.setViewport({ width: 900, height: 900 }); await p.goto(pathToFileURL(join(dir, `many-${theme}.html`)).href);
      const close = await p.eval(() => [...document.querySelectorAll('note-list > ol > li')].map((li) => { const n = li.querySelector('sup').getBoundingClientRect(); const w = li.querySelector('p').getBoundingClientRect(); return { number: li.querySelector('sup').textContent, gap: Math.round(w.left - n.right) }; }).filter((x) => x.gap < 3));
      assert.deepEqual(close, [], `${theme}: every number, up to 120, stands apart from its words`);
    }
    console.log('PASS: notes in one run — the number in the margin, every line of a note\'s words at one edge, the arrow at the end; on a wide screen, a phone and paper (Tier 2)');
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
