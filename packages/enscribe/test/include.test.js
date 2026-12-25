// Tests for #424 — <include src=…>: the transclusion substitution primitive
// (master-document.md §Transclusion, point 3) + cycle detection (§Recursion and
// cycles). The spec's own examples, verbatim where it gives them.
//
// Covers:
//   - the motivating example: prose, include, prose, include, prose — each splices
//     at its spot, interstitial text reads in place (document order preserved)
//   - nested include (child includes grandchild), paths composed FILE-relative
//   - structure crosses the splice boundary: an element opened inside an included
//     file stays open (the deepest-open-container rule) and a peer inside an
//     included file closes a caller-opened element
//   - cycle: the visible ??include cycle: a → b → a?? marker, the splice skipped,
//     assembly continues (before/after content intact); the chain seeds from the
//     master via selfSrc so the FULL chain is named
//   - typed-twice legality: the same file included at two sites splices twice; its
//     duplicate ids fall to the ordinary duplicate-id handling, not an assembler error
//   - a missing include target renders the visible load-failure marker
//   - an <include> inside a minipage is rejected visibly (the sealed box has no
//     outward pulls)

import assert from 'node:assert/strict';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { assembleMasterDocument, hasMasterSrcEntries } from '../src/master-document/assemble.js';

// An fs-free harness: files live in a map; resolve is identity (map keys are the
// composed master-relative paths — exactly the browser preload shape).
function render(files, masterName = 'master.emd', warnings = [], reads = []) {
  const proc = buildEnscribePipeline({});
  const tree = assembleMasterDocument({
    source: files[masterName],
    readFile: (p) => {
      reads.push(p);
      if (!(p in files)) throw new Error(`no such file: ${p}`);
      return files[p];
    },
    resolve: (rel) => rel,
    parse: (s) => proc.parse(s),
    warn: (m) => warnings.push(m),
    selfSrc: masterName,
  });
  const file = { data: {} };
  return String(proc.stringify(proc.runSync(tree, file), file));
}

