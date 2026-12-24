// Tier 2 of the delivery-modes tests (#369) — the in-browser OFFLINE render + editor mount.
//
// These are the load-bearing "inlined truly works offline" checks that a build-and-inspect test
// (Tier 1) cannot make: a single-file EMBEDS its source, so the math/figure/font only appear once the
// engine RENDERS it in a browser. We run them in a REAL headless browser when a driver is importable
// (playwright / puppeteer, incl. the `-core` variants driving a cached Chromium); otherwise we SKIP
// with a clear notice naming the checks a human must run, so nothing is silently green.
//
// Design choice: no browser driver is a committed dependency (the project standardises on jsdom, and a
// browser dep would weigh on every install/CI). The browser checks therefore run opportunistically —
// when a driver is present — and skip gracefully otherwise. To turn them always-on, add a driver.

import { writeFileSync, mkdtempSync, rmSync, existsSync, readdirSync, mkdirSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// #626: a paper with a library, a picture and a table read from a file (delivery-modes.md §What travels).
const TRAVEL_BIB = '@book{k1, author={Doe, Jo}, title={A Title}, publisher={P}, year={2020}}\n';
const TRAVEL_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TRAVEL_PAPER = '<meta type=article>\n<title | T>\n</meta>\n\nCites <cite @k1>.\n\n<fig #fig:p src=pic.png | A picture.>\n\n<table #tab:t csv src=data.csv caption="Readings." />\n\n<data>\n<library src=refs.bib />\n</data>\n';

// Locate a Chromium binary the `-core` drivers can use (they do not download one). Checks the
// Playwright and Puppeteer caches. Returns a path or null.
export function findChromium() {
  const roots = [join(homedir(), '.cache', 'ms-playwright'), join(homedir(), '.cache', 'puppeteer')];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root)) {
      if (!/chromium|chrome/i.test(entry)) continue;
      for (const cand of [
        join(root, entry, 'chrome-linux64', 'chrome'),
        join(root, entry, 'chrome-linux', 'chrome'),
        join(root, entry, 'chrome-linux', 'headless_shell'),
        join(root, entry, 'chrome-linux64', 'headless_shell'),
      ]) {
        if (existsSync(cand)) return cand;
      }
    }
  }
  return null;
}

export async function detectDriver() {
  for (const name of ['playwright', 'puppeteer', 'playwright-core', 'puppeteer-core']) {
    try { const mod = await import(name); return { name, mod }; } catch { /* not installed */ }
  }
  return null;
}

/**
 * The one rule for a browser test that finds no browser (#874): with no driver, or with a driver that needs a browser
 * and none is found, there is nothing to run in, and the test skips, saying so. Otherwise, the driver and the browser
 * to give `openBrowser`. A test of the rule gives it finders that say what a computer has.
 *
 * @param {{ detect?: Function, find?: Function }} [finders] - how to find the driver and the browser
 * @returns {Promise<{ driver: object, executable: string|undefined }|null>}
 */
export async function browserToUse({ detect = detectDriver, find = findChromium } = {}) {
  const driver = await detect();
  const chromium = find();
  if (!driver || (/-core$/.test(driver.name) && !chromium)) return null;
  return { driver, executable: /-core$/.test(driver.name) ? chromium : undefined };
}

