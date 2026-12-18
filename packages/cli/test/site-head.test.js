// #727 — a built page names only what the build made or was told of (notes/specs/website.md, "Page head metadata").
//
// A page links each icon file the site has in its own assets/ folder, and none when it has none. It names a shared
// picture (og:image, twitter:image) only when the build was told the site's address (--site-url) and the site has
// assets/icon-512.png. There is no default address: an author's site never names Enscribe's picture, and the build
// says nothing when it was not told the address. The folder for live editing and the one-file copy write none of
// these lines. The help of --site-url says what the address gives.
//
// Every site here is written by the test (Tier 1; no browser).

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';

const ICONS = ['favicon.svg', 'favicon.ico', 'apple-touch-icon.png'];
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function invoke(argv) {
  const chunks = { out: [], err: [] };
  const code = run(argv, { stdout: { write: (s) => chunks.out.push(s) }, stderr: { write: (s) => chunks.err.push(s) } });
  return { code, out: chunks.out.join(''), err: chunks.err.join('') };
}

/** A two-page site (home, and about inside a menu group), with the given files in its assets/ folder. */
function site(dir, assets) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.emd'), '<meta type=website>\n<title | A Site>\n</meta>\n\n<nav>\n<item src="home" | Home>\n<nav-group title="More">\n<item src="about" | About>\n</nav-group>\n</nav>\n');
  writeFileSync(join(dir, 'home.emd'), '<meta slug=home>\n<title | Home>\n</meta>\n\nThe home page.\n');
  writeFileSync(join(dir, 'about.emd'), '<meta slug=about>\n<title | About>\n</meta>\n\nAbout the site.\n');
  if (assets.length) mkdirSync(join(dir, 'assets'));
  for (const name of assets) writeFileSync(join(dir, 'assets', name), name.endsWith('.svg') ? '<svg xmlns="http://www.w3.org/2000/svg"/>' : Buffer.from(PNG, 'base64'));
  return join(dir, 'index.emd');
}

const head = (html) => html.slice(0, html.indexOf('</head>'));
const iconsOf = (h) => [...h.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="([^"]+)"/g)].map((m) => m[1]);
const pictureOf = (h) => [...h.matchAll(/<meta (?:property="og:image"|name="twitter:image") content="([^"]+)">/g)].map((m) => m[1]);

/** Every .html file under `dir`. */
function htmlFiles(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? htmlFiles(p) : n.endsWith('.html') ? [p] : [];
  });
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-site-head-'));
  try {
    // ── A site with no icons, not told its address: no icon links, no shared picture, and nothing of Enscribe's ──
    {
      const r = invoke(['build', site(join(dir, 'bare'), []), '-o', join(dir, 'bare-out')]);
      assert.equal(r.code, 0, r.err);
      for (const f of htmlFiles(join(dir, 'bare-out'))) {
        const h = head(readFileSync(f, 'utf8'));
        assert.deepEqual(iconsOf(h), [], `${f}: a site with no icons links none`);
        assert.deepEqual(pictureOf(h), [], `${f}: a build not told its address names no shared picture`);
        assert.ok(!h.includes('enscribe.org'), `${f}: an author's site never names Enscribe's address`);
        assert.match(h, /<meta property="og:title" content="[^"]+">/, `${f}: the preview lines made from the page stay`);
      }
      assert.ok(!/site-url|shared picture|address/i.test(r.out + r.err), `a build not told its address says nothing about it (${r.out + r.err})`);
      console.log('PASS: site-head — a site with no icons, not told its address: no icon link, no shared picture, nothing said');
    }

    // ── Told its address, but with no picture: still no shared picture ──
    {
      const r = invoke(['build', site(join(dir, 'told'), []), '-o', join(dir, 'told-out'), '--site-url', 'https://a.example/site/']);
      assert.equal(r.code, 0, r.err);
      const h = head(readFileSync(join(dir, 'told-out', 'index.html'), 'utf8'));
      assert.deepEqual(pictureOf(h), [], 'told its address, but the site has no picture: none is named');
      console.log('PASS: site-head — told its address, with no picture: no shared picture');
    }

    // ── Only the icons the site has, each depth-relative ──
    {
      const r = invoke(['build', site(join(dir, 'one'), ['favicon.svg']), '-o', join(dir, 'one-out')]);
      assert.equal(r.code, 0, r.err);
      assert.deepEqual(iconsOf(head(readFileSync(join(dir, 'one-out', 'index.html'), 'utf8'))), ['assets/favicon.svg'], 'the one icon the site has, and no other');
      assert.deepEqual(iconsOf(head(readFileSync(join(dir, 'one-out', 'more', 'about', 'index.html'), 'utf8'))), ['../../assets/favicon.svg'], 'depth-relative on a page in a group');
      console.log('PASS: site-head — a page links the icons the site has, and only those');
    }

    // ── All four files and the address: every icon and the picture, at the address told ──
    {
      const src = site(join(dir, 'all'), [...ICONS, 'icon-512.png']);
      const told = invoke(['build', src, '-o', join(dir, 'all-out'), '--site-url', 'https://a.example/site/']);
      assert.equal(told.code, 0, told.err);
      const h = head(readFileSync(join(dir, 'all-out', 'more', 'about', 'index.html'), 'utf8'));
      assert.deepEqual(iconsOf(h), ['../../assets/favicon.svg', '../../assets/favicon.ico', '../../assets/apple-touch-icon.png'], 'each icon the site has');
      assert.deepEqual(pictureOf(h), ['https://a.example/site/assets/icon-512.png', 'https://a.example/site/assets/icon-512.png'], 'the shared picture, at the address the build was told');
      // The same site, not told its address: the icons, and no picture.
      const untold = invoke(['build', src, '-o', join(dir, 'all-untold')]);
      assert.equal(untold.code, 0, untold.err);
      const u = head(readFileSync(join(dir, 'all-untold', 'index.html'), 'utf8'));
      assert.equal(iconsOf(u).length, 3, 'its icons');
      assert.deepEqual(pictureOf(u), [], 'not told its address: no shared picture, though the site has one');
      console.log('PASS: site-head — the icons the site has, and the shared picture only at the address told');
    }

    // ── The folder for live editing and the one-file copy write none of these lines ──
    {
      const src = site(join(dir, 'ways'), [...ICONS, 'icon-512.png']);
      const live = invoke(['build', src, '--live', '-o', join(dir, 'ways-live')]);
      assert.equal(live.code, 0, live.err);
      const copy = invoke(['build', src, '-o', join(dir, 'ways-out'), '--site-url', 'https://a.example/site/', '--one-file', 'about']);
      assert.equal(copy.code, 0, copy.err);
      for (const f of [...htmlFiles(join(dir, 'ways-live')), join(dir, 'ways-out', 'more', 'about', 'about.html')]) {
        const h = head(readFileSync(f, 'utf8'));
        assert.deepEqual([...iconsOf(h), ...pictureOf(h)], [], `${f}: writes no icon link and no shared picture`);
      }
      console.log('PASS: site-head — the folder for live editing and the one-file copy write none of these lines');
    }

    // ── The help of --site-url says what the address gives ──
    {
      const help = invoke(['build', '--help']);
      const line = (help.out + help.err).split('\n').findIndex((l) => l.includes('--site-url <address>'));
      const words = (help.out + help.err).split('\n').slice(line, line + 4).join(' ');
      assert.ok(line >= 0 && /picture/.test(words), `the help of --site-url says the address gives a shared page its picture (${words})`);
      console.log('PASS: site-head — the help of --site-url says the address gives a shared page its picture');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
