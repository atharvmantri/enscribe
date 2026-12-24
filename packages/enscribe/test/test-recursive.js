/**
 * test-recursive.js — integration tests for the recursive-content plugin.
 *
 * These tests use the full pipeline: remarkParse + remarkEnscribe +
 * remarkRecursiveContent. They verify that string content on default-handler
 * enscribeTag nodes is replaced with structured Node[] after the transform.
 *
 * remark-math is not a workspace dependency; tests that would require it
 * (bare $...$ math in content) are deferred until remark-math is added.
 */

import assert from 'node:assert/strict'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkEnscribe from '../src/parser/index.js'
import remarkRecursiveContent from '../src/parser/recursive-content.js'
import { visit } from 'unist-util-visit'
import { FLOW_TAGNAMES, INLINE_TAGNAMES } from '../src/interpreter/lib/content-model.js'

// ─── Pipeline setup ─────────────────────────────────────────────────────────
//
// The inner processor re-parses content strings. It includes the same parser
// plugins as the outer pipeline but NOT remarkRecursiveContent (recursion is
// handled by the plugin's own tree walk, not by nesting plugin instances).

const innerProcessor = unified().use(remarkParse).use(remarkEnscribe)

function buildProcessor() {
  return unified()
    .use(remarkParse)
    .use(remarkEnscribe)
    .use(remarkRecursiveContent, { processor: innerProcessor })
}

const processor = buildProcessor()

function parse(src) {
  return processor.runSync(processor.parse(src))
}

function parseTag(src) {
  const tree = parse(src)
  const node = tree.children.find((n) => n.type === 'enscribeTag')
  if (!node) throw new Error(`No enscribeTag in: ${JSON.stringify(src)}`)
  return node
}

// ─── Test RC-1: Markdown emphasis in content ────────────────────────────────
{
  const node = parseTag('<aside | text with *emphasis*.>')
  assert.equal(node.contentHandler, 'default')
  assert.equal(node.isOpaqueContent, false)
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  const types = node.content.map((n) => n.type)
  assert.ok(types.includes('text'), 'text nodes present')
  assert.ok(types.includes('emphasis'), 'emphasis node present')
  const emph = node.content.find((n) => n.type === 'emphasis')
  assert.equal(emph.children[0].value, 'emphasis')
  console.log('PASS RC-1: markdown emphasis in named-tag content')
}

// ─── Test RC-2: Nested enscribe tag in content ──────────────────────────────
{
  const node = parseTag('<aside | text with <xref fig:elephant>.>')
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  const types = node.content.map((n) => n.type)
  assert.ok(types.includes('text'), 'surrounding text present')
  const xrefTag = node.content.find((n) => n.type === 'enscribeTag')
  assert.ok(xrefTag, 'nested enscribeTag present')
  assert.equal(xrefTag.tagname, 'xref')
  assert.deepEqual(xrefTag.positional, ['fig:elephant'])
  console.log('PASS RC-2: nested enscribe tag in content')
}

// ─── Test RC-3: Opaque content (math sigil) left untouched ──────────────────
{
  const node = parseTag('<$ x^2 + y^2 $>')
  assert.equal(node.isOpaqueContent, true)
  assert.equal(typeof node.content, 'string', 'math content stays string')
  assert.equal(node.content, ' x^2 + y^2 ')
  console.log('PASS RC-3: math sigil content remains opaque (string)')
}

// ─── Test RC-4: Tagged math sigil inside named-tag content ──────────────────
// The surrounding aside content is recursively parsed; the inner <$...$>
// is opaque (isOpaqueContent: true, string content) within the aside's content.
{
  const node = parseTag('<aside | The formula <$ E = mc^2 $> is famous.>')
  assert.ok(Array.isArray(node.content), 'aside content is Node[]')
  const mathTag = node.content.find(
    (n) => n.type === 'enscribeTag' && n.tagname === '$',
  )
  assert.ok(mathTag, '<$> tag found in aside content')
  assert.equal(mathTag.isOpaqueContent, true, 'math sigil stays opaque')
  assert.equal(typeof mathTag.content, 'string', 'math sigil content is string')
  assert.equal(mathTag.content, ' E = mc^2 ')
  console.log('PASS RC-4: tagged math sigil inside content stays opaque')
}

