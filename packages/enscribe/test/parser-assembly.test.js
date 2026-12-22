// #562 — the parser's registers are stated once, and every parser Enscribe assembles uses it.
// #483 — and every parser the interpreter assembles is handed the language's facts through one
// function, languageParser() (interpreter/lib/content-model.js): the set of tags that sit in a line
// of text, so that a line holding only one is a paragraph in every processor.
//
// micromark tries the constructs of an extension combined later before those of one combined
// earlier, so the order in which remark-math, remark-gfm and Enscribe's syntax are combined decides
// which construct a character reaches first. `enscribeParser()` (src/parser/index.js) is the one
// statement of that order: the Markdown extensions, then Enscribe's syntax. This test pins the
// statement, checks the order it produces in the outer pipeline, and holds every place `src/`
// assembles a parser to it — so that a seventh copy of the list cannot drift from the others.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
// GFM, read once (an address is read as the text is read: idioms.md), in remark-gfm's place.
import remarkEnscribe, { enscribeParser, remarkGfmReadOnce as remarkGfm } from '../src/parser/index.js';
import { unified } from 'unified';
import { buildEnscribePipeline, enscribeInterpreter, liftToCanonicalMdast, languageParser, INLINE_TAGNAMES } from '../src/interpreter/index.js';
import { buildStrictOffProcessor } from '../src/interpreter/lib/strict-mode.js';
import { parseInlineCellToMdast } from '../src/interpreter/lib/parse-inline.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');

// ─── The statement ────────────────────────────────────────────────────────────────────────
{
  const none = new Set();
  assert.deepEqual(enscribeParser().plugins, [remarkMath, remarkGfm, [remarkEnscribe, { sigils: true, inlineTags: none }]],
    'the registers: remark-math, remark-gfm, then Enscribe (last, so its constructs are tried first); no tags sit in a line');
  assert.deepEqual(enscribeParser({ sigils: false }).plugins, [remarkMath, remarkGfm, [remarkEnscribe, { sigils: false, inlineTags: none }]],
    'sigils: false reaches remarkEnscribe');
  assert.deepEqual(enscribeParser({ markdown: false, sigils: true }).plugins, [[remarkEnscribe, { sigils: true, inlineTags: none }]],
    'markdown: false leaves the Markdown extensions out');
  console.log('PASS: enscribeParser() states the registers in one order, Enscribe last');
  assert.deepEqual(languageParser().plugins, [remarkMath, remarkGfm, [remarkEnscribe, { sigils: true, inlineTags: INLINE_TAGNAMES }]],
    'languageParser(): the same registers, handed the tags that sit in a line of text');
  assert.deepEqual(languageParser({ markdown: false, sigils: false }).plugins, [[remarkEnscribe, { sigils: false, inlineTags: INLINE_TAGNAMES }]],
    'languageParser() passes the other options through');
  assert.ok(INLINE_TAGNAMES.has('b') && INLINE_TAGNAMES.has('note') && !INLINE_TAGNAMES.has('aside'), 'the set is the vocabulary\'s source_position');
  console.log('PASS: languageParser() is enscribeParser() handed the tags that sit in a line (the vocabulary\'s source_position)');
}

// ─── The order it produces ────────────────────────────────────────────────────────────────
{
  const order = (proc) => {
    proc.freeze();
    return proc.attachers.map(([plugin]) => plugin);
  };
  const outer = order(buildEnscribePipeline({}));
  const at = (p) => outer.indexOf(p);
  assert.equal(outer.filter((p) => p === remarkEnscribe).length, 1, 'remarkEnscribe is attached once');
  assert.ok(at(remarkParse) === 0, 'remarkParse first');
  assert.ok(at(remarkMath) > 0 && at(remarkGfm) > at(remarkMath) && at(remarkEnscribe) > at(remarkGfm),
    `outer pipeline: math, then GFM, then Enscribe — got ${outer.map((p) => p.name).join(', ')}`);

  const strict = order(buildStrictOffProcessor('sigil'));
  assert.ok(strict.includes(remarkEnscribe) && !strict.includes(remarkMath) && !strict.includes(remarkGfm),
    'a strict-mode processor has Enscribe and no Markdown extension');
  console.log('PASS: the outer pipeline combines math, GFM, then Enscribe; strict mode has Enscribe alone');
}

