// #931 — a book with no chapters yet is built on every surface (principles.md, "Structure never fails the build").
// The separate pages and the live book follow one rule: the cover is shown, even with the cover setting off; it says
// the book has no chapters yet, where it would ask the reader to choose one; it draws no empty list of chapters or
// contents; the book's own words before any chapter show on it; and the run warns once, at the book's <meta>.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, publishBookPages, buildLiveBook, renderLiveCoverView, resolveRoute } from '../src/interpreter/index.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const DEFAULT_CSS = readFileSync(join(__dirname, '..', 'src', 'interpreter', 'assets', 'default.css'), 'utf8');
const SHELF = (config) => `<meta type=book title="Tea Shelf" />\n\n${config ? `<config ${config} />\n\n` : ''}The shelf holds no chapters yet.\n`;
const LEDE_NONE = 'This book has no chapters yet.';
const LEDE_CHOOSE = 'Select a chapter to begin reading.';
const RAIL = '<nav class="enscribe-toc enscribe-chapter-rail"';
const CONTENTS = '<nav class="enscribe-contents"';
const RULE = 'book-navigation:no-chapters';

function numbered(config) {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ value: SHELF(config), path: 'shelf.emd' });
  return { proc, file, numbered: proc.runSync(proc.parse(file), file) };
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
}