// A tiny uniform page adapter over the two driver families, so the checks below are written once.
// `keepsPages`: as a reader's browser does, keep a page as it stood for the way back (both drivers turn that off).
// `mouse` (menu-hover): the browser says it has a mouse, as a laptop's does: `(hover: hover)` and `(pointer: fine)`
// match. Headless Chrome otherwise says it has neither, and the page's media features cannot be emulated for these
// two; Blink's own settings can (HoverType 2 = hover, PointerType 4 = fine).
export async function openBrowser(driver, executablePath, { keepsPages = false, mouse = false } = {}) {
  const args = ['--no-sandbox', '--disable-setuid-sandbox', '--disable-gpu',
    ...(mouse ? ['--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4'] : [])];
  const without = keepsPages ? { ignoreDefaultArgs: ['--disable-back-forward-cache'] } : {};
  if (/playwright/.test(driver.name)) {
    const chromium = driver.mod.chromium ?? driver.mod.default?.chromium;
    const browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}), args, ...without });
    return {
      // `phone` (#643): a phone's screen, where a finger touches and nothing hovers. `script: false`: the page's own
      // scripts do not run, as in a browser with JavaScript turned off (a built file, ehtml-spelling.md); the test's
      // `eval` still runs.
      async page(offline, { phone = false, script = true } = {}) {
        const context = await browser.newContext({ ...(phone ? { isMobile: true, hasTouch: true, viewport: { width: 390, height: 800 } } : {}), ...(script ? {} : { javaScriptEnabled: false }) });
        if (offline) await context.setOffline(true);
        const p = await context.newPage();
        return {
          goto: (url) => p.goto(url, { waitUntil: 'load' }),
          reload: () => p.reload({ waitUntil: 'load' }),   // an ordinary reload (not one that skips the cache)
          setViewport: ({ width, height }) => p.setViewportSize({ width, height }),
          waitFor: (sel, timeout) => p.waitForSelector(sel, { timeout }),
          eval: (fn, ...a) => p.evaluate(fn, ...a),
          click: (sel) => p.evaluate((s) => document.querySelector(s)?.click(), sel),
          type: async (sel, text) => { await p.evaluate((s) => document.querySelector(s)?.focus(), sel); await p.keyboard.type(text); },
          focus: (sel) => p.evaluate((s) => document.querySelector(s)?.focus(), sel),
          press: (key) => p.keyboard.press(key),
          hover: (sel) => p.hover(sel),   // #643: the pointer really goes there, so :hover holds
          // The pointer moves to (x, y) in that many steps, each one an event, as a hand moves a mouse (menu-hover).
          mouseMove: (x, y, steps = 1) => p.mouse.move(x, y, { steps }),
          tap: (sel) => p.tap(sel),   // a finger's tap, on a page opened with `phone` (menu-hover)
          // #430: emulate the visitor's OS light/dark preference so the auto-variant path is testable
          // (prefers-color-scheme). Playwright: emulateMedia({colorScheme}).
          emulateColorScheme: (scheme) => p.emulateMedia({ colorScheme: scheme }),
          emulatePrint: (on) => p.emulateMedia({ media: on ? 'print' : 'screen' }),   // #718: the page as it is printed
          onConsole: (cb) => p.on('console', (msg) => cb(msg.type(), msg.text())), // #402: capture the recap
          // #703: the roles the browser's accessibility tree gives the nth element matching `sel` and
          // everything in it, in tree order (e.g. table, rowgroup, row, columnheader, cell, …).
          axRoles: async (sel, i) => [...(await p.locator(sel).nth(i).ariaSnapshot()).matchAll(/^\s*-\s*([a-z]+)/gm)].map((m) => m[1]),
        };
      },
      version: () => browser.version(),   // the browser's name and version, for a test's report
      close: () => browser.close(),
    };
  }
  // puppeteer / puppeteer-core
  const launch = driver.mod.launch ?? driver.mod.default?.launch;
  const browser = await launch({ headless: 'new', ...(executablePath ? { executablePath } : {}), args, ...without });
  return {
    async page(offline, { phone = false, script = true } = {}) {
      const p = await browser.newPage();
      if (phone) await p.setViewport({ width: 390, height: 800, isMobile: true, hasTouch: true });
      if (!script) await p.setJavaScriptEnabled(false);
      if (offline) await p.setOfflineMode(true);
      return {
        goto: (url) => p.goto(url, { waitUntil: 'load' }),
        reload: () => p.reload({ waitUntil: 'load' }),   // an ordinary reload (not one that skips the cache)
        setViewport: ({ width, height }) => p.setViewport({ width, height }),
        waitFor: (sel, timeout) => p.waitForSelector(sel, { timeout }),
        eval: (fn, ...a) => p.evaluate(fn, ...a),
        click: (sel) => p.evaluate((s) => document.querySelector(s)?.click(), sel),
        type: async (sel, text) => { await p.evaluate((s) => document.querySelector(s)?.focus(), sel); await p.keyboard.type(text); },
        focus: (sel) => p.evaluate((s) => document.querySelector(s)?.focus(), sel),
        press: (key) => p.keyboard.press(key),
        hover: (sel) => p.hover(sel),   // #643: the pointer really goes there, so :hover holds
        // The pointer moves to (x, y) in that many steps, each one an event, as a hand moves a mouse (menu-hover).
        mouseMove: (x, y, steps = 1) => p.mouse.move(x, y, { steps }),
        tap: (sel) => p.tap(sel),   // a finger's tap, on a page opened with `phone` (menu-hover)
        // #430: emulate the visitor's OS light/dark preference (prefers-color-scheme). Puppeteer:
        // emulateMediaFeatures. Makes the auto-variant acceptance path testable rather than a no-op.
        emulateColorScheme: (scheme) => p.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]),
        emulatePrint: (on) => p.emulateMediaType(on ? 'print' : 'screen'),   // #718: the page as it is printed
        onConsole: (cb) => p.on('console', (msg) => cb(msg.type(), msg.text())), // #402: capture the recap
        // #703: the roles the browser's accessibility tree gives the nth element matching `sel` and
        // everything in it, in tree order (e.g. table, row, columnheader, cell, …).
        axRoles: async (sel, i) => {
          const h = (await p.$$(sel))[i];
          if (!h) return [];
          const roles = [];
          (function walk(n) { if (!n) return; roles.push(n.role); (n.children || []).forEach(walk); })(
            await p.accessibility.snapshot({ root: h, interestingOnly: false }));
          return roles;
        },
      };
    },
    version: () => browser.version(),   // the browser's name and version, for a test's report
    close: () => browser.close(),
  };
}

