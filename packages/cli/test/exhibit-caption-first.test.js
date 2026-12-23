// A drawing's, a diagram's and a minipage's caption written first in its body, through lift and lower and the exports
// (ruled 2026-12-22, #676, and reply 12 to session 41; notes/specs/frameable.md, "What a frameable holds beside its
// caption"; recursive-content-spec.md, "A body kept as written" and "One of each").
//
//   - lift and lower: a caption written first in the body is written as caption= where it fits an attribute; a caption
//     set aside beside caption= is kept first in the body, as its author wrote it; a caption further down stays where
//     it is. Each reads back to the same page, and a second run writes the same text.
//   - the JATS export and the Pandoc export (which Quarto and LaTeX are written from): the same as from caption=. A
//     minipage's caption is the box's own: it is not a part of the box's document in JATS. The Pandoc export refuses a
//     minipage, from either form, in the same line (registered in interchange-rows.known-failures.js as
//     `pandoc export minipage`: the exporter does not read a box's content yet).
//
// Every input here is written for this test.

import assert from 'node:assert/strict';
import { VFile } from 'vfile';
import { buildEnscribePipeline, liftToCanonicalMdast } from '@enscribejs/enscribe';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { exportPandocTree } from '../src/pandoc-export.js';

const HEAD = '<meta type=article>\n<title | Captions>\n</meta>\n\n';
const CIRCLE = '<circle cx="50" cy="50" r="40" />';
const FLOW = 'graph LR\n  A[Start] --> B[Stop]';

const write = (source, target) => serializeCanonical(liftToCanonicalMdast(source), { target });
const lift = (source) => write(source, 'canonical');
function page(source) {
  const html = String(buildEnscribePipeline({ embedResources: false }).processSync(new VFile({ path: '/x/captions.emd', value: source })));
  return html.replace(/<script[\s\S]*?<\/script>/g, '');
}
function jats(source) {
  const proc = buildEnscribePipeline({ embedResources: false });
  return enscribeToJats(proc.runSync(proc.parse(new VFile({ path: '/x/captions.emd', value: source }))));
}
const pandoc = (source) => exportPandocTree(source, '/x/captions.emd').tree;
/** The Pandoc tree, or the exporter's one line where it refuses (a minipage: registered, `pandoc export minipage`). */
function pandocOrRefusal(source) {
  try { return pandoc(source); } catch (err) { return `refused: ${err.message}`; }
}
const count = (text, words) => text.split(words).length - 1;

const EXHIBITS = {
  'a drawing': {
    child: `${HEAD}<svg #fig:a viewBox="0 0 100 100" |\n<caption | A circle drawn in SVG>\n${CIRCLE}\n>\n`,
    attribute: `${HEAD}<svg #fig:a viewBox="0 0 100 100" caption="A circle drawn in SVG" |\n${CIRCLE}\n>\n`,
    caption: 'A circle drawn in SVG',
  },
  'a drawing on one line (reply 12)': {
    child: `${HEAD}<svg #fig:a viewBox="0 0 100 100" | <caption | A circle drawn in SVG>${CIRCLE}>\n`,
    attribute: `${HEAD}<svg #fig:a viewBox="0 0 100 100" caption="A circle drawn in SVG" |${CIRCLE}>\n`,
    caption: 'A circle drawn in SVG',
  },
  'a diagram': {
    child: `${HEAD}<diagram mermaid #fig:d>\n<caption | The decision, step by step>\n${FLOW}\n</diagram>\n`,
    attribute: `${HEAD}<diagram mermaid #fig:d caption="The decision, step by step">\n${FLOW}\n</diagram>\n`,
    caption: 'The decision, step by step',
  },
  'a minipage': {
    child: `${HEAD}<minipage #mp:a |\n<caption | Two panels side by side>\nThe words of the box.\n>\n`,
    attribute: `${HEAD}<minipage #mp:a caption="Two panels side by side" |\nThe words of the box.\n>\n`,
    caption: 'Two panels side by side',
  },
  'a minipage on one line (reply 12)': {
    child: `${HEAD}<minipage #mp:a | <caption | Two panels side by side> The words of the box.>\n`,
    attribute: `${HEAD}<minipage #mp:a caption="Two panels side by side" | The words of the box.>\n`,
    caption: 'Two panels side by side',
  },
};

const CASES = [];
const test = (name, fn) => CASES.push([name, fn]);

for (const [name, e] of Object.entries(EXHIBITS)) {
  test(`${name}: lift writes the caption as caption=, the same text each run, and it reads back to the same page`, () => {
    const once = lift(e.child);
    assert.match(once, new RegExp(`caption="${e.caption}"`), once);
    assert.doesNotMatch(once, /<caption/, once);
    assert.equal(lift(once), once, 'the same text the second time');
    assert.equal(page(once), page(e.child));
  });
  test(`${name}: lower and lower --markdown read back to the same page, the same text each run`, () => {
    for (const target of ['shorthand', 'markdown']) {
      const once = write(e.child, target);
      assert.equal(write(once, target), once, `${target}: the same text the second time`);
      assert.equal(page(once), page(e.child), `${target}: ${once}`);
    }
  });
  test(`${name}: the JATS export and the Pandoc export are those of caption=`, () => {
    assert.equal(jats(e.child), jats(e.attribute), 'JATS');
    assert.deepEqual(pandocOrRefusal(e.child), pandocOrRefusal(e.attribute), 'Pandoc');
  });
}

