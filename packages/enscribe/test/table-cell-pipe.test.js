// A tag's own pipe in a Markdown table cell (#283, as ruled for #478).
//
// In a Markdown table row every `|` is a column boundary unless it is escaped. That is Markdown's
// own rule, and it holds in both spellings of the table — bare, and `<table md>…</table>` — because
// one reader, the Markdown library, reads both. So a tag that carries its own pipe is written in a
// cell
//   - in its long form:          x<note>cell footnote</note>
//   - or with its pipe escaped:  x<note \| cell footnote>
// and an unescaped `x<note | cell footnote>` is split into two cells, in both spellings alike.
//
// History. #283 made the tagged form's own, hand-written row splitter skip a pipe inside a tag, so
// the unescaped form worked there and nowhere else. That splitter is gone (one syntax, one reader).
// A tag's pipe that needs no escape in a cell is tokenizer work, and one reader means both
// spellings will gain it together: issue #482.

import assert from 'node:assert';
import { buildEnscribePipeline } from '../src/interpreter/index.js';

const process = (src) => buildEnscribePipeline({}).processSync(src);
const R = (src) => String(process(src));
const HEAD = '| H1 | H2 |\n|---|---|\n';
const SPELLINGS = {
  'bare': (rows, head = HEAD) => `${head}${rows}\n`,
  '<table md>': (rows, head = HEAD) => `<table md>\n${head}${rows}\n</table>\n`,
};
// The cells of the table's own rows (a flag row's cell is not one of them).
const tds = (html) => (html.match(/<td>[\s\S]*?<\/td>/g) || []).map((t) => t.replace(/<\/?td>/g, ''));
const flagRows = (html) => (html.match(/<td class="enscribe-table-error"[^>]*>[\s\S]*?<\/td>/g) || []).map((t) => t.replace(/<\/?td[^>]*>/g, ''));

