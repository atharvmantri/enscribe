// #506 / #510 — a book part with no title, through the command line.
//
// The title rule (notes/specs/interpreter.md §3.4): every section and every book part has a title
// element, made from the tag's own content (pipe or long form) before its body is gathered. A book part
// with no title has an EMPTY title element; it holds the number, and every surface reads it — the
// heading, the rails, prev/next, the page file and <title>, a reference, JATS. A list names an untitled
// entry by its number alone, and "Untitled" only when it has neither (toc-and-numbering.md
// §"Scope and links"). An untitled chapter's page is named from its id, else its type (RQ-BOOK-M8).
//
// The inputs are written here. One stored file: the plain-titled book's surfaces as they were BEFORE
// this change (fixtures/untitled-book-part/titled-surfaces.json) — a chapter with a plain-text title
// must not move by a byte, on any surface.

import assert from 'node:assert';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../src/cli.js';
import { VOCABULARY } from '@enscribejs/ehtml';

// The page's element for a book part's <meta>, its title block (#878), as the vocabulary names it.
const BLOCK = VOCABULARY.meta.html_output.element;

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, 'fixtures');
// The three stored files hold those surfaces with four approved changes applied. #578: a settings block
// renders nothing, so its `<config></config>` line, and a back region it alone filled (on the page and
// in BITS), are gone. #496: the JATS of a book part kept as its own file (the `chapterfile-*` inputs and
// `glossary-file`), which main stored as the empty <article> it wrote, is the <book-part-wrapper> it
// exports now. #496 GAP-J2: every JATS root declares xmlns:xlink. A fourth since: #643, on the pages alone, each
// heading's address and its sign. A fifth: #878, on the pages alone, the title block is <title-block> where it was
// <meta>, and an empty one, which main wrote as HTML's <meta> with no closing tag, gains </title-block>. A sixth: #960,
// on the pages alone, a book's cover carries the "next" link and arrow to its first part, and the first part a
// "previous" link and arrow back to the cover. Every other byte is as stored.
const TITLED_GOLDEN = join(FIXTURES, 'untitled-book-part', 'titled-surfaces.json');
const GLOSSARY_GOLDEN = join(FIXTURES, 'untitled-book-part', 'glossary-main-surfaces.json');
const WRITTEN_GOLDEN = join(FIXTURES, 'untitled-book-part', 'written-titles-main-surfaces.json');

function sink() {
  let text = '';
  return { write(s) { text += s; }, get text() { return text; } };
}
const invoke = (argv) => {
  const out = sink();
  const err = sink();
  const code = run(argv, { stdout: out, stderr: err });
  return { code, out: out.text, err: err.text };
};

