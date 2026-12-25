// Live-folder build helper (#215).
//
// The file-I/O half of the live-shell emitter: pure `emitLiveShell` (params -> shell HTML) lives in
// the engine package; THIS resolves the shipped shell assets + engine bundle (via the package exports)
// and copies them, the master, and the document bodies into an output dir, then writes the emitted shell
// with `assetBase: './'`. Layout (#331): the chrome assets copy FLAT; for a WEBSITE master each page is
// deployed in its OWN directory — master at `<src>/index.emd`, a book page's `<chapter src>` children
// BESIDE it at `<src>/<child>` — so same-named children across pages don't collide last-wins (the runtime
// fetches `<src>/index.emd` and resolves children master-relative). Co-located figure ASSETS are copied
// PER-FOLDER under the page's `<src>/` too (#352 — the live SPA resolves a page's `<img src>` against that
// dir), so two pages' same-named assets stay distinct. A standalone book/article folder stays flat (its
// children already sit beside their own master). The
// result is a portable, self-standing LIVE FOLDER — open it (served over HTTP) to read; `?edit` mounts
// the #211 edit loop — with no CDN dependency for the chrome (the CodeMirror-from-CDN load inside the
// editor factory is the #117-deferred asset concern).
//
// This is the Live delivery mode with sibling assets (the wired default); the delivery-mode model
// (shell / fetch / asset seam, and the unbuilt single-file mode) is specced in
// `notes/specs/delivery-modes.md`.

import { readFileSync, writeFileSync, copyFileSync, statSync } from 'node:fs';
import { dirname, basename, join, resolve, extname, relative, sep } from 'node:path';
import { createRequire } from 'node:module';
import { buildEnscribePipeline, assembleRecordingReads, hasMasterSrcEntries, emitLiveShell, emitSingleFileShell, extractDocumentTitle, getInlineDisplayHead, collectDslNames, SINGLE_FILE_ASSETS } from '@enscribejs/enscribe';
import { ENSCRIBE_NAV_MODEL, ENSCRIBE_FILES_READ, ENSCRIBE_LOADED_SOURCES } from '@enscribejs/enscribe/core/file-data-keys';
import { classifyDocType } from '@enscribejs/enscribe/interpreter/lib/classify-doc-type';
import { FILE_NOT_FOUND } from '@enscribejs/enscribe/core/read-failure';
import { CliError } from './lib/cli-error.js';
import { writeFileGuarded, copyFileGuarded, mkdirGuarded } from './lib/safe-write.js';
import { pdfSayings, pdfSvg, makePdfPicture, pdfLines } from './pdf-pictures.js';
import { resolvePageSource, pageDirAssets, pageFileNames } from './static-website.js';
import { renderArticleFile } from './render-document.js';

const require = createRequire(import.meta.url);

// The shipped assets a live shell references, resolved via @enscribejs/enscribe's package exports
// (filename in the deployment -> export specifier). Adding ./shell/* + ./browser-global made these
// resolvable from outside the package. SINGLE AUTHORITY: this is the one list of "what a live shell
// needs" — buildLiveFolder copies them flat into its folder; a multi-page site (docs-live, #207)
// copies them ONCE into a shared dir via copyShellAssets and points many shells' assetBase at it. A
// fifth asset added here flows to both consumers, no drift.
export const SHELL_ASSET_SPECS = {
  'enscribe.browser.global.js': '@enscribejs/enscribe/browser-global',
  'default.css': '@enscribejs/enscribe/default.css',
  'enscribe-shell.css': '@enscribejs/enscribe/shell/enscribe-shell.css',
  'editor-codemirror.js': '@enscribejs/enscribe/shell/editor-codemirror.js',
};

/**
 * Copy the live-shell assets (SHELL_ASSET_SPECS) into `destDir`, once. The reusable copy step for ANY
 * live deployment: a self-standing folder (buildLiveFolder, assets beside the shell) OR a shared
 * asset dir many per-page shells point their `assetBase` at (docs-live, #207 — the ~3 MB engine bundle
 * must not be copied per page). Resolves each asset via the package exports, so the caller needs no
 * knowledge of the package's internal layout. If the engine bundle isn't built the shipped asset does
 * not resolve; #413 C3 turns that into a clean CliError naming the build remedy (see below). Callers
 * wanting graceful degradation (the static website inlines its own CSS) still catch and soften it.
 *
 * @param {string} destDir - directory to copy the assets into (created if missing).
 * @param {string[]} [only] - copy just this subset of SHELL_ASSET_SPECS names (the `inlined` delivery
 *   copies ONLY the editor sibling — engine + CSS are inlined into the shell). Default: all four.
 * @returns {string[]} the copied filenames.
 */
