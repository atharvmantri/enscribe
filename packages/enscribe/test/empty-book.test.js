// #931 — a book with no chapters yet is built on every surface (principles.md, "Structure never fails the build").
// The separate pages and the live book follow one rule: the cover is shown, even with the cover setting off; it says
// the book has no chapters yet, where it would ask the reader to choose one; it draws no empty list of chapters or
// contents; the book's own words before any chapter show on it; and the run warns once, at the book's <meta>.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages, buildLiveBook, renderLiveCoverView, renderLiveChapterView, resolveRoute } from '../src/interpreter/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSS = readFileSync(join(__dirname, '..', 'src', 'interpreter', 'assets', 'default.css'), 'utf8');
const SHELF = (config) => `<meta type=book title="Tea Shelf" />\n\n${config ? `<config ${config} />\n\n` : ''}The shelf holds no chapters yet.\n`;
const LEDE_NONE = 'This book has no chapters yet.';
const LEDE_CHOOSE = 'Select a chapter to begin reading.';
const RAIL = '<nav class="enscribe-toc enscribe-chapter-rail"';
const CONTENTS = '<nav class="enscribe-contents"';
const RULE = 'book-navigation:no-chapters';

function numbered(config, source = SHELF(config)) {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ value: source, path: 'shelf.emd' });
  return { proc, file, numbered: proc.runSync(proc.parse(file), file) };
}

// #946 — a book with a preface or an appendix but no chapter. With the cover off, the words written before the first
// part lead that part, right after its title: the page the book opens on. With the cover on, they stay on the cover.
const NOTES = (part, config) => `<meta type=book title="Tea Notes" />\n\n${config ? `<config ${config} />\n\n` : ''}`
  + `These notes come before any part.\n\n<${part.tag} | ${part.title}>\n\nIts own words come here.\n`;
const PARTS = [{ tag: 'preface', title: 'Preface', page: 'preface.html' },
  { tag: 'appendix', title: 'Water temperatures', page: 'water-temperatures.html' }];
const LOOSE = 'These notes come before any part.';
const OWN = 'Its own words come here.';

function wordsBeforeTheFirstPart() {
  for (const part of PARTS) {
    // ── Cover off: the separate pages ──
    const s = numbered(null, NOTES(part, 'cover=false'));
    const pages = publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS });
    assert.deepEqual([...pages.keys()].sort(), ['index.html', part.page].sort(), `${part.tag}, cover off: the redirect and the part`);
    assert.ok(pages.get('index.html').includes(`url=${part.page}`), `${part.tag}, cover off: index.html opens the ${part.tag}`);
    const page = pages.get(part.page);
    const at = page.indexOf(LOOSE);
    assert.ok(at >= 0, `${part.tag}, cover off: the words before the first part show on the ${part.tag}'s page`);
    assert.ok(page.indexOf('<book-part-title>') >= 0 && page.indexOf('<book-part-title>') < at && at < page.indexOf(OWN),
      `${part.tag}, cover off: after its heading, before its own words`);
    assert.equal(warnings(s.file).length, 0, `${part.tag}, cover off: no warning that the book has no chapters`);

    // ── Cover off: the live book ──
    const l = numbered(null, NOTES(part, 'cover=false'));
    const model = buildLiveBook({ numbered: l.numbered, file: l.file });
    assert.deepEqual(resolveRoute('', '', model), { cover: false, index: 0, anchor: null }, `${part.tag}, live: opens on the ${part.tag}`);
    assert.ok(renderLiveChapterView(model, 0, { proc: l.proc, file: l.file }).includes(LOOSE), `${part.tag}, live: the words show on it`);

    // ── Cover on: the words stay on the cover ──
    const c = numbered(null, NOTES(part, ''));
    const covered = publishBookPages({ numbered: c.numbered, file: c.file, proc: c.proc, defaultCss: DEFAULT_CSS });
    assert.ok(covered.get('index.html').includes(LOOSE), `${part.tag}, cover on: the words show on the cover`);
    assert.ok(!covered.get(part.page).includes(LOOSE), `${part.tag}, cover on: and not on the ${part.tag}'s page`);
  }

  // ── A preface and an appendix: the front comes first (COVER_OFF_LEAD_REGIONS), and a figure in the words is numbered
  // as the preface's own figures are, before them ──
  const both = numbered(null, '<meta type=book title="Tea Notes" />\n\n<config cover=false />\n\n'
    + `${LOOSE}\n\n<fig #fig:kettle src=kettle.png | A kettle.>\n\n<preface | Preface>\n\nWhy tea.\n\n`
    + '<fig #fig:cup src=cup.png | A cup.>\n\n<appendix | Water temperatures>\n\nNinety degrees.\n');
  const bothPages = publishBookPages({ numbered: both.numbered, file: both.file, proc: both.proc, defaultCss: DEFAULT_CSS });
  assert.ok(bothPages.get('index.html').includes('url=preface.html'), 'a preface and an appendix: index.html opens the preface');
  assert.ok(bothPages.get('preface.html').includes(LOOSE), 'a preface and an appendix: the words lead the preface');
  assert.ok(!bothPages.get('water-temperatures.html').includes(LOOSE), 'a preface and an appendix: and not the appendix');
  const caption = (html, id) => (html.match(new RegExp(`<figure[^>]*id="${id}"[\\s\\S]*?</figcaption>`)) ?? ['(absent)'])[0];
  assert.match(caption(bothPages.get('preface.html'), 'fig:kettle'), /Figure 1\./, 'the figure in the words is Figure 1');
  assert.match(caption(bothPages.get('preface.html'), 'fig:cup'), /Figure 2\./, 'the preface\'s own figure is Figure 2');
  console.log('PASS: #946 — a cover-off book with a preface or an appendix but no chapter: the words before it lead that part, built and live; the front first; a figure in them numbered first');
}
/** The run's warnings that the book has no chapters (`file.message(…, 'book-navigation:no-chapters')`). */
const warnings = (file) => file.messages.filter((m) => `${m.source}:${m.ruleId}` === RULE);

