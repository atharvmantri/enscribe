// Live app-shell WEBSITE render — browser entry smoke (#246 S2a engine + S2b chrome).
//
// Drives the REAL browser entry (mountLiveWebsite + the mountLiveShell dispatch) end-to-end in a
// jsdom document against a stubbed fetch (no network; the master + page/footer `.emd` served off
// disk). S2a: harvest the nav model → fetch external pages → one global pass → ?page= router (click
// + popstate + deep-link + not-found), cross-page <xref> → ?page=owner#anchor. S2b: the persistent
// chrome — brand (meta title + icon), the <nav-group> dropdown, the sidebar (group as a non-link
// label), aria-current moving on nav, the site-wide footer surviving a swap, the on-this-page rail.
// The website is LIVE-ONLY (no static golden), so this jsdom test is the reviewed snapshot.

import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { JSDOM, VirtualConsole } from 'jsdom';
import { mountLiveWebsite, mountLiveShell } from '../src/interpreter/browser.js';
import { gearControlSpecs } from '../src/interpreter/assets/settings-panel.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'master-website');
const read = (n) => readFileSync(join(DIR, n), 'utf8');
const MASTER = read('master-website.emd');
const FILES = {
  'master-website.emd': MASTER,
  'home.emd': read('home.emd'),
  'warning-page.emd': '<meta type=article />\n\nA missing target: <xref @fig:not-here>.\n',
  'guide.emd': read('guide.emd'),
  'reference.emd': read('reference.emd'),
  'footer.emd': read('footer.emd'),
  // #246 per-page numbering: a two-page site (Alpha / Beta), each multi-section with a figure + a
  // cross-page cross-reference, exercising restart-per-page + cross-page resolution against per-page labels.
  'numbering-site.emd': read('numbering-site.emd'),
  'num-alpha.emd': read('num-alpha.emd'),
  'num-beta.emd': read('num-beta.emd'),
  // #314/#318: a website with a BOOK page (bookp, 2 chapters) + 2nd book (atlasp) + an article (artp), with
  // cross-page <xref>s in all four directions — the parity-effect proof that the live path now composes like
  // the static build (book-pages render AS books; cross-page cross-references read the target's NATIVE number).
  'p314-master.emd': read('p314-master.emd'),
  'p314-artp.emd': read('p314-artp.emd'),
  'p314-bookp.emd': read('p314-bookp.emd'),
  'p314-bch1.emd': read('p314-bch1.emd'),
  'p314-bch2.emd': read('p314-bch2.emd'),
  'p314-atlasp.emd': read('p314-atlasp.emd'),
  'p314-am1.emd': read('p314-am1.emd'),
  // #433: a live website whose book <item src=bi433> carries a TRAILING interstitial (a figure), cross-
  // referenced from an article page. The interstitial splices into the book's LAST chapter (deepest-open-
  // container) on both live phases (Phase 1 harvest so the cross-page cross-reference resolves; Phase 2 render).
  'bi433': '<meta type=book>\n<title | BI Book>\n</meta>\n\n<chapter src=bi433-c1.emd | One>\n<chapter src=bi433-c2.emd | Two>\n',
  'bi433-c1.emd': '<section | First>\nChapter one.\n',
  'bi433-c2.emd': '<section | Second>\nChapter two.\n',
  'bi433-other': '<meta type=article />\n\n<section | Elsewhere>\nCross-page to the interstitial figure: <xref @fig:liveinter>.\n',
  // A link to a place (spec-internal-links.md, "A link to a place"): an article that links a table row's anchor on
  // another article and a heading in a book's second chapter, by both forms.
  'pl-from': '<meta type=article slug=from>\n<title | From>\n</meta>\n\nSee <a to#row-pdf | the row>, <a href=#row-pdf | the same row>, <a href=#sec:second | the second section> and <a bi-book#sec:second | it again>.\n',
  'pl-to': '<meta type=article slug=to>\n<title | To>\n</meta>\n\n| What | Today |\n|---|---|\n| <a #row-pdf />PDF | Works. |\n',
  // #629: files the author names while editing a page, read next to it.
  'tide-gauges.emd': 'Words about tide gauges, from a file of their own.\n',
  'harbour-marks.emd': 'Words about harbour marks, from a file named just before leaving.\n',
};

