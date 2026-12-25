// #484 (Part 1) — an item marker is only the marker.
//
// An item marker (`<li>`, `<->`, `<*>`) is a container, as Markdown's `-` is: what follows it on
// its line is read as that line would be on its own, and the item holds every line up to the next
// marker, unless a block begun in the item still owns its lines (notes/specs/lists.md, "Item
// content" and "Where an item ends"). Every input was written for #484.
//
//   1. What follows the marker reads as a line of its own: the rows of the design approved on #484.
//   2. Where an item ends: pairs, each a block that owns its lines and holds a marker line, beside
//      the same block closed one line earlier, where that line starts an item; and a tag left open
//      in a paragraph, which the next item ends, in both spellings of the list (ruled 2026-12-12).
//   3. The read of micromark's state that 2 rests on (blockStillOpen, parser/syntax.js), held
//      against the micromark installed: an upgrade that changes one of its three fields fails here.
//
// `parse` reads through the parser every processor uses (languageParser), before recursive content:
// the lines of an item, written at the top level, are what recursive content parses for a <list>.
// `body` renders through the full pipeline.

import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { buildEnscribePipeline, languageParser } from '../src/interpreter/index.js';
import { blockStillOpen } from '../src/parser/syntax.js';

const parse = (src, extra) => {
  const processor = unified().use(remarkParse).use(languageParser());
  if (extra) processor.use(extra);
  return processor.parse(src);
};
const render = (src) => buildEnscribePipeline({ embedResources: false }).processSync(src);
const body = (src) => {
  const html = String(render(src));
  const m = html.match(/<article-body>([\s\S]*?)<\/article-body>/);
  return (m ? m[1] : html).replace(/\s*\n\s*/g, ' ').trim();
};
const noErrors = (html, what) => {
  assert.ok(!html.includes('<tag-error>'), `${what}: no tag error — ${html}`);
  assert.ok(!html.includes('<parse-error>'), `${what}: no parse error — ${html}`);
};
/** The top-level shape: `li` for an item marker, else the node's type (and a tag's name). */
const shape = (src) => parse(src).children.map((n) =>
  n.type === 'enscribeTag' && n.form === 'item-marker' ? 'li'
    : n.type === 'enscribeTag' || n.type === 'enscribeTagError' ? `${n.type}:${n.tagname}` : n.type);
const L = (...lines) => lines.join('\n') + '\n';

// ─── 1. What follows the marker reads as a line of its own ───────────────────────────────
{
  // The marker is an empty node; the rest of its line is the item's first paragraph.
  const [marker, paragraph] = parse(L('<li> An item.', 'More words.')).children;
  assert.equal(marker.form, 'item-marker', 'the marker node');
  assert.equal(marker.content, '', 'the marker is only the marker');
  assert.deepEqual([marker.position.start.column, marker.position.end.column], [1, 6], 'its place is the marker and the space after it');
  assert.equal(paragraph.type, 'paragraph', 'the rest of the line is a paragraph');
  assert.equal(paragraph.children[0].value, 'An item.\nMore words.', 'which the line under it continues');

  assert.equal(body(L('<list>', '<li> An item.', 'More words.', '<li> Second item.', '</list>')),
    '<ul> <li> An item. More words. </li> <li>Second item.</li> </ul>',
    'a line under an item\'s first line continues its paragraph; no item gets <p>');
  assert.equal(body(L('<list>', '<-> An item.', 'More words.', '<*> Second item.', '</list>')),
    '<ul> <li> An item. More words. </li> <li>Second item.</li> </ul>', 'the sigil markers alike');

  assert.equal(body(L('<list ordered>', '<li> First: <b | alpha', 'bravo> here.', '<li> Second.', '</list>')),
    '<ol> <li>First: <b>alpha bravo</b> here.</li> <li>Second.</li> </ol>', 'a tag opened on the marker\'s line is held open');
  assert.equal(body(L('<list>', '<li> one <note | a note', 'across lines> end', '<li> two', '</list>')),
    '<ul> <li>one<sup id="noteref-1" data-note-id="note-1"><a href="#note-1">1</a></sup> end</li> <li>two</li> </ul>',
    'a note opened on the marker\'s line is held open (its one space before it not shown, #613)');

  assert.equal(body(L('<list>', '<li> ```', 'code line', '```', '<li> b', '</list>')),
    '<ul> <li> <pre><code>code line </code></pre> </li> <li>b</li> </ul>', 'a code fence opened on the marker\'s line is in the item');
  assert.equal(body(L('<list>', '<li> > a quote', '> more quote', '<li> b', '</list>')),
    '<ul> <li> <blockquote> <p> a quote more quote </p> </blockquote> </li> <li>b</li> </ul>', 'a quote begins after the marker, and the line under it continues it');
  assert.equal(body(L('<list>', '<li> - inner', '<li> b', '</list>')),
    '<ul> <li></li> <li>inner</li> <li>b</li> </ul>', '`- inner` after a marker is what it is on a line of its own: an item of the same list');

  // The shape an import saves (#187): an item that opens a labelled display equation.
  // A label is written in the tag (a math sign takes no settings, #482).
  const eq = body(L('<list ordered>', '<li> Kilo: <display-math #eqn:kilo>', ' x = y + z', ' </display-math>', '', 'where lima is mike.', '<li> November', '</list>', '', 'See <xref @eqn:kilo>.'));
  noErrors(eq, 'an equation opened on the marker\'s line');
  assert.equal((eq.match(/<display-math id="eqn:kilo">/g) ?? []).length, 1, `one labelled equation — ${eq}`);
  assert.match(eq, /<equation-number>\(1\)<\/equation-number>/, 'numbered');
  assert.equal((eq.match(/<li>/g) ?? []).length, 2, `both items stay — ${eq}`);
  assert.match(eq, /<a href="#eqn:kilo" class="xref">equation 1<\/a>/, 'the reference reads');
}