export function copyShellAssets(destDir, only) {
  mkdirGuarded(destDir);
  const names = only ?? Object.keys(SHELL_ASSET_SPECS);
  for (const name of names) {
    // #413 C3: a shipped asset (esp. the ~3 MB engine bundle) is a tsup build artifact, absent on a
    // fresh tree. Without this, require.resolve throws a raw MODULE_NOT_FOUND (or copyFileSync a raw
    // ENOENT when the export path was resolution-cached before the file was removed), which surfaces
    // as a Node stack. Map both to a CliError naming the problem AND the remedy — the build command.
    try {
      copyFileSync(require.resolve(SHELL_ASSET_SPECS[name]), join(destDir, name));
    } catch (e) {
      if (e.code === 'MODULE_NOT_FOUND' || e.code === 'ENOENT') {
        throw new CliError(`live build: the shipped asset "${name}" is not built — run \`npm run build:lib -w @enscribejs/enscribe\` to build the engine bundle first`);
      }
      throw e;
    }
  }
  return names;
}

// Read the chrome + display bytes for the INLINED asset-delivery mode (#364/#365): the engine bundle,
// the two chrome stylesheets, the document-display <style> pair (fonts + KaTeX, via the single-source
// getInlineDisplayHead), and the bundled editor (#365 — so an inlined editable artifact edits offline
// too). All resolved from the SAME package exports copyShellAssets copies — one authority
// (SHELL_ASSET_SPECS), so inlined and siblings can never ship different bytes.
function readInlineChrome() {
  // #413 (no-stack sweep): the same guard copyShellAssets carries (C3) — the ~3 MB engine bundle is a
  // tsup artifact absent on a fresh tree, so require.resolve/readFileSync throw a raw MODULE_NOT_FOUND /
  // ENOENT here on `--assets inlined`. Map it to a clean CliError naming the build remedy.
  try {
    return {
      engine: readFileSync(require.resolve(SHELL_ASSET_SPECS['enscribe.browser.global.js']), 'utf8'),
      defaultCss: readFileSync(require.resolve(SHELL_ASSET_SPECS['default.css']), 'utf8'),
      shellCss: readFileSync(require.resolve(SHELL_ASSET_SPECS['enscribe-shell.css']), 'utf8'),
      displayHead: getInlineDisplayHead(),
      editor: readFileSync(require.resolve(SHELL_ASSET_SPECS['editor-codemirror.js']), 'utf8'),
    };
  } catch (e) {
    if (e.code === 'MODULE_NOT_FOUND' || e.code === 'ENOENT') {
      throw new CliError('live build (--assets inlined): the shipped engine bundle is not built — run `npm run build:lib -w @enscribejs/enscribe` to build it first');
    }
    throw e;
  }
}

// The asset-delivery values the CLI `--assets` option exposes (delivery-modes.md §"Asset delivery").
const DELIVERY_VALUES = new Set(['siblings', 'cdn', 'inlined']);

/**
 * The files a master pulls in — its section and chapter files and its included files, at any depth —
 * are exactly the files assembly reads for it (#633; master-document.md §"The files assembly reads"):
 * assemble once, reading from the master's folder, and take the names assembly asked for. `read` is
 * every file, each once (the live folder's copy list); `named` is the files the master names itself.
 * A file that is not there is listed too (assembly asked for it); nothing parses a file only to find
 * the files it names. Assembly's own warnings are not said here: the page says them when it renders.
 * The chain is not seeded with the master's own name, so a loop back to the master lists the master
 * too: the copy is never short of what the live page reads, which names a website page's own file
 * by a rule of its own (#633's comment, item 4).
 *
 * @param {object} proc - the pipeline whose parser assembly uses.
 * @param {string} source - the master's source.
 * @param {string} dir - the master's folder.
 * @returns {{ read: string[], named: string[] }}
 */
function filesAssemblyReads(proc, source, dir) {
  const { read, named } = assembleRecordingReads({
    source,
    parse: (s) => proc.parse(s),
    readFile: (name) => readFileSync(join(dir, name), 'utf8'),
  });
  return { read, named };
}

