// Book navigation config (#221): the <config> toggles drive the chrome, and the static
// separate-pages build and the live render gate it IDENTICALLY (book-only, default ON for
// books except back-to-top). Defaults reproducing the pre-#221 chrome is proven byte-for-
// byte by separate-pages-parity / live-book-parity / render-chapter-parity; THIS suite
// asserts each toggle actually changes the rendered chrome, in BOTH paths (so the same
// <config> drives both — the #218/#207 static≡live discipline applied to book nav).

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VFile } from 'vfile';
import {
  buildEnscribePipeline,
  assembleMasterDocument,
  publishBookPages,
  buildLiveBook,
  renderLiveChapterView,
  renderLiveCoverView,
  resolveRoute,
} from '../src/interpreter/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = join(__dirname, 'fixtures');
const BOOK_DIR = join(FIXTURES_DIR, 'master-book');
const DEFAULT_CSS = readFileSync(join(__dirname, '..', 'src', 'interpreter', 'assets', 'default.css'), 'utf8');
const MASTER = readFileSync(join(BOOK_DIR, 'master-book.emd'), 'utf8');

/** Assemble + number the master-book with an optional `<config …/>` injected after </meta>. */
function buildBook(configLine) {
  const proc = buildEnscribePipeline({ assetsDir: join(FIXTURES_DIR, 'assets') });
  const file = new VFile({ path: 'master-book.emd' });
  const source = configLine ? MASTER.replace('</meta>', `</meta>\n\n${configLine}`) : MASTER;
  const tree = assembleMasterDocument({
    source,
    readFile: (p) => readFileSync(p, 'utf8'),
    resolve: (rel) => join(BOOK_DIR, rel),
    parse: (s) => proc.parse(s),
  });
  return { proc, file, numbered: proc.runSync(tree, file) };
}

/** The static body-chapter page + index, and the live body-chapter view + model, for a
 *  given config. Static and live get independent numbered trees (publishBookPages and
 *  buildLiveBook each assign ids), matching how the two real flows run. Chapter 1 (index 1)
 *  is `counting-elephants` — a body chapter with sub-sections. */
function chrome(configLine = '') {
  const s = buildBook(configLine);
  const pages = publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS });
  const l = buildBook(configLine);
  const model = buildLiveBook({ numbered: l.numbered, file: l.file });
  const chapterView = renderLiveChapterView(model, 1, { proc: l.proc, file: l.file });
  return { pages, staticPage: pages.get('counting-elephants.html'), chapterView, model };
}

// Element open-tag markers — NOT bare class strings, which also appear in the inlined
// default.css selectors (e.g. `.enscribe-chapter-rail`) and the chrome JS.
const RAIL = '<nav class="enscribe-toc enscribe-chapter-rail"';
const PREV_NEXT = '<nav class="enscribe-chapter-nav"';
const BACK_TO_TOP_BTN = '<button type="button" class="enscribe-back-to-top"';
const BACK_TO_TOP_RULE = '.enscribe-back-to-top--visible';   // a distinctive injected-CSS rule
const RAIL_SECTIONS = '<ul class="enscribe-rail-sections"';
const ON_THIS_PAGE = '<nav class="enscribe-onthispage"';   // #248: the per-chapter on-this-page rail
// #459 part 1 / #952 — every page of a book is one layout (book-navigation.md, "The columns"): the book's wrapper with
// no variant of its own, and a box for each side's navs. A variant class (the old three-column, no-left and floating
// layouts) appears nowhere, not even in the stylesheet.
const BOOK_LAYOUT = '<div class="enscribe-layout enscribe-layout--toc enscribe-layout--book">';
const NO_VARIANT = 'enscribe-layout--book-';
const DOCK_LEFT = '<div class="enscribe-book-dock enscribe-book-dock--left">';
const DOCK_RIGHT = '<div class="enscribe-book-dock enscribe-book-dock--right">';
// #459 part 2 — the combined expanding nav markers. The combined rail carries the `--combined` class;
// the CURRENT chapter's <li> is statically `--open`; a chapter with sections gets a (hidden) caret.
const COMBINED_RAIL = 'enscribe-chapter-rail enscribe-chapter-rail--combined"';
const RAIL_ITEM_OPEN = 'enscribe-rail-item--open"';
const RAIL_TOGGLE = '<button type="button" class="enscribe-rail-toggle"';

