// A group's menu in a website's top bar (notes/specs/master-document.md, "A group's menu"; reply 46). In a real
// browser, with a mouse: the list opens when the pointer comes onto the group, as a click opens it, and stays while
// the pointer moves down into it or leaves the name sideways for a moment; it closes a short time after the pointer
// leaves; Escape closes it with the pointer still on it; a click on the name keeps it open; one list is open at a
// time. With the keyboard: Tab does not open it, Enter does, Escape closes it and gives the focus back. On a phone a
// tap opens it. A page alone in the bar stays a link. Skipped by the one rule for a test with no browser (#874;
// delivery-browser.mjs, browserToUse).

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
<nav-group +dropdown title="More">
<item src="third" | A third page>
</nav-group>
<item src="notes" | Notes>
</nav>
`;
const PAGES = { home: 'The home page.', first: 'The first guide.', second: 'The second guide.', third: 'A third page.', notes: 'A page alone in the bar.' };
const STEPS = 12;
const PAST_THE_WAIT = 450;   // longer than the 300 ms the list waits before it closes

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
      console.log('      Human check: on a laptop, a group\'s list in the top bar opens when the pointer comes onto its name, and stays while the pointer moves down into it.');
      return;
    }
    browser = await openBrowser(use.driver, use.executable);
    const url = pathToFileURL(join(dir, 'out', 'index.html')).href;
    // Which groups' lists are drawn ('Guides', 'More'). A closed <details> keeps its content's boxes but does not
    // draw them, so a box alone does not say it: checkVisibility does.
    const drawn = () => [...document.querySelectorAll('details.enscribe-site-dropdown')]
      .filter((d) => d.querySelector('.enscribe-site-dropdown-panel').checkVisibility({ contentVisibilityAuto: true, visibilityProperty: true, opacityProperty: true }))
      .map((d) => d.querySelector('summary').textContent.trim());
    const wait = (ms) => new Promise((done) => setTimeout(done, ms));
    const faults = [];
    const expect = async (page, want, what) => {
      const got = await page.eval(drawn);
      if (got.join(',') !== want.join(',')) faults.push(`${what}: drawn ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
    };
    // A list that closes after the wait: asked until it is closed, for up to two seconds, so a busy machine does
    // not make the test fail (a list that stays is a fault all the same).
    const closesSoon = async (page, what) => {
      for (const start = Date.now(); Date.now() - start < 2000; await wait(50)) if ((await page.eval(drawn)).length === 0) return;
      faults.push(`${what}: drawn ${JSON.stringify(await page.eval(drawn))} two seconds on, wanted none`);
    };

    // A laptop: a mouse.
    const p = await browser.page(false);
    await p.setViewport({ width: 1200, height: 800 });
    await p.goto(url);
    const at = await p.eval(() => {
      const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, right: b.right, bottom: b.bottom }; };
      const [guides, more] = document.querySelectorAll('details.enscribe-site-dropdown');
      guides.setAttribute('open', '');
      const item = box(guides.querySelector('.enscribe-site-dropdown-item'));
      const panel = box(guides.querySelector('.enscribe-site-dropdown-panel'));
      guides.removeAttribute('open');
      const lone = [...document.querySelectorAll('.enscribe-site-nav-link')].find((a) => a.textContent.trim() === 'Notes');
      return { guides: box(guides.querySelector('summary')), more: box(more.querySelector('summary')), item, panel, loneIsLink: !!lone && lone.localName === 'a' && !lone.closest('details') };
    });
    if (!at.loneIsLink) faults.push('the page alone in the bar is not a plain link');
    await expect(p, [], 'before the pointer comes');
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await expect(p, ['Guides'], 'with the pointer on the group\'s name');
    // Down from the name's middle to the first item's middle, one small step at a time: the list is there at each.
    const lost = [];
    for (let i = 1; i <= STEPS; i++) {
      const y = at.guides.y + ((at.item.y - at.guides.y) * i) / STEPS;
      await p.mouseMove(at.guides.x + ((at.item.x - at.guides.x) * i) / STEPS, y, 1);
      if ((await p.eval(drawn))[0] !== 'Guides') lost.push(Math.round(y));
    }
    if (lost.length) faults.push(`moving down from the name into the list, the list was gone at y = ${lost.join(', ')}`);
    // A pause in the gap between the name and the list, longer than the wait: the list is still there.
    await p.mouseMove(at.guides.x, at.guides.bottom + 3, 2);
    await wait(PAST_THE_WAIT);
    await expect(p, ['Guides'], 'after a pause in the gap below the name');
    // Out of the name sideways, just past its edge into the bar's gap before the next item (as a diagonal from a
    // short name to a wide list goes), then down into the list, without a pause.
    await p.mouseMove(at.guides.x, at.guides.y, 2);
    await p.mouseMove(at.guides.right + 6, at.guides.y, 1);
    await p.mouseMove(at.guides.right + 6, at.item.y, 1);
    await expect(p, ['Guides'], 'after leaving the name sideways and coming down into the list');
    // Away from the menu: closed once the wait is over.
    await p.mouseMove(at.guides.x, 700, 4);
    await closesSoon(p, 'after the pointer has left the menu');

    // Escape closes the list with the pointer still on the name; it opens again only after the pointer comes back.
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await expect(p, ['Guides'], 'back on the name');
    await p.press('Escape');
    await expect(p, [], 'after Escape, with the pointer still on the name');
    await p.mouseMove(at.guides.x + 2, at.guides.y + 1, 2);
    await expect(p, [], 'after Escape, the pointer moving within the name');
    await p.mouseMove(at.guides.x, 700, 4);
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await expect(p, ['Guides'], 'after Escape, the pointer gone and back');
    // Escape with the focus elsewhere (a reader typing, the pointer resting on a name) closes the list and leaves
    // the focus where it was.
    await p.eval(() => { const b = document.querySelector('.content, main'); b.setAttribute('tabindex', '-1'); b.focus(); });
    await p.press('Escape');
    await expect(p, [], 'after Escape with the focus elsewhere');
    if (await p.eval(() => document.activeElement?.classList.contains('enscribe-site-dropdown-toggle'))) faults.push('Escape with the focus elsewhere took the focus to the group\'s name');
    // Enter on the name of a list the hover opened (a keyboard's click) closes it, as on any open list.
    await p.mouseMove(at.guides.x, 700, 4);
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await p.eval(() => document.querySelector('details.enscribe-site-dropdown > summary').focus());
    await p.press('Enter');
    await expect(p, [], 'after Enter on the name of a list the hover opened');
    await p.mouseMove(at.guides.x, 700, 4);
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await expect(p, ['Guides'], 'the pointer gone and back after Enter');

    // A mouse's click on the name of a list the hover opened keeps it open, also after the pointer leaves.
    await p.mouseClick(at.guides.x, at.guides.y);
    await p.mouseMove(at.guides.x, 700, 4);
    await wait(PAST_THE_WAIT);
    await expect(p, ['Guides'], 'after a click on the name, and the pointer gone');
    await p.eval(() => document.querySelector('main, .content, body').click());
    await expect(p, [], 'after a click elsewhere');

    // One list at a time: moving from one group onto the next opens the next and closes the first.
    await p.mouseMove(at.guides.x, at.guides.y, 4);
    await p.mouseMove(at.more.x, at.more.y, 4);
    await expect(p, ['More'], 'moving from one group onto the next');
    await p.mouseMove(at.more.x, 700, 4);
    await closesSoon(p, 'after the pointer left the next group');

    // The keyboard: Tab does not open a list; Enter opens it; Escape closes it and gives the focus back to the name.
    await p.eval(() => document.querySelector('.enscribe-site-nav a, .enscribe-site-nav summary')?.focus());
    let tabbed = false;
    for (let i = 0; i < 6 && !tabbed; i++) {
      await p.press('Tab');
      tabbed = await p.eval(() => document.activeElement?.classList.contains('enscribe-site-dropdown-toggle'));
    }
    if (!tabbed) faults.push('Tab never reaches a group\'s name');
    else {
      await expect(p, [], 'Tab onto a group\'s name');
      await p.press('Enter');
      if ((await p.eval(drawn)).length !== 1) faults.push('Enter on a group\'s name does not open its list');
      await p.press('Escape');
      const after = await p.eval(() => ({ open: !!document.querySelector('details.enscribe-site-dropdown[open]'), focus: document.activeElement?.classList.contains('enscribe-site-dropdown-toggle') }));
      if (after.open) faults.push('Escape does not close the list opened by Enter');
      if (!after.focus) faults.push('after Escape, the focus is not on the group\'s name');
    }

    // A phone: a finger; a tap opens the list, and a second tap closes it.
    const q = await browser.page(false, { phone: true });
    await q.goto(url);
    await expect(q, [], 'on a phone, before a tap');
    // A finger that comes onto a name without tapping (as when it scrolls across the bar) is not a hover.
    // The state is asked, not the drawing: an event made by the test opens the list in the same moment, before the
    // browser has drawn it.
    await q.eval(() => document.querySelector('.enscribe-site-dropdown-toggle').dispatchEvent(new PointerEvent('pointerover', { pointerType: 'touch', bubbles: true })));
    if (await q.eval(() => !!document.querySelector('details.enscribe-site-dropdown[open]'))) faults.push('on a phone, a finger coming onto a name without a tap opened its list');
    await q.tap('.enscribe-site-dropdown-toggle');
    await expect(q, ['Guides'], 'on a phone, after a tap on the name');
    await q.tap('.enscribe-site-dropdown-toggle');
    await expect(q, [], 'on a phone, after a second tap on the name');

    assert.deepEqual(faults, [], `a group's menu in the top bar:\n  ${faults.join('\n  ')}`);
    console.log(`PASS: menu-hover — a mouse opens a group's list on its name; it stays while the pointer moves down into it (${STEPS} steps), pauses in the gap or leaves the name sideways, closes after the pointer leaves, closes on Escape under the pointer without taking the focus from elsewhere, stays after a click on the name, closes on Enter, and one list is open at a time; Tab does not open it, Enter does, Escape closes it; a tap opens and closes it on a phone, and a finger that does not tap opens nothing; a page alone stays a link (Tier 2)`);
  } finally {
    if (browser) await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}
