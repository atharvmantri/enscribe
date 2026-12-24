// A space stands after a list entry's number, whatever its width (notes/specs/toc-and-numbering.md, "Scope and
// links"; #509). In a real browser, on a chapter of a numbered book of the test's own: in the chapter list, the list
// of the chapter's sections ("1.1" to "1.10") and the links to the next and previous chapters, the title starts at
// least a space after the number's last character. Skipped, by the one rule for a test with no browser (#874;
// delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const SPACE = 3;   // px: a space in the lists' small type is about 3.5 px; 0.5 px is the fault
// The chapter list draws a dot after its number: a space before it, the dot, and a space after it.
const DOTTED = 3 * SPACE;

const section = (i) => `<# Section ${i + 1} #>\n\n${'Words of a section. '.repeat(20)}\n`;
const chapter = (n, sections) => `<chapter | The ${n} chapter>\n\n${`Words of the ${n} chapter. `.repeat(20)}\n\n`
  + Array.from({ length: sections }, (_, i) => section(i)).join('\n');

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-toc-num-gap-'));
  let browser = null;
  try {
    writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | A book>\n</meta>\n\n'
      + '<config number-sections />\n\n' + [chapter('first', 10), chapter('second', 2), chapter('third', 2)]
      .concat(['fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh'].map((n) => chapter(n, 1)))
      .join('\n'));
    // An article's own list, with <config toc>: in the text and beside it.
    for (const location of ['body', 'left']) {
      writeFileSync(join(dir, `article-${location}.emd`), '<meta type=article>\n<title | A paper>\n</meta>\n\n'
        + `<config number-sections toc toc-location=${location} />\n\n`
        + Array.from({ length: 10 }, (_, i) => section(i)).join('\n'));
      const a = spawnSync(process.execPath, [CLI, 'build', `article-${location}.emd`, '-o', `article-${location}.html`],
        { encoding: 'utf8', cwd: dir });
      assert.equal(a.status, 0, a.stderr);
    }
    const r = spawnSync(process.execPath, [CLI, 'build', 'book.emd', '-o', 'out'], { encoding: 'utf8', cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: toc-num-gap in a real browser — no browser to run in (#874).');
      console.log('      Human check: in a numbered book, "1.1 Section 1" in the list of a chapter\'s sections has a '
        + 'space between the number and the title.');
      return;
    }
    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(false);
    const faults = [];
    const seen = new Set();
    for (const page of ['out/the-first-chapter.html', 'out/the-second-chapter.html', 'article-body.html', 'article-left.html']) {
      await p.goto(pathToFileURL(join(dir, page)).href);
      await p.setViewport({ width: 1280, height: 900 });
      const gaps = await p.eval(() => [...document.querySelectorAll('toc-num')]
        .filter((num) => num.getClientRects().length)
        .map((num) => {
          const digits = [...num.childNodes].find((n) => n.nodeType === 3);
          const title = num.nextElementSibling;
          if (!digits || !title) return null;
          const range = document.createRange();
          range.selectNodeContents(digits);
          const list = num.closest('.enscribe-chapter-rail') ? 'chapter list'
            : num.closest('.enscribe-onthispage') ? 'sections list'
              : num.closest('.enscribe-chapter-nav') ? 'foot link'
                : num.closest('.enscribe-contents, .enscribe-toc') ? 'article list' : 'other';
          const gap = title.getBoundingClientRect().left - range.getBoundingClientRect().right;
          return { list, number: digits.nodeValue, gap };
        }).filter(Boolean));
      for (const { list, number, gap } of gaps) {
        seen.add(list);
        const least = list === 'chapter list' ? DOTTED : SPACE;
        if (gap < least) faults.push(`${page}, ${list}: "${number}" is ${gap.toFixed(1)} px from its title`);
      }
      for (const number of { 'out/the-first-chapter.html': ['1.10', '10'], 'article-body.html': ['10'] }[page] ?? []) {
        if (!gaps.some((g) => g.number === number)) faults.push(`${page}: no entry "${number}" measured`);
      }
    }
    for (const list of ['chapter list', 'sections list', 'foot link', 'article list']) {
      if (!seen.has(list)) faults.push(`no number measured in the ${list}`);
    }
    assert.deepEqual(faults, [], `a list entry's number and its title:\n  ${faults.join('\n  ')}`);
    console.log('PASS: toc-num-gap — in the chapter list (a space each side of its dot), the list of a chapter\'s sections, '
      + 'the foot links and an article\'s <config toc> list, a space stands after every number, "1.10" and "10" included (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