export async function run() {
  // ── defaults: the full chrome, both paths (the byte-identical baseline) ───────────
  {
    const { staticPage, chapterView, pages, model } = chrome();
    assert.ok(staticPage.includes(RAIL), 'default: static chapter rail present');
    assert.ok(chapterView.includes(RAIL), 'default: live chapter rail present');
    assert.ok(staticPage.includes(PREV_NEXT), 'default: static prev/next present');
    assert.ok(chapterView.includes(PREV_NEXT), 'default: live prev/next present');
    assert.ok(!pages.get('index.html').includes('http-equiv="refresh"'), 'default: index.html is a real cover');
    assert.equal(resolveRoute('', '', model).cover, true, 'default: live no-chapter route → cover');
    assert.ok(!staticPage.includes(BACK_TO_TOP_BTN), 'default: no back-to-top control');
    assert.ok(!staticPage.includes(RAIL_SECTIONS), 'default: rail is chapters-only (depth 1)');
    assert.ok(staticPage.includes(ON_THIS_PAGE), 'default: static on-this-page rail present');
    assert.ok(chapterView.includes(ON_THIS_PAGE), 'default: live on-this-page rail present');
    // #952: default placement (rail left, on-this-page right) is the one layout: the rail in the left box, before
    // the text, and the on-this-page rail in the right box, after it.
    for (const [label, page] of [['static', staticPage], ['live', chapterView]]) {
      assert.ok(page.includes(BOOK_LAYOUT) && !page.includes(NO_VARIANT), `default: ${label} is the one book layout`);
      const at = [DOCK_LEFT, RAIL, '<main', DOCK_RIGHT, ON_THIS_PAGE].map((m) => page.indexOf(m));
      assert.ok(at.every((i, k) => i > -1 && (k === 0 || i > at[k - 1])), `default: ${label} has the rail in the left box and on-this-page in the right one`);
    }
    console.log('PASS: book-nav defaults — full chrome present, both paths');
  }

  // ── chapter-nav=false: the rail is gone in both paths ─────────────────────────────
  {
    const { staticPage, chapterView } = chrome('<config chapter-nav=false />');
    assert.ok(!staticPage.includes(RAIL), 'chapter-nav=false: static rail gone');
    assert.ok(!chapterView.includes(RAIL), 'chapter-nav=false: live rail gone');
    // #952: the layout stays; the left side has no box, and its margin stays empty.
    for (const page of [staticPage, chapterView]) assert.ok(page.includes(BOOK_LAYOUT) && !page.includes(DOCK_LEFT), 'chapter-nav=false: the same layout, with no left box');
    console.log('PASS: chapter-nav=false removes the chapter rail (static + live)');
  }

  // ── on-this-page=false: the on-this-page rail is gone in both scaffold paths; the
  //    chapter rail is unaffected (independent toggles) — #248 ───────────────────────
  {
    const { staticPage, chapterView } = chrome('<config on-this-page=false />');
    assert.ok(!staticPage.includes(ON_THIS_PAGE), 'on-this-page=false: static rail gone');
    assert.ok(!chapterView.includes(ON_THIS_PAGE), 'on-this-page=false: live rail gone');
    assert.ok(staticPage.includes(RAIL), 'on-this-page=false: chapter rail still present (independent toggle)');
    console.log('PASS: on-this-page=false removes the on-this-page rail (static + live); chapter rail unaffected');
  }

  // ── single-scroll book interface (applyBookToc, the compiler `toc` path): on-this-page
  //    gates its rail and nothing else; the layout stays — #248, #952. (The blocks above
  //    cover the separate-pages + live paths; this covers the third shape.) ─
  {
    const BOOK = [
      '<meta type=book>', '<title | Field Guide>', '</meta>', '',
      '<chapter #c1 | One>', '', 'Body.', '', '<# #s1 | Alpha #>', '', 'a', '',
      '<chapter #c2 | Two>', '', 'Body.', '', '<# #s2 | Beta #>', '', 'b', '',
      '<chapter #c3 | Three>', '', 'Body.', '', '<# #s3 | Gamma #>', '', 'c', '',
      '<chapter #c4 | Four>', '', 'Body.', '', '<# #s4 | Delta #>', '', 'd',
    ].join('\n');
    const render = (src) => String(buildEnscribePipeline({ embedResources: false, toc: true }).processSync(src));
    const on = render(BOOK);
    assert.ok(on.includes(ON_THIS_PAGE), 'single-scroll default: on-this-page rail present');
    assert.ok(on.includes(BOOK_LAYOUT) && on.includes(DOCK_RIGHT) && !on.includes(NO_VARIANT), 'single-scroll default: the one layout, on-this-page in the right box');
    const off = render(BOOK.replace('</meta>', '</meta>\n\n<config on-this-page=false />'));
    assert.ok(!off.includes(ON_THIS_PAGE), 'single-scroll on-this-page=false: rail gone');
    assert.ok(off.includes(BOOK_LAYOUT) && !off.includes(DOCK_RIGHT), 'single-scroll on-this-page=false: the same layout, with no right box');
    console.log('PASS: single-scroll applyBookToc — on-this-page gates its rail; the layout stays (#952)');
  }

  // ── page-navigation=false: prev/next gone, rail untouched ─────────────────────────
  {
    const { staticPage, chapterView } = chrome('<config page-navigation=false />');
    assert.ok(!staticPage.includes(PREV_NEXT), 'page-navigation=false: static prev/next gone');
    assert.ok(!chapterView.includes(PREV_NEXT), 'page-navigation=false: live prev/next gone');
    assert.ok(staticPage.includes(RAIL), 'page-navigation=false: rail still present');
    console.log('PASS: page-navigation=false removes prev/next (rail unaffected)');
  }

  // ── cover=false: static index redirects; live empty hash → first chapter ──────────
  {
    const { pages, model } = chrome('<config cover=false />');
    const index = pages.get('index.html');
    assert.ok(index.includes('http-equiv="refresh"'), 'cover=false: static index.html is a redirect');
    assert.ok(/url=[^"]*\.html/.test(index), 'cover=false: the redirect targets the first chapter page');
    const dest = resolveRoute('', '', model);
    assert.ok(dest.cover === false && dest.index === 0, 'cover=false: live no-chapter route → first chapter');
    console.log('PASS: cover=false lands on the first chapter (static redirect + live route)');
  }

  // ── back-to-top: control + CSS in static; control in the live view ────────────────
  {
    const { staticPage, chapterView } = chrome('<config back-to-top />');
    assert.ok(staticPage.includes(BACK_TO_TOP_BTN), 'back-to-top: static control present');
    assert.ok(staticPage.includes(BACK_TO_TOP_RULE), 'back-to-top: static CSS injected');
    assert.ok(chapterView.includes(BACK_TO_TOP_BTN), 'back-to-top: live control present in the view');
    console.log('PASS: back-to-top adds the scroll-to-top control (static CSS+control, live control)');
  }

  // ── chapter-nav-depth=2: the rail nests sections under chapters, both paths ────────
  {
    const { staticPage, chapterView } = chrome('<config chapter-nav-depth=2 />');
    assert.ok(staticPage.includes(RAIL_SECTIONS), 'depth=2: static rail nests sections');
    assert.ok(chapterView.includes(RAIL_SECTIONS), 'depth=2: live rail nests sections');
    console.log('PASS: chapter-nav-depth=2 nests sections under chapters in the rail');
  }

  // ── #459 part 1: chapter-nav-side / on-this-page-side place each nav independently ──
  // A side chooses the box a nav stands in, and nothing else: the layout is the same (#952), on
  // EVERY book surface. chapter-nav-side=right + on-this-page-side=left → the chapter rail in
  // the RIGHT box, the on-this-page rail in the LEFT box. Asserted positionally (the left box
  // opens before <main>, the right box after it) so it verifies WHICH nav stands WHERE, not just
  // that a box exists. Static (publishBookPages) + live (renderLiveChapterView).
  {
    const { staticPage, chapterView } = chrome('<config chapter-nav-side=right on-this-page-side=left />');
    for (const [label, page] of [['static', staticPage], ['live', chapterView]]) {
      assert.ok(page.includes(BOOK_LAYOUT) && !page.includes(NO_VARIANT), `${label}: a moved nav keeps the one layout`);
      assert.ok(page.includes(DOCK_LEFT) && page.includes(DOCK_RIGHT), `${label}: both per-side docks emitted`);
      const iLeft = page.indexOf(DOCK_LEFT), iRight = page.indexOf(DOCK_RIGHT), iMain = page.indexOf('<main');
      // on-this-page stands LEFT: its <nav> sits inside the left box (after DOCK_LEFT, before <main>).
      const iOtp = page.indexOf(ON_THIS_PAGE), iRail = page.indexOf(RAIL);
      assert.ok(iLeft < iOtp && iOtp < iMain, `${label}: on-this-page-side=left puts the on-this-page rail in the LEFT dock`);
      // chapter rail stands RIGHT: its <nav> sits inside the right box (after <main>, after DOCK_RIGHT).
      assert.ok(iMain < iRight && iRight < iRail, `${label}: chapter-nav-side=right puts the chapter rail in the RIGHT dock`);
    }
    console.log('PASS: #459 chapter-nav-side / on-this-page-side place each nav independently, in the one layout (static + live)');
  }

  // ── #459 part 1: the single-scroll compiler surface (applyBookToc) places identically ──
  {
    const BOOK = [
      '<meta type=book>', '<title | Placed>', '</meta>', 'CFG', '',
      '<chapter #c1 | One>', '', 'Body one.', '', '<# #s1 | Alpha #>', '', 'a', '',
      '<chapter #c2 | Two>', '', 'Body two.', '', '<# #s2 | Beta #>', '', 'b',
    ].join('\n');
    const render = (cfg) => String(buildEnscribePipeline({ embedResources: false, toc: true }).processSync(BOOK.replace('CFG', cfg)));
    const def = render('');
    assert.ok(def.includes(BOOK_LAYOUT) && def.indexOf(DOCK_LEFT) < def.indexOf(RAIL) && def.indexOf(RAIL) < def.indexOf('<main'),
      'single-scroll default: the chapter rail in the left box');
    const placed = render('<config chapter-nav-side=right on-this-page-side=left />');
    assert.ok(placed.includes(BOOK_LAYOUT) && !placed.includes(NO_VARIANT), 'single-scroll placement: the same layout');
    assert.ok(placed.indexOf(DOCK_LEFT) < placed.indexOf(ON_THIS_PAGE) && placed.indexOf(ON_THIS_PAGE) < placed.indexOf('<main'),
      'single-scroll: on-this-page-side=left → on-this-page in the left dock');
    assert.ok(placed.indexOf('<main') < placed.indexOf(DOCK_RIGHT) && placed.indexOf(DOCK_RIGHT) < placed.indexOf(RAIL),
      'single-scroll: chapter-nav-side=right → chapter rail in the right dock');
    console.log('PASS: #459 single-scroll applyBookToc places each nav independently (compiler surface)');
  }

  // ── #459 part 1: margin notes on a single-scroll book — the layering model, conflict gone ──
  // note-position=margin projects sidenotes into the content margin AND marks --margin on the book
  // wrapper. The two-grids collision (--toc.--margin manufacturing a phantom third track for books)
  // is scoped :not(--book), so the book keeps its own columns and only widens its right margin to the
  // notes' width (#952); the on-this-page rail's box stays in place above the notes, so scrolling
  // notes pass BEHIND it (the ruling's stacking). We assert the DOM/CSS carriers of that model, since
  // it is a visible-output behavior.
  {
    const BOOK = [
      '<meta type=book>', '<title | Tufte Book>', '</meta>',
      '<config note-position=margin />', '',
      '<chapter #c1 | One>', '', 'Text with a note.<note position=margin | A margin note here.> More text.', '',
      '<# #s1 | Alpha #>', '', 'Section body.',
    ].join('\n');
    const html = String(buildEnscribePipeline({ embedResources: false, toc: true }).processSync(BOOK));
    assert.ok(html.includes('<sidenote>'), 'book margin: note content projected into the margin (single-scroll)');
    assert.ok(html.includes('enscribe-layout--book') && html.includes('enscribe-layout--margin'), 'book margin: the wrapper carries BOTH --book and --margin');
    // the book+margin section (its selector proves the phantom combined grid is scoped away from books)
    assert.ok(html.includes('.enscribe-layout--toc.enscribe-layout--margin:not(.enscribe-layout--book)'),
      'book margin: the article combined grid is scoped :not(--book) — the two-grid conflict is gone');
    assert.ok(html.includes('.enscribe-layout--book.enscribe-layout--margin { --enscribe-book-margin-right: var(--enscribe-margin-notes-width); }'),
      'book margin: the notes widen the right margin to their own width, in one place');
    console.log('PASS: #459 book + note-position=margin — projected notes + layering CSS, conflict resolved (single-scroll)');
  }

  // ── static ≡ live: the same <config> drives an identical rail (target hrefs aside) ─
  {
    const { staticPage, chapterView } = chrome('<config chapter-nav-depth=2 />');
    const railOf = (html) => {
      const m = html.match(/<nav class="enscribe-toc enscribe-chapter-rail"[\s\S]*?<\/nav>/);
      return m ? m[0].replace(/href="[^"]*"/g, 'href="·"') : null;
    };
    const sRail = railOf(staticPage);
    const lRail = railOf(chapterView);
    assert.ok(sRail && lRail, 'both paths emit a chapter rail');
    assert.equal(sRail, lRail, 'static ≡ live: the chapter rail is byte-identical once target hrefs are normalised');
    console.log('PASS: static ≡ live — one <config> drives an identical rail (hrefs aside)');
  }

  // ── #226: `<config toc>` renders a whole-book contents OVERVIEW on the cover, in BOTH the
  //    separate-pages cover and the live cover view (the chapter rail is the book's sidebar
  //    ToC; this is the landing index). No `<config toc>` ⇒ no overview (byte-identical cover). ─
  {
    const CONTENTS = '<nav class="enscribe-contents"';

    // default book (no <config toc>): neither cover has the overview.
    const plain = chrome();
    assert.ok(!plain.pages.get('index.html').includes(CONTENTS), 'no <config toc>: static cover has no overview');
    assert.ok(!renderLiveCoverView(plain.model).includes(CONTENTS), 'no <config toc>: live cover has no overview');

    // <config toc>: the overview renders on BOTH covers.
    const s = buildBook('<config toc />');
    const staticCover = publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS }).get('index.html');
    const l = buildBook('<config toc />');
    const liveCover = renderLiveCoverView(buildLiveBook({ numbered: l.numbered, file: l.file }));
    assert.ok(staticCover.includes(CONTENTS), '<config toc>: static cover renders the contents overview');
    assert.ok(liveCover.includes(CONTENTS), '<config toc>: live cover renders the contents overview');
    // cross-shape hrefs: static cross-page (`slug.html`, `slug.html#id`), live route (`?chapter=<stem>`).
    assert.ok(/href="counting-elephants\.html"/.test(staticCover), 'static overview: chapter href is the page URL');
    assert.ok(/href="counting-elephants\.html#/.test(staticCover), 'static overview: section href is page#anchor');
    assert.ok(/href="\?chapter=counting-elephants"/.test(liveCover), 'live overview: chapter href is the ?chapter= route');
    // static ≡ live: the same listing, modulo href form (proves both shapes build one overview).
    const listingOf = (html) => {
      const m = html.match(/<nav class="enscribe-contents"[\s\S]*?<\/nav>/);
      return m ? m[0].replace(/href="[^"]*"/g, 'href="·"') : null;
    };
    assert.ok(listingOf(staticCover) && listingOf(liveCover), 'both covers emit the overview');
    assert.equal(listingOf(staticCover), listingOf(liveCover), 'static ≡ live: the cover overview is byte-identical once hrefs are normalised');
    console.log('PASS: #226 — <config toc> renders the whole-book contents overview on the cover (static + live, parity)');
  }

  // ── #226: `toc-location=left|right` on a book → a located non-fatal diagnostic (the rail is
  //    the book's sidebar ToC) and the overview still renders on the cover (always-renders). ──
  {
    const CONTENTS = '<nav class="enscribe-contents"';
    const s = buildBook('<config toc toc-location=left />');
    const cover = publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS }).get('index.html');
    assert.ok(cover.includes(CONTENTS), 'toc-location=left: the overview still renders on the cover');
    assert.ok(s.file.messages.some((m) => m.source === 'book-navigation' && m.ruleId === 'toc-location-on-book'),
      'toc-location=left on a book: a located diagnostic is emitted');
    console.log('PASS: #226 — toc-location=left on a book emits a located diagnostic and renders on the cover');
  }

  // ── #459 part 2: the combined expanding nav — separate-pages + live (via chrome()) ─────────
  {
    const { staticPage, chapterView } = chrome('<config combined-nav />');
    for (const [surface, html] of [['static', staticPage], ['live', chapterView]]) {
      // ONE combined panel absorbs both navs: the rail is `--combined`, and there is NO separate
      // on-this-page rail (its sections appear inline under the current chapter's entry).
      assert.ok(html.includes(COMBINED_RAIL), `combined ${surface}: the rail is the combined nav`);
      assert.ok(!html.includes(ON_THIS_PAGE), `combined ${surface}: the separate on-this-page rail is absorbed`);
      // The CURRENT chapter (counting-elephants, index 1 — the page/view chrome() renders) is
      // statically `--open` (expanded to its sections, NO JS) — the ruling's static-correctness.
      assert.ok(html.includes(RAIL_ITEM_OPEN), `combined ${surface}: the current chapter is statically --open (no JS)`);
      // Exactly ONE chapter is open (the current one; the others are collapsed).
      assert.equal(html.split(RAIL_ITEM_OPEN).length - 1, 1, `combined ${surface}: exactly one chapter is open`);
      // The current chapter's own section list is present under the open entry (the sections it expands to).
      assert.ok(html.includes(RAIL_SECTIONS), `combined ${surface}: the current chapter's sections are rendered`);
      // A (hidden) caret rides a chapter with sections; the click-to-expand script reveals + binds it.
      assert.ok(html.includes(RAIL_TOGGLE), `combined ${surface}: a caret toggle is present`);
      // Combined stands in its side's box like any nav: ONE box on the default (left) side, the same layout.
      assert.ok(html.includes(BOOK_LAYOUT) && !html.includes(NO_VARIANT), `combined ${surface}: the one layout`);
      assert.ok(html.includes(DOCK_LEFT) && !html.includes(DOCK_RIGHT), `combined ${surface}: one dock on the left (right margin free for notes)`);
    }
    // The enhancement script ships (both surfaces), so it re-runs on live swaps (executeAssets).
    assert.ok(staticPage.includes('enscribeCombinedBound') && chapterView.includes('enscribeCombinedBound'),
      'combined: the click-to-expand script ships on both surfaces');
    console.log('PASS: #459 part 2 — combined nav: one panel absorbs on-this-page, current chapter statically --open, one left dock (static + live)');
  }

  // ── #459 part 2: chapter-nav-side=right places the single combined panel on the right ─────
  {
    const { staticPage } = chrome('<config combined-nav chapter-nav-side=right />');
    assert.ok(staticPage.includes(COMBINED_RAIL) && staticPage.includes(DOCK_RIGHT) && !staticPage.includes(DOCK_LEFT),
      'combined chapter-nav-side=right: the single panel stands in the right box');
    console.log('PASS: #459 part 2 — combined nav takes one configurable side (chapter-nav-side)');
  }

  // ── #459 part 2: combined-nav on-this-page=false → chapters only, no expansion ─────────────
  {
    const { staticPage } = chrome('<config combined-nav on-this-page=false />');
    assert.ok(staticPage.includes(COMBINED_RAIL), 'combined on-this-page=false: still the combined nav');
    assert.ok(!staticPage.includes(RAIL_ITEM_OPEN) && !staticPage.includes(RAIL_SECTIONS),
      'combined on-this-page=false: chapters only — no current-chapter expansion, no section lists');
    console.log('PASS: #459 part 2 — while combined, on-this-page toggles the current-chapter expansion');
  }

  // ── #459 part 2: single-scroll (compiler) combined + byte-stable default ───────────────────
  {
    const BOOK = [
      '<meta type=book>', '<title | Guide>', '</meta>', '',
      '<chapter #c1 | One>', '', 'Body.', '', '<# #s1 | Alpha #>', '', 'a', '',
      '<chapter #c2 | Two>', '', 'Body.', '', '<# #s2 | Beta #>', '', 'b', '',
      '<chapter #c3 | Three>', '', 'Body.', '', '<# #s3 | Gamma #>', '', 'c',
    ].join('\n');
    const render = (src) => String(buildEnscribePipeline({ embedResources: false, toc: true }).processSync(src));
    const combined = render(BOOK.replace('</meta>', '</meta>\n\n<config combined-nav />'));
    assert.ok(combined.includes(COMBINED_RAIL), 'single-scroll combined: the combined nav renders');
    assert.ok(!combined.includes(ON_THIS_PAGE), 'single-scroll combined: on-this-page absorbed');
    assert.equal(combined.split(RAIL_ITEM_OPEN).length - 1, 1, 'single-scroll combined: exactly one chapter open (the first)');
    assert.ok(combined.includes(BOOK_LAYOUT) && combined.includes(DOCK_LEFT) && !combined.includes(DOCK_RIGHT), 'single-scroll combined: one left box, the one layout');
    assert.ok(combined.includes('enscribeCombinedBound'), 'single-scroll combined: the click-to-expand script is injected');

    // DEFAULT byte-stability: a book that does not set combined-nav carries NONE of the combined markup.
    const plain = render(BOOK);
    assert.ok(!plain.includes('enscribe-chapter-rail--combined') && !plain.includes(RAIL_TOGGLE) && !plain.includes('enscribeCombinedBound'),
      'single-scroll default: no combined markup/CSS/JS (byte-stable)');
    console.log('PASS: #459 part 2 — single-scroll combined nav renders; default book byte-stable');
  }
}
