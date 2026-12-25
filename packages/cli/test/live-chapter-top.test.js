// A page a link opens starts at its top, live as built (notes/specs/website.md, "The routing invariant", point 4;
// #774). In a real browser, over HTTP: a live book built with `--live`, at the bottom of its first chapter, follows the
// link to the next chapter, which must open at its top; the reader scrolls the second chapter part way, and Back must
// come back to the bottom of the first, Forward to the place in the second. A live website's pages keep the same rule.
// Skipped, by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.emd': 'text/plain' };
const words = (what, n) => `${`Words of the ${what}. `.repeat(n)}\n`;

const build = (dir, master) => {
  const r = spawnSync(process.execPath, [CLI, 'build', master, '--live', '-o', 'live'], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
};

/** A server of a built folder's files; the file named `slow`, if any, is sent two seconds late. */
async function serve(folder, slow = null) {
  const server = createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname).replace(/^\/+/, '') || 'index.html';
    const file = join(folder, rel);
    if (!file.startsWith(folder) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    const send = () => {
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    };
    if (slow && file.endsWith(slow)) setTimeout(send, 2000); else send();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { server, url: `http://127.0.0.1:${server.address().port}/` };
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-live-chapter-top-'));
  let browser = null;
  const servers = [];
  try {
    const book = join(dir, 'book');
    mkdirSync(book);
    for (const n of ['first', 'second', 'third']) {
      const text = `${words(`${n} chapter`, 40)}\n<# A section #>\n\n${words(`${n} chapter`, 400)}`;
      writeFileSync(join(book, `${n}.emd`), text);
    }
    writeFileSync(join(book, 'book.emd'), '<meta type=book>\n<title | A book>\n</meta>\n\n'
      + ['first', 'second', 'third'].map((n) => `<chapter src="${n}.emd" | The ${n} chapter>`).join('\n') + '\n');
    build(book, 'book.emd');
    const site = join(dir, 'site');
    mkdirSync(site);
    writeFileSync(join(site, 'site.emd'), '<meta type=website>\n<title | A site>\n</meta>\n\n'
      + '<nav>\n<item src="one" +homepage | One>\n<item src="two" | Two>\n</nav>\n');
    writeFileSync(join(site, 'one.emd'),
      `<meta title="one" />\n\n${words('first page', 600)}\n<a two | To the second page>\n`);
    writeFileSync(join(site, 'two.emd'), `<meta title="two" />\n\n${words('second page', 600)}`);
    build(site, 'site.emd');
    // A live article, opened at the address of a section far down (#734).
    const article = join(dir, 'article');
    mkdirSync(article);
    writeFileSync(join(article, 'article.emd'), '<meta type=article>\n<title | An article>\n</meta>\n\n'
      + `${words('opening', 300)}\n<# #sec:far | A section far down #>\n\n${words('far section', 400)}`);
    build(article, 'article.emd');

    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: live-chapter-top in a real browser — no browser to run in (#874).');
      console.log('      Human check: in a live book, the link at the foot of a chapter opens the next one at its top, '
        + 'and Back comes back to the foot of the first.');
      return;
    }
    browser = await openBrowser(use.driver, use.executable);
    const p = await browser.page(false);
    await p.setViewport({ width: 1300, height: 800 });
    const faults = [];
    // Waits until the page shows `words`, then says where the window stands.
    const shown = async (text) => {
      for (let i = 0; i < 60; i++) {
        if (await p.eval((t) => document.body.innerText.includes(t), text)) {
          await new Promise((done) => setTimeout(done, 300));
          return p.eval(() => Math.round(window.scrollY));
        }
        await new Promise((done) => setTimeout(done, 100));
      }
      throw new Error(`the page never showed "${text}"`);
    };
    const go = (fn, ...args) => p.eval(fn, ...args);
    for (const { what, root, start, first, second, link, third } of [
      { what: 'a live book', root: join(book, 'live'), start: '?chapter=the-first-chapter',
        first: 'Words of the first chapter', second: 'Words of the second chapter', link: 'a.enscribe-chapter-next',
        third: { href: '?chapter=the-third-chapter#sec:gone', words: 'Words of the third chapter' } },
      { what: 'a live website', root: join(site, 'live'), start: '?page=one',
        first: 'Words of the first page', second: 'Words of the second page', link: 'a[href*="page=two"]' },
    ]) {
      const { server, url } = await serve(root);
      servers.push(server);
      await p.goto(`${url}${start}`);
      await shown(first);
      await go(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const bottom = await shown(first);
      // The page stays one document: the router shows the next page (a marker set now survives only that).
      await go((sel) => {
        window.enscribeStayed = true;
        [...document.querySelectorAll(sel)].pop().click();
      }, link);
      const opened = await shown(second);
      if (opened !== 0) faults.push(`${what}: the link opens the next page at ${opened} px, not at its top`);
      if (!(await go(() => window.enscribeStayed === true))) faults.push(`${what}: the link loaded a new document`);
      await go(() => window.scrollTo(0, 900));
      const partway = await shown(second);
      await go(() => history.back());
      const back = await shown(first);
      if (Math.abs(back - bottom) > 2) {
        faults.push(`${what}: Back comes to ${back} px, not where the reader was (${bottom} px)`);
      }
      await go(() => history.forward());
      const forward = await shown(second);
      if (Math.abs(forward - partway) > 2) {
        faults.push(`${what}: Forward comes to ${forward} px, not where the reader was (${partway} px)`);
      }
      // A link to another chapter whose # names nothing there opens it at its top too (the page warns of the place).
      if (third) {
        await go((href) => {
          const a = document.createElement('a');
          a.href = href;
          document.querySelector('.enscribe-body').append(a);
          a.click();
        }, third.href);
        const gone = await shown(third.words);
        if (gone !== 0) faults.push(`${what}: a link to ${third.href} opens it at ${gone} px, not at its top`);
      }
    }
    // A live article opened at a section's address stands at that section, as a built page does (#734).
    {
      const { server, url } = await serve(join(article, 'live'));
      servers.push(server);
      await p.goto(`${url}#sec:far`);
      const at = await shown('Words of the far section');
      const top = await go(() => Math.round(document.getElementById('sec:far')?.getBoundingClientRect().top ?? NaN));
      if (!(at > 0 && top >= -2 && top <= 40)) faults.push(`a live article opened at #sec:far stands at ${at} px, the section ${top} px from the window's top`);
    }
    // Opened to be edited, with the editor slow to come: the article goes to its place at once, and a reader who reads
    // on while the editor comes is not taken back to the top when it has come (#734).
    {
      const { server, url } = await serve(join(article, 'live'), 'editor-codemirror.js');
      servers.push(server);
      await p.goto(`${url}?edit`);
      await shown('Words of the far section');
      await go(() => window.scrollTo(0, 900));
      await new Promise((done) => setTimeout(done, 2600));   // the editor has come
      const editing = await go(() => !!document.querySelector('.cm-editor'));
      const after = await go(() => Math.round(window.scrollY));
      if (!editing) faults.push('a live article opened to be edited has no editor after the editor came');
      if (after < 100) faults.push(`a live article opened to be edited takes the reader back to ${after} px when its editor comes`);
    }
    assert.deepEqual(faults, [], `where a live page opens:\n  ${faults.join('\n  ')}`);
    console.log('PASS: live-chapter-top — in a live book and a live website, a link opens the next page at its top, '
      + 'and Back and Forward come back to where the reader was; a live article opened at a section\'s address stands at the section (Tier 2)');
  } finally {
    if (browser) await browser.close();
    for (const server of servers) server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
