// #829 — the front door: the docs site's home page and the README say the same words, written once; the logo;
// and the three stylesheet rules the front door needs, which hold for any page.
//
// Tier 1 (always):
//   1. The README's words (notes/specs/documentation.md, "The README's words"): readmeWords() over a home page
//      written here gives the exact Markdown — headings one level down, notes as footnotes in order, a page's
//      link as a reference link with one definition for each page of the site, an address as written, the
//      decorative picture left out, characters as typed. A form it does not know, a picture with words, a link
//      with no words or one naming no page make it fail, naming what it met.
//   2. The site's address is the one the docs build is given: the root `build:site` script's --site-url.
//   3. pageAddresses() gives each page the path the static build writes it at (one rule, the build's).
//   4. The committed README: its marked lines say where to edit, and what stands between them is what the home
//      page makes.
//   4a. The page "What Works Today": every row works or is planned, a planned row links its issue; its table has no number.
//   5. A website's <meta> classes go on the top bar's brand: buildWebsiteTopBar, every page of the static build,
//      and the live site (jsdom). One way to say "this is a one-colour mark" (render-quality RQ-FRM-S8).
//
// Tier 2 (opportunistic, a real browser — the delivery-browser pattern; skips with a notice when no driver):
//   6. RQ-DOC-S8: a head that shows nothing draws no line and takes no room; a head that shows a title or an
//      author keeps its line.
//   7. RQ-DOC-S9: a title hidden from the eye takes no room, and the page's outline and accessibility tree
//      still hold it.
//   8. RQ-FRM-S8: a picture marked `logo` is drawn light on a dark page, under the site's switch and under the
//      reader's setting when the switch says nothing; light when the switch says light; an unmarked picture is
//      never turned; the site's icon, marked on its <meta>, the same.

import assert from 'node:assert/strict';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { JSDOM, VirtualConsole } from 'jsdom';
import { run } from '../src/cli.js';
import { buildStaticWebsite } from '../src/static-website.js';
import * as staticWebsite from '../src/static-website.js';
import { buildWebsiteTopBar } from '@enscribejs/enscribe';
import { mountLiveWebsite } from '../../enscribe/src/interpreter/browser.js';
import { findChromium, detectDriver, openBrowser } from './delivery-browser.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..', '..');
const WEBSITE_MINI = join(__dirname, 'fixtures', 'website-mini');
const DEFAULT_CSS = readFileSync(join(ROOT, 'packages', 'enscribe', 'src', 'interpreter', 'assets', 'default.css'), 'utf8');

function invoke(argv) {
  const chunks = { out: [], err: [] };
  const code = run(argv, { stdout: { write: (s) => chunks.out.push(s) }, stderr: { write: (s) => chunks.err.push(s) } });
  return { code, out: chunks.out.join(''), err: chunks.err.join('') };
}

// A home page written for this test: every form the README carries, once.
const HOME = `<meta type=article slug=home>
  <title .visually-hidden | Enscribe>
</meta>

<fig -numbered .logo src="wordmark.svg" alt="" />

Words with *emphasis*, **strong** and \`code\`—a dash—and isn't.

* One
* Two<note | A note with <a what-works | a page link>.>

# A heading

A paragraph that links to <a https://example.org/x | an address>, to <a try-it | a page>, and has a note.<note | Second note.>

## Below it

Last <a home | home>.
`;
const PAGES = [
  { slug: 'home', title: 'Home', path: '' },
  { slug: 'try-it', title: 'Try It!', path: 'try-it' },
  { slug: 'what-works', title: 'What Works Today', path: 'what-works' },
  { slug: 'deep', title: 'Deep', path: 'group/deep' },
];
const SITE = 'https://example.org/site/';