// ─── Test RC-5: No-content tag not touched ──────────────────────────────────
// <cite> has no | separator — content is null. Plugin skips it.
{
  const node = parseTag('<cite @jones2001>')
  assert.equal(node.content, null, 'cite content stays null')
  assert.equal(node.isOpaqueContent, false, 'cite has no content, flag false')
  console.log('PASS RC-5: no-content tag (cite) left untouched')
}

// ─── Test RC-6: Multi-paragraph content in named tag ────────────────────────
// A blank line inside content produces two separate paragraph nodes.
{
  const node = parseTag('<aside | First paragraph.\n\nSecond paragraph.>')
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  const paras = node.content.filter((n) => n.type === 'paragraph')
  assert.equal(paras.length, 2, 'two paragraphs')
  assert.equal(paras[0].children[0].value, 'First paragraph.')
  assert.equal(paras[1].children[0].value, 'Second paragraph.')
  console.log('PASS RC-6: blank line in content produces two paragraph nodes')
}

// ─── Test RC-7: Hash sigil is recursively parsed ────────────────────────────
{
  const node = parseTag('<# Introduction with *bold* word #>')
  assert.equal(node.contentHandler, 'default')
  assert.equal(node.isOpaqueContent, false)
  assert.ok(Array.isArray(node.content), 'hash sigil content is Node[]')
  const types = node.content.map((n) => n.type)
  assert.ok(types.includes('emphasis') || types.includes('strong'), 'inline markup parsed')
  console.log('PASS RC-7: hash sigil content is recursively parsed')
}

// ─── Test RC-8: Long-form default-handler tag is recursively parsed ─────────
{
  const tree = parse('<aside>\nText with *emphasis*.\n</aside>')
  const aside = tree.children.find((n) => n.type === 'enscribeTag')
  assert.ok(aside, 'aside tag found')
  assert.equal(aside.form, 'long')
  assert.equal(aside.contentHandler, 'default')
  assert.equal(aside.isOpaqueContent, false)
  assert.ok(Array.isArray(aside.content), 'long-form aside content is Node[]')
  const types = aside.content.map((n) => n.type)
  assert.ok(types.includes('emphasis') || types.includes('text'), 'prose parsed')
  console.log('PASS RC-8: long-form default-handler tag content is recursively parsed')
}

// ─── Test RC-9: Long-form DSL tag stays opaque ──────────────────────────────
{
  const tree = parse('<csv>\na,b,c\n1,2,3\n</csv>')
  const csv = tree.children.find((n) => n.type === 'enscribeTag')
  assert.equal(csv.contentHandler, 'csv')
  assert.equal(csv.isOpaqueContent, true)
  assert.equal(typeof csv.content, 'string', 'csv content stays string')
  assert.equal(csv.content, '\na,b,c\n1,2,3\n')
  console.log('PASS RC-9: long-form DSL tag content stays opaque (string)')
}

// ─── Test RC-10: Escape-error array case — prose between errors parsed ───────
// Content is (string | enscribeParseError)[] from the escape rules slice.
// The recursive-content plugin parses each string segment; error nodes preserved.
{
  const node = parseTag('<aside | She wrote \\q at the start. Then *emphasis*.>')
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  const hasError = node.content.some(
    (n) => n.type === 'enscribeParseError' && n.subtype === 'unknown-escape-sequence',
  )
  assert.ok(hasError, 'enscribeParseError node preserved')
  const hasEmphasis = node.content.some((n) => n.type === 'emphasis')
  assert.ok(hasEmphasis, 'emphasis after error is parsed correctly')
  console.log('PASS RC-10: escape-error array — prose between errors parsed, errors preserved')
}

// ─── Test RC-11: Maximum recursion depth ────────────────────────────────────
// Build 11 levels of nested aside tags. At depth 10 the plugin stops and
// emits enscribeParseError with subtype max-recursion-depth.
{
  // Construct `<aside | <aside | <aside | ... >>>` with 11 levels.
  let src = 'deepest content'
  for (let i = 0; i < 11; i++) {
    src = `<aside | ${src}>`
  }

  const tree = parse(src)

  // Walk down through the chain of aside nodes to find the deepest.
  function findDeepest(node, depth) {
    if (!Array.isArray(node.content)) return { node, depth }
    const child = node.content.find(
      (n) => n.type === 'enscribeTag' || n.type === 'enscribeParseError',
    )
    if (!child) return { node, depth }
    return findDeepest(child, depth + 1)
  }

  const outerAside = tree.children[0]
  const { node: deepest, depth } = findDeepest(outerAside, 0)
  assert.equal(deepest.type, 'enscribeParseError', 'deepest node is error')
  assert.equal(deepest.subtype, 'max-recursion-depth', 'correct error subtype')
  assert.ok(depth >= 10, `error at depth ≥ 10 (was ${depth})`)
  console.log(`PASS RC-11: max recursion depth — enscribeParseError at depth ${depth}`)
}

