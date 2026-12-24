// The content-model check (#571, #590): a tag holding a kind its declaration does not allow is
// flagged, once in the page and once on the stream; everything it holds still renders.
// The rule and the wording: notes/specs/shape-tokens.md §"What a tag may hold is checked".
import assert from 'node:assert/strict';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../../src/interpreter/index.js';

const RULE = 'not-allowed';
const SOURCE = 'content-model';

function render(src) {
  const file = buildEnscribePipeline({ embedResources: false }).processSync(src);
  const html = String(file);
  const warnings = file.messages.filter((m) => m.source === SOURCE && m.ruleId === RULE);
  return { html, warnings };
}
const marks = (html) => html.match(/<tag-error>\?\?tag: &#x3C;[a-z-]+> — [^<]*<\/tag-error>/g) ?? [];
const place = (m) => `${m.place.start.line}:${m.place.start.column}-${m.place.end.line}:${m.place.end.column}`;
const mark = (name, text) => `<tag-error>??tag: &#x3C;${name}> — ${text}??</tag-error>`;

function flagsOnce(src, label) {
  const r = render(src);
  assert.equal(marks(r.html).length, 1, `${label}: one mark in the page — ${marks(r.html).join(' | ')}`);
  assert.equal(r.warnings.length, 1, `${label}: one warning on the stream`);
  return r;
}
function flagsNothing(src, label) {
  const r = render(src);
  assert.equal(marks(r.html).length, 0, `${label}: no mark — ${marks(r.html).join(' | ')}`);
  assert.equal(r.warnings.length, 0, `${label}: no warning — ${r.warnings.map((w) => w.reason).join(' | ')}`);
  return r;
}

export function run() {
  // ── A. A tag that holds only words, holding blocks (#571) ──────────────────────────────────
  {
    const r = flagsOnce('<b | one\n\ntwo>\n', 'bold of two paragraphs');
    assert.ok(r.html.includes(`<b><p>${mark('b', 'holds 2 paragraphs, which it may not hold')}one</p><p>two</p></b>`),
      `the mark leads the first paragraph, and the bold keeps both — ${r.html}`);
    assert.equal(r.warnings[0].reason,
      '<b> holds 2 paragraphs, which it may not hold: it holds only words. A closing > is probably missing: the tag ran on to the next >, where this range ends.');
    assert.equal(place(r.warnings[0]), '1:1-3:5', 'the warning is located at the tag, opener to closer');
    console.log('PASS: content-model — a bold of two paragraphs is flagged in the page and on the stream, and keeps them');
  }
  {
    const src = 'Some <b | bold text with the closer forgotten.\n\nSecond paragraph.\n\nThird paragraph, where 3 > 2 holds.\n\nFourth paragraph.\n';
    const r = flagsOnce(src, 'a forgotten >');
    assert.ok(r.html.includes(`<b><p>${mark('b', 'holds 3 paragraphs, which it may not hold')}bold text with the closer forgotten.</p>`), r.html);
    assert.equal(place(r.warnings[0]), '1:6-5:27', 'the range ends at the stray > that closed the tag');
    console.log('PASS: content-model — a forgotten > closed by a later > is flagged where the tag opens; the range ends at the stray >');
  }
  {
    const r = flagsOnce('Start <i | a list:\n\n- one\n- two\n\nend> here.\n', 'italic holding a list');
    assert.ok(r.html.includes(mark('i', 'holds 2 paragraphs and a list, which it may not hold')), r.html);
    const l = flagsOnce('A <b | <list>\n<li> x\n<li> y\n</list>> b.\n', 'bold holding a <list>');
    assert.ok(l.html.includes(`<b>${mark('b', 'holds a list, which it may not hold')}<ul>`), `a mark stands before a list — ${l.html}`);
    assert.ok(l.html.includes('<li>x</li>') && l.html.includes('<li>y</li>'), 'the list still renders');
    console.log('PASS: content-model — an italic holding a list, and a bold holding a <list> (one tag in both spellings), are flagged');
  }
  {
    const r = flagsOnce('A <b | <sub-section | x>> b.\n', 'bold holding a heading on one line');
    assert.ok(r.html.includes(mark('b', 'holds a heading, which it may not hold')), r.html);
    assert.equal(r.warnings[0].reason.split('.')[0], '<b> holds a heading, which it may not hold: it holds only words');
    console.log('PASS: content-model — within one line no > is blamed');
  }
  // ── Positions: inside a tag's content, in a book, in a table cell, in a minipage ─────────────
  {
    flagsOnce('<aside>\nText <b | one\n\ntwo> end.\n</aside>\n', 'inside a long-form aside');
    flagsOnce('<meta type=book title="B" />\n\n<chapter | One>\n\nA <b | x\n\ny> b.\n', 'in a book');
    const cell = render('| Col |\n|---|\n| A *x <## H ##> y* b |\n');
    assert.equal(marks(cell.html).length, 1, `in a table cell — ${cell.html}`);
    const box = render('<minipage>\nA <b | one\n\ntwo> b.\n</minipage>\n');
    assert.equal(marks(box.html).length, 1, `inside a minipage the page is marked (the warning does not reach the stream yet, #583) — ${box.html}`);
    console.log('PASS: content-model — flagged inside a tag\'s content, in a book, in a table cell and in a minipage');
  }
  {
    // A data table's cells are parsed at step 5.5; the check runs after, so a cell is checked like body content.
    const r = render('<table csv +parse-text>\nTerm,Meaning\nA <note | ## Head h>,first\nB <i | <sub-section #sec:cell | Cell head>>,second\n</table>\n');
    assert.equal(marks(r.html).length, 2, `the note and the italic in data cells are flagged — ${marks(r.html).join(' | ')}`);
    assert.ok(!/<sub-section/.test(r.html), 'no section survives in a data cell');
    console.log('PASS: content-model — the cells of a data table that opted in to markup are checked');
  }
  // ── What must not be flagged ───────────────────────────────────────────────────────────────
  {
    flagsNothing('A claim.<note | First paragraph.\n\nSecond, then a list:\n\n- one\n- two\n\nLast.> More.\n', 'note of paragraphs and a list');
    flagsNothing('A claim.<note | Code:\n\n```\nx = 1\n```\n\nand an equation:\n\n$$\nE = mc^2\n$$\n\nEnd.> More.\n', 'note with code and an equation');
    flagsNothing('A <b | bold run\nacross two lines> ends here.\n', 'bold across two lines of one paragraph');
    flagsNothing('A <b | <i | x>> b.\n', 'bold holding italic');
    flagsNothing('A <b | <cite @k />> b.\n', 'bold holding a citation');
    flagsNothing('<note | <b | x>>\n', 'note holding only a bold');
    flagsNothing('<p | Text <$$ x $$> more.>\n', 'a paragraph holding a display equation (JATS allows it)');
    flagsNothing('<aside>\nBox.\n\n## In aside\n\nMore.\n</aside>\n', 'aside holding a heading');
    flagsNothing('<frame>\nBox.\n\n## In frame\n</frame>\n', 'frame holding a heading');
    flagsNothing('<abstract>\nAbstract.\n\n## Background\n\nText.\n</abstract>\n', 'abstract holding a heading');
    console.log('PASS: content-model — paragraphs, lists, code and equations in a note, a bold across lines, and a heading in an aside, a frame or an abstract are not flagged');
  }
  // ── The mark is the parser's error node, says its warning is on the stream, and never reaches lift ──
  {
    const proc = buildEnscribePipeline({});
    const tree = proc.runSync(proc.parse('<b | one\n\ntwo>\n'));
    const found = [];
    (function walk(nodes) { for (const n of nodes ?? []) { if (n?.type === 'enscribeTagError') found.push(n); walk(n?.content); walk(n?.children); } })(tree.children);
    assert.ok(found.some((n) => n.warnedAs === 'content-model:not-allowed'), 'the mark is an enscribeTagError carrying warnedAs');
    const lifted = liftToCanonicalMdast('<b | one\n\ntwo>\n');
    let onLift = 0;
    (function walk(nodes) { for (const n of nodes ?? []) { if (n?.warnedAs) onLift++; walk(n?.content); walk(n?.children); } })(lifted.children);
    assert.equal(onLift, 0, 'the lift path does not run the check: lift writes back what the author wrote');
    console.log('PASS: content-model — the mark is an enscribeTagError carrying warnedAs; the lift path is untouched');
  }
  // ── B. A heading where no section may stand is shown as an ordinary line (#590) ────────────
  {
    const md = flagsOnce('Alpha <note | First.\n\n## Head h\n\nLast.> omega.\n', 'note holding ## Head h');
    const tag = flagsOnce('Alpha <note | First.\n\n<sub-section | Head h>\n\nLast.> omega.\n', 'note holding <sub-section>');
    assert.equal(md.html, tag.html, 'the two spellings give the same page');
    assert.ok(md.html.includes(`<p>${mark('note', 'may not hold a heading; it is shown as a line')}Head h</p>`), `the heading is a line of the note — ${md.html}`);
    assert.ok(!/<sub-section/.test(md.html), 'no section is built inside the note');
    assert.equal(md.warnings[0].reason,
      '<note> may not hold a heading. "Head h" is shown as an ordinary line, with no number and no entry in the contents.');
    console.log('PASS: content-model — a heading in a note is an ordinary line, the same for ## and <sub-section>');
  }
  {
    const r = render('<config number-sections=true toc=true toc-location=body />\n\n# A\n\nText<note | x\n\n## H\n\ny>.\n\n## B\n\n# C\n');
    const numbers = [...r.html.matchAll(/<section-number>([^<]*)<\/section-number>/g)].map((m) => m[1]);
    assert.deepEqual(numbers, ['1', '1.1', '2'], `the sections around it keep their numbers — ${numbers}`);
    const toc = (r.html.match(/<nav[\s\S]*?<\/nav>/) ?? [''])[0].replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).join(' ');
    assert.ok(toc.includes('1 A') && toc.includes('1.1 B') && toc.includes('2 C'), `the contents list the real sections — ${toc}`);
    assert.ok(!/Untitled/.test(toc) && !/\bH\b/.test(toc), `the line has no entry in the contents — ${toc}`);
    console.log('PASS: content-model — the line is never numbered or listed; the sections around it keep their numbers');
  }
  {
    const file = buildEnscribePipeline({ embedResources: false }).processSync(
      'Text<note | x\n\n<sub-section #sec:x | Head>\n\ny>. See <xref @sec:x>.\n');
    const html = String(file);
    assert.ok(/<p id="sec:x"><tag-error>[^<]*<\/tag-error>Head<\/p>/.test(html), `the line keeps the heading's id — ${html}`);
    assert.ok(html.includes('??xref: sec:x??'), 'a <xref> to it prints the unresolved marker, never a number');
    assert.ok(file.messages.some((m) => m.source === 'xref' && m.ruleId === 'target-not-found' && /sec:x/.test(m.reason)), 'and the reference warns');
    assert.ok(!/section 1/.test(html), 'no section number is printed');
    console.log('PASS: content-model — the line keeps its id; a <xref> to it prints ??xref: id?? and warns');
  }
  {
    const r = flagsOnce('<blockquote>\nQuote.\n\n## H\n\nMore.\n</blockquote>\n', 'quotation holding a heading');
    assert.ok(/<blockquote>\s*<p>Quote\.<\/p>\s*<p><tag-error>[^<]*<\/tag-error>H<\/p>\s*<p>More\.<\/p>\s*<\/blockquote>/.test(r.html),
      `a heading nesting filled gives its blocks back after the line — ${r.html}`);
    const i = flagsOnce('Before.\n\n<i | a\n\n# Heading\n\nmore>\n\nAfter.\n', 'italic holding a heading');
    assert.ok(!/<section/.test(i.html) && /<p>Heading<\/p>/.test(i.html), `the heading in the italic is a line — ${i.html}`);
    assert.ok(i.warnings[0].reason.endsWith('"Heading" is shown as an ordinary line.'), i.warnings[0].reason);
    const two = flagsOnce('A<note | x\n\n## One\n\n## Two\n\ny> b.\n', 'note holding two headings');
    assert.ok(two.html.includes(mark('note', 'may not hold 2 headings; they are shown as lines')), two.html);
    assert.equal(two.warnings[0].reason,
      '<note> may not hold 2 headings. "One" and "Two" are shown as ordinary lines, with no number and no entry in the contents.');
    console.log('PASS: content-model — a nested heading gives its blocks back; an italic\'s heading and two headings in a note are lines');
  }
  {
    const r = flagsNothing('<aside>\nBox.\n\n## In aside\n\nMore.\n</aside>\n', 'aside holding a heading');
    assert.ok(/<sub-section-title>/.test(r.html), 'an aside may hold a heading: it stays a titled section');
    console.log('PASS: content-model — a heading in an aside stays a section');
  }

  // ── C. A heading of depth 4 to 6 (#590, reply 22 question 6a) ──────────────────────────────
  {
    const r = flagsOnce('Alpha <note | First.\n\n#### Deep head\n\nLast.> omega.\n', 'note holding ####');
    assert.ok(r.html.includes(`<p>${mark('note', 'may not hold a heading; it is shown as a line')}Deep head</p>`), `the deep heading is a line — ${r.html}`);
    assert.ok(!/<h4>/.test(r.html), 'no <h4> inside the note');
    assert.equal(r.warnings[0].reason,
      '<note> may not hold a heading. "Deep head" is shown as an ordinary line, with no number and no entry in the contents.');
    const top = flagsNothing('#### Deep head\n\nText.\n', '#### at the top level');
    assert.ok(/<h4>Deep head<\/h4>/.test(top.html), 'at the top level it stays <h4>, as the gate passes it through');
    const box = flagsNothing('<aside>\nBox.\n\n#### Deep head\n</aside>\n', '#### in an aside');
    assert.ok(/<h4>Deep head<\/h4>/.test(box.html), 'an aside may hold a heading: it stays <h4>');
    console.log('PASS: content-model — a heading of depth 4 to 6 in a note is a line; at the top level and in an aside it stays');
  }

  // ── The page mark depends only on what the tag holds; the cause is on the stream (review) ──
  {
    const one = flagsOnce('<b | ## Head h>\n', 'a heading in a bold, on one line');
    const two = flagsOnce('<b>\n<sub-section | Head h>\n</b>\n', 'the same, as lift writes it back');
    assert.deepEqual(marks(one.html), marks(two.html), 'the same mark whatever the form and the line breaks');
    const pipe = flagsOnce('<b | one\n\ntwo>\n', 'a pipe form across lines');
    const long = flagsOnce('<b>\nalpha\n\nbeta\n</b>\n', 'a long form across lines');
    assert.ok(/A closing > is probably missing/.test(pipe.warnings[0].reason), 'a pipe form that ran on names the likely missing >');
    assert.ok(!/closing >/.test(long.warnings[0].reason), `a long form closes at its own closing tag: no > is blamed — ${long.warnings[0].reason}`);
    // A display alone between blank lines is a paragraph that holds it (#482: it sits in a line of text), so the bold
    // holds two paragraphs: the words, and the display.
    const odd = flagsOnce('A <b | one\n\n<$$ x $$>\n\n> b.\n', 'a paragraph beside a display');
    assert.ok(odd.warnings[0].reason.startsWith('<b> holds 2 paragraphs, which it may not hold: it holds only words.'), odd.warnings[0].reason);
    console.log('PASS: content-model — the mark is the same for every form and layout; only a pipe form that ran on is told of a missing >');
  }
  {
    const r = flagsOnce('Line one.\n\nSome *alpha <## Head h ##> beta* after.\n', 'emphasis holding a heading');
    assert.ok(r.warnings[0].place && r.warnings[0].place.start.line === 3, `a tag with no range of its own is located at what it may not hold — ${JSON.stringify(r.warnings[0].place)}`);
    const empty = flagsOnce('A<note | x\n\n##\n\ny> b.\n', 'a heading with no words in a note');
    assert.equal(empty.warnings[0].reason, '<note> may not hold a heading. It has no words, with no number and no entry in the contents.');
    console.log('PASS: content-model — a warning always has a place; a heading with no words is named so');
  }

  // ── A paragraph holds words; among words a heading's words stand in its place (review) ─────
  {
    const r = flagsOnce('<config toc=true toc-location=body />\n\n# One\n\nA claim.<note | The note says <sub-section #sec:inl | Head h> in a sentence.> More.\n\nSee <xref @sec:inl>.\n',
      'a heading inside a note\'s sentence');
    assert.ok(r.html.includes(`<p><sup>1</sup> The note says ${mark('sub-section', 'a heading inside a paragraph; its words stay in the paragraph')}Head h in a sentence. <a href="#noteref-1"`), r.html);   // the note's number and arrow stand in its paragraph (#816)
    assert.ok(!/<sub-section/.test(r.html), 'no section is built inside the sentence');
    assert.equal(r.warnings[0].reason, 'A paragraph may not hold a heading. "Head h" stays as words of the paragraph, with no number and no entry in the contents.');
    const toc = (r.html.match(/<nav[\s\S]*?<\/nav>/) ?? [''])[0];
    assert.ok(!/Untitled|Head h/.test(toc), `no contents entry — ${toc}`);
    assert.ok(r.html.includes('??xref: sec:inl??'), 'a <xref> to it is unresolved, not a number');
    flagsOnce('<theorem | Every bounded sequence <## Head in theorem ##> has a convergent subsequence.>\n', 'a heading in a theorem\'s sentence');
    const top = flagsOnce('Line one.\n\nThe paragraph says <sub-section | Head h> in a sentence.\n', 'a heading inside a paragraph at the top level');
    assert.equal(`${top.warnings[0].place.start.line}:${top.warnings[0].place.start.column}`, '3:20', 'located at the heading, not the paragraph');
    console.log('PASS: content-model — a heading inside a paragraph, in a note, a theorem or at the top level, is flagged and stays as words');
  }
  {
    const b = flagsOnce('A <b | alpha <## Head h ##> beta> b.\n', 'a heading among the words of a bold');
    assert.ok(b.html.includes(`<b>alpha ${mark('b', 'holds a heading, which it may not hold')}Head h beta</b>`), `its words stand in its place — ${b.html}`);
    assert.ok(b.warnings[0].reason.endsWith('"Head h" stays as words.'), b.warnings[0].reason);
    const i = flagsOnce('Some *alpha <## Head h ##> beta* after.\n', 'a heading among the words of an emphasis');
    assert.ok(!/<i>[^]*<p>[^]*<\/i>/.test(i.html), `no paragraph is made inside the italic — ${i.html}`);
    console.log('PASS: content-model — among words, a heading\'s words stand in its place');
  }
  {
    const deep = flagsOnce('A claim.<note | First.\n\n<#### A deep heading ####>\n\nLast.> More.\n', 'a heading inside a heading\'s title, in a note');
    assert.ok(!/<(sub-)*section[ >]/.test(deep.html), `no section survives inside the line — ${deep.html}`);
    assert.ok(/A deep heading/.test(deep.html), 'its words stay');
    const inner = flagsOnce('A claim.<note | First.\n\n<sub-section | Head <# Inner #>>\n\nLast.> More.\n', 'a section in a section\'s title, in a note');
    assert.ok(!/<(sub-)*section[ >]/.test(inner.html) && /Head Inner/.test(inner.html), `the inner heading's words join the line — ${inner.html}`);
    const glued = flagsOnce('A<note | x\n\n<section>\nBody one.\n\nBody two.\n</section>\n\ny> b.\n', 'a long-form section in a note');
    assert.ok(/Body one\. Body two\./.test(glued.html), `a title of several paragraphs keeps a space — ${glued.html}`);
    console.log('PASS: content-model — a heading inside a heading\'s title is words; a title of several paragraphs keeps its spaces');
  }

}