/** The external page `src`s of a website nav model (descending `<nav-group>`s), deduped, document order.
 *  The per-nav-model core (#316/1-E), reused by buildLiveFolder's single pass. */
function collectWebsitePageSrcs(navModel) {
  const srcs = [];
  const walk = (entries) => {
    for (const e of entries ?? []) {
      if (e.kind === 'group') walk(e.children);
      else if (e.kind === 'page' && e.src) srcs.push(e.src);
    }
  };
  walk((navModel ?? { entries: [] }).entries);
  return [...new Set(srcs)];
}

/**
 * Discover a WEBSITE master's pages (#223 / #246). A website's pages are `<item src>` entries nested
 * inside `<nav>` — NOT assembler children (MASTER_SRC_TAGS excludes `<item>`), so assembly reads none of them
 * and the live folder would 404 on every page fetch. The pages live in the nav
 * model: run the website pipeline once and read the external page srcs (descending `<nav-group>`s) — the
 * SAME set mountLiveWebsite fetches at runtime, so the folder ships exactly the pages the shell requests.
 * Deduped, document order.
 *
 * @param {string} masterSource - the website master's `.emd` source text.
 * @returns {string[]} the external page `src` filenames, deduped.
 */
export function discoverWebsitePages(masterSource) {
  const proc = buildEnscribePipeline({});
  const file = { data: {} };
  proc.runSync(proc.parse(masterSource), file);
  return collectWebsitePageSrcs(file.data[ENSCRIBE_NAV_MODEL]);
}

// #626 (delivery-modes.md §"What travels with a document"): the files a book or an article names, made by
// the reading itself. The document is rendered once, as `render` renders it; the run's record holds every
// file it read — the files assembly read and the libraries and tables' data the engine read — and the
// rendered page names the files it shows (its relative `src`s) and links to (its relative `href`s). A URL
// names no file here, except one whose text the command fetched and gave the run (`given`, #944): the record
// holds that text, and the page carries it under its address (`fetched`). Each name is in the one spelling,
// relative to the master's folder. The same page says whether it holds a diagram (`diagrams`), whose library no
// delivery puts inside (#715). `file` is the run's file, whose record says what the run missed.
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
function documentFiles(masterPath, given = null) {
  const file = renderArticleFile({ value: readFileSync(masterPath, 'utf8'), path: masterPath, ...(given ? { data: { [ENSCRIBE_LOADED_SOURCES]: given } } : {}) },
    { assetsDir: dirname(masterPath) });
  const record = file.data[ENSCRIBE_FILES_READ] instanceof Map ? [...file.data[ENSCRIBE_FILES_READ]] : [];
  const documents = record.filter(([, r]) => r.document).map(([name]) => name);
  const read = [...documents, ...record.filter(([name, r]) => !r.document && !URL_SCHEME.test(name)).map(([name]) => name)];
  const fetched = record.filter(([name, r]) => URL_SCHEME.test(name) && typeof r.content === 'string');
  // A web address the command could not fetch: the reader's words (a run that fetched nothing holds none).
  const unfetched = record.filter(([name, r]) => URL_SCHEME.test(name) && r.error != null);
  const html = String(file);
  const page = pageFileNames(html);
  const shown = page.shown.filter((name) => !read.includes(name));
  const linked = page.linked.filter((name) => !read.includes(name) && !shown.includes(name));
  return { file, documents, read, fetched, unfetched, shown, linked, pdfs: page.pdfs, diagrams: collectDslNames(html).size > 0 };
}

const isFileOn = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
const existsOn = (path) => { try { statSync(path); return true; } catch { return false; } };
// A name that leaves the document's folder: a path from the computer's root, or one that climbs above
// the folder. It is read where it is; a folder that holds the document's files cannot hold it at its
// name without writing outside itself (#625).
const leavesFolder = (name) => name.startsWith('/') || name === '..' || name.startsWith('../');

// The words a build says of a document's files, in one place (plain words; no issue numbers).
const listFiles = (names) => (names.length === 1 ? `the file it names: ${names[0]}` : `the ${names.length} files it names: ${names.join(', ')}`);
// A file that is not there is said in the one wording, `file not found` (principles.md; #919).
export const notThere = (master, name) => `${master} names ${name}: ${FILE_NOT_FOUND}; the page shows it missing`;
const linkNotThere = (master, name) => `${master} links to ${name}: ${FILE_NOT_FOUND}`;