// ─── Test RC-12: Finite recursion bottoms out cleanly ───────────────────────
// Three nested asides — well under the limit, should parse completely.
// The inner dots (e.g. <aside | inner>.) are content inside the outer aside;
// only the outermost construct must end at a line boundary for flow-position.
{
  const src = '<aside | outer <aside | middle <aside | inner>.>.>'
  const tree = parse(src)
  const outer = tree.children[0]
  assert.ok(Array.isArray(outer.content), 'outer content parsed')
  const middle = outer.content.find((n) => n.type === 'enscribeTag')
  assert.ok(middle, 'middle aside in outer content')
  assert.ok(Array.isArray(middle.content), 'middle content parsed')
  const inner = middle.content.find((n) => n.type === 'enscribeTag')
  assert.ok(inner, 'inner aside in middle content')
  assert.ok(Array.isArray(inner.content), 'inner content parsed')
  const innerText = inner.content.find((n) => n.type === 'text')?.value ?? ''
  assert.ok(innerText.includes('inner'), `inner text contains "inner" (got ${JSON.stringify(innerText)})`)
  console.log('PASS RC-12: finite nesting (3 levels) bottoms out cleanly')
}

// ─── Test RC-13: Prior tests still pass (contentHandler / isOpaqueContent) ──
// Spot-check that the isOpaqueContent changes in from-markdown.js are correct.
{
  const dollar = (() => { const p = unified().use(remarkParse).use(remarkEnscribe); return p.parse('<$ x $>').children[0] })()
  assert.equal(dollar.isOpaqueContent, true, '$ sigil opaque')
  assert.equal(dollar.contentHandler, 'math')

  const hash = (() => { const p = unified().use(remarkParse).use(remarkEnscribe); return p.parse('<# h #>').children[0] })()
  assert.equal(hash.isOpaqueContent, false, '# sigil not opaque (will be recursively parsed)')
  assert.equal(hash.contentHandler, 'default')

  const aside = (() => { const p = unified().use(remarkParse).use(remarkEnscribe); return p.parse('<aside | x>').children[0] })()
  assert.equal(aside.isOpaqueContent, false, 'aside not opaque')
  assert.equal(aside.contentHandler, 'default')
  console.log('PASS RC-13: isOpaqueContent and contentHandler set correctly at parse time')
}

// ─── Test RC-14: PG-13 verification — markdown pass-through escape in content ─
// \* inside named-tag content is stored verbatim as \* by the parser (pass-
// through escape — not enscribe-significant, so not consumed at the grammar
// level). When remarkRecursiveContent re-feeds the content through remark,
// CommonMark processes \* as an escape and emits a literal *.
//
// Per escape-rules-spec.md: \*asterisk\* → literal *asterisk*, not emphasis,
// not the raw string \*asterisk\*.
{
  const node = parseTag('<aside | text with \\*asterisk\\*>')
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  // \* should not produce emphasis — it is an escape, not a delimiter pair.
  const hasEmphasis = node.content.some((n) => n.type === 'emphasis')
  assert.equal(hasEmphasis, false, 'no emphasis node — \\* is a CommonMark escape, not markup')
  // The text node should contain literal asterisks, not backslash-asterisk.
  const textValue = node.content.filter((n) => n.type === 'text').map((n) => n.value).join('')
  assert.ok(textValue.includes('*asterisk*'), `text contains literal asterisks (got ${JSON.stringify(textValue)})`)
  assert.equal(textValue.includes('\\*'), false, `text does not contain literal \\* (got ${JSON.stringify(textValue)})`)
  console.log('PASS RC-14: PG-13 — \\* pass-through escape in named-tag content produces literal * via remark')
}

// ─── Inline shortcuts — recursive parsing of brace content ───────────────────