function installDom(url = 'https://example.com/site/') {
  // jsdom does not implement window.scrollTo (the scroll-to-top on a bare page swap); swallow that
  // "Not implemented" jsdomError, but re-throw any REAL error so a genuine fault still fails the test.
  const vc = new VirtualConsole();
  vc.on('jsdomError', (err) => { if (!/Not implemented/.test(err && err.message)) throw err; });
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="root"></div></body></html>', { url, virtualConsole: vc });
  const orig = {
    window: global.window, document: global.document,
    location: global.location, history: global.history, fetch: global.fetch,
  };
  dom.window.matchMedia = () => ({ matches: true, addEventListener() {} });   // a wide screen: editing shows both, Side by side
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'location', { value: dom.window.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: dom.window.history, configurable: true, writable: true });
  global.fetch = async (u) => {
    // #331: each website page is now deployed/fetched at `<src>/index.emd` (its own directory), and a book
    // page's chapter children resolve MASTER-RELATIVE at `<src>/<child>`. Map a request back to a FILES key:
    // a trailing `/index.emd` is a page master → key on the parent segment (the page src); any other path
    // → key on its own last segment (the master, the footer, or a book child by its filename).
    const segs = String(u).split('?')[0].split('/').filter(Boolean);
    let name = segs[segs.length - 1];
    if (name === 'index.emd' && segs.length >= 2) name = segs[segs.length - 2];
    if (Object.prototype.hasOwnProperty.call(FILES, name)) {
      return { ok: true, status: 200, statusText: 'OK', text: async () => FILES[name] };
    }
    return { ok: false, status: 404, statusText: 'Not Found', text: async () => '' };
  };
  return { dom, orig };
}
function restoreDom(orig) {
  global.window = orig.window;
  global.document = orig.document;
  Object.defineProperty(global, 'location', { value: orig.location, configurable: true, writable: true });
  Object.defineProperty(global, 'history', { value: orig.history, configurable: true, writable: true });
  global.fetch = orig.fetch;
}
function popTo(dom, search) {
  dom.window.history.pushState(null, '', search);
  dom.window.dispatchEvent(new dom.window.Event('popstate'));
}
function clickLink(dom, root, href) {
  const a = [...root.querySelectorAll('a')].find((x) => x.getAttribute('href') === href);
  assert.ok(a, `a link with href="${href}" is present`);
  a.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
}
const activeHref = (root) => {
  const a = root.querySelector('.enscribe-site-header a[aria-current="page"], .enscribe-site-sidebar a[aria-current="page"]');
  return a && a.getAttribute('href');
};
// A fake editor adapter (like the article edit tests): captures each mount's value/onChange, reflects
// the value into the pane, and tracks destroy() so a re-mount on page nav is observable.
function makeEditorStub() {
  const mounts = [];
  return {
    mounts,
    get last() { return mounts[mounts.length - 1]; },
    editor: {
      mount(el, { value, onChange }) {
        const handle = {
          el, value, onChange, destroyed: false,
          // Mirror the real CodeMirror adapter: setValue swaps the buffer AND fires onChange (so the
          // document tier's <config> rewrite flows through the same currentSource + preview path a
          // keystroke does — mountLiveArticle relies on this too).
          setValue(v) { this.value = v; el.textContent = v; this.onChange(v); },
          destroy() { this.destroyed = true; },
        };
        el.textContent = value;
        mounts.push(handle);
        return handle;
      },
    },
  };
}
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
// The rendered <xref> anchor for a target colon-id: { href, text } (text stripped of inner markup).
function xrefAnchor(html, targetId) {
  const m = String(html).match(new RegExp(`<a ([^>]*?)href="([^"]*?#${targetId.replace(/:/g, '\\:')})"([^>]*?)>([\\s\\S]*?)</a>`));
  return m ? { href: m[2], text: m[4].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() } : null;
}
// Scheme-normalize a cross-page href → its owner page slug (live keeps `?page=owner#anchor`).
const ownerOfHref = (href) => (String(href).match(/[?&]page=([^#&]+)/) || [])[1] ?? null;

/** Open the gear, as a reader does: its document settings are built then. */
async function openGear() {
  const gear = global.document.querySelector('details.enscribe-shell-settings');
  for (const open of [false, true]) { gear.open = open; await new Promise((done) => { setTimeout(done, 5); }); }
  return gear;
}

export async function run() {
  // (Removed with the maintainer's nav-only decision: the shell's `buildOnThisPage` rail builder and its
  // frame/aside-skip unit test. The website shell no longer manufactures an on-this-page rail — it
  // renders the nav bar; the PAGE owns its layout, including whether it has a ToC. A page's rail comes
  // only from the page itself: an article's `<config toc>`, a book's own chapter-rail + on-this-page.)

  // (Retired with the old docs-site: the GENERATED Documentation catalog block — it imported
  // docs-site/gen-reference.js (buildLayer1Catalog/buildShorthandCatalog) to render the auto-built
  // Shorthand/eHTML catalogs through the website type. Those generators retired with the docs-site
  // archival; the new docs site (docs-source/) hand-authors its vocabulary as a book, so there is no
  // generated catalog to exercise here. The mountLiveWebsite parity tests below — the load-bearing
  // #314/#318 coverage — do not use the generators and stand on their own.)

  // ── mount: chrome (brand + dropdown + sidebar + footer) + first-page content + cross-page cross-reference ──
  {
    const { dom, orig } = installDom();
    try {
      const root = await mountLiveWebsite('#root', MASTER);
      // Brand from <meta> (title + icon), not hardcoded.
      const brand = root.querySelector('.enscribe-site-header .enscribe-site-brand');
      assert.ok(brand && /Demo Site/.test(brand.textContent), 'brand shows the <meta> title');
      assert.ok(root.querySelector('.enscribe-site-brand-icon[src="logo.png"]'), 'brand shows the <meta icon>');
      // Top bar: the <nav-group> "Docs" is a native <details> disclosure dropdown (CSS-only, no JS).
      const toggle = root.querySelector('.enscribe-site-dropdown-toggle');
      assert.ok(toggle && /Docs/.test(toggle.textContent), 'a <nav-group> renders a top-bar dropdown toggle');
      assert.strictEqual(toggle.tagName, 'SUMMARY', 'the dropdown toggle is a native <summary> (not a JS-wired <button>)');
      // Sidebar (ON-path): the master opts in via <config sidebar> (S1.5 — default OFF). The group is
      // a NON-LINK label; its child pages are links.
      const sidebar = root.querySelector('.enscribe-site-sidebar');
      assert.ok(sidebar, 'the opted-in sidebar is mounted');
      const groupLabel = [...sidebar.querySelectorAll('nav-label')].find((s) => /Docs/.test(s.textContent));
      assert.ok(groupLabel && groupLabel.tagName === 'NAV-LABEL', 'the sidebar renders the group as a non-link <nav-label> (not an <a>)');
      assert.ok([...sidebar.querySelectorAll('a')].some((a) => a.getAttribute('href') === '?page=guide'), 'the sidebar nests the group\'s page links');
      // First-page content + the cross-page cross-reference rewrite.
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Welcome to the site'), 'content lands on the first page');
      assert.ok(root.innerHTML.includes('href="?page=guide#sec:install"'), 'cross-page <xref> → ?page=guide#sec:install');
      // Footer: present, OUTSIDE the content region.
      const footer = root.querySelector('.enscribe-site-footer');
      assert.ok(footer && /Built with enscribe/.test(footer.textContent), '<footer src> renders site-wide');
      assert.ok(!root.querySelector('[data-enscribe-content] .enscribe-site-footer'), 'the footer is OUTSIDE the content region');
      // aria-current on the active (Home) page.
      assert.strictEqual(activeHref(root), '?page=home', 'aria-current marks the active page (Home)');
      console.log('PASS: S2b — brand (meta title+icon), <nav-group> dropdown + non-link sidebar label, footer, aria-current');

      // ── dropdown OPENS via the NATIVE <details> disclosure (no script to open; the panel is CSS-revealed) ──
      const details = toggle.closest('details');
      assert.ok(details && details.classList.contains('enscribe-site-dropdown'), 'the toggle is a <summary> inside the <details> dropdown');
      assert.ok(details.querySelector('.enscribe-site-dropdown-panel'), 'the panel is the <details> content (revealed by CSS on [open])');
      assert.ok(!toggle.hasAttribute('aria-expanded'), 'no aria-expanded JS-state attribute (native <summary> exposes its own open/closed state)');
      assert.strictEqual(details.open, false, 'dropdown starts closed');
      toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, true, 'clicking the summary opens the dropdown (native <details>, no script)');
      toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, false, 'clicking the summary again closes it (native toggle)');
      console.log('PASS: chrome — the top-bar dropdown OPENS via the native <details> (CSS-revealed panel, no aria-expanded)');

      // ── dismissal (the fix): an OPEN dropdown closes on an outside-click and on Escape (was broken: a
      //    native <details> stays open until the summary is re-clicked). bindWebsiteDropdowns() wired the
      //    document-level handlers in mountLiveWebsite for the persistent chrome. ──
      toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, true, 're-opened for the outside-click check');
      dom.window.document.body.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, false, 'a click OUTSIDE the open dropdown dismisses it');
      toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, true, 're-opened for the Escape check');
      // The focus in the list, on one of its items, as a reader who tabbed into it has it: Escape must not strand
      // it in a list that just closed (master-document.md, "A group's menu": the focus goes back to the name only
      // from inside the list, so a reader typing elsewhere keeps their place).
      details.querySelector('.enscribe-site-dropdown-item').focus();
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      assert.strictEqual(details.open, false, 'Escape dismisses the open dropdown');
      assert.strictEqual(dom.window.document.activeElement, toggle, 'Escape returns focus to the summary (a11y)');
      console.log('PASS: dropdown dismissal — outside-click + Escape close the open dropdown (focus returns to summary)');

      // ── internal nav: content swaps, chrome (header + footer) PERSISTS, aria-current moves ──
      const headerBefore = root.querySelector('.enscribe-site-header');
      const footerBefore = root.querySelector('.enscribe-site-footer');
      clickLink(dom, root, '?page=guide');
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Installation'), 'clicking ?page=guide swaps the content to Guide');
      assert.strictEqual(root.querySelector('.enscribe-site-header'), headerBefore, 'the top bar is NOT rebuilt on a page swap (persistent chrome)');
      assert.strictEqual(root.querySelector('.enscribe-site-footer'), footerBefore, 'the footer survives the page swap (same element)');
      assert.strictEqual(activeHref(root), '?page=guide', 'aria-current moved to Guide');
      console.log('PASS: S2b — content-region swap; persistent header + footer; aria-current moves');

      // ── re-open + dismiss AFTER a SPA page swap: the document-level dismissal still works (the handler
      //    lives on the persistent document, so the content swap left it neither dead nor double-bound) ──
      toggle.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, true, 're-opening the dropdown after a page swap still opens it');
      dom.window.document.body.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true }));
      assert.strictEqual(details.open, false, 'outside-click still dismisses after a SPA navigation (handler not dead, not double-bound)');
      console.log('PASS: dropdown dismissal survives a SPA page swap (persistent document handler, idempotent)');

      // ── nav-only shell: NO shell on-this-page rail (maintainer decision). The shell renders the nav
      //    bar; the PAGE owns its layout, so its headings render in the CONTENT — not in a separate
      //    shell rail region (which double-railed a config-toc article and whose grid crushed a book).
      clickLink(dom, root, '?page=reference');
      assert.ok(!root.querySelector('[data-enscribe-onthispage]'),
        'the shell builds NO on-this-page rail region (it renders the nav bar; the page owns its layout)');
      const xrefContent = root.querySelector('[data-enscribe-content]');
      assert.ok(/API Reference/.test(xrefContent.textContent) && /Functions/.test(xrefContent.textContent),
        'the page\'s headings render in the content (the page lays itself out)');
      console.log('PASS: nav-only — the shell manufactures no on-this-page rail; the page owns its layout');

      // ── popstate + unknown → not-found ──
      popTo(dom, '?page=home');
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Welcome to the site'), 'popstate re-routes to Home');
      popTo(dom, '?page=nope');
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Page not found'), 'an unknown ?page= renders not-found');
      console.log('PASS: S2a — popstate routing + unknown-slug not-found (intact under the chrome)');
    } finally {
      restoreDom(orig);
    }
  }

  // ── S1.5: the left sidebar is OFF by default — the off-path (no <config sidebar>) ──
  {
    const { dom, orig } = installDom();
    try {
      // A master WITHOUT <config sidebar> — the default. Same nav page (home.emd, served from FILES),
      // no opt-in: the chrome must mount with NO left sidebar, the top bar carrying the nav.
      const offMaster = [
        '<meta type=website>', '<title | Off Site>', '</meta>', '',
        '<nav>', '<item src="home.emd" | Home>', '</nav>',
      ].join('\n');
      const root = await mountLiveWebsite('#root', offMaster);
      assert.ok(root.querySelector('.enscribe-site-header'), 'the top bar (a website\'s primary nav) is always built');
      assert.ok(!root.querySelector('.enscribe-site-sidebar'),
        'a default master (no <config sidebar>) mounts NO left sidebar — the top bar is the only nav');
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Welcome to the site'),
        'content still lands on the first page with the sidebar off');
      console.log('PASS: S1.5 — the left sidebar is OFF by default (a master opts in via <config sidebar>)');
    } finally {
      restoreDom(orig);
    }
  }

  // ── A page that cannot be fetched: the rest of the site mounts, the console says which page failed, and
  //    the warning names no issue (reply 32-15: an author reading the console does not know one) ──
  {
    const { dom, orig } = installDom();
    const warned = [];
    const consoleWarn = console.warn;
    console.warn = (...a) => { warned.push(a.join(' ')); };
    try {
      const goneMaster = [
        '<meta type=website>', '<title | Gone Site>', '</meta>', '',
        '<nav>', '<item src="home.emd" | Home>', '<item src="absent.emd" | Absent>', '</nav>', '',
        '<footer src="gone-footer.emd" />',
      ].join('\n');
      const root = await mountLiveWebsite('#root', goneMaster);
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Welcome to the site'), 'the rest of the site mounts');
      const failed = warned.filter((w) => /absent/.test(w) && /failed to load/.test(w));
      assert.equal(failed.length, 1, `the console says the page failed to load: ${JSON.stringify(warned)}`);
      // #919: the reason is the one wording for a file that is not there, for the page and for the footer.
      assert.ok(/failed to load: file not found/.test(failed[0]), `the page's reason: ${failed[0]}`);
      assert.ok(warned.some((w) => /<footer src> failed to load: file not found/.test(w)), `the footer's reason: ${JSON.stringify(warned)}`);
      const ISSUE = /(?:^|[\s(\[])#\d+/;
      assert.deepEqual(warned.filter((w) => ISSUE.test(w)), [], 'no console warning names an issue');
      console.log('PASS: a website page that cannot be fetched warns once, naming the page and no issue; the rest mounts');
    } finally {
      console.warn = consoleWarn;
      restoreDom(orig);
    }
  }

  // ── A fetched article page reports its render diagnostics once when it first loads. ──
  {
    const { dom, orig } = installDom();
    const warned = [];
    const consoleWarn = console.warn;
    console.warn = (...a) => { warned.push(a.join(' ')); };
    try {
      const warningMaster = [
        '<meta type=website>', '<title | Warning Site>', '</meta>', '',
        '<nav>', '<item src="home.emd" | Home>', '<item src="warning-page.emd" | Warning>', '</nav>',
      ].join('\n');
      const root = await mountLiveWebsite('#root', warningMaster);
      assert.deepEqual(warned.filter((w) => /fig:not-here/.test(w)), [], 'the clean home page has no missing-target warning');
      popTo(dom, '?page=warning');
      const missingTarget = warned.filter((w) => /fig:not-here/.test(w));
      assert.equal(missingTarget.length, 1, `navigating to the warning page reports its missing target once: ${JSON.stringify(warned)}`);
      assert.match(missingTarget[0], /fig:not-here/, 'the warning identifies the missing target');
      popTo(dom, '?page=home');
      popTo(dom, '?page=warning');
      assert.equal(warned.filter((w) => /fig:not-here/.test(w)).length, 1,
        `returning to the cached page does not repeat its warning: ${JSON.stringify(warned)}`);
      console.log('PASS: a live website page reports its render diagnostics once on first load');
    } finally {
      console.warn = consoleWarn;
      restoreDom(orig);
    }
  }

  // ── #246/core: a website is UNNUMBERED by default (section numbering off for ALL types) ──
  // Section headings carry no number; the per-page numbering MACHINERY stays intact, proven by the FLOAT
  // counters (they still reset per page); a cross-page cross-reference to an unnumbered section shows its TITLE.
  {
    const { dom, orig } = installDom();
    try {
      const root = await mountLiveWebsite('#root', FILES['numbering-site.emd']);
      const content = () => root.querySelector('[data-enscribe-content]');

      // Page A (Alpha, first/default): sections are UNnumbered (no <config number-sections>; default OFF),
      // and the page title carries no number.
      assert.strictEqual(content().querySelectorAll('.section-number').length, 0,
        'page A: section headings are unnumbered by default (numbering is opt-in)');
      assert.ok(!content().querySelector('book-part-title .section-number'),
        'the page title carries no number');
      // Floats stay numbered, per page — the per-page ('page' scope) machinery is intact and dormant only for sections.
      assert.ok(/Figure 1\./.test(content().textContent), 'page A figure numbers per-page (Figure 1)');

      // Page B (Beta): also unnumbered; its figure RESTARTS at Figure 1 (the float per-page reset still works).
      popTo(dom, '?page=beta');
      assert.strictEqual(content().querySelectorAll('.section-number').length, 0,
        'page B: section headings are unnumbered');
      assert.ok(/Figure 1\./.test(content().textContent),
        'page B figure RESTARTS per page (Figure 1, not Figure 2) — float per-page reset intact');

      // Cross-page cross-references resolve GLOBALLY (to ?page=owner#anchor). The section is unnumbered → the cross-reference
      // shows its TITLE ("Alpha One"); the figure is still numbered → "figure 1".
      const xrefTo = (href) => [...content().querySelectorAll('a')].find((a) => a.getAttribute('href') === href);
      const secXref = xrefTo('?page=alpha#sec:a1');
      const figXref = xrefTo('?page=alpha#fig:alpha');
      assert.ok(secXref && /Alpha One/i.test(secXref.textContent),
        'a cross-page <xref> to an UNnumbered section resolves to ?page=owner#anchor with the section TITLE ("Alpha One")');
      assert.ok(figXref && /figure 1/i.test(figXref.textContent),
        'a cross-page <xref> to a still-numbered figure shows "figure 1" + ?page=owner#anchor');
      console.log('PASS: #246/core — a website is unnumbered by default (sections no number; floats still per-page); cross-page section cross-reference shows the title');
    } finally {
      restoreDom(orig);
    }
  }

  // ── S2c: the per-page EDIT loop (editor adapter present) ──
  {
    const { dom, orig } = installDom();
    try {
      const stub = makeEditorStub();
      const root = await mountLiveWebsite('#root', MASTER, { editor: stub.editor, editDebounceMs: 0 });
      // The content region holds the editor's frame; the editor mounted with the FIRST page's SOURCE.
      const content = root.querySelector('[data-enscribe-content]');
      assert.ok(content.querySelector('.enscribe-edit-main [data-edit-pane="source"]'),
        'while editing, the content region holds the editor\'s frame');
      assert.ok(stub.last && /Welcome to the site/.test(stub.last.value),
        'the editor mounted with the current page (Home) SOURCE');
      assert.ok(content.querySelector('[data-edit-pane="preview"]').innerHTML.includes('Welcome to the site'),
        'the preview pane shows the rendered page');
      // The chrome is built around the edit pane (persistent).
      const headerBefore = root.querySelector('.enscribe-site-header');
      assert.ok(headerBefore, 'the chrome (top bar) wraps the edit pane');
      console.log('PASS: S2c — edit mode mounts the current page source + a rendered preview inside the chrome');

      // onChange re-renders the preview (standalone), debounced.
      stub.last.onChange('<section | Edited>\n\nBrand new content here.');
      await tick();
      assert.ok(root.querySelector('[data-edit-pane="preview"]').innerHTML.includes('Brand new content here'),
        'onChange(newSource) re-renders the preview (standalone)');
      console.log('PASS: S2c — onChange re-renders the preview');

      // Nav while editing: load the NEW page's source; the chrome persists; the prior editor re-mounts.
      const priorMount = stub.last;
      clickLink(dom, root, '?page=guide');
      assert.ok(stub.last !== priorMount && /Installation/.test(stub.last.value),
        'a ?page= nav loads the NEW page (Guide) source into the editor');
      assert.strictEqual(priorMount.destroyed, true, 'the prior page editor was destroyed on nav');
      assert.strictEqual(root.querySelector('.enscribe-site-header'), headerBefore,
        'the chrome (top bar) is the SAME element across the edit-mode nav (persistent)');
      console.log('PASS: S2c — nav-while-editing swaps the page source; chrome + editor adapter persist');
    } finally { restoreDom(orig); }
  }

  // ── #629: a file named while editing a page is fetched, next to the page, and its text shown ─────
  // As in a book and an article (master-document.md, "The files assembly reads"): after the pause the page fetches the
  // file with its own reader, and shows its text, with no flagged box. A change left before its pause (the author goes
  // to another page at once) is read as the editor closes: back on the page, the file's text is there.
  {
    const { dom, orig } = installDom();
    const fetched = [];
    const serve = global.fetch;
    global.fetch = async (u) => { fetched.push(String(u).split('?')[0]); return serve(u); };
    const preview = () => document.querySelector('[data-edit-pane="preview"]')?.innerHTML ?? '';
    const until = async (seen, what) => {
      for (let i = 0; i < 500 && !seen(); i++) await tick(10);
      assert.ok(seen(), `${what}: ${preview()}`);
    };
    const FLAGGED = /not preloaded|not fetched yet|enscribe-include-error/;
    try {
      const stub = makeEditorStub();
      const root = await mountLiveWebsite('#root', MASTER, { editor: stub.editor, editDebounceMs: 0 });
      const home = stub.last.value;
      stub.last.onChange(`${home}\n\n<include src=tide-gauges.emd />\n`);
      await until(() => preview().includes('tide gauges, from a file of their own'), "the page shows the included file's text");
      assert.ok(!FLAGGED.test(preview()), `no flagged box: ${preview()}`);
      assert.ok(fetched.some((u) => u.endsWith('/home.emd/tide-gauges.emd')), `the file is fetched next to the page: ${fetched.join(', ')}`);
      // A change left before its pause: name a file, go to another page at once, come back.
      stub.last.onChange(`${home}\n\n<include src=harbour-marks.emd />\n`);
      clickLink(dom, root, '?page=guide');
      await until(() => fetched.some((u) => u.endsWith('/home.emd/harbour-marks.emd')), 'the file named before leaving is fetched');
      await tick(20);
      clickLink(dom, root, '?page=home');
      await until(() => preview().includes('harbour marks, from a file named just before leaving'), 'back on the page, the file named before leaving is shown');
      assert.ok(!FLAGGED.test(preview()), `no flagged box back on the page: ${preview()}`);
    } finally { restoreDom(orig); }
    console.log('PASS: #629 — a file named while editing a website page is fetched next to it and shown; a change left before its pause is read as the editor closes');
  }

  // ── #434: the document tier reaches the WEBSITE editor (theme picker rewrites <config>) ──
  {
    // READ MODE (no editor): the document tier is ABSENT — a read-only website shows the reader tier alone.
    const { dom, orig } = installDom();
    try {
      const readRoot = await mountLiveWebsite('#root', MASTER);
      assert.ok(!readRoot.querySelector('[data-doc="theme"]'),
        'read-only website: no document tier (theme picker) — reader tier only (the read-only rule)');
      console.log('PASS: document tier — a read-only website shows the reader tier alone (no theme picker)');
    } finally { restoreDom(orig); }
  }
  {
    // EDIT MODE on an article page: the picker is present + wired, and choosing a theme rewrites the
    // page's <config> in the SOURCE buffer idempotently.
    const { dom, orig } = installDom();
    try {
      const stub = makeEditorStub();
      const root = await mountLiveWebsite('#root', MASTER, { editor: stub.editor, editDebounceMs: 0 });
      assert.ok(!root.querySelector('[data-doc]'), 'until the gear is opened the page is not read for its settings');
      await openGear();
      const themeSel = root.querySelector('.enscribe-settings-panel [data-doc="theme"]');
      assert.ok(themeSel, 'edit mode on an article page: the document tier (theme picker) is present in the gear');
      const docTier = root.querySelector('.enscribe-settings-tier--doc');
      assert.ok(docTier, 'the document tier is there on an editable article page');
      // The Home page carries no <config>; picking a theme INSERTS one, rewritten in the source buffer.
      themeSel.value = 'tufte';
      themeSel.dispatchEvent(new dom.window.Event('change'));
      assert.ok(/<config[^>]*\btheme=tufte\b/.test(stub.last.value),
        'picking a theme rewrites the page <config> in the source buffer (theme=tufte, visible in the source pane)');
      console.log('PASS: document tier — the website theme picker rewrites <config> in the source');

      // IN-PLACE idempotency: switching themes updates the SAME kwarg (never stacking a duplicate <config>).
      themeSel.value = 'modern';
      themeSel.dispatchEvent(new dom.window.Event('change'));
      assert.ok(/\btheme=modern\b/.test(stub.last.value) && !/theme=tufte/.test(stub.last.value),
        'switching to modern replaces the theme in place');
      assert.equal((stub.last.value.match(/<config/g) || []).length, 1,
        'the rewrite is idempotent — one <config>, no stacked duplicate kwargs');
      console.log('PASS: document tier — the <config> rewrite is in-place idempotent (no duplicate kwargs)');

      // #443: a website variant pick rewrites the page <config> AND reflects it in the edit preview by
      // stamping the shared root (see-what-you-set). It is leak-free by construction: every page switch
      // resets the root to the site-wide default (below), and so does loading the page again. Read mode itself
      // still honors the MASTER variant site-wide.
      const variantSel = root.querySelector('.enscribe-settings-panel [data-doc="theme-variant"]');
      variantSel.value = 'dark';
      variantSel.dispatchEvent(new dom.window.Event('change'));
      assert.ok(/theme-variant=dark/.test(stub.last.value), 'a variant pick rewrites <config theme-variant=dark> in the source');
      assert.equal(dom.window.document.documentElement.getAttribute('data-theme-variant'), 'dark',
        'the website variant pick STAMPS the root during edit so the preview reflects it (#443 see-what-you-set)');
      console.log('PASS: document tier — a website variant pick reflects in the edit preview (stamps the root, #443)');

      // ── #445: the EXPANDED document tier — family sections generated from the gear metadata ──
      // The tier renders one collapsible section per gear-carrying family (the single source's family
      // names), one control per gear-carrying key, and NO control for excluded keys (reserved / free-
      // text / non-display / book-only / website-only). Lockstep by construction: the assertions here
      // derive from gearControlSpecs(), the same list the markup generated from.
      {
        const specs = gearControlSpecs();
        const docTierEl = root.querySelector('.enscribe-settings-tier--doc');
        const famNames = [...docTierEl.querySelectorAll('.enscribe-settings-family > summary')].map((s) => s.textContent);
        const expectedFams = [...new Set(specs.map((e) => e.family))];
        assert.deepEqual(famNames, expectedFams,
          'the document tier renders one collapsible section per gear-carrying family, in single-source order');
        for (const spec of specs) {
          assert.ok(docTierEl.querySelector(`select[data-doc="${spec.key}"]`),
            `a control renders for gear key '${spec.key}'`);
        }
        assert.equal(docTierEl.querySelectorAll('select[data-doc]').length, specs.length,
          'exactly the gear-carrying keys get controls — no stray control');
        for (const key of ['strict-mode', 'quiet', 'parse-data-tables', 'heading-tags', 'toc-title',
          'bibliography-heading', 'bibliography-position', 'display-style', 'chapter-nav', 'sidebar', 'repo']) {
          assert.ok(!docTierEl.querySelector(`select[data-doc="${key}"]`),
            `excluded key '${key}' gets NO control (reserved / free-text / non-display / unseen-master scope)`);
        }
        // The info affordance carries the key's description from the single source (the self-contained
        // docs affordance — no per-key docs anchors exist and the chrome knows no docs-site URL).
        const figSpec = specs.find((e) => e.key === 'number-figures');
        const figRow = docTierEl.querySelector('select[data-doc="number-figures"]').closest('.enscribe-settings-row');
        const figInfo = figRow.querySelector('.enscribe-settings-info-body');
        assert.ok(figInfo && figInfo.textContent.includes(figSpec.description),
          'the per-control info affordance carries the single-source description (config-options-doc.js)');
        console.log('PASS: #445 — family sections + controls + exclusions generate from the gear metadata (lockstep)');
      }
      {
        // WRITE round-trip for the new controls, on the page the earlier picks left theme=modern +
        // theme-variant=dark in: a numbering toggle and an enum picker land IN THE SAME <config>,
        // leaving the non-selected kwargs untouched; the Default sentinel REMOVES its kwarg only.
        const figSel = root.querySelector('.enscribe-settings-panel select[data-doc="number-figures"]');
        figSel.value = 'false';
        figSel.dispatchEvent(new dom.window.Event('change'));
        assert.ok(/<config[^>]*\bnumber-figures=false\b/.test(stub.last.value),
          'a numbering toggle writes number-figures=false into the page <config>');
        const locSel = root.querySelector('.enscribe-settings-panel select[data-doc="toc-location"]');
        locSel.value = 'left';
        locSel.dispatchEvent(new dom.window.Event('change'));
        assert.ok(/\btoc-location=left\b/.test(stub.last.value), 'an enum picker writes toc-location=left');
        assert.ok(/\btheme=modern\b/.test(stub.last.value) && /\btheme-variant=dark\b/.test(stub.last.value),
          'the earlier theme/variant kwargs are untouched by the new writes (non-selected keys unchanged)');
        assert.equal((stub.last.value.match(/<config/g) || []).length, 1,
          'all document-tier writes share ONE <config> (no stacking)');

        // Default REMOVES the kwarg (the theme picker's shipped convention), leaving the others in place.
        figSel.value = '';
        figSel.dispatchEvent(new dom.window.Event('change'));
        assert.ok(!/number-figures/.test(stub.last.value), 'picking Default removes the number-figures kwarg');
        assert.ok(/\btoc-location=left\b/.test(stub.last.value) && /\btheme=modern\b/.test(stub.last.value),
          'removing one kwarg leaves the other pins untouched');
        console.log('PASS: #445 — new controls round-trip on the website surface (write; Default removes)');
        // (READ-BACK initialization — a pinned source reflecting into the controls at wire time,
        // including an out-of-set pin's one-off option — is covered on the standalone article surface
        // in live-article-shell.test.js, where the source carries the pins from mount. It is NOT
        // covered via page-nav-and-return here because a website edit session does not persist an
        // edited buffer across page navigation at all — showEditPage's onChange never writes back to
        // sourceBySlug — a pre-existing editing-loop property that equally discards keystrokes;
        // surfaced as a finding in the #445 slice report, not silently fixed here.)
      }

      // Navigating to a NON-article edit surface (a not-found page) takes the document tier out — reader tier
      // only — AND resets the root variant to the site-wide default, so the prior page's dark pick does not
      // leak (#443). The MASTER carries no variant, so the default clears the attribute.
      popTo(dom, '?page=__nope__');
      await openGear();
      assert.ok(!root.querySelector('.enscribe-settings-tier--doc'), 'a not-found (non-article) page has no document tier, also when the gear is opened');
      assert.ok(!dom.window.document.documentElement.getAttribute('data-theme-variant'),
        'switching pages resets the root variant to the site default — the prior page pick does not leak (#443)');
      console.log('PASS: document tier — gone on a non-article edit surface; the prior page variant does not leak (#443)');
    } finally { restoreDom(orig); }
  }
  // ── S2c regression: a pending preview re-render must NOT leak into the next page (debounce cancelled on nav) ──
  {
    const { dom, orig } = installDom();
    try {
      const stub = makeEditorStub();
      const root = await mountLiveWebsite('#root', MASTER, { editor: stub.editor, editDebounceMs: 50 });
      stub.last.onChange('<section | Home>\n\nUNIQUE-HOME-MARKER content.');   // type on Home …
      clickLink(dom, root, '?page=guide');                                     // … then nav BEFORE the 50ms debounce fires
      await tick(80);                                                          // let the (cancelled) timer window pass
      const preview = root.querySelector('[data-edit-pane="preview"]').innerHTML;
      assert.ok(!/UNIQUE-HOME-MARKER/.test(preview), 'a pending Home preview re-render does NOT leak into the Guide pane');
      assert.ok(/Installation/.test(preview), 'the Guide preview is intact');
      console.log('PASS: S2c — a pending preview re-render is cancelled on nav (no cross-page leak)');
    } finally { restoreDom(orig); }
  }

  // ── deep-link on first load + mountLiveShell dispatch ──
  {
    const { dom, orig } = installDom('https://example.com/site/?page=guide#sec:install');
    try {
      const root = await mountLiveWebsite('#root', MASTER);
      assert.ok(root.querySelector('[data-enscribe-content]').innerHTML.includes('Installation'), 'a ?page=guide#anchor deep-link mounts Guide');
      console.log('PASS: S2a — ?page=…#anchor deep-link mounts the right page on first load');
    } finally { restoreDom(orig); }
  }
  {
    const { dom, orig } = installDom();
    try {
      const root = await mountLiveShell('#root', 'master-website.emd');
      assert.ok(root.querySelector('.enscribe-site-header'), 'mountLiveShell dispatches type=website → mountLiveWebsite (chrome present)');
      console.log('PASS: S2a — mountLiveShell routes type=website → mountLiveWebsite');
    } finally { restoreDom(orig); }
  }
  // ── S2c: mountLiveShell builds the editor + dispatches a website to the edit loop (+ the no-factory throw) ──
  {
    const { dom, orig } = installDom();
    try {
      const stub = makeEditorStub();
      let builds = 0;
      const root = await mountLiveShell('#root', 'master-website.emd', { edit: true, editorFactory: () => { builds++; return stub.editor; } });
      assert.strictEqual(builds, 1, 'mountLiveShell builds the editor once for a website + ?edit');
      assert.ok(root.querySelector('[data-enscribe-content] [data-edit-pane="source"]'), 'the website edit pane renders via the shell');
      assert.ok(stub.last && /Welcome to the site/.test(stub.last.value), 'the editor mounted the first page source');
      console.log('PASS: S2c — mountLiveShell builds the editor + dispatches a website to the edit loop');
      // edit:true but NO editorFactory → throws, the SAME contract as book/article.
      await assert.rejects(
        mountLiveShell('#root', 'master-website.emd', { edit: true }),
        /editorFactory/,
        'website + ?edit with no editorFactory throws',
      );
      console.log('PASS: S2c — website + ?edit with no editorFactory throws (same as book/article)');
    } finally { restoreDom(orig); }
  }

  // ── #314 / #318 — THE PARITY EFFECT: a book page renders AS a book + cross-page cross-references in all 4 directions ──
  // The live #300, step 2 (#324): mountLiveWebsite now composes through composeSiteRegistry (the SAME core the
  // static build calls), so a BOOK page keeps BOOK numbering ("figure 2.1", NOT a flattened "figure 1") and a
  // cross-page <xref> reads its target's NATIVE number off ONE merged registry — resolved at render time, never
  // by re-reading finished HTML. Assert the display NUMBER + the scheme-normalized OWNER, never the raw href.
  {
    const { dom, orig } = installDom();
    try {
      const root = await mountLiveWebsite('#root', FILES['p314-master.emd']);
      const content = () => root.querySelector('[data-enscribe-content]');

      // (1) article→book: the article's cross-reference to the BOOK figure shows the book NATIVE number "figure 2.1" (the
      // composition signature — a flattened page-scope build would show "figure 1") + links to the book page.
      const aToB = xrefAnchor(content().innerHTML, 'fig:bookp');
      assert.ok(aToB, 'article page resolves its <xref @fig:bookp> (cross-page into the book)');
      assert.strictEqual(aToB.text, 'figure 2.1', `article→book shows the BOOK native "figure 2.1" (got "${aToB && aToB.text}") — NOT a flattened "figure 1"`);
      assert.strictEqual(ownerOfHref(aToB.href), 'bookp', 'article→book links to ?page=bookp');
      console.log(`PASS: #314 — article→book cross-reference shows the book NATIVE "${aToB.text}" (composition, not flattened) → ?page=bookp`);

      // ── #318: authored <a {slug}> internal LINKS resolve at RENDER TIME (one registry, ?page= scheme, no parse5) ──
      // On the default (artp) view. Assert on the OWNER (scheme-normalized) + the DISPLAY text, never a raw href. A
      // page-LINK is `?page=slug` with NO #fragment; a cross-page <xref> carries `#anchor`, so the fragment excludes it.
      const art = content();
      const pageLinks = [...art.querySelectorAll('a')]
        .map((a) => ({ owner: ownerOfHref(a.getAttribute('href')), frag: (a.getAttribute('href') || '').includes('#'), text: a.textContent.replace(/\s+/g, ' ').trim(), el: a }))
        .filter((l) => l.owner && !l.frag);
      // (a) resolvable → owner bookp, the authored label kept
      assert.ok(pageLinks.some((l) => l.owner === 'bookp' && l.text === 'the book page'),
        '<a bookp | the book page> resolves to a ?page=bookp link with its authored label');
      // (b) auto-label → an empty <a atlasp | > fills from the TARGET PAGE TITLE ("Atlas")
      assert.ok(pageLinks.some((l) => l.owner === 'atlasp' && l.text === 'Atlas'),
        '<a atlasp | > auto-labels from the target page title ("Atlas")');
      // (c) broken slug → DEGRADE: an xref-error marker, label kept, no live ?page= owner (always-renders, no throw)
      const deadLink = [...art.querySelectorAll('a.xref-error')].find((a) => /a dead link/.test(a.textContent));
      assert.ok(deadLink && !ownerOfHref(deadLink.getAttribute('href')),
        'a broken <a no-such-page> degrades to an inert xref-error marker (label kept, no live ?page= link)');
      // (d) NESTED-label slug link `<a bookp | go to <a atlasp | the atlas> here>`: BOTH the outer (?page=bookp)
      //     and the inner (?page=atlasp) resolve — the case the old serialized-HTML regex could NOT (it stopped at
      //     the inner </a>, leaving one link unresolved). The render-time tree-pass walks each <a> node, so both
      //     resolve. (HTML5 forbids a nested <a>, so jsdom HOISTS the inner anchor to a SIBLING on innerHTML — the
      //     two are siblings in the DOM, both resolved. The strict tree-level nesting PRESERVATION is asserted in
      //     cross-page-links.test.js, where the hast serializes <a …>see <a …>the atlas</a> here</a> intact.)
      assert.ok(pageLinks.some((l) => l.owner === 'atlasp' && l.text === 'the atlas'),
        'the nested INNER <a atlasp | the atlas> resolved (?page=atlasp) — the link the old regex left dead');
      assert.ok(pageLinks.some((l) => l.owner === 'bookp' && /go to/.test(l.text)),
        'the nested OUTER <a bookp | …> resolved (?page=bookp) too — both nested links resolve');
      console.log('PASS: #318 — <a {slug}> links resolve live: ?page= + auto-label + broken-degrade + nested-label (render-time, one registry, no re-parse)');

      // (2) the book PAGE renders AS a native book — chapter ROUTES (?page=bookp&chapter=one/two), not one
      //     collapsed book-part. Chapter-as-page: the chapter is the query, fully-qualified with the page slug.
      popTo(dom, '?page=bookp');
      const hrefs = [...content().querySelectorAll('a')].map((a) => a.getAttribute('href'));
      assert.ok(hrefs.includes('?page=bookp&chapter=one') && hrefs.includes('?page=bookp&chapter=two'),
        'the book page renders AS a book — its chapter routes (?page=bookp&chapter=one/two) are present (not flattened)');
      console.log('PASS: #314 — the book PAGE renders as a native book (its chapters ?chapter=one/two are navigable)');

      // (3) inside chapter one: the three OUTBOUND cross-reference directions resolve to native numbers + the right scheme.
      popTo(dom, '?page=bookp&chapter=one');
      const ch1 = content().innerHTML;
      const bToA = xrefAnchor(ch1, 'fig:artp');      // book→article: the article's native "figure 1"
      const bToB = xrefAnchor(ch1, 'fig:atlasp');    // book→book: the OTHER book's native "figure 1.1"
      const within = xrefAnchor(ch1, 'fig:bookp');   // within-book CROSS-chapter (fig:bookp is in chapter two)
      assert.ok(bToA && bToA.text === 'figure 1' && ownerOfHref(bToA.href) === 'artp',
        `book→article shows the article native "figure 1" → ?page=artp (got ${JSON.stringify(bToA)})`);
      assert.ok(bToB && bToB.text === 'figure 1.1' && ownerOfHref(bToB.href) === 'atlasp',
        `book→book shows the OTHER book's native "figure 1.1" → ?page=atlasp (got ${JSON.stringify(bToB)})`);
      // xrefAnchor reads the raw innerHTML, where the href's `&` serializes as the entity `&amp;` (getAttribute
      // would decode it — as the rail assertion above shows). Decode it to compare the functional URL.
      assert.ok(within && within.text === 'figure 2.1' && within.href.replace(/&amp;/g, '&') === '?page=bookp&chapter=two#fig:bookp',
        `within-book cross-chapter cross-reference shows "figure 2.1" + the owning chapter route + section (?page=bookp&chapter=two#fig:bookp) (got ${JSON.stringify(within)})`);
      console.log('PASS: #314 — book→article "figure 1"→?page=artp · book→book "figure 1.1"→?page=atlasp · within-book cross-chapter "figure 2.1"→?page=bookp&chapter=two#fig:bookp');

      // (4) navigating within the book to chapter two: the figure carries its BOOK native label "Figure 2.1".
      popTo(dom, '?page=bookp&chapter=two');
      assert.ok(/Figure\s*2\.1\b/.test(content().textContent),
        'the book figure carries its BOOK native label "Figure 2.1" (chapter-scoped), not a page-scope "Figure 1"');
      console.log('PASS: #314 — the book figure is "Figure 2.1" (book numbering) on its chapter view');
    } finally {
      restoreDom(orig);
    }
  }

  // ── #433: a book <item src>'s TRAILING interstitial splices into the book's LAST chapter (LIVE parity
  //    with the static build). A cross-page <xref> from an article page into the interstitial figure must
  //    resolve to the book's chapter route — proving the interstitial's id was HARVESTED (Phase 1) as
  //    owned by a real chapter page, not dropped. (The static build proves the render half; this the live.)
  {
    const { dom, orig } = installDom();
    try {
      const master = [
        '<meta type=website>', '<title | BI>', '</meta>', '',
        '<nav>',
        '<item src=bi433 | Book>',
        'Interstitial LIVEINTER content after the book item.',
        '<figure #fig:liveinter | Live interstitial.>',
        '<item src=bi433-other | Other>',
        '</nav>',
      ].join('\n');
      const root = await mountLiveWebsite('#root', master);
      clickLink(dom, root, '?page=other');
      const html = root.querySelector('[data-enscribe-content]').innerHTML;
      const m = html.match(/href="([^"]*#fig:liveinter)"/);
      assert.ok(m, '#433 (live): the cross-page <xref> into the book interstitial resolves to a real href (harvested, not dropped)');
      // The book page's slug is "bi-book" (its own <meta title>), and the interstitial owns the LAST chapter
      // ("two") — the cross-reference routes to that chapter page, proving Phase-1 harvest owned the interstitial's id there.
      assert.ok(/page=bi-book\b/.test(m[1]) && /chapter=two\b/.test(m[1]),
        `#433 (live): it routes to the book's LAST chapter page (?page=bi-book&chapter=two#fig:liveinter) — got "${m[1]}"`);
      console.log('PASS: #433 (live) — a book-item interstitial is harvested + rendered; its cross-page cross-reference resolves to the chapter page');
    } finally { restoreDom(orig); }
  }

  // ── A link to a place on the live surface: `<a page#place>` and `<a href=#place>` reach the page, or a book's
  //    chapter, that holds the place — the same answer as the static build (siteOwnerOf; spec-internal-links.md) ──
  {
    const { dom, orig } = installDom();
    try {
      const master = ['<meta type=website>', '<title | PL>', '</meta>', '', '<nav>', '<item src=pl-from | From>', '<item src=bi433 | Book>', '<item src=pl-to | To>', '</nav>'].join('\n');
      const root = await mountLiveWebsite('#root', master);
      const links = [...root.querySelector('[data-enscribe-content]').querySelectorAll('a')];
      const hrefOf = (words) => links.find((a) => a.textContent === words)?.getAttribute('href');
      assert.strictEqual(hrefOf('the row'), '?page=to#row-pdf', '<a page#place> → the page\'s route and the place');
      assert.strictEqual(hrefOf('the same row'), '?page=to#row-pdf', '<a href=#place> → the page that holds the place');
      assert.strictEqual(hrefOf('the second section'), '?page=bi-book&chapter=two#sec:second', '<a href=#place> → the book\'s chapter that holds it');
      assert.strictEqual(hrefOf('it again'), '?page=bi-book&chapter=two#sec:second', '<a page#place> → the book\'s chapter that holds it');
      console.log('PASS: a link to a place (live) — both forms reach the page, or the book\'s chapter, that holds the place');
    } finally { restoreDom(orig); }
  }

  // ── #unify — a BOOK page in EDIT mode edits PER-CHAPTER (the gap audit P1 fixed; the test 5.1 whose absence let it survive) ──
  // Before the unification, mountLiveWebsite's edit route was book-blind: a book page fell to the single-unit
  // renderPageStandalone, which renders the UNASSEMBLED master (empty chapters, no rail). The S2c edit tests
  // above exercise only ARTICLE pages, and the per-chapter book edit was tested only via mountLiveBook DIRECTLY
  // (a route the SPA never takes) — so this combination (a book PAGE inside a website, in edit mode) had ZERO
  // coverage. Assert the fix end-to-end: the per-chapter edit view (rail + the editor's frame + ASSEMBLED
  // chapter prose in the preview + the chapter's OWN source in the editor), a ?chapter= change switching the
  // editable chapter, and an edit round-tripping into the preview.
  {
    const { dom, orig } = installDom();
    const stub = makeEditorStub();
    try {
      const root = await mountLiveWebsite('#root', FILES['p314-master.emd'], { editor: stub.editor, editDebounceMs: 0 });
      const content = () => root.querySelector('[data-enscribe-content]');
      const preview = () => content().querySelector('[data-edit-pane="preview"]');
      // Navigate to the BOOK page in edit mode, then into chapter ONE (the ?chapter= route).
      popTo(dom, '?page=bookp');
      popTo(dom, '?page=bookp&chapter=one');
      // (1) the per-chapter EDIT view is reached — the editor's frame + the book's chapter rail (NOT the empty master).
      assert.ok(content().querySelector('main.enscribe-body .enscribe-edit-main'),
        'a book page shows the per-chapter editor inside the book\'s own layout, not the article fallback');
      const railHrefs = [...content().querySelectorAll('a')].map((a) => a.getAttribute('href'));
      assert.ok(railHrefs.includes('?page=bookp&chapter=one') && railHrefs.includes('?page=bookp&chapter=two'),
        'the editable book carries its chapter rail (?chapter=one/two routes) — NOT the rail-less empty master');
      // (2) the editor mounted with THIS CHAPTER's source (Chapter One), NOT the book master (<meta type=book>).
      assert.ok(stub.last && /Chapter One/.test(stub.last.value),
        `the editor holds chapter ONE's source (got: ${JSON.stringify(stub.last && stub.last.value.slice(0, 36))})`);
      assert.ok(!/type=book/.test(stub.last.value),
        'the editor is NOT mounted with the unassembled book master — that was the bug');
      // (3) the PREVIEW pane holds the ASSEMBLED chapter prose — the empty-master degrade rendered nothing here.
      assert.ok(/Chapter One/.test(preview().textContent),
        'the preview pane renders the ASSEMBLED chapter content (Chapter One), not an empty book skeleton');
      // (4) typing in the editor round-trips into THAT chapter's preview (debounce 0 → ready after a tick).
      const press = (mode) => root.querySelector(`button[data-enscribe-mode="${mode}"]`).click();
      stub.last.onChange('<section | Chapter One>\n\nUNIFY-EDIT-MARKER');
      press('view');   // the text is drawn at once when View is pressed
      assert.ok(/UNIFY-EDIT-MARKER/.test(preview().textContent),
        'an edit to the chapter source re-renders that chapter\'s preview (round-trip), like the article edit');
      // (5) a ?chapter= change switches the EDITABLE chapter — the editor re-mounts with chapter TWO's source.
      press('edit');
      const priorMount = stub.last;
      popTo(dom, '?page=bookp&chapter=two');
      assert.ok(stub.last !== priorMount && /Chapter Two/.test(stub.last.value),
        'a ?chapter= change switches the editable chapter (editor re-mounts with chapter TWO source)');
      assert.strictEqual(priorMount.destroyed, true, 'the prior chapter editor was destroyed on the chapter switch (no leak)');
      console.log('PASS: #unify — a book PAGE edits PER-CHAPTER in the website (rail + assembled preview + per-chapter source + ?chapter= switch + round-trip)');
    } finally { restoreDom(orig); }
  }

  console.log('All live website render (#246 S2a engine + S2b chrome + #314 composition) browser-entry checks passed.');
}
