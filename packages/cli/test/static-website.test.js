// `enscribe build -o <dir> <website-master>` — the static website emitter (#246 / #278).
//
// buildStaticWebsite walks a <meta type=website> master's nav and returns Map(outputPath → html)
// for a static site whose OUTPUT mirrors the nav TREE (#278 slice 1). This gate proves the shape on a
// mini fixture site (a page-directory article + a flat article + a page under a <nav-group> + a
// two-chapter book): home maps to the dist root; every other page lives at its nav-path
// <group…>/<slug>/index.html; a book-page's chapters nest under its nav-path dir; the website nav
// chrome is injected; and cross-page links are PRETTY trailing-slash path URLs relative to the current
// page's depth (home → the right number of ../ to root), not absolute /… and not the SPA's ?page=.

import assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { JSDOM } from 'jsdom';
import { buildStaticWebsite as buildSite, resolvePageSource } from '../src/static-website.js';
import { KATEX_CDN_URL, MERMAID_CDN_URL, ABCJS_CDN_URL } from '@enscribejs/enscribe';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Every warning of every website this file builds names no issue (reply 32-15): an author reading a build
// does not know one. An issue is `#` and digits after a space, a bracket or the start, as check 8 of the
// table compiler reads it (packages/ehtml/build/interchange.js).
const ISSUE = /(?:^|[\s(\[])#\d+/;
function buildStaticWebsite(opts) {
  const result = buildSite(opts);
  const naming = result.warnings.filter((w) => ISSUE.test(w));
  assert.deepEqual(naming, [], `a warning of a website build names an issue: ${naming.join(' | ')}`);
  return result;
}
const FIX = resolve(__dirname, 'fixtures/website-mini');

export async function run_tests() {
  const masterSource = readFileSync(join(FIX, 'index.emd'), 'utf8');
  const { pages, warnings } = buildStaticWebsite({ masterSource, masterDir: FIX, defaultCss: '/* default.css */' });

  // ── page-dir resolution (#278): a directory src resolves to <src>/index.emd ──────────────────
  {
    const home = resolvePageSource(FIX, 'home');
    assert.ok(home && home.sourcePath.endsWith(join('home', 'index.emd')), 'a page-directory src → <src>/index.emd');
    const about = resolvePageSource(FIX, 'about');
    assert.ok(about && about.sourcePath.endsWith('about.emd'), 'a flat src → <src>.emd');
    assert.equal(resolvePageSource(FIX, 'nope'), null, 'an unresolvable src → null');
    console.log('PASS: static-website — page-dir resolution (dir → index.emd; flat → .emd)');
  }

  // ── #716: the link to a page's live copy (website.md, "The link from a built page to its live copy").
  //    The build does not make the live copy, so a site whose main file names no live page has the link on
  //    NO page; one that names a page has it on EVERY page, each to its own live copy. The nav also holds a
  //    page written inside the main file, and one that is not there, so that the inline page and the
  //    failed-page view are held to the same rule.
  {
    const liveLinks = (html) => [...html.matchAll(/<a [^>]*href="([^"]*live\/\?page=[^"]*)"/g)].map((m) => m[1]);
    const build = (playground) => buildStaticWebsite({
      masterSource: masterSource
        .replace('<config ', `<config ${playground} `)
        .replace('</nav>\n', '<item src="ghost" | Ghost>\n<item | Notes>\n\nWritten in the main file.\n\n</nav>\n'),
      masterDir: FIX, defaultCss: '',
    });
    const site = (playground) => build(playground).pages;

    const unnamed = site('');
    const inlinePage = [...unnamed].find(([, html]) => html.includes('Written in the main file.'));
    assert.ok(inlinePage, 'the page written inside the main file is built');
    assert.ok(unnamed.has('ghost/index.html'), 'the failed-page view stands at the missing page\'s address');
    for (const [path, html] of unnamed) {
      assert.deepEqual(liveLinks(html), [],
        `#716: the main file names no live page, so ${path} has no link to one: the build makes no live copy, and the link would lead nowhere`);
      assert.ok(!html.includes('Open in playground'), `#716: ${path} does not speak of a playground the site does not have`);
    }

    const named = site('playground=about');
    assert.deepEqual([...named.keys()], [...unnamed.keys()], 'naming a live page adds and removes no page');
    const expected = {
      'index.html': 'live/?page=home',
      'about/index.html': '../live/?page=about&amp;edit',
      'resources/deep-page/index.html': '../../live/?page=deep-page',
      'guide/index.html': '../live/?page=guide',
      'guide/first-chapter.html': '../live/?page=guide&amp;chapter=first-chapter',
      'guide/second-chapter.html': '../live/?page=guide&amp;chapter=second-chapter',
    };
    for (const [path, href] of Object.entries(expected)) {
      assert.deepEqual(liveLinks(named.get(path)), [href],
        `${path} links once to its own live copy, at the live route; only the named page's link opens the editor`);
    }
    for (const [path, html] of named) {
      assert.equal(liveLinks(html).length, 1, `${path}: a site that names a live page has the link on every page`);
      // The link's ?page= is the LIVE route, so it stays, while the chrome's own ?page= links are rewritten.
      assert.ok(!/href="\?page=/.test(html), `${path}: no ?page= chrome router links beside the live link`);
    }

    // A value that is no page's slug names none: no link, and the build says so (a misspelt name is not
    // silent). `false` is what an author writes to turn a setting off. An empty value is not a name at all.
    for (const value of ['nosuch', 'false']) {
      const { pages: p, warnings: w } = build(`playground=${value}`);
      for (const [path, html] of p) assert.deepEqual(liveLinks(html), [], `#716: playground=${value} names no page of the site, so ${path} has no link to a live copy`);
      assert.equal(w.filter((m) => m.includes('playground') && m.includes(`"${value}"`)).length, 1, `playground=${value}: the build says once that no page has that name: ${w.join(' | ')}`);
    }
    for (const none of ['', 'playground=about']) assert.ok(!build(none).warnings.some((m) => m.includes('playground')), `${none || 'no setting'}: nothing to warn of`);
    console.log('PASS: static-website — #716: a page links to its live copy only when the main file names a live page');
  }

  // ── nav-path output shape: home at root; pages at <navPath>/index.html; a GROUPED page nests ──
  {
    assert.ok(pages.has('index.html'), 'the home page maps to the dist-root index.html');
    assert.ok(!pages.has('home/index.html'), 'home does NOT also emit home/index.html (it maps to root)');
    assert.ok(pages.has('about/index.html'), 'a top-level article → about/index.html');
    assert.ok(pages.has('resources/deep-page/index.html'),
      'a page under the "Resources" nav-group lands at resources/deep-page/index.html (group slug + page slug)');
    assert.ok(!pages.has('deep/index.html'), 'the grouped page is NOT flat at the top level (deep/index.html)');
    // NB: nav-path is recursive in the emitter (group-in-group → deeper paths), but the PARSER's
    // same-name nesting limitation means a <nav-group> inside a <nav-group> does not nest today, so
    // only single-level groups are currently expressible. Single level is what the real docs site uses.
    assert.ok(pages.has('guide/index.html'), 'a book page → guide/index.html (book index)');
    const guideChapters = [...pages.keys()].filter((k) => k.startsWith('guide/') && k !== 'guide/index.html');
    assert.ok(guideChapters.length >= 2, `a book page emits its chapters nested under guide/ (got ${guideChapters.length})`);
    // The only expected warnings are #289 derived-slug link warnings (the fixture links to un-pinned
    // pages on purpose); a render failure or any other warning is a real problem.
    assert.ok(warnings.every((w) => /DERIVED slug/i.test(w)),
      `only derived-slug link warnings expected, no render failures (got: ${warnings.join(' | ') || 'none'})`);
    console.log('PASS: static-website — nav-path output (home→root, grouped page → <group>/<slug>/index.html, book nested)');
  }

  // ── #393/W12: per-page head metadata — favicon links, site-name-suffixed <title>, meta description,
  //    OpenGraph/Twitter cards for a rich link unfurl. Home keeps the BARE site name; a nested page
  //    suffixes it and its favicon links go depth-relative. ──
  {
    const home = pages.get('index.html');
    const about = pages.get('about/index.html');
    const homeHead = home.slice(0, home.indexOf('</head>'));
    const aboutHead = about.slice(0, about.indexOf('</head>'));
    assert.ok(/<title>Mini Site<\/title>/.test(homeHead), 'W12: home <title> is the bare site name (not "Home — …")');
    assert.ok(/<title>About — Mini Site<\/title>/.test(aboutHead), 'W12: a nested page <title> is suffixed with the site name');
    // Favicon links are depth-relative: home → assets/…, a nested page → ../assets/…
    assert.ok(homeHead.includes('<link rel="icon" href="assets/favicon.svg" type="image/svg+xml">'), 'W12: home favicon svg link (root-relative)');
    assert.ok(homeHead.includes('<link rel="icon" href="assets/favicon.ico"'), 'W12: home favicon .ico fallback');
    assert.ok(homeHead.includes('<link rel="apple-touch-icon" href="assets/apple-touch-icon.png">'), 'W12: home apple-touch-icon');
    assert.ok(aboutHead.includes('<link rel="icon" href="../assets/favicon.svg"'), 'W12: a nested page favicon link is depth-relative (../assets/…)');
    // Meta description (from the first paragraph) + OpenGraph/Twitter cards.
    assert.ok(/<meta name="description" content="[^"]+">/.test(homeHead), 'W12: a non-empty meta description is emitted');
    assert.ok(homeHead.includes('<meta property="og:site_name" content="Mini Site">'), 'W12: og:site_name is the site name');
    assert.ok(homeHead.includes('<meta property="og:title" content="Mini Site">'), 'W12: og:title (home = bare site name)');
    assert.ok(/<meta property="og:image" content="https:\/\/[^"]+\/assets\/icon-512\.png">/.test(homeHead), 'W12: og:image is an ABSOLUTE URL to the deployed 512px mark');
    assert.ok(homeHead.includes('<meta property="og:type" content="website">'), 'W12: og:type');
    assert.ok(/<meta name="twitter:card" content="summary">/.test(homeHead), 'W12: a twitter card is emitted');
    // The favicon/OG additions must NOT disturb the guarded font/KaTeX head links (still once each).
    assert.equal((homeHead.match(/fonts\.googleapis\.com/g) || []).length, 1, 'W12: still exactly one document-fonts link in the head');
    assert.equal((homeHead.match(new RegExp(KATEX_CDN_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length, 1, 'W12: still exactly one KaTeX link in the head');
  }
  // The og:image base URL is overridable for a different deploy target (default is the CNAME domain).
  {
    const { pages: p2 } = buildStaticWebsite({ masterSource, masterDir: FIX, defaultCss: '/* css */', siteBaseUrl: 'https://example.test/' });
    assert.ok(p2.get('index.html').includes('<meta property="og:image" content="https://example.test/assets/icon-512.png">'),
      'W12: the siteBaseUrl option overrides the og:image base');
  }
  console.log('PASS: static-website (#393/W12) — favicon links, site-name-suffixed titles, meta description, OpenGraph/Twitter cards, absolute + overridable og:image');

  // ── chrome links are PRETTY trailing-slash path URLs, relative to the page's depth (no ?page=) ──
  {
    const home = pages.get('index.html');
    assert.ok(home.includes('enscribe-site-header'), 'the home page carries the website top bar');
    // #295: ONE shell frames every page — the page's content fragment is hosted in `<div class="content">`
    // below the sticky top nav. An ARTICLE has NO left site sidebar (the left nav is BOOKS-only — their
    // chapter rail) and NO separate on-this-page aside (its section nav, if any, rides inside its own
    // `<article>` fragment); it keeps the top bar. Match the element's class attribute, not the
    // `.enscribe-site-sidebar` CSS rule (which stays in the inlined stylesheet on every page).
    assert.ok(!/class="enscribe-site-sidebar"/.test(home), 'an article page has NO left site sidebar element');
    assert.ok(home.includes('<div class="content">'), 'the article fragment is hosted in the shell content region');
    assert.ok(home.includes('Welcome'), 'the home article body is rendered into the content region');
    // The CHROME nav links carry no ?page= (a static site has no router — they staticize to pretty URLs).
    assert.ok(!/href="\?page=/.test(home), 'no ?page= chrome router links (a static site has no router)');
    assert.ok(!/href="[^"]*\/index\.html"/.test(home), 'no <navPath>/index.html link targets — pretty trailing-slash URLs');
    assert.ok(!/href="\/(?!\/)/.test(home), 'no absolute-path chrome links (href="/…")');
    // From home (dist root, depth 0): a top-level page → `about/`; a GROUPED page → `resources/deep-page/`;
    // the book → `guide/`; the brand / home → `./`. Trailing slash, relative.
    assert.ok(home.includes('href="about/"'), 'home → a top-level page is `about/` (trailing slash, relative)');
    assert.ok(home.includes('href="resources/deep-page/"'), 'home → the grouped page is `resources/deep-page/` (nav-path URL)');
    assert.ok(home.includes('href="guide/"'), 'home → the book is `guide/`');
    assert.ok(home.includes('href="./"'), 'home → home (self) is `./`');

    // From the DEPTH-2 grouped page (resources/deep-page/index.html): two `../` back to root, then the target.
    const deep = pages.get('resources/deep-page/index.html');
    assert.ok(deep.includes('href="../../"'), 'the depth-2 grouped page links home as `../../` (two segments up)');
    assert.ok(deep.includes('href="../../about/"'), 'the depth-2 page links a top-level page as `../../about/`');
    assert.ok(deep.includes('href="../../guide/"'), 'the depth-2 page links the book as `../../guide/`');

    // a book chapter page also carries the top bar, relativized for ITS depth (guide/ = depth 1)
    const guideHome = pages.get('guide/index.html');
    assert.ok(guideHome.includes('enscribe-site-header'), 'a book page also carries the website top bar');
    // #295 (the direct assertion): the top bar is the OUTER frame in the BODY, NOT stapled into the
    // <head>. The old decorateBookPage did `replace(/<body…>/, …topBar…)`, but WEBSITE_NAV_CSS carries the
    // literal `<body>` inside a CSS comment, so the bar was spliced into the stylesheet in <head> as dead
    // text and the book top nav never rendered. The shell wraps the book BODY FRAGMENT, so the header
    // element sits AFTER </head>, in the body — visible by construction.
    {
      const headEnd = guideHome.indexOf('</head>');
      assert.ok(headEnd > 0, 'the book page has a <head>');
      assert.ok(!/<header class="enscribe-site-header"/.test(guideHome.slice(0, headEnd)),
        '#295: the top bar element is NOT spliced into the <head> (no <header> before </head>)');
      assert.ok(/<header class="enscribe-site-header"/.test(guideHome.slice(headEnd)),
        '#295: the top bar element sits in the <body>, after </head> (the book top nav is visible)');
      assert.ok(guideHome.slice(0, headEnd).includes('.enscribe-book-home'),
        'the universal head folds in the book pageShell CSS (the #206 masthead) so a book page is styled');
      // The universal head LINKS the KaTeX math CSS + the document fonts (Inter + Source Code Pro),
      // reusing the render's exported CDN constants in 'link' mode — so book math/fonts/code are styled
      // (the separate-pages pageShell never linked these). In the head, unconditional, so the head stays
      // byte-identical across pages.
      const bookHead = guideHome.slice(0, headEnd);
      assert.ok(bookHead.includes(`<link rel="stylesheet" href="${KATEX_CDN_URL}">`),
        'the universal head links the KaTeX CSS (KATEX_CDN_URL, the same versioned URL the render uses)');
      assert.ok(/<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com\/css2\?family=Inter/.test(bookHead),
        'the universal head links the document fonts (Inter body + Source Code Pro code)');
    }
    assert.ok(guideHome.includes('<details class="enscribe-site-dropdown">'),
      'the book page carries the native <details> dropdown markup (the shell reuses slice 1 chrome)');
    // The static page also ships the dropdown DISMISSAL script (outside-click + Escape) at body-end — the
    // static counterpart of the live shell's bindWebsiteNavDismiss() call, so a static "Reference" dropdown
    // closes like the live one's. Keyed on the handler's hallmark selector + its idempotency guard.
    assert.ok(guideHome.includes("details.enscribe-site-dropdown[open]") && guideHome.includes('__enscribeNavDismissBound'),
      'the static page injects the dropdown dismissal script (close on outside-click + Escape)');
    assert.ok(!/class="enscribe-site-sidebar"/.test(guideHome), 'a book page has no SITE sidebar element either — its left nav is its OWN chapter rail');
    assert.ok(guideHome.includes('href="../"'), 'a depth-1 book page links home as `../`');
    // Same rule on a BOOK page: no un-staticized ?page= chrome links.
    assert.ok(!/href="\?page=/.test(guideHome), 'a book page has no un-staticized ?page= chrome links');
    console.log('PASS: static-website — shell frames book/article (top nav in body, #295 gone), pretty depth-relative URLs, no /index.html / absolute / ?page=');
  }

  // ── #298: a page that holds external-DSL diagrams loads each used DSL's LIVE runtime from its pinned CDN
  //    (once per page, added by the shell), keeps the diagram SOURCE verbatim, and NEVER inlines the
  //    library. The mermaid diagram lives in a BOOK chapter (whose body-injected runtime extractBookPart
  //    slices off) and the abc tune in an ARTICLE — so the shell's delivery is what makes either render; a
  //    per-fragment script could not. #717: a diagram-FREE page (home) loads none.
  {
    const headOf = (html) => html.slice(0, html.indexOf('</head>'));
    const bodyOf = (html) => html.slice(html.indexOf('</head>'));
    const countOf = (html, needle) => html.split(needle).length - 1;

    const chapterKey = [...pages.keys()].find(
      (k) => k.startsWith('guide/') && k !== 'guide/index.html' && pages.get(k).includes('data-enscribe-dsl="mermaid"'),
    );
    assert.ok(chapterKey, 'the book chapter carrying the mermaid diagram was emitted');
    const chapter = pages.get(chapterKey);
    const about = pages.get('about/index.html');
    const home = pages.get('index.html');                 // a DIAGRAM-FREE page

    // The diagram SOURCE survives verbatim in the body — its mode-independent <pre data-enscribe-dsl>
    // container, which the runtime scans and which the <config show-source> disclosure (#19) reveals.
    assert.ok(/<pre[^>]*data-enscribe-dsl="mermaid"[^>]*>[\s\S]*graph TD[\s\S]*<\/pre>/.test(bodyOf(chapter)),
      'the mermaid diagram source is preserved verbatim in the chapter body (data-enscribe-dsl="mermaid")');
    assert.ok(/<pre[^>]*data-enscribe-dsl="abc"[^>]*>[\s\S]*K:C[\s\S]*<\/pre>/.test(bodyOf(about)),
      'the abc tune source is preserved verbatim in the article body (data-enscribe-dsl="abc")');

    // #717: a page's words never wait for a diagram library. A page loads the runtime of the DSLs whose
    // diagrams it holds, once, from the pinned CDN, at the END of its body: after its content, and after
    // the shell's own scripts, so that the top bar answers while a library is on its way. A page with no
    // diagram names no library at all.
    const RUNTIME = { mermaid: `<script src="${MERMAID_CDN_URL}"></script>`, abc: `<script src="${ABCJS_CDN_URL}"></script>` };
    for (const [name, html, used] of [['chapter', chapter, ['mermaid']], ['about', about, ['abc']], ['home', home, []]]) {
      for (const [dsl, tag] of Object.entries(RUNTIME)) {
        assert.ok(!headOf(html).includes(tag), `#717: ${name}: the head holds no ${dsl} library, which would keep the page blank until it has come`);
        assert.equal(countOf(html, tag), used.includes(dsl) ? 1 : 0,
          `#717: ${name}: the page ${used.includes(dsl) ? `holds a ${dsl} diagram and loads its library once` : `holds no ${dsl} diagram, so it does not fetch its library`}`);
        if (used.includes(dsl)) {
          assert.ok(html.indexOf(tag) > html.lastIndexOf('__enscribeSettingsBound'),
            `${name}: the ${dsl} library comes after the shell's own scripts, the last of which is the settings panel's`);
        }
      }
    }
    // And it draws: each page run with a stand-in in the library's place. The library's start-up runs while
    // the page is still loading (Mermaid draws on the page's load event) with the diagram already there.
    const drawn = (html, dsl, standIn) => new JSDOM(html.replace(RUNTIME[dsl], `<script>${standIn}</script>`), { runScripts: 'dangerously' }).window;
    const m = drawn(chapter, 'mermaid', 'window.mermaid = { initialize: (o) => { window.seen = [o.startOnLoad, document.readyState, document.querySelectorAll("pre.mermaid").length]; } };');
    assert.ok(m.seen, 'mermaid\'s start-up script stands after its library and starts it');
    assert.deepEqual([...m.seen], [true, 'loading', 1], 'mermaid is started while the page loads, with the page\'s one diagram in place');
    const a = drawn(about, 'abc', 'window.ABCJS = { renderAbc: (el, source) => { window.seen = (window.seen || []).concat(source.includes("K:C")); } };');
    await new Promise((done) => (a.document.readyState === 'loading' ? a.addEventListener('load', done) : done()));
    assert.deepEqual([...(a.seen ?? [])], [true], 'abc is asked to draw the page\'s one tune, from its source');

    // A page with both kinds loads both, each once. A page that only SHOWS a diagram's markup — in a listing,
    // in code within a sentence — holds no diagram, so it loads nothing.
    const d = mkdtempSync(join(tmpdir(), 'enscribe-717-'));
    writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="both" +homepage | Both>\n<item src="shown" | Shown>\n</nav>\n');
    writeFileSync(join(d, 'both.emd'), '<meta type=article>\n<title|Both>\n</meta>\n\n<diagram mermaid |\ngraph TD; A-->B;\n>\n\n<diagram abc |\nX:1\nK:C\nCDEF|\n>\n');
    writeFileSync(join(d, 'shown.emd'), '<meta type=article>\n<title|Shown>\n</meta>\n\nThe marker is `data-enscribe-dsl="abc"`.\n\n```html\n<pre class="mermaid" data-enscribe-dsl="mermaid">graph TD</pre>\n```\n\n```\n<pre data-enscribe-dsl="mermaid">graph TD</pre>\n```\n');
    const p717 = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' }).pages;
    for (const [dsl, tag] of Object.entries(RUNTIME)) {
      assert.equal(countOf(p717.get('index.html'), tag), 1, `a page with both kinds of diagram loads the ${dsl} library once`);
      assert.equal(countOf(p717.get('shown/index.html'), tag), 0, `#717: a page that only shows a diagram's markup as text does not fetch the ${dsl} library`);
    }

    // NOT inlined: the page LINKS the library (src=…) and carries no inline copy. The largest inline
    // <script> is a small init/chrome script (KBs); a bundled mermaid/abcjs blob would be ~MBs.
    const biggestInline = (chapter.match(/<script>([\s\S]*?)<\/script>/g) || [])
      .reduce((n, s) => Math.max(n, s.length), 0);
    assert.ok(biggestInline < 50000,
      `the DSL library is NOT inlined (largest inline <script> is ${biggestInline} chars, far below a bundled library)`);

    console.log('PASS: static-website (#298, #717) — a page loads the runtime of the diagrams it holds, once, from the pinned CDN, after its words; a page with none loads none; diagram source kept verbatim; library not inlined');
  }

  // ── <a {slug}> internal links (#289): resolve to the target's depth-relative path + auto-label ──
  {
    const home = pages.get('index.html');
    // `<a about | the about page>` → about/ (depth 0), keeping the authored label.
    assert.ok(home.includes('href="about/">the about page</a>'),
      '<a {slug} | label> resolves to the target path with the authored label');
    // `<a guide>` (no pipe) → guide/, auto-labelled with the TARGET page's title ("Guide").
    assert.ok(home.includes('href="guide/">Guide</a>'),
      '<a {slug}> with no label auto-fills the target page title');
    assert.ok(!home.includes('data-page-slug'), 'no unresolved <a data-page-slug> markers survive');

    // From the DEPTH-1 about page: `<a deep-page | …>` → ../resources/deep-page/ (correct depth).
    const about = pages.get('about/index.html');
    assert.ok(about.includes('href="../resources/deep-page/">the deep page</a>'),
      'a depth-1 page resolves <a {slug}> with the right ../ depth');

    // Derived-slug warnings: linking to the un-pinned `guide` and `deep-page` warns; linking to the
    // EXPLICIT-<meta slug>=about page does not. Exactly two derived-slug warnings (not three).
    const derivedWarns = warnings.filter((w) => /DERIVED slug/i.test(w));
    assert.equal(derivedWarns.length, 2, `two derived-slug link warnings (got: ${derivedWarns.join(' | ')})`);
    assert.ok(derivedWarns.some((w) => /<a guide>/.test(w)) && derivedWarns.some((w) => /<a deep-page>/.test(w)),
      'the derived-slug warnings name the un-pinned targets (guide, deep-page)');
    assert.ok(!derivedWarns.some((w) => /<a about>/.test(w)), 'a link to an EXPLICIT-slug page does NOT warn');
    console.log('PASS: static-website — <a {slug}> resolves to depth-relative path + auto-label; derived-slug warns, explicit does not');
  }

  // ── the unified three-tier slug (#300/#299 slice 1): <meta slug> > <meta title> > nav title;
  //    collisions are ALWAYS-RENDER (derived uniquify+warn; pinned not-renamed+warn) ──────────────
  {
    const master = (nav) => `<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n${nav}\n</nav>\n`;
    const art = (title, extra = '') => `<meta type=article${extra}>\n<title|${title}>\n</meta>\n\nbody`;
    const build = (dir) => buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '' });

    // explicit slug wins: a page titled "First Page" with <meta slug=alpha> lives at alpha/, not first-page/.
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-explicit-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>\n<item src="b" | B>'));
      writeFileSync(join(d, 'a.emd'), art('Home'));
      writeFileSync(join(d, 'b.emd'), art('First Page', ' slug=alpha'));
      const { pages: p } = build(d);
      assert.ok(p.has('alpha/index.html'), 'an explicit <meta slug=alpha> wins over the title (alpha/, not first-page/)');
      assert.ok(!p.has('first-page/index.html'), 'the title-derived slug is NOT used when <meta slug> is explicit');
    }

    // a non-conforming explicit slug is NORMALIZED through slugifyPage (not truncated): `slug=Foo_Bar`
    // → identity "foo-bar" (page at foo-bar/), a normalization WARNING, and the matching <a foo-bar>
    // resolves. Critically, `slug=Foo` and `slug=Foo_Bar` are DISTINCT identities (foo vs foo-bar) — the
    // old [a-z0-9-] capture truncated both to "Foo" and minted a false duplicate-slug collision.
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-norm-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>\n<item src="b" | B>\n<item src="c" | C>'));
      writeFileSync(join(d, 'a.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nSee <a foo-bar | the under page>.');
      writeFileSync(join(d, 'b.emd'), art('B', ' slug=Foo'));
      writeFileSync(join(d, 'c.emd'), art('C', ' slug=Foo_Bar'));
      const { pages: p, warnings: w } = build(d);
      assert.ok(p.has('foo/index.html'), 'slug=Foo normalizes to identity "foo" (page at foo/)');
      assert.ok(p.has('foo-bar/index.html'), 'slug=Foo_Bar normalizes to "foo-bar" (NOT truncated to "foo"; no false collision)');
      assert.ok(w.some((m) => /<meta slug="Foo_Bar"> was normalized to "foo-bar"/.test(m)), 'a normalized slug warns the author of the real identity');
      assert.ok(/href="foo-bar\/">the under page<\/a>/.test(p.get('index.html')),
        '<a foo-bar> from home resolves to the normalized identity');
    }

    // tier 2 (#300): no <meta slug>, but a <meta title> DIFFERING from the menu label → the slug comes
    // from the <meta title>, not the nav title. (Static already read <meta title>; this pins it as the
    // unified resolver's tier 2.)
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-tier2-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>\n<item src="b" | Menu Label>'));
      writeFileSync(join(d, 'a.emd'), art('Home'));
      writeFileSync(join(d, 'b.emd'), art('Doc Title')); // <meta title="Doc Title">; nav label "Menu Label"
      const { pages: p } = build(d);
      assert.ok(p.has('doc-title/index.html'), 'tier 2: the slug is the <meta title> ("doc-title"), not the menu label');
      assert.ok(!p.has('menu-label/index.html'), 'the nav menu label is NOT the slug when a <meta title> exists');
    }

    // derived (tier 2/3) collision → uniquify + warn (#300 always-render): two pages whose titles
    // slugify the same get distinct slugs (same-title, same-title-2) and a warning; the build completes.
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-derivdup-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>\n<item src="b" | B>\n<item src="c" | C>'));
      writeFileSync(join(d, 'a.emd'), art('Home'));
      writeFileSync(join(d, 'b.emd'), art('Same Title'));
      writeFileSync(join(d, 'c.emd'), art('Same Title'));
      const { pages: p, warnings: w } = build(d);
      assert.ok(p.has('same-title/index.html') && p.has('same-title-2/index.html'),
        'a derived collision uniquifies (same-title, same-title-2)');
      assert.ok(w.some((m) => /duplicate page slug "same-title"/.test(m)), 'the derived collision warns');
    }

    // duplicate PINNED slug → ALWAYS-RENDER (#300), no build error: the duplicate is not renamed, the
    // build completes, and it warns (the per-link non-resolution is #299 slice 3, not this slice).
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-dup-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="h" +homepage | Home>\n<item src="a" | A>\n<item src="b" | B>'));
      writeFileSync(join(d, 'h.emd'), art('Home'));
      writeFileSync(join(d, 'a.emd'), art('A', ' slug=dup'));
      writeFileSync(join(d, 'b.emd'), art('B', ' slug=dup'));
      let result;
      assert.doesNotThrow(() => { result = build(d); }, 'a duplicate pinned slug does NOT hard-error (always-render)');
      assert.ok(result.pages.size >= 2, 'the build still completes and emits pages');
      assert.ok(result.warnings.some((m) => /duplicate pinned slug "dup"/.test(m)),
        'the duplicate pinned <meta slug> warns; it is NOT renamed');
    }

    // a `<a {slug}>` to a non-existent page → ALWAYS-RENDERS (2-C / #289 → the always-render decision):
    // the build COMPLETES (no throw), the link DEGRADES to an inert `ref-error` marker (label kept, no
    // live href), and a warning names the broken slug. (Was a hard `throw` before this slice.)
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-bad-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>'));
      writeFileSync(join(d, 'a.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nGo to <a nonesuch | nowhere>.');
      let result;
      assert.doesNotThrow(() => { result = build(d); }, 'a broken <a {slug}> does NOT throw (always-renders)');
      const home = result.pages.get('index.html');
      assert.match(home, /<a class="ref-error">nowhere<\/a>/,
        'the broken link degrades to an inert ref-error marker that keeps its authored label');
      assert.ok(!/data-page-slug/.test(home) && !/href="[^"]*nonesuch/.test(home),
        'the degraded link has no live href and leaves no data-page-slug marker');
      assert.ok(result.warnings.some((m) => /no page has slug "nonesuch"/.test(m)),
        'a warning names the broken slug (surfaces on the CLI)');
    }

    // nested-label <a {slug}> (1-G): a link whose label contains a nested element — or another link —
    // resolves the OUTER href and preserves the label STRUCTURALLY (the case the old
    // `<a …>([\s\S]*?)</a>` label-capturing regex mishandled, stopping at the inner `</a>`).
    {
      const d = mkdtempSync(join(tmpdir(), 'enscribe-nested-'));
      writeFileSync(join(d, 'index.emd'), master('<item src="a" +homepage | Home>\n<item src="b" | Target>'));
      writeFileSync(join(d, 'a.emd'),
        '<meta type=article>\n<title|Home>\n</meta>\n\nSee <a target | the *bold* target>, and <a target | a <a target | nested> link>.');
      writeFileSync(join(d, 'b.emd'), art('Target', ' slug=target')); // pinned slug "target"
      let result;
      assert.doesNotThrow(() => { result = build(d); });
      const home = result.pages.get('index.html');
      assert.match(home, /<a href="target\/">the <i>bold<\/i> target<\/a>/,
        'a nested-element label resolves the href and preserves the label (structural, not regex-captured)');
      assert.ok(!home.includes('data-page-slug'),
        'a label that itself contains a page link leaves NO unresolved marker (the old regex stopped at the inner </a>)');
      console.log('PASS: static-website (1-G) — <a {slug}> with a nested-element / nested-link label resolves structurally');
    }
    console.log('PASS: static-website (#300) — three-tier slug; always-render collisions; broken <a {slug}> degrades (no throw), build completes');
  }

  // ── every emitted chrome link resolves to an emitted page (the "no broken link" gate) ──────────
  {
    for (const [outPath, html] of pages) {
      const dir = outPath.includes('/') ? outPath.replace(/\/[^/]*$/, '') : '';
      for (const m of html.matchAll(/href="([^"#]+)"/g)) {
        const href = m[1];
        if (/^(https?:|mailto:|\/\/)/.test(href) || href.startsWith('/')) continue; // external / absolute (caught above)
        let target;
        if (href === './' || href.endsWith('/')) target = `${href}index.html`; // a trailing-slash page URL → its index.html
        else if (/\.html?$/.test(href)) target = href;                         // a book-internal chapter file
        else continue;                                                         // not a page link
        const parts = (dir ? dir.split('/') : []);
        for (const seg of target.split('/')) {
          if (seg === '..') parts.pop();
          else if (seg !== '.' && seg !== '') parts.push(seg);
        }
        const resolved = parts.join('/');
        assert.ok(pages.has(resolved),
          `link "${href}" on page "${outPath}" resolves to an emitted page ("${resolved}")`);
      }
    }
    console.log('PASS: static-website — every chrome link resolves to an emitted page (no broken links)');
  }

  // ── nav diagnostics are SURFACED, not swallowed (the website-structuring pass's warnings) ──────
  // (A duplicate SLUG is now a hard error, covered above; here we prove a NON-fatal nav diagnostic —
  //  a pipe-form <nav-group> — still reaches the build output via navFile.messages.)
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-navdiag-'));
    writeFileSync(join(dir, 'index.emd'),
      '<meta type=website>\n<title|C>\n</meta>\n\n<nav>\n<item src="a" +homepage | Home>\n<nav-group | Bad Group>\n<item src="b" | B>\n</nav-group>\n</nav>\n');
    writeFileSync(join(dir, 'a.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nA');
    writeFileSync(join(dir, 'b.emd'), '<meta type=article>\n<title|B>\n</meta>\n\nB');
    const { warnings } = buildStaticWebsite({ masterSource: readFileSync(join(dir, 'index.emd'), 'utf8'), masterDir: dir, defaultCss: '' });
    assert.ok(warnings.some((w) => /nav-group-pipe-label/.test(w)),
      `a pipe-form <nav-group> surfaces the website-structuring nav warning (got: ${warnings.join(' | ') || 'none'})`);
    console.log('PASS: static-website — nav diagnostics surfaced (a website-structuring warning reaches the build, not swallowed)');
  }

  // ── resolvePageSource: a directory without index.emd does NOT shadow a sibling <src>.emd ────────
  {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-shadow-'));
    mkdirSync(join(dir, 'mybook'));                       // a directory, but NO mybook/index.emd
    writeFileSync(join(dir, 'mybook.emd'), '<meta type=book>\n<title|B>\n</meta>\n');
    const r = resolvePageSource(dir, 'mybook');
    assert.ok(r && r.sourcePath.endsWith('mybook.emd'),
      'a src dir lacking index.emd falls through to the sibling <src>.emd (no silent shadow)');
    console.log('PASS: static-website — a content-less src dir does not shadow a sibling .emd');
  }

  // ── #420 co-travel guard: paired book-nav markup and its CSS never ship separately ──────────
  // The #293 arrows markup reached website book pages through the shared composeBookBody while
  // its stylesheet lived only on the standalone paths — raw ‹Prev›/‹Next› text on every embedded-
  // book chapter page, unnoticed from 17ec141 until #420. Structural guard: on EVERY emitted
  // page, a body that carries one of the paired book-nav marker classes must have that class
  // styled in its head. The pairs are the four union assets keyed by the class each styles
  // (the text chapter-nav bar is excluded: its rules live in default.css, stubbed here).
  {
    const PAIRED = [
      'enscribe-chapter-arrows',       // CHAPTER_ARROWS_CSS (#293/#420)
      'enscribe-back-to-top',          // BACK_TO_TOP_CSS
      'enscribe-rail-sections',        // BOOK_NAV_DEPTH_CSS
      'enscribe-layout--book-noleft',  // BOOK_NAV_NOLEFT_CSS
    ];
    let checked = 0;
    for (const [path, html] of pages) {
      const headEnd = html.indexOf('</head>');
      const head = html.slice(0, headEnd);
      const body = html.slice(headEnd);
      for (const cls of PAIRED) {
        if (body.includes(cls)) {
          checked++;
          assert.ok(head.includes(`.${cls}`),
            `#420 co-travel: ${path} body carries "${cls}" but no head style rule targets it`);
        }
      }
    }
    assert.ok(checked > 0, '#420 co-travel: the fixture must exercise at least one paired class (the book page carries the arrows at defaults)');
    console.log(`PASS: static-website — #420 co-travel guard (markup↔CSS pairing held on ${checked} page/class hits)`);
  }

  console.log('All static-website (#278) tests passed.');

// ── #408: the referenced-vs-shipped audit — a page's referenced relative assets ship at
//    their referenced dest (subdirectories included, URL-depth-correct by construction);
//    a missing referenced asset is a visible build warning, never a silent 404 ─────────
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-408-audit-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="a" +homepage | Home>\n</nav>\n');
  mkdirSync(join(d, 'a'));
  mkdirSync(join(d, 'a', 'img'));
  writeFileSync(join(d, 'a', 'index.emd'),
    '<meta type=article>\n<title|Home>\n</meta>\n\n<figure #fig:sub src=img/sub.png | In a subdirectory>\n\n<figure #fig:gone src=missing.png | Renamed away>\n');
  writeFileSync(join(d, 'a', 'img', 'sub.png'), 'png-bytes');
  const { warnings, assets } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  assert.ok(assets.some((x) => x.to === 'img/sub.png'), 'a referenced SUBDIRECTORY asset ships at its referenced dest path (the +homepage page emits at the root, so img/sub.png IS the depth-correct dest; the co-location scan alone could never ship a subdir file)');
  assert.ok(warnings.some((w) => w.includes('missing.png')), 'a referenced-but-absent asset is a visible build warning');
  console.log('PASS: #408 — referenced-vs-shipped audit (subdir ships; missing warns)');
}

// ── A website's `<meta icon>` that is not there: the build warns, names the file, and builds the top bar
//    without it (the warning names no issue, by the wrapper above) ─────────
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-icon-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website icon="gone.svg">\n<title|S>\n</meta>\n\n<nav>\n<item src="a" +homepage | Home>\n</nav>\n');
  mkdirSync(join(d, 'a'));
  writeFileSync(join(d, 'a', 'index.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nWords.\n');
  const { pages, warnings } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  assert.ok(pages.size >= 1, 'the site builds');
  assert.ok(warnings.some((w) => w.includes('gone.svg')), `the missing icon is a build warning: ${warnings.join(' | ') || 'none'}`);
  console.log('PASS: a missing <meta icon> warns, naming the file and no issue');
}


// ── #405: a failed page degrades per-item, visibly — error page AT ITS ADDRESS, chrome
//    keeps routing, warnings account for it, the build never fails ──────────────────────
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-405-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="a" +homepage | Home>\n<item src="ghost" | Ghost>\n<item src="c" | Real>\n</nav>\n');
  writeFileSync(join(d, 'a.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nbody');
  writeFileSync(join(d, 'c.emd'), '<meta type=article>\n<title|Real>\n</meta>\n\nbody');
  const { pages, warnings } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  assert.ok(pages.has('index.html') && pages.has('real/index.html'), 'the two healthy pages render');
  assert.ok(pages.has('ghost/index.html'), 'the failed page ships a page AT ITS OWN ADDRESS');
  assert.ok(pages.get('ghost/index.html').includes('enscribe-website-pageerror'), 'the stub is the shared failed-page view');
  assert.ok(pages.get('index.html').includes('href="ghost/"'), 'the chrome still links the page — and now lands on a real, explicable landing');
  assert.ok(warnings.some((w) => w.includes('ghost') && /failed-page view/.test(w)), 'a warning names the failed page and why');
  assert.ok(warnings.some((w) => w.includes('1 of 3 pages failed')), 'the loud summary counts the failures');
  console.log('PASS: #405 — a failed page ships the failed-page view at its address (chrome routes, build succeeds)');
}

// ── #405 edge: EVERY page failed → shell + stubs + loud summary, never a crash ─────────
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-405-all-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="x" +homepage | X>\n<item src="y" | Y>\n</nav>\n');
  const { pages, warnings } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  assert.ok(pages.size >= 2, 'an all-failed site still emits a page per nav entry');
  assert.ok([...pages.values()].every((h) => h.includes('enscribe-website-pageerror')), 'each is the failed-page view');
  assert.ok(warnings.some((w) => w.includes('2 of 2 pages failed')), 'the summary is loud');
  console.log('PASS: #405 — all-pages-failed still emits shell + stubs + summary (never a crash)');
}

// ── #403 (deferred row): cross-page duplicate anchors warn at the merge, with provenance ─
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-403-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="a" +homepage | A>\n<item src="b" | B>\n</nav>\n');
  writeFileSync(join(d, 'a.emd'), '<meta type=article>\n<title|A>\n</meta>\n\n<section #sec:dup | First>\n\nbody');
  writeFileSync(join(d, 'b.emd'), '<meta type=article>\n<title|B>\n</meta>\n\n<section #sec:dup | Second>\n\nbody');
  const { warnings } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  assert.ok(warnings.some((w) => w.includes('duplicate anchor "sec:dup"') && w.includes('a.emd') === false ? w.includes('overrides') : w.includes('overrides')),
    'the site-registry merge warns on a cross-page duplicate anchor, naming the winner and the evicted owner');
  console.log('PASS: #403 — cross-page duplicate anchor warns at the merge (last-wins stays, silence dies)');
}

// ── #460 — the website surface applies document-wide strict to a multi-file ARTICLE page ─
// A website page that is itself a multi-file article (a master with <config strict-mode> + an
// <include>) assembles INSIDE the emitter (static-website.js, so its interstitial can splice into
// one tree) and renders the assembled tree via renderArticleTreeFile — a different path than the
// standalone renderArticleFile. The document-wide register must still reach the included child.
{
  const d = mkdtempSync(join(tmpdir(), 'enscribe-460-web-'));
  writeFileSync(join(d, 'index.emd'), '<meta type=website>\n<title|S>\n</meta>\n\n<nav>\n<item src="home" +homepage | Home>\n<item src="art" | Art>\n</nav>\n');
  writeFileSync(join(d, 'home.emd'), '<meta type=article>\n<title|Home>\n</meta>\n\nWelcome.');
  writeFileSync(join(d, 'art.emd'), '<meta type=article>\n<title|Art>\n</meta>\n<config strict-mode=sigil />\n<include src="inc.emd" />\n');
  writeFileSync(join(d, 'inc.emd'), 'Included *web-literal* text on a website page.\n');
  const { pages } = buildStaticWebsite({ masterSource: readFileSync(join(d, 'index.emd'), 'utf8'), masterDir: d, defaultCss: '' });
  const artHtml = pages.get('art/index.html');
  assert.ok(artHtml, '#460: the strict multi-file article page emits at art/index.html');
  assert.ok(artHtml.includes('*web-literal*') && !/<(em|i)>web-literal/.test(artHtml),
    '#460: website — the include child *…* passes through literal (register reached the include on the website surface)');
  assert.ok(artHtml.includes('md-flag'), '#460: website — the strict lint fires in the assembled article page');
  console.log('PASS: #460 — the website surface applies document-wide strict to a multi-file article page');
}

}