// ─── Test RC-15: ^{...} inside named-tag content → recursively parsed ─────────
{
  const node = parseTag('<aside | 1^{st} edition.>')
  assert.ok(Array.isArray(node.content), 'aside content is Node[]')
  // Find the sup child node within the aside's content.
  const supNode = node.content.find((n) => n.type === 'enscribeTag' && n.tagname === 'sup')
  assert.ok(supNode, 'sup enscribeTag present in aside content')
  assert.equal(supNode.contentHandler, 'default')
  // After recursiveContent, sup.content should be Node[], not a string.
  assert.ok(Array.isArray(supNode.content), 'sup content is Node[] after recursive parse')
  // The text "st" should be in a text node.
  const textNode = supNode.content.find((n) => n.type === 'text')
  assert.ok(textNode, 'text node inside sup')
  assert.equal(textNode.value, 'st')
  console.log('PASS RC-15: ^{st} inside named-tag content → sup with recursively parsed content')
}

// ─── Test RC-16: nested ^{_{...}} — nested shortcuts recursively parsed ────────
{
  const node = parseTag('<aside | x^{y_{1}}>')
  assert.ok(Array.isArray(node.content), 'aside content is Node[]')
  const supNode = node.content.find((n) => n.type === 'enscribeTag' && n.tagname === 'sup')
  assert.ok(supNode, 'sup node present')
  assert.ok(Array.isArray(supNode.content), 'sup content is Node[] after recursive parse')
  // The sub node should be in the sup's content.
  const subNode = supNode.content.find((n) => n.type === 'enscribeTag' && n.tagname === 'sub')
  assert.ok(subNode, 'nested sub node inside sup content')
  assert.ok(Array.isArray(subNode.content), 'sub content also recursively parsed')
  const subText = subNode.content.find((n) => n.type === 'text')
  assert.ok(subText, 'text inside sub')
  assert.equal(subText.value, '1')
  console.log('PASS RC-16: nested x^{y_{1}} → sup and sub both recursively parsed')
}

// ─── Test RC-17: \^ in named-tag content → literal ^, no sup ─────────────────
{
  const node = parseTag('<aside | text \\^ more>')
  assert.equal(node.contentHandler, 'default')
  assert.ok(Array.isArray(node.content), 'content is Node[]')
  // Should contain only text nodes (no sup/sub).
  const hasSup = node.content.some((n) => n.type === 'enscribeTag' && n.tagname === 'sup')
  assert.equal(hasSup, false, 'no sup node — \\^ is escaped to literal ^')
  // The text should contain literal ^.
  const fullText = node.content.filter((n) => n.type === 'text').map((n) => n.value).join('')
  assert.ok(fullText.includes('^'), `text contains literal ^ (got: ${JSON.stringify(fullText)})`)
  console.log('PASS RC-17: \\^ in named-tag content → literal ^, no superscript')
}

// ─── G1b: top-level prose surface — recursive parsing ────────────────────────
//
// These tests verify that shortcut nodes created by the G1b micromark tokenizer
// (^{...} and _{...} in top-level prose) are correctly processed by
// remarkRecursiveContent, as in-tag shortcuts are: the grammar keeps those as typed, and
// the prose reading of the content makes them the same way (#799).

// Helper: find a sup or sub node inside a paragraph's inline children.
function parseInlineShortcut(src, tagname) {
  const tree = parse(src)
  for (const block of tree.children) {
    if (block.type !== 'paragraph') continue
    const node = block.children.find(
      (n) => n.type === 'enscribeTag' && n.tagname === tagname,
    )
    if (node) return node
  }
  throw new Error(`No ${tagname} node in prose: ${JSON.stringify(src)}`)
}

// ─── Test RC-18: ^{st} in top-level prose → recursively parsed ───────────────
{
  const supNode = parseInlineShortcut('The 1^{st} edition.', 'sup')
  assert.ok(supNode, 'sup node present in prose')
  assert.equal(supNode.contentHandler, 'default')
  // After remarkRecursiveContent, content should be Node[], not a string.
  assert.ok(Array.isArray(supNode.content), 'sup content is Node[] after recursive parse')
  const textNode = supNode.content.find((n) => n.type === 'text')
  assert.ok(textNode, 'text node inside sup')
  assert.equal(textNode.value, 'st')
  console.log('PASS RC-18: ^{st} in top-level prose → sup with recursively parsed content')
}