export function run() {
  for (const [label, config] of [['cover on', ''], ['cover off', 'cover=false'], ['cover off, with a contents', 'cover=false toc']]) {
    // ── The separate pages ──
    const s = numbered(config);
    const pages = publishBookPages({ numbered: s.numbered, file: s.file, proc: s.proc, defaultCss: DEFAULT_CSS });
    assert.deepEqual([...pages.keys()], ['index.html'], `${label}: the separate pages are the cover alone`);
    const cover = pages.get('index.html');
    assert.ok(cover.includes(LEDE_NONE) && !cover.includes(LEDE_CHOOSE), `${label}: the cover says the book has no chapters yet`);
    assert.ok(!cover.includes(RAIL) && !cover.includes(CONTENTS), `${label}: no empty list of chapters or contents`);
    assert.ok(cover.includes('The shelf holds no chapters yet.'), `${label}: the book's own words show on the cover`);
    const said = warnings(s.file);
    assert.equal(said.length, 1, `${label}: one warning (got ${JSON.stringify(s.file.messages.map((m) => `${m.source}:${m.ruleId} ${m.reason}`))})`);
    assert.equal(said[0].line, 1, `${label}: at the book's <meta>`);

    // ── The live book ──
    const l = numbered(config);
    const model = buildLiveBook({ numbered: l.numbered, file: l.file });
    assert.equal(model.bookNav.cover, true, `${label}: the live book shows its cover`);
    assert.deepEqual(resolveRoute('', '', model), { cover: true }, `${label}: the live book opens on its cover`);
    const view = renderLiveCoverView(model, { proc: l.proc, file: l.file });
    assert.ok(view.includes(LEDE_NONE) && !view.includes(LEDE_CHOOSE), `${label}, live: the cover says the book has no chapters yet`);
    assert.ok(!view.includes(RAIL) && !view.includes(CONTENTS), `${label}, live: no empty list of chapters or contents`);
    assert.ok(view.includes('The shelf holds no chapters yet.'), `${label}, live: the book's own words show on the cover`);
    assert.equal(warnings(l.file).length, 1, `${label}, live: one warning`);
  }
  console.log('PASS: #931 — a book with no chapters: its cover on every surface, saying so, with one warning at its <meta> (cover on, off, with a contents)');
  wordsBeforeTheFirstPart();
}
