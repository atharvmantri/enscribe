// #815: in the editor, the source is coloured by the parts the parse finds (notes/specs/delivery-modes.md, "One control";
// source-constructs.md). The engine's suite holds the parts to the file on every stored document
// (packages/enscribe/test/source-constructs.test.js). What only a real browser can say is checked here, on a one-file page
// with the real editor, in light and in dark: the editor draws each part the engine gives, by its construct's class, and
// nothing else; the theme gives them their look (brackets darker than the text in light, brighter in dark; signs,
// names and settings one colour, a name bold and settings italic; a tag's words in the text's colour; a grey behind
// each tag, and none behind code);
// between pauses the parts move with the text, and a tag left open leaves what follows it as it was; the help that
// closes a tag keeps out of code and mathematics by the parts of the last pause.
//
// Tier 2 (opportunistic, the delivery-browser.mjs pattern).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { readSourceConstructs } from '@enscribejs/enscribe';
import { buildSingleFile } from '../src/build-live.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

// One sample, also the pictures' (reply 32): a heading in its sign, a figure with an id and two settings, mathematics bare
// and as a sign, emphasis, a code span, a tag inside a tag, a table with a format word and rows, a link with an address,
// a comment, a tag the vocabulary does not know, and a tag left open.
export const SAMPLE = `<# A heading in its sign #>

<fig #fig:cup src=cup.png width=50% | A cup of tea.>

Mathematics bare, $x^2$, and as a sign, <$ x^2 $>; *emphasis*, and a \`code span\`.

<aside | A tag holding <b | another tag>.>

<table csv |
A,B
1,2
>

<a https://example.org | A link, with its address.>

<!-- A comment. -->

A <bogus | tag no one knows>.

A tag left <b | open, and what follows it is read as the page reads it.

The last line.
`;

/** For each character of the source, the parts that hold it, as the engine gives them (in `options`' strict mode). */
function engineKinds(text, options = {}) {
  const kinds = Array.from(text, () => new Set());
  for (const { kind, from, to } of readSourceConstructs(text, options)) for (let i = from; i < to; i++) kinds[i].add(kind);
  return kinds.map((set) => [...set].sort().join(' '));
}

/** In the page: for each character of the editor's text, the parts its element says hold it; and the looks. */
function drawn() {
  const content = document.querySelector('.cm-content');
  const lines = [...content.querySelectorAll('.cm-line')];
  const chars = [];
  for (const [n, line] of lines.entries()) {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode());) {
      const kinds = new Set();
      for (let el = node.parentElement; el && el !== line; el = el.parentElement) {
        for (const c of el.classList) if (c.startsWith('enscribe-source-')) kinds.add(c.slice('enscribe-source-'.length));
      }
      for (const ch of node.data) chars.push({ ch, kinds: [...kinds].sort().join(' ') });
    }
    if (n < lines.length - 1) chars.push({ ch: '\n', kinds: null });
  }
  const colour = (kind) => [...new Set([...content.querySelectorAll(`.enscribe-source-${kind}`)].map((el) => getComputedStyle(el).color))];
  const backgroundOf = (kind) => [...new Set([...content.querySelectorAll(`.enscribe-source-${kind}`)].map((el) => getComputedStyle(el).backgroundColor))];
  return {
    text: chars.map((c) => c.ch).join(''),
    kinds: chars.map((c) => c.kinds),
    text_colour: getComputedStyle(content).color,
    bracket: colour('bracket'),
    signs: [...new Set(['sign', 'tag-name', 'id', 'setting-name', 'setting-value', 'format-word', 'bar', 'md-mark'].flatMap(colour))],
    words: colour('tag-words'),
    codeBackground: [...backgroundOf('md-code'), ...backgroundOf('tag-code')],
    greys: [...document.querySelectorAll('.enscribe-source-tag-back')].map((el) => getComputedStyle(el).backgroundColor),
    nameWeights: [...new Set([...content.querySelectorAll('.enscribe-source-tag-name')].map((el) => getComputedStyle(el).fontWeight))],
    settingStyles: [...new Set([...content.querySelectorAll('.enscribe-source-setting-name, .enscribe-source-setting-value')].map((el) => getComputedStyle(el).fontStyle))],
  };
}

