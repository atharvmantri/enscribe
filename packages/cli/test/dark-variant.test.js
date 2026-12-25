// #398 themes 2/3 — the derived dark variant, end to end.
//
// Tier 1 (always): the baked dark blocks ride the emitted page (default + per-theme);
// <config theme-variant=…> stamps the <html> hook (valid values), warns per #401 and
// stamps nothing (invalid values), stays absent for auto.
//
// Tier 2 (opportunistic, the delivery-browser pattern): a REAL headless browser loads
// the rendered sample under data-theme-variant="dark" for ALL FOUR themes and asserts
// the derivation actually applies via computed styles — dark page, light text, visible
// borders (the invisible-border classic, checked live) — and that stamping "light"
// under a dark OS preference forces light (the :not() escape). Skips with a notice
// when no driver is importable.

import assert from 'node:assert';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { writeFileSync, readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';
import { buildStaticWebsite } from '../src/static-website.js';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURE = join(__dirname, 'fixtures', 'sample.emd');
const WEBSITE_MINI = resolve(__dirname, 'fixtures', 'website-mini');

// The `<html …>` opening tag of a page — the sole place #398's variant hook is stamped.
const htmlTag = (page) => page.match(/<html[^>]*>/)[0];

function sink() {
  const chunks = [];
  return { write: (s) => chunks.push(s), get text() { return chunks.join(''); } };
}
function invoke(argv) {
  const out = sink(), err = sink();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text };
}

