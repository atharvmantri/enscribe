// #17: an example of Enscribe source on a page takes the editor's colours (notes/specs/source-constructs.md, "Enscribe's
// source on a page"). What the command line shows: an export is the same, byte for byte, whether a box is coloured or
// not (the colours are only in the page's HTML); and, in a real browser, a box's looks are the editor's looks for the
// same text, light and dark. Every input is written here.
//
// Tier 2 for the browser: skipped by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { run } from '../src/cli.js';
import { buildSingleFile } from '../src/build-live.js';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

// Text outside every tag, a tag in another's words, a tag that is the whole of another's words, an unknown tag (its
// name and its warning over the same characters), Markdown's marks, code and mathematics.
const EXAMPLE = 'Before <aside type=note | A *note* with <b | <i | bold>>, <bogus | x>, `code` and $x$.> after.';
const page = (word) => `An example:\n\n<code-block #code:a ${word}>\n${EXAMPLE}\n</code-block>\n\nAfter.\n`;

function command(argv) {
  let out = '', err = '';
  const code = run(argv, { stdout: { write: (s) => { out += s; } }, stderr: { write: (s) => { err += s; } } });
  assert.equal(code, 0, `${argv.join(' ')}: ${err}`);
  return out;
}

/**
 * In the page: for each character of the example, as the read state shows it and as the editor shows it, its looks.
 * A decoration is drawn under every character of the element that has it, its children's too, so the decorations of the
 * elements around a character count, up to the box or the editor's line.
 */
function looksOf(example, where) {
  const pick = (el) => {
    const s = getComputedStyle(el);
    const decorations = [];
    for (let at = el; at && !at.matches('code, .cm-line'); at = at.parentElement) {
      const d = getComputedStyle(at);
      if (d.textDecorationLine !== 'none') decorations.push(`${d.textDecorationLine} ${d.textDecorationStyle}`);
    }
    if (el.matches('code, .cm-line') && s.textDecorationLine !== 'none') decorations.push(`${s.textDecorationLine} ${s.textDecorationStyle}`);
    return [s.color, s.fontWeight, s.fontStyle, [...new Set(decorations)].sort().join('+') || 'none'].join(' ');
  };
  const chars = [];
  const walkText = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walker.nextNode());) for (const ch of n.data) chars.push({ ch, look: pick(n.parentElement) });
  };
  if (where === 'page') walkText(document.querySelector('pre code.language-enscribe'));
  else for (const line of document.querySelectorAll('.cm-line')) { walkText(line); chars.push({ ch: '\n', look: null }); }
  const text = chars.map((c) => c.ch).join('');
  const at = text.indexOf(example);
  return at < 0 ? null : chars.slice(at, at + example.length).map((c) => c.look);
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-code-box-'));
  let browser = null;
  try {
    // ── An export is the same, byte for byte, with and without colours: the only difference is the language word ──
    const coloured = join(dir, 'coloured.emd'); const plain = join(dir, 'plain.emd');
    writeFileSync(coloured, page('enscribe')); writeFileSync(plain, page('notenscribe'));
    const jats = [command(['export-jats', coloured, '--quiet']), command(['export-jats', plain, '--quiet']).replaceAll('notenscribe', 'enscribe')];
    assert.equal(jats[0], jats[1], 'JATS: the coloured box and the plain one give one file');
    command(['export', coloured, '--to', 'quarto', '-o', join(dir, 'coloured.qmd'), '--quiet']);
    command(['export', plain, '--to', 'quarto', '-o', join(dir, 'plain.qmd'), '--quiet']);
    assert.equal(readFileSync(join(dir, 'coloured.qmd'), 'utf8'), readFileSync(join(dir, 'plain.qmd'), 'utf8').replaceAll('notenscribe', 'enscribe'), 'Quarto: one file');
    console.log('PASS: code-box-colours — an export is the same, byte for byte, with and without colours (JATS, Quarto)');

    // ── In a browser: a box's looks are the editor's looks for the same text ──
    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: code-box-colours Tier 2 — no headless browser driver importable, or no browser for it.');
      return;
    }
    const file = join(dir, 'page.html');
    writeFileSync(file, buildSingleFile({ master: coloured, delivery: 'inlined', warn: () => {} }).html, 'utf8');
    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(true);
    await p.setViewport({ width: 1400, height: 900 });
    const wait = (ms) => p.eval((t) => new Promise((r) => setTimeout(r, t)), ms);
    for (const scheme of ['light', 'dark']) {
      await p.emulateColorScheme(scheme);
      await p.goto(pathToFileURL(file).href);
      await p.waitFor('pre code.language-enscribe', 8000);
      const onPage = await p.eval(looksOf, EXAMPLE, 'page');
      const box = await p.eval(() => {
        const pre = document.querySelector('pre:has(> code.language-enscribe)');
        const tag = pre.querySelector('.enscribe-source-tag');
        return { box: getComputedStyle(pre).backgroundColor, page: getComputedStyle(document.body).backgroundColor, grey: getComputedStyle(tag).backgroundColor };
      });
      await p.click('button[data-enscribe-mode="edit"]'); await p.waitFor('.cm-content', 8000);
      await wait(500);
      const inEditor = await p.eval(looksOf, EXAMPLE, 'editor');
      assert.ok(onPage && inEditor, `${scheme}: the example is on the page and in the editor`);
      const differ = onPage.map((look, i) => (look === inEditor[i] ? null : `${i} ${JSON.stringify(EXAMPLE[i])}: page "${look}", editor "${inEditor[i]}"`)).filter(Boolean);
      assert.deepEqual(differ.slice(0, 6), [], `${scheme}: each character looks as the editor shows it (${differ.length} differ)`);
      assert.equal(box.box, box.page, `${scheme}: the box is on the page's own background`);
      assert.notEqual(box.grey, box.box, `${scheme}: the grey behind a tag shows on it`);
    }
    console.log('PASS: code-box-colours — in a real browser, light and dark: a box\'s looks are the editor\'s for the same text, on the page\'s own background, with the grey behind its tags (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
