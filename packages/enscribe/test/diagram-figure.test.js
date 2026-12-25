// #894 — a diagram with a caption stands in a figure, as a drawing does (frameable.md, "Figure-wrapped members").
//
// A diagram with a caption was written as the diagram and then a <figcaption>, with nothing around them, and HTML allows
// a figure's caption only inside a figure. The diagram keeps the element its library draws into, with its id; a diagram
// with a title or a caption stands in a <figure> with them, and a bare diagram is that element alone.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const body = (src, options = {}) => {
  const html = String(buildEnscribePipeline({ embedResources: false, ...options }).processSync(src)).replace(/>\s+</g, '><');
  return (/<article-body>([\s\S]*?)<\/article-body>/.exec(html) ?? [])[1] ?? '';
};
/** Each <figure> of the page, its children's tag names, in order (one level deep; a diagram's figure holds no figure). */
const figures = (page) => [...page.matchAll(/<figure>([\s\S]*?)<\/figure>/g)].map((m) => {
  const names = [];
  let depth = 0;
  for (const t of m[1].matchAll(/<(\/?)([a-z][\w-]*)[^>]*?(\/?)>/g)) {
    const [, close, name, selfClose] = t;
    if (close) { depth--; continue; }
    if (depth === 0) names.push(name);
    if (!selfClose && name !== 'br') depth++;
  }
  return names;
});

export async function run() {
  const captioned = body('<diagram mermaid #fig:flow caption="The water path">\ngraph LR\n  Rain --> Soil\n</diagram>\n\nSee <xref @fig:flow>.\n');
  assert.match(captioned, /^<figure><pre class="mermaid" data-enscribe-dsl="mermaid" id="fig:flow">graph LR\n  Rain --> Soil<\/pre><figcaption><figure-label>Figure 1\.<\/figure-label> The water path<\/figcaption><\/figure>/,
    `a captioned diagram stands in a <figure> with its caption, its <pre> keeps the id: ${captioned.slice(0, 300)}`);
  assert.match(captioned, /<a href="#fig:flow" class="xref">figure 1<\/a>/, 'a reference to it still finds its id');

  const first = body('<mermaid #fig:two>\n<caption | Second path>\ngraph LR\n  Soil --> Well\n</mermaid>\n');
  assert.match(first, /^<figure><pre[^>]*id="fig:two"[^>]*>[\s\S]*?<\/pre><figcaption>[\s\S]*?Second path<\/figcaption><\/figure>$/,
    `a caption written first in the body: the same figure: ${first.slice(0, 300)}`);

  const abc = body('<abc #fig:tune caption="A scale">\nX:1\nT:Scale\nK:C\nCDEFGABc\n</abc>\n');
  assert.match(abc, /^<figure><pre class="abc"[^>]*id="fig:tune"[\s\S]*?<\/pre><figcaption>[\s\S]*?A scale<\/figcaption><\/figure>$/,
    `an abc diagram with a caption stands in a <figure> too: ${abc.slice(0, 300)}`);

  const bare = body('<diagram mermaid>\ngraph LR\n  Rain --> Soil\n</diagram>\n');
  assert.match(bare, /^<pre class="mermaid" data-enscribe-dsl="mermaid">graph LR\n  Rain --> Soil<\/pre>$/, `a bare diagram is its <pre> alone: ${bare}`);

  const titled = body('<diagram mermaid #fig:t title="On top" caption="Below">\ngraph LR\n  A --> B\n</diagram>\n');
  assert.deepEqual(figures(titled), [['figcaption', 'pre', 'figcaption']], `a title stands first in the figure, the caption last: ${titled.slice(0, 200)}`);

  const numbered = body('<diagram mermaid #fig:n>\ngraph LR\n  A --> B\n</diagram>\n');
  assert.match(numbered, /^<figure><pre[^>]*id="fig:n"[\s\S]*?<\/pre><figcaption><figure-label>Figure 1\.<\/figure-label><\/figcaption><\/figure>$/,
    `a numbered diagram with no caption stands in a figure with its label, as a drawing does: ${numbered.slice(0, 200)}`);

  // #19: "See source" follows the figure, so the caption is the figure's last child.
  const withSource = body('<config show-source=true />\n\n<diagram mermaid #fig:s caption="Below">\ngraph LR\n  A --> B\n</diagram>\n');
  assert.match(withSource, /^<figure>[\s\S]*?<\/figure><details class="enscribe-source">/, `"See source" follows the figure: ${withSource.slice(0, 200)}`);
  assert.deepEqual(figures(withSource), [['pre', 'figcaption']], 'the figure holds the diagram and its caption, the caption last');
  const sourceOnly = body('<config show-source=true />\n\n<diagram mermaid>\ngraph LR\n  A --> B\n</diagram>\n');
  assert.match(sourceOnly, /^<pre class="mermaid"[\s\S]*?<\/pre><details class="enscribe-source">/, `a bare diagram and its "See source", side by side, as before: ${sourceOnly.slice(0, 120)}`);

  // A tune drawn at build time: its <svg> stands in the figure, with the viewBox its width and height make, so the
  // figure can scale it to the column.
  const drawn = body('<abc #fig:tune caption="A scale">\nX:1\nT:Scale\nK:C\nCDEFGABc\n</abc>\n', { abcMode: 'static' });
  assert.match(drawn, /^<figure><svg class="enscribe-abc-rendered" id="fig:tune" viewBox="0 0 770 [\d.]+"/, `a tune drawn at build time stands in the figure, with a viewBox: ${drawn.slice(0, 200)}`);
  assert.deepEqual(figures(drawn), [['svg', 'figcaption']], 'the drawn tune and its caption');

  // Every <figcaption> of these pages stands inside a <figure>, as its first or its last child.
  for (const page of [captioned, first, abc, titled, numbered, withSource, drawn]) {
    const outside = page.replace(/<figure\b[\s\S]*?<\/figure>/g, '');
    assert.ok(!/<figcaption/.test(outside), `no <figcaption> stands outside a <figure>: ${outside.slice(0, 200)}`);
    for (const names of figures(page)) {
      names.forEach((name, i) => { if (name === 'figcaption') assert.ok(i === 0 || i === names.length - 1, `a <figcaption> is its figure's first or last child: ${names.join(', ')}`); });
    }
  }
  console.log('PASS: diagram-figure — a diagram with a caption, a title or a number stands in a <figure>, its element keeps the id, the caption first or last, "See source" after the figure, a drawn tune with a viewBox; a bare diagram is its element alone');
}