/**
 * Build a self-standing live folder for a master document — book OR article (#216): copy the master
 * + its `src` children + the shell assets + engine bundle into `outDir` (flat), and write the
 * emitted live shell there. The shell is type-agnostic (it mounts via mountLiveShell, which
 * dispatches by `<meta type>` at runtime), so this helper does not care which kind the master is.
 *
 * @param {object} opts
 * @param {string} opts.master - path to the master `.emd` (a `<meta type=book>` with book-part `src`
 *   children, or a `<meta type=article>` — single-file, or with `<section src>` children).
 * @param {string} opts.outDir - the live folder to write (created if missing).
 * @param {string} [opts.title] - the shell <title>. Order: explicit `title` → the master
 *   document's own `<title>` → the master filename (#228).
 * @param {boolean} [opts.edit=false] - default the shell to the editor (#213; `?edit` always works).
 * @param {'siblings'|'cdn'|'inlined'} [opts.delivery='siblings'] - the chrome asset-delivery mode
 *   (#363/#364; delivery-modes.md §"Asset delivery"). `siblings` (default) copies the four chrome assets
 *   flat and references them; `cdn` copies none and references the pinned jsDelivr package; `inlined`
 *   embeds engine + CSS + display assets + the editor in the shell (copying NO chrome), so the served
 *   folder needs no network. The document `.emd` content is copied flat in every mode (it is fetched).
 * @returns {{ outDir: string, master: string, children: string[], assets: string[], delivery: string }}
 */
