// #832 — a picture's width is a share of the column, and align places it (render-quality RQ-FRM-M11, RQ-FRM-S9).
//
// Tier 1 (always): the markup and the run's words, on documents the test writes.
//   - a share, a length and a bare number (pixels) each reach the picture as one custom property; data-width stays;
//     the length is written as Pandoc reads it (`.5CM` is `0.5cm`);
//   - anything else is not a width (a word, a length Pandoc drops such as `12rem`, zero): the run says so once,
//     naming it, and the picture keeps its own size;
//   - a figure with a width or an align and no picture: the run says, first, that it sizes or places a picture and
//     this figure has none; a width beside align=full-width: the run says it is not used;
//   - the export to Pandoc writes the width as the page reads it, and none that is not a width.
// Tier 2 (opportunistic, a real browser): what an author sees.
//   - width=50% is half the column, the caption keeps the column; a length is that length, never wider than the
//     column; on a phone a share shrinks with the column;
//   - align left, right, center, full-width place the picture in the column.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { exportPandocTree } from '../src/pandoc-export.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

// A 400×100 picture, so its own size is known.
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100" viewBox="0 0 400 100"><rect width="400" height="100"/></svg>';

function invoke(argv) {
  const chunks = { out: [], err: [] };
  const code = run(argv, { stdout: { write: (s) => chunks.out.push(s) }, stderr: { write: (s) => chunks.err.push(s) } });
  return { code, out: chunks.out.join(''), err: chunks.err.join('') };
}

