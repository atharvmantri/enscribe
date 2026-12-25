// A caption, a title and a name are content, read as any text is read, whichever of two spellings an author uses
// (notes/specs/recursive-content-spec.md, "Attributes that are content"; #515, #850, ruled 2026-12-18, reply 54).
//
// The cases are grouped by the commit of the branch that builds them (reply 54, section 5): `reading` (the one reading
// and the one shape), `plain` (a caption's plain words), `lift` (lift and lower), `jats` (JATS, both ways), `import`
// (the import through Pandoc), `export` (the export through Pandoc), `code` (a code block's caption). A group not built
// yet is in NOT_YET: each of its cases must still fail, and one that passes is a failure (the list is honest), so the
// gate holds at every commit while the red is kept. Each commit that builds a group takes it out of NOT_YET; the list
// only shrinks. The cases that need Pandoc are skipped and named where there is none.
import assert from 'node:assert';
import { dirname, join } from 'node:path';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { VFile } from 'vfile';
import { buildEnscribePipeline, liftToCanonicalMdast, extractDocumentTitle, plainWords } from '@enscribejs/enscribe';
import { VOCABULARY } from '@enscribejs/ehtml';
import { INTERCHANGE } from '@enscribejs/ehtml/interchange';
import { serializeCanonical } from '../src/serialize-canonical.js';
import { enscribeToJats } from '../src/jats-export/index.js';
import { run } from '../src/cli.js';
import { pandocVersion } from '../src/pandoc-import.js';

/** The groups not built yet (only shrinks). */
const NOT_YET = new Set([]);

const W = 'Cost in $\\alpha$ *units*';

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────