export async function run_tests() {
  // ── Tier 1: the baked blocks + the <html> hook ───────────────────────────────
  {
    const { code, out } = invoke(['render', FIXTURE]);
    assert.equal(code, 0);
    assert.ok(out.includes('@media (prefers-color-scheme: dark)'), 'the auto media block rides the page');
    assert.ok(out.includes(':root:not([data-theme-variant="light"])'), 'the auto block carries the light-pin escape');
    assert.ok(out.includes(':root[data-theme-variant="dark"]'), 'the explicit-dark block rides the page');
    assert.ok(out.includes('--enscribe-bg: #191919'), 'the derived dark page background is baked');
    assert.ok(!out.includes('<html lang="en" data-theme-variant='), 'no variant kwarg → no <html> stamp (auto)');
    console.log('PASS: dark-variant — baked blocks ride the rendered page; auto stamps nothing');
  }
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-dark-'));
    try {
      writeFileSync(join(dir, 'd.emd'), '<article>\n\n<config theme-variant=dark />\n\n# T\n\nBody.\n');
      writeFileSync(join(dir, 'l.emd'), '<article>\n\n<config theme-variant=light />\n\n# T\n\nBody.\n');
      writeFileSync(join(dir, 'bad.emd'), '<article>\n\n<config theme-variant=sepia />\n\n# T\n\nBody.\n');
      const dark = invoke(['render', join(dir, 'd.emd')]);
      assert.ok(dark.out.includes('<html lang="en" data-theme-variant="dark">'), 'theme-variant=dark stamps <html>');
      const light = invoke(['render', join(dir, 'l.emd')]);
      assert.ok(light.out.includes('<html lang="en" data-theme-variant="light">'), 'theme-variant=light stamps <html>');
      const bad = invoke(['render', join(dir, 'bad.emd')]);
      assert.ok(/theme-variant="sepia" is not a recognized value.*light, dark, auto/.test(bad.err),
        'an unknown variant is the #401 warned-default');
      assert.ok(!bad.out.includes('<html lang="en" data-theme-variant='), 'an unknown variant stamps nothing');
      console.log('PASS: dark-variant — <config theme-variant> stamps the hook; invalid warns + auto');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #431: the STATIC WEBSITE honors the master's <config theme-variant> on EVERY page ─────────
  // The acceptance triple, the same way the render path is proven above, but on a multi-page build:
  // the site master's variant is site-wide (read like repo/icon), so the pin stamps home,
  // a nested article, AND an embedded book's cover + chapter pages — uniformly. buildStaticWebsite
  // is called directly (as static-website.test.js does) over the website-mini fixture.
  {
    const base = readFileSync(join(WEBSITE_MINI, 'index.emd'), 'utf8');
    const CFG = '<config repo="https://github.com/enscribejs/enscribe" />';
    const withVariant = (v) => base.replace(CFG, `<config repo="https://github.com/enscribejs/enscribe" theme-variant=${v} />`);
    const buildPages = (masterSource) =>
      buildStaticWebsite({ masterSource, masterDir: WEBSITE_MINI, defaultCss: '/*c*/' }).pages;
    // The four page shapes a site frames: home (dist root), a nested article, an embedded book's
    // cover, and one of that book's chapter pages — all wear the ONE universal shell.
    const bookChapterKey = (pages) =>
      [...pages.keys()].find((k) => k.startsWith('guide/') && k !== 'guide/index.html');
    const everyShape = (pages, label) => {
      const chapter = bookChapterKey(pages);
      assert.ok(chapter, `${label}: the embedded book emits a chapter page`);
      return [
        ['home', pages.get('index.html')],
        ['about', pages.get('about/index.html')],
        ['book-cover', pages.get('guide/index.html')],
        [`book-chapter (${chapter})`, pages.get(chapter)],
      ];
    };

    const dark = buildPages(withVariant('dark'));
    for (const [name, html] of everyShape(dark, 'dark')) {
      assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="dark">', `website dark: ${name} is pinned dark`);
    }
    const light = buildPages(withVariant('light'));
    for (const [name, html] of everyShape(light, 'light')) {
      assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="light">', `website light: ${name} is pinned light`);
    }
    const absent = buildPages(base);
    for (const [name, html] of everyShape(absent, 'absent')) {
      assert.equal(htmlTag(html), '<html lang="en">', `website absent: ${name} follows the OS (no stamp)`);
    }
    const sepia = buildPages(withVariant('sepia'));
    for (const [name, html] of everyShape(sepia, 'invalid')) {
      assert.equal(htmlTag(html), '<html lang="en">', `website invalid: ${name} stamps nothing (config-discovery warns)`);
    }
    console.log('PASS: #431 — static website pins the variant across home + nested article + embedded book (dark/light); auto/absent/invalid → OS');

    // #452 cell F — the site MASTER's <config theme> themes every page shape (the same site-wide read as
    // the variant); a page's own theme still renders locally. #456 — <config sidebar> builds the static
    // site sidebar (parity with the live mount). Both default OFF ⇒ head/body byte-unchanged.
    const TUFTE = /Palatino|Tufte theme/;
    const withTheme = buildPages(base.replace(CFG, `${CFG.slice(0, -3)} theme=tufte />`));
    for (const [name, html] of everyShape(withTheme, 'theme')) {
      assert.ok(TUFTE.test(html), `#452 cell F: website ${name} carries the master <config theme=tufte> tokens`);
    }
    for (const [name, html] of everyShape(absent, 'no-theme')) {
      assert.ok(!TUFTE.test(html), `no master theme ⇒ website ${name} head is byte-unchanged (no theme tokens)`);
    }
    console.log('PASS: #452 cell F — the website master <config theme> themes every page shape (CLI wiring)');

    const withSidebar = buildPages(base.replace(CFG, `${CFG.slice(0, -3)} sidebar />`));
    for (const [name, html] of everyShape(withSidebar, 'sidebar')) {
      assert.ok(/<nav class="enscribe-site-sidebar"/.test(html) && /<div class="enscribe-site-withsidebar">/.test(html),
        `#456: website ${name} builds the static site sidebar (the READ end the live site already had)`);
    }
    for (const [name, html] of everyShape(absent, 'no-sidebar')) {
      assert.ok(!/<nav class="enscribe-site-sidebar"/.test(html) && !/<div class="enscribe-site-withsidebar">/.test(html),
        `default ⇒ website ${name} stays single-column (no sidebar element)`);
    }
    console.log('PASS: #456 — <config sidebar> builds the static website sidebar across every page shape (CLI wiring)');
  }

  // ── #431 precedence: the SITE MASTER wins — a per-page document's OR an embedded book's own ────
  // <config theme-variant> is IGNORED; the whole site takes the master's variant, uniform. This is the
  // deliberately-chosen rule (uniform-site, matching how repo/icon resolve), NOT per-page-
  // document-wins. The test would FAIL if the resolution regressed to reading each page's own config.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-precedence-'));
    try {
      // Master pins DARK; the "solo" article AND the embedded book each pin LIGHT (the conflict).
      writeFileSync(join(dir, 'index.emd'),
        '<meta type=website><title | Prec Site></meta>\n\n<config theme-variant=dark />\n\n' +
        '<nav>\n<item src="home" +homepage | Home>\n<item src="solo" | Solo>\n<item src="bk" | Book>\n</nav>\n');
      writeFileSync(join(dir, 'home.emd'), '<meta type=article />\n\n# Home\n\nHome body.\n');
      writeFileSync(join(dir, 'solo.emd'), '<meta type=article />\n\n<config theme-variant=light />\n\n# Solo\n\nThis page pins LIGHT — the site\'s dark must win.\n');
      writeFileSync(join(dir, 'bk.emd'), '<meta type=book title="Embedded" />\n\n<config theme-variant=light />\n\n<chapter | Ch1>\n\nBody one.\n\n<chapter | Ch2>\n\nBody two.\n');
      const { pages } = buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '/*c*/' });
      const framed = [...pages].filter(([k]) => k.endsWith('.html'));
      assert.ok(framed.length >= 4, `the conflicting site frames its pages (got ${framed.length})`);
      for (const [k, html] of framed) {
        assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="dark">',
          `precedence: ${k} takes the SITE master's dark, not a page/book's own light`);
      }
      console.log('PASS: #431 — the site master\'s variant wins over a per-page article AND an embedded book pinning the opposite (uniform-site precedence)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #431: the SEPARATE-PAGES BOOK build honors <config theme-variant>, end to end via the CLI ──
  // Proves the full `enscribe build` wiring (no CLI change was needed — publishBookPages reads the
  // book's own config), so every emitted chapter page + the index carry the pin.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-book-variant-'));
    try {
      const book = (config) => `<meta type=book title="Pinned Book" />\n\n${config ? `<config ${config} />\n\n` : ''}<chapter | First>\n\nAlpha body.\n\n<chapter | Second>\n\nBeta body.\n`;
      const buildBook = (config, name) => {
        const src = join(dir, `${name}.emd`), outDir = join(dir, `${name}-out`);
        writeFileSync(src, book(config));
        const sink = () => { const c = []; return { write: (s) => c.push(s), get text() { return c.join(''); } }; };
        const out = sink(), err = sink();
        const code = run(['build', src, '-o', outDir], { stdout: out, stderr: err });
        assert.equal(code, 0, `${name}: book build exits 0 (stderr: ${err.text})`);
        return new Map(readdirSync(outDir).filter((f) => f.endsWith('.html')).map((f) => [f, readFileSync(join(outDir, f), 'utf8')]));
      };
      for (const [f, html] of buildBook('theme-variant=dark', 'dark')) {
        assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="dark">', `book dark: ${f} is pinned dark`);
      }
      for (const [f, html] of buildBook('theme-variant=light', 'light')) {
        assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="light">', `book light: ${f} is pinned light`);
      }
      for (const [f, html] of buildBook(null, 'absent')) {
        assert.equal(htmlTag(html), '<html lang="en">', `book absent: ${f} follows the OS (no stamp)`);
      }
      // The cover-OFF book emits a meta-refresh redirect stub at index.html that carries NO stylesheet
      // (a bare <p><a> that redirects instantly to the first chapter). It is deliberately NOT stamped:
      // the variant hook would be inert dead markup with no theme CSS to key. The chapters it redirects
      // to ARE stamped. This pins that decision so a regression that stamps the stub (or drops the pin on
      // the cover-off chapter path) fails here.
      const coverOff = buildBook('cover=false theme-variant=dark', 'coveroff');
      const redirect = coverOff.get('index.html');
      assert.ok(/http-equiv="refresh"/.test(redirect), 'cover-off: index.html is the meta-refresh redirect stub');
      assert.equal(htmlTag(redirect), '<html lang="en">', 'cover-off: the redirect stub is NOT stamped (it has no stylesheet — the hook would be inert)');
      for (const [f, html] of coverOff) {
        if (f === 'index.html') continue;
        assert.equal(htmlTag(html), '<html lang="en" data-theme-variant="dark">', `cover-off: chapter ${f} is still pinned dark`);
      }
      console.log('PASS: #431 — `enscribe build` separate-pages book pins every chapter page + index (dark/light); absent → OS; cover-off redirect stub stays unstamped');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── Tier 2: computed styles under dark, all four themes, in a real browser ────
  {
    const driver = await detectDriver();
    const chromium = findChromium();
    if (!driver) {
      console.log('SKIP: dark-variant browser tier — no playwright/puppeteer driver importable.');
      console.log('      Human check: render sample.emd per theme, set data-theme-variant="dark" on <html>,');
      console.log('      confirm dark page / light text / visible borders / no light flash.');
      return;
    }
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-dark-b-'));
    let browser = null;
    try {
      browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
      const themes = ['default', 'modern', 'compact', 'tufte'];
      for (const theme of themes) {
        const args = ['render', FIXTURE, ...(theme === 'default' ? [] : ['--theme', theme])];
        const { code, out } = invoke(args);
        assert.equal(code, 0, `${theme}: render exits 0`);
        const htmlPath = join(dir, `${theme}.html`);
        // Stamp dark explicitly — the reader-tier hook the slice-3 panel will drive.
        writeFileSync(htmlPath, out.replace('<html lang="en">', '<html lang="en" data-theme-variant="dark">'), 'utf8');
        const page = await browser.page(false);
        await page.goto(pathToFileURL(htmlPath).href);
        const styles = await page.eval(() => {
          const bodyCs = getComputedStyle(document.body);
          const root = getComputedStyle(document.documentElement);
          const lum = (rgbStr) => {
            const [r, g, b] = rgbStr.match(/\d+/g).map(Number).map((c) => c / 255)
              .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          return {
            bgLum: lum(root.getPropertyValue('--enscribe-bg').trim().startsWith('#')
              ? (() => { const el = document.createElement('div'); el.style.color = root.getPropertyValue('--enscribe-bg'); document.body.appendChild(el); const v = getComputedStyle(el).color; el.remove(); return v; })()
              : bodyCs.backgroundColor),
            textLum: lum(bodyCs.color),
            borderVar: root.getPropertyValue('--enscribe-border').trim(),
            bgVar: root.getPropertyValue('--enscribe-bg').trim(),
            colorScheme: root.colorScheme,
          };
        });
        assert.ok(styles.bgLum < 0.05, `${theme}: page is dark under the stamp (lum ${styles.bgLum.toFixed(3)})`);
        assert.ok(styles.textLum > 0.4, `${theme}: text is light under the stamp (lum ${styles.textLum.toFixed(3)})`);
        assert.notEqual(styles.borderVar, styles.bgVar, `${theme}: borders are not the page color (visible)`);
        assert.equal(styles.colorScheme, 'dark', `${theme}: color-scheme follows (native form controls/scrollbars)`);
      }
      // ── #430 acceptance triple — the auto default FOLLOWS the OS; an explicit pin WINS ───────────
      // The reported "site defaults to dark for everyone" did NOT reproduce: auto is correct. This pins
      // that behavior so a regression (absent-variant reading dark on a LIGHT OS) fails here. It uses the
      // now-real emulateColorScheme — the adapter method dark-variant's old `emulateMedia` guard silently
      // no-op'd, so the OS-emulation path was never actually exercised until now. Light bg ≈ rgb(255,…),
      // the derived dark page bg is #191919 ≈ rgb(25,…), so the red channel separates them cleanly.
      let probeN = 0;
      const bodyRed = async (html, colorScheme) => {
        const f = join(dir, `triple-${colorScheme}-${probeN++}.html`);
        writeFileSync(f, html, 'utf8');
        const pg = await browser.page(false);
        await pg.emulateColorScheme(colorScheme);
        await pg.goto(pathToFileURL(f).href);
        const bg = await pg.eval(() => getComputedStyle(document.body).backgroundColor);
        return bg.match(/\d+/g).map(Number)[0];
      };
      const plain = invoke(['render', FIXTURE]).out;                                        // no variant → auto
      const pinDark = plain.replace('<html lang="en">', '<html lang="en" data-theme-variant="dark">');
      const pinLight = plain.replace('<html lang="en">', '<html lang="en" data-theme-variant="light">');
      assert.ok(await bodyRed(plain, 'light') > 200, 'acceptance (a): no variant + light OS → LIGHT page');
      assert.ok(await bodyRed(plain, 'dark') < 60, 'acceptance (b): no variant + dark OS → DARK page (follows the OS)');
      assert.ok(await bodyRed(pinDark, 'light') < 60, 'acceptance (c): theme-variant=dark → DARK even under a light OS');
      assert.ok(await bodyRed(pinLight, 'dark') > 200, 'the light pin defeats a dark OS preference (:not() escape)');
      console.log('PASS: dark-variant browser tier — 4 themes derive correctly; #430 acceptance triple (auto→light on light OS, auto→dark on dark OS, pin dark→dark regardless) + light-pin escape');

      // ── #775: the editor's own parts take the page's colours, light or dark ─────────────────────────
      // CodeMirror colours its own parts itself, for a light page (delivery-modes.md, "One control"): the strip of line
      // numbers, the current line, the selection and the other copies of the selected words, the cursor, the outline of
      // the editor in use, the list of completions, and the search panel with its field, its buttons and its matches.
      // On a light and on a dark page: no part stands out from the page (contrast under 1.5:1 with it), every part's
      // words can be read on it (4.5:1, WCAG AA), and the cursor, the outline and the edges of the field and the
      // buttons can be seen (3:1).
      {
        const src = join(dir, 'editor-colours.emd');
        writeFileSync(src, '<meta type=article title="Editor colours" />\n\n<# A heading #>\n\nA line with <b | bold> words.\n\nAnother line.\n', 'utf8');
        const file = join(dir, 'editor-colours.html');
        writeFileSync(file, buildSingleFile({ master: src, delivery: 'inlined', warn: () => {} }).html, 'utf8');
        const faults = [];
        for (const scheme of ['light', 'dark']) {
          const pg = await browser.page(true);
          await pg.emulateColorScheme(scheme);
          await pg.goto(pathToFileURL(file).href);
          await pg.waitFor('article', 8000);
          await pg.click('button[data-enscribe-mode="edit"]');
          await pg.waitFor('.cm-content', 8000);
          const drawn = (sel) => pg.waitFor(sel, 5000).catch(() => {});
          const look = (parts) => pg.eval((parts) => {
            // A colour as the browser gives it: `rgb(…)`, `rgba(…)`, or `color(srgb r g b / a)` with r, g, b from 0 to 1
            // (a color-mix() is given so).
            const rgba = (s) => {
              const n = (s.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number);
              const scale = s.startsWith('color(srgb') ? 255 : 1;
              return [n[0] * scale, n[1] * scale, n[2] * scale, n.length > 3 ? n[3] : 1];
            };
            const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
            const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
              .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
            const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
            const pageBg = rgba(getComputedStyle(document.body).backgroundColor);
            // `ink` says what must be seen on the part: its words (its own colour, or the colour of `words`), or a line
            // (`cursor`: its left edge; `outline`; `edge`: its top edge). A line needs 3:1, words 4.5:1.
            return parts.map(({ what, sel, under, words, ink = 'words', near }) => {
              // A part, or what it stands on or takes its words from, not drawn is said so, by its selector.
              const missing = [sel, under, words].find((q) => q && !document.querySelector(q));
              if (missing) return { what, missing };
              const el = document.querySelector(sel);
              const cs = getComputedStyle(el);
              const base = under ? over(rgba(getComputedStyle(document.querySelector(under)).backgroundColor), pageBg) : pageBg;
              const bg = over(rgba(cs.backgroundColor), base);
              const colour = { words: words ? getComputedStyle(document.querySelector(words)).color : cs.color,
                cursor: cs.borderLeftColor, outline: cs.outlineColor, edge: cs.borderTopColor }[ink];
              // Against what it stands on: words on the part itself; a line on what is around it.
              const against = ink === 'words' ? bg : base;
              return { what, ink, seen: ratio(rgba(colour), against), page: near ? ratio(bg, pageBg) : null, image: cs.backgroundImage };
            });
          }, parts);
          const judge = (seen) => {
            for (const s of seen) {
              if (s.missing) { faults.push(`${scheme}: ${s.what}: nothing drawn (${s.missing})`); continue; }
              const need = s.ink === 'words' ? 4.5 : 3;
              if (s.seen < need) faults.push(`${scheme}: ${s.what}: ${s.ink === 'words' ? 'its words on its background' : `its ${s.ink === 'edge' ? 'edge' : 'line'} against what is around it`} ${s.seen.toFixed(2)}:1, under ${need}:1`);
              if (s.page !== null && s.page >= 1.5) faults.push(`${scheme}: ${s.what}: it stands out from the page, ${s.page.toFixed(2)}:1`);
              if (s.ink === 'words' && s.image !== 'none') faults.push(`${scheme}: ${s.what}: drawn with a picture of its own (${s.image.slice(0, 40)}…), not the page's colours`);
            }
          };
          // A word selected, as a reader's drag selects it: the selection, its other copy (`line` stands twice), the
          // current line, the cursor and the outline of the editor in use.
          await pg.eval(() => {
            document.querySelector('.cm-content').focus();
            const walk = document.createTreeWalker(document.querySelectorAll('.cm-line')[4], NodeFilter.SHOW_TEXT);
            let node = walk.nextNode();
            while (node && !node.data.includes('line')) node = walk.nextNode();
            const range = document.createRange();
            range.setStart(node, node.data.indexOf('line'));
            range.setEnd(node, node.data.indexOf('line') + 4);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
          });
          await drawn('.cm-editor.cm-focused .cm-selectionBackground');
          await drawn('.cm-selectionMatch:not(.cm-selectionMatch-main)');
          if (!(await pg.eval(() => !!document.querySelector('.cm-editor.cm-focused')))) faults.push(`${scheme}: the editor is not in use after a click in it`);
          judge(await look([
            { what: 'the strip of line numbers', sel: '.cm-gutters', words: '.cm-gutterElement:not(.cm-activeLineGutter)', near: true },
            { what: "the current line's number", sel: '.cm-activeLineGutter', under: '.cm-gutters' },
            { what: 'the current line', sel: '.cm-activeLine', near: true },
            { what: 'the selection', sel: '.cm-editor.cm-focused .cm-selectionBackground', words: '.cm-line' },
            { what: 'the other copy of the selected words', sel: '.cm-selectionMatch:not(.cm-selectionMatch-main)', words: '.cm-line' },
            { what: 'the cursor', sel: '.cm-cursor', ink: 'cursor' },
            { what: 'the outline of the editor in use', sel: '.cm-editor.cm-focused', ink: 'outline' },
          ]));
          // The selection while the editor is not in use.
          await pg.eval(() => document.activeElement.blur());
          await drawn('.cm-editor:not(.cm-focused) .cm-selectionBackground');
          judge(await look([{ what: 'the selection, the editor not in use', sel: '.cm-editor:not(.cm-focused) .cm-selectionBackground', words: '.cm-line' }]));
          // The list of completions, by typing a tag's first letters over the selected word.
          await pg.type('.cm-content', '<fi');
          await drawn('.cm-tooltip-autocomplete li[aria-selected]');
          judge(await look([
            { what: 'the list of completions', sel: '.cm-tooltip-autocomplete', words: '.cm-tooltip-autocomplete li:not([aria-selected])', near: true },
            { what: 'the chosen completion', sel: '.cm-tooltip-autocomplete li[aria-selected]', under: '.cm-tooltip-autocomplete' },
          ]));
          // The search panel, by the editor's key for it, and the matches of a word typed in it.
          await pg.press('Escape');
          await pg.eval(() => document.querySelector('.cm-content').dispatchEvent(new KeyboardEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, bubbles: true, cancelable: true })));
          await drawn('.cm-panels input[name="search"]');
          await pg.type('.cm-panels input[name="search"]', 'line');
          await drawn('.cm-searchMatch');
          judge(await look([
            { what: 'the search panel', sel: '.cm-panels', near: true },
            { what: "the search panel's field", sel: '.cm-panels .cm-textfield', under: '.cm-panels' },
            { what: "the edge of the search panel's field", sel: '.cm-panels .cm-textfield', under: '.cm-panels', ink: 'edge' },
            { what: "the search panel's button", sel: '.cm-panels .cm-button', under: '.cm-panels' },
            { what: "the edge of the search panel's button", sel: '.cm-panels .cm-button', under: '.cm-panels', ink: 'edge' },
            { what: "a search's match", sel: '.cm-searchMatch:not(.cm-searchMatch-selected)', words: '.cm-line' },
          ]));
          await pg.press('Enter');
          // The editor draws the selection a frame after the match's mark: both are waited for.
          await drawn('.cm-searchMatch-selected');
          await drawn('.cm-selectionBackground');
          // The match the search is at is the selection: it is measured on it.
          judge(await look([
            { what: 'the match the search is at', sel: '.cm-searchMatch-selected', under: '.cm-selectionBackground', words: '.cm-line' },
            { what: "the outline of the match the search is at", sel: '.cm-searchMatch-selected', under: '.cm-selectionBackground', ink: 'outline' },
          ]));
        }
        assert.deepEqual(faults, [], `#775: the editor's own parts on a light and a dark page:\n  ${faults.join('\n  ')}`);
        console.log("PASS: #775 — on a light and a dark page the editor's own parts take the page's colours (its strip, current line, selection and its copies, cursor, outline, list of completions, search panel and matches): none stands out, every word and edge can be seen (Tier 2)");
      }
    } finally {
      if (browser) await browser.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