const imgOf = (html, alt) => html.match(new RegExp(`<img [^>]*alt="${alt}"[^>]*>`))?.[0] ?? '';
const figureOf = (html, alt) => {
  const i = html.indexOf(`alt="${alt}"`);
  const start = html.lastIndexOf('<figure', i);
  return html.slice(start, html.indexOf('>', start) + 1);
};

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-picture-width-'));
  try {
    writeFileSync(join(dir, 'p.svg'), SVG);

    // ── Tier 1: the markup ──────────────────────────────────────────────────────────────────────────
    {
      writeFileSync(join(dir, 'w.emd'), [
        '<fig src=p.svg alt="half" width=50% | Half.>',
        '<fig src=p.svg alt="cm" width=5cm | Five centimetres.>',
        '<fig src=p.svg alt="bare" width=300 | Three hundred.>',
        '<fig src=p.svg alt="none" | No width.>',
        '<fig src=p.svg alt="word" width=half | A word.>',
        '<fig width=50% | A figure with no picture.>',
        '',
      ].join('\n\n'));
      const r = invoke(['render', join(dir, 'w.emd')]);
      assert.equal(r.code, 0, r.err);
      const prop = (alt) => imgOf(r.out, alt).match(/--enscribe-picture-width:\s*([^;"]+)/)?.[1] ?? null;
      assert.equal(prop('half'), '50%', 'a share reaches the picture');
      assert.equal(prop('cm'), '5cm', 'a length reaches the picture');
      assert.equal(prop('bare'), '300px', 'a bare number is pixels');
      assert.equal(prop('none'), null, 'no width, no property');
      assert.equal(prop('word'), null, 'a word is not a width: no property, the picture keeps its own size');
      assert.match(figureOf(r.out, 'half'), /data-width="50%"/, 'data-width stays, the document\'s word');
      assert.match(figureOf(r.out, 'bare'), /data-width="300"/, 'as written');
      const said = r.err.split('\n');
      assert.equal(said.filter((l) => /"half"/.test(l) && /not a width/.test(l)).length, 1, `a word is said once, named (${r.err})`);
      assert.equal(said.filter((l) => /sizes a picture/.test(l) && /has none/.test(l)).length, 1, `a figure with a width and no picture is said (${r.err})`);
      assert.equal(said.filter((l) => /not a width/.test(l)).length, 1, 'a share, a length and a bare number are not called "not a width"');
      console.log('PASS: picture-width — a share, a length and a bare number reach the picture; the run names what is not a width, and a width with no picture');
    }

    // ── Tier 1: the lengths Pandoc carries, zero, and what is said first ────────────────────────────────
    {
      writeFileSync(join(dir, 'u.emd'), [
        '<fig src=p.svg alt="tidy" width=.5CM | Half a centimetre, written loosely.>',
        '<fig src=p.svg alt="rem" width=12rem | A length Pandoc drops.>',
        '<fig src=p.svg alt="zero" width=0 | Zero.>',
        '<fig src=p.svg alt="zeroshare" width=0% | No share.>',
        '<fig src=p.svg alt="full" align=full-width width=50% | Full width, and a width.>',
        '<fig width=wide | A word, and no picture.>',
        '<fig align=left | Placed, and no picture.>',
        '',
      ].join('\n\n'));
      const r = invoke(['render', join(dir, 'u.emd')]);
      assert.equal(r.code, 0, r.err);
      const prop = (alt) => imgOf(r.out, alt).match(/--enscribe-picture-width:\s*([^;"]+)/)?.[1] ?? null;
      assert.equal(prop('tidy'), '0.5cm', 'a length is written with its leading zero, its unit in small letters');
      for (const alt of ['rem', 'zero', 'zeroshare']) assert.equal(prop(alt), null, `${alt}: not a width, no property`);
      const said = r.err.split('\n');
      const once = (re, what) => assert.equal(said.filter((l) => re.test(l)).length, 1, `${what} (${r.err})`);
      once(/"12rem" is not a width/, 'a length Pandoc drops is not a width, said once');
      once(/"0" is not a width/, 'zero is not a width');
      once(/"0%" is not a width/, 'no share is not a width');
      assert.equal(said.filter((l) => /not a width/.test(l)).length, 3, `.5CM, a width beside full-width and a figure with no picture are not called "not a width" (${r.err})`);
      once(/the width "wide" sizes a picture, and this figure has none/, 'a figure with no picture says so first, whatever its width says');
      once(/the align "left" places a picture, and this figure has none/, 'an align on a figure with no picture is said');
      once(/the width "50%" is not used/, 'a width beside align=full-width is said not to be used');
      console.log('PASS: picture-width — the lengths a page and Pandoc both carry, written as Pandoc reads them; zero is none; a figure with no picture is said first');

      writeFileSync(join(dir, 'x.emd'), [
        '<fig src=p.svg alt="tidy" width=.5CM | Tidy.>',
        '<fig src=p.svg alt="bare" width=300 | Bare.>',
        '<fig src=p.svg alt="rem" width=12rem | Dropped.>',
        '',
      ].join('\n\n'));
      const tree = JSON.stringify(exportPandocTree(readFileSync(join(dir, 'x.emd'), 'utf8'), join(dir, 'x.emd'), { table: 'quarto' }).tree);
      const widths = [...tree.matchAll(/\["width","([^"]*)"\]/g)].map((m) => m[1]);
      assert.deepEqual(widths, ['0.5cm', '300px'], `the export writes each width as the page reads it, and none for 12rem (${widths.join(', ')})`);
      console.log('PASS: picture-width — the export to Pandoc writes the width as the page reads it, and drops what is not a width');
    }

    // ── Tier 2: in a browser ────────────────────────────────────────────────────────────────────────
    const driver = await detectDriver();
    const chromium = findChromium();
    if (!driver || (/-core$/.test(driver.name) && !chromium)) {
      console.log('SKIP: picture-width Tier 2 — no headless browser driver importable (sizes unchecked in a browser)');
      return;
    }
    writeFileSync(join(dir, 'b.emd'), [
      '<fig -numbered src=p.svg alt="half" width=50% | A caption under a picture half the column wide.>',
      '<fig -numbered src=p.svg alt="cm" width=5cm />',
      '<fig -numbered src=p.svg alt="huge" width=3000px />',
      '<fig -numbered src=p.svg alt="own" />',
      '<fig -numbered src=p.svg alt="left" width=25% align=left />',
      '<fig -numbered src=p.svg alt="right" width=25% align=right />',
      '<fig -numbered src=p.svg alt="center" width=25% align=center />',
      '<fig -numbered src=p.svg alt="full" align=full-width />',
      '',
    ].join('\n\n'));
    const r = invoke(['render', join(dir, 'b.emd')]);
    assert.equal(r.code, 0, r.err);
    writeFileSync(join(dir, 'b.html'), r.out);
    const browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
    try {
      const boxes = async (pg) => pg.eval(() => {
        const out = {};
        for (const img of document.querySelectorAll('figure img')) {
          const fig = img.closest('figure');
          const col = fig.parentElement.getBoundingClientRect();
          const b = img.getBoundingClientRect();
          const cap = fig.querySelector('figcaption');
          out[img.alt] = { left: b.left - col.left, right: col.right - b.right, width: b.width, column: col.width, caption: cap ? cap.getBoundingClientRect().width : null };
        }
        return out;
      });
      const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.5, `${what}: ${a} ≈ ${b}`);

      const pg = await browser.page(false);
      await pg.setViewport({ width: 1200, height: 900 });
      await pg.goto(pathToFileURL(join(dir, 'b.html')).href);
      const b = await boxes(pg);
      near(b.half.width, b.half.column / 2, 'width=50% is half the column');
      near(b.half.caption, b.half.column, 'and its caption keeps the column\'s width');
      near(b.cm.width, 5 * 96 / 2.54, 'width=5cm is five centimetres');
      near(b.huge.width, b.huge.column, 'a length wider than the column is the column');
      near(b.own.width, 400, 'with no width, the picture keeps its own size');
      near(b.left.left, 0, 'align=left: at the column\'s left edge');
      near(b.right.right, 0, 'align=right: at the column\'s right edge');
      near(b.center.left, b.center.right, 'align=center: centred');
      near(b.full.width, b.full.column, 'align=full-width: as wide as the column');
      console.log('PASS: picture-width Tier 2 — half the column, a length, never wider than the column; align places the picture');

      await pg.setViewport({ width: 390, height: 800 });
      const phone = await boxes(pg);
      near(phone.half.width, phone.half.column / 2, 'on a phone, a share of the narrower column');
      assert.ok(phone.half.column < b.half.column, 'the phone\'s column is narrower');
      near(phone.huge.width, phone.huge.column, 'on a phone, a length is never wider than the column');
      console.log('PASS: picture-width Tier 2 — on a phone, a share shrinks with the column');
    } finally {
      await browser.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