/** Render a source as the command does: `{ html, messages }`. */
function render(source, options = {}) {
  const file = new VFile({ path: '/x/probe.emd', value: source });
  const html = String(buildEnscribePipeline({ embedResources: false, ...options }).processSync(file));
  return { html: html.replace(/<script[\s\S]*?<\/script>/g, ''), messages: file.messages };
}
/** The JATS a source exports, or the reason it does not. */
function jats(source) {
  const proc = buildEnscribePipeline({ embedResources: false });
  try { return enscribeToJats(proc.runSync(proc.parse(new VFile({ path: '/x/probe.emd', value: source })))); } catch (e) { return `THREW: ${e?.message ?? e}`; }
}
/** What `lift` writes for a source. */
const lift = (source) => serializeCanonical(liftToCanonicalMdast(source), { target: 'canonical' });
/** Mathematics set, and emphasis kept, in a piece of HTML. */
const setsMaths = (html) => /class="katex"/.test(html);
const keepsEmphasis = (html) => /<(i|em)>units<\/(i|em)>/.test(html);
/** The first enscribeTag named `tag` in a tree. */
function find(node, tag) {
  if (node?.type === 'enscribeTag' && node.tagname === tag) return node;
  for (const key of ['children', 'content']) if (Array.isArray(node?.[key])) for (const c of node[key]) { const f = find(c, tag); if (f) return f; }
  return null;
}
/** The content of the first element named one of `names` in a piece of markup, its label and its paragraphs' tags left out. */
function inner(markup, names) {
  for (const name of names) {
    const m = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(markup);
    if (m) return m[1].replace(/<([a-z]+)-label>[\s\S]*?<\/\1-label>/g, '').replace(/<\/?p>/g, '').replace(/\s+/g, ' ').trim();
  }
  return null;
}
/** Import `name` of `files` to an .emd as an author does: `{ code, emd, said }`. */
function imported(files, name) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-caption-and-name-'));
  try {
    for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text); }
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write() { return true; } };
    const target = join(dir, 'imported.emd');
    // A JATS file has its own command (import-jats); every other format goes through Pandoc (import).
    const command = name.endsWith('.xml') ? 'import-jats' : 'import';
    const code = run([command, join(dir, name), '--emd', '-o', target], { stdout: out, stderr: said });
    return { code, emd: existsSync(target) ? readFileSync(target, 'utf8') : '', said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** Export an .emd to `to` (latex, quarto) as an author does: `{ code, text, said }`. */
function exported(source, to) {
  const dir = mkdtempSync(join(tmpdir(), 'enscribe-caption-and-name-'));
  try {
    writeFileSync(join(dir, 'a.emd'), source);
    const said = { text: '', write(s) { this.text += s; return true; } };
    const out = { text: '', write() { return true; } };
    const target = join(dir, to === 'latex' ? 'a.tex' : 'a.qmd');
    const code = run(['export', join(dir, 'a.emd'), '--to', to, '-o', target], { stdout: out, stderr: said });
    return { code, text: existsSync(target) ? readFileSync(target, 'utf8') : '', said: said.text.replace(/\s+/g, ' ') };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ── The law's documents, built from the vocabulary (no list of elements here) ─────────────────────

/** Every attribute the vocabulary declares content: `{ tag, attr, child, entry }`, each entry once (an alias is the same entry). */
function contentAttributes() {
  const seen = new Set();
  const out = [];
  for (const [tag, entry] of Object.entries(VOCABULARY)) {
    if (seen.has(entry)) continue;
    seen.add(entry);
    for (const [attr, def] of Object.entries(entry?.enscribe_attributes?.kwargs ?? {})) {
      if (def?.role === 'content') out.push({ tag, attr, child: def.lifts_to_child, entry });
    }
  }
  return out;
}
/** The child `child` holding `words`, shaped by its own content model: read from a box that holds it. */
function shapedChild(child, words) {
  const node = find(liftToCanonicalMdast(`<frame>\n<${child} | ${words}>\n</frame>\n`), child);
  assert.ok(node, `a <${child}> holding the words can be read`);
  return node;
}
/**
 * The element `tag` in one of its vocabulary examples, lifted (one top-level element named `tag`), with its own
 * caption, title and name taken away: `{ tree, node }`, or null where no example is one such element.
 */
function baseOf(tag, entry) {
  for (const example of entry.shorthand_examples ?? []) {
    let tree;
    try { tree = liftToCanonicalMdast(example.source); } catch { continue; }
    const top = (tree.children ?? []).filter((n) => !(n.type === 'text' && !n.value.trim()));
    // Its first element is the element (a <meta> example goes on with the document it heads, which stays as it is).
    if (!top.length || top[0].type !== 'enscribeTag' || top[0].tagname !== tag) continue;
    const node = top[0];
    const parts = new Set(Object.values(entry.enscribe_attributes?.kwargs ?? {}).filter((d) => d?.role === 'content').map((d) => d.lifts_to_child));
    for (const [k, d] of Object.entries(entry.enscribe_attributes?.kwargs ?? {})) if (d?.role === 'content') delete node.kwargs?.[k];
    if (Array.isArray(node.content)) node.content = node.content.filter((c) => !(c?.type === 'enscribeTag' && parts.has(c.tagname)));
    delete node.parts;
    return { tree, node };
  }
  return null;
}
const opaque = (node) => typeof node.content === 'string' || node.isOpaqueContent === true;
/** The two spellings of `words` for an attribute: `{ attribute, child }` sources (child null where the body is kept as written). */
function spellings({ tag, attr, child, entry }, words) {
  const base = baseOf(tag, entry);
  assert.ok(base, `the vocabulary has an example of <${tag}> to build its documents from`);
  const write = (tree) => serializeCanonical(tree, { target: 'canonical' });
  // The attribute is typed into the opener the writer wrote, as an author types it: a string set on a tree is an
  // importer's plain words, which the writer escapes.
  const text = write(base.tree);
  const opener = new RegExp(`^(<${tag}\\b[^\\n]*?)(\\s*\\/>|\\s*\\||>)`);
  assert.ok(opener.test(text), `the written <${tag}> opens its text: ${text.slice(0, 120)}`);
  const attribute = text.replace(opener, (m, head, end) => `${head} ${attr}="${words}"${end}`);
  if (opaque(base.node)) return { attribute, child: null };
  const c = structuredClone(base.tree);
  const cn = c.children.find((n) => n.type === 'enscribeTag');
  cn.content = [shapedChild(child, words), ...(Array.isArray(cn.content) ? cn.content : [])];
  return { attribute, child: write(c) };
}
/** A figure's caption (or title) from the same words, as the child: what an attribute on a body kept as written must give. */
const figureFrom = (child, words) => `<fig #fig:same src=same.png>\n<${child} | ${words}>\n</fig>\n`;
const CAPTION_ELEMENTS = { caption: ['figcaption', 'caption', 'p class="caption"'], title: ['figcaption class="title"', 'caption class="title"', 'p class="title"'] };
function captionHtml(html, child) {
  for (const open of CAPTION_ELEMENTS[child] ?? []) {
    const name = open.split(' ')[0];
    const m = new RegExp(`<${open}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`).exec(html);
    if (m) return m[1].replace(/<([a-z]+)-label>[\s\S]*?<\/\1-label>/g, '').replace(/<\/?p>/g, '').replace(/\s+/g, ' ').trim();
  }
  return null;
}

// ── The cases ─────────────────────────────────────────────────────────────────────────────────────

export function run_tests() {
  const version = pandocVersion();
  const failures = [];
  const passed = [];
  const pending = [];
  const skipped = [];
  const check = (step, name, body, { pandoc = false } = {}) => {
    if (pandoc && !version) { skipped.push(name); return; }
    let error = null;
    try { body(); } catch (e) { error = e; }
    if (NOT_YET.has(step)) {
      if (error) pending.push(`${step}: ${name}`);
      else failures.push(`${name}: passes before its step (${step}) is built; take ${step} out of NOT_YET`);
      return;
    }
    if (error) failures.push(`${name}: ${error?.message ?? error}`); else passed.push(name);
  };

  // ── Condition 2: the law, driven by the vocabulary ──
  const attrs = contentAttributes();
  check('reading', 'the vocabulary names the attributes that are content (a caption, a title, a name)', () => {
    const names = new Set(attrs.map((a) => a.attr));
    for (const a of ['caption', 'title', 'name']) assert.ok(names.has(a), `some element declares ${a}= content`);
  });
  for (const a of attrs) {
    const label = `<${a.tag} ${a.attr}=…>`;
    const forms = (() => { try { return spellings(a, W); } catch (e) { return { error: e }; } })();
    if (forms.error) { check('reading', `${label}: the documents of the law can be built`, () => { throw forms.error; }); continue; }
    if (forms.child) {
      check('reading', `${label} and <${a.child} | …> give the same page`, () => {
        const one = render(forms.attribute).html, two = render(forms.child).html;
        assert.strictEqual(one, two, `the attribute:\n${forms.attribute}\nthe child:\n${forms.child}`);
        assert.ok(setsMaths(one) && keepsEmphasis(one), `the words are read as text: ${one.slice(0, 400)}`);
      });
      check('reading', `${label} and <${a.child} | …> give the same JATS`, () => assert.strictEqual(jats(forms.attribute), jats(forms.child)));
      check('lift', `${label} and <${a.child} | …> lift alike`, () => assert.strictEqual(lift(forms.attribute), lift(forms.child)));
    } else {
      check('reading', `${label}, its body kept as written, gives a figure's ${a.child} from the same words`, () => {
        const one = captionHtml(render(forms.attribute).html, a.child), two = captionHtml(render(figureFrom(a.child, W)).html, a.child);
        assert.ok(one != null, `the ${a.child} shows: ${render(forms.attribute).html.slice(0, 400)}`);
        assert.strictEqual(one, two);
      });
      check('reading', `${label}, its body kept as written, exports a figure's ${a.child} from the same words`, () => {
        const mine = inner(jats(forms.attribute), [a.child === 'title' ? 'title' : 'caption']);
        const fig = inner(jats(figureFrom(a.child, W)), [a.child === 'title' ? 'title' : 'caption']);
        assert.ok(mine && /inline-formula/.test(mine), `the JATS holds the mathematics: ${mine}`);
        assert.strictEqual(mine, fig);
      });
      check('lift', `${label}, its body kept as written, lifts as an attribute that reads back the same`, () => {
        const written = lift(forms.attribute);
        assert.ok(new RegExp(`${a.attr}="[^"]*<\\$`).test(written), `the attribute holds the mathematics as written text: ${written}`);
        assert.strictEqual(render(written).html, render(forms.attribute).html, 'what lift writes renders the same');
      });
    }
  }

  // ── Condition 3: everything text holds, from an attribute (a table's caption, carried beside its rows) ──
  const library = '<data>\n<library |\n@article{smith2020, title={A study}, author={Smith, Jane}, year={2020}, journal={J}}\n>\n</data>\n';
  const tableWith = (caption) => `<table md #tab:t caption="${caption}">\n| A |\n|---|\n| 1 |\n</table>\n`;
  check('reading', 'a table\'s caption from an attribute holds mathematics, emphasis, code and a link', () => {
    const { html } = render(tableWith('Cost in $\\alpha$ *units*, `code` and <a https://example.org | a link>'));
    const cap = inner(html, ['caption']);
    assert.ok(setsMaths(cap) && keepsEmphasis(cap), cap);
    assert.match(cap, /<code>code<\/code>/);
    assert.match(cap, /<a href="https:\/\/example.org">a link<\/a>/);
  });
  check('reading', 'a reference in a table\'s caption from an attribute reaches its target', () => {
    const { html } = render(`${tableWith('See <xref @fig:b>.')}\n<fig #fig:b src=b.png | B.>\n`);
    assert.match(inner(html, ['caption']), /<a [^>]*href="#fig:b"[^>]*>[^<]*1/);
  });
  check('reading', 'a citation in a table\'s caption from an attribute reaches the list of references', () => {
    const { html } = render(`${tableWith('After <cite @smith2020>.')}\n<bibliography />\n\n${library}`);
    assert.doesNotMatch(inner(html, ['caption']), /\?\?cite/, 'the citation resolves');
    assert.match(html, /A study/, 'its work is in the list of references');
  });
  check('reading', 'a note in a table\'s caption from an attribute is numbered in document order', () => {
    const { html } = render(`Before.<note | one>\n\n${tableWith('Cost <note | two> here.')}\nAfter.<note | three>\n`);
    const order = [...html.matchAll(/id="noteref-(\d+)"/g)].map((m) => m[1]);
    assert.deepStrictEqual(order, ['1', '2', '3'], html);
    assert.match(inner(html, ['caption']), /id="noteref-2"/);
  });
  // A node read from an attribute stands where the file has it (recursive-content-spec.md, "Attributes that are
  // content", "Places"; reply 34): the run says it, and names its line and column.
  check('reading', 'a tag in error in a table\'s caption from an attribute shows its mark there, and the run says where', () => {
    const source = `Line one.\n\nLine three.\n\n${tableWith('a <bogus-tag | x> b')}`;
    const { html, messages } = render(source);
    assert.match(inner(html, ['caption']) ?? '', /bogus-tag/, 'the mark shows in the caption');
    const said = messages.find((m) => /bogus-tag/.test(String(m.reason ?? m.message)));
    assert.ok(said, `the run says it: ${messages.map((m) => m.reason).join(' | ')}`);
    const before = source.slice(0, source.indexOf('<bogus-tag')).split('\n');
    assert.deepStrictEqual([said.line, said.column], [before.length, before.at(-1).length + 1], 'at the line and column where the file has the tag');
  });

  // ── Condition 1: the document's own reading, its strictness included ──
  check('reading', 'in a sigil document a caption attribute reads as the same words do in its text', () => {
    const sigil = '<config strict-mode=sigil />\n\n';
    const dollars = render(`${sigil}Text $\\alpha$ here.\n\n${tableWith('Cost in $\\alpha$ units')}`).html;
    assert.ok(!setsMaths(dollars), 'in a sigil document `$…$` is no mathematics, in the text nor in the caption');
    const signs = render(`${sigil}${tableWith('Cost in <$\\alpha$> units')}`).html;
    assert.ok(setsMaths(inner(signs, ['caption'])), 'a sign sets it in the caption, as in the text');
  });

  // ── Condition 6: a table written in HTML takes its <caption> as its caption ──
  check('reading', 'a <caption> opening a table written in HTML is its caption, read as content', () => {
    const { html } = render('<table #tab:h>\n<caption | Cost in $\\alpha$ *units*>\n<tr><th>A</th></tr>\n<tr><td>1</td></tr>\n</table>\n');
    const cap = inner(html, ['caption']);
    assert.ok(cap && setsMaths(cap) && keepsEmphasis(cap), `the caption shows: ${html.slice(0, 500)}`);
  });

  // ── #859: a table's caption stands on its label's line, and stays with stored rows ──
  check('reading', 'a table\'s caption stands on its label\'s line, written with /> or a closing tag, its rows from a file or stored (#859)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'enscribe-caption-and-name-'));
    try {
      writeFileSync(join(dir, 'yields.csv'), 'crop,yield\nWheat,3.1\n');
      const source = ['<table #tab:a csv src=yields.csv caption="From a file, self-closing" />', '',
        '<table #tab:b csv src=yields.csv caption="From a file, closing tag"></table>', '',
        '<table #tab:c src="@h" caption="Stored, self-closing" />', '',
        '<table #tab:d src="@h" caption="Stored, closing tag"></table>', '',
        '<data>', '<dataset #h csv>', 'year,tonnes', '2024,135', '</dataset>', '</data>', ''].join('\n');
      const { html } = render(source, { assetsDir: dir });
      const captions = [...html.matchAll(/<caption>([\s\S]*?)<\/caption>/g)].map((m) => m[1].replace(/\s+/g, ' ').trim());
      assert.deepStrictEqual(captions, [
        '<table-label>Table 1.</table-label> From a file, self-closing',
        '<table-label>Table 2.</table-label> From a file, closing tag',
        '<table-label>Table 3.</table-label> Stored, self-closing',
        '<table-label>Table 4.</table-label> Stored, closing tag',
      ]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  // ── Condition 8: a statement's name ──
  check('reading', 'a theorem\'s name is content, in its head as <theorem-name>, with no data-name', () => {
    const { html } = render('<theorem #thm:b name="Bound on $x$" | Body.>\n');
    assert.match(html, /<theorem-label>Theorem 1 \(<theorem-name>Bound on <inline-math>/, html);
    assert.doesNotMatch(html, /data-name/);
    assert.strictEqual(render('<theorem #thm:b>\n<name | Bound on $x$>\nBody.\n</theorem>\n').html, html, 'the <name> child gives the same page');
  });
  check('reading', 'a proof\'s name is content, in its head as <proof-name>', () => {
    const { html } = render('<proof name="of *the* bound" | Body.>\n');
    assert.match(html, /<proof-label>Proof \(<proof-name>of <i>the<\/i> bound<\/proof-name>\)\.<\/proof-label>/, html);
  });
  check('reading', 'a <title> written in a theorem is flagged on the page and in the run, not hidden', () => {
    const { html, messages } = render('<theorem #thm:b>\n<title | Bound on x>\nBody.\n</theorem>\n');
    assert.doesNotMatch(html, /<title>/, 'no HTML <title> in the page');
    assert.match(html, /Bound on x/, 'its words are on the page');
    assert.ok(messages.some((m) => /title/i.test(String(m.reason)) && /name/i.test(String(m.reason))), messages.map((m) => m.reason).join(' | '));
  });
  check('reading', 'a document\'s title= is content', () => {
    const { html } = render('<meta type=article title="On the $L^2$ *norm*" />\n\nBody.\n');
    assert.ok(setsMaths(inner(html, ['h1']) ?? ''), html.slice(0, 300));
  });

  // ── Condition 7: a caption's plain words (#569) ──
  const alt = (html) => /alt="([^"]*)"/.exec(html)?.[1];
  check('plain', 'an image\'s description from its caption: a line break is a space', () => {
    assert.strictEqual(alt(render('<fig #fig:x src=x.png | A caption that runs\nacross two lines.>\n').html), 'A caption that runs across two lines.');
  });
  check('plain', 'an image\'s description from its caption: a reference gives the words it prints, a note none', () => {
    const { html } = render('<fig #fig:a src=a.png | Beside <xref @fig:b> here.<note | n>>\n\n<fig #fig:b src=b.png | B.>\n');
    const printed = /<a [^>]*href="#fig:b"[^>]*>([^<]*)<\/a>/.exec(html)?.[1];
    assert.ok(printed, html);
    assert.strictEqual(alt(html), `Beside ${printed} here.`);
  });
  check('plain', 'an image\'s description from its caption: mathematics is its TeX, in either spelling of the caption', () => {
    assert.strictEqual(alt(render('<fig src=a.png | Cost in $\\alpha$ *units*>\n').html), 'Cost in \\alpha units');
    assert.strictEqual(alt(render('<fig src=a.png caption="Cost in $\\alpha$ *units*" />\n').html), 'Cost in \\alpha units');
    assert.strictEqual(alt(render('<fig src=a.png>\n<caption | Cost in $\\alpha$ *units*>\n</fig>\n').html), 'Cost in \\alpha units');
  });
  // The tab's title is read through the lift path (extractDocumentTitle), which reads attributes from the commit for lift.
  check('lift', 'the browser\'s tab is the document title\'s plain words', () => {
    for (const indent of ['\t', '    ']) {
      assert.strictEqual(extractDocumentTitle(`<meta type=website>\n${indent}<title>Field Notes on Rivers</title>\n</meta>\n`), 'Field Notes on Rivers');
    }
    assert.strictEqual(extractDocumentTitle('<meta type=article title="On the $L^2$ *norm*" />\n'), 'On the L^2 norm');
  });

  // ── Condition 4 and lift: what is written back reads back ──
  const page = (source) => (inner(render(source).html, ['caption']) ?? '').replace(/<[^>]+>/g, '');
  // What the page shows: the words, set in the page's typography (its quotation marks curly), as the same words are in text.
  const ESCAPES = [
    ['"Costs $5 a cup"', 'Costs $5 a cup'],
    ['"From \\$5 to \\$6"', 'From $5 to $6'],
    ['"The \\"best\\" cup"', 'The “best” cup'],
    ['\'The "best" cup\'', 'The “best” cup'],
    ['"Smith\'s cup"', 'Smith’s cup'],
    ['\'Smith\\\'s cup\'', 'Smith’s cup'],
    ['"a > b"', 'a > b'],
    ['"a | b"', 'a | b'],
  ];
  for (const [typed, shows] of ESCAPES) {
    const source = `<table md caption=${typed}>\n| A |\n|---|\n| 1 |\n</table>\n`;
    check('reading', `caption=${typed} shows ${shows}`, () => assert.strictEqual(page(source), shows));
    check('reading', `caption=${typed} is written back so that it shows the same`, () => assert.strictEqual(page(lift(source)), shows, lift(source)));
  }
  check('reading', 'TeX\'s \\\\ in a caption attribute is written \\\\\\\\', () => {
    const { html } = render('<table md caption="Rows $a \\\\\\\\ b$">\n| A |\n|---|\n| 1 |\n</table>\n');
    assert.ok(setsMaths(inner(html, ['caption'])), html.slice(0, 300));
  });
  check('lift', 'an imported caption of plain words holding $5, $6 and an asterisk is written escaped, and reads back as the same words', () => {
    const tree = liftToCanonicalMdast('<table md #tab:i>\n| A |\n|---|\n| 1 |\n</table>\n');
    const table = find(tree, 'table');
    const words = 'From $5 to $6, *starred*';
    table.parts = [{ type: 'enscribeTag', tagname: 'caption', kwargs: {}, booleans: {}, positional: [], content: [{ type: 'paragraph', children: [{ type: 'text', value: words }] }] }];
    const written = serializeCanonical(tree, { target: 'canonical' });
    assert.strictEqual(page(written), words, written);
  });
  check('lift', 'lift writes a figure\'s caption attribute as the child, its markup read', () => {
    assert.match(lift(`<fig #fig:a src=a.png caption="${W}" />\n`), /<caption \| Cost in <\$\\alpha\$> <i \| units>>/);
  });
  check('lift', 'lift writes a theorem\'s name as the <name> child, its markup read', () => {
    assert.match(lift('<theorem #thm:b name="Bound on $x$" | Body.>\n'), /<name \| Bound on <\$x\$>>/);
  });

  // ── JATS, both ways ──
  check('reading', 'JATS: a table\'s caption and a theorem\'s name are exported as content', () => {
    const out = jats(`${tableWith('Cost in $\\alpha$ *units*')}\n<theorem #thm:b name="Bound on $x$" | Body.>\n`);
    assert.match(inner(out, ['caption']) ?? '', /inline-formula/, out);
    assert.match(/<statement[\s\S]*?<title>([\s\S]*?)<\/title>/.exec(out)?.[1] ?? '', /inline-formula/, out);
    assert.doesNotMatch(out, /string-name/);
  });
  check('jats', 'JATS import: a table\'s caption and a statement\'s title keep their mathematics', () => {
    const xml = (body) => `<?xml version="1.0"?>\n<article xmlns:mml="http://www.w3.org/1998/Math/MathML"><front><article-meta><title-group><article-title>T</article-title></title-group></article-meta></front><body>${body}</body></article>\n`;
    const { emd } = imported({ 'a.xml': xml('<table-wrap id="t1"><caption><p>Cost in <inline-formula><tex-math>\\alpha</tex-math></inline-formula> <italic>units</italic></p></caption><table><tr><td>1</td></tr></table></table-wrap><statement content-type="theorem" id="thm1"><title>Bound on <inline-formula><tex-math>x</tex-math></inline-formula></title><p>Body.</p></statement>') }, 'a.xml');
    assert.match(emd, /caption="Cost in <\$\\alpha\$> <i \| units>"/, emd);
    assert.match(emd, /<name \| Bound on <\$x\$>>/, emd);
  });

  // ── The import through Pandoc: the 19 rows go ──
  const qmd = (...lines) => ['---', 'title: "Probe"', '---', '', ...lines, ''].join('\n');
  check('import', 'the rows that said a caption or a name keeps only its words are gone', () => {
    const gone = ['table-caption-markup', ...['theorem', 'lemma', 'corollary', 'proposition', 'definition', 'example', 'remark', 'proof'].map((k) => `latex-${k}-title`),
      ...['thm', 'lem', 'cor', 'prp', 'def', 'exm', 'rem', 'remark', 'prf', 'proof'].map((k) => `quarto-${k}-title`)];
    assert.strictEqual(gone.length, 19);
    const left = gone.filter((id) => Object.values(INTERCHANGE).some((t) => (t.import ?? []).some((r) => r.id === id)));
    assert.deepStrictEqual(left, []);
  });
  check('import', 'Quarto: a table\'s tbl-cap and a theorem\'s name keep their mathematics, and nothing is said', () => {
    const { code, emd, said } = imported({ 'a.qmd': qmd('| A |', '|---|', '| 1 |', '', ': Cost in $\\alpha$ *units* {#tbl-cost}', '', '::: {#thm-bound name="Bound on $x$"}', 'Body.', ':::') }, 'a.qmd');
    assert.strictEqual(code, 0, said);
    assert.match(emd, /caption="Cost in <\$\\alpha\$> <i \| units>"/, emd);
    assert.match(emd, /<name \| Bound on <\$x\$>>|name="Bound on <\$x\$>"/, emd);
    assert.doesNotMatch(said, /keeps only its words|markup in a table's caption is not kept/, said);
  }, { pandoc: true });
  check('import', 'LaTeX: a table\'s \\caption and a theorem\'s [name] keep their mathematics', () => {
    const tex = ['\\documentclass{article}', '\\usepackage{amsthm}', '\\newtheorem{theorem}{Theorem}', '\\begin{document}',
      '\\begin{table}', '\\caption{Cost in $\\alpha$ \\emph{units}}', '\\begin{tabular}{l}', '1 \\\\', '\\end{tabular}', '\\end{table}',
      '\\begin{theorem}[Bound on $x$]', 'Body.', '\\end{theorem}', '\\end{document}', ''].join('\n');
    const { code, emd, said } = imported({ 'a.tex': tex }, 'a.tex');
    assert.strictEqual(code, 0, said);
    assert.match(emd, /caption="Cost in <\$\\alpha\$> <i \| units>"/, emd);
    assert.match(emd, /<name \| Bound on <\$x\$>>/, emd);
    assert.doesNotMatch(said, /keeps only its words|markup in a table's caption is not kept/, said);
  }, { pandoc: true });

  // ── The export through Pandoc ──
  // The export reads the lift tree: once it reads attributes as content, the LaTeX export writes content.
  check('lift', 'LaTeX: a table\'s caption and a theorem\'s name are written as LaTeX, their mathematics set', () => {
    const { code, text, said } = exported(`<meta type=article title="T" />\n\n${tableWith('Cost in $\\alpha$ units')}\n<theorem #thm:b name="Bound on $x$" | Body.>\n`, 'latex');
    assert.strictEqual(code, 0, said);
    assert.match(text, /\\caption\{Cost in \\\(\\alpha\\\) units\}/, text);
    assert.match(text, /\\begin\{theorem\}\[Bound on \\\(x\\\)\]/, text);
  }, { pandoc: true });
  // The export reads the lift tree: a table's caption, read as content, is written as Quarto's Markdown.
  check('lift', 'Quarto: a table\'s caption is written as Markdown, its mathematics set', () => {
    const { code, text, said } = exported(`<meta type=article title="T" />\n\n${tableWith('Cost in $\\alpha$ units')}\n`, 'quarto');
    assert.strictEqual(code, 0, said);
    assert.match(text, /: Cost in \$\\alpha\$ units/, text);
  }, { pandoc: true });
  // A theorem's name is the block's first heading, which Quarto prints as its title, for every name (ruled 2026-12-18,
  // reply 55; interchange.md, "The Quarto table"), and the import reads it back as the name.
  check('export', 'Quarto: a theorem\'s name is the block\'s first heading, its mathematics written, and it reads back', () => {
    const { code, text, said } = exported(`<meta type=article title="T" />\n\n<theorem #thm:b name="Bound on $x$" | Body.>\n`, 'quarto');
    assert.strictEqual(code, 0, said);
    assert.match(text, /::: \{#thm-b\}\s*## Bound on \$x\$\s/, text);
    assert.doesNotMatch(text, /name=/, text);
    const back = imported({ 'a.qmd': text }, 'a.qmd');
    assert.strictEqual(back.code, 0, back.said);
    assert.match(back.emd, /<theorem #thm:b>\s*<name \| Bound on <\$x\$>>/, back.emd);
  }, { pandoc: true });

  // ── Condition 10: a code block's caption ──
  check('code', 'a caption or a title written on a code block is not shown, and the run says so', () => {
    for (const attr of ['caption', 'title']) {
      const { html, messages } = render(`<code-block python ${attr}="The main loop" | print(1)>\n`);
      assert.doesNotMatch(html, /The main loop/);
      assert.ok(messages.some((m) => /code block/i.test(String(m.reason)) && new RegExp(attr).test(String(m.reason))), `${attr}: ${messages.map((m) => m.reason).join(' | ')}`);
    }
  });

  // ── A caption of one paragraph on its label's line, for every exhibit (ruled 2026-12-18, reply 55) ──
  // The caption's words follow the label in the caption element, with no <p> of their own.
  const onTheLine = (html, label) => new RegExp(`<(figcaption|caption)>(<[a-z-]+-label>${label.replace('.', '\\.')}</[a-z-]+-label>)?\\s*Words here\\.\\s*</(figcaption|caption)>`).test(html);
  // A table's holds since #859: it guards the rule.
  const ONE_LINE = [
    ['a figure', '<fig #fig:a src=a.png caption="Words here." />\n', 'Figure 1.'],
    ['a table', '<table csv #tab:a caption="Words here." |\na,b\n1,2\n>\n', 'Table 1.', 'reading'],
    ['a drawing', '<svg #fig:s viewBox="0 0 10 10" caption="Words here.">\n<circle cx="5" cy="5" r="4"></circle>\n</svg>\n', 'Figure 1.'],
    ['a diagram', '<diagram mermaid #fig:d caption="Words here." |\ngraph LR\n  A --- B\n>\n', 'Figure 1.'],
    ['a minipage', '<minipage #mp:a caption="Words here." |\nInside the box.\n>\n', 'Minipage 1.'],
  ];
  for (const [what, source, label, group = 'line'] of ONE_LINE) {
    check(group, `${what}'s caption of one paragraph stands on its label's line`, () => {
      const { html } = render(source);
      assert.ok(onTheLine(html, label), (/<(figcaption|caption)>[\s\S]*?<\/(figcaption|caption)>/.exec(html) ?? [html.slice(0, 400)])[0]);
    });
  }
  check('line', 'an unnumbered figure\'s caption of one paragraph is its words alone', () => {
    const { html } = render('<fig src=a.png caption="Words here." />\n');
    assert.match(html, /<figcaption>\s*Words here\.\s*<\/figcaption>/, html);
  });
  // It holds already: it guards the rule's other half.
  check('reading', 'a caption of two paragraphs keeps them', () => {
    const { html } = render('<fig #fig:a src=a.png |\n<caption |\nFirst paragraph.\n\nSecond paragraph.\n>\n>\n');
    assert.match(html, /<figure-label>Figure 1\.<\/figure-label>\s*<p>First paragraph\.<\/p>\s*<p>Second paragraph\.<\/p>/, html);
  });

  // ── What the bounded review of the hand-over found ──
  const captionOf = (html) => /<caption>([\s\S]*?)<\/caption>/.exec(html)?.[1]?.replace(/\s+/g, ' ').trim() ?? null;
  const reasons = (messages) => messages.map((m) => String(m.reason)).join(' | ');
  check('review', 'a note in a caption carried beside a table is listed with its section\'s notes, as a figure\'s is', () => {
    const { html } = render('# One\n\n<table csv #tab:a caption="Data<note placement=foot | the table note>" |\na,b\n1,2\n>\n\n# Two\n\nText.\n');
    const one = html.slice(html.indexOf('id="sec:one"'), html.indexOf('id="sec:two"'));
    assert.match(one, /<note-list[\s\S]*the table note/, one);
  });
  check('review', 'notes in a title and a caption written as attributes are numbered in the order written, as children are', () => {
    const { html } = render('<fig #fig:a src="x.png" title="Top<note | t>" caption="Bottom<note | c>" />\n');
    assert.match(html, /Top<sup[^>]*><a href="#note-1">1</, html);
  });
  check('review', 'a <title> in a statement\'s one-paragraph body is flagged, as in its long form', () => {
    const { html, messages } = render('<theorem #thm:a | <title | Foo> Body text.>\n');
    assert.ok(messages.some((m) => /<title> written inside is not its name/.test(String(m.reason))), reasons(messages));
    assert.doesNotMatch(html, /<title>Foo<\/title>/, html);
  });
  check('review', 'a statement named twice: the second name is not dropped in silence', () => {
    const { html, messages } = render('<lemma #lem:c name="From attribute">\n<name | From child>\n\nBody.\n</lemma>\n');
    assert.match(html, /From child/, html);
    assert.ok(messages.some((m) => /twice/.test(String(m.reason))), reasons(messages));
  });
  check('review', 'a data table\'s caption stays on its label\'s line beside the flag of a <caption> written inside (#859)', () => {
    const { html } = render('<table csv #tab:f caption="Given caption" |\n<caption | inside>\na,b\n1,2\n>\n');
    assert.match(html, /<\/table-label>\s*Given caption\s*<tag-error>/, html);
  });
  check('review', 'lift writes back an HTML table\'s caption of two paragraphs, where the reading takes it', () => {
    const written = lift('<table #tab:h>\n<caption>\nFirst para.\n\nSecond para.\n</caption>\n<tr><th>a</th><th>b</th></tr>\n<tr><td>1</td><td>2</td></tr>\n</table>\n');
    assert.doesNotMatch(written, /\?\?serializer/, written);
    assert.match(render(written).html, /<p>First para\.<\/p>\s*<p>Second para\.<\/p>/, written);
  });
  check('review', 'an HTML table with caption= and a <caption> opening its body: one caption, the other flagged, and lift keeps the page', () => {
    const source = '<table #tab:h caption="From the attribute">\n<caption | From the child>\n<tr><td>1</td></tr>\n</table>\n';
    const before = render(source);
    assert.ok(before.messages.some((m) => /the <caption> in its body is not shown: caption= already gives its caption/.test(String(m.reason))), reasons(before.messages));
    const written = lift(source);
    assert.equal((written.match(/caption=/g) ?? []).length, 1, written);
    assert.equal(captionOf(render(written).html), captionOf(before.html), written);
  });
  check('review', 'a caption\'s plain words: two paragraphs are two runs of words, a space between them', () => {
    const para = (value) => ({ type: 'paragraph', children: [{ type: 'text', value }] });
    assert.equal(plainWords([para('First para.'), para('Second para.')]), 'First para. Second para.');
  });

  for (const name of skipped) console.log(`  SKIPPED (no Pandoc): ${name}`);
  for (const f of failures) console.error(`  FAILED: ${f}`);
  console.log(`caption-and-name: ${passed.length} cases hold, ${pending.length} not built yet and still red (${[...NOT_YET].join(', ') || 'none'})${skipped.length ? `, ${skipped.length} skipped with no Pandoc` : ''}`);
  for (const p of pending) console.log(`  NOT YET: ${p}`);
  assert.strictEqual(failures.length, 0, `caption-and-name: ${failures.length} case(s) failed`);
}