export function buildLiveFolder({ master, outDir, title, edit = false, delivery = 'siblings' }) {
  if (!DELIVERY_VALUES.has(delivery)) {
    throw new CliError(`buildLiveFolder: unknown asset delivery "${delivery}" (expected siblings | cdn | inlined)`);
  }
  const masterPath = resolve(master);
  const out = resolve(outDir);
  mkdirGuarded(out);
  const masterName = basename(masterPath);
  const masterDir = dirname(masterPath);

  // Copy `srcPath` into the folder as `name`, skipping a self-copy (the source may already be there,
  // e.g. when building in place over a committed example folder).
  const said = pdfSayings();
  const copyInto = (srcPath, name) => {
    const dest = join(out, name);
    if (resolve(srcPath) !== dest) {
      mkdirGuarded(dirname(dest));   // a website page may sit in a subdir (sources/…); flat for book/article (no-op)
      copyFileGuarded(srcPath, dest);   // #413 no-stack sweep: clean CliError on a copy failure, not a raw stack
    }
  };

  // 1. the master + its children — so the folder is self-standing (the shell fetches them). A website's
  //    pages are NOT assembler children (`<item>` is excluded from MASTER_SRC_TAGS); discover them from
  //    the nav model instead (#223/#246), so the folder ships every page the shell will fetch. Book and
  //    article masters keep the assembler child set — byte-identical.
  //
  //    ONE structuring pass (#316/1-E): parse the master ONCE for the website decision. A website needs
  //    the structuring runSync (its pages live in the nav model on file.data); a book/article's children
  //    are the files its assembly reads (#633).
  const masterSource = readFileSync(masterPath, 'utf8');
  copyInto(masterPath, masterName);
  const proc = buildEnscribePipeline({});
  const tree = proc.parse(masterSource);
  const isWebsite = classifyDocType(tree).type === 'website';
  let children;
  const files = [];     // #626: every file of a book or an article the folder holds, by its one name
  const missing = [];   // and every one it names that is not there
  let diagrams = null;  // whether it draws a diagram; null for a website, whose pages are not rendered here
  if (isWebsite) {
    const file = { data: {} };
    proc.runSync(tree, file);
    children = collectWebsitePageSrcs(file.data[ENSCRIBE_NAV_MODEL]);
  } else {
    // #626: a book or an article: every file it reads, shows or links to (documentFiles) is copied to its
    // one name; one it names that is not there is said, once — the page shows it missing.
    const doc = documentFiles(masterPath);
    children = doc.documents;
    diagrams = doc.diagrams;
    for (const name of [...doc.read, ...doc.shown, ...doc.linked]) {
      // A picture in PDF (#907, "A picture in PDF"): the page shows the SVG of the PDF, made in the live folder, a build's
      // output. The PDF is the file the checks read.
      const pdf = doc.pdfs.get(name) ?? null;
      const source = pdf ?? name;
      const from = resolve(masterDir, source);
      const linkedOnly = doc.linked.includes(name);
      if (!(linkedOnly ? existsOn(from) : isFileOn(from))) {
        missing.push(source);
        console.warn(linkedOnly ? linkNotThere(masterName, source) : notThere(masterName, source));
      } else if (leavesFolder(source)) {
        console.warn(`${masterName} names ${source}, which is outside its folder: the live folder does not hold ${pdf ? 'its picture' : 'it'}`);
      } else if (!isFileOn(from)) {
        console.warn(`${masterName} links to ${name}, a folder: the live folder does not copy it`);
      } else if (pdf !== null) {
        if (makePdfPicture(from, join(out, name), pdf, said)) files.push(name);
      } else {
        copyInto(from, name);
        files.push(name);
      }
    }
  }
  for (const src of isWebsite ? children : []) {
    // #286: a website nav `<item src>` may resolve to a PAGE-DIRECTORY (src="home" → its body
    // home/index.emd, the #278 page-body model). Map it to its entry FILE via the SAME resolver the
    // static build uses (resolvePageSource — one shared resolver, not a fork) so copyFileSync gets a
    // file, not a directory (the EISDIR crash, #286). The dest stays `src`: the live shell fetches each
    // page by its raw src (fetchSourceText(p.src) — no /index.emd fallback), so the body must be served
    // at exactly that path. Book/article children are always flat `.emd` files, so they skip the resolver
    // and copy as before (byte-identical). An unresolvable website page is skipped (warn), not a crash.
    const resolved = isWebsite ? resolvePageSource(masterDir, src) : null;
    if (isWebsite && !resolved) {
      console.warn(`enscribe build (--live): could not load "${src}": ${FILE_NOT_FOUND} — skipped`);
      continue;
    }
    const pageSourcePath = resolved ? resolved.sourcePath : join(masterDir, src);
    // #331: a WEBSITE page is deployed in its OWN directory — the master at `<src>/index.emd`, its book
    // children BESIDE it at `<src>/<childSrc>` — so two books' same-named chapters (frameables.emd, code.emd,
    // …) no longer collide last-wins in a single flat namespace and serve the WRONG book's content. At runtime
    // the live shell fetches the page master at `<src>/index.emd` and resolves a book page's children
    // MASTER-RELATIVE (`new URL(childSrc, masterUrl)` → `<src>/<childSrc>`): deploy + runtime express the ONE
    // rule "children are master-relative" — the same `new URL(rel, base)` everywhere, no fetch fork (browser.js
    // eager pre-fetch). Uniform across page TYPES: an article page is deployed at `<src>/index.emd` too (it just
    // has no children). The standalone book/article folder (the non-website `else` path) keeps its flat layout —
    // its children already sit beside their own master, no cross-page collision.
    const pageDest = isWebsite ? join(src, 'index.emd') : src;
    copyInto(pageSourcePath, pageDest);

    // A website PAGE may itself be a MULTI-FILE master — a book (`<meta type=book>` with `<chapter src>` /
    // `<appendix src>` children). Those children are NOT website pages, so collectWebsitePageSrcs never sees
    // them; without this they 404. Copy each child BESIDE the page master, under the page's own dir, so the
    // master-relative runtime fetch finds it there (and two books' same-named children stay distinct). The
    // SAME list the standalone-book path (the `else` branch) uses: the files the page's assembly reads (#633).
    if (isWebsite) {
      const pageFiles = filesAssemblyReads(proc, readFileSync(pageSourcePath, 'utf8'), resolved.pageDir);
      for (const childSrc of pageFiles.read) {
        copyInto(join(resolved.pageDir, childSrc), join(src, childSrc));
      }

      // #352: co-located page assets (figure images, data files) are deployed PER-FOLDER under the page's
      // own `<src>/` — mirroring the static tree AND the source, NOT flattened to the outDir root. A
      // `<fig src=elephant.jpg>` renders `<img src="elephant.jpg">`, which the live SPA now resolves against
      // the page's `<src>/` (browser.js `resolveWebsitePageAssets`), so the per-folder copy is exactly where
      // it looks. This keeps two books' same-named DISTINCT assets distinct (retiring the last-wins flatten
      // collision) and holds live≡static parity on the terms render-parity.md states (display number +
      // scheme-normalized owner, never the raw href). pageDirAssets with destPrefix=`${src}/` yields the
      // per-folder names.
      const pageAssets = pageDirAssets(resolved.pageDir, masterDir, `${src}/`);
      // Flat website pages have no page directory for pageDirAssets to scan. Their
      // referenced files still live beside the .emd source and must be deployed
      // under the page namespace used by the live runtime (#1022).
      if (resolved.pageDir === masterDir) {
        for (const name of documentFiles(pageSourcePath).shown) {
          const from = resolve(resolved.pageDir, name);
          const relativeSource = relative(masterDir, from).split(sep).join('/');
          if (isFileOn(from) && !leavesFolder(relativeSource)) {
            pageAssets.push({ from, to: join(src, name) });
          }
        }
      }
      for (const { from, to } of pageAssets) {
        copyInto(from, to);
      }
      // A picture in PDF the page shows (#907): its SVG is made in the page's folder, of the PDF, by the page's own list of
      // the files it shows, as an article's live folder is.
      for (const [name, pdf] of documentFiles(pageSourcePath).pdfs) {
        const from = join(resolved.pageDir, pdf);
        if (isFileOn(from) && !leavesFolder(relative(masterDir, from).split(sep).join('/'))) {
          makePdfPicture(from, join(out, src, name), relative(masterDir, from).split(sep).join('/'), said);
        }
      }
    }
  }

  for (const line of pdfLines(said)) console.warn(line);

  // 2. the chrome assets, per the delivery mode (#363/#364). `siblings` copies all four flat; `cdn`
  //    copies none (the shell references the pinned jsDelivr package); `inlined` copies ONLY the editor
  //    sibling (engine + CSS + display are inlined into the shell). The document `.emd` content copied
  //    above is unchanged — every mode fetches it; delivery is about the chrome only.
  let copiedAssets;                 // the chrome filenames written into the folder (informational)
  let shellAssetOpts;               // the emitLiveShell asset options for this delivery
  if (delivery === 'cdn') {
    copiedAssets = [];
    shellAssetOpts = { assets: SINGLE_FILE_ASSETS };
  } else if (delivery === 'inlined') {
    copiedAssets = [];              // #365: engine + CSS + editor all inlined into the shell — copy no chrome
    shellAssetOpts = { assetBase: './', inline: readInlineChrome() };
  } else {                          // siblings (the deployed default)
    copiedAssets = copyShellAssets(out);
    shellAssetOpts = { assetBase: './' };
  }

  // 3. the emitted live shell. Title default (#228): explicit `title` → the document's own `<title>` →
  //    the filename. The delivery-specific asset options select siblings / cdn / inlined.
  const shellTitle = title ?? (extractDocumentTitle(masterSource) || masterName);
  writeFileGuarded(
    join(out, 'index.html'),
    emitLiveShell({ master: masterName, title: shellTitle, edit, ...shellAssetOpts }),
    'utf8',
  );

  return { outDir: out, master: masterName, website: isWebsite, children, files, missing, diagrams, assets: copiedAssets, delivery };
}