export async function runBrowserTier({ FIXTURE, buildSingleFile, buildLiveFolder }) {
  const driver = await detectDriver();
  if (!driver) {
    console.log(
      'SKIP: #369 Tier 2 (in-browser offline render + editor mount) — no headless-browser driver ' +
      '(playwright / puppeteer) is importable. A Chromium binary ' + (findChromium() ? 'IS cached but has no driver' : 'was not found') +
      '. These checks REQUIRE a real browser and are left for a human:\n' +
      '  • the inlined single-file renders with the NETWORK BLOCKED: KaTeX math + the embedded data: figure;\n' +
      '  • the editor MOUNTS (CodeMirror) and accepts typed input.\n' +
      '  To run them: `npm i -D puppeteer-core` (a Chromium is already cached) or `npm i -D playwright`, then re-run the cli suite.',
    );
    return { ran: false, reason: 'no-driver' };
  }

  const executablePath = /-core$/.test(driver.name) ? findChromium() : (findChromium() || undefined);
  if (/-core$/.test(driver.name) && !executablePath) {
    console.log(`SKIP: #369 Tier 2 — ${driver.name} is importable but no Chromium binary was found to drive; left for a human.`);
    return { ran: false, reason: 'no-chromium' };
  }

  const dir = mkdtempSync(join(tmpdir(), 'enscribe-deliv-browser-'));
  let browser;
  try {
    browser = await openBrowser(driver, executablePath);

    // (A) OFFLINE RENDER — the load-bearing guarantee. Build the inlined single-file, open it from
    //     file:// with the network BLOCKED, and assert the document actually renders from inline bytes.
    {
      const { html } = buildSingleFile({ master: FIXTURE, delivery: 'inlined', warn: () => {} });
      const file = join(dir, 'offline.html');
      writeFileSync(file, html, 'utf8');
      const page = await browser.page(/* offline */ true);
      await page.goto(pathToFileURL(file).href);
      await page.waitFor('.katex', 5000);            // KaTeX rendered the inline math (needs the inline KaTeX CSS)
      // Only assert what a BROWSER uniquely proves: the engine renders the embedded source offline —
      // KaTeX math and the embedded data: figure appear. The FONT guarantee (the bytes are embedded so it
      // renders offline) is a build fact, checked deterministically in Tier 1 (delivery-modes.test.js) —
      // NOT via `document.fonts.check(Inter)`, which is lazy-load- and system-font-sensitive (an unused
      // embedded font reads false; it was passing locally only because dev machines have Inter installed,
      // and failing in CI's clean headless Chromium — #381).
      const probe = await page.eval(() => ({
        katex: !!document.querySelector('.katex'),
        figure: !!document.querySelector('img[src^="data:"]'),
      }));
      const A = (c, m) => { if (!c) throw new Error(`Tier 2 offline render: ${m}`); };
      A(probe.katex, 'the inline math did not render via KaTeX (offline)');
      A(probe.figure, 'the embedded figure (img[src^="data:"]) is not present (offline)');
      console.log(`PASS: #369 Tier 2 — inlined single-file renders OFFLINE in ${driver.name} (KaTeX math + embedded figure — network blocked)`);
    }

    // (A2) HOVER PREVIEWS OFFLINE (#690): "It needs no network" holds for the previews too. With the network
    //      blocked, the page links nothing from the web, and pointing at a reference shows its preview.
    {
      const master = join(dir, 'hover.emd');
      writeFileSync(master, '<section #sec:cups | Cups>\n\nA cup cools <cite @k1>. See <xref @eqn:c>.\n\n<$$ #eqn:c |\nT = 21\n$$>\n\n<data>\n<library format=bibtex |\n@book{k1, author={Doe, Jo}, title={A Title}, publisher={P}, year={2020}}\n>\n</data>\n');
      const { html } = buildSingleFile({ master, delivery: 'inlined', warn: () => {} });
      const file = join(dir, 'hover.html');
      writeFileSync(file, html, 'utf8');
      const page = await browser.page(/* offline */ true);
      await page.goto(pathToFileURL(file).href);
      await page.waitFor('a.xref', 5000);
      const seen = await page.eval(async () => {
        const linked = [...document.querySelectorAll('script[src], link[rel="stylesheet"]')].map((e) => e.src || e.href).filter((u) => /^https?:/.test(u));
        const previews = [];
        for (const sel of ['a.xref', 'cite.cite']) {
          document.querySelector(sel).dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
          let box = null;
          for (let i = 0; i < 100 && !(box = [...document.querySelectorAll('.tippy-box')].at(-1)); i++) await new Promise((r) => setTimeout(r, 20));
          previews.push(box ? box.textContent : null);
          document.querySelector(sel).dispatchEvent(new MouseEvent('mouseleave', { bubbles: true }));
          for (let i = 0; i < 100 && document.querySelector('.tippy-box'); i++) await new Promise((r) => setTimeout(r, 20));
        }
        return { linked, previews };
      });
      const A = (c, m) => { if (!c) throw new Error(`Tier 2 hover previews offline (#690): ${m}`); };
      A(seen.linked.length === 0, `the inlined page links ${seen.linked.join(', ')} from the web`);
      A(seen.previews[0]?.includes('21'), `pointing at a reference shows no preview of the equation (got ${JSON.stringify(seen.previews[0])})`);
      A(seen.previews[1]?.includes('Doe'), `pointing at a citation shows no preview of the work (got ${JSON.stringify(seen.previews[1])})`);
      // A diagram's library is the one thing an inlined page still asks the web for. With no network it fails,
      // and that costs the diagram and nothing after it: the previews still show, and the page says which
      // library did not load, as a page of `enscribe render` does.
      writeFileSync(master, '<section #sec:cups | Cups>\n\nSee <xref @sec:cups>.\n\n<mermaid #fig:m |\ngraph TD\n  A --> B\n>\n');
      const second = join(dir, 'hover-diagram.html');
      writeFileSync(second, buildSingleFile({ master, delivery: 'inlined', warn: () => {} }).html, 'utf8');
      const page2 = await browser.page(/* offline */ true);
      await page2.goto(pathToFileURL(second).href);
      await page2.waitFor('a.xref', 5000);
      const withDiagram = await page2.eval(async () => {
        const until = async (f) => { for (let i = 0; i < 150; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 20)); } return null; };
        const said = await until(() => document.querySelector('.enscribe-dsl-error'));
        await until(() => window.tippy);
        document.querySelector('a.xref').dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
        return { said: said && said.textContent, preview: !!(await until(() => document.querySelector('.tippy-box'))) };
      });
      A(withDiagram.preview, 'beside a diagram whose library did not load, pointing at a reference shows no preview: a script that fails to load must not stop the scripts after it');
      A(/failed to load/.test(withDiagram.said ?? ''), 'the page does not say that the diagram\'s library did not load');
      console.log(`PASS: #690 Tier 2 — an inlined page shows its hover previews OFFLINE in ${driver.name} and links nothing from the web`);
    }

    // (B) EDITOR MOUNT — an inlined editable file must mount the (inlined) editor and accept input,
    //     with the network still blocked (the blob-imported CodeMirror is offline too).
    {
      const { html } = buildSingleFile({ master: FIXTURE, delivery: 'inlined', edit: true, warn: () => {} });
      const file = join(dir, 'edit.html');
      writeFileSync(file, html, 'utf8');
      const page = await browser.page(/* offline */ true);
      await page.goto(pathToFileURL(file).href);
      await page.waitFor('.cm-editor', 8000);        // CodeMirror mounted (from the inlined blob-imported editor)
      // Opened editing, the page shows its source (beside the page, or alone): the editor can be typed in.
      await page.waitFor('.cm-content', 3000);
      const before = await page.eval(() => document.querySelector('.cm-content')?.textContent?.length ?? 0);
      await page.type('.cm-content', 'ZZZ');
      const after = await page.eval(() => document.querySelector('.cm-content')?.textContent ?? '');
      if (!(after.includes('ZZZ') && after.length > before)) {
        throw new Error(`Tier 2 editor: typing did not update the CodeMirror document (before ${before} chars, after "${after.slice(0, 40)}…")`);
      }
      console.log(`PASS: #369 Tier 2 — the inlined editor MOUNTS and accepts input OFFLINE in ${driver.name} (CodeMirror, blob-imported)`);

      // Tab INDENTS in the editor (regression for the "code-block doesn't work / indent in a list
      // breaks" report): without an indentWithTab keymap, Tab moves focus OUT of the editor and inserts
      // nothing, so an author cannot type the indentation a <code-block> or list needs. Assert Tab (a)
      // keeps focus in the editor and (b) inserts leading whitespace at the cursor.
      await page.focus('.cm-content');
      const focusBefore = await page.eval(() => !!document.activeElement?.closest('.cm-editor'));
      const docBefore = await page.eval(() => [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n'));
      await page.press('Tab');
      const focusAfter = await page.eval(() => !!document.activeElement?.closest('.cm-editor'));
      const docAfter = await page.eval(() => [...document.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n'));
      if (!focusBefore) throw new Error('Tier 2 Tab-indent: precondition failed — the editor was not focused before Tab');
      if (!focusAfter) throw new Error('Tier 2 Tab-indent: Tab MOVED FOCUS OUT of the editor (no indentWithTab keymap) — an author cannot indent code-block / list content');
      if (docAfter.length <= docBefore.length) throw new Error('Tier 2 Tab-indent: Tab inserted no indentation into the document');
      console.log(`PASS: #369 Tier 2 — Tab INDENTS in the editor (keeps focus + inserts whitespace) OFFLINE in ${driver.name} (code-block / list authoring regression)`);
    }

    // (C) SELF-SAVE (#351) — edit an inlined single-file, SAVE via the download path, then re-open the
    //     saved artifact OFFLINE and assert it (a) carries the edited .emd and (b) still self-renders.
    //     The File System Access path (save back to the opened file) cannot be driven headlessly — it is
    //     named for a human below. Here we FORCE the download fallback (delete showSaveFilePicker) and
    //     capture the exact bytes the Save button writes (override URL.createObjectURL → read the Blob).
    {
      const { html } = buildSingleFile({ master: FIXTURE, delivery: 'inlined', edit: true, warn: () => {} });
      const file = join(dir, 'save-edit.html');
      writeFileSync(file, html, 'utf8');
      const page = await browser.page(/* offline */ true);
      await page.goto(pathToFileURL(file).href);
      await page.waitFor('.cm-editor', 8000);
      await page.waitFor('.cm-content', 3000);

      // Edit: type a unique marker into the editor (the onChange updates the current source + marks dirty).
      await page.type('.cm-content', 'SAVEMARK_351 ');
      const dirty = await page.eval(() => document.querySelector('[data-edit-status]')?.textContent ?? '');
      if (dirty !== 'unsaved') throw new Error(`Tier 2 save: status did not flip to "unsaved" after an edit (got "${dirty}")`);
      // #718: View shows the changed page, and nothing was loaded again (a reload would drop this mark, and the edit).
      await page.eval(() => { window.__sameLoad = true; });
      await page.click('button[data-enscribe-mode="view"]');
      const viewed = await page.eval(async () => {
        for (let i = 0; i < 100 && !document.querySelector('article')?.textContent.includes('SAVEMARK_351'); i++) await new Promise((r) => setTimeout(r, 20));
        const shown = (el) => !!el && el.getClientRects().length > 0;
        return { same: window.__sameLoad === true, words: document.querySelector('article')?.textContent.includes('SAVEMARK_351'), page: shown(document.querySelector('article')), source: shown(document.querySelector('.cm-editor')), status: document.querySelector('[data-edit-status]').textContent, address: location.search };
      });
      if (!(viewed.same && viewed.words && viewed.page && !viewed.source && viewed.status === 'unsaved' && viewed.address === '')) throw new Error(`Tier 2 one control (#718): View must show the changed page, alone, with nothing loaded again: ${JSON.stringify(viewed)}`);
      console.log(`PASS: #718 Tier 2 — a page opened from disk: View shows the changed page, nothing is loaded again, and the address follows in ${driver.name}`);

      // Force the download fallback and capture the Blob the Save button produces (its exact bytes).
      // showSaveFilePicker lives on Window.prototype, so `delete` won't remove it — shadow it as undefined.
      await page.eval(() => {
        Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true, writable: true });
        window.__savedBlob = null;
        window.__saveErr = null;
        window.addEventListener('error', (e) => { window.__saveErr = String(e.message || e.error); });
        const orig = URL.createObjectURL.bind(URL);
        URL.createObjectURL = (blob) => { window.__savedBlob = blob; return orig(blob); };
        window.__savedName = null;
        const click = HTMLAnchorElement.prototype.click;
        HTMLAnchorElement.prototype.click = function () { if (this.download) window.__savedName = this.download; return click.call(this); };
      });
      await page.click('[data-edit-save]');
      const savedHtml = await page.eval(async () => {
        for (let i = 0; i < 100 && !window.__savedBlob; i++) await new Promise((r) => setTimeout(r, 20));
        return window.__savedBlob ? await window.__savedBlob.text() : null;
      });
      if (!savedHtml) {
        const err = await page.eval(() => window.__saveErr);
        throw new Error(`Tier 2 save: the download path produced no file (no Blob captured)${err ? ` — page error: ${err}` : ''}`);
      }

      // (a) carries the edited .emd; (b) is a self-contained vessel; the status says where the edit went (#708).
      if (!savedHtml.includes('SAVEMARK_351')) throw new Error('Tier 2 save: the saved file does not carry the edited source');
      if (!savedHtml.includes('<template id="enscribe-source">')) throw new Error('Tier 2 save: the saved file is not a single-file vessel');
      // #626: the download is named after the page the reader opened, so it replaces that file.
      const savedName = await page.eval(() => window.__savedName);
      if (savedName !== 'save-edit.html') throw new Error(`Tier 2 save: the download is named "${savedName}", not the page's own name "save-edit.html"`);
      const clean = await page.eval(() => document.querySelector('[data-edit-status]')?.textContent ?? '');
      if (clean !== 'saved in the downloaded file') throw new Error(`Tier 2 save: after a download the status does not say the edit is in the downloaded file (got "${clean}")`);

      // Re-open the SAVED artifact OFFLINE — it must still self-render (math + figure) AND show the edit.
      const savedFile = join(dir, 'save-reopened.html');
      writeFileSync(savedFile, savedHtml, 'utf8');
      const page2 = await browser.page(/* offline */ true);
      await page2.goto(pathToFileURL(savedFile).href);
      await page2.waitFor('.katex', 6000);
      const reopened = await page2.eval(() => ({
        katex: !!document.querySelector('.katex'),
        figure: !!document.querySelector('img[src^="data:"]'),
        hasMarker: document.body.textContent.includes('SAVEMARK_351'),
      }));
      const A = (c, m) => { if (!c) throw new Error(`Tier 2 self-save reopen: ${m}`); };
      A(reopened.katex, 'the reopened saved file did not render the inline math (offline)');
      A(reopened.figure, 'the reopened saved file did not render the embedded figure (offline)');
      A(reopened.hasMarker, 'the reopened saved file does not show the edited content (SAVEMARK_351)');
      console.log(`PASS: #351 Tier 2 — self-save (download path): edit → save → re-open renders the EDITED single-file OFFLINE in ${driver.name}`);
      console.log(
        'NOTE: #351 the File System Access path (save-in-place back to the opened file) is NOT automatable headlessly. ' +
        'Human check, in Chromium/Edge: open an editable single-file, press Edit, edit, click Save → a save picker appears; ' +
        'choose/overwrite the file; edit again + Save → it overwrites IN PLACE with no picker (the handle persisted).',
      );
    }

    // (D) #626 — a paper's one-file page, opened from disk with NO network, is whole: the citation
    //     resolves from the carried library, the carried picture shows, the table shows its rows.
    {
      const paperDir = join(dir, 'paper');
      mkdirSync(paperDir, { recursive: true });
      writeFileSync(join(paperDir, 'paper.emd'), TRAVEL_PAPER);
      writeFileSync(join(paperDir, 'refs.bib'), TRAVEL_BIB);
      writeFileSync(join(paperDir, 'data.csv'), 'minute,temperature\n0,82\n');
      writeFileSync(join(paperDir, 'pic.png'), Buffer.from(TRAVEL_PNG_B64, 'base64'));
      const { html } = buildSingleFile({ master: join(paperDir, 'paper.emd'), delivery: 'inlined', warn: () => {} });
      const file = join(dir, 'paper.html');
      writeFileSync(file, html, 'utf8');
      const page = await browser.page(/* offline */ true);
      await page.goto(pathToFileURL(file).href);
      await page.waitFor('table', 8000);
      // Read the document's mount point only: with --assets inlined the engine's own script is in the body,
      // and its text holds the words of the engine's markers.
      const probe = await page.eval(() => {
        const root = document.getElementById('enscribe-book-root');
        return {
          cite: /Doe/.test(root.textContent) && !/\?\?cite/.test(root.textContent),
          picture: [...root.querySelectorAll('img')].some((i) => i.getAttribute('src').startsWith('data:image/png') && i.naturalWidth > 0),
          rows: /82/.test(root.querySelector('table')?.textContent ?? ''),
        };
      });
      const A = (c, m) => { if (!c) throw new Error(`Tier 2 one-file paper: ${m}`); };
      A(probe.cite, 'the citation does not resolve from the carried library (offline, from disk)');
      A(probe.picture, 'the carried picture does not show (offline, from disk)');
      A(probe.rows, 'the table does not show the carried rows (offline, from disk)');
      console.log(`PASS: #626 Tier 2 — a paper's one-file page, opened from disk OFFLINE, is whole in ${driver.name} (carried library, picture, table)`);
    }

    // (F) #626 — an ordinary reload of a served live page shows a file edited since it was loaded, from a
    //     server that says when each file last changed but not how long to keep it (as Python's does).
    if (buildLiveFolder) {
      const liveSrc = join(dir, 'reload');
      mkdirSync(liveSrc, { recursive: true });
      writeFileSync(join(liveSrc, 'paper.emd'), '<meta type=article title="R" />\n\nTea cools by convection.\n');
      const out = join(dir, 'reload-live');
      buildLiveFolder({ master: join(liveSrc, 'paper.emd'), outDir: out, delivery: 'inlined' });
      const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
      for (const f of readdirSync(out)) utimesSync(join(out, f), twoHoursAgo, twoHoursAgo);
      const server = createServer((req, res) => {
        const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
        const p = join(out, rel);
        if (!p.startsWith(out) || !existsSync(p) || !statSync(p).isFile()) { res.writeHead(404); res.end(); return; }
        const mtime = statSync(p).mtime;
        const since = req.headers['if-modified-since'];
        if (since && Math.floor(mtime.getTime() / 1000) <= Math.floor(Date.parse(since) / 1000)) { res.writeHead(304); res.end(); return; }
        res.writeHead(200, { 'Last-Modified': mtime.toUTCString(), 'Content-Type': rel.endsWith('.html') ? 'text/html' : 'text/plain' });
        res.end(readFileSync(p));
      });
      await new Promise((r) => server.listen(0, '127.0.0.1', r));
      try {
        const url = `http://127.0.0.1:${server.address().port}/`;
        const page = await browser.page(/* offline */ false);
        await page.goto(url);
        await page.waitFor('p', 8000);
        writeFileSync(join(out, 'paper.emd'), '<meta type=article title="R" />\n\nTea cools mostly by convection.\n');
        await page.reload();
        await page.waitFor('p', 8000);
        const shown = await page.eval(() => document.querySelector('p')?.textContent ?? '');
        if (!/mostly/.test(shown)) throw new Error(`Tier 2 reload: an ordinary reload shows the old text ("${shown}"), not the edited file`);
        console.log(`PASS: #626 Tier 2 — an ordinary reload of a served live page shows the edited file in ${driver.name}`);
      } finally {
        await new Promise((r) => server.close(r));
      }
    }

    return { ran: true, driver: driver.name };
  } finally {
    if (browser) await browser.close().catch(() => {});
    rmSync(dir, { recursive: true, force: true });
  }
}
