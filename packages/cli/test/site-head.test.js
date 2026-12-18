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
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, readdirSync, statSync, lstatSync, symlinkSync, existsSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { run } from '../src/cli.js';

const CLI = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');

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
// Any spelling of an icon link or a shared picture (used where the website's own markup is not the writer).
const anyIconOrPicture = /og:image|twitter:image|rel=["']?[^>"']*icon/i;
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
      // Run as a reader runs it, so all it prints is seen (a website build prints its warnings with console.warn).
      const r = spawnSync(process.execPath, [CLI, 'build', site(join(dir, 'bare'), []), '-o', join(dir, 'bare-out')], { encoding: 'utf8' });
      assert.equal(r.status, 0, r.stderr);
      for (const f of htmlFiles(join(dir, 'bare-out'))) {
        const h = head(readFileSync(f, 'utf8'));
        assert.deepEqual(iconsOf(h), [], `${f}: a site with no icons links none`);
        assert.deepEqual(pictureOf(h), [], `${f}: a build not told its address names no shared picture`);
        assert.ok(!h.includes('enscribe.org'), `${f}: an author's site never names Enscribe's address`);
        assert.match(h, /<meta property="og:title" content="[^"]+">/, `${f}: the preview lines made from the page stay`);
      }
      assert.ok(!/site-url|picture|address/i.test(r.stdout + r.stderr), `a build not told its address says nothing about it (${r.stdout + r.stderr})`);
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
      for (const href of iconsOf(h)) assert.ok(lstatSync(join(dir, 'all-out', 'more', 'about', href)).isFile(), `${href}: a file the built site holds`);
      assert.ok(lstatSync(join(dir, 'all-out', 'assets', 'icon-512.png')).isFile(), 'the shared picture: a file the built site holds');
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
        assert.ok(!anyIconOrPicture.test(head(readFileSync(f, 'utf8'))), `${f}: writes no icon link and no shared picture, in any spelling`);
      }
      console.log('PASS: site-head — the folder for live editing and the one-file copy write none of these lines');
    }

    // ── What a page links is what the built site holds: a folder named like an icon is not one, and an icon kept as
    //    a link to a file elsewhere is linked and copied as that file ──
    {
      const src = site(join(dir, 'odd'), ['favicon.svg']);
      mkdirSync(join(dir, 'odd', 'assets', 'favicon.ico'));                            // a folder, not an icon
      writeFileSync(join(dir, 'elsewhere.png'), Buffer.from(PNG, 'base64'));
      symlinkSync(join(dir, 'elsewhere.png'), join(dir, 'odd', 'assets', 'apple-touch-icon.png'));   // a link to a file elsewhere
      const r = invoke(['build', src, '-o', join(dir, 'odd-out')]);
      assert.equal(r.code, 0, r.err);
      const linked = iconsOf(head(readFileSync(join(dir, 'odd-out', 'index.html'), 'utf8')));
      assert.deepEqual(linked, ['assets/favicon.svg', 'assets/apple-touch-icon.png'], 'the icons that are files; not the folder');
      for (const href of linked) assert.ok(lstatSync(join(dir, 'odd-out', href)).isFile(), `${href}: a file in the built site, not a link`);
      console.log('PASS: site-head — a page links only files the built site holds: not a folder; a link is copied as its file');
    }

    // ── What the copy of assets/ cannot copy, it says, one line each, naming it and what it is (reply 22: "Just report
    //    what actually happened"); --quiet silences the lines; a folder it may not read is a clean error ──
    {
      const src = site(join(dir, 'gone'), ['favicon.svg']);
      const A = join(dir, 'gone', 'assets');
      symlinkSync(join(dir, 'nowhere.png'), join(A, 'old-logo.png'));        // a link to nothing
      mkdirSync(join(A, 'sub'));
      symlinkSync(join(dir, 'nowhere-either.png'), join(A, 'sub', 'gone.png'));
      symlinkSync(join(A, 'loop'), join(A, 'loop'));                         // a link round in a loop
      symlinkSync('..', join(A, 'sub', 'up'));                               // a link to a folder that holds it
      mkdirSync(join(A, 'icons'));
      writeFileSync(join(A, 'icons', 'a.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
      symlinkSync(join(A, 'icons'), join(A, 'aa-icons'));                    // a link to a folder beside it, read first
      const build = (...more) => spawnSync(process.execPath, [CLI, 'build', src, '-o', join(dir, 'gone-out'), ...more], { encoding: 'utf8' });
      const r = build();
      assert.equal(r.status, 0, r.stderr);
      const said = (r.stdout + r.stderr).split('\n').filter((l) => /so it was not copied/.test(l));
      const expected = [
        ['assets/old-logo.png', 'is a link that points to nothing'],
        ['assets/sub/gone.png', 'is a link that points to nothing'],
        ['assets/loop', 'is a link that leads round in a loop'],
        ['assets/sub/up', 'is a link to a folder that holds it'],
      ];
      assert.equal(said.length, expected.length, `one line for each thing not copied (${said.join(' | ')})`);
      for (const [name, why] of expected) {
        assert.ok(said.some((l) => l.includes(`${name} ${why}, so it was not copied`)), `"${name} ${why}" (${said.join(' | ')})`);
        assert.throws(() => lstatSync(join(dir, 'gone-out', name)), `${name}: not in the built site, not even as a link`);
      }
      assert.ok(lstatSync(join(dir, 'gone-out', 'assets', 'icons', 'a.svg')).isFile(), 'a folder is copied though a link to it was copied first');
      assert.ok(lstatSync(join(dir, 'gone-out', 'assets', 'aa-icons', 'a.svg')).isFile(), 'and the link to it, as that folder');
      assert.ok(lstatSync(join(dir, 'gone-out', 'assets', 'favicon.svg')).isFile(), 'the rest of the folder is copied');
      const quiet = build('--quiet');
      assert.equal(quiet.status, 0, quiet.stderr);
      assert.ok(!/not copied/.test(quiet.stdout + quiet.stderr), '--quiet silences these lines, as it does the build\'s other warnings');

      // assets itself a link to nothing: said once.
      const src2 = site(join(dir, 'gone2'), []);
      symlinkSync(join(dir, 'no-folder'), join(dir, 'gone2', 'assets'));
      const r2 = spawnSync(process.execPath, [CLI, 'build', src2, '-o', join(dir, 'gone2-out')], { encoding: 'utf8' });
      assert.equal(r2.status, 0, r2.stderr);
      assert.match(r2.stdout + r2.stderr, /assets is a link that points to nothing, so it was not copied/, 'a link to nothing in place of the folder is said');

      // A folder the build may not read: a clean error naming it, never a stack of Node's.
      if (process.getuid?.() !== 0) {
        const src3 = site(join(dir, 'locked'), ['favicon.svg']);
        mkdirSync(join(dir, 'locked', 'assets', 'shut'));
        chmodSync(join(dir, 'locked', 'assets', 'shut'), 0o000);
        try {
          const r3 = spawnSync(process.execPath, [CLI, 'build', src3, '-o', join(dir, 'locked-out')], { encoding: 'utf8' });
          assert.notEqual(r3.status, 0, 'a folder that cannot be read stops the build');
          assert.match(r3.stderr, /cannot read .*shut: permission denied/, `it says which, in one clean line (${r3.stderr})`);
          assert.ok(!/\n\s+at /.test(r3.stderr), `and no stack (${r3.stderr})`);
        } finally {
          chmodSync(join(dir, 'locked', 'assets', 'shut'), 0o755);
        }
      }
      console.log('PASS: site-head — what the copy of assets/ cannot copy is said, one line each; --quiet silences it; an unreadable folder is a clean error');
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