test('lift keeps a caption set aside beside caption= first in the body, as written; the same text each run, and the same page', () => {
  for (const source of [
    `${HEAD}<svg #fig:a viewBox="0 0 100 100" caption="From the attribute" |\n<caption | From the body, $r$>\n${CIRCLE}\n>\n`,
    `${HEAD}<minipage #mp:a caption="From the attribute" |\n<caption | From the body, $r$>\nThe words of the box.\n>\n`,
  ]) {
    const once = lift(source);
    assert.match(once, /caption="From the attribute"/, once);
    assert.match(once, /<caption \| From the body, \$r\$>\n/, once);
    assert.equal(lift(once), once, 'the same text the second time');
    assert.equal(page(once), page(source));
  }
});

// Review of the branch, finding 1: the writer put a line ending after a caption it wrote back into the body, which a
// body that went on on the caption's line did not have (reply 12), and a drawing's SVG then changed.
test('lift writes a caption back into the body with the rest of its line after it, as written: the same page, the same text each run (review 1)', () => {
  for (const source of [
    `${HEAD}<svg #fig:a viewBox="0 0 10 10" caption="Attr" | <caption | Body><circle cx="5" cy="5" r="4" />>\n`,
    `${HEAD}<svg #fig:a viewBox="0 0 10 10" |\n<caption>\nFirst para.\n\nSecond para.\n</caption><circle cx="5" cy="5" r="4" />\n>\n`,
    // Its SVG ends with a line ending: lift writes a drawing whose SVG holds a line break in the long form, which ends
    // the SVG with one (as on main, caption or none; reported).
    `${HEAD}<svg #fig:a viewBox="0 0 10 10" | <caption | One><caption | Two><circle cx="5" cy="5" r="4" />\n>\n`,
    `${HEAD}<table csv #tab:a caption="Attr" | <caption | Body>crop,yield\nWheat,3.1>\n`,
  ]) {
    for (const target of ['canonical', 'shorthand']) {
      const once = write(source, target);
      assert.equal(write(once, target), once, `${target}: the same text the second time`);
      assert.equal(page(once), page(source), `${target}: the same page\n${once}`);
    }
  }
});

test('lift keeps a <caption> further down where it is, and it reads back to the same page', () => {
  for (const source of [
    `${HEAD}<svg #fig:a viewBox="0 0 100 100" |\n${CIRCLE}\n<caption | Late>\n>\n`,
    `${HEAD}<minipage #mp:a |\nThe words of the box.\n\n<caption | Late>\n>\n`,
  ]) {
    const once = lift(source);
    assert.doesNotMatch(once, /caption=/, once);
    assert.match(once, /\n<caption \| Late>\n/, once);
    assert.equal(page(once), page(source));
  }
});

// ── A minipage's caption is the box's own, not a part of its document ─────────────────────────────────────

const BOX_CHILD = `${HEAD}<minipage #mp:a |\n<caption | The box<note | In the caption.>>\nThe words of the box.<note | In the box.>\n>\n\nAfter the box.\n`;
const BOX_ATTRIBUTE = `${HEAD}<minipage #mp:a caption="The box<note | In the caption.>" |\nThe words of the box.<note | In the box.>\n>\n\nAfter the box.\n`;

test('a minipage in JATS: the caption once, in the box\'s <caption>, not in its document; the same as caption=', () => {
  const xml = jats(BOX_CHILD);
  assert.equal(xml, jats(BOX_ATTRIBUTE), 'the same as caption=');
  assert.equal(count(xml, 'The box'), 1, xml);
  const caption = xml.match(/<caption>([\s\S]*?)<\/caption>/)?.[1] ?? '';
  assert.match(caption, /The box/, `the box's caption: ${xml}`);
  const box = xml.match(/<boxed-text[^>]*>([\s\S]*?)<\/boxed-text>/)?.[1] ?? '';
  assert.match(box, /The words of the box/, `the box's document: ${xml}`);
  assert.doesNotMatch(box.replace(/<caption>[\s\S]*?<\/caption>/g, ''), /The box\b|In the caption/, `nothing of the caption in the box's document: ${xml}`);
});

test('a minipage in the Pandoc export: refused from either form, in the same line, which names the box (registered)', () => {
  const child = pandocOrRefusal(BOX_CHILD);
  assert.equal(child, pandocOrRefusal(BOX_ATTRIBUTE), 'the same as caption=');
  assert.equal(child, 'refused: export: <minipage> holds content the export does not read yet.');
});

export function run_tests() {
  const failed = [];
  for (const [name, fn] of CASES) {
    try { fn(); console.log(`PASS: ${name}`); }
    catch (err) { failed.push(name); console.log(`FAIL: ${name}\n  ${String(err.message).split('\n').join('\n  ')}`); }
  }
  if (failed.length) throw new Error(`exhibit-caption-first (cli): ${failed.length} of ${CASES.length} cases failed`);
}