// Collapse the formatter's ASCII whitespace between and inside tags (never U+00A0 / U+200B, which are
// title content in two of the cases below). The sign beside a heading (#643) goes too: it is the page's, not the title's.
const squash = (s) => s.replace(/<a class="enscribe-heading-link"(?:"[^"]*"|[^>"])*><\/a>/g, '').replace(/>[ \t\r\n]+</g, '><').replace(/[ \t\r\n]+/g, ' ');
const decodeNbsp = (s) => s.replace(/&#xA0;|&nbsp;/gi, ' ');
const navs = (html) => html.match(/<nav[\s\S]*?<\/nav>/g) ?? [];
const stripAssets = (html) => html.replace(/<style[\s\S]*?<\/style>/g, '<style/>').replace(/<script[\s\S]*?<\/script>/g, '<script/>');

const HEAD = '<meta type=book title="Probe Book">\n</meta>\n\n';
const NUMBERED = '<config number-sections />\n\n';
// A book whose first chapter is spelled `spelling`, followed by its text, an untitled section, and a
// titled second chapter holding a reference to the first.
const book = (spelling, { numbered = true } = {}) =>
  HEAD + (numbered ? NUMBERED : '') + spelling +
  '\n\nOpening words of the chapter.\n\n<section />\n\nWords under the section.\n\n' +
  '<chapter #ch:b | Second Chapter>\n\nSee <xref @ch:a> for the start.\n';

export function run_tests() {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-506-'));
  const write = (name, src) => { const p = join(dir, name); writeFileSync(p, src, 'utf8'); return p; };
  const render = (p, ...extra) => invoke(['render', p, '--fragment', '--no-embed', ...extra]);
  const build = (p, name) => {
    const out = join(dir, `${name}-site`);
    const r = invoke(['build', p, '-o', out]);
    const pages = r.code === 0 ? Object.fromEntries(readdirSync(out).sort().map((f) => [f, readFileSync(join(out, f), 'utf8')])) : {};
    return { ...r, pages };
  };
  // Every surface of one input, with assets stripped — the extraction both stored "before" files were captured with.
  const surfacesOf = (name, src) => {
    const p = write(`${name}.emd`, src);
    const s = {
      document: stripAssets(invoke(['render', p, '--fragment', '--no-embed']).out),
      tocDocument: stripAssets(invoke(['render', p, '--fragment', '--no-embed', '--toc']).out),
      jats: invoke(['export-jats', p]).out,
      lift: invoke(['lift', p]).out,
      lower: invoke(['lower', p]).out,
    };
    if (/<meta type=book[\s>]/.test(src)) {
      const site = join(dir, `${name}-site`);
      invoke(['build', p, '-o', site]);
      s.pages = Object.fromEntries(readdirSync(site).sort().map((f) => [f, stripAssets(readFileSync(join(site, f), 'utf8'))]));
    }
    return s;
  };
  const failures = [];
  const block = (name, fn) => {
    try { fn(); } catch (e) { failures.push(`${name}: ${e.message}`); console.log(`FAIL: ${name}`); }
  };
  try {
    // ── A chapter with a plain-text title does not move by a byte, on any surface ──
    block('A chapter with a plain-text title does not move by a byte, on any surface', () => {
      const TITLED = {
        numbered: HEAD + NUMBERED + '<chapter #ch:a | First Chapter>\n\nOpening words.\n\n<section | A Named Section>\n\nWords under it.\n\n' +
          '<chapter | Second Chapter>\n\nSee <xref @ch:a>.\n\n<appendix #app:a | Notation>\n\nAt the back.\n',
        unnumbered: HEAD + '<preface | Preface>\n\nBefore.\n\n<chapter #ch:a | First Chapter>\n\nOpening words.\n\n' +
          '<section | A Named Section>\n\nWords under it.\n\n<chapter | Second Chapter>\n\nSee <xref @ch:a>.\n',
      };
      const surfaces = {};
      for (const [name, src] of Object.entries(TITLED)) {
        const p = write(`titled-${name}.emd`, src);
        const frag = render(p);
        const toc = render(p, '--toc');
        const site = build(p, `titled-${name}`);
        surfaces[name] = {
          book: frag.out.match(/<book>[\s\S]*<\/book>/)?.[0] ?? '',
          tocBook: toc.out.match(/<book>[\s\S]*<\/book>/)?.[0] ?? '',
          tocNavs: navs(toc.out),
          pages: Object.fromEntries(Object.entries(site.pages).map(([f, html]) => [f, stripAssets(html)])),
          jats: invoke(['export-jats', p]).out,
          lift: invoke(['lift', p]).out,
          lower: invoke(['lower', p]).out,
        };
      }
      if (!existsSync(TITLED_GOLDEN) || process.env.ENSCRIBE_UPDATE_SNAPSHOTS === '1') {
        mkdirSync(dirname(TITLED_GOLDEN), { recursive: true });
        writeFileSync(TITLED_GOLDEN, JSON.stringify(surfaces, null, 2) + '\n', 'utf8');
        console.log('  (wrote snapshot: fixtures/untitled-book-part/titled-surfaces.json)');
      }
      const golden = JSON.parse(readFileSync(TITLED_GOLDEN, 'utf8'));
      for (const name of Object.keys(TITLED)) {
        for (const key of Object.keys(golden[name])) {
          assert.deepStrictEqual(surfaces[name][key], golden[name][key], `titled (${name}): the ${key} surface moved`);
        }
      }
      console.log('PASS: #506 — a book whose chapters have plain-text titles is byte-identical on every surface (body, rails, pages, JATS, lift, lower)');
    });

    // ── A glossary holds its entries: its long form is unchanged from main ──
    // Ariel's ruling D1 (2026-12-11): "A glossary in a book should work the same way it does in LaTeX or
    // quarto or JATS" — it HOLDS its entries. `<glossary>…</glossary>` encloses its body, in a book as in an
    // article (section-kinds.js BODY_ENCLOSING_BOOK_PARTS / ownContentIsTitle): a phrase alone between the
    // tags is its title, anything else is its body (ruling 19-8); `<glossary | Title>` keeps its title. The
    // stored "before" is main at be41ee5f (fixtures/untitled-book-part/glossary-main-surfaces.json): every
    // surface must give main's bytes — except the separate pages of an untitled glossary, where main named
    // the glossary's page and rail entry from its whole text (the #506 defect); there the #506 rule is pinned.
    // And the glossary that holds a fence: since #480 a fence is the code block, so its code reaches JATS (#762)
    // and lift and lower write it as the sign; its jats, lift and lower surfaces were stored again then.
    // And the glossary that holds a figure: since `caption-line` a caption of one paragraph stands on its label's line
    // (reply 55), so its document and tocDocument surfaces were stored again, the caption's <p> taken off.
    // And the separate pages of a glossary with a title (a title tag, a pipe, a phrase): since `page-place-link` a book
    // cut into pages sends a link to a place in another chapter to that chapter's page (spec-internal-links.md, "A link
    // to a place"), so chapter one's unresolved reference, whose link names the entry `#term:alpha`, goes to the
    // glossary's page (`terms-used.html#term:alpha`), where the entry is, as it lands on the book's one page; that one
    // link was stored again in each.
    // And every case: since `glossary-xref` (#794) a reference to a glossary entry resolves, so `<xref @term:alpha>` is a
    // link printing the entry's term, "Alpha" (reply 29-91; its JATS an <xref>), the page that holds it takes the hover preview's style and script, and
    // a separate page carries no messages script, since nothing is reported; those surfaces were stored again.
    block('A glossary holds its entries: unchanged from main', () => {
      const BOOK = "<meta type=book title=\"Glossed Book\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @term:alpha> and <xref @gl:terms>.\n\n";
      const ENTRIES = "<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n<glossary-entry #term:beta>\n<dt | Beta>\n<dd | The second letter.>\n</glossary-entry>\n";
      const ART = "<meta type=article>\n<title | Glossed Article>\n</meta>\n\n# Body\n\nText about <xref @term:alpha>.\n\n";
      const INPUTS = {
        'article-long': ART + '<glossary #gl:terms>\n' + ENTRIES + '</glossary>\n',
        'article-pipe': ART + '<glossary #gl:terms | Glossary of Terms>\n\n' + ENTRIES,
        'book-long': BOOK + '<glossary #gl:terms>\n' + ENTRIES + '</glossary>\n',
        'book-long-titletag': BOOK + '<glossary #gl:terms>\n<title | Terms Used>\n' + ENTRIES + '</glossary>\n',
        'book-pipe': BOOK + '<glossary #gl:terms | Glossary of Terms>\n\n' + ENTRIES,
        'chapterfile-long': '<meta type=book-part title="A Chapter File" />\n\n<config number-sections />\n\nText about <xref @term:alpha>.\n\n<glossary #gl:terms>\n' + ENTRIES + '</glossary>\n',
        // A glossary has a title element only when one is written — in every form (the review's finding 5).
        'book-slash': BOOK + '<glossary #gl:terms />\n\n' + ENTRIES,
        'book-emptypipe': BOOK + '<glossary #gl:terms | >\n\n' + ENTRIES,
        'book-emptylong': BOOK + '<glossary #gl:terms></glossary>\n\nAfter the empty glossary.\n',
        'glossary-file': '<meta type=book-part book-part-type=glossary />\n\n' + ENTRIES,
        // A long form that holds only a phrase is the glossary's title, as on main (Ariel's ruling 19-7, the
        // second review's findings 1 and 2): in a book, in its canonical spelling, and in a single-file chapter.
        'book-phrase': BOOK + '<glossary #gl:terms>Glossary</glossary>\n\n' + ENTRIES,
        'book-canonical-phrase': BOOK + '<book-part #gl:terms type=glossary>Glossary</book-part>\n\n' + ENTRIES,
        'chapterfile-phrase': '<meta type=book-part title="A Chapter File" />\n\n<config number-sections />\n\nText about <xref @term:alpha>.\n\n<glossary #gl:terms>Glossary</glossary>\n\n' + ENTRIES,
        // A long form that holds anything but a phrase — blocks, and none of them an entry — is the glossary's
        // body, as on main (Ariel's ruling 19-8, the third review's finding 3): a definition list, a figure,
        // two paragraphs, a code block, a note list, a comment alone.
        'book-holds-dl': BOOK + '<glossary #gl:terms>\n<dl>\n<dt | Gamma>\n<dd | The third letter.>\n</dl>\n</glossary>\n\n' + ENTRIES,
        'book-holds-figure': BOOK + '<glossary #gl:terms>\n<fig #fig:g src=x.png | A figure.>\n</glossary>\n\n' + ENTRIES,
        'book-holds-paragraphs': BOOK + '<glossary #gl:terms>\nSome opening words.\n\nA second paragraph.\n</glossary>\n\n' + ENTRIES,
        'book-holds-code': BOOK + '<glossary #gl:terms>\n\n```\nterm = definition\n```\n\n</glossary>\n\n' + ENTRIES,
        'book-holds-note-list': BOOK + '<glossary #gl:terms>\n<note-list />\n</glossary>\n\n' + ENTRIES,
        'book-holds-comment': BOOK + '<glossary #gl:terms>\n<!-- the entries follow -->\n</glossary>\n\n' + ENTRIES,
      };
      // main named an untitled glossary's separate page and rail entry from its whole text (#506);
      // these are pinned to the #506 rule instead (its id, and "Untitled").
      const UNTITLED_IN_BOOK = new Set(['book-long', 'book-slash', 'book-emptypipe', 'book-emptylong',
        'book-holds-dl', 'book-holds-figure', 'book-holds-paragraphs', 'book-holds-code', 'book-holds-note-list', 'book-holds-comment']);
      const golden = JSON.parse(readFileSync(GLOSSARY_GOLDEN, 'utf8'));
      for (const [name, src] of Object.entries(INPUTS)) {
        const got = surfacesOf(name, src);
        for (const key of Object.keys(golden[name])) {
          assert.deepStrictEqual(got[key], golden[name][key], `glossary ${name}: the ${key} surface differs from main`);
        }
        if (UNTITLED_IN_BOOK.has(name)) {
          // main: e.g. `alphathe-first-letter-betathe-second-letter.html` and the rail label "AlphaThe first
          // letter.BetaThe second letter." — names invented from the body (#506). Now: its id, and "Untitled".
          assert.deepEqual(Object.keys(got.pages), ['gl-terms.html', 'index.html', 'one.html'], `${name}: the glossary page is named from its id`);
          assert.ok(/<glossary-entry id="term:alpha">|After the empty glossary\./.test(got.pages['gl-terms.html']), `${name}: its page holds its body`);
          assert.ok(squash(got.pages['one.html']).includes('<a href="gl-terms.html">Untitled</a>'), `${name}: the rail names it "Untitled", as the single-scroll rail does on main`);
        }
        // lift / lower keep the meaning: the lifted source renders the same document (lift-lower-round-trip.md, law 1).
        const lifted = write(`${name}.lifted.emd`, got.lift);
        assert.equal(stripAssets(invoke(['render', lifted, '--fragment', '--no-embed']).out), got.document, `${name}: the lifted source renders the same document`);
      }
      console.log('PASS: #506 — a glossary holds its entries and has a title only when one is written: long (entries, a phrase, or blocks), pipe, slash and empty forms, a title inside, canonical, article and single-file chapter — unchanged from main; lift keeps the meaning');
    });

    // ── A phrase alone between a glossary's tags is its whole title; lift keeps it ──
    // Ariel's rulings 19-8 and 19-9: a phrase alone (one paragraph of running text, formatting included) is the
    // glossary's whole title, as for a chapter (Q1(a)). Not pinned to main, which took the leading plain text
    // only. Its lifted source renders the same document, a phrase that is ONE formatting construct alone
    // included: lift writes it as a lone tag on a line of its own, and since #483 such a line is a paragraph
    // (a tag that sits in a line of text never changes whether a line is a paragraph).
    block('A phrase alone between a glossary\'s tags is its whole title; lift keeps it', () => {
      const BOOK = "<meta type=book title=\"Glossed Book\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @term:alpha> and <xref @gl:terms>.\n\n";
      const ENTRIES = "<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n<glossary-entry #term:beta>\n<dt | Beta>\n<dd | The second letter.>\n</glossary-entry>\n";
      const OPEN = '<book-part id="gl:terms" book-part-type="glossary">';
      const TITLE_OPEN = `${OPEN}<${BLOCK}><book-part-title><h2>`;
      const TITLE_CLOSE = `</h2></book-part-title></${BLOCK}>`;
      // The glossary from its opening tag up to its first entry: its title, and anything left before its entries.
      const glossaryOf = (html) => { const s = squash(html); const i = s.indexOf(OPEN); return i < 0 ? '' : s.slice(i, s.indexOf('<glossary-entry', i)); };
      const documentAndLifted = (name, phrase) => {
        const p = write(`${name}.emd`, BOOK + `<glossary #gl:terms>${phrase}</glossary>\n\n` + ENTRIES);
        const document = stripAssets(render(p).out);
        const lifted = stripAssets(render(write(`${name}.lifted.emd`, invoke(['lift', p]).out)).out);
        return { document, lifted };
      };

      // The title is the whole phrase, and the lifted source renders the same document.
      const KEPT = [
        ['phrase-plain', 'Glossary', 'Glossary'],
        ['phrase-formatted-start', '*Terms* of use', '<i>Terms</i> of use'],
        ['phrase-formatted-end', 'Terms of *use*', 'Terms of <i>use</i>'],
        ['phrase-math', 'Terms of $x$', 'Terms of <inline-math>'],   // the rest is KaTeX's markup
      ];
      for (const [name, phrase, titleStart] of KEPT) {
        const { document, lifted } = documentAndLifted(name, phrase);
        const g = glossaryOf(document);
        assert.ok(g.startsWith(TITLE_OPEN + titleStart) && g.endsWith(TITLE_CLOSE), `${name}: ${JSON.stringify(phrase)} is the whole title, and nothing of it is left in the body — got ${g}`);
        assert.equal(lifted, document, `${name}: the lifted source renders the same document`);
      }
      // A formatting TAG alone between the tags is a paragraph (#483), so it is the glossary's title; its lifted
      // source renders the same document.
      {
        const { document, lifted } = documentAndLifted('phrase-em-tag', '<em | Terms>');
        assert.equal(lifted, document, 'phrase-em-tag: the lifted source renders the same document');
      }

      // A phrase that is one formatting construct alone. The title is the whole phrase; the lifted source writes it
      // as a lone tag on a line of its own, a paragraph since #483 (inline code included: it sits in a line of
      // text, ruled 2026-12-11), so the lifted source renders the same document. Until #483 these were pinned to
      // the glossary's body.
      const ALONE = [
        ['phrase-italic', '*Terms*', '<i>Terms</i>'],
        ['phrase-bold', '**Terms**', '<b>Terms</b>'],
        ['phrase-code', '`code`', '<code>code</code>'],
      ];
      for (const [name, phrase, inner] of ALONE) {
        const { document, lifted } = documentAndLifted(name, phrase);
        assert.equal(glossaryOf(document), TITLE_OPEN + inner + TITLE_CLOSE, `${name}: ${JSON.stringify(phrase)} is the whole title`);
        assert.equal(lifted, document, `${name}: the lifted source renders the same document`);
      }
      console.log(`PASS: #506 — a phrase alone between a glossary's tags is its whole title (${KEPT.length + ALONE.length} phrases); its lifted source renders the same document, a lone formatting construct included (#483)`);
    });

    // ── A title, subtitle, author or <meta> written in a long form is gathered, as on main (the third review's 1, 2;
    // the fourth review's 1, 4) ──
    // Metadata written in a tag's own content is not title text: it goes to the part's <meta> (a written <title> is
    // its title, an <author> its author), for chapters, appendices and glossaries alike, and the ASCII space that
    // separated it from the rest goes with it — on its own line or on one line with the title (`<title | T> <author |
    // A>`, `Origins <author | A>`); a comment beside a plain title is not title text either. Pinned to main's bytes
    // (fixtures/untitled-book-part/written-titles-main-surfaces.json, main at be41ee5f).
    block('A title or author written in a long form is gathered as on main', () => {
      const INPUTS = {
        "gl-title": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<title | Terms>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-meta": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<meta>\n<title | Terms>\n</meta>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-author": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<author | Ann Author>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-subtitle": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<subtitle | A Subtitle>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-title-subtitle": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<title | Terms>\n<subtitle | Sub>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "ch-title": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\n<title | Origins>\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "ch-meta": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\n<meta>\n<title | Origins>\n<author | Ann Author>\n</meta>\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "article-appendix-title": "<config number-sections />\n\n# Body\n\nText.\n\n<appendix #app:a>\n<title | Notation>\n</appendix>\n\nAppendix words.\n",
        "chapterfile-gl-title": "<meta type=book-part title=\"A Chapter File\" />\n\nText.\n\n<glossary #gl:terms>\n<title | Terms>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        // The fourth review's findings 1 and 4: metadata on one line with the title, or beside a plain title; a comment.
        "ch-title-author-one-line": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\n<title | Origins> <author | Ann Author>\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "ch-title-subtitle-one-line": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\n<title | Origins> <subtitle | A Beginning>\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "ch-phrase-author": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\nOrigins <author | Ann Author>\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "ch-pipe-author": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a | Origins <author | Ann Author>>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "ch-phrase-comment": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\nOrigins <!-- a note to self -->\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "gl-title-author-one-line": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<title | Terms> <author | Ann Author>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-author-subtitle-one-line": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<author | Ann Author> <subtitle | Of Terms>\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "gl-phrase-comment": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\nGlossary <!-- a note to self -->\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n",
        "article-appendix-title-author-one-line": "<config number-sections />\n\n# Body\n\nText.\n\n<appendix #app:a>\n<title | Notation> <author | Ann Author>\n</appendix>\n\nAppendix words.\n"
      };
      // main turned the space between two metadata tags on one line into an empty paragraph of the JATS body;
      // that paragraph is not kept (the fourth review's finding 1). Every other byte is main's.
      const MAIN_STRAY_JATS_PARAGRAPH = /\n[ \t]*<p> <\/p>/;
      const STRAY_IN_MAIN = new Set(['ch-title-author-one-line', 'ch-title-subtitle-one-line', 'gl-title-author-one-line',
        'gl-author-subtitle-one-line', 'article-appendix-title-author-one-line']);
      const golden = JSON.parse(readFileSync(WRITTEN_GOLDEN, 'utf8'));
      // #624: a title holding a comment is written in the long form, which reads back; main wrote it in the
      // pipe form, whose `-->` closed the tag. Its written source is no longer main's, and is held below to
      // render the same document instead.
      const WRITTEN_SINCE_624 = new Set(['ch-phrase-comment', 'gl-phrase-comment']);
      for (const [name, src] of Object.entries(INPUTS)) {
        const got = surfacesOf(name, src);
        for (const key of Object.keys(golden[name])) {
          if ((key === 'lift' || key === 'lower') && WRITTEN_SINCE_624.has(name)) continue;
          const want = key === 'jats' && STRAY_IN_MAIN.has(name) ? golden[name].jats.replace(MAIN_STRAY_JATS_PARAGRAPH, '') : golden[name][key];
          if (key === 'jats' && STRAY_IN_MAIN.has(name)) assert.ok(MAIN_STRAY_JATS_PARAGRAPH.test(golden[name].jats), `${name}: the stored main JATS holds the stray paragraph`);
          assert.deepStrictEqual(got[key], want, `written title ${name}: the ${key} surface differs from main`);
        }
        if (name === 'gl-author' || name === 'gl-subtitle' || name === 'gl-author-subtitle-one-line') {
          // No title written: main named the page and rail entry from the whole text (#506); now its id, and "Untitled".
          assert.deepEqual(Object.keys(got.pages), ['gl-terms.html', 'index.html', 'one.html'], `${name}: the glossary page is named from its id`);
          assert.ok(squash(got.pages['one.html']).includes('<a href="gl-terms.html">Untitled</a>'), `${name}: the rail names it "Untitled"`);
        }
        const lifted = write(`${name}.lifted.emd`, got.lift);
        assert.equal(stripAssets(invoke(['render', lifted, '--fragment', '--no-embed']).out), got.document, `${name}: the lifted source renders the same document`);
      }
      // Where the rule and main part: main titled only the leading plain text. Now the rest, once the metadata is
      // set aside, is the title by the ordinary rule, with one space where the tag stood.
      const RULED = {
        "ch-phrase-author-between": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:a>\nOrigins <author | Ann Author> Revisited\n</chapter>\n\nChapter words.\n\n<chapter #ch:b | Next>\n\nMore.\n",
        "gl-author-then-phrase": "<meta type=book title=\"Written Titles\">\n</meta>\n\n<config number-sections />\n\n<chapter #ch:one | One>\n\nText about <xref @gl:terms>.\n\n<glossary #gl:terms>\n<author | Ann Author> Glossary\n</glossary>\n\n<glossary-entry #term:alpha>\n<dt | Alpha>\n<dd | The first letter.>\n</glossary-entry>\n"
      };
      const between = squash(surfacesOf('ch-phrase-author-between', RULED['ch-phrase-author-between']).document);
      assert.ok(between.includes(`<book-part id="ch:a" book-part-type="chapter"><${BLOCK}><book-part-title><h2><section-number>1</section-number>Origins Revisited</h2></book-part-title><author>Ann Author</author></${BLOCK}>`),
        'ch-phrase-author-between: the text on both sides of the author is the title, one space between, and the author is gathered');
      const authorFirst = squash(surfacesOf('gl-author-then-phrase', RULED['gl-author-then-phrase']).document);
      assert.ok(authorFirst.includes(`<book-part id="gl:terms" book-part-type="glossary"><${BLOCK}><book-part-title><h2>Glossary</h2></book-part-title><author>Ann Author</author></${BLOCK}>`),
        'gl-author-then-phrase: the phrase after the author is the glossary\'s title, with no space before it');
      console.log('PASS: #506 — a title, subtitle, author or <meta> written in a long form is gathered as on main (chapters, an appendix, glossaries, a single-file chapter), on its own line or on one line with the title; the space it stood in goes with it');
    });

    // ── Every spelling: the chapter gets one title element, holding its number and the title written ──
    block('Every spelling: the chapter gets one title element, holding its number and the title written', () => {
      const CASES = [
        // [what the author wrote, the title's content after the number]
        ['<chapter #ch:a />', ''],
        ['<chapter #ch:a | >', ''],
        ['<chapter #ch:a></chapter>', ''],
        ['<chapter #ch:a title="" />', ''],
        ['<chapter #ch:a />\n\n<book-part-title />', ''],
        ['<chapter #ch:a />\n\n<title />', ''],
        ['<chapter #ch:a />\n\n<meta>\n<title></title>\n</meta>', ''],
        ['<chapter #ch:a | &nbsp;>', ' '],
        ['<chapter #ch:a |  >', ' '],
        ['<chapter #ch:a | ​>', '​'],
        ['<chapter #ch:a | *Emphasized Start*>', '<i>Emphasized Start</i>'],
        ['<chapter #ch:a | The *Big* Idea>', 'The <i>Big</i> Idea'],
      ];
      CASES.forEach(([spelling, title], i) => {
        const { code, out } = render(write(`spelling-${i}.emd`, book(spelling)));
        assert.equal(code, 0, `${JSON.stringify(spelling)}: render exits 0`);
        const want = `<book-part id="ch:a" book-part-type="chapter"><${BLOCK}><book-part-title>` +
          `<h2><section-number>1</section-number>${title}</h2></book-part-title></${BLOCK}>` +
          '<p>Opening words of the chapter.</p>';
        assert.ok(decodeNbsp(squash(out)).includes(want),
          `${JSON.stringify(spelling)}: the chapter's one title element holds its number and its title, and nothing of it is left in the body — got:\n${squash(out).slice(squash(out).indexOf('<book-part id="ch:a"'), squash(out).indexOf('<book-part id="ch:a"') + 400)}`);
        assert.equal((out.match(/<book-part-title>/g) ?? []).length, 2, `${JSON.stringify(spelling)}: one title element per chapter`);
      });
      console.log(`PASS: #506 — every spelling (${CASES.length}) gives the chapter one title element holding its number; formatted and mixed titles are whole; whitespace stays in the title`);
    });

    // ── A title keeps what the author wrote, outer whitespace included ──
    // Ariel's ruling D2 (interpreter.md §3.4; #511: "Don't override the author's choice"): nothing is
    // trimmed. A chapter title that ends in a no-break or an ideographic space keeps it, in the heading
    // and in JATS, as a section's title always has.
    block('A title keeps the outer whitespace the author wrote', () => {
      const src = write('ws-title.emd', HEAD + NUMBERED +
        '<chapter #ch:a | Title\u00a0>\n\nWords.\n\n<chapter #ch:b | \u7b2c\u4e00\u7ae0\u3000\u59cb\u307e\u308a\u3000>\n\nMore.\n');
      const html = decodeNbsp(squash(render(src).out));
      assert.ok(html.includes('<h2><section-number>1</section-number>Title\u00a0</h2>'), 'the heading keeps a trailing no-break space');
      assert.ok(html.includes('<h2><section-number>2</section-number>\u7b2c\u4e00\u7ae0\u3000\u59cb\u307e\u308a\u3000</h2>'),
        'the heading keeps a trailing ideographic space');
      const jats = decodeNbsp(squash(invoke(['export-jats', src]).out));
      assert.ok(jats.includes('<title>Title\u00a0</title>') && jats.includes('<title>\u7b2c\u4e00\u7ae0\u3000\u59cb\u307e\u308a\u3000</title>'),
        `JATS keeps both — got:\n${jats.slice(jats.indexOf('<book-body>'), jats.indexOf('<book-body>') + 600)}`);
      console.log('PASS: #506 — a chapter title keeps the outer whitespace the author wrote (heading and JATS)');
    });

    // ── A sourced chapter's title keeps what was written too (the second review's finding 6) ──
    block('A sourced chapter\'s title keeps the outer whitespace written', () => {
      const sub = join(dir, 'sourced');
      mkdirSync(sub, { recursive: true });
      writeFileSync(join(sub, 'c1.emd'), 'Words of the first child.\n', 'utf8');
      writeFileSync(join(sub, 'c2.emd'), '<meta title="\u3000Meta Title\u3000" />\n\nWords of the second child.\n', 'utf8');
      writeFileSync(join(sub, 'master.emd'), '<meta type=book title="Sourced" />\n\n<chapter src=c1.emd | \u00a0Pipe Title\u00a0>\n<chapter src=c2.emd />\n', 'utf8');
      const html = decodeNbsp(squash(invoke(['render', join(sub, 'master.emd'), '--fragment', '--no-embed']).out));
      assert.ok(html.includes('<h2>\u00a0Pipe Title\u00a0</h2>'), 'a sourced chapter\'s pipe title keeps its outer no-break spaces, as an inline chapter\'s does');
      assert.ok(html.includes('<h2>\u3000Meta Title\u3000</h2>'), 'its file\'s <meta title> keeps its outer ideographic spaces');
      console.log('PASS: #506 — a sourced chapter\'s title keeps the outer whitespace written (pipe or <meta title>)');
    });

    // ── Every surface, for a numbered chapter with no title ──
    block('Every surface, for a numbered chapter with no title', () => {
      const src = write('surfaces.emd', book('<chapter #ch:a />'));
      const body = render(src);
      assert.ok(squash(body.out).includes('See <a href="#ch:a" class="xref">1</a> for the start.'), 'a <xref> to it reads its number');

      const toc = render(src, '--toc');
      assert.equal(toc.code, 0, 'render --toc exits 0');
      const scroll = squash(navs(toc.out).join('\n'));
      assert.ok(scroll.includes('<a href="#ch:a"><toc-num>1</toc-num></a>'), `single-scroll chapter rail: the number alone — got:\n${scroll}`);
      assert.ok(scroll.includes('<a class="enscribe-chapter-prev" href="#ch:a" rel="prev"><chapter-arrow>←</chapter-arrow><toc-num>1</toc-num></a>'),
        'single-scroll prev link: the number alone');
      assert.ok(scroll.includes('<a href="#sec:section"><toc-num>1.1</toc-num></a>'), 'on-this-page: the untitled section by its number alone');
      assert.ok(!scroll.includes('Untitled'), 'no list says "Untitled" for an entry that has a number');
      assert.ok(!scroll.includes('Opening words'), 'no list names the chapter from its text');

      const site = build(src, 'surfaces');
      assert.equal(site.code, 0, 'build exits 0');
      assert.deepEqual(Object.keys(site.pages), ['ch-a.html', 'index.html', 'second-chapter.html'],
        'the untitled chapter\'s page is named from its id');
      assert.ok(site.pages['ch-a.html'].includes('<title>1 — Probe Book</title>'), 'its page <title>: the number alone');
      const pageNavs = squash(navs(site.pages['second-chapter.html']).join('\n'));
      assert.ok(pageNavs.includes('<a href="ch-a.html"><toc-num>1</toc-num></a>'), `separate-pages chapter rail: the number alone — got:\n${pageNavs}`);
      assert.ok(pageNavs.includes('<a class="enscribe-chapter-prev" href="ch-a.html" rel="prev"><chapter-arrow>←</chapter-arrow><toc-num>1</toc-num></a>'),
        'separate-pages prev link: the number alone');
      assert.ok(squash(site.pages['ch-a.html']).includes('<h2><section-number>1</section-number></h2>'), 'its page shows the number as its heading');
      assert.ok(!Object.values(site.pages).some((p) => p.includes('Untitled') || p.includes('opening-words')), 'no page names it from its text or as "Untitled"');

      const jats = invoke(['export-jats', src]);
      assert.equal(jats.code, 0, 'export-jats exits 0');
      assert.ok(squash(jats.out).includes('<book-part book-part-type="chapter" id="ch:a"><book-part-meta><title-group><label>1</label><title></title></title-group></book-part-meta><body>'),
        `JATS: the chapter's label and its empty title — got:\n${squash(jats.out)}`);

      const lift = invoke(['lift', src]);
      const lower = invoke(['lower', src]);
      assert.ok(lift.out.includes('\n<book-part #ch:a type=chapter />\n') && lower.out.includes('\n<book-part #ch:a type=chapter />\n'),
        'lift / lower write the chapter as the author did (they run before book structuring)');
      console.log('PASS: #506 — an untitled numbered chapter: its number on every surface (body, both rails, prev/next, on-this-page, page name and <title>, cross-reference, JATS); lift/lower unchanged');
    });

    // ── No number and no title — lists print "Untitled"; the page is named from the type ──
    block('No number and no title — lists print "Untitled"; the page is named from the type', () => {
      const src = write('unnumbered.emd', HEAD +
        '<preface />\n\nBefore the book.\n\n<chapter />\n\nFirst words.\n\n<chapter />\n\nSecond words.\n\n' +
        '<chapter | Titled>\n\nThird words.\n\n<appendix />\n\nAt the back.\n');
      const body = render(src);
      assert.equal(body.code, 0, 'render exits 0');
      assert.ok(squash(body.out).includes(`<book-part book-part-type="chapter" id="sec:chapter"><${BLOCK}><book-part-title><h2></h2></book-part-title></${BLOCK}><p>First words.</p>`),
        'an untitled, unnumbered chapter has an empty title element, as an untitled section does');
      const toc = render(src, '--toc');
      const rail = squash(navs(toc.out).find((n) => n.includes('enscribe-chapter-rail')) ?? '');
      assert.equal((rail.match(/>Untitled<\/a>/g) ?? []).length, 4, `the rail lists each of the four untitled parts as "Untitled" — got:\n${rail}`);
      const site = build(src, 'unnumbered');
      assert.equal(site.code, 0, 'build exits 0');
      assert.deepEqual(Object.keys(site.pages), ['appendix.html', 'chapter-2.html', 'chapter.html', 'index.html', 'preface.html', 'titled.html'],
        'untitled parts with no id are named from their type');
      assert.ok(site.pages['chapter.html'].includes('<title>Untitled — Probe Book</title>'), 'page <title>: "Untitled"');
      const jats = invoke(['export-jats', src]);
      assert.equal(jats.code, 0, 'export-jats exits 0');
      assert.ok(squash(jats.out).includes('<book-part book-part-type="chapter"><book-part-meta><title-group><title></title></title-group></book-part-meta><body><p>First words.</p>'),
        'JATS: an empty title and no label');
      console.log('PASS: #506 — no number and no title: an empty heading; lists say "Untitled"; pages are named from the type (chapter, chapter-2, appendix, preface)');
    });

    // ── Page names: the cover keeps index.html, and a titled chapter's name never depends on untitled ones ──
    // RQ-BOOK-M8 / Ariel's ruling D3: `index` is reserved for the cover's page, whether a chapter's name
    // would come from its id, its title or its type; titled chapters take their names first.
    block('Page names: index is the cover\'s; titled chapters are named first', () => {
      const pagesHolding = (pages, words) => Object.entries(pages).filter(([, html]) => html.includes(words)).map(([f]) => f);
      const COVER = 'Select a chapter to begin reading.';
      const cases = [
        ['a chapter with the id index', '<chapter #index />\n\nWords of the index-id chapter.\n\n<chapter | Two>\n\nWords of two.\n',
          ['Words of the index-id chapter.', 'Words of two.']],
        ['a chapter titled Index', '<chapter | Index>\n\nWords of the Index chapter.\n\n<chapter | Two>\n\nWords of two.\n',
          ['Words of the Index chapter.', 'Words of two.']],
      ];
      cases.forEach(([what, body, texts], i) => {
        const site = build(write(`index-${i}.emd`, HEAD + body), `index-${i}`);
        assert.equal(site.code, 0, `${what}: build exits 0`);
        assert.ok((site.pages['index.html'] ?? '').includes(COVER), `${what}: index.html is still the cover`);
        for (const t of texts) {
          const on = pagesHolding(site.pages, t).filter((f) => f !== 'index.html');
          assert.equal(on.length, 1, `${what}: "${t}" is on its own chapter page — pages: ${Object.keys(site.pages).join(', ')}`);
        }
      });
      const mixed = build(write('titled-after-untitled.emd', HEAD +
        '<chapter />\n\nFirst.\n\n<chapter />\n\nSecond.\n\n<chapter />\n\nThird.\n\n<chapter | Chapter>\n\nThe titled one.\n'), 'titled-after');
      assert.equal(mixed.code, 0, 'mixed: build exits 0');
      assert.ok((mixed.pages['chapter.html'] ?? '').includes('The titled one.'),
        `a titled chapter keeps its own name whatever untitled chapters come before it — pages: ${Object.keys(mixed.pages).join(', ')}`);
      assert.deepEqual(Object.keys(mixed.pages), ['chapter-2.html', 'chapter-3.html', 'chapter-4.html', 'chapter.html', 'index.html'],
        'the untitled chapters take the next free names');
      console.log('PASS: #506 — page names: index.html stays the cover (id, title or type); a titled chapter is named before untitled ones');
    });

    // ── Names and anchors keep titled entries where main put them (the second review's 3, 4, 7) ──
    block('Names and anchors: titled entries keep main\'s; untitled ones never displace them', () => {
      const pagesHolding = (pages, words) => Object.keys(pages).filter((f) => f !== 'index.html' && pages[f].includes(words));
      // 4: only the chapter main lost under the cover moves; "Index 2" keeps index-2.html, as on main.
      const twoIndexes = build(write('index-and-index2.emd', HEAD + '<chapter | Index>\n\nWords of Index.\n\n<chapter | Index 2>\n\nWords of Index 2.\n'), 'index-and-index2');
      assert.deepEqual(pagesHolding(twoIndexes.pages, 'Words of Index 2.'), ['index-2.html'], '"Index 2" keeps index-2.html, as on main');
      assert.deepEqual(pagesHolding(twoIndexes.pages, 'Words of Index.'), ['index-3.html'], '"Index" takes the next free name');
      const cases = build(write('index-cases.emd', HEAD + '<chapter | INDEX>\n\nUpper.\n\n<chapter | index>\n\nLower.\n'), 'index-cases');
      assert.deepEqual(pagesHolding(cases.pages, 'Lower.'), ['index-2.html'], 'the second "index" keeps index-2.html, as on main');
      assert.deepEqual(pagesHolding(cases.pages, 'Upper.'), ['index-3.html'], 'the one main lost under the cover takes the next free name');
      // 7: an untitled chapter with an id is named from it, before untitled chapters named from their type.
      const idVsType = build(write('id-vs-type.emd', HEAD + '<chapter />\n\nTyped.\n\n<chapter #chapter />\n\nWith an id.\n'), 'id-vs-type');
      assert.deepEqual(pagesHolding(idVsType.pages, 'With an id.'), ['chapter.html'], 'the chapter with the id `chapter` is chapter.html');
      assert.deepEqual(pagesHolding(idVsType.pages, 'Typed.'), ['chapter-2.html'], 'the untitled chapter with no id takes the next name of its type');
      // 3: an anchorless untitled part is anchored from its type, after titled parts and sections, on both paths.
      const src = write('anchor.emd', HEAD + '<chapter | Two>\n\nTwo words.\n\n<section | Section>\n\nSection words.\n\n<glossary>\n<glossary-entry #term:a>\n<dt | A>\n<dd | Aye.>\n</glossary-entry>\n</glossary>\n');
      const site = build(src, 'anchor');
      assert.ok(site.pages['two.html'].includes('<section id="sec:section"'), 'separate pages: the titled section keeps sec:section, as on main');
      assert.ok(/<book-part [^>]*id="sec:glossary"/.test(site.pages['glossary.html']), 'separate pages: the untitled glossary is anchored from its type');
      const scroll = render(src, '--toc').out;
      assert.ok(scroll.includes('<section id="sec:section"') && /<book-part [^>]*id="sec:glossary"/.test(scroll), 'single scroll: the same anchors as the separate pages');
      console.log('PASS: #506 — names and anchors: a titled entry keeps main\'s; an id names an untitled chapter before its type does; an untitled part is anchored from its type, last');
    });

    // ── An article's lists follow the same rule ──
    block('An article\'s lists follow the same rule', () => {
      const side = render(write('article-side.emd', '<section | Named>\n\nText.\n\n<section />\n\nMore.\n'), '--toc');
      assert.equal(side.code, 0, 'render --toc exits 0');
      assert.ok(/<a href="#sec:section">Untitled<\/a>/.test(squash(navs(side.out).join('\n'))),
        'the article sidebar names an untitled, unnumbered section "Untitled" (never an empty link)');
      const listed = render(write('article-listed.emd', '<config toc number-sections />\n\n<section | Named>\n\nText.\n\n<section />\n\nMore.\n'));
      const contents = squash(navs(listed.out).join('\n'));
      assert.ok(contents.includes('<a href="#sec:section"><toc-num>2</toc-num></a>') && !contents.includes('Untitled'),
        `the contents listing names an untitled, numbered section by its number alone — got:\n${contents}`);
      console.log('PASS: #506 — an article\'s sidebar and contents listing name an untitled section by its number, else "Untitled"');
    });

    // ── #510: an empty book part never stops a render, a build or an export ──
    block('#510: an empty book part never stops a render, a build or an export', () => {
      const EMPTY = [
        ['last in the file', '<meta type=book title="B" />\n\n<chapter #ch:a />\n'],
        ['before a peer', '<meta type=book title="B" />\n\n<chapter #ch:a />\n\n<chapter #ch:b | Two>\n\nText.\n'],
        ['a part before a chapter', '<meta type=book title="B" />\n\n<part #part:p />\n\n<chapter #ch:a />\n\nText.\n'],
      ];
      EMPTY.forEach(([what, src], i) => {
        const p = write(`empty-${i}.emd`, src);
        const r = render(p);
        assert.equal(r.code, 0, `${what}: render exits 0 — stderr:\n${r.err}`);
        assert.ok(squash(r.out).includes(`<book-part id="ch:a" book-part-type="chapter"><${BLOCK}><book-part-title><h2></h2></book-part-title></${BLOCK}>`), `${what}: the chapter renders`);
        const b = build(p, `empty-${i}`);
        assert.equal(b.code, 0, `${what}: build exits 0 — stderr:\n${b.err}`);
        const j = invoke(['export-jats', p]);
        assert.equal(j.code, 0, `${what}: export-jats exits 0 — stderr:\n${j.err}`);
        assert.ok(j.out.includes('<book-part book-part-type="chapter" id="ch:a">'), `${what}: the chapter is exported`);
      });
      // An article's appendix uses the same two functions: an untitled one shows its letter.
      const art = write('article-appendix.emd', '<config number-sections />\n\n# Body\n\nText.\n\n<appendix #app:a />\n');
      const r = render(art);
      assert.equal(r.code, 0, `an article ending in <appendix />: render exits 0 — stderr:\n${r.err}`);
      assert.ok(squash(r.out).includes(`<book-part id="app:a" book-part-type="appendix"><${BLOCK}><book-part-title><h2><section-number>A</section-number></h2></book-part-title></${BLOCK}></book-part>`),
        'the untitled appendix shows its letter');
      const j = invoke(['export-jats', art]);
      assert.equal(j.code, 0, 'an article ending in <appendix />: export-jats exits 0');
      assert.ok(squash(j.out).includes('<app id="app:a"><label>A</label><title></title>'), 'JATS: the appendix\'s letter');
      console.log('PASS: #510 — an empty book part (last in file, before a peer, a part before a chapter, an article\'s appendix) renders, builds and exports');
    });

    // ── #510 / #576: the four committed masters under export-jats ──
    // export-jats assembles a master as render and build do (#576), so every chapter is exported with
    // its title and the text of its file.
    block('#510/#576: the four committed masters under export-jats', () => {
      for (const m of ['master-bib-book', 'master-asset-book', 'master-endnotes-book', 'master-asset-ext']) {
        const src = join(FIXTURES, m, 'master.emd');
        const chapters = (readFileSync(src, 'utf8').match(/<chapter src=/g) ?? []).length;
        const j = invoke(['export-jats', src, '--quiet']);
        assert.equal(j.code, 0, `${m}: export-jats exits 0 — stderr:\n${j.err}`);
        const parts = [...squash(j.out).matchAll(/<book-part book-part-type="chapter"[^>]*><book-part-meta><title-group>(?:<label>[^<]*<\/label>)?<title>(.*?)<\/title>.*?<body>(.*?)<\/body>/g)];
        assert.equal(parts.length, chapters, `${m}: each of its ${chapters} chapters is exported`);
        for (const [, title, body] of parts) {
          assert.ok(title.replace(/<[^>]*>/g, '').trim() !== '', `${m}: a chapter's title holds words`);
          assert.ok(/<p>[^<\s]/.test(body), `${m}: a chapter's body holds the text of its file (title "${title}")`);
        }
      }
      console.log('PASS: #510/#576 — the four committed masters export each chapter with its title and its text');
    });
    assert.equal(failures.length, 0, `#506/#510: ${failures.length} block(s) failed:\n  ${failures.join('\n  ')}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
