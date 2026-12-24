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

const section = (i) => `<# Section ${i + 1} #>\n\n${'Words of a section. '.repeat(20)}\n`;
const chapter = (n, sections) => `<chapter | The ${n} chapter>\n\n${`Words of the ${n} chapter. `.repeat(20)}\n\n`
  + Array.from({ length: sections }, (_, i) => section(i)).join('\n');

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-toc-num-gap-'));
  let browser = null;
  try {
    writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | A book>\n</meta>\n\n'
      + '<config number-sections />\n\n' + [chapter('first', 10), chapter('second', 2), chapter('third', 2)].join('\n'));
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
    for (const page of ['the-first-chapter.html', 'the-second-chapter.html']) {
      await p.goto(pathToFileURL(join(dir, 'out', page)).href);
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
              : num.closest('.enscribe-chapter-nav') ? 'foot link' : 'other';
          const gap = title.getBoundingClientRect().left - range.getBoundingClientRect().right;
          return { list, number: digits.nodeValue, gap };
        }).filter(Boolean));
      for (const { list, number, gap } of gaps) {
        seen.add(list);
        if (gap < SPACE) faults.push(`${page}, ${list}: "${number}" is ${gap.toFixed(1)} px from its title`);
      }
      if (page === 'the-first-chapter.html' && !gaps.some((g) => g.number === '1.10')) faults.push('no entry "1.10" measured');
    }
    for (const list of ['chapter list', 'sections list', 'foot link']) {
      if (!seen.has(list)) faults.push(`no number measured in the ${list}`);
    }
    assert.deepEqual(faults, [], `a list entry's number and its title:\n  ${faults.join('\n  ')}`);
    console.log('PASS: toc-num-gap — in the chapter list, the list of a chapter\'s sections and the foot links, '
      + 'a space stands after every number, "1.10" included (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