// ─── Test RC-19: x^{y_{1}} in prose — nested shortcuts recursively parsed ────
{
  const supNode = parseInlineShortcut('x^{y_{1}}', 'sup')
  assert.ok(supNode, 'sup node present')
  assert.ok(Array.isArray(supNode.content), 'sup content is Node[] after recursive parse')
  // The sub node should be inside the sup content.
  const subNode = supNode.content.find(
    (n) => n.type === 'enscribeTag' && n.tagname === 'sub',
  )
  assert.ok(subNode, 'nested sub node inside sup content')
  assert.ok(Array.isArray(subNode.content), 'sub content also recursively parsed')
  const subText = subNode.content.find((n) => n.type === 'text')
  assert.ok(subText, 'text inside sub')
  assert.equal(subText.value, '1')
  console.log('PASS RC-19: x^{y_{1}} in prose → sup and sub both recursively parsed')
}

// ─── Test RC-20: nested <cite> in brace content — resolved after recursive-content
// The tokenizer captures ^{see <cite @jones>} as a raw string
// "see <cite @jones>". After remarkRecursiveContent re-parses it through remark,
// the <cite @jones> is resolved into an enscribeTag cite node inside the sup.
{
  const supNode = parseInlineShortcut('^{see <cite @jones>}', 'sup')
  assert.ok(supNode, 'sup node present')
  assert.ok(Array.isArray(supNode.content), 'sup content is Node[] after recursive parse')
  const citeNode = supNode.content.find(
    (n) => n.type === 'enscribeTag' && n.tagname === 'cite',
  )
  assert.ok(citeNode, 'cite node inside sup content after recursive parse')
  assert.deepEqual(citeNode.atRefs, ['jones'])
  console.log('PASS RC-20: ^{see <cite @jones>} in prose → cite node inside sup after recursive-content')
}

// ─── Test RC-21: max-recursion enscribeParseError is uniformly sparse (#84) ──
// The recursion-limit node must carry only the canonical sparse fields —
// { type, subtype, source, position? } — with no residual enscribeTag fields
// (tagname, positional, booleans, kwargs, id, classes, form, atRefs,
// selfClosing) and no dropped content fields. Pins the fix for #84.
{
  let src = 'deepest content'
  for (let i = 0; i < 11; i++) src = `<aside | ${src}>`
  const tree = parse(src)
  function findDeepest(node) {
    if (!Array.isArray(node.content)) return node
    const child = node.content.find(
      (n) => n.type === 'enscribeTag' || n.type === 'enscribeParseError',
    )
    return child ? findDeepest(child) : node
  }
  const err = findDeepest(tree.children[0])
  assert.equal(err.type, 'enscribeParseError', 'deepest is enscribeParseError')
  assert.equal(err.subtype, 'max-recursion-depth', 'subtype set')
  assert.equal(err.source, '<aside>', 'source is <tagname>')

  // No own-key beyond the canonical sparse set { type, subtype, source, position }.
  const ALLOWED = new Set(['type', 'subtype', 'source', 'position'])
  const extra = Object.keys(err).filter((k) => !ALLOWED.has(k))
  assert.deepEqual(extra, [], `no residual fields beyond the sparse set (got ${JSON.stringify(extra)})`)

  // Belt-and-suspenders: each known former residual must be absent as an own key.
  for (const field of [
    'tagname', 'positional', 'booleans', 'kwargs', 'id', 'classes', 'form',
    'atRefs', 'selfClosing', 'content', 'contentHandler', 'isOpaqueContent',
  ]) {
    assert.ok(
      !Object.prototype.hasOwnProperty.call(err, field),
      `residual enscribeTag field "${field}" must be absent`,
    )
  }
  console.log('PASS RC-21: max-recursion enscribeParseError is uniformly sparse (#84)')
}

