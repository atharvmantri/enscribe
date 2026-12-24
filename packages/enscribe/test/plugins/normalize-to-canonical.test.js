import assert from 'node:assert/strict';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkEnscribe from '../../src/parser/index.js';
import remarkMath from 'remark-math';
// GFM as the parser registers it (remark-gfm's two parts, an address read once: idioms.md).
import { remarkGfmReadOnce as remarkGfm, enscribeParser } from '../../src/parser/index.js';
import { enscribeNormalizeToCanonical, gfmTableToParsedCellsTag } from '../../src/interpreter/plugins/normalize-to-canonical.js';
import { buildEnscribePipeline, liftToCanonicalMdast } from '../../src/interpreter/index.js';
// Alias kept locally so the existing test bodies (which use the prior
// function name) need fewer edits. The exported `enscribeNormalizeMarkdown`
// is itself a backward-compat alias for `enscribeNormalizeToCanonical`.
const enscribeNormalizeMarkdown = enscribeNormalizeToCanonical;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/**
 * Parse authored enscribe shorthand and return the first content node,
 * AFTER running the normalize-to-canonical gate. This is the post-gate
 * canonical shape — what every downstream stage sees.
 */
function parseAuthoredShorthand(source) {
  const tree = unified().use(remarkParse).use(remarkEnscribe).parse(source);
  // Run the gate so authored sigil tagnames get rewritten to canonical
  // (e.g. authored <$ x $> → tagname 'inline-math' after the gate).
  enscribeNormalizeMarkdown()(tree);
  function findTag(nodes) {
    for (const n of nodes) {
      if (n.type === 'enscribeTag') return n;
      if (n.children) { const r = findTag(n.children); if (r) return r; }
    }
    return null;
  }
  return findTag(tree.children);
}

/**
 * Parse bare markdown math using remark-math, run the normalization pass,
 * and return the normalized node.
 */