export async function run() {
  for (const [spelling, write] of Object.entries(SPELLINGS)) {
    // ── a <note> in a cell: its long form and its escaped-pipe form are one cell, and the note
    //    is collected like a body note ─────────────────────────────────────────────────────────
    for (const note of ['x<note>cell footnote</note>', 'x<note \\| cell footnote>']) {
      const out = R(write(`| ${note} |`, '| H |\n|---|\n'));
      assert.ok(!/&#x3C;note|&lt;note/.test(out), `${spelling}: the cell <note> is NOT escaped to literal text (${note})`);
      assert.equal(tds(out).length, 1, `${spelling}: one cell (${note})`);
      assert.ok(/noteref|data-note-id|enscribe-note/.test(out), `${spelling}: a footnote marker is rendered in the cell (${note})`);
      assert.ok(/note-1|enscribe-notes/.test(out), `${spelling}: the cell note is COLLECTED (registered/numbered), like a body note (${note})`);
    }
    console.log(`PASS: #283 — ${spelling}: a <note> in a cell is recognized and collected, in its long form and with its pipe escaped`);

    // ── any tag that carries a pipe: long form or escaped pipe; the real column pipe still splits ─
    for (const tag of ['x<i>em</i>', 'x<i \\| em>']) {
      assert.deepStrictEqual(tds(R(write(`| ${tag} | y |`))), ['x<i>em</i>', 'y'],
        `${spelling}: ${tag} parses (italic) and the real column separator still splits the row`);
    }
    console.log(`PASS: #283 — ${spelling}: a tag in a cell (long form, or escaped pipe) survives; real column separators still split`);

    // ── an UNESCAPED tag pipe is a column boundary, as every unescaped pipe in a row is — and
    //    the row is never lost in silence: every cell is still rendered, the row is flagged in
    //    the table, and a warning is raised (the warning #283 asked for) ──────────────────────
    {
      const file = process(write('| x<note | cell footnote> |', '| H |\n|---|\n'));
      const out = String(file);
      assert.deepStrictEqual(tds(out), ['x&#x3C;note', 'cell footnote>'],
        `${spelling}: the tag's unescaped pipe splits the row into two cells, and both are rendered (nothing is dropped)`);
      assert.ok(!/noteref|data-note-id/.test(out), `${spelling}: no footnote: the tag was cut in two`);
      assert.deepStrictEqual(flagRows(out), ['⚠ row 2 has 2 cells; the header (row 1) has 1 — an unescaped | in a cell is a column boundary'],
        `${spelling}: the row is flagged in the table (channel 1)`);
      const warnings = file.messages.filter((m) => m.ruleId === 'row-cell-count' && m.source === 'table');
      assert.equal(warnings.length, 1, `${spelling}: one warning on the message stream (channel 2)`);
      assert.match(warnings[0].reason, /row 2 has 2 cells; the header \(row 1\) has 1/, `${spelling}: the warning names the row`);
      assert.match(warnings[0].reason, /<b>x<\/b> or <b \\\| x>/, `${spelling}: the warning says how to write a tag in a cell`);
    }
    // A row with too FEW cells is flagged the same way; a row that fits is not.
    {
      const file = process(write('| only one |\n| a | b |'));
      assert.equal(flagRows(String(file)).length, 1, `${spelling}: a row with too few cells is flagged`);
      assert.match(flagRows(String(file))[0], /row 2 has 1 cell; the header \(row 1\) has 2/, `${spelling}: the flag names the short row`);
      const clean = process(write('| a | b |'));
      assert.equal(flagRows(String(clean)).length, 0, `${spelling}: a row that fits its header is not flagged`);
      assert.equal(clean.messages.length, 0, `${spelling}: and raises no warning`);
    }
    console.log(`PASS: #283 — ${spelling}: an unescaped tag pipe is a column boundary; the ragged row is rendered whole, flagged in the table and warned about`);

    // ── normal columns split, \| is a literal pipe, a tag with no pipe is unaffected ─────────────
    assert.deepStrictEqual(tds(R(write('| a | b |'))), ['a', 'b'], `${spelling}: a normal two-column row splits on |`);
    assert.deepStrictEqual(tds(R(write('| p \\| q | r |'))), ['p | q', 'r'], `${spelling}: an escaped \\| is a literal pipe in the cell`);
    assert.equal(tds(R(write('| <note>n1</note> | <note>n2</note> |'))).length, 2,
      `${spelling}: two tags separated by a real | are two cells`);
    assert.ok(/<cite|enscribe-cite|cite-error/.test(R(write('| x<cite @smith2024> | y |'))),
      `${spelling}: <cite @key> (no pipe) parses in a cell`);
    console.log(`PASS: #283 — ${spelling}: normal columns split, \\| is a literal pipe, no-pipe tags are unaffected`);
  }

  // ── and the two spellings agree, row for row ───────────────────────────────────────────────────
  for (const rows of ['| x<note>n</note> | y |', '| x<i \\| em> | y |', '| x<note | split> | y |', '| p \\| q | r |']) {
    const [bare, tagged] = Object.values(SPELLINGS).map((write) => R(write(rows)));
    assert.equal(tagged, bare, `the bare table and <table md> render the same for: ${rows}`);
  }
  console.log('PASS: #283 — the bare table and <table md> read a tag in a cell the same way');

  // ── the escaped spelling is a CLEAN node: the backslash is the table's, not the tag's ──────────
  // `<b \| x>` in a cell is the tag `<b | x>`. Before #478 the grammar read the backslash as an
  // argument of the tag: invisible for <b>, visible for a link (`href="\"`).
  {
    const { liftToCanonicalMdast } = await import('../src/interpreter/index.js');
    const { discover } = await import('../src/core/walkers/discover.js');   // the shared walk: it reaches table cells
    const tagsNamed = (tree, name) => {
      const out = [];
      discover(tree, new Map([[name, (node) => out.push(node)]]));
      return out;
    };
    for (const [spelling, write] of Object.entries(SPELLINGS)) {
      const source = write('| <b \\| bold> | see <a https://example.com \\| the site> |\n| <code>a \\| b</code> | `c\\|d` |');
      const [bold] = tagsNamed(liftToCanonicalMdast(source), 'b');
      assert.deepStrictEqual(bold.positional, [], `${spelling}: <b \\| bold> has no stray argument`);
      const out = R(source);
      assert.ok(out.includes('<a href="https://example.com">the site</a>'), `${spelling}: a link with an escaped pipe keeps its URL`);
      assert.ok(!out.includes('href="\\"'), `${spelling}: no backslash is read as the link target`);
      assert.ok(out.includes('<code>a | b</code>'), `${spelling}: the long form's content is un-escaped too`);
      assert.ok(out.includes('<code>c|d</code>'), `${spelling}: a code span's \\| is a pipe (the Markdown library's own rule, the precedent)`);
    }
    // Outside a table nothing changes: a backslash-pipe in a tag is the tag's own escape.
    assert.ok(R('A <b | x \\| y> here.').includes('<b>x | y</b>'), 'outside a table, \\| in tag content is still a literal pipe');
    console.log('PASS: #478 — a tag with an escaped pipe in a cell is a clean node, in both spellings (the table\'s backslash is removed)');
  }

  console.log('All table-cell tag-pipe (#283) checks passed.');
}