// ─── 2. Where an item ends ────────────────────────────────────────────────────────────────
{
  // Each block that owns its lines, opened in the item `a`: while it is open, a marker line is its
  // line; closed one line earlier, the same marker line starts an item. A read that always answers
  // "open", or always "closed", fails one half of a pair.
  const pairs = [
    ['a code fence', ['```', '<li> inside', '```'], ['```', '```', '<li> inside'], 'code'],
    ['an HTML block', ['<!--', '<li> inside', '-->'], ['<!--', '-->', '<li> inside'], 'html'],
    ['a nested <list>', ['<list>', '<li> inside', '</list>'], ['<list>', '</list>', '<li> inside'], 'enscribeTag:list'],
    ['a tag that begins its line', ['<aside | before', '<li> inside', 'after>'], ['<aside | before', 'after>', '<li> inside'], 'enscribeTag:aside'],
  ];
  for (const [what, open, closed, block] of pairs) {
    assert.deepEqual(shape(L('<li> a', ...open, '<li> b')), ['li', 'paragraph', block, 'li', 'paragraph'],
      `${what}, still open: the marker line is its line`);
    assert.deepEqual(shape(L('<li> a', ...closed, '<li> b')), ['li', 'paragraph', block, 'li', 'paragraph', 'li', 'paragraph'],
      `${what}, closed one line earlier: the marker line starts an item`);
  }

  // A tag left open in a paragraph does not own a marker line: the next item ends the paragraph, and
  // the tag is unclosed in its own item (ruled 2026-12-12 on #484) — as a Markdown list item does.
  assert.deepEqual(shape(L('<li> a <b | before', '<li> inside', 'after>', '<li> b')), ['li', 'paragraph', 'li', 'paragraph', 'li', 'paragraph'],
    'a tag left open in the paragraph: the marker line starts an item');
  const tagged = body(L('<list>', '<li> one <b | held', '<li> two> end', '<li> three', '</list>'));
  const markdown = body(L('- one <b | held', '- two> end', '- three'));
  assert.equal(tagged,
    '<ul> <li>one <tag-error>??tag: &#x3C;b | — tag has no closing `>`??</tag-error> held</li> <li>two> end</li> <li>three</li> </ul>',
    'the flag stands in the item where the tag was left open, and the next items stay items');
  assert.equal(markdown, tagged, 'the two spellings of the list give one page');
}

// ─── 3. The read of micromark's state (blockStillOpen) ───────────────────────────────────
{
  // A container that exists only for this test (`%` at a line's start) records the read at each of
  // its lines but the first. Its lines: a paragraph, a fence's opener, the fence's code, the
  // fence's closer, a paragraph. At the start of each line after the first, the block begun before
  // it is: a paragraph (no), the fence (yes), the fence (yes), nothing (no).
  const seen = [];
  const PERCENT = 37;
  const probe = {
    tokenize(effects, ok, nok) {
      return (code) => {
        if (code !== PERCENT) return nok(code);
        effects.enter('itemContainerProbe', { _container: true });
        effects.consume(code);
        return ok;
      };
    },
    continuation: { tokenize(effects, ok) { seen.push(blockStillOpen(this)); return ok; } },
    exit(effects) { effects.exit('itemContainerProbe'); },
  };
  function withProbe() {
    (this.data().micromarkExtensions ??= []).push({ document: { [PERCENT]: probe } });
  }
  parse(['% intro', '```', 'code', '```', 'after'].join('\n'), withProbe); // no final line ending: five lines
  assert.deepEqual(seen, [false, true, true, false],
    'blockStillOpen against the installed micromark: it reads the document\'s `chunkFlow` tokens, their ' +
    '`_tokenizer` (the child flow) and its `currentConstruct.concrete` — if this fails after an upgrade ' +
    'of micromark, one of the three has changed (parser/syntax.js, blockStillOpen; measured on 4.0.2)');

  // A missing field throws, and names the three.
  assert.throws(() => blockStillOpen({ events: [['enter', { type: 'chunkFlow' }, {}]] }),
    /chunkFlow.*_tokenizer.*currentConstruct\.concrete/, 'a chunk with no tokenizer throws rather than guesses');
  assert.throws(() => blockStillOpen({ events: [] }),
    /chunkFlow.*_tokenizer.*currentConstruct\.concrete/, 'no chunk at all throws rather than guesses');
}

console.log('PASS: item container (#484) — the marker is only the marker; where an item ends; the read of micromark\'s state');