const EXPECTED = `Words with *emphasis*, **strong** and \`code\`—a dash—and isn't.

* One
* Two[^1]

## A heading

A paragraph that links to [an address](https://example.org/x), to [a page][try-it], and has a note.[^2]

### Below it

Last [home][home].

[^1]: A note with [a page link][what-works].

[^2]: Second note.

<!-- The site's pages, for links in the words above and in the rest of this file: write [words][page name]. Their addresses are made from the address the docs build is given (--site-url, in the root package.json's build:site script). -->

[home]: https://example.org/site/

[try-it]: https://example.org/site/try-it/

[what-works]: https://example.org/site/what-works/

[deep]: https://example.org/site/group/deep/
`;

const throwsNaming = (fn, re, what) => assert.throws(fn, (e) => re.test(e.message), what);

// jsdom harness for the live site (as website-xref.test.js): serve `files` by their last path segment.
function installDom(files) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => { if (!/Not implemented/.test(err && err.message)) throw err; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url: 'https://example.com/site/', virtualConsole: vc });
  const orig = { window: global.window, document: global.document, location: global.location, history: global.history, fetch: global.fetch };
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  global.fetch = async (u) => {
    const segs = String(u).split('?')[0].split('/').filter(Boolean);
    let name = segs[segs.length - 1];
    if (name === 'index.emd' && segs.length >= 2) name = segs[segs.length - 2];
    return Object.prototype.hasOwnProperty.call(files, name)
      ? { ok: true, status: 200, statusText: 'OK', text: async () => files[name] }
      : { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  return () => {
    global.window = orig.window;
    global.document = orig.document;
    Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
    Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
    global.fetch = orig.fetch;
  };
}

export async function run_tests() {
  // Imported here, not above: a name that is missing fails this test, not the whole suite's loading.
  const { pageAddresses } = staticWebsite;
  const { readmeWords, readmeRegion, spliceReadme, siteUrlOfBuild, checkReferenceLabels, README_BEGIN, README_END } = await import('../../../docs-gen/readme-words.mjs');
  assert.equal(typeof pageAddresses, 'function', 'static-website.js gives each page\'s address (pageAddresses)');

  // ── 1. The README's words ──────────────────────────────────────────────────────────────────────
  {
    assert.equal(readmeWords({ homeSource: HOME, pages: PAGES, siteUrl: SITE }), EXPECTED);
    console.log('PASS: front-door — the README\'s words: headings one down, notes as footnotes, page links as reference links, the decoration left out');

    const page = (body) => `<meta type=article slug=home>\n  <title | Home>\n</meta>\n\n${body}\n`;
    const words = (body) => readmeWords({ homeSource: page(body), pages: PAGES, siteUrl: SITE });
    throwsNaming(() => words('<theorem | A claim.>'), /<theorem>/, 'a form the README does not carry fails, naming it');
    throwsNaming(() => words('<fig src="p.png" alt="A picture" />'), /picture.*words|description/i, 'a picture with words is not decoration: it fails');
    throwsNaming(() => words('See <a try-it>.'), /no words/i, 'a page link with no words fails');
    throwsNaming(() => words('See <a nowhere | there>.'), /nowhere/, 'a link naming no page of the site fails, naming it');
    // A link to a place on a page (spec-internal-links.md, "A link to a place"): a reference link cannot carry the place,
    // so it is the page's address on the site with the place after it.
    assert.match(words('See <a what-works#ww-pdf | the PDF row>.'), /\[the PDF row\]\(https:\/\/example\.org\/site\/what-works\/#ww-pdf\)/,
      'a link to a place on a page: the page\'s address on the site, the place after it');
    throwsNaming(() => words('See <a nowhere#ww-pdf | there>.'), /nowhere/, 'a link to a place on no page of the site fails, naming the page');
    // An id, a class, a flag or another attribute would be lost: refused, named (the review's finding 6).
    throwsNaming(() => words('See <a https://example.org/x title="T" | there>.'), /title=/, 'a link\'s other attribute is refused, named');
    throwsNaming(() => words('Some <b .loud | strong> words.'), /class \.loud/, 'a class is refused, named');
    throwsNaming(() => words('<section #why | Why>\n\nWords.'), /id #why/, 'a heading\'s id is refused, named');
    throwsNaming(() => words('See <a #why | below>.'), /no address.*#why is its id/, 'a link with no address (its # is its id) is refused');
    console.log('PASS: front-door — the README\'s words fail on what they cannot carry, naming it');

    // A heading written as a tag is a heading (finding 5); an address relative to the home page is made whole against the
    // home page's address on the site, as the one-file copy does (finding 1); a note in a link's words stands after the
    // link, where the site shows it (finding 7).
    const more = words('<section | Why>\n\nSee <a paper.pdf | the paper>, <a href="#why" | below>, <a https://example.org/x | there> and <a try-it | the tour<note | A note.>>.');
    assert.equal(more, '## Why\n\nSee [the paper](https://example.org/site/paper.pdf), [below](https://example.org/site/#why), [there](https://example.org/x) and [the tour][try-it][^1].\n\n[^1]: A note.\n\n'
      + more.slice(more.indexOf('<!--')), 'tag headings, relative addresses made whole, a note after its link');
    console.log('PASS: front-door — a tag heading, an address relative to the home page, a note in a link\'s words');

    // The marked part is written between its lines and nowhere else; with no marked lines, nothing is guessed.
    const readme = `# Logo\n\nBadges.\n\n${README_BEGIN}\n\nold words\n\n${README_END}\n\n## Install\n`;
    const spliced = spliceReadme(readme, 'new words\n');
    assert.equal(spliced, `# Logo\n\nBadges.\n\n${README_BEGIN}\n\nnew words\n\n${README_END}\n\n## Install\n`);
    assert.equal(readmeRegion(spliced), 'new words\n');
    throwsNaming(() => spliceReadme('# A README with no marked lines\n', 'x\n'), /marked lines|BEGIN/, 'no marked lines: it fails');
    console.log('PASS: front-door — the words are written between the marked lines alone');
  }

  // ── 2. The site's address is the docs build's ──────────────────────────────────────────────────
  {
    const pkg = (script) => JSON.stringify({ scripts: { 'build:site': script } });
    assert.equal(siteUrlOfBuild(pkg('x && node enscribe.js build docs-source/index.emd -o site --site-url https://a.example/b/ --one-file try-it')), 'https://a.example/b/');
    assert.equal(siteUrlOfBuild(pkg('node enscribe.js build i.emd --site-url https://a.example/b')), 'https://a.example/b/', 'the folder\'s address ends in /');
    // Read as the command reads it (finding 9): the command takes `--site-url <address>` only, and refuses an address with a query.
    throwsNaming(() => siteUrlOfBuild(pkg('node enscribe.js build i.emd --site-url=https://a.example/b')), /--site-url/, 'a form the command does not read: it fails');
    throwsNaming(() => siteUrlOfBuild(pkg('node enscribe.js build i.emd --site-url https://a.example/b/?x=1')), /--site-url needs/, 'an address the command refuses: it fails');
    throwsNaming(() => siteUrlOfBuild(pkg('node enscribe.js build i.emd -o site')), /--site-url/, 'a build with no address: it fails');
    const real = siteUrlOfBuild(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    assert.match(real, /^https:\/\/.+\/$/, `the docs build names the site's address (${real})`);
    console.log(`PASS: front-door — the site's address is the docs build's --site-url (${real})`);
  }

  // ── 3. Each page's address, by the build's own rule ────────────────────────────────────────────
  {
    const masterSource = readFileSync(join(WEBSITE_MINI, 'index.emd'), 'utf8');
    const listed = pageAddresses({ masterSource, masterDir: WEBSITE_MINI });
    const { pages } = buildStaticWebsite({ masterSource, masterDir: WEBSITE_MINI, defaultCss: '' });
    const built = [...pages.keys()].filter((p) => p.endsWith('index.html') && p !== 'not-found/index.html').sort();
    const said = listed.map((p) => (p.path === '' ? 'index.html' : `${p.path}/index.html`)).sort();
    assert.deepEqual(said, built, 'every page is where the build writes it');
    assert.ok(listed.some((p) => p.path.includes('/')), 'a page in a menu group sits under the group\'s folder');
    assert.equal(listed[0].path, '', 'the home page is the site\'s address itself');
    console.log(`PASS: front-door — pageAddresses gives the build's paths (${said.join(', ')})`);

    // The cases a page's name and place can take (the review's finding 8): a page written in the main file, a page whose
    // file is missing (the build gives it an error page at its address), two pages with one title, a group.
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-front-door-a-'));
    try {
      const edge = '<meta type=website>\n<title | Edge>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n<item | Imprint>\n\nWritten in the main file.\n\n<nav-group title="Group">\n<item src="ghost" | Ghost>\n<item src="a" | Same>\n<item src="b" | Same>\n</nav-group>\n</nav>\n';
      for (const f of ['home', 'a', 'b']) writeFileSync(join(dir, `${f}.emd`), `Words of ${f}.\n`);
      const listed2 = pageAddresses({ masterSource: edge, masterDir: dir });
      const built2 = [...buildStaticWebsite({ masterSource: edge, masterDir: dir, defaultCss: '' }).pages.keys()]
        .filter((p) => p.endsWith('index.html') && p !== 'not-found/index.html').sort();
      const said2 = listed2.map((p) => (p.path === '' ? 'index.html' : `${p.path}/index.html`)).sort();
      assert.deepEqual(said2, built2, 'every page, written in the main file, missing or named twice, is where the build writes it');
      assert.equal(new Set(listed2.map((p) => p.slug)).size, listed2.length, 'two pages with one title have two names');
      console.log(`PASS: front-door — pageAddresses on the hard cases (${said2.join(', ')})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── 4. The committed README ────────────────────────────────────────────────────────────────────
  {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8');
    assert.ok(readme.includes(README_BEGIN) && readme.includes(README_END), 'the README has its marked lines');
    assert.match(README_BEGIN, /docs-source\/home\/index\.emd/, 'the opening line names the file the words are made from');
    assert.match(README_BEGIN, /npm run docs:gen/, 'and the command that makes them');
    const docs = join(ROOT, 'docs-source');
    const made = readmeWords({
      homeSource: readFileSync(join(docs, 'home', 'index.emd'), 'utf8'),
      pages: pageAddresses({ masterSource: readFileSync(join(docs, 'index.emd'), 'utf8'), masterDir: docs }),
      siteUrl: siteUrlOfBuild(readFileSync(join(ROOT, 'package.json'), 'utf8')),
    });
    assert.equal(readmeRegion(readme), made, 'between the marked lines stands what the home page makes');
    checkReferenceLabels(readme);   // every [words][page] the README uses names a page
    // The command package's README links to the site by hand (it is not generated): it links to the address the docs
    // build is given, so a change of address cannot leave it behind unseen.
    const cliReadme = readFileSync(join(ROOT, 'packages', 'cli', 'README.md'), 'utf8');
    const site = siteUrlOfBuild(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    // A link whose path is a page's path is a link to that page: it must be the page's address at the build's address.
    const sitePages = pageAddresses({ masterSource: readFileSync(join(docs, 'index.emd'), 'utf8'), masterDir: docs }).filter((p) => p.path !== '');
    const siteLinks = [...cliReadme.matchAll(/\]\((https?:\/\/[^)\s]+)\)/g)].map((m) => m[1])
      .map((u) => ({ u, page: sitePages.find((p) => new URL(u).pathname.endsWith(`/${p.path}/`)) })).filter((l) => l.page);
    assert.ok(siteLinks.length > 0, 'the command package\'s README links to pages of the site');
    for (const { u, page } of siteLinks) assert.equal(u, `${site}${page.path}/`, `the command package's README links to "${page.title}" at the build's address`);
    throwsNaming(() => checkReferenceLabels(`${readme}\nSee [the guide][no-such-page].\n`), /no-such-page/, 'a hand-written link to no page: it fails, naming it');
    const outside = readme.replace(readmeRegion(readme), '');
    assert.ok(!outside.includes(siteUrlOfBuild(readFileSync(join(ROOT, 'package.json'), 'utf8'))),
      'the site\'s address is not written by hand outside the marked part: the hand-written parts link through its definitions');
    console.log('PASS: front-door — the committed README holds the home page\'s words, and says where to edit them');
  }

  // ── 4a. The page "What Works Today" (notes/specs/documentation.md, its row) ────────────────────
  // Every row says that it works or that it is planned, and a planned row links the issue that plans it. Its table
  // carries no number: a "Table 1." with nothing after it reads as a mistake (reply 19).
  {
    const page = join(ROOT, 'docs-source', 'what-works', 'index.emd');
    const lines = readFileSync(page, 'utf8').split('\n');
    const first = lines.findIndex((l) => l.startsWith('|'));
    const table = lines.slice(first, lines.findIndex((l, i) => i > first && !l.startsWith('|')));   // the table: its lines, together
    const rows = table.slice(1).filter((l) => !/^\|[\s:|-]*$/.test(l));   // past the header, without the delimiter row (`|---|`, `|:--|`)
    assert.ok(first >= 0 && rows.length > 0, 'the page has its table');
    for (const row of rows) {
      const [, what, today] = row.split(/(?<!\\)\|/).map((c) => c.trim());
      const planned = /\bplanned\b/i.test(today);
      assert.ok(/\bworks?\b/i.test(today) || planned, `"${what}": says that it works or that it is planned (${today})`);
      if (planned) assert.match(today, /issues\/\d+/, `"${what}": planned, so it links the issue that plans it`);
    }
    const r = invoke(['render', page]);
    assert.equal(r.code, 0, r.err);
    const body = r.out.slice(r.out.indexOf('<article-body'), r.out.indexOf('</article-body>'));   // the stylesheet inlined above names <table-label> too
    assert.ok(body.includes('<table'), 'the body holds the table');
    assert.ok(!body.includes('<table-label'), 'its table carries no number');
    console.log(`PASS: front-door — What Works Today: ${rows.length} rows, each working or planned with its issue; the table has no number`);
  }

  // ── 5. A website's <meta> classes go on the top bar's brand ────────────────────────────────────
  {
    const bar = (classes) => buildWebsiteTopBar({ title: 'Site', icon: 'm.svg', firstSlug: 'home', classes }, [], '');
    assert.match(bar(['logo']), /<a class="enscribe-site-brand logo" /, 'the class is on the brand');
    assert.match(bar(undefined), /<a class="enscribe-site-brand" /, 'no class, none added');

    const dir = mkdtempSync(join(tmpdir(), 'enscribe-front-door-'));
    try {
      const master = (cls) => `<meta type=website ${cls}icon="m.svg">\n<title | Site>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n<nav-group title="Group">\n<item src="about" | About>\n</nav-group>\n</nav>\n`;
      writeFileSync(join(dir, 'home.emd'), '<meta slug=home>\n<title | Home>\n</meta>\n\nHome.\n');
      writeFileSync(join(dir, 'about.emd'), '<meta slug=about>\n<title | About>\n</meta>\n\nAbout.\n');
      writeFileSync(join(dir, 'm.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>');
      const marked = buildStaticWebsite({ masterSource: master('.logo '), masterDir: dir, defaultCss: '' });
      const plain = buildStaticWebsite({ masterSource: master(''), masterDir: dir, defaultCss: '' });
      for (const p of ['index.html', 'group/about/index.html']) {
        assert.match(marked.pages.get(p), /<a class="enscribe-site-brand logo" [^>]*><img class="enscribe-site-brand-icon"/, `static ${p}: the marked site's brand carries the class`);
        assert.match(plain.pages.get(p), /<a class="enscribe-site-brand" /, `static ${p}: an unmarked site's brand carries none`);
      }
      console.log('PASS: front-door — the static build puts the site\'s <meta> class on every page\'s brand');

      // The live site asks for a page at `<src>/index.emd`, which the stand-in serves by its folder's name.
      const files = { 'index.emd': master('.logo '), home: readFileSync(join(dir, 'home.emd'), 'utf8'), about: readFileSync(join(dir, 'about.emd'), 'utf8') };
      const restore = installDom(files);
      try {
        const root = await mountLiveWebsite('#root', files['index.emd']);
        const brand = root.querySelector('.enscribe-site-brand');
        assert.ok(brand && brand.classList.contains('logo'), 'live: the marked site\'s brand carries the class');
      } finally {
        restore();
      }
      console.log('PASS: front-door — the live site puts the site\'s <meta> class on its brand');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  // ── Tier 2: a real browser ─────────────────────────────────────────────────────────────────────
  const driver = await detectDriver();
  const chromium = findChromium();
  if (!driver || (/-core$/.test(driver.name) && !chromium)) {
    console.log('SKIP: front-door Tier 2 — no headless browser driver importable (the stylesheet rules are unchecked in a browser)');
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-front-door-b-'));
  let browser;
  try {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';
    writeFileSync(join(dir, 'm.svg'), svg);
    const docs = {
      hidden: '<meta>\n<title .visually-hidden | Enscribe>\n</meta>\n\n<fig -numbered .logo src="m.svg" alt="" />\n\n<fig -numbered src="m.svg" alt="" />\n\n<aside .logo>\n\n<fig -numbered src="m.svg" alt="" />\n\n</aside>\n\nWords.\n',
      untitled: '<meta slug=untitled>\n</meta>\n\nWords.\n',
      titled: '<meta>\n<title | A title>\n</meta>\n\nWords.\n',
      byline: '<meta>\n<title .visually-hidden | Enscribe>\n<author | Someone>\n</meta>\n\nWords.\n',
    };
    const url = {};
    for (const [name, src] of Object.entries(docs)) {
      writeFileSync(join(dir, `${name}.emd`), src);
      const r = invoke(['render', join(dir, `${name}.emd`)]);
      assert.equal(r.code, 0, `${name}: renders (${r.err})`);
      writeFileSync(join(dir, `${name}.html`), r.out);
      url[name] = pathToFileURL(join(dir, `${name}.html`)).href;
    }
    // A page of a site whose <meta> marks its icon.
    mkdirSync(join(dir, 'site'));
    writeFileSync(join(dir, 'site', 'm.svg'), svg);
    writeFileSync(join(dir, 'site', 'home.emd'), '<meta slug=home>\n<title | Home>\n</meta>\n\nHome.\n');
    const site = buildStaticWebsite({
      masterSource: '<meta type=website .logo icon="m.svg">\n<title | Site>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n</nav>\n',
      masterDir: join(dir, 'site'), defaultCss: DEFAULT_CSS,
    });
    writeFileSync(join(dir, 'site', 'index.html'), site.pages.get('index.html'));
    url.site = pathToFileURL(join(dir, 'site', 'index.html')).href;

    browser = await openBrowser(driver, /-core$/.test(driver.name) ? chromium : undefined);
    const pg = await browser.page(false);

    // 6 + 7. The head.
    const head = () => pg.eval(() => {
      const f = document.querySelector('article-front');
      const s = getComputedStyle(f);
      const h1 = document.querySelector('article-title h1');
      const hidden = document.querySelector('.visually-hidden');   // the element hidden: a clipped box clips, it does not shrink, what it holds
      const box = hidden ? hidden.getBoundingClientRect() : null;
      return { line: s.borderBottomStyle, pad: s.paddingBottom, margin: s.marginBottom, height: f.getBoundingClientRect().height,
        h1: h1 ? h1.textContent.trim() : null, h1Size: box ? Math.max(box.width, box.height) : null };
    });
    await pg.goto(url.hidden);
    const hidden = await head();
    assert.equal(hidden.line, 'none', 'a head whose title is hidden from the eye draws no line');
    assert.equal(hidden.pad, '0px', 'and keeps no room under it');
    assert.equal(hidden.margin, '0px', 'and no margin');
    assert.ok(hidden.height <= 1, `and takes no room (${hidden.height}px)`);
    assert.equal(hidden.h1, 'Enscribe', 'the hidden title is still the page\'s heading');
    assert.ok(hidden.h1Size <= 1, `the title is drawn in no more than one pixel (${hidden.h1Size})`);
    const roles = await pg.axRoles('article-front', 0);
    assert.ok(roles.includes('heading'), `the accessibility tree still holds the title as a heading (${roles.join(', ')})`);
    await pg.goto(url.untitled);
    assert.equal((await head()).line, 'none', 'a head with no title at all draws no line');
    await pg.goto(url.titled);
    assert.equal((await head()).line, 'solid', 'a head with a title keeps its line');
    await pg.goto(url.byline);
    assert.equal((await head()).line, 'solid', 'a head with a hidden title and an author keeps its line: the author shows');
    console.log('PASS: front-door Tier 2 — a head that shows nothing draws no line; a hidden title stays the page\'s heading');

    // 8. The one-colour mark under the switch.
    const filters = (variant) => pg.eval((v) => {
      if (v) document.documentElement.setAttribute('data-theme-variant', v); else document.documentElement.removeAttribute('data-theme-variant');
      const imgs = [...document.querySelectorAll('figure img')];
      // imgs[2]: a picture inside another element marked `.logo` (the rule names a marked figure and the brand alone).
      return { marked: getComputedStyle(imgs[0]).filter, plain: getComputedStyle(imgs[1]).filter, inside: getComputedStyle(imgs[2]).filter };
    }, variant);
    await pg.goto(url.hidden);
    await pg.emulateColorScheme('light');
    assert.deepEqual(await filters(null), { marked: 'none', plain: 'none', inside: 'none' }, 'light, no switch: drawn as it is');
    assert.deepEqual(await filters('dark'), { marked: 'invert(1)', plain: 'none', inside: 'none' }, 'the site\'s switch says dark: the mark is drawn light, the plain picture not');
    await pg.emulateColorScheme('dark');
    assert.deepEqual(await filters(null), { marked: 'invert(1)', plain: 'none', inside: 'none' }, 'the reader\'s setting is dark and the switch says nothing: drawn light');
    assert.deepEqual(await filters('light'), { marked: 'none', plain: 'none', inside: 'none' }, 'the switch says light: drawn as it is, whatever the reader\'s setting');
    console.log('PASS: front-door Tier 2 — a one-colour mark follows the site\'s switch, then the reader\'s setting');

    await pg.goto(url.site);
    await pg.emulateColorScheme('light');
    const icon = (variant) => pg.eval((v) => {
      if (v) document.documentElement.setAttribute('data-theme-variant', v); else document.documentElement.removeAttribute('data-theme-variant');
      return getComputedStyle(document.querySelector('.enscribe-site-brand img')).filter;
    }, variant);
    assert.equal(await icon(null), 'none', 'the site\'s icon in light: as it is');
    assert.equal(await icon('dark'), 'invert(1)', 'the site\'s icon, marked on its <meta>, drawn light in dark');
    console.log('PASS: front-door Tier 2 — the site\'s icon, marked on its <meta>, is drawn light in dark');
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
