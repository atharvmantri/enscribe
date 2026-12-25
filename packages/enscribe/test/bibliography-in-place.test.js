// #521 — a list of references stands where its author wrote it (notes/specs/interpreter.md, enscribeBibliography,
// "Placement"; ruled by Ariel, 2026-12-24: "if they choose it, that's where it goes"). Every input here was written for
// this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const LIBRARY = `<data>
<library format=bibtex>
@book{otter2020, author = {Rivera, Ana}, title = {Otters at Night}, publisher = {River Press}, year = {2020}}
</library>
</data>`;
const html = (body) => String(buildEnscribePipeline({ embedResources: false }).processSync(`${body}\n\n${LIBRARY}`));
/** The page's body, its sections and the list in order: each section's title, or "LIST" and the list's heading. */
const order = (h) => [...h.matchAll(/<(section|sub-section)(?=[\s>])[^>]*>\s*<\1-title>\s*<h\d>([^<]*)|<bibliography(?=[\s>])[^>]*>\s*<(h\d)>([^<]*)/g)]
  .map((m) => (m[1] ? `${m[1]}:${m[2].trim()}` : `LIST:${m[3]}:${m[4]}`));
const inBack = (h) => /<article-back>[\s\S]*<bibliography/.test(h);

export function run() {
  {
    const h = html('<# Alpha #>\n\nOtters fish at night <cite @otter2020>.\n\n<bibliography />\n\n<# Bravo #>\n\nHerons fish by day.');
    assert.deepEqual(order(h), ['section:Alpha', 'LIST:h2:References', 'section:Bravo'], `#521: between two sections, the list stands between them: ${JSON.stringify(order(h))}`);
    assert.ok(!inBack(h), '#521: not in the back matter');
    assert.ok(/<\/section>\s*<bibliography/.test(h), '#521: a section of its own, beside Alpha, not inside it');
    console.log('PASS: #521 — a list between two sections stands between them, at their level');
  }
  {
    const h = html('<# Alpha #>\n\nOtters fish at night <cite @otter2020>.\n\n<bibliography />');
    assert.ok(inBack(h), '#521: a list after the last section is back matter, as before');
    console.log('PASS: #521 — a list after the last section stays in the back matter');
  }
  {
    const h = html('<# Alpha #>\n\n<## One ##>\n\nOtters fish <cite @otter2020>.\n\n<bibliography />\n\n<## Two ##>\n\nMore.\n\n<# Bravo #>\n\nEnd.');
    assert.deepEqual(order(h), ['section:Alpha', 'sub-section:One', 'LIST:h3:References', 'sub-section:Two', 'section:Bravo'], `#521: among subsections, the list stands among them, its heading of their level: ${JSON.stringify(order(h))}`);
    console.log('PASS: #521 — a list among subsections stands among them, at their level');
  }
  {
    const h = html('Otters fish <cite @otter2020>.\n\n<bibliography />\n\n<# Alpha #>\n\nText.');
    assert.deepEqual(order(h), ['LIST:h2:References', 'section:Alpha'], `#521: before the first section: ${JSON.stringify(order(h))}`);
    console.log('PASS: #521 — a list before the first section stands there');
  }
  {
    // What stands in a box is an example: a marker there is not filled, and the page adds the list at the end, as on main.
    const h = html('<# Alpha #>\n\nOtters fish <cite @otter2020>.\n\n<aside | <bibliography />>\n\n<# Bravo #>\n\nEnd.');
    assert.ok(/<aside[^>]*>[\s\S]*?<bibliography><\/bibliography>[\s\S]*?<\/aside>/.test(h), '#521: a marker in a box stays unfilled');
    assert.ok(inBack(h) && /<article-back>[\s\S]*<h2>References<\/h2>/.test(h), '#521: the page adds the list at the end');
    console.log('PASS: #521 — a marker in a box is an example: not filled, and the list stands at the end');
  }
  {
    // What the body never shows does not count as something after the list: a comment after the final list.
    const comment = html('<# Alpha #>\n\nOtters fish <cite @otter2020>.\n\n<bibliography />\n\n<!-- the end -->');
    assert.ok(inBack(comment), '#521: a comment after the final list leaves it in the back matter');
    // The back matter begins at an appendix: a list after one stays in the back matter, after it.
    const appendix = html('<# Alpha #>\n\nOtters fish <cite @otter2020>.\n\n<appendix | Data>\n\nTables.\n\n<bibliography />\n\n<# After #>\n\nMore.');
    assert.ok(/<article-back>[\s\S]*Data[\s\S]*<bibliography/.test(appendix), '#521: a list after an appendix stays in the back matter, after the appendix');
    console.log('PASS: #521 — a comment after the final list, and a list after an appendix, leave it in the back matter');
  }
}