// #626: the MIME type a carried file is labelled with, by its extension (a picture is shown from its bytes,
// so its type matters; a text file is read as text whatever its label).
const FILE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp',
  '.tif': 'image/tiff', '.tiff': 'image/tiff', '.ico': 'image/x-icon',
  '.bib': 'text/plain', '.emd': 'text/plain', '.csv': 'text/csv', '.tsv': 'text/tab-separated-values',
  '.json': 'application/json', '.yaml': 'text/yaml', '.yml': 'text/yaml', '.txt': 'text/plain', '.pdf': 'application/pdf',
};

/**
 * Build a SINGLE HTML file for ONE document (delivery-modes.md §Mode: Single-file): the master `.emd`,
 * EMBEDDED exactly as written (a `<template>` the engine reads at mount via `mountLiveDocument`), and
 * beside it every file the document reads and shows — its section, chapter and included files, its
 * libraries, its tables' data, its pictures — carried by their one names (#626; §"What travels with a
 * document"). The chrome/display assets come from the web, or are inlined. The page renders with no fetch
 * of the document or its files. A file the document only links to is not carried; it is named, once, as
 * is each file the document names that is not there.
 *
 * EDITABILITY GATE (scope C): the document is editable IFF it is one file — no `<… src>` entry (the
 * structural gate `hasMasterSrcEntries`, #426) — and not a website (whose `<item src>` pages are not
 * carried). A document kept in several files is carried whole and opens read-only, and that is said.
 *
 * @param {object} opts
 * @param {string} opts.master - path to the master `.emd`.
 * @param {string} [opts.title] - the page <title>. Order: explicit → the document's `<title>` → filename.
 * @param {boolean} [opts.edit=false] - default the editable file to the editor (`?edit` always works).
 * @param {string} [opts.assetBase] - override the web asset base (default: jsDelivr; see emit-shell.js).
 * @param {'cdn'|'inlined'} [opts.delivery='cdn'] - the chrome asset-delivery mode (#363/#364). `cdn`
 *   (default) references the pinned jsDelivr package; `inlined` embeds engine + CSS + display assets in
 *   the file so it opens from `file://` with no network (a diagram's library still loads from the web). `siblings` is invalid for a single file
 *   (there are no siblings) and throws.
 * @param {object|null} [opts.site] - a one-file copy of a website's page (#824): `{slug, base, references, theme, variant}`,
 *   the page's name, where the site is published, its references (each page's place and each target's) and its look; the
 *   files the page links to are the site's
 * @param {(msg:string)=>void} [opts.warn=console.warn] - warning sink (the CLI silences it under --quiet).
 * @param {object|null} [opts.given] - the files the command fetched, by address (#944, readFetching): the run reads
 *   with them, and the page carries each one the run read. `file` (returned) is the run's file, whose record says
 *   what the run missed.
 * @returns {{ html: string, master: string, editable: boolean, childSrcs: string[], websitePages: string[], type: string, carried: string[], linked: string[], missing: string[], diagrams: boolean|null, delivery: string, file: import('vfile').VFile|null }}
 *   `carried`: the files in the page; `linked`: the files it links to and does not carry; `missing`: the
 *   files it names that are not there; `diagrams`: whether it draws a diagram (null for a website).
 */
