// `enscribe build --live` — the live-folder build helper (#215).
//
// buildLiveFolder copies the master + its `src` children + the shipped shell assets + engine bundle
// (resolved via @enscribejs/enscribe's package exports) flat into an output dir and writes the
// emitted shell (assetBase './'). This gate proves the result is a SELF-STANDING live folder: every
// asset the shell references resolves inside the folder (no 404), and the deployed shell mounts the
// master via mountLiveShell with the #213 ?edit switch. Built to a temp dir; the engine bundle is
// built first if absent (the build helper copies it).

import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { buildLiveFolder, buildSingleFile, copyShellAssets } from '../src/build-live.js';
import { CliError } from '../src/lib/cli-error.js';
import { buildEngineFromTree } from '../../enscribe/test/engine-bundle.mjs';
import { buildEnscribePipeline, SINGLE_FILE_CDN_ROOT } from '@enscribejs/enscribe';
import { ENSCRIBE_LOADED_SOURCES } from '@enscribejs/enscribe/core/file-data-keys';

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const EXAMPLE_MASTER = resolve(__dirname, '../../../examples/savanna-live/book.emd');

export function run_tests() {
  // buildLiveFolder copies the engine bundle (resolved via the @enscribejs/enscribe/browser-global
  // export): prepare it from this tree (engine-bundle.mjs, the one preparation every such test uses).
  buildEngineFromTree('build-live');

  const out = mkdtempSync(join(tmpdir(), 'enscribe-live-'));
  try {
    const res = buildLiveFolder({ master: EXAMPLE_MASTER, outDir: out, title: 'Live Folder Test' });

    // the master + its discovered children + the four assets + the shell are all in the folder
    assert.ok(existsSync(join(out, 'index.html')), 'index.html is written');
    assert.strictEqual(res.master, 'book.emd', 'the master is copied by basename');
    assert.deepStrictEqual([...res.children].sort(), ['chapter-one.emd', 'chapter-two.emd'],
      'the master\'s src children are discovered and copied');
    for (const name of [res.master, ...res.children, ...res.assets]) {
      assert.ok(existsSync(join(out, name)), `copied into the folder: ${name}`);
    }

    // EVERY local reference in the emitted shell resolves inside the folder (the no-404 gate)
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:href|src)="(\.\/[^"]+)"/g)].map((m) => m[1])
      .concat([...html.matchAll(/from '(\.\/[^']+)'/g)].map((m) => m[1]))
      .concat([...html.matchAll(/import\('(\.\/[^']+)'\)/g)].map((m) => m[1]));  // lazy dynamic-import of the editor asset
    assert.ok(refs.length >= 4, 'the shell references the copied assets');
    for (const r of refs) {
      assert.ok(existsSync(join(out, r.slice(2))), `the shell asset resolves (no 404): ${r}`);
    }

    // the deployed flat shell mounts the book and carries the #213 host switch
    assert.ok(html.includes('src="./enscribe.browser.global.js"') && html.includes("import('./editor-codemirror.js')"),
      'the shell references the flat-copied engine bundle + lazily dynamic-imports the default editor');
    assert.ok(html.includes("mountLiveShell('#enscribe-book-root', 'book.emd'") &&
      html.includes("new URLSearchParams(location.search).has('edit')"),
      'the shell mounts the master via mountLiveShell with the #213 ?edit switch');

    // #228: an explicit title is used verbatim (it wins over the document title and filename).
    assert.ok(html.includes('<title>Live Folder Test</title>'),
      'an explicit title is the shell <title>');

    console.log('PASS: #215 cli — buildLiveFolder writes a self-standing live folder; every asset resolves (no 404)');
  } finally {
    rmSync(out, { recursive: true, force: true });
  }

  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-live-nested-'));
    try {
      const master = join(dir, 'book.emd');
      const outDir = join(dir, 'out');
      mkdirSync(join(dir, 'ch'));
      writeFileSync(master, '<meta type=book title="B" />\n\n<chapter src=ch/one.emd />\n');
      writeFileSync(join(dir, 'ch/one.emd'), '<meta title="One" />\n\n<section src=sub.emd />\n');
      writeFileSync(join(dir, 'ch/sub.emd'), 'Section words.\n');
      const { children } = buildLiveFolder({ master, outDir, delivery: 'cdn' });
      assert.deepStrictEqual(children, ['ch/one.emd', 'ch/sub.emd']);
      assert.strictEqual(readFileSync(join(outDir, 'ch/sub.emd'), 'utf8'), 'Section words.\n');
      console.log('PASS: #620 — the live folder carries a chapter’s relative section source');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #228: the shell <title> defaults to the document's own <title>, then the filename ──────────
  // Build to a temp dir and return the emitted shell's <title> text.
  const shellTitleFor = (opts) => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-live-title-'));
    try {
      buildLiveFolder({ outDir: dir, ...opts });
      const m = readFileSync(join(dir, 'index.html'), 'utf8').match(/<title>([^<]*)<\/title>/);
      return m ? m[1] : null;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  {
    // no explicit title → the master's own <title> ("Savanna Field Notes"), NOT "book.emd"
    assert.strictEqual(shellTitleFor({ master: EXAMPLE_MASTER }), 'Savanna Field Notes',
      'no --title defaults the shell <title> to the document <title>, not the filename');

    // explicit title still wins over the document title
    assert.strictEqual(shellTitleFor({ master: EXAMPLE_MASTER, title: 'Override' }), 'Override',
      'an explicit --title overrides the document <title>');

    // a title-less master → fall back to the filename
    const bareDir = mkdtempSync(join(tmpdir(), 'enscribe-live-bare-'));
    try {
      const bare = join(bareDir, 'untitled.emd');
      writeFileSync(bare, '<meta type=article>\n<author | X>\n</meta>\n\nBody.\n');
      assert.strictEqual(shellTitleFor({ master: bare }), 'untitled.emd',
        'a master with no <title> falls back to the filename');
    } finally {
      rmSync(bareDir, { recursive: true, force: true });
    }

    console.log('PASS: #228 cli — shell <title> defaults to the document <title> (explicit --title wins; filename fallback)');
  }

  // ── #223/#246: a WEBSITE master's nav pages are copied (they are NOT assembler children) ───────
  {
    // A website's `<item src>` pages live in the nav model, not the assembler child set
    // (MASTER_SRC_TAGS excludes `<item>`) — so the old discovery copied none and the live site 404'd
    // on every page fetch. Build a tiny site to a temp dir and confirm the pages are copied (nested).
    const siteDir = mkdtempSync(join(tmpdir(), 'enscribe-live-site-'));
    const out = mkdtempSync(join(tmpdir(), 'enscribe-live-site-out-'));
    try {
      writeFileSync(join(siteDir, 'site.emd'), [
        '<meta type=website>', '<title | Tiny Site>', '</meta>', '',
        '<nav>', '<item src="pages/a.emd" | A>',
        '<nav-group title="Docs">', '<item src="pages/b.emd" | B>', '</nav-group>', '</nav>',
      ].join('\n'));
      mkdirSync(join(siteDir, 'pages'));
      writeFileSync(join(siteDir, 'pages', 'a.emd'), '<section | Page A>\n\nBody A.');
      writeFileSync(join(siteDir, 'pages', 'b.emd'), '<section | Page B>\n\nBody B.');

      const res = buildLiveFolder({ master: join(siteDir, 'site.emd'), outDir: out });
      assert.deepStrictEqual([...res.children].sort(), ['pages/a.emd', 'pages/b.emd'],
        'the website\'s nav pages (descending groups), NOT assembler children, are discovered + copied');
      // The website master + shell assets sit flat at the folder root.
      assert.ok(existsSync(join(out, res.master)), `website master copied: ${res.master}`);
      for (const name of res.assets) assert.ok(existsSync(join(out, name)), `shell asset copied: ${name}`);
      // #331: each page is deployed in its OWN directory — master at `<src>/index.emd` — so same-named
      // children across pages cannot collide. (The runtime fetches `<src>/index.emd` to match.)
      for (const name of res.children) {
        assert.ok(existsSync(join(out, name, 'index.emd')), `page copied to its own dir: ${name}/index.emd`);
      }
      const html = readFileSync(join(out, 'index.html'), 'utf8');
      assert.ok(html.includes("mountLiveShell('#enscribe-book-root', 'site.emd'"),
        'the shell mounts the website master (mountLiveShell dispatches it to mountLiveWebsite at runtime)');
      assert.ok(html.includes('<title>Tiny Site</title>'), 'the shell <title> is the master\'s <title>');
      console.log('PASS: #223/#246 cli — build --live ships a website folder with its nav pages copied (no 404)');
    } finally {
      rmSync(siteDir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }

  // ── #286: a WEBSITE nav item that resolves to a PAGE-DIRECTORY (src="home" → home/index.emd) ──────
  {
    // Before #286, build --live copyFileSync'd the nav src directly; a page-directory src (home/, the
    // #278 page-body model the static build already supports) threw EISDIR ("illegal operation on a
    // directory"). The fix routes website page srcs through the SAME resolvePageSource the static path
    // uses, mapping the dir to its index.emd entry; the body is emitted at the path the live shell
    // fetches (the raw src). Mixed fixture: one page-directory item + one flat-file item.
    const siteDir = mkdtempSync(join(tmpdir(), 'enscribe-live-pagedir-'));
    const out = mkdtempSync(join(tmpdir(), 'enscribe-live-pagedir-out-'));
    try {
      writeFileSync(join(siteDir, 'site.emd'), [
        '<meta type=website>', '<title | Pagedir Site>', '</meta>', '',
        '<nav>', '<item src="home" | Home>', '<item src="flat.emd" | Flat>', '</nav>',
      ].join('\n'));
      mkdirSync(join(siteDir, 'home'));
      writeFileSync(join(siteDir, 'home', 'index.emd'), '<section | Home Page>\n\nHome body.');
      writeFileSync(join(siteDir, 'flat.emd'), '<section | Flat Page>\n\nFlat body.');

      // The crash repro: this call previously threw EISDIR on the page-directory nav item.
      let res;
      assert.doesNotThrow(
        () => { res = buildLiveFolder({ master: join(siteDir, 'site.emd'), outDir: out }); },
        'build --live no longer throws EISDIR on a page-directory nav item (#286)',
      );

      // The page-directory item is discovered by its raw src, alongside the flat page.
      assert.deepStrictEqual([...res.children].sort(), ['flat.emd', 'home'],
        'the page-directory nav item is discovered by its raw src alongside the flat page');
      // #331: each page's BODY is emitted at `<src>/index.emd` — the path the live shell now fetches —
      // giving every page its own directory (so book children can't collide across pages). The
      // page-directory item's resolved home/index.emd body lands at out/home/index.emd.
      assert.ok(existsSync(join(out, 'home', 'index.emd')), 'the page-directory body is emitted at out/home/index.emd');
      assert.strictEqual(readFileSync(join(out, 'home', 'index.emd'), 'utf8'), '<section | Home Page>\n\nHome body.',
        'out/home/index.emd holds the resolved home/index.emd body');
      // The flat-file page is namespaced the SAME uniform way (`<src>/index.emd`), keyed on the raw src.
      assert.ok(existsSync(join(out, 'flat.emd', 'index.emd')) && existsSync(join(out, 'index.html')),
        'the flat-file page is emitted at out/flat.emd/index.emd (uniform <src>/index.emd) and the shell is written');

      console.log('PASS: #286/#331 cli — build --live deploys each page at <src>/index.emd (own directory; no EISDIR)');
    } finally {
      rmSync(siteDir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }

  // ── #fig-404: a page's co-located figure assets are copied FLAT into the live folder ──────────────
  {
    // A `<fig src=elephant.jpg>` in a page renders `<img src="elephant.jpg">`; the live shell resolves
    // that against its `/live/` location, i.e. FLAT under outDir. Before this, build --live copied the
    // master + sources + shell assets but NOT the co-located images, so every example figure 404'd. The
    // fix copies each page-directory's non-source files (pageDirAssets, shared with the static build)
    // PER-FOLDER under the page's dir (#352). Fixture: a page-directory page with a co-located image + a
    // book page whose chapter has one.
    const siteDir = mkdtempSync(join(tmpdir(), 'enscribe-live-figassets-'));
    const out = mkdtempSync(join(tmpdir(), 'enscribe-live-figassets-out-'));
    try {
      writeFileSync(join(siteDir, 'site.emd'), [
        '<meta type=website>', '<title | Fig Site>', '</meta>', '',
        '<nav>', '<item src="home" | Home>', '<item src="book" | Book>', '</nav>',
      ].join('\n'));
      // a flat page-directory with a co-located image
      mkdirSync(join(siteDir, 'home'));
      writeFileSync(join(siteDir, 'home', 'index.emd'), '<section | Home>\n\n<fig src=pic.png | A picture.>');
      writeFileSync(join(siteDir, 'home', 'pic.png'), Buffer.from('\x89PNG\r\n\x1a\n-home-pic', 'binary'));
      // a BOOK page whose chapter references a co-located image (in the book's own directory)
      mkdirSync(join(siteDir, 'book'));
      writeFileSync(join(siteDir, 'book', 'index.emd'),
        '<meta type=book>\n<title | B>\n</meta>\n\n<chapter src="ch.emd" | Ch>');
      writeFileSync(join(siteDir, 'book', 'ch.emd'), '<section | Ch>\n\n<fig src=plot.png | A plot.>');
      writeFileSync(join(siteDir, 'book', 'plot.png'), Buffer.from('\x89PNG\r\n\x1a\n-book-plot', 'binary'));
      // a non-image co-located file is carried too; a sibling .emd that is NOT a source is left to the
      // source-copy path (we only assert images here)

      buildLiveFolder({ master: join(siteDir, 'site.emd'), outDir: out });

      // #352: both images land PER-FOLDER under their page's own dir — a rendered `<img src=pic.png>` now
      // resolves against the page's `<src>/` (browser.js resolveWebsitePageAssets), so the asset must sit
      // there. Two pages' same-named assets stay distinct (retiring the last-wins flatten collision); parity
      // holds on the contract's terms (display number + scheme-normalized owner, never the raw href).
      assert.ok(existsSync(join(out, 'home', 'pic.png')), 'the home page co-located image is copied per-folder (out/home/pic.png)');
      assert.ok(existsSync(join(out, 'book', 'plot.png')), 'the book chapter co-located image is copied per-folder (out/book/plot.png)');
      assert.strictEqual(readFileSync(join(out, 'home', 'pic.png')).toString('binary'), '\x89PNG\r\n\x1a\n-home-pic',
        'the copied image is byte-for-byte the source');
      // #331: the chapter SOURCE is now nested under the book page's own dir (out/book/ch.emd), where the
      // master-relative runtime fetch finds it — while the image stays flat.
      assert.ok(existsSync(join(out, 'book', 'ch.emd')), 'the book chapter source is copied under its page dir (out/book/ch.emd)');

      console.log('PASS: #fig-404/#331/#352 cli — figure assets copied PER-FOLDER; chapter sources nest under the page dir');
    } finally {
      rmSync(siteDir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }

  // ── #1022: flat website pages carry their co-located referenced assets ──────────────
  {
    const siteDir = mkdtempSync(join(tmpdir(), 'enscribe-live-flat-assets-'));
    const out = mkdtempSync(join(tmpdir(), 'enscribe-live-flat-assets-out-'));
    try {
      writeFileSync(join(siteDir, 'site.emd'), [
        '<meta type=website>', '<title | Flat Site>', '</meta>', '',
        '<nav>', '<item src="flat.emd" | Flat>', '</nav>',
      ].join('\n'));
      writeFileSync(join(siteDir, 'flat.emd'), '<section | Flat>\n\n<fig src=pic.png | A picture.>');
      writeFileSync(join(siteDir, 'pic.png'), Buffer.from('flat-page-image'));

      buildLiveFolder({ master: join(siteDir, 'site.emd'), outDir: out });

      assert.ok(existsSync(join(out, 'flat.emd', 'pic.png')),
        'a flat page asset is copied under the page namespace');
      assert.strictEqual(readFileSync(join(out, 'flat.emd', 'pic.png'), 'utf8'), 'flat-page-image',
        'the flat page asset is byte-for-byte identical');
      console.log('PASS: #1022 cli — flat website page assets are copied into the page directory');
    } finally {
      rmSync(siteDir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }

  // ── #331: two book pages with SAME-named children land in SEPARATE per-page dirs (no flat collision) ──
  {
    // The share-blocker: before #331 every page's children were copied FLAT, so two books each with a
    // `frameables.emd` collided last-wins under outDir and one book served the OTHER's chapter content.
    // Now each page is deployed at `<src>/index.emd` with its children beside it, so same-named children
    // stay distinct. Fixture: two book pages, each with a `shared.emd` chapter carrying DISTINCT content.
    const siteDir = mkdtempSync(join(tmpdir(), 'enscribe-live-collide-'));
    const out = mkdtempSync(join(tmpdir(), 'enscribe-live-collide-out-'));
    try {
      writeFileSync(join(siteDir, 'site.emd'), [
        '<meta type=website>', '<title | Two Books>', '</meta>', '',
        '<nav>', '<item src="alpha" | Alpha>', '<item src="beta" | Beta>', '</nav>',
      ].join('\n'));
      for (const [book, marker] of [['alpha', 'ALPHA-only frameable'], ['beta', 'BETA-only frameable']]) {
        mkdirSync(join(siteDir, book));
        writeFileSync(join(siteDir, book, 'index.emd'),
          `<meta type=book>\n<title | ${book}>\n</meta>\n\n<chapter src="shared.emd" | Shared>`);
        writeFileSync(join(siteDir, book, 'shared.emd'), `<section | Shared>\n\n${marker}.`);
      }

      buildLiveFolder({ master: join(siteDir, 'site.emd'), outDir: out });

      // Each book's master + its same-named child live in the book's OWN directory — no collision.
      assert.ok(existsSync(join(out, 'alpha', 'index.emd')) && existsSync(join(out, 'beta', 'index.emd')),
        'each book master is at its own <src>/index.emd');
      assert.ok(existsSync(join(out, 'alpha', 'shared.emd')) && existsSync(join(out, 'beta', 'shared.emd')),
        'each book\'s same-named child sits beside its own master (no flat collision)');
      assert.match(readFileSync(join(out, 'alpha', 'shared.emd'), 'utf8'), /ALPHA-only/,
        'out/alpha/shared.emd holds ALPHA\'s content');
      assert.match(readFileSync(join(out, 'beta', 'shared.emd'), 'utf8'), /BETA-only/,
        'out/beta/shared.emd holds BETA\'s content (NOT alpha\'s — the #331 wrong-content bug is gone)');
      // And NOT a single flat shared.emd at the root (the old collided layout).
      assert.ok(!existsSync(join(out, 'shared.emd')),
        'no flat root-level shared.emd (the old last-wins collision is gone)');

      console.log('PASS: #331 cli — same-named children across book pages stay distinct (per-page-dir; no flat collision)');
    } finally {
      rmSync(siteDir, { recursive: true, force: true });
      rmSync(out, { recursive: true, force: true });
    }
  }

  // ── build --single-file (delivery-modes.md §Single-file): one file, embedded source, edit gate ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-single-'));
    try {
      const selfContained = '<meta type=article>\n<title | Solo Doc>\n</meta>\n\n<section | Body>\n\nSelf-contained `text`.';
      const soloPath = join(dir, 'solo.emd');
      writeFileSync(soloPath, selfContained);

      // self-contained → editable, one file, source embedded + mounted via mountLiveDocument (no fetch)
      const solo = buildSingleFile({ master: soloPath, warn: () => {} });
      assert.strictEqual(solo.editable, true, 'a self-contained document is editable');
      assert.deepStrictEqual(solo.childSrcs, [], 'no `<… src>` children');
      assert.ok(solo.html.includes('<template id="enscribe-source">'), 'the source is embedded in a <template>');
      assert.ok(/\.mountLiveDocument\('#enscribe-book-root'/.test(solo.html) && !solo.html.includes(".mountLiveShell('"),
        'the file mounts via mountLiveDocument (embedded read), not the fetching mountLiveShell');
      assert.ok(solo.html.includes(`src="${SINGLE_FILE_CDN_ROOT}dist/enscribe.browser.global.js"`),
        'the engine loads from the pinned npm CDN (no embedded engine, no sibling assets)');
      assert.ok(solo.html.includes('codeMirrorEditorFactory'), 'editable → the editor is wired');
      // the source is embedded HTML-escaped (the round-trip via <template>.content.textContent is
      // proven in the engine suite's single-file test; here we confirm the escaped content is carried)
      assert.ok(solo.html.includes('&lt;section | Body&gt;') && solo.html.includes('Self-contained `text`.'),
        'the document source is embedded (HTML-escaped) in the file');

      // a document WITH `<… src>` children → render-only (gate C): warns, no editor wired
      const multiPath = join(dir, 'multi.emd');
      writeFileSync(multiPath, '<meta type=article>\n<title | Multi>\n</meta>\n\n<section src=a.emd />\n<section src=b.emd />');
      const warned = [];
      const multi = buildSingleFile({ master: multiPath, warn: (m) => warned.push(m) });
      assert.strictEqual(multi.editable, false, 'a document with `<… src>` children is NOT editable (read-only)');
      assert.deepStrictEqual([...multi.childSrcs].sort(), ['a.emd', 'b.emd'], 'the files it names are found by its assembly');
      assert.ok(warned.some((m) => /opens read-only/.test(m)), `a document kept in several files opens read-only, and the build says so: ${warned.join(' | ')}`);
      assert.ok(['a.emd', 'b.emd'].every((f) => warned.some((m) => m.includes(`names ${f}: file not found`))), 'each file it names that is not there is named');
      assert.ok(!warned.some((m) => /self-contained|load from the web/.test(m)), 'the build calls no page self-contained, and says nothing loads from the web');
      assert.ok(!multi.html.includes('codeMirrorEditorFactory') && multi.html.includes('const opts = {};'),
        'read-only → no editor module, edit disabled');

      console.log('PASS: single-file cli — buildSingleFile: one file → editable (embedded source, web assets); several files → read-only, said (gate C)');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #313 slice 4 / #626: the single file CARRIES the files its document reads and shows ──────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-pkg-'));
    // The source carried in a single-file's <template> (decode the entities the template carries).
    const embeddedSource = (html) => {
      // The REAL <template> element (its content), not the comment that mentions the literal tag — so
      // anchor on the LAST occurrence (lastIndexOf), exactly as the browser's getElementById would target it.
      const OPEN = '<template id="enscribe-source">';
      const after = html.slice(html.lastIndexOf(OPEN) + OPEN.length);
      const tpl = after.slice(0, after.indexOf('</template>'));
      return tpl.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&');
    };
    // The files a single file carries (its JSON block), as the engine's reader is given them.
    const carriedFiles = (html) => {
      const m = html.match(/<script type="application\/json" id="enscribe-files">([\s\S]*?)<\/script>/);
      return m ? JSON.parse(m[1]) : {};
    };
    // Render the carried source through the SAME pipeline the browser mount uses, given the carried
    // files as text (the one reader's given files) — so we prove the file renders from what it carries.
    const renderEmbedded = (html) => {
      const given = Object.fromEntries(Object.entries(carriedFiles(html))
        .map(([name, f]) => [name, { content: Buffer.from(f.b64, 'base64').toString('utf8') }]));
      const proc = buildEnscribePipeline({});
      const file = { data: { [ENSCRIBE_LOADED_SOURCES]: given } };
      return String(proc.stringify(proc.runSync(proc.parse(embeddedSource(html)), file), file));
    };
    try {
      // A tiny real PNG + a CSV with a # in a cell (opacity check).
      const PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      writeFileSync(join(dir, 'cat.png'), Buffer.from(PNG_B64, 'base64'));
      writeFileSync(join(dir, 'data.csv'), 'item,code\nbolt,#B-1\nnut,#N-2\n');

      // (1) EXTERNAL fig → carried beside the source, which stays exactly as written.
      const figPath = join(dir, 'ext-fig.emd');
      const figSrc = '<meta type=article>\n<title | F</title>\n</meta>\n\n<section | S>\n\n<fig src="cat.png" | A cat.>';
      writeFileSync(figPath, figSrc);
      const fig = buildSingleFile({ master: figPath, warn: () => {} });
      assert.deepStrictEqual(fig.carried, ['cat.png'], 'external fig: the picture is carried');
      assert.strictEqual(carriedFiles(fig.html)['cat.png']?.b64, PNG_B64, 'external fig: the PNG bytes are carried');
      assert.strictEqual(embeddedSource(fig.html), figSrc, 'external fig: the source is carried exactly as written');
      assert.match(renderEmbedded(fig.html), /<img[^>]*src="cat\.png"/, 'external fig: the page names the carried picture (the live page shows it from its bytes)');
      assert.strictEqual(fig.editable, true, 'carrying a file the document shows does not flip editability (it is not a structure child)');

      // (2) EXTERNAL table → its data carried; renders a grid from what is carried; # cell is literal (opaque).
      const tabPath = join(dir, 'ext-table.emd');
      const tabSrc = '<meta type=article>\n<title | T</title>\n</meta>\n\n<section | S>\n\n<table csv src="data.csv" />';
      writeFileSync(tabPath, tabSrc);
      const tab = buildSingleFile({ master: tabPath, warn: () => {} });
      assert.deepStrictEqual(tab.carried, ['data.csv'], 'external table: its data is carried');
      assert.strictEqual(embeddedSource(tab.html), tabSrc, 'external table: the source is carried exactly as written');
      const tabHtml = renderEmbedded(tab.html);
      assert.match(tabHtml, /<th>item<\/th>/, 'external table: the carried data renders a grid (header)');
      assert.match(tabHtml, /<td>bolt<\/td>/, 'external table: a body cell renders');
      assert.ok(tabHtml.includes('#B-1') && !/<h1/.test(tabHtml), 'external table: a # in a cell is literal text (opaque), not a heading');
      assert.strictEqual(tab.editable, true, 'carrying a table\'s data does not flip editability');

      // (2b) A Markdown table does not take a src= (#478): it is NOT embedded. The single file keeps the
      //      tag as written and renders the same table-error marker `render` shows — the two builds agree.
      writeFileSync(join(dir, 'rows.md'), '| item | code |\n|---|---|\n| bolt | B-1 |\n');
      const mdPath = join(dir, 'ext-md-table.emd');
      const mdSrc = '<meta type=article>\n<title | T</title>\n</meta>\n\n<section | S>\n\n<table md src="rows.md" />';
      writeFileSync(mdPath, mdSrc);
      const md = buildSingleFile({ master: mdPath, warn: () => {} });
      assert.deepStrictEqual(md.carried, [], 'Markdown table with src=: its file is not read, so it is not carried');
      const marker = /class="enscribe-table-error"[^>]*>⚠ a Markdown table.s rows are written in the document/;
      const mdSingle = renderEmbedded(md.html);
      assert.match(mdSingle, marker, 'Markdown table with src=: the single file renders the flag row');
      assert.ok(!/<td>bolt<\/td>/.test(mdSingle), 'Markdown table with src=: the file\'s rows are not turned into a table');
      const mdProc = buildEnscribePipeline({ assetsDir: dir });
      const mdFile = { data: {} };
      const mdRender = String(mdProc.stringify(mdProc.runSync(mdProc.parse(mdSrc), mdFile), mdFile));
      assert.match(mdRender, marker, 'Markdown table with src=: a plain render shows the same flag (render ≡ single-file)');

      // (3) REGRESSION — an EMBEDDED asset + a <dataset> already travel (nothing external to embed).
      const embPath = join(dir, 'emb.emd');
      writeFileSync(embPath, [
        '<meta type=article>', '<title | E</title>', '</meta>', '',
        '<section | S>', '', '<fig src="@logo" | logo>', '', '<table src="@grid" />', '',
        '<data>', `<fig #logo png>${PNG_B64}</fig>`, '<dataset #grid csv>\na,b\n1,2\n</dataset>', '</data>',
      ].join('\n'));
      const emb = buildSingleFile({ master: embPath, warn: () => {} });
      assert.deepStrictEqual(emb.carried, [], 'embedded asset + dataset: no file to carry (they travel in the source)');
      const embHtml = renderEmbedded(emb.html);
      assert.match(embHtml, new RegExp(`<img[^>]*src="data:image/png;base64,${PNG_B64.slice(0, 16)}`), 'embedded @id fig still resolves to a data: URI img');
      assert.match(embHtml, /<th>a<\/th>/, 'embedded @id dataset still renders a table grid');

      // (4) @id / data: / http(s) src are NOT treated as external files (left untouched).
      const skipPath = join(dir, 'skip.emd');
      writeFileSync(skipPath, '<meta type=article>\n<title | K</title>\n</meta>\n\n<section | S>\n\n<fig src="@a" | x>\n\n<fig src="data:image/png;base64,ZZ" | y>\n\n<fig src="https://example.com/i.png" | z>');
      const skip = buildSingleFile({ master: skipPath, warn: () => {} });
      assert.deepStrictEqual(skip.carried, [], '@id / data: / http(s) srcs name no file — none carried');
      assert.ok(skip.html.includes('https://example.com/i.png'), 'an http(s) src is left untouched (portable from the web)');

      console.log('PASS: #313/4 #626 cli — single-file carries the files it reads and shows beside a source kept as written; embedded/@id/dataset travel; editability unchanged');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #363/#364 — asset-delivery modes (siblings / cdn / inlined) ─────────────────────────────────
  // A shell OUTSIDE the inlined engine <script> (its internal CDN URL literals are not resource refs).
  const stripEngine = (h) => h.replace(/<script>[\s\S]*?<\/script>/, '<script>ENGINE</script>');
  const netRefs = (h) => [...stripEngine(h).matchAll(/(?:href|src)="(https?:[^"]+)"|import\('(https?:[^']+)'/g)]
    .map((m) => m[1] || m[2]);

  // buildLiveFolder — the three deliveries.
  {
    // siblings (default): all four chrome assets copied flat, referenced ./ (the existing gate covers
    // the no-404 detail; here we assert the delivery shape).
    const sib = mkdtempSync(join(tmpdir(), 'enscribe-deliv-sib-'));
    const cdn = mkdtempSync(join(tmpdir(), 'enscribe-deliv-cdn-'));
    const inl = mkdtempSync(join(tmpdir(), 'enscribe-deliv-inl-'));
    try {
      const sRes = buildLiveFolder({ master: EXAMPLE_MASTER, outDir: sib });   // delivery defaults to siblings
      assert.strictEqual(sRes.delivery, 'siblings', 'default delivery is siblings');
      assert.strictEqual(sRes.assets.length, 4, 'siblings copies all four chrome assets');
      assert.ok(existsSync(join(sib, 'enscribe.browser.global.js')), 'siblings: engine copied flat');

      // cdn: NO chrome copied; the shell references the pinned jsDelivr package.
      const cRes = buildLiveFolder({ master: EXAMPLE_MASTER, outDir: cdn, delivery: 'cdn' });
      assert.strictEqual(cRes.delivery, 'cdn', 'delivery cdn recorded');
      assert.deepStrictEqual(cRes.assets, [], 'cdn copies NO chrome assets');
      assert.ok(!existsSync(join(cdn, 'enscribe.browser.global.js')), 'cdn: engine NOT copied');
      const cHtml = readFileSync(join(cdn, 'index.html'), 'utf8');
      assert.ok(cHtml.includes(`src="${SINGLE_FILE_CDN_ROOT}dist/enscribe.browser.global.js"`),
        'cdn: engine referenced from the pinned jsDelivr package');
      assert.ok(existsSync(join(cdn, 'book.emd')), 'cdn: the document CONTENT is still copied (it is fetched)');

      // inlined: only the editor sibling copied; engine + CSS + display inlined; the served folder is offline.
      const iRes = buildLiveFolder({ master: EXAMPLE_MASTER, outDir: inl, delivery: 'inlined' });
      assert.strictEqual(iRes.delivery, 'inlined', 'delivery inlined recorded');
      assert.deepStrictEqual(iRes.assets, [], 'inlined: NO chrome copied — engine + CSS + editor all inlined (#365)');
      assert.ok(!existsSync(join(inl, 'enscribe.browser.global.js')), 'inlined: engine NOT copied (it is inline)');
      assert.ok(!existsSync(join(inl, 'editor-codemirror.js')), 'inlined: editor NOT copied — it is inlined (#365)');
      const iHtml = readFileSync(join(inl, 'index.html'), 'utf8');
      // check OUTSIDE the inlined engine — the minified engine bundle carries `<link rel="stylesheet"` /
      // `<script src=` as string LITERALS (it is the code that GENERATES those tags), not references.
      const iShell = stripEngine(iHtml);
      assert.ok(!iShell.includes('<link rel="stylesheet"') && !iShell.includes('<script src='),
        'inlined: engine + CSS embedded, no reference tags');
      assert.ok(iHtml.includes('@font-face'), 'inlined: display fonts embedded in the head');
      assert.ok(iHtml.includes('<template id="enscribe-editor-src">'), 'inlined: the editor is carried inline (#365)');
      assert.ok(existsSync(join(inl, 'book.emd')), 'inlined: the document CONTENT is still copied (it is fetched)');
      assert.deepStrictEqual(netRefs(iHtml), [],
        'inlined live folder: ZERO network references — served fully offline (engine + CSS + editor all inline)');

      assert.throws(() => buildLiveFolder({ master: EXAMPLE_MASTER, outDir: inl, delivery: 'bogus' }), /unknown asset delivery/,
        'an unknown delivery is rejected');
      console.log('PASS: #363/#364 cli — buildLiveFolder siblings/cdn/inlined; inlined served folder is fully offline');
    } finally {
      rmSync(sib, { recursive: true, force: true });
      rmSync(cdn, { recursive: true, force: true });
      rmSync(inl, { recursive: true, force: true });
    }
  }

  // buildSingleFile — cdn (default) vs inlined; siblings is invalid.
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-deliv-sf-'));
    try {
      const soloPath = join(dir, 'solo.emd');
      writeFileSync(soloPath, '<meta type=article>\n<title | Solo</title>\n</meta>\n\n<section | S>\n\nProse with $x$ math.');

      const cdn = buildSingleFile({ master: soloPath, warn: () => {} });   // delivery defaults to cdn
      assert.strictEqual(cdn.delivery, 'cdn', 'single-file delivery defaults to cdn');
      assert.ok(cdn.html.includes(`src="${SINGLE_FILE_CDN_ROOT}dist/enscribe.browser.global.js"`),
        'cdn single-file: engine referenced from jsDelivr');

      const inl = buildSingleFile({ master: soloPath, delivery: 'inlined', warn: () => {} });
      assert.strictEqual(inl.delivery, 'inlined', 'single-file delivery inlined recorded');
      const inlShell = stripEngine(inl.html);   // exclude the inlined engine's <link>/<script src> string literals
      assert.ok(!inlShell.includes('<script src=') && !inlShell.includes('<link rel="stylesheet"'),
        'inlined single-file: engine + CSS embedded, no references');
      assert.ok(inl.html.includes('@font-face') && inl.html.includes("documentFontsCss: 'skip'"),
        'inlined single-file: display assets inlined + the render skips re-linking them');
      assert.ok(inl.html.includes('<template id="enscribe-editor-src">'),
        'inlined single-file: the bundled editor is carried inline (#365)');
      assert.deepStrictEqual(netRefs(inl.html), [],
        'inlined single-file: ZERO network references — fully offline, read AND edit (#365)');

      assert.throws(() => buildSingleFile({ master: soloPath, delivery: 'siblings', warn: () => {} }),
        /siblings is invalid for a single file/, 'single-file rejects siblings (it has no siblings)');
      console.log('PASS: #363/#364/#365 cli — buildSingleFile cdn (default) vs inlined (fully offline); siblings rejected');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── #413 C3: an unbuilt engine bundle → a clean CliError naming the remedy, not a raw resolve stack ──
  {
    // copyShellAssets copies the ~3 MB engine bundle (a tsup artifact, absent on a fresh tree). Before
    // the guard, a missing bundle threw a raw MODULE_NOT_FOUND ("Cannot find module …/dist/enscribe.
    // browser.global.js") that surfaced as a Node stack. Simulate the unbuilt state by moving the built
    // bundle aside (it is gitignored; the preparation at the top of the run makes it), then restore.
    const bundle = require.resolve('@enscribejs/enscribe/browser-global');
    const stashed = bundle + '.c3-stashed';
    const dest = mkdtempSync(join(tmpdir(), 'enscribe-c3-'));
    renameSync(bundle, stashed);
    try {
      let threw = null;
      try { copyShellAssets(dest); } catch (e) { threw = e; }
      assert.ok(threw, 'copyShellAssets throws when the engine bundle is not built');
      assert.ok(threw instanceof CliError, 'it is a CliError → the top-level catch prints one clean line, no stack');
      assert.ok(/build:lib/.test(threw.message), 'the message names the build remedy (npm run build:lib -w @enscribejs/enscribe)');
      assert.ok(!/Cannot find module/.test(threw.message) && !/\bat\s/.test(threw.message),
        'the raw MODULE_NOT_FOUND text / stack is replaced by the clean message');
      console.log('PASS: #413 C3 — copyShellAssets on an unbuilt engine bundle errors cleanly (names the build remedy, no stack)');
    } finally {
      renameSync(stashed, bundle);   // always restore the bundle for the rest of the suite
      rmSync(dest, { recursive: true, force: true });
    }
  }

  // ── #413 C2 (never-fail chapter): a book master declaring a <chapter src> whose file is ABSENT.
  //    The --live build must COMPLETE (not throw a raw ENOENT mid-copy): the folder is written, the
  //    present children are copied, the CLI names the missing source, and no stack leaks. The live
  //    shell renders the flagged placeholder for the missing chapter at fetch time (item S1). ──
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-c2-'));
    const origWarn = console.warn;
    const warns = [];
    console.warn = (...a) => warns.push(a.map(String).join(' '));
    try {
      writeFileSync(join(dir, 'book.emd'), '<meta type=book>\n<title | C2</title>\n</meta>\n\n<chapter src="ch1.emd" | One>\n<chapter src="gone.emd" | Two>\n');
      writeFileSync(join(dir, 'ch1.emd'), '<meta title="One" />\n\nChapter one body.\n');
      const out = join(dir, 'out');
      let threw = null, res = null;
      try { res = buildLiveFolder({ master: join(dir, 'book.emd'), outDir: out, title: 'C2' }); }
      catch (e) { threw = e; }
      assert.equal(threw, null, `C2: the --live build completes, never throws on a missing chapter (got: ${threw && threw.message})`);
      assert.ok(existsSync(join(out, 'index.html')), 'C2: the folder is written (index.html present)');
      assert.ok(existsSync(join(out, 'ch1.emd')), 'C2: the present child is still copied');
      assert.ok(!existsSync(join(out, 'gone.emd')), 'C2: the missing child is skipped, not copied');
      assert.ok(res.children.includes('ch1.emd'), 'C2: the present child is reported');
      // The CLI names the missing source (channel: console/CLI warning).
      assert.ok(warns.some((w) => /names gone\.emd: file not found/.test(w)),
        'C2: the CLI names the missing chapter source');
      // No-stack: the warning is a clean line, not a raw Node fs stack.
      assert.ok(!warns.some((w) => / at | node:fs/.test(w)), 'C2: the missing-chapter warning is clean (no raw stack)');
      console.log('PASS: #413 C2 — a missing <chapter src> never fails the --live build; the CLI names it, no stack, the shell renders a placeholder');
    } finally {
      console.warn = origWarn;
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
