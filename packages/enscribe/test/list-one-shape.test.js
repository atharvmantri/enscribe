// End-to-end tests for lists (notes/specs/lists.md): every spelling of a list is one shape after the gate, a `<list>`
// tag holding only `<li>` tags (#484, part 2), and its page follows from that shape.
//
// Items are OPEN MARKERS — `<li>` (canonical) or the `<->` / `<*>` sigils — whose content is the flow that FOLLOWS
// the marker, peer-closed by the next marker, a nested `<list>`, or `</list>`; `<li | words>` writes an item's words
// after a bar; the `-` / `*` markdown idiom is accepted too. An item of exactly one paragraph shows it bare, an item
// of more shows each in `<p>` (the tight/loose state, notes/specs/shape-tokens.md). `<list ordered>` is ordered;
// `marker=` / `start` / `reversed` are display args.
import assert from 'node:assert';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';

const processed = (src) => buildEnscribePipeline({ embedResources: false, dslMode: 'skip' }).processSync(src);
const render = (src) => String(processed(src));
const said = (src) => processed(src).messages.map((m) => m.reason);

/** The tree after the gate, each node as its type or tag name, with what it holds: `list[li[text], li[text]]`. */
const shapeOf = (src) => {
  const show = (n) => {
    const kids = Array.isArray(n.content) ? n.content : (n.children ?? []);
    const name = n.type === 'enscribeTag' ? n.tagname : n.type;
    return kids.length ? `${name}[${kids.map(show).join(', ')}]` : name;
  };
  return liftToCanonicalMdast(src).children.map(show).join(' ');
};

// The first <ul>…</ul> / <ol>…</ol> block, whitespace-collapsed, so equality
// assertions compare list structure rather than indentation.
const listOf = (html) => {
  const m = html.match(/<(ul|ol)[^>]*>[\s\S]*?<\/\1>/);
  return m ? m[0].replace(/\s+/g, ' ').trim() : '(no list)';
};
// The opening <ul …> / <ol …> tag (with its attributes), for display-arg checks.
const openTagOf = (html) => {
  const m = html.match(/<(ul|ol)[^>]*>/);
  return m ? m[0] : '(no list)';
};