export function buildSingleFile({ master, title, edit = false, assetBase, delivery = 'cdn', site = null, warn = (m) => console.warn(m), pdfSaid = null, given = null }) {
  if (delivery === 'siblings') {
    throw new CliError('buildSingleFile: --assets siblings is invalid for a single file (it has no siblings); use cdn or inlined');
  }
  if (!DELIVERY_VALUES.has(delivery)) {
    throw new CliError(`buildSingleFile: unknown asset delivery "${delivery}" (expected cdn | inlined)`);
  }
  const masterPath = resolve(master);
  const masterName = basename(masterPath);
  const masterDir = dirname(masterPath);
  const masterSource = readFileSync(masterPath, 'utf8');

  // One structuring read: parse once, derive the type and the editability gate from it.
  const proc = buildEnscribePipeline({});
  const tree = proc.parse(masterSource);
  const type = classifyDocType(tree).type;
  const websitePages = type === 'website' ? discoverWebsitePages(masterSource) : [];
  const editable = !hasMasterSrcEntries(tree) && websitePages.length === 0;

  // #626: the files the document reads and shows are carried; a file it only links to is not.
  const doc = type === 'website' ? null : documentFiles(masterPath, given);
  const files = {};
  const carried = [];
  const missing = [];
  // The website build that makes this copy says the run's lines of its pictures in PDF once, with its own (`pdfSaid`).
  const said = pdfSaid ?? pdfSayings();
  for (const name of doc ? [...doc.read, ...doc.shown] : []) {
    // A picture in PDF (#907, "A picture in PDF"): the page carries the SVG made of it, not the PDF.
    const pdf = doc.pdfs.get(name) ?? null;
    if (pdf !== null) {
      if (!isFileOn(resolve(masterDir, pdf))) { missing.push(pdf); continue; }
      const svg = pdfSvg(resolve(masterDir, pdf), pdf, said);
      if (svg) { files[name] = { mime: 'image/svg+xml', b64: svg.toString('base64') }; carried.push(name); }
      continue;
    }
    // Carried by its name, wherever it lives — the page's reader reads it by that name.
    const abs = resolve(masterDir, name);
    if (!isFileOn(abs)) { missing.push(name); continue; }
    files[name] = { mime: FILE_MIME[extname(name).toLowerCase()] ?? 'application/octet-stream', b64: readFileSync(abs).toString('base64') };
    carried.push(name);
  }
  // A file the command fetched (#944): carried under the address the document names, which the page's reader reads
  // first (delivery-modes.md, "What a page carries"), so the page shows it with no network.
  for (const [name, read] of doc ? doc.fetched : []) {
    files[name] = { mime: FILE_MIME[extname(new URL(name).pathname).toLowerCase()] ?? 'text/plain', b64: Buffer.from(read.content, 'utf8').toString('base64') };
    carried.push(name);
  }
  // One the command could not fetch is said once, in the reader's words: the page does not hold it (delivery-modes.md,
  // "The run says it reached out").
  for (const [name, read] of doc ? doc.unfetched : []) warn(`${masterName} names ${name}: ${read.error}; the page does not hold it, and fetches it when it is opened`);
  if (!pdfSaid) for (const line of pdfLines(said)) warn(line);
  // In a one-file copy of a website's page, a file it links to is where the page is published (#824), the site's to hold.
  const linked = [];
  for (const name of doc && !site ? doc.linked : []) {
    if (existsOn(resolve(masterDir, name))) linked.push(name);
    else { missing.push(name); warn(linkNotThere(masterName, name)); }
  }

  for (const name of missing) if (!doc?.linked.includes(name)) warn(notThere(masterName, name));
  for (const name of linked) warn(`${masterName} links to ${name}, which is not inside the page: the link works where that file sits beside the page`);
  if (websitePages.length > 0) {
    warn(`${masterName} is a website: the page holds one document, and its ${websitePages.length} pages are not inside it (it opens read-only)`);
  } else if (!editable) {
    warn(`${masterName} is kept in ${1 + (doc?.documents.length ?? 0)} files: the page holds them all and opens read-only (the editor edits one file)`);
  }

  const fileTitle = title ?? (extractDocumentTitle(masterSource) || masterName);
  // INLINED delivery (#364): embed the chrome + display bytes so the file needs no network (but to draw a
  // diagram, #715).
  const inline = delivery === 'inlined' ? readInlineChrome() : undefined;
  const html = emitSingleFileShell({ source: masterSource, title: fileTitle, edit, editable, assetBase, inline, master: masterName, files, site });   // #630: its name heads the include chain
  return { html, master: masterName, editable, childSrcs: doc ? doc.documents : [], websitePages, type, carried, linked, missing, diagrams: doc ? doc.diagrams : null, delivery, file: doc?.file ?? null };
}

