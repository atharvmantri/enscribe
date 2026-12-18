// #776: in the editor, literal text reads as literal (notes/specs/delivery-modes.md §"One control", "In the source …").
// On a one-file page with the real editor: nothing in literal text is coloured as a mark, its background is the one
// the page gives to code, in light and in dark, and a selection is still seen over it. Where literal text is, the
// engine's suite holds (packages/enscribe/test/editor-literal.test.js).
//
// Tier 2 (opportunistic, the delivery-browser.mjs pattern).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const SOURCE = `<meta type=article>
<title | Literal>
</meta>

The \`<aside>\` element, named as \`\`a \`<b | x>\` here\`\`, and <b | bold>.

<code-block #code:one>
<aside type=note | A side note.>

<b | shown>
</code-block>

\`\`\`html
<p class="x">shown</p>
\`\`\`

<aside type=note | A real one, about \`<diagram>\`.>

<\`\`\` .cell r
x <- 1

if (x<b) y
\`\`\`>

By name: <inline-code>a \`b <b | c></inline-code>, and <inline-math>x \`y <b</inline-math> or <$z \`w <b$>.
`;
// What is coloured as a mark, in order: the tags that are tags, each opening and closer whole (#815), and the signs of
// math; a code sigil is code, its signs with it.
const MARKS = ['<meta type=article>', '<title |', '>', '</meta>', '<b |', '>', '<code-block #code:one>', '</code-block>', '<aside type=note |', '>',
  '<inline-code>', '</inline-code>', '<inline-math>', '</inline-math>', '<$', '$>'];

export async function run_tests() {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: literal text in the editor — no playwright/puppeteer driver importable.');
    console.log('      Human check: open a page with code in the editor; the code has the page\'s background for code, and no light grey marks.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-literal-'));
  let browser = null;
  try {
    const master = join(dir, 'literal.emd'); const file = join(dir, 'literal.html');
    writeFileSync(master, SOURCE, 'utf8');
    writeFileSync(file, buildSingleFile({ master, delivery: 'inlined', warn: () => {} }).html, 'utf8');
    browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
    const p = await browser.page(true);
    await p.setViewport({ width: 1400, height: 1000 });
    for (const scheme of ['light', 'dark']) {
      await p.emulateColorScheme(scheme);
      await p.goto(pathToFileURL(file).href);
      await p.waitFor('article', 8000);
      await p.click('button[data-enscribe-mode="side"]'); await p.waitFor('.cm-content', 8000);
      await p.eval(() => new Promise((r) => setTimeout(r, 300)));
      const seen = await p.eval(() => {
        const editor = document.querySelector('.cm-editor');
        const boxes = [...editor.querySelectorAll('.cm-esc-literal-back')].map((el) => el.getBoundingClientRect());
        const walker = document.createTreeWalker(editor.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
        // Is this piece of the source on the background? Each of its lines is asked in its middle.
        const behind = (words) => { walker.currentNode = walker.root; for (let n; (n = walker.nextNode());) { const at = n.data.indexOf(words); if (at === -1) continue; const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + words.length); return [...r.getClientRects()].every((b) => boxes.some((x) => x.left <= b.left + 1 && x.right >= b.right - 1 && x.top <= b.top + b.height / 2 && x.bottom >= b.top + b.height / 2)); } return 'not found'; };
        const colour = (el) => getComputedStyle(el).color;
        const literal = [...editor.querySelectorAll('.cm-line')].find((l) => l.textContent.startsWith('<b | shown>'));
        const layer = editor.querySelector('.cm-esc-literal-layer');
        return {
          marks: [...editor.querySelectorAll('.cm-content [class*="cm-esc-"]:not(.cm-esc-literal)')].map((el) => el.textContent.trim()).filter(Boolean),
          on: ['`<aside>`', '``a `<b | x>` here``', '<aside type=note | A side note.>', '<b | shown>', '```html', '<p class="x">', '`<diagram>`', 'if (x<b) y', '```>', 'a `b <b | c>'].map(behind),
          off: ['The ', ' element, named', 'code-block', 'A real one', 'inline-code', 'x `y <b', '<$z `w <b$>'].map(behind),
          full: literal && colour(literal) === colour(editor.querySelector('.cm-content')),
          // Every line of a block, the empty one too, over the whole width of the text.
          block: (() => { const lines = [...editor.querySelectorAll('.cm-line')]; const at = lines.findIndex((l) => l.textContent.startsWith('<aside type=note | A side')); return lines.slice(at, at + 3).every((l) => { const b = l.getBoundingClientRect(); return boxes.some((x) => x.top <= b.top + b.height / 2 && x.bottom >= b.top + b.height / 2 && x.width > b.width * 0.95); }); })(),
          background: [...new Set([...editor.querySelectorAll('.cm-esc-literal-back')].map((el) => getComputedStyle(el).backgroundColor))], code: getComputedStyle(document.querySelector('article code')).backgroundColor,
          under: layer && Number(getComputedStyle(layer).zIndex) < Number(getComputedStyle(editor.querySelector('.cm-selectionLayer')).zIndex),
        };
      });
      assert.deepEqual(seen.marks, MARKS, `${scheme}: only Enscribe's marks are coloured as marks`);
      assert.deepEqual(seen.on, seen.on.map(() => true), `${scheme}: literal text stands on its background`);
      assert.deepEqual(seen.off, seen.off.map(() => false), `${scheme}: and nothing else does`);
      assert.deepEqual([seen.full, seen.block], [true, true], `${scheme}: it reads at full strength; a block is one area, its empty line with it`);
      assert.deepEqual(seen.background, [seen.code], `${scheme}: the background is the page's own for code`);
      assert.equal(seen.under, true, `${scheme}: a selection is drawn over it`);
    }
    // What is typed is literal at once, and the help that closes a tag stays out of it.
    const typed = async (text) => { await p.eval(() => { const c = document.querySelector('.cm-content'); c.focus(); getSelection().selectAllChildren(c); getSelection().collapseToEnd(); }); await p.press('Enter'); await p.type('.cm-content', text); return p.eval(() => [...document.querySelectorAll('.cm-line')].at(-1).textContent); };
    assert.equal(await typed('Now <b>'), 'Now <b></b>', 'a tag typed in the text is closed, also after a tag that was only named');
    assert.equal(await typed('Now `<b>'), 'Now `<b>', 'in backticks it is not');
    assert.equal(await typed('Now <$x <b>'), 'Now <$x <b>', 'in math it is not');
    assert.equal(await typed('Now <$>'), 'Now <$>', 'a sigil is not closed as a tag is: to the parser, <$></$> is math that holds "></"');
    console.log('PASS: editor-literal — #776: in the real editor, light and dark: only marks are coloured as marks; literal text stands on the page\'s background for code, under the selection (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