export function run() {
  // ── canonical <li> markers → <ul><li> ──────────────────────────────────────
  {
    const html = render('<list>\n<li> first item\n<li> second item\n</list>');
    assert.strictEqual(
      listOf(html),
      '<ul> <li>first item</li> <li>second item</li> </ul>',
      '<list> + <li> markers → <ul> with <li> children',
    );
    console.log('PASS: <list> + <li> markers → <ul>/<li>');
  }

  // ── all registers (<li>, <->, <*>, `-`, `*`) → identical eHTML ────────────
  {
    const li        = render('<list>\n<li> a\n<li> b\n</list>');
    const dash       = render('<list>\n<-> a\n<-> b\n</list>');
    const star       = render('<list>\n<*> a\n<*> b\n</list>');
    const idiom      = render('<list>\n- a\n- b\n</list>');
    const starIdiom  = render('<list>\n* a\n* b\n</list>');
    assert.strictEqual(listOf(li), '<ul> <li>a</li> <li>b</li> </ul>', '<li> baseline');
    assert.strictEqual(listOf(dash), listOf(li), '<-> sigil ≡ <li>');
    assert.strictEqual(listOf(star), listOf(li), '<*> sigil ≡ <li>');
    assert.strictEqual(listOf(idiom), listOf(li), '`-` idiom ≡ <li>');
    assert.strictEqual(listOf(starIdiom), listOf(li), '`*` idiom ≡ <li>');
    console.log('PASS: <li> / <-> / <*> / `-` / `*` all lower to identical eHTML');
  }

  // ── <list ordered> → <ol> ──────────────────────────────────────────────────
  {
    const html = render('<list ordered>\n<li> step one\n<li> step two\n</list>');
    assert.strictEqual(
      listOf(html),
      '<ol> <li>step one</li> <li>step two</li> </ol>',
      '<list ordered> → <ol>',
    );
    console.log('PASS: <list ordered> → <ol>');
  }

  // ── multi-paragraph item (peer-close): the following paragraph joins the item
  {
    const html = render('<list>\n<li> Para one.\n\nPara two.\n<li> Item two\n</list>');
    assert.ok(
      /<li>\s*<p>Para one\.<\/p>\s*<p>Para two\.<\/p>\s*<\/li>/.test(html),
      'an item holds the marker line plus the following paragraph (peer-close)',
    );
    console.log('PASS: multi-paragraph item (peer-close)');
  }

  // ── nested <list> inside an item, outer resumes after it ────────────────────
  {
    const html = render(
      '<list>\n<li> Outer A\n<li> Outer B\n<list>\n<li> Inner 1\n<li> Inner 2\n</list>\n<li> Outer C\n</list>',
    );
    assert.ok(html.includes('<li>Inner 1</li>') && html.includes('<li>Inner 2</li>'), 'inner items render');
    assert.ok(/<ul>[\s\S]*<ul>[\s\S]*<\/ul>[\s\S]*<\/ul>/.test(html), 'a nested <ul> is present');
    assert.ok(html.includes('Outer C'), 'content after the nested list resumes the outer list');
    console.log('PASS: nested <list> → nested <ul> inside the item');
  }

  // ── display args: marker= → list-style-type; start / reversed → <ol> attrs ──
  {
    const bullet = render('<list marker=square>\n<li> a\n</list>');
    assert.ok(openTagOf(bullet).includes('list-style-type: square'), 'marker= sets list-style-type');
    const ord = render('<list ordered marker=lower-roman start=3 reversed>\n<li> x\n<li> y\n</list>');
    const tag = openTagOf(ord);
    assert.ok(tag.includes('list-style-type: lower-roman'), 'ordered marker= sets list-style-type');
    assert.ok(/start="?3"?/.test(tag), 'start=N → <ol start>');
    assert.ok(/\breversed\b/.test(tag), 'reversed → <ol reversed>');
    console.log('PASS: marker= / start / reversed ride to the rendered list');
  }

  // ── unknown marker= falls back to the default (no style emitted) ────────────
  {
    const html = render('<list marker=bogus>\n<li> a\n</list>');
    assert.ok(!openTagOf(html).includes('list-style-type'), 'an unknown marker value is not emitted');
    console.log('PASS: unknown marker= → default (no style)');
  }

  // ── inline tags inside an item are parsed, not literal ──────────────────────
  {
    const html = render('<list>\n<li> see <em | this> word\n</list>');
    assert.ok(html.includes('<li>see <em>this</em> word</li>'), 'inline <em> inside a marker renders');
    console.log('PASS: inline tag inside a <li> item is parsed');
  }

  // ── flow-only: prose `<-` / `->` is NEVER claimed ──────────────────────────
  {
    const html = render('Map A <- B, then C -> D, done.');
    assert.ok(!html.includes('<li>'), 'prose arrows do not create a list item');
    assert.ok(!html.includes('parse-error'), 'prose `<-` does not raise a parse error');
    const text = html.replace(/&#x3C;/g, '<').replace(/&#x3E;/g, '>');
    assert.ok(text.includes('Map A <- B, then C -> D, done.'), 'the arrow sentence renders verbatim');
    const r = render('The value x <- y is assigned.');
    assert.ok(!r.includes('<li>') && !r.includes('parse-error'), '`x <- y` in prose is left literal');
    console.log('PASS: prose `<-` / `->` is not claimed (flow-only markers)');
  }

  // ── the `<list>` container is not itself mis-claimed by the `<li` marker ─────
  {
    const html = render('<list>\n<li> ok\n</list>');
    assert.strictEqual(listOf(html), '<ul> <li>ok</li> </ul>', '<list> parses as the container');
    console.log('PASS: <list> container is not mis-claimed as a marker');
  }

  // ── regression guard: a bare markdown list is byte-identical to <list>+idiom
  {
    const bare = render('- first item\n- second item');
    const wrapped = render('<list>\n- first item\n- second item\n</list>');
    assert.strictEqual(listOf(bare), listOf(wrapped), 'bare `-` list == <list> + `-` idiom (same render path)');
    console.log('PASS: bare `-` list render unchanged (reuses the same path)');
  }

  // ── #484, part 2: one shape after the gate, whatever the spelling ─────────────
  {
    const spellings = {
      markdown: '- one\n- two',
      'markdown in a list': '<list>\n- one\n- two\n</list>',
      li: '<list>\n<li> one\n<li> two\n</list>',
      sign: '<list>\n<-> one\n<-> two\n</list>',
      bar: '<list>\n<li | one>\n<li | two>\n</list>',
    };
    for (const [name, src] of Object.entries(spellings)) {
      assert.strictEqual(shapeOf(src), 'list[li[paragraph[text]], li[paragraph[text]]]', `${name}: a <list> tag holding <li> tags, each its paragraph, after the gate`);
    }
    const ordered = liftToCanonicalMdast('1. one\n2. two').children[0];
    assert.ok(ordered?.tagname === 'list' && ordered.booleans?.ordered === true, 'Markdown\'s 1. is <list> with its flag ordered');
    console.log('PASS: every spelling of a list is one <list> tag holding <li> tags after the gate');
  }

  // ── an item of one paragraph is bare; a blank line changes nothing (RUL-3) ──────
  {
    assert.strictEqual(listOf(render('- one\n\n- two')), '<ul> <li>one</li> <li>two</li> </ul>', 'a blank line between items gives no <p>');
    const tag = render('<list>\n<li> Outer B\n<list>\n<li> Inner\n</list>\n<li> C\n</list>');
    const md = render('- Outer B\n  - Inner\n- C');
    const whole = (h) => h.match(/<ul>[\s\S]*<\/ul>/)[0].replace(/\s+/g, ' ');
    assert.ok(whole(tag).includes('<li>Outer B <ul> <li>Inner</li> </ul> </li> <li>C</li>'), `one paragraph beside a nested list is bare: ${whole(tag)}`);
    assert.strictEqual(whole(tag), whole(md), 'the tag spelling and the Markdown spelling give one page');
    console.log('PASS: an item of one paragraph shows it bare, beside a nested list too; a blank line changes nothing');
  }

  // ── nothing an author wrote vanishes without a word ─────────────────────────────
  {
    const stray = '<list>\nStray words.\n<li> a\n</list>';
    assert.ok(render(stray).includes('Stray words.'), 'words before the first item are kept');
    assert.ok(said(stray).some((m) => m.includes('before its first item')), `words before the first item are said: ${JSON.stringify(said(stray))}`);
    assert.strictEqual(listOf(render('<list>\n<li | one>\n<li | two>\n</list>')), '<ul> <li>one</li> <li>two</li> </ul>', 'an item written with a bar is shown');
    const middle = 'A sentence with <li> in it.';
    assert.ok(!render(middle).includes('list-item'), 'a marker in a sentence does not print an internal name');
    assert.ok(said(middle).some((m) => m.includes('stands only in a list')), `a marker in a sentence is said: ${JSON.stringify(said(middle))}`);
    console.log('PASS: words before the first item, an item with a bar and a marker in a sentence are each shown or said');
  }

  // ── a task list's box is printed as typed (#481) ───────────────────────────────
  {
    const html = render('- [ ] alpha\n- [x] beta');
    assert.ok(!html.includes('type="checkbox"'), 'no box is drawn');
    assert.strictEqual(listOf(html), '<ul> <li>[ ] alpha</li> <li>[x] beta</li> </ul>', 'the box is the item\'s own words');
    console.log('PASS: a task list\'s box is printed as typed');
  }

  // ── a heading in an item is a line, and the next item stays an item (#616) ──────
  {
    const src = '<list>\n<li> ## Heading\n<li> two\n</list>';
    const html = render(src);
    assert.ok(!/<(sub-)*section[ >]/.test(listOf(html)), 'the heading is no section');
    assert.ok(/<li>[^]*Heading[^]*<\/li>\s*<li>two<\/li>/.test(html), 'the next item stays an item');
    assert.ok(said(src).some((m) => m.startsWith('<li> may not hold a heading')), `the heading is said: ${JSON.stringify(said(src))}`);
    console.log('PASS: a heading in an item is shown as a line, and the next item stays an item');
  }

  // ── an item's words stay one line: a note's number, a reference, a tag in the words (the review of #484) ───────
  {
    const note = render('<list>\n<li> Drawings<note | A note.>\n<li> Tables\n</list>');
    assert.ok(/<li>Drawings<sup/.test(note), `a note's number stands right after the item's words: ${listOf(note)}`);
    const xref = render('<fig #fig:a src=a.png | A.>\n\n- See <xref @fig:a>.\n- Two');
    assert.ok(/<li>See <a[^>]*>[^<]*<\/a>\.<\/li>/.test(xref), `a reference and the stop after it stand together: ${listOf(xref)}`);
    const tags = render('- Press <kbd | Enter> now.\n- Write to <email | me@example.org> today.');
    assert.ok(/<li>Press <kbd>Enter<\/kbd> now\.<\/li>/.test(tags), `a tag in an item's words stays in its line: ${listOf(tags)}`);
    console.log('PASS: an item\'s words stay one line, with a note\'s number, a reference or a tag in them');
  }

  // ── an author's own <list-item> is no marker: it stays an unknown tag (the review of #484) ───────────────────
  {
    const html = render('Golf <list-item | *hotel*>.');
    assert.ok(html.includes('&#x3C;list-item | <i>hotel</i>>'), `it is shown as typed: ${html.match(/<p>[^]*?<\/p>/)?.[0]}`);
    assert.ok(!said('Golf <list-item | *hotel*>.').some((m) => m.includes('stands only in a list')), 'it is not said to be an item');
    const inList = render('<list>\n<li> one\n<list-item | two>\n</list>');
    assert.ok(inList.includes('two'), 'inside a list it is kept, not an empty item');
    console.log('PASS: an author\'s own <list-item> stays an unknown tag, in a sentence and in a list');
  }
}