// ─── Test RC-22: pipe-body SEAM whitespace is preserved (#330) ───────────────
//
// The mixed-content reassembly (assembleMixedContent) parses each string fragment
// of a pipe body through markdown, which drops the fragment's leading/trailing
// whitespace. That trim is correct at a paragraph / body edge but used to eat a
// MEANINGFUL space where a fragment abuts a resolved inline node (`x ^{2}` lost the
// space before <sup>). The fix restores one collapsed space at a node SEAM only —
// general by construction (keyed on the seam, not the sigil), so sigils AND
// escape-error markers (the two things the outer parse pre-tokenizes into the mixed
// array) are both covered, while paragraph / body edges stay trimmed.
{
  // The text-node values of a pipe body's reassembled content, in order. The
  // resolved inline nodes (sup/sub/parse-error) sit between them; the seam space,
  // when preserved, rides on the adjacent text node (merged, no split text node).
  const texts = (src) => parseTag(src).content.filter((n) => n.type === 'text').map((n) => n.value)

  // A resolved node after a space → the space is kept on the preceding text node ("x ", not "x"). Since #799 the
  // one such node is an escape's error mark: a ^{…} / _{…} is read with the words around it.
  assert.deepEqual(texts('<aside | x \\z>'), ['x '], 'RC-22a: an error mark keeps the leading-seam space')
  // Another unknown escape, likewise.
  assert.deepEqual(texts('<aside | x \\q>'), ['x '], 'RC-22b: another error mark keeps the leading-seam space')
  // A trailing-seam space (after the mark) rides on the following text node.
  assert.deepEqual(
    texts('<aside | The 1\\z law>'), ['The 1', ' law'],
    'RC-22c: a space AFTER a mark is preserved (the #330 repro, with a mark in place of a shortcut)',
  )
  // A space on BOTH sides of a mark is preserved on both adjacent text nodes.
  assert.deepEqual(texts('<aside | a \\q b>'), ['a ', ' b'], 'RC-22d: spaces on both sides preserved')
  // No over-correction: a mark glued to text (no space) gains NO space.
  assert.deepEqual(texts('<aside | z\\z>'), ['z'], 'RC-22e: a glued mark stays glued (no spurious space)')
  // Body edges stay trimmed (the trim's legitimate intent): a trailing body space is
  // not a seam (no node follows it), so it is not restored.
  assert.deepEqual(texts('<aside | x \\z >'), ['x '], 'RC-22f: a trailing BODY-edge space stays trimmed')
  // GENERAL (not a per-sigil patch): the same seam rule covers an escape-error marker,
  // the OTHER construct the outer parse pre-tokenizes into the mixed array.
  assert.deepEqual(
    texts('<aside | a \\z b>'), ['a ', ' b'],
    'RC-22g: an escape-error-marker seam preserves its whitespace too (one general rule)',
  )
  console.log('PASS RC-22: pipe-body seam whitespace preserved round escape markers, edges still trimmed (#330)')
}

// ─── Test RC-23: a paragraph break abutting a resolved node stays a break (#330) ──
//
// The #330 sweep case: markdown trims a fragment's edge whitespace whether it is a
// lone space / soft break (a seam — restore it, RC-22) or a BLANK LINE (a paragraph
// break — must NOT become a space). When a resolved node abuts a blank-line edge,
// the node is the tail/head of its OWN paragraph, so the run closes at the break;
// otherwise the two paragraphs would merge into one with a spurious seam space.
{
  const paras = (src) => parseTag(src).content.filter((n) => n.type === 'paragraph')

  // node THEN blank line: the mark ends paragraph 1; a real 2nd paragraph follows. (An escape's error mark: since
  // #799 a ^{…} / _{…} is read with the words around it, so it is no resolved node here.)
  let p = paras('<aside | first E\\z\n\nsecond>')
  assert.equal(p.length, 2, 'RC-23a: a mark before a blank line does not merge the paragraphs')
  assert.equal(p[1].children[0].value, 'second', 'RC-23a: 2nd paragraph edge stays trimmed (no seam space)')

  // blank line THEN node: the mark opens paragraph 2 (and its trailing seam is kept).
  p = paras('<aside | foo\n\n\\z bar>')
  assert.equal(p.length, 2, 'RC-23b: a mark after a blank line opens a new paragraph, not a seam')
  assert.equal(p[0].children[p[0].children.length - 1].value, 'foo', 'RC-23b: 1st paragraph stays trimmed')

  // marks on BOTH sides of the blank line — still two paragraphs.
  assert.equal(paras('<aside | a\\z\n\n\\qb>').length, 2, 'RC-23c: marks either side of a blank line still split')

  // CONTROL — a SINGLE \n (soft break) after a mark does NOT split into two paragraphs
  // (a soft break is a seam space, unchanged by the fix; here it unwraps to one inline run).
  assert.notEqual(paras('<aside | x E\\z\nnext>').length, 2, 'RC-23d: a single \\n soft break after a mark does not split into two paragraphs')

  // CONTROL — a blank line NOT adjacent to a node still splits (the RC-6 baseline holds).
  assert.equal(paras('<aside | a\n\nb>').length, 2, 'RC-23e: a plain blank line still splits (unchanged)')

  console.log('PASS RC-23: a paragraph break abutting a resolved node stays a break, not a seam space (#330 sweep)')
}

