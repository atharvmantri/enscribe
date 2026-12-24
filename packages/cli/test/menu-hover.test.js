// A group's menu in a website's top bar (notes/specs/master-document.md, "A group's menu"; reply 46): where a pointer
// can hover, the list shows while the pointer is over the group's name or the list, and the pointer can move from
// the name down into the list without the list closing on the way. Tab does not open it; Enter opens it and Escape
// closes it, giving the focus back to the name; a tap opens it on a phone; a page alone in the bar stays a link. In a
// real browser; skipped by the one rule for a test with no browser (#874; delivery-browser.mjs, browserToUse).

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { browserToUse, openBrowser } from './delivery-browser.mjs';

const CLI = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'enscribe.js');
const MASTER = `<meta type=website>
<title | Hover>
</meta>

<nav>
<item src="home" +homepage | Home>
<nav-group +dropdown title="Guides">
<item src="first" | The first guide>
<item src="second" | The second guide>
</nav-group>
<item src="notes" | Notes>
</nav>
`;
const PAGES = { home: 'The home page.', first: 'The first guide.', second: 'The second guide.', notes: 'A page alone in the bar.' };
const STEPS = 12;

export async function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-menu-hover-'));
  let browser = null;
  try {
    writeFileSync(join(dir, 'site.emd'), MASTER, 'utf8');
    for (const [name, words] of Object.entries(PAGES)) writeFileSync(join(dir, `${name}.emd`), `<meta title="${name}" />\n\n${words}\n`, 'utf8');
    const r = spawnSync(process.execPath, [CLI, 'build', 'site.emd', '-o', 'out'], { encoding: 'utf8', cwd: dir });
    assert.equal(r.status, 0, r.stderr);
    const use = await browserToUse();
    if (!use) {
      console.log('SKIP: menu-hover in a real browser — no browser to run in (#874).');
      console.log('      Human check: on a laptop, a group\'s list in the top bar shows while the pointer is over its name, and stays while the pointer moves down into it.');
      return;
    }
    // A laptop's browser, which says it has a mouse; the phone below gets a browser of its own, which does not.
    browser = await openBrowser(use.driver, use.executable, { mouse: true });
    const url = pathToFileURL(join(dir, 'out', 'index.html')).href;
    // Whether the list is drawn. A closed <details> keeps its content's boxes but does not draw them (its
    // ::details-content is content-visibility: hidden), so a box alone does not say it: checkVisibility does.
    const shown = () => {
      const panel = document.querySelector('.enscribe-site-dropdown-panel');
      return !!panel && panel.checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true, opacityProperty: true });
    };
    const faults = [];

    // A laptop: the pointer hovers.
    const p = await browser.page(false);
    await p.setViewport({ width: 1200, height: 800 });
    await p.goto(url);
    const place = await p.eval(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, top: b.top, bottom: b.bottom }; };
      const name = document.querySelector('.enscribe-site-dropdown-toggle');
      const item = document.querySelector('.enscribe-site-dropdown-item');
      const lone = [...document.querySelectorAll('.enscribe-site-nav-link')].find((a) => a.textContent.trim() === 'Notes');
      return { name: box(name), item: item ? (() => { const d = item.closest('details'); d.setAttribute('open', ''); const b = box(item); d.removeAttribute('open'); return b; })() : null, loneIsLink: !!lone && lone.localName === 'a' && !lone.closest('details') };
    });
    if (await p.eval(shown)) faults.push('before the pointer comes, the list already shows');
    if (!place.loneIsLink) faults.push('the page alone in the bar is not a plain link');
    await p.mouseMove(place.name.x, place.name.y, 4);
    if (!(await p.eval(shown))) faults.push('with the pointer over the group\'s name, its list does not show');
    // From the name's middle down to the first item's middle, one small step at a time: the list must show at each.
    const hidden = [];
    for (let i = 1; i <= STEPS; i++) {
      const y = place.name.y + ((place.item.y - place.name.y) * i) / STEPS;
      await p.mouseMove(place.name.x + ((place.item.x - place.name.x) * i) / STEPS, y, 1);
      if (!(await p.eval(shown))) hidden.push(Math.round(y));
    }
    if (hidden.length) faults.push(`moving down from the name into the list, the list was gone at y = ${hidden.join(', ')} (the name ends at ${Math.round(place.name.bottom)}, the first item starts at ${Math.round(place.item.top)})`);
    await p.mouseMove(place.name.x, 700, 4);
    if (await p.eval(shown)) faults.push('after the pointer leaves the menu, the list still shows');

    // The keyboard: Tab does not open a list; Enter opens it; Escape closes it and gives the focus back to the name.
    await p.eval(() => document.querySelector('.enscribe-site-nav a, .enscribe-site-nav summary')?.focus());
    let tabbed = false;
    for (let i = 0; i < 6 && !tabbed; i++) {
      await p.press('Tab');
      tabbed = await p.eval(() => document.activeElement?.classList.contains('enscribe-site-dropdown-toggle'));
    }
    if (!tabbed) faults.push('Tab never reaches the group\'s name');
    else {
      if (await p.eval(shown)) faults.push('Tab onto the group\'s name opens its list');
      await p.press('Enter');
      if (!(await p.eval(shown))) faults.push('Enter on the group\'s name does not open its list');
      await p.press('Escape');
      const after = await p.eval(() => ({ open: !!document.querySelector('details.enscribe-site-dropdown[open]'), focus: document.activeElement?.classList.contains('enscribe-site-dropdown-toggle') }));
      if (after.open) faults.push('Escape does not close the list');
      if (!after.focus) faults.push('after Escape, the focus is not on the group\'s name');
    }

    // A phone: nothing hovers; a tap opens the list.
    await browser.close();
    browser = await openBrowser(use.driver, use.executable);
    const q = await browser.page(false, { phone: true });
    await q.goto(url);
    if (await q.eval(shown)) faults.push('on a phone, the list shows before a tap');
    await q.tap('.enscribe-site-dropdown-toggle');
    if (!(await q.eval(shown))) faults.push('on a phone, a tap on the group\'s name does not open its list');

    assert.deepEqual(faults, [], `a group's menu in the top bar:\n  ${faults.join('\n  ')}`);
    console.log(`PASS: menu-hover — a group's list shows on hover and stays while the pointer moves down into it (${STEPS} steps), hides when the pointer leaves; Tab does not open it, Enter does, Escape closes it and gives the focus back; a tap opens it on a phone; a page alone stays a link (Tier 2)`);
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
