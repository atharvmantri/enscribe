// #894 — a diagram with a caption stands in a figure, as a drawing does (frameable.md, "Figure-wrapped members").
//
// A diagram with a caption was written as the diagram and then a <figcaption>, with nothing around them, and HTML allows
// a figure's caption only inside a figure. The diagram keeps the element its library draws into, with its id; a diagram
// with a title or a caption stands in a <figure> with them, and a bare diagram is that element alone.
//
// Every document below was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const body = (src) => {
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(src)).replace(/>\s+</g, '><');
  return (/<article-body>([\s\S]*?)<\/article-body>/.exec(html) ?? [])[1] ?? '';
};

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

  // Every <figcaption> of these pages stands inside a <figure>.
  for (const page of [captioned, first, abc]) {
    const outside = page.replace(/<figure\b[\s\S]*?<\/figure>/g, '');
    assert.ok(!/<figcaption/.test(outside), `no <figcaption> stands outside a <figure>: ${outside.slice(0, 200)}`);
  }
  console.log('PASS: diagram-figure — a diagram with a caption stands in a <figure> with it, its element keeps the id, a bare diagram is its element alone');
}
