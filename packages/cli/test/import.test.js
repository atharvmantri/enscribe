// Tests for the JATS import module `@enscribejs/cli/jats-import` (core structural + inline).
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { importJats } from '../src/jats-import/index.js';
import { buildEnscribePipeline, plainWords } from '@enscribejs/enscribe';
import { enscribeToJats } from '../src/jats-export/index.js';
import { serializeCanonical } from '../src/serialize-canonical.js';

// A caption, a title or a name is content, the child of its name: in the body, or beside a body kept as written
// (`parts`; notes/specs/recursive-content-spec.md, "Attributes that are content"). Its words, or null.
const contentWords = (n, child) => {
  const c = [...(n?.parts ?? []), ...(Array.isArray(n?.content) ? n.content : [])].find((x) => x?.tagname === child);
  return c ? plainWords(c.content) : null;
};

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** Collect every node (enscribeTag or mdast) matching `pred`, walking children+content. */
function findAll(node, pred, acc = []) {
  if (!node || typeof node !== 'object') return acc;
  if (pred(node)) acc.push(node);
  for (const k of ['children', 'content']) {
    if (Array.isArray(node[k])) node[k].forEach((c) => findAll(c, pred, acc));
  }
  return acc;
}
const tagged = (tree, name) => findAll(tree, (n) => n.type === 'enscribeTag' && n.tagname === name);
const errorNodes = (tree) =>
  findAll(tree, (n) => n.type === 'enscribeParseError' || n.type === 'enscribeTagError');