/**
 * What a page with everything inside still needs the network for: the library that draws a diagram, and
 * nothing else (#715; delivery-modes.md §"Asset delivery"). `diagrams` is null for a website, whose pages
 * the build does not render.
 * @param {{diagrams: boolean|null}} res
 */
const networkNeeded = ({ diagrams }) => (diagrams === null ? 'no network, except to draw a diagram if a page has one'
  : diagrams ? 'no network, except to draw its diagrams' : 'no network');


/**
 * What a `--single-file` build wrote, in plain words, for the command line to print (#626): the page, the
 * files inside it, and how it opens. (Each file not there, or linked and not carried, was said once by
 * the build's warnings.)
 * @param {string} output - the page's file name as the reader gave it.
 * @param {ReturnType<typeof buildSingleFile>} res
 * @returns {string[]}
 */
export function singleFileWords(output, res) {
  const lines = [`Wrote ${output}. It holds ${res.master}${res.carried.length ? ` and ${listFiles(res.carried)}` : ''}.`];
  if (res.editable) lines.push('It can be edited in a browser, and Save writes the page again, with the changes in it.');
  lines.push(res.delivery === 'inlined' ? `It needs ${networkNeeded(res)}.` : 'It loads Enscribe from the web when it is opened.');
  return lines;
}

/**
 * What a `--live` build wrote, in plain words (#626): the folder, the document and its files, the page,
 * and the engine. (Each file not there was said once by the build's warnings.)
 * @param {string} output - the folder as the reader gave it.
 * @param {ReturnType<typeof buildLiveFolder>} res
 * @returns {string}
 */
export function liveFolderWords(output, res) {
  const n = res.files.length;
  const what = res.website
    ? `${res.master} and its ${res.children.length} page${res.children.length === 1 ? '' : 's'}`
    : `${res.master}${n ? ` and ${n === 1 ? 'the file it names' : `the ${n} files it names`} (${res.files.join(', ')})` : ''}`;
  const engine = res.delivery === 'inlined' ? `and index.html, which holds Enscribe (it needs ${networkNeeded(res)})`
    : res.delivery === 'cdn' ? 'and index.html, which loads Enscribe from the web'
    : `index.html, and the ${res.assets.length} files of Enscribe`;
  return `Wrote a live folder to ${output.replace(/\/+$/, '')}/. It holds ${what}, ${engine}.`;
}