const luminance = (rgb) => {
  const [r, g, b] = (rgb.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map((v) => Number(v) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export async function run_tests() {
  // Skipped as heading-below-bar is: with no driver, or with a driver that needs a browser and none is there.
  const driver = await detectDriver();
  const chromium = findChromium();
  if (!driver || (/-core$/.test(driver.name) && !chromium)) {
    console.log('SKIP: the colours of the source in the editor — no headless browser driver importable, or no browser for it.');
    console.log('      Human check: open a page in the editor; tags, Markdown\'s marks and words are coloured by the theme.');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-colours-'));
  let browser = null;
  try {
    const master = join(dir, 'sample.emd'); const file = join(dir, 'sample.html');
    writeFileSync(master, SAMPLE, 'utf8');
    writeFileSync(file, buildSingleFile({ master, delivery: 'inlined', warn: () => {} }).html, 'utf8');
    browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
    const p = await browser.page(true);
    await p.setViewport({ width: 1400, height: 1600 });
    const wait = (ms) => p.eval((t) => new Promise((r) => setTimeout(r, t)), ms);
    for (const scheme of ['light', 'dark']) {
      await p.emulateColorScheme(scheme);
      await p.goto(pathToFileURL(file).href);
      await p.waitFor('article', 8000);
      await p.click('button[data-enscribe-mode="edit"]'); await p.waitFor('.cm-content', 8000);
      await wait(400);
      const seen = await p.eval(drawn);
      assert.equal(seen.text, SAMPLE, `${scheme}: the editor holds the sample`);
      const want = engineKinds(SAMPLE);
      const differ = seen.kinds.map((k, i) => (k === null || k === want[i] ? null : `${i} ${JSON.stringify(SAMPLE[i])}: drawn "${k}", given "${want[i]}"`)).filter(Boolean);
      assert.deepEqual(differ.slice(0, 8), [], `${scheme}: each character is drawn with the parts the engine gives, and no others (${differ.length} differ)`);
      const text = luminance(seen.text_colour);
      assert.equal(seen.bracket.length, 1, `${scheme}: the brackets have one colour`);
      assert.ok(scheme === 'light' ? luminance(seen.bracket[0]) < text : luminance(seen.bracket[0]) > text, `${scheme}: the brackets are ${scheme === 'light' ? 'darker' : 'brighter'} than the text`);
      assert.equal(seen.signs.length, 1, `${scheme}: signs, names, settings, the bar and Markdown's marks are one colour: ${seen.signs}`);
      assert.deepEqual(seen.words, [seen.text_colour], `${scheme}: a tag's words are in the text's colour`);
      assert.ok(seen.greys.length > 0 && new Set(seen.greys).size === 1, `${scheme}: one grey behind the tags: ${[...new Set(seen.greys)]}`);
      assert.ok(seen.codeBackground.every((c) => /rgba\(0, 0, 0, 0\)|transparent/.test(c)), `${scheme}: no background behind code: ${seen.codeBackground}`);
      assert.deepEqual([seen.nameWeights, seen.settingStyles], [['700'], ['italic']], `${scheme}: a tag's name bold, its settings italic (theme E)`);
    }

    // Between pauses, in light: what is drawn moves with the text; a new tag is drawn after the pause; a tag left open
    // leaves what follows it drawn as it was.
    await p.emulateColorScheme('light');
    await p.goto(pathToFileURL(file).href);
    await p.waitFor('article', 8000);
    await p.click('button[data-enscribe-mode="edit"]'); await p.waitFor('.cm-content', 8000);
    await wait(400);
    const lastLine = () => p.eval(() => { const lines = [...document.querySelectorAll('.cm-line')]; const line = lines.find((l) => l.textContent === 'The last line.'); return line ? line.innerHTML : null; });
    const before = await lastLine();
    await p.eval(() => { const lines = [...document.querySelectorAll('.cm-line')]; const at = lines.find((l) => l.textContent.startsWith('<# A heading')); const range = document.createRange(); range.setStart(at.firstChild ?? at, 0); range.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range); });
    await p.type('.cm-content', 'Typed <i | new> ');
    const moved = await p.eval(drawn);
    assert.ok(moved.text.startsWith('Typed <i | new> <# A heading'), 'the text typed is in');
    assert.ok(moved.kinds[moved.text.indexOf('<# A heading')].includes('sign'), 'before the pause, the heading\'s sign is drawn where it moved to');
    assert.ok(!moved.kinds[moved.text.indexOf('<i')].includes('bracket'), 'before the pause, the tag just typed is not drawn yet');
    await wait(500);
    const after = await p.eval(drawn);
    assert.ok(after.kinds[after.text.indexOf('<i')].includes('bracket'), 'after the pause, it is');
    assert.equal(await lastLine(), before, 'a tag left open further up leaves the last line drawn as it was');

    // The help that closes a tag (#376) asks the parts of the last pause whether the `<` stands in code or mathematics.
    // What was typed since the pause is not read yet, and a backtick with no closer is not code to the parser.
    const typeAt = async (find, offset, text) => {
      await p.eval(([f, o]) => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; v.focus(); v.dispatch({ selection: { anchor: f === null ? v.state.doc.length : v.state.doc.toString().indexOf(f) + o } }); }, [find, offset]);
      await p.type('.cm-content', text);
      const line = await p.eval(() => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; return v.state.doc.lineAt(v.state.selection.main.head).text; });
      await wait(500);
      return line;
    };
    assert.equal(await typeAt(null, 0, '\nNow <b>'), 'Now <b></b>', 'a tag typed in the text is closed');
    // Each place is followed by a space: the help never closes a tag in the middle of a word, so the space leaves only
    // the code or the mathematics to keep it out.
    assert.ok((await typeAt('code span', 4, '<b>')).includes('`code<b> span`'), 'in a code span the last pause read, it is not');
    assert.ok((await typeAt('x^2 $>', 3, '<b>')).includes('<$ x^2<b> $>'), 'in mathematics the last pause read, it is not');
    assert.equal(await typeAt('A,B', 3, '<b>'), 'A,B<b>', 'in a table\'s data rows the last pause read, it is not');
    assert.equal(await typeAt(null, 0, '\nNow <$>'), 'Now <$>', 'a sign is not closed as a tag is');
    // Only where its `<` starts a word: after a backtick (a tag written about in code, its closer not typed yet) or a
    // bracket it does not close; after another tag's `>` it does.
    assert.equal(await typeAt(null, 0, '\nNow `<b>'), 'Now `<b>', 'after a backtick, the help does not close the tag');
    assert.ok(!(await typeAt(null, 0, '\nNow (<b>')).includes('</b>'), 'nor after a bracket (CodeMirror closes the bracket itself)');
    assert.equal(await typeAt(null, 0, '\nNow <i><b>'), 'Now <i><b></b></i>', 'after another tag\'s >, it does');

    // The colours have a pause of their own: a switch to Side by side within it draws the page and leaves them to come.
    await p.eval(() => { const c = document.querySelector('.cm-content'); const v = c.cmView?.view ?? c.cmTile?.view; v.dispatch({ changes: { from: 0, insert: '<i | switched> ' } }); });
    await p.click('button[data-enscribe-mode="side"]');
    await wait(700);
    assert.ok((await p.eval(drawn)).kinds[0].split(' ').includes('bracket'), 'a switch of mode within the pause does not cancel the colours');

    console.log('PASS: editor-colours — #815: in the real editor, light and dark: each character drawn with the parts the parse gives; the theme\'s looks; the parts move with the text between pauses, also across a switch of mode; the help that closes a tag closes one only where its < starts a word, and keeps out of code, mathematics and data the last pause read (Tier 2)');

    // A chapter is read in the strict mode of its book's main file (as assembly reads it), and so are its colours: in a
    // book whose main file turns Markdown off, a chapter's `*x*` is words on the page and in the editor. Its file's lines
    // end in CR LF, as the page has them from the file: the editor holds them with its own line endings, and the parts
    // are places in that text from the moment it opens. (A one-file page cannot show this: a browser reads a page's own
    // text with LF line endings.)
    const site = join(dir, 'site'); const out = join(dir, 'out');
    const FILES = {
      'index.emd': '<meta type=website>\n<title | Site>\n</meta>\n\n<config editable />\n\n<nav>\n<item src="bk" +homepage | Book>\n</nav>\n',
      'bk/index.emd': '<meta type=book slug=bk>\n<title | Book>\n</meta>\n\n<config strict-mode=sigil />\n\n<chapter src=a.emd />\n',
      'bk/a.emd': '<meta title="First" />\r\n\r\nSome *x* and <i | y> here.\r\n\r\n<aside | A tag on line 5.>\r\n',
    };
    for (const [name, text] of Object.entries(FILES)) { mkdirSync(dirname(join(site, name)), { recursive: true }); writeFileSync(join(site, name), text); }
    const built = spawnSync(process.execPath, [join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js'), 'build', join(site, 'index.emd'), '-o', out], { encoding: 'utf8' });
    assert.equal(built.status, 0, built.stderr);
    const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json' };
    const server = createServer((q, r) => {
      let at = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (at.endsWith('/')) at += 'index.html';
      const f = join(out, at); if (!existsSync(f)) { r.writeHead(404); r.end(); return; }
      r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'text/plain' }); r.end(readFileSync(f));
    });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const w = await browser.page(false);   // with the network: the site is served from this machine
      await w.setViewport({ width: 1400, height: 1000 });
      await w.goto(`http://127.0.0.1:${server.address().port}/first.html`);
      await w.waitFor('.content', 8000);
      assert.ok((await w.eval(() => document.querySelector('.content').textContent)).includes('Some *x* and'), 'the page shows the chapter\'s *x* as typed');
      await w.click('button[data-enscribe-mode="edit"]'); await w.waitFor('.cm-content', 8000);
      await wait(400);
      const seen = await w.eval(drawn);
      assert.equal(seen.text, FILES['bk/a.emd'].replace(/\r\n/g, '\n'), 'the editor holds the chapter\'s lines with its own line endings');
      const star = seen.text.indexOf('*x*');
      assert.equal(seen.kinds[star], '', 'and the editor draws no mark on *x*');
      const want = engineKinds(seen.text, { strictMode: 'sigil' });
      const differ = seen.kinds.map((k, i) => (k === null || k === want[i] ? null : `${i} ${JSON.stringify(seen.text[i])}: drawn "${k}", given "${want[i]}"`)).filter(Boolean);
      assert.deepEqual(differ.slice(0, 8), [], `each character of the chapter drawn with its own parts, on every line (${differ.length} differ)`);
    } finally { server.close(); }
    console.log('PASS: editor-colours — a book\'s chapter, its file in CR LF, is coloured in the strict mode of the book\'s main file, each part in its place (Tier 2)');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
