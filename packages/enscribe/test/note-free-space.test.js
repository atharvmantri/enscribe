// #613 — one free space before a note's marker (notes/specs/interpreter.md, enscribeNotePlacement,
// "One free space before the marker"; ruled by Ariel, 2026-12-12: "You get one free space").
//
// One space, a tab or one line break in front of a note is not shown: the number sits against the
// word before it. A second space shows, as one (a browser shows a run of spaces as one). The rule is
// the same for every spelling and position of a note and wherever it stands, a box included; a
// cross-reference keeps the space before it. Every input here was written for this test.

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const html = (src, opts = {}) => String(buildEnscribePipeline(opts).processSync(src));
/** What stands between `word` and the marker of note `n`: the characters the page has there. */
const before = (h, word, n) => {
  const m = h.match(new RegExp(`${word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^<]*)<sup id="noteref-${n}"`));
  return m ? m[1] : null;
};

export function run() {
  // ── The ruling's table, in the sigil's spelling ──
  {
    const rows = [
      ['rivers<^ Mostly at night.> end.', ''],
      ['rivers <^ Mostly at night.> end.', ''],
      ['rivers.\n<^ Mostly at night.>', ''],
      ['rivers  <^ Mostly at night.> end.', ' '],
    ];
    for (const [src, want] of rows) {
      assert.equal(before(html(src), 'rivers', 1)?.replace(/^\./, ''), want, `#613: ${JSON.stringify(src)} shows ${JSON.stringify(want)} before the number`);
    }
    console.log('PASS: #613 — the ruling\'s table: no space, one space and a line break show none; two spaces show one');
  }

  // ── Every spelling of a note, and every position ──
  {
    const spellings = [
      'Its source rivers <^ Mostly at night.> end.',
      'Its source rivers <note | Mostly at night.> end.',
      'Its source rivers <note>Mostly at night.</note> end.',
      'Its source rivers\n<note | Mostly at night.>',
      'Its source rivers <note position=end | Mostly at night.> end.',
      'Its source rivers <note position=margin | Mostly at night.> end.',
    ];
    for (const src of spellings) assert.equal(before(html(src), 'rivers', 1), '', `#613: no space before the number for ${JSON.stringify(src)}`);
    assert.equal(before(html('Its source rivers <^ Mostly at night.> end.', { notePosition: 'margin' }), 'rivers', 1), '', '#613: note-position=margin, the same');
    console.log('PASS: #613 — every spelling (<^ …>, <note | …>, <note>…</note>, on the next line) and position (foot, end, margin)');
  }

  // ── Wherever a note stands ──
  {
    const h = html([
      '<^ At the start.> Starts the paragraph.',
      '',
      'A bracket ( <^ After a bracket and a space.>) here.',
      '',
      'A “quote” <^ After a quotation mark.> here.',
      '',
      'Two notes<^ First.> <^ Second.> here.',
      '',
      '| cell | rivers <^ In a cell.> |',
      '|---|---|',
      '| a | b |',
      '',
      '<## A heading <^ In a heading.> ##>',
    ].join('\n'));
    assert.ok(/<p><sup id="noteref-1"[^>]*>.*?<\/sup> Starts the paragraph\./.test(h), '#613: a note at the start of its paragraph, and the space after it, are as written');
    assert.equal(before(h, '(', 2), '', '#613: after a bracket and a space');
    assert.equal(before(h, '”', 3), '', '#613: after a quotation mark and a space');
    assert.ok(/<sup id="noteref-4"[^>]*>.*?<\/sup><sup id="noteref-5"/.test(h), '#613: a note after another note and a space');
    assert.equal(before(h, 'rivers', 6), '', '#613: in a table\'s cell');
    assert.equal(before(h, 'A heading', 7), '', '#613: in a heading');
    console.log('PASS: #613 — at the start of a paragraph, after a bracket, a quotation mark or another note, in a cell, in a heading');
  }

  // ── The other spaces and line breaks; a no-break space; a box; a space outside a tag ──
  {
    assert.equal(before(html('Its source rivers\t<^ Mostly at night.> end.'), 'rivers', 1), '', '#613: one tab is the free space');
    assert.equal(before(html('Its source rivers.\r\n<^ Mostly at night.>\r\n'), 'rivers', 1), '.', '#613: a CR LF line break is the free space');
    assert.equal(before(html('Its source rivers.\r<^ Mostly at night.>\r'), 'rivers', 1), '.', '#613: a lone CR line break is the free space');
    assert.equal(before(html('Its source rivers\u00a0<^ Mostly at night.> end.'), 'rivers', 1), '\u00a0', '#613: a no-break space is a character, and stays');
    const box = html('<minipage #mp:a -numbered>\nIts source rivers <^ In a box.> end.\n</minipage>');
    assert.ok(/rivers<sup id="[^"]*noteref-1"/.test(box), `#613: a note in a box, whose body is a run of its own: ${box.match(/rivers.{0,40}/)?.[0]}`);
    assert.ok(/rivers <b><sup id="noteref-1"/.test(html('Its source rivers <b | <^ Mostly at night.> fast> end.')), '#613: only the node directly before the note is read: a space outside a tag it opens stays');
    console.log('PASS: #613 — a tab, CR LF and a lone CR are the free space; a no-break space stays; a box; a space outside a tag stays');
  }

  // ── A cross-reference keeps the space before it: it is a word of the sentence ──
  {
    const h = html('<# #sec:one | One #>\n\nThe proof is in\n<xref @sec:one>.\n\nAs in <xref @sec:one>.');
    assert.ok(/The proof is in\s+<a href="#sec:one"/.test(h), '#613: a cross-reference on the next line keeps its space');
    assert.ok(/As in <a href="#sec:one"/.test(h), '#613: a cross-reference after a space keeps it');
    assert.ok(!/xref-error/.test(h), '#613: the cross-references find their section');
    console.log('PASS: #613 — a cross-reference keeps the space before it');
  }
}
