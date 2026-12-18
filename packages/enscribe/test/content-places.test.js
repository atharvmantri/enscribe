// Where a node read from a tag's words stands (#524; notes/specs/recursive-content-spec.md, "Where a node stands").
// Every node read from a tag's words stands where its characters stand in the file: line, column and offset, as one
// reading of the whole file would give them, at any depth. Every input here is written for this test; each expected
// place is found in the input itself, so the test says only "where the characters are".

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import { VFile } from 'vfile';
import { buildEnscribePipeline } from '../src/interpreter/index.js';
import { languageParser, FLOW_TAGNAMES, INLINE_TAGNAMES } from '../src/interpreter/lib/content-model.js';
import remarkRecursiveContent from '../src/parser/recursive-content.js';
import { recoverUnclosed } from '../src/interpreter/plugins/recover-unclosed-tags.js';

const HERE = dirname(fileURLToPath(import.meta.url));

// ─── Places, as the file has them ────────────────────────────────────────────

/** The line and column one reading of the whole of `text` gives the character at `offset`. */
function pointAt(text, offset) {
  const before = text.slice(0, offset);
  const lastBreak = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r'));
  return { line: before.split(/\r\n|\r|\n/).length, column: offset - lastBreak, offset };
}
const fmt = (p) => `${p.line}:${p.column}/${p.offset}`;
/** Where the `nth` copy of `needle` stands in `text`, as `line:column/offset-line:column/offset`. */
function span(text, needle, nth = 0) {
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    at = text.indexOf(needle, at + 1);
    assert.ok(at !== -1, `the input holds ${JSON.stringify(needle)} ${nth + 1} time(s)`);
  }
  return `${fmt(pointAt(text, at))}-${fmt(pointAt(text, at + needle.length))}`;
}
/** Where a node says it stands. */
const where = (node) => (node?.position ? `${fmt(node.position.start)}-${fmt(node.position.end)}` : 'no place');

// ─── The tree, at every depth ────────────────────────────────────────────────

/** Every node of a read tree: children, a tag's content, a box's run, a Markdown table's cells. */
function* nodes(node) {
  if (!node || typeof node !== 'object') return;
  yield node;
  for (const child of node.children ?? []) yield* nodes(child);
  if (Array.isArray(node.content)) for (const item of node.content) yield* nodes(item);
  for (const child of node.minipageResolved ?? []) yield* nodes(child);
  const cells = node._parsedCells;
  if (cells) for (const row of [cells.headers ?? [], ...(cells.rows ?? [])]) for (const cell of row) for (const child of cell.inline ?? []) yield* nodes(child);
}
const find = (tree, test, nth = 0) => [...nodes(tree)].filter(test)[nth];
const tag = (name) => (n) => n.type === 'enscribeTag' && n.tagname === name;
const text = (value) => (n) => n.type === 'text' && n.value === value;

// ─── Two readings: the render's, and the render's first steps watched ───────

/** The render: the whole pipeline, the page written out too (the unknown-tag message is said there); its tree and messages. */
function render(source) {
  const proc = buildEnscribePipeline({});
  const file = new VFile({ value: source });
  const tree = proc.runSync(proc.parse(source), file);
  proc.stringify(tree, file);
  return { tree, messages: file.messages };
}

/**
 * The render's first steps, as interpreter/index.js runs them (0.5, the always-render recovery; 1, recursive
 * content, its inner parser without code by indentation), with each tree they parse watched: `seen` is given every
 * tag of it as it is read, before its words are read in turn, with a copy of those words. In a tree read from a
 * tag's words, the places are those words' own until the reading moves them; the tags given here are the same
 * objects the reading moves.
 */
function watchedReading(source, seen) {
  const disableCodeIndented = function () {
    (this.data().micromarkExtensions ??= []).push({ disable: { null: ['codeIndented'] } });
  };
  const outer = unified().use(remarkParse).use(languageParser());
  const inner = unified().use(remarkParse).use(languageParser()).use(disableCodeIndented);
  const watch = (tree) => {
    for (const n of nodes(tree)) {
      if ((n.type !== 'enscribeTag' && n.type !== 'enscribeTagError') || n.content == null || n.content === '') continue;
      if (typeof n.content !== 'string' && !Array.isArray(n.content)) continue;
      // The words as the parse left them: a string, or strings and the pieces the grammar built, each piece by where
      // it ends in the words (its place is the words' own until the reading moves it).
      const words = typeof n.content === 'string' ? n.content
        : n.content.map((item) => (typeof item === 'string' ? item : { endsAt: item.position?.end?.offset }));
      seen(n, words);
    }
  };
  const tree = outer.parse(source);
  recoverUnclosed(tree, outer);
  watch(tree);
  unified()
    .use(remarkRecursiveContent, {
      processor: inner, flowTagnames: FLOW_TAGNAMES, inlineTags: INLINE_TAGNAMES,
      recover: (parsed, proc) => { recoverUnclosed(parsed, proc); watch(parsed); },
    })
    .runSync(tree, new VFile({ value: source }));
  return tree;
}

