// A display sits in a line of text and shows as a block (#482; ruled 2026-12-24, reply 32: "Just as it would in
// Latex"; notes/specs/shape-tokens.md, "How an element shows"; shorthand-syntax.md, "Which tags").
//
// The sign and the named tag are two spellings of one tag and read alike, wherever a display stands: alone between
// blank lines it shows as a display, as before; in a paragraph, the words after it go on with that paragraph.

import assert from 'node:assert';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const page = (src) => {
  const html = String(buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src));
  const body = html.match(/<article>([\s\S]*?)<\/article>/)?.[1] ?? html;   // the notes stand in <article-back>
  // KaTeX's own markup is the same for every spelling; what is compared is where the display stands.
  return body.replace(/<display-math([^>]*)>[\s\S]*?<\/display-math>/g, '<display-math$1>K</display-math>').replace(/\s+/g, ' ').trim();
};

// The spellings of one display: the sign, the named tag on one line, and the named tag on lines of its own.
const SIGN = '<$$ a = b $$>';
const ONE_LINE = '<display-math>a = b</display-math>';
const ON_LINES = '<display-math>\na = b\n</display-math>';

// Each place: its source with DM where the display stands, the spellings it takes, and what its page holds.
const PLACES = [
  { place: 'alone between blank lines', src: 'Alpha.\n\nDM\n\nBravo.\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<p>Alpha\.<\/p> <display-math>K<\/display-math> <p>Bravo\.<\/p>/.test(p) },
  { place: 'at the start of a paragraph', src: 'Alpha.\n\nDM and words.\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<p> ?<display-math>K<\/display-math> and words\. ?<\/p>/.test(p) },
  { place: 'in the middle of a paragraph', src: 'Words DM more words.\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<p>Words <display-math>K<\/display-math> more words\. ?<\/p>/.test(p) },
  { place: 'at the end of a paragraph', src: 'Words before DM\n\nNext.\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<p>Words before <display-math>K<\/display-math> ?<\/p> <p>Next\.<\/p>/.test(p) },
  { place: 'in a list item', src: '<list>\n<li> Item DM after.\n<li> Two\n</list>\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<li>Item <display-math>K<\/display-math> after\. ?<\/li>/.test(p) },
  { place: 'in a note', src: 'Text<note>A note DM done.</note> end.\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /A note <display-math>K<\/display-math> done\./.test(p) && !/<p>A note<\/p>/.test(p) },
  // A table's row is one line, so the display spread over lines is no spelling there, for the sign either.
  { place: 'in a table cell', src: '| A | B |\n|---|---|\n| DM | b |\n', spellings: [SIGN, ONE_LINE],
    holds: (p) => /<td> ?<display-math>K<\/display-math> ?<\/td> <td>b<\/td>/.test(p) },
  { place: 'in a caption', src: '<fig src=a.png>\n<caption | A cup DM here.>\n</fig>\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<figcaption>A cup <display-math>K<\/display-math> here\. ?<\/figcaption>/.test(p) },
  { place: 'in a box', src: '<minipage>\nBox words DM after.\n</minipage>\n', spellings: [SIGN, ONE_LINE, ON_LINES],
    holds: (p) => /<p>Box words <display-math>K<\/display-math> after\. ?<\/p>/.test(p) },
];

// The environment tags are spellings of a display (`<align>` is `<math align>`), and sit where it sits; a heading of
// depth 4 to 6 that holds a display is still a heading (it is a paragraph shown as a heading, not shown bare).
const MORE = [
  { what: 'an environment tag in a paragraph', src: 'Words before\n<align>\na &= b\n</align>\nand after.\n',
    holds: (p) => /<p> ?Words before <display-math>K<\/display-math> ?and after\. ?<\/p>/.test(p) },
  { what: 'a cases tag in the middle of a paragraph', src: 'Words <cases>x & y</cases> more.\n',
    holds: (p) => /<p>Words <display-math>K<\/display-math> more\. ?<\/p>/.test(p) },
  // A display alone in an item is a paragraph of no words: the item still shows its one paragraph of words bare
  // (showsParagraphBare counts no paragraph shown as its tags; #484).
  { what: 'an item of words and a display alone', src: '<list>\n<li> Item words.\n\n<$$ x^2 $$>\n<li> Second item.\n</list>\n',
    holds: (p) => /<li> ?Item words\. <display-math>K<\/display-math> ?<\/li> <li>Second item\.<\/li>/.test(p) },
  { what: 'a heading of depth 4 that holds a display', src: '#### <$$ a = b $$>\n',
    holds: (p) => /<h4[^>]*> ?<display-math>K<\/display-math> ?<\/h4>/.test(p) },
];

export function run() {
  const flow = page('Words before.\n$$\nx^2\n$$\nWords after.\n');
  assert.match(flow, /<p>\s*Words before\. \s*<display-math>K<\/display-math> \s*Words after\.\s*<\/p>/, `flow math stays in one paragraph: ${flow}`);
  for (const { what, src, holds } of MORE) assert.ok(holds(page(src)), `${what}: ${page(src)}`);
  for (const { place, src, spellings, holds } of PLACES) {
    const pages = spellings.map((dm) => page(src.replace('DM', () => dm)));   // a function: in a string, `$$` means one `$`
    for (const [i, p] of pages.entries()) {
      assert.ok(holds(p), `${place}, ${JSON.stringify(spellings[i])}: ${p}`);
      assert.equal(p, pages[0], `${place}: ${JSON.stringify(spellings[i])} shows as the sign does`);
    }
  }
  console.log(`PASS: display-in-a-line — a display reads alike in its sign and its named tag, in ${PLACES.length} places`);
}

if (import.meta.url === `file://${process.argv[1]}`) run();