// ─── Test RC-24: a paragraph the parser unwrapped is recorded (#506, ruling 19-8) ──
//
// When a tag's content is one paragraph of running text and the content-model decision
// unwraps it to its inline children, the tag carries `paragraphUnwrapped: true`. It says
// what happened to the content, not what the tag is: it is set on every tag the same way,
// on both content paths (all-string and mixed-array), and on nothing else — a flow tag that
// keeps its one <p>, and content of several blocks, leave it absent. The title rule of a
// glossary's long form reads it (interpreter.md §3.4).
{
  const flowProcessor = unified()
    .use(remarkParse)
    .use(remarkEnscribe)
    .use(remarkRecursiveContent, { processor: innerProcessor, flowTagnames: FLOW_TAGNAMES })
  const tagOf = (src, tagname, proc = processor) => {
    let found = null
    visit(proc.runSync(proc.parse(src)), 'enscribeTag', (n) => { if (!found && n.tagname === tagname) found = n })
    if (!found) throw new Error(`No <${tagname}> in: ${JSON.stringify(src)}`)
    return found
  }

  assert.equal(tagOf('<em | one phrase>', 'em').paragraphUnwrapped, true, 'RC-24a: a phrasing tag\'s one paragraph is unwrapped, and recorded')
  assert.equal(tagOf('<em | x\\z more>', 'em').paragraphUnwrapped, true, 'RC-24b: the mixed-array path (an escape\'s error mark) records it the same way')
  assert.equal(tagOf('<glossary>Glossary</glossary>', 'glossary').paragraphUnwrapped, true, 'RC-24c: a long form holding a phrase alone')
  assert.equal(tagOf('<glossary>*Terms*</glossary>', 'glossary').paragraphUnwrapped, true, 'RC-24d: a formatted phrase is one paragraph of running text')
  assert.equal('paragraphUnwrapped' in tagOf('<aside | one paragraph>', 'aside', flowProcessor), false, 'RC-24e: a flow tag keeps its one <p>: nothing unwrapped, nothing recorded')
  assert.equal('paragraphUnwrapped' in tagOf('<aside | a\n\nb>', 'aside'), false, 'RC-24f: two paragraphs are not unwrapped')
  assert.equal('paragraphUnwrapped' in tagOf('<glossary>\n<dl>\n<dt | Gamma>\n<dd | The third letter.>\n</dl>\n</glossary>', 'glossary'), false, 'RC-24g: a long form holding a block')
  assert.equal('paragraphUnwrapped' in tagOf('<glossary>\nSome words.\n\nMore words.\n</glossary>', 'glossary'), false, 'RC-24h: a long form holding two paragraphs')
  assert.equal('paragraphUnwrapped' in tagOf('<glossary>\n<!-- a comment -->\n</glossary>', 'glossary'), false, 'RC-24i: a long form holding a comment alone')

  console.log('PASS RC-24: a paragraph the parser unwrapped is recorded on its tag (paragraphUnwrapped), on both content paths, and nowhere else')
}