export function run_tests() {
  // ── structural skeleton + inline formatting ─────────────────────────────────
  {
    const xml = `<?xml version="1.0"?>
<!DOCTYPE article PUBLIC "-//NLM//DTD JATS" "JATS.dtd">
<article article-type="research-article" xml:lang="en">
  <front><article-meta>
    <title-group><article-title>An <italic>Import</italic> Test</article-title></title-group>
    <contrib-group><contrib contrib-type="author"><string-name>Ada Lovelace</string-name></contrib></contrib-group>
    <pub-date><year>2024</year><month>3</month><day>1</day></pub-date>
  </article-meta></front>
  <body>
    <sec id="sec:one"><title>First</title>
      <p>Has <bold>bold</bold>, <italic>i</italic>, <monospace>code</monospace>, <underline>u</underline>, <strike>s</strike>, x<sup>2</sup>, H<sub>2</sub>O.</p>
      <p>A <ext-link xlink:href="http://x.com">link</ext-link>, a <uri>http://y.com</uri>, an <email>a@b.com</email>.</p>
      <list list-type="bullet"><list-item><p>one</p></list-item><list-item><p>two</p></list-item></list>
      <sec><title>Nested</title><p>deep</p></sec>
    </sec>
  </body>
</article>`;
    const tree = importJats(xml);

    // front matter
    const meta = tagged(tree, 'meta')[0];
    assert.ok(meta && meta.kwargs.type === 'article', '<meta type=article>');
    assert.equal(tagged(tree, 'title').length, 1, 'one <title>');
    assert.equal(tagged(tree, 'author').length, 1, 'one <author>');
    assert.equal(tagged(tree, 'date').length, 1, 'one <date>');
    assert.deepEqual(tagged(tree, 'date')[0].content, [{ type: 'text', value: '2024-03-01' }], 'date YYYY-MM-DD');

    // sections (nested <sec> → sub-section; id preserved)
    assert.equal(tagged(tree, 'section').length, 1, 'one section');
    assert.equal(tagged(tree, 'sub-section').length, 1, 'nested sec → sub-section');
    assert.equal(tagged(tree, 'section')[0].id, 'sec:one', 'section id preserved');

    // inline mappings
    for (const [name, n] of [['b', 1], ['i', 2], ['u', 1], ['s', 1], ['sup', 1], ['sub', 1], ['a', 3]]) {
      assert.equal(tagged(tree, name).length, n, `<${name}> × ${n}`);
    }
    assert.equal(findAll(tree, (x) => x.type === 'inlineCode').length, 1, 'monospace → inlineCode');

    // link hrefs
    const hrefs = tagged(tree, 'a').map((a) => a.kwargs.href);
    assert.ok(hrefs.includes('http://x.com'), 'ext-link → href');
    assert.ok(hrefs.includes('http://y.com'), 'uri → href');
    assert.ok(hrefs.includes('mailto:a@b.com'), 'email → mailto href');

    // lists
    assert.equal(findAll(tree, (x) => x.type === 'list').length, 1, 'one list');
    assert.equal(findAll(tree, (x) => x.type === 'listItem').length, 2, 'two list items');
    console.log('PASS: import structure + inline formatting');
  }

  // ── imported tree renders to HTML and has no error nodes ────────────────────
  {
    const xml = `<article article-type="research-article">
  <front><article-meta><title-group><article-title>R</article-title></title-group></article-meta></front>
  <body><sec><title>S</title><p>A <bold>b</bold> and <italic>i</italic>.</p></sec></body>
</article>`;
    const tree = importJats(xml);
    assert.equal(errorNodes(tree).length, 0, 'imported tree has no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree));
    assert.ok(html.includes('<section id="sec:s">') && /<section-title>\s*<h2>S<\/h2>/.test(html), 'renders a titled section');
    assert.ok(html.includes('<b>b</b>') && html.includes('<i>i</i>'), 'renders inline formatting');
    console.log('PASS: imported tree → HTML, no error nodes');
  }

  // ── round-trip: .emd → export → import → structural match ────────────────────
  {
    const emd = `<meta type=article>
  <title | Round Trip>
  <author | A. Author>
</meta>

<# Introduction #>

Text with **bold** and *italic* and \`code\`.

<## Methods ##>

More prose.`;
    const proc = buildEnscribePipeline({ embedResources: false });
    const jats = enscribeToJats(proc.runSync(proc.parse(emd)));
    const tree = importJats(jats);

    assert.equal(tagged(tree, 'section').length, 1, 'RT: one section');
    assert.equal(tagged(tree, 'sub-section').length, 1, 'RT: one sub-section');
    assert.equal(tagged(tree, 'b').length, 1, 'RT: bold survives');
    assert.equal(tagged(tree, 'i').length, 1, 'RT: italic survives');
    assert.equal(findAll(tree, (x) => x.type === 'inlineCode').length, 1, 'RT: monospace → inline code');
    assert.equal(tagged(tree, 'title')[0] && 1, 1, 'RT: title present');
    assert.equal(tagged(tree, 'author').length, 1, 'RT: author present');
    console.log('PASS: round-trip export → import structural match');
  }

  // ── citations + bibliography (Slice 2) ──────────────────────────────────────
  {
    const xml = `<article article-type="research-article">
  <front><article-meta><title-group><article-title>Citing</article-title></title-group></article-meta></front>
  <body><sec id="s"><title>Intro</title>
    <p>One <xref ref-type="bibr" rid="ref-Smith2020">1</xref>; a group
       <xref ref-type="bibr" rid="ref-Jones2018 ref-Brown2021">2,3</xref>.</p>
  </sec></body>
  <back><ref-list><title>References</title>
    <ref id="ref-Smith2020"><element-citation publication-type="journal">
      <person-group person-group-type="author">
        <name><surname>Smith</surname><given-names>Jane</given-names></name>
        <name><surname>Doe</surname><given-names>John</given-names></name>
      </person-group>
      <article-title>On Elephants</article-title><source>J. Pachyderm Studies</source>
      <year>2020</year><volume>12</volume><issue>3</issue>
      <fpage>45</fpage><lpage>67</lpage>
      <pub-id pub-id-type="doi">10.1234/jps.2020.45</pub-id>
    </element-citation></ref>
    <ref id="ref-Jones2018"><element-citation publication-type="book">
      <person-group person-group-type="author"><name><surname>Jones</surname><given-names>Alice</given-names></name></person-group>
      <source>Methods in Field Research</source>
      <publisher-name>Academic Press</publisher-name><publisher-loc>New York</publisher-loc><year>2018</year>
    </element-citation></ref>
    <ref id="ref-Brown2021"><mixed-citation publication-type="confproc">
      <person-group person-group-type="author"><name><surname>Brown</surname><given-names>Bob</given-names></name></person-group>
      <article-title>Diagram Layout</article-title><source>Proc. Symp. Layout</source><year>2021</year>
    </mixed-citation></ref>
    <ref id="ref-Free1999"><mixed-citation>Pure free text reference, Some Journal (1999).</mixed-citation></ref>
  </ref-list></back>
</article>`;
    const tree = importJats(xml);

    // in-text cites: a single and a grouped (space-separated rid → multi-key cite)
    const cites = tagged(tree, 'cite');
    assert.equal(cites.length, 2, 'two <cite> markers');
    assert.deepEqual(cites[0].atRefs, ['ref-Smith2020'], 'single cite key');
    assert.deepEqual(cites[1].atRefs, ['ref-Jones2018', 'ref-Brown2021'], 'grouped cite → two keys');
    assert.equal(cites[0].content, null, 'cite content is null (parser shape)');

    // library: one opaque <library> inside one <data>, with BibTeX entries
    const lib = tagged(tree, 'library');
    assert.equal(lib.length, 1, 'one <library>');
    assert.ok(lib[0].isOpaqueContent && lib[0].contentHandler === 'library', 'library is opaque/library-handler');
    const bib = lib[0].content;
    assert.ok(bib.includes('@article{ref-Smith2020,'), 'journal → @article keyed by ref id');
    assert.ok(bib.includes('author = {Smith, Jane and Doe, John}'), 'authors "Surname, Given" joined with " and "');
    assert.ok(bib.includes('journal = {J. Pachyderm Studies}'), 'source → journal for articles');
    assert.ok(bib.includes('pages = {45--67}'), 'fpage/lpage → pages');
    assert.ok(bib.includes('doi = {10.1234/jps.2020.45}'), 'pub-id doi → doi');
    assert.ok(bib.includes('@book{ref-Jones2018,'), 'book → @book');
    assert.ok(bib.includes('publisher = {Academic Press}') && bib.includes('address = {New York}'), 'book publisher/address');
    assert.ok(bib.includes('@inproceedings{ref-Brown2021,'), 'confproc → @inproceedings');
    assert.ok(bib.includes('booktitle = {Proc. Symp. Layout}'), 'inproceedings source → booktitle');
    assert.ok(/@misc\{ref-Free1999,\s*note = \{Pure free text/.test(bib), 'free-text mixed-citation → @misc note');

    assert.equal(tagged(tree, 'data').length, 1, 'one <data> wrapper');
    assert.equal(tagged(tree, 'bibliography').length, 1, 'one <bibliography> placement');

    // renders: cites resolve (no ??cite errors), bibliography shows an entry
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false });
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?cite/.test(body), 'no unresolved-cite markers in rendered body');
    assert.ok(/data-keys="ref-Smith2020"/.test(body), 'Smith cite resolved');
    assert.ok(/data-keys="ref-Jones2018,ref-Brown2021"/.test(body), 'grouped cite resolved to both keys');
    assert.ok(/On Elephants/.test(body), 'bibliography lists the cited entry');
    console.log('PASS: citations + bibliography import');
  }

  // ── round-trip: .emd library + cites → export → import → cites resolve ───────
  {
    const emd = `<meta type=article>
  <title | RT Cites>
  <author | A. Author>
</meta>

<# Intro #>

First <cite @Smith2020>, then <cite @Jones2018>.

<data>
<library |
@article{Smith2020,
  author = {Smith, Jane and Doe, John},
  title  = {On the Behavior of Elephants},
  journal = {J. Pachyderm Studies},
  year   = 2020
}
@book{Jones2018,
  author = {Jones, Alice},
  title  = {Methods in Field Research},
  publisher = {Academic Press},
  year   = 2018
}
>
</data>

<bibliography>
</bibliography>`;
    const proc = buildEnscribePipeline({ embedResources: false });
    const jats = enscribeToJats(proc.runSync(proc.parse(emd)));
    assert.ok(/<xref ref-type="bibr" rid="ref-Smith2020">/.test(jats), 'RT: export emits bibr xref');
    assert.ok(/<ref id="ref-Smith2020">/.test(jats), 'RT: export emits matching <ref>');

    const tree = importJats(jats);
    assert.equal(tagged(tree, 'cite').length, 2, 'RT: two cites re-imported');
    assert.equal(tagged(tree, 'library').length, 1, 'RT: library re-imported');
    // cites resolve consistently (keys carry the export\'s ref- prefix on both sides)
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?cite/.test(body), 'RT: cites resolve (no error markers)');
    assert.ok(/Behavior of Elephants/.test(body), 'RT: bibliography survives');
    console.log('PASS: round-trip export → import citations resolve');
  }

  // ── math: tex-math + MathML (Slice 3) ───────────────────────────────────────
  {
    const xml = `<article>
  <front><article-meta><title-group><article-title>Math</article-title></title-group></article-meta></front>
  <body><sec><title>Eqs</title>
    <p>Inline <inline-formula><tex-math><![CDATA[E = mc^2]]></tex-math></inline-formula> here.</p>
    <disp-formula id="eqn:newton"><label>(1)</label><tex-math><![CDATA[F = ma]]></tex-math></disp-formula>
    <p>MathML <inline-formula><mml:math xmlns:mml="http://www.w3.org/1998/Math/MathML"><mml:mfrac><mml:mi>a</mml:mi><mml:mi>b</mml:mi></mml:mfrac></mml:math></inline-formula>.</p>
    <disp-formula id="eqn:mml"><mml:math xmlns:mml="http://www.w3.org/1998/Math/MathML"><mml:msqrt><mml:msup><mml:mi>x</mml:mi><mml:mn>2</mml:mn></mml:msup></mml:msqrt></mml:math></disp-formula>
    <p>Both <inline-formula><alternatives><tex-math><![CDATA[\\alpha]]></tex-math><mml:math xmlns:mml="http://www.w3.org/1998/Math/MathML"><mml:mi>WRONG</mml:mi></mml:math></alternatives></inline-formula>.</p>
    <p>Neither <inline-formula>just words</inline-formula>.</p>
  </sec></body>
</article>`;
    const tree = importJats(xml);

    const im = tagged(tree, 'inline-math');
    const dm = tagged(tree, 'display-math');
    // 3 inline-math: tex (E=mc^2), MathML (a/b), both-present (alpha). "Neither" → code span.
    assert.equal(im.length, 3, 'three inline-math');
    assert.equal(dm.length, 2, 'two display-math');

    // tex-math extracted verbatim; opaque with the math handler
    assert.equal(im[0].content, 'E = mc^2', 'inline tex-math verbatim');
    assert.ok(im[0].isOpaqueContent && im[0].contentHandler === 'math', 'inline-math opaque/math handler');
    // MathML → LaTeX
    assert.equal(im[1].content, '\\frac{a}{b}', 'inline MathML → \\frac{a}{b}');
    // both present → tex-math wins (NOT the MathML "WRONG")
    assert.equal(im[2].content, '\\alpha', 'tex-math preferred over MathML when both present');

    // display: id preserved, label dropped, math-display handler
    assert.equal(dm[0].content, 'F = ma', 'display tex-math verbatim (label dropped)');
    assert.equal(dm[0].id, 'eqn:newton', 'display-math id preserved');
    assert.ok(dm[0].contentHandler === 'math-display', 'display-math uses math-display handler');
    assert.equal(dm[1].content, '\\sqrt{x^{2}}', 'display MathML → \\sqrt{x^{2}}');
    assert.equal(dm[1].id, 'eqn:mml', 'display MathML id preserved');

    // graceful fallback: "neither" → a code span, NOT an error node
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    assert.ok(findAll(tree, (n) => n.type === 'inlineCode' && n.value === 'just words').length === 1,
      'formula with no tex-math/MathML degrades to a code span');

    // renders as KaTeX
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree));
    assert.ok(/class="katex/.test(html), 'math renders via KaTeX');
    console.log('PASS: math import (tex-math + MathML)');
  }

  // ── round-trip: .emd math → export → import → math survives + renders ────────
  {
    const emd = `<meta type=article>
  <title | Math RT>
</meta>

<# Eqs #>

Inline <$ E = mc^2 $> and a display:

<display-math #eqn:newton>F = ma</display-math>`;
    const proc = buildEnscribePipeline({ embedResources: false });
    const jats = enscribeToJats(proc.runSync(proc.parse(emd)));
    assert.ok(/<tex-math><!\[CDATA\[E = mc\^2\]\]><\/tex-math>/.test(jats), 'RT: export emits inline tex-math');
    assert.ok(/<disp-formula id="eqn:newton">/.test(jats), 'RT: export emits disp-formula with id');

    const tree = importJats(jats);
    assert.equal(tagged(tree, 'inline-math')[0].content, 'E = mc^2', 'RT: inline math survives');
    const dm = tagged(tree, 'display-math')[0];
    assert.equal(dm.content, 'F = ma', 'RT: display math survives');
    assert.equal(dm.id, 'eqn:newton', 'RT: display math id survives');
    assert.equal(errorNodes(tree).length, 0, 'RT: no error nodes');
    assert.ok(/class="katex/.test(proc.stringify(proc.runSync(tree))), 'RT: re-imported math renders');
    console.log('PASS: round-trip export → import math survives');
  }

  // ── figures, tables, cross-references, footnotes (Slice 4) ──────────────────
  {
    const xml = `<article>
  <front><article-meta><title-group><article-title>FTX</article-title></title-group></article-meta></front>
  <body>
    <sec id="s1"><title>Intro</title>
      <p>See <xref ref-type="fig" rid="F1">Figure 1</xref>, <xref ref-type="table" rid="T1">Table 1</xref>,
         <xref ref-type="disp-formula" rid="E1">Eq 1</xref>, <xref ref-type="sec" rid="s2">Section 2</xref>.</p>
      <p>A claim<xref ref-type="fn" id="r1" rid="fn1">1</xref>.</p>
      <fig id="F1"><label>Figure 1</label><caption><title>A descriptive caption</title></caption><graphic xlink:href="image.png"/></fig>
      <table-wrap id="T1"><label>Table 1</label><caption><p>Summary data</p></caption>
        <table><thead><tr><th>A</th><th>B, comma</th></tr></thead>
          <tbody><tr><td>1</td><td>2</td></tr><tr><td>3</td><td>4</td></tr></tbody></table>
      </table-wrap>
      <disp-formula id="E1"><tex-math><![CDATA[F = ma]]></tex-math></disp-formula>
    </sec>
    <sec id="s2"><title>Results</title><p>Done.</p></sec>
  </body>
  <back><fn-group><fn id="fn1"><label>1</label><p>The footnote body.</p></fn></fn-group></back>
</article>`;
    const tree = importJats(xml);

    // figure: id prefixed, src from <graphic>, caption is the pipe content
    const fig = tagged(tree, 'fig')[0];
    assert.equal(fig.id, 'fig:F1', 'figure id prefixed fig:');
    assert.equal(fig.kwargs.src, 'image.png', 'figure src ← <graphic xlink:href>');
    assert.equal(fig.content.map((n) => n.value).join(''), 'A descriptive caption', 'figure caption');

    // table: id prefixed, CSV (header row first, comma cell quoted), its caption
    const tab = tagged(tree, 'table')[0];
    assert.equal(tab.id, 'tab:T1', 'table id prefixed tab:');
    assert.deepEqual(tab.positional, ['csv'], 'table positional csv');
    assert.ok(tab.isOpaqueContent && tab.contentHandler === 'table', 'table is opaque/table-handler');
    assert.equal(tab.content, 'A,"B, comma"\n1,2\n3,4', 'CSV: header first, comma cell quoted');
    assert.equal(contentWords(tab, 'caption'), 'Summary data', 'table caption, carried beside its rows');

    // cross-references: prefixed targets matching the element ids
    assert.deepEqual(tagged(tree, 'xref').map((r) => r.atRefs[0]),
      ['fig:F1', 'tab:T1', 'eqn:E1', 'sec:s2'], 'xref → <xref @prefix:id> for fig/table/eqn/sec');

    // ids on the targets are prefixed to match
    assert.equal(tagged(tree, 'section')[0].id, 'sec:s1', 'section id prefixed');
    assert.equal(tagged(tree, 'display-math')[0].id, 'eqn:E1', 'equation id prefixed');

    // footnote inlined into a <note> at the marker
    const note = tagged(tree, 'note');
    assert.equal(note.length, 1, 'one inlined note');
    assert.ok(findAll(note[0], (n) => n.type === 'text' && /footnote body/.test(n.value)).length === 1, 'note carries the <fn> body');

    // renders: cross-references resolve to words, figure/table render, no errors
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false });
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?xref/.test(body), 'no unresolved cross-references');
    assert.ok(/figure[\s&]/i.test(body) && /table[\s&]/i.test(body) && /equation[\s&]/i.test(body), 'cross-references resolve to figure/table/equation');
    assert.ok(/src="image\.png"/.test(body), 'figure image rendered');
    assert.ok(/B, comma/.test(body), 'table comma-cell round-trips through CSV');
    console.log('PASS: figures, tables, cross-references, footnotes import');
  }

  // ── complex table (colspan) → no-format <table> (raw HTML, keeps its id) ──────
  {
    const xml = `<article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>
  <body><sec id="s"><title>S</title>
    <p>See <xref ref-type="table" rid="T2">Table 1</xref>.</p>
    <table-wrap id="T2"><label>Table 1</label><caption><p>Complex</p></caption>
      <table><tbody><tr><td colspan="2">spanning</td></tr><tr><td>1</td><td>2</td></tr></tbody></table></table-wrap>
  </sec></body></article>`;
    const tree = importJats(xml);
    // Complex tables can't be CSV, but they stay an indexed <table> (id preserved,
    // no `csv` format → raw-HTML escape hatch), so cross-references still resolve.
    const tab = tagged(tree, 'table');
    assert.equal(tab.length, 1, 'complex table is still a <table> node');
    assert.equal(tab[0].id, 'tab:T2', 'complex table keeps its (prefixed) id');
    assert.deepEqual(tab[0].positional, [], 'no csv format → raw-HTML escape hatch');
    assert.ok(/colspan="2"/.test(tab[0].content), 'colspan preserved in the raw rows');
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree));
    assert.ok(!/\?\?xref/.test(html.replace(/<style[\s\S]*?<\/style>/g, '')), 'cross-reference to the complex table resolves');
    assert.ok(/<table id="tab:T2"/.test(html), 'complex table renders with its id');
    console.log('PASS: complex table → indexed no-format <table> (cross-references resolve)');
  }

  // ── tex-math wrapped in a full LaTeX document → extracted body (real PMC) ─────
  {
    const docMath = '\\documentclass[12pt]{minimal} \\usepackage{amsmath} '
      + '\\begin{document} $$ \\frac{dS(t)}{dt} = -\\mu S(t) $$ \\end{document}';
    const xml = `<article><front><article-meta><title-group><article-title>M</article-title></title-group></article-meta></front>
  <body><sec><title>S</title>
    <disp-formula id="E1"><tex-math>${docMath}</tex-math></disp-formula>
    <p>Inline <inline-formula><tex-math>\\documentclass{minimal}\\begin{document}$x^2$\\end{document}</tex-math></inline-formula>.</p>
  </sec></body></article>`;
    const tree = importJats(xml);
    const dm = tagged(tree, 'display-math')[0];
    assert.equal(dm.content, '\\frac{dS(t)}{dt} = -\\mu S(t)', 'document preamble + $$ delimiters stripped');
    const im = tagged(tree, 'inline-math')[0];
    assert.equal(im.content, 'x^2', 'inline: preamble + $ delimiters stripped');
    // renders without a KaTeX parse error
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree));
    assert.ok(/class="katex/.test(html) && !/katex-error/.test(html), 'extracted math renders via KaTeX (no error)');
    console.log('PASS: full-document tex-math → extracted, KaTeX-renderable');
  }

  // ── <boxed-text> → <aside> (content preserved, not dropped) ──────────────────
  {
    const xml = `<article><front><article-meta><title-group><article-title>B</article-title></title-group></article-meta></front>
  <body><sec><title>S</title>
    <boxed-text><p>Boxed content.</p></boxed-text>
  </sec></body></article>`;
    const tree = importJats(xml);
    assert.equal(tagged(tree, 'aside').length, 1, 'boxed-text → aside');
    assert.ok(findAll(tree, (n) => n.type === 'text' && /Boxed content/.test(n.value)).length === 1, 'box content preserved');
    console.log('PASS: boxed-text → aside');
  }

  // ── round-trip: .emd figure + table + cross-reference + note → export → import survive ───
  {
    const emd = `<meta type=article>
  <title | RT FTN>
</meta>

<# Intro #>

A reference to <xref @fig:demo> and <xref @tab:demo>, plus a footnote<note | inlined here>.

<fig #fig:demo src="pic.png" | The caption>

<table #tab:demo csv caption="Data" | x,y
1,2>
`;
    const proc = buildEnscribePipeline({ embedResources: false });
    const jats = enscribeToJats(proc.runSync(proc.parse(emd)));
    assert.ok(/<fig id="fig:demo">/.test(jats) && /<graphic xlink:href="pic.png"/.test(jats), 'RT: export emits fig + graphic');
    assert.ok(/<table-wrap id="tab:demo">/.test(jats), 'RT: export emits table-wrap');
    assert.ok(/<xref ref-type="fig" rid="fig:demo">/.test(jats), 'RT: export emits fig xref');

    const tree = importJats(jats);
    assert.equal(tagged(tree, 'fig')[0].kwargs.src, 'pic.png', 'RT: figure src survives');
    assert.equal(tagged(tree, 'table')[0].content, 'x,y\n1,2', 'RT: table CSV survives');
    assert.deepEqual(tagged(tree, 'xref').map((r) => r.atRefs[0]).sort(), ['fig:demo', 'tab:demo'], 'RT: cross-references survive (ids consistent)');
    assert.equal(tagged(tree, 'note').length, 1, 'RT: footnote survives as a note');
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?xref/.test(body), 'RT: cross-references resolve');
    console.log('PASS: round-trip export → import (figures, tables, cross-references, notes)');
  }

  // ── theorem family + DSL blocks + code (Slice 5) ────────────────────────────
  {
    const xml = `<article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>
  <body><sec id="s1"><title>S</title>
    <statement content-type="theorem" id="thm:clt"><label>Theorem 1.</label><title>Central Limit Theorem</title><p>If X are i.i.d.</p></statement>
    <statement content-type="definition" id="def:grp"><label>Definition 1.</label><p>A group is a set.</p></statement>
    <statement content-type="proof"><label>Proof.</label><p>Trivial.</p></statement>
    <statement content-type="conjecture" id="c1"><p>Unknown kind.</p></statement>
    <p>By <xref ref-type="statement" rid="thm:clt">Thm 1</xref> and <xref ref-type="statement" rid="def:grp">Def 1</xref>.</p>
    <fig id="fig-d" specific-use="enscribe-dsl-mermaid"><label>Figure 1</label><caption><p>Pipeline</p></caption>
      <preformat content-type="mermaid-source">graph TD
  A --> B</preformat></fig>
    <preformat preformat-type="code" xml:lang="python">def hello():
    print("world")</preformat>
  </sec></body></article>`;
    const tree = importJats(xml);

    // theorem family: tagname by content-type, name from <title>, ids prefixed
    const thm = tagged(tree, 'theorem')[0];
    assert.equal(thm.id, 'thm:clt', 'theorem id prefixed');
    assert.equal(contentWords(thm, 'name'), 'Central Limit Theorem', 'theorem name ← <title>');
    assert.equal(tagged(tree, 'definition')[0].id, 'def:grp', 'definition mapped by content-type, id prefixed');
    assert.equal(tagged(tree, 'proof').length, 1, 'proof mapped (unnumbered, no id)');
    assert.equal(tagged(tree, 'proof')[0].id, null, 'proof has no id');
    // unknown content-type → <theorem> fallback
    assert.equal(tagged(tree, 'theorem').length, 2, 'unknown content-type → theorem fallback');

    // statement cross-references resolve to the prefixed ids
    assert.deepEqual(tagged(tree, 'xref').map((r) => r.atRefs[0]), ['thm:clt', 'def:grp'], 'statement xref → <xref @prefix:id>');

    // DSL figure → opaque <mermaid> with the <preformat> source + caption
    const mer = tagged(tree, 'mermaid')[0];
    assert.ok(mer && mer.isOpaqueContent && mer.contentHandler === 'mermaid', 'DSL fig → opaque mermaid');
    assert.equal(mer.id, 'fig:fig-d', 'DSL fig id prefixed fig:');
    assert.equal(mer.content, 'graph TD\n  A --> B', 'mermaid source preserved verbatim');
    assert.equal(contentWords(mer, 'caption'), 'Pipeline', 'DSL caption preserved');

    // bare <preformat> → a code block
    const code = findAll(tree, (n) => n.type === 'code');
    assert.equal(code.length, 1, 'bare <preformat> → one code block');
    assert.equal(code[0].lang, 'python', 'code language ← xml:lang');
    assert.ok(/def hello/.test(code[0].value), 'code body preserved');

    // renders cleanly: theorem labels, named theorem, mermaid, code, cross-references resolve
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false, dslMode: 'live-link' });
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?xref/.test(body), 'statement cross-references resolve');
    assert.ok(/Theorem/i.test(body) && /Definition/i.test(body) && /Proof/i.test(body), 'theorem/definition/proof render with labels');
    assert.ok(/Central Limit/.test(body), 'named theorem renders its name');
    assert.ok(/data-enscribe-dsl="mermaid"|class="mermaid/.test(body), 'mermaid block renders');
    console.log('PASS: theorem family + DSL blocks + code import');
  }

  // ── round-trip: .emd theorem + mermaid → export → import survive ─────────────
  {
    const emd = `<meta type=article>
  <title | RT TD>
</meta>

<# S #>

<theorem #thm:main name="Main" | The statement.>

A reference to <xref @thm:main>.

<mermaid #fig:flow caption="Flow">
graph TD
  A --> B
</mermaid>
`;
    const proc = buildEnscribePipeline({ embedResources: false, dslMode: 'skip' });
    const jats = enscribeToJats(proc.runSync(proc.parse(emd)));
    assert.ok(/<statement content-type="theorem" id="thm:main">/.test(jats), 'RT: export emits theorem statement');
    assert.ok(/specific-use="enscribe-dsl-mermaid"/.test(jats) && /mermaid-source/.test(jats), 'RT: export emits DSL fig');

    const tree = importJats(jats);
    assert.equal(contentWords(tagged(tree, 'theorem')[0], 'name'), 'Main', 'RT: theorem name survives');
    assert.deepEqual(tagged(tree, 'xref')[0].atRefs, ['thm:main'], 'RT: theorem cross-reference survives');
    const mer = tagged(tree, 'mermaid')[0];
    assert.ok(mer && /graph TD/.test(mer.content), 'RT: mermaid source survives');
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?xref/.test(body), 'RT: theorem cross-reference resolves');
    console.log('PASS: round-trip export → import (theorem + DSL)');
  }

  // ── reduction policy: preserve readers' content, drop metadata (Slice 6) ─────
  {
    // Capture the importer's drop warnings for this conversion.
    const warnings = [];
    const realWarn = console.warn;
    console.warn = (m) => { if (/^\[jats-import\]/.test(String(m))) warnings.push(String(m)); };

    let tree;
    try {
      const xml = `<article>
  <front><journal-meta><issn>1234-5678</issn></journal-meta>
    <article-meta>
      <article-id pub-id-type="doi">10.1/x</article-id>
      <title-group><article-title>Reduction</article-title></title-group>
      <contrib-group><contrib contrib-type="author"><string-name>A. Author</string-name><aff>Univ</aff></contrib></contrib-group>
      <pub-date><year>2024</year></pub-date>
      <volume>12</volume><issue>3</issue><fpage>1</fpage><lpage>10</lpage>
      <history><date date-type="received"><year>2023</year></date></history>
      <permissions><license><p>CC-BY</p></license></permissions>
      <abstract><p>The abstract.</p></abstract>
      <kwd-group><kwd>alpha</kwd><kwd>beta</kwd></kwd-group>
      <funding-group><funding-statement>Funded by Grant 42.</funding-statement></funding-group>
      <author-notes><fn fn-type="conflict"><p>No conflict.</p></fn></author-notes>
      <counts><page-count count="10"/></counts>
    </article-meta></front>
  <body><sec><title>Intro</title><p>Body.</p></sec></body>
  <back>
    <ack><title>Acknowledgments</title><p>We thank the reviewers.</p></ack>
    <app-group><app id="app1"><title>Supplementary Methods</title><p>Extra detail.</p></app></app-group>
    <glossary><title>Glossary</title><def-list><def-item><term>API</term><def><p>App Programming Interface.</p></def></def-item></def-list></glossary>
  </back>
</article>`;
      tree = importJats(xml);
    } finally {
      console.warn = realWarn;
    }

    // Category B — preserved as readable content
    assert.ok(tagged(tree, 'abstract').length === 1, 'abstract preserved (in meta)');
    const kw = findAll(tree, (n) => n.type === 'paragraph').find((p) =>
      findAll(p, (x) => x.type === 'text' && /alpha, beta/.test(x.value)).length);
    assert.ok(kw, 'keywords preserved as a paragraph');
    const titles = tagged(tree, 'section').map((s) => findAll(s, (x) => x.type === 'text').map((x) => x.value).join('')).join('|');
    assert.ok(/Acknowledgments/.test(titles), 'acknowledgments → section');
    assert.ok(/Funding/.test(titles), 'funding → section');
    assert.ok(/Author Notes/.test(titles), 'author notes → section');
    assert.ok(/Supplementary Methods/.test(titles), 'appendix → section (own title)');
    assert.ok(/Glossary/.test(titles), 'glossary → section');
    assert.equal(tagged(tree, 'dl').length, 1, 'def-list → <dl>');
    assert.equal(tagged(tree, 'dt').length, 1, 'def term → <dt>');
    assert.equal(tagged(tree, 'dd').length, 1, 'definition → <dd>');

    // Category C — dropped, and SILENTLY (no warnings the reader can't act on)
    assert.equal(warnings.length, 0, `metadata dropped silently (got: ${warnings.join('; ')})`);

    // renders cleanly with the reader-facing content visible
    assert.equal(errorNodes(tree).length, 0, 'no error nodes');
    const proc = buildEnscribePipeline({ embedResources: false });
    const body = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(/We thank the reviewers/.test(body) && /Grant 42/.test(body) && /No conflict/.test(body), 'B content rendered');
    assert.ok(/App Programming Interface/.test(body), 'glossary definition rendered');
    assert.ok(!/1234-5678/.test(body) && !/CC-BY/.test(body), 'metadata (ISSN, license) not rendered');
    console.log('PASS: reduction policy (preserve reader content, drop metadata)');
  }

  // ── a genuinely unknown element still warns once (not silent) ────────────────
  {
    const warnings = [];
    const realWarn = console.warn;
    console.warn = (m) => { if (/^\[jats-import\]/.test(String(m))) warnings.push(String(m)); };
    try {
      importJats(`<article><front><article-meta><title-group><article-title>U</article-title></title-group>
        <some-vendor-extension>x</some-vendor-extension></article-meta></front>
        <body><sec><title>S</title><p>P.</p></sec></body>
        <back><weird-back-thing>y</weird-back-thing></back></article>`);
    } finally {
      console.warn = realWarn;
    }
    assert.ok(warnings.some((w) => /some-vendor-extension/.test(w)), 'unknown meta element warns');
    assert.ok(warnings.some((w) => /weird-back-thing/.test(w)), 'unknown back element warns');
    console.log('PASS: unknown elements still warn (no silent loss)');
  }

  // ── real published article: the PNAS PMC/JATS sample imports & renders ───────
  {
    const xml = readFileSync(join(FIXTURES, 'pnas_sample.xml'), 'utf8');
    const tree = importJats(xml);
    // structure recovered
    assert.ok(tagged(tree, 'meta').length === 1 && tagged(tree, 'abstract').length === 1, 'meta + abstract');
    assert.ok(tagged(tree, 'section').length >= 5, 'sections recovered');
    assert.ok(tagged(tree, 'fig').length === 4, 'four figures');
    assert.ok(tagged(tree, 'table').length === 4, 'four tables (complex → indexed no-format <table>)');
    assert.ok(tagged(tree, 'display-math').length >= 5, 'display equations');
    assert.ok(tagged(tree, 'cite').length > 50, 'many citations');
    assert.ok(tagged(tree, 'xref').length > 10, 'many cross-references');
    assert.equal(errorNodes(tree).length, 0, 'no error nodes from a real article');

    // renders: citations + cross-references resolve; most math renders via KaTeX
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree));
    const body = html.replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?cite/.test(body), 'citations resolve');
    assert.ok(!/\?\?xref/.test(body), 'cross-references resolve (incl. to complex tables)');
    assert.ok((html.match(/class="katex"/g) || []).length >= 5, 'equations render via KaTeX');
    assert.ok(/<table id="tab:/.test(html), 'tables render with their ids');
    // #106: the four complex tables convert their cells like body content — no raw
    // JATS leaks into any cell, and an in-cell cross-reference actually resolves.
    for (const raw of ['<inline-formula', '<tex-math', ' rid="', 'table-wrap']) {
      assert.ok(!body.includes(raw), `no raw JATS (${raw}) anywhere in the rendered article`);
    }
    assert.ok(/<th[^>]*colspan=/.test(html) && /<th[^>]*rowspan=/.test(html), 'complex tables keep their multi-span headers');
    assert.ok(/href="#tab:T2"/.test(html), 'an in-cell cross-reference to Table 2 resolves');
    console.log('PASS: real PNAS article imports and renders');
  }

  // ── #105: formulas / footnotes / citations in the body AND in table cells ────
  {
    const xml = readFileSync(join(FIXTURES, 'document-56-jats-cell-content.xml'), 'utf8');
    const tree = importJats(xml);
    assert.equal(errorNodes(tree).length, 0, 'doc56: no error nodes');

    // The imported table opts only its markup-bearing column into cell parsing,
    // and the cell content is converted to Enscribe inline source ($…$ / <cite> /
    // <note>) carried in the opaque CSV (the #21 representation).
    const table = tagged(tree, 'table')[0];
    assert.ok(table && table.kwargs['parse-columns'] === 'notes', 'doc56: parse-columns names only the notes column');
    assert.ok(/<\$E=mc\^2\$>/.test(table.content), 'doc56: cell formula → inline-math source');
    assert.ok(/<cite @bib-smith2020>/.test(table.content), 'doc56: cell citation → <cite @key> source');
    assert.ok(/<note \| A footnote authored inside a table cell\.>/.test(table.content), 'doc56: cell footnote → <note> source');
    assert.ok(/^A,3\.14,/m.test(table.content), 'doc56: the value column stays literal data');

    // Rendered: all three resolve in the cell, the cell footnote hoists to a
    // marker (the notes-in-cells extension), and the body carries them too.
    // (Re-uses the single imported `tree` — importJats holds per-run footnote
    // state, so the one-shot CLI calls it once; runSync mutates the tree in place,
    // after the pre-pipeline assertions above.)
    const proc = buildEnscribePipeline({ embedResources: true });
    const html = proc.stringify(proc.runSync(tree));
    // (whitespace-tolerant: rehype-format indents the custom <inline-math> element.)
    assert.ok(/<td>energy[\s\S]*?<inline-math>/.test(html) && html.includes('class="katex"'),
      'doc56: cell formula renders (KaTeX)');
    assert.ok(html.includes('<cite class="cite" data-keys="bib-smith2020">(Smith, 2020)</cite>'),
      'doc56: cell citation resolves');
    assert.ok(/data-note-id="note-2"|href="#note-2"/.test(html),
      'doc56: cell footnote hoists to a numbered marker');
    assert.ok(html.includes('class="katex"') && html.includes('class="cite"'),
      'doc56: body math + cite render too');
    console.log('PASS: import #105 — formulas / footnotes / citations in body + table cells');
  }

  // ── #106: complex (HTML-layout) tables convert their cells like body content ──
  {
    const xml = readFileSync(join(FIXTURES, 'document-57-jats-complex-table.xml'), 'utf8');
    const tree = importJats(xml);
    assert.equal(errorNodes(tree).length, 0, 'doc57: no error nodes');

    // The complex table is the no-format escape hatch carrying a tree-resident grid.
    const tables = tagged(tree, 'table');
    assert.equal(tables.length, 2, 'doc57: two complex tables');
    const first = tables.find((t) => t.id === 'tab:first');
    assert.ok(first && Array.isArray(first._htmlTable?.rows), 'doc57: grid stamp present');
    // Layout preserved: a two-row header with a rowspan + a colspan cell.
    const headRows = first._htmlTable.rows.filter((r) => r.section === 'head');
    assert.equal(headRows.length, 2, 'doc57: two header rows preserved');
    assert.ok(headRows[0].cells.some((c) => c.rowspan === 2) && headRows[0].cells.some((c) => c.colspan === 2),
      'doc57: span attributes preserved on the grid');
    // node.content (the .emd payload) carries the grid with NO raw JATS.
    for (const raw of ['<inline-formula', '<tex-math', ' rid="', '<fn']) {
      assert.ok(!first.content.includes(raw), `doc57: .emd content has no raw JATS (${raw})`);
    }

    // Rendered (single import — importJats holds per-run footnote state): cells
    // resolve (formula / cite / cross-reference), the table footnote hoists, spans kept.
    const proc = buildEnscribePipeline({ embedResources: true });
    const html = proc.stringify(proc.runSync(tree));
    const body = html.replace(/<style[\s\S]*?<\/style>/g, '');
    for (const raw of ['<inline-formula', '<tex-math', ' rid="', 'table-wrap']) {
      assert.ok(!body.includes(raw), `doc57: no raw JATS (${raw}) in rendered complex tables`);
    }
    assert.ok(html.includes('class="katex"'), 'doc57: a cell formula renders (KaTeX)');
    assert.ok(html.includes('<cite class="cite" data-keys="bib-smith2020">(Smith, 2020)</cite>'),
      'doc57: a cell citation resolves');
    assert.ok(/href="#tab:first"/.test(html), 'doc57: an in-cell cross-reference resolves');
    assert.ok(/data-note-id="note-1"/.test(html), 'doc57: the in-cell (table) footnote hoists to a marker');
    assert.ok(/<th[^>]*rowspan="2"/.test(html) && /<th[^>]*colspan="2"/.test(html),
      'doc57: multi-span headers preserved in the render');
    console.log('PASS: import #106 — complex (HTML-layout) tables convert + resolve cells');
  }

  // ── #108: import → .emd → render round-trip resolves complex-table cells ─────
  {
    const xml = readFileSync(join(FIXTURES, 'document-57-jats-complex-table.xml'), 'utf8');
    // A: direct import → render (reference).
    const procA = buildEnscribePipeline({ embedResources: false });
    const htmlA = procA.stringify(procA.runSync(importJats(xml)));
    // B: import → .emd → render (the round-trip #108 closes — the .emd's no-format
    // <table> escape hatch must re-resolve its cells, not show literal source).
    const emd = serializeCanonical(importJats(xml));
    const htmlB = buildEnscribePipeline({ embedResources: false }).processSync(emd).toString();

    const tableOf = (h) => (h.match(/<table\b[^>]*id="tab:first"[\s\S]*?<\/table>/) || [''])[0];
    const tB = tableOf(htmlB);
    assert.ok(!/&lt;cite|&lt;xref|&lt;\$|<cite @|<note \|/.test(tB), 'doc57 .emd: no literal Enscribe source leaks');
    assert.ok(/<cite class="cite"[^>]*>\(Smith, 2020\)<\/cite>/.test(tB), 'doc57 .emd: cell cite resolves');
    assert.ok(/href="#tab:first"/.test(htmlB), 'doc57 .emd: cell cross-reference resolves');
    assert.ok(tB.includes('class="katex"'), 'doc57 .emd: cell formula renders');
    assert.ok(/data-note-id="note-1"/.test(htmlB), 'doc57 .emd: table footnote hoists');
    // The round-trip is exact: the complex-table HTML is identical to direct import.
    assert.equal(tableOf(htmlA), tB, 'doc57: .emd-render complex table identical to direct-import render');
    console.log('PASS: import #108 — import → .emd → render round-trip resolves cells identically');
  }

  // ── #112: descend into the <pmc-articleset> envelope (PMC efetch wrapper) ─────
  {
    const article = (title) =>
      `<article><front><article-meta><title-group><article-title>${title}</article-title>` +
      `</title-group></article-meta></front><body><sec id="s"><title>S</title><p>x</p></sec></body></article>`;

    // Wrapped single article: imports (no "no article root" error).
    const wrapped = importJats(`<pmc-articleset>${article('Wrapped')}</pmc-articleset>`);
    assert.equal(errorNodes(wrapped).length, 0, 'doc112: enveloped article imports without error');
    assert.deepEqual(tagged(wrapped, 'title')[0]?.content, [{ type: 'text', value: 'Wrapped' }],
      'doc112: title recovered from inside the article-set envelope');

    // Bare <article> root still imports, unchanged.
    const bare = importJats(article('Bare'));
    assert.deepEqual(tagged(bare, 'title')[0]?.content, [{ type: 'text', value: 'Bare' }],
      'doc112: a bare <article> root still imports');

    // Article-set with multiple articles → import the first + warn (no crash).
    const warns = [];
    const orig = console.warn;
    console.warn = (...a) => warns.push(a.join(' '));
    let multi;
    try {
      multi = importJats(`<pmc-articleset>${article('First')}${article('Second')}</pmc-articleset>`);
    } finally {
      console.warn = orig;
    }
    assert.deepEqual(tagged(multi, 'title')[0]?.content, [{ type: 'text', value: 'First' }],
      'doc112: multi-article set imports the FIRST article');
    assert.ok(warns.some((w) => /article-set/.test(w) && /\b2\b/.test(w)),
      'doc112: multi-article set warns (no hard-fail)');
    console.log('PASS: import #112 — descends the <pmc-articleset> envelope (single, bare, multi)');
  }

  // ── #113: figures emitted from <p>, <floats-group>, <fig-group>; cross-references resolve ─
  {
    const fig = (id) => `<fig id="${id}"><label>${id}</label><caption><p>Cap ${id}</p></caption><graphic xlink:href="${id}.png"/></fig>`;
    const wrap = (bodyInner, floats = '') =>
      `<article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>` +
      `<body>${bodyInner}</body>${floats}</article>`;
    const render = (xml) => {
      const tree = importJats(xml);
      const proc = buildEnscribePipeline({ embedResources: false });
      return { tree, html: proc.stringify(proc.runSync(tree)) };
    };

    // (a) <fig> mid-<p> → hoisted to a block sibling; cross-reference resolves.
    {
      const xml = wrap(`<sec id="s"><title>S</title><p>See <xref ref-type="fig" rid="F1">1</xref>.${fig('F1')}</p></sec>`);
      const { tree, html } = render(xml);
      assert.equal(tagged(tree, 'fig').length, 1, 'doc113a: in-<p> fig emitted');
      assert.ok(/<figure\b/.test(html), 'doc113a: in-<p> fig renders as a block <figure>');
      assert.ok(/href="#fig:F1"/.test(html) && !/\?\?xref/.test(html), 'doc113a: in-<p> fig cross-reference resolves');
    }
    // (b) <floats-group> (sibling of body) → fig emitted; cross-reference resolves.
    {
      const xml = wrap(`<sec id="s"><title>S</title><p>See <xref ref-type="fig" rid="F1">1</xref>.</p></sec>`, `<floats-group>${fig('F1')}</floats-group>`);
      const { tree, html } = render(xml);
      assert.equal(tagged(tree, 'fig').length, 1, 'doc113b: floats-group fig emitted');
      assert.ok(/href="#fig:F1"/.test(html) && !/\?\?xref/.test(html), 'doc113b: floats-group fig cross-reference resolves');
    }
    // (c) <fig-group> → both contained figs emitted; cross-references resolve.
    {
      const xml = wrap(`<sec id="s"><title>S</title><p>See <xref ref-type="fig" rid="F1">1</xref> and <xref ref-type="fig" rid="F2">2</xref>.</p><fig-group id="g"><caption><p>Group</p></caption>${fig('F1')}${fig('F2')}</fig-group></sec>`);
      const { tree, html } = render(xml);
      assert.equal(tagged(tree, 'fig').length, 2, 'doc113c: fig-group both figs emitted');
      assert.ok(/href="#fig:F1"/.test(html) && /href="#fig:F2"/.test(html) && !/\?\?xref/.test(html), 'doc113c: fig-group cross-references resolve');
    }
    console.log('PASS: import #113 — figures emitted from <p>/<floats-group>/<fig-group>; cross-references resolve');
  }

  // ── #114: <ref><citation-alternatives> descends to the structured citation ───
  {
    const xml =
      '<article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>' +
      '<body><sec id="s"><title>S</title><p>As shown <xref ref-type="bibr" rid="CR1">1</xref>.</p></sec></body>' +
      '<back><ref-list><title>References</title>' +
      '<ref id="CR1"><label>1.</label><citation-alternatives>' +
      '<element-citation publication-type="journal"><person-group person-group-type="author">' +
      '<name><surname>Smith</surname><given-names>A</given-names></name></person-group>' +
      '<article-title>On Things</article-title><source>J. Things</source><year>2020</year></element-citation>' +
      '<mixed-citation>Smith A. On Things. J. Things 2020.</mixed-citation>' +
      '</citation-alternatives></ref>' +
      '</ref-list></back></article>';
    const tree = importJats(xml);
    const proc = buildEnscribePipeline({ embedResources: false });
    const html = proc.stringify(proc.runSync(tree)).replace(/<style[\s\S]*?<\/style>/g, '');
    assert.ok(!/\?\?cite/.test(html), 'doc114: citation-alternatives cite resolves (no ??cite)');
    assert.ok(/<cite class="cite"[^>]*data-keys="CR1"/.test(html), 'doc114: cite resolved to the reference key');
    assert.ok(/Smith/.test(html), 'doc114: the structured element-citation fields feed the bibliography');
    console.log('PASS: import #114 — <ref><citation-alternatives> descends to the structured citation');
  }

  console.log('All JATS import tests passed.');

  // ── #412: the drop account is complete (sink) and losses leave placeholders ──
  {
    const xml = `<?xml version="1.0"?>
<article xml:lang="en">
  <front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front>
  <body>
    <p>Note<xref ref-type="fn" rid="fn9">1</xref>.</p>
    <chem-struct-wrap id="c1"><chem-struct>X</chem-struct></chem-struct-wrap>
    <chem-struct-wrap id="c2"><chem-struct>Y</chem-struct></chem-struct-wrap>
    <table-wrap id="t1"><caption><p>Cap.</p></caption></table-wrap>
  </body>
</article>`;
    const drops = [];
    const tree = importJats(xml, { onDropped: (name, line) => drops.push({ name, line }) });

    // Complete account: the SAME kind reports every occurrence (not warn-once), with lines.
    const chem = drops.filter((d) => d.name === 'chem-struct-wrap');
    assert.equal(chem.length, 2, 'every occurrence reported (not once per kind)');
    assert.ok(chem.every((d) => typeof d.line === 'number'), 'source lines carried');
    assert.ok(drops.some((d) => d.name === 'xref-fn(unresolved)'), 'unresolved footnote reported');
    assert.ok(drops.some((d) => d.name === 'table-wrap(no <table>)'), 'empty table-wrap reported');

    // Loss marks at the loss points (<lost>, #187 item 15), with provenance kwargs and their words.
    const markers = findAll(tree, (n) => n.type === 'enscribeTag' && n.tagname === 'lost');
    assert.equal(markers.length, 4, 'a placeholder per genuine content loss (fn + 2 chem + table)');
    const fn = markers.find((m) => m.kwargs.what === 'footnote');
    assert.ok(fn && /fn9/.test(fn.content.map((t) => t.value).join('')) && fn.kwargs.line, 'footnote placeholder names the rid and line');
    console.log('PASS: jats-import (#412) — complete drop account + loss-point placeholders');
  }

  // ── #651: a <uri> goes where its xlink:href says; its text is its words (as an <ext-link>) ──
  {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<article xmlns:xlink="http://www.w3.org/1999/xlink"><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front><body><p>See <uri xlink:href="https://x.org/h">https://x.org/v</uri> now, and <uri>https://x.org/plain</uri>, and <ext-link ext-link-type="uri" xlink:href="https://x.org/e">the site</ext-link>.</p></body></article>`;
    const links = tagged(importJats(xml), 'a').map((a) => [a.kwargs.href, a.content.map((t) => t.value).join('')]);
    assert.deepStrictEqual(links, [
      ['https://x.org/h', 'https://x.org/v'],
      ['https://x.org/plain', 'https://x.org/plain'],
      ['https://x.org/e', 'the site'],
    ], `#651: each link goes to its target and shows its words: ${JSON.stringify(links)}`);
    console.log('PASS: jats-import (#651) — a <uri> goes where its xlink:href says, its text its words');
  }

  // ── #155: a list that holds a work no citation names asks for every work ──
  {
    const ref = (id, name) => `<ref id="${id}"><element-citation publication-type="book"><person-group person-group-type="author"><name><surname>${name}</surname><given-names>A</given-names></name></person-group><source>The ${name}</source><year>2001</year></element-citation></ref>`;
    const article = (body) => importJats(`<?xml version="1.0"?><article><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front><body>${body}</body><back><ref-list>${ref('r1', 'Ash')}${ref('r2', 'Birch')}</ref-list></back></article>`);
    const listed = (tree) => [...String(buildEnscribePipeline({ embedResources: false }).processSync(serializeCanonical(tree))).matchAll(/data-csl-entry-id="([^"]+)"/g)].length;
    const cite = (rid) => `<xref ref-type="bibr" rid="${rid}">x</xref>`;

    const some = article(`<p>See ${cite('r1')}.</p>`);
    assert.equal(tagged(some, 'bibliography')[0].kwargs.type, 'full', 'one of the two works is cited by name: the list asks for every work');
    assert.equal(listed(some), 2, 'and the page lists both, as the article does');
    for (const body of [`<p>See ${cite('r1')} and ${cite('r2')}.</p>`, `<p>See ${cite('r1 r2')}.</p>`, `<p>See <italic>${cite('r1')}</italic>.<fn><p>And ${cite('r2')}.</p></fn></p>`,
      // Cited in a table's cell, of a simple table and of one with a span.
      ...['<td>', '<td colspan="2">'].map((td) => `<p>See ${cite('r1')}.</p><table-wrap><table><thead><tr><th>H</th>${td === '<td>' ? '' : '<th>I</th>'}</tr></thead><tbody><tr>${td}And ${cite('r2')}</td></tr></tbody></table></table-wrap>`)]) {
      const all = article(body);
      assert.equal(tagged(all, 'bibliography')[0].kwargs.type, undefined, `every work cited: the list is as it was: ${body}`);
      assert.equal(listed(all), 2);
    }
    console.log('PASS: jats-import (#155) — a list holding a work no citation names keeps it on the page');
  }

  // ── #634: a column read as source writes every body cell as source; a head row with markup takes the grid ──
  {
    const article = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<article xmlns:xlink="http://www.w3.org/1999/xlink"><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front><body><p>Text.</p>${body}</body></article>`;
    const page = (tree) => { const proc = buildEnscribePipeline({ embedResources: false }); return proc.stringify(proc.runSync(tree)).replace(/>\s+</g, '><'); };
    const written = (tree) => { const proc = buildEnscribePipeline({ embedResources: false }); return String(proc.processSync(serializeCanonical(structuredClone(tree)))).replace(/>\s+</g, '><'); };

    // A plain cell beside a formatted one keeps its marks, on the page and in the file the import writes.
    const star = importJats(article(`<table-wrap id="t1"><table><thead><tr><th>Formula</th><th>Count</th></tr></thead><tbody>
<tr><td><italic>x</italic></td><td>1</td></tr><tr><td>2*3*4</td><td>2</td></tr><tr><td>a_b_c and &lt;d&gt;</td><td>3</td></tr></tbody></table></table-wrap>`));
    const starPage = page(structuredClone(star));
    assert.ok(starPage.includes('<td>2*3*4</td>'), `#634: the plain cell keeps its asterisks on the page: ${starPage.match(/<tbody>.*<\/tbody>/)?.[0]}`);
    assert.ok(starPage.includes('<td><i>x</i></td>'), '#634: the formatted cell keeps its italic');
    const starWritten = written(star);
    assert.equal(starWritten.match(/<tbody>.*<\/tbody>/)?.[0], starPage.match(/<tbody>.*<\/tbody>/)?.[0], '#634: the written file reads back with the same cells');

    // A head cell holding markup (here an unresolved footnote's loss mark) shows the mark as itself.
    const head = importJats(article(`<table-wrap id="t2"><table><thead><tr><th>A<xref ref-type="fn" rid="fn9">9</xref></th><th>B</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></table-wrap>`), { onDropped: () => {} });
    const headPage = page(head);
    const headCell = headPage.match(/<th>A9.*?<\/th>/)?.[0] ?? '';
    assert.ok(!/&#x3C;lost|<lost/.test(headCell) && /import-error/.test(headCell), `#634: the head cell shows the loss mark as itself, not as its source: ${headCell}`);
    console.log('PASS: jats-import (#634) — a column read as source keeps a plain cell\'s marks; a head row with markup takes the grid form');
  }
}