export function run() {
  let passed = 0;

  // ── the motivating example: prose, include, prose, include, prose ───────────
  {
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\nOpening prose.\n\n<include src=one.emd />\n\nBetween the includes.\n\n<include src=two.emd />\n\nClosing prose.\n',
      'one.emd': 'First spliced.\n',
      'two.emd': 'Second spliced.\n',
    });
    const order = ['Opening prose', 'First spliced', 'Between the includes', 'Second spliced', 'Closing prose']
      .map((s) => html.indexOf(s));
    assert.ok(order.every((i) => i >= 0), 'all five passages render');
    assert.deepEqual([...order].sort((a, b) => a - b), order, 'document order preserved through the splices');
    console.log('PASS: prose, include, prose, include, prose — each splices at its spot');
    passed++;
  }

  // ── nested include; paths compose file-relative ──────────────────────────────
  {
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\n<include src=deep/mid.emd />\n',
      'deep/mid.emd': 'Middle content.\n\n<include src=leaf.emd />\n',
      'deep/leaf.emd': 'Leaf content (deep/-relative).\n',
    });
    assert.match(html, /Middle content/, 'mid splices');
    assert.match(html, /Leaf content/, 'leaf splices — src resolved relative to deep/mid.emd, not the master');
    console.log('PASS: nested include, paths composed file-relative (recursively)');
    passed++;
  }

  // #620: a chapter can supply a section from a file beside it, just like the master.
  {
    const warnings = [], reads = [];
    const html = render({
      'master.emd': '<meta type=book title="Two" />\n\n<chapter src=ch/ch1.emd />\n',
      'ch/ch1.emd': '<meta title="Chapter One" />\n\n<section src=sub.emd />\n\nAfter the section file.\n',
      'ch/sub.emd': '<meta title="Sub Section" />\n\nSub section words.\n\n<include src=more.emd />\n',
      'ch/more.emd': 'More words.\n',
    }, 'master.emd', warnings, reads);
    assert.deepEqual(reads, ['ch/ch1.emd', 'ch/sub.emd', 'ch/more.emd']);
    assert.match(html, /<section id="sec:sub-section">[\s\S]*?<h3>Sub Section<\/h3>[\s\S]*?Sub section words\.[\s\S]*?More words\.[\s\S]*?After the section file\.[\s\S]*?<\/section>/);
    assert.deepEqual(warnings, []);
    console.log('PASS: #620 — a chapter splices its sourced section and inner include in place');
    passed++;
  }

  {
    const warnings = [];
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\n<include src=part.emd />\n',
      'part.emd': '<section src=./part.emd />\n\n<section src=missing.emd | Still here>\n\nAfter.\n',
    }, 'master.emd', warnings);
    assert.match(html, /include cycle: part\.emd → part\.emd/);
    assert.match(html, /Still here[\s\S]*?enscribe-master-src-error[\s\S]*?After\./);
    assert.ok(warnings.some((m) => m.includes('cycle detected')));
    assert.ok(warnings.includes('include: could not load <section src=missing.emd>: no such file: missing.emd'),
      'a missing section file named in a loaded file: the one wording (no "resolved" when it is the path as written)');
    console.log('PASS: #620 — a nested cycle or missing section is visible and assembly continues');
    passed++;
  }

  // #620: a section (or chapter) entry whose file closes a loop keeps its element — its heading and
  // number — with the loop box as its body, exactly as a missing file does (master-document.md
  // §Recursion and cycles: `<section src=f | T>` is `<section | T>` + the include, and only the
  // include fails).
  {
    const warnings = [];
    const html = render({
      'book.emd': '<meta type=book title="B" />\n\n<chapter src=ch/one.emd />\n\n<chapter src=book.emd | Again>\n\nAfter again.\n',
      'ch/one.emd': '<meta title="One" />\n\nOne words.\n\n<section src=one.emd | Self>\n\nAfter self.\n',
    }, 'book.emd', warnings);
    assert.match(html, /<h3>Self<\/h3>[\s\S]*?include cycle: ch\/one\.emd → ch\/one\.emd[\s\S]*?After self\./,
      'the section that names its own file keeps its heading; the loop box is its body');
    assert.match(html, /<h2>Again<\/h2>[\s\S]*?include cycle: book\.emd → book\.emd[\s\S]*?After again\./,
      'a chapter that names the master keeps its heading too');
    assert.equal(warnings.filter((w) => w.includes('cycle')).length, 2, 'one warning per loop');
    console.log('PASS: #620 — a section or chapter whose file closes a loop keeps its heading, the loop box as its body');
    passed++;
  }

  // #620: every structural element can come from a file — the sections at every depth and the book
  // parts in both spellings (master-document.md §Structure entries), in the master and in any file it
  // names. Before, a sub-section, a sub-sub-section and a `<book-part type=… src>` showed their heading
  // and lost their file's text with no message.
  {
    const warnings = [];
    const article = render({
      'master.emd': '<meta type=article title="T" />\n\n<section src=sec.emd | Sec>\n\nAfter sec.\n\n<sub-section src=top-sub.emd | Top sub>\n',
      'sec.emd': 'Sec words.\n\n<sub-section src=parts/sub.emd | Sub>\n',
      'parts/sub.emd': 'Sub words.\n\n<sub-sub-section src=deep.emd | Deep>\n',
      'parts/deep.emd': 'Deep words.\n',
      'top-sub.emd': 'Top sub words.\n',
    }, 'master.emd', warnings);
    assert.match(article,
      /<h2>Sec<\/h2>[\s\S]*?Sec words\.[\s\S]*?<h3>Sub<\/h3>[\s\S]*?Sub words\.[\s\S]*?<h4>Deep<\/h4>[\s\S]*?Deep words\.[\s\S]*?After sec\.[\s\S]*?<h3>Top sub<\/h3>[\s\S]*?Top sub words\./,
      'a sub-section and a sub-sub-section bring their files in, in the master and below it');
    const book = render({
      'book.emd': '<meta type=book title="B" />\n\n<book-part type=chapter src=ch.emd | Canonical>\n\nAfter canonical.\n',
      'ch.emd': 'Chapter words.\n\n<book-part type=appendix src=app.emd | Notes>\n',
      'app.emd': 'Appendix words.\n',
    }, 'book.emd', warnings);
    assert.match(book, /<h2>Canonical<\/h2>[\s\S]*?Chapter words\./, 'a `<book-part type=chapter src>` brings its file in');
    assert.match(book, /Notes[\s\S]*?Appendix words\./, 'a `<book-part>` named inside a chapter file brings its file in');
    assert.deepEqual(warnings, [], 'no warning');
    console.log('PASS: #620 — sub-sections, sub-sub-sections and `<book-part>` in its full spelling can come from a file');
    passed++;
  }

  // #620, Ariel's ruling (a): a reference list stands where its file is spliced. In any file the master
  // names, by any route (a section tag, an include) and at any depth, a `<bibliography>` inside a chapter
  // is that chapter's list — as if typed in the chapter's own file (master-document.md §Citations).
  {
    const LIB = '<data>\n<library bibtex |\n@book{h1, title={Herons}, year=2001}\n@book{h2, title={Egrets}, year=2002}\n@book{h3, title={Storks}, year=2003}\n>\n</data>\n';
    const bookOf = (files) => render({ 'book.emd': `<meta type=book title="B" />\n\n<chapter src=ch/one.emd />\n\n<include src=between.emd />\n\n<chapter src=ch/two.emd />\n\n${LIB}`, ...files }, 'book.emd');
    const base = {
      'between.emd': 'Between cites <cite @h2>.\n',
      'ch/two.emd': '<meta title="Two" />\n\nTwo cites <cite @h3>.\n',
    };
    // the list in a file that the chapter file INCLUDES (today: the book's list, at the end)
    const viaInclude = bookOf({ ...base, 'ch/one.emd': '<meta title="One" />\n\nOne cites <cite @h1>.\n\n<include src=refs.emd />\n', 'ch/refs.emd': '<bibliography />\n' });
    // the list in a SECTION file inside the chapter file
    const viaSection = bookOf({ ...base, 'ch/one.emd': '<meta title="One" />\n\nOne cites <cite @h1>.\n\n<section src=refs.emd | Sources>\n', 'ch/refs.emd': '<bibliography />\n' });
    // the list typed in the chapter file itself — the reference both must equal
    const typed = bookOf({ ...base, 'ch/one.emd': '<meta title="One" />\n\nOne cites <cite @h1>.\n\n<bibliography />\n' });
    const chapterOne = (html) => html.slice(html.indexOf('<h2>One</h2>'), html.indexOf('<h2>Two</h2>'));
    for (const [label, html] of [['typed in the chapter file', typed], ['included into the chapter file', viaInclude], ['in a section file', viaSection]]) {
      const one = chapterOne(html);
      assert.match(one, /<bibliography>[\s\S]*?csl-entry-id="h1"[\s\S]*?<\/bibliography>/, `${label}: chapter One holds its own list`);
      assert.ok(!/csl-entry-id="h3"/.test(one), `${label}: chapter One's list does not hold chapter Two's reference`);
      assert.ok(!/<book-back>[\s\S]*<bibliography>/.test(html), `${label}: no book-level list at the end`);
    }
    // a list in a file the MASTER includes between two chapters stands inside the chapter before it
    const between = bookOf({ ...base, 'between.emd': 'Between cites <cite @h2>.\n\n<bibliography />\n', 'ch/one.emd': '<meta title="One" />\n\nOne cites <cite @h1>.\n' });
    assert.match(chapterOne(between), /<bibliography>[\s\S]*?csl-entry-id="h2"[\s\S]*?<\/bibliography>/, 'an included list between chapters is the chapter-before\'s list');
    assert.ok(!/<book-back>[\s\S]*<bibliography>/.test(between), 'and not the book\'s');
    // a list in a file the master includes BEFORE the first chapter stands at book level: the book's list
    const front = render({
      'book.emd': `<meta type=book title="B" />\n\nLead cites <cite @h3>.\n\n<include src=front.emd />\n\n<chapter src=ch/one.emd />\n\n${LIB}`,
      'front.emd': 'Front words.\n\n<bibliography />\n',
      'ch/one.emd': '<meta title="One" />\n\nOne cites <cite @h1>.\n',
    }, 'book.emd');
    assert.match(front, /<book-back>[\s\S]*?<bibliography>[\s\S]*?csl-entry-id="h1"[\s\S]*?csl-entry-id="h3"/, 'a list standing before the first chapter is the book\'s list');
    assert.ok(!/<book-front>[\s\S]*?<bibliography>[\s\S]*?<\/book-front>/.test(front), 'and no empty list is left in the front matter');
    // an article: a section file's list is the article's list, and it stands where it is written, between that section
    // and the next (#521; ruled by Ariel, 2026-12-24: "if they choose it, that's where it goes")
    const article = render({
      'a.emd': `<meta type=article title="A" />\n\nLead cites <cite @h1>.\n\n<section src=s.emd | S>\n\n<section | Next>\n\nNext cites <cite @h3>.\n\n${LIB}`,
      's.emd': 'S cites <cite @h2>.\n\n<bibliography />\n',
    }, 'a.emd');
    assert.match(article, /<h2>S<\/h2>[\s\S]*?<bibliography>[\s\S]*?csl-entry-id="h1"[\s\S]*?csl-entry-id="h3"[\s\S]*?<\/bibliography>[\s\S]*?<h2>Next<\/h2>/, 'article: the list is the article\'s, where it is written, between S and Next');
    assert.ok(!/<article-back>[\s\S]*<bibliography>/.test(article), 'article: and not at its end');
    console.log('PASS: #620 — a reference list in any named file, by any route, is the list of the chapter it stands in');
    passed++;
  }

  // ── structure crosses the boundary: deepest-open-container ──────────────────
  {
    // chapter1.emd ends with an OPEN sub-section (the spec's own example): master
    // text after the include lands INSIDE it — exactly as if typed in one file.
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\n<include src=part.emd />\n\nMore master text.\n',
      'part.emd': '<section | Outer>\n\nSection prose.\n\n<sub-section | Fine print>\n\nSome fine print.\n',
    });
    const sub = html.slice(html.indexOf('<sub-section'), html.indexOf('</sub-section>'));
    assert.match(sub, /More master text/, 'text after the include lands in the deepest open container (the sub-section)');
    console.log('PASS: an element opened in an included file stays open — deepest-open-container');
    passed++;
  }

  // ── structure crosses the boundary: peer-close from inside the splice ───────
  {
    // The caller opens a section; the included file opens a PEER section — the file
    // boundary is invisible to peer-closing, so the caller's section closes.
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\n<section | Caller>\n\nCaller prose.\n\n<include src=peer.emd />\n',
      'peer.emd': '<section | Peer>\n\nPeer prose.\n',
    });
    const caller = html.slice(html.indexOf('Caller prose'), html.indexOf('Peer prose'));
    assert.match(caller, /<\/section>/, "the included file's peer section closed the caller's section");
    console.log('PASS: a peer tag inside an included file closes a caller-opened element');
    passed++;
  }

  // ── cycle: visible marker naming the FULL chain, splice skipped, assembly continues ──
  {
    const warnings = [];
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\nBefore.\n\n<include src=b.emd />\n\nAfter.\n',
      'b.emd': 'B content.\n\n<include src=master.emd />\n',
    }, 'master.emd', warnings);
    assert.match(html, /\?\?include cycle: master\.emd → b\.emd → master\.emd\?\?/, 'the marker names the full chain');
    assert.match(html, /enscribe-include-error/, 'the marker renders in the visible error family');
    assert.match(html, /Before\./, 'content before the cycle renders');
    assert.match(html, /After\./, 'content after the cycle renders — assembly continued');
    assert.match(html, /B content/, "the non-cyclic part of b.emd spliced");
    assert.ok(warnings.some((w) => /cycle detected/.test(w) && /master\.emd → b\.emd → master\.emd/.test(w)),
      'the warning carries the chain as provenance');
    console.log('PASS: cycle — visible ??include cycle: a → b → a?? marker, skipped splice, assembly continues');
    passed++;
  }

  // ── typed-twice legality + ordinary duplicate-id handling ────────────────────
  {
    const warnings = [];
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\n<include src=frag.emd />\n\nBetween.\n\n<include src=frag.emd />\n',
      'frag.emd': '<figure #fig:x | A captioned figure.>\n\nFragment prose.\n',
    }, 'master.emd', warnings);
    assert.equal((html.match(/Fragment prose/g) ?? []).length, 2, 'the same file splices at BOTH sites (typed-twice)');
    assert.doesNotMatch(html, /include cycle/, 'double inclusion is not a cycle');
    // The duplicate #fig:x falls to the ordinary duplicate-id diagnostics — the
    // assembler itself neither errors nor dedupes (one id renders; the collision is
    // the ordinary #403-family concern, not an assembly failure).
    assert.equal((html.match(/id="fig:x"/g) ?? []).length >= 1, true, 'the id renders (no assembler-level suppression)');
    console.log('PASS: typed-twice is legal; duplicate ids fall to ordinary handling');
    passed++;
  }

  // ── missing include target: visible load-failure marker ─────────────────────
  {
    const html = render({
      'master.emd': '<meta type=article title="T" />\n\nBefore.\n\n<include src=nope.emd />\n\nAfter.\n',
    });
    assert.match(html, /enscribe-include-error/, 'a visible marker, never a silent drop');
    assert.match(html, /could not load/, 'the message names the failure');
    assert.match(html, /After\./, 'assembly continues');
    console.log('PASS: a missing include target degrades visibly and assembly continues');
    passed++;
  }

  // ── #413 S1: a missing STRUCTURAL child (<chapter src>) — flagged placeholder, BOTH channels,
  //    the chapter keeps its number (never-fail, doctrine). Distinct from a failed <include>. ──
  {
    const warnings = [];
    const html = render({
      'master.emd': '<meta type=book title="B" />\n\n<chapter src=ch1.emd | First>\n\n<chapter src=missing.emd | Second>\n',
      'ch1.emd': '<meta title="First" />\n\nChapter one body.\n',
    }, 'master.emd', warnings);
    // Channel 1 — the in-document flagged placeholder in the error family (NOT the include family):
    assert.match(html, /enscribe-master-src-error/, 'S1: the missing child renders the master-src error family flag (not a bare <p>)');
    assert.match(html, /role="alert"/, 'S1: the placeholder carries role=alert so the family CSS styles it');
    // (the pipeline typography turns the message's straight quotes into curly quotes, hence the . for the quote)
    // #620: one wording for both kinds of entry, on the page and in the message.
    assert.match(html, /could not load &#x3C;chapter src=missing\.emd>: no such file: missing\.emd/, 'S1: the flag names the tag and the missing source as written');
    // Channel 2 — the stream warning names the failure, in the same words:
    assert.ok(warnings.some((w) => w === 'include: could not load <chapter src=missing.emd>: no such file: missing.emd'),
      'S1: the CLI/console warning names the missing chapter source (second channel)');
    // Never-fail: the chapter is still emitted as a numbered book-part — it keeps its number/title.
    assert.match(html, /Chapter one body/, 'S1: the sibling chapter still renders (assembly continues)');
    assert.equal((html.match(/book-part-type=/g) || []).length, 2, 'S1: the missing chapter keeps its <book-part> — it is still numbered, not dropped');
    assert.ok(html.indexOf('Second') >= 0, 'S1: the missing chapter keeps its title (pipe override survives)');
    console.log('PASS: #413 S1 — a missing structural child renders a flagged placeholder, keeps its number, and warns (both channels)');
    passed++;
  }

  // #998: a one-file book keeps its marker for the interpreter.
  {
    const warnings = [];
    const html = render({ 'master.emd': '<meta type=book title="B" />\n\n<config note-scope=document />\n\n<chapter | Wells>\n\nWater.<note | At dawn.>\n\n<chapter | Notes>\n\n<endnotes />\n' }, 'master.emd', warnings);
    assert.doesNotMatch(html, /enscribe-placement-error/);
    assert.deepEqual(warnings, []);
    assert.match(html, />Notes<[\s\S]*At dawn\./);
    console.log('PASS: #998 — a one-file book places the notes in the Notes chapter');
    passed++;
  }

  // ── #413 S3: a deferred placement marker (<toc>/<endnotes>) in MASTER scope leaves a visible
  //    placeholder + a warning, instead of vanishing silently. Both channels. ──
  {
    const warnings = [];
    const html = render({
      'master.emd': '<meta type=book title="B" />\n\n<toc />\n\n<chapter src=ch1.emd | First>\n',
      'ch1.emd': '<meta title="First" />\n\nChapter one body.\n',
    }, 'master.emd', warnings);
    // Channel 1 — the in-document placeholder (family voice), naming the deferred marker:
    assert.match(html, /enscribe-placement-error/, 'S3: the deferred <toc> leaves a visible placeholder (not a silent drop)');
    assert.match(html, /toc. placement in a multi-file .master. build is deferred/, 'S3: the placeholder names the deferred construct');
    // Channel 2 — the stream warning:
    assert.ok(warnings.some((w) => /master: <toc> placement marker is deferred/.test(w)),
      'S3: the CLI/console warning names the deferred placement (second channel)');
    // Neither channel names an issue (reply 32-15): an author reading the page or the build does not know one.
    const ISSUE = /(?:^|[\s(\[])#\d+/;
    const placeholder = /enscribe-placement-error[^>]*>([\s\S]*?)<\//.exec(html)?.[1] ?? '';
    assert.ok(!ISSUE.test(placeholder), `S3: the placeholder names no issue: ${placeholder}`);
    assert.deepEqual(warnings.filter((w) => ISSUE.test(w)), [], 'S3: the warning names no issue');
    assert.match(html, /Chapter one body/, 'S3: the rest of the book still assembles');
    console.log('PASS: #413 S3 — a deferred master-scope placement marker leaves a visible placeholder + warns (both channels)');
    passed++;
  }

  // ── an <include> inside a minipage is rejected (sealed box, no outward pulls) ──
  {
    const proc = buildEnscribePipeline({});
    const file = { data: {} };
    const html = String(proc.stringify(proc.runSync(proc.parse(
      '<minipage caption="Box" |\n\nBox prose.\n\n<include src=extra.emd />\n\n>\n'), file), file));
    assert.match(html, /enscribe-include-error/, 'the boxed include renders the visible rejection');
    assert.match(html, /not allowed inside a minipage/, 'the message names the seal');
    console.log('PASS: <include> inside a minipage is rejected visibly (no outward pulls)');
    passed++;
  }

  // ── #426: the assembly gate is STRUCTURAL — verbatim src-forms never trigger it ──
  // The contract behind master-document.md §"Substitution before structure": a document enters
  // the assembly path only when its PARSED tree carries an actual src-bearing entry. A src-form
  // inside a code fence or inline-code span is a text node, never an entry.
  {
    const proc = buildEnscribePipeline({});
    const parse = (s) => proc.parse(s);
    // Real entries → TRUE
    assert.equal(hasMasterSrcEntries(parse('<meta type=article title=A />\n\n<section src=s.emd | S>\n')), true,
      'a real <section src> triggers the gate');
    assert.equal(hasMasterSrcEntries(parse('Prose.\n\n<include src=part.emd />\n\nMore.\n')), true,
      'a real <include src> triggers the gate');
    // Fenced / inline-code src-forms → FALSE (the #426 regression's exact shape)
    assert.equal(hasMasterSrcEntries(parse('Teaching:\n\n```\n<include src=methods.emd />\n<chapter src=ch1.emd | One>\n```\n')), false,
      'a FENCED <include src>/<chapter src> example does NOT trigger the gate');
    assert.equal(hasMasterSrcEntries(parse('Splice a file with `<include src=methods.emd />` at its call site.\n')), false,
      'an INLINE-CODE <include src> mention does NOT trigger the gate');
    // The pre-#426 raw regex would have matched all four; the structural gate splits them correctly.
    console.log('PASS: #426 — the assembly gate is structural: real src-entries trigger, fenced/inline src-forms do not');
    passed++;
  }

  // ── #426: one document, both shapes — assembles the REAL entry, ignores the FENCED example ──
  // The load-bearing case: a page that TEACHES <include src> in a fence AND genuinely uses one.
  {
    const reads = [];
    const warnings = [];
    const html = render({
      'master.emd':
        '<meta type=article title="Mixed" />\n\n' +
        'How to transclude — write this:\n\n' +
        '```\n<include src=NEVER_READ.emd />\n```\n\n' +   // fenced: documentation, must NOT be read
        'And here is a real one:\n\n' +
        '<include src=real.emd />\n\n' +
        'End.\n',
      'real.emd': 'REAL_CHILD_BODY spliced in.\n',
    }, 'master.emd', warnings, reads);
    assert.match(html, /REAL_CHILD_BODY/, 'the real <include src=real.emd> assembled its child');
    assert.match(html, /NEVER_READ\.emd/, 'the fenced example text survives verbatim (shown, not spliced)');
    assert.ok(!reads.includes('NEVER_READ.emd'), 'the FENCED example file was never read (not treated as a live include)');
    assert.deepEqual(warnings, [], 'no could-not-load warning for the fenced example');
    console.log('PASS: #426 — a document teaching <include src> in a fence AND using one: real assembles, fenced ignored');
    passed++;
  }

  console.log(`include (#424, #426, #620): ${passed}/18 passed`);
  assert.equal(passed, 18, 'every include case ran');
}