function parseAndNormalize(source) {
  const tree = unified().use(remarkParse).use(remarkMath).parse(source);
  enscribeNormalizeMarkdown()(tree);
  function findTag(nodes) {
    for (const n of nodes) {
      if (n.type === 'enscribeTag') return n;
      if (n.children) { const r = findTag(n.children); if (r) return r; }
    }
    return null;
  }
  return findTag(tree.children);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

export function run() {

  // ── #448: an alias/shorthand rewrite must NOT starve a later terminal lift ──
  // `<figure>` is an authoring alias for `<fig>`; the gate rewrites the tagname,
  // and the node must then be RE-DISPATCHED so the frameable caption lift still
  // fires. Before the fix, the alias consumed the node's one normalization slot
  // and `<figure caption=…>` rendered a bare caption while `<fig caption=…>`
  // wrapped it in <p> — same figure, different HTML (and different archival eHTML).
  {
    const proc = buildEnscribePipeline({ documentFontsCss: 'skip', katexCss: 'skip', hoverPreviewMode: 'skip', dslMode: 'skip' });
    const html = (src) => String(proc.processSync(`<title | T>\n\n${src}\n`));
    const fig = html('<fig src=x.png caption="Hello world" />');
    const figure = html('<figure src=x.png caption="Hello world" />');
    assert.equal(figure, fig, '#448: <figure caption> renders byte-identically to <fig caption>');
    // A caption of one paragraph stands on its label's line, its words with no <p> of their own (reply 55).
    assert.ok(/<figcaption>(?:<figure-label>[^<]*<\/figure-label>)?\s*Hello world<\/figcaption>/.test(fig),
      '#448: the caption is read as the caption, on its label\'s line');

    // Archival eHTML shape: the two lifted trees must be structurally identical
    // (position metadata aside). serializeCanonical is a pure function of the
    // tree, so identical trees ⇒ identical archival source.
    // Places are left out: a node's `position`, its parts' (`constructs`) and its words' (`contentPlaces`), which say
    // where the two spellings stand, not what they are.
    const stripPos = (n) => JSON.stringify(n, (k, v) => (['position', 'constructs', 'contentPlaces', 'valuePlaces'].includes(k) ? undefined : v));
    const firstFig = (tree) => {
      let found = null;
      (function walk(nodes) {
        for (const n of nodes ?? []) {
          if (found) return;
          if (n?.type === 'enscribeTag' && n.tagname === 'fig') { found = n; return; }
          if (Array.isArray(n?.content)) walk(n.content);
          if (Array.isArray(n?.children)) walk(n.children);
        }
      })(tree.children ?? []);
      return found;
    };
    const figTree = firstFig(liftToCanonicalMdast('<fig src=x.png caption="X" />\n'));
    const figureTree = firstFig(liftToCanonicalMdast('<figure src=x.png caption="X" />\n'));
    assert.ok(figTree && figureTree, '#448: both forms lift to a <fig> node');
    assert.equal(stripPos(figureTree), stripPos(figTree),
      '#448: <figure caption> and <fig caption> lift to the same archival tree (caption as child, not kwarg)');
    console.log('PASS: normalize-to-canonical: #448 alias rewrite re-dispatches to the frameable caption lift');
  }

  // ── Core normalization ────────────────────────────────────────────────────

  // --- bare $...$ normalizes to canonical $ node ---
  {
    const tree = unified().use(remarkParse).use(remarkMath).parse('Text $x^2$ text.');
    enscribeNormalizeMarkdown()(tree);
    // Find the normalized node inside root > paragraph > children
    const para = tree.children[0];
    const mathNode = para.children.find((n) => n.type === 'enscribeTag');
    assert.ok(mathNode, 'math node found after normalization');
    assert.equal(mathNode.tagname, 'inline-math', 'tagname is canonical inline-math');
    assert.equal(mathNode.content, 'x^2', 'content is LaTeX value');
    assert.equal(mathNode.isOpaqueContent, true, 'isOpaqueContent true');
    assert.equal(mathNode.contentHandler, 'math', 'contentHandler is math');
    console.log('PASS: normalize-to-canonical: bare $...$ normalizes to canonical inline-math node');
  }

  // --- bare $$...$$ normalizes to canonical $$ node ---
  {
    const tree = unified().use(remarkParse).use(remarkMath).parse('\n$$\nx = \\frac{-b}{2a}\n$$\n');
    enscribeNormalizeMarkdown()(tree);
    const mathNode = tree.children.find((n) => n.type === 'enscribeTag');
    assert.ok(mathNode, '$$ math node found after normalization');
    assert.equal(mathNode.tagname, 'display-math', 'tagname is canonical display-math');
    assert.equal(mathNode.isOpaqueContent, true, 'isOpaqueContent true');
    assert.equal(mathNode.contentHandler, 'math-display', 'contentHandler is math-display');
    console.log('PASS: normalize-to-canonical: bare $$...$$ normalizes to canonical display-math node');
  }

  // --- all required fields present on normalized $ node ---
  {
    const node = parseAndNormalize('$a + b$');
    assert.ok(node, 'node found');
    assert.equal(node.type, 'enscribeTag', 'type');
    assert.equal(node.form, 'short', 'form');
    assert.equal(node.tagname, 'inline-math', 'tagname is canonical inline-math');
    assert.deepEqual(node.positional, [], 'positional');
    assert.deepEqual(node.booleans, {}, 'booleans');
    assert.deepEqual(node.kwargs, {}, 'kwargs');
    assert.equal(node.id, null, 'id');
    assert.deepEqual(node.classes, [], 'classes');
    assert.deepEqual(node.atRefs, [], 'atRefs');
    assert.equal(node.content, 'a + b', 'content');
    assert.equal(node.isOpaqueContent, true, 'isOpaqueContent');
    assert.equal(node.selfClosing, false, 'selfClosing');
    assert.equal(node.contentHandler, 'math', 'contentHandler');
    console.log('PASS: normalize-to-canonical: all required fields present on normalized inline-math node');
  }

  // --- all required fields present on normalized $$ node ---
  {
    const node = parseAndNormalize('\n$$\n\\alpha + \\beta\n$$\n');
    assert.ok(node, 'node found');
    assert.equal(node.type, 'enscribeTag', 'type');
    assert.equal(node.form, 'short', 'form');
    assert.equal(node.tagname, 'display-math', 'tagname is canonical display-math');
    assert.deepEqual(node.positional, [], 'positional');
    assert.deepEqual(node.booleans, {}, 'booleans');
    assert.deepEqual(node.kwargs, {}, 'kwargs');
    assert.equal(node.id, null, 'id');
    assert.deepEqual(node.classes, [], 'classes');
    assert.deepEqual(node.atRefs, [], 'atRefs');
    assert.equal(node.isOpaqueContent, true, 'isOpaqueContent');
    assert.equal(node.selfClosing, false, 'selfClosing');
    assert.equal(node.contentHandler, 'math-display', 'contentHandler');
    console.log('PASS: normalize-to-canonical: all required fields present on normalized display-math node');
  }

  // ── Field-for-field identity with authored shorthand ─────────────────────
  //
  // This is the normalization principle: a bare $x^2$ through remark-math
  // + normalization pass must produce a node indistinguishable from an
  // authored <$ x^2 $> through @enscribejs/enscribe/parser. The exact same fields at
  // the exact same values — downstream cannot tell the difference.

  // --- normalized $ node matches authored <$ ... $> field-for-field ---
  {
    const authored = parseAuthoredShorthand('<$ x^2 $>');
    const normalized = parseAndNormalize('$x^2$');

    assert.ok(authored, 'authored node found');
    assert.ok(normalized, 'normalized node found');

    // Fields that must match exactly.
    assert.equal(normalized.type,            authored.type,            'type matches');
    assert.equal(normalized.form,            authored.form,            'form matches');
    assert.equal(normalized.tagname,         authored.tagname,         'tagname matches');
    assert.equal(normalized.isOpaqueContent, authored.isOpaqueContent, 'isOpaqueContent matches');
    assert.equal(normalized.selfClosing,     authored.selfClosing,     'selfClosing matches');
    assert.equal(normalized.contentHandler,  authored.contentHandler,  'contentHandler matches');
    assert.equal(normalized.id,              authored.id,              'id matches');
    assert.deepEqual(normalized.positional,  authored.positional,      'positional matches');
    assert.deepEqual(normalized.booleans,    authored.booleans,        'booleans matches');
    assert.deepEqual(normalized.kwargs,      authored.kwargs,          'kwargs matches');
    assert.deepEqual(normalized.classes,     authored.classes,         'classes matches');
    assert.deepEqual(normalized.atRefs,      authored.atRefs,          'atRefs matches');

    // Content: authored has leading/trailing space inside sigil tags trimmed
    // by the parser. Bare $x^2$ via remark-math has no surrounding space.
    // Both values must be valid LaTeX (no outer whitespace difference in meaning).
    assert.equal(normalized.content.trim(), authored.content.trim(), 'content (trimmed) matches');

    console.log('PASS: normalize-markdown: normalized $ node matches authored <$ ... $> field-for-field');
  }

  // --- normalized $$ node matches authored <$$ ... $$> field-for-field ---
  {
    const authored = parseAuthoredShorthand('<$$ \\alpha + \\beta $$>');
    const normalized = parseAndNormalize('\n$$\n\\alpha + \\beta\n$$\n');

    assert.ok(authored, 'authored node found');
    assert.ok(normalized, 'normalized node found');

    assert.equal(normalized.type,            authored.type,            'type matches');
    assert.equal(normalized.form,            authored.form,            'form matches');
    assert.equal(normalized.tagname,         authored.tagname,         'tagname matches');
    assert.equal(normalized.isOpaqueContent, authored.isOpaqueContent, 'isOpaqueContent matches');
    assert.equal(normalized.selfClosing,     authored.selfClosing,     'selfClosing matches');
    assert.equal(normalized.contentHandler,  authored.contentHandler,  'contentHandler matches');
    assert.equal(normalized.id,              authored.id,              'id matches');
    assert.deepEqual(normalized.positional,  authored.positional,      'positional matches');
    assert.deepEqual(normalized.booleans,    authored.booleans,        'booleans matches');
    assert.deepEqual(normalized.kwargs,      authored.kwargs,          'kwargs matches');
    assert.deepEqual(normalized.classes,     authored.classes,         'classes matches');
    assert.deepEqual(normalized.atRefs,      authored.atRefs,          'atRefs matches');
    assert.equal(normalized.content.trim(),  authored.content.trim(),  'content (trimmed) matches');

    console.log('PASS: normalize-markdown: normalized $$ node matches authored <$$ ... $$> field-for-field');
  }

  // ── No-op on already-canonical nodes ─────────────────────────────────────

  // --- authored sigil node IS rewritten to canonical by group A ---
  {
    // Post-consolidation: authored <$ x $> reaches the gate with
    // tagname '$' (the sigil token) and group A rewrites it to the
    // canonical 'inline-math' so the gate's output is uniform across
    // authored and bare-markdown paths.
    const tree = unified().use(remarkParse).use(remarkEnscribe).parse('<$ x $>');
    enscribeNormalizeMarkdown()(tree);
    function findTag(nodes) {
      for (const n of nodes) {
        if (n.type === 'enscribeTag') return n;
        if (n.children) { const r = findTag(n.children); if (r) return r; }
      }
      return null;
    }
    const after = findTag(tree.children);
    assert.ok(after, 'authored sigil node found post-gate');
    assert.equal(after.type, 'enscribeTag', 'still enscribeTag');
    assert.equal(after.tagname, 'inline-math', 'tagname rewritten to canonical inline-math by group A');
    console.log('PASS: normalize-to-canonical: authored sigil tagname rewritten to canonical by group A');
  }

  // ── math.meta discarded ───────────────────────────────────────────────────

  // --- math.meta field is silently discarded ---
  {
    // remark-math sets math.meta from info string of fenced code blocks:
    // ```math\ntex\n``` → { type: 'math', meta: 'math', value: 'tex' }
    // The canonical enscribeTag has no analog for meta; it is discarded.
    const mathNode = { type: 'math', meta: 'some-meta', value: 'E = mc^2' };
    const tree = { type: 'root', children: [mathNode] };
    enscribeNormalizeMarkdown()(tree);
    const result = tree.children[0];
    assert.equal(result.type, 'enscribeTag', 'normalized to enscribeTag');
    assert.equal(result.tagname, 'display-math', 'tagname is canonical display-math');
    assert.equal(result.content, 'E = mc^2', 'content is the value');
    assert.equal(result.meta, undefined, 'meta not present on normalized node');
    console.log('PASS: normalize-to-canonical: math.meta is silently discarded');
  }

  // ── Tree is unchanged when no math present ────────────────────────────────

  // --- no math nodes: tree is unchanged ---
  {
    const tree = unified().use(remarkParse).use(remarkMath).parse('Just plain text.');
    const jsonBefore = JSON.stringify(tree);
    enscribeNormalizeMarkdown()(tree);
    const jsonAfter = JSON.stringify(tree);
    assert.equal(jsonBefore, jsonAfter, 'tree unchanged when no math present');
    console.log('PASS: normalize-markdown: no math nodes — tree unchanged');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // GFM table normalization (Option A, NORM-tables slice)
  // ══════════════════════════════════════════════════════════════════════════

  // Helper: parse source with remark-gfm and find the top-level `table` node. The chain has
  // remarkEnscribe, as every chain in the product has: its from-markdown extension keeps the
  // table's source rows on the node (#478), and the gate refuses a table without them.
  function parseGfmTable(source) {
    const tree = unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm).parse(source);
    return tree.children.find(n => n.type === 'table') ?? null;
  }

  // Helper: parse source with remark-gfm, run the normalization pass,
  // and return the normalized enscribeTag node.
  function parseGfmAndNormalize(source) {
    const tree = unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm).parse(source);
    // Pass a fake VFile so file.message() is observable.
    const file = { messages: [], message(msg) { this.messages.push(msg); } };
    enscribeNormalizeMarkdown()(tree, file);
    return {
      node: tree.children.find(n => n.type === 'enscribeTag') ?? null,
      file,
    };
  }

  // ── gfmTableToParsedCellsTag: carry-tag unit tests (#280) ─────────────────
  //
  // The GFM table is normalized to a canonical <table md> that CARRIES its parsed cells
  // as `_parsedCells` (no serialize-to-pipe-string + re-parse) and its source rows as
  // `content` (#478). Plain cells stay `{ text }` (byte-identical to the old path);
  // markup-bearing cells carry `{ inline }`.

  // --- simple plain-text table → carrier tag with {text} cells, its rows as content ---
  {
    const tableNode = parseGfmTable('| A | B |\n| - | - |\n| 1 | 2 |');
    assert.ok(tableNode, 'table node found');
    const tag = gfmTableToParsedCellsTag(tableNode, null);
    assert.equal(tag.type, 'enscribeTag', 'returns an enscribeTag');
    assert.equal(tag.tagname, 'table', 'tagname is table');
    assert.deepEqual(tag.positional, ['md'], "positional is ['md']");
    assert.equal(tag.content, '\n| A | B |\n| - | - |\n| 1 | 2 |\n',
      'content is the source rows, as <table md>…</table> holds them (what lift writes back)');
    assert.ok(tag._parsedCells, '_parsedCells stamped');
    assert.deepEqual(tag._parsedCells.headers, [{ text: 'A' }, { text: 'B' }], 'the header row is a row of cells');
    assert.deepEqual(tag._parsedCells.rows, [[{ text: '1' }, { text: '2' }]],
      'plain body cells carried as { text } (byte-identical guarantee)');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: plain table → {text} cells');
  }

  // --- literal pipe in a cell (authored \|) → unescaped text, no pipe-string round-trip ---
  {
    // remark-gfm parses `\|` in a cell → a text node with value `|`. The carry model stores
    // that text directly (the old path round-tripped it through `\|` escape/unescape to the
    // same string), so the cell text is the bare `|`.
    const tableNode = parseGfmTable('| A\\|B | C |\n| - | - |\n| D | E |');
    assert.ok(tableNode, 'table node found');
    const tag = gfmTableToParsedCellsTag(tableNode, null);
    assert.deepEqual(tag._parsedCells.headers, [{ text: 'A|B' }, { text: 'C' }], 'literal pipe in header is unescaped text');
    assert.deepEqual(tag._parsedCells.rows, [[{ text: 'D' }, { text: 'E' }]], 'body cells plain');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: literal pipe is unescaped text');
  }

  // --- body-cell markup → { inline } carried (NOT flattened), no warning ---
  {
    const tableNode = parseGfmTable('| Normal | Plain |\n| - | - |\n| **Bold** | `code` |');
    assert.ok(tableNode, 'table node found');
    const messages = [];
    const fakeFile = { message(msg) { messages.push(msg); } };
    const tag = gfmTableToParsedCellsTag(tableNode, fakeFile);
    const [boldCell, codeCell] = tag._parsedCells.rows[0];
    assert.ok(boldCell.inline, 'bold body cell carries { inline } (markup preserved)');
    assert.ok(!('text' in boldCell), 'markup cell is not a { text } cell');
    assert.ok(Array.isArray(boldCell.inline) && boldCell.inline.length > 0, 'inline mdast is non-empty');
    assert.ok(codeCell.inline, 'inline-code body cell carries { inline }');
    assert.equal(messages.length, 0, 'NO warning — body-cell markup is preserved, not lost');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: body markup carried as {inline}, no warning');
  }

  // --- header-cell markup → { inline } carried like a body cell's, no warning (#478) ---
  {
    const tableNode = parseGfmTable('| **Bold** | Normal |\n| - | - |\n| 1 | 2 |');
    assert.ok(tableNode, 'table node found');
    const messages = [];
    const fakeFile = { message(msg) { messages.push(msg); } };
    const tag = gfmTableToParsedCellsTag(tableNode, fakeFile);
    const [boldCell, plainCell] = tag._parsedCells.headers;
    assert.ok(Array.isArray(boldCell.inline) && boldCell.inline.length > 0, 'a header cell with markup carries { inline }');
    assert.ok(!('text' in boldCell), 'a marked-up header cell is not a { text } cell');
    assert.deepEqual(plainCell, { text: 'Normal' }, 'a plain header cell stays { text }');
    assert.equal(messages.length, 0, 'NO warning — header markup is kept, as body markup is');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: header markup carried as {inline}, no warning');
  }

  // --- single-column table → carrier with single-cell rows ---
  {
    const tableNode = parseGfmTable('| Single |\n| - |\n| Row1 |\n| Row2 |');
    assert.ok(tableNode, 'table node found');
    const tag = gfmTableToParsedCellsTag(tableNode, null);
    assert.deepEqual(tag._parsedCells.headers, [{ text: 'Single' }], 'single header');
    assert.deepEqual(tag._parsedCells.rows, [[{ text: 'Row1' }], [{ text: 'Row2' }]], 'two single-cell rows');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: single-column table');
  }

  // --- header-only table (no body rows) → headers carried, empty rows ---
  {
    // GFM requires a delimiter row, but the table can have zero body rows.
    const tableNode = parseGfmTable('| H1 | H2 |\n| - | - |');
    assert.ok(tableNode, 'table node found');
    const tag = gfmTableToParsedCellsTag(tableNode, null);
    assert.deepEqual(tag._parsedCells.headers, [{ text: 'H1' }, { text: 'H2' }], 'headers carried');
    assert.deepEqual(tag._parsedCells.rows, [], 'no body rows');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: header-only table');
  }

  // --- a table that reaches the gate without its source rows is refused (#478) ---
  {
    // A chain that reads pipe tables (remark-gfm) without remarkEnscribe keeps no rows. Such a
    // node has nothing for the serializer to write, so the gate throws instead of carrying ''.
    const tree = unified().use(remarkParse).use(remarkGfm).parse('| A | B |\n| - | - |\n| 1 | 2 |');
    const tableNode = tree.children.find(n => n.type === 'table');
    assert.equal(tableNode.source, undefined, 'no source rows without the Enscribe extension');
    assert.throws(() => gfmTableToParsedCellsTag(tableNode, null), /without its source rows/,
      'the gate refuses a pipe table that has no source rows');
    console.log('PASS: normalize-markdown: gfmTableToParsedCellsTag: a table without source rows is refused');
  }

  // --- the source rows are the table's own text, whatever holds the table ---
  {
    const rows = '| A | B |\n| - | - |\n| *c* | d |';
    const inBlockquote = unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm)
      .parse(rows.split('\n').map((r) => `> ${r}`).join('\n'));
    const inList = unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm)
      .parse(`- ${rows.split('\n').join('\n  ')}`);
    const find = (n) => (n.type === 'table' ? n : (n.children ?? []).map(find).find(Boolean));
    assert.equal(find(inBlockquote).source, rows, 'block quote prefixes are not part of the rows');
    assert.equal(find(inList).source, rows, 'list indentation is not part of the rows');
    console.log('PASS: normalize-markdown: a pipe table keeps its own source rows inside a block quote and a list item');
  }

  // ── Normalization pass: table entry ──────────────────────────────────────

  // --- bare pipe table normalizes to enscribeTag ---
  {
    const { node } = parseGfmAndNormalize('| X | Y |\n| - | - |\n| a | b |');
    assert.ok(node, 'enscribeTag found after normalization');
    assert.equal(node.tagname, 'table', 'tagname is table');
    console.log('PASS: normalize-markdown: bare pipe table normalizes to enscribeTag');
  }

  // --- all required fields present on normalized table node ---
  {
    const { node } = parseGfmAndNormalize('| X | Y |\n| - | - |\n| a | b |');
    assert.ok(node, 'node found');
    assert.equal(node.type, 'enscribeTag', 'type');
    assert.equal(node.form, 'short', 'form');
    assert.equal(node.tagname, 'table', 'tagname');
    assert.deepEqual(node.positional, ['md'], 'positional');
    assert.deepEqual(node.booleans, {}, 'booleans');
    assert.deepEqual(node.kwargs, {}, 'kwargs');
    assert.equal(node.id, null, 'id');
    assert.deepEqual(node.classes, [], 'classes');
    assert.deepEqual(node.atRefs, [], 'atRefs');
    assert.equal(node.isOpaqueContent, true, 'isOpaqueContent');
    assert.equal(node.selfClosing, false, 'selfClosing');
    assert.equal(node.contentHandler, 'table', 'contentHandler');
    assert.ok(typeof node.content === 'string', 'content is a string');
    // #280: the node carries its cells in `_parsedCells` (what the handler renders).
    // #478: and its source rows as `content` (what the serializer writes back).
    assert.equal(node.content, '\n| X | Y |\n| - | - |\n| a | b |\n', 'content is the source rows');
    assert.ok(node._parsedCells, '_parsedCells carried');
    assert.deepEqual(node._parsedCells.headers, [{ text: 'X' }, { text: 'Y' }], 'headers carried');
    assert.deepEqual(node._parsedCells.rows, [[{ text: 'a' }, { text: 'b' }]], 'body cells carried as {text}');
    console.log('PASS: normalize-markdown: all required fields on normalized table node');
  }

  // --- identity with the authored <table md>…</table> (#478) ---
  //
  // The normalization principle (idioms.md): after the gate the bare idiom and its tagged
  // form are the identical node. For a pipe table that is the node's whole payload — its
  // rows (`content`) and its cells (`_parsedCells`) — and every attribute.
  //
  // `form` is NOT compared: it records how the node was spelled ('long' for the tag written
  // out, 'short' for the node the gate builds from a bare table), as it does for every idiom.
  // The corpus-wide version of this check, with eHTML, JATS and lift output, is
  // packages/cli/test/table-identity.test.js.
  {
    const rows = '| X | Y |\n| - | - |\n| *a* | b |';
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const throughGate = (source) => {
      const tree = parser().parse(source);
      // The gate reads a tagged table's rows with the parser it is handed.
      enscribeNormalizeMarkdown({ processor: parser() })(tree, { message() {} });
      return tree.children.find((n) => n.type === 'enscribeTag') ?? null;
    };
    const stripPositions = (v) => (Array.isArray(v) ? v.map(stripPositions)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'position').map(([k, x]) => [k, stripPositions(x)]))
        : v);

    const authored = throughGate(`<table md>\n${rows}\n</table>`);
    const normalized = throughGate(rows);
    assert.ok(authored, 'authored table node found');
    assert.ok(normalized, 'normalized node found');

    assert.equal(normalized.type,            authored.type,            'type matches');
    assert.equal(normalized.tagname,         authored.tagname,         'tagname matches');
    assert.equal(normalized.isOpaqueContent, authored.isOpaqueContent, 'isOpaqueContent matches');
    assert.equal(normalized.selfClosing,     authored.selfClosing,     'selfClosing matches');
    assert.equal(normalized.contentHandler,  authored.contentHandler,  'contentHandler matches');
    assert.equal(normalized.id,              authored.id,              'id matches');
    assert.deepEqual(normalized.positional,  authored.positional,      'positional matches');
    assert.deepEqual(normalized.booleans,    authored.booleans,        'booleans matches');
    assert.deepEqual(normalized.kwargs,      authored.kwargs,          'kwargs matches');
    assert.deepEqual(normalized.classes,     authored.classes,         'classes matches');
    assert.deepEqual(normalized.atRefs,      authored.atRefs,          'atRefs matches');
    assert.equal(normalized.content,         authored.content,         'content (the rows) matches');
    assert.equal(normalized.content,         `\n${rows}\n`,            'content is the rows as typed');
    assert.deepEqual(stripPositions(normalized._parsedCells), stripPositions(authored._parsedCells),
      '_parsedCells (the cells) match');
    assert.ok(normalized._parsedCells.rows[0][0].inline, 'the markup cell is read in both spellings');
    console.log('PASS: normalize-markdown: the bare pipe table and <table md>…</table> are the identical node (rows, cells, attributes)');
  }

  // --- a gate that was given no parser refuses a tagged Markdown table (#478) ---
  {
    const tree = unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm)
      .parse('<table md>\n| X | Y |\n| - | - |\n| a | b |\n</table>');
    assert.throws(() => enscribeNormalizeMarkdown()(tree, { message() {} }), /was given no parser/,
      'a <table md> needs the gate\'s { processor } option');
    console.log('PASS: normalize-to-canonical: a gate built without a parser refuses a <table md>');
  }

  // --- a row whose cell count differs from the header row's: flagged + warned, both spellings alike ---
  {
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const rows = '| A | B |\n|---|---|\n| 1 | 2 |\n| x | <b | y> |\n| lone |';
    const through = (source) => {
      const tree = parser().parse(source);
      const messages = [];
      enscribeNormalizeMarkdown({ processor: parser() })(tree, { message(reason, node, ruleId) { messages.push({ reason, ruleId }); } });
      return { node: tree.children.find((n) => n.type === 'enscribeTag'), messages };
    };
    const bare = through(rows);
    const tagged = through(`<table md>\n${rows}\n</table>`);
    assert.deepEqual(bare.node._parsedCells.flags, [
      'row 3 has 3 cells; the header (row 1) has 2 — an unescaped | in a cell is a column boundary',
      'row 4 has 1 cell; the header (row 1) has 2 — an unescaped | in a cell is a column boundary',
    ], 'one flag per row that does not fit the header; the row that fits is not flagged');
    assert.deepEqual(tagged.node._parsedCells.flags, bare.node._parsedCells.flags, 'the tagged spelling carries the same flags');
    assert.equal(bare.node._parsedCells.rows[1].length, 3, 'the row keeps every cell (nothing is dropped)');
    for (const { messages } of [bare, tagged]) {
      assert.deepEqual(messages.map((m) => m.ruleId), ['table:row-cell-count', 'table:row-cell-count'], 'one warning per flagged row');
    }
    const clean = through('| A | B |\n|---|---|\n| 1 | 2 |');
    assert.ok(!('flags' in clean.node._parsedCells), 'a table whose rows fit carries no flags key');
    console.log('PASS: normalize-to-canonical: a row whose cell count differs from the header\'s is flagged and warned about (table:row-cell-count)');
  }

  // --- content beside the rows of a tagged table: the table is read; the rest is flagged + warned ---
  {
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const tree = parser().parse('<table md>\n<caption | A caption child>\n| A | B |\n|---|---|\n| 1 | 2 |\n</table>');
    const messages = [];
    enscribeNormalizeMarkdown({ processor: parser() })(tree, { message(reason, node, ruleId) { messages.push({ reason, ruleId }); } });
    const node = tree.children.find((n) => n.type === 'enscribeTag');
    assert.deepEqual(node._parsedCells.rows, [[{ text: '1' }, { text: '2' }]], 'the table is read');
    assert.equal(node._parsedCells.flags.length, 1, 'one flag');
    assert.match(node._parsedCells.flags[0], /content beside the rows is not rendered/, 'the flag says what happened');
    assert.ok(!/["']|---/.test(node._parsedCells.flags[0]), 'the flag has no character smart typography would change');
    assert.deepEqual(messages.map((m) => m.ruleId), ['table:content-beside-rows'], 'one warning, table:content-beside-rows');
    console.log('PASS: normalize-to-canonical: content beside a <table md>\'s rows is flagged and warned about (table:content-beside-rows)');
  }

  // --- -headers on a tagged Markdown table: the first row is a body row (read where the cells are) ---
  {
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const tree = parser().parse('<table md -headers>\n| *a* | b |\n|---|---|\n| 1 | 2 |\n</table>');
    const messages = [];
    enscribeNormalizeMarkdown({ processor: parser() })(tree, { message(reason, node, ruleId) { messages.push(ruleId); } });
    const node = tree.children.find((n) => n.type === 'enscribeTag');
    assert.equal(node._parsedCells.headers, null, '-headers: no header row');
    assert.equal(node._parsedCells.rows.length, 2, '-headers: the first row is a body row');
    assert.ok(node._parsedCells.rows[0][0].inline, '-headers: and its cells read markup like any body cell');
    assert.deepEqual(messages, [], '-headers: no warning');
    console.log('PASS: normalize-to-canonical: -headers on a <table md> makes the first row a body row');
  }

  // --- src= on a Markdown table: warned at the gate, and the node is left without cells ---
  {
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const tree = parser().parse('<table md src="rows.md" />');
    const messages = [];
    enscribeNormalizeMarkdown({ processor: parser() })(tree, { message(reason, node, ruleId) { messages.push({ reason, ruleId }); } });
    const node = tree.children.find((n) => n.type === 'enscribeTag') ?? tree.children[0].children.find((n) => n.type === 'enscribeTag');
    assert.deepEqual(node._parsedCells.rows, [], 'no rows: a Markdown table\'s rows are not loaded');
    assert.equal(node._parsedCells.flags.length, 1, 'one flag in the document (channel 1)');
    assert.match(node._parsedCells.flags[0], /<include src=…>/, 'the flag names <include src=…>');
    assert.equal(messages.length, 1, 'exactly one warning (channel 2)');
    assert.equal(messages[0].ruleId, 'table:markdown-src', 'rule id table:markdown-src');
    assert.match(messages[0].reason, /<include src=…>/, 'the warning names <include src=…>');
    assert.equal(node.kwargs.src, 'rows.md', 'the src= stays on the node (lift writes the tag back as typed)');
    console.log('PASS: normalize-to-canonical: src= on a Markdown table is flagged and warned about (table:markdown-src)');
  }

  // --- a tagged Markdown table whose content holds no table: warned, no cells ---
  {
    const parser = () => unified().use(remarkParse).use(remarkEnscribe).use(remarkGfm);
    const tree = parser().parse('<table md>\n| A | B |\n| 1 | 2 |\n</table>');   // no delimiter row
    const messages = [];
    enscribeNormalizeMarkdown({ processor: parser() })(tree, { message(reason, node, ruleId) { messages.push({ reason, ruleId }); } });
    const node = tree.children.find((n) => n.type === 'enscribeTag');
    assert.deepEqual(node._parsedCells.rows, [], 'no rows');
    assert.deepEqual(node._parsedCells.flags, ['no Markdown table found — a Markdown table needs a header row and, under it, a delimiter row of dashes'],
      'one flag in the document, in words smart typography leaves alone');
    assert.deepEqual(messages.map((m) => m.ruleId), ['table:no-markdown-table'], 'one warning, table:no-markdown-table');
    console.log('PASS: normalize-to-canonical: a <table md> with no table in it is flagged and warned about (table:no-markdown-table)');
  }

  // ── Footnote harmlessness ─────────────────────────────────────────────────
  //
  // remark-gfm enables GFM footnotes ([^1] / [^1]: ...) in addition to
  // tables. Footnote nodes are NOT matched by any NORMALIZATIONS predicate.
  // They pass through the normalization walk unchanged, falling through to
  // mdast-util-to-hast's built-in footnote handler. No collision with the
  // enscribe <note> system at the parser/normalization level.

  // --- footnoteReference node is not normalized ---
  {
    const tree = unified().use(remarkParse).use(remarkGfm).parse(
      'A note[^1]\n\n[^1]: The footnote text.',
    );
    const before = JSON.stringify(tree);
    const file = { messages: [], message(msg) { this.messages.push(msg); } };
    enscribeNormalizeMarkdown()(tree, file);
    // The footnote nodes should not have been converted to enscribeTag.
    function hasType(nodes, t) {
      for (const n of nodes) {
        if (n.type === t) return true;
        if (n.children && hasType(n.children, t)) return true;
      }
      return false;
    }
    // footnoteReference nodes should still be present (not replaced).
    // (remark-gfm may produce 'footnoteReference' in the paragraph.)
    // We verify no enscribeTag with tagname 'note' was produced.
    function findTagByName(nodes, name) {
      for (const n of nodes) {
        if (n.type === 'enscribeTag' && n.tagname === name) return n;
        if (n.children) { const r = findTagByName(n.children, name); if (r) return r; }
      }
      return null;
    }
    const noteTag = findTagByName(tree.children, 'note');
    assert.equal(noteTag, null, 'footnoteReference not converted to enscribe <note>');
    // The one thing the gate says is the footnote's tip (#817; idioms.md, "What the run says where a form is not read").
    assert.deepEqual(file.messages, [
      'Enscribe does not read Markdown footnotes, so [^1] and its line [^1]: The footnote text. show as typed. Write the note where it belongs: <^ The footnote text.>.',
    ], 'no warning from footnote normalization but the footnote\'s tip');
    console.log('PASS: normalize-markdown: footnoteReference not normalized (harmless pass-through)');
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Apparatus-tag kwarg lift + validation (2026-05-25 reconciliation)
  // ══════════════════════════════════════════════════════════════════════════

  // --- <config> unknown kwarg is dropped + warning emitted ---
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'config',
          kwargs: { 'citation-style': 'apa', 'foo-bar': 'baz' },
          content: null,
        },
      ],
    };
    const messages = [];
    const file = { data: {}, message(msg) { messages.push(msg); } };
    enscribeNormalizeMarkdown()(tree, file);
    const configNode = tree.children[0];
    assert.equal(configNode.kwargs['citation-style'], 'apa', 'known kwarg accepted');
    assert.equal(configNode.kwargs['foo-bar'], undefined, 'unknown kwarg dropped from node');
    assert.equal(messages.length, 1, 'one warning emitted');
    assert.ok(/foo-bar/.test(String(messages[0])), 'warning mentions the offending kwarg name');
    console.log('PASS: normalize-to-canonical: <config> unknown kwarg dropped + warned (AUD-13)');
  }

  // --- <meta>-shaped kwarg on <config> → "did you mean <meta>?" hint ---
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'config',
          kwargs: { title: 'Wrong place' },
          content: null,
        },
      ],
    };
    const messages = [];
    const file = { data: {}, message(msg) { messages.push(msg); } };
    enscribeNormalizeMarkdown()(tree, file);
    const configNode = tree.children[0];
    assert.equal(configNode.kwargs.title, undefined, 'meta kwarg dropped from <config>');
    assert.equal(messages.length, 1);
    assert.ok(/<meta>/.test(String(messages[0])), 'warning suggests <meta>');
    console.log('PASS: normalize-to-canonical: <config> with meta-shaped kwarg hints <meta>');
  }

  // --- <meta> allowlisted kwarg → child tag (the kwarg → child-tag lift) ---
  // The gate lifts a <meta>'s plain fields (an author). Its title is content: read as the <title> child where the
  // content of tags is read (recursive-content.js, "Attributes that are content"; #515), before the gate, and it stays
  // first, before the fields the gate lifts.
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'meta',
          kwargs: { author: 'Ariel' },
          content: [],
        },
      ],
    };
    const file = { data: {} };
    enscribeNormalizeMarkdown()(tree, file);
    const metaNode = tree.children[0];
    const authorChild = metaNode.content.find(n => n.tagname === 'author');
    assert.ok(authorChild, '<author> child created from author kwarg');
    assert.equal(authorChild.content[0].value, 'Ariel', 'author content carried through');
    assert.equal(metaNode.kwargs.author, undefined, 'author kwarg removed after lift');

    const meta = liftToCanonicalMdast('<meta title="The *Document*" author="Ariel" />\n').children.find((n) => n.tagname === 'meta');
    assert.deepEqual(meta.content.map((n) => n.tagname), ['title', 'author'], 'the title stands first, then the field the gate lifts');
    assert.ok(meta.content[0].content.some((n) => n.tagname === 'i'), 'the title is read as content: its emphasis kept');
    assert.equal(meta.kwargs.title, undefined, 'title kwarg removed after it is read');
    console.log('PASS: normalize-to-canonical: <meta> kwargs lift to child tags (its title read as content, first)');
  }

  // --- <meta> type kwarg stays as kwarg (not lifted) ---
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'meta',
          kwargs: { type: 'article', author: 'X' },
          content: [],
        },
      ],
    };
    const file = { data: {} };
    enscribeNormalizeMarkdown()(tree, file);
    const metaNode = tree.children[0];
    assert.equal(metaNode.kwargs.type, 'article', 'type kwarg preserved (structural routing)');
    assert.ok(metaNode.content.find(n => n.tagname === 'author'), 'a plain field (author) still lifted');
    console.log('PASS: normalize-to-canonical: <meta> type= kwarg stays as kwarg');
  }

  // --- <config>-shaped kwarg on <meta> → "did you mean <config>?" hint ---
  {
    const tree = {
      type: 'root',
      children: [
        {
          type: 'enscribeTag',
          tagname: 'meta',
          kwargs: { 'citation-style': 'apa' },
          content: [],
        },
      ],
    };
    const messages = [];
    const file = { data: {}, message(msg) { messages.push(msg); } };
    enscribeNormalizeMarkdown()(tree, file);
    const metaNode = tree.children[0];
    assert.equal(metaNode.kwargs['citation-style'], undefined, 'config kwarg dropped from <meta>');
    assert.equal(messages.length, 1);
    assert.ok(/<config>/.test(String(messages[0])), 'warning suggests <config>');
    console.log('PASS: normalize-to-canonical: <meta> with config-shaped kwarg hints <config>');
  }

  // ── Host accept-set validation (#85) ───────────────────────────────────────
  //
  // The gate validates each format-word host's leading format against
  // HOST_ACCEPT_SETS, emitting a located, non-fatal diagnostic on a miss while
  // still rendering (the node is never removed). Helper: parse authored source,
  // run the gate with a fake file, and return just the accept-set diagnostics.
  function gateAcceptSet(source) {
    const tree = unified().use(remarkParse).use(remarkEnscribe).parse(source);
    const messages = [];
    const file = { data: {}, message(msg, node) { messages.push({ reason: String(msg), node }); } };
    enscribeNormalizeToCanonical()(tree, file);
    const acceptSetMsgs = messages.filter((m) => /is not an accepted .* format/.test(m.reason));
    return { tree, acceptSetMsgs };
  }
  function findHostTag(nodes, tagname) {
    for (const n of nodes ?? []) {
      if (n.type === 'enscribeTag' && n.tagname === tagname) return n;
      const kids = Array.isArray(n.children) ? n.children
        : (Array.isArray(n.content) ? n.content : null);
      if (kids) { const r = findHostTag(kids, tagname); if (r) return r; }
    }
    return null;
  }

  // --- valid format words emit no accept-set diagnostic ---
  {
    for (const src of ['<table csv | a,b>', '<diagram mermaid | graph>', '<library bibtex | @article{k,}>']) {
      const { acceptSetMsgs } = gateAcceptSet(src);
      assert.equal(acceptSetMsgs.length, 0, `valid host format must not warn: ${src}`);
    }
    console.log('PASS: normalize-to-canonical: valid host format words pass accept-set validation');
  }

  // --- out-of-set table format warns, located, and STILL RENDERS (node kept) ---
  {
    const { tree, acceptSetMsgs } = gateAcceptSet('<table xml | a,b>');
    assert.equal(acceptSetMsgs.length, 1, '<table xml> warns exactly once');
    assert.ok(/<table>: "xml" is not an accepted table format/.test(acceptSetMsgs[0].reason),
      'diagnostic names the host and the bad format word');
    assert.ok(/accepted: csv, tsv, json, yaml, md/.test(acceptSetMsgs[0].reason),
      'diagnostic lists the table accept-set');
    assert.ok(acceptSetMsgs[0].node && acceptSetMsgs[0].node.tagname === 'table',
      'diagnostic carries the offending node (so file.message attaches a source location)');
    assert.ok(findHostTag(tree.children, 'table'),
      '<table xml> is NOT removed from the tree — it still renders');
    console.log('PASS: normalize-to-canonical: out-of-set table format warns + still renders');
  }

  // --- diagram + library out-of-set words warn ---
  {
    const d = gateAcceptSet('<diagram mermaidx | graph>');
    assert.equal(d.acceptSetMsgs.length, 1, '<diagram mermaidx> warns');
    assert.ok(/<diagram>: "mermaidx" is not an accepted diagram format/.test(d.acceptSetMsgs[0].reason));
    const l = gateAcceptSet('<library bogus | @article{k,}>');
    assert.equal(l.acceptSetMsgs.length, 1, '<library bogus> warns');
    assert.ok(/<library>: "bogus" is not an accepted library format/.test(l.acceptSetMsgs[0].reason));
    console.log('PASS: normalize-to-canonical: out-of-set diagram + library formats warn');
  }

  // --- library validates the legacy format= kwarg the same way its handler reads it ---
  {
    const ok = gateAcceptSet('<library format=bibtex | @article{k,}>');
    assert.equal(ok.acceptSetMsgs.length, 0, 'library format=bibtex is valid (kwarg form)');
    const bad = gateAcceptSet('<library format=bogus | @article{k,}>');
    assert.equal(bad.acceptSetMsgs.length, 1, 'library format=bogus warns (kwarg form)');
    console.log('PASS: normalize-to-canonical: library validates the legacy format= kwarg too');
  }

  // --- a host with no format word is not flagged (it uses its default) ---
  {
    const bare = gateAcceptSet('<table | x>');
    assert.equal(bare.acceptSetMsgs.length, 0, 'bare <table> (no format word) does not warn');
    console.log('PASS: normalize-to-canonical: a host with no format word is not flagged');
  }

  // --- <data> is deliberately excluded from format-word validation ---
  {
    // <data> carries no format word of its own; its accept-set governs the
    // payload languages of the <library> blocks it contains (validated when each
    // inner <library> is visited), so a bare token on <data> itself never warns.
    const { acceptSetMsgs } = gateAcceptSet('<data bogus | x>');
    assert.equal(acceptSetMsgs.length, 0, '<data> is excluded from format-word validation');
    console.log('PASS: normalize-to-canonical: <data> is excluded from format-word validation');
  }

  // ── #543: display math's environment word ─────────────────────────────────
  // The word is validated against the display-math accept-set (the table in
  // core/math-environments.js), and put in canonical form: an explicit default dropped,
  // a starred word of an environment LaTeX numbers read as the word with -numbered.
  function gateDisplay(source) {
    const tree = unified().use(remarkParse).use(remarkEnscribe).parse(source);
    const messages = [];
    const file = { data: {}, message(msg, node, ruleId) { messages.push({ reason: String(msg), node, ruleId }); } };
    enscribeNormalizeToCanonical()(tree, file);
    return { node: findHostTag(tree.children, 'display-math'), messages };
  }

  // --- accepted words pass, in the tag on one line and on lines of their own ---
  {
    for (const src of ['<display-math align>x &= a</display-math>', '<display-math pmatrix>1 & 2</display-math>', '<math gather>\na \\\\ b\n</math>']) {
      const { node, messages } = gateDisplay(src);
      assert.equal(messages.length, 0, `no message: ${src}`);
      assert.equal(node.positional.length, 1, `the word is kept: ${src}`);
    }
    console.log('PASS: normalize-to-canonical: #543 an accepted environment word passes');
  }

  // --- a word outside the set warns, and the display stays in the tree ---
  {
    const bogus = gateDisplay('<display-math bogus>x = y</display-math>');
    assert.equal(bogus.messages.length, 1);
    assert.equal(bogus.messages[0].ruleId, 'host:unaccepted-format');
    assert.ok(/<display-math>: "bogus" is not an accepted display-math format \(accepted: equation, align, /.test(bogus.messages[0].reason),
      bogus.messages[0].reason);
    assert.ok(bogus.node, 'still in the tree');
    // A math sign takes no settings (#482, ruled 2026-12-24): its bar is the formula's, and no word is read.
    const bar = gateDisplay('<$$ P(A | B) = 1 $$>');
    assert.equal(bar.messages.length, 0, 'a bar in a math sign is the formula\'s');
    assert.deepEqual(bar.node.positional, [], 'no word is read from a math sign');
    const mathtools = gateDisplay('<display-math matrix*>1 & 2</display-math>');
    assert.equal(mathtools.messages.length, 1, 'a mathtools star is not read as -numbered');
    assert.deepEqual(mathtools.node.positional, ['matrix*']);
    console.log('PASS: normalize-to-canonical: #543 a word outside the set warns and still renders');
  }

  // --- the default word: dropped when it is the one positional ---
  {
    assert.deepEqual(gateDisplay('<display-math equation>E = mc^2</display-math>').node.positional, [], 'on one line');
    assert.deepEqual(gateDisplay('<math equation>\nE = mc^2\n</math>').node.positional, [], 'long form');
    assert.deepEqual(gateDisplay('<display-math equation foo>E</display-math>').node.positional, ['equation', 'foo'],
      'not dropped when another word would move into its place');
    console.log('PASS: normalize-to-canonical: #543 an explicit equation is dropped');
  }

  // --- the star: the word with -numbered, for the words LaTeX numbers ---
  {
    const star = gateDisplay('<display-math align*>x &= a</display-math>');
    assert.deepEqual(star.node.positional, ['align']);
    assert.equal(star.node.booleans.numbered, false, 'align* is align -numbered');
    assert.equal(star.messages.length, 0);
    const eq = gateDisplay('<display-math equation*>E</display-math>');
    assert.deepEqual(eq.node.positional, [], 'equation* is the default, unnumbered');
    assert.equal(eq.node.booleans.numbered, false);
    const agrees = gateDisplay('<display-math gather* -numbered>a</display-math>');
    assert.equal(agrees.messages.length, 0, 'a star with -numbered agrees: no message');
    const both = gateDisplay('<display-math align* +numbered>x &= a</display-math>');
    assert.deepEqual(both.node.positional, ['align']);
    assert.equal(both.node.booleans.numbered, true, 'the flag decides');
    assert.equal(both.messages.length, 1, 'a star with +numbered warns');
    assert.equal(both.messages[0].ruleId, 'normalize-to-canonical:starred-environment-numbered');
    assert.ok(both.messages[0].node === both.node, 'the warning is located on the display');
    const kwarg = gateDisplay('<display-math align* numbered=true>x &= a</display-math>');
    assert.equal(kwarg.messages.length, 1, 'numbered=true is the flag too');
    console.log('PASS: normalize-to-canonical: #543 a starred word reads as -numbered; the flag decides');
  }

  // --- the four tags are shorthands: the word injected, the rest of the opener kept ---
  {
    for (const tag of ['align', 'cases', 'matrix', 'eqnarray']) {
      const { node, messages } = gateDisplay(`<${tag} #eqn:x .c -numbered>\n1 & 2\n</${tag}>`);
      assert.ok(node, `<${tag}> becomes a display-math`);
      assert.deepEqual(node.positional, [tag], `<${tag}> carries the word ${tag}`);
      assert.equal(node.id, 'eqn:x');
      assert.deepEqual(node.classes, ['c']);
      assert.equal(node.booleans.numbered, false);
      assert.equal(messages.length, 0, `<${tag}>: no message`);
    }
    assert.deepEqual(gateDisplay('<align foo>\nx\n</align>').node.positional, ['align', 'foo'],
      'an extra word on a shorthand stays behind the injected one');
    console.log('PASS: normalize-to-canonical: #543 <align>, <cases>, <matrix>, <eqnarray> are shorthands of display math');
  }

  // ── #407: GFM footnotes / reference-link definitions are not idioms — literal ──
  {
    // Read as Enscribe reads (the parser preset: GFM, then Enscribe's own reading, which switches
    // Markdown's link syntax off).
    const parseGfm = (src) => {
      const tree = unified().use(remarkParse).use(enscribeParser()).parse(src);
      enscribeNormalizeMarkdown()(tree);
      return tree;
    };
    // Collect all rendered text, and flag any raw footnote/definition node that survived.
    const texts = (tree) => {
      const out = [];
      (function walk(nodes) {
        for (const n of nodes ?? []) {
          if (n.type === 'text') out.push(n.value);
          if (n.type === 'footnoteReference' || n.type === 'footnoteDefinition' || n.type === 'definition') {
            out.push(`__RAW_${n.type}__`);
          }
          walk(n.children);
        }
      })(tree.children);
      return out.join('|');
    };
    // GFM footnote reference + definition → literal source; body PRESERVED; no live marker.
    {
      const t = texts(parseGfm('The effect was significant.[^1]\n\n[^1]: Wilcoxon, p = 0.003.'));
      assert.ok(t.includes('[^1]'), '#407: footnote reference renders literal [^1]');
      assert.ok(t.includes('[^1]: ') && t.includes('Wilcoxon, p = 0.003.'),
        '#407: footnote definition renders literal, body PRESERVED (not lost)');
      assert.ok(!/__RAW_footnote/.test(t), '#407: no raw footnoteReference/Definition survives normalization');
      console.log('PASS: normalize-to-canonical: #407 GFM footnotes render literal, no content lost');
    }
    // A reference-link definition line is not read (shorthand-syntax.md, "Markdown links and images
    // are not read"): ordinary text, its address a link like any other; nothing vanishes.
    {
      const tree = parseGfm('See [text][ref].\n\n[ref]: https://example.com/paper');
      const t = texts(tree);
      assert.ok(t.includes('See [text][ref].'), 'the reference shows as typed');
      const [prefix, link] = tree.children[1].children;
      assert.ok(prefix.type === 'text' && prefix.value === '[ref]: ', 'the definition line shows as typed');
      assert.ok(link.tagname === 'a' && link.kwargs.href === 'https://example.com/paper' && link.content[0].value === 'https://example.com/paper',
        'its address is PRESERVED, a link like any other');
      assert.ok(!/__RAW_definition/.test(t), 'no definition node is made');
      console.log('PASS: normalize-to-canonical: a reference-link definition line is ordinary text');
    }
  }

  // ── HTML comments are exempt from raw-html-passthrough (docs-clean) ─────────
  // Per shorthand-syntax.md, an HTML comment is STRIPPED, not passed through —
  // so the round-trip warning does not apply. A stray raw tag still warns.
  {
    const warn = (source) => {
      const tree = unified().use(remarkParse).use(remarkEnscribe).parse(source);
      const file = { messages: [], message(m, n, id) { this.messages.push({ id }); } };
      enscribeNormalizeMarkdown()(tree, file);
      return file.messages.filter((m) => m.id === 'normalize-to-canonical:raw-html-passthrough').length;
    };
    assert.equal(warn('<!-- a doc marker -->\n\nText.'), 0, 'an HTML comment does NOT raise raw-html-passthrough (it is stripped)');
    assert.equal(warn('</section>\n\nText.'), 1, 'a stray raw tag STILL raises raw-html-passthrough (exemption is comment-only)');
    console.log('PASS: normalize-to-canonical: HTML comments exempt from raw-html-passthrough; stray tags still warn');
  }
}