// ─── Test RC-25: a block that is already built ends the run of words (#609) ──
// An importer's tree arrives with a tag's content already built: no string to parse, blocks among
// the nodes. A resolved node that is a block stands as a block; it is never put inside a paragraph
// (recursive-content-spec.md, "A block that is already built ends the run"). Every input written for #609.
{
  const transform = remarkRecursiveContent({ processor: innerProcessor, flowTagnames: FLOW_TAGNAMES })
  const text = (value) => ({ type: 'text', value })
  const para = (...children) => ({ type: 'paragraph', children })
  const tag = (tagname, content) => ({ type: 'enscribeTag', tagname, form: 'short', contentHandler: 'default', isOpaqueContent: false,
    content, positional: [], kwargs: {}, booleans: {}, classes: [], id: null, atRefs: [] })
  const shape = (nodes) => nodes.map((n) => n.type === 'paragraph' ? `p[${shape(n.children)}]` : n.type === 'enscribeTag' ? `<${n.tagname}>` : n.type === 'text' ? JSON.stringify(n.value) : n.type).join(' ')
  const built = (node) => {
    transform({ type: 'root', children: [para(node)] }, { data: {} })
    return shape(node.content)
  }

  assert.equal(built(tag('note', [para(text('First.')), para(text('Second.'))])), 'p["First."] p["Second."]',
    'RC-25a: a footnote built with two paragraphs holds two paragraphs, not one holding both')
  assert.equal(built(tag('note', [para(text('Only.'))])), 'p["Only."]',
    'RC-25b: a container that keeps its one paragraph holds that paragraph, not a paragraph holding it')
  assert.equal(built(tag('fig', [text('Words before '), para(text('Block.')), text(' words after')])), 'p["Words before "] p["Block."] p[" words after"]',
    'RC-25c: a built block ends the run of words before it, and a new run starts after it')
  assert.equal(built(tag('note', [text('A '), tag('i', [text('built')]), text(' run.')])), 'p["A " <i> " run."]',
    'RC-25d: a run of built words and tags is one paragraph of a container that keeps it')
  assert.equal(built(tag('em', [text('a '), tag('sup', [text('2')]), text(' b')])), '"a " <sup> " b"',
    'RC-25e: in a tag that holds words, the run is unwrapped as before')

  console.log('PASS RC-25: a block that is already built ends the run of words, and is never put inside a paragraph (#609)')
}

// ─── Test RC-26: a tag that is already built stands where the parser would put it (#666) ──
// A content array all built, with no bare words, is the container's list of blocks: a tag there stands
// where the parser puts a tag that fills its line, by the set the parser is handed (INLINE_TAGNAMES). Built
// words make a run, and every tag joins it (recursive-content-spec.md, "A tag that is already built stands
// where the parser would put it"). Every tree built for #666.
{
  const transform = remarkRecursiveContent({ processor: innerProcessor, flowTagnames: FLOW_TAGNAMES, inlineTags: INLINE_TAGNAMES })
  const text = (value) => ({ type: 'text', value })
  const para = (...children) => ({ type: 'paragraph', children })
  const tag = (tagname, content) => ({ type: 'enscribeTag', tagname, form: 'short', contentHandler: 'default', isOpaqueContent: false,
    content, positional: [], kwargs: {}, booleans: {}, classes: [], id: null, atRefs: [] })
  const display = () => ({ type: 'enscribeTag', tagname: 'display-math', form: 'short', contentHandler: 'math', isOpaqueContent: true,
    content: ' y = y ', positional: [], kwargs: {}, booleans: {}, classes: [], id: 'eqn:inside', atRefs: [] })
  const shape = (nodes) => nodes.map((n) => n.type === 'paragraph' ? `p[${shape(n.children)}]` : n.type === 'enscribeTag' ? `<${n.tagname}>` : n.type === 'text' ? JSON.stringify(n.value) : n.type).join(' ')
  const built = (node) => {
    transform({ type: 'root', children: [node] }, { data: {} })
    return shape(node.content)
  }

  // A display sits in a line of text (#482): alone, it is a paragraph that holds it, as its source reads, and the page
  // shows that paragraph as the display alone (paragraphShowsBare).
  assert.equal(built(tag('theorem', [para(text('One.')), display()])), 'p["One."] p[<display-math>]',
    'RC-26a: a theorem built with a paragraph and a display holds the display in a paragraph of its own, as its source reads')
  assert.equal(built(tag('note', [para(text('One.')), tag('cite', [])])), 'p["One."] p[<cite>]',
    'RC-26b: a tag that sits in a line of text, built beside a paragraph, is a paragraph holding it')
  assert.equal(built(tag('i', [text('a '), display(), text(' b')])), '"a " <display-math> " b"',
    'RC-26c: an italic built with words, a display and words is one run of words')
  assert.equal(built(tag('meta', [tag('title', [text('T')]), tag('author', [text('A')])])), '<title> <author>',
    'RC-26d: a list of built tags is placed as before')

  console.log('PASS RC-26: a tag that is already built stands where the parser would put it (#666)')
}

console.log('\nAll recursive-content tests passed.')
console.log('\n26/26 recursive-content tests passed.')
