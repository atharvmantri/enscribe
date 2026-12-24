// #919, #930 — a thing that is not there is said in one wording, files and folders alike (principles.md, "A file that
// is not there is `file not found`, wherever it is said"). The command's own lines: a file written into a folder
// that is not there, an export into one, a copy whose source is not there, a website's page that is not there (built
// and live), and a library named by its address that the web answers with an error.

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { run } from '../src/cli.js';
import { copyFileGuarded } from '../src/lib/safe-write.js';
import { hasPandoc } from '../src/pandoc-import.js';

const CLI = join(import.meta.dirname, '..', 'bin', 'enscribe.js');
const PAPER = '<meta title="Tea" />\n\nGreen tea steeps for two minutes.\n';
const SITE = '<meta type=website>\n<title | Tea Room>\n</meta>\n\n<nav>\n<item src="home.emd" | Home>\n<item src="absent.emd" | Absent>\n</nav>\n';

function writeTree(dir, files) {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}
function enscribe(cwd, args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, encoding: 'utf8', timeout: 300000, env: { ...process.env, ENSCRIBE_STACK: '' } });
  return { code: r.status, out: r.stdout, err: r.stderr, said: `${r.stdout}${r.stderr}` };
}
/** Every file under a folder, by its path from there. */
const filesUnder = (dir, at = '') => readdirSync(join(dir, at)).flatMap((n) => (statSync(join(dir, at, n)).isDirectory() ? filesUnder(dir, join(at, n)) : [join(at, n)]));

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-not-found-'));
  try {
    writeTree(dir, { 'paper.emd': PAPER, 'site/index.emd': SITE, 'site/home.emd': '<meta title="Home" />\n\nWelcome to the tea room.\n' });

    // ── A file written into a folder that is not there ──
    {
      const r = enscribe(dir, ['render', 'paper.emd', '-o', 'drafts/paper.html']);
      assert.equal(r.code, 1, 'render into a folder that is not there: exits 1');
      assert.equal(r.err, 'enscribe: cannot write drafts/paper.html: folder not found\n', `the line (got ${JSON.stringify(r.err)})`);
      console.log('PASS: #930 — a file written into a folder that is not there: "folder not found"');
    }

    // ── An export into a folder that is not there (#930): the folder, not Pandoc ──
    if (hasPandoc()) {
      const r = enscribe(dir, ['export', 'paper.emd', '--to', 'latex', '-o', 'drafts/paper.tex']);
      assert.equal(r.code, 1, 'export into a folder that is not there: exits 1');
      assert.ok(!/pandoc is required/i.test(r.said), `it does not say Pandoc is missing (got ${JSON.stringify(r.said)})`);
      assert.match(r.err, /^enscribe: cannot write drafts\/paper\.tex: folder not found$/m, `the line (got ${JSON.stringify(r.err)})`);
      console.log('PASS: #930 — an export into a folder that is not there says the folder, not Pandoc');
    } else {
      console.log('SKIP: #930 — an export into a folder that is not there (no Pandoc on PATH)');
    }

    // ── A copy whose source is not there names the source, not the destination's folder ──
    {
      let said = null;
      try { copyFileGuarded(join(dir, 'gone.png'), join(dir, 'copied.png')); } catch (e) { said = e.message; }
      assert.equal(said, `could not read ${join(dir, 'gone.png')}: file not found`, `the copy's line (got ${JSON.stringify(said)})`);
      console.log('PASS: #919 — a copy whose source is not there: "could not read …: file not found"');
    }

    // ── A website's page that is not there: the build's line, and the page at its address ──
    {
      const r = enscribe(dir, ['build', 'site/index.emd', '-o', 'built']);
      assert.equal(r.code, 0, `the site builds (got ${r.code}: ${r.said})`);
      assert.match(r.said, /could not load "absent\.emd": file not found — its address ships the failed-page view/, `the build's line:\n${r.said}`);
      const pages = filesUnder(join(dir, 'built')).filter((f) => f.endsWith('.html'));
      // The page's HTML writes the quotation marks as `&quot;`.
      const failed = pages.filter((f) => readFileSync(join(dir, 'built', f), 'utf8').includes('could not load &quot;absent.emd&quot;: file not found'));
      assert.equal(failed.length, 1, `one page says it at its address (got ${JSON.stringify(failed)})`);
      const live = enscribe(dir, ['build', 'site/index.emd', '--live', '-o', 'live']);
      assert.equal(live.code, 0, `the live folder builds (got ${live.code}: ${live.said})`);
      assert.match(live.said, /could not load "absent\.emd": file not found — skipped/, `the live build's line:\n${live.said}`);
      console.log('PASS: #919 — a website\'s page that is not there: "could not load "absent.emd": file not found", built and live');
    }

    // ── A library named by its address: the web's answer is the reason, and the address is not said twice ──
    {
      const doc = join(dir, 'cited.emd');
      writeFileSync(doc, '<meta title="Cited" />\n\nGreen tea <cite @Leaf2021>.\n\n<bibliography></bibliography>\n\n'
        + '<data>\n<library src="https://example.com/teas.bib" />\n<library src="https://example.com/cups.bib" />\n</data>\n');
      const origFetch = global.fetch;
      global.fetch = async (url) => (String(url).endsWith('teas.bib')
        ? { ok: false, status: 404, statusText: 'Not Found', text: async () => '' }
        : { ok: false, status: 500, statusText: 'Internal Server Error', text: async () => '' });
      try {
        const err = [];
        const code = await run(['render', doc], { stdout: { write: () => {} }, stderr: { write: (s) => err.push(s) }, env: {} });
        const said = err.join('');
        assert.equal(code, 0, `the page is made (got ${code}: ${said})`);
        assert.match(said, /could not load library source "https:\/\/example\.com\/teas\.bib": file not found/, `a 404: "file not found":\n${said}`);
        assert.match(said, /could not load library source "https:\/\/example\.com\/cups\.bib": HTTP 500 Internal Server Error/, `another answer: its status:\n${said}`);
        assert.ok(!/could not fetch https/.test(said), `the address is said once:\n${said}`);
      } finally {
        global.fetch = origFetch;
      }
      console.log('PASS: #919 — a library named by its address: the web\'s answer is the reason, and the address is said once');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await run_tests();
