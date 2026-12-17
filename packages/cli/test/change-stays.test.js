// #469: on a built website, a reader's change of a page stays in the browser tab when they go to another page
// (notes/specs/delivery-modes.md §"An editor on a built page"). Live sites: packages/enscribe/test/page-modes.test.js.
//
// (1) In Node: the mark of a page, by which a page published anew is known, changes with whatever a visitor sees there.
// (2) In a real browser (Tier 2, the delivery-browser.mjs pattern), a reader's way through a small site: links, Back,
//     loading again, a page published anew, two sites at one host, a browser that keeps nothing. Throughout: a page with
//     a change in it always says so.

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildStaticWebsite } from '../src/static-website.js';
import { SAVE_STATUS } from '@enscribejs/enscribe';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const PNG = (byte) => Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'), Buffer.from([byte])]);
const FILES = {
  'index.emd': '<meta type=website>\n<title | Site>\n</meta>\n\n<config editable />\n\n<nav>\n<item src="one" +homepage | One>\n<item src="two" | Two>\n<item src="plain" | Plain>\n<item src="bk" | Book>\n</nav>\n',
  'one/index.emd': '<meta type=article slug=one>\n<title | One>\n</meta>\n\n<!-- a remark -->\n\nWords of one, with a link to <ref @sec:b> and to <ref @tab:d>.\n\n<include src="part.emd" />\n\n<table csv src="data.csv" #tab:d caption="Data" />\n\n<fig #fig:p src=pic.png | A picture.>\n',
  'one/part.emd': 'Words of an included file.\n', 'one/data.csv': 'a,b\n1,2\n', 'one/pic.png': PNG(0),
  'two/index.emd': '<meta type=article slug=two>\n<title | Two>\n</meta>\n\nWords of two.\n\n<section #sec:t | Part>\n\nText.\n',
  'plain/index.emd': '<meta type=article slug=plain>\n<title | Plain>\n</meta>\n\nNothing else.\n',
  'bk/index.emd': '<meta type=book slug=bk>\n<title | Book>\n</meta>\n\n<chapter src=a.emd />\n\n<chapter src=b.emd />\n\n<chapter src=c.emd />\n',
  'bk/a.emd': '<meta title="First" />\n\n<section #sec:a | Alpha>\n\nText of a.\n',
  'bk/b.emd': '<meta title="Second" />\n\n<section #sec:b | Beta>\n\nText of b.\n\n<fig #fig:b src=b.png | Drawn.>\n', 'bk/b.png': PNG(0),
  'bk/c.emd': '<meta title="Third" />\n\nText of c, with <ref @fig:b>.\n',
};
const write = (dir, files) => { for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, name)), { recursive: true }); writeFileSync(join(dir, name), text); } };