/** The words' character at index `at` stands here, by the tag's record (the spec's rule, written again here). */
function placeOf(places, at) {
  let entry = places[0];
  for (const e of places) if (e.at <= at) entry = e;
  const d = at - entry.at;
  return { line: entry.line, column: entry.column + d, offset: entry.offset + d };
}

export async function run() {
  // ── #524's own case: a tag in a long form's words, and the message about it ──
  {
    const source = 'Line one.\n\nLine three.\n\n<note>\nSee <bogus-tag | x> here, file line 6.\n</note>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('bogus-tag'))), span(source, '<bogus-tag | x>'), 'the tag stands on line 6 of the file');
    assert.equal(where(find(read, text(' here, file line 6.'))), span(source, ' here, file line 6.'), 'and the words after it');
    const said = render(source).messages.find((m) => /bogus-tag/.test(String(m.reason)));
    assert.ok(said, 'the render says the tag is unknown');
    assert.equal(`${fmt(said.place.start)}-${fmt(said.place.end)}`, span(source, '<bogus-tag | x>'), 'the message names line 6, where the tag is');
    console.log('PASS: content-places — #524: a tag in a long form\'s words stands where the file has it, and the message names its line');
  }

  // ── Three levels deep, over lines ──
  {
    const source = 'Intro.\n\n<aside | First line\n  <b | bold\n    <i | deep *em* <code | four>>\n  > tail>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('b'))), span(source, '<b | bold\n    <i | deep *em* <code | four>>\n  >'), 'level 2');
    assert.equal(where(find(read, tag('i'))), span(source, '<i | deep *em* <code | four>>'), 'level 3');
    assert.equal(where(find(read, (n) => n.type === 'emphasis')), span(source, '*em*'), 'Markdown at level 4');
    assert.equal(where(find(read, text('em'))), span(source, 'em'), 'its words');
    assert.equal(where(find(read, tag('code'))), span(source, '<code | four>'), 'a code tag at level 4');
    assert.equal(where(find(read, text(' tail'))), span(source, ' tail'), 'the words after a nested tag, back at level 2');
    console.log('PASS: content-places — three levels deep, each level placed in its parent');
  }

  // ── A tag inside a quotation inside a list item ──
  {
    const source = '- item\n\n  > quoted <aside | a\n  > b <b | c>\n  > d>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('aside'))), span(source, '<aside | a\n  > b <b | c>\n  > d>'), 'the tag the quotation holds');
    assert.equal(where(find(read, tag('b'))), span(source, '<b | c>'), 'a tag on a later line, after the item\'s indent and the quotation\'s >');
    assert.equal(where(find(read, text('c'))), span(source, 'c'), 'its words');
    assert.equal(where(find(read, text('\nd'))), span(source, '\n  > d'), 'what follows it, from the line ending to the d');
    console.log('PASS: content-places — a tag in a quotation in a list item: the prefixes of later lines are not counted out');
  }

  // ── A long form with indented words, in the file and in a quotation ──
  {
    const source = 'Text.\n\n<aside>\n    Indented <b | words>\n  here, <i | too>.\n</aside>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('b'))), span(source, '<b | words>'), 'a tag on an indented line');
    assert.equal(where(find(read, tag('i'))), span(source, '<i | too>'), 'and on the next, indented less');
    const quoted = '> <aside>\n>   Quoted <b | words>\n> </aside>\n';
    assert.equal(where(find(watchedReading(quoted, () => {}), tag('b'))), span(quoted, '<b | words>'), 'a long form in a quotation');
    console.log('PASS: content-places — a long form\'s indented words');
  }

  // ── A tag in a line of text; a tag that holds paragraphs ──
  {
    const inLine = 'Text <aside | x <b | y> z> after.\n';
    assert.equal(where(find(watchedReading(inLine, () => {}), tag('b'))), span(inLine, '<b | y>'), 'in a line of text');
    const paragraphs = '<aside | One <b | first>.\n\nTwo <i | second>.>\n';
    const read = watchedReading(paragraphs, () => {});
    assert.equal(where(find(read, tag('b'))), span(paragraphs, '<b | first>'), 'the first paragraph');
    assert.equal(where(find(read, tag('i'))), span(paragraphs, '<i | second>'), 'the second paragraph');
    assert.equal(where(find(read, (n) => n.type === 'paragraph', 1)), span(paragraphs, 'Two <i | second>.'), 'the second paragraph itself');
    console.log('PASS: content-places — a tag in a line of text, and a tag that holds paragraphs');
  }

  // ── What the grammar builds: a ^{…} and an escape error, and the words between them ──
  {
    const source = 'So <aside | x^{2} and <b | y>, \\q <i | z>>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('sup'))), span(source, '^{2}'), 'the ^{…} the grammar built');
    assert.equal(where(find(read, text('2'))), span(source, '2'), 'its words');
    assert.equal(where(find(read, (n) => n.type === 'enscribeParseError')), span(source, '\\q'), 'the escape error');
    assert.equal(where(find(read, tag('b'))), span(source, '<b | y>'), 'a tag after the ^{…}');
    assert.equal(where(find(read, tag('i'))), span(source, '<i | z>'), 'a tag after the escape error');
    console.log('PASS: content-places — the pieces the grammar builds, and the words around them');
  }

  // ── An unclosed tag in a quotation: what it took, read again as flow ──
  {
    const source = '> <aside | x\n> <b | y>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('b'))), span(source, '<b | y>'), 'a tag on the quotation\'s second line');
    console.log('PASS: content-places — the recovery places what an unclosed tag took, on later lines too');
  }

  // ── Part of a tab: a list item takes two of its columns, and the rest is kept as spaces ──
  {
    const source = '- a\n\n\t<aside | b\n\t\tc <b | d>>\n';
    const read = watchedReading(source, () => {});
    assert.equal(where(find(read, tag('b'))), span(source, '<b | d>'), 'a tag after a tab the item took part of');
    console.log('PASS: content-places — the spaces left of a tab stand where the tab stands');
  }

  // ── A minipage's box and a <table md>'s rows: read in a run of their own, placed in the file ──
  {
    const box = 'Text.\n\n<minipage #mp:box |\nBox <b | bold> here.\n>\n';
    assert.equal(where(find(render(box).tree, tag('b'))), span(box, '<b | bold>'), 'a tag in a minipage\'s box');
    const table = 'Text.\n\n<table md>\n| a | b |\n|---|---|\n| `k` | y |\n</table>\n';
    assert.equal(where(find(render(table).tree, tag('inline-code'))), span(table, '`k`'), 'inline code in a <table md> cell');
    const uneven = 'Text.\n\n<table md>\n| a | b |\n|---|---|\n| x | y | z |\n</table>\n';
    const said = render(uneven).messages.find((m) => /cell/.test(String(m.reason)));
    assert.ok(said, 'the render says a row has more cells than the header');
    assert.equal(said.place?.start?.line, 6, `the message names the row's line: ${String(said)}`);
    console.log('PASS: content-places — a minipage\'s box and a <table md>\'s rows stand in the file, and a row\'s message names its line');
  }

  // ── The check on every stored document ──
  // Each tag's words, sliced from the file at the places its record gives, are exactly the words the parser kept: at
  // every depth, prose or not. A space may stand on a tab (the part of a tab a list item or quotation did not take).
  // Every place in the read tree is the file's own: its line and column are those of its offset.
  {
    const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
    const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
    assert.ok(files.length > 100, `the stored documents are found: ${files.length}`);
    const differ = [];
    let tags = 0, characters = 0, places = 0;
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const name = file.split('/').slice(-2).join('/');
      const watched = [];
      const tree = watchedReading(source, (node, words) => watched.push({ node, words }));
      for (const { node, words } of watched) {
        tags += 1;
        if (!Array.isArray(node.contentPlaces) || !node.contentPlaces.length) { differ.push(`${name}: <${node.tagname ?? node.type}> has no record of where its words stand`); continue; }
        const strings = typeof words === 'string' ? [[0, words]] : [];
        if (Array.isArray(words)) {
          let cursor = 0;
          for (const item of words) {
            if (typeof item === 'string') { strings.push([cursor, item]); cursor += item.length; }
            else if (typeof item.endsAt === 'number') cursor = item.endsAt;
            else { differ.push(`${name}: <${node.tagname}> holds a piece with no place`); break; }
          }
        }
        for (const [from, string] of strings) {
          for (let i = 0; i < string.length; i++) {
            characters += 1;
            const at = placeOf(node.contentPlaces, from + i);
            const there = source[at.offset];
            if (there !== string[i] && !(string[i] === ' ' && there === '\t')) {
              differ.push(`${name}: <${node.tagname ?? node.type}> word ${from + i} ${JSON.stringify(string[i])} stands on ${JSON.stringify(there)} at ${fmt(at)}`);
              break;
            }
          }
        }
      }
      for (const n of nodes(tree)) {
        for (const p of [n.position?.start, n.position?.end]) {
          if (!p) continue;
          places += 1;
          if (fmt(p) !== fmt(pointAt(source, p.offset))) differ.push(`${name}: a ${n.type} says ${fmt(p)}, where the file has ${fmt(pointAt(source, p.offset))}`);
        }
      }
    }
    assert.deepEqual(differ.slice(0, 12), [], `every tag's words stand in the file where its record says (${differ.length} differ)`);
    console.log(`PASS: content-places — ${files.length} stored documents: ${tags} tags' words (${characters} characters) stand where their records say; ${places} places are the file's own`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => { console.error(err); process.exit(1); });
}
