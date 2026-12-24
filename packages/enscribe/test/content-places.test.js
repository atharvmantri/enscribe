// Where a node read from a tag's words stands (#524; notes/specs/recursive-content-spec.md, "Where a node stands").
// Every node read from a tag's words stands where its characters stand in the file: line, column and offset, as one
// reading of the whole file would give them, at any depth. Every input here is written for this test; each expected
// place is found in the input itself, so the test says only "where the characters are".

import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { VFile } from 'vfile';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../src/interpreter/index.js';
import { readSource, buildReadingPipeline, innerReader } from '../src/interpreter/index.js';
import { getContentHandler } from '../src/core/dsl-registry.js';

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

/** Every node of a read tree: children, a tag's content, what it carries beside a body kept as written (`parts`), a
 *  box's run, a Markdown table's cells. */
function* nodes(node) {
  if (!node || typeof node !== 'object') return;
  yield node;
  for (const child of node.children ?? []) yield* nodes(child);
  if (Array.isArray(node.content)) for (const item of node.content) yield* nodes(item);
  if (Array.isArray(node.parts)) for (const item of node.parts) yield* nodes(item);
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

/** The words as the parse left them: a string, or strings and the pieces the grammar built, each piece by where it
 *  ends in the words (its place is the words' own until the reading moves it). */
const wordsOf = (n) => (typeof n.content === 'string' ? n.content
  : n.content.map((item) => (typeof item === 'string' ? item : { endsAt: item.position?.end?.offset })));
const holdsWords = (n) => (n.type === 'enscribeTag' || n.type === 'enscribeTagError') && n.content != null && n.content !== ''
  && (typeof n.content === 'string' || Array.isArray(n.content));

/** The page's reading of a source, and no more: the engine's reading stage (pipeline.md, "the reading"). */
const watchedReading = (source) => readSource(source).tree;

/**
 * Each level of reading, by its parse: the document by the reading's parser, each tag's prose words by the inner reader
 * (each string of a mixed array alone, as recursive content reads it), down to the last. `seen` is given every tag of
 * each level with its words as the parse left them, the text the level was read from, and where in that text the
 * character at each index of the words stands, by the tag's record. A piece the grammar built inside a tag's words is
 * given too: its record counts in that tag's words.
 */
function levels(source, seen) {
  const outer = buildReadingPipeline();
  const inner = innerReader();
  (function level(text, parser) {
    const tree = parser.parse(text);
    (function walk(node) {
      // Each setting's value, by its own record (recursive-content-spec.md, "valuePlaces").
      if (node.type === 'enscribeTag' && node.kwargs) {
        for (const [name, value] of Object.entries(node.kwargs)) {
          if (typeof value === 'string' && value !== '') seen({ ...node, tagname: `${node.tagname} ${name}=` }, value, text, node.valuePlaces?.[name] && ((i) => placeOf(node.valuePlaces[name], i)), 'value');
        }
      }
      if (holdsWords(node)) {
        const record = node.contentPlaces;
        seen(node, wordsOf(node), text, record && ((i) => placeOf(record, i)));
        if (Array.isArray(node.content)) {
          for (const piece of node.content) {
            if (!holdsWords(piece)) continue;
            const own = piece.contentPlaces;
            seen(piece, wordsOf(piece), text, record && own && ((i) => placeOf(record, placeOf(own, i).offset)));
          }
        }
        if (node.type === 'enscribeTag' && getContentHandler(node.tagname) === 'default') {
          for (const words of typeof node.content === 'string' ? [node.content] : node.content.filter((item) => typeof item === 'string')) level(words, inner);
        }
      }
      for (const child of node.children ?? []) walk(child);
    })(tree);
  })(source, outer);
}

/** Where `place(i)` says each string of `words` stands in `text`: the characters that differ, at most one per string. */
function wordsAgainst(text, words, place) {
  const strings = typeof words === 'string' ? [[0, words]] : [];
  if (Array.isArray(words)) {
    let cursor = 0;
    for (const item of words) {
      if (typeof item === 'string') { strings.push([cursor, item]); cursor += item.length; }
      else if (typeof item.endsAt === 'number') cursor = item.endsAt;
      else return ['a piece with no place'];
    }
  }
  const differ = [];
  let characters = 0;
  for (const [from, string] of strings) {
    for (let i = 0; i < string.length; i++) {
      characters += 1;
      const at = place(from + i);
      const there = text[at.offset];
      if (there !== string[i] && !(string[i] === ' ' && there === '\t')) {
        differ.push(`word ${from + i} ${JSON.stringify(string[i])} stands on ${JSON.stringify(there)} at ${fmt(at)}`);
        break;
      }
    }
  }
  return Object.assign(differ, { characters });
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
    const read = watchedReading(source);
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
    const read = watchedReading(source);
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
    const read = watchedReading(source);
    assert.equal(where(find(read, tag('aside'))), span(source, '<aside | a\n  > b <b | c>\n  > d>'), 'the tag the quotation holds');
    assert.equal(where(find(read, tag('b'))), span(source, '<b | c>'), 'a tag on a later line, after the item\'s indent and the quotation\'s >');
    assert.equal(where(find(read, text('c'))), span(source, 'c'), 'its words');
    assert.equal(where(find(read, text('\nd'))), span(source, '\n  > d'), 'what follows it, from the line ending to the d');
    console.log('PASS: content-places — a tag in a quotation in a list item: the prefixes of later lines are not counted out');
  }

  // ── A long form with indented words, in the file and in a quotation ──
  {
    const source = 'Text.\n\n<aside>\n    Indented <b | words>\n  here, <i | too>.\n</aside>\n';
    const read = watchedReading(source);
    assert.equal(where(find(read, tag('b'))), span(source, '<b | words>'), 'a tag on an indented line');
    assert.equal(where(find(read, tag('i'))), span(source, '<i | too>'), 'and on the next, indented less');
    const quoted = '> <aside>\n>   Quoted <b | words>\n> </aside>\n';
    assert.equal(where(find(watchedReading(quoted), tag('b'))), span(quoted, '<b | words>'), 'a long form in a quotation');
    console.log('PASS: content-places — a long form\'s indented words');
  }

  // ── A tag in a line of text; a tag that holds paragraphs ──
  {
    const inLine = 'Text <aside | x <b | y> z> after.\n';
    assert.equal(where(find(watchedReading(inLine), tag('b'))), span(inLine, '<b | y>'), 'in a line of text');
    const paragraphs = '<aside | One <b | first>.\n\nTwo <i | second>.>\n';
    const read = watchedReading(paragraphs);
    assert.equal(where(find(read, tag('b'))), span(paragraphs, '<b | first>'), 'the first paragraph');
    assert.equal(where(find(read, tag('i'))), span(paragraphs, '<i | second>'), 'the second paragraph');
    assert.equal(where(find(read, (n) => n.type === 'paragraph', 1)), span(paragraphs, 'Two <i | second>.'), 'the second paragraph itself');
    console.log('PASS: content-places — a tag in a line of text, and a tag that holds paragraphs');
  }

  // ── A ^{…} the prose reading makes in pipe content, an escape error the grammar builds, and the words between ──
  {
    const source = 'So <aside | x^{2} and <b | y>, \\q <i | z>>\n';
    const read = watchedReading(source);
    assert.equal(where(find(read, tag('sup'))), span(source, '^{2}'), 'the ^{…}, read with the words around it (#799)');
    assert.equal(where(find(read, text('2'))), span(source, '2'), 'its words');
    assert.equal(where(find(read, (n) => n.type === 'enscribeParseError')), span(source, '\\q'), 'the escape error');
    assert.equal(where(find(read, tag('b'))), span(source, '<b | y>'), 'a tag after the ^{…}');
    assert.equal(where(find(read, tag('i'))), span(source, '<i | z>'), 'a tag after the escape error');
    console.log('PASS: content-places — the pieces the grammar builds, and the words around them');
  }

  // ── An unclosed tag in a quotation: what it took, read again as flow ──
  {
    const source = '> <aside | x\n> <b | y>\n';
    const read = watchedReading(source);
    assert.equal(where(find(read, tag('b'))), span(source, '<b | y>'), 'a tag on the quotation\'s second line');
    console.log('PASS: content-places — the recovery places what an unclosed tag took, on later lines too');
  }

  // ── Part of a tab: a list item takes two of its columns, and the rest is kept as spaces ──
  {
    const source = '- a\n\n\t<aside | b\n\t\tc <b | d>>\n';
    const read = watchedReading(source);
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

  // ── A tree read again (review of hand-over 1, 1a): a website's page body is a copy of nodes already read and gated
  // (website-structuring.js), and the whole pipeline runs on it once more. Its tags' words are read already: nothing in
  // it is moved again, and nothing breaks. ──
  {
    for (const [source, name, needle] of [
      ['Intro.\n\n<aside | E = mc^{2}. <b | x>>\n', 'b', '<b | x>'],
      ['Some <i | ^{a} ^{b} <b | y>> words.\n', 'b', '<b | y>'],
      ['> <aside | one\n> <b | two>>\n', 'b', '<b | two>'],
    ]) {
      const body = liftToCanonicalMdast(source, { recover: true });
      const proc = buildEnscribePipeline({});
      let again;
      assert.doesNotThrow(() => { again = proc.runSync(structuredClone(body), new VFile({ value: source })); }, `the pipeline runs on a read body: ${JSON.stringify(source)}`);
      assert.equal(where(find(again, tag(name))), span(source, needle), `read again, it has not moved: ${JSON.stringify(source)}`);
    }
    console.log('PASS: content-places — a tree read once is read again as it stands: nothing moves twice');
  }

  // ── A line that holds only what is left of a tab (review, 1b) ──
  {
    const quoted = '> <aside |\n> one\n>\t\n> two <b | x>>\n';
    assert.equal(where(find(watchedReading(quoted), tag('b'))), span(quoted, '<b | x>'), 'after a quoted line that holds only part of a tab');
    const listed = '- <aside |\n  a\n\t\n  b <b | x>>\n';
    assert.equal(where(find(watchedReading(listed), tag('b'))), span(listed, '<b | x>'), 'after a list item\'s line that holds only part of a tab');
    console.log('PASS: content-places — a line that holds only part of a tab keeps its place in the record');
  }

  // ── The opener the recovery reads ahead of an unclosed tag's content stands where the opener does (review, 1e) ──
  {
    const source = 'One.\n\n<b | x\n===\n';
    const heading = find(watchedReading(source), (n) => n.type === 'heading');
    assert.ok(heading, 'the unclosed tag\'s line and the rule under it read as a heading');
    assert.equal(where(heading), span(source, '<b | x\n==='), 'the heading begins where the opener does');
    console.log('PASS: content-places — what the recovery reads ahead of the content stands where the opener does');
  }

  // ── What is read from a data table's cell has no place in the file (review, 1c): the cell reader does not say where a
  // cell stands. ──
  {
    const source = 'Text.\n\n<table csv +parse-text |\nh\na *b* c\n>\n';
    const { tree } = render(source);
    const table = find(tree, tag('table'));
    const read = (table?._parsedCells?.rows ?? []).flat().flatMap((cell) => cell.inline ?? []);
    assert.ok(read.length, 'the cell is read');
    assert.deepEqual(read.flatMap((n) => [...nodes(n)]).filter((n) => n.position || n.contentPlaces).map((n) => n.type), [], 'nothing read from it has a place');
    console.log('PASS: content-places — what is read from a data table\'s cell has no place');
  }

  // ── A record holds only its own words' lines (review, 1g): a tag's record, moved into its parent's frame, takes the
  // parent's entries that fall inside its own words, and none after them. A code tag keeps its record once read. ──
  {
    const lines = Array.from({ length: 200 }, (_, i) => `Line ${i}.`).join('\n');
    const source = `<aside>\n<code | x>\n${lines}\n</aside>\n`;
    const code = find(watchedReading(source), tag('code'));
    assert.equal(code?.contentPlaces?.length, 1, `one entry for one line of words, not ${code?.contentPlaces?.length}`);
    console.log('PASS: content-places — a record holds its own words\' lines only');
  }

  // ── What is read from a setting that is content stands where the file has it (reply 34; recursive-content-spec.md,
  // "valuePlaces"): a caption's mathematics, emphasis and reference; after escaped quotes; in a quotation over two
  // lines; in a table's cell, where the table's `\|` is taken off; and a message about it names its line. ──
  {
    const at = (source, piece) => { const tree = watchedReading(source); return (test) => where(find(tree, test)) === span(source, piece); };
    {
      const source = '<fig src=a.png caption="Cost in $\\alpha$ *units*, see <xref @tab:b>" />\n';
      const is = at(source, '<xref @tab:b>');
      assert.ok(is(tag('xref')), `the reference in a caption stands where the file has it`);
      assert.ok(at(source, '$\\alpha$')((n) => n.type === 'inlineMath'), 'and its mathematics');
      assert.ok(at(source, '*units*')((n) => n.type === 'emphasis'), 'and its emphasis');
    }
    {
      const source = '<fig src=a.png caption="The \\"best\\" <b | cup>" />\n';
      assert.ok(at(source, '<b | cup>')(tag('b')), 'a tag after escaped quotes stands where the file has it');
    }
    {
      // An end just before an escaped quote stands after its last character, not after the backslash (review, 1).
      const source = '<fig src=a.png caption="He wrote \\"<b | yes>\\" twice" />\n';
      assert.ok(at(source, '<b | yes>')(tag('b')), 'a tag that ends just before an escaped quote ends where its > is');
      const emphasis = '<fig src=a.png caption="Say \\"*no*\\"" />\n';
      assert.ok(at(emphasis, '*no*')((n) => n.type === 'emphasis'), 'so does emphasis');
    }
    {
      const source = '> <aside #a\n> title="See <xref @x>" | words>\n';
      assert.ok(at(source, '<xref @x>')(tag('xref')), 'in a title on the second line of a quotation');
    }
    {
      const source = '| h |\n|---|\n| <fig src=a.png caption="a \\| <b \\| c>" /> |\n';
      assert.ok(at(source, '<b \\| c>')(tag('b')), 'in a caption in a table\'s cell');
    }
    {
      const source = '<fig #fig:a src=a.png caption="Cost, see <xref @tab:nope>." />\n\nText.\n';
      const { messages } = render(source);
      const message = messages.find((m) => /tab:nope/.test(String(m.reason)));
      assert.equal(message?.place && where({ position: message.place }), span(source, '<xref @tab:nope>'), 'the message about it names its line and column');
    }
    console.log('PASS: content-places — what is read from a setting that is content stands where the file has it, and a message about it names its line');
  }

  // ── The check on every stored document ──
  // Each tag's words, sliced at the places its record gives, are exactly the words the parser kept, at every depth:
  // each level as its parse leaves it, in the text it was read from, before the reading moves it and reads its words (it
  // takes a prose tag's record off with them). A space may stand on a tab (the part of a tab a list item or quotation
  // did not take). After the reading, in the file: every tag at every depth begins and ends where its signs stand, a
  // tag whose words are not read keeps a record that slices them from the file, and every place is the file's own
  // (its line and column are those of its offset).
  {
    const under = (dir) => readdirSync(dir, { recursive: true }).map(String).filter((n) => n.endsWith('.emd')).map((n) => join(dir, n));
    const files = ['../../../docs-source', 'fixtures', '../../cli/test/fixtures'].flatMap((dir) => under(join(HERE, dir)));
    assert.ok(files.length > 100, `the stored documents are found: ${files.length}`);
    const differ = [];
    let tags = 0, values = 0, characters = 0, kept = 0, bounded = 0, places = 0, fromSettings = 0;
    const OPENS = { shortcut: /^[\^_]\{/ };
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      const name = file.split('/').slice(-2).join('/');
      levels(source, (node, words, text, place, what) => {
        if (what === 'value') values += 1; else tags += 1;
        if (!place) { differ.push(`${name}: <${node.tagname ?? node.type}> has no record of where its ${what === 'value' ? 'value' : 'words'} stand${what === 'value' ? 's' : ''}`); return; }
        const found = wordsAgainst(text, words, place);
        characters += found.characters;
        for (const d of found) differ.push(`${name}: <${node.tagname ?? node.type}> ${d}`);
      });
      const tree = watchedReading(source);
      // What was read from a setting that is content: the child of its name has no place of its own (it is the
      // setting's, not written as a tag), and each node read into it stands where the file has it.
      for (const n of nodes(tree)) {
        if (n.type !== 'enscribeTag' || n.position || !Array.isArray(n.content)) continue;
        for (const read of n.content.flatMap((c) => [...nodes(c)])) {
          fromSettings += 1;
          if (!read.position) differ.push(`${name}: a ${read.type} read from <${n.tagname}> has no place`);
        }
      }
      for (const n of nodes(tree)) {
        for (const p of [n.position?.start, n.position?.end]) {
          if (!p) continue;
          places += 1;
          if (fmt(p) !== fmt(pointAt(source, p.offset))) differ.push(`${name}: a ${n.type} says ${fmt(p)}, where the file has ${fmt(pointAt(source, p.offset))}`);
        }
        if (n.type !== 'enscribeTag' || !n.position) continue;
        bounded += 1;
        // An item marker's place takes the spaces after it, as a list's marker does.
        const own = source.slice(n.position.start.offset, n.position.end.offset).trimEnd();
        if (!(OPENS[n.form] ?? /^</).test(own) || !/[>}]$/.test(own)) differ.push(`${name}: <${n.tagname}> at ${fmt(n.position.start)} does not stand on its signs: ${JSON.stringify(own.slice(0, 30))}`);
        if (typeof n.content === 'string' && n.contentPlaces) {
          kept += 1;
          for (const d of wordsAgainst(source, n.content, (i) => placeOf(n.contentPlaces, i))) differ.push(`${name}: <${n.tagname}>, read: ${d}`);
        }
      }
    }
    assert.deepEqual(differ.slice(0, 12), [], `every tag's words stand where its record says (${differ.length} differ)`);
    assert.ok(values > 0 && fromSettings > 0, `settings are read (${values} values, ${fromSettings} nodes from settings)`);
    console.log(`PASS: content-places — ${files.length} stored documents: ${tags} tags' words and ${values} settings' values (${characters} characters) stand where their records say, as each is read; ${bounded} tags stand on their signs in the file, ${kept} keep a record that slices their words from it; ${fromSettings} nodes read from settings that are content each have a place; ${places} places are the file's own`);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  run().catch((err) => { console.error(err); process.exit(1); });
}