function marks(dir) {
  const { pages } = buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '' });
  return Object.fromEntries([...pages].flatMap(([path, html]) => { const m = /<script data-enscribe-page-editor>[\s\S]*?"mark":"([^"]+)"/.exec(html); return m ? [[path, m[1]]] : []; }));
}

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-change-'));
  try {
    // ── (1) the mark of a page ──────────────────────────────────────────────────────────────────────────
    const src = join(dir, 'src'); write(src, FILES);
    const first = marks(src);
    assert.deepEqual(Object.keys(first).sort(), ['bk/first.html', 'bk/second.html', 'bk/third.html', 'index.html', 'plain/index.html', 'two/index.html'], 'each page with an editor has a mark');
    assert.equal(new Set(Object.values(first)).size, 6, 'its own');
    assert.deepEqual(marks(src), first, 'built twice, the same');
    for (const [what, file, text, changed] of [
      ['its words', 'two/index.emd', FILES['two/index.emd'].replace('Words', 'Other words'), ['two/index.html']],
      ['a comment, which nobody sees', 'two/index.emd', FILES['two/index.emd'].replace('Text.', 'Text. <!-- a remark -->'), []],
      ['a file it includes', 'one/part.emd', 'Other words.\n', ['index.html']],
      ['a table\'s data', 'one/data.csv', 'a,b\n1,3\n', ['index.html']],
      ['a picture, under the same name', 'one/pic.png', PNG(1), ['index.html']],
      ['the name of a section it refers to, on another page', 'bk/b.emd', FILES['bk/b.emd'].replace('Beta', 'Gamma'), ['bk/second.html', 'index.html']],
      ['a number that moved, because another chapter has a figure more', 'bk/b.emd', FILES['bk/b.emd'].replace('Text of b.', '<fig #fig:n src=b.png | New.>'), ['bk/second.html', 'bk/third.html']],
      ['the title of another chapter, which stands in its list', 'bk/a.emd', FILES['bk/a.emd'].replace('First', 'Opening'), ['bk/first.html', 'bk/second.html', 'bk/third.html']],
    ]) {
      write(src, { [file]: text }); const now = marks(src); write(src, { [file]: FILES[file] });
      assert.deepEqual(Object.keys(first).filter((p) => now[p] !== first[p]).sort(), changed.sort(), `the mark changes with ${what}`);
    }
    console.log('PASS: change-stays — the mark of a page changes with what a visitor sees there, and with nothing else');

    await inBrowser(dir, src);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function inBrowser(dir, src) {
  const driver = await detectDriver();
  if (!driver) {
    console.log('SKIP: a change that stays, in a real browser — no playwright/puppeteer driver importable.');
    console.log('      Human check: change a page of a built site, go to another by a link and back: the change is there, and the page says so.');
    return;
  }
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const out = join(dir, 'served');
  const publish = (to = out) => { const r = spawnSync(process.execPath, [CLI, 'build', join(src, 'index.emd'), '-o', to], { encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); };
  publish(); publish(join(out, 'other-site'));
  // Every page carries a watcher: at each frame, a page that shows a change says so, and a page that has a drawn change
  // shows that and not the published text. (Beside its source a page follows after the pause in typing, so there it may be a
  // moment behind its words.) And every page comes in two halves, so a reader could see the first alone.
  const faults = [];
  const WATCH = `<script>(function look() { try {
    var el = document.querySelector('.content'), status = document.querySelector('[data-edit-status]');
    if (el && status && el.querySelector('p') && getComputedStyle(el).visibility !== 'hidden' && !document.querySelector('.enscribe-edit-main[data-enscribe-mode="side"]')) {
      var entry = JSON.parse(sessionStorage.getItem('enscribe:change:' + location.pathname)), shows = el.textContent.includes('is added.');
      var fault = shows && !/Changed here/.test(status.textContent) ? 'a change shown without its words: "' + status.textContent + '"' : entry && entry.html && !shows ? 'the published page seen in place of the changed one' : null;
      if (fault && window.fault !== fault) { window.fault = fault; fetch('/fault?' + encodeURIComponent(location.pathname + ': ' + fault)); } } } catch (err) {} requestAnimationFrame(look); })();</script>`;
  let slow = 0;   // how long the editor's files take
  const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
  const server = createServer(async (q, s) => {
    const url = new URL(q.url, 'http://x'); let p = decodeURIComponent(url.pathname);
    if (p === '/fault') faults.push(decodeURIComponent(url.search.slice(1)));
    if (p.endsWith('/')) p += 'index.html';
    const f = join(out, p); if (!existsSync(f)) { s.writeHead(404); s.end(); return; }
    if (slow && extname(f) !== '.html') await wait(slow);
    s.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain', 'cache-control': 'no-store' });
    if (extname(f) !== '.html') { s.end(readFileSync(f)); return; }
    const html = readFileSync(f, 'utf8').replace('<head>', () => `<head>${WATCH}`);
    const half = html.indexOf('</p>', html.indexOf('<div class="content">')) + 4;
    s.write(html.slice(0, half)); await wait(60); s.end(html.slice(half));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await openBrowser(driver, /-core$/.test(driver.name) ? findChromium() : undefined);
  const until = async (p, fn, what, arg) => { for (let i = 0; i < 120; i++) { if (await p.eval(fn, arg).catch(() => false)) return; await wait(50); } assert.fail(`${what}: it did not come about in 6 s`); };
  const press = (p, mode) => p.click(`button[data-enscribe-mode="${mode}"]`);
  const goes = async (p, to, act) => { await act(); await until(p, (h) => location.pathname === h && document.readyState === 'complete', `at ${to}`, to); await wait(80); };
  const link = (p, href) => goes(p, href, () => p.eval((h) => { const a = document.createElement('a'); a.href = h; document.body.append(a); a.click(); }, href));
  const back = (p, to) => goes(p, to, () => p.eval(() => { setTimeout(() => history.back(), 0); }));
  /** What the page is and says: its status, the sentence behind it, whether `word` is in the text, the state, the engine. */
  const look = (p, word = '…') => p.eval((w) => ({
    status: document.querySelector('[data-edit-status]').textContent, why: document.querySelector('[data-edit-why]').textContent,
    has: document.querySelector('.content main, .content article').textContent.includes(w), mode: document.querySelector('.enscribe-edit-main')?.getAttribute('data-enscribe-mode') ?? 'view', engine: typeof window.enscribe !== 'undefined',
  }), word);
  /** The page's text as HTML, wherever it stands: without its scripts and what they and the editor add to it. */
  const shown = (p) => p.eval(() => { const c = (document.querySelector('[data-edit-pane="preview"]') ?? document.querySelector('.content')).cloneNode(true); c.querySelectorAll('script').forEach((s) => s.remove()); return c.innerHTML.replace(/ (aria-expanded|aria-current|class="enscribe-toc-active")(="[^"]*")?/g, '').trim(); });
  const kept = (p) => p.eval(() => Object.keys(sessionStorage).filter((k) => k.startsWith('enscribe:change:')).length);
  /** Open the editor, add a word to the source, and wait until the page says where the change is. */
  const change = async (p, word, mode = 'side') => {
    await press(p, mode); await until(p, () => document.querySelector('.cm-content') && document.querySelector('[data-edit-status]').textContent !== 'Opening…', 'the editor opens');
    await p.eval((w) => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; v.dispatch({ changes: { from: v.state.doc.length, insert: `\n\n${w} is added.\n` } }); }, word);
    if (mode === 'side') await until(p, (w) => document.querySelector('[data-edit-pane="preview"]').textContent.includes(w), 'the page follows', word);
  };
  const HERE = SAVE_STATUS.here; const is = (seen, want, what) => assert.deepEqual(Object.fromEntries(Object.keys(want).map((k) => [k, seen[k]])), want, what);
  try {
    let p = await browser.page(false); await p.setViewport({ width: 1300, height: 900 });
    const said = []; p.onConsole((type, text) => { if (type === 'error' && !/Failed to load resource/.test(text)) said.push(text); });

    // A link to another page, and a link back.
    await p.goto(`${base}/two/`); await change(p, 'ALPHA');
    is(await look(p, 'ALPHA'), { status: HERE.text, why: HERE.title, has: true }, 'a change, and the page says where it is');
    await press(p, 'view'); const left = await shown(p); await link(p, '/plain/');
    is(await look(p, 'ALPHA'), { status: '', why: '', has: false, engine: false }, 'another page has nothing of it, and says nothing');
    await link(p, '/two/');
    is(await look(p, 'ALPHA'), { status: HERE.text, why: HERE.title, has: true, mode: 'view', engine: false }, 'back by a link: the page is as the reader left it and says so, before the engine has run');
    assert.equal(await shown(p), left, 'it is the page the engine drew, and nothing else');
    await back(p, '/plain/'); await back(p, '/two/');
    is(await look(p, 'ALPHA'), { status: HERE.text, has: true }, 'and so on the way back');

    // The editor opens with the change in it. Undone by hand, it is gone.
    await press(p, 'side'); await until(p, () => document.querySelector('.cm-content')?.textContent.includes('ALPHA'), 'the editor has the changed source');
    is(await look(p, 'ALPHA'), { status: HERE.text, has: true, mode: 'side' }, 'and the page is still the changed one');
    await p.eval(() => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; const at = v.state.doc.toString().indexOf('\n\nALPHA'); v.dispatch({ changes: { from: at, to: v.state.doc.length } }); });
    await until(p, () => !document.querySelector('[data-edit-pane="preview"]').textContent.includes('ALPHA'), 'the change is undone');
    is(await look(p, 'ALPHA'), { status: '', why: '' }, 'a change undone is no change'); await press(p, 'view'); await link(p, '/plain/');
    assert.equal(await kept(p), 0, 'and nothing of it is kept');

    // Chapters: each keeps its own, and no other shows it.
    await link(p, '/bk/first.html'); await change(p, 'BETA'); await press(p, 'view');
    await link(p, '/bk/second.html'); is(await look(p, 'BETA'), { status: '', has: false }, 'the next chapter is as it was published');
    await change(p, 'GAMMA'); await press(p, 'view'); await link(p, '/bk/first.html');
    is(await look(p, 'BETA'), { status: HERE.text, has: true }, 'a chapter has its own change'); is(await look(p, 'GAMMA'), { has: false }, 'and not the other\'s');
    await link(p, '/bk/second.html'); is(await look(p, 'GAMMA'), { status: HERE.text, has: true }, 'and so the other');
    assert.ok(await p.eval(() => document.querySelector('nav.enscribe-onthispage').getBoundingClientRect().height > 0 && document.querySelector('nav.enscribe-chapter-rail .enscribe-toc-active, nav.enscribe-chapter-rail [aria-current]') != null), 'with its lists beside it');

    // A page's own scripts run in what is put back: a reference has its preview, on a page that was never opened in the editor here.
    await link(p, '/'); await until(p, () => !!document.querySelector('.content a.ref[href="#tab:d"]')?._tippy, 'a reference in the published page has its preview'); await change(p, 'DELTA'); await press(p, 'view'); await link(p, '/plain/'); await link(p, '/');
    await until(p, () => !!document.querySelector('.content a.ref[href="#tab:d"]')?._tippy, 'a reference in the kept page has its preview'); is(await look(p, 'DELTA'), { status: HERE.text, has: true, engine: false }, 'the kept page');

    // Left in Edit with a change that was not drawn; on another page the reader turns to View. Back, it is drawn.
    await link(p, '/two/'); await change(p, 'EPSILON', 'edit'); await link(p, '/plain/'); await until(p, () => !!document.querySelector('.cm-content'), 'still editing'); await press(p, 'view');
    await link(p, '/two/'); await until(p, () => document.querySelector('.content').textContent.includes('EPSILON is added'), 'a change that was not drawn is drawn');
    is(await look(p, 'EPSILON'), { status: HERE.text, has: true, mode: 'view' }, 'and the page says so');

    // Come back to in Side by side, the changed page stands there and says so while the editor is on its way.
    await press(p, 'side'); await link(p, '/plain/'); slow = 300; await link(p, '/two/');
    assert.equal((await look(p)).status, `${HERE.text} · ${SAVE_STATUS.opening.text}`, 'both are said'); slow = 0;
    await until(p, () => document.querySelector('.cm-content')?.textContent.includes('EPSILON'), 'the editor has the change'); is(await look(p, 'EPSILON'), { status: HERE.text, has: true, mode: 'side' }, 'and then the page says where the change is');

    // Another site at the same host has nothing of it.
    await link(p, '/other-site/two/'); is(await look(p, 'EPSILON'), { status: '', has: false }, 'another site at the same host shows its own page');

    // Loading again brings the published page back, for good.
    await link(p, '/two/'); await p.reload(); await until(p, () => !!document.querySelector('.cm-content'), 'the editor opens again');
    is(await look(p, 'EPSILON'), { status: '', has: false, mode: 'side' }, 'loaded again, the page is the published one'); assert.ok(!(await p.eval(() => document.querySelector('.cm-content').textContent)).includes('EPSILON'), 'and so is its source'); await press(p, 'view'); await link(p, '/plain/'); await link(p, '/two/'); is(await look(p, 'EPSILON'), { status: '', has: false }, 'from then on');
    await link(p, '/bk/first.html'); is(await look(p, 'BETA'), { status: HERE.text, has: true }, 'the changes of other pages are still there');

    // Published anew: the page that the change was made on is gone.
    write(src, { 'bk/b.emd': FILES['bk/b.emd'].replace('Text of b.', 'Text of b, revised.') }); publish(); write(src, { 'bk/b.emd': FILES['bk/b.emd'] });
    await link(p, '/bk/second.html'); is(await look(p, 'GAMMA'), { status: SAVE_STATUS.gone.text, why: SAVE_STATUS.gone.title, has: false }, 'a page published anew wins, and says that the change is gone'); is(await look(p, 'revised'), { has: true }, 'it is the new one');
    await link(p, '/plain/'); await link(p, '/bk/second.html'); is(await look(p, 'GAMMA'), { status: '', has: false }, 'it says so once');
    await link(p, '/bk/first.html'); is(await look(p, 'BETA'), { status: HERE.text, has: true }, 'a page that came out the same keeps its change');

    // A browser that keeps nothing for this site, and one that has no room: the page says so from the first change on.
    for (const refuse of ['always', 'when it is long']) {
      p = await browser.page(false); await p.setViewport({ width: 1300, height: 900 }); await p.goto(`${base}/two/`);
      await p.eval((how) => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k.startsWith('enscribe:change:') && (how === 'always' || v.length > 900)) throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; }, refuse);
      await change(p, 'ZETA'); await wait(100);
      const now = await look(p, 'ZETA');
      if (refuse === 'always') is(now, { status: SAVE_STATUS.untilYouLeave.text, why: SAVE_STATUS.untilYouLeave.title, has: true }, 'the status does not promise what the browser refused');
      else is(now, { status: HERE.text, has: true }, 'with room for the source alone, that is kept');
      await press(p, 'view'); await link(p, '/plain/'); await link(p, '/two/');
      if (refuse === 'always') is(await look(p, 'ZETA'), { status: '', has: false }, 'and the published page is back');
      else { await until(p, () => document.querySelector('.content').textContent.includes('ZETA is added'), 'the page is drawn from its source'); is(await look(p, 'ZETA'), { status: HERE.text, has: true }, 'and says so'); }
    }

    // The sentence behind the status, with a finger and with the keyboard.
    p = await browser.page(false, { phone: true }); await p.goto(`${base}/two/`); await change(p, 'ETA', 'edit');
    const note = () => p.eval(() => { const d = document.querySelector('.enscribe-edit-why'); const b = d.querySelector('p').getBoundingClientRect(); return { open: d.open, read: d.open && b.width > 100 && b.left >= 0 && b.right <= document.documentElement.clientWidth }; });
    assert.deepEqual(await note(), { open: false, read: false }); await p.click('.enscribe-edit-why summary'); assert.deepEqual(await note(), { open: true, read: true }, 'a touch shows the sentence, whole, on a phone');
    await p.focus('.enscribe-edit-why summary'); await p.press('Escape'); assert.equal((await note()).open, false, 'Escape closes it'); await p.focus('.enscribe-edit-why summary'); await p.press('Enter'); assert.deepEqual(await note(), { open: true, read: true }, 'a key shows it'); await p.click('.enscribe-site-brand span, .content p'); assert.equal((await note()).open, false, 'a press elsewhere closes it');
    assert.deepEqual([faults, said], [[], []], 'at no moment was a changed page without its words, or the published one in its place; and no page reported an error');
    console.log('PASS: change-stays — #469 in a real browser: over links, Back, chapters, a page published anew, two sites, a browser that keeps nothing; a changed page always says so, and its sentence can be read by touch and by key (Tier 2)');
  } finally {
    await browser.close();
    server.close();
  }
}