// ─── Every assembly uses it ───────────────────────────────────────────────────────────────
//
// Every `.use(remarkParse)` chain in src/ continues with the statement handed the language's facts —
// `.use(languageParser(…))`, or `.use(enscribeInterpreter, …)` or `.use(enscribeReading, …)`, which register it
// themselves (the reading is the interpreter's first stage, pipeline.md) — and no
// file attaches remark-math, remark-gfm or remarkEnscribe on its own, or calls enscribeParser outside
// languageParser. The sites are named, so that a new one is added here on purpose.
{
  const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.js') ? [join(dir, e.name)] : []);
  const sites = {};
  for (const file of files(SRC)) {
    const code = readFileSync(file, 'utf8').replace(/^\s*(\/\/|\*).*$/gm, ''); // comments out
    const rel = relative(SRC, file).split('\\').join('/');
    for (const name of ['remarkMath', 'remarkGfm', 'remarkGfmReadOnce', 'remarkEnscribe']) {
      assert.ok(!new RegExp(`\\.use\\(\\s*${name}\\b`).test(code), `${rel}: attaches ${name} directly — use languageParser()`);
    }
    if (rel.startsWith('interpreter/') && rel !== 'interpreter/lib/content-model.js') {
      // refuseOwnParser reads enscribeParser().plugins to learn the order; it assembles nothing.
      const calls = [...code.matchAll(/enscribeParser\(/g)].length - [...code.matchAll(/enscribeParser\(\)\.plugins/g)].length;
      assert.equal(calls, 0, `${rel}: calls enscribeParser() — assemble through languageParser()`);
    }
    for (const m of code.matchAll(/\.use\(\s*remarkParse\s*\)\s*\.use\(\s*([A-Za-z]+)/g)) {
      assert.ok(m[1] === 'languageParser' || m[1] === 'enscribeInterpreter' || m[1] === 'enscribeReading',
        `${rel}: a parser assembled with .use(remarkParse).use(${m[1]}…) — use languageParser()`);
      sites[rel] = (sites[rel] ?? 0) + 1;
    }
    for (const m of code.matchAll(/this\.use\(\s*languageParser\(/g)) sites[`${rel} (this.use)`] = (sites[`${rel} (this.use)`] ?? 0) + 1;
  }
  assert.deepEqual(sites, {
    // buildEnscribePipeline, the inner (recursive-content) processor, the recovery processor, and
    // registersOnParser (lift's first parse, and the gate's steps in canonicalizeTree), and the
    // reading and the rendering alone (buildReadingPipeline, buildRenderingPipeline; #815)
    'interpreter/index.js': 6,
    // the interpreter's own registration on the outer processor
    'interpreter/index.js (this.use)': 1,
    // the table-cell parser and its inner processor
    'interpreter/lib/parse-inline.js': 2,
    // the strict modes' registers-off processor
    'interpreter/lib/strict-mode.js': 1,
  }, 'the parser assemblies in src/');
  console.log('PASS: every parser assembly in src/ uses languageParser() (9 sites, named)');
}

// ─── Each assembly reads a tag that sits in a line as the document does ────────────────────
//
// By run, in each processor reachable from outside: the outer pipeline's parse, the strict modes'
// processor, lift (parse, recursive content, gate) and the table-cell parser. The inner and the
// recovery processors are read through a tag's content and an unclosed tag (lone-inline-tag.test.js).
{
  const lone = '<b | Warning.>\n';
  const types = (tree) => tree.children.map((n) => n.type).join(' ');
  assert.equal(types(buildEnscribePipeline({}).parse(lone)), 'paragraph', 'the outer pipeline\'s parse');
  for (const mode of ['sigil', 'canonical']) assert.equal(types(buildStrictOffProcessor(mode).parse(lone)), 'paragraph', `the ${mode} strict-mode processor`);
  assert.equal(types(liftToCanonicalMdast(lone)), 'paragraph', 'lift');
  assert.equal(types(liftToCanonicalMdast('<aside | <b | Warning.>>\n').children[0].content ? { children: liftToCanonicalMdast('<aside | <b | Warning.>>\n').children[0].content } : { children: [] }), 'paragraph', 'the inner processor, through a tag\'s content');
  assert.equal(parseInlineCellToMdast('<b | x>').map((n) => n.tagname ?? n.type).join(' '), 'b', 'the table-cell parser (its paragraph unwrapped by the cell)');
  console.log('PASS: each assembly reads a line holding only a tag that sits in a line as a paragraph');
}

// ─── A caller's own remarkEnscribe is refused ─────────────────────────────────────────────
//
// The interpreter registers the parser itself. A caller who also registers remarkEnscribe — the way
// the package README showed before #562, ahead of the interpreter, or after it — has Enscribe's
// syntax combined before remark-math and remark-gfm, and gets a different page with no message.
// The interpreter refuses that setup with a plain message (ruled 2026-12-11).
{
  const src = '| A | <b | B |\n- item\nmore>\n';
  const refused = /remove remarkEnscribe from this processor/;
  assert.throws(() => unified().use(remarkParse).use(remarkEnscribe).use(enscribeInterpreter).processSync(src), refused,
    'the README\'s old setup, remarkEnscribe ahead of the interpreter, is refused at setup');
  assert.throws(() => unified().use(remarkParse).use(enscribeInterpreter).use(remarkEnscribe).processSync(src), refused,
    '…and remarkEnscribe after the interpreter, which combines it ahead of the Markdown registers too');
  assert.doesNotThrow(() => unified().use(remarkParse).use(enscribeInterpreter).processSync(src), 'the interpreter alone sets up');
  assert.doesNotThrow(() => buildEnscribePipeline({}).processSync(src), 'buildEnscribePipeline sets up');
  console.log('PASS: a caller\'s own remarkEnscribe, ahead of the Markdown registers, is refused at setup');
}
